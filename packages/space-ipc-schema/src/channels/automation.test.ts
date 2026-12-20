import assert from 'node:assert/strict';
import test from 'node:test';
import {
  INVOKE_CHANNEL_NAMES,
  PUSH_CHANNEL_NAMES,
  automationChangedChannel,
  automationCreateChannel,
  automationDefinitionSchema,
  automationDeleteChannel,
  automationGetChannel,
  automationListChannel,
  automationListRunsChannel,
  automationRunNowChannel,
  automationRunRecordSchema,
  automationSetEnabledChannel,
  automationTriggerSchema,
  automationUpdateChannel,
  invokeChannels,
  pushChannels,
} from '../index.js';

test('automation invoke and push channels are registered in registries and allowlists', () => {
  const expectedInvoke = [
    ['automation.list', automationListChannel],
    ['automation.get', automationGetChannel],
    ['automation.create', automationCreateChannel],
    ['automation.update', automationUpdateChannel],
    ['automation.delete', automationDeleteChannel],
    ['automation.setEnabled', automationSetEnabledChannel],
    ['automation.runNow', automationRunNowChannel],
    ['automation.listRuns', automationListRunsChannel],
  ] as const;

  for (const [name, channel] of expectedInvoke) {
    assert.equal(INVOKE_CHANNEL_NAMES.has(name), true, `missing invoke allowlist: ${name}`);
    assert.equal(invokeChannels[name], channel);
  }

  assert.equal(PUSH_CHANNEL_NAMES.has('automation.changed'), true);
  assert.equal(pushChannels['automation.changed'], automationChangedChannel);
});

test('automationCreateChannel applies safe defaults and rejects empty or invalid inputs', () => {
  const parsed = automationCreateChannel.input.safeParse({
    name: '  Daily Build Summary  ',
    prompt: 'Summarize recent build results',
    projectRoot: '/workspace/demo',
    surface: 'code',
  });
  assert.equal(parsed.success, true);
  if (parsed.success) {
    assert.equal(parsed.data.name, 'Daily Build Summary');
    assert.equal(parsed.data.enabled, true);
    assert.equal(parsed.data.sessionMode, 'isolated');
    assert.equal(parsed.data.toolProfile, 'monitor_readonly');
    assert.equal(parsed.data.permissionMode, 'accept-edits');
    assert.equal(parsed.data.missedRun, 'skip');
    assert.equal(parsed.data.overlap, 'skip');
    assert.deepEqual(parsed.data.triggers, []);
  }

  const blankName = automationCreateChannel.input.safeParse({
    name: '   ',
    prompt: 'Check status',
    projectRoot: '/workspace/demo',
    surface: 'partner',
  });
  assert.equal(blankName.success, false);

  const invalidToolProfile = automationCreateChannel.input.safeParse({
    name: 'Test',
    prompt: 'Check status',
    projectRoot: '/workspace/demo',
    surface: 'code',
    toolProfile: 'root_shell',
  });
  assert.equal(invalidToolProfile.success, false);

  const controlCharsPath = automationCreateChannel.input.safeParse({
    name: 'Test',
    prompt: 'Check status',
    projectRoot: '/workspace/demo\0evil',
    surface: 'code',
  });
  assert.equal(controlCharsPath.success, false);
});

test('automationUpdateChannel requires expectedRevisionId for optimistic concurrency', () => {
  const missingRevision = automationUpdateChannel.input.safeParse({
    id: 'auto-1',
    name: 'Updated Name',
  });
  assert.equal(missingRevision.success, false);

  const valid = automationUpdateChannel.input.safeParse({
    id: 'auto-1',
    expectedRevisionId: 'rev-1',
    name: 'Updated Name',
    toolProfile: 'report_writer',
    permissionMode: 'plan',
  });
  assert.equal(valid.success, true);
});

test('automationTriggerSchema validates all 6 trigger variants cleanly', () => {
  const triggers = [
    {
      id: 't-schedule',
      kind: 'schedule',
      cadence: 'weekdays',
      times: ['09:00', '18:30'],
    },
    {
      id: 't-timer',
      kind: 'timer',
      seconds: 3600,
      window: { start: '09:00', end: '18:00', weekdays: [1, 2, 3, 4, 5] },
    },
    {
      id: 't-once',
      kind: 'once',
      at: '2026-12-21T09:00:00.000Z',
    },
    {
      id: 't-watch',
      kind: 'watch',
      path: '/workspace/demo/logs/build.log',
      stream: 'file_tail',
      debounceSeconds: 5,
    },
    {
      id: 't-feed',
      kind: 'feed',
      url: 'https://example.com/rss.xml',
      intervalSeconds: 900,
      gateMode: 'change_gated',
    },
    {
      id: 't-data',
      kind: 'data_watch',
      url: 'http://localhost:3000/health',
      intervalSeconds: 300,
      extract: { kind: 'json_path', expr: 'status.code' },
      condition: { op: 'eq', value: 'ok' },
    },
  ];

  for (const trigger of triggers) {
    const res = automationTriggerSchema.safeParse(trigger);
    assert.equal(res.success, true, `trigger ${trigger.kind} should parse`);
  }

  const invalidTime = automationTriggerSchema.safeParse({
    id: 't-bad',
    kind: 'schedule',
    cadence: 'daily',
    times: ['25:99'],
  });
  assert.equal(invalidTime.success, false);
});

test('automationDefinitionSchema and automationRunRecordSchema validate full records', () => {
  const def = automationDefinitionSchema.safeParse({
    id: 'auto-1',
    revisionId: 'rev-1',
    name: 'Build Monitor',
    prompt: 'Check latest build logs',
    projectRoot: '/workspace/demo',
    surface: 'code',
    enabled: true,
    state: 'ready',
    sessionMode: 'isolated',
    toolProfile: 'monitor_readonly',
    permissionMode: 'plan',
    missedRun: 'skip',
    overlap: 'skip',
    triggers: [],
    quietHits: 0,
    firedHits: 1,
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
  });
  assert.equal(def.success, true);

  const run = automationRunRecordSchema.safeParse({
    id: 'runrec-1',
    definitionId: 'auto-1',
    revisionId: 'rev-1',
    triggerKind: 'manual',
    requestId: 'f097:auto-1:rev-1:manual-1',
    status: 'waiting_interaction',
    sessionId: 'sess-1',
    runId: 'run-1',
    summary: 'Waiting for user approval',
    startedAt: '2026-12-20T00:01:00.000Z',
  });
  assert.equal(run.success, true);
});
