// Schema tests for session.* channels.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  invokeChannels,
  pushChannels,
  INVOKE_CHANNEL_NAMES,
  PUSH_CHANNEL_NAMES,
  sessionCreateChannel,
  sessionSendChannel,
  sessionCancelChannel,
  sessionListChannel,
  sessionDeleteChannel,
  sessionHistoryChannel,
  sessionLocalNoticeAppendChannel,
  sessionLocalNoticeReplaceChannel,
  sessionForkChannel,
  sessionRewindChannel,
  sessionAgentsMdChannel,
  sessionAgentsMdSaveChannel,
  sessionSetAgentModeChannel,
  sessionSetReasoningModeChannel,
  sessionProductViewSchema,
} from '../src/index.js';

const historyEnvelope = { sessionId: 's_1', requestId: 'history-1' } as const;

test('all 5 session invoke channels are registered', () => {
  for (const name of [
    'session.create',
    'session.send',
    'session.cancel',
    'session.list',
    'session.delete',
  ]) {
    assert.ok(
      invokeChannels[name as keyof typeof invokeChannels],
      `${name} should be in invokeChannels`,
    );
    assert.ok(INVOKE_CHANNEL_NAMES.has(name), `${name} should be in INVOKE_CHANNEL_NAMES`);
  }
});

test('session.list output distinguishes persisted runtime identity from legacy fallback', () => {
  const base = {
    sessionId: 's_runtime-source',
    projectRoot: 'C:/repo',
    provider: 'openai',
    reasoningMode: 'auto',
    permissionMode: 'accept-edits',
    agentMode: 'ama',
    surface: 'partner',
    createdAt: 1,
    lastActivityAt: 1,
  };
  assert.equal(
    sessionListChannel.output.safeParse({
      sessions: [
        { ...base, runtimeMetadataSource: 'persisted' },
        { ...base, sessionId: 's_legacy', runtimeMetadataSource: 'current-default-fallback' },
      ],
    }).success,
    true,
  );
});

test('session.history output accepts restored sidecar verifier messages', () => {
  assert.equal(
    sessionHistoryChannel.output.safeParse({
      ...historyEnvelope,
      items: [
        { kind: 'user', content: 'q' },
        {
          kind: 'sidecar_message',
          message: {
            source: 'sidecar-verifier',
            verdict: 'revise',
            recipient: 'main-agent',
            delivery: 'synthetic-user-message',
            content: 'Please inspect the changed file.',
          },
        },
        { kind: 'assistant', text: 'Fixed.' },
      ],
    }).success,
    true,
  );
});

test('session.history reports SDK conversation confidence without exposing raw evidence bodies', () => {
  const parsed = sessionHistoryChannel.output.safeParse({
    ...historyEnvelope,
    items: [{ kind: 'user', content: 'kept candidate' }],
    conversation: {
      status: 'ambiguous',
      sourceRevision: 'sha256:abc',
      issues: [
        {
          code: 'compaction_predecessor_missing',
          occurrenceCount: 1,
          entryCount: 2,
        },
      ],
    },
  });
  assert.equal(parsed.success, true);
  assert.equal(
    sessionHistoryChannel.output.safeParse({
      ...historyEnvelope,
      items: [],
      conversation: {
        status: 'deduplicated',
        sourceRevision: 'sha256:abc',
        issues: [],
      },
    }).success,
    false,
  );
});

test('session.history keeps readable history when SDK rejects an invalid identity repair', () => {
  const result = sessionHistoryChannel.output.parse({
    ...historyEnvelope,
    items: [{ kind: 'user', content: 'unmerged query' }],
    conversation: {
      status: 'partial',
      sourceRevision: 'sha256:repair-source',
      issues: [{ code: 'identity_repair_invalid', occurrenceCount: 1, entryCount: 1 }],
    },
  });
  assert.deepEqual(result.items, [{ kind: 'user', content: 'unmerged query' }]);
  assert.equal(result.conversation?.status, 'partial');
  assert.equal(result.conversation?.issues[0]?.code, 'identity_repair_invalid');
});

test('session.history preserves the SDK partial result at an unprovable compaction boundary', () => {
  const result = sessionHistoryChannel.output.parse({
    ...historyEnvelope,
    items: [{ kind: 'user', content: 'verified recent query' }],
    conversation: {
      status: 'partial',
      sourceRevision: 'sha256:truncated-source',
      issues: [{ code: 'compaction_history_truncated', occurrenceCount: 1, entryCount: 1 }],
    },
  });
  assert.deepEqual(result.items, [{ kind: 'user', content: 'verified recent query' }]);
  assert.equal(result.conversation?.status, 'partial');
  assert.equal(result.conversation?.issues[0]?.code, 'compaction_history_truncated');
});

test('session image previews are bounded capability URLs in send acknowledgements and history', () => {
  const token = 'a'.repeat(32);
  const attachment = {
    id: 'image-1',
    kind: 'image' as const,
    mediaType: 'image/png' as const,
    bytes: 68,
    status: 'available' as const,
    thumbnailUrl: `app://space/session-attachment/${token}?variant=thumbnail`,
    previewUrl: `app://space/session-attachment/${token}?variant=original`,
  };
  assert.equal(
    sessionSendChannel.output.safeParse({
      accepted: true,
      attachments: [attachment],
    }).success,
    true,
  );
  assert.equal(
    sessionHistoryChannel.output.safeParse({
      ...historyEnvelope,
      items: [{ kind: 'user', content: 'inspect this', attachments: [attachment] }],
    }).success,
    true,
  );
  assert.equal(
    sessionHistoryChannel.output.safeParse({
      ...historyEnvelope,
      items: [
        {
          kind: 'user',
          content: 'unsafe',
          attachments: [
            {
              ...attachment,
              thumbnailUrl: 'file:///C:/Users/example/private.png',
            },
          ],
        },
      ],
    }).success,
    false,
  );
});

test('session history preserves explicit missing image tiles without exposing a path', () => {
  assert.equal(
    sessionHistoryChannel.output.safeParse({
      ...historyEnvelope,
      items: [
        {
          kind: 'user',
          content: '',
          attachments: [
            {
              id: 'image-missing',
              kind: 'image',
              status: 'missing',
            },
          ],
        },
      ],
    }).success,
    true,
  );
});

test('session.history carries bounded canonical user-boundary identity', () => {
  const parsed = sessionHistoryChannel.output.safeParse({
    ...historyEnvelope,
    items: [
      {
        kind: 'user',
        content: 'q',
        entryId: 'entry_compacted_clone',
        auditEntryIds: ['entry_original', 'entry_compacted_clone'],
        turnId: 'turn_1',
        turnUserOrdinal: 1,
        historyTurnIndex: 42,
        historyBoundary: {
          boundaryId: 'entry_42_tail',
          sourceRevision: 'sha256:source',
        },
      },
    ],
  });
  assert.equal(parsed.success, true);
  assert.deepEqual(
    parsed.success && parsed.data.items[0]?.kind === 'user'
      ? parsed.data.items[0].auditEntryIds
      : undefined,
    ['entry_original', 'entry_compacted_clone'],
  );
  assert.equal(
    sessionHistoryChannel.output.safeParse({
      ...historyEnvelope,
      items: [
        {
          kind: 'user',
          content: 'q',
          turnId: '',
          turnUserOrdinal: -1,
          historyTurnIndex: -1,
        },
      ],
    }).success,
    false,
  );
  assert.equal(
    sessionHistoryChannel.output.safeParse({
      ...historyEnvelope,
      items: [{ kind: 'user', content: 'q', auditEntryIds: [''] }],
    }).success,
    false,
  );
});

test('session.history carries opaque Host cursors and explicit resync outcomes', () => {
  assert.equal(
    sessionHistoryChannel.input.safeParse({
      sessionId: 's_1',
      requestId: 'history-1',
      cursor: 'opaque-cursor',
    }).success,
    true,
  );
  assert.equal(
    sessionHistoryChannel.input.safeParse({
      sessionId: 's_1',
      requestId: 'history-1',
      around: { itemId: 'item-1' },
    }).success,
    true,
  );
  assert.equal(
    sessionHistoryChannel.output.safeParse({
      ...historyEnvelope,
      items: [],
      page: {
        outcome: 'ready',
        nextCursor: 'older',
        newerCursor: 'newer',
        locatedItemId: 'item-1',
      },
    }).success,
    true,
  );
  assert.equal(
    sessionHistoryChannel.output.safeParse({
      ...historyEnvelope,
      items: [],
      page: { outcome: 'ready' },
    }).success,
    true,
  );
  assert.equal(
    sessionHistoryChannel.output.safeParse({
      ...historyEnvelope,
      items: [],
      page: { outcome: 'data_changed' },
    }).success,
    true,
  );
});

test('session.history can ask the renderer to wait for the bounded Runtime reader', () => {
  assert.deepEqual(
    sessionHistoryChannel.output.parse({
      ...historyEnvelope,
      items: [],
      page: { outcome: 'runtime_unavailable' },
    }),
    {
      ...historyEnvelope,
      items: [],
      page: { outcome: 'runtime_unavailable' },
    },
  );
});

test('session.history output accepts restored local slash notices', () => {
  assert.equal(
    sessionHistoryChannel.output.safeParse({
      ...historyEnvelope,
      items: [
        {
          kind: 'local_notice',
          id: 'ln_s_1_1',
          content: '/repointel status',
          sentAt: 1710000000000,
          variant: 'echo',
        },
        {
          kind: 'local_notice',
          id: 'ln_s_1_2',
          content: '[repointel] status: ok',
          sentAt: 1710000000001,
          variant: 'output',
        },
      ],
    }).success,
    true,
  );
});

test('session.history carries persisted compaction token statistics', () => {
  const parsed = sessionHistoryChannel.output.safeParse({
    ...historyEnvelope,
    items: [
      {
        kind: 'lineage_notice',
        noticeKind: 'compaction',
        text: 'summary',
        entryId: 'entry_compaction',
        parentId: null,
        logicalId: 'logical_compaction',
        sourceEntryId: 'entry_source',
        authoritativeEntryId: 'entry_exact',
        canonicalIndex: 146,
        turnId: 'turn_1',
        sentAt: 1710000000000,
        tokensBefore: 322_973,
        tokensAfter: 222_460,
      },
    ],
  });

  assert.equal(parsed.success, true);
});

test('session.history exposes bounded explicit history and turn truncation markers', () => {
  assert.equal(
    sessionHistoryChannel.output.safeParse({
      ...historyEnvelope,
      items: [
        { kind: 'history_truncation', scope: 'history', omittedItems: 123 },
        { kind: 'history_truncation', scope: 'turn', omittedItems: 45 },
      ],
    }).success,
    true,
  );
  assert.equal(
    sessionHistoryChannel.output.safeParse({
      ...historyEnvelope,
      items: [{ kind: 'history_truncation', scope: 'history', omittedItems: 0 }],
    }).success,
    false,
  );
});

test('session local notice persistence channels are registered and bounded', () => {
  for (const name of ['session.localNotice.append', 'session.localNotice.replace'] as const) {
    assert.ok(invokeChannels[name]);
    assert.ok(INVOKE_CHANNEL_NAMES.has(name));
  }

  assert.equal(
    sessionLocalNoticeAppendChannel.input.safeParse({
      sessionId: 's_1',
      notice: { id: 'ln_1', content: '/status', sentAt: 1, variant: 'echo' },
    }).success,
    true,
  );
  assert.equal(
    sessionLocalNoticeReplaceChannel.input.safeParse({
      sessionId: 's_1',
      notices: [{ id: 'ln_2', content: '[status] ok', sentAt: 2, variant: 'output' }],
    }).success,
    true,
  );
  assert.equal(
    sessionLocalNoticeAppendChannel.input.safeParse({
      sessionId: 's_1',
      notice: { id: 'ln_bad', content: '/status', sentAt: 1, variant: 'user' },
    }).success,
    false,
  );
});

test('session.create input: requires projectRoot and provider', () => {
  assert.equal(
    sessionCreateChannel.input.safeParse({ projectRoot: '/r', provider: 'mock' }).success,
    true,
  );
  assert.equal(sessionCreateChannel.input.safeParse({ provider: 'mock' }).success, false);
  assert.equal(sessionCreateChannel.input.safeParse({ projectRoot: '/r' }).success, false);
  assert.equal(
    sessionCreateChannel.input.safeParse({ projectRoot: '', provider: 'mock' }).success,
    false,
  );
});

test('session.create input: rejects unsafe reasoning effort tokens', () => {
  const result = sessionCreateChannel.input.safeParse({
    projectRoot: '/r',
    provider: 'mock',
    reasoningMode: '../unsafe',
  });
  assert.equal(result.success, false);
});

test('reasoning settings accept SDK-declared efforts and legacy Space aliases', () => {
  for (const mode of [
    'off',
    'auto',
    'minimal',
    'low',
    'medium',
    'high',
    'xhigh',
    'max',
    'quick',
    'balanced',
    'deep',
  ]) {
    assert.equal(
      sessionSetReasoningModeChannel.input.safeParse({ sessionId: 's_1', mode }).success,
      true,
      `should accept ${mode}`,
    );
  }
  assert.equal(
    sessionSetReasoningModeChannel.input.safeParse({ sessionId: 's_1', mode: 'ultra' }).success,
    true,
  );
  assert.equal(
    sessionSetReasoningModeChannel.input.safeParse({ sessionId: 's_1', mode: '../unsafe' }).success,
    false,
  );
});

test('agentMode enum accepts canonical AMA and SA only', () => {
  for (const agentMode of ['ama', 'sa'] as const) {
    assert.equal(
      sessionCreateChannel.input.safeParse({ projectRoot: '/r', provider: 'mock', agentMode })
        .success,
      true,
      `session.create should accept ${agentMode}`,
    );
    assert.equal(
      sessionSetAgentModeChannel.input.safeParse({ sessionId: 's_1', agentMode }).success,
      true,
      `session.setAgentMode should accept ${agentMode}`,
    );
  }
  assert.equal(
    sessionSetAgentModeChannel.input.safeParse({ sessionId: 's_1', agentMode: 'amaw' }).success,
    false,
  );
  assert.equal(
    sessionSetAgentModeChannel.input.safeParse({ sessionId: 's_1', agentMode: 'ama-workflow' })
      .success,
    false,
  );
});

test('session.create output includes resolved runtime settings', () => {
  const output = {
    sessionId: 's_1',
    createdAt: 0,
    reasoningMode: 'quick',
    permissionMode: 'auto',
    agentMode: 'sa',
  };
  assert.equal(sessionCreateChannel.output.safeParse(output).success, true);
  assert.equal(
    sessionCreateChannel.output.safeParse({ sessionId: 's_1', createdAt: 0 }).success,
    false,
  );
  assert.equal(sessionCreateChannel.output.safeParse({ sessionId: 's_1' }).success, false);
  assert.equal(sessionCreateChannel.output.safeParse({ ...output, createdAt: -1 }).success, false);
});

test('session.send distinguishes accepted acknowledgements from factual Runtime rejections', () => {
  assert.equal(sessionSendChannel.output.safeParse({ accepted: true }).success, true);
  assert.equal(
    sessionSendChannel.output.safeParse({
      accepted: true,
      queued: false,
      runId: 'run-admitted',
    }).success,
    true,
  );
  assert.equal(
    sessionSendChannel.output.safeParse({
      accepted: false,
      reason: 'stale_run',
      queueMode: 'interrupt',
    }).success,
    true,
  );
  assert.equal(
    sessionSendChannel.output.safeParse({
      accepted: false,
      reason: 'session_data_changed',
      queueMode: 'after-turn',
    }).success,
    true,
  );
  assert.equal(
    sessionSendChannel.output.safeParse({
      accepted: false,
      reason: 'session_history_unavailable',
      queueMode: 'interrupt',
    }).success,
    true,
  );
  assert.equal(
    sessionSendChannel.output.safeParse({
      accepted: false,
      reason: 'unknown_rejection',
      queueMode: 'interrupt',
    }).success,
    false,
  );
  assert.equal(sessionSendChannel.output.safeParse({ accepted: false }).success, false);
});
test('session.send queueMode defaults to interrupt and accepts after-turn', () => {
  const defaultResult = sessionSendChannel.input.safeParse({ sessionId: 's_1', prompt: 'hello' });
  assert.equal(defaultResult.success, true);
  if (defaultResult.success) {
    assert.equal(defaultResult.data.queueMode, 'interrupt');
  }

  const afterTurnResult = sessionSendChannel.input.safeParse({
    sessionId: 's_1',
    prompt: 'hello',
    queueMode: 'after-turn',
    operationId: 'space-send-operation-1',
  });
  assert.equal(afterTurnResult.success, true);
  if (afterTurnResult.success) {
    assert.equal(afterTurnResult.data.operationId, 'space-send-operation-1');
  }

  assert.equal(
    sessionSendChannel.input.safeParse({ sessionId: 's_1', prompt: 'hello', queueMode: 'later' })
      .success,
    false,
  );
});

test('session.send accepts expected project and surface guard fields', () => {
  const result = sessionSendChannel.input.safeParse({
    sessionId: 's_1',
    prompt: 'hello',
    expectedProjectRoot: '/workspace/project-a',
    expectedSurface: 'code',
  });
  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.data.expectedProjectRoot, '/workspace/project-a');
    assert.equal(result.data.expectedSurface, 'code');
  }

  assert.equal(
    sessionSendChannel.input.safeParse({
      sessionId: 's_1',
      prompt: 'hello',
      expectedProjectRoot: '',
    }).success,
    false,
  );
  assert.equal(
    sessionSendChannel.input.safeParse({
      sessionId: 's_1',
      prompt: 'hello',
      expectedSurface: 'docs',
    }).success,
    false,
  );
});

test('session.send accepts bounded Partner prompt overlay without changing prompt shape', () => {
  const result = sessionSendChannel.input.safeParse({
    sessionId: 's_1',
    prompt: 'write a report',
    expectedSurface: 'partner',
    partnerPromptOverlay: 'Partner workbench mode: document-processing',
  });

  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.data.prompt, 'write a report');
    assert.match(result.data.partnerPromptOverlay ?? '', /document-processing/);
  }

  assert.equal(
    sessionSendChannel.input.safeParse({
      sessionId: 's_1',
      prompt: 'write a report',
      partnerPromptOverlay: 'x'.repeat(131_073),
    }).success,
    false,
  );
});

test('session.send queued output may include queueMode', () => {
  assert.equal(
    sessionSendChannel.output.safeParse({
      accepted: true,
      queued: true,
      queueId: 'space-after-turn-1',
      queueMode: 'after-turn',
    }).success,
    true,
  );
  assert.equal(
    sessionSendChannel.output.safeParse({
      accepted: true,
      queued: true,
      queueId: 'q1',
      queueMode: 'later',
    }).success,
    false,
  );
});

test('session.send image artifacts accept KodaX 0.7.56 source values', () => {
  for (const source of ['user-inline', 'clipboard', 'drag-drop', 'file-picker'] as const) {
    const result = sessionSendChannel.input.safeParse({
      sessionId: 's_1',
      prompt: 'describe this',
      artifacts: [
        {
          kind: 'image',
          path: '/tmp/kodax-space/clipboard/s_1/a.png',
          mediaType: 'image/png',
          source,
        },
      ],
    });
    assert.equal(result.success, true, `source=${source}`);
  }
});

test('session.send image artifact source defaults to user-inline for legacy callers', () => {
  const result = sessionSendChannel.input.safeParse({
    sessionId: 's_1',
    prompt: 'describe this',
    artifacts: [
      { kind: 'image', path: '/tmp/kodax-space/clipboard/s_1/a.png', mediaType: 'image/png' },
    ],
  });
  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.data.artifacts?.[0]?.source, 'user-inline');
  }
});

test('session.send image artifacts reject unknown source values', () => {
  const result = sessionSendChannel.input.safeParse({
    sessionId: 's_1',
    prompt: 'describe this',
    artifacts: [
      {
        kind: 'image',
        path: '/tmp/kodax-space/clipboard/s_1/a.png',
        mediaType: 'image/png',
        source: 'url',
      },
    ],
  });
  assert.equal(result.success, false);
});

test('session.send accepts bounded native attachment paths for model-only context', () => {
  const result = sessionSendChannel.input.safeParse({
    sessionId: 's_1',
    prompt: 'inspect the attached files',
    attachmentPaths: [
      { kind: 'file', path: 'D:\\notes\\KodaX Fabric\\design.md' },
      { kind: 'directory', path: '/Users/alice/Project Notes' },
    ],
  });
  assert.equal(result.success, true);

  assert.equal(
    sessionSendChannel.input.safeParse({
      sessionId: 's_1',
      prompt: 'too many attachments',
      attachmentPaths: Array.from({ length: 33 }, (_, index) => ({
        kind: 'file',
        path: `/tmp/file-${index}`,
      })),
    }).success,
    false,
  );
});

test('session.cancel preserves authoritative Runtime Stop receipts without claiming unknown outcomes', () => {
  assert.equal(
    sessionCancelChannel.input.safeParse({ sessionId: 's_1', runId: 'run_visible' }).success,
    true,
  );
  assert.equal(
    sessionCancelChannel.input.safeParse({ sessionId: 's_1', runId: '' }).success,
    false,
  );
  assert.equal(sessionCancelChannel.output.safeParse({ cancelled: true }).success, true);
  assert.equal(sessionCancelChannel.output.safeParse({ cancelled: false }).success, true);
  assert.equal(
    sessionCancelChannel.output.safeParse({
      cancelled: false,
      stop: {
        runId: 'run_1',
        sessionId: 's_1',
        accepted: true,
        state: 'unknown',
        outcome: 'unknown',
        phase: 'unknown',
        revision: 3,
      },
    }).success,
    true,
  );
  assert.equal(
    sessionCancelChannel.output.safeParse({
      cancelled: true,
      stop: {
        runId: 'run_1',
        sessionId: 's_1',
        accepted: false,
        state: 'confirmed',
        outcome: 'cancelled',
        phase: 'cancelled',
        revision: 4,
      },
    }).success,
    true,
  );
  assert.equal(
    sessionCancelChannel.output.safeParse({
      cancelled: true,
      stop: {
        runId: 'run_1',
        sessionId: 's_1',
        accepted: true,
        state: 'unknown',
        outcome: 'cancelled',
        phase: 'cancelling',
        revision: -1,
      },
    }).success,
    false,
  );
});

test('session.delete has an ok-style boolean', () => {
  assert.equal(sessionDeleteChannel.output.safeParse({ deleted: true }).success, true);
  assert.equal(
    sessionDeleteChannel.output.safeParse({ deleted: false, reason: 'session_running' }).success,
    true,
  );
  assert.equal(
    sessionDeleteChannel.output.safeParse({ deleted: false, reason: 'unknown' }).success,
    false,
  );
});

test('session.list input is void; output requires sessions array', () => {
  assert.equal(sessionListChannel.input.safeParse(undefined).success, true);
  assert.equal(sessionListChannel.output.safeParse({ sessions: [] }).success, true);
});

// --- FEATURE_008 new event variants ---

// --- review F008 C2-sec: providerId format guard ---

test('session.create input accepts mock / builtin / custom provider tokens', () => {
  const valid = [
    'mock',
    'anthropic',
    'zhipu-coding',
    'custom_0123456789abcdef',
    'MyProvider',
    'my_provider',
    'provider.1',
    'provider:1',
  ];
  for (const p of valid) {
    const r = sessionCreateChannel.input.safeParse({
      projectRoot: '/root',
      provider: p,
    });
    assert.equal(r.success, true, `should accept ${p}`);
  }
});

test('session.create input rejects malformed providerId', () => {
  const invalid = [
    '../../etc/passwd',
    '<script>alert(1)</script>',
    'has space',
    '-leading-dash',
    'provider/name',
  ];
  for (const p of invalid) {
    const r = sessionCreateChannel.input.safeParse({
      projectRoot: '/root',
      provider: p,
    });
    assert.equal(r.success, false, `should reject ${p}`);
  }
});

// ---- Size caps (review fix) ----

test('session.send rejects prompt over 1 MB (DoS guard)', () => {
  const tooBig = 'x'.repeat(1_048_577);
  const result = sessionSendChannel.input.safeParse({ sessionId: 's_1', prompt: tooBig });
  assert.equal(result.success, false);
  // 1 MB 整 exactly 边界仍接受
  const atLimit = 'x'.repeat(1_048_576);
  assert.equal(
    sessionSendChannel.input.safeParse({ sessionId: 's_1', prompt: atLimit }).success,
    true,
  );
});

// ---- KodaX 0.7.96 canonical permission profiles ----

test('permissionMode enum accepts the four canonical profiles', () => {
  for (const mode of ['plan', 'accept-edits', 'auto', 'full-access'] as const) {
    const result = sessionCreateChannel.input.safeParse({
      projectRoot: '/tmp/proj',
      provider: 'mock',
      permissionMode: mode,
    });
    assert.equal(result.success, true, `should accept ${mode}`);
  }
});

test('permissionMode enum rejects legacy values: ask-permissions / bypass-permissions / plan-mode', () => {
  for (const mode of ['ask-permissions', 'bypass-permissions', 'plan-mode']) {
    const result = sessionCreateChannel.input.safeParse({
      projectRoot: '/tmp/proj',
      provider: 'mock',
      permissionMode: mode,
    });
    assert.equal(result.success, false, `should reject legacy ${mode}`);
  }
});

// ---- FEATURE_033 fork + rewind channels ----

test('session.fork + session.rewind channels are registered', () => {
  assert.ok(invokeChannels['session.fork']);
  assert.ok(invokeChannels['session.rewind']);
  assert.ok(INVOKE_CHANNEL_NAMES.has('session.fork'));
  assert.ok(INVOKE_CHANNEL_NAMES.has('session.rewind'));
});

test('session.recover is registered and takes only the source sessionId', () => {
  assert.ok(INVOKE_CHANNEL_NAMES.has('session.recover'));
  const channel = invokeChannels['session.recover'];
  assert.equal(channel.input.safeParse({ sessionId: 's_1' }).success, true);
  assert.equal(channel.input.safeParse({ sessionId: '' }).success, false);
  assert.equal(
    channel.output.safeParse({ newSessionId: 's_2', createdAt: 1, title: 'Recovered' }).success,
    true,
  );
});

test('session.outputFiles.list and .changed are registered with the Results file contract', () => {
  assert.ok(INVOKE_CHANNEL_NAMES.has('session.outputFiles.list'));
  const list = invokeChannels['session.outputFiles.list'];
  assert.equal(list.input.safeParse({ sessionId: 's_1' }).success, true);
  assert.equal(list.input.safeParse({ sessionId: '' }).success, false);

  const file = { path: '/p/out.pptx', relPath: 'out.pptx', change: 'modified', changedAt: 1 };
  assert.equal(
    list.output.safeParse({
      files: [file, { ...file, change: 'created', runId: 'r_1' }],
      incomplete: false,
    }).success,
    true,
  );
  // A deleted file has nothing to preview or open, so the change enum refuses it.
  assert.equal(
    list.output.safeParse({ files: [{ ...file, change: 'deleted' }], incomplete: false }).success,
    false,
  );
  assert.equal(list.output.safeParse({ files: [file] }).success, false);

  assert.ok(pushChannels['session.outputFiles.changed']);
  assert.ok(PUSH_CHANNEL_NAMES.has('session.outputFiles.changed'));
  const changed = pushChannels['session.outputFiles.changed'].payload;
  assert.equal(changed.safeParse({ sessionId: 's_1' }).success, true);
  assert.equal(changed.safeParse({ sessionId: '' }).success, false);
});

test('session.fork input requires sessionId + non-negative forkPointTurnIdx', () => {
  assert.equal(
    sessionForkChannel.input.safeParse({ sessionId: 's_1', forkPointTurnIdx: 0 }).success,
    true,
  );
  assert.equal(
    sessionForkChannel.input.safeParse({ sessionId: 's_1', forkPointTurnIdx: 5 }).success,
    true,
  );
  assert.equal(
    sessionForkChannel.input.safeParse({ sessionId: 's_1', forkPointTurnIdx: -1 }).success,
    false,
  );
  assert.equal(
    sessionForkChannel.input.safeParse({ sessionId: '', forkPointTurnIdx: 0 }).success,
    false,
  );
  assert.equal(sessionForkChannel.input.safeParse({ sessionId: 's_1' }).success, false);
  assert.equal(
    sessionForkChannel.input.safeParse({
      sessionId: 's_1',
      forkPointTurnIdx: 0,
      historyBoundary: { boundaryId: 'entry_tail', sourceRevision: 'source-revision' },
    }).success,
    true,
  );
  // Absolute selectors share the same bound as historyTurnIndex.
  assert.equal(
    sessionForkChannel.input.safeParse({ sessionId: 's_1', forkPointTurnIdx: 10_001 }).success,
    true,
  );
  assert.equal(
    sessionForkChannel.input.safeParse({ sessionId: 's_1', forkPointTurnIdx: 10_000_001 }).success,
    false,
  );
});

test('session.fork output is { newSessionId, createdAt }', () => {
  assert.equal(
    sessionForkChannel.output.safeParse({ newSessionId: 's_2', createdAt: 0 }).success,
    true,
  );
  assert.equal(sessionForkChannel.output.safeParse({ newSessionId: 's_2' }).success, false);
  assert.equal(
    sessionForkChannel.output.safeParse({ newSessionId: '', createdAt: 0 }).success,
    false,
  );
});

test('session.rewind input requires sessionId + non-negative rewindPastTurnIdx', () => {
  assert.equal(
    sessionRewindChannel.input.safeParse({ sessionId: 's_1', rewindPastTurnIdx: 0 }).success,
    true,
  );
  assert.equal(
    sessionRewindChannel.input.safeParse({ sessionId: 's_1', rewindPastTurnIdx: -1 }).success,
    false,
  );
  assert.equal(
    sessionRewindChannel.input.safeParse({
      sessionId: 's_1',
      rewindPastTurnIdx: 0,
      historyBoundary: { boundaryId: 'entry_tail', sourceRevision: 'source-revision' },
      localNoticeCutoffSentAt: 1_234,
    }).success,
    true,
  );
  assert.equal(
    sessionRewindChannel.input.safeParse({
      sessionId: 's_1',
      rewindPastTurnIdx: 0,
      localNoticeCutoffSentAt: -1,
    }).success,
    false,
  );
  assert.equal(
    sessionRewindChannel.input.safeParse({
      sessionId: 's_1',
      rewindPastTurnIdx: 0,
      localNoticeCutoffSentAt: 1.5,
    }).success,
    false,
  );
  assert.equal(
    sessionRewindChannel.input.safeParse({ sessionId: 's_1', rewindPastTurnIdx: 10_001 }).success,
    true,
  );
  assert.equal(
    sessionRewindChannel.input.safeParse({
      sessionId: 's_1',
      rewindPastTurnIdx: 10_000_001,
    }).success,
    false,
  );
});

test('session.rewind output reason enum is exhaustive', () => {
  assert.equal(sessionRewindChannel.output.safeParse({ ok: true }).success, true);
  assert.equal(
    sessionRewindChannel.output.safeParse({ ok: false, reason: 'session_not_found' }).success,
    true,
  );
  assert.equal(
    sessionRewindChannel.output.safeParse({ ok: false, reason: 'invalid_index' }).success,
    true,
  );
  assert.equal(
    sessionRewindChannel.output.safeParse({ ok: false, reason: 'session_busy' }).success,
    true,
  );
  assert.equal(
    sessionRewindChannel.output.safeParse({ ok: false, reason: 'rate_limited' }).success,
    false,
  );
});

// ---- FEATURE_034 agents-md channel ----

test('session.agentsMd channel is registered', () => {
  assert.ok(invokeChannels['session.agentsMd']);
  assert.ok(INVOKE_CHANNEL_NAMES.has('session.agentsMd'));
});

test('session.agentsMd input requires sessionId', () => {
  assert.equal(sessionAgentsMdChannel.input.safeParse({ sessionId: 's_1' }).success, true);
  assert.equal(sessionAgentsMdChannel.input.safeParse({ sessionId: '' }).success, false);
  assert.equal(sessionAgentsMdChannel.input.safeParse({}).success, false);
});

test('session.agentsMd output accepts global + project scopes', () => {
  const out = {
    files: [
      { path: '/home/u/.kodax/AGENTS.md', content: '# global', scope: 'global' as const },
      { path: '/proj/.kodax/AGENTS.md', content: '# project', scope: 'project' as const },
    ],
    targets: {
      global: '/home/u/.kodax/AGENTS.md',
      project: '/proj/AGENTS.md',
      projectKodax: '/proj/.kodax/AGENTS.md',
    },
  };
  assert.equal(sessionAgentsMdChannel.output.safeParse(out).success, true);
  assert.equal(
    sessionAgentsMdChannel.output.safeParse({ files: out.files }).success,
    false,
    'create targets are required so the renderer never infers paths from scope',
  );
});

test('session.agentsMd.save saves an exact path instead of a scope', () => {
  assert.equal(
    sessionAgentsMdSaveChannel.input.safeParse({
      sessionId: 's_1',
      path: '/proj/.kodax/AGENTS.md',
      content: '# x',
    }).success,
    true,
  );
  assert.equal(
    sessionAgentsMdSaveChannel.input.safeParse({ sessionId: 's_1', scope: 'project', content: '' })
      .success,
    false,
  );
});

test('session.agentsMd output rejects unknown scope', () => {
  const out = {
    files: [{ path: '/x/AGENTS.md', content: '', scope: 'workspace' }],
    targets: {
      global: '/g/AGENTS.md',
      project: '/x/AGENTS.md',
      projectKodax: '/x/.kodax/AGENTS.md',
    },
  };
  assert.equal(sessionAgentsMdChannel.output.safeParse(out).success, false);
});

test('session.agentsMd output enforces array cap (DoS guard)', () => {
  const files = Array.from({ length: 513 }, (_, i) => ({
    path: `/p${i}/AGENTS.md`,
    content: '',
    scope: 'project' as const,
  }));
  const targets = {
    global: '/g/AGENTS.md',
    project: '/p0/AGENTS.md',
    projectKodax: '/p0/.kodax/AGENTS.md',
  };
  assert.equal(
    sessionAgentsMdChannel.output.safeParse({ files: files.slice(0, 512), targets }).success,
    true,
  );
  assert.equal(sessionAgentsMdChannel.output.safeParse({ files, targets }).success, false);
});

test('sessionProductViewSchema activity.providerRetry strips additive fields and rejects non-finite timings', () => {
  const withAdditive = sessionProductViewSchema.safeParse({
    sessionId: 's_1',
    runtimeId: 'rt_1',
    epoch: 'ep_1',
    revision: 1,
    activity: {
      runId: 'run_1',
      retryAt: 1_700_000_001_000,
      providerRetry: {
        attempt: 1,
        maxAttempts: 4,
        delayMs: 1_000,
        errorClass: 'rate_limit',
        httpStatus: 429,
        retryAfterMs: 1_000,
        futureDiagnosticField: 'ignored-forward-compat',
      },
    },
    items: [],
  });
  assert.equal(withAdditive.success, true);
  assert.deepEqual(withAdditive.data.activity?.providerRetry, {
    attempt: 1,
    maxAttempts: 4,
    delayMs: 1_000,
    errorClass: 'rate_limit',
    httpStatus: 429,
    retryAfterMs: 1_000,
  });

  const nonFiniteDelay = sessionProductViewSchema.safeParse({
    sessionId: 's_1',
    runtimeId: 'rt_1',
    epoch: 'ep_1',
    revision: 1,
    activity: {
      runId: 'run_1',
      providerRetry: {
        attempt: 1,
        maxAttempts: 3,
        delayMs: Number.POSITIVE_INFINITY,
        errorClass: 'network',
      },
    },
    items: [],
  });
  assert.equal(nonFiniteDelay.success, false);

  const nonFiniteRetryAfter = sessionProductViewSchema.safeParse({
    sessionId: 's_1',
    runtimeId: 'rt_1',
    epoch: 'ep_1',
    revision: 1,
    activity: {
      runId: 'run_1',
      providerRetry: {
        attempt: 1,
        maxAttempts: 3,
        delayMs: 500,
        errorClass: 'rate_limit',
        retryAfterMs: Number.POSITIVE_INFINITY,
      },
    },
    items: [],
  });
  assert.equal(nonFiniteRetryAfter.success, false);
});
