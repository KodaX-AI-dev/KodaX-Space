import assert from 'node:assert/strict';
import test from 'node:test';
import { applySlideChanges, layoutSlidePage, type SlideDeck } from '@kodax-space/space-ipc-schema';
import {
  duplicatePages,
  movePages,
  nextShown,
  pastePages,
  removePages,
  shiftPages,
  type PageEdit,
} from './slidePages.js';

const page = (id: string, skip = false) => ({
  ...layoutSlidePage(id, { layout: 'statement', title: id }, 'mist'),
  ...(skip ? { skip: true as const } : {}),
});
const deck = (...pages: ReturnType<typeof page>[]): SlideDeck => ({
  version: 1,
  title: 'Deck',
  style: 'mist',
  pages,
});
const four = deck(page('p1'), page('p2'), page('p3'), page('p4'));
/** The pages after an edit, the open one in brackets. */
const after = (from: SlideDeck, edit: PageEdit | null): string | null =>
  edit &&
  applySlideChanges(from, edit.changes)
    .pages.map(({ id }, at) => (at === edit.open ? `[${id}]` : id))
    .join(' ');

test('pages move together, in the order they have', () => {
  assert.equal(after(four, movePages(four, ['p4'], 0)), '[p4] p1 p2 p3');
  assert.equal(after(four, movePages(four, ['p1'], 3)), 'p2 p3 [p1] p4');
  assert.equal(after(four, movePages(four, ['p4', 'p1'], 2)), 'p2 [p1] p4 p3');
  // Dropped where they are already.
  assert.equal(movePages(four, ['p2'], 1), null);
  assert.equal(movePages(four, ['p2'], 2), null);
});

test('one step up or down stops at the ends', () => {
  assert.equal(after(four, shiftPages(four, ['p2', 'p3'], -1)), '[p2] p3 p1 p4');
  assert.equal(after(four, shiftPages(four, ['p2', 'p3'], 1)), 'p1 p4 [p2] p3');
  assert.equal(shiftPages(four, ['p1'], -1), null);
  assert.equal(shiftPages(four, ['p4'], 1), null);
});

test('several pages are deleted, though never all of them', () => {
  assert.equal(after(four, removePages(four, ['p3', 'p4'])), 'p1 [p2]');
  assert.equal(after(four, removePages(four, ['p1'])), '[p2] p3 p4');
  assert.equal(removePages(four, ['p1', 'p2', 'p3', 'p4']), null);
});

test('copies come behind the last one, in order', () => {
  const twice = applySlideChanges(four, duplicatePages(four, ['p1', 'p2'])!.changes);
  assert.deepEqual(
    twice.pages.map(({ elements }) => elements.find(({ id }) => id === 'title')).map(textOf),
    ['p1', 'p2', 'p1', 'p2', 'p3', 'p4'],
  );
  assert.equal(pastePages(four, 'p1', []), null);
});
const textOf = (element: unknown): string => (element as { text: string }).text;

test('the show goes past pages that are left out', () => {
  const some = deck(page('p1', true), page('p2'), page('p3', true), page('p4'));
  assert.equal(nextShown(some, -1, 1), 1);
  assert.equal(nextShown(some, 1, 1), 3);
  assert.equal(nextShown(some, 3, 1), null);
  assert.equal(nextShown(some, 3, -1), 1);
  assert.equal(nextShown(some, 1, -1), null);
});
