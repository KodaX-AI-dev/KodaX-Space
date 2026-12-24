import assert from 'node:assert/strict';
import test from 'node:test';
import { SheetCalc } from './sheet-calc.js';
import { applySheetChanges, sheetChangeSchema } from './sheet-changes.js';
import { chartData, filterWords, hiddenRows, mixedColor, ruledLooks } from './sheet-rules.js';
import type { SheetBook } from './sheets.js';

const book = (...changes: readonly object[]): SheetBook =>
  applySheetChanges(
    {
      ...{ version: 1, title: '表', style: 'blue', looks: [{}] },
      tabs: [{ id: 's1', name: '表', shape: 0, cells: [] }],
    },
    [
      {
        op: 'table',
        columns: [{ name: '人' }, { name: '状态' }, { name: '数', format: 'money0' }],
        rows: [
          ['甲', '完成', 10],
          ['乙', '逾期', 30],
          ['丙', '完成', '=C2+10'],
          ['丁', '', 40],
        ],
      },
      ...changes,
    ].map((one) => sheetChangeSchema.parse({ tab: 's1', ...one })),
  );

test('rules pick out cells by their value, by their place among the others, and by a formula', () => {
  const rule = (one: object) => ({ op: 'rule', rule: { range: 'C2:C5', ...one } });
  const fill = { fill: '#FF0000' };
  const picked = (when: object): number[] => {
    const calc = new SheetCalc(book(rule({ when, look: fill })));
    const look = ruledLooks(calc, 0);
    return [1, 2, 3, 4].filter((r) => look(r, 2)?.fill === '#FF0000');
  };
  assert.deepEqual(picked({ is: 'gt', value: 20 }), [2, 4]);
  assert.deepEqual(picked({ is: 'between', value: 10, to: 20 }), [1, 3]);
  assert.deepEqual(picked({ is: 'top', value: 1 }), [4]);
  assert.deepEqual(picked({ is: 'below' }), [1, 3]);
  assert.deepEqual(picked({ is: 'ge', value: '=$C$3' }), [2, 4]);
  const words = new SheetCalc(
    book({ op: 'rule', rule: { range: 'B2:B5', when: { is: 'twice' }, look: { bold: true } } }),
  );
  assert.deepEqual(
    [1, 2, 3, 4].map((r) => ruledLooks(words, 0)(r, 1)?.bold),
    [true, undefined, true, undefined],
  );
});

test('a formula in a rule goes along row by row', () => {
  const rule = {
    ...{ range: 'C2:C5', look: { bold: true } },
    when: { is: 'between', value: '=C3', to: '=MAX($C$2:$C$5)' },
  };
  const calc = new SheetCalc(book({ op: 'rule', rule }));
  assert.deepEqual(
    [1, 2, 3, 4].map((r) => ruledLooks(calc, 0)(r, 2)?.bold),
    [undefined, true, undefined, true],
  );
});

test('scales and bars show how large a number is', () => {
  const calc = new SheetCalc(
    book({ op: 'rule', rule: { range: 'C2:C5', scale: ['#FFFFFF', '#000000'] } }),
  );
  assert.equal(ruledLooks(calc, 0)(1, 2)!.fill, '#ffffff');
  assert.equal(ruledLooks(calc, 0)(4, 2)!.fill, '#000000');
  assert.equal(mixedColor(['#000000', '#FFFFFF'], 0.5), '#808080');
  const bars = new SheetCalc(book({ op: 'rule', rule: { range: 'C2:C5', bar: '#123456' } }));
  assert.equal(ruledLooks(bars, 0)(1, 2)!.bar!.share, 0.25);
});

test('a filter keeps rows out of sight and says what there is to choose from', () => {
  const one = new SheetCalc(book({ op: 'filter_by', column: 'B', only: ['完成'] }));
  assert.deepEqual([...hiddenRows(one, 0)], [2, 4]);
  const two = new SheetCalc(
    book(
      { op: 'filter_by', column: 'B', only: ['完成'] },
      { op: 'filter_by', column: 'C', when: { is: 'gt', value: 10 } },
    ),
  );
  assert.deepEqual([...hiddenRows(two, 0)].sort(), [1, 2, 4]);
  assert.deepEqual(filterWords(one, 0, 1), [
    { text: '完成', count: 2 },
    { text: '逾期', count: 1 },
    { text: '', count: 1 },
  ]);
});

test('a chart draws what its cells come to, without the rows out of sight', () => {
  const chart = {
    op: 'chart',
    chart: { kind: 'bar', names: 'A2:A5', series: [{ name: '=C1', values: 'C2:C5' }] },
  };
  const all = new SheetCalc(book(chart));
  assert.deepEqual(chartData(all, 0, all.book.tabs[0]!.charts![0]!), {
    names: ['甲', '乙', '丙', '丁'],
    series: [{ name: '数', values: [10, 30, 20, 40], format: '¥#,##0' }],
  });
  const some = new SheetCalc(book(chart, { op: 'filter_by', column: 'B', only: ['完成'] }));
  assert.deepEqual(chartData(some, 0, some.book.tabs[0]!.charts![0]!).names, ['甲', '丙']);
});
