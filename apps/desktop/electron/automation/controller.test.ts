import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { AutomationChangedPayloadT } from '@kodax-space/space-ipc-schema';
import {
  AUTOMATION_HOST_REQUEST_ID_RE,
  AutomationConflictError,
  AutomationController,
  AutomationValidationError,
  buildAutomationRequestId,
  createProductionAutomationHostAdapter,
  mergeAutomationSessionPolicy,
  type AutomationHostAdapter,
  type AutomationHostDispatchRequest,
  type AutomationHostRunObservation,
  type AutomationProductionHostClient,
  type HostSessionPolicy,
} from './controller.js';
import { AutomationStore } from './store.js';
import { resolveAutomationToolPolicy } from './tool-profiles.js';

interface Harness {
  readonly tmpDir: string;
  readonly projectDir: string;
  readonly dbPath: string;
  readonly events: AutomationChangedPayloadT[];
  readonly dispatches: AutomationHostDispatchRequest[];
  nowMs: number;
  controller: AutomationController;
  cleanup(): Promise<void>;
}

async function createHarness(
  options: {
    readonly stepsByRunId?: Map<string, AutomationHostRunObservation[]>;
    readonly onWaitStep?: (
      runId: string,
      callIndex: number,
    ) => Promise<AutomationHostRunObservation>;
    readonly failDispatch?: Error;
  } = {},
): Promise<Harness> {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-f097-t1-'));
  const projectDir = path.join(tmpDir, 'project');
  await fs.mkdir(projectDir, { recursive: true });
  const dbPath = path.join(tmpDir, 'automations.sqlite');
  const events: AutomationChangedPayloadT[] = [];
  const dispatches: AutomationHostDispatchRequest[] = [];
  const waitCounts = new Map<string, number>();
  let runSeq = 0;

  const harness: Harness = {
    tmpDir,
    projectDir,
    dbPath,
    events,
    dispatches,
    nowMs: Date.parse('2026-12-20T10:00:00.000Z'),
    controller: null as unknown as AutomationController,
    async cleanup() {
      await harness.controller.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    },
  };

  const hostAdapter: AutomationHostAdapter = {
    async dispatchRun(req) {
      dispatches.push(req);
      if (options.failDispatch) throw options.failDispatch;
      runSeq += 1;
      return {
        sessionId: `sess-${runSeq}`,
        runId: `host-run-${runSeq}`,
      };
    },
    async waitForRunStep(runId) {
      const idx = waitCounts.get(runId) ?? 0;
      waitCounts.set(runId, idx + 1);
      if (options.onWaitStep) {
        return options.onWaitStep(runId, idx);
      }
      const scripted = options.stepsByRunId?.get(runId);
      if (scripted && idx < scripted.length) {
        return scripted[idx]!;
      }
      return {
        phase: 'completed',
        outcome: {
          status: 'completed',
          finalText: 'Done checking project.',
          totalTokens: 120,
        },
      };
    },
  };

  harness.controller = new AutomationController({
    dbPath,
    hostAdapter,
    clock: { now: () => harness.nowMs },
    onChanged: (evt) => events.push(evt),
  });

  return harness;
}

test('SQLite CRUD, filtering, setEnabled, and optimistic revision conflict rejection', async (t) => {
  const h = await createHarness();
  t.after(async () => {
    await h.cleanup();
  });

  const created = await h.controller.create({
    name: 'Morning Health Check',
    prompt: 'Inspect build logs and report regressions.',
    projectRoot: h.projectDir,
    surface: 'code',
    toolProfile: 'monitor_readonly',
    permissionMode: 'plan',
  });
  assert.equal(created.name, 'Morning Health Check');
  assert.equal(created.enabled, true);
  assert.equal(created.state, 'ready');
  assert.equal(created.toolProfile, 'monitor_readonly');
  assert.equal(created.permissionMode, 'plan');

  const partnerCreated = await h.controller.create({
    name: 'Weekly Digest',
    prompt: 'Summarize weekly partner updates.',
    projectRoot: h.projectDir,
    surface: 'partner',
    toolProfile: 'report_writer',
    permissionMode: 'accept-edits',
  });

  const all = await h.controller.list();
  assert.equal(all.length, 2);

  const codeOnly = await h.controller.list({ surface: 'code' });
  assert.equal(codeOnly.length, 1);
  assert.equal(codeOnly[0]?.id, created.id);

  const partnerOnly = await h.controller.list({ surface: 'partner' });
  assert.equal(partnerOnly.length, 1);
  assert.equal(partnerOnly[0]?.id, partnerCreated.id);

  const updated = await h.controller.update({
    id: created.id,
    expectedRevisionId: created.revisionId,
    name: 'Morning Health Check v2',
    toolProfile: 'report_writer',
  });
  assert.equal(updated.name, 'Morning Health Check v2');
  assert.equal(updated.toolProfile, 'report_writer');
  assert.notEqual(updated.revisionId, created.revisionId);

  // Stale revisionId must reject with AutomationConflictError
  await assert.rejects(
    () =>
      h.controller.update({
        id: created.id,
        expectedRevisionId: created.revisionId,
        name: 'Stale Write',
      }),
    (err: unknown) => err instanceof AutomationConflictError,
  );

  // Toggle disabled -> paused, re-enable -> ready
  const paused = await h.controller.setEnabled({ id: created.id, enabled: false });
  assert.equal(paused.enabled, false);
  assert.equal(paused.state, 'paused');

  const resumed = await h.controller.setEnabled({ id: created.id, enabled: true });
  assert.equal(resumed.enabled, true);
  assert.equal(resumed.state, 'ready');

  const deleted = await h.controller.delete(created.id);
  assert.equal(deleted, true);
  assert.equal(await h.controller.get(created.id), null);
  assert.ok(h.events.some((e) => e.reason === 'created' && e.definitionId === created.id));
  assert.ok(h.events.some((e) => e.reason === 'updated' && e.definitionId === created.id));
  assert.ok(h.events.some((e) => e.reason === 'deleted' && e.definitionId === created.id));
});

test('runNow dispatches with deterministic requestId, exact tool profile mapping, and tracks completion', async (t) => {
  const h = await createHarness();
  t.after(async () => {
    await h.cleanup();
  });

  const def = await h.controller.create({
    name: 'Readonly Audit',
    prompt: 'Audit repo dependencies.',
    projectRoot: h.projectDir,
    surface: 'code',
    toolProfile: 'monitor_readonly',
    permissionMode: 'accept-edits',
  });

  const { run } = await h.controller.runNow(def.id, { triggerInstance: 'manual-42' });
  const expectedRequestId = buildAutomationRequestId(def.id, def.revisionId, 'manual-42');
  assert.equal(run.requestId, expectedRequestId);
  assert.match(run.requestId, AUTOMATION_HOST_REQUEST_ID_RE);
  assert.ok(run.requestId.length <= 64);
  assert.equal(run.requestId.includes(':'), false);
  assert.equal(run.sessionId, 'sess-1');
  assert.equal(run.runId, 'host-run-1');

  // Replaying the exact same triggerInstance is idempotent (zero duplicate host dispatch)
  const replay = await h.controller.runNow(def.id, { triggerInstance: 'manual-42' });
  assert.equal(replay.run.id, run.id);
  assert.equal(h.dispatches.length, 1);

  const dispatched = h.dispatches[0]!;
  assert.equal(dispatched.requestId, expectedRequestId);
  assert.equal(dispatched.policy.interactions, 'wait');
  assert.equal(dispatched.policy.allowBackgroundShell, false);
  assert.ok(dispatched.policy.tools?.includes('read'));
  assert.ok(dispatched.policy.tools?.includes('grep'));
  assert.equal(dispatched.policy.tools?.includes('bash'), false);
  assert.equal(dispatched.policy.tools?.includes('write'), false);

  await h.controller.waitForIdle();

  const runs = await h.controller.listRuns(def.id);
  assert.equal(runs.length, 1);
  assert.equal(runs[0]?.status, 'completed');
  assert.equal(runs[0]?.summary, 'Done checking project.');
  assert.equal(runs[0]?.totalTokens, 120);

  const refreshed = await h.controller.get(def.id);
  assert.equal(refreshed?.state, 'ready');
  assert.equal(refreshed?.lastRunStatus, 'completed');
  assert.equal(refreshed?.lastRunSessionId, 'sess-1');
  assert.equal(refreshed?.firedHits, 1);
});

test('runNow validates projectRoot exists before dispatching to Host', async (t) => {
  const h = await createHarness();
  t.after(async () => {
    await h.cleanup();
  });

  const missingDir = path.join(h.tmpDir, 'does-not-exist');
  const def = await h.controller.create({
    name: 'Missing Project Check',
    prompt: 'Check status',
    projectRoot: missingDir,
    surface: 'code',
  });

  await assert.rejects(() => h.controller.runNow(def.id), /projectRoot/i);
  assert.equal(h.dispatches.length, 0);
});

function createDeferred(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

test('waiting_interaction transitions run status without ever auto-approving', async (t) => {
  const waitingDeferred = createDeferred();
  const releaseDeferred = createDeferred();

  const h = await createHarness({
    async onWaitStep(_runId, callIndex) {
      if (callIndex === 0) {
        return { phase: 'waiting_permission' };
      }
      if (callIndex === 1) {
        waitingDeferred.resolve();
        await releaseDeferred.promise;
        return {
          phase: 'completed',
          outcome: {
            status: 'completed',
            finalText: 'Completed after human approval.',
          },
        };
      }
      return {
        phase: 'completed',
        outcome: { status: 'completed', finalText: 'Completed.' },
      };
    },
  });
  t.after(async () => {
    releaseDeferred.resolve();
    await h.cleanup();
  });

  const def = await h.controller.create({
    name: 'Report Writer Task',
    prompt: 'Write daily report to REPORT.md',
    projectRoot: h.projectDir,
    surface: 'partner',
    toolProfile: 'report_writer',
    permissionMode: 'accept-edits',
  });

  await h.controller.runNow(def.id);
  await waitingDeferred.promise;

  const duringRuns = await h.controller.listRuns(def.id);
  assert.equal(duringRuns[0]?.status, 'waiting_interaction');
  const duringDef = await h.controller.get(def.id);
  assert.equal(duringDef?.lastRunStatus, 'waiting_interaction');

  // Verify policy was strictly interactions: 'wait', write allowed, bash disallowed
  const dispatched = h.dispatches[0]!;
  assert.equal(dispatched.policy.interactions, 'wait');
  assert.equal(dispatched.policy.allowBackgroundShell, false);
  assert.ok(dispatched.policy.tools?.includes('write'));
  assert.equal(dispatched.policy.tools?.includes('bash'), false);

  releaseDeferred.resolve();
  await h.controller.waitForIdle();

  const afterRuns = await h.controller.listRuns(def.id);
  assert.equal(afterRuns[0]?.status, 'completed');
  assert.equal(afterRuns[0]?.summary, 'Completed after human approval.');
});

test('resolveAutomationToolPolicy distinguishes all three profiles', () => {
  const ro = resolveAutomationToolPolicy('monitor_readonly');
  assert.equal(ro.allowBackgroundShell, false);
  assert.ok(ro.tools?.includes('read'));
  assert.equal(ro.tools?.includes('write'), false);
  assert.equal(ro.tools?.includes('bash'), false);

  const rw = resolveAutomationToolPolicy('report_writer');
  assert.equal(rw.allowBackgroundShell, false);
  assert.ok(rw.tools?.includes('read'));
  assert.ok(rw.tools?.includes('write'));
  assert.ok(rw.tools?.includes('edit'));
  assert.equal(rw.tools?.includes('bash'), false);

  const full = resolveAutomationToolPolicy('full_automation');
  assert.equal(full.allowBackgroundShell, true);
  assert.equal(full.tools, undefined);
});

test('SQLite data persists across close and reopen, and failed/stopped runs settle state cleanly', async (t) => {
  const steps = new Map<string, AutomationHostRunObservation[]>([
    [
      'host-run-1',
      [
        {
          phase: 'failed',
          outcome: { status: 'failed', message: 'Provider rate limit' },
        },
      ],
    ],
  ]);
  const h = await createHarness({ stepsByRunId: steps });
  let reopened: AutomationController | null = null;
  t.after(async () => {
    if (reopened) await reopened.close();
    await h.cleanup();
  });

  const def = await h.controller.create({
    name: 'Persist Across Restart',
    prompt: 'Check health.',
    projectRoot: h.projectDir,
    surface: 'code',
  });
  await h.controller.runNow(def.id, { triggerInstance: 'manual-fail' });
  await h.controller.waitForIdle();

  const runsBefore = await h.controller.listRuns(def.id);
  assert.equal(runsBefore[0]?.status, 'failed');
  assert.equal(runsBefore[0]?.errorMessage, 'Provider rate limit');

  await h.controller.close();

  reopened = new AutomationController({ dbPath: h.dbPath });
  const loaded = await reopened.get(def.id);
  assert.equal(loaded?.name, 'Persist Across Restart');
  assert.equal(loaded?.state, 'ready');
  assert.equal(loaded?.lastRunStatus, 'failed');
  const loadedRuns = await reopened.listRuns(def.id);
  assert.equal(loadedRuns.length, 1);
  assert.equal(loadedRuns[0]?.status, 'failed');
});

test('production host adapter emits Host-valid requestIds (<= 64 chars, no colons) and merges Partner/Wiki & reuse_dedicated policies cleanly', async (t) => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-f097-prod-adapter-'));
  const projectDir = path.join(tmpDir, 'project');
  await fs.mkdir(projectDir, { recursive: true });
  const dbPath = path.join(tmpDir, 'automations.sqlite');

  const recordedCalls: Array<{ readonly method: string; readonly params: Record<string, unknown> }> = [];
  const policyBySession = new Map<string, HostSessionPolicy>();
  const resolvedBeforeSubmit: string[] = [];
  let createdCount = 0;

  const fakeClient: AutomationProductionHostClient = {
    async call(method, params) {
      recordedCalls.push({ method, params: params as Record<string, unknown> });
      if (method === 'session.create') {
        createdCount += 1;
        return { session: { id: `prod-sess-${createdCount}` } } as never;
      }
      if (method === 'session.get') {
        const sid = (params as { sessionId: string }).sessionId;
        return { session: { id: sid } } as never;
      }
      if (method === 'session.settings.get') {
        return { revision: 'set-rev-1', settings: { provider: 'anthropic' } } as never;
      }
      if (method === 'session.settings.update') {
        return { revision: 'set-rev-2', settings: { provider: 'anthropic' } } as never;
      }
      if (method === 'session.policy.get') {
        const sid = (params as { sessionId: string }).sessionId;
        return { policy: policyBySession.get(sid) ?? {} } as never;
      }
      if (method === 'session.policy.update') {
        const p = params as { sessionId: string; policy: HostSessionPolicy };
        policyBySession.set(p.sessionId, p.policy);
        return { policy: p.policy } as never;
      }
      if (method === 'input.submit') {
        const p = params as { sessionId: string };
        resolvedBeforeSubmit.push(`submit:${p.sessionId}`);
        return { input: { id: 'in-1', runId: `prod-run-${createdCount}` } } as never;
      }
      if (method === 'run.wait') {
        return {
          run: {
            phase: 'completed',
            outcome: { status: 'completed', finalText: 'Partner report ready.' },
          },
        } as never;
      }
      throw new Error(`Unexpected Host method: ${method}`);
    },
  };

  const partnerBasePolicy: HostSessionPolicy = {
    agentProfile: {
      id: 'partner.analyst',
      name: 'Partner Analyst',
      version: '1.0.0',
      surface: 'partner',
      instructions: 'Stay aligned with Partner sources.',
    },
    defaultSkill: { name: 'partner-briefing' },
    verification: { summary: 'Cite verified sources.' },
    interactions: 'wait',
    prompt: {
      kodaxGuidance: 'keep',
      context: [
        { key: 'wiki-mounts', kind: 'reference', text: 'Mounted Wiki: Team Knowledge Base' },
      ],
    },
  };

  const syncCalls: string[] = [];
  const adapter = createProductionAutomationHostAdapter({
    getClient: async () => fakeClient,
    issueRunLeases: async () => ({
      credential: 'cred-lease-1',
      hostTools: 'tools-lease-1',
      assertCanSubmit: () => {},
    }),
    syncSessionPolicyAndWikis: async (sessionId) => {
      syncCalls.push(sessionId);
      // Simulate runtimeHostAdapter.applySessionPolicyAndWikis writing Partner + Wiki base policy
      const current = policyBySession.get(sessionId);
      policyBySession.set(sessionId, current ?? partnerBasePolicy);
    },
  });

  const controller = new AutomationController({
    dbPath,
    hostAdapter: adapter,
    clock: { now: () => Date.parse('2026-12-20T12:00:00.000Z') },
  });
  t.after(async () => {
    await controller.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  // 1. Partner isolated automation with budget -> preserves ADR-012 Partner preset + Wiki context
  const partnerDef = await controller.create({
    name: 'Partner Weekly Research',
    prompt: 'Review sources and draft brief.',
    projectRoot: projectDir,
    surface: 'partner',
    toolProfile: 'report_writer',
    permissionMode: 'accept-edits',
    budget: { maxIter: 12, maxDurationMs: 90_000, maxTokens: 40_000 },
  });
  await controller.runNow(partnerDef.id, { triggerInstance: 'partner-slot-1' });
  await controller.waitForIdle();

  // Every emitted Host requestId strictly matches /^[A-Za-z0-9_-]{1,128}$/ and <= 64 chars
  const hostReqIds = recordedCalls
    .map((c) => c.params.requestId)
    .filter((id): id is string => typeof id === 'string');
  assert.equal(hostReqIds.length, 4);
  for (const id of hostReqIds) {
    assert.match(id, AUTOMATION_HOST_REQUEST_ID_RE, `Invalid Host requestId: ${id}`);
    assert.ok(id.length <= 64, `Expected requestId <= 64 chars, got ${id.length}: ${id}`);
    assert.equal(id.includes(':'), false);
  }
  const expectedBase = buildAutomationRequestId(partnerDef.id, partnerDef.revisionId, 'partner-slot-1');
  assert.deepEqual(hostReqIds, [
    `${expectedBase}_session`,
    `${expectedBase}_settings`,
    `${expectedBase}_policy`,
    `${expectedBase}_input`,
  ]);

  assert.deepEqual(syncCalls, ['prod-sess-1']);
  const finalPartnerPolicy = policyBySession.get('prod-sess-1');
  assert.ok(finalPartnerPolicy);
  assert.equal(finalPartnerPolicy.agentProfile?.id, 'partner.analyst');
  assert.equal(finalPartnerPolicy.defaultSkill?.name, 'partner-briefing');
  assert.equal(finalPartnerPolicy.verification?.summary, 'Cite verified sources.');
  assert.equal(finalPartnerPolicy.prompt?.kodaxGuidance, 'keep');
  assert.ok(finalPartnerPolicy.prompt?.context?.some((c) => c.key === 'wiki-mounts'));
  assert.equal(finalPartnerPolicy.interactions, 'wait');
  assert.equal(finalPartnerPolicy.allowBackgroundShell, false);
  assert.ok(finalPartnerPolicy.tools?.includes('write'));
  assert.deepEqual(finalPartnerPolicy.budget, {
    maxIter: 12,
    maxDurationMs: 90_000,
    maxTokens: 40_000,
  });
  assert.deepEqual(finalPartnerPolicy.leases, {
    credential: 'cred-lease-1',
    hostTools: 'tools-lease-1',
  });

  // 2. reuse_dedicated merge replaces stale f097-* context entries while preserving non-F097 entries
  const mergedDedicated = mergeAutomationSessionPolicy(
    {
      ...partnerBasePolicy,
      prompt: {
        kodaxGuidance: 'keep',
        context: [
          { key: 'wiki-mounts', kind: 'reference', text: 'Wiki A' },
          { key: 'custom-team-rule', kind: 'rule', text: 'Always cite ticket IDs' },
          { key: 'f097-trigger-delta', kind: 'reference', text: 'STALE DELTA' },
        ],
      },
    },
    {
      allowBackgroundShell: true,
      interactions: 'wait',
      prompt: {
        context: [{ key: 'f097-trigger-delta', kind: 'reference', text: 'FRESH DELTA' }],
      },
    },
  );
  assert.equal(mergedDedicated.agentProfile?.id, 'partner.analyst');
  assert.equal(mergedDedicated.prompt?.kodaxGuidance, 'keep');
  assert.deepEqual(
    mergedDedicated.prompt?.context?.map((c) => `${c.key}:${c.text}`),
    [
      'wiki-mounts:Wiki A',
      'custom-team-rule:Always cite ticket IDs',
      'f097-trigger-delta:FRESH DELTA',
    ],
  );
});

test('setEnabled refuses to bypass needs_review, pre-dispatch failure rolls back write-capable pendingCursor without 3s spin, and stats.lastCheckedAt is projected', async (t) => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-f097-c3-'));
  const projectDir = path.join(tmpDir, 'project');
  const watchDir = path.join(projectDir, 'inbox');
  await fs.mkdir(watchDir, { recursive: true });
  const dbPath = path.join(tmpDir, 'automations.sqlite');

  let nowMs = Date.parse('2026-12-21T10:00:00.000Z');
  let failHostDispatch = true;
  let dispatchAttempts = 0;

  const hostAdapter: AutomationHostAdapter = {
    async dispatchRun() {
      dispatchAttempts += 1;
      if (failHostDispatch) {
        throw new Error('Host temporarily unreachable');
      }
      return { sessionId: `sess-rec-${dispatchAttempts}`, runId: `run-rec-${dispatchAttempts}` };
    },
    async waitForRunStep() {
      return {
        phase: 'completed',
        outcome: { status: 'completed', finalText: 'Processed file.' },
      };
    },
  };

  const controller = new AutomationController({
    dbPath,
    hostAdapter,
    clock: { now: () => nowMs },
  });
  let inspectStore: AutomationStore | null = null;
  t.after(async () => {
    inspectStore?.close();
    await controller.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  // Create write-capable watch automation with budget
  const def = await controller.create({
    name: 'Inbox Processor',
    prompt: 'Process incoming report.',
    projectRoot: projectDir,
    surface: 'code',
    toolProfile: 'report_writer',
    budget: { maxIter: 8, maxDurationMs: 45_000, maxTokens: 20_000 },
    triggers: [{ id: 'w-inbox', kind: 'watch', path: 'inbox', stream: 'directory' }],
  });

  // Tick 1: baseline capture -> projects lastCheckedAt into stats
  await controller.tick();
  const afterBaseline = await controller.get(def.id);
  assert.equal(afterBaseline?.stats?.lastCheckedAt, nowMs);
  assert.deepEqual(afterBaseline?.budget, { maxIter: 8, maxDurationMs: 45_000, maxTokens: 20_000 });

  // Add a file, Tick 2: Host dispatch fails BEFORE Run is created
  await fs.writeFile(path.join(watchDir, 'report.txt'), 'new data', 'utf8');
  nowMs += 3_000;
  await controller.tick();
  assert.equal(dispatchAttempts, 1);

  // pendingCursor MUST be rolled back cleanly (NOT orphaned) and backoff set -> no 3s infinite loop!
  inspectStore = new AutomationStore(dbPath);
  const triggerState = inspectStore.getTriggerState(def.id, 'w-inbox');
  assert.equal(triggerState?.pendingCursorJson, null);
  assert.equal(triggerState?.pendingRunRecordId, null);
  assert.ok(
    triggerState?.backoffUntil !== null && triggerState.backoffUntil > nowMs,
    'expected backoffUntil after pre-dispatch failure',
  );

  // Tick 3 seconds later -> MUST NOT spin/retry while in backoff!
  nowMs += 3_000;
  await controller.tick();
  assert.equal(dispatchAttempts, 1);

  // Once backoff elapses and Host recovers -> cleanly re-detects and succeeds
  failHostDispatch = false;
  nowMs = (triggerState?.backoffUntil ?? nowMs) + 1_000;
  await controller.tick();
  await controller.waitForIdle();
  assert.equal(dispatchAttempts, 2);

  // Now put an automation into needs_review via policy error and verify setEnabled CANNOT bypass review!
  const envDef = await controller.create({
    name: 'Sensitive Path Task',
    prompt: 'Check file.',
    projectRoot: projectDir,
    surface: 'code',
    triggers: [{ id: 'w-env', kind: 'watch', path: '.env', stream: 'file_tail' }],
  });
  nowMs += 3_000;
  await controller.tick();
  const needsReviewDef = await controller.get(envDef.id);
  assert.equal(needsReviewDef?.state, 'needs_review');

  await assert.rejects(
    () => controller.setEnabled({ id: envDef.id, enabled: true }),
    (err: unknown) =>
      err instanceof AutomationValidationError &&
      /requires review before changing enabled state/i.test(err.message),
  );
  await assert.rejects(
    () => controller.setEnabled({ id: envDef.id, enabled: false }),
    (err: unknown) =>
      err instanceof AutomationValidationError &&
      /requires review before changing enabled state/i.test(err.message),
  );
  // State must remain needs_review until resolveReview is called
  assert.equal((await controller.get(envDef.id))?.state, 'needs_review');
  const resolved = await controller.resolveReview(envDef.id, 'skip_resume');
  assert.equal(resolved.state, 'ready');
  assert.equal(resolved.enabled, true);
});

test('Production adapter resolves provider fast/deep modelTier when explicit model is omitted', async () => {
  const settingsPatches: Array<Record<string, unknown>> = [];
  const fakeClient: AutomationProductionHostClient = {
    async call(method, params) {
      if (method === 'session.create') return { session: { id: 'tier-sess-1' } } as never;
      if (method === 'session.settings.get') {
        return { revision: 'rev-1', settings: { provider: 'zhipu-coding' } } as never;
      }
      if (method === 'session.settings.update') {
        settingsPatches.push((params as { patch: Record<string, unknown> }).patch);
        return { revision: 'rev-2', settings: { provider: 'zhipu-coding' } } as never;
      }
      if (method === 'session.policy.get') return { policy: {} } as never;
      if (method === 'session.policy.update') return { policy: {} } as never;
      if (method === 'input.submit') return { input: { id: 'in-1', runId: 'run-1' } } as never;
      if (method === 'run.wait') {
        return {
          run: { phase: 'completed', outcome: { status: 'completed', finalText: 'ok' } },
        } as never;
      }
      throw new Error(`Unexpected method: ${method}`);
    },
  };

  const adapter = createProductionAutomationHostAdapter({
    getClient: async () => fakeClient,
    issueRunLeases: async () => ({}),
    syncSessionPolicyAndWikis: async () => {},
    resolveTierModel: async (providerId, tier) =>
      providerId === 'zhipu-coding' && tier === 'fast' ? 'glm-5.3-flash' : undefined,
  });

  const baseDef = {
    id: 'auto-tier',
    revisionId: 'rev-1',
    name: 'Monitor',
    prompt: 'Check status',
    projectRoot: '/tmp/proj',
    surface: 'code' as const,
    enabled: true,
    state: 'ready' as const,
    sessionMode: 'isolated' as const,
    continuityRuns: 0,
    toolProfile: 'monitor_readonly' as const,
    permissionMode: 'plan' as const,
    modelTier: 'fast' as const,
    missedRun: 'skip' as const,
    overlap: 'skip' as const,
    triggers: [],
    quietHits: 0,
    firedHits: 0,
    createdAt: '2026-12-23T00:00:00.000Z',
    updatedAt: '2026-12-23T00:00:00.000Z',
  };

  await adapter.dispatchRun({
    definition: baseDef,
    requestId: 'req-tier-1',
    policy: { interactions: 'wait', allowBackgroundShell: false },
  });
  assert.equal(settingsPatches[0]?.model, 'glm-5.3-flash');

  // Explicit model always overrides modelTier
  await adapter.dispatchRun({
    definition: { ...baseDef, model: 'glm-5.4' },
    requestId: 'req-tier-2',
    policy: { interactions: 'wait', allowBackgroundShell: false },
  });
  assert.equal(settingsPatches[1]?.model, 'glm-5.4');
});
