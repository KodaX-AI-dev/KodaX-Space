// The agent's three workbook tools: make one, read it, change addressed parts of it. Workbooks are
// stored as `sheet` artifacts, so versions, the output panel and export are shared.

import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import {
  applySheetChanges,
  areaName,
  bookText,
  cellName,
  columnName,
  DEFAULT_SHEET_STYLE,
  freeName,
  isDateFormat,
  isFilled,
  MAX_ARTIFACT_CONTENT_BYTES,
  overlap,
  parseArea,
  parseBook,
  parseCell,
  SHEET_FORMATS,
  SHEET_IN_THE_MAKING,
  SheetCalc,
  sheetChangeSchema,
  SheetChangeError,
  SheetError,
  sheetPlanSchema,
  sheetStyleIdSchema,
  usedArea,
  withRoom,
  type Area,
  type SheetBook,
  type SheetChange,
  type SheetTab,
} from '@kodax-space/space-ipc-schema';
import type { ArtifactStore } from '../artifact/store.js';
import { resolveInsideProject } from '../ipc/files-core.js';
import type { SessionRunContext } from '../kodax/session-run-context.js';
import type { TemplateStore } from '../templates/template-store.js';
import * as tool from '../slides/session-tool.js';
import { isGivenFile } from './given-files.js';
import { MAX_TABLE_FILE_BYTES, readTables, SheetReadError, TABLE_FILE } from './sheets-read.js';

const STYLE_LIST = [
  'blue (business, the usual one)',
  'plain (light gray names; lists and everyday tables)',
  'green (finance, stock, field work)',
  'warm (people, events, shops)',
  'slate (dark; data and reports)',
  'lined (black lines around every cell; forms to print and sign)',
].join(' | ');

const CELLS = [
  'Cells: numbers as JSON numbers; formulas as "=C3-D3", with the English names of the functions; days as "2026-12-24", percent as "12%", amounts as "¥1,200"; "" leaves a cell empty. Long numbers such as phone or ID numbers as strings.',
  `A format is one of ${Object.keys(SHEET_FORMATS).join(', ')}, or an Excel number format. wan shows 123456 as 12.3万.`,
  'Colors: head, onhead, soft, accent, muted follow the style of the workbook; otherwise #RRGGBB.',
].join('\n');

const TABLE_FIELDS = {
  at: { type: 'string', description: 'Its upper left cell; below what is there when left out.' },
  title: {
    type: 'string',
    description: 'A line above the table. Leave it out when the name of the tab says it.',
  },
  columns: {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        format: { type: 'string' },
        width: { type: 'number', description: 'Pixels; fits the words when left out.' },
        options: {
          type: 'array',
          items: { type: 'string' },
          description: 'The words to choose from, for states and kinds.',
        },
        check: { type: 'boolean', description: 'Ticked or not; true and false in the rows.' },
        wrap: { type: 'boolean', description: 'For long words.' },
      },
      required: ['name'],
    },
  },
  rows: { type: 'array', items: { type: 'array', items: {} } },
  total: {
    type: 'array',
    items: {},
    description: 'The last row, such as ["合计","","=SUM(C2:C9)"].',
  },
};

export const CREATE_SHEET_TOOL = {
  name: 'create_sheet',
  description: [
    'Make a workbook (Excel / 表格: budget, schedule, list, tracker, ledger, analysis of data) the user sees filling in, edits like Excel, and saves as an Excel file with working formulas.',
    'Use this, not create_office_artifact or write_partner_deliverable, for anything that is to be a table of its own. Not for a table inside a document or on a slide, and not for a short answer in the conversation.',
    'When the user has an Excel or CSV file to work from, pass it as file: it is read in as it is and becomes the start of a new workbook; their file is never changed. Then look at it with read_sheet before anything else.',
    'A workbook of two tables or more, or one that others will fill in, is made with the user, in this order:',
    '1. Know what it is for. Read what they gave you, then ask what is still open with ask_user_question: one call, at most 4 short questions with ready answers. Leave out what you can already tell.',
    '2. The plan: every table with its columns, in plan. The user goes over it on the right, where they rename, add and drop columns. So say in a sentence what to look at and end your turn.',
    '3. The tables, once they say to start. Read the workbook again, it is theirs now, and fill one table per call with update_sheet {op:"table", tab, columns, rows, total?}; the answer names the next. They watch each one appear.',
    'One simple table is made at once: in tables, no plan.',
    'Whatever can be worked out is a formula, never a number you worked out yourself. Numbers that are assumed, such as a rate or a target, stand once, in a cell of their own with a name beside it, and formulas point there. A summary points at the table it sums up with SUMIFS or COUNTIFS. One fact per cell, no blank rows inside a table, no joined cells in it.',
    'Then make it easy to read: a rule for what needs attention (late, over budget, too little in stock), a chart when the numbers have a shape.',
    'Only use facts and numbers from the materials or the user. A missing one stays empty and you tell the user; never fill in names, amounts or dates they did not give. When they want a table to be filled in later, leave the rows empty but keep the formulas, lists and formats.',
    '',
    CELLS,
  ].join('\n'),
  sideEffect: 'mutates-state' as const,
  input_schema: {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      title: {
        type: 'string',
        description: 'What the workbook is called, in the language of the user.',
      },
      style: {
        type: 'string',
        enum: sheetStyleIdSchema.options,
        description: `Use the one the user chose; otherwise pick a fitting one. ${STYLE_LIST}`,
      },
      file: {
        type: 'string',
        description:
          'An .xlsx, .xls or .csv file to start from: its path in the current folder, or that of a file the user added.',
      },
      template: {
        type: 'string',
        description:
          'The id of a template of the user’s own, as they chose it: the workbook begins as a copy of it. No plan then.',
      },
      plan: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'The name of the tab, short.' },
            about: {
              type: 'string',
              description: 'What it will say and where its numbers come from.',
            },
            columns: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  about: {
                    type: 'string',
                    description: 'Such as "¥", "one of 未开始/进行中/已完成", "计划 - 实际".',
                  },
                },
                required: ['name'],
              },
            },
          },
          required: ['name', 'columns'],
        },
      },
      tables: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'The name of the tab.' },
            ...TABLE_FIELDS,
          },
          required: ['name', 'columns', 'rows'],
        },
      },
      review: {
        type: 'boolean',
        description: 'false only when the user wants it at once, without seeing a plan.',
      },
    },
    required: ['title'],
  },
};

export const READ_SHEET_TOOL = {
  name: 'read_sheet',
  description:
    'Read a workbook made with create_sheet: its version, its tables with ids, cells with their formulas and what these come to, rules, charts and comments. The user edits it too, so read it before changing what you did not just write. A long table is shown by its first rows and what its columns hold; ask for a range such as "A200:H400" to see more.',
  sideEffect: 'readonly' as const,
  input_schema: {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      artifactId: { type: 'string' },
      tab: { type: 'string', description: 'Only this table, by its id or name.' },
      range: { type: 'string', description: 'Only these cells of it.' },
    },
    required: ['artifactId'],
  },
};

export const UPDATE_SHEET_TOOL = {
  name: 'update_sheet',
  description: [
    'Change parts of a workbook made with create_sheet. Each change names a table by its id or name, and cells by their address; everything else stays exactly as it is.',
    'When the user selected cells, change only those. Never recreate the workbook for an edit.',
    '',
    'changes, applied in order, together or not at all:',
    '- {op:"table", tab, at?, title?, columns:[{name, format?, options?, check?, width?, wrap?}], rows, total?} a whole table with its looks',
    '- {op:"write", tab, at:"C3", rows:[[…],[…]]} values and formulas from a cell on; looks stay, null passes a cell over',
    '- {op:"clear", tab, range, what?:"values"|"look"|"all"}',
    '- {op:"format", tab, range, format?, bold?, italic?, underline?, strike?, size?, color?, fill?, align?, valign?, wrap?} null takes one away',
    '- {op:"border", tab, range, sides:"all"|"outer"|"rows"|"top"|"bottom"|"none", weight?:"thin"|"medium", color?}',
    '- {op:"options", tab, range, options:["未开始",…]} a list to choose from, [] takes it away · {op:"check", tab, range, on?}',
    '- {op:"rule", tab, rule:{id?, range, when:{is:"gt"|"ge"|"lt"|"le"|"eq"|"ne"|"between"|"contains"|"empty"|"twice"|"top"|"bottom"|"above"|"below", value?, to?}, look:{fill?, color?, bold?}}} makes cells stand out; value "=B2" goes along row by row, "=$B$2" stays; or {id?, range, scale:["#FFFFFF","#5BA58C"]}, or {id?, range, bar:"accent"} · {op:"remove_rule", tab, rule}',
    '- {op:"chart", tab, chart:{id?, kind:"bar"|"row"|"stacked"|"line"|"area"|"pie"|"donut", title, names:"A3:A9", series:[{name:"=C2", values:"C3:C9"}], at?:"G2", w?, h?}} it follows its cells; sources without the row of totals; another table as \'By month\'!A2:A9 · {op:"remove_chart", tab, chart}',
    '- {op:"insert_rows"|"delete_rows", tab, at:5, count?} · {op:"insert_columns"|"delete_columns", tab, at:"C", count?} formulas follow; rows put in right above the totals are counted in them',
    '- {op:"sort", tab, range:"A3:E11", by:[{column:"D", down?}]} without the names and totals · {op:"filter", tab, range:"A2:E11"|null} · {op:"filter_by", tab, column, only?:[…], when?}',
    '- {op:"size", tab, sizes:{"B":160,"D:F":null}} null fits the words · {op:"freeze", tab, rows?, columns?} · {op:"merge"|"unmerge", tab, range} · {op:"move", tab, from, to}',
    '- {op:"add_tab", name, plan?:{about, columns:[{name, about?}]}} · {op:"rename_tab", tab, name} · {op:"remove_tab", tab} · {op:"move_tab", tab, after}',
    '- {op:"style", style} · {op:"title", title}',
    '- {op:"start"} when they say in the conversation that the plan is fine; if they pressed start themselves it is already done · {op:"finish"} when the tables not made yet are not needed',
    '- {op:"reply", comment, text} answers a comment in the same call that does what it asks, in one short sentence.',
    CELLS,
    'baseVersion is the version you last saw; if the same cells changed since, the call is refused and you read again. The answer names formulas that come to an error: put those right.',
  ].join('\n'),
  sideEffect: 'mutates-state' as const,
  input_schema: {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      artifactId: { type: 'string' },
      baseVersion: { type: 'integer' },
      changes: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            op: { type: 'string' },
            tab: { type: 'string' },
            range: { type: 'string' },
          },
          required: ['op'],
        },
      },
      summary: { type: 'string', description: 'What changed, in a few words.' },
    },
    required: ['artifactId', 'baseVersion', 'changes'],
  },
};

const nameSchema = z.string().trim().min(1).max(60);
const tableSchema = z.object({ name: nameSchema }).passthrough();
const createInput = z
  .object({
    title: z.string().trim().min(1).max(256),
    style: sheetStyleIdSchema.optional(),
    file: z.string().trim().min(1).max(4096).optional(),
    template: z.string().max(64).optional(),
    plan: z
      .array(
        z.object({
          name: nameSchema,
          about: z.string().max(600).default(''),
          columns: sheetPlanSchema.shape.columns,
        }),
      )
      .max(20)
      .optional(),
    tables: z.array(tableSchema).max(20).optional(),
    review: z.boolean().default(true),
  })
  .strict();
const readInput = z
  .object({
    artifactId: z.string().min(1).max(128),
    tab: z.string().max(60).optional(),
    range: z.string().max(40).optional(),
  })
  .strict();
const updateInput = z
  .object({
    artifactId: z.string().min(1).max(128),
    baseVersion: z.number().int().positive(),
    changes: z.array(sheetChangeSchema).min(1).max(200),
    summary: z.string().max(400).optional(),
  })
  .strict();

const movedOn = (current: number, asked: number): string =>
  tool.movedOn('workbook', 'read_sheet', current, asked);

// ---- telling the agent what is there

const tabNamed = (book: SheetBook, wanted: string): SheetTab | undefined =>
  book.tabs.find((tab) => tab.id === wanted) ??
  book.tabs.find((tab) => tab.name.toLowerCase() === wanted.toLowerCase());

const FIRST_ROWS = 60;
const MOST_CELLS = 6000;

function cellSays(calc: SheetCalc, at: number, r: number, c: number): string {
  const cell = calc.book.tabs[at]!.cells[r]?.[c];
  if (!isFilled(cell)) return '';
  const value = calc.value(at, r, c);
  const words =
    typeof value === 'number' && !isDateFormat(calc.formatAt(at, r, c))
      ? String(Math.round(value * 1e6) / 1e6)
      : calc.shown(at, r, c).text;
  const plain = words.replaceAll('\n', '<br>').replaceAll('|', '\\|');
  return cell!.f === undefined ? plain : `=${cell!.f} → ${plain}`;
}

/** What a long column holds, so that the rows need not all be read. */
function columnSays(calc: SheetCalc, at: number, c: number, from: number, to: number): string {
  const counts = new Map<string, number>();
  const numbers: number[] = [];
  let empty = 0;
  for (let r = from; r <= to; r += 1) {
    const value = calc.value(at, r, c);
    if (value === null || value === '') empty += 1;
    else if (typeof value === 'number') numbers.push(value);
    if (typeof value === 'string' && counts.size < 2000)
      counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  const parts: string[] = [];
  if (numbers.length > 0) {
    const [least, most] = [
      numbers.reduce((a, b) => Math.min(a, b)),
      numbers.reduce((a, b) => Math.max(a, b)),
    ];
    const total = Math.round(numbers.reduce((a, b) => a + b, 0) * 100) / 100;
    parts.push(`${numbers.length} numbers from ${least} to ${most}, sum ${total}`);
  }
  if (counts.size > 0) {
    const often = [...counts].sort(([, a], [, b]) => b - a).slice(0, 6);
    parts.push(
      `${counts.size} different words, most often ${often.map(([word, count]) => `${word.slice(0, 24)} (${count})`).join(', ')}`,
    );
  }
  if (empty > 0) parts.push(`${empty} empty`);
  return `${columnName(c)}: ${parts.join('; ') || 'empty'}`;
}

function describeTab(calc: SheetCalc, at: number, asked?: Area): string {
  const tab = calc.book.tabs[at]!;
  const used = usedArea(tab);
  const lines = [
    `## ${tab.id} "${tab.name}" ${used ? areaName(used) : 'empty'}${tab.plan ? ' (still to be made)' : ''}`,
  ];
  if (tab.plan) {
    lines.push(`about: ${JSON.stringify(tab.plan.about)}`);
    lines.push(
      `columns: ${tab.plan.columns.map(({ name, about }) => (about ? `${name} (${about})` : name)).join(' | ')}`,
    );
  }
  const shown = used && overlap(asked ?? used, used);
  if (shown) {
    const width = shown.c2 - shown.c1 + 1;
    const most = Math.max(
      5,
      Math.min(asked ? Infinity : FIRST_ROWS, Math.floor(MOST_CELLS / width)),
    );
    const last = Math.min(shown.r2, shown.r1 + most - 1);
    const columns = Array.from({ length: width }, (_, c) => shown.c1 + c);
    lines.push(`   | ${columns.map(columnName).join(' | ')}`);
    for (let r = shown.r1; r <= last; r += 1) {
      const cells = columns.map((c) => cellSays(calc, at, r, c));
      if (cells.some((cell) => cell !== '')) lines.push(`${r + 1} | ${cells.join(' | ')}`);
    }
    if (last < shown.r2) {
      lines.push(
        `… ${shown.r2 - last} more rows, down to row ${shown.r2 + 1}. What the columns hold below row 1:`,
      );
      lines.push(...columns.map((c) => columnSays(calc, at, c, 1, shown.r2)));
    }
    const middle = Math.floor((shown.r1 + last + 1) / 2);
    const formats = columns.flatMap((c) => {
      const format = calc.formatAt(at, middle, c);
      return format ? [`${columnName(c)} ${format}`] : [];
    });
    if (formats.length > 0) lines.push(`formats: ${formats.join(', ')}`);
  }
  if (tab.freeze)
    lines.push(`held in place: ${tab.freeze.rows} rows, ${tab.freeze.columns} columns`);
  if (tab.filter)
    lines.push(
      `filter: ${tab.filter.range}${tab.filter.by ? ` by ${JSON.stringify(tab.filter.by)}` : ''}`,
    );
  if (tab.merges?.length) lines.push(`joined: ${tab.merges.join(', ')}`);
  for (const rule of tab.rules ?? []) lines.push(`rule ${JSON.stringify(rule)}`);
  for (const chart of tab.charts ?? []) lines.push(`chart ${JSON.stringify(chart)}`);
  for (const comment of (calc.book.comments ?? []).filter((item) => item.tab === tab.id)) {
    const said = comment.thread.map(({ by, text }) => `${by}: ${JSON.stringify(text)}`).join(' / ');
    const open = comment.thread.at(-1)!.by === 'user' ? ' [unanswered]' : '';
    lines.push(`comment ${comment.id} on ${comment.range}${open} ${said}`);
  }
  return lines.join('\n');
}

/** Formulas that come to an error, which whoever wrote them wants to know. */
function errorsIn(book: SheetBook): string[] {
  const calc = new SheetCalc(book);
  const found: string[] = [];
  book.tabs.forEach((tab, at) =>
    tab.cells.forEach((row, r) =>
      row.forEach((cell, c) => {
        if (cell?.f === undefined || found.length >= 8) return;
        const value = calc.value(at, r, c);
        if (value instanceof SheetError)
          found.push(`${tab.name}!${cellName(r, c)} =${cell.f} → ${value.code}`);
      }),
    ),
  );
  return found;
}

/** What to do next while the workbook is being made table by table. */
function nextTable({ tabs, planning }: SheetBook): string[] {
  const waiting = tabs.filter((tab) => tab.plan);
  const [next] = waiting;
  if (!next) return [];
  if (planning)
    return [
      'The plan is in front of the user now. End your turn: they change it there or tell you what to change, and say when to start.',
    ];
  const { about, columns } = next.plan!;
  return [
    `${waiting.length} tables still to be made. Next: ${next.id} ${JSON.stringify(next.name)}: ${JSON.stringify(about)}, columns ${JSON.stringify(columns)}. Fill it now with update_sheet [{op:"table", tab:"${next.id}", …}], that one table only.`,
  ];
}

// ---- when both work on it

function touched(change: SheetChange, tab: SheetTab): Area | null {
  const place =
    'range' in change
      ? change.range
      : change.op === 'move'
        ? change.from
        : 'at' in change
          ? change.at
          : null;
  if (typeof place !== 'string') return null;
  const area = parseArea(place);
  if (!area) return null;
  const start = parseCell(place.split(':')[0]!);
  if (change.op === 'write' && start)
    return {
      ...{ r1: start.r, c1: start.c, r2: start.r + change.rows.length - 1 },
      c2: start.c + Math.max(1, ...change.rows.map((row) => row.length)) - 1,
    };
  if (change.op === 'table' && start)
    return {
      ...{ r1: start.r, c1: start.c, r2: start.r + change.rows.length + 2 },
      c2: start.c + change.columns.length - 1,
    };
  return overlap(area, usedArea(tab) ?? area);
}

const MOVES: ReadonlySet<string> = new Set([
  ...['insert_rows', 'delete_rows', 'insert_columns', 'delete_columns', 'move', 'sort'],
]);
/**
 * Whether changes meant for an earlier version still say what they were meant to say: the user goes
 * on typing while the agent works, and only the same cells stand in the way.
 */
function stillFit(
  changes: readonly SheetChange[],
  meant: SheetBook | null,
  now: SheetBook,
): boolean {
  if (!meant) return false;
  const moved = new Set<string>();
  return changes.every((change) => {
    if (!('tab' in change)) return true;
    const [was, is] = [tabNamed(meant, change.tab), tabNamed(now, change.tab)];
    // Behind a change that moves cells, addresses are those of cells this check does not know.
    if (is && moved.has(is.id)) return JSON.stringify(was?.cells) === JSON.stringify(is.cells);
    if (is && MOVES.has(change.op)) moved.add(is.id);
    // It may be one that an earlier change in the same call adds.
    if (!was) return !is;
    // After rows came or went, the same address is another cell.
    if (!is || is.shape !== was.shape) return false;
    const area = touched(change, is);
    if (!area) return true;
    for (let r = area.r1; r <= area.r2; r += 1)
      for (let c = area.c1; c <= area.c2; c += 1) {
        const [a, b] = [was.cells[r]?.[c], is.cells[r]?.[c]];
        if (a?.v !== b?.v || a?.f !== b?.f) return false;
      }
    return true;
  });
}

// ---- the tools

/** Reads a file the user has: one in the folder, or one they added to the conversation. */
async function readGiven(file: string, ctx: SessionRunContext, title: string) {
  if (!TABLE_FILE.test(file))
    throw new SheetReadError('only .xlsx, .xls and .csv files can be read in');
  const isOutside = path.isAbsolute(file) && isGivenFile(ctx.sessionId, file);
  let found: string;
  try {
    found = isOutside ? file : await resolveInsideProject(ctx.projectRoot, file);
    const stat = await lstat(found);
    if (!stat.isFile()) throw new Error('not a file');
    if (stat.size > MAX_TABLE_FILE_BYTES)
      throw new SheetReadError(
        'the file is larger than 10 MB; ask the user for a smaller part of it',
      );
  } catch (error) {
    if (error instanceof SheetReadError) throw error;
    throw new SheetReadError(
      `"${path.basename(file)}" is not in the current folder and was not added to this conversation; ask the user to add it`,
    );
  }
  return readTables(path.basename(found), await readFile(found), title);
}

const NO_TEMPLATE =
  'Error: that template is not there any more. Tell the user, and make the workbook without it.';
const FILL_IN =
  'It is a copy of the user’s template, and they watch it being filled in. Names, formulas, lists, rules and looks are theirs and stay; the rows are samples or empty. Put what the user gave you in their place with update_sheet, table by table: "write" over the samples, "insert_rows" or "delete_rows" so that each table is as long as what it holds, "clear" what nothing is known for. Do not write over a formula. A cell nobody has told you about stays empty, and you tell the user which.';

export interface SheetToolDeps {
  readonly store: Pick<ArtifactStore, 'upsert' | 'read'>;
  readonly templates: Pick<TemplateStore, 'book'>;
  readonly notifyChanged: (payload: {
    id: string;
    sessionId: string;
    reason: 'created' | 'version';
  }) => void;
}

export function makeSheetToolHandlers(deps: SheetToolDeps): Record<string, tool.ToolHandler> {
  const load = async (
    id: string,
    ctx: SessionRunContext,
  ): Promise<{ book: SheetBook; version: number } | string> => {
    const stored = await deps.store.read(id);
    if (!stored || stored.ref.kind !== 'sheet' || stored.ref.sessionId !== ctx.sessionId)
      return 'Error: no workbook with this artifactId in this session.';
    const book = parseBook(stored.content ?? '');
    return book
      ? { book, version: stored.version }
      : 'Error: this workbook was made by a newer version of Space.';
  };
  const save = async (
    ctx: SessionRunContext,
    made: SheetBook,
    summary: string,
    on?: { readonly id: string; readonly baseVersion: number },
  ): Promise<string> => {
    const book = withRoom(
      made,
      made.tabs.map((tab) => tab.id),
    );
    const content = bookText(book);
    if (Buffer.byteLength(content) > MAX_ARTIFACT_CONTENT_BYTES)
      return 'Error: this is more than one workbook can hold. Ask the user for a smaller part of it. Nothing changed.';
    const saved = await deps.store.upsert({
      sessionId: ctx.sessionId,
      surface: ctx.surface,
      kind: 'sheet',
      title: book.title,
      content,
      summary: book.tabs.some((tab) => tab.plan) ? SHEET_IN_THE_MAKING : summary.slice(0, 500),
      ...on,
    });
    // The user edits it too; a change of theirs may have landed since this one was read.
    if (saved.outdated) return movedOn(saved.version, on!.baseVersion);
    deps.notifyChanged({
      id: saved.id,
      sessionId: ctx.sessionId,
      reason: saved.created ? 'created' : 'version',
    });
    const errors = errorsIn(book);
    return [
      `Workbook ${saved.created ? 'created' : 'updated'}: "${book.title}" (id=${saved.id}, v${saved.version}). Pass this id as artifactId and the number as baseVersion. Tables: ${book.tabs.map((tab) => `${tab.id} "${tab.name}"${tab.plan ? '' : ` ${areaName(usedArea(tab) ?? { r1: 0, c1: 0, r2: 0, c2: 0 })}`}`).join(', ')}. The user edits it in the output panel and can save it as Excel there.`,
      ...(errors.length > 0
        ? [`These come to an error, put them right: ${errors.join('; ')}`]
        : []),
      ...nextTable(book),
    ].join('\n');
  };
  const run = <T>(
    name: string,
    schema: z.ZodType<T, z.ZodTypeDef, unknown>,
    body: (input: T, ctx: SessionRunContext) => Promise<string>,
  ): tool.ToolHandler => tool.sessionTool(name, schema, SheetChangeError, body);

  return {
    [CREATE_SHEET_TOOL.name]: run('create_sheet', createInput, async (input, ctx) => {
      let book: SheetBook = {
        ...{ version: 1, title: input.title, style: input.style ?? DEFAULT_SHEET_STYLE },
        ...{ looks: [{}], tabs: [] },
      };
      let notes: readonly string[] = [];
      if (input.template) {
        const template = await deps.templates.book(input.template);
        if (!template) return NO_TEMPLATE;
        book = { ...template, title: input.title };
      } else if (input.file) {
        try {
          const read = await readGiven(input.file, ctx, input.title);
          notes = read.notes;
          book = { ...read.book, style: book.style };
        } catch (error) {
          if (error instanceof SheetReadError) return `Error: ${error.message}. Nothing was made.`;
          throw error;
        }
      }
      const given = [...(input.plan ?? []), ...(input.tables ?? [])];
      if (given.length === 0 && !input.file && !input.template)
        return 'Error: say what is in the workbook: plan, tables or file.';
      const taken: SheetBook['tabs'][number][] = [...book.tabs];
      const start = taken.length;
      given.forEach(({ name }, at) => {
        const plan = at < (input.plan?.length ?? 0) ? input.plan![at]! : null;
        taken.push({
          ...{
            id: `s${start + at + 1}`,
            name: freeName({ ...book, tabs: taken }, name),
            shape: 0,
            cells: [],
          },
          ...(plan ? { plan: { about: plan.about, columns: plan.columns } } : {}),
        });
      });
      book = { ...book, tabs: taken };
      const changes = (input.tables ?? []).map(({ name: _name, ...table }, at) => {
        const parsed = sheetChangeSchema.safeParse({
          ...table,
          ...{ op: 'table', tab: `s${start + (input.plan?.length ?? 0) + at + 1}` },
        });
        if (parsed.success) return parsed.data;
        const issue = parsed.error.issues[0];
        throw new SheetChangeError(`tables.${at}.${issue?.path.join('.')}: ${issue?.message}`);
      });
      const made = applySheetChanges(book, changes);
      const planned = (input.plan?.length ?? 0) > 0 && input.review;
      const said = await save(ctx, planned ? { ...made, planning: true } : made, 'first draft');
      if (input.template && !said.startsWith('Error')) {
        const calc = new SheetCalc(made);
        return [said, FILL_IN, ...made.tabs.map((_, at) => describeTab(calc, at))].join('\n\n');
      }
      return notes.length > 0 ? `${said}\nTell the user: ${notes.join('; ')}.` : said;
    }),
    [READ_SHEET_TOOL.name]: run('read_sheet', readInput, async (input, ctx) => {
      const found = await load(input.artifactId, ctx);
      if (typeof found === 'string') return found;
      const { book, version } = found;
      const calc = new SheetCalc(book);
      const area = input.range === undefined ? undefined : parseArea(input.range);
      if (area === null) return `Error: "${input.range}" is not a range; write it like A1:F40.`;
      const only =
        input.tab === undefined ? (area ? book.tabs[0]! : null) : tabNamed(book, input.tab);
      if (only === undefined) return `Error: there is no table "${input.tab}".`;
      const tabs = only ? [only] : book.tabs;
      const state = book.planning ? ' (plan, still with the user)' : '';
      return [
        `"${book.title}" version=${version} style=${book.style}${state}`,
        ...tabs.map((tab) => describeTab(calc, book.tabs.indexOf(tab), area)),
      ].join('\n\n');
    }),
    [UPDATE_SHEET_TOOL.name]: run('update_sheet', updateInput, async (input, ctx) => {
      const found = await load(input.artifactId, ctx);
      if (typeof found === 'string') return found;
      const { book, version } = found;
      const behind = version !== input.baseVersion;
      if (behind) {
        const meant = await deps.store.read(input.artifactId, input.baseVersion);
        if (!stillFit(input.changes, parseBook(meant?.content ?? ''), book))
          return movedOn(version, input.baseVersion);
      }
      const isStart = input.changes.some(({ op }) => op === 'start');
      if (
        book.planning &&
        !isStart &&
        input.changes.some(({ op }) => op === 'table' || op === 'write')
      )
        return 'Error: the user is still going over the plan; tables come after they say to start. Nothing changed.';
      // Whatever it says, a reply made here comes from the agent.
      const changes = input.changes.map((change) =>
        change.op === 'reply' ? { ...change, by: 'agent' as const } : change,
      );
      const said = await save(ctx, applySheetChanges(book, changes), input.summary ?? 'changed', {
        id: input.artifactId,
        baseVersion: version,
      });
      return behind && !said.startsWith('Error')
        ? `${said}\nThe user changed other parts meanwhile: read_sheet before you change those.`
        : said;
    }),
  };
}
