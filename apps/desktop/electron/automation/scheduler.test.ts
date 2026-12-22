import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { AutomationChangedPayloadT, AutomationTriggerT } from '@kodax-space/space-ipc-schema';
import {
  AutomationController,
  type AutomationHostAdapter,
  type AutomationHostDispatchRequest,
  type AutomationHostRunObservation,
} from './controller.js';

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

function localTime(year: number, month: number, day: number, hour: number, minute = 0, second = 0): number {
  return new Date(year, month - 1, day, hour, minute, second, 0).getTime();
}

function createDeferred(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

async function createHarness(
  initialNowMs: number,
  options: {
    readonly onWaitStep?: (
      runId: string,
      callIndex: number,
    ) => Promise<AutomationHostRunObservation>;
  } = {},
): Promise<Harness> {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-f097-t2-'));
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
    nowMs: initialNowMs,
    controller: null as unknown as AutomationController,
    async cleanup() {
      await harness.controller.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    },
  };

  const hostAdapter: AutomationHostAdapter = {
    async dispatchRun(req) {
      dispatches.push(req);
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
      return {
        phase: 'completed',
        outcome: { status: 'completed', finalText: 'Scheduled run completed.', totalTokens: 64 },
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

test('1:N multi-time schedule union and previewSchedule returns next 3 sorted wall-clock runs with zero side effects', async (t) => {
  // Monday 2026-12-21 08:30 local
  const start = localTime(2026, 12, 21, 8, 30);
  const h = await createHarness(start);
  t.after(async () => {
    await h.cleanup();
  });

  const triggers: AutomationTriggerT[] = [
    {
      id: 't-sched',
      kind: 'schedule',
      cadence: 'daily',
      times: ['18:00', '10:00', '14:00'],
      exactTime: true,
    },
    {
      id: 't-once',
      kind: 'once',
      at: new Date(localTime(2026, 12, 21, 12, 0)).toISOString(),
    },
  ];

  const preview = h.controller.previewSchedule({ triggers, count: 3 });
  assert.deepEqual(preview.nextRuns, [
    localTime(2026, 12, 21, 10, 0),
    localTime(2026, 12, 21, 12, 0),
    localTime(2026, 12, 21, 14, 0),
  ]);
  assert.ok(preview.summary.length > 0);
  assert.equal((await h.controller.list()).length, 0);
  assert.equal(h.dispatches.length, 0);

  const created = await h.controller.create({
    name: 'Multi-Slot Digest',
    prompt: 'Summarize status.',
    projectRoot: h.projectDir,
    surface: 'code',
    triggers,
  });
  assert.equal(created.nextFireAt, new Date(localTime(2026, 12, 21, 10, 0)).toISOString());

  // Advance to 10:00:01 -> fires t-sched 10:00 slot, nextFireAt moves to 12:00 (t-once)
  h.nowMs = localTime(2026, 12, 21, 10, 0, 1);
  await h.controller.tick();
  await h.controller.waitForIdle();
  assert.equal(h.dispatches.length, 1);

  const afterFirst = await h.controller.get(created.id);
  assert.equal(afterFirst?.nextFireAt, new Date(localTime(2026, 12, 21, 12, 0)).toISOString());

  // Advance to 12:00:01 (+2h jump triggers 30s floodgate) -> advance 31s -> fires t-once, nextFireAt moves to 14:00
  h.nowMs = localTime(2026, 12, 21, 12, 0, 1);
  await h.controller.tick();
  assert.equal(h.dispatches.length, 1);
  h.nowMs = localTime(2026, 12, 21, 12, 0, 32);
  await h.controller.tick();
  await h.controller.waitForIdle();
  assert.equal(h.dispatches.length, 2);

  const afterSecond = await h.controller.get(created.id);
  assert.equal(afterSecond?.state, 'ready');
  assert.equal(afterSecond?.enabled, true);
  assert.equal(afterSecond?.nextFireAt, new Date(localTime(2026, 12, 21, 14, 0)).toISOString());
});

test('timer with active window respects weekday filter and overnight windows', async (t) => {
  // Friday 2026-12-25 11:30 local
  const friday = localTime(2026, 12, 25, 11, 30);
  const h = await createHarness(friday);
  t.after(async () => {
    await h.cleanup();
  });

  // Weekday daytime window 09:00-11:00 every 60m -> skips Sat/Sun, next 3 on Monday 12/28
  const weekdayPreview = h.controller.previewSchedule({
    triggers: [
      {
        id: 't-day',
        kind: 'timer',
        seconds: 3600,
        window: { start: '09:00', end: '11:00', weekdays: [1, 2, 3, 4, 5] },
      },
    ],
    count: 3,
  });
  assert.deepEqual(weekdayPreview.nextRuns, [
    localTime(2026, 12, 28, 9, 0),
    localTime(2026, 12, 28, 10, 0),
    localTime(2026, 12, 28, 11, 0),
  ]);

  // Overnight window 22:00-02:00 every 60m starting Friday 23:30
  h.nowMs = localTime(2026, 12, 25, 23, 30);
  const overnightTrigger: AutomationTriggerT = {
    id: 't-night',
    kind: 'timer',
    seconds: 3600,
    window: { start: '22:00', end: '02:00' },
  };
  const nightPreview = h.controller.previewSchedule({
    triggers: [overnightTrigger],
    count: 4,
  });
  assert.deepEqual(nightPreview.nextRuns, [
    localTime(2026, 12, 26, 0, 0),
    localTime(2026, 12, 26, 1, 0),
    localTime(2026, 12, 26, 2, 0),
    localTime(2026, 12, 26, 22, 0),
  ]);

  const def = await h.controller.create({
    name: 'Overnight Watch',
    prompt: 'Check nightly batch.',
    projectRoot: h.projectDir,
    surface: 'code',
    triggers: [overnightTrigger],
  });
  assert.equal(def.nextFireAt, new Date(localTime(2026, 12, 26, 0, 0)).toISOString());

  // Tick at 00:00:02 (inside overnight window) -> dispatches
  h.nowMs = localTime(2026, 12, 26, 0, 0, 2);
  await h.controller.tick();
  await h.controller.waitForIdle();
  assert.equal(h.dispatches.length, 1);

  // Tick at 03:00:00 and 03:00:31 (past floodgate, outside overnight window) -> 0 new dispatches
  h.nowMs = localTime(2026, 12, 26, 3, 0, 0);
  await h.controller.tick();
  h.nowMs = localTime(2026, 12, 26, 3, 0, 31);
  await h.controller.tick();
  await h.controller.waitForIdle();
  assert.equal(h.dispatches.length, 1);
});

test('deterministic staggerOffsetMs delays non-exact schedules by 1ms..120s while exactTime fires on the dot', async (t) => {
  const start = localTime(2026, 12, 21, 8, 55);
  const h = await createHarness(start);
  t.after(async () => {
    await h.cleanup();
  });

  const staggered = await h.controller.create({
    name: 'Staggered Daily',
    prompt: 'Check daily.',
    projectRoot: h.projectDir,
    surface: 'code',
    triggers: [{ id: 't-s', kind: 'schedule', cadence: 'daily', times: ['09:00'] }],
  });

  const exact = await h.controller.create({
    name: 'Exact Daily',
    prompt: 'Check exact.',
    projectRoot: h.projectDir,
    surface: 'code',
    triggers: [{ id: 't-e', kind: 'schedule', cadence: 'daily', times: ['09:00'], exactTime: true }],
  });

  const nominal = localTime(2026, 12, 21, 9, 0, 0);
  const exactNextMs = Date.parse(exact.nextFireAt!);
  const staggeredNextMs = Date.parse(staggered.nextFireAt!);

  assert.equal(exactNextMs, nominal);
  assert.ok(staggeredNextMs >= nominal + 1 && staggeredNextMs <= nominal + 120_000);

  // Preview with definitionId is deterministic and matches stored staggered time
  const previewA = h.controller.previewSchedule({
    triggers: staggered.triggers,
    count: 1,
    definitionId: staggered.id,
  });
  const previewB = h.controller.previewSchedule({
    triggers: staggered.triggers,
    count: 1,
    definitionId: staggered.id,
  });
  assert.equal(previewA.nextRuns[0], staggeredNextMs);
  assert.equal(previewB.nextRuns[0], staggeredNextMs);

  // At 09:00:00.000 -> only exact fires, staggered waits
  h.nowMs = nominal;
  await h.controller.tick();
  await h.controller.waitForIdle();
  assert.equal(h.dispatches.length, 1);
  assert.equal(h.dispatches[0]?.definition.id, exact.id);

  // Advance in <= 30s steps (avoiding >60s wall-clock jump) up to staggeredNextMs -> must not fire early
  let cursor = nominal;
  while (cursor + 30_000 < staggeredNextMs) {
    cursor += 30_000;
    h.nowMs = cursor;
    await h.controller.tick();
    assert.equal(h.dispatches.length, 1);
  }

  // At staggeredNextMs -> staggered fires
  h.nowMs = staggeredNextMs;
  await h.controller.tick();
  await h.controller.waitForIdle();
  assert.equal(h.dispatches.length, 2);
  assert.equal(h.dispatches[1]?.definition.id, staggered.id);
});

test('notifySystemResume and wall-clock jump > 60s enforce 30s floodgate buffer before dispatching', async (t) => {
  const start = localTime(2026, 12, 21, 9, 55, 0);
  const h = await createHarness(start);
  t.after(async () => {
    await h.cleanup();
  });

  await h.controller.create({
    name: 'Resume Buffered',
    prompt: 'Check after resume.',
    projectRoot: h.projectDir,
    surface: 'code',
    triggers: [
      { id: 't-1', kind: 'schedule', cadence: 'daily', times: ['10:00', '10:05'], exactTime: true },
    ],
  });

  // Part A: Explicit notifySystemResume() at 10:00:05 -> holds until 10:00:35
  h.nowMs = localTime(2026, 12, 21, 10, 0, 5);
  h.controller.notifySystemResume();
  await h.controller.tick();
  assert.equal(h.dispatches.length, 0);

  h.nowMs = localTime(2026, 12, 21, 10, 0, 29);
  await h.controller.tick();
  assert.equal(h.dispatches.length, 0);

  h.nowMs = localTime(2026, 12, 21, 10, 0, 35);
  await h.controller.tick();
  await h.controller.waitForIdle();
  assert.equal(h.dispatches.length, 1);

  // Part B: Wall-clock forward jump > 60s (10:00:35 -> 10:05:05 = +270s) enters 30s buffer until 10:05:35
  h.nowMs = localTime(2026, 12, 21, 10, 5, 5);
  await h.controller.tick();
  assert.equal(h.dispatches.length, 1);

  h.nowMs = localTime(2026, 12, 21, 10, 5, 25);
  await h.controller.tick();
  assert.equal(h.dispatches.length, 1);

  h.nowMs = localTime(2026, 12, 21, 10, 5, 36);
  await h.controller.tick();
  await h.controller.waitForIdle();
  assert.equal(h.dispatches.length, 2);
});

test('missedRun skip records skipped_missed while run-once fires once within catchup window and skips past it', async (t) => {
  const start = localTime(2026, 12, 21, 9, 0, 0);
  const h = await createHarness(start);
  t.after(async () => {
    await h.cleanup();
  });

  const skipDef = await h.controller.create({
    name: 'Skip Missed',
    prompt: 'Skip when late.',
    projectRoot: h.projectDir,
    surface: 'code',
    missedRun: 'skip',
    triggers: [{ id: 't-skip', kind: 'schedule', cadence: 'daily', times: ['10:00'], exactTime: true }],
  });

  const catchupInWindowDef = await h.controller.create({
    name: 'Catchup Schedule',
    prompt: 'Run once within 4h.',
    projectRoot: h.projectDir,
    surface: 'code',
    missedRun: 'run-once',
    triggers: [{ id: 't-catch', kind: 'schedule', cadence: 'daily', times: ['10:00'], exactTime: true }],
  });

  const catchupTimerDef = await h.controller.create({
    name: 'Catchup Timer',
    prompt: 'Run once within 30m.',
    projectRoot: h.projectDir,
    surface: 'code',
    missedRun: 'run-once',
    triggers: [
      {
        id: 't-timer',
        kind: 'timer',
        seconds: 3600,
        firstAt: new Date(localTime(2026, 12, 21, 10, 0, 0)).toISOString(),
      },
    ],
  });

  // Advance to 10:15 (15m late: > 60s skip grace, <= 30m timer catchup, <= 4h schedule catchup)
  h.nowMs = localTime(2026, 12, 21, 10, 15, 0);
  await h.controller.tick();
  await h.controller.waitForIdle();

  const skipRuns = await h.controller.listRuns(skipDef.id);
  assert.equal(skipRuns.length, 1);
  assert.equal(skipRuns[0]?.status, 'skipped_missed');
  const skipRefreshed = await h.controller.get(skipDef.id);
  assert.equal(skipRefreshed?.nextFireAt, new Date(localTime(2026, 12, 22, 10, 0, 0)).toISOString());

  const catchupRuns = await h.controller.listRuns(catchupInWindowDef.id);
  assert.equal(catchupRuns.length, 1);
  assert.equal(catchupRuns[0]?.status, 'completed');

  const timerRuns = await h.controller.listRuns(catchupTimerDef.id);
  assert.equal(timerRuns.length, 1);
  assert.equal(timerRuns[0]?.status, 'completed');

  // Now create a run-once schedule due at 11:00 and jump 5 hours late (16:00 > 4h) -> skipped_missed!
  const pastWindowDef = await h.controller.create({
    name: 'Past Catchup Window',
    prompt: 'Too late.',
    projectRoot: h.projectDir,
    surface: 'code',
    missedRun: 'run-once',
    triggers: [{ id: 't-late', kind: 'schedule', cadence: 'daily', times: ['11:00'], exactTime: true }],
  });

  h.nowMs = localTime(2026, 12, 21, 16, 0, 0);
  await h.controller.tick();
  // Jump > 60s triggered 30s floodgate; advance 31s to release buffer
  h.nowMs = localTime(2026, 12, 21, 16, 0, 31);
  await h.controller.tick();
  await h.controller.waitForIdle();

  const pastRuns = await h.controller.listRuns(pastWindowDef.id);
  assert.equal(pastRuns.length, 1);
  assert.equal(pastRuns[0]?.status, 'skipped_missed');
});

test('overlap skip records skipped_overlap and overlap serialize queues at most 1 follow-up run', async (t) => {
  const start = localTime(2026, 12, 21, 9, 59, 0);
  const run1Started = createDeferred();
  const releaseRun1 = createDeferred();
  const run3Started = createDeferred();
  const releaseRun3 = createDeferred();

  const h = await createHarness(start, {
    async onWaitStep(runId) {
      if (runId === 'host-run-1') {
        run1Started.resolve();
        await releaseRun1.promise;
      }
      if (runId === 'host-run-2') {
        run3Started.resolve();
        await releaseRun3.promise;
      }
      return {
        phase: 'completed',
        outcome: { status: 'completed', finalText: `Finished ${runId}` },
      };
    },
  });
  t.after(async () => {
    releaseRun1.resolve();
    releaseRun3.resolve();
    await h.cleanup();
  });

  const skipOverlap = await h.controller.create({
    name: 'Overlap Skip',
    prompt: 'Skip overlap.',
    projectRoot: h.projectDir,
    surface: 'code',
    overlap: 'skip',
    triggers: [
      { id: 't-os', kind: 'schedule', cadence: 'daily', times: ['10:00', '10:01'], exactTime: true },
    ],
  });

  const serializeOverlap = await h.controller.create({
    name: 'Overlap Serialize',
    prompt: 'Serialize overlap.',
    projectRoot: h.projectDir,
    surface: 'code',
    overlap: 'serialize',
    triggers: [
      {
        id: 't-ser',
        kind: 'schedule',
        cadence: 'daily',
        times: ['10:00', '10:01', '10:02'],
        exactTime: true,
      },
    ],
  });

  // 10:00:00 -> both automations start run #1 (host-run-1 & host-run-2)
  h.nowMs = localTime(2026, 12, 21, 10, 0, 0);
  await h.controller.tick();
  await Promise.all([run1Started.promise, run3Started.promise]);
  assert.equal(h.dispatches.length, 2);

  // 10:01:00 -> both are running: skipOverlap records skipped_overlap; serializeOverlap queues 1
  h.nowMs = localTime(2026, 12, 21, 10, 1, 0);
  await h.controller.tick();
  assert.equal(h.dispatches.length, 2);

  // 10:02:00 -> serializeOverlap STILL running and already has 1 queued -> must NOT stack a 2nd queued run
  h.nowMs = localTime(2026, 12, 21, 10, 2, 0);
  await h.controller.tick();
  assert.equal(h.dispatches.length, 2);

  const skipRunsWhileActive = await h.controller.listRuns(skipOverlap.id);
  assert.ok(skipRunsWhileActive.some((r) => r.status === 'skipped_overlap'));

  // Release both initial runs -> serializeOverlap must fire exactly 1 follow-up run (total 3 dispatches)
  releaseRun1.resolve();
  releaseRun3.resolve();
  await h.controller.waitForIdle();

  assert.equal(h.dispatches.length, 3);
  assert.equal(h.dispatches[2]?.definition.id, serializeOverlap.id);

  const serRuns = await h.controller.listRuns(serializeOverlap.id);
  const completedSerRuns = serRuns.filter((r) => r.status === 'completed');
  const skippedSerRuns = serRuns.filter((r) => r.status === 'skipped_overlap');
  assert.equal(completedSerRuns.length, 2);
  assert.equal(skippedSerRuns.length, 1);
});

test('once consumption auto-transitions to completed and disabled, and paused automations never dispatch', async (t) => {
  const start = localTime(2026, 12, 21, 9, 55, 0);
  const h = await createHarness(start);
  t.after(async () => {
    await h.cleanup();
  });

  const onceOnly = await h.controller.create({
    name: 'One-Shot Reminder',
    prompt: 'Check release artifacts once.',
    projectRoot: h.projectDir,
    surface: 'partner',
    triggers: [
      {
        id: 't-once',
        kind: 'once',
        at: new Date(localTime(2026, 12, 21, 10, 0, 0)).toISOString(),
      },
    ],
  });

  const pausedDef = await h.controller.create({
    name: 'Paused Daily',
    prompt: 'Should never fire while paused.',
    projectRoot: h.projectDir,
    surface: 'code',
    triggers: [{ id: 't-p', kind: 'schedule', cadence: 'daily', times: ['10:00'], exactTime: true }],
  });
  const disabled = await h.controller.setEnabled({ id: pausedDef.id, enabled: false });
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.state, 'paused');
  assert.equal(disabled.nextFireAt, undefined);

  // Advance to 10:00:01 -> onceOnly fires; pausedDef does NOT fire
  h.nowMs = localTime(2026, 12, 21, 10, 0, 1);
  await h.controller.tick();
  await h.controller.waitForIdle();

  assert.equal(h.dispatches.length, 1);
  assert.equal(h.dispatches[0]?.definition.id, onceOnly.id);

  const doneOnce = await h.controller.get(onceOnly.id);
  assert.equal(doneOnce?.state, 'completed');
  assert.equal(doneOnce?.enabled, false);
  assert.equal(doneOnce?.nextFireAt, undefined);
  assert.equal(doneOnce?.triggers[0]?.kind, 'once');
  if (doneOnce?.triggers[0]?.kind === 'once') {
    assert.ok(doneOnce.triggers[0].firedAt);
  }

  // Paused automation has 0 runs
  assert.equal((await h.controller.listRuns(pausedDef.id)).length, 0);

  // Subsequent ticks do not re-fire completed once or paused automation
  h.nowMs = localTime(2026, 12, 21, 10, 0, 10);
  await h.controller.tick();
  await h.controller.waitForIdle();
  assert.equal(h.dispatches.length, 1);

  // Re-enabling paused automation at 10:05 schedules tomorrow 10:00 (does not retroactively fire 10:00)
  h.nowMs = localTime(2026, 12, 21, 10, 5, 0);
  const reenabled = await h.controller.setEnabled({ id: pausedDef.id, enabled: true });
  assert.equal(reenabled.state, 'ready');
  assert.equal(reenabled.nextFireAt, new Date(localTime(2026, 12, 22, 10, 0, 0)).toISOString());
});

test('persisted trigger due timestamps detect missed runs across controller restart', async (t) => {
  const start = localTime(2026, 12, 21, 9, 50, 0);
  const h = await createHarness(start);
  let reopened: AutomationController | null = null;
  t.after(async () => {
    if (reopened) await reopened.close();
    await h.cleanup();
  });

  const def = await h.controller.create({
    name: 'Restart Aware',
    prompt: 'Check logs.',
    projectRoot: h.projectDir,
    surface: 'code',
    missedRun: 'skip',
    triggers: [{ id: 't-r', kind: 'schedule', cadence: 'daily', times: ['10:00'], exactTime: true }],
  });

  await h.controller.close();

  // Reopen at 10:20 (20m past 10:00 slot) -> should record skipped_missed and advance to next day
  const laterMs = localTime(2026, 12, 21, 10, 20, 0);
  reopened = new AutomationController({
    dbPath: h.dbPath,
    clock: { now: () => laterMs },
    hostAdapter: {
      async dispatchRun() {
        throw new Error('should not dispatch skipped_missed');
      },
      async waitForRunStep() {
        throw new Error('should not wait');
      },
    },
  });

  await reopened.tick();
  const runs = await reopened.listRuns(def.id);
  assert.equal(runs.length, 1);
  assert.equal(runs[0]?.status, 'skipped_missed');

  const refreshed = await reopened.get(def.id);
  assert.equal(refreshed?.nextFireAt, new Date(localTime(2026, 12, 22, 10, 0, 0)).toISOString());
});
