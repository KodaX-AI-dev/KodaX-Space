import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { useAppStore } from '../../renderer/src/store/appStore.js';
import {
  installProductItemContent,
  productTranscriptSnapshot,
  replaceProductSessionView,
} from '../../renderer/src/store/productSessionView.js';
import { runtimeTerminalEvidenceCandidates } from '../../renderer/src/store/runtimeProjectionState.js';
import {
  activateSessionHistoryPaging,
  convergeNewestSessionHistory,
  deactivateSessionHistoryPaging,
  hasReadySessionHistory,
  historyPhaseAllowsRuntimeObservation,
  invalidateSessionHistoryPaging,
  loadOlderSessionHistory,
  loadSessionHistoryEdge,
  openLocatedHistory,
  PREPEND_ANCHOR_CORRECTION_FRAME_OFFSETS,
  preservesPrependAnchorForBoundaryInput,
  reconcileTerminalSessionHistory,
  revalidateNewestSessionHistory,
  resetSessionHistoryPagingLifecycle,
  restoreNewestSessionHistory,
  returnToLatestSessionHistory,
  sessionHistoryPagingSnapshot,
  wakeWaitingSessionHistory,
} from '../../renderer/src/shell/sessionHistoryPaging.js';

test('terminal history dedupes same-Run profile/snapshot repeats but admits another Run at the same cursor', async () => {
  const sessionId = 'history-paging-terminal-evidence';
  useAppStore.setState({
    sessions: [
      {
        sessionId,
        projectRoot: '/project',
        provider: 'mock',
        reasoningMode: 'auto',
        permissionMode: 'accept-edits',
        agentMode: 'ama',
        surface: 'code',
        createdAt: 1_000,
        lastActivityAt: 1_000,
      },
    ],
    currentSessionId: sessionId,
    userMessagesBySession: {},
  });
  let calls = 0;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      kodaxSpace: {
        invoke: mockHistoryInvoke(async () => {
          calls += 1;
          return {
            ok: true as const,
            data: {
              items: [],
              page: { outcome: 'ready' as const },
              productItems: [
                { id: 'item-0', type: 'user' as const, text: 'query' },
                {
                  id: 'item-1',
                  type: 'assistant' as const,
                  text: calls === 1 ? 'answer missing its tail' : 'complete answer tail',
                },
              ],
            },
          };
        }),
      },
    },
  });

  await restoreNewestSessionHistory(sessionId, 'code');
  const connection = {
    state: 'ready' as const,
    changedAt: 1,
    stale: false,
    runtimeId: 'rt_1',
    capabilities: [],
  };
  const terminalRun = {
    runId: 'run_terminal',
    sessionId,
    phase: 'completed' as const,
    completedAt: 2,
  };
  const profileEvidence = runtimeTerminalEvidenceCandidates(
    {
      connection,
      profile: {
        connection,
        projectionRevision: 1,
        cursor: { runtimeId: 'rt_1', seq: 5 },
        sessions: [
          {
            sessionId,
            surface: 'code',
            createdAt: 1,
            lastActivityAt: 2,
            queuedRuns: [],
            lastTerminalRun: terminalRun,
          },
        ],
        interactions: [],
        notifications: [],
      },
      liveBySession: {},
    },
    sessionId,
  )[0];
  assert.notEqual(profileEvidence, undefined);
  await reconcileTerminalSessionHistory(profileEvidence!);

  const snapshotEvidence = runtimeTerminalEvidenceCandidates(
    {
      connection,
      profile: null,
      liveBySession: {
        [sessionId]: {
          sessionId,
          projectionRevision: 2,
          cursor: { runtimeId: 'rt_1', seq: 6 },
          transcriptRevision: 'terminal-transcript',
          queuedRuns: [],
          activeTools: [],
          todos: [],
          queuedInputs: [],
          interactions: [],
          lastTerminalRun: terminalRun,
        },
      },
    },
    sessionId,
  )[0];
  assert.notEqual(snapshotEvidence, undefined);
  await reconcileTerminalSessionHistory(snapshotEvidence!);
  await reconcileTerminalSessionHistory({
    ...snapshotEvidence!,
    runId: 'run_next_terminal',
  });
  await reconcileTerminalSessionHistory({
    ...snapshotEvidence!,
    runId: 'run_next_terminal',
  });

  assert.equal(calls, 3);
  assert.deepEqual(assistantTexts(sessionId), ['complete answer tail']);
});

test('terminal evidence before first history is satisfied by that first post-terminal read', async () => {
  const sessionId = 'history-paging-terminal-before-history';
  useAppStore.setState({
    sessions: [
      {
        sessionId,
        projectRoot: '/project',
        provider: 'mock',
        reasoningMode: 'auto',
        permissionMode: 'accept-edits',
        agentMode: 'ama',
        surface: 'code',
        createdAt: 1_000,
        lastActivityAt: 1_000,
      },
    ],
    currentSessionId: sessionId,
    userMessagesBySession: {},
  });
  let calls = 0;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      kodaxSpace: {
        invoke: mockHistoryInvoke(async () => {
          calls += 1;
          return {
            ok: true as const,
            data: {
              items: [],
              page: { outcome: 'ready' as const },
              productItems: [
                { id: 'item-1', type: 'assistant' as const, text: 'complete post-terminal answer' },
              ],
            },
          };
        }),
      },
    },
  });

  const terminalEvidence = {
    sessionId,
    runtimeId: 'rt_1',
    runId: 'run_terminal',
    phase: 'completed' as const,
    cursorSeq: 9,
    transcriptRevision: 'transcript-terminal',
  };
  await reconcileTerminalSessionHistory(terminalEvidence);
  assert.equal(calls, 0);
  await restoreNewestSessionHistory(sessionId, 'code');
  await reconcileTerminalSessionHistory(terminalEvidence);

  assert.equal(calls, 1, 'the initial post-terminal history read also satisfies reconciliation');
  assert.equal(assistantTexts(sessionId)[0], 'complete post-terminal answer');
});

test('terminal evidence overtaking an in-flight newest read restarts from newest once', async () => {
  const sessionId = 'history-paging-terminal-overtakes-read';
  useAppStore.setState({
    sessions: [
      {
        sessionId,
        projectRoot: '/project',
        provider: 'mock',
        reasoningMode: 'auto',
        permissionMode: 'accept-edits',
        agentMode: 'ama',
        surface: 'code',
        createdAt: 1_000,
        lastActivityAt: 1_000,
      },
    ],
    currentSessionId: sessionId,
    userMessagesBySession: {},
  });
  let calls = 0;
  let resolveStale!: (value: {
    readonly ok: true;
    readonly data: Readonly<Record<string, unknown>>;
  }) => void;
  const stale = new Promise<Parameters<typeof resolveStale>[0]>((resolve) => {
    resolveStale = resolve;
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      kodaxSpace: {
        invoke: mockHistoryInvoke(async () => {
          calls += 1;
          if (calls === 1) return stale;
          return {
            ok: true as const,
            data: {
              items: [],
              page: { outcome: 'ready' as const },
              productItems: [{ id: 'item-1', type: 'assistant' as const, text: 'terminal tail' }],
            },
          };
        }),
      },
    },
  });

  const initial = restoreNewestSessionHistory(sessionId, 'code');
  const reconciliation = reconcileTerminalSessionHistory({
    sessionId,
    runtimeId: 'rt_1',
    runId: 'run_terminal',
    phase: 'completed',
    cursorSeq: 9,
  });
  resolveStale({
    ok: true,
    data: {
      items: [],
      page: { outcome: 'ready' as const },
      productItems: [{ id: 'item-1', type: 'assistant', text: 'stale tail' }],
    },
  });
  await Promise.all([initial, reconciliation]);
  const deadline = Date.now() + 2_000;
  while (calls < 2 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  assert.equal(calls, 2);
  assert.deepEqual(assistantTexts(sessionId), ['terminal tail']);
});

test('a history request settles only terminal evidence present when that request started', async () => {
  const sessionId = 'history-paging-terminal-request-scope';
  useAppStore.setState({
    sessions: [
      {
        sessionId,
        projectRoot: '/project',
        provider: 'mock',
        reasoningMode: 'auto',
        permissionMode: 'accept-edits',
        agentMode: 'ama',
        surface: 'code',
        createdAt: 1_000,
        lastActivityAt: 1_000,
      },
    ],
    currentSessionId: sessionId,
    userMessagesBySession: {},
  });
  let calls = 0;
  let resolveRunARead!: (value: {
    readonly ok: true;
    readonly data: Readonly<Record<string, unknown>>;
  }) => void;
  const runARead = new Promise<Parameters<typeof resolveRunARead>[0]>((resolve) => {
    resolveRunARead = resolve;
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      kodaxSpace: {
        invoke: mockHistoryInvoke(async () => {
          calls += 1;
          if (calls === 1) {
            return {
              ok: true as const,
              data: {
                items: [],
                page: { outcome: 'ready' as const },
                productItems: [{ id: 'item-1', type: 'assistant' as const, text: 'baseline' }],
              },
            };
          }
          if (calls === 2) return runARead;
          return {
            ok: true as const,
            data: {
              items: [],
              page: { outcome: 'ready' as const },
              productItems: [
                { id: 'item-1', type: 'assistant' as const, text: 'both terminal runs persisted' },
              ],
            },
          };
        }),
      },
    },
  });

  await restoreNewestSessionHistory(sessionId, 'code');
  const runAReconciliation = reconcileTerminalSessionHistory({
    sessionId,
    runtimeId: 'rt_1',
    runId: 'run_a',
    phase: 'completed',
    cursorSeq: 10,
  });
  const deadline = Date.now() + 2_000;
  while (calls < 2 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(calls, 2);
  const runBReconciliation = reconcileTerminalSessionHistory({
    sessionId,
    runtimeId: 'rt_1',
    runId: 'run_b',
    phase: 'completed',
    cursorSeq: 11,
    transcriptRevision: 'transcript-2',
  });
  resolveRunARead({
    ok: true,
    data: {
      items: [],
      page: { outcome: 'ready' as const },
      productItems: [{ id: 'item-1', type: 'assistant', text: 'only run A persisted' }],
    },
  });
  await Promise.all([runAReconciliation, runBReconciliation]);
  const retryDeadline = Date.now() + 2_000;
  while (calls < 3 && Date.now() < retryDeadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  assert.equal(calls, 3);
  assert.equal(assistantTexts(sessionId)[0], 'both terminal runs persisted');
  await reconcileTerminalSessionHistory({
    sessionId,
    runtimeId: 'rt_1',
    runId: 'run_b',
    phase: 'completed',
    cursorSeq: 12,
    transcriptRevision: 'transcript-2',
  });
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(calls, 3, 'repeat evidence cannot trigger another read');
});

test('a failed terminal newest-history read retries automatically and completes exactly once', async () => {
  const sessionId = 'history-paging-terminal-auto-retry';
  useAppStore.setState({
    sessions: [
      {
        sessionId,
        projectRoot: '/project',
        provider: 'mock',
        reasoningMode: 'auto',
        permissionMode: 'accept-edits',
        agentMode: 'ama',
        surface: 'code',
        createdAt: 1_000,
        lastActivityAt: 1_000,
      },
    ],
    currentSessionId: sessionId,
    userMessagesBySession: {},
  });
  let calls = 0;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      kodaxSpace: {
        invoke: mockHistoryInvoke(async () => {
          calls += 1;
          if (calls === 2) throw new Error('transient terminal history failure');
          return {
            ok: true as const,
            data: {
              items: [],
              page: { outcome: 'ready' as const },
              productItems: [
                {
                  id: 'item-1',
                  type: 'assistant' as const,
                  text: calls === 1 ? 'answer missing tail' : 'complete terminal answer',
                },
              ],
            },
          };
        }),
      },
    },
  });

  await restoreNewestSessionHistory(sessionId, 'code');
  await assert.rejects(
    reconcileTerminalSessionHistory({
      sessionId,
      runtimeId: 'rt_1',
      runId: 'run_terminal',
      phase: 'completed',
      cursorSeq: 9,
    }),
    /transient terminal history failure/,
  );
  const deadline = Date.now() + 2_000;
  while (calls < 3 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  assert.equal(calls, 3);
  assert.equal(assistantTexts(sessionId)[0], 'complete terminal answer');

  await reconcileTerminalSessionHistory({
    sessionId,
    runtimeId: 'rt_1',
    runId: 'run_terminal',
    phase: 'completed',
    cursorSeq: 9,
  });
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(calls, 3, 'duplicate terminal evidence must not schedule another canonical read');
});

test('snapshot-first terminal evidence is not repeated when the profile arrives later', async () => {
  const sessionId = 'history-paging-terminal-snapshot-first';
  useAppStore.setState({
    sessions: [
      {
        sessionId,
        projectRoot: '/project',
        provider: 'mock',
        reasoningMode: 'auto',
        permissionMode: 'accept-edits',
        agentMode: 'ama',
        surface: 'code',
        createdAt: 1_000,
        lastActivityAt: 1_000,
      },
    ],
    currentSessionId: sessionId,
    userMessagesBySession: {},
  });
  let calls = 0;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      kodaxSpace: {
        invoke: mockHistoryInvoke(async () => {
          calls += 1;
          return {
            ok: true as const,
            data: {
              items: [],
              page: { outcome: 'ready' as const },
              productItems: [
                {
                  id: 'item-1',
                  type: 'assistant' as const,
                  text: calls === 1 ? 'answer missing tail' : 'complete answer tail',
                },
              ],
            },
          };
        }),
      },
    },
  });

  await restoreNewestSessionHistory(sessionId, 'code');
  await reconcileTerminalSessionHistory({
    sessionId,
    runtimeId: 'rt_1',
    runId: 'run_terminal',
    phase: 'completed',
    cursorSeq: 9,
    transcriptRevision: 'transcript-terminal',
  });
  assert.equal(calls, 2);
  assert.deepEqual(assistantTexts(sessionId), ['complete answer tail']);
  await reconcileTerminalSessionHistory({
    sessionId,
    runtimeId: 'rt_1',
    runId: 'run_terminal',
    phase: 'completed',
    cursorSeq: 10,
  });
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(calls, 2);
  assert.equal(assistantTexts(sessionId)[0], 'complete answer tail');
});

test('a terminal Run with no new conversation rows performs one authoritative history read', async () => {
  const sessionId = 'history-paging-terminal-unchanged';
  useAppStore.setState({
    sessions: [
      {
        sessionId,
        projectRoot: '/project',
        provider: 'mock',
        reasoningMode: 'auto',
        permissionMode: 'accept-edits',
        agentMode: 'ama',
        surface: 'code',
        createdAt: 1_000,
        lastActivityAt: 1_000,
      },
    ],
    currentSessionId: sessionId,
    userMessagesBySession: {},
  });
  let calls = 0;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      kodaxSpace: {
        invoke: mockHistoryInvoke(async () => {
          calls += 1;
          return {
            ok: true as const,
            data: {
              items: [],
              page: { outcome: 'ready' as const },
              productItems: [
                { id: 'item-1', type: 'assistant' as const, text: 'unchanged canonical answer' },
              ],
            },
          };
        }),
      },
    },
  });

  await restoreNewestSessionHistory(sessionId, 'code');
  await reconcileTerminalSessionHistory({
    sessionId,
    runtimeId: 'rt_1',
    runId: 'run_terminal',
    phase: 'completed',
    cursorSeq: 9,
  });
  assert.equal(calls, 2);
  await new Promise((resolve) => setTimeout(resolve, 450));
  assert.equal(calls, 2, 'unchanged terminal history must not start a polling loop');
  assert.equal(assistantTexts(sessionId)[0], 'unchanged canonical answer');
});

test('each terminal Run reads the newest page once and joins it to the transcript', async () => {
  const sessionId = 'history-paging-terminal-older-window';
  useAppStore.setState({
    sessions: [
      {
        sessionId,
        projectRoot: '/project',
        provider: 'mock',
        reasoningMode: 'auto',
        permissionMode: 'accept-edits',
        agentMode: 'ama',
        surface: 'code',
        createdAt: 1_000,
        lastActivityAt: 1_000,
      },
    ],
    currentSessionId: sessionId,
    userMessagesBySession: {},
  });
  let calls = 0;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      kodaxSpace: {
        invoke: mockHistoryInvoke(async () => {
          calls += 1;
          return {
            ok: true as const,
            data: {
              items: [],
              productItems: [{ id: 'older-row', type: 'user' as const, text: 'older row' }],
              page: { outcome: 'ready' as const, nextCursor: 'older-cursor' },
            },
          };
        }),
      },
    },
  });

  await restoreNewestSessionHistory(sessionId, 'code');
  await reconcileTerminalSessionHistory({
    sessionId,
    runtimeId: 'rt_1',
    runId: 'run_newer_terminal',
    phase: 'completed',
    cursorSeq: 20,
  });
  await reconcileTerminalSessionHistory({
    sessionId,
    runtimeId: 'rt_1',
    runId: 'run_old_terminal',
    phase: 'completed',
    cursorSeq: 10,
  });

  assert.equal(calls, 3);
  assert.deepEqual(
    productTranscriptSnapshot(sessionId)?.items.map((item) => item.id),
    ['older-row'],
  );
});

const originalWindow = globalThis.window;

function mockHistoryInvoke<T extends (...args: never[]) => unknown>(handler: T) {
  return async (channel: string, input: unknown) => {
    const invoke = handler as unknown as (...args: readonly unknown[]) => unknown;
    const result = (await invoke(channel, input)) as {
      readonly ok: boolean;
      readonly data?: Readonly<Record<string, unknown>>;
      readonly [key: string]: unknown;
    };
    if (!result.ok || result.data === undefined) return result;
    const owner = input as { readonly sessionId: string; readonly requestId: string };
    return {
      ...result,
      data: {
        ...result.data,
        sessionId: owner.sessionId,
        requestId: owner.requestId,
      },
    };
  };
}

function withoutHistoryRequestId(input: unknown): Readonly<Record<string, unknown>> {
  const owned = input as Readonly<Record<string, unknown>>;
  assert.equal(typeof owned.requestId, 'string');
  const { requestId: _requestId, ...rest } = owned;
  return rest;
}

afterEach(() => {
  for (const sessionId of [
    'history-paging-resync',
    'history-paging-large-turn',
    'history-paging-active-older-page',
    'history-paging-leading-partial',
    'history-paging-runtime-startup',
    'history-paging-deactivate',
    'history-paging-reactivate',
    'history-paging-same-turn',
    'history-paging-live-window',
    'history-paging-uncertain-cache',
    'history-paging-invalidated-cache',
    'history-paging-invalidation-race',
    'history-paging-invalidated-continuation',
    'history-paging-invalidated-active-continuation',
    'history-paging-warning-race',
    'history-paging-active-warning-refresh',
    'history-paging-active-warning-overtaken',
    'history-paging-partial-reactivation-overtaken',
    'history-paging-invalidated-reactivation-overtaken',
    'history-paging-older-warning-window',
    'history-paging-foreign-owner',
    'history-paging-terminal-prunes-never-folded',
    'history-paging-partial-terminal-keeps-live',
    'history-paging-turnid-presence',
    'history-paging-turnid-race-in',
    'history-paging-turnid-structural',
    'history-paging-turnid-absent-fail-open',
    'history-paging-turnid-source-advancing',
  ]) {
    deactivateSessionHistoryPaging(sessionId);
  }
  resetSessionHistoryPagingLifecycle();
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: originalWindow,
  });
});

test('history response with foreign Session/request ownership is rejected before store install', async () => {
  const sessionId = 'history-paging-foreign-owner';
  useAppStore.setState({
    sessions: [
      {
        sessionId,
        projectRoot: '/project',
        provider: 'mock',
        reasoningMode: 'auto',
        permissionMode: 'accept-edits',
        agentMode: 'ama',
        surface: 'code',
        createdAt: 1_000,
        lastActivityAt: 1_000,
      },
    ],
    currentSessionId: sessionId,
    userMessagesBySession: {},
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      kodaxSpace: {
        invoke: async () => ({
          ok: true as const,
          data: {
            sessionId: 'foreign-session',
            requestId: 'foreign-request',
            items: [],
            page: { outcome: 'ready' as const },
            productItems: [
              { id: 'item-0', type: 'user' as const, text: 'must never be installed' },
            ],
          },
        }),
      },
    },
  });

  await assert.rejects(
    restoreNewestSessionHistory(sessionId, 'code'),
    /history response ownership mismatch/i,
  );
  assert.equal(sessionHistoryPagingSnapshot(sessionId).phase, 'error');
  assert.deepEqual(userTexts(sessionId), []);
});

test('a hung history IPC times out and releases the observation gate', async (t) => {
  const sessionId = 'history-paging-timeout';
  t.mock.timers.enable({ apis: ['setTimeout'] });
  useAppStore.setState({
    sessions: [
      {
        sessionId,
        projectRoot: '/project',
        provider: 'mock',
        reasoningMode: 'auto',
        permissionMode: 'accept-edits',
        agentMode: 'ama',
        surface: 'code',
        createdAt: 1_000,
        lastActivityAt: 1_000,
      },
    ],
    currentSessionId: sessionId,
    userMessagesBySession: {},
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      kodaxSpace: {
        invoke: async () => await new Promise<never>(() => {}),
      },
    },
  });

  let rejection: unknown;
  void restoreNewestSessionHistory(sessionId, 'code').catch((error: unknown) => {
    rejection = error;
  });
  await Promise.resolve();
  t.mock.timers.tick(10_001);
  await new Promise<void>((resolve) => setImmediate(resolve));

  assert.match(rejection instanceof Error ? rejection.message : '', /timed out after 10s/);
  assert.equal(sessionHistoryPagingSnapshot(sessionId).phase, 'error');
});

test('resetSessionView synchronously clears paging authority before a project switch', async () => {
  const sessionId = 'history-paging-project-reset';
  const session = {
    sessionId,
    projectRoot: '/project-a',
    provider: 'mock',
    reasoningMode: 'auto' as const,
    permissionMode: 'accept-edits' as const,
    agentMode: 'ama' as const,
    surface: 'code' as const,
    createdAt: 1_000,
    lastActivityAt: 1_000,
  };
  useAppStore.setState({
    sessions: [session],
    currentSessionId: sessionId,
    userMessagesBySession: {},
  });
  let calls = 0;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      kodaxSpace: {
        invoke: mockHistoryInvoke(async () => {
          calls += 1;
          return {
            ok: true as const,
            data: {
              items: [],
              page: { outcome: 'ready' as const },
              productItems: [
                {
                  id: 'item-0',
                  type: 'user' as const,
                  text: calls === 1 ? 'project A canonical' : 'project B canonical',
                },
              ],
            },
          };
        }),
      },
    },
  });

  await restoreNewestSessionHistory(sessionId, 'code');
  useAppStore.getState().appendUserMessage(sessionId, 'project A live tail', 2_000);
  assert.equal(hasReadySessionHistory(sessionId), true);

  useAppStore.getState().resetSessionView();
  assert.deepEqual(sessionHistoryPagingSnapshot(sessionId), { phase: 'idle', hasMore: false });
  assert.equal(hasReadySessionHistory(sessionId), false);

  useAppStore.setState({
    sessions: [{ ...session, projectRoot: '/project-b' }],
    currentSessionId: sessionId,
  });
  useAppStore.getState().appendUserMessage(sessionId, 'project B live tail', 3_000);
  await restoreNewestSessionHistory(sessionId, 'code');

  assert.equal(calls, 2);
  assert.deepEqual(userTexts(sessionId), ['project B canonical']);
});

test('ready history revalidates on reactivation without blanking or accepting a stale generation', async () => {
  const sessionId = 'history-paging-ready-revalidation';
  useAppStore.setState({
    sessions: [
      {
        sessionId,
        projectRoot: '/project',
        provider: 'mock',
        reasoningMode: 'auto',
        permissionMode: 'accept-edits',
        agentMode: 'ama',
        surface: 'code',
        createdAt: 1_000,
        lastActivityAt: 1_000,
      },
    ],
    currentSessionId: sessionId,
    userMessagesBySession: {},
  });
  type ReadyResponse = {
    ok: true;
    data: {
      items: [];
      page: { outcome: 'ready' };
      productItems: Array<{ id: string; type: 'user'; text: string }>;
    };
  };
  let resolveStale!: (response: ReadyResponse) => void;
  let resolveFresh!: (response: ReadyResponse) => void;
  const stale = new Promise<ReadyResponse>((resolve) => {
    resolveStale = resolve;
  });
  const fresh = new Promise<ReadyResponse>((resolve) => {
    resolveFresh = resolve;
  });
  let calls = 0;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      kodaxSpace: {
        invoke: mockHistoryInvoke(async () => {
          calls += 1;
          if (calls === 1) {
            return {
              ok: true as const,
              data: {
                items: [],
                page: { outcome: 'ready' as const },
                productItems: [{ id: 'item-0', type: 'user' as const, text: 'cached' }],
              },
            };
          }
          return calls === 2 ? stale : fresh;
        }),
      },
    },
  });

  await restoreNewestSessionHistory(sessionId, 'code');
  deactivateSessionHistoryPaging(sessionId);
  activateSessionHistoryPaging(sessionId);
  const staleRevalidation = revalidateNewestSessionHistory(sessionId, 'code');
  assert.equal(sessionHistoryPagingSnapshot(sessionId).phase, 'ready');
  assert.equal(userTexts(sessionId)[0], 'cached');

  deactivateSessionHistoryPaging(sessionId);
  activateSessionHistoryPaging(sessionId);
  const freshRevalidation = revalidateNewestSessionHistory(sessionId, 'code');
  const response = (content: string): ReadyResponse => ({
    ok: true,
    data: {
      items: [],
      page: { outcome: 'ready' as const },
      productItems: [{ id: 'item-0', type: 'user', text: content }],
    },
  });
  resolveFresh(response('fresh external mutation'));
  await freshRevalidation;
  resolveStale(response('stale external mutation'));
  await staleRevalidation;

  assert.equal(calls, 3);
  assert.equal(userTexts(sessionId)[0], 'fresh external mutation');
});

test('prepend anchor correction remains sparse but covers delayed occlusion layout', () => {
  assert.deepEqual(PREPEND_ANCHOR_CORRECTION_FRAME_OFFSETS, [0, 1, 2, 4, 6, 9, 13, 18, 24, 32]);
});

test('only an upward no-movement boundary gesture preserves an active prepend restoration', () => {
  assert.equal(preservesPrependAnchorForBoundaryInput('restoring', true, 0), true);
  assert.equal(preservesPrependAnchorForBoundaryInput('restoring', true, 1), true);
  assert.equal(preservesPrependAnchorForBoundaryInput('restoring', true, 2), false);
  assert.equal(preservesPrependAnchorForBoundaryInput('restoring', false, 0), false);
  assert.equal(preservesPrependAnchorForBoundaryInput('loading', true, 0), false);
  assert.equal(preservesPrependAnchorForBoundaryInput(undefined, true, 0), false);
});

test('Runtime observation waits for the canonical history activation to settle', () => {
  assert.equal(historyPhaseAllowsRuntimeObservation('idle'), false);
  assert.equal(historyPhaseAllowsRuntimeObservation('waiting'), false);
  assert.equal(historyPhaseAllowsRuntimeObservation('loading'), false);
  assert.equal(historyPhaseAllowsRuntimeObservation('ready'), true);
  assert.equal(historyPhaseAllowsRuntimeObservation('error'), true);
});

for (const surface of ['code', 'partner'] as const)
  test(`terminal Runtime startup failure ends ${surface} history waiting and still recovers on readiness`, async (t) => {
    const sessionId = `history-paging-credential-failure-${surface}`;
    const previousConnection = useAppStore.getState().runtimeConnection;
    t.after(() => useAppStore.setState({ runtimeConnection: previousConnection }));
    const reason = 'Saved Runtime credential cannot be decrypted. Restore the existing credential.';
    useAppStore.setState({
      sessions: [],
      currentSessionId: sessionId,
      userMessagesBySession: {},
      runtimeConnection: {
        state: 'incompatible',
        changedAt: 1,
        stale: true,
        reason,
        capabilities: [],
      },
    });
    let calls = 0;
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: {
        kodaxSpace: {
          invoke: mockHistoryInvoke(async () => {
            calls += 1;
            return calls === 1
              ? {
                  ok: true as const,
                  data: { items: [], page: { outcome: 'runtime_unavailable' as const } },
                }
              : {
                  ok: true as const,
                  data: {
                    items: [],
                    page: { outcome: 'ready' as const },
                    productItems: [{ id: 'item-0', type: 'user' as const, text: 'restored' }],
                  },
                };
          }),
        },
      },
    });
    await restoreNewestSessionHistory(sessionId, surface);
    const failed = sessionHistoryPagingSnapshot(sessionId);
    assert.equal(failed.phase, 'error');
    assert.equal(failed.runtimeFailureReason, reason);
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.equal(calls, 1, 'permanent credential failure must not poll history');
    useAppStore.setState({
      runtimeConnection: {
        state: 'ready',
        changedAt: 2,
        stale: false,
        runtimeId: 'recovered-runtime',
        capabilities: [],
      },
    });
    await wakeWaitingSessionHistory(sessionId);
    assert.equal(sessionHistoryPagingSnapshot(sessionId).phase, 'ready');
    assert.equal(sessionHistoryPagingSnapshot(sessionId).runtimeFailureReason, undefined);
  });

test('Runtime ready wakes waiting history immediately and cancels the old retry timer', async () => {
  const sessionId = 'history-paging-runtime-ready-wake';
  useAppStore.setState({
    sessions: [],
    currentSessionId: sessionId,
    userMessagesBySession: {},
  });
  let calls = 0;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      kodaxSpace: {
        invoke: mockHistoryInvoke(async () => {
          calls += 1;
          if (calls === 1) {
            return {
              ok: true as const,
              data: { items: [], page: { outcome: 'runtime_unavailable' as const } },
            };
          }
          return {
            ok: true as const,
            data: {
              items: [],
              page: { outcome: 'ready' as const },
              productItems: [
                { id: 'item-0', type: 'user' as const, text: 'ready without timer delay' },
              ],
            },
          };
        }),
      },
    },
  });

  await restoreNewestSessionHistory(sessionId, 'code');
  assert.equal(sessionHistoryPagingSnapshot(sessionId).phase, 'waiting');
  await wakeWaitingSessionHistory(sessionId);
  assert.equal(calls, 2);
  assert.equal(sessionHistoryPagingSnapshot(sessionId).phase, 'ready');
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.equal(calls, 2, 'the superseded retry timer must remain cancelled');
});

test('Runtime ready coalesces behind an in-flight unavailable history read', async () => {
  const sessionId = 'history-paging-runtime-ready-inflight';
  useAppStore.setState({
    sessions: [],
    currentSessionId: sessionId,
    userMessagesBySession: {},
  });
  let calls = 0;
  let resolveUnavailable!: (value: {
    ok: true;
    data: { items: never[]; page: { outcome: 'runtime_unavailable' } };
  }) => void;
  const unavailable = new Promise<{
    ok: true;
    data: { items: never[]; page: { outcome: 'runtime_unavailable' } };
  }>((resolve) => {
    resolveUnavailable = resolve;
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      kodaxSpace: {
        invoke: mockHistoryInvoke(async () => {
          calls += 1;
          if (calls === 1) return unavailable;
          return {
            ok: true as const,
            data: {
              items: [],
              page: { outcome: 'ready' as const },
              productItems: [{ id: 'item-0', type: 'user' as const, text: 'single ready wake' }],
            },
          };
        }),
      },
    },
  });

  const initial = restoreNewestSessionHistory(sessionId, 'code');
  await new Promise<void>((resolve) => setImmediate(resolve));
  const firstWake = wakeWaitingSessionHistory(sessionId);
  const secondWake = wakeWaitingSessionHistory(sessionId);
  resolveUnavailable({
    ok: true,
    data: { items: [], page: { outcome: 'runtime_unavailable' } },
  });
  await Promise.all([initial, firstWake, secondWake]);

  assert.equal(calls, 2);
  assert.equal(sessionHistoryPagingSnapshot(sessionId).phase, 'ready');
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.equal(calls, 2);
});

test('partial or ambiguous conversation diagnostics are never treated as reusable cache authority', async () => {
  const sessionId = 'history-paging-uncertain-cache';
  useAppStore.setState({
    sessions: [],
    currentSessionId: sessionId,
    userMessagesBySession: {},
  });
  let call = 0;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      kodaxSpace: {
        invoke: mockHistoryInvoke(async () => {
          call += 1;
          return {
            ok: true as const,
            data: {
              items: [],
              page: { outcome: 'ready' as const },
              productItems: [],
              conversation: { status: call === 1 ? ('partial' as const) : ('resolved' as const) },
            },
          };
        }),
      },
    },
  });

  await restoreNewestSessionHistory(sessionId, 'code');
  assert.equal(hasReadySessionHistory(sessionId), false);
  deactivateSessionHistoryPaging(sessionId);
  await restoreNewestSessionHistory(sessionId, 'code');
  assert.equal(call, 2);
  assert.equal(hasReadySessionHistory(sessionId), true);
});

test('a persistence boundary makes an otherwise ready page ineligible for reuse', async () => {
  const sessionId = 'history-paging-invalidated-cache';
  useAppStore.setState({
    sessions: [],
    currentSessionId: sessionId,
    userMessagesBySession: {},
  });
  let calls = 0;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      kodaxSpace: {
        invoke: mockHistoryInvoke(async () => {
          calls += 1;
          return {
            ok: true as const,
            data: {
              items: [],
              page: { outcome: 'ready' as const },
              productItems: [],
              conversation: { status: 'resolved' as const },
            },
          };
        }),
      },
    },
  });

  await restoreNewestSessionHistory(sessionId, 'code');
  assert.equal(hasReadySessionHistory(sessionId), true);
  invalidateSessionHistoryPaging(sessionId);
  assert.equal(hasReadySessionHistory(sessionId), false);
  deactivateSessionHistoryPaging(sessionId);
  await restoreNewestSessionHistory(sessionId, 'code');
  assert.equal(calls, 2);
  assert.equal(hasReadySessionHistory(sessionId), true);
});

test('a persistence boundary racing an IPC read rejects the stale page and retries newest', async () => {
  const sessionId = 'history-paging-invalidation-race';
  useAppStore.setState({
    sessions: [
      {
        sessionId,
        projectRoot: '/project',
        provider: 'mock',
        reasoningMode: 'auto',
        permissionMode: 'accept-edits',
        agentMode: 'ama',
        surface: 'code',
        createdAt: 1_000,
        lastActivityAt: 1_000,
      },
    ],
    currentSessionId: sessionId,
    userMessagesBySession: {},
  });
  let calls = 0;
  let resolveStale!: (value: {
    ok: true;
    data: {
      items: [];
      page: { outcome: 'ready' };
      productItems: Array<{ id: string; type: 'user'; text: string }>;
      conversation: { status: 'resolved' };
    };
  }) => void;
  const staleResponse = new Promise<Parameters<typeof resolveStale>[0]>((resolve) => {
    resolveStale = resolve;
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      kodaxSpace: {
        invoke: mockHistoryInvoke(async () => {
          calls += 1;
          if (calls === 1) return staleResponse;
          return {
            ok: true as const,
            data: {
              items: [],
              page: { outcome: 'ready' as const },
              productItems: [{ id: 'item-0', type: 'user' as const, text: 'fresh query' }],
              conversation: { status: 'resolved' as const },
            },
          };
        }),
      },
    },
  });

  const initial = restoreNewestSessionHistory(sessionId, 'code');
  invalidateSessionHistoryPaging(sessionId);
  resolveStale({
    ok: true,
    data: {
      items: [],
      page: { outcome: 'ready' as const },
      productItems: [{ id: 'item-0', type: 'user', text: 'stale query' }],
      conversation: { status: 'resolved' },
    },
  });
  await initial;
  const deadline = Date.now() + 2_000;
  while (calls < 2 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  assert.equal(calls, 2);
  assert.deepEqual(userTexts(sessionId), ['fresh query']);
});

test('an uncertain warning remains visible while a raced refresh waits for Runtime', async () => {
  const sessionId = 'history-paging-warning-race';
  useAppStore.setState({
    sessions: [
      {
        sessionId,
        projectRoot: '/project',
        provider: 'mock',
        reasoningMode: 'auto',
        permissionMode: 'accept-edits',
        agentMode: 'ama',
        surface: 'code',
        createdAt: 1_000,
        lastActivityAt: 1_000,
      },
    ],
    currentSessionId: sessionId,
    userMessagesBySession: {},
  });
  let calls = 0;
  let resolveRaced!: (value: {
    ok: true;
    data: {
      items: [];
      page: { outcome: 'ready' };
      productItems: Array<{ id: string; type: 'user'; text: string }>;
      conversation: { status: 'partial' };
    };
  }) => void;
  const racedResponse = new Promise<Parameters<typeof resolveRaced>[0]>((resolve) => {
    resolveRaced = resolve;
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      kodaxSpace: {
        invoke: mockHistoryInvoke(async () => {
          calls += 1;
          if (calls === 1) {
            return {
              ok: true as const,
              data: {
                items: [],
                page: { outcome: 'ready' as const },
                productItems: [
                  { id: 'item-0', type: 'user' as const, text: 'visible partial row' },
                ],
                conversation: { status: 'partial' as const },
              },
            };
          }
          if (calls === 2) return racedResponse;
          return {
            ok: true as const,
            data: { items: [], page: { outcome: 'runtime_unavailable' as const } },
          };
        }),
      },
    },
  });

  await restoreNewestSessionHistory(sessionId, 'code');
  const refresh = restoreNewestSessionHistory(sessionId, 'code');
  invalidateSessionHistoryPaging(sessionId);
  resolveRaced({
    ok: true,
    data: {
      items: [],
      page: { outcome: 'ready' as const },
      productItems: [{ id: 'item-0', type: 'user', text: 'raced partial row' }],
      conversation: { status: 'partial' },
    },
  });
  await refresh;
  const deadline = Date.now() + 2_000;
  while (calls < 3 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  assert.equal(calls, 3);
  assert.deepEqual(sessionHistoryPagingSnapshot(sessionId), {
    phase: 'waiting',
    surface: 'code',
    hasMore: false,
    conversationStatus: 'partial',
    runtimeUnavailable: true,
  });
  assert.deepEqual(userTexts(sessionId), ['visible partial row']);
});

test('an active uncertain warning revalidates immediately at a persistence boundary', async () => {
  const sessionId = 'history-paging-active-warning-refresh';
  useAppStore.setState({
    sessions: [
      {
        sessionId,
        projectRoot: '/project',
        provider: 'mock',
        reasoningMode: 'auto',
        permissionMode: 'accept-edits',
        agentMode: 'ama',
        surface: 'code',
        createdAt: 1_000,
        lastActivityAt: 1_000,
      },
    ],
    currentSessionId: sessionId,
    userMessagesBySession: {},
  });
  let calls = 0;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      kodaxSpace: {
        invoke: mockHistoryInvoke(async () => {
          calls += 1;
          return {
            ok: true as const,
            data: {
              items: [],
              page: { outcome: 'ready' as const },
              productItems: [
                {
                  id: 'item-0',
                  type: 'user' as const,
                  text: calls === 1 ? 'partial query' : 'resolved query',
                },
              ],
              conversation: {
                status: calls === 1 ? ('partial' as const) : ('resolved' as const),
              },
            },
          };
        }),
      },
    },
  });

  await restoreNewestSessionHistory(sessionId, 'code');
  assert.equal(sessionHistoryPagingSnapshot(sessionId).conversationStatus, 'partial');
  invalidateSessionHistoryPaging(sessionId);
  const deadline = Date.now() + 2_000;
  while (
    sessionHistoryPagingSnapshot(sessionId).conversationStatus !== 'resolved' &&
    Date.now() < deadline
  ) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  assert.equal(calls, 2);
  assert.equal(sessionHistoryPagingSnapshot(sessionId).conversationStatus, 'resolved');
  assert.equal(hasReadySessionHistory(sessionId), true);
  assert.deepEqual(userTexts(sessionId), ['resolved query']);
});

test('history paging keeps surface routing and rebuilds from newest when saved rows no longer read', async () => {
  const sessionId = 'history-paging-resync';
  seedPagingStore(sessionId);
  const inputs: unknown[] = [];
  const invoke = async (_channel: string, input: unknown) => {
    inputs.push(input);
    if (inputs.length === 1) {
      return {
        ok: true as const,
        data: {
          items: [],
          productItems: [{ id: 'stale-newest', type: 'user' as const, text: 'stale newest' }],
          page: { outcome: 'ready' as const, nextCursor: 'older-1' },
        },
      };
    }
    if (inputs.length < 4) {
      return { ok: true as const, data: { items: [], page: { outcome: 'data_changed' as const } } };
    }
    return {
      ok: true as const,
      data: {
        items: [],
        productItems: [{ id: 'fresh-newest', type: 'user' as const, text: 'fresh newest' }],
        page: { outcome: 'ready' as const },
      },
    };
  };
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: { kodaxSpace: { invoke: mockHistoryInvoke(invoke) } },
  });

  await restoreNewestSessionHistory(sessionId, 'code');
  await loadOlderSessionHistory(sessionId);
  const deadline = Date.now() + 2_000;
  while (inputs.length < 4 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  assert.deepEqual(inputs.map(withoutHistoryRequestId), [
    { sessionId, expectedSurface: 'code' },
    { sessionId, expectedSurface: 'code', cursor: 'older-1' },
    { sessionId, expectedSurface: 'code', around: { itemId: 'stale-newest' } },
    { sessionId, expectedSurface: 'code' },
  ]);
  assert.deepEqual(sessionHistoryPagingSnapshot(sessionId), {
    phase: 'ready',
    surface: 'code',
    hasMore: false,
  });
  assert.deepEqual(
    productTranscriptSnapshot(sessionId)?.items.map((item) => item.id),
    ['fresh-newest'],
  );
});

test('history paging paints one bounded newest window and reads older windows only on demand', async () => {
  const sessionId = 'history-paging-large-turn';
  useAppStore.setState({
    sessions: [
      {
        sessionId,
        projectRoot: '/project',
        provider: 'mock',
        reasoningMode: 'auto',
        permissionMode: 'accept-edits',
        agentMode: 'ama',
        surface: 'code',
        createdAt: 1_000,
        lastActivityAt: 1_000,
      },
    ],
    currentSessionId: sessionId,
    userMessagesBySession: {},
  });

  const inputs: unknown[] = [];
  const pages = [
    {
      items: [],
      productItems: [{ id: 'new-answer', type: 'assistant' as const, text: 'new answer tail' }],
      page: { outcome: 'ready' as const, nextCursor: 'cursor-1' },
    },
    {
      items: [],
      productItems: [{ id: 'new-query', type: 'user' as const, text: 'new query' }],
      page: { outcome: 'ready' as const, nextCursor: 'cursor-2' },
    },
    {
      items: [],
      productItems: [
        { id: 'old-query', type: 'user' as const, text: 'old query' },
        { id: 'old-answer', type: 'assistant' as const, text: 'old answer' },
      ],
      page: { outcome: 'ready' as const },
    },
  ];
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      kodaxSpace: {
        invoke: mockHistoryInvoke(async (_channel: string, input: unknown) => {
          inputs.push(input);
          return { ok: true as const, data: pages[inputs.length - 1]! };
        }),
      },
    },
  });

  await restoreNewestSessionHistory(sessionId, 'code');
  assert.equal(inputs.length, 1, 'the newest restore must never chase an unbounded owning query');
  await loadOlderSessionHistory(sessionId);
  assert.deepEqual(
    productTranscriptSnapshot(sessionId)?.items.map((item) => item.id),
    ['new-query', 'new-answer'],
  );
  await loadOlderSessionHistory(sessionId);

  assert.deepEqual(
    productTranscriptSnapshot(sessionId)?.items.map((item) => item.id),
    ['old-query', 'old-answer', 'new-query', 'new-answer'],
  );
  assert.deepEqual(withoutHistoryRequestId(inputs[2]), {
    sessionId,
    expectedSurface: 'code',
    cursor: 'cursor-2',
  });
  assert.equal(sessionHistoryPagingSnapshot(sessionId).hasMore, false);
});

test('history paging installs an explicitly requested older page while a live turn is open', async () => {
  const sessionId = 'history-paging-active-older-page';
  useAppStore.setState({
    sessions: [
      {
        sessionId,
        projectRoot: '/project',
        provider: 'mock',
        reasoningMode: 'auto',
        permissionMode: 'accept-edits',
        agentMode: 'ama',
        surface: 'code',
        createdAt: 1_000,
        lastActivityAt: 1_000,
      },
    ],
    currentSessionId: sessionId,
    userMessagesBySession: {},
    pendingSendBySession: {},
  });
  const pages = [
    {
      items: [],
      productItems: [{ id: 'newest-query', type: 'user' as const, text: 'newest query' }],
      page: { outcome: 'ready' as const, nextCursor: 'older-cursor' },
    },
    {
      items: [],
      productItems: [{ id: 'older-query', type: 'user' as const, text: 'older query' }],
      page: { outcome: 'ready' as const },
    },
  ];
  let calls = 0;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      kodaxSpace: {
        invoke: mockHistoryInvoke(async () => ({
          ok: true as const,
          data: pages[calls++]!,
        })),
      },
    },
  });

  await restoreNewestSessionHistory(sessionId, 'code');
  useAppStore.setState({ pendingSendBySession: { [sessionId]: true } });
  await loadOlderSessionHistory(sessionId);

  assert.deepEqual(sessionHistoryPagingSnapshot(sessionId), {
    phase: 'ready',
    surface: 'code',
    hasMore: false,
  });
  assert.deepEqual(
    productTranscriptSnapshot(sessionId)?.items.map((item) => item.id),
    ['older-query', 'newest-query'],
  );
});

test('history paging waits for Runtime instead of falling back to a full persisted read', async () => {
  const sessionId = 'history-paging-runtime-startup';
  useAppStore.setState({
    sessions: [
      {
        sessionId,
        projectRoot: '/project',
        provider: 'mock',
        reasoningMode: 'auto',
        permissionMode: 'accept-edits',
        agentMode: 'ama',
        surface: 'code',
        createdAt: 1_000,
        lastActivityAt: 1_000,
      },
    ],
    currentSessionId: sessionId,
    userMessagesBySession: {},
  });

  let calls = 0;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      kodaxSpace: {
        invoke: mockHistoryInvoke(async () => {
          calls += 1;
          return calls === 1
            ? {
                ok: true as const,
                data: { items: [], page: { outcome: 'runtime_unavailable' as const } },
              }
            : {
                ok: true as const,
                data: {
                  items: [],
                  page: { outcome: 'ready' as const },
                  productItems: [{ id: 'item-0', type: 'user' as const, text: 'ready query' }],
                },
              };
        }),
      },
    },
  });

  await restoreNewestSessionHistory(sessionId, 'code');
  assert.equal(sessionHistoryPagingSnapshot(sessionId).phase, 'waiting');
  const deadline = Date.now() + 2_000;
  while (calls < 2 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(calls, 2);
  assert.equal(sessionHistoryPagingSnapshot(sessionId).phase, 'ready');
  assert.equal(userTexts(sessionId)[0], 'ready query');
});

test('deactivating a Session cancels Runtime startup retries and ignores late lifecycle work', async () => {
  const sessionId = 'history-paging-deactivate';
  useAppStore.setState({
    sessions: [],
    currentSessionId: sessionId,
    userMessagesBySession: {},
  });
  let calls = 0;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      kodaxSpace: {
        invoke: mockHistoryInvoke(async () => {
          calls += 1;
          return {
            ok: true as const,
            data: { items: [], page: { outcome: 'runtime_unavailable' as const } },
          };
        }),
      },
    },
  });

  await restoreNewestSessionHistory(sessionId, 'code');
  deactivateSessionHistoryPaging(sessionId);
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.equal(calls, 1);
});

test('reactivating a Session does not reuse an in-flight request from its stale lifecycle', async () => {
  const sessionId = 'history-paging-reactivate';
  useAppStore.setState({
    sessions: [
      {
        sessionId,
        projectRoot: '/project',
        provider: 'mock',
        reasoningMode: 'auto',
        permissionMode: 'accept-edits',
        agentMode: 'ama',
        surface: 'code',
        createdAt: 1_000,
        lastActivityAt: 1_000,
      },
    ],
    currentSessionId: sessionId,
    userMessagesBySession: {},
  });
  let calls = 0;
  let resolveStale!: (value: {
    ok: true;
    data: { items: never[]; page: { outcome: 'runtime_unavailable' } };
  }) => void;
  const staleResponse = new Promise<{
    ok: true;
    data: { items: never[]; page: { outcome: 'runtime_unavailable' } };
  }>((resolve) => {
    resolveStale = resolve;
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      kodaxSpace: {
        invoke: mockHistoryInvoke(async () => {
          calls += 1;
          if (calls === 1) return staleResponse;
          return {
            ok: true as const,
            data: {
              items: [],
              page: { outcome: 'ready' as const },
              productItems: [
                { id: 'item-0', type: 'user' as const, text: 'fresh lifecycle query' },
              ],
            },
          };
        }),
      },
    },
  });

  const staleLoad = restoreNewestSessionHistory(sessionId, 'code');
  deactivateSessionHistoryPaging(sessionId);
  const freshLoad = restoreNewestSessionHistory(sessionId, 'code');
  assert.equal(calls, 2);

  resolveStale({
    ok: true,
    data: { items: [], page: { outcome: 'runtime_unavailable' } },
  });
  await Promise.all([staleLoad, freshLoad]);

  assert.equal(sessionHistoryPagingSnapshot(sessionId).phase, 'ready');
  assert.equal(userTexts(sessionId)[0], 'fresh lifecycle query');
});

test('paging cache eviction releases restored store rows and reselect reloads canonically', async () => {
  const sessionIds = Array.from({ length: 33 }, (_, index) => `history-paging-cache-${index}`);
  useAppStore.setState({
    sessions: sessionIds.map((sessionId) => ({
      sessionId,
      projectRoot: '/project',
      provider: 'mock',
      reasoningMode: 'auto' as const,
      permissionMode: 'accept-edits' as const,
      agentMode: 'ama' as const,
      surface: 'code' as const,
      createdAt: 1_000,
      lastActivityAt: 1_000,
    })),
    currentSessionId: sessionIds.at(-1)!,
    userMessagesBySession: {},
  });
  const calls = new Map<string, number>();
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      kodaxSpace: {
        invoke: mockHistoryInvoke(
          async (_channel: string, input: { readonly sessionId: string }) => {
            calls.set(input.sessionId, (calls.get(input.sessionId) ?? 0) + 1);
            return {
              ok: true as const,
              data: {
                items: [],
                page: { outcome: 'ready' as const },
                productItems: [
                  { id: 'item-0', type: 'user' as const, text: `query:${input.sessionId}` },
                ],
              },
            };
          },
        ),
      },
    },
  });

  for (const sessionId of sessionIds) {
    await restoreNewestSessionHistory(sessionId, 'code');
    deactivateSessionHistoryPaging(sessionId);
  }
  const evicted = sessionIds[0]!;
  assert.equal(hasReadySessionHistory(evicted), false);
  assert.deepEqual(userTexts(evicted), []);

  await restoreNewestSessionHistory(evicted, 'code');
  deactivateSessionHistoryPaging(evicted);
  assert.equal(calls.get(evicted), 2);
  assert.deepEqual(userTexts(evicted), [`query:${evicted}`]);
});

test('paging cache does not evict a background Session with known Runtime activity', async () => {
  const sessionIds = Array.from({ length: 34 }, (_, index) => `history-paging-active-${index}`);
  const protectedSessionId = sessionIds[0]!;
  useAppStore.setState({
    sessions: sessionIds.map((sessionId) => ({
      sessionId,
      projectRoot: '/project',
      provider: 'mock',
      reasoningMode: 'auto' as const,
      permissionMode: 'accept-edits' as const,
      agentMode: 'ama' as const,
      surface: 'code' as const,
      createdAt: 1_000,
      lastActivityAt: 1_000,
    })),
    currentSessionId: sessionIds.at(-1)!,
    userMessagesBySession: {},
    liveProjectionBySession: {
      [protectedSessionId]: {
        sessionId: protectedSessionId,
        projectionRevision: 1,
        cursor: { runtimeId: 'rt_1', seq: 1 },
        transcriptRevision: 'tx_1',
        activeRun: {
          runId: 'run_active',
          sessionId: protectedSessionId,
          phase: 'running',
          startedAt: 1,
        },
        queuedRuns: [],
        activeTools: [],
        todos: [],
        queuedInputs: [],
        interactions: [],
      },
    },
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      kodaxSpace: {
        invoke: mockHistoryInvoke(
          async (_channel: string, input: { readonly sessionId: string }) => ({
            ok: true as const,
            data: {
              items: [],
              page: { outcome: 'ready' as const },
              productItems: [
                { id: 'item-0', type: 'user' as const, text: `query:${input.sessionId}` },
              ],
            },
          }),
        ),
      },
    },
  });

  for (const sessionId of sessionIds) {
    await restoreNewestSessionHistory(sessionId, 'code');
    deactivateSessionHistoryPaging(sessionId);
  }

  assert.equal(hasReadySessionHistory(protectedSessionId), true);
  assert.deepEqual(userTexts(protectedSessionId), [`query:${protectedSessionId}`]);
});

test('paging cache remains hard-bounded when every cached Session has Runtime activity', async () => {
  const sessionIds = Array.from({ length: 33 }, (_, index) => `history-paging-all-active-${index}`);
  useAppStore.setState({
    sessions: sessionIds.map((sessionId) => ({
      sessionId,
      projectRoot: '/project',
      provider: 'mock',
      reasoningMode: 'auto' as const,
      permissionMode: 'accept-edits' as const,
      agentMode: 'ama' as const,
      surface: 'code' as const,
      createdAt: 1_000,
      lastActivityAt: 1_000,
    })),
    currentSessionId: sessionIds.at(-1)!,
    userMessagesBySession: {},
    liveProjectionBySession: Object.fromEntries(
      sessionIds.map((sessionId, index) => [
        sessionId,
        {
          sessionId,
          projectionRevision: 1,
          cursor: { runtimeId: 'rt_1', seq: index + 1 },
          transcriptRevision: `tx_${index}`,
          activeRun: {
            runId: `run_${index}`,
            sessionId,
            phase: 'running' as const,
            startedAt: 1,
          },
          queuedRuns: [],
          activeTools: [],
          todos: [],
          queuedInputs: [],
          interactions: [],
        },
      ]),
    ),
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      kodaxSpace: {
        invoke: mockHistoryInvoke(
          async (_channel: string, input: { readonly sessionId: string }) => ({
            ok: true as const,
            data: {
              items: [],
              page: { outcome: 'ready' as const },
              productItems: [
                { id: 'item-0', type: 'user' as const, text: `query:${input.sessionId}` },
              ],
            },
          }),
        ),
      },
    },
  });

  for (const sessionId of sessionIds) {
    await restoreNewestSessionHistory(sessionId, 'code');
    deactivateSessionHistoryPaging(sessionId);
  }

  assert.equal(sessionIds.filter(hasReadySessionHistory).length, 32);
  assert.equal(hasReadySessionHistory(sessionIds[0]!), false);
  assert.equal(hasReadySessionHistory(sessionIds.at(-1)!), true);
});

test('an older-page request waits for an in-flight newest revalidation and then prepends', async () => {
  const sessionId = 'history-paging-older-after-newest';
  useAppStore.setState({
    sessions: [
      {
        sessionId,
        projectRoot: '/project',
        provider: 'mock',
        reasoningMode: 'auto',
        permissionMode: 'accept-edits',
        agentMode: 'ama',
        surface: 'code',
        createdAt: 1_000,
        lastActivityAt: 1_000,
      },
    ],
    currentSessionId: sessionId,
    userMessagesBySession: {},
  });
  let calls = 0;
  let releaseNewest!: () => void;
  const newestHeld = new Promise<void>((resolve) => {
    releaseNewest = resolve;
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      kodaxSpace: {
        invoke: mockHistoryInvoke(async (_channel: string, input: { readonly cursor?: string }) => {
          calls += 1;
          if (calls === 2) await newestHeld;
          if (calls === 3) {
            assert.equal(input.cursor, 'older-cursor');
            return {
              ok: true as const,
              data: {
                items: [],
                productItems: [
                  { id: 'older-query', type: 'user' as const, text: 'older query' },
                  { id: 'older-answer', type: 'assistant' as const, text: 'older answer' },
                ],
                page: { outcome: 'ready' as const },
              },
            };
          }
          return {
            ok: true as const,
            data: {
              items: [],
              productItems: [
                { id: 'latest-query', type: 'user' as const, text: 'latest query' },
                { id: 'latest-answer', type: 'assistant' as const, text: 'latest answer' },
              ],
              page: { outcome: 'ready' as const, nextCursor: 'older-cursor' },
            },
          };
        }),
      },
    },
  });

  await restoreNewestSessionHistory(sessionId, 'code');
  const newest = revalidateNewestSessionHistory(sessionId, 'code');
  await Promise.resolve();
  assert.equal(calls, 2);
  const older = loadOlderSessionHistory(sessionId);
  releaseNewest();
  await Promise.all([newest, older]);

  assert.equal(calls, 3);
  assert.deepEqual(
    productTranscriptSnapshot(sessionId)?.items.map((item) => item.id),
    ['older-query', 'older-answer', 'latest-query', 'latest-answer'],
  );
});

function seedPagingStore(sessionId: string): void {
  useAppStore.setState({
    sessions: [
      {
        sessionId,
        projectRoot: '/project',
        provider: 'mock',
        reasoningMode: 'auto',
        permissionMode: 'accept-edits',
        agentMode: 'ama',
        surface: 'code',
        createdAt: 1_000,
        lastActivityAt: 1_000,
      },
    ],
    currentSessionId: sessionId,
    userMessagesBySession: {},
  });
}

function assistantTexts(sessionId: string): readonly string[] {
  return (productTranscriptSnapshot(sessionId)?.items ?? []).flatMap((item) =>
    item.type === 'assistant' ? [item.text] : [],
  );
}

function userTexts(sessionId: string): readonly string[] {
  return (productTranscriptSnapshot(sessionId)?.items ?? []).flatMap((item) =>
    item.type === 'user' ? [item.text] : [],
  );
}

type PagingInput = { readonly cursor?: string; readonly around?: { readonly itemId?: string } };

/** A Host page of user rows; the edges without a cursor are the conversation start and end. */
function userPage(
  ids: readonly string[],
  page: { nextCursor?: string; newerCursor?: string; locatedItemId?: string } = {},
) {
  return {
    ok: true as const,
    data: {
      items: [],
      productItems: ids.map((id) => ({ id, type: 'user' as const, text: id })),
      page: { outcome: 'ready' as const, ...page },
    },
  };
}

function installPagingInvoke(handler: (input: PagingInput) => unknown): PagingInput[] {
  const inputs: PagingInput[] = [];
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      kodaxSpace: {
        invoke: mockHistoryInvoke(async (_channel: string, input: PagingInput) => {
          inputs.push(input);
          return handler(input);
        }),
      },
    },
  });
  return inputs;
}

const transcriptIds = (sessionId: string) =>
  productTranscriptSnapshot(sessionId)?.items.map((item) => item.id);

test('older pages extend the transcript upward and the newest page joins the live view by id', async () => {
  const sessionId = 'sdk-product-older-pages';
  seedPagingStore(sessionId);
  replaceProductSessionView({
    sessionId,
    runtimeId: 'runtime',
    epoch: 'epoch-1',
    revision: 1,
    items: [{ id: 'n2', type: 'user', text: 'n2' }],
  });
  const inputs = installPagingInvoke((input) =>
    input.cursor === 'c1'
      ? userPage(['o1'], { nextCursor: 'c0' })
      : input.cursor === 'c0'
        ? userPage(['o0'])
        : userPage(['n1', 'n2'], { nextCursor: 'c1' }),
  );

  await restoreNewestSessionHistory(sessionId, 'code');
  assert.deepEqual(transcriptIds(sessionId), ['n1', 'n2']);
  await loadOlderSessionHistory(sessionId);
  await loadOlderSessionHistory(sessionId);
  replaceProductSessionView({
    sessionId,
    runtimeId: 'runtime',
    epoch: 'epoch-1',
    revision: 2,
    items: [
      { id: 'n2', type: 'user', text: 'n2' },
      { id: 'n3', type: 'user', text: 'n3' },
    ],
  });
  await loadOlderSessionHistory(sessionId);

  assert.deepEqual(transcriptIds(sessionId), ['o0', 'o1', 'n1', 'n2', 'n3']);
  assert.deepEqual(
    inputs.map((input) => input.cursor),
    [undefined, 'c1', 'c0'],
  );
  assert.equal(sessionHistoryPagingSnapshot(sessionId).hasMore, false);
  assert.deepEqual(productTranscriptSnapshot(sessionId)?.gaps, []);
});

test('a located page leaves a gap to the live view that fills from both of its edges', async () => {
  const sessionId = 'sdk-product-gap-fill';
  seedPagingStore(sessionId);
  replaceProductSessionView({
    sessionId,
    runtimeId: 'runtime',
    epoch: 'epoch-1',
    revision: 1,
    items: [{ id: 'n', type: 'user', text: 'n' }],
  });
  const inputs = installPagingInvoke((input) =>
    input.around
      ? userPage(['m'], { locatedItemId: 'm', nextCursor: 'before-m', newerCursor: 'after-m' })
      : input.cursor === 'after-m'
        ? userPage(['m2', 'n'])
        : input.cursor === 'before-m'
          ? userPage(['m0'])
          : userPage(['n'], { nextCursor: 'before-n' }),
  );

  await restoreNewestSessionHistory(sessionId, 'code');
  const located = await openLocatedHistory(
    sessionId,
    { itemId: 'm' },
    new AbortController().signal,
  );
  assert.deepEqual(located, { itemId: 'm', itemIds: ['m'] });
  assert.deepEqual(productTranscriptSnapshot(sessionId)?.gaps, [
    { at: 1, afterId: 'm', beforeId: 'n', unjoinable: false },
  ]);
  await loadSessionHistoryEdge(sessionId, 'newer', 'm');
  assert.deepEqual(productTranscriptSnapshot(sessionId)?.gaps, []);
  await loadSessionHistoryEdge(sessionId, 'older', 'm');

  assert.deepEqual(transcriptIds(sessionId), ['m0', 'm', 'm2', 'n']);
  assert.deepEqual(
    inputs.map((input) => input.cursor ?? input.around?.itemId),
    [undefined, 'm', 'after-m', 'before-m'],
  );
  assert.equal(sessionHistoryPagingSnapshot(sessionId).hasMore, false);
});

test('returning to the latest rows below a trailing gap replaces the saved rows with the newest page', async () => {
  const sessionId = 'sdk-product-return-latest';
  seedPagingStore(sessionId);
  const inputs = installPagingInvoke((input) =>
    input.around
      ? userPage(['m'], { locatedItemId: 'm', nextCursor: 'before-m', newerCursor: 'after-m' })
      : userPage(['y', 'z'], { nextCursor: 'before-y' }),
  );

  await restoreNewestSessionHistory(sessionId, 'code');
  await returnToLatestSessionHistory(sessionId, 'code');
  assert.equal(inputs.length, 1, 'the newest rows are already loaded');
  await openLocatedHistory(sessionId, { itemId: 'm' }, new AbortController().signal);
  assert.deepEqual(productTranscriptSnapshot(sessionId)?.gaps, [
    { at: 1, afterId: 'm', unjoinable: false },
  ]);
  await returnToLatestSessionHistory(sessionId, 'code');

  assert.deepEqual(transcriptIds(sessionId), ['y', 'z']);
  assert.deepEqual(productTranscriptSnapshot(sessionId)?.gaps, []);
  assert.equal(productTranscriptSnapshot(sessionId)?.segments[0]?.olderCursor, 'before-y');
  assert.equal(inputs.length, 3);
});

test('a failed edge read keeps the loaded rows and the next attempt reads the same edge', async () => {
  const sessionId = 'sdk-product-edge-retry';
  seedPagingStore(sessionId);
  let fail = true;
  const inputs = installPagingInvoke((input) => {
    if (input.cursor === undefined) return userPage(['n'], { nextCursor: 'c' });
    if (fail) throw new Error('history temporarily unavailable');
    return userPage(['o']);
  });

  await restoreNewestSessionHistory(sessionId, 'code');
  await assert.rejects(loadOlderSessionHistory(sessionId), /temporarily unavailable/);
  assert.deepEqual(transcriptIds(sessionId), ['n']);
  fail = false;
  await loadOlderSessionHistory(sessionId);

  assert.deepEqual(transcriptIds(sessionId), ['o', 'n']);
  assert.deepEqual(
    inputs.map((input) => input.cursor),
    [undefined, 'c', 'c'],
  );
  assert.equal(sessionHistoryPagingSnapshot(sessionId).phase, 'ready');
});

test('an expired cursor reads the same edge again by item id', async () => {
  const sessionId = 'sdk-product-expired-cursor';
  seedPagingStore(sessionId);
  const inputs = installPagingInvoke((input) =>
    input.around
      ? userPage(['o', 'n'], { locatedItemId: 'n' })
      : input.cursor === 'c'
        ? { ok: true as const, data: { items: [], page: { outcome: 'data_changed' as const } } }
        : userPage(['n'], { nextCursor: 'c' }),
  );

  await restoreNewestSessionHistory(sessionId, 'code');
  await loadOlderSessionHistory(sessionId);

  assert.deepEqual(
    inputs.map((input) => input.cursor ?? input.around),
    [undefined, 'c', { itemId: 'n' }],
  );
  assert.deepEqual(transcriptIds(sessionId), ['o', 'n']);
  assert.equal(productTranscriptSnapshot(sessionId)?.segments[0]?.start, true);
  assert.equal(sessionHistoryPagingSnapshot(sessionId).hasMore, false);
});

test('a page read while the view moves to another epoch is discarded', async () => {
  const sessionId = 'sdk-product-epoch-fence';
  seedPagingStore(sessionId);
  replaceProductSessionView({
    sessionId,
    runtimeId: 'runtime',
    epoch: 'epoch-1',
    revision: 1,
    items: [{ id: 'n', type: 'user', text: 'n' }],
  });
  installPagingInvoke((input) => {
    if (input.cursor === undefined) return userPage(['n'], { nextCursor: 'c' });
    replaceProductSessionView({
      sessionId,
      runtimeId: 'runtime',
      epoch: 'epoch-2',
      revision: 1,
      items: [{ id: 'x', type: 'user', text: 'x' }],
    });
    return userPage(['o']);
  });

  await restoreNewestSessionHistory(sessionId, 'code');
  await loadOlderSessionHistory(sessionId);

  assert.deepEqual(transcriptIds(sessionId), ['x']);
  assert.equal(sessionHistoryPagingSnapshot(sessionId).phase, 'ready');
});

test('a located page extends both edges and keeps a completed body read in between', async () => {
  const sessionId = 'continuous-located-edges';
  seedPagingStore(sessionId);
  const page = (ids: readonly string[], cursors = {}) => ({
    ok: true as const,
    data: {
      items: [],
      productItems: ids.map((id) => ({
        id,
        type: 'assistant' as const,
        text: 'same preview',
        totalTextLength: 80,
      })),
      page: { outcome: 'ready' as const, ...cursors },
    },
  });
  const inputs = installPagingInvoke((input) =>
    input.around
      ? page(['middle'], { locatedItemId: 'middle', nextCursor: 'older', newerCursor: 'newer' })
      : input.cursor === 'older'
        ? page(['oldest', 'middle'])
        : input.cursor === 'newer'
          ? page(['middle', 'newest'])
          : page(['origin']),
  );

  await restoreNewestSessionHistory(sessionId, 'code');
  await openLocatedHistory(sessionId, { itemId: 'middle' }, new AbortController().signal);
  assert.deepEqual(transcriptIds(sessionId), ['middle']);
  const middle = productTranscriptSnapshot(sessionId)!.items[0]!;
  installProductItemContent(sessionId, middle, 'text', 'x'.repeat(80));
  await loadOlderSessionHistory(sessionId);
  await loadSessionHistoryEdge(sessionId, 'newer', 'middle');

  assert.deepEqual(transcriptIds(sessionId), ['oldest', 'middle', 'newest']);
  assert.equal(productTranscriptSnapshot(sessionId)?.items[1]?.text, 'x'.repeat(80));
  assert.equal(sessionHistoryPagingSnapshot(sessionId).hasMore, false);
  const count = inputs.length;
  await loadSessionHistoryEdge(sessionId, 'newer', 'newest');
  await loadOlderSessionHistory(sessionId);
  assert.equal(inputs.length, count);
});

test('a failed background revalidation during a Run keeps the older rows readable', async () => {
  const sessionId = 'live-browse-after-failed-revalidation';
  seedPagingStore(sessionId);
  let newestChanged = false;
  const inputs = installPagingInvoke((input) =>
    newestChanged && input.cursor === undefined
      ? { ok: true as const, data: { items: [], page: { outcome: 'data_changed' as const } } }
      : input.cursor === 'older'
        ? userPage(['older'])
        : userPage(['newest'], { nextCursor: 'older' }),
  );
  replaceProductSessionView({
    sessionId,
    runtimeId: 'rt',
    epoch: 'epoch-1',
    revision: 1,
    items: [{ id: 'live', type: 'assistant', text: 'streaming' }],
  });
  try {
    await restoreNewestSessionHistory(sessionId, 'code');
    useAppStore.setState({ pendingSendBySession: { [sessionId]: true } });
    newestChanged = true;
    await revalidateNewestSessionHistory(sessionId, 'code');
    inputs.length = 0;
    await loadOlderSessionHistory(sessionId);

    assert.deepEqual(
      inputs.map((input) => input.cursor),
      ['older'],
    );
    assert.deepEqual(transcriptIds(sessionId), ['older', 'newest', 'live']);
    assert.equal(sessionHistoryPagingSnapshot(sessionId).phase, 'ready');
    assert.equal(sessionHistoryPagingSnapshot(sessionId).hasMore, false);
  } finally {
    useAppStore.setState({ pendingSendBySession: {} });
    deactivateSessionHistoryPaging(sessionId);
  }
});

test('evicting a history session also releases its SDK output and completed body cache', async () => {
  const sessionId = 'sdk-product-evicted';
  seedPagingStore(sessionId);
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      kodaxSpace: {
        invoke: mockHistoryInvoke(async () => ({
          ok: true as const,
          data: {
            items: [],
            productItems: [],
            page: {
              outcome: 'ready' as const,
            },
          },
        })),
      },
    },
  });
  replaceProductSessionView({
    sessionId,
    runtimeId: 'rt',
    epoch: 'epoch-1',
    revision: 1,
    items: [{ id: 'output', type: 'assistant', text: 'answer' }],
  });
  await restoreNewestSessionHistory(sessionId, 'code');
  for (let index = 0; index < 33; index += 1)
    await restoreNewestSessionHistory(`sdk-product-cache-${index}`, 'code');
  assert.equal(productTranscriptSnapshot(sessionId), undefined);
});

test('periodic convergence skips the newest read while a Run is open', async () => {
  const sessionId = 'converge-skips-open-run';
  seedPagingStore(sessionId);
  let requests = 0;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      kodaxSpace: {
        invoke: mockHistoryInvoke(async () => {
          requests += 1;
          return {
            ok: true,
            data: {
              items: [],
              productItems: [{ id: 'newest', type: 'user', text: 'q' }],
              page: {
                outcome: 'ready',
              },
            },
          };
        }),
      },
    },
  });
  try {
    await restoreNewestSessionHistory(sessionId, 'code');
    useAppStore.setState({ pendingSendBySession: { [sessionId]: true } });
    requests = 0;
    await convergeNewestSessionHistory(sessionId, 'code');
    assert.equal(requests, 0);
    useAppStore.setState({ pendingSendBySession: {} });
    await convergeNewestSessionHistory(sessionId, 'code');
    assert.equal(requests, 1);
  } finally {
    useAppStore.setState({ pendingSendBySession: {} });
    deactivateSessionHistoryPaging(sessionId);
  }
});
