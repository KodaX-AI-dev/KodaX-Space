import assert from 'node:assert/strict';
import test from 'node:test';
import { projectProductConversation } from './productConversation.js';

test('ordinary SDK information is neutral while failures and local workflow warnings keep their meaning', () => {
  const { messages } = projectProductConversation(
    [
      { id: 'report', type: 'info', text: '<agent-completed>report</agent-completed>' },
      { id: 'failure', type: 'error', text: 'Provider authentication failed.' },
    ],
    [],
    [],
    [],
    { workflow: [{ id: 'paused', content: 'Workflow paused', sentAt: 1 }] },
  );
  assert.deepEqual(
    messages.map((message) => [message.id, message.kind === 'system_notice' && message.variant]),
    [
      ['report', 'info'],
      ['failure', 'error'],
      ['paused', 'workflow'],
    ],
  );
  assert.equal(
    messages[0]?.kind === 'system_notice' && messages[0].text,
    '<agent-completed>report</agent-completed>',
  );
});

test('the accepted SDK input replaces its optimistic bubble despite different attachment text', () => {
  const projected = projectProductConversation(
    [
      { id: 'sdk-user', type: 'user', inputId: 'input', text: 'prompt\nattachment paths' },
      {
        id: 'sdk-answer',
        type: 'assistant',
        outputId: 'output',
        outputState: 'committed',
        text: 'answer',
      },
    ],
    [{ id: 'optimistic', operationId: 'input', content: 'prompt', sentAt: 1 }],
  );
  // One bubble with the SDK text; it keeps the local id so the sent query's row is not remounted.
  assert.deepEqual(
    projected.messages.map((message) => [
      message.id,
      'sourceItemId' in message ? message.sourceItemId : undefined,
      'content' in message ? message.content : undefined,
    ]),
    [
      ['optimistic', 'sdk-user', 'prompt\nattachment paths'],
      ['sdk-answer', undefined, undefined],
    ],
  );
  assert.equal(projected.userMessages[0]?.id, 'sdk-user');
});

test('SDK block and tool execution identities remain distinct without a reconstructed turn', () => {
  const projected = projectProductConversation([
    { id: 'thinking', type: 'thinking', text: 'why', outputId: 'output' },
    { id: 'text', type: 'assistant', text: 'answer', outputId: 'output' },
    {
      id: 'execution-1',
      type: 'tool',
      text: 'first',
      tool: { callId: 'same-call', name: 'read', status: 'success' },
    },
    {
      id: 'execution-2',
      type: 'tool',
      text: 'second',
      tool: { callId: 'same-call', name: 'read', status: 'success' },
    },
  ]);
  assert.deepEqual(
    projected.messages.map((message) => message.id),
    ['thinking', 'text', 'execution-1', 'execution-2'],
  );
});

test('actions retain the SDK history boundary of the selected final output without merging text planes', () => {
  const projected = projectProductConversation(
    [
      { id: 'view-user', type: 'user', inputId: 'input', text: 'prompt' },
      { id: 'view-answer', type: 'assistant', outputId: 'output', text: 'answer' },
    ],
    [],
    [],
    [
      {
        id: 'history-user',
        type: 'user',
        inputId: 'input',
        text: 'prompt',
        historyBoundary: { entryId: 'user-entry', sourceRevision: 'source' },
      },
      {
        id: 'history-answer',
        type: 'assistant',
        outputId: 'output',
        text: 'answer',
        historyBoundary: { entryId: 'answer-entry', sourceRevision: 'source' },
      },
    ],
  );
  assert.deepEqual(projected.userMessages[0]?.historyBoundary, {
    boundaryId: 'answer-entry',
    sourceRevision: 'source',
  });
  assert.deepEqual(
    projected.messages.map((message) => message.id),
    ['view-user', 'view-answer'],
  );
});

test('an accepted input outside the bounded SDK window cannot reappear as an optimistic bubble', () => {
  const projected = projectProductConversation(
    [{ id: 'new', type: 'user', inputId: 'new-input', text: 'new' }],
    [
      {
        id: 'old-local',
        operationId: 'old-input',
        content: 'old',
        sentAt: 1,
        sendAdmissionSettled: true,
        productInputObserved: true,
      },
    ],
  );
  assert.deepEqual(
    projected.messages.map((message) => message.id),
    ['new'],
  );
});

test('Host tool images remain attached to their exact displayed execution', () => {
  const attachments = [
    {
      id: 'image',
      kind: 'image' as const,
      status: 'available' as const,
      mediaType: 'image/png' as const,
      previewUrl:
        'app://space/session-attachment/abcdefghijklmnopqrstuvwxyz012345?variant=original',
      thumbnailUrl:
        'app://space/session-attachment/abcdefghijklmnopqrstuvwxyz012345?variant=thumbnail',
    },
  ];
  const projected = projectProductConversation([
    {
      id: 'tool',
      type: 'tool',
      text: 'result',
      tool: { callId: 'call', name: 'read', status: 'success' },
      imageAttachments: attachments,
    },
  ]);
  assert.equal(projected.messages[0]?.kind, 'tool_call');
  assert.deepEqual(
    projected.messages[0]?.kind === 'tool_call' && projected.messages[0].attachments,
    attachments,
  );
});

test('SDK tool timing reaches the displayed execution only when the SDK reported it', () => {
  const projected = projectProductConversation([
    {
      id: 'timed',
      type: 'tool',
      text: 'ok',
      tool: { callId: 'a', name: 'bash', status: 'success', startedAt: 1_000, endedAt: 2_500 },
    },
    {
      id: 'untimed',
      type: 'tool',
      text: '',
      tool: { callId: 'b', name: 'read', status: 'running' },
    },
  ]);
  const [timed, untimed] = projected.messages;
  assert.deepEqual(timed?.kind === 'tool_call' && [timed.startedAt, timed.endedAt], [1_000, 2_500]);
  assert.equal(untimed?.kind === 'tool_call' && 'startedAt' in untimed, false);
  assert.equal(untimed?.kind === 'tool_call' && 'endedAt' in untimed, false);
});

test('an SDK tool error marks the displayed execution as failed', () => {
  const projected = projectProductConversation([
    {
      id: 'bad',
      type: 'tool',
      text: 'exit 1',
      tool: { callId: 'a', name: 'bash', status: 'error' },
    },
    { id: 'ok', type: 'tool', text: 'ok', tool: { callId: 'b', name: 'bash', status: 'success' } },
  ]);
  const [bad, ok] = projected.messages;
  assert.deepEqual(bad?.kind === 'tool_call' && [bad.status, bad.failed], ['done', true]);
  assert.equal(ok?.kind === 'tool_call' && 'failed' in ok, false);
});

test('Space command and workflow notices remain visible without changing SDK output order', () => {
  const projected = projectProductConversation(
    [
      { id: 'user-1', type: 'user', text: 'first', timestamp: 1 },
      { id: 'answer-1', type: 'assistant', text: 'answer', timestamp: 2 },
      { id: 'user-2', type: 'user', text: 'second', timestamp: 5 },
    ],
    [],
    [],
    [],
    {
      local: [{ id: 'command', content: '/status', sentAt: 3, variant: 'echo' }],
      workflow: [{ id: 'workflow', content: 'Workflow paused', sentAt: 4 }],
    },
  );
  assert.deepEqual(
    projected.messages.map((message) => message.id),
    ['user-1', 'answer-1', 'command', 'workflow', 'user-2'],
  );
});

test('a cut-off tool input preview keeps its complete leading string fields', () => {
  const editPreview = String.raw`{"file_path":"C:\\src\\a \"b\".ts","old_string":"x","new_string":"unfinish`;
  const bridgedPreview = '{"name":"read","input":{"path":"/a","limit":';
  const projected = projectProductConversation([
    {
      id: 'edit',
      type: 'tool',
      text: '',
      tool: {
        callId: 'e',
        name: 'edit',
        status: 'success',
        inputText: editPreview,
        totalInputLength: 900,
      },
    },
    {
      id: 'bridged',
      type: 'tool',
      text: '',
      tool: {
        callId: 'b',
        name: 'tool_call',
        status: 'success',
        inputText: bridgedPreview,
        totalInputLength: 900,
      },
    },
    {
      id: 'complete',
      type: 'tool',
      text: '',
      tool: { callId: 'c', name: 'read', status: 'success', inputText: '{"path":"/x"}' },
    },
    {
      id: 'not-json',
      type: 'tool',
      text: '',
      tool: {
        callId: 'n',
        name: 'bash',
        status: 'running',
        inputText: String.raw`{"command":"a\q","x`,
      },
    },
  ]);
  const inputs = projected.messages.map((message) =>
    message.kind === 'tool_call' ? message.input : undefined,
  );
  assert.deepEqual(inputs, [
    { file_path: String.raw`C:\src\a "b".ts`, old_string: 'x', input: editPreview },
    { name: 'read', input: bridgedPreview },
    { path: '/x' },
    { input: String.raw`{"command":"a\q","x` },
  ]);
});

test('an undelivered or withdrawn queued input keeps its place above turns sent after it', () => {
  const failedRow = {
    id: 'failed',
    content: 'also add tests',
    matchContent: 'also add tests',
    queueMode: 'interrupt' as const,
    queueId: 'q-1',
    status: 'failed' as const,
    failureReason: 'run_completed' as const,
    sentAt: 3,
  };
  const projected = projectProductConversation(
    [
      { id: 'user-1', type: 'user', text: 'build it', timestamp: 1 },
      { id: 'answer-1', type: 'assistant', text: 'built', timestamp: 2 },
      { id: 'user-2', type: 'user', inputId: 'retry', text: 'also add tests', timestamp: 5 },
      { id: 'answer-2', type: 'assistant', text: 'tests added', timestamp: 6 },
    ],
    [],
    [failedRow, { ...failedRow, id: 'withdrawn', queueId: 'q-2', withdrawn: true, sentAt: 4 }],
  );
  assert.deepEqual(
    projected.messages.map((message) => message.id),
    ['user-1', 'answer-1', 'failed', 'withdrawn', 'user-2', 'answer-2'],
  );
});

test('a local notice issued before a queued send stays above that queued bubble', () => {
  const projected = projectProductConversation(
    [{ id: 'user-1', type: 'user', text: 'first', timestamp: 1 }],
    [],
    [
      {
        id: 'queued',
        content: 'next',
        matchContent: 'next',
        queueMode: 'after-turn',
        queueId: 'q-1',
        status: 'queued',
        sentAt: 4,
      },
    ],
    [],
    { local: [{ id: 'command', content: '/status', sentAt: 3, variant: 'echo' }] },
  );
  assert.deepEqual(
    projected.messages.map((message) => message.id),
    ['user-1', 'command', 'queued'],
  );
});

test('SDK retry and recovery notices keep their order ahead of thinking and assistant output', () => {
  const projected = projectProductConversation([
    { id: 'user-1', type: 'user', inputId: 'in-1', text: '你好', timestamp: 10 },
    {
      id: 'retry-1',
      type: 'info',
      icon: '⏳',
      text: 'Provider request timed out · retrying 1/4 in 2s',
      afterInputId: 'in-1',
      timestamp: 12,
    },
    {
      id: 'retry-2',
      type: 'info',
      icon: '⏳',
      text: 'Stream unstable, switching to non-streaming mode',
      afterInputId: 'in-1',
      timestamp: 14,
    },
    {
      id: 'think-1',
      type: 'thinking',
      outputId: 'out-1',
      outputState: 'committed',
      text: '思考中...',
      timestamp: 18,
    },
    {
      id: 'answer-1',
      type: 'assistant',
      outputId: 'out-1',
      outputState: 'committed',
      text: '你好！已就位。',
      timestamp: 20,
    },
  ]);

  assert.deepEqual(
    projected.messages.map((message) => [
      message.id,
      message.kind,
      message.kind === 'system_notice' ? message.icon : undefined,
    ]),
    [
      ['user-1', 'user', undefined],
      ['retry-1', 'system_notice', '⏳'],
      ['retry-2', 'system_notice', '⏳'],
      ['think-1', 'assistant_text', undefined],
      ['answer-1', 'assistant_text', undefined],
    ],
  );
});
