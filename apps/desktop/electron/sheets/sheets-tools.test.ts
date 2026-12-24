import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import {
  parseBook,
  SHEET_IN_THE_MAKING,
  SheetCalc,
  type SheetBook,
} from '@kodax-space/space-ipc-schema';
import type { SessionRunContext } from '../kodax/session-run-context.js';
import { withSessionRunContext } from '../kodax/session-run-context.js';
import { rememberGivenFiles } from './given-files.js';
import { readTables } from './sheets-read.js';
import {
  CREATE_SHEET_TOOL,
  makeSheetToolHandlers,
  READ_SHEET_TOOL,
  UPDATE_SHEET_TOOL,
} from './sheets-tools.js';
import { writeCsv, writeXlsx } from './sheets-xlsx.js';

type Saved = { content: string; summary?: string };
function setUp(projectRoot = '/project') {
  const versions: Saved[] = [];
  const handlers = makeSheetToolHandlers({
    templates: { book: async () => null },
    store: {
      upsert: async (input) => {
        if (input.baseVersion !== undefined && input.baseVersion !== versions.length)
          return { id: 'a1', version: versions.length, created: false, outdated: true };
        versions.push({
          content: input.content!,
          ...(input.summary ? { summary: input.summary } : {}),
        });
        return { id: 'a1', version: versions.length, created: versions.length === 1 };
      },
      read: async (_id, version = versions.length) =>
        ({
          ref: { kind: 'sheet', sessionId: 'one' },
          version,
          content: versions[version - 1]?.content,
        }) as never,
    },
    notifyChanged: () => {},
  });
  const ctx: SessionRunContext = { sessionId: 'one', surface: 'partner', projectRoot };
  const call = (name: string, input: Record<string, unknown>): Promise<string> =>
    withSessionRunContext(ctx, () => handlers[name]!(input));
  return {
    call,
    versions,
    book: (): SheetBook => parseBook(versions.at(-1)!.content)!,
    update: (baseVersion: number, ...changes: readonly object[]) =>
      call('update_sheet', { artifactId: 'a1', baseVersion, changes }),
  };
}

const BUDGET = {
  name: '预算',
  title: '春季推广预算',
  columns: [
    { name: '项目' },
    { name: '渠道', options: ['线上', '门店'] },
    { name: '计划', format: 'money0' },
    { name: '实际', format: 'money0' },
    { name: '差额', format: 'change' },
    { name: '完成', check: true },
  ],
  rows: [
    ['投放', '线上', 9000, 8400, '=C3-D3', true],
    ['达人 & 直播', '线上', 6000, 6750, '=C4-D4', false],
    ['场地', '门店', 5000, 4200, '=C5-D5', null],
  ],
  total: ['合计', '', '=SUM(C3:C5)', '=SUM(D3:D5)', '=C6-D6'],
};

test('the descriptions fit what a model is given, and only reading is free of effects', () => {
  for (const tool of [CREATE_SHEET_TOOL, READ_SHEET_TOOL, UPDATE_SHEET_TOOL])
    assert.ok(tool.description.length <= 4096, tool.name);
  assert.equal(READ_SHEET_TOOL.sideEffect, 'readonly');
});

test('a workbook is planned with the user and then filled in table by table', async () => {
  const { call, versions, book, update } = setUp();
  const made = await call('create_sheet', {
    title: '春季推广',
    plan: [
      {
        name: '明细',
        about: '每一项花费',
        columns: [{ name: '项目' }, { name: '计划', about: '¥' }],
      },
      { name: '按渠道', about: '汇总', columns: [{ name: '渠道' }] },
    ],
  });
  assert.match(made, /plan is in front of the user now/);
  assert.equal(book().planning, true);
  assert.equal(versions[0]!.summary, SHEET_IN_THE_MAKING);
  const table = {
    op: 'table',
    tab: 's1',
    columns: [{ name: '项目' }, { name: '计划' }],
    rows: [['投放', 1]],
  };
  assert.match(await update(1, table), /still going over the plan/);

  assert.match(await update(1, { op: 'start' }), /2 tables still to be made\. Next: s1/);
  assert.match(await update(2, table), /1 tables still to be made\. Next: s2 "按渠道"/);
  assert.equal(book().tabs[0]!.plan, undefined);
  const done = await update(3, {
    ...{ op: 'table', tab: '按渠道', columns: [{ name: '渠道' }, { name: '计划' }] },
    rows: [['线上', '=SUM(明细!B2:B9)']],
  });
  assert.doesNotMatch(done, /still to be made/);
  assert.notEqual(versions.at(-1)!.summary, SHEET_IN_THE_MAKING);
});

test('the agent reads formulas with what they come to, and hears of those that fail', async () => {
  const { call, update } = setUp();
  await call('create_sheet', { title: '预算', tables: [BUDGET] });
  const read = await call('read_sheet', { artifactId: 'a1' });
  assert.match(read, /version=1 style=blue/);
  assert.match(read, /4 \| 达人 & 直播 \| 线上 \| 6000 \| 6750 \| =C4-D4 → -750 \| FALSE/);
  assert.match(read, /formats: .*C ¥#,##0/);
  assert.match(
    await update(1, { op: 'write', tab: '预算', at: 'H3', rows: [['=C3/0']] }),
    /预算!H3 =C3\/0 → #DIV\/0!/,
  );
  assert.match(
    await update(2, { op: 'write', tab: 's1', at: 'H3', rows: [['=SUM(']] }),
    /Error: the formula/,
  );
  assert.match(
    await call('read_sheet', { artifactId: 'a1', tab: 's1', range: 'A3:B3' }),
    /3 \| 投放 \| 线上$/m,
  );
  assert.match(await call('read_sheet', { artifactId: 'a1', tab: '没有' }), /there is no table/);
});

test('a long table is told by its first rows and what its columns hold', async () => {
  const { call } = setUp();
  const rows = Array.from({ length: 500 }, (_, r) => [r % 2 ? '甲' : '乙', r]);
  await call('create_sheet', {
    title: '流水',
    tables: [{ name: '流水', columns: [{ name: '人' }, { name: '数' }], rows }],
  });
  const read = await call('read_sheet', { artifactId: 'a1' });
  assert.match(read, /441 more rows, down to row 501/);
  assert.match(read, /A: 2 different words, most often 乙 \(250\), 甲 \(250\)/);
  assert.match(read, /B: 500 numbers from 0 to 499, sum 124750/);
});

test('the agent and the user can work in different cells at the same time', async () => {
  const { call, update, book } = setUp();
  await call('create_sheet', { title: '预算', tables: [BUDGET] });
  await update(1, { op: 'write', tab: 's1', at: 'A3', rows: [['用户改的']] });
  const other = await update(1, { op: 'write', tab: 's1', at: 'D5', rows: [[4300]] });
  assert.match(other, /The user changed other parts meanwhile/);
  assert.equal(book().tabs[0]!.cells[2]![0]!.v, '用户改的');
  assert.match(
    await update(1, { op: 'write', tab: 's1', at: 'A3', rows: [['AI']] }),
    /at version 3, not 1/,
  );
  await update(3, { op: 'insert_rows', tab: 's1', at: 3 });
  assert.match(
    await update(3, { op: 'write', tab: 's1', at: 'D9', rows: [[1]] }),
    /at version 4, not 3/,
  );
  // Behind a row it puts in itself, the address means another cell than the one the user changed.
  await update(4, { op: 'write', tab: 's1', at: 'A4', rows: [['用户又改的']] });
  assert.match(
    await update(
      4,
      { op: 'insert_rows', tab: 's1', at: 1 },
      { op: 'write', tab: 's1', at: 'A5', rows: [['AI']] },
    ),
    /at version 5, not 4/,
  );
});

test('the file is Excel\u2019s own: formulas, lists, rules, a filter, held rows and a chart', async () => {
  const { call, update, book } = setUp();
  await call('create_sheet', {
    title: '预算',
    tables: [
      BUDGET,
      {
        name: "汇总 '26",
        columns: [{ name: '渠道' }, { name: '合计' }],
        rows: [
          ['线上', '=SUMIFS(预算!C3:C5,预算!B3:B5,A2)'],
          ['最近', '=IFNA(XLOOKUP("无",预算!A3:A5,预算!C3:C5),"没有")'],
        ],
      },
    ],
  });
  const said = await update(
    1,
    {
      op: 'rule',
      tab: 's1',
      rule: { range: 'E3:E5', when: { is: 'lt', value: 0 }, look: { fill: '#F8D0CB' } },
    },
    { op: 'rule', tab: 's1', rule: { range: 'C3:C5', scale: ['#FFFFFF', 'accent'] } },
    { op: 'filter_by', tab: 's1', column: 'B', only: ['线上'] },
    {
      op: 'chart',
      tab: 's1',
      chart: {
        kind: 'row',
        title: '计划和实际',
        names: 'A3:A5',
        series: [
          { name: '=C2', values: 'C3:C5' },
          { name: '=D2', values: 'D3:D5' },
        ],
      },
    },
    {
      op: 'chart',
      tab: 's2',
      chart: {
        kind: 'donut',
        names: '预算!A3:A5',
        series: [{ name: '计划', values: '预算!C3:C5' }],
      },
    },
    { op: 'merge', tab: 's1', range: 'H1:I1' },
  );
  assert.doesNotMatch(said, /Error/);
  const bytes = await writeXlsx(book());
  const zip = await JSZip.loadAsync(bytes);
  const part = async (name: string): Promise<string> => zip.file(name)!.async('string');
  const sheet = await part('xl/worksheets/sheet1.xml');
  assert.match(sheet, /<c r="E4" s="\d+"><f>C4-D4<\/f><v>-750<\/v><\/c>/);
  assert.match(
    sheet,
    /<pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"\/>/,
  );
  assert.match(
    sheet,
    /<autoFilter ref="A2:F5"><filterColumn colId="1"><filters><filter val="线上"\/>/,
  );
  assert.match(sheet, /<row r="5"[^>]* hidden="1">/);
  assert.match(sheet, /sqref="B3:B5"><formula1>&quot;线上,门店&quot;<\/formula1>/);
  assert.match(sheet, /<cfRule type="containsBlanks" stopIfTrue="1"/);
  assert.match(sheet, /operator="lessThan"><formula>0<\/formula>/);
  assert.match(await part('xl/worksheets/sheet2.xml'), /_xlfn\.IFNA\(_xlfn\.XLOOKUP\(/);
  assert.match(await part('xl/charts/chart1.xml'), /<c:barDir val="bar"\/>/);
  assert.match(await part('xl/charts/chart1.xml'), /<c:f>预算!\$D\$3:\$D\$5<\/c:f>/);
  assert.match(await part('xl/charts/chart2.xml'), /<c:doughnutChart>/);
  // Read by a library that knows nothing of ours.
  const other = XLSX.read(bytes, { cellFormula: true });
  assert.deepEqual(other.SheetNames, ['预算', "汇总 '26"]);
  assert.equal(other.Sheets['预算']!.C6!.v, 20000);
  assert.equal(other.Sheets["汇总 '26"]!.B2!.v, 15000);
  assert.equal(
    writeCsv(book(), 's2')!.toString('utf8'),
    '\ufeff渠道,合计\r\n线上,"¥15,000"\r\n最近,没有',
  );
});

test('a workbook that was saved is read back with its formulas and looks', async () => {
  const { call, update, book } = setUp();
  await call('create_sheet', { title: '预算', tables: [BUDGET] });
  await update(
    1,
    {
      op: 'format',
      tab: 's1',
      range: 'A3',
      italic: true,
      color: '#C03020',
      fill: '#FFF2CC',
      wrap: true,
    },
    { op: 'border', tab: 's1', range: 'A3', sides: 'all' },
  );
  const { book: again, notes } = await readTables('预算.xlsx', await writeXlsx(book()), '再来');
  const [before, after] = [new SheetCalc(book()), new SheetCalc(again)];
  for (const [r, c] of [
    [0, 0],
    [1, 2],
    [2, 2],
    [3, 4],
    [5, 3],
    [2, 5],
  ] as const)
    assert.equal(after.shown(0, r, c).text, before.shown(0, r, c).text, `${r} ${c}`);
  const [tab] = again.tabs;
  assert.equal(tab!.cells[3]![4]!.f, 'C4-D4');
  assert.deepEqual([tab!.freeze, tab!.filter], [{ rows: 2, columns: 0 }, { range: 'A2:F5' }]);
  const look = again.looks[tab!.cells[2]![0]!.l!]!;
  assert.deepEqual(
    [look.italic, look.color, look.fill, look.wrap, look.edges!.top!.weight],
    [true, '#C03020', '#FFF2CC', true, 'thin'],
  );
  assert.deepEqual(notes, []);
});

test('a file with what cannot be worked out here keeps the results and says so', async () => {
  const sheet = XLSX.utils.aoa_to_sheet([
    ['编号', '数'],
    ['007', 5],
  ]);
  sheet.C2 = { t: 'n', f: 'CUBEVALUE("x",B2)', v: 42 };
  sheet.D2 = { t: 'n', f: 'B2*2', v: 10 };
  sheet['!ref'] = 'A1:D2';
  const file = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(file, sheet, '数据');
  const bytes = XLSX.write(file, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  const { book, notes } = await readTables('a.xlsx', bytes, 'a');
  assert.deepEqual(
    book.tabs[0]!.cells[1]!.map((cell) => cell && (cell.f ?? cell.v)),
    ['007', 5, 42, 'B2*2'],
  );
  assert.match(notes.join(), /1 formulas use something/);
});

test('CSV from Excel in China is read in its own coding, and long numbers stay whole', async () => {
  // "姓名,身份证" in GB18030.
  const head = Buffer.from([0xd0, 0xd5, 0xc3, 0xfb, 0x2c, 0xc9, 0xed, 0xb7, 0xdd, 0xd6, 0xa4]);
  const bytes = Buffer.concat([head, Buffer.from('\r\n"Li, Lei",110101199003077758\r\n,007\r\n')]);
  const { book } = await readTables('/x/名单.csv', bytes, '名单');
  assert.equal(book.tabs[0]!.name, '名单');
  const calc = new SheetCalc(book);
  assert.deepEqual(
    [
      [0, 0],
      [0, 1],
      [1, 0],
      [1, 1],
      [2, 1],
    ].map(([r, c]) => calc.shown(0, r!, c!).text),
    ['姓名', '身份证', 'Li, Lei', '110101199003077758', '007'],
  );
});

test('a file is read from the folder or when the user added it, and from nowhere else', async () => {
  const [folder, elsewhere] = [
    await mkdtemp(path.join(tmpdir(), 'sheet-in-')),
    await mkdtemp(path.join(tmpdir(), 'sheet-out-')),
  ];
  try {
    await writeFile(path.join(folder, '销售.csv'), '月份,数\n一月,5\n');
    const outside = path.join(elsewhere, '别处.csv');
    await writeFile(outside, 'a,b\n1,2\n');
    const { call, book } = setUp(folder);
    assert.match(
      await call('create_sheet', { title: '销售', file: '销售.csv' }),
      /Workbook created/,
    );
    assert.equal(book().tabs[0]!.cells[1]![1]!.v, 5);
    assert.match(
      await call('create_sheet', { title: 'x', file: outside }),
      /was not added to this conversation/,
    );
    assert.match(await call('create_sheet', { title: 'x', file: '../别处.csv' }), /was not added/);
    assert.match(await call('create_sheet', { title: 'x', file: '合同.docx' }), /only \.xlsx/);
    rememberGivenFiles('one', [{ path: outside }]);
    assert.match(
      await call('create_sheet', { title: 'x', file: outside }),
      /Workbook updated|created/,
    );
  } finally {
    await rm(folder, { recursive: true, force: true });
    await rm(elsewhere, { recursive: true, force: true });
  }
});
