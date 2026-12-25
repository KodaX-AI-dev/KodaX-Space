import assert from 'node:assert/strict';
import test from 'node:test';
import { orbitPoint, PLACES, RINGS, swell } from './orbit.js';

test('the works never come over the line in the middle, however small the page is', () => {
  // The line, what is under it and the large letters above it.
  const middle = { x: 380, y: 200 };
  for (const page of [
    { width: 1160, height: 860 },
    { width: 720, height: 560 },
    { width: 2200, height: 1300 },
  ])
    for (const place of PLACES)
      for (let turned = 0; turned < 400; turned += 7) {
        const { x, y } = orbitPoint(place, turned, page);
        // Those that are wanted come in, and still not that far.
        for (const near of [1, RINGS[place.ring].pull])
          assert.ok(Math.abs(x * near) > middle.x || Math.abs(y * near) > middle.y, `${x} ${y}`);
      }
});

test('every ring is full, and the ones further out are larger and slower', () => {
  assert.equal(PLACES.length, 32);
  for (const [at, ring] of RINGS.slice(1).entries()) {
    assert.ok(ring.size > RINGS[at]!.size);
    assert.ok(Math.abs(ring.speed) < Math.abs(RINGS[at]!.speed));
  }
});

test('what is under the pointer grows most, and what is far from it not at all', () => {
  assert.ok(swell(0) > 1.6);
  assert.ok(swell(60) < swell(20));
  assert.ok(swell(400) < 1.001);
});
