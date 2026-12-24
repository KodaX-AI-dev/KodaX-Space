import assert from 'node:assert/strict';
import test from 'node:test';
import { applySlideChanges, type SlideChange } from './slide-changes.js';
import { SlideChangeError } from './slides.js';
import { slidePageStyle } from './slide-styles.js';
import {
  cellBlock,
  cellsOfRow,
  slideCellText,
  wholeBlock,
  type SlideTable,
} from './slide-table.js';

const grid: SlideTable = {
  ...{ type: 'table', id: 't', x: 0, y: 0, w: 600, h: 300, size: 20 },
  rows: [
    ['渠道', '收入', '变化'],
    ['门店', '1,246', '−4.3%'],
    ['电商', '1,019', '+21%'],
  ],
};
const at = { page: 'p1', element: 't' };
function changed(table: SlideTable, ...changes: object[]): SlideTable {
  const deck = {
    ...{ version: 1 as const, title: 'A', style: 'noir' as const },
    pages: [{ id: 'p1', layout: 'table', elements: [table] }],
  };
  const list = changes.map((change) => ({ ...at, ...change }) as SlideChange);
  return applySlideChanges(deck, list).pages[0]!.elements[0] as SlideTable;
}
const block = (rows: [number, number], columns: [number, number]) => ({ rows, columns });

test('joined cells hold the words of all of them, and split again', () => {
  const styled = changed(
    grid,
    {
      op: 'table',
      rows: grid.rows,
      cells: [{ row: 1, column: 1, marks: [{ start: 0, end: 1, bold: true }] }],
    },
    { op: 'format', part: block([1, 1], [1, 1]), fill: 'panel' },
    { op: 'format', part: block([1, 2], [0, 1]), merge: true },
  );
  assert.deepEqual(styled.rows[1], ['门店\n1,246\n电商\n1,019', '', '−4.3%']);
  assert.deepEqual(styled.rows[2], ['', '', '+21%']);
  assert.deepEqual(styled.cells, [
    { row: 1, column: 0, marks: [{ start: 3, end: 4, bold: true }], rowSpan: 2, colSpan: 2 },
  ]);
  assert.deepEqual(cellBlock(styled, 2, 1), block([1, 2], [0, 1]));
  assert.deepEqual(cellsOfRow(styled, 1), [block([1, 2], [0, 1]), block([1, 1], [2, 2])]);
  assert.deepEqual(cellsOfRow(styled, 2), [block([2, 2], [2, 2])]);
  // A block that touches a joined cell takes in all of it.
  assert.deepEqual(wholeBlock(styled, block([0, 1], [1, 1])), block([0, 2], [0, 1]));

  const split = changed(styled, { op: 'format', part: block([2, 2], [1, 1]), merge: false });
  assert.deepEqual(split.cells, [{ row: 1, column: 0, marks: [{ start: 3, end: 4, bold: true }] }]);
  assert.throws(() => changed(grid, { op: 'format', merge: true }), SlideChangeError);
});

test('joined cells stay inside the grid and never lie over each other', () => {
  const { cells } = changed(grid, {
    op: 'table',
    rows: grid.rows,
    cells: [
      { row: 1, column: 1, rowSpan: 9, colSpan: 9 },
      { row: 2, column: 2, bold: true, rowSpan: 2 },
      { row: 0, column: 2, rowSpan: 2 },
      { row: 7, column: 0, bold: true },
    ],
  });
  assert.deepEqual(cells, [
    { row: 1, column: 1, rowSpan: 2, colSpan: 2 },
    { row: 2, column: 2, bold: true },
  ]);
});

test('a cell looks like its table says, unless it or some of its words say otherwise', () => {
  const style = slidePageStyle('noir', { layout: 'table' });
  const table = changed(
    { ...grid, mark: 2 },
    { op: 'format', part: block([1, 1], [0, 0]), size: 30, fill: 'ink', highlight: 'spark' },
  );
  assert.deepEqual(
    [
      slideCellText(table, 0, 1, style),
      slideCellText(table, 1, 0, style),
      slideCellText(table, 2, 2, style),
    ].map(({ size, bold, color, align }) => ({ size, bold, color, align })),
    [
      { size: 16, bold: false, color: 'muted', align: 'right' },
      { size: 30, bold: false, color: 'background', align: 'left' },
      { size: 20, bold: true, color: 'spark', align: 'right' },
    ],
  );
  assert.deepEqual(slideCellText(table, 1, 0, style).marks, [
    { start: 0, end: 2, highlight: 'spark' },
  ]);
  // The size of the whole table is the size of every cell again.
  const [cell] = changed(table, { op: 'format', size: 24 }).cells!;
  assert.deepEqual(cell, {
    ...{ row: 1, column: 0, fill: 'ink' },
    marks: [{ start: 0, end: 2, highlight: 'spark' }],
  });
});

test('other words in a cell are plain again; heights last as long as the rows they are for', () => {
  const heights = [0.2, 0.5, 0.3];
  const cells = [
    { row: 1, column: 1, fill: 'panel', marks: [{ start: 0, end: 1, bold: true }] },
    { row: 2, column: 1, marks: [{ start: 0, end: 1, bold: true }] },
  ];
  const table = changed(grid, { op: 'table', rows: grid.rows, heights, cells });
  assert.deepEqual(table.heights, heights);
  const rows = grid.rows.map((row) => row.map((text) => (text === '1,246' ? '1,300' : text)));
  const next = changed(table, { op: 'table', rows });
  assert.deepEqual(next.cells, [{ row: 1, column: 1, fill: 'panel' }, cells[1]]);
  assert.deepEqual(next.heights, heights);
  assert.equal(changed(next, { op: 'table', rows: rows.slice(1) }).heights, undefined);
});
