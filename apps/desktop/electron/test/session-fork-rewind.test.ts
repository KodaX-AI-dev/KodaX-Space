// FEATURE_033 in-memory fork + rewind — host-level tests.
//
// Renderer-side events 数组复制不在本文件覆盖范围（那部分跑 appStore 单测）。
// 这里只验证 main 端契约：
//   - fork 出来的 session 继承 source 运行时设置 + 标 parentSessionId/forkPointTurnIdx
//   - fork title 加 "(fork)" 后缀
//   - rewind cancel in-flight + 推 lastActivityAt
//   - 边界：source 不存在 / rewind 不存在 session 返回 session_not_found

import { test, beforeEach, afterEach, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { kodaxHost } from '../kodax/host.js';
import { setRendererTarget } from '../ipc/push.js';
import { permissionBroker } from '../permission/broker.js';
import { installSessionStoreMock, type MockSessionState } from './_helpers/session-store-mock.js';
import {
  SessionRuntimeStore,
  setSessionRuntimeStoreForTesting,
} from '../kodax/session-runtime-store.js';
import { runtimeHostAdapter } from '../kodax/runtime-host-adapter.js';
import { RealKodaXSession } from '../kodax/real-session.js';
import type {
  PartnerConnectorSnapshotT,
  PartnerExpertSnapshotT,
} from '@kodax-space/space-ipc-schema';

let mockState: MockSessionState;
let runtimeDir = '';
let runtimeStore: SessionRuntimeStore;

beforeEach(async () => {
  mockState = installSessionStoreMock();
  runtimeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-fork-runtime-'));
  runtimeStore = new SessionRuntimeStore(runtimeDir);
  setSessionRuntimeStoreForTesting(runtimeStore);
  await kodaxHost.disposeAll();
  setRendererTarget(
    () =>
      ({
        send: (channel: string, payload: unknown) => {
          if (channel === 'permission.request') {
            const p = payload as { reqId: string };
            setImmediate(() => permissionBroker.resolve(p.reqId, 'allow_once'));
          }
        },
        isDestroyed: () => false,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any,
  );
});

afterEach(async () => {
  await kodaxHost.disposeAll();
  setRendererTarget(() => null);
  mockState.reset();
  setSessionRuntimeStoreForTesting(null);
  await fs.rm(runtimeDir, { recursive: true, force: true }).catch(() => {});
});

function seedPersistedSession(id: string, gitRoot: string, title = 'Untitled'): void {
  mockState.seed(id, gitRoot, title);
  mockState.seedTranscript(
    id,
    Array.from({ length: 6 }, (_, turnIndex) => [
      {
        entryId: `u${turnIndex}`,
        type: 'message',
        message: { role: 'user', content: `prompt ${turnIndex}` },
      },
      {
        entryId: `a${turnIndex}`,
        type: 'message',
        message: { role: 'assistant', content: `answer ${turnIndex}` },
      },
    ]).flat(),
  );
}

test('fork: unknown in-memory source returns null', async () => {
  const result = await kodaxHost.fork('s_nope', 0);
  assert.equal(result, null);
});

/** An opaque SDK TurnRef; equal refs name the same turn of the same history. */
function historyTurn(sessionId: string, ref = 'tail') {
  return { sessionId, ref: `turnref:${ref}` };
}

function hostError(kodaxCode: string, reason?: string): Error {
  return Object.assign(new Error(kodaxCode), { kodaxCode, ...(reason ? { reason } : {}) });
}

let runtimeForkCount = 0;
function useRuntimeFork(t: TestContext): void {
  t.mock.method(runtimeHostAdapter, 'hasReadyRuntime', () => true);
  t.mock.method(runtimeHostAdapter, 'forkSession', async () => ({
    id: `s_runtime_fork_${++runtimeForkCount}`,
  }));
}

function readyTurn(sessionId: string, activeRunId: string | null, ref = 'tail') {
  return {
    status: 'ready' as const,
    turn: historyTurn(sessionId, ref),
    activeRunId,
    turnIndex: 40,
    hasLaterTurn: true,
    excerpt: 'the selected question',
  };
}

test('confirmed rewind passes the unchanged SDK turn and does not stop a replacement Run', async (t) => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: runtimeDir,
    provider: 'anthropic',
    surface: 'code',
  });
  const target = {
    selector: { kind: 'previous' as const },
    turn: historyTurn(sessionId),
    activeRunId: 'original-run',
  };
  const stop = t.mock.method(kodaxHost.get(sessionId)!, 'cancel', async () => undefined);
  t.mock.method(runtimeHostAdapter, 'hasReadyRuntime', () => true);
  const write = t.mock.method(runtimeHostAdapter, 'rewindSession', async () => null);
  const resolve = t.mock.method(runtimeHostAdapter, 'resolveHistoryTurn', async () =>
    readyTurn(sessionId, 'replacement-run'),
  );
  assert.deepEqual(await kodaxHost.rewind(sessionId, 40, undefined, target), {
    ok: false,
    reason: 'target_changed',
  });
  resolve.mock.mockImplementation(async () => readyTurn(sessionId, null, 'newer-head'));
  assert.deepEqual(
    await kodaxHost.rewind(sessionId, 40, undefined, { ...target, activeRunId: null }),
    { ok: false, reason: 'target_changed' },
  );
  assert.equal(stop.mock.callCount(), 0);
  assert.equal(write.mock.callCount(), 0);
  resolve.mock.mockImplementation(async () => readyTurn(sessionId, null));
  await kodaxHost.rewind(sessionId, 40, undefined, { ...target, activeRunId: null });
  assert.deepEqual(write.mock.calls[0]?.arguments[0], { sessionId, turn: historyTurn(sessionId) });
  assert.equal(stop.mock.callCount(), 0);
  await assert.rejects(
    () => kodaxHost.rewind(sessionId, 40, { boundaryId: 'tail', sourceRevision: 'r' }, target),
    /only Rewind target/,
  );
});

test('confirmed rewind keeps active-work conflicts distinct from expired targets', async (t) => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: runtimeDir,
    provider: 'anthropic',
    surface: 'code',
  });
  t.mock.method(runtimeHostAdapter, 'hasReadyRuntime', () => true);
  t.mock.method(runtimeHostAdapter, 'resolveHistoryTurn', async () => readyTurn(sessionId, null));
  const write = t.mock.method(runtimeHostAdapter, 'rewindSession', async () => {
    throw hostError('conflict');
  });
  const confirmed = {
    selector: { kind: 'index' as const, index: 40 },
    turn: historyTurn(sessionId),
    activeRunId: null,
  };
  assert.deepEqual(await kodaxHost.rewind(sessionId, 40, undefined, confirmed), {
    ok: false,
    reason: 'session_busy',
  });
  write.mock.mockImplementation(async () => {
    throw hostError('resync_required', 'head_changed');
  });
  assert.deepEqual(await kodaxHost.rewind(sessionId, 40, undefined, confirmed), {
    ok: false,
    reason: 'target_changed',
  });
});

test('rewind reports a successful bound Stop and a rejected truncation separately', async (t) => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: runtimeDir,
    provider: 'anthropic',
    surface: 'code',
  });
  const order: string[] = [];
  t.mock.method(runtimeHostAdapter, 'hasReadyRuntime', () => true);
  t.mock.method(runtimeHostAdapter, 'resolveHistoryTurn', async () =>
    readyTurn(sessionId, 'selected-run'),
  );
  const stop = t.mock.method(
    runtimeHostAdapter,
    'cancelSessionRuns',
    async (id: string, runId: string) => {
      assert.deepEqual([id, runId], [sessionId, 'selected-run']);
      order.push('stop');
      return {
        sessionId: id,
        runId,
        accepted: true,
        state: 'confirmed' as const,
        outcome: 'interrupted' as const,
        phase: 'interrupted' as const,
        revision: 1,
      };
    },
  );
  t.mock.method(
    runtimeHostAdapter,
    'rewindSession',
    async (input: Parameters<typeof runtimeHostAdapter.rewindSession>[0]) => {
      assert.deepEqual(input, { sessionId, turn: historyTurn(sessionId) });
      order.push('write');
      throw hostError('resync_required', 'head_changed');
    },
  );
  const confirmed = {
    selector: { kind: 'index' as const, index: 40 },
    turn: historyTurn(sessionId),
    activeRunId: 'selected-run',
  };
  assert.deepEqual(await kodaxHost.rewind(sessionId, 40, undefined, confirmed), {
    ok: false,
    reason: 'stopped_history_changed',
  });
  assert.deepEqual(order, ['stop', 'write']);
  stop.mock.mockImplementation(async () => {
    throw new Error('stop receipt transport disconnected');
  });
  assert.deepEqual(await kodaxHost.rewind(sessionId, 40, undefined, confirmed), {
    ok: false,
    reason: 'stop_unconfirmed',
  });
  assert.deepEqual(order, ['stop', 'write']);
});

test('Runtime fork passes a resolved turn unchanged and reports an expired target', async (t) => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: runtimeDir,
    provider: 'anthropic',
    surface: 'code',
  });
  t.mock.method(runtimeHostAdapter, 'hasReadyRuntime', () => true);
  const fork = t.mock.method(runtimeHostAdapter, 'forkSession', async () => {
    throw hostError('resync_required', 'turn_changed');
  });
  assert.deepEqual(await kodaxHost.fork(sessionId, 0, undefined, historyTurn(sessionId)), {
    changed: 'source_changed',
  });
  assert.deepEqual(fork.mock.calls[0]?.arguments[0], {
    sessionId,
    turn: historyTurn(sessionId),
  });
  await assert.rejects(
    () => kodaxHost.fork(sessionId, 0, undefined, historyTurn('another-session')),
    /resolved history turn of its own/,
  );
});

test('Runtime fork and rewind act only on a Host-resolved turn, never a saved boundary', async (t) => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
    surface: 'code',
  });
  const ready = t.mock.method(runtimeHostAdapter, 'hasReadyRuntime', () => true);
  const fork = t.mock.method(runtimeHostAdapter, 'forkSession', async () => null);
  const rewind = t.mock.method(runtimeHostAdapter, 'rewindSession', async () => null);
  const boundary = { boundaryId: 'entry-tail', sourceRevision: 'source-revision' };
  await assert.rejects(() => kodaxHost.fork(sessionId, 0), /resolved history turn/);
  await assert.rejects(() => kodaxHost.fork(sessionId, 0, boundary), /resolved history turn/);
  await assert.rejects(
    () => kodaxHost.fork(sessionId, 0, boundary, historyTurn(sessionId)),
    /resolved history turn/,
  );
  assert.deepEqual(await kodaxHost.rewind(sessionId, 0), { ok: false, reason: 'target_changed' });
  assert.deepEqual(await kodaxHost.rewind(sessionId, 0, boundary), {
    ok: false,
    reason: 'target_changed',
  });
  assert.equal(fork.mock.callCount() + rewind.mock.callCount(), 0);

  ready.mock.mockImplementation(() => false);
  await assert.rejects(
    () => kodaxHost.fork(sessionId, 0, undefined, historyTurn(sessionId)),
    /Runtime is unavailable/,
  );
  await assert.rejects(() => kodaxHost.rewind(sessionId, 0), /Runtime is unavailable/);
  assert.equal(fork.mock.callCount() + rewind.mock.callCount(), 0);
});

test('Runtime Partner fork and rewind use the resolved turn and keep Partner bindings', async (t) => {
  const expert: PartnerExpertSnapshotT = {
    extensionId: 'partner.library',
    extensionVersion: '1.0.0',
    expert: {
      id: 'writing-guide',
      revision: 1,
      name: 'Writing guide',
      description: 'Review drafts',
      prompt: 'Explain each revision.',
      starterTasks: [],
    },
  };
  const connector: PartnerConnectorSnapshotT = {
    extensionId: 'kodax.partner-library',
    connectorId: 'feishu',
    connectionId: 'connection-one',
    connectionRevision: 1,
    name: 'Docs',
    accountLabel: 'QA account',
    documents: [{ url: 'https://example.feishu.cn/docx/Allowed', access: 'append' }],
  };
  kodaxHost.setFactory((opts) => new RealKodaXSession(opts));
  t.after(() => kodaxHost.setFactory(null));
  const { sessionId } = kodaxHost.createSession({
    projectRoot: runtimeDir,
    provider: 'space-runtime-partner-test',
    surface: 'partner',
    partnerExpert: expert,
    partnerConnectors: [connector],
  });
  t.mock.method(runtimeHostAdapter, 'hasReadyRuntime', () => true);
  const fork = t.mock.method(runtimeHostAdapter, 'forkSession', async () => ({
    id: 'partner-runtime-child',
  }));
  const forked = await kodaxHost.fork(sessionId, 40, undefined, historyTurn(sessionId));
  assert.deepEqual(fork.mock.calls[0]?.arguments[0], { sessionId, turn: historyTurn(sessionId) });
  assert.ok(forked && 'newSessionId' in forked);
  const child = kodaxHost.get(forked.newSessionId);
  assert.equal(child?.surface, 'partner');
  assert.deepEqual(child?.partnerExpert, expert);
  assert.deepEqual(child?.partnerConnectors, [connector]);

  const write = t.mock.method(runtimeHostAdapter, 'rewindSession', async () => null);
  t.mock.method(runtimeHostAdapter, 'resolveHistoryTurn', async () => readyTurn(sessionId, null));
  await kodaxHost.rewind(sessionId, 40, undefined, {
    selector: { kind: 'previous' },
    turn: historyTurn(sessionId),
    activeRunId: null,
  });
  assert.deepEqual(write.mock.calls[0]?.arguments[0], { sessionId, turn: historyTurn(sessionId) });
  assert.deepEqual(
    await kodaxHost.rewind(sessionId, 40, { boundaryId: 'tail', sourceRevision: 'r' }),
    { ok: false, reason: 'target_changed' },
  );
});

test('fork: child inherits and persists the complete runtime identity', async (t) => {
  useRuntimeFork(t);
  const { sessionId: src } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
    reasoningMode: 'quick',
    permissionMode: 'plan',
    model: 'mock-model-v2',
    surface: 'partner',
  });
  kodaxHost.setThinking(src, true);
  const result = await kodaxHost.fork(src, 3, undefined, historyTurn(src));
  assert.ok(result && 'newSessionId' in result, 'fork should succeed');
  const child = kodaxHost.get(result.newSessionId);
  assert.ok(child, 'child session should be retrievable');
  assert.equal(child.projectRoot, 'C:\\tmp\\proj');
  assert.equal(child.provider, 'anthropic');
  assert.equal(child.reasoningMode, 'quick');
  assert.equal(child.permissionMode, 'plan');
  assert.equal(child.model, 'mock-model-v2');
  assert.equal(child.thinking, true);
  assert.deepEqual(await runtimeStore.read(result.newSessionId), {
    provider: 'anthropic',
    model: 'mock-model-v2',
    thinking: true,
    permissionMode: 'plan',
    reasoningMode: 'quick',
    agentMode: 'ama',
  });
});

test('fork: child has parentSessionId + forkPointTurnIdx metadata', async (t) => {
  useRuntimeFork(t);
  const { sessionId: src } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
    surface: 'partner',
  });
  const result = await kodaxHost.fork(src, 5, undefined, historyTurn(src));
  assert.ok(result && 'newSessionId' in result);
  const child = kodaxHost.get(result.newSessionId);
  assert.equal(child?.parentSessionId, src);
  assert.equal(child?.forkPointTurnIdx, 5);
});

test('fork: child title is "<src title> (fork)" when source has title', async (t) => {
  useRuntimeFork(t);
  const { sessionId: src } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
    surface: 'partner',
  });
  await kodaxHost.setTitle(src, 'Investigate bug');
  const result = await kodaxHost.fork(src, 0, undefined, historyTurn(src));
  assert.ok(result && 'newSessionId' in result);
  assert.equal(kodaxHost.get(result.newSessionId)?.title, 'Investigate bug (fork)');
});

test('fork: title does not accumulate "(fork) (fork)" on repeat fork', async (t) => {
  useRuntimeFork(t);
  const { sessionId: src } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
    surface: 'partner',
  });
  await kodaxHost.setTitle(src, 'X');
  const r1 = await kodaxHost.fork(src, 0, undefined, historyTurn(src));
  assert.ok(r1 && 'newSessionId' in r1);
  assert.equal(kodaxHost.get(r1.newSessionId)?.title, 'X (fork)');
  // fork 第一次的 child（title 已是 "X (fork)") 再 fork 一次——不应变 "X (fork) (fork)"
  const r2 = await kodaxHost.fork(r1.newSessionId, 0, undefined, historyTurn(r1.newSessionId));
  assert.ok(r2 && 'newSessionId' in r2);
  assert.equal(kodaxHost.get(r2.newSessionId)?.title, 'X (fork)');
});

test('fork: child title stays undefined when source has none', async (t) => {
  useRuntimeFork(t);
  const { sessionId: src } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
    surface: 'partner',
  });
  const result = await kodaxHost.fork(src, 0, undefined, historyTurn(src));
  assert.ok(result && 'newSessionId' in result);
  // F038 行为：src title undefined → fork 不加 "(fork)" 后缀；child title 也是 undefined
  assert.equal(kodaxHost.get(result.newSessionId)?.title, undefined);
});

test('fork: source and child have different sessionIds, both listed in-flight', async (t) => {
  useRuntimeFork(t);
  const { sessionId: src } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
    surface: 'partner',
  });
  const result = await kodaxHost.fork(src, 0, undefined, historyTurn(src));
  assert.ok(result && 'newSessionId' in result);
  assert.notEqual(result.newSessionId, src);
  const ids = kodaxHost.listInFlight().map((s) => s.sessionId);
  assert.ok(ids.includes(src));
  assert.ok(ids.includes(result.newSessionId));
});

test('listMerged: in-flight overrides persisted on same sessionId (no dup)', async () => {
  // 在 storage 注入 id=s_X，然后用同 id createSession 模拟"被加载到内存的 historical session"
  const sharedId = 's_shared_xyz';
  seedPersistedSession(sharedId, '/proj', 'Persisted Title');
  // createSession 自己生成 randomUUID 所以不能直接用——用 in-flight Map 模拟手工 set
  // 通过 fork 把 sharedId 拉成 in-memory（fork 从 source 拿 setting；newSessionId 由 SDK 决定）
  // 简单点：seed persisted + seed in-flight via createSession (id 不同)，验证两条都在
  // 然后单独验证 same-id 场景用直接 Map set
  const { sessionId: liveId } = kodaxHost.createSession({
    projectRoot: '/proj',
    provider: 'anthropic',
  });
  seedPersistedSession(liveId, '/proj', 'Disk-Side Title'); // 同 id 两边都有
  const merged = await kodaxHost.listMerged({ projectRoot: '/proj' });
  const liveCopies = merged.filter((m) => m.sessionId === liveId);
  assert.equal(liveCopies.length, 1, 'in-flight should dedupe persisted with same id');
  assert.equal(liveCopies[0].kind, 'in-flight', 'in-flight wins on dedup');
  // 不重叠的 historical session 也出现在结果里
  const persistedOnly = merged.filter((m) => m.sessionId === sharedId);
  assert.equal(persistedOnly.length, 1, 'persisted-only session appears');
  assert.equal(persistedOnly[0].kind, 'persisted');
});

test('rewind: unknown session returns ok:false + reason="session_not_found"', async () => {
  const result = await kodaxHost.rewind('s_nope', 0);
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'session_not_found');
});
