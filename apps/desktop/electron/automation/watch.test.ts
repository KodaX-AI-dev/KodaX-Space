import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type {
  AutomationChangedPayloadT,
  AutomationTriggerT,
} from '@kodax-space/space-ipc-schema';
import {
  AutomationController,
  type AutomationHostAdapter,
  type AutomationHostDispatchRequest,
  type AutomationHostRunObservation,
  type AutomationNotificationEvent,
} from './controller.js';

interface Deferred<T = void> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
}

function createDeferred<T = void>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

interface WatchHarness {
  readonly tmpDir: string;
  readonly projectDir: string;
  readonly outsideDir: string;
  readonly dbPath: string;
  readonly events: AutomationChangedPayloadT[];
  readonly notifications: AutomationNotificationEvent[];
  readonly dispatches: AutomationHostDispatchRequest[];
  nowMs: number;
  controller: AutomationController;
  reopenController(options?: {
    readonly onWaitStep?: (
      runId: string,
      callIndex: number,
      signal?: AbortSignal,
    ) => Promise<AutomationHostRunObservation>;
  }): AutomationController;
  cleanup(): Promise<void>;
}

async function createWatchHarness(
  initialNowMs: number,
  options: {
    readonly onWaitStep?: (
      runId: string,
      callIndex: number,
      signal?: AbortSignal,
    ) => Promise<AutomationHostRunObservation>;
  } = {},
): Promise<WatchHarness> {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-f097-t4-'));
  const projectDir = path.join(tmpDir, 'project');
  const outsideDir = path.join(tmpDir, 'outside');
  await fs.mkdir(projectDir, { recursive: true });
  await fs.mkdir(outsideDir, { recursive: true });
  const dbPath = path.join(tmpDir, 'automations.sqlite');
  const events: AutomationChangedPayloadT[] = [];
  const notifications: AutomationNotificationEvent[] = [];
  const dispatches: AutomationHostDispatchRequest[] = [];
  let runSeq = 0;

  const makeController = (
    override?: typeof options,
  ): AutomationController => {
    const waitCounts = new Map<string, number>();
    const waitFn = override?.onWaitStep ?? options.onWaitStep;
    const hostAdapter: AutomationHostAdapter = {
      async dispatchRun(req) {
        dispatches.push(req);
        runSeq += 1;
        return {
          sessionId: `sess-${runSeq}`,
          runId: `host-run-${runSeq}`,
        };
      },
      async waitForRunStep(runId, opts) {
        const idx = waitCounts.get(runId) ?? 0;
        waitCounts.set(runId, idx + 1);
        if (waitFn) {
          return waitFn(runId, idx, opts?.signal);
        }
        return {
          phase: 'completed',
          outcome: { status: 'completed', finalText: 'Watch run completed.', totalTokens: 42 },
        };
      },
    };
    return new AutomationController({
      dbPath,
      hostAdapter,
      clock: { now: () => harness.nowMs },
      onChanged: (evt) => events.push(evt),
      notify: (evt) => {
        notifications.push(evt);
      },
    });
  };

  const harness: WatchHarness = {
    tmpDir,
    projectDir,
    outsideDir,
    dbPath,
    events,
    notifications,
    dispatches,
    nowMs: initialNowMs,
    controller: null as unknown as AutomationController,
    reopenController(override) {
      harness.controller = makeController(override);
      return harness.controller;
    },
    async cleanup() {
      await harness.controller.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    },
  };

  harness.controller = makeController();
  return harness;
}

test('directory watch: baseline -> unchanged 0-Token quiet -> file added dispatches fenced delta -> 2PC commits cursor', async (t) => {
  const h = await createWatchHarness(Date.parse('2026-12-21T10:00:00.000Z'));
  t.after(async () => {
    await h.cleanup();
  });

  const inboxDir = path.join(h.projectDir, 'inbox');
  await fs.mkdir(inboxDir, { recursive: true });
  await fs.writeFile(path.join(inboxDir, 'initial.txt'), 'hello', 'utf8');

  const trigger: AutomationTriggerT = {
    id: 'w-dir',
    kind: 'watch',
    path: 'inbox',
    stream: 'directory',
  };
  const def = await h.controller.create({
    name: 'Inbox Directory Watch',
    prompt: 'Review new inbox files.',
    projectRoot: h.projectDir,
    surface: 'code',
    toolProfile: 'monitor_readonly',
    triggers: [trigger],
  });

  // Tick 1: baseline establishment (zero Host calls, zero notifications)
  await h.controller.tick();
  assert.equal(h.dispatches.length, 0);
  assert.equal(h.notifications.length, 0);

  // Tick 2: unchanged -> 0-Token quiet (zero Host calls, zero notifications, zeroTokenQuietHits++)
  h.nowMs += 5_000;
  await h.controller.tick();
  assert.equal(h.dispatches.length, 0);
  assert.equal(h.notifications.length, 0);
  const afterQuiet = await h.controller.get(def.id);
  assert.equal(afterQuiet?.stats?.zeroTokenQuietHits, 1);
  assert.equal((await h.controller.listRuns(def.id)).length, 0);

  // Add a file -> next tick dispatches to Host with fenced delta
  await fs.writeFile(path.join(inboxDir, 'report.md'), 'Quarterly metrics ready.', 'utf8');
  h.nowMs += 5_000;
  await h.controller.tick();
  await h.controller.waitForIdle();

  assert.equal(h.dispatches.length, 1);
  const ctx = h.dispatches[0]?.policy.prompt?.context ?? [];
  const deltaEntry = ctx.find((entry) => entry.key === 'f097-trigger-delta');
  assert.ok(deltaEntry, 'expected f097-trigger-delta context entry');
  assert.equal(deltaEntry.kind, 'reference');
  assert.match(deltaEntry.text, /<<<EXTERNAL_REFERENCE_DATA>>>/);
  assert.match(deltaEntry.text, /<<<END_EXTERNAL_REFERENCE_DATA>>>/);
  assert.match(deltaEntry.text, /report\.md/);

  // Cursor committed via 2PC -> next tick with no further changes is 0-Token quiet again
  h.nowMs += 5_000;
  await h.controller.tick();
  assert.equal(h.dispatches.length, 1);
  const afterCommitQuiet = await h.controller.get(def.id);
  assert.equal(afterCommitQuiet?.stats?.zeroTokenQuietHits, 2);
});

test('file_tail watch: incremental append and log rotation recovery', async (t) => {
  const h = await createWatchHarness(Date.parse('2026-12-21T10:00:00.000Z'));
  t.after(async () => {
    await h.cleanup();
  });

  const logsDir = path.join(h.projectDir, 'logs');
  await fs.mkdir(logsDir, { recursive: true });
  const logFile = path.join(logsDir, 'build.log');
  await fs.writeFile(logFile, 'old-line-1\nold-line-2\n', 'utf8');

  await h.controller.create({
    name: 'Build Log Tail',
    prompt: 'Analyze newly appended build log entries.',
    projectRoot: h.projectDir,
    surface: 'code',
    toolProfile: 'monitor_readonly',
    triggers: [{ id: 'w-log', kind: 'watch', path: 'logs/build.log', stream: 'file_tail' }],
  });

  // Baseline at current EOF
  await h.controller.tick();
  assert.equal(h.dispatches.length, 0);

  // Append new lines -> only newly appended lines dispatched
  await fs.appendFile(logFile, 'ERROR: test failed in auth.ts\n', 'utf8');
  h.nowMs += 3_000;
  await h.controller.tick();
  await h.controller.waitForIdle();

  assert.equal(h.dispatches.length, 1);
  const delta1 =
    h.dispatches[0]?.policy.prompt?.context.find((e) => e.key === 'f097-trigger-delta')?.text ?? '';
  assert.match(delta1, /ERROR: test failed in auth\.ts/);
  assert.doesNotMatch(delta1, /old-line-1/);

  // Log rotation (truncate/replace with smaller content) -> offset resets to 0 and reads new log
  await fs.writeFile(logFile, 'ROTATED: fresh boot\n', 'utf8');
  h.nowMs += 3_000;
  await h.controller.tick();
  await h.controller.waitForIdle();

  assert.equal(h.dispatches.length, 2);
  const delta2 =
    h.dispatches[1]?.policy.prompt?.context.find((e) => e.key === 'f097-trigger-delta')?.text ?? '';
  assert.match(delta2, /ROTATED: fresh boot/);
});

test('path security guard rejects symlink escape, hardlink, sensitive files, reserved names, and NTFS ADS with policy error -> needs_review', async (t) => {
  const h = await createWatchHarness(Date.parse('2026-12-21T10:00:00.000Z'));
  t.after(async () => {
    await h.cleanup();
  });

  // 1. Sensitive file (.env)
  await fs.writeFile(path.join(h.projectDir, '.env'), 'SECRET=123\n', 'utf8');
  const envDef = await h.controller.create({
    name: 'Env Watch',
    prompt: 'Check env',
    projectRoot: h.projectDir,
    surface: 'code',
    triggers: [{ id: 'w-env', kind: 'watch', path: '.env', stream: 'file_tail' }],
  });
  await h.controller.tick();
  const envAfter = await h.controller.get(envDef.id);
  assert.equal(envAfter?.state, 'needs_review');
  assert.equal(envAfter?.enabled, false);
  assert.ok(envAfter?.reviewReason, 'expected reviewReason for sensitive file');
  assert.equal(h.dispatches.length, 0);

  // 2. Sensitive auth.json
  const authDryRun = await h.controller.dryRunTrigger({
    projectRoot: h.projectDir,
    trigger: { id: 'w-auth', kind: 'watch', path: 'auth.json', stream: 'file_tail' },
  });
  assert.equal(authDryRun.matched, false);
  assert.equal(authDryRun.errorKind, 'policy');

  // 3. Hardlink (nlink > 1)
  const originalFile = path.join(h.projectDir, 'normal.log');
  const hardlinkFile = path.join(h.projectDir, 'linked.log');
  await fs.writeFile(originalFile, 'line\n', 'utf8');
  await fs.link(originalFile, hardlinkFile);
  const hardlinkDef = await h.controller.create({
    name: 'Hardlink Watch',
    prompt: 'Check linked log',
    projectRoot: h.projectDir,
    surface: 'code',
    triggers: [{ id: 'w-hl', kind: 'watch', path: 'linked.log', stream: 'file_tail' }],
  });
  await h.controller.tick();
  const hardlinkAfter = await h.controller.get(hardlinkDef.id);
  assert.equal(hardlinkAfter?.state, 'needs_review');
  assert.equal(hardlinkAfter?.enabled, false);
  assert.match(hardlinkAfter?.reviewReason ?? '', /hardlink/i);
  assert.equal(h.dispatches.length, 0);

  // 4. Symlink / junction escape outside projectRoot
  await fs.writeFile(path.join(h.outsideDir, 'secret.txt'), 'outside', 'utf8');
  const escapeLink = path.join(h.projectDir, 'escape-dir');
  await fs.symlink(h.outsideDir, escapeLink, process.platform === 'win32' ? 'junction' : 'dir');
  const escapeDef = await h.controller.create({
    name: 'Symlink Escape Watch',
    prompt: 'Check escape',
    projectRoot: h.projectDir,
    surface: 'code',
    triggers: [{ id: 'w-esc', kind: 'watch', path: 'escape-dir', stream: 'directory' }],
  });
  await h.controller.tick();
  const escapeAfter = await h.controller.get(escapeDef.id);
  assert.equal(escapeAfter?.state, 'needs_review');
  assert.equal(escapeAfter?.enabled, false);
  assert.ok(escapeAfter?.reviewReason);
  assert.equal(h.dispatches.length, 0);

  // 5. Windows reserved name & NTFS ADS via dryRunTrigger
  const reservedDry = await h.controller.dryRunTrigger({
    projectRoot: h.projectDir,
    trigger: { id: 'w-con', kind: 'watch', path: 'CON', stream: 'file_tail' },
  });
  assert.equal(reservedDry.errorKind, 'policy');

  const adsDry = await h.controller.dryRunTrigger({
    projectRoot: h.projectDir,
    trigger: { id: 'w-ads', kind: 'watch', path: 'normal.log:hidden', stream: 'file_tail' },
  });
  assert.equal(adsDry.errorKind, 'policy');
  assert.equal(h.dispatches.length, 0);
});

test('debounce coalesces rapid changes and cooldown suppresses immediate re-trigger', async (t) => {
  const h = await createWatchHarness(Date.parse('2026-12-21T10:00:00.000Z'));
  t.after(async () => {
    await h.cleanup();
  });

  const watchDir = path.join(h.projectDir, 'events');
  await fs.mkdir(watchDir, { recursive: true });

  await h.controller.create({
    name: 'Debounced & Cooldown Watch',
    prompt: 'Process batch changes.',
    projectRoot: h.projectDir,
    surface: 'code',
    triggers: [
      {
        id: 'w-deb',
        kind: 'watch',
        path: 'events',
        stream: 'directory',
        debounceSeconds: 10,
        cooldownSeconds: 30,
      },
    ],
  });

  // Baseline at t=0
  await h.controller.tick();
  assert.equal(h.dispatches.length, 0);

  // t=2s: first file arrives -> staged, debounceUntil = t+10s = 12s
  h.nowMs += 2_000;
  await fs.writeFile(path.join(watchDir, 'a.txt'), 'a', 'utf8');
  await h.controller.tick();
  assert.equal(h.dispatches.length, 0);

  // t=7s: second file arrives before debounce settles -> debounce refreshes to t+10s = 17s
  h.nowMs += 5_000;
  await fs.writeFile(path.join(watchDir, 'b.txt'), 'b', 'utf8');
  await h.controller.tick();
  assert.equal(h.dispatches.length, 0);

  // t=15s: still within refreshed debounce window -> no dispatch
  h.nowMs += 8_000;
  await h.controller.tick();
  assert.equal(h.dispatches.length, 0);

  // t=17s: debounce expired -> single coalesced dispatch containing both a.txt and b.txt
  h.nowMs += 2_000;
  await h.controller.tick();
  await h.controller.waitForIdle();
  assert.equal(h.dispatches.length, 1);
  const delta1 =
    h.dispatches[0]?.policy.prompt?.context.find((e) => e.key === 'f097-trigger-delta')?.text ?? '';
  assert.match(delta1, /a\.txt/);
  assert.match(delta1, /b\.txt/);

  // t=27s (10s after completion < 30s cooldown): new file c.txt is suppressed by cooldown
  h.nowMs += 10_000;
  await fs.writeFile(path.join(watchDir, 'c.txt'), 'c', 'utf8');
  await h.controller.tick();
  assert.equal(h.dispatches.length, 1);

  // t=48s (> 30s cooldown): c.txt is picked up, staged for 10s debounce -> fires at t=58s
  h.nowMs += 21_000;
  await h.controller.tick();
  assert.equal(h.dispatches.length, 1);
  h.nowMs += 10_000;
  await h.controller.tick();
  await h.controller.waitForIdle();
  assert.equal(h.dispatches.length, 2);
  const delta2 =
    h.dispatches[1]?.policy.prompt?.context.find((e) => e.key === 'f097-trigger-delta')?.text ?? '';
  assert.match(delta2, /c\.txt/);
});

test('2PC crash recovery: read-only crash rolls back pendingCursor (zero lost events); write-capable crash preserves pendingCursor -> needs_review until resolveReview', async (t) => {
  const gate = createDeferred<void>();
  const h = await createWatchHarness(Date.parse('2026-12-21T10:00:00.000Z'), {
    onWaitStep: async (_runId, _idx, signal) => {
      await new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
          reject(new Error('aborted'));
          return;
        }
        signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        void gate.promise.then(() => resolve());
      });
      return { phase: 'completed', outcome: { status: 'completed', finalText: 'done' } };
    },
  });
  t.after(async () => {
    await h.cleanup();
  });

  const roDir = path.join(h.projectDir, 'ro-watch');
  const rwDir = path.join(h.projectDir, 'rw-watch');
  await fs.mkdir(roDir, { recursive: true });
  await fs.mkdir(rwDir, { recursive: true });

  const roDef = await h.controller.create({
    name: 'Read-only Crash Watch',
    prompt: 'Inspect ro-watch.',
    projectRoot: h.projectDir,
    surface: 'code',
    toolProfile: 'monitor_readonly',
    triggers: [{ id: 'w-ro', kind: 'watch', path: 'ro-watch', stream: 'directory' }],
  });
  const rwDef = await h.controller.create({
    name: 'Write-capable Crash Watch',
    prompt: 'Write report for rw-watch.',
    projectRoot: h.projectDir,
    surface: 'code',
    toolProfile: 'report_writer',
    triggers: [{ id: 'w-rw', kind: 'watch', path: 'rw-watch', stream: 'directory' }],
  });

  // Establish baselines
  await h.controller.tick();
  assert.equal(h.dispatches.length, 0);

  // Trigger both by adding files
  await fs.writeFile(path.join(roDir, 'event-ro.txt'), 'ro-data', 'utf8');
  await fs.writeFile(path.join(rwDir, 'event-rw.txt'), 'rw-data', 'utf8');
  h.nowMs += 5_000;
  await h.controller.tick();
  assert.equal(h.dispatches.length, 2);

  // Verify both are stuck in 'running' state right before simulated crash
  assert.equal((await h.controller.get(roDef.id))?.state, 'running');
  assert.equal((await h.controller.get(rwDef.id))?.state, 'running');

  // Simulate unexpected process crash (close aborts waiters without terminal DB transition)
  await h.controller.close();

  // Reopen a fresh AutomationController pointing at the same SQLite DB and run recoverOnBoot()
  h.reopenController({
    onWaitStep: async () => ({
      phase: 'completed',
      outcome: { status: 'completed', finalText: 'Recovered run succeeded.', totalTokens: 50 },
    }),
  });
  h.controller.recoverOnBoot();

  // Read-only automation: rolled back pendingCursor, stuck run marked failed, restored to ready
  const roRecovered = await h.controller.get(roDef.id);
  assert.equal(roRecovered?.state, 'ready');
  assert.equal(roRecovered?.enabled, true);
  const roRuns = await h.controller.listRuns(roDef.id);
  assert.equal(roRuns[0]?.status, 'failed');
  assert.match(roRuns[0]?.errorMessage ?? '', /Recovered after unexpected restart/i);

  // Write-capable automation: pendingCursor preserved, stuck run marked needs_review, automation paused in needs_review
  const rwRecovered = await h.controller.get(rwDef.id);
  assert.equal(rwRecovered?.state, 'needs_review');
  assert.equal(rwRecovered?.enabled, false);
  assert.ok(rwRecovered?.reviewReason, 'expected reviewReason after write-capable crash');
  const rwRuns = await h.controller.listRuns(rwDef.id);
  assert.equal(rwRuns[0]?.status, 'needs_review');

  // Next tick re-detects event-ro.txt (zero lost events!) while rwDef stays paused in needs_review
  h.nowMs += 5_000;
  await h.controller.tick();
  await h.controller.waitForIdle();
  assert.equal(h.dispatches.length, 3);
  assert.equal(h.dispatches[2]?.definition.id, roDef.id);
  const roRetryDelta =
    h.dispatches[2]?.policy.prompt?.context.find((e) => e.key === 'f097-trigger-delta')?.text ?? '';
  assert.match(roRetryDelta, /event-ro\.txt/);

  // Resolve rwDef with 'commit_continue' -> commits preserved pendingCursor, clears reviewReason, ready & enabled
  const resolvedCommit = await h.controller.resolveReview(rwDef.id, 'commit_continue');
  assert.equal(resolvedCommit.state, 'ready');
  assert.equal(resolvedCommit.enabled, true);
  assert.equal(resolvedCommit.reviewReason, undefined);

  // Next tick for rwDef sees event-rw.txt already committed -> 0-Token quiet (no duplicate side effects!)
  h.nowMs += 5_000;
  await h.controller.tick();
  assert.equal(h.dispatches.length, 3);
  assert.equal((await h.controller.get(rwDef.id))?.stats?.zeroTokenQuietHits, 1);

  // Now simulate a second write-capable crash and resolve with 'skip_resume'
  await h.controller.close();
  const gate2 = createDeferred<void>();
  h.reopenController({
    onWaitStep: async (_runId, _idx, signal) => {
      await new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
          reject(new Error('aborted'));
          return;
        }
        signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        void gate2.promise.then(() => resolve());
      });
      return { phase: 'completed', outcome: { status: 'completed', finalText: 'done' } };
    },
  });
  await fs.writeFile(path.join(rwDir, 'event-rw-2.txt'), 'rw-data-2', 'utf8');
  h.nowMs += 5_000;
  await h.controller.tick();
  assert.equal(h.dispatches.length, 4);
  await h.controller.close();

  h.reopenController({
    onWaitStep: async () => ({
      phase: 'completed',
      outcome: { status: 'completed', finalText: 'Replayed after skip_resume.', totalTokens: 30 },
    }),
  });
  h.controller.recoverOnBoot();
  assert.equal((await h.controller.get(rwDef.id))?.state, 'needs_review');

  // 'skip_resume' discards pendingCursor and restores scheduling (keeping old committed cursor)
  const resolvedSkip = await h.controller.resolveReview(rwDef.id, 'skip_resume');
  assert.equal(resolvedSkip.state, 'ready');
  assert.equal(resolvedSkip.enabled, true);
  assert.equal(resolvedSkip.reviewReason, undefined);

  // Because pendingCursor was discarded (rolled back), next tick re-detects event-rw-2.txt
  h.nowMs += 5_000;
  await h.controller.tick();
  await h.controller.waitForIdle();
  assert.equal(h.dispatches.length, 5);
  assert.equal(h.dispatches[4]?.definition.id, rwDef.id);
});

test('dryRunTrigger returns sanitized preview without mutating DB or calling Host', async (t) => {
  const h = await createWatchHarness(Date.parse('2026-12-21T10:00:00.000Z'));
  t.after(async () => {
    await h.cleanup();
  });

  const dir = path.join(h.projectDir, 'docs');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'a.md'), 'alpha', 'utf8');

  const baseline = await h.controller.dryRunTrigger({
    projectRoot: h.projectDir,
    trigger: { id: 'dry-1', kind: 'watch', path: 'docs', stream: 'directory' },
  });
  assert.equal(baseline.matched, false);
  assert.equal(baseline.zeroTokenQuiet, true);
  assert.ok(baseline.nextCursor);
  assert.equal(h.dispatches.length, 0);
  assert.equal((await h.controller.list()).length, 0);

  await fs.writeFile(path.join(dir, 'b.md'), 'beta', 'utf8');
  const changed = await h.controller.dryRunTrigger({
    projectRoot: h.projectDir,
    trigger: { id: 'dry-1', kind: 'watch', path: 'docs', stream: 'directory' },
    previousCursor: baseline.nextCursor,
  });
  assert.equal(changed.matched, true);
  assert.equal(changed.zeroTokenQuiet, false);
  assert.match(changed.deltaPreview ?? '', /<<<EXTERNAL_REFERENCE_DATA>>>/);
  assert.match(changed.deltaPreview ?? '', /b\.md/);
  assert.equal(h.dispatches.length, 0);
  assert.equal((await h.controller.list()).length, 0);
});

test('read-only run failure rolls back pendingCursor and mixed schedule+watch coexists with policy review recovery', async (t) => {
  let attempt = 0;
  const h = await createWatchHarness(Date.parse('2026-12-21T10:00:00.000Z'), {
    onWaitStep: async () => {
      attempt += 1;
      if (attempt === 1) {
        return { phase: 'failed', outcome: { status: 'failed', message: 'Transient model failure' } };
      }
      return { phase: 'completed', outcome: { status: 'completed', finalText: 'Recovered on retry.' } };
    },
  });
  t.after(async () => {
    await h.cleanup();
  });

  const watchDir = path.join(h.projectDir, 'alerts');
  await fs.mkdir(watchDir, { recursive: true });

  const def = await h.controller.create({
    name: 'Mixed Schedule + Watch',
    prompt: 'Inspect alert files.',
    projectRoot: h.projectDir,
    surface: 'code',
    toolProfile: 'monitor_readonly',
    triggers: [
      { id: 'sched-1', kind: 'schedule', cadence: 'daily', times: ['23:00'] },
      { id: 'watch-1', kind: 'watch', path: 'alerts', stream: 'directory' },
    ],
  });

  // Baseline
  await h.controller.tick();
  assert.equal(h.dispatches.length, 0);

  // Add file -> first run fails -> monitor_readonly rolls back pendingCursor
  await fs.writeFile(path.join(watchDir, 'incident.txt'), 'disk full', 'utf8');
  h.nowMs += 5_000;
  await h.controller.tick();
  await h.controller.waitForIdle();
  assert.equal(h.dispatches.length, 1);
  assert.equal((await h.controller.get(def.id))?.state, 'ready');

  // Next tick re-detects incident.txt because pendingCursor rolled back -> second run succeeds
  h.nowMs += 5_000;
  await h.controller.tick();
  await h.controller.waitForIdle();
  assert.equal(h.dispatches.length, 2);

  // Policy pause via sensitive *.key path and recovery via resolveReview('skip_resume')
  const policyDef = await h.controller.create({
    name: 'Policy Pause Def',
    prompt: 'Check.',
    projectRoot: h.projectDir,
    surface: 'code',
    triggers: [{ id: 'w-key', kind: 'watch', path: 'secret.key', stream: 'file_tail' }],
  });
  h.nowMs += 5_000;
  await h.controller.tick();
  assert.equal((await h.controller.get(policyDef.id))?.state, 'needs_review');

  const resolved = await h.controller.resolveReview(policyDef.id, 'skip_resume');
  assert.equal(resolved.state, 'ready');
  assert.equal(resolved.enabled, true);
  assert.equal(resolved.reviewReason, undefined);
});
