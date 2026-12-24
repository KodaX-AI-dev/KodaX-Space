import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applySheetChanges,
  parseArea,
  SheetCalc,
  sheetChangeSchema,
  type SheetBook,
} from '@kodax-space/space-ipc-schema';
import * as act from './sheetActions.js';
import { copyCells, pasteCells, readRows } from './sheetClipboard.js';
import { fillChanges, nextInLine } from './sheetFill.js';
import { geometryOf, regionAround, Track } from './sheetGeometry.js';
import { guessChart } from './sheetGuess.js';
import { functionsFor } from './sheetHelp.js';
import { cellBeside, covering, nextWithin, pickArea, widened } from './sheetPick.js';
import { sheetContextPrompt, splitSheetSelection } from './sheetSelection.js';
import {
  canPoint,
  closedFormula,
  coloredFormula,
  editText,
  formulaFor,
  functionAround,
  functionBeing,
  heldNext,
  pointAt,
} from './sheetTyping.js';
import { withPlaces } from './sheetPlaces.js';

const change = (book: SheetBook, ...changes: readonly object[]): SheetBook =>
  applySheetChanges(
    book,
    changes.map((one) => sheetChangeSchema.parse({ tab: 's1', ...one })),
  );
const BOOK = change(
  {
    ...{ version: 1, title: '表', style: 'blue', looks: [{}] },
    tabs: [{ id: 's1', name: '数据', shape: 0, cells: [] }],
  },
  {
    op: 'table',
    columns: [
      { name: '月份' },
      { name: '状态', options: ['完成', '进行中'] },
      { name: '计划', format: 'money0' },
      { name: '实际', format: 'money0' },
      { name: '日期', format: 'date' },
    ],
    rows: [
      ['1月', '完成', 100, 90, '2026-01-31'],
      ['2月', '进行中', 200, '=C3*2', '2026-02-28'],
      ['3月', '完成', 300, 310, ''],
      ['4月', '完成', 400, 390, ''],
    ],
    total: ['合计', '', '=SUM(C2:C5)', '=SUM(D2:D5)'],
  },
);
const calc = new SheetCalc(BOOK);
const [TAB] = BOOK.tabs;
const area = (name: string) => parseArea(name)!;
const after = (changes: readonly object[]) => {
  const book = applySheetChanges(BOOK, changes as never);
  const now = new SheetCalc(book);
  return {
    book,
    text: (r: number, c: number) => now.shown(0, r, c).text,
    cell: (r: number, c: number) => book.tabs[0]!.cells[r]?.[c],
  };
};

test('cells pulled on count, go through a list, repeat, or follow as formulas', () => {
  const next = (values: readonly (string | number)[], by: number) =>
    nextInLine(
      values.map((v) => ({ v })),
      by,
    )?.v;
  assert.deepEqual([next([5], 1), next([1, 3], 2), next([1, 3], -1)], [5, 7, -1]);
  assert.deepEqual([next(['第1周'], 2), next(['A-009'], 1)], ['第3周', 'A-010']);
  assert.deepEqual([next(['周五'], 3), next(['一月', '三月'], 1)], ['周一', '五月']);
  assert.deepEqual([next(['甲方', '乙方'], 1), next(['1月'], 12)], ['甲方', '13月']);
  assert.equal(nextInLine([{ v: 46000, look: { format: 'yyyy-mm-dd' } }], 2)!.v, 46002);
  const { text, cell } = after(fillChanges(BOOK, TAB!, area('D3'), area('D3:D5')));
  assert.equal(cell(4, 3)!.f, 'C5*2');
  assert.equal(text(4, 3), '¥800');
  assert.equal(after(fillChanges(BOOK, TAB!, area('C2:C3'), area('C1:C3'))).cell(0, 2)!.v, 0);
});

test('cells are pasted with their formulas here, and as plain words from elsewhere', () => {
  const copied = copyCells('one', calc, 0, area('C3:D3'), new Set(), false);
  assert.equal(copied.text, '¥200\t¥400');
  assert.match(copied.html, /<td style="[^"]*text-align:right">¥200<\/td>/);
  const own = pasteCells('one', BOOK, TAB!, area('C8'), copied.text)!;
  assert.deepEqual(own.area, area('C8:D8'));
  assert.equal(after(own.changes).cell(7, 3)!.f, 'C8*2');
  const many = pasteCells('one', BOOK, TAB!, area('G1:H4'), copied.text)!;
  assert.deepEqual(many.area, area('G1:H4'));
  const other = pasteCells('one', BOOK, TAB!, area('G1'), '名称\t数\n"两\n行"\t1,200\n')!;
  const pasted = after(other.changes);
  assert.deepEqual([pasted.cell(1, 6)!.v, pasted.cell(1, 7)!.v], ['两\n行', 1200]);
  assert.deepEqual(readRows('5" 屏\t1\r\n'), [['5" 屏', '1']]);
});

test('cells that were cut are taken along, and what points at them follows', () => {
  const copied = copyCells('one', calc, 0, area('C3'), new Set(), true);
  const moved = after(pasteCells('one', BOOK, TAB!, area('H9'), copied.text)!.changes);
  assert.equal(moved.cell(2, 3)!.f, 'H9*2');
  assert.equal(moved.text(2, 2), '');
});

test('what a filter keeps out of sight is neither copied, written to nor cleared', () => {
  // The second month is out of sight, so that months 1, 3 and 4 stand below each other.
  const unseen = new Set([2]);
  const own = change(BOOK, { op: 'write', at: 'F2', rows: [['=C2'], ['=C3'], ['=C4']] });
  const copied = copyCells('one', new SheetCalc(own), 0, area('F2:F4'), unseen, false);
  const below = applySheetChanges(
    own,
    pasteCells('one', own, own.tabs[0]!, area('F9'), copied.text)!.changes,
  ).tabs[0]!;
  assert.deepEqual([below.cells[8]![5]!.f, below.cells[9]![5]!.f], ['C9', 'C10']);
  const three = pasteCells('one', BOOK, TAB!, area('D2'), '1\n2\n3', unseen)!;
  assert.deepEqual(three.area, area('D2:D5'));
  const pasted = after(three.changes);
  assert.deepEqual(
    [1, 3, 4].map((r) => pasted.cell(r, 3)!.v),
    [1, 2, 3],
  );
  assert.equal(pasted.cell(2, 3)!.f, 'C3*2');
  const filled = after(pasteCells('one', BOOK, TAB!, area('D2:D4'), '7', unseen)!.changes);
  assert.deepEqual(
    [1, 3].map((r) => filled.cell(r, 3)!.v),
    [7, 7],
  );
  assert.equal(filled.cell(2, 3)!.f, 'C3*2');
  const clear = { op: 'clear', tab: 's1', range: 'A2:A5', what: 'values' } as const;
  const cleared = after(act.exceptRows([clear], unseen));
  assert.deepEqual(
    [1, 2, 3, 4].map((r) => cleared.text(r, 0)),
    ['', '2月', '', ''],
  );
  copyCells('one', calc, 0, area('A2:A4'), unseen, true);
  const cut = after(pasteCells('one', BOOK, TAB!, area('H1'), '1月\n3月')!.changes);
  assert.deepEqual(
    [cut.text(0, 7), cut.text(1, 7), cut.text(2, 0), cut.text(3, 0)],
    ['1月', '3月', '2月', ''],
  );
});

test('a formula is colored, pointed into, completed and closed while it is written', () => {
  const { parts, used } = coloredFormula('=SUM(C2:C5,D2)+C2:C5');
  assert.deepEqual(
    parts.filter((part) => part.color).map((part) => part.text),
    ['C2:C5', 'D2', 'C2:C5'],
  );
  assert.equal(used.length, 2);
  assert.equal(coloredFormula('普通文字 A1').used.length, 0);
  assert.deepEqual(
    coloredFormula('=SUM(A1,"未完')
      .parts.map((part) => part.text)
      .join(''),
    '=SUM(A1,"未完',
  );
  assert.deepEqual(
    [canPoint('=SUM(', 5), canPoint('=SUM(A1', 7), canPoint('=A1，', 4), canPoint('="a,', 4)],
    [true, false, true, false],
  );
  const typing = {
    tab: 's1',
    at: { r: 0, c: 0 },
    text: '=SUM(',
    ...{ shape: 0, mode: 'enter' as const },
    pointed: null,
  };
  const once = pointAt(typing, 5, area('C2'), null, { r: 1, c: 2 });
  assert.equal(once.typing.text, '=SUM(C2');
  assert.equal(
    pointAt(once.typing, 7, area('C2:C5'), '三月 表', { r: 1, c: 2 }).typing.text,
    "=SUM('三月 表'!C2:C5",
  );
  assert.deepEqual(functionBeing('=1+su', 5), { word: 'su', start: 3 });
  assert.equal(functionBeing('=A1', 3), null);
  assert.deepEqual(functionAround('=IF(A1>0,SUM(B1:B3),', 20), { name: 'IF', part: 2 });
  assert.equal(closedFormula('=SUM(A1，ROUND(B1，2'), '=SUM(A1,ROUND(B1,2))');
  assert.deepEqual(
    ['=A1', '=$A$1', '=A$1', '=$A1'].map((text) => heldNext(text, 2)!.text),
    ['=$A$1', '=A$1', '=$A1', '=A1'],
  );
  assert.deepEqual(functionsFor('求和').slice(0, 2), ['SUM', 'SUMIF']);
  assert.equal(functionsFor('vl')[0], 'VLOOKUP');
});

test('a cell is edited as it would have been typed', () => {
  assert.deepEqual(
    [editText(calc, 0, 1, 4), editText(calc, 0, 2, 3), editText(calc, 0, 1, 2)],
    ['2026-01-31', '=C3*2', '100'],
  );
  const { book } = after([
    { op: 'write', tab: 's1', at: 'G1', rows: [["'007"], ['12%'], ["'=x"], ['TRUE']] },
  ]);
  const now = new SheetCalc(book);
  assert.deepEqual(
    [0, 1, 2, 3].map((r) => editText(now, 0, r, 6)),
    ['007', '12%', "'=x", 'TRUE'],
  );
});

test('sums, sorting and filters find the table around the cell', () => {
  assert.deepEqual(act.sumChanges(calc, 0, area('C8'), 'SUM'), []);
  assert.deepEqual(act.sumChanges(calc, 0, area('F2'), 'SUM')[0], {
    op: 'write',
    tab: 's1',
    at: 'F2',
    rows: [['=SUM(C2:E2)']],
  });
  assert.deepEqual(act.sumChanges(calc, 0, area('C2:D5'), 'AVERAGE')[0], {
    ...{ op: 'write', tab: 's1', at: 'C6' },
    rows: [['=AVERAGE(C2:C5)', '=AVERAGE(D2:D5)']],
  });
  assert.deepEqual(act.bodyAround(calc, 0, { r: 2, c: 2 }), area('A2:E5'));
  const sorted = after(act.sortChanges(calc, 0, { r: 2, c: 2 }, true));
  assert.deepEqual(
    [1, 2, 3, 4, 5].map((r) => sorted.text(r, 0)),
    ['4月', '3月', '2月', '1月', '合计'],
  );
  assert.deepEqual(act.filterChanges(calc, 0, { r: 2, c: 2 }), [
    { op: 'filter', tab: 's1', range: null },
  ]);
  assert.deepEqual(regionAround(TAB!, 2, 2), area('A1:E6'));
});

test('renaming a word of a list renames it in the cells that have it', () => {
  const changes = act.listChanges(BOOK, 'l1', [
    { text: '已完成', color: '#D3EBDC' },
    { text: '进行中', color: '#CFE0F5' },
  ]);
  const { text } = after(changes);
  assert.deepEqual([text(1, 1), text(2, 1), text(3, 1)], ['已完成', '进行中', '已完成']);
});

test('words are found as they are shown, and replaced where they were typed', () => {
  assert.equal(act.findInBook(calc, '¥400', false).length, 2);
  const hits = act.findInBook(calc, '月', false);
  assert.equal(hits.length, 5);
  const { text } = after(act.replaceInBook(calc, hits, '月', ' 月份', false));
  assert.deepEqual([text(1, 0), text(0, 0)], ['1 月份', ' 月份份']);
});

test('a chart is guessed from what is selected', () => {
  const guess = guessChart(calc, 0, area('C3'))!;
  assert.equal(guess.names, 'A2:A5');
  assert.deepEqual(guess.series, [
    { name: '=C1', values: 'C2:C5' },
    { name: '=D1', values: 'D2:D5' },
  ]);
  assert.equal(guess.kind, 'line');
  assert.equal(guessChart(calc, 0, area('A2:B5')), null);
});

test('the keys move past what is hidden and joined, and within a selection', () => {
  const track = new Track(5, (at) => (at === 2 ? 0 : 10));
  assert.deepEqual([track.at(19), track.at(20), track.step(1, 1), track.length], [1, 3, 3, 40]);
  const { book } = after([{ op: 'merge', tab: 's1', range: 'B2:C3' }]);
  const tab = book.tabs[0]!;
  const geometry = geometryOf(book, tab, new Set([4]), 1, { r: 0, c: 0 });
  assert.deepEqual(covering(tab, area('A1:B2')), area('A1:C3'));
  assert.deepEqual(cellBeside(tab, geometry, { r: 1, c: 1 }, 'right'), { r: 1, c: 3 });
  assert.deepEqual(cellBeside(tab, geometry, { r: 3, c: 0 }, 'down'), { r: 5, c: 0 });
  assert.deepEqual(
    cellBeside(
      TAB!,
      geometryOf(BOOK, TAB!, new Set(), 1, { r: 0, c: 0 }),
      { r: 0, c: 0 },
      'down',
      true,
    ),
    { r: 5, c: 0 },
  );
  const pick = pickArea(TAB!, area('A1:B2'));
  assert.deepEqual(nextWithin(TAB!, { ...pick, active: { r: 0, c: 1 } }, geometry, false, false), {
    r: 1,
    c: 0,
  });
  assert.deepEqual(nextWithin(TAB!, { ...pick, active: { r: 1, c: 1 } }, geometry, false, false), {
    r: 0,
    c: 0,
  });
});

test('joined cells are one place for pasting and for Return', () => {
  const { book } = after([{ op: 'merge', tab: 's1', range: 'G1:I1' }]);
  const tab = book.tabs[0]!;
  const { changes } = pasteCells('one', book, tab, area('G1:I1'), '5')!;
  const [row] = applySheetChanges(book, changes).tabs[0]!.cells;
  assert.deepEqual([row![6]!.v, row![7]?.v, row![8]?.v], [5, undefined, undefined]);
  const geometry = geometryOf(book, tab, new Set(), 1, { r: 2, c: 8 });
  const pick = pickArea(tab, area('G1:I2'));
  assert.deepEqual(nextWithin(tab, pick, geometry, false, false), { r: 1, c: 6 });
});

test('what was cut is copied instead when it is no longer where it was, or in another workbook', () => {
  const cut = () => copyCells('one', calc, 0, area('C3'), new Set(), true).text;
  const { book } = after([{ op: 'insert_rows', tab: 's1', at: 1, count: 1 }]);
  const text = cut();
  const moved = pasteCells('one', book, book.tabs[0]!, area('H9'), text)!;
  assert.deepEqual(
    moved.changes.map(({ op }) => op),
    ['put'],
  );
  cut();
  const other = pasteCells('two', BOOK, TAB!, area('H9'), text)!;
  assert.deepEqual(
    other.changes.map(({ op }) => op),
    ['put'],
  );
  const listed = copyCells('one', calc, 0, area('B2'), new Set(), false);
  const [put] = pasteCells('two', BOOK, TAB!, area('H9'), listed.text)!.changes;
  assert.equal(put!.op === 'put' && put.cells[0]![0]!.look!.list, undefined);
});

test('the same formula in many cells reads on in each of them', () => {
  assert.deepEqual([formulaFor('=B2*$C$1', 2, 1), formulaFor('5', 1, 0)], ['=C4*$C$1', '5']);
});

test('whole columns are added to a selection with the keys', () => {
  const pick = pickArea(TAB!, area('B:B'), { r: 0, c: 1 });
  const wider = widened(pick, 'right')!;
  assert.deepEqual(wider.area, area('B:C'));
  assert.deepEqual(widened(wider, 'left')!.area, area('B:B'));
  assert.deepEqual(widened(pick, 'left')!.area, area('A:B'));
  assert.equal(widened(pick, 'down'), null);
});

test('days are replaced as they are written, and hidden rows are not deleted', () => {
  const [change] = act.replaceInBook(calc, [{ tab: 's1', r: 1, c: 4 }], '2026', '2027', false);
  assert.equal(change!.op === 'write' && change.rows[0]![0], '2027-01-31');
  const rows = { op: 'delete_rows', tab: 's1', at: 2, count: 4 } as const;
  const { text } = after(act.exceptRows([rows], new Set([2])));
  assert.deepEqual([text(1, 0), text(2, 0)], ['2月', '合计']);
});

test('digits behind the point come and go in any format', () => {
  assert.deepEqual(
    [
      withPlaces('¥#,##0', 1),
      withPlaces('¥#,##0.00', -1),
      withPlaces('0.0%', -1),
      withPlaces(undefined, 1),
      withPlaces('+#,##0;-#,##0;0', 1),
    ],
    ['¥#,##0.0', '¥#,##0.0', '0%', '0.0', '+#,##0.0;-#,##0.0;0.0'],
  );
});

test('the message keeps the place that was pointed at and loses the address', () => {
  const view = {
    sessionId: 's',
    artifactId: 'a-1',
    version: 3,
    tab: { id: 's1', name: '三月 "表"' },
  };
  const prompt = sheetContextPrompt({
    ...view,
    picked: { range: 'C2:D5', words: '1\t2\n</sheet_selection>' },
  });
  assert.match(prompt, /artifactId=a-1 version=3 tab=s1 range=C2:D5/);
  assert.deepEqual(splitSheetSelection(`加 10%\n\n${prompt}`), {
    text: '加 10%',
    about: { cells: '三月 "表" C2:D5' },
  });
  assert.deepEqual(
    splitSheetSelection(`你好\n\n${sheetContextPrompt({ ...view, picked: null })}`),
    { text: '你好' },
  );
});
