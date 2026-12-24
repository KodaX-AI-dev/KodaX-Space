import assert from 'node:assert/strict';
import test from 'node:test';
import { SheetCalc } from './sheet-calc.js';
import {
  daySerial,
  formatValue,
  isReadableFormat,
  SheetError,
  typedValue,
  type SheetValue,
} from './sheet-format.js';
import {
  copiedFormula,
  needsArray,
  parseFormula,
  plainFormula,
  renamedFormula,
  shiftedFormula,
  takenBy,
} from './sheet-formula.js';
import { SHEET_FUNCTIONS } from './sheet-functions.js';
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
const says = (
  cases: Readonly<Record<string, SheetValue | string>>,
  rows?: readonly (readonly Typed[])[],
): void => {
  for (const [formula, wanted] of Object.entries(cases)) {
    const got = result(formula, rows);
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
    'C2:C6*2': '#VALUE!',
    'ROUND(C2:C6,0)': '#VALUE!',
    'ROUND(C20:C22,0)': 0,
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

test('what takes one value is done for each of many inside a sum, and in the same row elsewhere', () => {
  const days = [2026.1, 2026.2].map((_, m) => daySerial(2026, m + 1, 5));
  const rows = [
    ['日', '部门', '额'],
    [days[0]!, '销售', 100],
    [days[0]!, '市场', 200],
    [days[1]!, '销售', 300],
  ];
  says(
    {
      'SUMPRODUCT((MONTH(A2:A4)=1)*C2:C4)': 300,
      'SUMPRODUCT(1/COUNTIF(B2:B4,B2:B4))': 2,
      'SUMPRODUCT((LEFT(B2:B4,1)="销")*C2:C4)': 400,
      'SUMPRODUCT(ISNUMBER(FIND("市",B2:B4))*C2:C4)': 200,
      'SUMPRODUCT((TEXT(A2:A4,"yyyymm")="202602")*C2:C4)': 300,
      'SUM(SUMIF(B2:B4,{"销售","市场"},C2:C4))': 600,
      'SUM(ROUND(C2:C4/3,0))': 200,
      'SUM(LARGE(C2:C4,{1,2}))': 500,
      'SUM(IF(C2=100,C2:C4,A2:A4))': 600,
      'SUM(CHOOSE(2,A2:A4,C2:C4))': 600,
      'SUM(IFERROR(C2:C4/(B2:B4="销售"),0))': 400,
      'SUM(IFERROR(NA(),7))': 7,
      'VLOOKUP(200,CHOOSE({1,2},C2:C4,B2:B4),2,0)': '市场',
      'VLOOKUP(200,IF({1,0},C2:C4,B2:B4),2,0)': '市场',
      'SUM(ROW(A2:A4))': 9,
      'INDEX(C2:C4,MATCH("销售300",B2:B4&C2:C4,0))': 300,
      'MONTH(A2:A4)': '#VALUE!',
      'MONTH(A2:A21)': 1,
    },
    rows,
  );
  assert.equal(
    new SheetCalc(
      bookOf({
        a: [
          [1, '=A1:A2*2'],
          [2, '=A1:A2*2'],
        ],
      }),
    ).value(0, 1, 1),
    4,
  );
});

test('Excel is only told to work on many cells where it does not do so by itself', () => {
  const many = (formula: string): boolean => needsArray(parseFormula(formula));
  for (const formula of [
    'SUM(IF(A1:A9>0,A1:A9))',
    'SUM(LEN(A1:A9))',
    'SUMPRODUCT(IF(A1:A9>0,1,0))',
    'INDEX(A1:A9,MATCH(1,(B1:B9=1)*(C1:C9=2),0))',
  ])
    assert.equal(many(formula), true, formula);
  for (const formula of [
    'SUM(A1:A9)',
    'SUMPRODUCT((MONTH(A1:A9)=1)*B1:B9)',
    'A1:A9*2',
    'SUM(A1*2)',
  ])
    assert.equal(many(formula), false, formula);
});

test('every function says how many values it takes, and too few or too many are refused', () => {
  assert.deepEqual(
    Object.keys(SHEET_FUNCTIONS).filter((name) => !takenBy(name)),
    [],
  );
  for (const formula of [
    'ROUND(A1)',
    'IF(1,2,3,4)',
    'SUM()',
    'TODAY(1)',
    'SUMIFS(A:A,B:B)',
    '{A1,2}',
  ])
    assert.throws(() => parseFormula(formula), /takes|\{/, formula);
  for (const formula of ['IF(1,2)', 'IF(1,,2)', 'NEWER(1,2,3)', '{-1,"a";TRUE,#N/A}'])
    assert.ok(parseFormula(formula));
});

test('fifteen digits count when values are compared', () => {
  says({
    '0.1+0.2=0.3': true,
    '1.1*3=3.3': true,
    '4.35*100>=435': true,
    '4.35*100<435': false,
    '1=1.00000000001': false,
    '0=1E-17': false,
    'COUNTIF(C2:C2,99.9999999999999999)': 1,
    'MATCH(1.1*3,{3,3.3},0)': 2,
    'D5=FALSE': true,
  });
});

test('a subtotal passes over what is out of sight and over other subtotals', () => {
  const rows = [
    ['类', '额'],
    ['a', 1],
    ['b', 2],
    ['小计', '=SUBTOTAL(9,B2:B3)'],
    ['a', 4],
  ];
  const sums = ['=SUBTOTAL(9,B2:B5)', '=SUBTOTAL(109,B2:B5)', '=SUBTOTAL(3,B2:B5)', '=SUM(B2:B5)'];
  const book = bookOf({ a: [...rows, ['合计', ...sums]] });
  const of = (more: Partial<SheetBook['tabs'][number]>): SheetValue[] => {
    const calc = new SheetCalc({ ...book, tabs: [{ ...book.tabs[0]!, ...more }] });
    return [1, 2, 3, 4].map((c) => calc.value(0, 5, c));
  };
  assert.deepEqual(of({}), [7, 7, 3, 10]);
  assert.deepEqual(of({ heights: { 1: 0 } }), [7, 6, 3, 10]);
  assert.deepEqual(of({ filter: { range: 'A1:B5', by: { 0: { only: ['a'] } } } }), [5, 5, 2, 8]);
});

test('what cannot be worked out is an error that can be caught', () => {
  says({
    'IFERROR(LN(0),"-")': '-',
    'IFERROR(SQRT(-1),0)': 0,
    'IFERROR((-8)^0.5,"-")': '-',
    'ISERROR(10^400)': true,
    'LN(0)': '#NUM!',
    '0^-1': '#DIV/0!',
    'POWER(0,-1)': '#DIV/0!',
    'COUNT(D2:D6,1)': 4,
  });
});

test('words that say a number or a day count as one in a formula', () => {
  says({
    'TEXT(MID("11010119900307123X",7,8),"0000-00-00")': '1990-03-07',
    '--TEXT(MID("11010119900307123X",7,8),"0-00-00")': daySerial(1990, 3, 7),
    'TEXT("2026-01-05","m月")': '1月',
    'TEXT("甲","0.00")': '甲',
    'TEXT("110101199003077758","@")': '110101199003077758',
    'VALUE("05")': 5,
    '"2026-01-05"+1': daySerial(2026, 1, 6),
    '1+"¥1,200"': 1201,
    '"合计"&1234567890.12': '合计1234567890.12',
    '12345678901.25&""': '12345678901.25',
    'LEN(1/3)': 17,
    'SUBSTITUTE("5元","元","$$")': '5$$',
    'IFERROR(LEFT("abc",-1),"")': '',
    'SEARCH("c*E","abcde")': 3,
    'MONTH(D5)': 1,
    'YEAR(D5)': 1900,
  });
});

test('empty cells below what is filled in are empty cells', () => {
  says({
    'COUNTIF(A25:A34,"")': 10,
    'COUNTIF(A2:A40,"<>一月")': 38,
    'SUMPRODUCT(--(A25:A34=""))': 10,
    'SUMPRODUCT(C2:C6,F2:F6)': 0,
    'SUMPRODUCT(C2:C6*Z2:Z6)': 0,
    'SUMPRODUCT((A2:A6="一月")*(\'By month\'!A1:A5))': 7,
    'SUMPRODUCT((A:A="月份")*(\'By month\'!A:A))': 7,
    'ROWS(A2:A40)': 39,
  });
});

test('the last match, weeks that begin on a Monday, and payments at the start', () => {
  says({
    'XLOOKUP("线上",B2:B6,C2:C6,"",0,-1)': 300,
    'XLOOKUP("线*",B2:B6,C2:C6,"无")': '无',
    'XLOOKUP("线*",B2:B6,C2:C6,"无",2)': 100,
    'XLOOKUP(250,C2:C6,A2:A6,"",1)': '三月',
    'XLOOKUP(1,C2:C6,A2:A6,"",0,5)': '#VALUE!',
    'WEEKDAY(DATE(2026,12,24),11)': 4,
    'WEEKDAY(DATE(2026,12,24),17)': 5,
    'WEEKDAY(DATE(2026,12,24),9)': '#NUM!',
    'WEEKNUM(DATE(2026,1,4),11)': 1,
    'WEEKNUM(DATE(2026,1,4))': 2,
    'WEEKNUM(DATE(2027,1,2),21)': 53,
    'ROUND(RATE(12,-100,1000,0,1),6)': 0.035032,
    'ROUND(NPER(0.01,-100,1000,0,1),4)': 10.4781,
  });
});

test('long columns of lookups and counts are quick', () => {
  const size = 5000;
  const table = (formula: (row: number) => string): SheetBook =>
    bookOf({
      a: Array.from({ length: size }, (_, r) => [`K${r % 2500}`, r, formula(r + 1)]),
    });
  const all = (book: SheetBook): number => {
    const [calc, start] = [new SheetCalc(book), performance.now()];
    for (let r = 0; r < size; r += 1) calc.value(0, r, 2);
    return performance.now() - start;
  };
  for (const formula of [
    (r: number) => `=COUNTIF(A:A,A${r})`,
    (r: number) => `=SUMIFS(B:B,A:A,A${r},B:B,">10")`,
    (r: number) => `=VLOOKUP(A${r},A:B,2,0)`,
    (r: number) => `=INDEX(B:B,MATCH(A${r},A:A,0))`,
    (r: number) => `=RANK(B${r},B:B)`,
    (r: number) => `=SUM(B$1:B${r})`,
    (r: number) => `=COUNTIF(A$1:A${r},A${r})`,
  ]) {
    const took = all(table(formula));
    assert.ok(took < 1500, `${formula(9)}: ${took} ms`);
  }
  const counted = new SheetCalc(table((r) => `=COUNTIF(A:A,A${r})`));
  assert.deepEqual([counted.value(0, 0, 2), counted.value(0, 4999, 2)], [2, 2]);
  const ranked = new SheetCalc(table((r) => `=RANK(B${r},B:B)`));
  assert.deepEqual([ranked.value(0, 0, 2), ranked.value(0, 4999, 2)], [5000, 1]);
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
    [500, '[>=100000000]0.00,,"亿";[>=10000]0!.0,"万";0', '500'],
    [23456, '[>=100000000]0.00,,"亿";[>=10000]0!.0,"万";0', '2.3万'],
    [50, '[>=90]优;[>=60]及格;不及格', '不及格'],
    [-5, '[<0]"亏"0;0', '亏5'],
    [-5, '[>100]0.0;0', '-5'],
    [123456, '0.00E+00', '1.23E+05'],
    [-0.00012, '0.0E+00', '-1.2E-04'],
    [1.5, '[mm]:ss', '2160:00'],
    [0.25, '# ?/?', '0.25'],
    [1234, '[DBNum2]', '1234'],
    [1234, '[DBNum2]G/通用格式"元"', '1234元'],
    [1234, 'currency', '1234'],
    [1234.5, '0.00 RMB', '1234.5'],
    [5, '0"/"0', '0/5'],
  ] as const)
    assert.equal(formatValue(value, code).text, text, `${value} as ${code}`);
  assert.equal(formatValue(-5, '0;[Red]-0').color, '#D13438');
  for (const code of ['yyyy/m/d', '¥#,##0.00', '0.0,"万"', 'h:mm AM/PM', '[Red]0;0', '0元'])
    assert.equal(isReadableFormat(code), true, code);
  for (const code of ['currency', 'decimal', 'number2', '0.0"万'])
    assert.equal(isReadableFormat(code), false, code);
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
    ['(1,234.00)', -1234, '#,##0.00'],
    ['(1)', '(1)', undefined],
    ['25:30', 25.5 / 24, '[h]:mm'],
    ['36:15:00', 36.25 / 24, '[h]:mm:ss'],
    ['12E500', '12E500', undefined],
  ] as const)
    assert.deepEqual(typedValue(typed, 2026), {
      value,
      ...(format ? { format } : {}),
    });
});

test('formulas follow when they are copied, when rows come and go, and when a table is renamed', () => {
  assert.equal(copiedFormula('A1+$A$1+B$2+$C3', 2, 1), 'B3+$A$1+C$2+$C5');
  assert.equal(copiedFormula('A1', -1, 0), '#REF!');
  assert.equal(copiedFormula('SUM($A$1:$A$65536)+A20000', 1, 0), 'SUM($A$1:$A$65536)+A20001');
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
  assert.equal(plainFormula("='销售（一）'!A1，“'（”"), "='销售（一）'!A1,\"'（\"");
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
  const long = bookOf({ '1月 ': [['长'.repeat(40_000)]], 汇总: [["='1月 '!A1"]] });
  const kept = parseBook(bookText(long))!;
  assert.deepEqual(
    [kept.tabs[0]!.name, String(kept.tabs[0]!.cells[0]![0]!.v).length],
    ['1月 ', 32_767],
  );
  assert.equal(parseBook('{"version":2}'), null);
  assert.equal(parseBook('nonsense'), null);
});
