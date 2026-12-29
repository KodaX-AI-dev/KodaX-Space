// F045 — session 分面 (Coder / Partner) 单测。
//
// 覆盖三层关键不变量：
//   1. schema：sessionMetaSchema.surface 缺省 'code'；create/list input.surface optional。
//   2. mapper：sdkTagToSurface 把 SDK summary.tag 反推回 surface（partner-only，其余归 code）。
//   3. listPersistedSessions：从 mock summary.tag 派生每条 surface。
//   4. host.listMerged({surface})：合并 in-flight ∪ persisted 后按 surface 过滤；
//      无 tag 的历史 session 归 'code'（向后兼容）；不传 surface = 全量。

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { kodaxHost } from '../kodax/host.js';
import { runtimeHostAdapter } from '../kodax/runtime-host-adapter.js';
import { setRendererTarget } from '../ipc/push.js';
import {
  invalidatePersistedSessionCache,
  listPersistedSessions,
  readSessionsById,
  setSessionStoreImpl,
  SPACE_EPHEMERAL_SESSION_TAG,
  sdkTagToSurface,
} from '../kodax/session-store.js';
import { installSessionStoreMock, type MockSessionState } from './_helpers/session-store-mock.js';

let mockState: MockSessionState;

beforeEach(async () => {
  mockState = installSessionStoreMock();
  await kodaxHost.disposeAll();
  // listMerged / delete 不真正 push 事件，但 host 内部 emit 走 pushToRenderer——给个 no-op target。
  setRendererTarget(
    () =>
      ({
        send: () => undefined,
        isDestroyed: () => false,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any,
  );
});

afterEach(async () => {
  await kodaxHost.disposeAll();
  setRendererTarget(() => null);
  mockState.reset();
});

// ---- 1. schema 缺省 ----

test('schema: sessionMeta defaults surface to "code" when omitted', async () => {
  // sessionMetaSchema 不单独 export；通过 sessionListChannel.output（其 sessions 数组即
  // sessionMetaSchema）验 default。
  const { sessionListChannel } = await import('@kodax-space/space-ipc-schema');
  const parsed = sessionListChannel.output.parse({
    sessions: [
      {
        sessionId: 's_1',
        projectRoot: '/r',
        provider: 'anthropic',
        reasoningMode: 'auto',
        createdAt: 1,
        lastActivityAt: 1,
      },
    ],
  });
  assert.equal(parsed.sessions[0]!.surface, 'code');
});

test('schema: create/list input.surface is optional and validates the enum', async () => {
  const { sessionCreateChannel, sessionListChannel } =
    await import('@kodax-space/space-ipc-schema');
  // 缺省合法
  assert.equal(
    sessionCreateChannel.input.safeParse({ projectRoot: '/r', provider: 'anthropic' }).success,
    true,
  );
  // 显式 partner 合法
  assert.equal(
    sessionCreateChannel.input.safeParse({
      projectRoot: '/r',
      provider: 'anthropic',
      surface: 'partner',
    }).success,
    true,
  );
  // Quick Ask uses a host-only temporary marker.
  assert.equal(
    sessionCreateChannel.input.safeParse({
      projectRoot: '/r',
      provider: 'anthropic',
      ephemeral: true,
    }).success,
    true,
  );
  // 非法值被拒
  assert.equal(
    sessionCreateChannel.input.safeParse({
      projectRoot: '/r',
      provider: 'anthropic',
      surface: 'docs',
    }).success,
    false,
  );
  // list input.surface 同样 optional
  assert.equal(sessionListChannel.input.safeParse({ surface: 'partner' }).success, true);
  assert.equal(sessionListChannel.input.safeParse(undefined).success, true);
});

test('schema: promoteEphemeral validates a session id', async () => {
  const { sessionPromoteEphemeralChannel } = await import('@kodax-space/space-ipc-schema');
  assert.equal(sessionPromoteEphemeralChannel.input.safeParse({ sessionId: 's_1' }).success, true);
  assert.equal(sessionPromoteEphemeralChannel.input.safeParse({ sessionId: '' }).success, false);
});

// ---- 2. mapper ----

test('sdkTagToSurface: only "partner" maps to partner; everything else → code', () => {
  assert.equal(sdkTagToSurface('partner'), 'partner');
  assert.equal(sdkTagToSurface('code'), 'code');
  assert.equal(sdkTagToSurface(undefined), 'code'); // 历史无 tag
  assert.equal(sdkTagToSurface(''), 'code');
  assert.equal(sdkTagToSurface('something-else'), 'code'); // 未知值保守归 code
});

// ---- 3. listPersistedSessions 派生 surface ----

test('listPersistedSessions: derives surface from SDK summary.tag', async () => {
  mockState.seedTagged('s_partner', '/r', 'partner', 'doc work');
  mockState.seedTagged('s_codetag', '/r', 'code', 'coding');
  mockState.seed('s_legacy', '/r', 'old session'); // 无 tag

  const list = await listPersistedSessions({ projectRoot: '/r' });
  const bySid = new Map(list.map((s) => [s.sessionId, s.surface]));
  assert.equal(bySid.get('s_partner'), 'partner');
  assert.equal(bySid.get('s_codetag'), 'code');
  assert.equal(bySid.get('s_legacy'), 'code'); // 向后兼容
});

test('listPersistedSessions: hides ephemeral tagged sessions', async () => {
  mockState.seedTagged('s_quick', '/r', SPACE_EPHEMERAL_SESSION_TAG, 'quick ask');
  mockState.seedTagged('s_legacy_quick', '/r', 'quick-ask', 'quick ask');
  mockState.seedTagged('s_code', '/r', 'code', 'coding');

  const list = await listPersistedSessions({ projectRoot: '/r' });
  assert.deepEqual(
    list.map((s) => s.sessionId),
    ['s_code'],
  );
});

test('listPersistedSessions: ACP placeholders do not consume the visible session limit', async () => {
  for (let index = 0; index < 240; index += 1) {
    mockState.seedSurface(`acp-${index}`, '/r', 'acp', 'ACP Session');
  }
  for (let index = 0; index < 205; index += 1) {
    mockState.seed(`code-${index}`, '/r', `Real session ${index}`);
  }

  const list = await listPersistedSessions({ projectRoot: '/r' });

  assert.equal(list.length, 200);
  assert.equal(
    list.some((session) => session.title === 'ACP Session'),
    false,
  );
  assert.deepEqual(
    list.slice(0, 3).map((session) => session.sessionId),
    ['code-0', 'code-1', 'code-2'],
  );
});

test('listPersistedSessions: cursor pagination continues until it finds the visible limit', async () => {
  mockState.setCursorPaginationEnabled(true);
  for (let index = 0; index < 740; index += 1) {
    mockState.seedSurface(`acp-page-${index}`, '/r', 'acp', 'ACP Session');
  }
  for (let index = 0; index < 205; index += 1) {
    mockState.seed(`code-page-${index}`, '/r', `Real session ${index}`);
  }

  const list = await listPersistedSessions({ projectRoot: '/r', limit: 201 });

  assert.equal(list.length, 201);
  assert.equal(
    list.every((session) => session.surface === 'code'),
    true,
  );
  assert.equal(mockState.listCallCount(), 2);
});

test('listPersistedSessions: SDK 0.7.66 falls back when a full first page has no cursor', async () => {
  for (let index = 0; index < 740; index += 1) {
    mockState.seedSurface(`legacy-acp-${index}`, '/r', 'acp', 'ACP Session');
  }
  for (let index = 0; index < 205; index += 1) {
    mockState.seed(`legacy-code-${index}`, '/r', `Real session ${index}`);
  }

  const list = await listPersistedSessions({ projectRoot: '/r', limit: 201 });

  assert.equal(list.length, 201);
  assert.equal(
    list.every((session) => session.surface === 'code'),
    true,
  );
  assert.equal(mockState.listCallCount(), 2);
});

test('listPersistedSessions: explicit limits apply after filtering non-interactive surfaces', async () => {
  mockState.seedSurface('acp-1', '/r', 'acp', 'ACP Session');
  mockState.seed('code-1', '/r', 'First real session');
  mockState.seedSurface('acp-2', '/r', 'acp', 'ACP Session');
  mockState.seed('code-2', '/r', 'Second real session');

  const list = await listPersistedSessions({ projectRoot: '/r', limit: 1 });
  assert.deepEqual(
    list.map((session) => session.sessionId),
    ['code-1'],
  );
});

test('listPersistedSessions: limits apply after Coder/Partner surface filtering', async () => {
  for (let index = 0; index < 240; index += 1) {
    mockState.seedTagged(`code-${index}`, '/r', 'code', `Code ${index}`);
  }
  for (let index = 0; index < 205; index += 1) {
    mockState.seedTagged(`partner-${index}`, '/r', 'partner', `Partner ${index}`);
  }

  const list = await listPersistedSessions({ projectRoot: '/r', surface: 'partner' });

  assert.equal(list.length, 200);
  assert.equal(
    list.every((session) => session.surface === 'partner'),
    true,
  );
  assert.deepEqual(
    list.slice(0, 3).map((session) => session.sessionId),
    ['partner-0', 'partner-1', 'partner-2'],
  );
  assert.equal(mockState.listCallCount(), 1);
});

test('listPersistedSessions: sidebar scopes share one global snapshot and cache empty results', async () => {
  mockState.seed('code-a', '/a', 'Code A');
  mockState.seed('code-b', '/b', 'Code B');

  const firstA = await listPersistedSessions({ projectRoot: '/a', surface: 'partner' });
  const firstB = await listPersistedSessions({ projectRoot: '/b', surface: 'code' });
  const secondA = await listPersistedSessions({ projectRoot: '/a', surface: 'partner' });

  assert.deepEqual(firstA, []);
  assert.deepEqual(secondA, []);
  assert.deepEqual(
    firstB.map((session) => session.sessionId),
    ['code-b'],
  );
  assert.equal(mockState.listCallCount(), 1);
});

test('listPersistedSessions: session watcher invalidates shared and scoped caches', async () => {
  mockState.seed('code-a', '/a', 'Code A');
  assert.deepEqual(
    (await listPersistedSessions({ projectRoot: '/a', surface: 'code' })).map(
      (session) => session.sessionId,
    ),
    ['code-a'],
  );
  assert.equal(mockState.listCallCount(), 1);

  mockState.seed('code-a-2', '/a', 'Code A2');
  assert.deepEqual(
    (await listPersistedSessions({ projectRoot: '/a', surface: 'code' })).map(
      (session) => session.sessionId,
    ),
    ['code-a', 'code-a-2'],
  );
  assert.equal(mockState.listCallCount(), 2);
});

// ---- 4. host.createSession + listMerged 过滤 ----

test('createSession: defaults surface to "code" and persists explicit surface', () => {
  const a = kodaxHost.createSession({ projectRoot: '/r', provider: 'anthropic' });
  assert.equal(kodaxHost.get(a.sessionId)?.surface, 'code');
  const b = kodaxHost.createSession({
    projectRoot: '/r',
    provider: 'anthropic',
    surface: 'partner',
  });
  assert.equal(kodaxHost.get(b.sessionId)?.surface, 'partner');
});

test('listMerged({surface}): filters in-flight sessions by surface', async () => {
  kodaxHost.createSession({ projectRoot: '/r', provider: 'anthropic' }); // code
  kodaxHost.createSession({ projectRoot: '/r', provider: 'anthropic', surface: 'partner' });

  const all = await kodaxHost.listMerged();
  assert.equal(all.length, 2);

  const coder = await kodaxHost.listMerged({ surface: 'code' });
  assert.equal(coder.length, 1);
  assert.equal(coder[0]!.surface, 'code');

  const partner = await kodaxHost.listMerged({ surface: 'partner' });
  assert.equal(partner.length, 1);
  assert.equal(partner[0]!.surface, 'partner');
});

test('listMerged: hides in-flight ephemeral sessions', async () => {
  kodaxHost.createSession({ projectRoot: '/r', provider: 'anthropic', ephemeral: true });
  const visible = kodaxHost.createSession({ projectRoot: '/r', provider: 'anthropic' });

  const all = await kodaxHost.listMerged();
  assert.deepEqual(
    all.map((m) => m.sessionId),
    [visible.sessionId],
  );
});

test('promoteEphemeral: asks the shared Host to promote a hidden Session back to Coder', async (t) => {
  const promote = t.mock.method(runtimeHostAdapter, 'promoteSession', async () => undefined);
  mockState.seedTagged('s_tmp', '/r', SPACE_EPHEMERAL_SESSION_TAG, 'quick ask');
  kodaxHost.createSession({
    projectRoot: '/r',
    provider: 'anthropic',
    ephemeral: true,
    existingSessionId: 's_tmp',
  });

  const promoted = await kodaxHost.promoteEphemeral('s_tmp');
  assert.equal(promoted, true);
  assert.equal(kodaxHost.get('s_tmp')?.ephemeral, false);
  assert.deepEqual(promote.mock.calls[0]?.arguments, ['s_tmp', 'code']);
});

test('listMerged({surface}): filters persisted (tag-derived) sessions and treats untagged as code', async () => {
  mockState.seedTagged('s_p', '/r', 'partner');
  mockState.seed('s_legacy', '/r'); // 无 tag → code

  const partner = await kodaxHost.listMerged({ surface: 'partner' });
  assert.deepEqual(
    partner.map((m) => m.sessionId),
    ['s_p'],
  );

  const coder = await kodaxHost.listMerged({ surface: 'code' });
  assert.deepEqual(coder.map((m) => m.sessionId).sort(), ['s_legacy']);

  // 不传 surface = 全量（含历史无 tag 的）
  const all = await kodaxHost.listMerged();
  assert.equal(all.length, 2);
});

test('global search shares the sidebar snapshot even when more than a page exists', async () => {
  mockState.setCursorPaginationEnabled(true);
  for (let i = 0; i < 550; i++) mockState.seed('snap' + i, '/r', 'session ' + i);
  await listPersistedSessions({ projectRoot: '/r', surface: 'code' });
  const sessions = await listPersistedSessions({ surface: 'code', limit: 50000 });
  assert.equal(sessions.length, 550);
  assert.equal(mockState.listCallCount(), 1);
});

test('selecting older sessions reads by id, preserving scope, without enumerating history', async () => {
  const calls: string[] = [];
  setSessionStoreImpl({
    listSessions: async () => {
      throw new Error('unexpected history scan');
    },
    readSessionSummary: async (id) => {
      calls.push(id);
      return {
        id,
        title: id,
        msgCount: 1,
        tag: id === 'partner' ? 'partner' : 'code',
        runtimeInfo: { workspaceRoot: '/r', surface: id === 'acp' ? 'acp' : 'code' },
      };
    },
    loadSession: async () => null,
    deleteSession: async () => ({ ok: true }),
    watchSessions: () => ({ close() {} }),
  });
  const rows = await readSessionsById(['one', 'acp', 'partner'], 'code');
  assert.deepEqual(
    rows.map((row) => row.sessionId),
    ['one'],
  );
  assert.deepEqual(calls, ['one', 'acp', 'partner']);
});

test('a single changed session refreshes the sidebar and search without enumerating history', async () => {
  let scans = 0;
  const row = (id: string, day: number) => ({
    id,
    title: id,
    msgCount: 1,
    lastMessageAt: `2026-01-0${day}T00:00:00Z`,
    runtimeInfo: { workspaceRoot: '/r', surface: 'code' },
  });
  const records = new Map([
    ['a', row('a', 2)],
    ['b', row('b', 1)],
  ]);
  const reads: string[] = [];
  setSessionStoreImpl({
    listSessions: async () => {
      scans++;
      return [...records.values()].sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt));
    },
    readSessionSummary: async (id) => {
      reads.push(id);
      return records.get(id) ?? null;
    },
    loadSession: async () => null,
    deleteSession: async () => ({ ok: true }),
    watchSessions: () => ({ close() {} }),
  });
  const recent = () => listPersistedSessions({ projectRoot: '/r', surface: 'code', limit: 1 });
  const all = () => listPersistedSessions({ surface: 'code', limit: 50000 });
  assert.equal((await recent())[0]?.sessionId, 'a');
  records.set('b', { ...row('b', 3), title: 'Changed' });
  invalidatePersistedSessionCache('b');
  const [sidebar, search] = await Promise.all([recent(), all()]);
  assert.equal(sidebar[0]?.title, 'Changed');
  assert.deepEqual(
    search.map((s) => s.sessionId),
    ['b', 'a'],
  );
  assert.equal(scans, 1);
  assert.deepEqual(reads, ['b']);
  records.delete('b');
  records.set('c', row('c', 4));
  invalidatePersistedSessionCache('b');
  invalidatePersistedSessionCache('c');
  assert.deepEqual(
    (await all()).map((s) => s.sessionId),
    ['c', 'a'],
  );
  assert.equal(scans, 1);
});

test('a change during an ID refresh cannot cache stale surface membership', async () => {
  let tag = 'code';
  const row = () => ({ id: 'moved', title: 'Live', msgCount: 1, tag });
  setSessionStoreImpl({
    listSessions: async () => [row()],
    readSessionSummary: async () => {
      const captured = row();
      if (tag === 'code') {
        tag = 'partner';
        invalidatePersistedSessionCache('moved');
      }
      return captured;
    },
    loadSession: async () => null,
    deleteSession: async () => ({ ok: true }),
    watchSessions: () => ({ close() {} }),
  });
  const coder = () => listPersistedSessions({ surface: 'code', limit: 50000 });
  assert.equal((await coder()).length, 1);
  invalidatePersistedSessionCache('moved');
  await coder();
  assert.deepEqual(await coder(), []);
  const partner = await listPersistedSessions({ surface: 'partner', limit: 50000 });
  assert.equal(partner[0]?.sessionId, 'moved');
});

test('a capped global scan does not mark a complete project scan limited', async () => {
  const { listPersistedSessionPage } = await import('../kodax/session-store.js');
  const elsewhere = { id: 'other', msgCount: 1, runtimeInfo: { workspaceRoot: '/else' } };
  setSessionStoreImpl({
    listSessions: async (opts) => (opts?.projectRoot ? [] : Array(50000).fill(elsewhere)),
    loadSession: async () => null,
    deleteSession: async () => ({ ok: true }),
    watchSessions: () => ({ close() {} }),
  });
  assert.equal(
    (await listPersistedSessionPage({ projectRoot: '/r', surface: 'code', limit: 50000 })).limited,
    false,
  );
  assert.equal(
    (await listPersistedSessionPage({ surface: 'partner', limit: 50000 })).limited,
    true,
  );
});
