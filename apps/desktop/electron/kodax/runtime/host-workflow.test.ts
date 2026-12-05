import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_WORKFLOW_POLICY,
  buildHostWorkflowStartParams,
  buildWorkflowHostPolicy,
  diffViewWorkflows,
  isTerminalWorkflowStatus,
  normalizeWorkflowPolicy,
  projectHostWorkflow,
  type HostViewWorkflow,
  type HostWorkflowDetail,
} from './host-workflow.js';

test('normalizeWorkflowPolicy applies defaults, hard limits, and 0 = unlimited tokenBudget', () => {
  assert.deepEqual(normalizeWorkflowPolicy(undefined), DEFAULT_WORKFLOW_POLICY);
  assert.deepEqual(normalizeWorkflowPolicy(null), DEFAULT_WORKFLOW_POLICY);
  assert.deepEqual(
    normalizeWorkflowPolicy({
      maxAgents: 999,
      maxConcurrency: 999,
      tokenBudget: 250_000_000,
    }),
    { maxAgents: 64, maxConcurrency: 16, tokenBudget: 100_000_000 },
  );
  assert.deepEqual(
    normalizeWorkflowPolicy({
      maxAgents: 0,
      maxConcurrency: -5,
      tokenBudget: 0,
    }),
    { maxAgents: 1, maxConcurrency: 1, tokenBudget: 0 },
  );
  assert.equal(normalizeWorkflowPolicy({ tokenBudget: 500 }).tokenBudget, 10_000);
  assert.equal(normalizeWorkflowPolicy({ tokenBudget: -10 }).tokenBudget, 0);
  assert.deepEqual(buildWorkflowHostPolicy(DEFAULT_WORKFLOW_POLICY), {
    maxAgents: 16,
    maxConcurrency: 8,
    tokenBudget: 0,
  });
});

test('buildHostWorkflowStartParams maps name, request, and inline sources with v2 leases', () => {
  const named = buildHostWorkflowStartParams(
    {
      sessionId: 's_1',
      projectRoot: 'C:\\repo',
      source: { kind: 'name', name: 'deep-review' },
      args: { scope: 'staged' },
      provider: 'anthropic',
      model: 'claude-sonnet',
    },
    {
      requestId: 'req_1',
      sessionId: 's_1',
      leases: { credential: 'cred_1', hostTools: 'tools_1' },
    },
  );
  assert.deepEqual(named, {
    requestId: 'req_1',
    sessionId: 's_1',
    name: 'deep-review',
    args: { scope: 'staged' },
    provider: 'anthropic',
    model: 'claude-sonnet',
    leases: { credential: 'cred_1', hostTools: 'tools_1' },
  });

  const requested = buildHostWorkflowStartParams(
    {
      sessionId: 's_1',
      projectRoot: 'C:\\repo',
      source: { kind: 'request', request: 'audit auth' },
    },
    { requestId: 'req_2', sessionId: 's_1', leases: {} },
  );
  assert.deepEqual(requested, {
    requestId: 'req_2',
    sessionId: 's_1',
    request: 'audit auth',
  });

  const inline = buildHostWorkflowStartParams(
    {
      sessionId: 's_1',
      projectRoot: 'C:\\repo',
      source: { kind: 'inline', manifest: { name: 'saved' }, source: 'export default {}' },
    },
    { requestId: 'req_3', sessionId: 's_1', leases: { credential: 'cred_1' } },
  );
  assert.deepEqual(inline, {
    requestId: 'req_3',
    sessionId: 's_1',
    script: { manifest: { name: 'saved' }, source: 'export default {}' },
    leases: { credential: 'cred_1' },
  });
});

test('projectHostWorkflow maps v2 workflow.get localResult to WorkflowRunT', () => {
  const startedAt = Date.UTC(2026, 6, 12, 0, 0, 0);
  const endedAt = Date.UTC(2026, 6, 12, 0, 0, 12);
  const detail: HostWorkflowDetail = {
    id: 'wf_1',
    name: 'review',
    displayName: 'Deep Review',
    status: 'stopped',
    spawnedAgents: 2,
    startedAt,
    updatedAt: endedAt,
    endedAt,
    runId: 'run_owner_1',
    runDir: 'C:\\repo\\.kodax\\wf_1',
    goal: 'Check PR',
    source: 'command',
    items: [
      {
        id: 'item_1',
        title: 'Inspect diff',
        kind: 'agent',
        status: 'completed',
        startedAt,
        endedAt,
        summary: 'Looks good',
      },
    ],
    counts: { pending: 0, running: 0, completed: 1, failed: 0, cancelled: 0, skipped: 0 },
    progress: {
      spawnedAgents: 2,
      finishedAgents: 2,
      activeAgents: 0,
      failedAgents: 0,
      stoppedAgents: 0,
    },
    result: 'A'.repeat(10_000),
    artifacts: [{ name: 'report.md', path: 'C:\\repo\\report.md', description: 'Summary' }],
  };

  const projected = projectHostWorkflow(detail, {
    sessionId: 's_1',
    surface: 'code',
    projectRoot: 'C:\\repo',
  });
  assert.ok(projected);
  assert.equal(projected.runId, 'wf_1');
  assert.equal(projected.workflowName, 'review');
  assert.equal(projected.status, 'cancelled');
  assert.equal(projected.startedAt, '2026-07-12T00:00:00.000Z');
  assert.equal(projected.updatedAt, '2026-07-12T00:00:12.000Z');
  assert.equal(projected.elapsedMs, 12_000);
  assert.equal(projected.sessionId, 's_1');
  assert.equal(projected.surface, 'code');
  assert.equal(projected.projectRoot, 'C:\\repo');
  assert.equal(projected.resultSummary?.length, 8192);
  assert.deepEqual(projected.managementCapabilities, { rename: false, delete: false });
  assert.equal(projected.resultSource, 'session');
  assert.equal(projected.items[0]?.startedAt, '2026-07-12T00:00:00.000Z');
  assert.equal(projected.artifacts?.[0]?.path, 'C:\\repo\\report.md');
});

test('diffViewWorkflows detects new, updated, and terminal workflow transitions', () => {
  const running: HostViewWorkflow = {
    id: 'wf_1',
    name: 'review',
    status: 'running',
    spawnedAgents: 1,
    startedAt: 1000,
    updatedAt: 1500,
  };
  const first = diffViewWorkflows(new Map(), [running]);
  assert.deepEqual(first.changed, [{ id: 'wf_1', isNew: true, isTerminal: false }]);

  const unchanged = diffViewWorkflows(first.nextKeys, [running]);
  assert.deepEqual(unchanged.changed, []);

  const finished: HostViewWorkflow = {
    ...running,
    status: 'completed',
    updatedAt: 2000,
    endedAt: 2000,
  };
  const third = diffViewWorkflows(unchanged.nextKeys, [finished]);
  assert.deepEqual(third.changed, [{ id: 'wf_1', isNew: false, isTerminal: true }]);
  assert.equal(isTerminalWorkflowStatus('running'), false);
  assert.equal(isTerminalWorkflowStatus('paused'), false);
  assert.equal(isTerminalWorkflowStatus('completed'), true);
  assert.equal(isTerminalWorkflowStatus('stopped'), true);
});
