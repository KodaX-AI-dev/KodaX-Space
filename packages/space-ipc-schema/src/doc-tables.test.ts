import assert from 'node:assert/strict';
import test from 'node:test';
import { applyDocChanges } from './doc-changes.js';
import { docBlockMarkdown, docMarkdown, parseDocMarkdown } from './doc-markdown.js';
import { docCells, docGrid, docRowCells } from './doc-tables.js';
import { plainWords, type Doc, type DocBlock } from './docs.js';

type Table = Extract<DocBlock, { type: 'table' }>;
const FORM = ['| 申请表 | << | << |', '| 姓名 |  | 照片 |', '| 电话 |  | ^^ |'].join('\n');
const form = (): Table => ({
  ...(parseDocMarkdown(FORM)[0] as Table),
  ...{ id: 'b1', widths: [0.2, 0.5, 0.3], aligns: ['center', 'left', 'center'] },
});
const docOf = (block: DocBlock): Doc => ({
  ...{ version: 1, title: '表', style: 'plain' as Doc['style'], blocks: [block] },
});

test('joined cells are read from their signs and written with them again', () => {
  const table = form();
  assert.deepEqual(table.joins, [
    { row: 0, column: 0, down: 1, across: 3 },
    { row: 1, column: 2, down: 2, across: 1 },
  ]);
  assert.equal(docBlockMarkdown(table), FORM);
  const shown = docCells(table).map((_, row, all) => docRowCells(all, row).length);
  assert.deepEqual(shown, [1, 3, 2]);
  // Other programs get a table without the signs.
  assert.doesNotMatch(docMarkdown([table]), /<<|\^\^/);
});

test('a sign that leads nowhere is no word, and one somebody typed is no sign', () => {
  const [lone] = parseDocMarkdown('| << | ^^ |\n| a | b |') as [Table];
  assert.deepEqual([lone.joins, lone.rows[0]], [undefined, [[], []]]);
  const typed: Table = { type: 'table', id: 'b1', header: false, rows: [[[], [{ text: '^^' }]]] };
  const [again] = parseDocMarkdown(docBlockMarkdown(typed)) as [Table];
  assert.deepEqual([again.joins, again.rows], [undefined, typed.rows]);
});

test('joins that meet or stick out are left out', () => {
  const rows = [
    [[], []],
    [[], []],
  ];
  const joins = [
    { row: 0, column: 0, down: 2, across: 1 },
    { row: 1, column: 0, down: 1, across: 2 },
    { row: 0, column: 1, down: 3, across: 1 },
  ];
  const cells = docCells({ rows, joins });
  assert.deepEqual(
    cells.map((_, row) => docRowCells(cells, row).length),
    [2, 1],
  );
});

test('rows of a web page become a full grid', () => {
  const cell = (text: string, down = 1, across = 1) => ({ runs: [{ text }], down, across });
  const { rows, joins } = docGrid(
    [[cell('a', 2), cell('b', 1, 2)], [cell('c'), cell('d')], [cell('e', 9, 9)]],
    4,
  );
  assert.deepEqual(
    rows.map((row) => row.map(plainWords).join(',')),
    ['a,b,,', ',c,d,', 'e,,,'],
  );
  assert.deepEqual(joins, [
    { row: 0, column: 0, down: 2, across: 1 },
    { row: 0, column: 1, down: 1, across: 2 },
    { row: 2, column: 0, down: 1, across: 4 },
  ]);
});

test('single cells are filled, empty ones too, and the table keeps how it is', () => {
  const table = form();
  table.rows[1]![0] = [{ text: '姓名', bold: true, size: 14 }];
  const cell = (row: number, column: number, text: string) =>
    ({ op: 'cell', block: 'b1', row, column, text }) as const;
  const filled = applyDocChanges(docOf(table), [
    cell(2, 2, '林一'),
    cell(3, 3, '已附'),
    cell(2, 1, '名字'),
  ]).blocks[0] as Table;
  assert.deepEqual(filled.rows[1]![1], [{ text: '林一', size: 14 }]);
  // Any place of a joined cell leads to its words.
  assert.deepEqual(
    filled.rows[1]![2]!.map((run) => run.text),
    ['已附'],
  );
  assert.deepEqual(filled.rows[1]![0], [{ text: '名字', bold: true, size: 14 }]);
  assert.deepEqual([filled.joins, filled.widths], [table.joins, table.widths]);
  assert.throws(
    () => applyDocChanges(docOf(table), [cell(4, 1, 'x')]),
    /3 rows of 3 columns, counted from 1/,
  );

  const title = {
    ...table,
    joins: [{ ...table.joins![0]!, align: 'right' as const }, table.joins![1]!],
  };
  const written = applyDocChanges(docOf(title), [
    { op: 'write', block: 'b1', markdown: FORM.replace('申请表', '登记表') },
  ]).blocks[0] as Table;
  assert.deepEqual(
    [written.widths, written.aligns, written.joins],
    [title.widths, title.aligns, title.joins],
  );
});
