import assert from 'node:assert/strict';
import test from 'node:test';
import { drawnSize } from './prepareAsset.js';

test('photos only shrink, and keep their shape', () => {
  assert.deepEqual(drawnSize(800, 600, false), { width: 800, height: 600 });
  assert.deepEqual(drawnSize(5120, 2560, false), { width: 2560, height: 1280 });
  assert.deepEqual(drawnSize(8000, 1, false), { width: 2560, height: 1 });
});

test('a logo drawn as a vector becomes large enough for a slide', () => {
  assert.deepEqual(drawnSize(24, 12, true), { width: 1024, height: 512 });
  // An SVG may state no size at all.
  assert.deepEqual(drawnSize(0, 0, true), { width: 1024, height: 1024 });
});
