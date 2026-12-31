import assert from 'node:assert/strict';
import test from 'node:test';
import { sessionProductItemSchema } from '@kodax-space/space-ipc-schema';
import {
  imageBlobs,
  toProductActivity,
  toProductItem,
  toProductQueue,
  type HostView,
  type HostViewItem,
} from './host-transcript.js';

const settled = (fields: Partial<HostViewItem> & Pick<HostViewItem, 'id' | 'type'>) =>
  ({ state: 'settled', text: '', ...fields }) as HostViewItem;

test('an item keeps its Host id, inputs, run, time and settled state', () => {
  assert.deepEqual(
    toProductItem(
      settled({
        id: 'u1',
        type: 'user',
        text: 'hello',
        inputIds: ['in-1', 'in-2'],
        at: 7,
        runId: 'run-1',
      }),
    ),
    {
      id: 'u1',
      type: 'user',
      text: 'hello',
      inputId: 'in-1',
      inputIds: ['in-1', 'in-2'],
      outputState: 'committed',
      timestamp: 7,
      sourceRunId: 'run-1',
    },
  );
  assert.deepEqual(toProductItem(settled({ id: 'u2', type: 'user', inputIds: ['only'] })), {
    id: 'u2',
    type: 'user',
    text: '',
    inputId: 'only',
    outputState: 'committed',
  });
});

test('a live item is a draft and a long text keeps its tail offset', () => {
  assert.deepEqual(
    toProductItem({ id: 'a', type: 'assistant', state: 'live', text: 'tail', textTotal: 10 }),
    {
      id: 'a',
      type: 'assistant',
      text: 'tail',
      outputState: 'draft',
      textOffset: 6,
      totalTextLength: 10,
    },
  );
});

test('an unknown item type reads as information; a v2 item has no task result to carry', () => {
  const item = toProductItem(settled({ id: 'r', type: 'task_report', text: 'report' }));
  assert.equal(item.type, 'info');
  assert.equal('taskResult' in item, false);
});

test('notices draw the v1 glyph by kind, including compaction', () => {
  assert.equal(
    toProductItem(settled({ id: 'c', type: 'info', notice: { kind: 'compaction' } })).icon,
    '✨',
  );
  assert.equal(
    toProductItem(settled({ id: 'r', type: 'info', notice: { kind: 'retry' } })).icon,
    '⏳',
  );
  const continuingNotice = toProductItem(
    settled({ id: 'o1', type: 'info', notice: { kind: 'retry', code: 'output_limit_continuing' } }),
  );
  assert.equal(continuingNotice.icon, '⏳');
  assert.equal(continuingNotice.noticeCode, 'output_limit_continuing');
  const exhaustedNotice = toProductItem(
    settled({ id: 'o2', type: 'info', notice: { kind: 'retry', code: 'output_limit_exhausted' } }),
  );
  assert.equal(exhaustedNotice.icon, '⏳');
  assert.equal(exhaustedNotice.noticeCode, 'output_limit_exhausted');
  const outputNotice = toProductItem(
    settled({ id: 'o', type: 'info', notice: { kind: 'output', code: 'output_limit' } }),
  );
  assert.equal(outputNotice.icon, '⚠');
  assert.equal(outputNotice.noticeCode, 'output_limit');
  assert.equal(
    'icon' in toProductItem(settled({ id: 'x', type: 'info', notice: { kind: 'other' } })),
    false,
  );
});

test('image and video attachments keep path and media type; imageBlobs stay image-only', () => {
  const item = settled({
    id: 'img',
    type: 'user',
    attachments: [
      { kind: 'image', blobId: 'b1', path: '/p/one.png', mediaType: 'image/png' },
      { kind: 'file', blobId: 'b2', path: '/p/doc.txt' },
      { kind: 'video', blobId: 'b_vid', path: '/p/demo.mp4', mediaType: 'video/mp4' },
      { kind: 'image', blobId: 'b3', path: '/p/two.png' },
    ],
  });
  assert.deepEqual(toProductItem(item).attachments, [
    { kind: 'image', path: '/p/one.png', mediaType: 'image/png' },
    { kind: 'video', path: '/p/demo.mp4', mediaType: 'video/mp4' },
    { kind: 'image', path: '/p/two.png' },
  ]);
  assert.deepEqual(
    imageBlobs(item).map(({ blobId }) => blobId),
    ['b1', 'b3'],
  );
  assert.equal('attachments' in toProductItem(settled({ id: 'none', type: 'user' })), false);
  assert.deepEqual(imageBlobs(settled({ id: 'none', type: 'user' })), []);
});

test('thinking items preserve endedAt timestamps for duration rendering', () => {
  const item = toProductItem(
    settled({ id: 'th_1', type: 'thinking', text: 'reasoning', at: 1_000, endedAt: 5_200 }),
  );
  assert.equal(item.timestamp, 1_000);
  assert.equal(item.endedAt, 5_200);
});

test('tool status falls back by item state and keeps input, saved output and timing', () => {
  const tool = { callId: 'c', name: 'read', status: 'queued', inputText: '{}', inputTotal: 9 };
  assert.equal(
    toProductItem({ ...settled({ id: 't', type: 'tool', tool }), state: 'live' }).tool?.status,
    'running',
  );
  assert.deepEqual(
    toProductItem(
      settled({
        id: 't',
        type: 'tool',
        tool: { ...tool, outputSaved: true, progress: 'p', startedAt: 1, endedAt: 2 },
      }),
    ).tool,
    {
      callId: 'c',
      name: 'read',
      status: 'success',
      inputText: '{}',
      totalInputLength: 9,
      outputSaved: true,
      progress: 'p',
      startedAt: 1,
      endedAt: 2,
    },
  );
  assert.equal(
    toProductItem(settled({ id: 't', type: 'tool', tool: { ...tool, status: 'error' } })).tool
      ?.status,
    'error',
  );
  assert.equal(
    'outputSaved' in
      (toProductItem(settled({ id: 't', type: 'tool', tool: { ...tool, outputSaved: false } }))
        .tool ?? {}),
    false,
  );
});

test('the queue is keyed by input id, waits after the turn only when sent so, and an unknown admission code is reported, not guessed', () => {
  const unknown: string[] = [];
  const queue: HostView['queue'] = [
    { id: 'i1', text: 'one', enqueuedAt: 1, delivery: 'after_turn' },
    {
      id: 'i2',
      text: 'two',
      enqueuedAt: 2,
      delivery: 'after_turn',
      admissionError: { code: 'default_skill_unavailable', message: 'gone' },
    },
    {
      id: 'i3',
      text: 'three',
      enqueuedAt: 3,
      delivery: 'steer',
      admissionError: { code: 'new_code', message: 'm' },
    },
  ];
  assert.deepEqual(
    toProductQueue(queue, (code) => unknown.push(code)),
    [
      { inputId: 'i1', text: 'one', enqueuedAt: 1, delivery: 'after-turn' },
      {
        inputId: 'i2',
        text: 'two',
        enqueuedAt: 2,
        delivery: 'after-turn',
        admissionError: { code: 'default_skill_unavailable', message: 'gone' },
      },
      { inputId: 'i3', text: 'three', enqueuedAt: 3, delivery: 'interrupt' },
    ],
  );
  assert.deepEqual(unknown, ['new_code']);
});

test('activity keeps only the streaming and reasoning parts Space can draw', () => {
  assert.equal(toProductActivity(undefined), undefined);
  assert.equal(toProductActivity({ runId: 'r' } as HostView['activity']), undefined);
  const reasoning = {
    provider: 'p',
    model: 'm',
    requestedEffort: 'high',
    verified: false,
    fallbacks: [],
  };
  assert.deepEqual(
    toProductActivity({
      runId: 'r',
      reasoning,
      streaming: { part: 42 },
    } as unknown as HostView['activity']),
    { runId: 'r', reasoning },
  );
});

test("activity carries the root Agent's context reading, never a worker's", () => {
  const root = { tokenCount: 1200, tokenSource: 'api', scope: 'parent' } as const;
  assert.deepEqual(toProductActivity({ runId: 'r', context: root } as HostView['activity']), {
    runId: 'r',
    context: { tokenCount: 1200, tokenSource: 'api' },
  });
  const worker = { ...root, scope: 'worker' } as const;
  assert.equal(
    toProductActivity({ runId: 'r', context: worker } as HostView['activity']),
    undefined,
  );
});

test('activity projects rev 13 providerRetry and queue preserves rev 12 ephemeral admission codes', () => {
  const providerRetry = {
    attempt: 2,
    maxAttempts: 4,
    delayMs: 2_000,
    errorClass: 'rate_limit',
    httpStatus: 429,
    retryAfterMs: 2_000,
  };
  assert.deepEqual(
    toProductActivity({
      runId: 'r',
      retryAt: 1_700_000_002_000,
      providerRetry,
    } as HostView['activity']),
    {
      runId: 'r',
      retryAt: 1_700_000_002_000,
      providerRetry,
    },
  );

  const unknown: string[] = [];
  const projected = toProductQueue(
    [
      {
        id: 'i-eph-media',
        text: 'look at screenshot',
        enqueuedAt: 10,
        delivery: 'after_turn',
        admissionError: { code: 'ephemeral_media_unsupported', message: 'model has no vision' },
      },
      {
        id: 'i-eph-ctx',
        text: 'check context',
        enqueuedAt: 11,
        delivery: 'after_turn',
        admissionError: { code: 'ephemeral_context_unsupported', message: 'no suffix' },
      },
    ],
    (code) => unknown.push(code),
  );
  assert.deepEqual(unknown, []);
  assert.equal(projected[0]?.admissionError?.code, 'ephemeral_media_unsupported');
  assert.equal(projected[1]?.admissionError?.code, 'ephemeral_context_unsupported');

  // retryAt without a valid providerRetry is not projected alongside unrelated streaming state.
  const retryAtWithoutRetry = toProductActivity({
    runId: 'r',
    retryAt: 1_700_000_002_000,
    streaming: { kind: 'thinking', providerRequestId: 'p1', itemId: 'i1', charCount: 10 },
  } as HostView['activity']);
  assert.equal(retryAtWithoutRetry?.retryAt, undefined);
  assert.equal(retryAtWithoutRetry?.providerRetry, undefined);

  // Oversized admissionError.message is bounded to fit spaceRuntimeQueuedInputSchema (max 512)
  // without splitting a UTF-16 surrogate pair at the boundary.
  const longUnknown: string[] = [];
  const longMessageQueue = toProductQueue(
    [
      {
        id: 'i-long-msg',
        text: 'msg',
        enqueuedAt: 12,
        delivery: 'after_turn',
        admissionError: { code: 'ephemeral_media_unsupported', message: 'm'.repeat(600) },
      },
      {
        id: 'i-emoji-msg',
        text: 'msg',
        enqueuedAt: 13,
        delivery: 'after_turn',
        admissionError: { code: 'ephemeral_media_unsupported', message: `${'x'.repeat(511)}🔥` },
      },
    ],
    (code) => longUnknown.push(code),
  );
  assert.deepEqual(longUnknown, []);
  assert.equal(longMessageQueue[0]?.admissionError?.message.length, 512);
  assert.equal(longMessageQueue[1]?.admissionError?.message, 'x'.repeat(511));
});

test('tool projection formats numeric progress alongside optional progress text', () => {
  const withBoth = toProductItem({
    id: 't1',
    type: 'tool',
    state: 'live',
    text: '',
    tool: {
      callId: 'c1',
      name: 'mcp_call',
      status: 'running',
      progress: 'Indexing',
      progressValue: 3,
      progressTotal: 10,
    },
  });
  assert.equal(withBoth.tool?.progress, 'Indexing (3/10)');

  const numericOnly = toProductItem({
    id: 't2',
    type: 'tool',
    state: 'live',
    text: '',
    tool: {
      callId: 'c2',
      name: 'mcp_call',
      status: 'running',
      progressValue: 4,
      progressTotal: 5,
    },
  });
  assert.equal(numericOnly.tool?.progress, '4/5');

  const starting = toProductItem({
    id: 't3',
    type: 'tool',
    state: 'live',
    text: '',
    tool: { callId: 'c3', name: 'mcp_call', status: 'running', progress: '', progressValue: 0 },
  });
  assert.equal(starting.tool?.progress, '0');
});

test('maximum-length progress fits IPC with its count and no split emoji', () => {
  const project = (progress: string) =>
    sessionProductItemSchema.parse(
      toProductItem({
        id: 't',
        type: 'tool',
        state: 'live',
        text: '',
        tool: {
          callId: 'c',
          name: 'index',
          status: 'running',
          progress,
          progressValue: 3,
          progressTotal: 10,
        },
      }),
    ).tool?.progress;
  assert.equal(project('x'.repeat(65536)), 'x'.repeat(65529) + ' (3/10)');
  const prefix = 'x'.repeat(65528);
  assert.equal(project(prefix + '📂abcdef'), prefix + ' (3/10)');
});
