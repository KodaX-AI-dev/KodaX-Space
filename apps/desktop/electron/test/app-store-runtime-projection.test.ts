import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import type {
  AgentActorTreeSnapshotT,
  SessionMeta,
  SpaceRuntimeProfileProjectionT,
  SpaceSessionLiveProjectionT,
} from '@kodax-space/space-ipc-schema';
import { forgetAnsweredInteractions } from '../../renderer/src/store/answeredInteractions.js';
import { useAppStore } from '../../renderer/src/store/appStore.js';
import {
  createRuntimeProjectionState,
  runtimeSessionNeedsObservation,
} from '../../renderer/src/store/runtimeProjectionState.js';

const profile: SpaceRuntimeProfileProjectionT = {
  connection: {
    state: 'ready',
    changedAt: 1,
    stale: false,
    runtimeId: 'rt_1',
    profile: 'default',
    capabilities: [{ id: 'runtime.live.observe', version: 1, available: true }],
  },
  projectionRevision: 1,
  cursor: { runtimeId: 'rt_1', seq: 1 },
  sessions: [],
  interactions: [],
  notifications: [],
};

const live: SpaceSessionLiveProjectionT = {
  sessionId: 's_1',
  projectionRevision: 1,
  cursor: { runtimeId: 'rt_1', seq: 1 },
  transcriptRevision: 'tx_1',
  queuedRuns: [],
  activeTools: [],
  todos: [{ id: 'todo_1', content: 'Wire Space state', status: 'pending' }],
  queuedInputs: [],
  interactions: [],
};

function permissionInteraction(reqId: string): SpaceSessionLiveProjectionT['interactions'][number] {
  return {
    kind: 'permission',
    source: 'coder-runtime',
    runId: 'run_1',
    createdAt: 1,
    state: 'pending',
    request: {
      reqId,
      sessionId: 's_1',
      risk: 'medium',
      reason: `permission ${reqId}`,
      toolCall: {
        toolId: `tool_${reqId}`,
        toolName: 'write_file',
        operation: 'write',
      },
    },
  };
}

const sidebarSession: SessionMeta = {
  sessionId: 's_1',
  projectRoot: '/repo',
  provider: 'mock',
  reasoningMode: 'auto',
  permissionMode: 'accept-edits',
  agentMode: 'ama',
  surface: 'code',
  createdAt: 100,
  lastActivityAt: 100,
};

beforeEach(() => {
  forgetAnsweredInteractions();
  const initial = createRuntimeProjectionState();
  useAppStore.setState({
    sessions: [],
    userMessagesBySession: {},
    queuedUserMessagesBySession: {},
    localNoticesBySession: {},
    workflowNoticesBySession: {},
    contextBudgetBySession: {},
    runtimeConnection: initial.connection,
    runtimeProfile: initial.profile,
    liveProjectionBySession: initial.liveBySession,
    agentActorSnapshotBySession: {},
    runtimeSnapshotRequiredBySession: initial.snapshotRequiredBySession,
    permissionQueue: [],
    askUserQueue: [],
    currentSessionId: null,
    tokensBySession: {},
    pendingSendBySession: {},
    pendingSendRuntimeBaselineBySession: {},
  });
});

test('historical terminal Sessions do not start the expensive observation plane', () => {
  const terminalProfile: SpaceRuntimeProfileProjectionT = {
    ...profile,
    sessions: [
      {
        sessionId: 's_1',
        surface: 'code',
        createdAt: 1,
        lastActivityAt: 2,
        queuedRuns: [],
        lastTerminalRun: {
          runId: 'run_done',
          sessionId: 's_1',
          phase: 'completed',
          completedAt: 2,
        },
      },
    ],
  };
  assert.equal(
    runtimeSessionNeedsObservation(
      { profile: terminalProfile, snapshotRequiredBySession: {} },
      's_1',
    ),
    false,
  );
  assert.equal(
    runtimeSessionNeedsObservation(
      {
        profile: terminalProfile,
        liveBySession: {
          s_1: {
            ...live,
            activeRun: {
              runId: 'run_stale_local',
              sessionId: 's_1',
              phase: 'running',
              startedAt: 1,
            },
          },
        },
        snapshotRequiredBySession: {},
      },
      's_1',
    ),
    true,
  );
  assert.equal(
    runtimeSessionNeedsObservation(
      {
        profile: {
          ...terminalProfile,
          sessions: [
            {
              ...terminalProfile.sessions[0]!,
              activeRun: {
                runId: 'run_active',
                sessionId: 's_1',
                phase: 'running',
                startedAt: 3,
              },
            },
          ],
        },
        snapshotRequiredBySession: {},
      },
      's_1',
    ),
    true,
  );
  assert.equal(
    runtimeSessionNeedsObservation(
      { profile: terminalProfile, snapshotRequiredBySession: { s_1: true } },
      's_1',
    ),
    true,
  );
  assert.equal(
    runtimeSessionNeedsObservation({ profile: null, snapshotRequiredBySession: {} }, 's_1'),
    false,
  );
  assert.equal(
    runtimeSessionNeedsObservation(
      { profile: { ...terminalProfile, sessions: [] }, snapshotRequiredBySession: {} },
      's_1',
    ),
    false,
  );
  assert.equal(
    runtimeSessionNeedsObservation(
      {
        profile: {
          ...terminalProfile,
          sessions: [
            {
              ...terminalProfile.sessions[0]!,
              queuedRuns: [
                {
                  runId: 'run_queued',
                  sessionId: 's_1',
                  phase: 'queued',
                  queuedAt: 3,
                },
              ],
            },
          ],
        },
        snapshotRequiredBySession: {},
      },
      's_1',
    ),
    true,
  );
  assert.equal(
    runtimeSessionNeedsObservation(
      {
        profile: {
          ...terminalProfile,
          interactions: [
            {
              kind: 'ask-user',
              source: 'coder-runtime',
              state: 'pending',
              createdAt: 3,
              request: {
                kind: 'input',
                reqId: 'req_1',
                sessionId: 's_1',
                question: 'Continue?',
              },
            },
          ],
        },
        snapshotRequiredBySession: {},
      },
      's_1',
    ),
    true,
  );
});

test('app store keeps only monotonic Actor snapshots from the active Runtime', () => {
  const snapshot: AgentActorTreeSnapshotT = {
    runtimeId: 'rt_1',
    sessionId: 's_1',
    rootPath: '/root',
    revision: 2,
    eventCursor: 5,
    activeNonRootTurns: 0,
    maxConcurrentThreads: 4,
    actors: [],
  };

  useAppStore.getState().replaceRuntimeProfileProjection(profile);
  useAppStore.getState().replaceAgentActorSnapshot(snapshot);
  useAppStore.getState().replaceAgentActorSnapshot({
    ...snapshot,
    revision: 1,
    eventCursor: 99,
  });
  useAppStore.getState().replaceAgentActorSnapshot({
    ...snapshot,
    runtimeId: 'rt_stale',
    revision: 9,
  });

  assert.strictEqual(useAppStore.getState().agentActorSnapshotBySession.s_1, snapshot);

  const next = { ...snapshot, revision: 3, eventCursor: 6 };
  useAppStore.getState().replaceAgentActorSnapshot(next);
  assert.strictEqual(useAppStore.getState().agentActorSnapshotBySession.s_1, next);

  useAppStore.getState().setCoderRuntimeConnection({
    state: 'disconnected',
    changedAt: 2,
    stale: true,
    capabilities: [],
  });
  assert.deepEqual(useAppStore.getState().agentActorSnapshotBySession, {});
});

test('Runtime activity repairs sidebar recency across list races and new user messages', () => {
  useAppStore.getState().setSessions([sidebarSession]);
  const activityProfile: SpaceRuntimeProfileProjectionT = {
    ...profile,
    sessions: [
      {
        sessionId: 's_1',
        surface: 'code',
        projectRoot: '/repo',
        createdAt: 100,
        lastActivityAt: 300,
        queuedRuns: [],
      },
    ],
  };

  useAppStore.getState().replaceRuntimeProfileProjection(activityProfile);
  assert.equal(useAppStore.getState().sessions[0]?.lastActivityAt, 300);

  // A slower session.list response must not overwrite the newer Runtime timestamp.
  useAppStore.getState().setSessions([sidebarSession]);
  assert.equal(useAppStore.getState().sessions[0]?.lastActivityAt, 300);

  useAppStore.getState().appendUserMessage('s_1', 'latest interaction', 400);
  assert.equal(useAppStore.getState().sessions[0]?.lastActivityAt, 400);
});

test('app store exposes snapshot replacement and revision-safe live patch actions', () => {
  useAppStore.getState().replaceRuntimeProfileProjection(profile);
  useAppStore.getState().replaceSessionLiveProjection(live);

  const status = useAppStore.getState().applySessionLiveProjectionChange({
    sessionId: 's_1',
    baseProjectionRevision: 1,
    projectionRevision: 2,
    cursor: { runtimeId: 'rt_1', seq: 2 },
    change: {
      domain: 'todos',
      todos: [{ id: 'todo_1', content: 'Wire Space state', status: 'completed' }],
    },
  });

  const state = useAppStore.getState();
  assert.equal(status, 'applied');
  assert.equal(state.runtimeConnection.state, 'ready');
  assert.equal(state.runtimeProfile?.projectionRevision, 1);
  assert.equal(state.liveProjectionBySession.s_1?.projectionRevision, 2);
  assert.equal(state.liveProjectionBySession.s_1?.todos[0]?.status, 'completed');
});

test('a lost-ACK optimistic user message is claimed by its run origin operationId', () => {
  useAppStore.getState().setSessions([sidebarSession]);
  useAppStore.getState().replaceRuntimeProfileProjection(profile);
  useAppStore.getState().replaceSessionLiveProjection(live);

  const claimedId = useAppStore
    .getState()
    .appendUserMessage(
      's_1',
      'query whose send acknowledgement was lost',
      500,
      undefined,
      'space-send-op-1',
    );
  const untouchedId = useAppStore
    .getState()
    .appendUserMessage('s_1', 'a different pending send', 501, undefined, 'space-send-op-2');
  assert.ok(claimedId);
  assert.ok(untouchedId);

  const status = useAppStore.getState().applySessionLiveProjectionChange({
    sessionId: 's_1',
    baseProjectionRevision: 1,
    projectionRevision: 2,
    cursor: { runtimeId: 'rt_1', seq: 2 },
    change: {
      domain: 'run',
      activeRun: {
        runId: 'run_claimed',
        sessionId: 's_1',
        originOperationId: 'space-send-op-1',
        phase: 'running',
        startedAt: 10,
      },
      queuedRuns: [],
    },
  });
  assert.equal(status, 'applied');

  const users = useAppStore.getState().userMessagesBySession.s_1 ?? [];
  const claimed = users.find((message) => message.id === claimedId);
  const untouched = users.find((message) => message.id === untouchedId);
  assert.equal(claimed?.runtimeRunId, 'run_claimed');
  assert.equal(claimed?.operationId, 'space-send-op-1');
  assert.equal(untouched?.runtimeRunId, undefined);
});

test('two runs sharing one origin operationId cannot overwrite each other within one projection', () => {
  useAppStore.getState().setSessions([sidebarSession]);
  useAppStore.getState().replaceRuntimeProfileProjection(profile);
  useAppStore.getState().replaceSessionLiveProjection(live);

  const claimedId = useAppStore
    .getState()
    .appendUserMessage(
      's_1',
      'retried send whose first run was superseded',
      500,
      undefined,
      'space-send-op-dup',
    );
  assert.ok(claimedId);

  const status = useAppStore.getState().applySessionLiveProjectionChange({
    sessionId: 's_1',
    baseProjectionRevision: 1,
    projectionRevision: 2,
    cursor: { runtimeId: 'rt_1', seq: 2 },
    change: {
      domain: 'run',
      activeRun: {
        runId: 'run_active',
        sessionId: 's_1',
        originOperationId: 'space-send-op-dup',
        phase: 'running',
        startedAt: 10,
      },
      // A duplicate retained-operation retry surfaces as a queued run with the
      // same origin operationId. The active run's claim must win and stick.
      queuedRuns: [
        {
          runId: 'run_retry_shadow',
          sessionId: 's_1',
          originOperationId: 'space-send-op-dup',
          phase: 'queued',
          queuedAt: 5,
        },
      ],
    },
  });
  assert.equal(status, 'applied');

  const users = useAppStore.getState().userMessagesBySession.s_1 ?? [];
  const claimed = users.find((message) => message.id === claimedId);
  assert.equal(claimed?.runtimeRunId, 'run_active');
});

test('a snapshot replacement also claims a lost-ACK optimistic message by origin operationId', () => {
  useAppStore.getState().setSessions([sidebarSession]);
  useAppStore.getState().replaceRuntimeProfileProjection(profile);
  useAppStore.getState().replaceSessionLiveProjection(live);

  const claimedId = useAppStore
    .getState()
    .appendUserMessage(
      's_1',
      'send whose acknowledgement raced a reconnect snapshot',
      500,
      undefined,
      'space-send-op-snap',
    );
  assert.ok(claimedId);

  useAppStore.getState().replaceSessionLiveProjection({
    ...live,
    projectionRevision: 2,
    cursor: { runtimeId: 'rt_1', seq: 2 },
    lastTerminalRun: {
      runId: 'run_snapshot',
      sessionId: 's_1',
      originOperationId: 'space-send-op-snap',
      phase: 'completed',
      startedAt: 10,
      completedAt: 20,
    },
  });

  const users = useAppStore.getState().userMessagesBySession.s_1 ?? [];
  const claimed = users.find((message) => message.id === claimedId);
  assert.equal(claimed?.runtimeRunId, 'run_snapshot');
});

test('app store drops a live activity snapshot as soon as Runtime authority becomes stale', () => {
  useAppStore.getState().replaceRuntimeProfileProjection(profile);
  useAppStore.getState().replaceSessionLiveProjection({
    ...live,
    activeRun: {
      runId: 'run_stale',
      sessionId: 's_1',
      phase: 'running',
      startedAt: 10,
    },
    thinkingDraft: { text: 'stale thinking', startedAt: 10 },
  });

  useAppStore.getState().setCoderRuntimeConnection({
    ...profile.connection,
    state: 'reconnecting',
    changedAt: 2,
    stale: true,
    reason: 'transport lost',
  });

  assert.equal(useAppStore.getState().liveProjectionBySession.s_1, undefined);
});

test('a late Actor snapshot cannot repopulate state under stale degraded authority', () => {
  const snapshot: AgentActorTreeSnapshotT = {
    runtimeId: 'rt_1',
    sessionId: 's_1',
    rootPath: '/root',
    revision: 1,
    eventCursor: 1,
    activeNonRootTurns: 1,
    maxConcurrentThreads: 4,
    actors: [],
  };
  useAppStore.getState().replaceRuntimeProfileProjection(profile);
  useAppStore.getState().replaceAgentActorSnapshot(snapshot);

  useAppStore.getState().setCoderRuntimeConnection({
    ...profile.connection,
    state: 'degraded',
    stale: true,
    changedAt: 2,
    reason: 'observation invalidated',
  });
  useAppStore.getState().replaceAgentActorSnapshot({
    ...snapshot,
    revision: 2,
    eventCursor: 2,
  });

  assert.deepEqual(useAppStore.getState().agentActorSnapshotBySession, {});
});

test('an older rejected live snapshot cannot roll back settings or interactions', () => {
  useAppStore.getState().setSessions([sidebarSession]);
  useAppStore.getState().replaceRuntimeProfileProjection(profile);
  const current: SpaceSessionLiveProjectionT = {
    ...live,
    projectionRevision: 2,
    cursor: { runtimeId: 'rt_1', seq: 2 },
    settings: { revision: 2, value: { provider: 'current-provider' } },
    interactions: [permissionInteraction('permission_current')],
  };
  useAppStore.getState().replaceSessionLiveProjection(current);

  useAppStore.getState().replaceSessionLiveProjection({
    ...live,
    settings: { revision: 1, value: { provider: 'stale-provider' } },
    interactions: [permissionInteraction('permission_stale')],
  });

  const state = useAppStore.getState();
  assert.strictEqual(state.liveProjectionBySession.s_1, current);
  assert.equal(state.sessions[0]?.provider, 'current-provider');
  assert.deepEqual(
    state.permissionQueue.map((request) => request.reqId),
    ['permission_current'],
  );
});

test('a projection read before an answer cannot prompt again for the answered interaction', () => {
  useAppStore.getState().setSessions([sidebarSession]);
  useAppStore.getState().replaceRuntimeProfileProjection(profile);
  useAppStore.getState().replaceSessionLiveProjection({
    ...live,
    projectionRevision: 2,
    cursor: { runtimeId: 'rt_1', seq: 2 },
    interactions: [
      permissionInteraction('permission_answered'),
      permissionInteraction('permission_new'),
    ],
  });
  assert.deepEqual(
    useAppStore.getState().permissionQueue.map((request) => request.reqId),
    ['permission_answered', 'permission_new'],
  );
  // The user answered the first request; the Host has not confirmed it yet.
  useAppStore.getState().dequeuePermission('permission_answered');

  // A profile refresh that read the Host document before that answer lands afterwards.
  useAppStore.getState().replaceRuntimeProfileProjection({
    ...profile,
    projectionRevision: 2,
    cursor: { runtimeId: 'rt_1', seq: 2 },
    sessions: [
      { sessionId: 's_1', surface: 'code', createdAt: 1, lastActivityAt: 2, queuedRuns: [] },
    ],
    interactions: [
      permissionInteraction('permission_answered'),
      permissionInteraction('permission_new'),
    ],
  });
  assert.deepEqual(
    useAppStore.getState().permissionQueue.map((request) => request.reqId),
    ['permission_new'],
  );
  // So does a live snapshot of the same age.
  useAppStore.getState().replaceSessionLiveProjection({
    ...live,
    projectionRevision: 3,
    cursor: { runtimeId: 'rt_1', seq: 3 },
    interactions: [permissionInteraction('permission_answered')],
  });
  assert.deepEqual(useAppStore.getState().permissionQueue, []);
});

test('a replaced Runtime may prompt again for an interaction the previous Host left pending', () => {
  useAppStore.getState().setSessions([sidebarSession]);
  useAppStore.getState().replaceRuntimeProfileProjection(profile);
  useAppStore.getState().replaceSessionLiveProjection({
    ...live,
    projectionRevision: 2,
    cursor: { runtimeId: 'rt_1', seq: 2 },
    interactions: [permissionInteraction('permission_recovered')],
  });
  useAppStore.getState().dequeuePermission('permission_recovered');
  assert.deepEqual(useAppStore.getState().permissionQueue, []);

  // The Host stopped before it settled the answer and restores the request under the same id.
  useAppStore.getState().setCoderRuntimeConnection({
    ...profile.connection,
    runtimeId: 'rt_2',
    changedAt: 2,
  });
  useAppStore.getState().replaceRuntimeProfileProjection({
    ...profile,
    connection: { ...profile.connection, runtimeId: 'rt_2', changedAt: 2 },
    projectionRevision: 2,
    cursor: { runtimeId: 'rt_2', seq: 2 },
    interactions: [permissionInteraction('permission_recovered')],
  });
  assert.deepEqual(
    useAppStore.getState().permissionQueue.map((request) => request.reqId),
    ['permission_recovered'],
  );
});

test('a profile refresh from a replaced Runtime may prompt again without a prior connection push', () => {
  useAppStore.getState().setSessions([sidebarSession]);
  useAppStore.getState().replaceRuntimeProfileProjection(profile);
  useAppStore.getState().replaceSessionLiveProjection({
    ...live,
    projectionRevision: 2,
    cursor: { runtimeId: 'rt_1', seq: 2 },
    interactions: [permissionInteraction('permission_recovered_via_profile')],
  });
  useAppStore.getState().dequeuePermission('permission_recovered_via_profile');
  assert.deepEqual(useAppStore.getState().permissionQueue, []);

  // The replacement Runtime's profile arrives before any separate connection push.
  useAppStore.getState().replaceRuntimeProfileProjection({
    ...profile,
    connection: { ...profile.connection, runtimeId: 'rt_2', changedAt: 2 },
    projectionRevision: 2,
    cursor: { runtimeId: 'rt_2', seq: 2 },
    interactions: [permissionInteraction('permission_recovered_via_profile')],
  });
  assert.deepEqual(
    useAppStore.getState().permissionQueue.map((request) => request.reqId),
    ['permission_recovered_via_profile'],
  );
});

test('a Host-confirmed model clear removes the picker override while an initial omitted model preserves a pending selection', () => {
  const state = useAppStore.getState();
  state.setSessions([{ ...sidebarSession, model: 'explicit' }]);
  state.replaceRuntimeProfileProjection(profile);
  state.replaceSessionLiveProjection({
    ...live,
    settings: { revision: 0, value: { provider: 'mock' } },
  });
  assert.equal(useAppStore.getState().sessions[0]?.model, 'explicit');
  state.replaceSessionLiveProjection({
    ...live,
    projectionRevision: 2,
    cursor: { runtimeId: 'rt_1', seq: 2 },
    settings: { revision: 1, value: { provider: 'mock', model: 'explicit' } },
  });
  state.replaceSessionLiveProjection({
    ...live,
    projectionRevision: 3,
    cursor: { runtimeId: 'rt_1', seq: 3 },
    settings: { revision: 2, value: { provider: 'mock' } },
  });
  assert.equal(useAppStore.getState().sessions[0]?.model, undefined);
});

test('a late live snapshot cannot rebuild derived state under stale degraded authority', () => {
  useAppStore.getState().setSessions([sidebarSession]);
  useAppStore.getState().replaceRuntimeProfileProjection(profile);
  useAppStore.getState().replaceSessionLiveProjection({
    ...live,
    projectionRevision: 2,
    cursor: { runtimeId: 'rt_1', seq: 2 },
    settings: { revision: 2, value: { provider: 'current-provider' } },
    interactions: [permissionInteraction('permission_current')],
  });
  useAppStore.getState().setCoderRuntimeConnection({
    ...profile.connection,
    state: 'degraded',
    stale: true,
    changedAt: 2,
    reason: 'observation invalidated',
  });
  useAppStore.setState({ permissionQueue: [], askUserQueue: [] });

  useAppStore.getState().replaceSessionLiveProjection({
    ...live,
    projectionRevision: 3,
    cursor: { runtimeId: 'rt_1', seq: 3 },
    settings: { revision: 3, value: { provider: 'stale-provider' } },
    interactions: [permissionInteraction('permission_stale')],
  });

  const state = useAppStore.getState();
  assert.equal(state.liveProjectionBySession.s_1, undefined);
  assert.equal(state.sessions[0]?.provider, 'current-provider');
  assert.deepEqual(state.permissionQueue, []);
  assert.deepEqual(state.askUserQueue, []);
});

test('replacing the Runtime clears obsolete shared Host interactions on both surfaces', () => {
  useAppStore.getState().setSessions([
    { ...sidebarSession, provider: 'anthropic' },
    { ...sidebarSession, sessionId: 'partner_1', surface: 'partner', provider: 'anthropic' },
  ]);
  useAppStore.getState().setCoderRuntimeConnection({
    ...profile.connection,
    runtimeId: 'rt_old',
  });
  useAppStore.getState().enqueuePermission({
    reqId: 'permission_old',
    sessionId: 's_1',
    risk: 'medium',
    reason: 'old Runtime permission',
    toolCall: {
      toolId: 'tool_old',
      toolName: 'write_file',
      operation: 'write',
    },
  });
  useAppStore.getState().enqueueAskUser({
    kind: 'input',
    reqId: 'ask_old',
    sessionId: 's_1',
    question: 'old Runtime question',
  });
  useAppStore.getState().enqueuePermission({
    reqId: 'permission_partner',
    sessionId: 'partner_1',
    risk: 'medium',
    reason: 'Partner permission',
    toolCall: {
      toolId: 'tool_partner',
      toolName: 'partner_tool',
      operation: 'unknown',
    },
  });
  useAppStore.getState().enqueueAskUser({
    kind: 'input',
    reqId: 'ask_partner',
    sessionId: 'partner_1',
    question: 'Partner question',
  });

  useAppStore.getState().setCoderRuntimeConnection({
    ...profile.connection,
    runtimeId: 'rt_new',
    changedAt: 2,
  });

  assert.deepEqual(
    useAppStore.getState().permissionQueue.map((request) => request.reqId),
    [],
  );
  assert.deepEqual(
    useAppStore.getState().askUserQueue.map((request) => request.reqId),
    [],
  );
});

test('an equal snapshot persists missing queued and terminal turn identities without replacing state', () => {
  useAppStore.setState({ sessions: [sidebarSession], currentSessionId: 's_1' });
  useAppStore.getState().replaceRuntimeProfileProjection(profile);
  const store = useAppStore.getState();
  const withoutIdentity: SpaceSessionLiveProjectionT = {
    ...live,
    projectionRevision: 2,
    cursor: { runtimeId: 'rt_1', seq: 5 },
    queuedRuns: [
      {
        runId: 'run_equal_queued',
        sessionId: 's_1',
        phase: 'queued',
        queuedAt: 2,
      },
    ],
    lastTerminalRun: {
      runId: 'run_equal_terminal',
      sessionId: 's_1',
      phase: 'completed',
      completedAt: 2,
    },
  };
  store.replaceSessionLiveProjection(withoutIdentity);
  assert.equal(
    store.replaceSessionLiveProjection(
      {
        ...withoutIdentity,
        queuedRuns: [{ ...withoutIdentity.queuedRuns[0]!, turnId: 'turn_equal_queued' }],
        lastTerminalRun: {
          ...withoutIdentity.lastTerminalRun!,
          turnId: 'turn_equal_terminal',
        },
      },
      { allowEqualHydration: true },
    ),
    true,
  );

  const projection = useAppStore.getState().liveProjectionBySession.s_1;
  assert.equal(projection?.queuedRuns[0]?.turnId, 'turn_equal_queued');
  assert.equal(projection?.lastTerminalRun?.turnId, 'turn_equal_terminal');
  assert.equal(projection?.projectionRevision, 2);
  assert.equal(projection?.cursor.seq, 5);
});

test('a terminal profile clears old pending admission once without suppressing a later send', () => {
  useAppStore.setState({ sessions: [sidebarSession] });
  const queuedProfile: SpaceRuntimeProfileProjectionT = {
    ...profile,
    projectionRevision: 2,
    cursor: { runtimeId: 'rt_1', seq: 2 },
    sessions: [
      {
        sessionId: 's_1',
        surface: 'code',
        createdAt: 1,
        lastActivityAt: 2,
        queuedRuns: [
          {
            runId: 'run_queued',
            sessionId: 's_1',
            phase: 'queued',
            queuedAt: 2,
          },
        ],
      },
    ],
  };
  useAppStore.getState().replaceRuntimeProfileProjection(queuedProfile);
  const messageId = useAppStore.getState().appendUserMessage('s_1', 'queued request');
  assert.notEqual(messageId, null);
  useAppStore.getState().setPendingSend('s_1', true);
  useAppStore.getState().acknowledgePendingSendRun('s_1', 'run_queued');
  useAppStore.getState().bindUserMessageRuntimeRun('s_1', messageId!, 'run_queued');

  const terminalProfile: SpaceRuntimeProfileProjectionT = {
    ...queuedProfile,
    projectionRevision: 3,
    cursor: { runtimeId: 'rt_1', seq: 3 },
    sessions: [
      {
        ...queuedProfile.sessions[0]!,
        queuedRuns: [],
        lastTerminalRun: {
          runId: 'run_queued',
          sessionId: 's_1',
          phase: 'completed',
          completedAt: 3,
        },
      },
    ],
  };
  useAppStore.getState().replaceRuntimeProfileProjection(terminalProfile);
  assert.equal(useAppStore.getState().pendingSendBySession.s_1, undefined);

  useAppStore.getState().setPendingSend('s_1', true);
  useAppStore.getState().replaceRuntimeProfileProjection({
    ...terminalProfile,
    projectionRevision: 4,
    cursor: { runtimeId: 'rt_1', seq: 4 },
  });
  assert.equal(useAppStore.getState().pendingSendBySession.s_1, true);
});

test('a delayed profile terminal cannot clear a new pending admission after the same live terminal', () => {
  useAppStore.getState().replaceRuntimeProfileProjection(profile);
  useAppStore.getState().replaceSessionLiveProjection({
    ...live,
    projectionRevision: 4,
    cursor: { runtimeId: 'rt_1', seq: 4 },
    lastTerminalRun: {
      runId: 'run_previous',
      sessionId: 's_1',
      phase: 'completed',
      completedAt: 4,
    },
  });
  useAppStore.getState().setPendingSend('s_1', true);

  useAppStore.getState().replaceRuntimeProfileProjection({
    ...profile,
    projectionRevision: 5,
    cursor: { runtimeId: 'rt_1', seq: 5 },
    sessions: [
      {
        sessionId: 's_1',
        surface: 'code',
        createdAt: 1,
        lastActivityAt: 5,
        queuedRuns: [],
        lastTerminalRun: {
          runId: 'run_previous',
          sessionId: 's_1',
          phase: 'completed',
          completedAt: 4,
        },
      },
    ],
  });

  assert.equal(useAppStore.getState().pendingSendBySession.s_1, true);
});

test('a cold Runtime authority edge preserves pending and an already-observed exact Run clears on ACK', () => {
  useAppStore.getState().setPendingSend('s_1', true);
  useAppStore.getState().setCoderRuntimeConnection(profile.connection);
  useAppStore.getState().replaceRuntimeProfileProjection({
    ...profile,
    projectionRevision: 2,
    cursor: { runtimeId: 'rt_1', seq: 2 },
    sessions: [
      {
        sessionId: 's_1',
        surface: 'code',
        createdAt: 1,
        lastActivityAt: 2,
        activeRun: {
          runId: 'run_cold_start',
          sessionId: 's_1',
          phase: 'running',
          startedAt: 2,
        },
        queuedRuns: [],
      },
    ],
  });
  assert.equal(
    useAppStore.getState().pendingSendBySession.s_1,
    true,
    'Runtime bootstrap must not erase an in-flight local admission',
  );

  useAppStore.getState().acknowledgePendingSendRun('s_1', 'run_cold_start');

  assert.equal(useAppStore.getState().pendingSendBySession.s_1, undefined);
});

test('a pending admission clears only for its acknowledged Run once the ACK is known', () => {
  useAppStore.setState({ sessions: [sidebarSession] });
  useAppStore.getState().replaceRuntimeProfileProjection(profile);
  const messageId = useAppStore.getState().appendUserMessage('s_1', 'new request');
  assert.notEqual(messageId, null);
  useAppStore.getState().setPendingSend('s_1', true);

  const delayedPreviousTerminal: SpaceRuntimeProfileProjectionT = {
    ...profile,
    projectionRevision: 2,
    cursor: { runtimeId: 'rt_1', seq: 2 },
    sessions: [
      {
        sessionId: 's_1',
        surface: 'code',
        createdAt: 1,
        lastActivityAt: 2,
        queuedRuns: [],
        lastTerminalRun: {
          runId: 'run_previous',
          sessionId: 's_1',
          phase: 'completed',
          completedAt: 2,
        },
      },
    ],
  };
  useAppStore.getState().replaceRuntimeProfileProjection(delayedPreviousTerminal);
  assert.equal(
    useAppStore.getState().pendingSendBySession.s_1,
    true,
    'a terminal that arrives before the send ACK is not admission evidence',
  );

  useAppStore.getState().acknowledgePendingSendRun('s_1', 'run_new');
  useAppStore.getState().bindUserMessageRuntimeRun('s_1', messageId!, 'run_new');
  useAppStore.getState().replaceRuntimeProfileProjection({
    ...delayedPreviousTerminal,
    projectionRevision: 3,
    cursor: { runtimeId: 'rt_1', seq: 3 },
  });
  assert.equal(
    useAppStore.getState().pendingSendBySession.s_1,
    true,
    'a newer delivery of the previous terminal cannot satisfy the acknowledged Run',
  );

  useAppStore.getState().replaceRuntimeProfileProjection({
    ...delayedPreviousTerminal,
    projectionRevision: 4,
    cursor: { runtimeId: 'rt_1', seq: 4 },
    sessions: [
      {
        ...delayedPreviousTerminal.sessions[0]!,
        activeRun: {
          runId: 'run_new',
          sessionId: 's_1',
          phase: 'running',
          startedAt: 4,
        },
        lastTerminalRun: undefined,
      },
    ],
  });
  assert.equal(useAppStore.getState().pendingSendBySession.s_1, undefined);
});

test('a same-Run terminal observed before the send ACK clears immediately when the ACK binds', () => {
  useAppStore.setState({ sessions: [sidebarSession] });
  useAppStore.getState().replaceRuntimeProfileProjection(profile);
  useAppStore.getState().setPendingSend('s_1', true);
  useAppStore.getState().replaceRuntimeProfileProjection({
    ...profile,
    projectionRevision: 2,
    cursor: { runtimeId: 'rt_1', seq: 2 },
    sessions: [
      {
        sessionId: 's_1',
        surface: 'code',
        createdAt: 1,
        lastActivityAt: 2,
        queuedRuns: [],
        lastTerminalRun: {
          runId: 'run_fast',
          sessionId: 's_1',
          phase: 'completed',
          completedAt: 2,
        },
      },
    ],
  });
  assert.equal(useAppStore.getState().pendingSendBySession.s_1, true);

  useAppStore.getState().acknowledgePendingSendRun('s_1', 'run_fast');

  assert.equal(useAppStore.getState().pendingSendBySession.s_1, undefined);
});

test('a Runtime ACK clears pending independently of an optimistic user row', () => {
  useAppStore.getState().replaceRuntimeProfileProjection(profile);
  useAppStore.getState().setPendingSend('s_1', true);

  useAppStore.getState().acknowledgePendingSendRun('s_1', 'run_without_local_row');
  useAppStore.getState().replaceSessionLiveProjection({
    ...live,
    projectionRevision: 2,
    cursor: { runtimeId: 'rt_1', seq: 2 },
    activeRun: {
      runId: 'run_without_local_row',
      sessionId: 's_1',
      phase: 'running',
      startedAt: 2,
    },
  });

  assert.equal(useAppStore.getState().pendingSendBySession.s_1, undefined);
});

test('an aggregate profile cursor from another Session cannot pin a local pending send', () => {
  useAppStore.getState().replaceRuntimeProfileProjection({
    ...profile,
    projectionRevision: 1_000,
    cursor: { runtimeId: 'rt_1', seq: 1_000 },
  });
  useAppStore.getState().replaceSessionLiveProjection({
    ...live,
    projectionRevision: 2,
    cursor: {
      runtimeId: 'rt_1',
      sessionId: 's_1',
      journalEpoch: 'epoch_s1',
      seq: 2,
    },
  });
  useAppStore.getState().setPendingSend('s_1', true);
  useAppStore.getState().acknowledgePendingSendRun('s_1', 'run_local');

  useAppStore.getState().replaceSessionLiveProjection({
    ...live,
    projectionRevision: 3,
    cursor: {
      runtimeId: 'rt_1',
      sessionId: 's_1',
      journalEpoch: 'epoch_s1',
      seq: 3,
    },
    activeRun: {
      runId: 'run_local',
      sessionId: 's_1',
      phase: 'running',
      startedAt: 3,
    },
  });

  assert.equal(useAppStore.getState().pendingSendBySession.s_1, undefined);
});

test('a new Session journal epoch can confirm an exact send after its sequence resets', () => {
  useAppStore.getState().replaceRuntimeProfileProjection(profile);
  useAppStore.getState().replaceSessionLiveProjection({
    ...live,
    projectionRevision: 1_000,
    cursor: {
      runtimeId: 'rt_1',
      sessionId: 's_1',
      journalEpoch: 'epoch_old',
      seq: 1_000,
    },
  });
  useAppStore.getState().setPendingSend('s_1', true);
  useAppStore.getState().acknowledgePendingSendRun('s_1', 'run_new_epoch');

  useAppStore.getState().replaceSessionLiveProjection({
    ...live,
    projectionRevision: 1,
    cursor: {
      runtimeId: 'rt_1',
      sessionId: 's_1',
      journalEpoch: 'epoch_new',
      seq: 1,
    },
    activeRun: {
      runId: 'run_new_epoch',
      sessionId: 's_1',
      phase: 'running',
      startedAt: 1,
    },
  });

  assert.equal(useAppStore.getState().pendingSendBySession.s_1, undefined);
});

test('an old Run start before the send ACK cannot clear the new pending admission', () => {
  useAppStore.setState({ sessions: [sidebarSession] });
  useAppStore.getState().replaceRuntimeProfileProjection(profile);
  const messageId = useAppStore.getState().appendUserMessage('s_1', 'next request');
  assert.notEqual(messageId, null);
  useAppStore.getState().setPendingSend('s_1', true);
  useAppStore.getState().replaceSessionLiveProjection({
    ...live,
    projectionRevision: 2,
    cursor: { runtimeId: 'rt_1', seq: 2 },
    activeRun: {
      runId: 'run_previous',
      sessionId: 's_1',
      phase: 'running',
      startedAt: 2,
    },
  });
  assert.equal(useAppStore.getState().pendingSendBySession.s_1, true);

  useAppStore.getState().acknowledgePendingSendRun('s_1', 'run_new');
  useAppStore.getState().bindUserMessageRuntimeRun('s_1', messageId!, 'run_new');
  assert.equal(useAppStore.getState().pendingSendBySession.s_1, true);
  useAppStore.getState().replaceSessionLiveProjection({
    ...live,
    projectionRevision: 3,
    cursor: { runtimeId: 'rt_1', seq: 3 },
    activeRun: {
      runId: 'run_new',
      sessionId: 's_1',
      phase: 'running',
      startedAt: 3,
    },
  });
  assert.equal(useAppStore.getState().pendingSendBySession.s_1, undefined);
});

test('a late ACK from a timed-out send cannot bind or clear the next local admission generation', () => {
  useAppStore.getState().replaceRuntimeProfileProjection(profile);
  const firstGeneration = useAppStore.getState().setPendingSend('s_1', true);
  useAppStore.getState().setPendingSend('s_1', false, firstGeneration);
  const secondGeneration = useAppStore.getState().setPendingSend('s_1', true);
  assert.notEqual(firstGeneration, secondGeneration);

  useAppStore.getState().acknowledgePendingSendRun('s_1', 'run_timed_out', firstGeneration);
  useAppStore.getState().replaceSessionLiveProjection({
    ...live,
    projectionRevision: 2,
    cursor: { runtimeId: 'rt_1', seq: 2 },
    activeRun: {
      runId: 'run_timed_out',
      sessionId: 's_1',
      phase: 'running',
      startedAt: 2,
    },
  });
  assert.equal(useAppStore.getState().pendingSendBySession.s_1, true);

  useAppStore.getState().acknowledgePendingSendRun('s_1', 'run_retry', secondGeneration);
  useAppStore.getState().replaceSessionLiveProjection({
    ...live,
    projectionRevision: 3,
    cursor: { runtimeId: 'rt_1', seq: 3 },
    activeRun: {
      runId: 'run_retry',
      sessionId: 's_1',
      phase: 'running',
      startedAt: 3,
    },
  });
  assert.equal(useAppStore.getState().pendingSendBySession.s_1, undefined);
});

test('each overlapping send attempt owns a fresh pending admission generation', () => {
  useAppStore.getState().replaceRuntimeProfileProjection(profile);
  const firstGeneration = useAppStore.getState().setPendingSend('s_1', true);
  const secondGeneration = useAppStore.getState().setPendingSend('s_1', true);

  assert.notEqual(firstGeneration, secondGeneration);
  useAppStore.getState().setPendingSend('s_1', false, firstGeneration);
  assert.equal(useAppStore.getState().pendingSendBySession.s_1, true);

  useAppStore.getState().acknowledgePendingSendRun('s_1', 'run_second', secondGeneration);
  useAppStore.getState().replaceSessionLiveProjection({
    ...live,
    projectionRevision: 2,
    cursor: { runtimeId: 'rt_1', seq: 2 },
    activeRun: {
      runId: 'run_second',
      sessionId: 's_1',
      phase: 'running',
      startedAt: 2,
    },
  });
  assert.equal(useAppStore.getState().pendingSendBySession.s_1, undefined);
});

test('acknowledged activity clears pending but the previous Run terminal cannot clear the next send', () => {
  useAppStore.setState({ sessions: [sidebarSession] });
  useAppStore.getState().replaceRuntimeProfileProjection(profile);
  useAppStore.getState().replaceSessionLiveProjection(live);
  const firstMessageId = useAppStore.getState().appendUserMessage('s_1', 'first request');
  assert.notEqual(firstMessageId, null);
  useAppStore.getState().setPendingSend('s_1', true);
  useAppStore.getState().acknowledgePendingSendRun('s_1', 'run_1');
  useAppStore.getState().bindUserMessageRuntimeRun('s_1', firstMessageId!, 'run_1');

  const admitted = useAppStore.getState().applySessionLiveProjectionChange({
    sessionId: 's_1',
    baseProjectionRevision: 1,
    projectionRevision: 2,
    cursor: { runtimeId: 'rt_1', seq: 2 },
    change: {
      domain: 'run',
      activeRun: {
        runId: 'run_1',
        sessionId: 's_1',
        phase: 'running',
        startedAt: 10,
      },
      queuedRuns: [],
    },
  });

  assert.equal(admitted, 'applied');
  assert.equal(useAppStore.getState().pendingSendBySession.s_1, undefined);

  const secondMessageId = useAppStore.getState().appendUserMessage('s_1', 'second request');
  assert.notEqual(secondMessageId, null);
  useAppStore.getState().setPendingSend('s_1', true);
  useAppStore.getState().replaceSessionLiveProjection({
    ...live,
    projectionRevision: 3,
    cursor: { runtimeId: 'rt_1', seq: 3 },
    lastTerminalRun: {
      runId: 'run_1',
      sessionId: 's_1',
      phase: 'completed',
      startedAt: 10,
      completedAt: 20,
    },
  });

  assert.equal(useAppStore.getState().pendingSendBySession.s_1, true);

  useAppStore.getState().replaceSessionLiveProjection({
    ...live,
    projectionRevision: 4,
    cursor: { runtimeId: 'rt_1', seq: 4 },
    activeRun: {
      runId: 'run_2',
      sessionId: 's_1',
      phase: 'running',
      startedAt: 30,
    },
  });

  assert.equal(useAppStore.getState().pendingSendBySession.s_1, true);
  useAppStore.getState().acknowledgePendingSendRun('s_1', 'run_2');
  useAppStore.getState().bindUserMessageRuntimeRun('s_1', secondMessageId!, 'run_2');
  assert.equal(useAppStore.getState().pendingSendBySession.s_1, undefined);
});

test('app store marks revision gaps for snapshot reload without mutating live data', () => {
  useAppStore.getState().replaceRuntimeProfileProjection(profile);
  useAppStore.getState().replaceSessionLiveProjection(live);

  const status = useAppStore.getState().applySessionLiveProjectionChange({
    sessionId: 's_1',
    baseProjectionRevision: 3,
    projectionRevision: 4,
    cursor: { runtimeId: 'rt_1', seq: 4 },
    change: { domain: 'tools', activeTools: [] },
  });

  const state = useAppStore.getState();
  assert.equal(status, 'snapshot-required');
  assert.equal(state.liveProjectionBySession.s_1?.projectionRevision, 1);
  assert.equal(state.runtimeSnapshotRequiredBySession.s_1, true);
});

test('app store ignores connection events older than its latest Runtime transition', () => {
  useAppStore.getState().replaceRuntimeProfileProjection(profile);
  useAppStore.getState().setCoderRuntimeConnection({
    state: 'disconnected',
    changedAt: 2,
    stale: true,
    capabilities: [],
  });
  useAppStore.getState().setCoderRuntimeConnection(profile.connection);

  assert.equal(useAppStore.getState().runtimeConnection.state, 'disconnected');
  assert.equal(useAppStore.getState().runtimeConnection.changedAt, 2);
});

test('run reset removes terminal Runtime interactions from modal queues', () => {
  useAppStore.getState().replaceRuntimeProfileProjection(profile);
  useAppStore.getState().replaceSessionLiveProjection({
    ...live,
    interactions: [
      {
        kind: 'ask-user',
        source: 'coder-runtime',
        runId: 'run_1',
        createdAt: 1,
        state: 'pending',
        request: {
          kind: 'input',
          reqId: 'ask_1',
          sessionId: 's_1',
          question: 'Continue?',
        },
      },
    ],
  });
  assert.equal(useAppStore.getState().askUserQueue.length, 1);

  const status = useAppStore.getState().applySessionLiveProjectionChange({
    sessionId: 's_1',
    baseProjectionRevision: 1,
    projectionRevision: 2,
    cursor: { runtimeId: 'rt_1', seq: 2 },
    change: {
      domain: 'run',
      activeRun: null,
      queuedRuns: [],
      queuedInputs: [],
      resetRunScopedState: true,
    },
  });

  assert.equal(status, 'applied');
  assert.deepEqual(useAppStore.getState().askUserQueue, []);
});

test('a live snapshot restores a queued interrupt after renderer reload', () => {
  useAppStore.setState({ sessions: [sidebarSession] });
  useAppStore.getState().replaceRuntimeProfileProjection(profile);

  useAppStore.getState().replaceSessionLiveProjection({
    ...live,
    queuedInputs: [
      {
        inputId: 'input_interrupt',
        sessionId: 's_1',
        delivery: 'interrupt',
        state: 'queued',
        createdAt: 200,
        position: 1,
        contentPreview: 'Check the verifier feedback first.',
      },
    ],
  });

  assert.deepEqual(useAppStore.getState().queuedUserMessagesBySession.s_1, [
    {
      id: 'runtime-queue:interrupt:input_interrupt',
      queueId: 'input_interrupt',
      content: 'Check the verifier feedback first.',
      matchContent: 'Check the verifier feedback first.',
      queueMode: 'interrupt',
      status: 'queued',
      sentAt: 200,
    },
  ]);
});

test('a queue-domain delivery consumes only its optimistic operation before its ACK', () => {
  useAppStore.setState({ sessions: [sidebarSession] });
  useAppStore.getState().replaceRuntimeProfileProjection(profile);
  const firstLocalId = useAppStore.getState().appendQueuedUserMessage('s_1', {
    content: 'Apply the full feedback.',
    queueMode: 'interrupt',
    operationId: 'operation-other',
  });
  const deliveredLocalId = useAppStore.getState().appendQueuedUserMessage('s_1', {
    content: 'Apply the full feedback.',
    queueMode: 'interrupt',
    operationId: 'operation-delivery',
    attachments: [
      {
        id: 'delivery-image',
        kind: 'image',
        mediaType: 'image/png',
        status: 'available',
        thumbnailUrl: 'data:image/png;base64,AA==',
        previewUrl: 'data:image/png;base64,AA==',
      },
    ],
  });
  assert.ok(firstLocalId);
  assert.ok(deliveredLocalId);
  useAppStore.getState().replaceSessionLiveProjection({
    ...live,
    cursor: { runtimeId: 'rt_1', sessionId: 's_1', journalEpoch: 'journal_1', seq: 1 },
    activeRun: {
      runId: 'run_1',
      sessionId: 's_1',
      turnId: 'turn_1',
      phase: 'running',
      startedAt: 100,
    },
    queuedInputs: [
      {
        inputId: 'input_delivery',
        sessionId: 's_1',
        delivery: 'interrupt',
        state: 'queued',
        createdAt: 150,
        runId: 'run_1',
        contentPreview: 'Apply the truncated feedback.',
        turnId: 'turn_1',
        originOperationId: 'operation-delivery',
      },
    ],
  });
  assert.equal(
    useAppStore.getState().applySessionLiveProjectionChange({
      sessionId: 's_1',
      baseProjectionRevision: 1,
      projectionRevision: 2,
      cursor: {
        runtimeId: 'rt_1',
        sessionId: 's_1',
        journalEpoch: 'journal_1',
        seq: 2,
      },
      change: {
        domain: 'queue',
        queuedInputs: [
          {
            inputId: 'input_delivery',
            sessionId: 's_1',
            delivery: 'interrupt',
            state: 'delivered',
            createdAt: 150,
            deliveredAt: 200,
            runId: 'run_1',
            deliverySeq: 2,
            contentPreview: 'Apply the truncated feedback.',
            entryId: 'entry_delivery',
            turnId: 'turn_1',
            originOperationId: 'operation-delivery',
          },
        ],
      },
    }),
    'applied',
  );

  assert.deepEqual(
    (useAppStore.getState().queuedUserMessagesBySession.s_1 ?? []).map((entry) => entry.id),
    [firstLocalId],
  );
  const formal = useAppStore.getState().userMessagesBySession.s_1 ?? [];
  assert.equal(formal.length, 1);
  assert.equal(formal[0]?.content, 'Apply the full feedback.');
  assert.equal(formal[0]?.attachments?.[0]?.id, 'delivery-image');
  assert.equal(formal[0]?.operationId, 'operation-delivery');
  assert.equal(formal[0]?.deliveryQueueId, 'input_delivery');

  useAppStore
    .getState()
    .markQueuedUserMessageAccepted('s_1', deliveredLocalId, 'input_delivery', 'interrupt');
  assert.deepEqual(
    (useAppStore.getState().queuedUserMessagesBySession.s_1 ?? []).map((entry) => entry.id),
    [firstLocalId],
  );
  assert.equal(useAppStore.getState().userMessagesBySession.s_1?.length, 1);
});

test('a delivered input outside the active run and turn cannot inject an old query owner', () => {
  useAppStore.setState({ sessions: [sidebarSession] });
  useAppStore.getState().replaceRuntimeProfileProjection(profile);
  useAppStore.getState().appendUserMessage('s_1', 'current query', 300);

  useAppStore.getState().replaceSessionLiveProjection({
    ...live,
    cursor: { runtimeId: 'rt_1', sessionId: 's_1', journalEpoch: 'journal_1', seq: 8 },
    activeRun: {
      runId: 'run_current',
      sessionId: 's_1',
      turnId: 'turn_current',
      phase: 'running',
      startedAt: 250,
    },
    queuedInputs: [
      {
        inputId: 'input_old',
        sessionId: 's_1',
        delivery: 'interrupt',
        state: 'delivered',
        createdAt: 100,
        deliveredAt: 120,
        runId: 'run_old',
        deliverySeq: 2,
        contentPreview: 'old query outside the newest page',
        entryId: 'entry_old',
        turnId: 'turn_old',
      },
      {
        inputId: 'input_same_run_old_turn',
        sessionId: 's_1',
        delivery: 'interrupt',
        state: 'delivered',
        createdAt: 130,
        deliveredAt: 140,
        runId: 'run_current',
        deliverySeq: 3,
        contentPreview: 'old query from the previous root turn',
        entryId: 'entry_same_run_old_turn',
        turnId: 'turn_previous',
      },
    ],
  });

  assert.deepEqual(
    (useAppStore.getState().userMessagesBySession.s_1 ?? []).map((message) => message.content),
    ['current query'],
  );
});

test('a Run the profile newly reports ended marks its unseen Session unread unless cancelled', () => {
  useAppStore.setState({ sessions: [sidebarSession], sessionFlags: {}, currentSessionId: null });
  const ended = (
    revision: number,
    runId: string,
    phase: 'completed' | 'cancelled' | 'failed',
  ): SpaceRuntimeProfileProjectionT => ({
    ...profile,
    projectionRevision: revision,
    cursor: { runtimeId: 'rt_1', seq: revision },
    sessions: [
      {
        sessionId: 's_1',
        surface: 'code',
        createdAt: 1,
        lastActivityAt: revision,
        queuedRuns: [],
        lastTerminalRun: { runId, sessionId: 's_1', phase, completedAt: revision },
      },
    ],
  });
  const unread = () => useAppStore.getState().sessionFlags.s_1?.unread === true;
  const store = useAppStore.getState();

  store.replaceRuntimeProfileProjection(ended(2, 'run_0', 'completed'));
  assert.equal(unread(), false, 'the first profile only hydrates what already ended');
  store.replaceRuntimeProfileProjection(ended(3, 'run_1', 'cancelled'));
  assert.equal(unread(), false, 'a cancel was the user’s own action');
  store.replaceRuntimeProfileProjection(ended(4, 'run_2', 'failed'));
  assert.equal(unread(), true);

  useAppStore.setState({ sessionFlags: {}, currentSessionId: 's_1' });
  store.replaceRuntimeProfileProjection(ended(5, 'run_3', 'completed'));
  assert.equal(unread(), false, 'the Session on screen has been seen');
});
