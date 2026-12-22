// KodaXHost unit tests — Session registry, titles, deletion and Runtime delegation.
// 不依赖 electron 运行时（push.ts 只 import type WebContents；测试注入一个 stub target）。

import { test, beforeEach, afterEach, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { kodaxHost } from '../kodax/host.js';
import type { ManagedSession, PermissionRequestFn } from '../kodax/session-adapter.js';
import { runtimeHostAdapter } from '../kodax/runtime-host-adapter.js';
import { setRendererTarget } from '../ipc/push.js';
import {
  finalizePendingClipboardArtifacts,
  prepareClipboardArtifactsForSend,
  saveClipboardImage,
} from '../ipc/clipboard.js';
import { _resetDataPathsCacheForTesting, getKodaxDir } from '../kodax/data-paths.js';
import { permissionBroker } from '../permission/broker.js';
import { askUserBroker } from '../permission/ask-user-broker.js';
import { installSessionStoreMock, type MockSessionState } from './_helpers/session-store-mock.js';
import { deletePersistedSession } from '../kodax/session-store.js';
import { setUserConfigImpl } from '../kodax/user-config.js';
import { _resetMemoryStoreForTesting } from '../providers/keychain.js';

// Stub webContents：捕获所有 push payload 到数组里
type CapturedSend = { channel: string; payload: unknown };
const captured: CapturedSend[] = [];

// FEATURE_038: host.delete 现在调 SDK deleteSession；测试注入 mock 避免触发
// 真 SDK 与真实用户持久化状态；这里只验证 host 行为。
let mockState: MockSessionState;

beforeEach(async () => {
  captured.length = 0;
  mockState = installSessionStoreMock();
  await kodaxHost.disposeAll();
  setRendererTarget(
    () =>
      ({
        send: (channel: string, payload: unknown) => {
          captured.push({ channel, payload });
          // F007: Mock 通过 broker 弹窗才能继续执行工具。测试自动 allow_once。
          // 危险命令场景的 typed-confirm 由 broker.test.ts 单独验证；这里只关心事件流。
          if (channel === 'permission.request') {
            const p = payload as { reqId: string };
            // 用 setImmediate 模拟 IPC 异步——避免在 push 发送过程中递归调用 resolve
            setImmediate(() => permissionBroker.resolve(p.reqId, 'allow_once'));
          }
        },
        isDestroyed: () => false,
        // 我们只用到 send/isDestroyed——其他字段 stub 一下避免类型噪音
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any,
  );
});

afterEach(async () => {
  await kodaxHost.disposeAll();
  setRendererTarget(() => null);
  mockState.reset();
  _resetMemoryStoreForTesting();
});

function useRuntimeDeletion(t: TestContext): void {
  t.mock.method(runtimeHostAdapter, 'hasReadyRuntime', () => true);
  t.mock.method(runtimeHostAdapter, 'deleteSession', async (sessionId: string) =>
    (await deletePersistedSession({ sessionId })) === 'ok' ? 'deleted' : 'not_found',
  );
}

test('createSession: returns sessionId starting with "s_" + createdAt timestamp', () => {
  const result = kodaxHost.createSession({ projectRoot: '/r', provider: 'anthropic' });
  assert.match(result.sessionId, /^s_/);
  assert.ok(result.createdAt > 0);
  assert.equal(kodaxHost.get(result.sessionId)?.sessionId, result.sessionId);
});

test('retired SA preferences create and update Space sessions as AMA', () => {
  const created = kodaxHost.createSession({
    projectRoot: '/r',
    provider: 'anthropic',
    agentMode: 'sa',
  });
  assert.equal(kodaxHost.get(created.sessionId)?.agentMode, 'ama');
  assert.equal(kodaxHost.setAgentMode(created.sessionId, 'sa'), true);
  assert.equal(kodaxHost.get(created.sessionId)?.agentMode, 'ama');
});

test('daemon manual compact surfaces a missing exact credential from the Runtime adapter', async (t) => {
  _resetMemoryStoreForTesting();
  const originalEnv = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  const adapter = runtimeHostAdapter as unknown as {
    compactSession(input: unknown): Promise<never>;
  };
  const originalCompactSession = adapter.compactSession;
  adapter.compactSession = async () => {
    throw new Error('Provider "anthropic" has no exact Space credential');
  };
  t.after(() => {
    adapter.compactSession = originalCompactSession;
    if (originalEnv === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = originalEnv;
  });
  const { sessionId } = kodaxHost.createSession({
    projectRoot: '/r',
    provider: 'anthropic',
    surface: 'code',
  });

  const result = await kodaxHost.requestCompact(sessionId);

  assert.equal(result.ok, false);
  assert.equal(result.compacted, undefined);
  assert.match(result.reason ?? '', /no exact Space credential/i);
});

test('daemon manual compact delegates when the Space process has an external credential', async (t) => {
  _resetMemoryStoreForTesting();
  const originalEnv = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'external-compact-credential';
  let compactCalled = false;
  const adapter = runtimeHostAdapter as unknown as {
    hasReadyRuntime(): boolean;
    compactSession(input: unknown): Promise<{
      compacted: boolean;
      tokensBefore: number;
      tokensAfter: number;
    }>;
  };
  const originals = {
    hasReadyRuntime: adapter.hasReadyRuntime,
    compactSession: adapter.compactSession,
  };
  adapter.hasReadyRuntime = () => true;
  adapter.compactSession = async () => {
    compactCalled = true;
    return { compacted: true, tokensBefore: 100, tokensAfter: 40 };
  };
  t.after(() => {
    Object.assign(adapter, originals);
    if (originalEnv === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = originalEnv;
  });
  const { sessionId } = kodaxHost.createSession({
    projectRoot: '/r',
    provider: 'anthropic',
    surface: 'code',
  });

  const result = await kodaxHost.requestCompact(sessionId);

  assert.equal(result.ok, true);
  assert.equal(result.compacted, true);
  assert.equal(compactCalled, true);
});

test('createSession accepts canonical KodaX IDs for both Coder and Partner', async () => {
  const coderId = 'kodax_coder_0001';
  const partnerId = 'kodax_partner_0001';
  assert.match(coderId, /^[A-Za-z0-9_-]{1,128}$/);
  assert.match(partnerId, /^[A-Za-z0-9_-]{1,128}$/);
  assert.notEqual(coderId, partnerId);

  const coder = kodaxHost.createSession({
    sessionId: coderId,
    projectRoot: '/r',
    provider: 'anthropic',
    surface: 'code',
  });
  const partner = kodaxHost.createSession({
    sessionId: partnerId,
    projectRoot: '/r',
    provider: 'anthropic',
    surface: 'partner',
  });

  assert.equal(coder.sessionId, coderId);
  assert.equal(partner.sessionId, partnerId);
  assert.equal(kodaxHost.get(coderId)?.surface, 'code');
  assert.equal(kodaxHost.get(partnerId)?.surface, 'partner');
});

test('createSession rejects duplicate and ambiguous explicit IDs', async () => {
  const sessionId = 'kodax_explicit_0001';
  kodaxHost.createSession({ sessionId, projectRoot: '/r', provider: 'anthropic' });
  assert.throws(
    () => kodaxHost.createSession({ sessionId, projectRoot: '/r', provider: 'anthropic' }),
    /already exists in Space/i,
  );
  assert.throws(
    () =>
      kodaxHost.createSession({
        sessionId: 's_new',
        existingSessionId: 's_existing',
        projectRoot: '/r',
        provider: 'anthropic',
      }),
    /both newly allocated and resumed/i,
  );
});

test('createSession applies default reasoningMode = auto', () => {
  const { sessionId } = kodaxHost.createSession({ projectRoot: '/r', provider: 'anthropic' });
  assert.equal(kodaxHost.get(sessionId)?.reasoningMode, 'auto');
});

test('createSession resolves a concrete provider default model for Runtime side services', () => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: '/r',
    provider: 'zai-coding',
  });
  assert.equal(kodaxHost.get(sessionId)?.model, 'glm-5.3');
});

test('list: enumerates all created sessions', () => {
  kodaxHost.createSession({ projectRoot: '/r1', provider: 'anthropic' });
  kodaxHost.createSession({ projectRoot: '/r2', provider: 'anthropic', reasoningMode: 'deep' });
  const list = kodaxHost.listInFlight();
  assert.equal(list.length, 2);
});

test('permission requests honor the run-scoped mode after the live Session mode changes', async () => {
  let requestPermission: PermissionRequestFn | undefined;
  kodaxHost.setFactory((opts): ManagedSession => {
    requestPermission = opts.requestPermission;
    return {
      sessionId: opts.sessionId,
      projectRoot: opts.projectRoot,
      provider: opts.provider,
      reasoningMode: opts.reasoningMode,
      permissionMode: opts.permissionMode,
      agentMode: opts.agentMode ?? 'ama',
      surface: opts.surface ?? 'code',
      createdAt: Date.now(),
      lastActivityAt: Date.now(),
      title: undefined,
      isRunning: () => false,
      send: async () => ({ accepted: true, queued: false }),
      cancel: async () => {},
      dispose: async () => {},
    };
  });

  try {
    const { sessionId } = kodaxHost.createSession({
      projectRoot: '/r',
      provider: 'anthropic',
      permissionMode: 'auto',
    });
    assert.equal(kodaxHost.setPermissionMode(sessionId, 'plan'), true);
    assert.ok(requestPermission);

    const result = await requestPermission({
      toolId: 'run-owned-edit',
      toolName: 'edit',
      input: { path: '/r/file.ts' },
      mode: 'auto',
    });

    assert.equal(result, 'allow_once');
    assert.equal(
      captured.some((entry) => entry.channel === 'permission.request'),
      false,
    );
  } finally {
    kodaxHost.setFactory(null);
  }
});

test('Runtime cancel preserves unknown and already-confirmed Stop receipts without synthetic terminal events', async (t) => {
  const adapter = runtimeHostAdapter as unknown as Record<string, unknown>;
  const originalAbortSessionRun = adapter.cancelSessionRuns;
  t.after(() => {
    adapter.cancelSessionRuns = originalAbortSessionRun;
  });

  adapter.cancelSessionRuns = async (sessionId: string) =>
    sessionId.endsWith('unknown')
      ? {
          runId: 'run_unknown',
          sessionId,
          accepted: false,
          state: 'unknown',
          outcome: 'unknown',
          phase: 'unknown',
          revision: 2,
        }
      : {
          runId: 'run_confirmed',
          sessionId,
          accepted: false,
          state: 'confirmed',
          outcome: 'cancelled',
          phase: 'cancelled',
          revision: 3,
        };

  const unknown = kodaxHost.createSession({
    existingSessionId: 's_runtime_unknown',
    projectRoot: '/r',
    provider: 'zai-coding',
  });
  const unknownResult = await kodaxHost.cancel(unknown.sessionId);
  assert.deepEqual(unknownResult, {
    cancelled: false,
    stop: {
      runId: 'run_unknown',
      sessionId: 's_runtime_unknown',
      accepted: false,
      state: 'unknown',
      outcome: 'unknown',
      phase: 'unknown',
      revision: 2,
    },
  });

  const confirmed = kodaxHost.createSession({
    existingSessionId: 's_runtime_confirmed',
    projectRoot: '/r',
    provider: 'zai-coding',
  });
  const confirmedResult = await kodaxHost.cancel(confirmed.sessionId);
  assert.deepEqual(confirmedResult, {
    cancelled: true,
    stop: {
      runId: 'run_confirmed',
      sessionId: 's_runtime_confirmed',
      accepted: false,
      state: 'confirmed',
      outcome: 'cancelled',
      phase: 'cancelled',
      revision: 3,
    },
  });
});

test('a stale exact Runtime Stop does not clean up interactions owned by the current Run', async (t) => {
  const adapter = runtimeHostAdapter as unknown as Record<string, unknown>;
  const originalAbortSessionRun = adapter.cancelSessionRuns;
  const originalPermissionCancel = permissionBroker.cancelSession;
  const originalAskUserCancel = askUserBroker.cancelSession;
  t.after(() => {
    adapter.cancelSessionRuns = originalAbortSessionRun;
    permissionBroker.cancelSession = originalPermissionCancel;
    askUserBroker.cancelSession = originalAskUserCancel;
  });

  let permissionCancelCalls = 0;
  let askUserCancelCalls = 0;
  adapter.cancelSessionRuns = async (sessionId: string, runId?: string) => ({
    runId: runId ?? 'run_missing',
    sessionId,
    accepted: false,
    state: 'confirmed',
    outcome: 'completed',
    phase: 'completed',
    revision: 4,
  });
  permissionBroker.cancelSession = () => {
    permissionCancelCalls += 1;
  };
  askUserBroker.cancelSession = () => {
    askUserCancelCalls += 1;
  };

  const current = kodaxHost.createSession({
    existingSessionId: 's_runtime_successor',
    projectRoot: '/r',
    provider: 'zai-coding',
  });
  const result = await kodaxHost.cancel(current.sessionId, 'run_previous');

  assert.deepEqual(result, {
    cancelled: false,
    stop: {
      runId: 'run_previous',
      sessionId: current.sessionId,
      accepted: false,
      state: 'confirmed',
      outcome: 'completed',
      phase: 'completed',
      revision: 4,
    },
  });
  assert.equal(permissionCancelCalls, 0);
  assert.equal(askUserCancelCalls, 0);
});

test('delete: removes session from list (in-memory + persisted)', async (t) => {
  useRuntimeDeletion(t);
  const { sessionId } = kodaxHost.createSession({ projectRoot: '/r', provider: 'anthropic' });
  assert.equal(kodaxHost.listInFlight().length, 1);
  const deleted = await kodaxHost.delete(sessionId);
  assert.equal(deleted, true);
  assert.equal(kodaxHost.listInFlight().length, 0);
  // FEATURE_038: SDK deleteSession 幂等（"ok: true even if session doesn't exist"），
  // host.delete 也是幂等的——第二次 delete 仍 ok（磁盘已确保不存在）。这与 F033
  // 旧 in-memory-only 语义（"second delete returns false"）不同；符合 REST DELETE 惯例。
  const second = await kodaxHost.delete(sessionId);
  assert.equal(second, true);
});

test('shared Host deletion refuses a disconnected historical writer', async (t) => {
  const sessionId = 's_disconnected_delete';
  mockState.seedTagged(sessionId, '/r', 'partner');
  t.mock.method(runtimeHostAdapter, 'hasReadyRuntime', () => false);
  await assert.rejects(kodaxHost.delete(sessionId), /Host.*unavailable/);
  assert.equal(mockState.has(sessionId), true);
});

test('Host not_found does not authorize a second writer to delete existing canonical data', async (t) => {
  const sessionId = 's_unresolved_delete';
  mockState.seedTagged(sessionId, '/r', 'partner');
  t.mock.method(runtimeHostAdapter, 'hasReadyRuntime', () => true);
  t.mock.method(runtimeHostAdapter, 'deleteSession', async () => 'not_found');
  assert.equal(await kodaxHost.delete(sessionId), false);
  assert.equal(mockState.has(sessionId), true);
});

test('Quick Ask promotion preserves the session when the Host has no metadata command', async (t) => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: '/r',
    provider: 'anthropic',
    surface: 'partner',
    ephemeral: true,
  });
  mockState.seedTagged(sessionId, '/r', 'space-ephemeral');
  let persistenceCalls = 0;
  t.mock.method(kodaxHost, 'persistRuntime', async () => {
    persistenceCalls++;
    return true;
  });
  t.mock.method(runtimeHostAdapter, 'promoteSession', async () => {
    throw Object.assign(new Error('Upgrade Host'), { code: 'daemon_upgrade_required' });
  });
  await assert.rejects(kodaxHost.promoteEphemeral(sessionId), { code: 'daemon_upgrade_required' });
  assert.equal(kodaxHost.get(sessionId)?.ephemeral, true);
  assert.equal(persistenceCalls, 0, 'no mutation before capability admission');
});

test('failed shared Host fork cleanup never changes writers after disconnect', async (t) => {
  const { sessionId } = kodaxHost.createSession({ projectRoot: '/r', provider: 'anthropic' });
  const forkId = 's_fork_disconnected';
  let connected = true;
  t.mock.method(runtimeHostAdapter, 'hasReadyRuntime', () => connected);
  t.mock.method(runtimeHostAdapter, 'forkSession', async () => {
    mockState.seed(forkId, '/r');
    connected = false;
    return { newSessionId: forkId, createdAt: 1 };
  });
  t.mock.method(kodaxHost, 'persistRuntime', async () => false);
  let hostCleanupCalls = 0;
  t.mock.method(runtimeHostAdapter, 'deleteSession', async () => {
    hostCleanupCalls++;
    throw new Error('Host disconnected');
  });
  await assert.rejects(
    kodaxHost.fork(sessionId, 0, undefined, { sessionId, ref: 'turnref:tail' }),
    /metadata could not be persisted/,
  );
  assert.equal(mockState.has(forkId), true, 'unverified cleanup retains canonical data');
  assert.equal(hostCleanupCalls, 1, 'cleanup stays with the original Host owner');
});

test('disposeAll preserves durable attachments until the Session is deleted', async (t) => {
  useRuntimeDeletion(t);
  const previousTestProfile = process.env.KODAX_TEST_ONBOARDING;
  process.env.KODAX_TEST_ONBOARDING = `host-attachments-${process.pid}`;
  _resetDataPathsCacheForTesting();
  const isolatedRoot = getKodaxDir();

  try {
    const { sessionId } = kodaxHost.createSession({ projectRoot: '/r', provider: 'anthropic' });
    const draft = await saveClipboardImage(
      {
        sessionId,
        base64:
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
        mediaType: 'image/png',
      },
      {
        normalizePastedImage: async (buffer) => ({
          buffer,
          mediaType: 'image/png',
          width: 1,
          height: 1,
        }),
      },
    );
    const [attachment] = await prepareClipboardArtifactsForSend(sessionId, [
      { kind: 'image', path: draft.path, mediaType: draft.mediaType },
    ]);
    await finalizePendingClipboardArtifacts(sessionId, [
      { kind: 'image', path: draft.path, mediaType: draft.mediaType },
    ]);

    await kodaxHost.disposeAll();
    await fs.stat(attachment!.path);

    assert.equal(await kodaxHost.delete(sessionId), true);
    await assert.rejects(() => fs.stat(attachment!.path), { code: 'ENOENT' });
  } finally {
    if (previousTestProfile === undefined) delete process.env.KODAX_TEST_ONBOARDING;
    else process.env.KODAX_TEST_ONBOARDING = previousTestProfile;
    _resetDataPathsCacheForTesting();

    const resolvedRoot = path.resolve(isolatedRoot);
    assert.equal(path.dirname(resolvedRoot), path.resolve(os.tmpdir()));
    assert.match(path.basename(resolvedRoot), /^kodax-test-host-attachments-/);
    await fs.rm(resolvedRoot, { recursive: true, force: true });
  }
});

test('disposeAll removes unsent draft attachments', async () => {
  const previousTestProfile = process.env.KODAX_TEST_ONBOARDING;
  process.env.KODAX_TEST_ONBOARDING = `host-drafts-${process.pid}`;
  _resetDataPathsCacheForTesting();
  const isolatedRoot = getKodaxDir();

  try {
    const { sessionId } = kodaxHost.createSession({ projectRoot: '/r', provider: 'anthropic' });
    const draft = await saveClipboardImage(
      {
        sessionId,
        base64:
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
        mediaType: 'image/png',
      },
      {
        normalizePastedImage: async (buffer) => ({
          buffer,
          mediaType: 'image/png',
          width: 1,
          height: 1,
        }),
      },
    );

    await kodaxHost.disposeAll();
    await assert.rejects(() => fs.stat(draft.path), { code: 'ENOENT' });
  } finally {
    if (previousTestProfile === undefined) delete process.env.KODAX_TEST_ONBOARDING;
    else process.env.KODAX_TEST_ONBOARDING = previousTestProfile;
    _resetDataPathsCacheForTesting();
    await fs.rm(isolatedRoot, { recursive: true, force: true });
  }
});

test('delete: Runtime failure remains an error and restores the local session', async (t) => {
  setUserConfigImpl({
    loadConfig: (() => ({ provider: 'anthropic' })) as never,
    registerCustomProviders: (() => undefined) as never,
  });
  t.after(() => setUserConfigImpl(null));
  const { sessionId } = kodaxHost.createSession({ projectRoot: '/r', provider: 'anthropic' });
  mockState.seed(sessionId, '/r', 'Deletion failed');
  t.mock.method(runtimeHostAdapter, 'hasReadyRuntime', () => true);
  const failure = new Error('Runtime transport disconnected');
  t.mock.method(runtimeHostAdapter, 'deleteSession', async () => {
    throw failure;
  });

  await assert.rejects(
    () => kodaxHost.delete(sessionId),
    (error) => error === failure,
  );
  assert.ok(kodaxHost.get(sessionId), 'failed delete should restore the local session');
  assert.equal(mockState.has(sessionId), true);
});

// ---- FEATURE_005: title + filtered list + setTitle ----

test('newly created session has no title', () => {
  const { sessionId } = kodaxHost.createSession({ projectRoot: '/r', provider: 'anthropic' });
  const session = kodaxHost.get(sessionId);
  assert.equal(session?.title, undefined);
});

test('ensureTitle: fills title from prompt the first time, no-op on subsequent', () => {
  const { sessionId } = kodaxHost.createSession({ projectRoot: '/r', provider: 'anthropic' });
  kodaxHost.ensureTitle(sessionId, 'Read package.json and explain it briefly');
  const first = kodaxHost.get(sessionId)?.title;
  assert.equal(first, 'Read package.json and explain it briefly');
  // 第二次调 ensureTitle 用不同 prompt 不应覆盖
  kodaxHost.ensureTitle(sessionId, 'a totally different prompt');
  assert.equal(kodaxHost.get(sessionId)?.title, first);
});

test('ensureTitle: long prompts get truncated to ~50 chars with ellipsis', () => {
  const { sessionId } = kodaxHost.createSession({ projectRoot: '/r', provider: 'anthropic' });
  const long = 'a'.repeat(200);
  kodaxHost.ensureTitle(sessionId, long);
  const title = kodaxHost.get(sessionId)?.title;
  assert.ok(title);
  assert.ok(title!.length <= 50, `title too long: ${title!.length}`);
  assert.ok(title!.endsWith('...'));
});

test('ensureTitle: collapses whitespace / newlines into single spaces', () => {
  const { sessionId } = kodaxHost.createSession({ projectRoot: '/r', provider: 'anthropic' });
  kodaxHost.ensureTitle(sessionId, '  hello\n\n  world  \tfoo  ');
  assert.equal(kodaxHost.get(sessionId)?.title, 'hello world foo');
});

test('ensureTitle: an attached file link reads as its file name', () => {
  const { sessionId } = kodaxHost.createSession({ projectRoot: '/r', provider: 'anthropic' });
  kodaxHost.ensureTitle(
    sessionId,
    'Restyle\n\n[deck \\[v2\\].pptx](<file:///D:/Work/deck%20%5Bv2%5D.pptx>)',
  );
  assert.equal(kodaxHost.get(sessionId)?.title, 'Restyle deck [v2].pptx');
});

test('ensureTitle: empty/whitespace-only prompt yields "Untitled"', () => {
  const { sessionId } = kodaxHost.createSession({ projectRoot: '/r', provider: 'anthropic' });
  kodaxHost.ensureTitle(sessionId, '   \n\t   ');
  assert.equal(kodaxHost.get(sessionId)?.title, 'Untitled');
});

test('setTitle: replaces an existing title', async () => {
  const { sessionId } = kodaxHost.createSession({ projectRoot: '/r', provider: 'anthropic' });
  kodaxHost.ensureTitle(sessionId, 'first');
  const ok = await kodaxHost.setTitle(sessionId, 'manual override');
  assert.equal(ok, true);
  assert.equal(kodaxHost.get(sessionId)?.title, 'manual override');
});

test('setTitle: returns false for non-existent session', async () => {
  const ok = await kodaxHost.setTitle('s_does_not_exist', 'whatever');
  assert.equal(ok, false);
});

test('setTitle: persists rename for a persisted-only session', async () => {
  const sessionId = 's_persisted_rename';
  mockState.seed(sessionId, '/r', 'Old title');

  const ok = await kodaxHost.setTitle(sessionId, 'Renamed title');
  assert.equal(ok, true);

  const merged = await kodaxHost.listMerged({ projectRoot: '/r' });
  const renamed = merged.find((m) => m.sessionId === sessionId);
  assert.equal(renamed?.kind, 'persisted');
  assert.equal(renamed?.title, 'Renamed title');
});

test('setTitle: in-flight rename survives fallback to persisted list', async () => {
  const { sessionId } = kodaxHost.createSession({ projectRoot: '/r', provider: 'anthropic' });
  mockState.seed(sessionId, '/r', 'Old disk title');

  const ok = await kodaxHost.setTitle(sessionId, 'Live renamed title');
  assert.equal(ok, true);
  assert.equal(kodaxHost.get(sessionId)?.title, 'Live renamed title');

  await kodaxHost.disposeAll();
  const merged = await kodaxHost.listMerged({ projectRoot: '/r' });
  const renamed = merged.find((m) => m.sessionId === sessionId);
  assert.equal(renamed?.kind, 'persisted');
  assert.equal(renamed?.title, 'Live renamed title');
});

test('delete clears a persisted title override', async (t) => {
  useRuntimeDeletion(t);
  const sessionId = 's_deleted_rename';
  mockState.seed(sessionId, '/r', 'Old title');
  await kodaxHost.setTitle(sessionId, 'Temporary title');

  const deleted = await kodaxHost.delete(sessionId);
  assert.equal(deleted, true);

  mockState.seed(sessionId, '/r', 'Old title');
  const merged = await kodaxHost.listMerged({ projectRoot: '/r' });
  const row = merged.find((m) => m.sessionId === sessionId);
  assert.equal(row?.title, 'Old title');
});

// ---- Review fixes: Unicode-safe title + sanitization ----

test('ensureTitle: does not split surrogate-pair emoji at truncation boundary', () => {
  const { sessionId } = kodaxHost.createSession({ projectRoot: '/r', provider: 'anthropic' });
  // 50 个 a + 1 个 emoji——按 UTF-16 code unit slice 会切到 emoji 第一个 surrogate
  const prompt = 'a'.repeat(50) + '🔥end';
  kodaxHost.ensureTitle(sessionId, prompt);
  const title = kodaxHost.get(sessionId)?.title;
  assert.ok(title);
  // 不应出现孤立 surrogate（半个 emoji 编码非法）
  for (const ch of title!) {
    const code = ch.codePointAt(0)!;
    assert.ok(code < 0xd800 || code > 0xdfff, `lone surrogate at U+${code.toString(16)}`);
  }
});

test('sanitizeTitle path: strips RTL override character', () => {
  const { sessionId } = kodaxHost.createSession({ projectRoot: '/r', provider: 'anthropic' });
  // U+202E = RIGHT-TO-LEFT OVERRIDE
  kodaxHost.ensureTitle(sessionId, 'hello‮evil');
  const title = kodaxHost.get(sessionId)?.title;
  assert.ok(!title!.includes('‮'), `title contains RTL override: ${JSON.stringify(title)}`);
  assert.equal(title, 'helloevil');
});

test('sanitizeTitle path: strips zero-width chars and BOM', () => {
  const { sessionId } = kodaxHost.createSession({ projectRoot: '/r', provider: 'anthropic' });
  kodaxHost.ensureTitle(sessionId, 'h​e‌l﻿lo');
  assert.equal(kodaxHost.get(sessionId)?.title, 'hello');
});

test('sanitizeTitle path: strips C0 control chars', () => {
  const { sessionId } = kodaxHost.createSession({ projectRoot: '/r', provider: 'anthropic' });
  kodaxHost.ensureTitle(sessionId, 'hi\x00\x01\x07world');
  assert.equal(kodaxHost.get(sessionId)?.title, 'hiworld');
});

test('setTitle: same sanitization applies to user-supplied renames', async () => {
  const { sessionId } = kodaxHost.createSession({ projectRoot: '/r', provider: 'anthropic' });
  await kodaxHost.setTitle(sessionId, 'evil‮txt');
  assert.equal(kodaxHost.get(sessionId)?.title, 'eviltxt');
});
