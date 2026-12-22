import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createAutomationHandlers } from '../ipc/automation.js';
import { spaceHostToolDescriptors } from '../kodax/runtime/space-host-tools.js';
import { withSessionRunContext } from '../kodax/session-run-context.js';
import { AutomationController } from './controller.js';
import {
  AUTOMATION_CREDENTIAL_BOUNDARY_CODE,
  AutomationCredentialBoundaryError,
  AutomationProposalService,
  assertNoCredentialFieldsInProposal,
} from './proposals.js';
import { makeSpaceAutomationProposeHandler } from './propose-tool.js';

async function createTestHarness(t: test.TestContext, initialNow = Date.parse('2026-12-20T08:00:00.000Z')) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'f097-proposals-'));
  const projectRoot = path.join(dir, 'repo');
  await fs.mkdir(projectRoot, { recursive: true });
  const dbPath = path.join(dir, 'automations.sqlite');
  let nowMs = initialNow;
  const controller = new AutomationController({
    dbPath,
    clock: { now: () => nowMs },
  });
  const pushedSnapshots: number[] = [];
  const proposals = new AutomationProposalService({
    controller,
    ttlMs: 15 * 60 * 1000,
    now: () => nowMs,
    onChange: (items) => {
      pushedSnapshots.push(items.length);
    },
  });
  t.after(async () => {
    proposals.dispose();
    await controller.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
  const handlers = createAutomationHandlers(controller, proposals);
  const toolHandler = makeSpaceAutomationProposeHandler({ proposals });
  const runContext = {
    sessionId: 'sess-chat-1',
    projectRoot,
    surface: 'code' as const,
    permissionMode: 'accept-edits' as const,
    toolCallId: 'tc-1',
    taskSurface: 'repl' as const,
  };
  return {
    projectRoot,
    controller,
    proposals,
    handlers,
    toolHandler,
    runContext,
    pushedSnapshots,
    advanceMs: (delta: number) => {
      nowMs += delta;
    },
  };
}

test('space_automation_propose descriptor is registered with deferLoading, scriptCallable=false, and non_idempotent', () => {
  const descriptors = spaceHostToolDescriptors();
  const propose = descriptors.find((item) => item.name === 'space_automation_propose');
  assert.ok(propose, 'space_automation_propose must be registered in spaceHostToolDescriptors()');
  assert.equal(propose.deferLoading, true);
  assert.equal(propose.scriptCallable, false);
  assert.equal(propose.sideEffect, 'non_idempotent');
});

test('space_automation_propose rejects calls outside active Space run and in Plan Mode with zero staged proposals', async (t) => {
  const { toolHandler, proposals, controller, runContext } = await createTestHarness(t);

  const outside = await toolHandler({
    name: 'Daily Build Check',
    prompt: 'Summarize build logs.',
    triggers: [{ id: 't-1', kind: 'schedule', cadence: 'daily', times: ['09:00'] }],
  });
  assert.match(outside, /outside an active Space run/i);
  assert.equal(proposals.list().length, 0);
  assert.equal((await controller.list()).length, 0);

  const planByMode = await withSessionRunContext(
    { ...runContext, permissionMode: 'plan', taskSurface: 'plan' },
    () =>
      toolHandler({
        name: 'Daily Build Check',
        prompt: 'Summarize build logs.',
        triggers: [{ id: 't-1', kind: 'schedule', cadence: 'daily', times: ['09:00'] }],
      }),
  );
  assert.match(planByMode, /Plan Mode/i);
  assert.equal(proposals.list().length, 0);
  assert.equal((await controller.list()).length, 0);
});

test('assertNoCredentialFieldsInProposal and tool handler reject all forbidden credential fields with E_NOAI_CREDENTIAL_BOUNDARY', async (t) => {
  const { toolHandler, proposals, controller, runContext } = await createTestHarness(t);
  const forbiddenKeys = [
    'credentialRef',
    'allowedHosts',
    'credentialId',
    'credentialBindings',
    'authorization',
    'apiKey',
    'api_key',
    'token',
    'password',
    'passwd',
    'secret',
    'cookie',
    'cookies',
    'headers',
    'auth',
  ];

  for (const key of forbiddenKeys) {
    assert.throws(
      () => assertNoCredentialFieldsInProposal({ name: 'x', nested: { [key]: 'val' } }),
      (err: unknown) =>
        err instanceof AutomationCredentialBoundaryError &&
        err.code === AUTOMATION_CREDENTIAL_BOUNDARY_CODE &&
        err.message.includes(AUTOMATION_CREDENTIAL_BOUNDARY_CODE),
      `expected E_NOAI_CREDENTIAL_BOUNDARY for key ${key}`,
    );
  }

  // Case-insensitive nested check inside a trigger object via tool handler
  const response = await withSessionRunContext(runContext, () =>
    toolHandler({
      name: 'Leaky Monitor',
      prompt: 'Check endpoint',
      triggers: [
        {
          id: 't-feed',
          kind: 'feed',
          url: 'https://example.com/rss.xml',
          intervalSeconds: 300,
          Headers: { Authorization: 'Bearer nope' },
        },
      ],
    }),
  );
  assert.match(response, /E_NOAI_CREDENTIAL_BOUNDARY/);
  assert.equal(proposals.list().length, 0);
  assert.equal((await controller.list()).length, 0);
});

test('space_automation_propose rejects Tier 0 metadata URLs outright and flags local/LAN URLs in localOrLanUrls', async (t) => {
  const { toolHandler, proposals, controller, runContext } = await createTestHarness(t);

  for (const blockedUrl of [
    'http://169.254.169.254/latest/meta-data/',
    'http://metadata.google.internal/computeMetadata/v1/',
  ]) {
    const blocked = await withSessionRunContext(runContext, () =>
      toolHandler({
        name: 'Metadata Attempt',
        prompt: 'Check metadata',
        triggers: [
          {
            id: 't-dw',
            kind: 'data_watch',
            url: blockedUrl,
            intervalSeconds: 300,
            extract: { kind: 'text_lines', expr: '' },
            condition: { op: 'changed' },
          },
        ],
      }),
    );
    assert.match(blocked, /Tier 0|permanently blocked/i);
  }
  assert.equal(proposals.list().length, 0);
  assert.equal((await controller.list()).length, 0);

  // Local and LAN URLs are allowed in proposal but MUST populate localOrLanUrls for prominent user warning
  const raw = await withSessionRunContext(runContext, () =>
    toolHandler({
      summary: 'Watch local dev API and LAN feed',
      name: 'Local & LAN Monitor',
      prompt: 'Summarize service alerts.',
      triggers: [
        {
          id: 't-local',
          kind: 'data_watch',
          url: 'http://localhost:3000/health',
          intervalSeconds: 300,
          extract: { kind: 'json_path', expr: 'status' },
          condition: { op: 'neq', value: 'ok' },
        },
        {
          id: 't-lan',
          kind: 'feed',
          url: 'http://192.168.1.50/rss.xml',
          intervalSeconds: 600,
        },
        {
          id: 't-pub',
          kind: 'feed',
          url: 'https://example.com/status.xml',
          intervalSeconds: 600,
        },
      ],
    }),
  );
  const parsed = JSON.parse(raw) as { status: string; localOrLanUrls: string[] };
  assert.equal(parsed.status, 'proposed');
  assert.deepEqual(parsed.localOrLanUrls, [
    'http://localhost:3000/health',
    'http://192.168.1.50/rss.xml',
  ]);
  const staged = proposals.list();
  assert.equal(staged.length, 1);
  assert.deepEqual(staged[0]!.localOrLanUrls, [
    'http://localhost:3000/health',
    'http://192.168.1.50/rss.xml',
  ]);
  // ZERO SQLite write before explicit user confirmation
  assert.equal((await controller.list()).length, 0);
});

test('valid proposals covering all 6 trigger kinds stage preview with zero DB write, enforce TOCTOU & expiry, and apply/dismiss cleanly', async (t) => {
  const { toolHandler, handlers, controller, proposals, runContext, pushedSnapshots, advanceMs } =
    await createTestHarness(t);

  const allSixTriggers = [
    { id: 't-sched', kind: 'schedule', cadence: 'daily', times: ['09:00', '18:00'] },
    {
      id: 't-timer',
      kind: 'timer',
      seconds: 3600,
      window: { start: '09:00', end: '18:00', weekdays: [1, 2, 3, 4, 5] },
    },
    { id: 't-once', kind: 'once', at: '2026-12-20T08:30:00.000Z' },
    { id: 't-watch', kind: 'watch', path: 'logs/build.log', stream: 'file_tail', debounceSeconds: 5 },
    { id: 't-feed', kind: 'feed', url: 'https://example.com/releases.xml', intervalSeconds: 900 },
    {
      id: 't-data',
      kind: 'data_watch',
      url: 'https://api.example.com/metrics',
      intervalSeconds: 300,
      extract: { kind: 'json_path', expr: 'errors.count' },
      condition: { op: '>', value: 0 },
    },
  ];

  const proposeRaw = await withSessionRunContext(runContext, () =>
    toolHandler({
      summary: 'Monitor releases, logs, metrics, and daily digest',
      name: 'All-in-One Monitor',
      prompt: 'Check incoming events and summarize actionable changes.',
      toolProfile: 'report_writer',
      permissionMode: 'accept-edits',
      sessionMode: 'isolated',
      continuityRuns: 2,
      missedRun: 'run-once',
      overlap: 'serialize',
      triggers: allSixTriggers,
    }),
  );
  const proposed = JSON.parse(proposeRaw) as { status: string; proposalId: string };
  assert.equal(proposed.status, 'proposed');
  assert.equal((await controller.list()).length, 0, 'propose must never write to SQLite');
  assert.deepEqual(pushedSnapshots, [1]);

  const listed = await handlers.proposalList({});
  assert.equal(listed.proposals.length, 1);
  const item = listed.proposals[0]!;
  assert.equal(item.action, 'create');
  assert.equal(item.draft.triggers.length, 6);
  assert.equal(item.nextRuns.length, 3);
  assert.ok(item.triggerSummary.length > 0);
  assert.match(item.proposalHash, /^[0-9a-f]{64}$/);
  assert.deepEqual(item.localOrLanUrls, []);

  // TOCTOU: hash mismatch rejects with ZERO DB write
  await assert.rejects(
    () =>
      handlers.proposalApply({
        proposalId: item.proposalId,
        proposalHash: '0'.repeat(64),
      }),
    /hash mismatch/i,
  );
  assert.equal((await controller.list()).length, 0);

  // Valid apply persists to SQLite and clears pending queue
  const applied = await handlers.proposalApply({
    proposalId: item.proposalId,
    proposalHash: item.proposalHash,
  });
  assert.equal(applied.definition.name, 'All-in-One Monitor');
  assert.equal(applied.definition.triggers.length, 6);
  assert.equal(applied.definition.toolProfile, 'report_writer');
  assert.equal((await controller.list()).length, 1);
  assert.equal(proposals.list().length, 0);

  // Missing / already-applied proposal rejects with ZERO extra DB write
  await assert.rejects(
    () =>
      handlers.proposalApply({
        proposalId: item.proposalId,
        proposalHash: item.proposalHash,
      }),
    /expired|handled/i,
  );

  // Update proposal captures expectedRevisionId, supports budget, and applies update cleanly
  const updateRaw = await withSessionRunContext(runContext, () =>
    toolHandler({
      action: 'update',
      targetDefinitionId: applied.definition.id,
      name: 'All-in-One Monitor v2',
      summary: 'Tighten schedule to weekdays',
      budget: { maxIter: 10, maxDurationMs: 60_000, maxTokens: 25_000 },
      triggers: [{ id: 't-wk', kind: 'schedule', cadence: 'weekdays', times: ['10:00'] }],
    }),
  );
  const updateParsed = JSON.parse(updateRaw) as {
    status: string;
    proposalId: string;
    budget?: { maxIter?: number; maxDurationMs?: number; maxTokens?: number };
  };
  assert.equal(updateParsed.status, 'proposed');
  assert.deepEqual(updateParsed.budget, { maxIter: 10, maxDurationMs: 60_000, maxTokens: 25_000 });
  const updateProposal = proposals.list()[0]!;
  assert.equal(updateProposal.action, 'update');
  assert.equal(updateProposal.targetDefinitionId, applied.definition.id);
  assert.equal(updateProposal.expectedRevisionId, applied.definition.revisionId);
  assert.deepEqual(updateProposal.draft.budget, {
    maxIter: 10,
    maxDurationMs: 60_000,
    maxTokens: 25_000,
  });

  const updated = await handlers.proposalApply({
    proposalId: updateProposal.proposalId,
    proposalHash: updateProposal.proposalHash,
  });
  assert.equal(updated.definition.id, applied.definition.id);
  assert.equal(updated.definition.name, 'All-in-One Monitor v2');
  assert.equal(updated.definition.triggers.length, 1);
  assert.deepEqual(updated.definition.budget, {
    maxIter: 10,
    maxDurationMs: 60_000,
    maxTokens: 25_000,
  });

  // Expired proposal rejects with ZERO DB write
  await withSessionRunContext(runContext, () =>
    toolHandler({
      name: 'Will Expire',
      prompt: 'Temporary draft',
      triggers: [{ id: 't-exp', kind: 'timer', seconds: 600 }],
    }),
  );
  const expiring = proposals.list()[0]!;
  advanceMs(16 * 60 * 1000);
  await assert.rejects(
    () =>
      handlers.proposalApply({
        proposalId: expiring.proposalId,
        proposalHash: expiring.proposalHash,
      }),
    /expired|handled/i,
  );
  assert.equal((await controller.list()).length, 1);

  // Dismiss removes proposal with ZERO DB write
  await withSessionRunContext(runContext, () =>
    toolHandler({
      name: 'Will Dismiss',
      prompt: 'Dismiss me',
      triggers: [{ id: 't-dis', kind: 'timer', seconds: 600 }],
    }),
  );
  const toDismiss = proposals.list()[0]!;
  const dismissRes = await handlers.proposalDismiss({ proposalId: toDismiss.proposalId });
  assert.equal(dismissRes.dismissed, true);
  assert.equal(proposals.list().length, 0);
  assert.equal((await controller.list()).length, 1);

  // Concurrent revision drift on update proposal rejects cleanly without clobbering
  await withSessionRunContext(runContext, () =>
    toolHandler({
      action: 'update',
      targetDefinitionId: updated.definition.id,
      name: 'Stale Update',
      enabled: false,
      triggers: [{ id: 't-stale', kind: 'schedule', cadence: 'daily', times: ['11:00'] }],
    }),
  );
  const staleProposal = proposals.list()[0]!;
  await controller.update({
    id: updated.definition.id,
    expectedRevisionId: updated.definition.revisionId,
    name: 'Concurrent Manual Edit',
  });
  await assert.rejects(
    () =>
      handlers.proposalApply({
        proposalId: staleProposal.proposalId,
        proposalHash: staleProposal.proposalHash,
      }),
    /revision conflict/i,
  );
  const afterConflict = await controller.get(updated.definition.id);
  assert.equal(afterConflict?.name, 'Concurrent Manual Edit');
  proposals.dismiss(staleProposal.proposalId);

  // Invalid triggers (ReDoS regex, __proto__ json_path, inline URL creds) rejected with zero staged proposals
  for (const badTrigger of [
    {
      id: 't-redos',
      kind: 'data_watch',
      url: 'https://api.example.com/status',
      intervalSeconds: 300,
      extract: { kind: 'regex', expr: '(a+)+' },
      condition: { op: 'changed' },
    },
    {
      id: 't-proto',
      kind: 'data_watch',
      url: 'https://api.example.com/status',
      intervalSeconds: 300,
      extract: { kind: 'json_path', expr: '__proto__.polluted' },
      condition: { op: 'changed' },
    },
    {
      id: 't-inline-cred',
      kind: 'feed',
      url: 'https://user:pass@example.com/feed.xml',
      intervalSeconds: 300,
    },
  ]) {
    const errRes = await withSessionRunContext(runContext, () =>
      toolHandler({
        name: 'Invalid Trigger Test',
        prompt: 'Should fail validation',
        triggers: [badTrigger],
      }),
    );
    assert.match(errRes, /^Error:/);
  }
  assert.equal(proposals.list().length, 0);
});
