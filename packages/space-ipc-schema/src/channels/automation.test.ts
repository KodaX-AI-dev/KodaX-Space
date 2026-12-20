import assert from 'node:assert/strict';
import test from 'node:test';
import {
  INVOKE_CHANNEL_NAMES,
  PUSH_CHANNEL_NAMES,
  automationChangedChannel,
  automationCreateChannel,
  automationDefinitionSchema,
  automationDeleteChannel,
  automationDryRunTriggerChannel,
  automationErrorKindSchema,
  automationGetChannel,
  automationListChannel,
  automationListRunsChannel,
  automationPreviewScheduleChannel,
  automationResolveReviewChannel,
  automationRunNowChannel,
  automationRunRecordSchema,
  automationSetEnabledChannel,
  automationTriggerSchema,
  automationUpdateChannel,
  invokeChannels,
  pushChannels,
  sessionFlagsChangedChannel,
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
    ['automation.previewSchedule', automationPreviewScheduleChannel],
    ['automation.dryRunTrigger', automationDryRunTriggerChannel],
    ['automation.resolveReview', automationResolveReviewChannel],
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

test('automationPreviewScheduleChannel validates triggers (1..10), count (1..10 default 3), and output shape', () => {
  const valid = automationPreviewScheduleChannel.input.safeParse({
    triggers: [
      {
        id: 't-1',
        kind: 'schedule',
        cadence: 'daily',
        times: ['09:00', '18:00'],
      },
    ],
  });
  assert.equal(valid.success, true);
  if (valid.success) {
    assert.equal(valid.data.count, 3);
  }

  const outOfRangeCount = automationPreviewScheduleChannel.input.safeParse({
    triggers: [{ id: 't-1', kind: 'schedule', cadence: 'daily', times: ['09:00'] }],
    count: 11,
  });
  assert.equal(outOfRangeCount.success, false);

  const zeroCount = automationPreviewScheduleChannel.input.safeParse({
    triggers: [{ id: 't-1', kind: 'schedule', cadence: 'daily', times: ['09:00'] }],
    count: 0,
  });
  assert.equal(zeroCount.success, false);

  const emptyTriggers = automationPreviewScheduleChannel.input.safeParse({
    triggers: [],
  });
  assert.equal(emptyTriggers.success, false);

  const elevenTriggers = Array.from({ length: 11 }, (_, idx) => ({
    id: `t-${idx}`,
    kind: 'schedule' as const,
    cadence: 'daily' as const,
    times: ['09:00'],
  }));
  assert.equal(
    automationPreviewScheduleChannel.input.safeParse({ triggers: elevenTriggers }).success,
    false,
  );

  const validOut = automationPreviewScheduleChannel.output.safeParse({
    nextRuns: [1_766_220_000_000, 1_766_252_400_000, 1_766_306_400_000],
    summary: 'Daily at 09:00, 18:00',
  });
  assert.equal(validOut.success, true);
});

test('create and update reject >10 triggers, duplicate trigger ids, weekly without weekdays, and invalid timestamps', () => {
  const elevenTriggers = Array.from({ length: 11 }, (_, idx) => ({
    id: `t-${idx}`,
    kind: 'schedule' as const,
    cadence: 'daily' as const,
    times: ['09:00'],
  }));
  assert.equal(
    automationCreateChannel.input.safeParse({
      name: 'Too Many',
      prompt: 'Check',
      projectRoot: '/workspace/demo',
      surface: 'code',
      triggers: elevenTriggers,
    }).success,
    false,
  );
  assert.equal(
    automationUpdateChannel.input.safeParse({
      id: 'auto-1',
      expectedRevisionId: 'rev-1',
      triggers: elevenTriggers,
    }).success,
    false,
  );

  // Duplicate trigger IDs rejected
  assert.equal(
    automationCreateChannel.input.safeParse({
      name: 'Dup IDs',
      prompt: 'Check',
      projectRoot: '/workspace/demo',
      surface: 'code',
      triggers: [
        { id: 'dup', kind: 'schedule', cadence: 'daily', times: ['09:00'] },
        { id: 'dup', kind: 'timer', seconds: 300 },
      ],
    }).success,
    false,
  );

  // Weekly schedule without weekdays rejected
  assert.equal(
    automationTriggerSchema.safeParse({
      id: 't-weekly-bad',
      kind: 'schedule',
      cadence: 'weekly',
      times: ['09:00'],
    }).success,
    false,
  );

  // Invalid ISO timestamp on once.at rejected
  assert.equal(
    automationTriggerSchema.safeParse({
      id: 't-once-bad',
      kind: 'once',
      at: 'not-a-valid-date',
    }).success,
    false,
  );

  // Backward compatible manual-only empty triggers still allowed on create/update
  assert.equal(
    automationCreateChannel.input.safeParse({
      name: 'Manual Only',
      prompt: 'Run on demand',
      projectRoot: '/workspace/demo',
      surface: 'code',
      triggers: [],
    }).success,
    true,
  );
});

test('T3 schema validates continuityRuns bounds, run quiet/usage fields, stats projection, and session.flags.changed push channel', () => {
  const createdDefault = automationCreateChannel.input.parse({
    name: 'Continuity Default',
    prompt: 'Check health',
    projectRoot: '/workspace/demo',
    surface: 'code',
  });
  assert.equal(createdDefault.continuityRuns, 3);

  assert.equal(
    automationCreateChannel.input.safeParse({
      name: 'Invalid Continuity',
      prompt: 'Check health',
      projectRoot: '/workspace/demo',
      surface: 'code',
      continuityRuns: 4,
    }).success,
    false,
  );
  assert.equal(
    automationUpdateChannel.input.safeParse({
      id: 'auto-1',
      expectedRevisionId: 'rev-1',
      continuityRuns: -1,
    }).success,
    false,
  );

  const defWithStats = automationDefinitionSchema.safeParse({
    id: 'auto-1',
    revisionId: 'rev-1',
    name: 'Monitor',
    prompt: 'Check',
    projectRoot: '/workspace/demo',
    surface: 'code',
    enabled: true,
    state: 'ready',
    sessionMode: 'isolated',
    continuityRuns: 2,
    toolProfile: 'monitor_readonly',
    permissionMode: 'plan',
    missedRun: 'skip',
    overlap: 'skip',
    triggers: [],
    quietHits: 3,
    firedHits: 5,
    stats: { quietHits: 3, zeroTokenQuietHits: 1, firedHits: 5, totalTokens: 1200 },
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
  });
  assert.equal(defWithStats.success, true);

  const quietRun = automationRunRecordSchema.safeParse({
    id: 'run-q1',
    definitionId: 'auto-1',
    revisionId: 'rev-1',
    triggerKind: 'schedule',
    requestId: 'f097:auto-1:rev-1:q1',
    status: 'completed',
    sessionId: 'sess-q1',
    quiet: true,
    quietReason: 'No regressions detected',
    inputTokens: 100,
    outputTokens: 20,
    totalTokens: 120,
    startedAt: '2026-12-20T01:00:00.000Z',
    endedAt: '2026-12-20T01:00:03.000Z',
  });
  assert.equal(quietRun.success, true);

  assert.equal(pushChannels['session.flags.changed'], sessionFlagsChangedChannel);
  assert.equal(
    sessionFlagsChangedChannel.payload.safeParse({
      flags: { 'sess-q1': { archivedAt: 1700000000000 } },
      clearUnreadSessionIds: ['sess-q1'],
    }).success,
    true,
  );
});

test('T4 schema validates dryRunTrigger, resolveReview, reviewReason, and AutomationErrorKind', () => {
  for (const kind of ['transient', 'auth', 'policy', 'schema_drift', 'runtime'] as const) {
    assert.equal(automationErrorKindSchema.safeParse(kind).success, true);
  }

  const dryRunIn = automationDryRunTriggerChannel.input.safeParse({
    projectRoot: '/workspace/demo',
    trigger: {
      id: 'w-1',
      kind: 'watch',
      path: 'logs/app.log',
      stream: 'file_tail',
      debounceSeconds: 5,
      cooldownSeconds: 30,
    },
    previousCursor: '{"v":1,"stream":"file_tail","inode":"1","dev":"1","byteOffset":0}',
  });
  assert.equal(dryRunIn.success, true);

  const dryRunOut = automationDryRunTriggerChannel.output.safeParse({
    matched: true,
    zeroTokenQuiet: false,
    summary: 'Detected 2 new lines',
    deltaPreview: '<<<EXTERNAL_REFERENCE_DATA>>>\nline 1\n<<<END_EXTERNAL_REFERENCE_DATA>>>',
    nextCursor: '{"v":1}',
    errorKind: 'policy',
    errorMessage: 'Sensitive path blocked',
  });
  assert.equal(dryRunOut.success, true);

  assert.equal(
    automationResolveReviewChannel.input.safeParse({
      definitionId: 'auto-1',
      action: 'commit_continue',
    }).success,
    true,
  );
  assert.equal(
    automationResolveReviewChannel.input.safeParse({
      definitionId: 'auto-1',
      action: 'skip_resume',
    }).success,
    true,
  );
  assert.equal(
    automationResolveReviewChannel.input.safeParse({
      definitionId: 'auto-1',
      action: 'invalid_action',
    }).success,
    false,
  );

  const defWithReview = automationDefinitionSchema.safeParse({
    id: 'auto-1',
    revisionId: 'rev-1',
    name: 'Watch Monitor',
    prompt: 'Inspect delta',
    projectRoot: '/workspace/demo',
    surface: 'code',
    enabled: false,
    state: 'needs_review',
    sessionMode: 'isolated',
    toolProfile: 'report_writer',
    permissionMode: 'accept-edits',
    missedRun: 'skip',
    overlap: 'skip',
    triggers: [],
    quietHits: 0,
    firedHits: 1,
    reviewReason: 'Write-capable run interrupted after restart.',
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
  });
  assert.equal(defWithReview.success, true);
  assert.equal(
    automationResolveReviewChannel.output.safeParse({
      definition: defWithReview.success ? defWithReview.data : null,
    }).success,
    true,
  );
});
