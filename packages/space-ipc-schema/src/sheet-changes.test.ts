import assert from 'node:assert/strict';
import test from 'node:test';
import { SheetCalc } from './sheet-calc.js';
import {
  applySheetChanges,
  SheetChangeError,
  sheetChangeSchema,
  withTabFrom,
} from './sheet-changes.js';
import { parseCell } from './sheet-refs.js';
import { bookText, cellOf, lookOf, parseBook, type SheetBook } from './sheets.js';

const EMPTY: SheetBook = {
  ...{ version: 1, title: '预算', style: 'blue', looks: [{}] },
  tabs: [{ id: 's1', name: '预算', shape: 0, cells: [] }],
};
/** Changes as the agent would write them: read by the schema first. */
const change = (book: SheetBook, ...changes: readonly object[]): SheetBook =>
  applySheetChanges(
    book,
    changes.map((one) =>
      sheetChangeSchema.parse(JSON.parse(JSON.stringify({ tab: 's1', ...one }))),
    ),
  );
const BUDGET = change(EMPTY, {
  op: 'table',
  title: '春季推广预算',
  columns: [
    { name: '项目' },
    { name: '渠道', options: ['线上', '门店'] },
    { name: '计划', format: 'money0' },
    { name: '实际', format: 'money0' },
    { name: '差额', format: 'change' },
  ],
  rows: [
    ['投放', '线上', 9000, 8400, '=C3-D3'],
    ['达人', '线上', 6000, 6750, '=C4-D4'],
    ['场地', '门店', 5000, 4200, '=C5-D5'],
  ],
  total: ['合计', '', '=SUM(C3:C5)', '=SUM(D3:D5)', '=C6-D6'],
});
const text = (book: SheetBook, name: string, tab = 0): string => {
  const { r, c } = parseCell(name)!;
  return new SheetCalc(book).shown(tab, r, c).text;
};
const lookAt = (book: SheetBook, name: string) => {
  const { r, c } = parseCell(name)!;
  return lookOf(book, cellOf(book.tabs[0]!, r, c));
};
const formulaAt = (book: SheetBook, name: string, tab = 0): string | undefined => {
  const { r, c } = parseCell(name)!;
  return cellOf(book.tabs[tab]!, r, c)?.f;
};
const refused = (act: () => unknown, words: RegExp): void =>
  assert.throws(act, (error) => error instanceof SheetChangeError && words.test(error.message));

test('a table comes with its names, looks, totals, filter and held rows', () => {
  assert.equal(text(BUDGET, 'A1'), '春季推广预算');
  assert.equal(text(BUDGET, 'C2'), '计划');
  assert.equal(text(BUDGET, 'E4'), '-750');
  assert.equal(text(BUDGET, 'C6'), '¥20,000');
  assert.deepEqual(lookAt(BUDGET, 'A2'), { bold: true, fill: 'head', color: 'onhead' });
  assert.equal(lookAt(BUDGET, 'C2').align, 'right');
  assert.deepEqual(BUDGET.lists, {
    l1: [
      { text: '线上', color: BUDGET.lists!.l1![0]!.color },
      { text: '门店', color: BUDGET.lists!.l1![1]!.color },
    ],
  });
  const [tab] = BUDGET.tabs;
  assert.deepEqual([tab!.freeze, tab!.filter], [{ rows: 2, columns: 0 }, { range: 'A2:E5' }]);
  assert.ok(tab!.widths![0]! >= 72);
  assert.deepEqual(parseBook(bookText(BUDGET)), BUDGET);
});

test('what is typed keeps the look of the cell, and brings a format where there is none', () => {
  const next = change(BUDGET, {
    op: 'write',
    at: 'C3',
    rows: [
      ['9,500', null],
      [null, ''],
    ],
  });
  assert.equal(text(next, 'C3'), '¥9,500');
  assert.equal(text(next, 'D3'), '¥8,400');
  assert.equal(text(next, 'D4'), '');
  assert.equal(text(next, 'E3'), '+1,100');
  const days = change(BUDGET, { op: 'write', at: 'G2', rows: [['2026-12-24'], ['12%'], ['=1/0']] });
  assert.deepEqual(
    ['G2', 'G3', 'G4'].map((name) => text(days, name)),
    ['2026-12-24', '12%', '#DIV/0!'],
  );
  refused(() => change(BUDGET, { op: 'write', at: 'G2', rows: [['=SUM(A1']] }), /cannot be read/);
  refused(() => change(BUDGET, { op: 'write', at: '第一格', rows: [[1]] }), /is not a cell/);
  refused(() => change(BUDGET, { op: 'clear', tab: '缺的', range: 'A1' }), /does not exist/);
});

test('a table can be named by its name, and one bad change undoes them all', () => {
  assert.equal(
    text(change(BUDGET, { op: 'write', tab: '预算', at: 'A3', rows: [['广告']] }), 'A3'),
    '广告',
  );
  refused(
    () =>
      change(BUDGET, { op: 'write', at: 'A3', rows: [['广告']] }, { op: 'remove_tab', tab: 's1' }),
    /at least one table/,
  );
  assert.equal(text(BUDGET, 'A3'), '投放');
});

test('formats, borders, lists and ticks are laid over what is there', () => {
  const next = change(
    BUDGET,
    { op: 'format', range: 'C3:D5', format: '#,##0.00', bold: true, fill: '#FFEEAA' },
    { op: 'border', range: 'A3:B4', sides: 'outer', weight: 'medium' },
    { op: 'options', range: 'F3:F5', options: ['已完成', '进行中'] },
    { op: 'check', range: 'G3:G5' },
  );
  assert.equal(text(next, 'C3'), '9,000.00');
  assert.deepEqual(lookAt(next, 'A3').edges, {
    top: { weight: 'medium' },
    left: { weight: 'medium' },
  });
  assert.equal(next.lists![lookAt(next, 'F4').list!]![0]!.text, '已完成');
  assert.deepEqual(lookAt(next, 'G5'), { check: true, align: 'center' });
  const plain = change(next, { op: 'format', range: 'C3:D5', bold: null, fill: null });
  assert.deepEqual(lookAt(plain, 'C3'), { format: '#,##0.00' });
  assert.deepEqual(lookAt(change(next, { op: 'clear', range: 'C3', what: 'look' }), 'C3'), {});
});

test('formulas, looks, charts, rules and comments follow rows and columns', () => {
  const full = change(
    BUDGET,
    { op: 'add_tab', name: '汇总', tab: undefined },
    { op: 'write', tab: 's2', at: 'A1', rows: [['=SUM(预算!C3:C5)', '=预算!E6']] },
    {
      op: 'chart',
      chart: { kind: 'bar', names: 'A3:A5', series: [{ name: '=C2', values: 'C3:C5' }] },
    },
    {
      op: 'rule',
      rule: { range: 'E3:E5', when: { is: 'lt', value: 0 }, look: { fill: '#F8D0CB' } },
    },
    { op: 'comment', range: 'C4', text: '核对一下' },
    { op: 'size', sizes: { '4': 40, F: 200 } },
  );
  const next = change(full, { op: 'insert_rows', at: 4, count: 2 });
  const [tab, sum] = next.tabs;
  assert.equal(formulaAt(next, 'C8'), 'SUM(C3:C7)');
  assert.equal(formulaAt(next, 'E7'), 'C7-D7');
  assert.equal(sum!.cells[0]![0]!.f, 'SUM(预算!C3:C7)');
  assert.equal(sum!.cells[0]![1]!.f, '预算!E8');
  assert.equal(tab!.charts![0]!.names, 'A3:A7');
  assert.equal(tab!.rules![0]!.range, 'E3:E7');
  assert.equal(tab!.filter!.range, 'A2:E7');
  assert.equal(next.comments![0]!.range, 'C6');
  assert.deepEqual(tab!.heights, { 5: 40 });
  assert.equal(lookAt(next, 'C4').format, '¥#,##0');
  assert.equal(tab!.shape, 1);

  const less = change(full, { op: 'delete_columns', at: 'B' });
  assert.equal(formulaAt(less, 'D3'), 'B3-C3');
  assert.equal(less.tabs[1]!.cells[0]![0]!.f, 'SUM(预算!B3:B5)');
  assert.deepEqual(less.tabs[0]!.widths![4], 200);
  const lost = change(full, { op: 'delete_rows', at: 6 });
  assert.equal(lost.tabs[1]!.cells[0]![1]!.f, '#REF!');
});

test('rows are put in order with their formulas, and the empty ones last', () => {
  const next = change(
    BUDGET,
    { op: 'write', at: 'D4', rows: [['']] },
    { op: 'sort', range: 'A3:E5', by: [{ column: 'D', down: true }] },
  );
  assert.deepEqual(
    ['A3', 'A4', 'A5'].map((name) => text(next, name)),
    ['投放', '场地', '达人'],
  );
  assert.equal(formulaAt(next, 'E4'), 'C4-D4');
  assert.equal(text(next, 'E4'), '+800');
});

test('cells taken elsewhere are followed by what points at them', () => {
  const next = change(BUDGET, { op: 'move', from: 'C3:D5', to: 'G10' });
  assert.equal(formulaAt(next, 'E3'), 'G10-H10');
  assert.equal(formulaAt(next, 'C6'), 'SUM(G10:G12)');
  assert.equal(text(next, 'G10'), '¥9,000');
  assert.equal(text(next, 'C3'), '');
});

test('joined cells keep the first of what is in them', () => {
  const next = change(BUDGET, { op: 'merge', range: 'A3:B4' });
  assert.deepEqual(next.tabs[0]!.merges, ['A3:B4']);
  assert.deepEqual([text(next, 'A3'), text(next, 'B3'), text(next, 'A4')], ['投放', '', '']);
  refused(
    () => change(next, { op: 'sort', range: 'A3:E5', by: [{ column: 'A' }] }),
    /taken? them apart/,
  );
  assert.deepEqual(change(next, { op: 'unmerge', range: 'A3' }).tabs[0]!.merges, []);
});

test('tables come, go and are renamed with the formulas that name them', () => {
  const two = change(
    BUDGET,
    {
      op: 'add_tab',
      tab: undefined,
      name: '汇总',
      plan: { about: '按渠道', columns: [{ name: '渠道' }] },
    },
    { op: 'write', tab: 's2', at: 'A1', rows: [['=预算!C3']] },
  );
  assert.equal(two.tabs[1]!.plan, undefined);
  assert.equal(
    change(two, { op: 'rename_tab', name: '三月 预算' }).tabs[1]!.cells[0]![0]!.f,
    "'三月 预算'!C3",
  );
  refused(() => change(two, { op: 'rename_tab', name: '汇总' }), /two tables/);
  refused(() => change(two, { op: 'rename_tab', name: 'a/b' }), /cannot have/);
  assert.equal(text(change(two, { op: 'remove_tab' }), 'A1'), '#REF!');
  const planned = change(BUDGET, {
    op: 'add_tab',
    tab: undefined,
    name: '明细',
    plan: { about: '', columns: [] },
  });
  assert.deepEqual(
    change({ ...planned, planning: true }, { op: 'finish', tab: undefined }).tabs.map(
      (tab) => tab.name,
    ),
    ['预算'],
  );
});

test('one table can be put back without touching the others', () => {
  const two = change(BUDGET, { op: 'add_tab', tab: undefined, name: '汇总' });
  const later = change(
    two,
    { op: 'format', range: 'A3', fill: '#123456' },
    { op: 'write', at: 'A3', rows: [['改了']] },
    { op: 'write', tab: 's2', at: 'A1', rows: [['另一张']] },
  );
  const back = withTabFrom(later, two, 's1');
  assert.equal(text(back, 'A3'), '投放');
  assert.equal(text(back, 'A1', 1), '另一张');
  assert.deepEqual(lookAt(back, 'A3'), lookAt(two, 'A3'));
});

test('a large table is changed quickly', () => {
  const rows = Array.from({ length: 5000 }, (_, r) => [
    `第${r}行`,
    r,
    r * 2,
    `=B${r + 2}+C${r + 2}`,
  ]);
  const start = performance.now();
  const large = change(EMPTY, {
    op: 'table',
    columns: ['名称', '甲', '乙', '合计'].map((name) => ({ name })),
    rows,
  });
  const made = performance.now();
  const next = applySheetChanges(large, [{ op: 'put', tab: 's1', at: 'B3', cells: [[{ v: 7 }]] }]);
  const typed = performance.now();
  assert.equal(new SheetCalc(next).value(0, 2, 3), 9);
  assert.equal(next.tabs[0]!.cells[10], large.tabs[0]!.cells[10]);
  assert.ok(made - start < 2000, `made in ${made - start} ms`);
  assert.ok(typed - made < 60, `one cell in ${typed - made} ms`);
  assert.ok(bookText(large).length < 400_000);
});

test('a row put in above the totals belongs to the table, and everything counts it', () => {
  const book = change(
    BUDGET,
    { op: 'add_tab', name: '汇总', tab: undefined },
    { op: 'write', tab: '汇总', at: 'A1', rows: [["=SUMIF('预算'!B3:B5,\"线上\",'预算'!C3:C5)"]] },
    {
      op: 'chart',
      chart: {
        kind: 'bar',
        at: 'H2',
        names: 'A3:A5',
        series: [{ name: '=C2', values: 'C3:C5' }],
        w: 300,
        h: 200,
      },
    },
    {
      op: 'rule',
      rule: { range: 'E3:E5', when: { is: 'lt', value: 0 }, look: { fill: '#F9D5D3' } },
    },
    { op: 'insert_rows', at: 6, count: 1 },
    { op: 'write', at: 'A6', rows: [['新的', '线上', 1000, 400]] },
  );
  assert.equal(formulaAt(book, 'C7'), 'SUM(C3:C6)');
  assert.equal(formulaAt(book, 'E7'), 'C7-D7');
  assert.equal(formulaAt(book, 'E6'), 'C6-D6');
  assert.equal(text(book, 'E6'), '+600');
  assert.equal(text(book, 'C7'), '¥21,000');
  assert.equal(text(book, 'A1', 1), '¥16,000');
  const [tab] = book.tabs;
  assert.equal(tab!.filter!.range, 'A2:E6');
  assert.equal(tab!.charts![0]!.series[0]!.values, 'C3:C6');
  assert.equal(tab!.rules![0]!.range, 'E3:E6');
});

test('a row put into the middle of a table is worked out as the others are', () => {
  const book = change(BUDGET, { op: 'insert_rows', at: 4, count: 2 });
  assert.equal(formulaAt(book, 'E4'), 'C4-D4');
  assert.equal(formulaAt(book, 'E5'), 'C5-D5');
  assert.equal(formulaAt(book, 'C8'), 'SUM(C3:C7)');
  assert.equal(formulaAt(change(BUDGET, { op: 'insert_rows', at: 3, count: 1 }), 'E3'), undefined);
});

test('rows written on below a table without totals go on it; notes and totals do not', () => {
  const plain = change(BUDGET, { op: 'delete_rows', at: 6, count: 1 });
  const more = change(plain, { op: 'write', at: 'A6', rows: [['新的', '线上', 1000, 400]] });
  assert.equal(more.tabs[0]!.filter!.range, 'A2:E6');
  assert.equal(formulaAt(more, 'E6'), 'C6-D6');
  for (const row of [['备注：含税'], ['合计', '', '=SUM(C3:C5)']]) {
    const other = change(plain, { op: 'write', at: 'A6', rows: [row] });
    assert.equal(other.tabs[0]!.filter!.range, 'A2:E5');
    assert.equal(formulaAt(other, 'E6'), undefined);
  }
});

test('a running total goes as far as its own row when a row is added', () => {
  const book = change(
    EMPTY,
    {
      op: 'table',
      columns: [{ name: '月' }, { name: '收入' }, { name: '累计' }],
      rows: [
        ['1', 5, '=SUM(B$2:B2)'],
        ['2', 6, '=SUM(B$2:B3)'],
        ['3', 7, '=SUM(B$2:B4)'],
      ],
    },
    { op: 'write', at: 'A5', rows: [['4', 8]] },
  );
  assert.deepEqual(
    ['C2', 'C3', 'C4', 'C5'].map((at) => formulaAt(book, at)),
    ['SUM(B$2:B2)', 'SUM(B$2:B3)', 'SUM(B$2:B4)', 'SUM(B$2:B5)'],
  );
});

test('5 is 5% where shares are shown, and 12/25 a day where days are', () => {
  const book = change(
    EMPTY,
    { op: 'write', at: 'A1', rows: [['12%', '2026-01-02', 'x', '12/25']] },
    { op: 'write', at: 'A1', rows: [['5', '12/25', '12/25']] },
  );
  const year = new Date().getFullYear();
  assert.deepEqual(
    ['A1', 'B1', 'C1', 'D1'].map((at) => text(book, at)),
    ['5%', `${year}-12-25`, '12/25', '12/25'],
  );
  assert.equal(text(change(book, { op: 'write', at: 'A1', rows: [['0.3']] }), 'A1'), '30%');
});

test('what is moved takes its charts, rules, filter and comments along', () => {
  const book = change(
    BUDGET,
    {
      op: 'chart',
      chart: { kind: 'bar', names: 'A3:A5', series: [{ name: '=C2', values: 'C3:C5' }] },
    },
    {
      op: 'rule',
      rule: { range: 'E3:E5', when: { is: 'lt', value: '=C3' }, look: { bold: true } },
    },
    { op: 'comment', range: 'C4', text: '核对' },
    { op: 'move', from: 'A2:E6', to: 'B4' },
  );
  const [tab] = book.tabs;
  assert.deepEqual(
    [tab!.charts![0]!.names, tab!.charts![0]!.series[0]],
    ['B5:B7', { name: '=D4', values: 'D5:D7' }],
  );
  assert.deepEqual([tab!.rules![0]!.range, tab!.rules![0]!.when!.value], ['F5:F7', '=D5']);
  assert.deepEqual([tab!.filter!.range, book.comments![0]!.range], ['B4:F7', 'D6']);
  const sum = change(EMPTY, { op: 'write', at: 'A1', rows: [[1, null, '=SUM(A:A)']] });
  assert.equal(formulaAt(change(sum, { op: 'move', from: 'A:A', to: 'F1' }), 'C1'), 'SUM(F:F)');
});

test('the value a rule asks for follows rows and names', () => {
  const book = change(
    BUDGET,
    {
      op: 'rule',
      rule: { range: 'C3:C5', when: { is: 'gt', value: "='预算'!C6" }, look: { bold: true } },
    },
    { op: 'insert_rows', at: 1, count: 1 },
    { op: 'rename_tab', name: '费用' },
  );
  assert.equal(book.tabs[0]!.rules![0]!.when!.value, '=费用!C7');
});

test('a format has to be a name that is known, or a code', () => {
  const dress = (format: string) => change(BUDGET, { op: 'format', range: 'C3', format });
  for (const code of ['#,##0.0"元"', 'yyyy-mm-dd', '[h]:mm', 'h:mm AM/PM', '0.00E+00', '¥0'])
    assert.equal(lookAt(dress(code), 'C3').format, code);
  refused(() => dress('currency'), /"currency" is not a number format; use text, integer/);
});

test('a table from a file, told by its words only, grows as well', () => {
  const rows = [['订单 2026'], ['月份', '数量'], ['1月', 12], ['2月', 30], [null, '=SUM(B3:B4)']];
  const book = change(
    EMPTY,
    { op: 'write', at: 'A1', rows },
    { op: 'insert_rows', at: 5, count: 1 },
    { op: 'write', at: 'A5', rows: [['3月', 8]] },
  );
  assert.deepEqual([formulaAt(book, 'B6'), text(book, 'B6')], ['SUM(B3:B5)', '50']);
});
