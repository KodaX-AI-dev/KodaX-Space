import assert from 'node:assert/strict';
import test from 'node:test';
import { SheetCalc } from './sheet-calc.js';
import { daySerial, formatValue, SheetError, typedValue, type SheetValue } from './sheet-format.js';
import { copiedFormula, plainFormula, renamedFormula, shiftedFormula } from './sheet-formula.js';
import { bookText, parseBook, type SheetBook, type SheetCell } from './sheets.js';

type Typed = string | number | boolean | null;
const cellOf = (value: Typed): SheetCell | null =>
  value === null
    ? null
    : typeof value === 'string' && value.startsWith('=')
      ? { f: value.slice(1) }
      : { v: value };
function bookOf(tables: Readonly<Record<string, readonly (readonly Typed[])[]>>): SheetBook {
  return {
    ...{ version: 1, title: '测试', style: 'blue', looks: [{}] },
    tabs: Object.entries(tables).map(([name, rows], at) => ({
      ...{ id: `s${at + 1}`, name, shape: 0 },
      cells: rows.map((row) => row.map(cellOf)),
    })),
  };
}

const TODAY = daySerial(2026, 12, 24);
const SALES = [
  ['月份', '渠道', '计划', '实际'],
  ['一月', '线上', 100, 120],
  ['二月', '门店', 200, 150],
  ['三月', '线上', 300, 330],
  ['四月', '门店', 400, null],
  ['五月', '团购', 500, '待定'],
] as const;
function result(formula: string, rows: readonly (readonly Typed[])[] = SALES): SheetValue {
  const book = bookOf({ 数据: rows, 'By month': [[7, 8]] });
  // The formula stands in the same table, away from what it is about.
  const first = book.tabs[0]!;
  const cells = [...first.cells.map((row) => [...row])];
  while (cells.length < 21) cells.push([]);
  while (cells[20]!.length < 9) cells[20]!.push(null);
  cells[20]![8] = { f: formula };
  const filled = { ...book, tabs: [{ ...first, cells }, book.tabs[1]!] };
  return new SheetCalc(filled, TODAY + 0.5).value(0, 20, 8);
}
const says = (cases: Readonly<Record<string, SheetValue | string>>): void => {
  for (const [formula, wanted] of Object.entries(cases)) {
    const got = result(formula);
    if (got instanceof SheetError) assert.equal(got.code, wanted, formula);
    else if (typeof got === 'number' && typeof wanted === 'number')
      assert.ok(Math.abs(got - wanted) < 1e-6, `${formula}: ${got}, not ${wanted}`);
    else assert.equal(got, wanted, formula);
  }
};

test('signs bind as they do in Excel', () => {
  says({
    '1+2*3': 7,
    '(1+2)*3': 9,
    '-2^2': 4,
    '2^3^2': 64,
    '50%+1': 1.5,
    '"a"&1+1': 'a2',
    '1=1': true,
    '"A"="a"': true,
    '3<>3': false,
    '0.3-0.1-0.2': 0,
    '1/0': '#DIV/0!',
    '"x"+1': '#VALUE!',
    '"12"+1': 13,
    'NOPE(1)': '#NAME?',
    '1+': '#NAME?',
    '缺的!A1': '#REF!',
    "'By month'!B1": 8,
  });
});

test('adding up passes over words and stops at errors', () => {
  says({
    'SUM(C2:C6)': 1500,
    'SUM(D2:D6)': 600,
    'SUM(D:D)': 600,
    'SUM(C2:C6,10,"5")': 1515,
    'AVERAGE(D2:D6)': 200,
    'AVERAGE(D5)': '#DIV/0!',
    'COUNT(D2:D6)': 3,
    'COUNTA(D2:D6)': 4,
    'COUNTBLANK(D2:D6)': 1,
    'MAX(C2:C6)': 500,
    'MIN(D2:D6)': 120,
    'MEDIAN(C2:C6)': 300,
    'LARGE(C2:C6,2)': 400,
    'SMALL(C2:C6,2)': 200,
    'RANK(330,D2:D4)': 1,
    'PRODUCT(C2,2)': 200,
    'SUMPRODUCT(C2:C4,D2:D4)': 141000,
    'SUMPRODUCT((B2:B6="线上")*(C2:C6))': 400,
    'SUBTOTAL(9,C2:C6)': 1500,
    'STDEV(C2:C6)': 158.113883,
    'SUM(IF(C2:C6>200,C2:C6,0))': 1200,
    'SUM(IF(C2:C6>200,1))': 3,
    'C2:C6*2': 200,
    'ROUND(C2:C6,0)': '#VALUE!',
    'PERCENTILE(C2:C6,0.9)': 460,
  });
});

test('a condition is read as people write it', () => {
  says({
    'SUMIF(B2:B6,"线上",C2:C6)': 400,
    'SUMIF(C2:C6,">=300")': 1200,
    'SUMIF(C:C,">=300")': 1200,
    'SUMIFS(C2:C6,B2:B6,"门店",C2:C6,">200")': 400,
    'COUNTIF(B2:B6,"*店")': 2,
    'COUNTIF(B2:B6,"<>线上")': 3,
    'COUNTIF(D2:D6,"")': 1,
    'COUNTIFS(B2:B6,"线上",D2:D6,">200")': 1,
    'AVERAGEIF(B2:B6,"门店",C2:C6)': 300,
    'MAXIFS(C2:C6,B2:B6,"线上")': 300,
    'COUNTIF(C2:C6,C3)': 1,
  });
});

test('things are found in a table', () => {
  says({
    'VLOOKUP("三月",A2:D6,3,FALSE)': 300,
    'VLOOKUP("三月",A2:D6,3,0)': 300,
    'VLOOKUP("六月",A2:D6,3,FALSE)': '#N/A',
    'VLOOKUP("三月",A2:D6,9,FALSE)': '#REF!',
    'IFERROR(VLOOKUP("六月",A2:D6,3,FALSE),"没有")': '没有',
    'XLOOKUP("二月",A2:A6,D2:D6)': 150,
    'XLOOKUP("六月",A2:A6,D2:D6,"无")': '无',
    'XLOOKUP(250,C2:C6,A2:A6,"",-1)': '二月',
    'INDEX(D2:D6,MATCH("三月",A2:A6,0))': 330,
    'MATCH(250,C2:C6,1)': 2,
    'HLOOKUP("计划",A1:D6,3,FALSE)': 200,
    'LOOKUP(250,C2:C6,A2:A6)': '二月',
    'SUM(INDEX(A1:D6,0,3))': 1500,
    'CHOOSE(2,"a","b")': 'b',
    'ROWS(A2:A6)': 5,
  });
});

test('words, days and money', () => {
  says({
    'LEFT("张三丰",1)': '张',
    'MID("20261224",5,2)': '12',
    'RIGHT("abc",2)': 'bc',
    'LEN("你好a")': 3,
    'SUBSTITUTE("a-b-c","-","/")': 'a/b/c',
    'SUBSTITUTE("a-b-c","-","/",2)': 'a-b/c',
    'FIND("b","abc")': 2,
    'TEXT(1234.5,"#,##0.00")': '1,234.50',
    'TEXT(DATE(2026,3,5),"yyyy-mm-dd")': '2026-03-05',
    'TEXTJOIN("、",TRUE,A2:A4)': '一月、二月、三月',
    'TODAY()': TODAY,
    'YEAR(TODAY())': 2026,
    'WEEKDAY(DATE(2026,12,24),2)': 4,
    'EDATE(DATE(2026,1,31),1)': daySerial(2026, 2, 28),
    'EOMONTH(DATE(2026,1,31),0)': daySerial(2026, 1, 31),
    'DATEDIF(DATE(2020,5,20),DATE(2026,5,19),"Y")': 5,
    'DATEDIF("2026-01-15","2026-03-14","M")': 1,
    'NETWORKDAYS(DATE(2026,12,21),DATE(2026,12,27))': 5,
    'WORKDAY(DATE(2026,12,24),2)': daySerial(2026, 12, 28),
    'DATE(2026,12,31)-DATE(2026,12,24)': 7,
    'ROUND(PMT(0.045/12,360,1000000),2)': -5066.85,
    'NPV(0.1,100,100)': 173.553719,
    'IRR({-100,60,60})': 0.130662,
    'ROUND(1.005,2)': 1.01,
    'ROUND(-2.5,0)': -3,
    'ROUNDUP(1.21,1)': 1.3,
    'ROUNDDOWN(-1.29,1)': -1.2,
    'MOD(-3,5)': 2,
    'INT(-1.2)': -2,
    'CEILING(7,5)': 10,
    'IF(C2>50,"高","低")': '高',
    'IFS(C2>500,"a",C2>50,"b")': 'b',
    'AND(C2>1,C3>1)': true,
    'NOT(FALSE)': true,
    'ISBLANK(D5)': true,
    'ISNUMBER(D6)': false,
  });
});

test('a formula that needs itself says so, and a long chain does not run out of room', () => {
  const circle = new SheetCalc(bookOf({ a: [['=B1', '=A1+1', '=IFERROR(A1,0)']] }));
  assert.equal((circle.value(0, 0, 0) as SheetError).code, '#CIRC!');
  const rows: Typed[][] = [[1]];
  for (let r = 1; r < 6000; r += 1) rows.push([`=A${r}+1`]);
  assert.equal(new SheetCalc(bookOf({ a: rows })).value(0, 5999, 0), 6000);
  const ring = new SheetCalc(
    bookOf({ a: Array.from({ length: 200 }, (_, r) => [`=A${r === 199 ? 1 : r + 2}`]) }),
  );
  assert.equal((ring.value(0, 100, 0) as SheetError).code, '#CIRC!');
});

test('a result is written like the cells it is made from', () => {
  const book = bookOf({ a: [[100, '=A1*2', '=SUM(A1:A1)', '=A1-A1', '=TODAY()', '=E1+7']] });
  const money = {
    ...book,
    looks: [{}, { format: '¥#,##0' }],
    tabs: [{ ...book.tabs[0]!, cells: [[{ v: 100, l: 1 }, ...book.tabs[0]!.cells[0]!.slice(1)]] }],
  };
  const calc = new SheetCalc(money, TODAY);
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5].map((c) => calc.shown(0, 0, c).text),
    ['¥100', '200', '¥100', '¥0', '2026-12-24', '2026-12-31'],
  );
});

test('numbers and days look as their format says', () => {
  for (const [value, code, text] of [
    [1234567.891, '#,##0', '1,234,568'],
    [1234567.891, '#,##0.00', '1,234,567.89'],
    [-1234.5, '¥#,##0.00', '-¥1,234.50'],
    [0.256, '0.0%', '25.6%'],
    [0, '0', '0'],
    [5, '000', '005'],
    [123456, '0!.0,"万"', '12.3万'],
    [600, '+#,##0;-#,##0;0', '+600'],
    [-600, '+#,##0;-#,##0;0', '-600'],
    [0, '+#,##0;-#,##0;0', '0'],
    [1.5, '0.##', '1.5'],
    [2, '0.##', '2'],
    [-0.001, '0.00', '0.00'],
    [46380, 'yyyy"年"m"月"d"日"', '2026年12月24日'],
    [46380, 'aaaa', '星期四'],
    [46380.75, 'yyyy-mm-dd hh:mm', '2026-12-24 18:00'],
    [0.5, 'h:mm AM/PM', '12:00 PM'],
    [1.25, '[h]:mm', '30:00'],
    [-5, '0;[Red]-0', '-5'],
    [1234.5, undefined, '1234.5'],
    [0.1 + 0.2, undefined, '0.3'],
    [1e20, undefined, '1E+20'],
    ['文字', '#,##0', '文字'],
    [12, '@', '12'],
  ] as const)
    assert.equal(formatValue(value, code).text, text, `${value} as ${code}`);
  assert.equal(formatValue(-5, '0;[Red]-0').color, '#D13438');
});

test('typed words become what they mean, and numbers that are names stay words', () => {
  for (const [typed, value, format] of [
    ['12', 12, undefined],
    ['1,234.50', 1234.5, '#,##0.00'],
    ['12.5%', 0.125, '0.0%'],
    ['¥1,200', 1200, '¥#,##0'],
    ['-¥5', -5, '¥#,##0'],
    ['2026-12-24', 46380, 'yyyy-mm-dd'],
    ['2026/3/5', daySerial(2026, 3, 5), 'yyyy/m/d'],
    ['12月24日', 46380, 'm"月"d"日"'],
    ['2026-02-30', '2026-02-30', undefined],
    ['9:30', 9.5 / 24, 'hh:mm'],
    ['007', '007', undefined],
    ['110101199003077758', '110101199003077758', undefined],
    ['13800138000', 13800138000, undefined],
    ["'12", '12', undefined],
    ['true', true, undefined],
    ['3/5', '3/5', undefined],
    ['第一季度', '第一季度', undefined],
  ] as const)
    assert.deepEqual(typedValue(typed, 2026), {
      value,
      ...(format ? { format } : {}),
    });
});

test('formulas follow when they are copied, when rows come and go, and when a table is renamed', () => {
  assert.equal(copiedFormula('A1+$A$1+B$2+$C3', 2, 1), 'B3+$A$1+C$2+$C5');
  assert.equal(copiedFormula('A1', -1, 0), '#REF!');
  assert.equal(copiedFormula('"A1"&LOG10(A1)', 1, 0), '"A1"&LOG10(A2)');
  const shift =
    (at: number, count: number, axis: 'row' | 'column' = 'row') =>
    (formula: string) =>
      shiftedFormula(formula, '数据', '数据', { axis, at, count });
  assert.equal(shift(2, 1)('SUM(A1:A5)+A2+A3'), 'SUM(A1:A6)+A2+A4');
  assert.equal(shift(0, 2)('SUM(A:A)'), 'SUM(A:A)');
  assert.equal(shift(1, -2)('SUM(A1:A5)+A2+A5'), 'SUM(A1:A3)+#REF!+A3');
  assert.equal(shift(4, -3)('SUM(A1:A5)'), 'SUM(A1:A4)');
  assert.equal(shift(1, 1, 'column')('B2+别的!B2'), 'C2+别的!B2');
  assert.equal(
    renamedFormula("数据!A1+'By month'!A1", '数据', '三月 销售'),
    "'三月 销售'!A1+'By month'!A1",
  );
  assert.equal(plainFormula('=SUM（A1：A5，“，”）'), '=SUM(A1:A5,"，")');
});

test('a workbook is stored and read back as it was', () => {
  const book: SheetBook = {
    ...bookOf({ 数据: [...SALES.map((row) => [...row]), ['=SUM(C2:C6)', '=x', "'quoted"]] }),
    looks: [{}, { bold: true }, { format: '0%' }],
  };
  const [tab] = book.tabs;
  const cells = tab!.cells.map((row, r) =>
    row.map((cell, c) => (r === 0 ? { ...cell, l: 1 } : c === 2 ? { ...cell, l: 2 } : cell)),
  );
  cells[9] = [null, null, null, null, { l: 1 }];
  for (const at of [7, 8]) cells[at] = [];
  const dressed = { ...book, tabs: [{ ...tab!, cells }] };
  const again = parseBook(bookText(dressed))!;
  assert.deepEqual(JSON.parse(bookText(again)), JSON.parse(bookText(dressed)));
  assert.equal(again.tabs[0]!.cells[6]![0]!.f, 'SUM(C2:C6)');
  assert.deepEqual(again.tabs[0]!.cells[9]![4], { l: 1 });
  assert.equal(parseBook('{"version":2}'), null);
  assert.equal(parseBook('nonsense'), null);
});
