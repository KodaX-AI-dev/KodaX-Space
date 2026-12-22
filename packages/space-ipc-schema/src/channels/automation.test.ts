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
  automationProposalApplyChannel,
  automationProposalDismissChannel,
  automationProposalListChannel,
  automationProposalSchema,
  automationProposalUpdatedChannel,
  automationResolveReviewChannel,
  automationRunNowChannel,
  automationRunRecordSchema,
  automationSetEnabledChannel,
  automationTriggerSchema,
  automationUpdateChannel,
  classifyIpTier,
  classifyTargetUrl,
  invokeChannels,
  isLocalHostname,
  isLocalOrLanUrl,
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
    ['automation.proposal.list', automationProposalListChannel],
    ['automation.proposal.apply', automationProposalApplyChannel],
    ['automation.proposal.dismiss', automationProposalDismissChannel],
  ] as const;

  for (const [name, channel] of expectedInvoke) {
    assert.equal(INVOKE_CHANNEL_NAMES.has(name), true, `missing invoke allowlist: ${name}`);
    assert.equal(invokeChannels[name], channel);
  }

  assert.equal(PUSH_CHANNEL_NAMES.has('automation.changed'), true);
  assert.equal(pushChannels['automation.changed'], automationChangedChannel);
  assert.equal(PUSH_CHANNEL_NAMES.has('automation.proposal.updated'), true);
  assert.equal(pushChannels['automation.proposal.updated'], automationProposalUpdatedChannel);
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

test('T5 classifyIpTier, classifyTargetUrl, and isLocalOrLanUrl enforce Tier 0 / Tier 1 / Tier 2 / Public rules', () => {
  // Tier 0 permanent hard-block
  for (const ip of [
    '0.0.0.1',
    '100.64.0.1',
    '100.100.100.200',
    '169.254.169.254',
    '192.0.0.1',
    '192.0.2.1',
    '198.18.0.1',
    '198.51.100.1',
    '203.0.113.1',
    '224.0.0.1',
    '240.0.0.1',
    '::',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
    '::127.0.0.1',
    '64:ff9b::127.0.0.1',
    '64:ff9b:1::10.0.0.1',
    'fe80::1',
    'fec0::1',
    'ff02::1',
    '2002:7f00:1::1',
    '2001:0:4136::1',
    'fd00:ec2::254',
  ]) {
    assert.equal(classifyIpTier(ip), 'tier0', `expected tier0 for ${ip}`);
  }

  // Tier 1 loopback
  for (const ip of ['127.0.0.1', '127.10.20.30', '::1']) {
    assert.equal(classifyIpTier(ip), 'tier1', `expected tier1 for ${ip}`);
  }

  // Tier 2 RFC1918 & ULA
  for (const ip of ['10.0.0.1', '172.16.0.1', '172.31.255.254', '192.168.1.5', 'fc00::1', 'fd12:3456::1']) {
    assert.equal(classifyIpTier(ip), 'tier2', `expected tier2 for ${ip}`);
  }

  // Public IPs
  for (const ip of ['93.184.216.34', '1.1.1.1', '2606:2800:220:1::1']) {
    assert.equal(classifyIpTier(ip), 'public', `expected public for ${ip}`);
  }

  // Invalid IPs
  for (const ip of ['', 'not-an-ip', '999.0.0.1', '0177.0.0.1']) {
    assert.equal(classifyIpTier(ip), 'invalid', `expected invalid for ${ip}`);
  }

  // URL classification
  assert.equal(classifyTargetUrl('https://example.com/rss.xml'), 'public');
  assert.equal(isLocalOrLanUrl('https://example.com/rss.xml'), false);

  for (const localUrl of [
    'http://localhost:3000/health',
    'http://sub.localhost:8080/api',
    'http://127.0.0.1:8080/api',
    'http://[::1]:8080/api',
    'http://192.168.1.5/feed.xml',
    'http://10.0.0.2/metrics',
    'http://172.16.5.9/status',
    'http://nas.local/rss',
    'http://metrics.internal/json',
  ]) {
    assert.equal(classifyTargetUrl(localUrl), 'local_or_lan', `expected local_or_lan for ${localUrl}`);
    assert.equal(isLocalOrLanUrl(localUrl), true, `expected isLocalOrLanUrl=true for ${localUrl}`);
  }

  for (const tier0Url of [
    'http://169.254.169.254/latest/meta-data/',
    'http://100.64.0.1/status',
    'http://[fd00:ec2::254]/latest',
    'http://metadata.google.internal/computeMetadata/v1/',
    'http://metadata.goog/',
    'http://metadata.azure.internal/',
    'http://metadata.aliyuncs.com/',
    'http://metadata.tencentyun.com/',
    'http://instance-data/latest',
    'http://foo.instance-data/latest',
  ]) {
    assert.equal(classifyTargetUrl(tier0Url), 'tier0', `expected tier0 for ${tier0Url}`);
    assert.equal(isLocalOrLanUrl(tier0Url), false, `expected isLocalOrLanUrl=false for ${tier0Url}`);
  }

  for (const badUrl of [
    'file:///etc/passwd',
    'ftp://example.com/feed.xml',
    'https://user:pass@example.com/feed.xml',
    'https://user@example.com/feed.xml',
    'not a url',
  ]) {
    assert.equal(classifyTargetUrl(badUrl), 'invalid', `expected invalid for ${badUrl}`);
    assert.equal(isLocalOrLanUrl(badUrl), false);
  }
});

test('T5 schema rejects inline URL credentials, non-http protocols, unsafe json_path, and ReDoS regex', () => {
  // Reject inline credentials & non-http protocols
  for (const url of [
    'https://u:p@example.com/feed.xml',
    'http://admin:secret@localhost:3000/status',
    'file:///etc/passwd',
    'ftp://example.com/rss.xml',
  ]) {
    assert.equal(
      automationTriggerSchema.safeParse({
        id: 'f-bad-url',
        kind: 'feed',
        url,
        intervalSeconds: 300,
      }).success,
      false,
      `expected feed url rejection for ${url}`,
    );
  }

  // Reject maxIntervalSeconds < intervalSeconds
  assert.equal(
    automationTriggerSchema.safeParse({
      id: 'f-bad-max',
      kind: 'feed',
      url: 'https://example.com/rss.xml',
      intervalSeconds: 600,
      maxIntervalSeconds: 300,
    }).success,
    false,
  );

  // Accept valid feed with filter keywords & always_wake
  assert.equal(
    automationTriggerSchema.safeParse({
      id: 'f-ok',
      kind: 'feed',
      url: 'https://example.com/rss.xml',
      intervalSeconds: 300,
      maxIntervalSeconds: 1800,
      gateMode: 'always_wake',
      filter: {
        includeKeywords: ['release', 'security'],
        excludeKeywords: ['beta'],
      },
    }).success,
    true,
  );

  // Reject unsafe json_path (__proto__, constructor, prototype, depth > 16, expressions)
  const tooDeep = Array.from({ length: 17 }, (_, i) => `k${i}`).join('.');
  for (const expr of [
    '__proto__.polluted',
    'data.constructor.name',
    'data.prototype.x',
    tooDeep,
    'items[?(@.price>10)]',
    '$.data.price',
  ]) {
    assert.equal(
      automationTriggerSchema.safeParse({
        id: 'dw-bad-jp',
        kind: 'data_watch',
        url: 'https://api.example.com/metrics',
        intervalSeconds: 300,
        extract: { kind: 'json_path', expr },
        condition: { op: 'changed' },
      }).success,
      false,
      `expected json_path rejection for ${expr}`,
    );
  }

  // Reject ReDoS / backreference / >200 char / invalid syntax regex
  for (const expr of [
    '(a+)+',
    '(\\w*)*',
    '(a|ab)+',
    '([a-z]+){2,}',
    '(foo)\\1',
    'a'.repeat(201),
    '[unclosed',
  ]) {
    assert.equal(
      automationTriggerSchema.safeParse({
        id: 'dw-bad-re',
        kind: 'data_watch',
        url: 'https://api.example.com/page',
        intervalSeconds: 300,
        extract: { kind: 'regex', expr },
        condition: { op: 'changed' },
      }).success,
      false,
      `expected regex rejection for ${expr}`,
    );
  }

  // Accept valid data_watch with json_path + symbolic threshold + liveness.expectContains
  assert.equal(
    automationTriggerSchema.safeParse({
      id: 'dw-ok',
      kind: 'data_watch',
      url: 'http://192.168.1.5/metrics',
      intervalSeconds: 300,
      gateMode: 'change_gated',
      extract: { kind: 'json_path', expr: 'metrics.items[0].error_rate' },
      condition: { op: '>', value: 5 },
      liveness: { expectContains: 'metrics', rejectPatterns: ['Sign in'] },
    }).success,
    true,
  );
});

test('T6 automationProposalSchema and proposal channels validate SHA-256 hash, draft fields, nextRuns, and localOrLanUrls', () => {
  const validHash = 'a'.repeat(64);
  const validProposal = {
    proposalId: 'prop-1',
    proposalHash: validHash,
    action: 'create' as const,
    sessionId: 'sess-1',
    surface: 'code' as const,
    projectRoot: '/workspace/demo',
    summary: 'Monitor local health endpoint every 5 minutes.',
    draft: {
      name: 'Local Health Watch',
      prompt: 'Report when local service health degrades.',
      triggers: [
        {
          id: 't-1',
          kind: 'data_watch' as const,
          url: 'http://localhost:3000/health',
          intervalSeconds: 300,
          extract: { kind: 'json_path' as const, expr: 'status' },
          condition: { op: 'neq' as const, value: 'ok' },
        },
      ],
      sessionMode: 'isolated' as const,
      continuityRuns: 2,
      toolProfile: 'monitor_readonly' as const,
      permissionMode: 'accept-edits' as const,
      missedRun: 'skip' as const,
      overlap: 'skip' as const,
      enabled: true,
    },
    nextRuns: [1_766_220_000_000, 1_766_223_600_000, 1_766_227_200_000],
    triggerSummary: 'Data watch http://localhost:3000/health',
    localOrLanUrls: ['http://localhost:3000/health'],
    createdAt: 1_766_219_000_000,
    expiresAt: 1_766_219_900_000,
  };

  assert.equal(automationProposalSchema.safeParse(validProposal).success, true);
  assert.equal(
    automationProposalSchema.safeParse({
      ...validProposal,
      proposalHash: 'not-a-sha256',
    }).success,
    false,
  );
  assert.equal(
    automationProposalSchema.safeParse({
      ...validProposal,
      nextRuns: [1, 2, 3, 4],
    }).success,
    false,
  );

  assert.equal(automationProposalListChannel.input.safeParse({}).success, true);
  assert.equal(
    automationProposalListChannel.output.safeParse({ proposals: [validProposal] }).success,
    true,
  );
  assert.equal(
    automationProposalApplyChannel.input.safeParse({
      proposalId: 'prop-1',
      proposalHash: validHash,
    }).success,
    true,
  );
  assert.equal(
    automationProposalApplyChannel.input.safeParse({
      proposalId: 'prop-1',
      proposalHash: 'bad-hash',
    }).success,
    false,
  );
  assert.equal(
    automationProposalDismissChannel.input.safeParse({ proposalId: 'prop-1' }).success,
    true,
  );
  assert.equal(
    automationProposalDismissChannel.output.safeParse({ dismissed: true }).success,
    true,
  );
  assert.equal(
    automationProposalUpdatedChannel.payload.safeParse({ proposals: [validProposal] }).success,
    true,
  );
});

test('schema validates stats.lastCheckedAt, budget fields across create/update/proposal, and isLocalHostname', () => {
  assert.equal(isLocalHostname('localhost'), true);
  assert.equal(isLocalHostname('app.localhost.'), true);
  assert.equal(isLocalHostname('printer.local'), true);
  assert.equal(isLocalHostname('db.internal'), true);
  assert.equal(isLocalHostname('example.com'), false);

  const defWithLastChecked = automationDefinitionSchema.safeParse({
    id: 'auto-1',
    revisionId: 'rev-1',
    name: 'Monitor',
    prompt: 'Check status',
    projectRoot: '/workspace/demo',
    surface: 'code',
    enabled: true,
    state: 'ready',
    sessionMode: 'isolated',
    toolProfile: 'monitor_readonly',
    permissionMode: 'plan',
    missedRun: 'skip',
    overlap: 'skip',
    budget: { maxIter: 10, maxDurationMs: 60_000, maxTokens: 50_000 },
    triggers: [],
    quietHits: 1,
    firedHits: 2,
    stats: {
      quietHits: 1,
      zeroTokenQuietHits: 3,
      firedHits: 2,
      totalTokens: 500,
      lastCheckedAt: 1_766_220_000_000,
    },
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
  });
  assert.equal(defWithLastChecked.success, true);

  assert.equal(
    automationCreateChannel.input.safeParse({
      name: 'Budgeted Task',
      prompt: 'Check logs',
      projectRoot: '/workspace/demo',
      surface: 'code',
      budget: { maxIter: 5, maxDurationMs: 30_000, maxTokens: 8192 },
    }).success,
    true,
  );
  assert.equal(
    automationUpdateChannel.input.safeParse({
      id: 'auto-1',
      expectedRevisionId: 'rev-1',
      budget: null,
    }).success,
    true,
  );
  assert.equal(
    automationCreateChannel.input.safeParse({
      name: 'Invalid Budget',
      prompt: 'Check logs',
      projectRoot: '/workspace/demo',
      surface: 'code',
      budget: { maxIter: 0 },
    }).success,
    false,
  );
});
