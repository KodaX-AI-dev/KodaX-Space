import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { AutomationChangedPayloadT } from '@kodax-space/space-ipc-schema';
import {
  AutomationConflictError,
  AutomationController,
  type AutomationHostAdapter,
  type AutomationHostDispatchRequest,
  type AutomationHostRunObservation,
} from './controller.js';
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
  const expectedRequestId = `f097:${def.id}:${def.revisionId}:manual-42`;
  assert.equal(run.requestId, expectedRequestId);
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
