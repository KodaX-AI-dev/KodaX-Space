// F097-T7 Seam 1 Fault-Injection Integration Matrix (FI-01 through FI-06).

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { commitDataRootChange, copyDataRootWithSdk } from '../kodax/data-root-change.js';
import { readDataRootPointer } from '../kodax/data-root.js';
import { withSessionRunContext } from '../kodax/session-run-context.js';
import {
  AUTOMATION_HOST_REQUEST_ID_RE,
  AutomationController,
  buildAutomationRequestId,
  type AutomationHostAdapter,
  type AutomationHostDispatchRequest,
  type AutomationHostRunObservation,
  type AutomationNotificationEvent,
} from './controller.js';
import { AUTOMATION_QUIET_SIGNAL_REASON } from './mark-quiet-tool.js';
import type {
  AutomationDnsRecord,
  AutomationHttpRequest,
  AutomationHttpResult,
  AutomationNetworkClient,
} from './network-policy.js';
import {
  AUTOMATION_CREDENTIAL_BOUNDARY_CODE,
  AutomationProposalError,
  AutomationProposalService,
} from './proposals.js';
import { makeSpaceAutomationProposeHandler } from './propose-tool.js';
import { RESUME_HOLD_MS } from './scheduler.js';
import {
  AutomationStore,
  SANITIZED_COPY_SUMMARY,
  sanitizeCopiedAutomationDb,
} from './store.js';

function createDeferred<T = void>(): {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function makeLocalTime(year: number, month: number, day: number, hour: number, minute: number): number {
  return new Date(year, month - 1, day, hour, minute, 0, 0).getTime();
}

function createScriptedHost(options: {
  readonly onWaitStep?: (
    runId: string,
    callIndex: number,
    signal?: AbortSignal,
  ) => Promise<AutomationHostRunObservation>;
  readonly defaultOutcome?: NonNullable<AutomationHostRunObservation['outcome']>;
} = {}): {
  readonly adapter: AutomationHostAdapter;
  readonly dispatches: AutomationHostDispatchRequest[];
} {
  const dispatches: AutomationHostDispatchRequest[] = [];
  const waitCounts = new Map<string, number>();
  let seq = 0;

  const adapter: AutomationHostAdapter = {
    async dispatchRun(req) {
      dispatches.push(req);
      seq += 1;
      return { sessionId: `sess-${seq}`, runId: `host-run-${seq}` };
    },
    async waitForRunStep(runId, waitOpts) {
      const idx = waitCounts.get(runId) ?? 0;
      waitCounts.set(runId, idx + 1);
      if (options.onWaitStep) {
        return options.onWaitStep(runId, idx, waitOpts?.signal);
      }
      return {
        phase: 'completed',
        outcome: options.defaultOutcome ?? {
          status: 'completed',
          finalText: 'Completed cleanly.',
          totalTokens: 50,
        },
      };
    },
  };
  return { adapter, dispatches };
}

test('FI-01: ADR-011 data-root copy hygiene preserves definitions & cursors, sanitizes active/in-flight state, and boots with zero resurrected runs', async (t) => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-f097-fi01-'));
  const projectDir = path.join(tmpDir, 'project');
  const sourceRoot = path.join(tmpDir, 'source-root');
  const targetRoot = path.join(tmpDir, 'target-root');
  const emptyRoot = path.join(tmpDir, 'empty-root');
  const pointerFile = path.join(tmpDir, 'appdata', 'data-root.json');
  await fs.mkdir(projectDir, { recursive: true });
  await fs.mkdir(path.join(sourceRoot, 'space'), { recursive: true });
  await fs.mkdir(targetRoot, { recursive: true });
  await fs.mkdir(emptyRoot, { recursive: true });

  const sourceDbPath = path.join(sourceRoot, 'space', 'automations.sqlite');
  const targetDbPath = path.join(targetRoot, 'space', 'automations.sqlite');
  const logFile = path.join(projectDir, 'app.log');
  await fs.writeFile(logFile, 'initial-line\n', 'utf8');

  let sourceController: AutomationController | null = null;
  let targetController: AutomationController | null = null;
  let inspectStore: AutomationStore | null = null;

  t.after(async () => {
    inspectStore?.close();
    if (sourceController) await sourceController.close();
    if (targetController) await targetController.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  // Verify no-op when DB does not exist
  sanitizeCopiedAutomationDb(emptyRoot);
  assert.equal(existsSync(path.join(emptyRoot, 'space', 'automations.sqlite')), false);

  let nowMs = Date.parse('2026-12-21T10:00:00.000Z');
  const waitStarted = createDeferred<void>();
  const sourceHost = createScriptedHost({
    async onWaitStep(_runId, callIndex, signal) {
      if (callIndex === 0) {
        return { phase: 'waiting_permission' };
      }
      waitStarted.resolve();
      await new Promise<void>((resolve) => {
        if (signal?.aborted) {
          resolve();
          return;
        }
        signal?.addEventListener('abort', () => resolve(), { once: true });
      });
      throw new Error('aborted');
    },
  });

  sourceController = new AutomationController({
    dbPath: sourceDbPath,
    hostAdapter: sourceHost.adapter,
    clock: { now: () => nowMs },
  });

  // 1. Active running automation with watch trigger, baseline cursor, pending 2PC cursor, and in-flight waiting_interaction run
  const runningDef = await sourceController.create({
    name: 'Active Log Watcher',
    prompt: 'Analyze new log lines.',
    projectRoot: projectDir,
    surface: 'code',
    toolProfile: 'report_writer',
    triggers: [{ id: 'w-1', kind: 'watch', path: 'app.log', stream: 'file_tail' }],
  });
  await sourceController.tick(); // establish baseline cursor
  await fs.appendFile(logFile, 'ERROR: crash before copy\n', 'utf8');
  nowMs += 5_000;
  await sourceController.tick(); // stages pending_cursor_json + dispatches run
  await waitStarted.promise;

  // Also seed a second in-flight dispatched run + debounce/backoff timers directly into source DB
  const seedStore = new AutomationStore(sourceDbPath);
  const committedBaselineCursor = seedStore.getTriggerState(runningDef.id, 'w-1')?.cursorJson;
  assert.ok(committedBaselineCursor, 'baseline cursor must exist before copy');
  seedStore.insertRun({
    id: 'run-dispatched-extra',
    definitionId: runningDef.id,
    revisionId: runningDef.revisionId,
    triggerId: 'w-1',
    triggerKind: 'watch',
    requestId: `f097:${runningDef.id}:${runningDef.revisionId}:extra-dispatched`,
    status: 'dispatched',
    sessionId: 'sess-extra',
    runId: 'host-extra',
    startedAt: new Date(nowMs).toISOString(),
  });
  seedStore.recordTriggerError(
    runningDef.id,
    'w-1',
    'transient',
    'temporary glitch',
    new Date(nowMs).toISOString(),
    nowMs + 120_000,
  );
  seedStore.checkpointAndClose();

  // 2. Idle ready automation with completed run
  const readyHost = createScriptedHost();
  const readyStoreHelper = new AutomationController({
    dbPath: sourceDbPath,
    hostAdapter: readyHost.adapter,
    clock: { now: () => nowMs },
  });
  const readyDef = await readyStoreHelper.create({
    name: 'Ready Idle Check',
    prompt: 'Daily summary.',
    projectRoot: projectDir,
    surface: 'partner',
    triggers: [{ id: 's-1', kind: 'schedule', cadence: 'daily', times: ['09:00'] }],
  });
  await readyStoreHelper.runNow(readyDef.id, { triggerInstance: 'manual-ok' });
  await readyStoreHelper.waitForIdle();
  await readyStoreHelper.close();

  // Execute real ADR-011 commitDataRootChange (beforeCopy checkpoints+closes sourceController, SDK copies, sanitize runs before pointer)
  const copyResult = await commitDataRootChange(
    { target: targetRoot, copyFrom: sourceRoot },
    {
      pointerFile,
      copyRoot: copyDataRootWithSdk,
      beforeCopy: async () => {
        await sourceController?.close();
        sourceController = null;
      },
    },
  );
  assert.ok(copyResult && copyResult.files > 0);
  assert.equal(readDataRootPointer(pointerFile).pointer?.root, targetRoot);
  assert.equal(existsSync(path.join(targetRoot, 'space', 'automations.sqlite-wal')), false);
  assert.equal(existsSync(path.join(targetRoot, 'space', 'automations.sqlite-shm')), false);

  // Inspect sanitized target DB directly
  inspectStore = new AutomationStore(targetDbPath);
  const copiedRunning = inspectStore.getDefinition(runningDef.id);
  const copiedReady = inspectStore.getDefinition(readyDef.id);
  assert.ok(copiedRunning && copiedReady, 'both definitions must be preserved');
  assert.equal(copiedRunning.state, 'paused');
  assert.equal(copiedRunning.enabled, false);
  assert.equal(copiedRunning.nextFireAt, undefined);
  assert.equal(copiedReady.state, 'ready');
  assert.equal(copiedReady.enabled, true);

  const copiedRuns = inspectStore.listRuns(runningDef.id);
  assert.equal(copiedRuns.length, 2);
  for (const run of copiedRuns) {
    assert.equal(run.status, 'stopped');
    assert.equal(run.summary, SANITIZED_COPY_SUMMARY);
    assert.ok(run.endedAt);
  }
  const copiedReadyRuns = inspectStore.listRuns(readyDef.id);
  assert.equal(copiedReadyRuns[0]?.status, 'completed');

  const trigState = inspectStore.getTriggerState(runningDef.id, 'w-1');
  assert.equal(trigState?.cursorJson, committedBaselineCursor, 'committed cursor must be preserved');
  assert.equal(trigState?.pendingCursorJson, null);
  assert.equal(trigState?.pendingDelta, null);
  assert.equal(trigState?.pendingRunRecordId, null);
  assert.equal(trigState?.debounceUntil, null);
  assert.equal(trigState?.backoffUntil, null);
  inspectStore.close();
  inspectStore = null;

  // Boot fresh controller on targetRoot -> ZERO recovery needed, ZERO resurrected runs
  const targetHost = createScriptedHost();
  targetController = new AutomationController({
    dbPath: targetDbPath,
    hostAdapter: targetHost.adapter,
    clock: { now: () => nowMs + 10_000 },
  });
  const recoveredIds = targetController.recoverOnBoot();
  assert.deepEqual(recoveredIds, []);
  await targetController.tick();
  assert.equal(targetHost.dispatches.length, 0);

  // Source root remains read-only / intact (still has original running state)
  const verifySourceStore = new AutomationStore(sourceDbPath);
  try {
    const origRunning = verifySourceStore.getDefinition(runningDef.id);
    assert.equal(origRunning?.state, 'running');
  } finally {
    verifySourceStore.close();
  }
});

test('FI-02: sleep/wake 30s floodgate, deterministic stagger on coincident schedules, and bounded catchup (skip vs run-once)', async (t) => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-f097-fi02-'));
  const projectDir = path.join(tmpDir, 'project');
  await fs.mkdir(projectDir, { recursive: true });
  const dbPath = path.join(tmpDir, 'automations.sqlite');
  let nowMs = makeLocalTime(2026, 12, 21, 8, 55);
  const host = createScriptedHost();
  let idSeq = 0;

  const controller = new AutomationController({
    dbPath,
    hostAdapter: host.adapter,
    clock: { now: () => nowMs },
    generateId: () => `fi02-${++idSeq}`,
  });
  t.after(async () => {
    await controller.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  // Two coincident 09:00 schedules without exactTime -> must stagger deterministically within (0, 120s]
  const skipMissedDef = await controller.create({
    name: 'Skip Missed Daily',
    prompt: 'Daily check A.',
    projectRoot: projectDir,
    surface: 'code',
    missedRun: 'skip',
    triggers: [{ id: 's-1', kind: 'schedule', cadence: 'daily', times: ['09:00'], exactTime: false }],
  });
  const runOnceInWindowDef = await controller.create({
    name: 'Run Once Catchup Daily',
    prompt: 'Daily check B.',
    projectRoot: projectDir,
    surface: 'code',
    missedRun: 'run-once',
    triggers: [{ id: 's-1', kind: 'schedule', cadence: 'daily', times: ['09:00'], exactTime: false }],
  });
  const runOnceTooLateDef = await controller.create({
    name: 'Run Once Too Late',
    prompt: 'Earlier morning check.',
    projectRoot: projectDir,
    surface: 'code',
    missedRun: 'run-once',
    triggers: [{ id: 's-1', kind: 'schedule', cadence: 'daily', times: ['09:00'], exactTime: true }],
  });

  const nineAmMs = makeLocalTime(2026, 12, 21, 9, 0);
  const dueA = Date.parse(skipMissedDef.nextFireAt!);
  const dueB = Date.parse(runOnceInWindowDef.nextFireAt!);
  assert.ok(dueA > nineAmMs && dueA <= nineAmMs + 120_000, 'stagger A must be in (0, 120s]');
  assert.ok(dueB > nineAmMs && dueB <= nineAmMs + 120_000, 'stagger B must be in (0, 120s]');
  assert.notEqual(dueA, dueB, 'coincident definitions must stagger to distinct timestamps');

  // Establish initial tick at 08:55
  await controller.tick();

  // Simulate laptop sleep across 09:00 -> wake at 10:00 (1h late: past skip grace, within 4h run-once catchup)
  nowMs = makeLocalTime(2026, 12, 21, 10, 0);
  controller.notifySystemResume();
  await controller.tick();
  assert.equal(host.dispatches.length, 0, 'must hold all dispatches immediately on system resume');

  // Still inside 30s floodgate (+15s)
  nowMs += 15_000;
  await controller.tick();
  assert.equal(host.dispatches.length, 0, 'must hold all dispatches during 30s floodgate');

  // Advance past 30s floodgate
  nowMs += RESUME_HOLD_MS - 14_000;
  await controller.tick();
  await controller.waitForIdle();

  // skipMissedDef folded into skipped_missed; runOnceInWindowDef & runOnceTooLateDef fired once within 4h window
  const skipRuns = await controller.listRuns(skipMissedDef.id);
  assert.equal(skipRuns.length, 1);
  assert.equal(skipRuns[0]?.status, 'skipped_missed');

  const catchupRuns = await controller.listRuns(runOnceInWindowDef.id);
  assert.equal(catchupRuns.length, 1);
  assert.equal(catchupRuns[0]?.status, 'completed');

  // Now simulate a 5-hour sleep past next day's 09:00 (> 4h bounded catchup window -> folds into skipped_missed)
  const beforeSecondWakeDispatches = host.dispatches.length;
  nowMs = makeLocalTime(2026, 12, 22, 14, 0);
  controller.notifySystemResume();
  await controller.tick();
  nowMs += RESUME_HOLD_MS + 1_000;
  await controller.tick();
  await controller.waitForIdle();

  assert.equal(
    host.dispatches.length,
    beforeSecondWakeDispatches,
    'missed slots beyond 4h catchup window must fold into skipped_missed with zero dispatch',
  );
  const lateRuns = await controller.listRuns(runOnceTooLateDef.id);
  assert.ok(lateRuns.some((r) => r.status === 'skipped_missed'));
});

test('FI-03: deterministic requestId idempotence deduplicates identical trigger instances and isolates revisions', async (t) => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-f097-fi03-'));
  const projectDir = path.join(tmpDir, 'project');
  await fs.mkdir(projectDir, { recursive: true });
  const dbPath = path.join(tmpDir, 'automations.sqlite');
  const host = createScriptedHost();

  const controller = new AutomationController({
    dbPath,
    hostAdapter: host.adapter,
    clock: { now: () => Date.parse('2026-12-21T10:00:00.000Z') },
  });
  t.after(async () => {
    await controller.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  const def = await controller.create({
    name: 'Idempotent Audit',
    prompt: 'Verify lockfile.',
    projectRoot: projectDir,
    surface: 'code',
  });

  const triggerInstance = 'slot-1766311200000';
  const expectedReqId = buildAutomationRequestId(def.id, def.revisionId, triggerInstance);
  const first = await controller.runNow(def.id, { triggerInstance });
  assert.equal(first.run.requestId, expectedReqId);
  assert.match(first.run.requestId, AUTOMATION_HOST_REQUEST_ID_RE);

  // Redeliver exact same triggerInstance -> identical requestId, zero duplicate Host dispatch
  const replay = await controller.runNow(def.id, { triggerInstance });
  assert.equal(replay.run.id, first.run.id);
  assert.equal(replay.run.requestId, expectedReqId);
  assert.equal(host.dispatches.length, 1);
  await controller.waitForIdle();

  // Updating definition bumps revisionId -> distinct deterministic requestId dispatches cleanly
  const updated = await controller.update({
    id: def.id,
    expectedRevisionId: def.revisionId,
    prompt: 'Verify lockfile and changelog.',
  });
  const nextRun = await controller.runNow(def.id, { triggerInstance });
  assert.equal(nextRun.run.requestId, buildAutomationRequestId(def.id, updated.revisionId, triggerInstance));
  assert.match(nextRun.run.requestId, AUTOMATION_HOST_REQUEST_ID_RE);
  assert.notEqual(nextRun.run.requestId, expectedReqId);
  assert.equal(host.dispatches.length, 2);
  await controller.waitForIdle();
});

test('FI-04: 2PC crash recovery rolls back monitor_readonly (zero lost events) and holds write-capable for commit_continue vs skip_resume', async (t) => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-f097-fi04-'));
  const projectDir = path.join(tmpDir, 'project');
  await fs.mkdir(projectDir, { recursive: true });
  const dbPath = path.join(tmpDir, 'automations.sqlite');
  const roLog = path.join(projectDir, 'readonly.log');
  const rwLog = path.join(projectDir, 'writer.log');
  const fullLog = path.join(projectDir, 'full.log');
  await fs.writeFile(roLog, 'line-0\n', 'utf8');
  await fs.writeFile(rwLog, 'line-0\n', 'utf8');
  await fs.writeFile(fullLog, 'line-0\n', 'utf8');

  let nowMs = Date.parse('2026-12-21T10:00:00.000Z');
  let controller1: AutomationController | null = null;
  let controller2: AutomationController | null = null;
  t.after(async () => {
    if (controller1) await controller1.close();
    if (controller2) await controller2.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  // Crash-inducing host: accepts dispatch, then stalls indefinitely until close() aborts tracker
  let dispatchedCount = 0;
  const allThreeInFlight = createDeferred<void>();
  const crashingHost = createScriptedHost({
    async onWaitStep(_runId, _idx, signal) {
      dispatchedCount += 1;
      if (dispatchedCount === 3) allThreeInFlight.resolve();
      await new Promise<void>((resolve) => {
        if (signal?.aborted) {
          resolve();
          return;
        }
        signal?.addEventListener('abort', () => resolve(), { once: true });
      });
      throw new Error('process crashed');
    },
  });

  controller1 = new AutomationController({
    dbPath,
    hostAdapter: crashingHost.adapter,
    clock: { now: () => nowMs },
  });

  const roDef = await controller1.create({
    name: 'Readonly Tail',
    prompt: 'Inspect readonly log.',
    projectRoot: projectDir,
    surface: 'code',
    toolProfile: 'monitor_readonly',
    triggers: [{ id: 'w-ro', kind: 'watch', path: 'readonly.log', stream: 'file_tail' }],
  });
  const rwDef = await controller1.create({
    name: 'Report Writer Tail',
    prompt: 'Write report on writer log.',
    projectRoot: projectDir,
    surface: 'code',
    toolProfile: 'report_writer',
    triggers: [{ id: 'w-rw', kind: 'watch', path: 'writer.log', stream: 'file_tail' }],
  });
  const fullDef = await controller1.create({
    name: 'Full Automation Tail',
    prompt: 'Fix issues on full log.',
    projectRoot: projectDir,
    surface: 'code',
    toolProfile: 'full_automation',
    triggers: [{ id: 'w-full', kind: 'watch', path: 'full.log', stream: 'file_tail' }],
  });

  // Establish baseline cursors for all 3
  await controller1.tick();
  assert.equal(crashingHost.dispatches.length, 0);

  // Append events to all 3 logs -> all 3 dispatch and hang mid-run
  await fs.appendFile(roLog, 'EVENT-RO-1\n', 'utf8');
  await fs.appendFile(rwLog, 'EVENT-RW-1\n', 'utf8');
  await fs.appendFile(fullLog, 'EVENT-FULL-1\n', 'utf8');
  nowMs += 5_000;
  await controller1.tick();
  await allThreeInFlight.promise;

  // Simulate abrupt process exit before terminal persistence
  await controller1.close();
  controller1 = null;

  // Reboot new controller and run recoverOnBoot()
  const recoveredHost = createScriptedHost();
  controller2 = new AutomationController({
    dbPath,
    hostAdapter: recoveredHost.adapter,
    clock: { now: () => nowMs + 10_000 },
  });
  const recoveredIds = controller2.recoverOnBoot();
  assert.equal(recoveredIds.length, 3);

  const roAfterBoot = await controller2.get(roDef.id);
  const rwAfterBoot = await controller2.get(rwDef.id);
  const fullAfterBoot = await controller2.get(fullDef.id);
  assert.equal(roAfterBoot?.state, 'ready');
  assert.equal(roAfterBoot?.enabled, true);
  assert.equal(rwAfterBoot?.state, 'needs_review');
  assert.equal(rwAfterBoot?.enabled, false);
  assert.ok(rwAfterBoot?.reviewReason);
  assert.equal(fullAfterBoot?.state, 'needs_review');
  assert.equal(fullAfterBoot?.enabled, false);

  // Next tick re-delivers EVENT-RO-1 to monitor_readonly (zero lost events), while write-capable stay paused
  nowMs += 15_000;
  await controller2.tick();
  await controller2.waitForIdle();
  assert.equal(recoveredHost.dispatches.length, 1);
  assert.equal(recoveredHost.dispatches[0]?.definition.id, roDef.id);
  const roDelta = recoveredHost.dispatches[0]?.policy.prompt?.context.find(
    (c) => c.key === 'f097-trigger-delta',
  )?.text;
  assert.match(roDelta ?? '', /EVENT-RO-1/);

  // Resolve report_writer with commit_continue -> advances cursor, next tick does NOT re-fire EVENT-RW-1
  const rwResolved = await controller2.resolveReview(rwDef.id, 'commit_continue');
  assert.equal(rwResolved.state, 'ready');
  assert.equal(rwResolved.enabled, true);

  // Resolve full_automation with skip_resume -> rolls back pending cursor, next tick re-fires EVENT-FULL-1
  const fullResolved = await controller2.resolveReview(fullDef.id, 'skip_resume');
  assert.equal(fullResolved.state, 'ready');
  assert.equal(fullResolved.enabled, true);

  nowMs += 5_000;
  await controller2.tick();
  await controller2.waitForIdle();
  assert.equal(recoveredHost.dispatches.length, 2);
  assert.equal(recoveredHost.dispatches[1]?.definition.id, fullDef.id);
  const fullDelta = recoveredHost.dispatches[1]?.policy.prompt?.context.find(
    (c) => c.key === 'f097-trigger-delta',
  )?.text;
  assert.match(fullDelta ?? '', /EVENT-FULL-1/);
});

test('FI-05: Tier 0 hard-block, SSRF redirect & DNS rebinding, explicit LAN allow, login/WAF pseudo-200 auth, schema_drift 60s recheck, and proposal boundaries', async (t) => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-f097-fi05-'));
  const projectDir = path.join(tmpDir, 'project');
  await fs.mkdir(projectDir, { recursive: true });
  const dbPath = path.join(tmpDir, 'automations.sqlite');
  let nowMs = Date.parse('2026-12-21T10:00:00.000Z');
  const notifications: AutomationNotificationEvent[] = [];
  const httpCalls: AutomationHttpRequest[] = [];
  const host = createScriptedHost();

  const networkClient: AutomationNetworkClient = {
    async dnsLookup(hostname): Promise<readonly AutomationDnsRecord[]> {
      if (hostname === 'rebind.example.com') return [{ address: '127.0.0.1', family: 4 }];
      if (hostname === 'localhost') return [{ address: '127.0.0.1', family: 4 }];
      return [{ address: '93.184.216.34', family: 4 }];
    },
    async httpRequest(req): Promise<AutomationHttpResult> {
      httpCalls.push(req);
      if (req.url.hostname === 'redirect.example.com') {
        return {
          ok: true,
          statusCode: 302,
          headers: { location: 'http://127.0.0.1:8080/internal' },
          body: '',
        };
      }
      if (req.url.hostname === '192.168.1.10' || req.url.hostname === 'localhost') {
        return {
          ok: true,
          statusCode: 200,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ queue: { depth: 42 } }),
        };
      }
      if (req.url.hostname === 'login200.example.com') {
        return {
          ok: true,
          statusCode: 200,
          headers: { 'content-type': 'text/html' },
          body: '<html><head><title>Sign in</title></head><body><form><input type="password" name="pw"/></form></body></html>',
        };
      }
      if (req.url.hostname === 'drift.example.com') {
        return {
          ok: true,
          statusCode: 200,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ renamed_field: 99 }),
        };
      }
      return { ok: true, statusCode: 200, headers: {}, body: '{}' };
    },
  };

  const controller = new AutomationController({
    dbPath,
    hostAdapter: host.adapter,
    networkClient,
    clock: { now: () => nowMs },
    notify: (evt) => {
      notifications.push(evt);
    },
  });
  const proposals = new AutomationProposalService({
    controller,
    now: () => nowMs,
  });
  t.after(async () => {
    proposals.dispose();
    await controller.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  // 1. Tier 0 hard-block (zero HTTP request)
  const tier0Res = await controller.dryRunTrigger({
    projectRoot: projectDir,
    trigger: {
      id: 'dw-tier0',
      kind: 'data_watch',
      url: 'http://169.254.169.254/latest/meta-data/',
      intervalSeconds: 300,
      extract: { kind: 'text_lines', expr: 'meta-data' },
      condition: { op: 'changed' },
    },
  });
  assert.equal(tier0Res.errorKind, 'policy');
  assert.equal(httpCalls.length, 0);

  // 2. Public -> loopback 302 redirect -> policy -> needs_review
  const redirectDef = await controller.create({
    name: 'SSRF Redirect Guard',
    prompt: 'Check endpoint.',
    projectRoot: projectDir,
    surface: 'code',
    triggers: [
      {
        id: 'dw-redir',
        kind: 'data_watch',
        url: 'https://redirect.example.com/metrics',
        intervalSeconds: 300,
        extract: { kind: 'json_path', expr: 'queue.depth' },
        condition: { op: '>', value: 10 },
      },
    ],
  });

  // 3. DNS rebinding -> policy -> needs_review (zero HTTP call to 127.0.0.1)
  const rebindDef = await controller.create({
    name: 'DNS Rebinding Guard',
    prompt: 'Check endpoint.',
    projectRoot: projectDir,
    surface: 'code',
    triggers: [
      {
        id: 'dw-rebind',
        kind: 'data_watch',
        url: 'https://rebind.example.com/metrics',
        intervalSeconds: 300,
        extract: { kind: 'json_path', expr: 'queue.depth' },
        condition: { op: '>', value: 10 },
      },
    ],
  });

  // 4. Explicit LAN target allowed & dispatches on threshold match
  const lanDef = await controller.create({
    name: 'LAN Metrics Monitor',
    prompt: 'Check LAN queue.',
    projectRoot: projectDir,
    surface: 'code',
    triggers: [
      {
        id: 'dw-lan',
        kind: 'data_watch',
        url: 'http://192.168.1.10:3000/metrics',
        intervalSeconds: 300,
        extract: { kind: 'json_path', expr: 'queue.depth' },
        condition: { op: '>', value: 10 },
      },
    ],
  });

  // 5. Login/WAF pseudo-200 -> auth -> needs_review (never quiet)
  const loginDef = await controller.create({
    name: 'Pseudo-200 Login Guard',
    prompt: 'Check portal.',
    projectRoot: projectDir,
    surface: 'code',
    triggers: [
      {
        id: 'dw-login',
        kind: 'data_watch',
        url: 'https://login200.example.com/status',
        intervalSeconds: 300,
        extract: { kind: 'json_path', expr: 'queue.depth' },
        condition: { op: '>', value: 10 },
      },
    ],
  });

  // 6. Schema drift: 1st miss schedules 60s recheck, 2nd miss enters needs_review
  const driftDef = await controller.create({
    name: 'Schema Drift Guard',
    prompt: 'Check API field.',
    projectRoot: projectDir,
    surface: 'code',
    triggers: [
      {
        id: 'dw-drift',
        kind: 'data_watch',
        url: 'https://drift.example.com/api',
        intervalSeconds: 300,
        extract: { kind: 'json_path', expr: 'queue.depth' },
        condition: { op: '>', value: 10 },
      },
    ],
  });

  await controller.tick();
  await controller.waitForIdle();

  assert.equal((await controller.get(redirectDef.id))?.state, 'needs_review');
  assert.equal((await controller.get(rebindDef.id))?.state, 'needs_review');
  assert.equal(
    httpCalls.some((c) => c.pinned.address === '127.0.0.1'),
    false,
    'blocked SSRF/rebind targets must never receive an HTTP request',
  );
  assert.equal((await controller.get(loginDef.id))?.state, 'needs_review');
  assert.equal((await controller.get(loginDef.id))?.stats?.zeroTokenQuietHits, 0);
  assert.ok(
    notifications.some((n) => n.definition.id === loginDef.id && n.errorKind === 'auth'),
    'pseudo-200 login page must notify as auth, never quiet',
  );

  // LAN monitor succeeded and dispatched!
  assert.equal(host.dispatches.length, 1);
  assert.equal(host.dispatches[0]?.definition.id, lanDef.id);

  // Schema drift stays ready after 1st miss; enters needs_review after 60s recheck 2nd miss
  assert.equal((await controller.get(driftDef.id))?.state, 'ready');
  nowMs += 60_000;
  await controller.tick();
  assert.equal((await controller.get(driftDef.id))?.state, 'needs_review');
  assert.ok(
    notifications.some((n) => n.definition.id === driftDef.id && n.errorKind === 'schema_drift'),
  );

  // 7. Proposal boundaries: Plan Mode block, E_NOAI_CREDENTIAL_BOUNDARY, and TOCTOU hash mismatch
  const proposeTool = makeSpaceAutomationProposeHandler({ proposals });
  const baseRunContext = {
    sessionId: 'sess-chat-fi05',
    projectRoot: projectDir,
    surface: 'code' as const,
    permissionMode: 'accept-edits' as const,
    toolCallId: 'tc-fi05',
    taskSurface: 'repl' as const,
  };

  const planResp = await withSessionRunContext(
    { ...baseRunContext, permissionMode: 'plan', taskSurface: 'plan' },
    () =>
      proposeTool({
        name: 'Plan Blocked',
        prompt: 'Should not stage.',
        triggers: [{ id: 't-1', kind: 'schedule', cadence: 'daily', times: ['09:00'] }],
      }),
  );
  assert.match(planResp, /Plan Mode/i);
  assert.equal(proposals.list().length, 0);

  const credResp = await withSessionRunContext(baseRunContext, () =>
    proposeTool({
      name: 'Cred Rejected',
      prompt: 'Poll API.',
      headers: { Authorization: 'Bearer secret-token' },
      triggers: [{ id: 't-1', kind: 'schedule', cadence: 'daily', times: ['09:00'] }],
    }),
  );
  assert.match(credResp, new RegExp(AUTOMATION_CREDENTIAL_BOUNDARY_CODE));
  assert.equal(proposals.list().length, 0);

  const okResp = await withSessionRunContext(baseRunContext, () =>
    proposeTool({
      name: 'Valid Proposed Job',
      prompt: 'Check LAN API.',
      triggers: [
        {
          id: 't-lan',
          kind: 'data_watch',
          url: 'http://192.168.1.10:3000/metrics',
          intervalSeconds: 300,
          extract: { kind: 'json_path', expr: 'queue.depth' },
          condition: { op: '>', value: 10 },
        },
      ],
    }),
  );
  const parsedResp = JSON.parse(okResp) as { proposalId: string; localOrLanUrls: string[] };
  assert.deepEqual(parsedResp.localOrLanUrls, ['http://192.168.1.10:3000/metrics']);

  const defsBeforeApply = (await controller.list()).length;
  await assert.rejects(
    () =>
      proposals.apply({
        proposalId: parsedResp.proposalId,
        proposalHash: '0'.repeat(64),
      }),
    (err: unknown) => err instanceof AutomationProposalError && /hash mismatch/i.test(err.message),
  );
  assert.equal((await controller.list()).length, defsBeforeApply, 'TOCTOU mismatch must not persist');
});

test('FI-06: dual-surface dispatch isolation, unattended waiting_interaction deep-link without auto-approve, and LLM automation_quiet auto-archive with zero notifications', async (t) => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-f097-fi06-'));
  const codeDir = path.join(tmpDir, 'coder-repo');
  const partnerDir = path.join(tmpDir, 'partner-workspace');
  await fs.mkdir(codeDir, { recursive: true });
  await fs.mkdir(partnerDir, { recursive: true });
  const dbPath = path.join(tmpDir, 'automations.sqlite');

  const archivedSessions: string[] = [];
  const notifications: AutomationNotificationEvent[] = [];
  const waitingSeen = createDeferred<void>();
  const releaseWaiting = createDeferred<void>();

  const host = createScriptedHost({
    async onWaitStep(runId, callIndex) {
      if (runId === 'host-run-1') {
        // Coder unattended run hits waiting_permission
        if (callIndex === 0) return { phase: 'waiting_permission' };
        waitingSeen.resolve();
        await releaseWaiting.promise;
        return {
          phase: 'completed',
          outcome: { status: 'completed', finalText: 'Approved by user and completed.', totalTokens: 80 },
        };
      }
      // Partner isolated run concludes via LLM space_automation_mark_quiet (endRun)
      return {
        phase: 'completed',
        outcome: {
          status: 'completed',
          signalReason: `${AUTOMATION_QUIET_SIGNAL_REASON}:No new partner updates`,
          totalTokens: 45,
        },
      };
    },
  });

  const controller = new AutomationController({
    dbPath,
    hostAdapter: host.adapter,
    clock: { now: () => Date.parse('2026-12-21T10:00:00.000Z') },
    archiveSession: async (sessionId) => {
      archivedSessions.push(sessionId);
    },
    notify: (evt) => {
      notifications.push(evt);
    },
  });
  t.after(async () => {
    releaseWaiting.resolve();
    await controller.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  const coderDef = await controller.create({
    name: 'Coder Unattended Build',
    prompt: 'Run build and apply patch.',
    projectRoot: codeDir,
    surface: 'code',
    toolProfile: 'full_automation',
    permissionMode: 'accept-edits',
  });
  const partnerDef = await controller.create({
    name: 'Partner Quiet Digest',
    prompt: 'Check updates; mark quiet if none.',
    projectRoot: partnerDir,
    surface: 'partner',
    sessionMode: 'isolated',
    toolProfile: 'monitor_readonly',
  });

  // 1. Coder unattended run pauses at waiting_interaction without auto-approving and emits deep-link notification
  const coderStart = await controller.runNow(coderDef.id, { triggerInstance: 'fi06-code' });
  await waitingSeen.promise;
  assert.equal(host.dispatches[0]?.definition.surface, 'code');
  assert.equal(host.dispatches[0]?.definition.projectRoot, codeDir);
  assert.equal(host.dispatches[0]?.policy.interactions, 'wait');

  const waitingNotif = notifications.find((n) => n.kind === 'waiting_interaction');
  assert.ok(waitingNotif, 'must emit waiting_interaction notification for deep-link');
  assert.equal(waitingNotif.definition.surface, 'code');
  assert.equal(waitingNotif.definition.projectRoot, codeDir);
  assert.equal(waitingNotif.run?.sessionId, coderStart.run.sessionId);

  releaseWaiting.resolve();
  await controller.waitForIdle();
  notifications.length = 0;

  // 2. Partner isolated run marks quiet via endRun -> auto-archived, ZERO notifications emitted
  const partnerStart = await controller.runNow(partnerDef.id, { triggerInstance: 'fi06-partner' });
  await controller.waitForIdle();

  assert.equal(host.dispatches[1]?.definition.surface, 'partner');
  assert.equal(host.dispatches[1]?.definition.projectRoot, partnerDir);
  assert.deepEqual(archivedSessions, [partnerStart.run.sessionId]);
  assert.equal(notifications.length, 0, 'LLM quiet run must emit zero notifications');

  const partnerRuns = await controller.listRuns(partnerDef.id);
  assert.equal(partnerRuns[0]?.status, 'completed');
  assert.equal(partnerRuns[0]?.quiet, true);
  assert.equal(partnerRuns[0]?.quietReason, 'No new partner updates');
});
