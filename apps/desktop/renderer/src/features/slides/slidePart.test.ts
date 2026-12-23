import assert from 'node:assert/strict';
import test from 'node:test';
import { slidePageStyle, type SlideTable } from '@kodax-space/space-ipc-schema';
import {
  isCell,
  looksNow,
  pickCells,
  tableNow,
  typedChanges,
  useSlidePart,
  type Typing,
} from './slidePart.js';

const table: SlideTable = {
  ...{ type: 'table', id: 't', x: 0, y: 0, w: 100, h: 100, size: 20 },
  rows: [
    ['a', 'b', 'c'],
    ['d', '', 'e'],
  ],
  cells: [
    { row: 1, column: 0, colSpan: 2, fill: 'panel' },
    { row: 0, column: 2, bold: true },
  ],
};
const typing = (text: string, marks: Typing['words']['marks'] = []): Typing => ({
  ...{ words: { text, marks }, start: 0, end: 0 },
  mark: () => false,
});
const typedIn = (row: number, column: number, now: Typing) => {
  pickCells(table, { rows: [row, row], columns: [column, column] });
  const { part, setPart } = useSlidePart.getState();
  assert.ok(part?.kind === 'cells');
  setPart({ ...part, typing: now });
  return useSlidePart.getState().part;
};

test('a joined cell is chosen whole, from wherever it is touched', () => {
  pickCells(table, { rows: [1, 1], columns: [1, 1] });
  const { part } = useSlidePart.getState();
  assert.ok(part?.kind === 'cells');
  assert.deepEqual(
    [part.rows, part.columns],
    [
      [1, 1],
      [0, 1],
    ],
  );
  assert.ok(isCell(table, part));
  assert.ok(!isCell(table, { rows: [0, 0], columns: [0, 1] }));
});

test('what is typed in a cell keeps the looks of the cell, and reaches the deck once', () => {
  const marks = [{ start: 0, end: 1, bold: true }];
  const part = typedIn(1, 0, typing('dd', marks));
  const now = tableNow(table, part);
  assert.equal(now.rows[1]![0], 'dd');
  assert.deepEqual(now.cells!.at(-1), { row: 1, column: 0, colSpan: 2, fill: 'panel', marks });
  assert.deepEqual(typedChanges('p1', table, part), [
    { op: 'table', page: 'p1', element: 't', rows: now.rows, cells: now.cells },
  ]);
  assert.equal(tableNow(now, part), now);
  assert.deepEqual(typedChanges('p1', now, part), []);
});

test('the tools show how the cell looks, or else the table', () => {
  const style = slidePageStyle('noir', { layout: 'table' });
  const part = typedIn(0, 2, typing('c'));
  const { size, bold, align } = looksNow(table, part, style);
  assert.deepEqual({ size, bold, align }, { size: 16, bold: true, align: 'right' });
  assert.equal(looksNow(table, null, style).size, 20);
});
