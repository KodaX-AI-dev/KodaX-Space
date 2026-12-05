import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentActorTreeSnapshotT, WorkflowRunT } from '@kodax-space/space-ipc-schema';
import type { MessageKey } from '../../renderer/src/i18n/messages.js';
import { buildTaskDockRunView } from '../../renderer/src/shell/taskDockProjection.js';
import { getCachedTaskDockRunView } from '../../renderer/src/shell/useTaskDockRunView.js';

test('recovered terminal Run outranks leftover plan and budget state', () => {
  for (const runtimePhase of ['interrupted', 'cancelled', 'completed', 'failed'] as const) {
    const view = buildTaskDockRunView({
      hasProject: true,
      hasSession: true,
      pendingSend: false,
      isStreaming: false,
      runtimePhase,
      todos: [{ id: 'narration', content: 'Synthesize narration', status: 'in_progress' }],
      managedStatus: {
        idleWaiting: false,
        harnessProfile: 'H2_PLAN_EXECUTE_EVAL',
        budgetApprovalRequired: true,
      },
    });
    assert.equal(
      view.mode,
      runtimePhase === 'failed' ? 'error' : runtimePhase === 'completed' ? 'completed' : 'idle',
    );
    if (runtimePhase === 'interrupted' || runtimePhase === 'cancelled')
      assert.match(view.headline, /stopped/i);
  }
});

test('unknown Runtime takes precedence over stale active todos and streaming', () => {
  const view = buildTaskDockRunView({
    hasProject: true,
    hasSession: true,
    pendingSend: false,
    isStreaming: true,
    runtimePhase: 'unknown',
    todos: [{ id: 'narration', content: 'Synthesize narration', status: 'in_progress' }],
  });
  assert.equal(view.mode, 'attention');
  assert.match(view.headline, /unconfirmed/i);
});

test('task dock cache follows Run recovery even when the streaming flag does not change', () => {
  const input = { hasProject: true, hasSession: true, pendingSend: false, isStreaming: true };
  getCachedTaskDockRunView({ ...input, runtimePhase: 'running' });
  const unknown = getCachedTaskDockRunView({ ...input, runtimePhase: 'unknown' });
  const recovered = getCachedTaskDockRunView({ ...input, runtimePhase: 'running' });
  assert.equal(unknown.mode, 'attention');
  assert.equal(recovered.mode, 'running');
});

test('task dock run projection prioritizes blocking permission attention', () => {
  const view = buildTaskDockRunView({
    hasProject: true,
    hasSession: true,
    pendingSend: true,
    isStreaming: false,
    hasPermissionRequest: true,
  });

  assert.equal(view.mode, 'attention');
  assert.equal(view.attentionKind, 'permission');
  assert.equal(view.primaryTarget, 'run');
});

test('task dock remains running after the current turn starts streaming', () => {
  const view = buildTaskDockRunView({
    hasProject: true,
    hasSession: true,
    pendingSend: false,
    isStreaming: true,
  });

  assert.equal(view.mode, 'running');
  assert.equal(view.severity, 'running');
  assert.equal(view.primaryTarget, 'run');
  assert.equal(view.headline, 'Run in progress');
});

test('task dock current streaming turn outranks an error from the previous turn', () => {
  const view = buildTaskDockRunView({
    hasProject: true,
    hasSession: true,
    pendingSend: false,
    // A streaming retry reports no terminal phase, so the failed Run no longer shows.
    isStreaming: true,
  });

  assert.equal(view.mode, 'running');
  assert.equal(view.headline, 'Run in progress');
});

test('task dock successful retry outranks an error from the previous turn', () => {
  const view = buildTaskDockRunView({
    hasProject: true,
    hasSession: true,
    pendingSend: false,
    // The latest terminal Run is the retry, so its phase is what the dock reads.
    isStreaming: false,
    runtimePhase: 'completed',
  });

  assert.equal(view.mode, 'completed');
  assert.equal(view.headline, 'Run complete');
});

test('task dock run projection routes active worker to agents', () => {
  const view = buildTaskDockRunView({
    hasProject: true,
    hasSession: true,
    pendingSend: false,
    isStreaming: false,
    managedStatus: {
      idleWaiting: false,
      harnessProfile: 'H2_PLAN_EXECUTE_EVAL',
      activeWorkerId: 'worker-1',
      activeWorkerTitle: 'Review worker',
    },
  });

  assert.equal(view.mode, 'running');
  assert.equal(view.primaryTarget, 'agents');
  assert.match(view.headline, /Review worker/);
});

test('task dock run projection uses the Runtime Actor tree for root and child status', () => {
  const actorSnapshot: AgentActorTreeSnapshotT = {
    runtimeId: 'rt_1',
    sessionId: 's_1',
    rootPath: '/root',
    revision: 3,
    eventCursor: 4,
    activeNonRootTurns: 1,
    maxConcurrentThreads: 4,
    actors: [
      {
        path: '/root',
        taskName: 'root',
        kind: 'native',
        state: 'running',
        createdAt: '2026-07-27T00:00:00.000Z',
        updatedAt: '2026-07-27T00:00:02.000Z',
        revision: 2,
      },
      {
        path: '/root/reviewer',
        taskName: 'Review Agent',
        parentPath: '/root',
        kind: 'native',
        state: 'running',
        currentTurnId: 'turn_review',
        createdAt: '2026-07-27T00:00:01.000Z',
        updatedAt: '2026-07-27T00:00:02.000Z',
        revision: 2,
        latestTurn: {
          turnId: 'turn_review',
          state: 'running',
          summary: 'Reviewing the patch',
          summaryTruncated: false,
          recentActivity: [],
        },
      },
    ],
  };
  const view = buildTaskDockRunView({
    hasProject: true,
    hasSession: true,
    pendingSend: false,
    isStreaming: false,
    actorSnapshot,
    managedStatus: {
      idleWaiting: false,
      harnessProfile: 'H2_PLAN_EXECUTE_EVAL',
      activeWorkerId: 'worker',
      activeWorkerTitle: 'Worker',
      childFanoutCount: 99,
    },
  });

  assert.equal(view.mode, 'running');
  assert.equal(view.primaryTarget, 'agents');
  assert.match(view.headline, /Review Agent/);
  assert.deepEqual(
    view.metrics.find((metric) => metric.key === 'agents'),
    { key: 'agents', label: 'Agents', value: '2 / 2 running' },
  );
});

test('task dock plan metric counts completed items only', () => {
  const view = buildTaskDockRunView({
    hasProject: true,
    hasSession: true,
    pendingSend: false,
    isStreaming: false,
    todos: [
      { id: 'a', content: 'A', status: 'completed' },
      { id: 'b', content: 'B', status: 'in_progress' },
      { id: 'c', content: 'C', status: 'pending' },
    ],
  });

  assert.deepEqual(
    view.metrics.find((metric) => metric.label === 'Plan'),
    { key: 'plan', label: 'Plan', value: '1/3' },
  );
});

test('task dock does not present SDK work units as a user budget limit', () => {
  const input = {
    hasProject: true,
    hasSession: true,
    pendingSend: false,
    isStreaming: false,
    budget: { used: 200, cap: 200 },
  };
  const view = buildTaskDockRunView(input);

  assert.equal(
    view.metrics.some((metric) => metric.value === '200/200'),
    false,
  );
});

test('task dock keeps a real budget approval signal when an agent is active', () => {
  const view = buildTaskDockRunView({
    hasProject: true,
    hasSession: true,
    pendingSend: false,
    isStreaming: false,
    managedStatus: {
      idleWaiting: false,
      harnessProfile: 'H1_EXECUTE_EVAL',
      budgetApprovalRequired: true,
      activeWorkerId: 'reviewer',
      activeWorkerTitle: 'Reviewer',
    },
  });

  assert.equal(view.mode, 'attention');
  assert.equal(view.attentionKind, 'budget');
});

test('task dock run projection gives no-project actionable state', () => {
  const view = buildTaskDockRunView({
    hasProject: false,
    hasSession: false,
    pendingSend: false,
    isStreaming: false,
  });

  assert.equal(view.mode, 'no_project');
  assert.equal(view.severity, 'neutral');
});

test('task dock run projection gives neutral idle state before a session exists', () => {
  const view = buildTaskDockRunView({
    hasProject: true,
    hasSession: false,
    pendingSend: false,
    isStreaming: false,
  });

  assert.equal(view.mode, 'idle');
  assert.equal(view.severity, 'neutral');
  assert.equal(view.headline, 'Ready');
});

test('task dock run view cache reuses the same raw input snapshot', () => {
  const turnToolCalls = [] as const;
  const workflowRun = workflowRunFixture();
  const workflowRuns = [workflowRun];
  const t = (key: MessageKey): string => key;
  const input = {
    hasProject: true,
    hasSession: true,
    pendingSend: false,
    isStreaming: false,
    workflowRuns,
    turnToolCalls,
    t,
  };

  const first = getCachedTaskDockRunView(input);
  const second = getCachedTaskDockRunView({ ...input, workflowRuns: [workflowRun] });
  const streaming = getCachedTaskDockRunView({ ...input, isStreaming: true });
  const third = getCachedTaskDockRunView({ ...input, turnToolCalls: [] });

  assert.equal(second, first);
  assert.notEqual(streaming, first);
  assert.equal(streaming.mode, 'running');
  assert.notEqual(third, first);
});

function workflowRunFixture(): WorkflowRunT {
  return {
    runId: 'wf-test',
    workflowName: 'review',
    status: 'completed',
    startedAt: '2026-07-07T00:00:00.000Z',
    updatedAt: '2026-07-07T00:00:01.000Z',
    items: [],
    counts: { pending: 0, running: 0, completed: 0, failed: 0, cancelled: 0, skipped: 0 },
    progress: {
      spawnedAgents: 0,
      finishedAgents: 0,
      activeAgents: 0,
      failedAgents: 0,
      stoppedAgents: 0,
    },
  };
}

test('task dock cached root status follows the latest runtime iteration', () => {
  const input = {
    hasProject: true,
    hasSession: true,
    pendingSend: false,
    isStreaming: true,
    managedStatus: {
      idleWaiting: false,
      harnessProfile: 'H2_PLAN_EXECUTE_EVAL' as const,
      activeWorkerId: 'root-worker',
      activeWorkerTitle: 'Root Agent',
    },
    rootIteration: { current: 17, max: 500 },
  };
  const first = getCachedTaskDockRunView(input);
  assert.ok(first.detail?.includes('17/500'));
  const second = getCachedTaskDockRunView({ ...input, rootIteration: { current: 18, max: 500 } });
  assert.ok(second.detail?.includes('18/500'));
  assert.notStrictEqual(first, second);
});
