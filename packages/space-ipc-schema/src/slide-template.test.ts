import assert from 'node:assert/strict';
import test from 'node:test';
import { slidePageOf } from './slide-template.js';
import type { SlideElement, SlidePage } from './slides.js';

const text = (id: string, x: number, y: number, w = 200, h = 40): SlideElement => ({
  ...{ type: 'text', id, x, y, w, h, text: id, size: 20, color: '#111111', font: 'body' },
});
const drawn = (id: string, x: number, y: number, w: number, h: number): SlideElement => ({
  ...{ type: 'rect', id, x, y, w, h, fill: '#3456D1' },
});
const pageOf = (...elements: SlideElement[]): SlidePage => ({ id: 't1', layout: 'own', elements });
const left = (page: SlidePage, content: Record<string, unknown>): readonly string[] =>
  slidePageOf(
    'p1',
    { ...{ layout: 'own', from: 't1', title: '题', page }, ...content },
    'plain',
  ).elements.map((one) => one.id);

test('a drawing goes with the words it belongs to, and the ground of the page stays', () => {
  const page = pageOf(
    drawn('side', 900, 0, 380, 720),
    text('title', 60, 40, 700, 60),
    drawn('under-title', 60, 104, 80, 4),
    drawn('circle-1', 60, 200, 60, 60),
    text('one', 65, 210, 50, 40),
    drawn('circle-2', 60, 320, 60, 60),
    text('two', 65, 330, 50, 40),
    drawn('over-3', 300, 200, 200, 2),
    text('three', 300, 215),
    drawn('over-4', 600, 200, 200, 2),
    text('four', 600, 215),
    text('date', 1000, 600),
  );
  assert.deepEqual(left(page, { texts: { one: '1', three: '3' } }), [
    ...['side', 'title', 'under-title', 'circle-1', 'one', 'over-3', 'three'],
  ]);
});

test('pictures stay unless they are dropped, and header cells are no longer joined', () => {
  const photo: SlideElement = {
    ...{ type: 'image', id: 'photo', x: 60, y: 200, w: 300, h: 400 },
    ...{ asset: 'aaaaaaaaaaaaaaaa', fit: 'cover' },
  };
  const table: SlideElement = {
    ...{ type: 'table', id: 'grid', x: 400, y: 200, w: 600, h: 200, size: 18 },
    rows: [
      ['地区', '销售额', ''],
      ['华东', '1', '2'],
    ],
    cells: [{ row: 0, column: 1, colSpan: 2, bold: true }],
  };
  const page = pageOf(text('title', 60, 40), photo, table);
  assert.deepEqual(left(page, {}), ['title', 'photo']);
  assert.deepEqual(left(page, { drop: ['photo'] }), ['title']);
  const rows = [
    ['地区', '2024 年', '2025 年'],
    ['华东', '3', '4'],
  ];
  const filled = slidePageOf(
    'p1',
    { layout: 'own', from: 't1', title: '题', page, put: [{ in: 'grid', rows }] },
    'plain',
  ).elements.find((one) => one.id === 'grid')!;
  assert.deepEqual(filled.type === 'table' && filled.cells, [{ row: 0, column: 1, bold: true }]);
});
