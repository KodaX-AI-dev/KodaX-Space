import assert from 'node:assert/strict';
import test from 'node:test';
import type { SlideElement } from '@kodax-space/space-ipc-schema';
import {
  alignBoxes,
  angleOf,
  carriedBy,
  moveBox,
  placeNew,
  resizeBox,
  resizeTurned,
  spreadBoxes,
  touches,
} from './slideGeometry.js';

const box = { x: 100, y: 100, w: 200, h: 80 };

test('moving lines up with the page and with other elements, but only when close', () => {
  // The middle of the box comes within a few pixels of the middle of the page.
  assert.deepEqual(moveBox(box, 437, 300, []), {
    box: { x: 540, y: 400, w: 200, h: 80 },
    guides: { x: 640 },
  });
  const other = { x: 700, y: 205, w: 50, h: 50 };
  assert.deepEqual(moveBox(box, 300, 100, [other]), {
    box: { x: 400, y: 205, w: 200, h: 80 },
    guides: { y: 205 },
  });
  assert.deepEqual(moveBox(box, 20, 60, []), {
    box: { x: 120, y: 160, w: 200, h: 80 },
    guides: {},
  });
});

test('a handle moves its own side and never turns the box inside out', () => {
  assert.deepEqual(resizeBox(box, 'e', 50, 99, false), { ...box, w: 250 });
  assert.deepEqual(resizeBox(box, 'nw', 20, 10, false), { x: 120, y: 110, w: 180, h: 70 });
  assert.deepEqual(resizeBox(box, 'w', 900, 0, false), { ...box, x: 292, w: 8 });
  // A corner of a picture keeps its shape; a side does not.
  assert.deepEqual(resizeBox(box, 'se', 100, 0, true), { ...box, w: 300, h: 120 });
  assert.deepEqual(resizeBox(box, 's', 0, 40, true), { ...box, h: 120 });
});

test('one box lines up with the page, several with each other, with even gaps when asked', () => {
  assert.deepEqual(alignBoxes([box], 'left'), [{ ...box, x: 96 }]);
  assert.deepEqual(alignBoxes([box], 'middle'), [{ ...box, y: 320 }]);
  const other = { x: 500, y: 40, w: 100, h: 20 };
  assert.deepEqual(alignBoxes([box, other], 'right'), [{ ...box, x: 400 }, other]);
  assert.deepEqual(alignBoxes([box, other], 'top'), [{ ...box, y: 40 }, other]);
  const row = [
    { x: 0, y: 0, w: 100, h: 10 },
    { x: 380, y: 0, w: 20, h: 10 },
    { x: 110, y: 0, w: 80, h: 10 },
  ];
  assert.deepEqual(
    spreadBoxes(row, 'x').map((item) => item.x),
    [0, 380, 200],
  );
  assert.ok(touches(box, { x: 290, y: 170, w: 50, h: 50 }));
  assert.ok(!touches(box, { x: 300, y: 170, w: 50, h: 50 }));
});

test('a card carries what is on it, and nothing below or beside it', () => {
  const card = { type: 'rect', id: 'card', x: 0, y: 0, w: 300, h: 300, fill: 'panel' } as const;
  const on = { ...card, id: 'on', x: 20, y: 20, w: 100, h: 20 };
  const over = { ...card, id: 'over', x: 250, y: 20, w: 100, h: 20 };
  const below = { ...card, id: 'below', x: 30, y: 30, w: 10, h: 10 };
  const elements: SlideElement[] = [below, card, on, over];
  assert.deepEqual(
    carriedBy(card, elements).map((item) => item.id),
    ['on'],
  );
});

test('new elements go where there is room, and to the middle when nothing is there', () => {
  const first = placeNew(200, 100, []);
  assert.deepEqual(first, { x: 540, y: 310, w: 200, h: 100 });
  const second = placeNew(200, 100, [first]);
  assert.ok(!touches(first, second));
  // A cover has its words on the left, so the free side is the right one.
  const words = { x: 96, y: 200, w: 620, h: 300 };
  assert.ok(!touches(words, placeNew(400, 200, [words])));
});

test('a turned box grows along its own sides, and the far side stays put', () => {
  // A quarter turn: pulling down on the screen is pulling the right-hand handle outwards.
  const next = resizeTurned(box, 90, 'e', 0, 40, false);
  assert.deepEqual([next.w, next.h], [box.w + 40, box.h]);
  const top = (item: typeof box): number => item.y + item.h / 2 - item.w / 2;
  assert.equal(top(next), top(box));
  assert.equal(next.x + next.w / 2, box.x + box.w / 2);
  assert.equal(angleOf(0, -50, false), 0);
  assert.equal(angleOf(50, 1, false), 90);
  assert.equal(angleOf(-50, 50, false), -135);
  assert.equal(angleOf(20, -50, true), 15);
});
