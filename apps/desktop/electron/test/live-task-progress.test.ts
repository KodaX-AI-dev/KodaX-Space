import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeTodoProgress } from '../../renderer/src/lib/liveTaskProgress.js';

test('todo progress counts an active item before it completes', () => {
  const progress = summarizeTodoProgress([
    { status: 'completed' },
    { status: 'in_progress' },
    { status: 'pending' },
  ]);

  assert.equal(progress.completed, 1);
  assert.equal(progress.progressed, 2);
  assert.equal(progress.total, 3);
});
