import assert from 'node:assert/strict';
import test from 'node:test';

import {
  decodeRuntimeActorTaskId,
  encodeRuntimeActorTaskId,
  isRuntimeActorTaskId,
  preflightHostAgent,
  projectHostDispatchableAgent,
  projectHostRegistration,
  projectHostRegistrationAsDispatchable,
  projectRuntimeActorEvent,
  projectRuntimeActorTask,
  projectRuntimeActorTaskEvents,
  projectRuntimeActorTreeSnapshot,
  type HostActorAgent,
  type HostActorDetail,
  type HostActorEvent,
  type HostActorOutput,
  type HostActorTree,
  type HostAgentRegistration,
} from '../kodax/runtime/runtime-agent-projection.js';

const T0 = Date.parse('2026-07-19T00:00:00.000Z');
const T1 = Date.parse('2026-07-19T00:00:01.000Z');
const T2 = Date.parse('2026-07-19T00:00:02.000Z');
const T3 = Date.parse('2026-07-19T00:00:03.000Z');

const detail: HostActorDetail = {
  actor: {
    path: '/root/reference',
    taskName: 'reference',
    parentPath: '/root',
    kind: 'external',
    state: 'idle',
    capabilities: {
      tools: [],
      filesystem: 'none',
      network: false,
      providers: [],
      canAskUser: false,
    },
    turnIds: ['turn_1'],
    mailboxCursor: 0,
    createdAt: T0,
    updatedAt: T2,
    revision: 2,
  },
  turns: [
    {
      turnId: 'turn_1',
      actorPath: '/root/reference',
      sequence: 1,
      state: 'completed',
      objective: 'verify Runtime Actor projection',
      forkTurns: 'none',
      metadata: {
        agentId: 'external:reference',
        expectedConfigurationRevision: 'revision-1',
        protocol: 'http',
      },
      createdAt: T0,
      startedAt: T1,
      completedAt: T2,
      revision: 2,
    },
  ],
  mailbox: [],
};

test('Runtime Actor identities round-trip through the legacy task id boundary', () => {
  const taskId = encodeRuntimeActorTaskId({ actorPath: '/root/reference', turnId: 'turn_1' });
  assert.equal(isRuntimeActorTaskId(taskId), true);
  assert.deepEqual(decodeRuntimeActorTaskId(taskId), {
    actorPath: '/root/reference',
    turnId: 'turn_1',
  });
  assert.throws(() => decodeRuntimeActorTaskId('legacy-task'));
});

test('Runtime external Actor turns project v2 UTC timestamps and expectedConfigurationRevision', () => {
  const output: HostActorOutput = {
    actorPath: '/root/reference',
    turnId: 'turn_1',
    state: 'completed',
    output: 'done',
    artifacts: [],
    progress: [{ sequence: 1, kind: 'status', summary: 'complete', createdAt: T2 }],
  };
  const task = projectRuntimeActorTask('s_code', detail, detail.turns[0]!, output);
  assert.equal(task.agentId, 'external:reference');
  assert.equal(task.configurationRevision, 'revision-1');
  assert.equal(task.state, 'completed');
  assert.equal(task.route, 'external');
  assert.equal(task.parentTaskId, 's_code');
  assert.equal(task.createdAt, '2026-07-19T00:00:00.000Z');
  assert.equal(task.updatedAt, '2026-07-19T00:00:02.000Z');
  assert.equal(task.output, 'done');
  assert.equal(task.progress?.message, 'complete');
});

test('Runtime Actor task events synthesize lifecycle audit trail with cursor pagination', () => {
  const taskId = encodeRuntimeActorTaskId({ actorPath: '/root/reference', turnId: 'turn_1' });
  const output: HostActorOutput = {
    actorPath: '/root/reference',
    turnId: 'turn_1',
    state: 'completed',
    output: 'done',
    progress: [{ sequence: 1, kind: 'status', summary: 'working step', createdAt: T1 }],
  };
  const all = projectRuntimeActorTaskEvents(taskId, detail, detail.turns[0]!, output, 0);
  assert.equal(all.events.length, 4);
  assert.deepEqual(
    all.events.map((item) => [item.seq, item.type, item.state]),
    [
      [1, 'submitted', 'submitted'],
      [2, 'state', 'working'],
      [3, 'progress', undefined],
      [4, 'state', 'completed'],
    ],
  );
  assert.equal(all.nextCursor, 4);

  const tail = projectRuntimeActorTaskEvents(taskId, detail, detail.turns[0]!, output, 2);
  assert.deepEqual(
    tail.events.map((item) => item.seq),
    [3, 4],
  );
  assert.equal(tail.nextCursor, 4);

  const empty = projectRuntimeActorTaskEvents(taskId, detail, detail.turns[0]!, output, 4);
  assert.deepEqual(empty, { events: [], nextCursor: 4 });
});

test('Runtime Actor events retain the host sequence cursor and terminal state', () => {
  const event: HostActorEvent = {
    sequence: 7,
    kind: 'turn_interrupted',
    actorPath: '/root/reference',
    turnId: 'turn_1',
    createdAt: T3,
  };
  assert.deepEqual(projectRuntimeActorEvent(event), {
    taskId: encodeRuntimeActorTaskId({ actorPath: '/root/reference', turnId: 'turn_1' }),
    seq: 7,
    timestamp: '2026-07-19T00:00:03.000Z',
    type: 'cancellation',
    state: 'canceled',
    cancellation: 'confirmed',
  });
});

test('v2 actor.agents and agent.registration.list project into Space IPC shapes', () => {
  const actorAgent: HostActorAgent = {
    id: 'ext:reviewer',
    name: 'Reviewer',
    description: 'Remote A2A reviewer',
    protocol: 'a2a',
    configurationRevision: 'rev-42',
    control: { followup: true, interrupt: true, streaming: true, artifacts: false },
    effects: { remote: 'read', workspace: 'none' },
    dispatch: { status: 'busy', reasons: ['max concurrency reached'], retryAfterMs: 3_000 },
  };
  const listing = projectHostDispatchableAgent(actorAgent, '2026-07-19T00:00:00.000Z');
  assert.equal(listing.descriptor.agentId, 'ext:reviewer');
  assert.equal(listing.descriptor.capabilities.inputRequired, 'supported');
  assert.equal(listing.descriptor.capabilities.artifacts, 'unsupported');
  assert.deepEqual(listing.dispatchability, {
    status: 'busy',
    checkedAt: '2026-07-19T00:00:00.000Z',
    reasons: ['max concurrency reached'],
    retryAfterMs: 3_000,
  });

  const preflightBusy = preflightHostAgent(listing, 'rev-42', '2026-07-19T00:00:00.000Z');
  assert.equal(preflightBusy.ok, false);
  assert.deepEqual(preflightBusy.reasons, ['max concurrency reached']);

  const preflightMismatch = preflightHostAgent(
    {
      ...listing,
      dispatchability: { status: 'dispatchable', checkedAt: '2026-07-19T00:00:00.000Z', reasons: [] },
    },
    'rev-old',
    '2026-07-19T00:00:00.000Z',
  );
  assert.equal(preflightMismatch.ok, false);
  assert.deepEqual(preflightMismatch.reasons, ['configuration revision changed']);

  const registration: HostAgentRegistration = {
    agentId: 'ext:reviewer',
    displayName: 'Reviewer',
    description: 'Remote A2A reviewer',
    enabled: false,
    executorId: 'a2a',
    protocol: 'a2a',
    configurationRevision: 'rev-42',
    endpointIdentityHash: 'hash-1',
    credentialConfigured: true,
    capabilities: {
      streaming: 'supported',
      durableTasks: 'conditional',
      inputRequired: 'unsupported',
      cancellation: 'supported',
      artifacts: 'unsupported',
    },
    effects: { remote: 'read', workspace: 'none' },
    diagnostics: ['disabled by operator'],
  };
  const summary = projectHostRegistration(registration, actorAgent);
  assert.equal(summary.adapterKind, 'runtime');
  assert.equal(summary.inputRequired, true);

  const fallback = projectHostRegistrationAsDispatchable(
    registration,
    true,
    '2026-07-19T00:00:00.000Z',
  );
  assert.equal(fallback.dispatchability.status, 'unavailable');
  assert.ok(fallback.dispatchability.reasons.includes('external agent registration is disabled'));
  assert.ok(fallback.dispatchability.reasons.includes('disabled by operator'));
});

test('Runtime Actor tree projection preserves recursive lifecycle and bounded activity', () => {
  const longSummary = 'x'.repeat(5_000);
  const tree: HostActorTree = {
    revision: 9,
    activeNonRootTurns: 1,
    maxConcurrentThreads: 4,
    items: [
      {
        path: '/root/reviewer',
        taskName: 'reviewer',
        parentPath: '/root',
        kind: 'native',
        state: 'running',
        capabilities: {
          tools: [],
          filesystem: 'read',
          network: false,
          providers: [],
          canAskUser: false,
        },
        turnIds: ['turn_review'],
        currentTurnId: 'turn_review',
        mailboxCursor: 0,
        createdAt: T0,
        updatedAt: T2,
        revision: 3,
        latestTurn: {
          turnId: 'turn_review',
          state: 'running',
          summary: longSummary,
          summaryTruncated: false,
          recentActivity: Array.from({ length: 40 }, (_, index) => ({
            sequence: index + 1,
            kind: 'status',
            summary: `activity ${index + 1}`,
            createdAt: T2,
          })),
        },
      },
      {
        path: '/root',
        taskName: 'root',
        kind: 'native',
        state: 'running',
        capabilities: {
          tools: [],
          filesystem: 'write',
          network: true,
          providers: [],
          canAskUser: true,
        },
        turnIds: [],
        mailboxCursor: 0,
        createdAt: T0,
        updatedAt: T2,
        revision: 2,
      },
    ],
  };

  const snapshot = projectRuntimeActorTreeSnapshot('rt_1', 's_1', tree, 41);

  assert.equal(snapshot.actors[0]?.path, '/root');
  assert.equal(snapshot.actors[1]?.path, '/root/reviewer');
  assert.equal(snapshot.actors[1]?.latestTurn?.recentActivity.length, 32);
  assert.equal(snapshot.actors[1]?.latestTurn?.recentActivity[0]?.sequence, 9);
  assert.equal(snapshot.actors[1]?.latestTurn?.summary.length, 4_096);
  assert.equal(snapshot.actors[1]?.latestTurn?.summaryTruncated, true);
  assert.equal(snapshot.eventCursor, 41);
});

test('Runtime Actor tree projection retains newest active Agents after the IPC cap', () => {
  const historicalActors: HostActorTree['items'] = Array.from({ length: 300 }, (_, index) => {
    const isNewestActive = index === 299;
    const turnId = `turn_${index}`;
    const updatedAt = Date.UTC(2026, 6, 27, 0, 0, index);
    return {
      path: `/root/agent-${index}`,
      taskName: `agent-${index}`,
      parentPath: '/root',
      kind: 'native',
      state: isNewestActive ? 'running' : 'idle',
      capabilities: {
        tools: [],
        filesystem: 'read',
        network: false,
        providers: [],
        canAskUser: false,
      },
      turnIds: [turnId],
      ...(isNewestActive ? { currentTurnId: turnId } : {}),
      mailboxCursor: 0,
      createdAt: Date.UTC(2026, 6, 27, 0, 0, 0),
      updatedAt,
      revision: index + 1,
      latestTurn: {
        turnId,
        state: isNewestActive ? 'running' : 'completed',
        summary: isNewestActive ? 'Still reviewing' : 'Done',
        summaryTruncated: false,
        recentActivity: [],
      },
    };
  });
  const tree: HostActorTree = {
    revision: 301,
    activeNonRootTurns: 1,
    maxConcurrentThreads: 4,
    items: [
      {
        path: '/root',
        taskName: 'root',
        kind: 'native',
        state: 'running',
        capabilities: {
          tools: [],
          filesystem: 'write',
          network: true,
          providers: [],
          canAskUser: true,
        },
        turnIds: [],
        mailboxCursor: 0,
        createdAt: Date.UTC(2026, 6, 27, 0, 0, 0),
        updatedAt: Date.UTC(2026, 6, 27, 0, 5, 0),
        revision: 1,
      },
      ...historicalActors,
    ],
  };

  const snapshot = projectRuntimeActorTreeSnapshot('rt_1', 's_1', tree, 301);

  assert.equal(snapshot.actors.length, 256);
  assert.equal(snapshot.actors[0]?.path, '/root');
  assert.equal(snapshot.actors[1]?.path, '/root/agent-299');
  assert.equal(snapshot.actors[1]?.currentTurnId, 'turn_299');
  assert.equal(
    snapshot.actors.some((actor) => actor.path === '/root/agent-0'),
    false,
  );
});

test('Actor iteration and terminal cause cross the IPC boundary', () => {
  const iteration = { current: 200, max: 200 };
  const tree: HostActorTree = {
    revision: 1,
    activeNonRootTurns: 0,
    maxConcurrentThreads: 4,
    items: [
      {
        ...detail.actor,
        latestTurn: {
          turnId: 'turn_1',
          state: 'failed',
          summary: 'partial',
          summaryTruncated: false,
          iteration,
          terminationReason: 'iteration_limit',
          recentActivity: [
            {
              sequence: 1,
              kind: 'status',
              summary: 'Iteration 200/200',
              createdAt: T2,
              iteration,
            },
          ],
        },
      },
    ],
  };
  const projected = projectRuntimeActorTreeSnapshot('rt_1', 's_code', tree, 1);
  assert.deepEqual(projected.actors[0]?.latestTurn?.iteration, iteration);
  assert.equal(projected.actors[0]?.latestTurn?.terminationReason, 'iteration_limit');
  assert.deepEqual(projected.actors[0]?.latestTurn?.recentActivity[0]?.iteration, iteration);
});
