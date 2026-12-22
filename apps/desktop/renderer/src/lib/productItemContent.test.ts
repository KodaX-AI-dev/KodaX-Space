import assert from 'node:assert/strict';
import test from 'node:test';
import { readProductItemText } from './productItemContent.js';

test('a declared suffix is never returned as a complete body when the total length is omitted', async () => {
  const item = { id: 'suffix', type: 'assistant' as const, text: 'tail', textOffset: 4 };
  const text = await readProductItemText(item, async () => ({ text: 'headtail', total: 8 }));
  assert.equal(text, 'headtail');
});

test('saved tool output pages through Host cursors and never substitutes the preview', async () => {
  const item = {
    id: 'tool',
    type: 'tool' as const,
    text: 'preview',
    totalTextLength: 7,
    outputState: 'committed' as const,
  };
  const cursors: (string | undefined)[] = [];
  const text = await readProductItemText(
    item,
    async (cursor) => {
      cursors.push(cursor);
      return cursor === undefined
        ? { text: 'FULL', total: 8, nextCursor: '4.r1' }
        : { text: 'BODY', total: 8 };
    },
    'output',
  );
  assert.equal(text, 'FULLBODY');
  assert.deepEqual(cursors, [undefined, '4.r1']);
  await assert.rejects(
    readProductItemText(
      item,
      async () => {
        throw new Error('not_found');
      },
      'output',
    ),
    /not_found/,
  );
});

test('a rewritten item answers changed and the body read fails', async () => {
  const item = {
    id: 'output',
    type: 'assistant' as const,
    text: 'tail',
    textOffset: 4,
    totalTextLength: 8,
  };
  const read = async (cursor?: string) =>
    cursor === undefined
      ? { text: 'head', total: 8, nextCursor: '4.r1' }
      : { text: 'tail', total: 8 };
  assert.equal(await readProductItemText(item, read), 'headtail');
  await assert.rejects(
    readProductItemText(item, async (cursor) =>
      cursor === undefined ? read() : { changed: true as const },
    ),
    /changed/,
  );
  await assert.rejects(
    readProductItemText(item, async () => null),
    /changed/,
  );
});

test('body reads reject a changed total, an overflow and a cursor that does not advance', async () => {
  const item = { id: 'output', type: 'assistant' as const, text: '', totalTextLength: 8 };
  await assert.rejects(
    readProductItemText(item, async (cursor) =>
      cursor === undefined
        ? { text: 'abcd', total: 8, nextCursor: 'c' }
        : { text: 'efgh', total: 9 },
    ),
    /changed/,
  );
  await assert.rejects(
    readProductItemText(item, async () => ({ text: 'abcdefghi', total: 8 })),
    /changed/,
  );
  await assert.rejects(
    readProductItemText(item, async (cursor) => ({
      text: 'ab',
      total: 8,
      nextCursor: cursor ?? 'c',
    })),
    /changed/,
  );
});

test('a stalled SDK body read expires within the read deadline', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const pending = readProductItemText(
    { id: 'body', type: 'assistant', text: '', totalTextLength: 8 },
    () => new Promise(() => {}),
  );
  const rejection = assert.rejects(pending, /timed out/);
  context.mock.timers.tick(15_001);
  await rejection;
});

test('text and tool input restore through one item read; a short body is rejected', async () => {
  const item = {
    id: 'history-ref',
    type: 'tool' as const,
    text: '',
    totalTextLength: 8,
    outputState: 'committed' as const,
    tool: {
      callId: 'call',
      name: 'write',
      status: 'success' as const,
      inputText: '{}',
      totalInputLength: 8,
    },
  };
  const read = async () => ({ text: 'abcdefgh', total: 8 });
  assert.equal(await readProductItemText(item, read, 'text'), 'abcdefgh');
  assert.equal(await readProductItemText(item, read, 'input'), 'abcdefgh');
  await assert.rejects(
    readProductItemText(item, async () => ({ text: 'abcd', total: 8 }), 'text'),
    /ended before/,
  );
});
