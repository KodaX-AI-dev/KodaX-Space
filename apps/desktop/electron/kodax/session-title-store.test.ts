import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { SessionTitleStore } from './session-title-store.js';

test('bulk title lookup skips absent files, sees other writers and checks the requested ids', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'space-titles-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = new SessionTitleStore(dir);
  const external = new SessionTitleStore(dir);
  const reads = t.mock.method(store, 'read');
  const ids = Array.from({ length: 1000 }, (_, i) => String(i));
  assert.equal((await store.readMany(ids)).size, 0);
  assert.equal(reads.mock.callCount(), 0);
  await external.set('123', 'New title');
  await external.set('else', 'not requested');
  assert.deepEqual(await store.readMany(ids), new Map([['123', 'New title']]));
  assert.equal(reads.mock.callCount(), 1);
  await external.delete('123');
  assert.equal((await store.readMany(ids)).size, 0);
});
