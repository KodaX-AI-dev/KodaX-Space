import assert from 'node:assert/strict';
import test from 'node:test';
import { gapFillSide } from './TranscriptGapRow.js';

test('a gap between two segments grows the segment on the side the reader comes from', () => {
  const gap = { at: 1, afterId: 'a', beforeId: 'b', unjoinable: false };
  assert.deepEqual(gapFillSide(gap, 100, 300), { side: 'older', edgeId: 'b' });
  assert.deepEqual(gapFillSide(gap, 500, 300), { side: 'newer', edgeId: 'a' });
});

test('a gap with one loaded side always grows that side', () => {
  const trailing = { at: 1, afterId: 'a', unjoinable: false };
  const leading = { at: 0, beforeId: 'b', unjoinable: false };
  assert.deepEqual(gapFillSide(trailing, 100, 300), { side: 'newer', edgeId: 'a' });
  assert.deepEqual(gapFillSide(leading, 500, 300), { side: 'older', edgeId: 'b' });
});

test('an unjoinable gap is not read', () => {
  const gap = { at: 1, afterId: 'a', beforeId: 'b', unjoinable: true };
  assert.equal(gapFillSide(gap, 100, 300), undefined);
});
