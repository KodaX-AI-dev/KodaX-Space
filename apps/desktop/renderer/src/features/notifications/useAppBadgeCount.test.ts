import assert from 'node:assert/strict';
import test from 'node:test';
import type { SessionMeta } from '@kodax-space/space-ipc-schema';

import { useAppStore } from '../../store/appStore.js';
import { subscribeAppBadgeCount, type AppBadgeStoreState } from './useAppBadgeCount.js';

function sessionMeta(sessionId: string): SessionMeta {
  return {
    sessionId,
    projectRoot: '/proj/x',
    provider: 'mock',
    reasoningMode: 'auto',
    permissionMode: 'accept-edits',
    agentMode: 'ama',
    surface: 'code',
    createdAt: 1700000000000,
    lastActivityAt: 1700000000000,
  };
}

function badgeState(patch: Partial<AppBadgeStoreState>): AppBadgeStoreState {
  return {
    ...useAppStore.getState(),
    projects: [],
    sessions: [],
    welcomeDraftSessionId: null,
    currentSessionId: null,
    sessionFlags: {},
    permissionQueue: [],
    askUserQueue: [],
    liveProjectionBySession: {},
    pendingSendBySession: {},
    errorSeenRunIdBySession: {},
    errorSeenRunIdsBySession: {},
    runtimeProfile: null,
    ...patch,
  };
}

/** A Session whose last Run failed, as the live projection reports it. */
const failedLive = {
  failed: {
    sessionId: 'failed',
    projectionRevision: 1,
    cursor: { runtimeId: 'rt', seq: 1 },
    transcriptRevision: 't',
    lastTerminalRun: { runId: 'run', sessionId: 'failed', phase: 'failed', startedAt: 1 },
    queuedRuns: [],
    activeTools: [],
    todos: [],
    queuedInputs: [],
    interactions: [],
  },
} as AppBadgeStoreState['liveProjectionBySession'];
const readyRuntime = {
  state: 'ready',
  runtimeId: 'rt',
  changedAt: 0,
  stale: false,
  capabilities: [],
} as AppBadgeStoreState['runtimeConnection'];

function fakeStore(initial: AppBadgeStoreState): {
  store: Parameters<typeof subscribeAppBadgeCount>[0];
  publish: (patch: Partial<AppBadgeStoreState>) => void;
} {
  const listeners = new Set<(state: AppBadgeStoreState, previous: AppBadgeStoreState) => void>();
  let state = initial;
  return {
    store: {
      getState: () => state,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    publish: (patch) => {
      const previous = state;
      state = { ...state, ...patch };
      for (const listener of listeners) listener(state, previous);
    },
  };
}

test('badge subscription sends the initial count and only observable count changes', () => {
  const { store, publish } = fakeStore(
    badgeState({
      sessions: [sessionMeta('unread'), sessionMeta('question')],
      sessionFlags: { unread: { unread: true } },
    }),
  );
  const counts: number[] = [];
  const unsubscribe = subscribeAppBadgeCount(store, (count) => counts.push(count));
  assert.deepEqual(counts, [1]);

  publish({});
  publish({
    permissionQueue: [{ sessionId: 'unread' }] as unknown as AppBadgeStoreState['permissionQueue'],
  });
  publish({
    askUserQueue: [{ sessionId: 'question' }] as unknown as AppBadgeStoreState['askUserQueue'],
  });
  assert.deepEqual(counts, [1, 2]);

  publish({ askUserQueue: [] });
  publish({ sessionFlags: {}, permissionQueue: [] });
  assert.deepEqual(counts, [1, 2, 1, 0]);

  unsubscribe();
  publish({ sessionFlags: { unread: { unread: true } } });
  assert.deepEqual(counts, [1, 2, 1, 0]);
});

test('badge ignores ghost Sessions not reachable in the sidebar and running Sessions', () => {
  const { store, publish } = fakeStore(
    badgeState({
      projects: [{ path: '/proj/x', name: 'x', addedAt: 1, lastUsedAt: 1 }],
      sessions: [
        sessionMeta('listed'),
        { ...sessionMeta('orphan'), projectRoot: '/proj/other' },
        sessionMeta('draft'),
      ],
      welcomeDraftSessionId: 'draft',
      sessionFlags: {
        ghost: { unread: true },
        orphan: { unread: true },
        draft: { unread: true },
        listed: { unread: true },
      },
      permissionQueue: [{ sessionId: 'ghost' }] as unknown as AppBadgeStoreState['permissionQueue'],
      askUserQueue: [{ sessionId: 'orphan' }] as unknown as AppBadgeStoreState['askUserQueue'],
    }),
  );
  const counts: number[] = [];
  subscribeAppBadgeCount(store, (count) => counts.push(count));
  assert.deepEqual(counts, [1]);

  // Once the listed Session starts running again, it is activity rather than attention.
  publish({ pendingSendBySession: { listed: true } });
  assert.deepEqual(counts, [1, 0]);
});

test('badge counts failed Sessions until the user opens them', () => {
  const { store, publish } = fakeStore(
    badgeState({
      sessions: [sessionMeta('failed')],
      liveProjectionBySession: failedLive,
      runtimeConnection: readyRuntime,
    }),
  );
  const counts: number[] = [];
  subscribeAppBadgeCount(store, (count) => counts.push(count));
  assert.deepEqual(counts, [1]);

  // Opening the Session records the error as seen.
  publish({ currentSessionId: 'failed', errorSeenRunIdBySession: { failed: 'run' } });
  assert.deepEqual(counts, [1, 0]);
});

test('an error in the Session being viewed does not stick on the badge', () => {
  const counts: number[] = [];
  subscribeAppBadgeCount(
    fakeStore(
      badgeState({
        sessions: [sessionMeta('failed')],
        currentSessionId: 'failed',
        liveProjectionBySession: failedLive,
        runtimeConnection: readyRuntime,
      }),
    ).store,
    (count) => counts.push(count),
  );
  assert.deepEqual(counts, [0]);
});

test('badge subscription clamps the count to the IPC contract maximum', () => {
  const sessions = Array.from({ length: 10_001 }, (_, index) => sessionMeta(`session-${index}`));
  const sessionFlags = Object.fromEntries(
    sessions.map((session) => [session.sessionId, { unread: true }]),
  );
  const counts: number[] = [];

  subscribeAppBadgeCount(fakeStore(badgeState({ sessions, sessionFlags })).store, (count) =>
    counts.push(count),
  );

  assert.deepEqual(counts, [9999]);
});
