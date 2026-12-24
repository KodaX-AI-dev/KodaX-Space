import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applySlideChanges,
  layoutSlidePage,
  type SlideDeck,
  type SlideElement,
} from '@kodax-space/space-ipc-schema';
import { findWords, replaceHits } from './slideFind.js';

const laid = layoutSlidePage(
  'p1',
  {
    ...{ layout: 'chart', title: 'Acme grew, acme stays', chart: 'bar', highlight: 'Acme' },
    categories: ['Acme North', 'Other'],
    series: [
      { name: 'Acme', values: [1, 2] },
      { name: 'Rest', values: [3, 4] },
    ],
  },
  'mist',
);
const table = layoutSlidePage(
  'p2',
  {
    layout: 'table',
    title: 'Channels',
    rows: [
      ['Name', 'Sum'],
      ['Acme', '12'],
    ],
  },
  'mist',
);
const deck: SlideDeck = {
  ...{ version: 1, title: 'Deck', style: 'mist' },
  pages: [
    {
      ...laid,
      elements: laid.elements.map(
        (element): SlideElement =>
          element.id === 'title' && element.type === 'text'
            ? { ...element, marks: [{ start: 0, end: 4, bold: true }] }
            : element,
      ),
    },
    { ...table, notes: 'Thank Acme.' },
  ],
};
const places = (query: string, exact = false): string[] =>
  findWords(deck, query, exact).map(
    ({ page, element = 'notes', part, start }) => `${page}/${element}/${part}/${start}`,
  );

test('words are found in texts, charts, cells and notes', () => {
  assert.deepEqual(places('acme'), [
    ...['0/title/0/0', '0/title/0/11', '0/chart/0/0', '0/chart/2/0'],
    ...['1/table/2/0', '1/notes/0/6'],
  ]);
  assert.deepEqual(places('acme', true), ['0/title/0/11']);
  assert.deepEqual(places(''), []);
  assert.deepEqual(places('nowhere'), []);
});

test('all of them are replaced, and words keep how they look', () => {
  const hits = findWords(deck, 'Acme', true);
  const [first, second] = applySlideChanges(deck, replaceHits(deck, hits, 4, 'Birch Ltd')).pages;
  const title = first!.elements.find(({ id }) => id === 'title');
  assert.ok(title?.type === 'text');
  assert.equal(title.text, 'Birch Ltd grew, acme stays');
  assert.deepEqual(title.marks, [{ start: 0, end: 9, bold: true }]);
  const chart = first!.elements.find(({ id }) => id === 'chart');
  assert.ok(chart?.type === 'chart');
  assert.deepEqual(chart.categories, ['Birch Ltd North', 'Other']);
  // The series that stands out is known by its name, which is another now.
  assert.equal(chart.highlight, 'Birch Ltd');
  const cells = second!.elements.find(({ id }) => id === 'table');
  assert.ok(cells?.type === 'table');
  assert.equal(cells.rows[1]![0], 'Birch Ltd');
  assert.equal(second!.notes, 'Thank Birch Ltd.');
});

test('only the one that is shown is replaced', () => {
  const hit = findWords(deck, 'acme', false)[1]!;
  const [first] = applySlideChanges(deck, replaceHits(deck, [hit], 4, 'Birch')).pages;
  const title = first!.elements.find(({ id }) => id === 'title');
  assert.ok(title?.type === 'text');
  assert.equal(title.text, 'Acme grew, Birch stays');
});
