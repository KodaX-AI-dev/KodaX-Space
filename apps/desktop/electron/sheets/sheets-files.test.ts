import assert from 'node:assert/strict';
import test from 'node:test';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import {
  applySheetChanges,
  daySerial,
  parseCell,
  SheetCalc,
  sheetChangeSchema,
  SheetError,
  type SheetBook,
} from '@kodax-space/space-ipc-schema';
import { readTables } from './sheets-read.js';
import { writeXlsx } from './sheets-xlsx.js';

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
/** A file as another program would write it: its sheets as they are in there, and number formats. */
function fileOf(
  sheets: Readonly<Record<string, string>>,
  formats: readonly number[] = [],
  more: { readonly own?: string; readonly before?: string } = {},
): Promise<Buffer> {
  const zip = new JSZip();
  const names = Object.keys(sheets);
  zip.file(
    'xl/workbook.xml',
    `<workbook xmlns="${MAIN}" xmlns:r="${RELS}">${more.before ?? ''}<sheets>${names
      .map((name, i) => `<sheet name="${name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
      .join('')}</sheets></workbook>`,
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names
      .map(
        (_, i) =>
          `<Relationship Id="rId${i + 1}" Type="${RELS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
      )
      .join(
        '',
      )}<Relationship Id="rIdS" Type="${RELS}/styles" Target="styles.xml"/></Relationships>`,
  );
  zip.file(
    'xl/styles.xml',
    `<styleSheet xmlns="${MAIN}">${more.own ?? ''}<fonts count="1"><font><sz val="11"/></font></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border/></borders><cellXfs>${[0, ...formats].map((id) => `<xf numFmtId="${id}"/>`).join('')}</cellXfs></styleSheet>`,
  );
  names.forEach((name, i) =>
    zip.file(
      `xl/worksheets/sheet${i + 1}.xml`,
      `<worksheet xmlns="${MAIN}">${sheets[name]}</worksheet>`,
    ),
  );
  zip.file(
    '[Content_Types].xml',
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
  );
  return zip.generateAsync({ type: 'nodebuffer' });
}
const rows = (...lines: readonly string[]): string =>
  `<sheetData>${lines.map((cells, r) => `<row r="${r + 1}">${cells}</row>`).join('')}</sheetData>`;
const words = (at: string, text: string): string =>
  `<c r="${at}" t="inlineStr"><is><t>${text}</t></is></c>`;
const works = (at: string, formula: string, value: string | number, type = 'n'): string =>
  `<c r="${at}" t="${type}"><f>${formula}</f><v>${value}</v></c>`;

const cellAt = (book: SheetBook, name: string, tab = 0) => {
  const { r, c } = parseCell(name)!;
  return book.tabs[tab]!.cells[r]?.[c] ?? null;
};
function comesTo(book: SheetBook, name: string, tab = 0): unknown {
  const { r, c } = parseCell(name)!;
  const value = new SheetCalc(book).value(tab, r, c);
  return value instanceof SheetError ? value.code : value;
}
const shown = (book: SheetBook, name: string, tab = 0): string => {
  const { r, c } = parseCell(name)!;
  return new SheetCalc(book).shown(tab, r, c).text;
};

test('a formula filled down in Excel is the same formula in every row', async () => {
  const shared = (at: string, i: number, value: number, first = ''): string =>
    `<c r="${at}"><f t="shared"${first && ` ref="${at}:Z9"`} si="${i}"${first ? `>${first}</f>` : '/>'}<v>${value}</v></c>`;
  const { book, notes } = await readTables(
    'a.xlsx',
    await fileOf({
      数据: rows(
        `${words('A1', 'Q1')}<c r="B1"><v>10</v></c>${shared('C1', 0, 10, 'SUMIF($A$1:$A$9,&quot;Q1&quot;,B$1:B$9)')}${shared('E1', 1, 0, "SUM(A:A)+COUNT('R&amp;D'!A1)")}${shared('F1', 1, 30)}`,
        `${words('A2', 'Q2')}<c r="B2"><v>20</v></c>${shared('C2', 0, 10)}`,
      ),
      'R&amp;D': rows(words('A1', 'x')),
    }),
    'a',
  );
  assert.equal(cellAt(book, 'C2')!.f, 'SUMIF($A$1:$A$9,"Q1",B$1:B$9)');
  assert.equal(cellAt(book, 'F1')!.f, "SUM(B:B)+COUNT('R&D'!B1)");
  assert.deepEqual([comesTo(book, 'C2'), comesTo(book, 'F1'), notes], [10, 30, []]);
});

test('where a result here is not the one in the file, that of the file is kept', async () => {
  const { book, notes } = await readTables(
    'a.xlsx',
    await fileOf({
      数据: rows(
        `<c r="A1"><v>1234</v></c>${works('B1', 'TEXT(A1,&quot;[DBNum2]&quot;)', '壹仟贰佰叁拾肆', 'str')}`,
        `${works('A2', 'A1*2', 2468)}${works('B2', 'LEN(B1)', 7)}`,
        `${works('A3', 'YEAR(TODAY())', 1999)}${works('B3', 'A3+1', 2000)}${works('C3', 'NA()', '#N/A', 'e')}`,
      ),
    }),
    'a',
  );
  assert.deepEqual(
    [cellAt(book, 'B1'), cellAt(book, 'A2')],
    [{ v: '壹仟贰佰叁拾肆' }, { f: 'A1*2' }],
  );
  assert.equal(comesTo(book, 'B2'), 7);
  assert.notEqual(comesTo(book, 'B3'), 2000);
  assert.equal(cellAt(book, 'C3')!.f, 'NA()');
  assert.match(notes.join(), /^1 formulas come to something else here/);
});

test('days in the formats Excel has for Chinese are days', async () => {
  const day = daySerial(2026, 12, 24);
  const { book } = await readTables(
    'a.xlsx',
    await fileOf(
      {
        a: rows(
          [31, 57, 58, 27, 14]
            .map((_, i) => `<c r="${'ABCDE'[i]}1" s="${i + 1}"><v>${day}</v></c>`)
            .join(''),
        ),
      },
      [31, 57, 58, 27, 14],
    ),
    'a',
  );
  assert.deepEqual(
    ['A1', 'B1', 'C1', 'D1', 'E1'].map((at) => shown(book, at)),
    ['2026年12月24日', '2026年12月', '12月24日', '2026年12月', '2026/12/24'],
  );
});

test('a day in an old Excel file is a day, whatever Chinese format it has', async () => {
  const sheet = XLSX.utils.aoa_to_sheet([[46380, 5]]);
  sheet.A1!.z = 'd-mmm-yy';
  const file = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(file, sheet, '一月');
  const bytes = XLSX.write(file, { type: 'buffer', bookType: 'biff8' }) as Buffer;
  // The record of a look (0x00e0, 20 bytes) with format 15 is given 58, the "12月24日" of Excel.
  const at = bytes.indexOf(Buffer.from([0xe0, 0, 20, 0]));
  for (let i = at; i > 0; i = bytes.indexOf(Buffer.from([0xe0, 0, 20, 0]), i + 1))
    if (bytes.readUInt16LE(i + 6) === 15) bytes.writeUInt16LE(58, i + 6);
  const { book } = await readTables('a.xls', bytes, 'a');
  assert.deepEqual([shown(book, 'A1'), shown(book, 'B1')], ['2026年12月24日', '5']);
});

test('only days are moved in a workbook that counts from 1904', async () => {
  const { book } = await readTables(
    'a.xlsx',
    await fileOf(
      {
        a: rows(
          `<c r="A1" s="1"><v>1.125</v></c><c r="B1" s="2"><v>44000</v></c><c r="C1" s="3"><v>0.375</v></c><c r="D1" s="4"><v>123456</v></c>${works('E1', 'B1+7', 44007)}${works('F1', 'C1*24', 9)}`,
        ),
      },
      [164, 14, 20, 11],
      {
        own: '<numFmts count="1"><numFmt numFmtId="164" formatCode="[h]:mm"/></numFmts>',
        before: '<workbookPr date1904="1"/>',
      },
    ),
    'a',
  );
  assert.deepEqual(
    ['A1', 'B1', 'C1', 'D1'].map((at) => shown(book, at)),
    ['27:00', '2024/6/19', '9:00', '1.23E+05'],
  );
  assert.deepEqual([comesTo(book, 'E1'), comesTo(book, 'F1')], [45469, 9]);
  assert.equal(cellAt(book, 'E1')!.f, 'B1+7');
});

test('a page or plain words under the name of an Excel file keep their long numbers', async () => {
  const page = `<html><head><meta charset="gbk"></head><body><table><tr><td>name</td><td>no</td></tr><tr><td colspan="2">x &amp; y</td></tr><tr><td>110101199003077758</td><td style="mso-number-format:'\\@'">007</td><td>1,234.50</td></tr></table></body></html>`;
  const html = await readTables('a.xls', Buffer.from(page), 'a');
  assert.deepEqual(
    ['A2', 'A3', 'B3', 'C3'].map((at) => comesTo(html.book, at)),
    ['x & y', '110101199003077758', '007', 1234.5],
  );
  assert.deepEqual(html.book.tabs[0]!.merges, ['A2:B2']);
  // "姓名" in GB18030, with tabs in between.
  const line = Buffer.concat([
    Buffer.from([0xd0, 0xd5, 0xc3, 0xfb]),
    Buffer.from('\tno\r\nLi\t110101199003077758\r\n'),
  ]);
  const plain = await readTables('a.xls', line, 'a');
  assert.deepEqual(
    [comesTo(plain.book, 'A1'), comesTo(plain.book, 'B2')],
    ['姓名', '110101199003077758'],
  );
  const wide = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('姓名\t1\r\n', 'utf16le')]);
  assert.equal(comesTo((await readTables('a.csv', wide, 'a')).book, 'A1'), '姓名');
  await assert.rejects(
    readTables('a.xls', Buffer.from([1, 0, 0, 7, 0]), 'a'),
    /cannot be read \(it is not/,
  );
  await assert.rejects(readTables('a.xlsx', Buffer.from('PK\x03\x04 no'), 'a'), /cannot be read/);
});

test('lists to choose from come along, and what does not is told', async () => {
  const list = (range: string, source: string): string =>
    `<dataValidation type="list" sqref="${range}"><formula1>${source}</formula1></dataValidation>`;
  const { book, notes } = await readTables(
    'a.xlsx',
    await fileOf({
      '名单 ': `${rows(words('A1', '状态'), words('A2', '完成'))}<conditionalFormatting sqref="A2:A9"><cfRule type="cellIs" priority="1" operator="equal"><formula>1</formula></cfRule></conditionalFormatting><conditionalFormatting sqref="B2:B9"/><dataValidations count="3">${list('A2:A9', '&quot;完成,未完成&quot;')}${list('B2:B1048576', "'选 项'!$A$1:$A$2")}${list('C2', 'INDIRECT(A2)')}</dataValidations><extLst><ext><x14:dataValidations><x14:dataValidation type="list"><x14:formula1><xm:f>'选 项'!$A$2</xm:f></x14:formula1><xm:sqref>D2 D4</xm:sqref></x14:dataValidation></x14:dataValidations></ext></extLst>`,
      '选 项': rows(words('A1', '甲'), words('A2', '乙')),
      汇总: rows(works('A1', "COUNTA('名单 '!A:A)", 2)),
    }),
    'a',
  );
  const look = (at: string) => book.looks[cellAt(book, at)?.l ?? 0]!;
  const texts = (at: string) => book.lists![look(at).list!]!.map(({ text }) => text);
  assert.deepEqual(
    [texts('A9'), texts('B2')],
    [
      ['完成', '未完成'],
      ['甲', '乙'],
    ],
  );
  assert.deepEqual(texts('D4'), ['乙']);
  assert.equal(comesTo(book, 'A1', 2), 2);
  assert.match(notes.join('; '), /1 lists to choose from.*; 1 conditional formats/);
});

test('rows below an empty one near the limit are not lost without a word', async () => {
  const far = `<sheetData><row r="1">${words('A1', 'x')}</row><row r="20005">${words('A20005', 'y')}</row></sheetData>`;
  await assert.rejects(readTables('a.xlsx', await fileOf({ a: far }), 'a'), /20005 rows/);
  const long = await readTables('a.csv', Buffer.from(`${'x'.repeat(40_000)},1`), 'a');
  assert.match(long.notes.join(), /1 cells had more than 32767 letters/);
});

test('a formula Excel would not open is not written, and one for many cells says so', async () => {
  const start: SheetBook = {
    ...{ version: 1, title: 't', style: 'blue', looks: [{}] },
    tabs: ['甲', '_选项', '汇总'].map((name, i) => ({
      id: `s${i + 1}`,
      name,
      shape: 0,
      cells: [],
    })),
  };
  const book = applySheetChanges(
    start,
    [
      { op: 'write', tab: 's1', at: 'A1', rows: [[1], [2]] },
      {
        ...{ op: 'write', tab: 's3', at: 'A1' },
        rows: [['=甲!A1*2'], ['=SUMPRODUCT(IF(A1:A2>1,1,0))'], ['=SUMPRODUCT((A1:A2>1)*1)']],
      },
      {
        ...{ op: 'chart', tab: 's3' },
        chart: { kind: 'bar', names: '甲!A1:A2', series: [{ name: '数', values: '甲!A1:A2' }] },
      },
      {
        ...{ op: 'options', tab: 's3', range: 'B1:B3' },
        options: Array.from({ length: 60 }, (_, i) => `选项的名字 ${i}`),
      },
      { op: 'remove_tab', tab: 's1' },
    ].map((change) => sheetChangeSchema.parse(change)),
  );
  // As one that was stored before the table went away.
  const [free, last] = book.tabs;
  const cells = [[{ f: '甲!A1*2' }, ...last!.cells[0]!.slice(1)], ...last!.cells.slice(1)];
  const zip = await JSZip.loadAsync(
    await writeXlsx({ ...book, tabs: [free!, { ...last!, cells }] }),
  );
  const part = (name: string): Promise<string> => zip.file(name)!.async('string');
  const sheet = await part('xl/worksheets/sheet2.xml');
  assert.match(sheet, /<f>#REF!\*2<\/f>/);
  assert.match(sheet, /<f t="array" ref="A2">SUMPRODUCT\(IF/);
  assert.match(sheet, /<f>SUMPRODUCT\(\(A1/);
  assert.doesNotMatch(await part('xl/charts/chart1.xml'), /甲/);
  const names = [...(await part('xl/workbook.xml')).matchAll(/<sheet name="([^"]*)"/g)];
  assert.deepEqual(
    names.map(([, name]) => name),
    ['_选项', '汇总', '_选项 2'],
  );
  assert.match(sheet, /<formula1>'_选项 2'!\$A\$1:\$A\$60<\/formula1>/);
});
