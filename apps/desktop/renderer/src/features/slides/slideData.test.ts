import assert from 'node:assert/strict';
import test from 'node:test';
import type { SlideTable } from '@kodax-space/space-ipc-schema';
import {
  badCells,
  insertLine,
  heightWithout,
  moveBorder,
  moveRow,
  pasteInto,
  removeLines,
  gridChange,
  gridOf,
  pasteCells,
  readNumber,
  type DataElement,
} from './slideData.js';

const box = { x: 0, y: 0, w: 100, h: 100 };
const chart: DataElement = {
  ...box,
  type: 'chart',
  id: 'chart',
  chart: 'bar',
  categories: ['7 月', '8 月'],
  series: [
    { name: '门店', values: [412, 398] },
    { name: '电商', values: [286, 331] },
  ],
};
const table: DataElement = {
  ...box,
  type: 'table',
  id: 'table',
  rows: [['渠道', '收入']],
  size: 20,
};

test('a chart goes to a grid and back unchanged', () => {
  const grid = gridOf(chart);
  assert.deepEqual(grid, [
    ['', '门店', '电商'],
    ['7 月', '412', '286'],
    ['8 月', '398', '331'],
  ]);
  assert.deepEqual(gridChange('p1', chart, grid), {
    op: 'chart',
    page: 'p1',
    element: 'chart',
    categories: chart.categories,
    series: chart.series,
  });
});

test('numbers are read the way people write them', () => {
  const read = ['1,246', '¥41', '62%', '−4.3', '(12)', '', '约 30', '3 成'].map(readNumber);
  assert.deepEqual(read, [1246, 41, 62, -4.3, -12, 0, null, null]);
});

test('cells pasted from a spreadsheet fill the grid from where they are pasted', () => {
  const pasted = pasteCells(
    chart,
    gridOf(chart),
    1,
    0,
    '一月\t1,000\t20\r\n二月\t900\t30\r\n三月\t800\tx\r\n',
  );
  assert.deepEqual(pasted, [
    ['', '门店', '电商'],
    ['一月', '1,000', '20'],
    ['二月', '900', '30'],
    ['三月', '800', 'x'],
  ]);
  // A cell that is no number is pointed out, and nothing half-read reaches the chart.
  assert.deepEqual([...badCells(chart, pasted)], ['3:2']);
  assert.equal(gridChange('p1', chart, pasted), null);
  const wide = pasteCells(table, table.type === 'table' ? table.rows : [], 0, 1, 'a\tb\nc\td');
  assert.deepEqual(wide, [
    ['渠道', 'a', 'b'],
    ['', 'c', 'd'],
  ]);
});

test('what cells look like moves along when rows and columns come and go', () => {
  const styled = {
    ...{ ...box, type: 'table' as const, id: 't', size: 20 },
    rows: [
      ['a', 'b'],
      ['c', 'd'],
      ['e', 'f'],
    ],
    mark: 2,
    widths: [0.5, 0.5],
    cells: [{ row: 1, column: 1, bold: true }],
  };
  const row = insertLine(styled, 'row', 1);
  assert.deepEqual([row.rows[1], row.cells![0]!.row, row.mark], [['', ''], 2, 3]);
  const column = insertLine(styled, 'column', 0);
  assert.deepEqual([column.rows[1], column.cells![0]!.column], [['', 'c', 'd'], 2]);
  assert.equal(Math.round(column.widths!.reduce((sum, width) => sum + width, 0) * 100), 100);
  const less = removeLines(styled, 'row', [1, 1]);
  assert.deepEqual([less.rows.length, less.cells, less.mark], [2, [], 1]);
  assert.equal(removeLines(styled, 'row', [2, 2]).mark, null);
  assert.deepEqual(removeLines(styled, 'column', [0, 0]).widths, [1]);
  assert.deepEqual(moveBorder(styled, 0, 0.1), [0.6, 0.4]);
  // A column never closes altogether.
  assert.ok(moveBorder(styled, 0, 5)[1]! > 0.03);
});

const joined: SlideTable = {
  ...{ ...box, type: 'table', id: 't', size: 20 },
  rows: [
    ['a', 'b', 'c'],
    ['big', '', 'd'],
    ['', '', 'e'],
  ],
  heights: [0.2, 0.3, 0.5],
  cells: [{ row: 1, column: 0, rowSpan: 2, colSpan: 2 }],
};

test('a joined cell grows with a line put into it, and goes on without one taken out', () => {
  const inside = insertLine(joined, 'row', 2);
  assert.deepEqual(inside.cells, [{ row: 1, column: 0, rowSpan: 3, colSpan: 2 }]);
  assert.equal(inside.heights!.length, 4);
  assert.deepEqual(insertLine(joined, 'row', 1).cells![0]!.row, 2);
  assert.deepEqual(insertLine(joined, 'column', 2).cells, joined.cells);

  // Its first row goes, its words stay.
  const less = removeLines(joined, 'row', [1, 1]);
  assert.deepEqual(less.rows, [
    ['a', 'b', 'c'],
    ['big', '', 'e'],
  ]);
  assert.deepEqual(less.cells, [{ row: 1, column: 0, colSpan: 2 }]);
  assert.deepEqual(
    less.heights!.map((height) => Math.round(height * 100)),
    [29, 71],
  );
  assert.equal(heightWithout(joined, [1, 1]), 70);
  const narrow = removeLines(joined, 'column', [0, 0]);
  assert.deepEqual(
    [narrow.rows[1], narrow.cells],
    [['big', 'd'], [{ row: 1, column: 0, rowSpan: 2 }]],
  );
  assert.deepEqual(removeLines(joined, 'row', [1, 2]).cells, []);
});

test('one row gets taller and the table with it, but never lower than its words', () => {
  assert.deepEqual(moveRow([20, 30, 50], 1, 100, 12), { h: 200, heights: [0.1, 0.65, 0.25] });
  assert.deepEqual(moveRow([20, 30, 50], 1, -100, 25).h, 95);
});

test('pasted cells are all seen, so a joined one under them comes apart', () => {
  const pasted = pasteInto(joined, 2, 1, 'x\ty\n');
  assert.deepEqual(pasted.rows[2], ['', 'x', 'y']);
  assert.deepEqual(pasted.cells, []);
  assert.deepEqual(pasteInto(joined, 0, 0, 'x\ty').cells, joined.cells);
});
