import assert from 'node:assert/strict';
import test from 'node:test';
import type { SessionProductItem } from '@kodax-space/space-ipc-schema';
import {
  editedPath,
  keepToolCalls,
  newlyEndedToolCalls,
  productToolCalls,
  toolCallInput,
} from './productTools.js';

function tool(
  callId: string,
  name: string,
  status: 'running' | 'success' | 'error' | 'cancelled' | 'awaiting_approval',
  inputText?: string,
  text = '',
): SessionProductItem {
  return {
    id: `item-${callId}`,
    type: 'tool',
    text,
    sourceRunId: 'run',
    tool: { callId, name, status, ...(inputText !== undefined ? { inputText } : {}) },
  };
}

const user = (id: string): SessionProductItem => ({ id, type: 'user', text: id });

test('tool calls carry the call id, the output once ended, and a preview-tolerant input', () => {
  const calls = productToolCalls([
    user('ask'),
    tool('a', 'write', 'success', '{"path":"src/a.ts","content":"x"}', 'Wrote src/a.ts'),
    tool('b', 'edit', 'running', '{"path":"src/b.ts","old_string":"cut off'),
  ]);
  assert.deepEqual(
    calls.map(({ id, name, ended, result }) => ({ id, name, ended, result })),
    [
      { id: 'a', name: 'write', ended: true, result: 'Wrote src/a.ts' },
      { id: 'b', name: 'edit', ended: false, result: undefined },
    ],
  );
  assert.equal(toolCallInput(calls[0]!).content, 'x');
  assert.equal(toolCallInput(calls[1]!).path, 'src/b.ts');
});

test('the current turn holds only the tools after the last user input', () => {
  const items = [
    user('first'),
    tool('old', 'spawn_agent', 'success'),
    user('second'),
    tool('new', 'bash', 'success'),
  ];
  assert.deepEqual(
    productToolCalls(items, 'turn').map((call) => call.id),
    ['new'],
  );
  assert.deepEqual(productToolCalls([...items, user('third')], 'turn'), []);
});

test('unchanged calls keep their identity so derived values are not recomputed', () => {
  const first = productToolCalls([tool('a', 'write', 'success', '{}', 'done')]);
  const same = keepToolCalls(
    first,
    productToolCalls([tool('a', 'write', 'success', '{}', 'done')]),
  );
  assert.equal(same, first);

  const grown = keepToolCalls(
    first,
    productToolCalls([tool('a', 'write', 'success', '{}', 'done'), tool('b', 'bash', 'running')]),
  );
  assert.notEqual(grown, first);
  assert.equal(grown[0], first[0]);
});

test('a tool ends once: the frame that first shows it settled reports it', () => {
  const running = [tool('a', 'edit', 'running', '{"path":"a.ts"}')];
  const ended = [tool('a', 'edit', 'success', '{"path":"a.ts"}', 'ok')];
  assert.deepEqual(
    newlyEndedToolCalls(running, ended).map((call) => call.id),
    ['a'],
  );
  assert.deepEqual(newlyEndedToolCalls(ended, ended), []);
  // A first view is history already seen elsewhere, not a tool that just ended.
  assert.deepEqual(newlyEndedToolCalls(undefined, ended), []);
  // A tool that starts and ends between two frames still ended in this frame.
  assert.deepEqual(
    newlyEndedToolCalls([], ended).map((call) => call.id),
    ['a'],
  );
});

test('the diff follows the last write or edit that ended with a path', () => {
  const calls = productToolCalls([
    tool('w', 'write', 'success', '{"path":"src/a.ts","content":"x"}', 'ok'),
    tool('e', 'edit', 'success', '{"path":"src/b.ts"}', 'ok'),
    tool('r', 'read', 'success', '{"path":"src/c.ts"}', 'ok'),
    tool('x', 'edit', 'running', '{"path":"src/d.ts"}'),
  ]);
  assert.equal(editedPath(calls), 'src/b.ts');
  assert.equal(editedPath(calls.slice(2)), undefined);
});
