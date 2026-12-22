import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import DatabaseConstructor from 'better-sqlite3';
import {
  AutomationController,
  type AutomationHostAdapter,
  type AutomationHostDispatchRequest,
  type AutomationHostRunObservation,
  type AutomationNotificationEvent,
} from './controller.js';
import { resolveAutomationToolPolicy } from './tool-profiles.js';
import { spaceHostToolDescriptors, spaceHostToolLease } from '../kodax/runtime/space-host-tools.js';

interface ContinuityHarness {
  readonly tmpDir: string;
  readonly projectDir: string;
  readonly dbPath: string;
  readonly dispatches: AutomationHostDispatchRequest[];
  readonly archivedSessionIds: string[];
  readonly notifications: AutomationNotificationEvent[];
  nowMs: number;
  controller: AutomationController;
  cleanup(): Promise<void>;
}

async function createContinuityHarness(
  options: {
    readonly dispatchImpl?: (
      req: AutomationHostDispatchRequest,
      seq: number,
    ) => Promise<{ readonly sessionId: string; readonly runId: string }>;
    readonly stepsByRunId?: Map<string, AutomationHostRunObservation[]>;
    readonly onWaitStep?: (
      runId: string,
      callIndex: number,
    ) => Promise<AutomationHostRunObservation>;
    readonly dbPath?: string;
  } = {},
): Promise<ContinuityHarness> {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-f097-t3-'));
  const projectDir = path.join(tmpDir, 'project');
  await fs.mkdir(projectDir, { recursive: true });
  const dbPath = options.dbPath ?? path.join(tmpDir, 'automations.sqlite');
  const dispatches: AutomationHostDispatchRequest[] = [];
  const archivedSessionIds: string[] = [];
  const notifications: AutomationNotificationEvent[] = [];
  const waitCounts = new Map<string, number>();
  let runSeq = 0;

  const harness: ContinuityHarness = {
    tmpDir,
    projectDir,
    dbPath,
    dispatches,
    archivedSessionIds,
    notifications,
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
      runSeq += 1;
      if (options.dispatchImpl) {
        return options.dispatchImpl(req, runSeq);
      }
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
          finalText: `Summary for ${runId}`,
          usage: { inputTokens: 80, outputTokens: 40, totalTokens: 120 },
        },
      };
    },
  };

  harness.controller = new AutomationController({
    dbPath,
    hostAdapter,
    clock: { now: () => harness.nowMs },
    archiveSession: async (sessionId) => {
      archivedSessionIds.push(sessionId);
    },
    notify: (event) => {
      notifications.push(event);
    },
  });

  return harness;
}

test('isolated runs inject last N non-quiet completed summaries via policy.prompt.context and cap length <= 1000 chars', async (t) => {
  const steps = new Map<string, AutomationHostRunObservation[]>([
    [
      'host-run-1',
      [
        {
          phase: 'completed',
          outcome: {
            status: 'completed',
            finalText: `Run 1 findings: ${'A'.repeat(420)}`,
            usage: { inputTokens: 100, outputTokens: 50, totalTokens: 150 },
          },
        },
      ],
    ],
    [
      'host-run-2',
      [
        {
          phase: 'completed',
          outcome: {
            status: 'completed',
            signalReason: 'automation_quiet',
            finalText: 'QUIET_SHOULD_NOT_APPEAR',
            usage: { inputTokens: 30, outputTokens: 10, totalTokens: 40 },
          },
        },
      ],
    ],
    [
      'host-run-3',
      [
        {
          phase: 'failed',
          outcome: {
            status: 'failed',
            message: 'FAILED_SHOULD_NOT_APPEAR',
          },
        },
      ],
    ],
    [
      'host-run-4',
      [
        {
          phase: 'completed',
          outcome: {
            status: 'completed',
            finalText: `Run 4 findings: ${'B'.repeat(420)}`,
            usage: { inputTokens: 120, outputTokens: 80, totalTokens: 200 },
          },
        },
      ],
    ],
    [
      'host-run-5',
      [
        {
          phase: 'completed',
          outcome: {
            status: 'completed',
            finalText: `Run 5 findings: ${'C'.repeat(420)}`,
            usage: { inputTokens: 140, outputTokens: 60, totalTokens: 200 },
          },
        },
      ],
    ],
  ]);

  const h = await createContinuityHarness({ stepsByRunId: steps });
  t.after(async () => {
    await h.cleanup();
  });

  const def = await h.controller.create({
    name: 'Daily Monitor',
    prompt: 'Check build status.',
    projectRoot: h.projectDir,
    surface: 'code',
    sessionMode: 'isolated',
    continuityRuns: 2,
  });

  // Run 1: no prior summaries -> no continuity context
  await h.controller.runNow(def.id, { triggerInstance: 'r1' });
  await h.controller.waitForIdle();
  assert.equal(h.dispatches[0]?.policy.prompt, undefined);

  // Run 2 (quiet), Run 3 (failed), Run 4 (completed), Run 5 (completed)
  for (let i = 2; i <= 5; i += 1) {
    h.nowMs += 60_000;
    await h.controller.runNow(def.id, { triggerInstance: `r${i}` });
    await h.controller.waitForIdle();
  }

  // Run 6: should inject ONLY last 2 non-quiet completed runs (Run 4 and Run 5), NOT Run 1/2/3
  h.nowMs += 60_000;
  await h.controller.runNow(def.id, { triggerInstance: 'r6' });
  await h.controller.waitForIdle();

  const ctx = h.dispatches[5]?.policy.prompt?.context;
  assert.ok(ctx && ctx.length === 1);
  assert.equal(ctx[0]?.key, 'f097-continuity');
  assert.equal(ctx[0]?.kind, 'reference');
  assert.ok(ctx[0]!.text.length <= 1000, `Expected <= 1000 chars, got ${ctx[0]!.text.length}`);
  assert.match(ctx[0]!.text, /Run 4 findings:/);
  assert.match(ctx[0]!.text, /Run 5 findings:/);
  assert.equal(ctx[0]!.text.includes('Run 1 findings:'), false);
  assert.equal(ctx[0]!.text.includes('QUIET_SHOULD_NOT_APPEAR'), false);
  assert.equal(ctx[0]!.text.includes('FAILED_SHOULD_NOT_APPEAR'), false);

  // Setting continuityRuns = 0 disables continuity injection
  const latest = (await h.controller.get(def.id))!;
  await h.controller.update({
    id: def.id,
    expectedRevisionId: latest.revisionId,
    continuityRuns: 0,
  });
  h.nowMs += 60_000;
  await h.controller.runNow(def.id, { triggerInstance: 'r7' });
  await h.controller.waitForIdle();
  assert.equal(h.dispatches[6]?.policy.prompt, undefined);
});

test('LLM quiet completion auto-archives isolated session, increments quietHits, and emits zero notifications', async (t) => {
  const steps = new Map<string, AutomationHostRunObservation[]>([
    [
      'host-run-1',
      [
        {
          phase: 'completed',
          outcome: {
            status: 'completed',
            signalReason: 'automation_quiet',
            finalText: 'No regressions detected.',
            usage: { inputTokens: 200, outputTokens: 30, totalTokens: 230 },
          },
        },
      ],
    ],
  ]);

  const h = await createContinuityHarness({ stepsByRunId: steps });
  t.after(async () => {
    await h.cleanup();
  });

  const def = await h.controller.create({
    name: 'Quiet Health Probe',
    prompt: 'Check if anything broke; call space_automation_mark_quiet if all green.',
    projectRoot: h.projectDir,
    surface: 'code',
    sessionMode: 'isolated',
  });

  await h.controller.runNow(def.id, { triggerInstance: 'quiet-1' });
  await h.controller.waitForIdle();

  assert.deepEqual(h.archivedSessionIds, ['sess-1']);
  assert.equal(h.notifications.length, 0);

  const runs = await h.controller.listRuns(def.id);
  assert.equal(runs[0]?.status, 'completed');
  assert.equal(runs[0]?.quiet, true);
  assert.equal(runs[0]?.inputTokens, 200);
  assert.equal(runs[0]?.outputTokens, 30);
  assert.equal(runs[0]?.totalTokens, 230);

  const refreshed = await h.controller.get(def.id);
  assert.equal(refreshed?.quietHits, 1);
  assert.equal(refreshed?.firedHits, 1);
  assert.deepEqual(refreshed?.stats, {
    quietHits: 1,
    zeroTokenQuietHits: 0,
    firedHits: 1,
    totalTokens: 230,
  });
});

test('substantive completion, waiting_interaction, and failure emit notifications with sessionId and never auto-approve', async (t) => {
  const steps = new Map<string, AutomationHostRunObservation[]>([
    [
      'host-run-1',
      [
        { phase: 'waiting_permission' },
        {
          phase: 'completed',
          outcome: {
            status: 'completed',
            finalText: 'Applied requested updates.',
            usage: { inputTokens: 150, outputTokens: 90, totalTokens: 240 },
          },
        },
      ],
    ],
    [
      'host-run-2',
      [
        {
          phase: 'failed',
          outcome: {
            status: 'failed',
            message: 'Upstream API returned 503',
          },
        },
      ],
    ],
  ]);

  const h = await createContinuityHarness({ stepsByRunId: steps });
  t.after(async () => {
    await h.cleanup();
  });

  const def = await h.controller.create({
    name: 'Partner Digest',
    prompt: 'Draft update and save.',
    projectRoot: h.projectDir,
    surface: 'partner',
    toolProfile: 'report_writer',
  });

  await h.controller.runNow(def.id, { triggerInstance: 'notif-1' });
  await h.controller.waitForIdle();

  assert.equal(h.dispatches[0]?.policy.interactions, 'wait');
  assert.equal(h.archivedSessionIds.length, 0);
  assert.equal(h.notifications.length, 2);
  assert.equal(h.notifications[0]?.kind, 'waiting_interaction');
  assert.equal(h.notifications[0]?.run?.sessionId, 'sess-1');
  assert.equal(h.notifications[0]?.definition.surface, 'partner');
  assert.equal(h.notifications[1]?.kind, 'completed');
  assert.equal(h.notifications[1]?.run?.sessionId, 'sess-1');

  h.nowMs += 60_000;
  await h.controller.runNow(def.id, { triggerInstance: 'notif-2' });
  await h.controller.waitForIdle();

  assert.equal(h.notifications.length, 3);
  assert.equal(h.notifications[2]?.kind, 'failed');
  assert.equal(h.notifications[2]?.run?.sessionId, 'sess-2');
});

test('reuse_dedicated reuses existing session across runs, recreates if missing, and does not archive on quiet', async (t) => {
  const aliveSessions = new Set<string>();
  const steps = new Map<string, AutomationHostRunObservation[]>([
    [
      'host-run-1',
      [
        {
          phase: 'completed',
          outcome: {
            status: 'completed',
            finalText: 'First turn in dedicated session.',
            usage: { inputTokens: 100, outputTokens: 50, totalTokens: 150 },
          },
        },
      ],
    ],
    [
      'host-run-2',
      [
        {
          phase: 'completed',
          outcome: {
            status: 'completed',
            signalReason: 'automation_quiet',
            usage: { inputTokens: 40, outputTokens: 10, totalTokens: 50 },
          },
        },
      ],
    ],
    [
      'host-run-3',
      [
        {
          phase: 'completed',
          outcome: {
            status: 'completed',
            finalText: 'Recreated dedicated session.',
            usage: { inputTokens: 110, outputTokens: 40, totalTokens: 150 },
          },
        },
      ],
    ],
  ]);

  const h = await createContinuityHarness({
    stepsByRunId: steps,
    dispatchImpl: async (req, seq) => {
      if (req.targetSessionId && aliveSessions.has(req.targetSessionId)) {
        return { sessionId: req.targetSessionId, runId: `host-run-${seq}` };
      }
      const created = `dedicated-sess-${seq}`;
      aliveSessions.add(created);
      return { sessionId: created, runId: `host-run-${seq}` };
    },
  });
  t.after(async () => {
    await h.cleanup();
  });

  const def = await h.controller.create({
    name: 'Long-lived Analyst',
    prompt: 'Continue tracking metrics.',
    projectRoot: h.projectDir,
    surface: 'code',
    sessionMode: 'reuse_dedicated',
    continuityRuns: 3,
  });

  // Run 1 creates dedicated session
  await h.controller.runNow(def.id, { triggerInstance: 'd1' });
  await h.controller.waitForIdle();
  assert.equal(h.dispatches[0]?.targetSessionId, undefined);
  assert.equal((await h.controller.get(def.id))?.dedicatedSessionId, 'dedicated-sess-1');

  // Run 2 reuses dedicated-sess-1, no continuity injection, quiet completion does NOT archive it
  h.nowMs += 60_000;
  await h.controller.runNow(def.id, { triggerInstance: 'd2' });
  await h.controller.waitForIdle();
  assert.equal(h.dispatches[1]?.targetSessionId, 'dedicated-sess-1');
  assert.equal(h.dispatches[1]?.policy.prompt, undefined);
  assert.equal(h.archivedSessionIds.length, 0);
  assert.equal((await h.controller.get(def.id))?.dedicatedSessionId, 'dedicated-sess-1');

  // Simulate user deleting the dedicated session -> Run 3 transparently recreates & persists new id
  aliveSessions.delete('dedicated-sess-1');
  h.nowMs += 60_000;
  await h.controller.runNow(def.id, { triggerInstance: 'd3' });
  await h.controller.waitForIdle();
  assert.equal(h.dispatches[2]?.targetSessionId, 'dedicated-sess-1');
  const finalDef = await h.controller.get(def.id);
  assert.equal(finalDef?.dedicatedSessionId, 'dedicated-sess-3');
  assert.equal(finalDef?.stats?.totalTokens, 350);
  assert.equal(finalDef?.stats?.quietHits, 1);
  assert.equal(finalDef?.stats?.firedHits, 3);
});

test('SQLite store migrates legacy T1/T2 schema idempotently without losing existing definitions or runs', async (t) => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-f097-t3-mig-'));
  const dbPath = path.join(tmpDir, 'automations.sqlite');
  const projectDir = path.join(tmpDir, 'proj');
  await fs.mkdir(projectDir, { recursive: true });

  // Create a legacy T1/T2 SQLite DB without continuity_runs / quiet / input_tokens / output_tokens
  const rawDb = new DatabaseConstructor(dbPath);
  rawDb.exec(`
    CREATE TABLE automation_definitions (
      id TEXT PRIMARY KEY,
      revision_id TEXT NOT NULL,
      name TEXT NOT NULL,
      prompt TEXT NOT NULL,
      project_root TEXT NOT NULL,
      surface TEXT NOT NULL,
      enabled INTEGER NOT NULL,
      state TEXT NOT NULL,
      session_mode TEXT NOT NULL,
      dedicated_session_id TEXT,
      tool_profile TEXT NOT NULL,
      permission_mode TEXT NOT NULL,
      provider TEXT,
      model TEXT,
      missed_run TEXT NOT NULL,
      overlap TEXT NOT NULL,
      budget_json TEXT,
      triggers_json TEXT NOT NULL,
      next_fire_at TEXT,
      last_run_at TEXT,
      last_run_status TEXT,
      last_run_session_id TEXT,
      quiet_hits INTEGER NOT NULL DEFAULT 0,
      fired_hits INTEGER NOT NULL DEFAULT 0,
      blocked_reason TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE automation_runs (
      id TEXT PRIMARY KEY,
      definition_id TEXT NOT NULL,
      revision_id TEXT NOT NULL,
      trigger_id TEXT,
      trigger_kind TEXT NOT NULL,
      request_id TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL,
      session_id TEXT,
      run_id TEXT,
      summary TEXT,
      error_class TEXT,
      error_message TEXT,
      total_tokens INTEGER,
      started_at TEXT NOT NULL,
      ended_at TEXT
    );
  `);
  rawDb
    .prepare(
      `INSERT INTO automation_definitions (
        id, revision_id, name, prompt, project_root, surface, enabled, state,
        session_mode, tool_profile, permission_mode, missed_run, overlap,
        triggers_json, quiet_hits, fired_hits, created_at, updated_at
      ) VALUES (
        'auto-legacy', 'rev-1', 'Legacy Task', 'Check things', ?, 'code', 1, 'ready',
        'isolated', 'monitor_readonly', 'accept-edits', 'skip', 'skip',
        '[]', 2, 5, '2026-12-19T00:00:00.000Z', '2026-12-19T00:00:00.000Z'
      )`,
    )
    .run(projectDir);
  rawDb
    .prepare(
      `INSERT INTO automation_runs (
        id, definition_id, revision_id, trigger_kind, request_id, status,
        summary, total_tokens, started_at, ended_at
      ) VALUES (
        'run-legacy', 'auto-legacy', 'rev-1', 'manual', 'f097:auto-legacy:rev-1:m1',
        'completed', 'Legacy summary', 500, '2026-12-19T01:00:00.000Z', '2026-12-19T01:01:00.000Z'
      )`,
    )
    .run();
  rawDb.close();

  const controller = new AutomationController({ dbPath });
  t.after(async () => {
    await controller.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  const loaded = await controller.get('auto-legacy');
  assert.ok(loaded);
  assert.equal(loaded.continuityRuns, 3);
  assert.deepEqual(loaded.stats, {
    quietHits: 2,
    zeroTokenQuietHits: 0,
    firedHits: 5,
    totalTokens: 500,
  });
  const runs = await controller.listRuns('auto-legacy');
  assert.equal(runs.length, 1);
  assert.equal(runs[0]?.summary, 'Legacy summary');
});

test('space_automation_mark_quiet rejects non-automation sessions without endRun and archives isolated automation sessions BEFORE endRun returns', async (t) => {
  const descriptors = spaceHostToolDescriptors();
  const quietDesc = descriptors.find((d) => d.name === 'space_automation_mark_quiet');
  assert.ok(quietDesc, 'space_automation_mark_quiet descriptor must be registered');
  assert.equal(quietDesc.sideEffect, 'none');
  assert.equal(quietDesc.scriptCallable, false);
  assert.equal(quietDesc.deferLoading, true);

  // Tool profiles must allow space_automation_mark_quiet
  assert.ok(resolveAutomationToolPolicy('monitor_readonly').tools?.includes('space_automation_mark_quiet'));
  assert.ok(resolveAutomationToolPolicy('report_writer').tools?.includes('space_automation_mark_quiet'));
  assert.equal(resolveAutomationToolPolicy('full_automation').tools, undefined);

  const makeFakeHost = (sessionId: string, runId: string) => async () => ({
    call: async (method: string) => {
      if (method === 'session.get') {
        return {
          session: {
            id: sessionId,
            workspaceRoot: '/work/demo',
            surface: 'space-desktop',
          },
        };
      }
      if (method === 'run.get') {
        return { run: { id: runId, sessionId } };
      }
      if (method === 'session.settings.get') {
        return { settings: { permissionMode: 'plan' } };
      }
      throw new Error(`Unexpected method: ${method}`);
    },
  });

  // (a) Ordinary non-automation chat session MUST be rejected with error string and NO endRun
  const nonAutoArchived: string[] = [];
  const nonAutoLease = spaceHostToolLease(makeFakeHost('sess-normal-chat', 'run-chat-1') as never, [], {
    markQuietDeps: {
      lookupAutomationSession: () => null,
      archiveSession: async (sid) => {
        nonAutoArchived.push(sid);
      },
    },
  });
  const rejectedRes = await nonAutoLease.answer(
    {
      callId: 'call-non-auto',
      kind: 'host_tool',
      leaseId: 'lease-1',
      sideEffect: 'none',
      sessionId: 'sess-normal-chat',
      runId: 'run-chat-1',
      tool: 'space_automation_mark_quiet',
      input: { reason: 'Should not end normal chat' },
    },
    undefined as never,
  );
  assert.equal(rejectedRes.isError, true);
  assert.match(String(rejectedRes.content), /automation session/i);
  assert.equal(rejectedRes.endRun, undefined);
  assert.deepEqual(nonAutoArchived, []);

  // (b) Valid isolated automation session archives BEFORE tool returns endRun, and post-run archive is idempotent
  const eventOrder: string[] = [];
  let releaseHostRun!: () => void;
  const hostRunReleased = new Promise<void>((resolve) => {
    releaseHostRun = resolve;
  });
  const steps = new Map<string, AutomationHostRunObservation[]>([
    [
      'host-run-1',
      [
        {
          phase: 'completed',
          outcome: {
            status: 'completed',
            signalReason: 'automation_quiet',
            finalText: 'No new alerts since last run',
          },
        },
      ],
    ],
  ]);

  const h = await createContinuityHarness({
    stepsByRunId: steps,
    onWaitStep: async (_runId, _idx) => {
      await hostRunReleased;
      return steps.get('host-run-1')![0]!;
    },
  });
  t.after(async () => {
    releaseHostRun();
    await h.cleanup();
  });

  const def = await h.controller.create({
    name: 'Isolated Quiet Ordering Check',
    prompt: 'Check status.',
    projectRoot: h.projectDir,
    surface: 'code',
    sessionMode: 'isolated',
  });
  const { run } = await h.controller.runNow(def.id, { triggerInstance: 'order-check' });
  const isoSessionId = run.sessionId!;

  const autoLease = spaceHostToolLease(makeFakeHost(isoSessionId, 'host-run-1') as never, [], {
    markQuietDeps: {
      lookupAutomationSession: (sid) => h.controller.lookupAutomationSession(sid),
      archiveSession: async (sid) => {
        eventOrder.push(`archiveSession:${sid}`);
        await h.controller.archiveQuietSession(sid);
      },
    },
  });

  const resWithReason = await autoLease.answer(
    {
      callId: 'call-iso-1',
      kind: 'host_tool',
      leaseId: 'lease-1',
      sideEffect: 'none',
      sessionId: isoSessionId,
      runId: 'host-run-1',
      tool: 'space_automation_mark_quiet',
      input: { reason: 'No new alerts since last run' },
    },
    undefined as never,
  );
  eventOrder.push('toolReturned');

  assert.match(String(resWithReason.content), /No new alerts since last run/);
  assert.deepEqual(resWithReason.endRun, { reason: 'automation_quiet' });
  // Archive MUST happen BEFORE tool returns endRun to the Host
  assert.deepEqual(eventOrder, [`archiveSession:${isoSessionId}`, 'toolReturned']);
  assert.deepEqual(h.archivedSessionIds, [isoSessionId]);

  // Now let the Host finalize the Run -> controller's post-run fallback is idempotent (no duplicate archive)
  releaseHostRun();
  await h.controller.waitForIdle();
  assert.deepEqual(h.archivedSessionIds, [isoSessionId]);

  // (c) reuse_dedicated automation session returns endRun WITHOUT archiving
  const dedicatedArchived: string[] = [];
  const dedicatedLease = spaceHostToolLease(
    makeFakeHost('sess-dedicated-1', 'run-ded-1') as never,
    [],
    {
      markQuietDeps: {
        lookupAutomationSession: () => ({ sessionMode: 'reuse_dedicated' }),
        archiveSession: async (sid) => {
          dedicatedArchived.push(sid);
        },
      },
    },
  );
  const resDedicated = await dedicatedLease.answer(
    {
      callId: 'call-ded-1',
      kind: 'host_tool',
      leaseId: 'lease-1',
      sideEffect: 'none',
      sessionId: 'sess-dedicated-1',
      runId: 'run-ded-1',
      tool: 'space_automation_mark_quiet',
      input: {},
    },
    undefined as never,
  );
  assert.equal(resDedicated.content, 'Automation run marked quiet.');
  assert.deepEqual(resDedicated.endRun, { reason: 'automation_quiet' });
  assert.deepEqual(dedicatedArchived, []);
});
