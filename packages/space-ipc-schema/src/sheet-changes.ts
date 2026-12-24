// Applies addressed edits to a workbook. The agent and the person at the page make the same kinds of
// changes, so an edit in one place never undoes what the other did elsewhere.

import { z } from 'zod';
import { isReadableFormat, SHEET_FORMATS, typedFor, type SheetFormatName } from './sheet-format.js';
import {
  copiedFormula,
  followedFormula,
  parseFormula,
  plainFormula,
  renamedFormula,
  SheetFormulaError,
  shiftedFormula,
} from './sheet-formula.js';
import {
  areaName,
  cellName,
  columnIndex,
  columnsOf,
  holds,
  isInside,
  isWholeColumns,
  isWholeRows,
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  overlap,
  parseArea,
  parseCell,
  rowsOf,
  shiftRange,
  type Area,
  type Shift,
} from './sheet-refs.js';
import { optionColor, sheetStyle } from './sheet-styles.js';
import { SheetCalc } from './sheet-calc.js';
import { compareValues } from './sheet-values.js';
import { carriedOn, rowsAdded, stretched, tableOf } from './sheet-table.js';
import {
  bookProblem,
  isFilled,
  lookOf,
  SHEET_SIDES,
  sheetChartSchema,
  sheetColorSchema,
  sheetLookSchema,
  sheetOptionSchema,
  sheetPlanSchema,
  sheetRuleSchema,
  sheetStyleIdSchema,
  sheetTestSchema,
  usedArea,
  type SheetBook,
  type SheetCell,
  type SheetLook,
  type SheetOption,
  type SheetRow,
  type SheetTab,
  type SheetTest,
} from './sheets.js';

const id = z.string().min(1).max(40);
const range = z.string().min(1).max(200);
const name = z.string().trim().min(1).max(31);
const count = z.number().int().min(1).max(MAX_SHEET_ROWS);
const typed = z.union([z.string().max(8000), z.number(), z.boolean(), z.null()]);
export type SheetTyped = z.infer<typeof typed>;
const options = z.array(z.union([z.string().trim().min(1).max(60), sheetOptionSchema])).max(100);
const flag = z.boolean().nullish();

/** A cell with its look written out, so that it means the same in any workbook. */
export interface LooseCell {
  readonly v?: string | number | boolean;
  readonly f?: string;
  readonly look?: SheetLook;
}
const looseCellSchema: z.ZodType<LooseCell> = z.object({
  v: z.union([z.string(), z.number(), z.boolean()]).optional(),
  f: z.string().optional(),
  look: sheetLookSchema.optional(),
});

const formatSchema = z.object({
  bold: flag,
  italic: flag,
  underline: flag,
  strike: flag,
  wrap: flag,
  size: z.number().min(6).max(72).nullish(),
  color: sheetColorSchema.nullish(),
  fill: sheetColorSchema.nullish(),
  align: z.enum(['left', 'center', 'right']).nullish(),
  valign: z.enum(['top', 'middle', 'bottom']).nullish(),
  /** One of the names of SHEET_FORMATS, or an Excel number format. */
  format: z.string().min(1).max(120).nullish(),
});
export type SheetFormatting = z.infer<typeof formatSchema>;

const columnSchema = z.object({
  name: z.string().trim().max(120),
  format: z.string().min(1).max(120).optional(),
  width: z.number().min(30).max(600).optional(),
  align: z.enum(['left', 'center', 'right']).optional(),
  wrap: z.boolean().optional(),
  options: options.optional(),
  check: z.boolean().optional(),
});

export const sheetChangeSchema = z.discriminatedUnion('op', [
  /** Cells exactly as they are to be; null empties one. */
  z.object({
    op: z.literal('put'),
    tab: id,
    at: range,
    cells: z.array(z.array(looseCellSchema.nullable())),
  }),
  /** What could have been typed: numbers, words, days and formulas. Null passes a cell over. */
  z.object({ op: z.literal('write'), tab: id, at: range, rows: z.array(z.array(typed)) }).strict(),
  z
    .object({
      op: z.literal('table'),
      tab: id,
      at: range.optional(),
      title: z.string().trim().max(200).optional(),
      columns: z.array(columnSchema).min(1).max(MAX_SHEET_COLUMNS),
      rows: z.array(z.array(typed)).max(MAX_SHEET_ROWS),
      total: z.array(typed).optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal('clear'),
      tab: id,
      range,
      what: z.enum(['all', 'values', 'look']).default('values'),
    })
    .strict(),
  z.object({ op: z.literal('format'), tab: id, range, ...formatSchema.shape }).strict(),
  z
    .object({
      op: z.literal('border'),
      tab: id,
      range,
      sides: z.enum([
        'all',
        'inner',
        'outer',
        'top',
        'right',
        'bottom',
        'left',
        'rows',
        'columns',
        'none',
      ]),
      weight: z.enum(['thin', 'medium']).default('thin'),
      color: sheetColorSchema.optional(),
    })
    .strict(),
  /** The words a cell takes; none takes the list away. */
  z.object({ op: z.literal('options'), tab: id, range, options }).strict(),
  z
    .object({ op: z.literal('list'), list: id, options: z.array(sheetOptionSchema).min(1) })
    .strict(),
  z.object({ op: z.literal('check'), tab: id, range, on: z.boolean().default(true) }).strict(),
  z
    .object({ op: z.literal('rule'), tab: id, rule: sheetRuleSchema.partial({ id: true }) })
    .strict(),
  z.object({ op: z.literal('remove_rule'), tab: id, rule: id }).strict(),
  z
    .object({
      op: z.literal('chart'),
      tab: id,
      chart: sheetChartSchema.partial({ id: true, at: true, w: true, h: true }),
    })
    .strict(),
  z.object({ op: z.literal('remove_chart'), tab: id, chart: id }).strict(),
  z.object({ op: z.literal('insert_rows'), tab: id, at: count, count: count.default(1) }).strict(),
  z.object({ op: z.literal('delete_rows'), tab: id, at: count, count: count.default(1) }).strict(),
  z
    .object({ op: z.literal('insert_columns'), tab: id, at: z.string(), count: count.default(1) })
    .strict(),
  z
    .object({ op: z.literal('delete_columns'), tab: id, at: z.string(), count: count.default(1) })
    .strict(),
  /** Pixels by "B", "B:D", "3" or "3:9"; null is as wide as what is in it, 0 hides. */
  z
    .object({
      op: z.literal('size'),
      tab: id,
      sizes: z.record(z.number().min(0).max(2000).nullable()),
    })
    .strict(),
  z.object({ op: z.literal('merge'), tab: id, range }).strict(),
  z.object({ op: z.literal('unmerge'), tab: id, range }).strict(),
  z
    .object({
      op: z.literal('freeze'),
      tab: id,
      rows: z.number().int().min(0).max(50).default(0),
      columns: z.number().int().min(0).max(20).default(0),
    })
    .strict(),
  z
    .object({
      op: z.literal('sort'),
      tab: id,
      /** Only what changes places, without the row of names or of totals. */
      range,
      by: z
        .array(z.object({ column: z.string(), down: z.boolean().default(false) }))
        .min(1)
        .max(5),
    })
    .strict(),
  /** The row of names comes first in the range; null takes the filter away. */
  z.object({ op: z.literal('filter'), tab: id, range: range.nullable() }).strict(),
  z
    .object({
      op: z.literal('filter_by'),
      tab: id,
      column: z.string(),
      only: z.array(z.string()).max(MAX_SHEET_ROWS).optional(),
      when: sheetTestSchema.optional(),
    })
    .strict(),
  /** Cells taken elsewhere; what points at them follows. */
  z.object({ op: z.literal('move'), tab: id, from: range, to: range }).strict(),
  z.object({ op: z.literal('gridlines'), tab: id, on: z.boolean() }).strict(),
  z
    .object({
      op: z.literal('add_tab'),
      name,
      after: id.nullable().optional(),
      plan: sheetPlanSchema.optional(),
    })
    .strict(),
  z.object({ op: z.literal('copy_tab'), tab: id, name }).strict(),
  z.object({ op: z.literal('rename_tab'), tab: id, name }).strict(),
  z.object({ op: z.literal('remove_tab'), tab: id }).strict(),
  z.object({ op: z.literal('move_tab'), tab: id, after: id.nullable() }).strict(),
  z.object({ op: z.literal('plan'), tab: id, plan: sheetPlanSchema }).strict(),
  z.object({ op: z.literal('title'), title: z.string().trim().min(1).max(256) }).strict(),
  z.object({ op: z.literal('style'), style: sheetStyleIdSchema }).strict(),
  z
    .object({ op: z.literal('comment'), tab: id, range, text: z.string().trim().min(1).max(1000) })
    .strict(),
  z
    .object({
      op: z.literal('reply'),
      comment: id,
      text: z.string().trim().min(1).max(1000),
      by: z.enum(['user', 'agent']).default('agent'),
    })
    .strict(),
  z.object({ op: z.literal('remove_comment'), comment: id }).strict(),
  /** The user is done with the plan, so the tables can be filled in. */
  z.object({ op: z.literal('start') }).strict(),
  /** What is not made yet will not be. */
  z.object({ op: z.literal('finish') }).strict(),
]);
export type SheetChange = z.infer<typeof sheetChangeSchema>;
type Of<Op extends SheetChange['op']> = Extract<SheetChange, { op: Op }>;

export class SheetChangeError extends Error {}
const refuse = (message: string): never => {
  throw new SheetChangeError(message);
};

// ---- places

function areaIn(text: string): Area {
  const area = parseArea(text);
  return area ?? refuse(`"${text}" is not a range; write it like B2:D9, B:D or 2:5`);
}
function columnIn(text: string): number {
  const c = /^[A-Za-z]{1,3}$/.test(text) ? columnIndex(text) : -1;
  return c >= 0 && c < MAX_SHEET_COLUMNS ? c : refuse(`"${text}" is not a column; write it like C`);
}
/** A whole column only as far down as the table is in use. */
function within(tab: SheetTab, area: Area): Area {
  if (!isWholeColumns(area) && !isWholeRows(area)) return area;
  const used = usedArea(tab, true) ?? { r1: 0, c1: 0, r2: 0, c2: 0 };
  return {
    ...area,
    ...(isWholeColumns(area) ? { r2: Math.max(area.r1, used.r2) } : {}),
    ...(isWholeRows(area) ? { c2: Math.max(area.c1, used.c2) } : {}),
  };
}

// ---- cells

/** The workbook while it is being changed: new looks are added as they come up. */
class Draft {
  readonly looks: SheetLook[];
  private readonly places = new Map<string, number>();
  constructor(book: SheetBook) {
    this.looks = [...book.looks];
    this.looks.forEach((look, at) => {
      const key = lookKey(look);
      if (!this.places.has(key)) this.places.set(key, at);
    });
  }
  place(look: SheetLook): number {
    const key = lookKey(look);
    const found = this.places.get(key);
    if (found !== undefined) return found;
    this.looks.push(look);
    this.places.set(key, this.looks.length - 1);
    return this.looks.length - 1;
  }
}
const lookKey = (look: SheetLook): string => {
  const ordered = (value: unknown): unknown =>
    value && typeof value === 'object'
      ? Object.entries(value)
          .filter(([, item]) => item !== undefined)
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([key, item]) => [key, ordered(item)])
      : value;
  return JSON.stringify(ordered(look));
};
const tidyLook = (look: object): SheetLook =>
  Object.fromEntries(
    Object.entries(look).filter(
      ([, value]) => value !== undefined && value !== null && value !== false,
    ),
  );

const cellWith = (cell: SheetCell | null | undefined, look: number): SheetCell | null => {
  const { l: _look, ...rest } = cell ?? {};
  if (look > 0) return { ...rest, l: look };
  return isFilled(rest) ? rest : null;
};

/** Does something to every cell of an area; only the rows it touches are made anew. */
function eachCell(
  tab: SheetTab,
  area: Area,
  act: (cell: SheetCell | null, r: number, c: number) => SheetCell | null,
): SheetTab {
  const cells: SheetRow[] = [...tab.cells];
  for (let r = area.r1; r <= area.r2; r += 1) {
    const row = [...(cells[r] ?? [])];
    let changed = false;
    for (let c = area.c1; c <= area.c2; c += 1) {
      const before = row[c] ?? null;
      const next = act(before, r, c);
      if (next === before) continue;
      while (row.length < c) row.push(null);
      row[c] = next;
      changed = true;
    }
    if (!changed) continue;
    while (row.length > 0 && !row.at(-1)) row.pop();
    while (cells.length < r) cells.push([]);
    cells[r] = row;
  }
  while (cells.length > 0 && cells.at(-1)!.length === 0) cells.pop();
  return { ...tab, cells };
}

/** What a typed value puts into a cell. The way it was written sets a format where there is none. */
export function typedCell(value: SheetTyped, look: SheetLook = {}): LooseCell {
  if (value === null || value === '') return { look };
  if (typeof value !== 'string') return { v: value, look };
  if (/^\s*[=＝]/.test(value) && value.trim().length > 1) {
    const formula = plainFormula(value.trim()).slice(1).trim();
    try {
      parseFormula(formula);
    } catch (error) {
      if (error instanceof SheetFormulaError)
        throw new SheetChangeError(`the formula "=${formula}" cannot be read: ${error.message}`);
      throw error;
    }
    return { f: formula, look };
  }
  if (look.format === SHEET_FORMATS.text) return { v: value, look };
  const { value: v, format } = typedFor(value, look.format);
  return {
    ...(v === null ? {} : { v }),
    look: format && look.format === undefined ? { ...look, format } : look,
  };
}

const placed = (draft: Draft, { look, ...cell }: LooseCell): SheetCell | null =>
  cellWith(cell, look ? draft.place(tidyLook(look)) : 0);

function putRows(
  draft: Draft,
  tab: SheetTab,
  at: string,
  rows: readonly (readonly unknown[])[],
  cellFor: (cell: SheetCell | null, r: number, c: number) => LooseCell | null | undefined,
): SheetTab {
  const start = parseCell(at.split(':')[0]!) ?? refuse(`"${at}" is not a cell; write it like B2`);
  const width = Math.max(0, ...rows.map((row) => row.length));
  if (rows.length === 0 || width === 0) return tab;
  const area = {
    ...{ r1: start.r, c1: start.c },
    ...{ r2: start.r + rows.length - 1, c2: start.c + width - 1 },
  };
  if (area.r2 >= MAX_SHEET_ROWS || area.c2 >= MAX_SHEET_COLUMNS)
    refuse(`that would reach beyond row ${MAX_SHEET_ROWS} or ${MAX_SHEET_COLUMNS} columns`);
  return eachCell(tab, area, (cell, r, c) => {
    const [y, x] = [r - start.r, c - start.c];
    if (x >= rows[y]!.length) return cell;
    const next = cellFor(cell, y, x);
    return next === undefined ? cell : next && placed(draft, next);
  });
}

// ---- how cells look

/** The code of a format given by its name, or by the code itself. */
export function sheetFormat(format: string): string {
  if (format in SHEET_FORMATS) return SHEET_FORMATS[format as SheetFormatName];
  if (!isReadableFormat(format))
    refuse(
      `"${format}" is not a number format; use ${Object.keys(SHEET_FORMATS).join(', ')} or a code such as #,##0.00`,
    );
  return format;
}

function dress(
  book: SheetBook,
  draft: Draft,
  tab: SheetTab,
  area: Area,
  change: (look: SheetLook, r: number, c: number) => object,
): SheetTab {
  // Many cells look the same, and then come to the same again.
  return eachCell(tab, within(tab, area), (cell, r, c) => {
    const before = draft.looks[cell?.l ?? 0] ?? lookOf(book, cell);
    const place = draft.place(tidyLook(change(before, r, c)));
    return place === (cell?.l ?? 0) ? cell : cellWith(cell, place);
  });
}

function withBorder(change: Of<'border'>, area: Area) {
  const { sides, weight, color } = change;
  const edge = { weight, ...(color ? { color } : {}) };
  return (look: SheetLook, r: number, c: number): object => {
    if (sides === 'none') return { ...look, edges: undefined };
    const isEdge = {
      ...{ top: r === area.r1, bottom: r === area.r2, left: c === area.c1, right: c === area.c2 },
    };
    const wanted = SHEET_SIDES.filter((side) => {
      if (sides === 'all') return true;
      if (sides === 'outer') return isEdge[side];
      if (sides === 'inner') return !isEdge[side];
      const across = side === 'top' || side === 'bottom';
      if (sides === 'rows') return across && !isEdge[side];
      if (sides === 'columns') return !across && !isEdge[side];
      return side === sides && isEdge[side];
    });
    if (wanted.length === 0) return look;
    return {
      ...look,
      edges: { ...look.edges, ...Object.fromEntries(wanted.map((side) => [side, edge])) },
    };
  };
}

const optionsOf = (given: z.infer<typeof options>): SheetOption[] =>
  given.map((option, at) =>
    typeof option === 'string' ? { text: option, color: optionColor(option, at) } : option,
  );
const nextId = (letter: string, taken: readonly string[]): string => {
  const numbers = taken.map((one) => Number(new RegExp(`^${letter}(\\d+)$`).exec(one)?.[1] ?? 0));
  return `${letter}${Math.max(0, ...numbers) + 1}`;
};

/** The list with these words, there already or added. */
function listOf(book: SheetBook, wanted: readonly SheetOption[]): readonly [string, SheetBook] {
  const same = Object.entries(book.lists ?? {}).find(
    ([, list]) => JSON.stringify(list) === JSON.stringify(wanted),
  );
  if (same) return [same[0], book];
  const list = nextId('l', Object.keys(book.lists ?? {}));
  return [list, { ...book, lists: { ...book.lists, [list]: [...wanted] } }];
}

// ---- a whole table at once

/** About how wide some words come out, in pixels: Chinese characters are as wide as they are tall. */
export const wordsWidth = (text: string, size = 11, bold = false): number => {
  let ems = 0;
  for (const letter of text) {
    const code = letter.codePointAt(0)!;
    ems +=
      code > 0x2e7f
        ? 1
        : /[ilj.,:;'|!()[\] ]/.test(letter)
          ? 0.3
          : /[A-Zmw%@#&¥]/.test(letter)
            ? 0.72
            : 0.56;
  }
  return ems * size * (96 / 72) * (bold ? 1.05 : 1);
};
const ROOM = 18;
export const LEAST_WIDTH = 56;
export const MOST_WIDTH = 340;
/** A column nobody has said anything about. */
export const USUAL_WIDTH = 100;

function addTable(
  book: SheetBook,
  draft: Draft,
  tab: SheetTab,
  change: Of<'table'>,
): readonly [SheetTab, SheetBook] {
  const { columns, rows, title, total } = change;
  const used = usedArea(tab);
  const start = change.at
    ? (parseCell(change.at.split(':')[0]!) ?? refuse(`"${change.at}" is not a cell`))
    : { r: used ? used.r2 + 2 : 0, c: 0 };
  const style = sheetStyle(book.style);
  const lined = style.lined
    ? {
        edges: Object.fromEntries(
          SHEET_SIDES.map((side) => [side, { weight: 'thin', color: 'line' }]),
        ),
      }
    : {};
  let next = book;
  const looks = columns.map((column): SheetLook => {
    let list: string | undefined;
    if (column.options?.length) [list, next] = listOf(next, optionsOf(column.options));
    return tidyLook({
      ...lined,
      ...{ format: column.format && sheetFormat(column.format), align: column.align, list },
      ...{ check: column.check, wrap: column.wrap },
      ...(column.check && !column.align ? { align: 'center' } : {}),
    });
  });
  const last = columns.length - 1;
  const headRow = start.r + (title ? 1 : 0);
  /** Columns of numbers have their names over the numbers, at the right. */
  const isNumber = columns.map(({ format, options: words, check }, c) => {
    if (words?.length || check) return false;
    if (format) return sheetFormat(format) !== SHEET_FORMATS.text;
    return rows.some((row) => typeof row[c] === 'number' || /^\s*=/.test(String(row[c] ?? '')));
  });
  const head = columns.map(
    (column, c): LooseCell => ({
      ...(column.name === '' ? {} : { v: column.name }),
      look: tidyLook({
        ...{ ...lined, bold: true, fill: 'head', color: 'onhead', wrap: column.wrap },
        align: column.align ?? (isNumber[c] ? 'right' : column.check ? 'center' : undefined),
      }),
    }),
  );
  const body = rows.map((row) =>
    looks.map((look, c) => (c < row.length ? typedCell(row[c]!, look) : { look })),
  );
  const foot = total?.slice(0, last + 1).map((value, c) =>
    typedCell(
      value,
      tidyLook({
        ...{ ...lined, bold: true, format: looks[c]!.format, align: looks[c]!.align },
        edges: { ...lined.edges, top: { weight: 'thin', color: 'accent' } },
      }),
    ),
  );
  const at = cellName(headRow, start.c);
  const all = [head, ...body, ...(foot ? [foot] : [])];
  let filled = putRows(draft, tab, at, all, (_, r, c) => all[r]![c] ?? null);
  if (title)
    filled = putRows(draft, filled, cellName(start.r, start.c), [[title]], () => ({
      v: title,
      look: { bold: true, size: 14, color: 'accent' },
    }));
  // As wide as what the cells come to, sums of large amounts included.
  const now = {
    ...next,
    looks: draft.looks,
    tabs: next.tabs.map((one) => (one.id === tab.id ? filled : one)),
  };
  const calc = new SheetCalc(now);
  const widths = { ...filled.widths };
  columns.forEach((column, c) => {
    const place = start.c + c;
    if (column.width !== undefined) widths[place] = column.width;
    else if (widths[place] === undefined)
      widths[place] = Math.max(
        72,
        fittingWidth(now, calc, filled, place),
        // Its name leaves room for the button of the filter.
        Math.round(wordsWidth(column.name, 11, true) + ROOM + 22),
      );
  });
  const area = { r1: headRow, c1: start.c, r2: headRow + rows.length, c2: start.c + last };
  const isFirst = !tab.filter && !tab.freeze;
  const { plan: _plan, ...made } = filled;
  return [
    {
      ...made,
      widths,
      ...(isFirst && headRow < 12 ? { freeze: { rows: headRow + 1, columns: 0 } } : {}),
      ...(!tab.filter && rows.length > 2 ? { filter: { range: areaName(area) } } : {}),
    },
    next,
  ];
}
/** As wide as the words in the column, within reason. */
export function fittingWidth(book: SheetBook, calc: SheetCalc, tab: SheetTab, c: number): number {
  const at = book.tabs.indexOf(tab);
  let most = 0;
  const step = Math.max(1, Math.floor(tab.cells.length / 2000));
  for (let r = 0; r < tab.cells.length; r += r < 200 ? 1 : step) {
    const cell = tab.cells[r]?.[c];
    if (!isFilled(cell) || (tab.merges ?? []).some((merge) => isInside(parseArea(merge)!, r, c)))
      continue;
    const look = lookOf(book, cell);
    const text = calc.shown(at, r, c).text;
    const longest = Math.max(
      ...text.split('\n').map((line) => wordsWidth(line, look.size, look.bold)),
    );
    // A title may run on over the empty cells beside it.
    if ((look.size ?? 11) >= 14 && !isFilled(tab.cells[r]?.[c + 1])) continue;
    most = Math.max(most, longest + ROOM + (look.list ? 26 : 0));
  }
  return most === 0 ? 88 : Math.round(Math.min(MOST_WIDTH, Math.max(LEAST_WIDTH, most)));
}

/**
 * Room for the numbers that would not fit their columns: a number that is cut off says nothing.
 * Words may be cut off, and a column someone has hidden stays hidden.
 */
export function withRoom(book: SheetBook, tabs: readonly string[]): SheetBook {
  const calc = new SheetCalc(book);
  const next = book.tabs.map((tab, at) => {
    if (!tabs.includes(tab.id)) return tab;
    const widths = { ...tab.widths };
    let changed = false;
    tab.cells.forEach((row, r) =>
      row.forEach((cell, c) => {
        const width = widths[c] ?? USUAL_WIDTH;
        if (!isFilled(cell) || width === 0 || width >= MOST_WIDTH) return;
        const { size, bold, list, check } = lookOf(book, cell);
        if (list || check || typeof calc.value(at, r, c) !== 'number') return;
        const needed = Math.ceil(wordsWidth(calc.shown(at, r, c).text, size, bold) + ROOM);
        if (needed <= width) return;
        widths[c] = Math.min(MOST_WIDTH, needed);
        changed = true;
      }),
    );
    return changed ? { ...tab, widths } : tab;
  });
  return next.some((tab, at) => tab !== book.tabs[at]) ? { ...book, tabs: next } : book;
}

// ---- rows and columns

const shiftSizes = (
  sizes: Readonly<Record<string, number>> | undefined,
  { at, count: by }: Shift,
): Record<string, number> | undefined => {
  if (!sizes) return undefined;
  return Object.fromEntries(
    Object.entries(sizes).flatMap(([key, size]) => {
      const place = Number(key);
      if (place < at) return [[key, size]];
      if (by < 0 && place < at - by) return [];
      return [[String(place + by), size]];
    }),
  );
};

/** A reference as it stands in a chart, which may name another table. */
/** Changes every reference in a table: in its formulas, its charts, its rules and its filter. */
function mapReferences(tab: SheetTab, change: (formula: string) => string): SheetTab {
  const next = mapFormulas(tab, change);
  const { charts, rules, filter } = next;
  const source = (text: string): string =>
    text.startsWith('=') ? `=${change(text.slice(1))}` : change(text);
  const given = <T>(value: T): T | string =>
    typeof value === 'string' && value.startsWith('=') ? source(value) : value;
  const asks = (when: SheetTest | undefined): { readonly when?: SheetTest } =>
    when ? { when: { ...when, value: given(when.value), to: given(when.to) } } : {};
  return {
    ...next,
    ...(charts && {
      charts: charts.map((chart) => ({
        ...chart,
        names: source(chart.names),
        series: chart.series.map(({ name: called, values }) => ({
          name: given(called),
          values: source(values),
        })),
      })),
    }),
    ...(rules && { rules: rules.map((rule) => ({ ...rule, ...asks(rule.when) })) }),
    ...(filter?.by && {
      filter: {
        ...filter,
        by: Object.fromEntries(
          Object.entries(filter.by).map(([c, one]) => [c, { ...one, ...asks(one.when) }]),
        ),
      },
    }),
  };
}

function shiftTab(book: SheetBook, tab: SheetTab, shift: Shift): SheetBook {
  const { axis, at, count: by } = shift;
  const row = axis === 'row';
  const used = usedArea(tab, true);
  const [size, most] = row
    ? [(used?.r2 ?? -1) + 1, MAX_SHEET_ROWS]
    : [(used?.c2 ?? -1) + 1, MAX_SHEET_COLUMNS];
  if (by > 0 && size + by > most) refuse(`a table has at most ${most} ${row ? 'rows' : 'columns'}`);
  const blank = (model: SheetCell | null | undefined): SheetCell | null =>
    model?.l ? { l: model.l } : null;
  let cells: SheetRow[];
  if (row) {
    cells = [...tab.cells];
    while (by > 0 && cells.length < at) cells.push([]);
    // New rows look like the one above them, but for a row of names.
    const model = at > 1 || !tab.freeze?.rows || at > tab.freeze.rows ? cells[at - 1] : cells[at];
    const added = Array.from({ length: Math.max(0, by) }, () => Array.from(model ?? [], blank));
    cells.splice(at, Math.max(0, -by), ...added);
  } else
    cells = tab.cells.map((line) => {
      if (line.length <= at && by > 0) return line;
      const next = [...line];
      const model = blank(line[at - 1] ?? line[at]);
      next.splice(at, Math.max(0, -by), ...Array.from({ length: Math.max(0, by) }, () => model));
      return next;
    });
  const kept = <T extends { readonly range: string }>(
    items: readonly T[] | undefined,
  ): T[] | undefined =>
    items?.flatMap((item) => {
      const next = shiftRange(item.range, shift);
      return next ? [{ ...item, range: next }] : [];
    });
  const { widths, heights, merges, filter, freeze, rules, charts, ...rest } = tab;
  const range = filter && shiftRange(filter.range, shift);
  const sizes = shiftSizes(row ? heights : widths, shift);
  const moved: SheetTab = {
    ...rest,
    cells,
    shape: tab.shape + 1,
    ...(row
      ? { ...(widths ? { widths } : {}), ...(sizes ? { heights: sizes } : {}) }
      : { ...(heights ? { heights } : {}), ...(sizes ? { widths: sizes } : {}) }),
    ...(merges
      ? {
          merges: merges
            .flatMap((merge) => shiftRange(merge, shift) ?? [])
            .filter((merge) => merge.includes(':')),
        }
      : {}),
    ...(range
      ? {
          filter: {
            range,
            ...(filter.by
              ? { by: row ? filter.by : (shiftSizes(filter.by as never, shift) as never) }
              : {}),
          },
        }
      : {}),
    ...(rules ? { rules: kept(rules)! } : {}),
    ...(freeze ? { freeze: shiftFreeze(freeze, shift) } : {}),
    ...(charts
      ? {
          charts: charts.map((chart) => ({
            ...chart,
            at: shiftRange(chart.at, shift) ?? chart.at,
          })),
        }
      : {}),
  };
  const tabs = book.tabs.map((one) =>
    mapReferences(one.id === tab.id ? moved : one, (formula) =>
      shiftedFormula(formula, one.name, tab.name, shift),
    ),
  );
  const comments = book.comments?.flatMap((comment) => {
    if (comment.tab !== tab.id) return [comment];
    const next = shiftRange(comment.range, shift);
    return next ? [{ ...comment, range: next }] : [];
  });
  return { ...book, tabs, ...(comments ? { comments } : {}) };
}

function shiftFreeze(freeze: NonNullable<SheetTab['freeze']>, { axis, at, count: by }: Shift) {
  const key = axis === 'row' ? 'rows' : 'columns';
  const held = freeze[key];
  if (at >= held) return freeze;
  return { ...freeze, [key]: Math.max(0, by > 0 ? held + by : held - Math.min(-by, held - at)) };
}

/** Rewrites the formulas of a table; rows without a changed one stay the same rows. */
function mapFormulas(tab: SheetTab, change: (formula: string) => string): SheetTab {
  let any = false;
  const cells = tab.cells.map((row) => {
    let next: (SheetCell | null | undefined)[] | null = null;
    for (let c = 0; c < row.length; c += 1) {
      const cell = row[c];
      if (cell?.f === undefined) continue;
      const formula = change(cell.f);
      if (formula === cell.f) continue;
      next ??= [...row];
      next[c] = { ...cell, f: formula };
      any = true;
    }
    return next ?? row;
  });
  return any ? { ...tab, cells } : tab;
}

function sortRows(book: SheetBook, tab: SheetTab, change: Of<'sort'>): SheetTab {
  const area = within(tab, areaIn(change.range));
  if ((tab.merges ?? []).some((merge) => overlap(parseArea(merge)!, area)))
    refuse('joined cells cannot be sorted; take them apart first');
  const calc = new SheetCalc(book);
  const at = book.tabs.indexOf(tab);
  const keys = change.by.map(({ column, down }) => ({ c: columnIn(column), down }));
  const order = Array.from({ length: rowsOf(area) }, (_, row) => area.r1 + row);
  const values = new Map(order.map((r) => [r, keys.map(({ c }) => calc.value(at, r, c))]));
  order.sort((a, b) => {
    for (let key = 0; key < keys.length; key += 1) {
      const [x, y] = [values.get(a)![key]!, values.get(b)![key]!];
      // Empty cells come last, whichever way it goes.
      if (x === null || y === null) {
        if (x === y) continue;
        return x === null ? 1 : -1;
      }
      const by = compareValues(x, y);
      if (by !== 0) return keys[key]!.down ? -by : by;
    }
    return a - b;
  });
  const source = tab.cells;
  return {
    ...eachCell(tab, area, (_, r, c) => {
      const from = order[r - area.r1]!;
      const cell = source[from]?.[c] ?? null;
      return cell?.f === undefined || from === r
        ? cell
        : { ...cell, f: copiedFormula(cell.f, r - from, 0) };
    }),
    shape: tab.shape + 1,
  };
}

function moveCells(book: SheetBook, tab: SheetTab, change: Of<'move'>): SheetBook {
  const asked = areaIn(change.from);
  const from = within(tab, asked);
  const target = parseCell(change.to.split(':')[0]!) ?? refuse(`"${change.to}" is not a cell`);
  const [rows, columns] = [target.r - from.r1, target.c - from.c1];
  if (rows === 0 && columns === 0) return book;
  const to = { r1: target.r, c1: target.c, r2: from.r2 + rows, c2: from.c2 + columns };
  if (to.r2 >= MAX_SHEET_ROWS || to.c2 >= MAX_SHEET_COLUMNS) refuse('there is no room there');
  const source = tab.cells;
  const emptied = eachCell(tab, from, () => null);
  const filled = eachCell(emptied, to, (_, r, c) => source[r - rows]?.[c - columns] ?? null);
  const along = (area: Area): string =>
    areaName({
      ...{ r1: area.r1 + rows, r2: area.r2 + rows },
      ...{ c1: area.c1 + columns, c2: area.c2 + columns },
    });
  /** What lies in the moved cells as a whole goes with them. */
  const follow = (range: string): string => {
    const area = parseArea(range)!;
    return holds(from, area) ? along(area) : range;
  };
  const merges = (tab.merges ?? []).flatMap((merge) => {
    const area = parseArea(merge)!;
    if (!holds(from, area)) return overlap(to, area) ? [] : [merge];
    return [along(area)];
  });
  const { filter } = tab;
  const isFilterIn = filter !== undefined && follow(filter.range) !== filter.range;
  const by = Object.entries(filter?.by ?? {}).map(
    ([c, one]) => [Number(c) + columns, one] as const,
  );
  const moved = {
    ...filled,
    shape: tab.shape + 1,
    ...(tab.merges ? { merges } : {}),
    ...(tab.rules
      ? { rules: tab.rules.map((rule) => ({ ...rule, range: follow(rule.range) })) }
      : {}),
    ...(isFilterIn
      ? {
          filter: {
            range: follow(filter.range),
            ...(filter.by ? { by: Object.fromEntries(by) } : {}),
          },
        }
      : {}),
  };
  // References to whole columns go along when those are moved sideways as a whole.
  const meant = isWholeColumns(asked) && rows === 0 ? asked : from;
  return {
    ...book,
    tabs: book.tabs.map((one) =>
      mapReferences(one.id === tab.id ? moved : one, (formula) =>
        followedFormula(formula, one.name, tab.name, meant, rows, columns),
      ),
    ),
    ...(book.comments && {
      comments: book.comments.map((comment) =>
        comment.tab === tab.id ? { ...comment, range: follow(comment.range) } : comment,
      ),
    }),
  };
}

// ---- charts and comments

function withChart(tab: SheetTab, change: Of<'chart'>): SheetTab {
  const charts = tab.charts ?? [];
  const before = charts.find((chart) => chart.id === change.chart.id);
  const used = usedArea(tab);
  const next = {
    ...{ w: 460, h: 280 },
    // Beside what is there, below the other charts beside it.
    at: before?.at ?? cellName(charts.length * 15 + 1, (used?.c2 ?? 0) + 2),
    ...before,
    ...change.chart,
    id:
      change.chart.id ??
      nextId(
        'c',
        charts.map((chart) => chart.id),
      ),
  };
  for (const source of [next.names, ...next.series.map((series) => series.values)]) {
    try {
      const tree = parseFormula(source.replace(/^=/, ''));
      if (tree.t !== 'ref') refuse(`"${source}" is not a range of cells`);
    } catch (error) {
      if (error instanceof SheetFormulaError) refuse(`"${source}" is not a range of cells`);
      throw error;
    }
  }
  return {
    ...tab,
    charts: before ? charts.map((chart) => (chart === before ? next : chart)) : [...charts, next],
  };
}

function changeComments(
  book: SheetBook,
  change: Of<'comment'> | Of<'reply'> | Of<'remove_comment'>,
): SheetBook {
  const comments = book.comments ?? [];
  if (change.op === 'comment') {
    areaIn(change.range);
    const added = {
      ...{
        id: nextId(
          'c',
          comments.map((comment) => comment.id),
        ),
        tab: change.tab,
        range: change.range,
      },
      thread: [{ by: 'user' as const, text: change.text }],
    };
    return { ...book, comments: [...comments, added] };
  }
  if (!comments.some((comment) => comment.id === change.comment))
    refuse(`comment "${change.comment}" does not exist`);
  return {
    ...book,
    comments:
      change.op === 'remove_comment'
        ? comments.filter((comment) => comment.id !== change.comment)
        : comments.map((comment) =>
            comment.id === change.comment
              ? { ...comment, thread: [...comment.thread, { by: change.by, text: change.text }] }
              : comment,
          ),
  };
}

// ---- the tables of the workbook

const MAX_NAME = 31;
/** A name no table has yet: "销售", then "销售 2". */
export function freeName(book: SheetBook, wanted: string): string {
  const plain =
    wanted
      .replace(/[[\]:*?/\\]/g, ' ')
      .replace(/^'+|'+$/g, '')
      .trim()
      .slice(0, MAX_NAME) || 'Sheet';
  const taken = new Set(book.tabs.map((tab) => tab.name.toLowerCase()));
  for (let at = 1; ; at += 1) {
    const ending = at === 1 ? '' : ` ${at}`;
    const next = `${plain.slice(0, MAX_NAME - ending.length)}${ending}`;
    if (!taken.has(next.toLowerCase())) return next;
  }
}

function changeTabs(
  book: SheetBook,
  change: Of<'add_tab'> | Of<'copy_tab'> | Of<'rename_tab'> | Of<'remove_tab'> | Of<'move_tab'>,
): SheetBook {
  const tabs = [...book.tabs];
  const place = (after: string | null | undefined): number => {
    if (after === undefined) return tabs.length;
    if (after === null) return 0;
    const at = tabs.findIndex((tab) => tab.id === after);
    return at < 0 ? tabs.length : at + 1;
  };
  const taken = [
    ...tabs.map((tab) => tab.id),
    ...(book.comments ?? []).map((comment) => comment.tab),
  ];
  if (change.op === 'add_tab') {
    const added: SheetTab = {
      ...{ id: nextId('s', taken), name: change.name, shape: 0, cells: [] },
      ...(change.plan ? { plan: change.plan } : {}),
    };
    tabs.splice(place(change.after), 0, added);
    return { ...book, tabs };
  }
  const at = tabs.findIndex((tab) => tab.id === change.tab);
  const tab = tabs[at] ?? refuse(`table "${change.tab}" does not exist; read the workbook again`);
  switch (change.op) {
    case 'copy_tab':
      tabs.splice(at + 1, 0, { ...tab, id: nextId('s', taken), name: change.name });
      return { ...book, tabs };
    case 'rename_tab': {
      const rename = (text: string): string => renamedFormula(text, tab.name, change.name);
      return {
        ...book,
        tabs: tabs.map((one) =>
          mapReferences(one.id === tab.id ? { ...one, name: change.name } : one, rename),
        ),
      };
    }
    case 'remove_tab': {
      if (tabs.length === 1) refuse('a workbook needs at least one table');
      tabs.splice(at, 1);
      const comments = book.comments?.filter((comment) => comment.tab !== tab.id);
      return { ...book, tabs, ...(comments ? { comments } : {}) };
    }
    case 'move_tab':
      tabs.splice(at, 1);
      tabs.splice(place(change.after), 0, tab);
      return { ...book, tabs };
  }
}

// ---- one change

function applyOne(book: SheetBook, change: SheetChange): SheetBook {
  switch (change.op) {
    case 'title':
      return { ...book, title: change.title };
    case 'style':
      return { ...book, style: change.style };
    case 'start': {
      const { planning: _planning, ...rest } = book;
      return rest;
    }
    case 'finish': {
      const { planning: _planning, ...rest } = book;
      const kept = book.tabs.filter((tab) => !tab.plan || usedArea(tab));
      const tabs = kept.length > 0 ? kept : book.tabs.slice(0, 1);
      return { ...rest, tabs: tabs.map(({ plan: _plan, ...tab }) => tab) };
    }
    case 'list':
      if (!book.lists?.[change.list]) refuse(`list "${change.list}" does not exist`);
      return { ...book, lists: { ...book.lists, [change.list]: change.options } };
    case 'comment':
    case 'reply':
    case 'remove_comment':
      return changeComments(book, change);
    case 'add_tab':
    case 'copy_tab':
    case 'rename_tab':
    case 'remove_tab':
    case 'move_tab':
      return changeTabs(book, change);
  }
  const tab =
    book.tabs.find((one) => one.id === change.tab) ??
    // The agent knows them by their names as well.
    book.tabs.find((one) => one.name.toLowerCase() === change.tab.toLowerCase()) ??
    refuse(`table "${change.tab}" does not exist; read the workbook again`);
  const draft = new Draft(book);
  const withTab = (next: SheetTab, base = book): SheetBook => ({
    ...base,
    looks: draft.looks,
    tabs: base.tabs.map((one) => (one.id === tab.id ? next : one)),
  });
  const shift = (axis: Shift['axis'], at: number, by: number): SheetBook =>
    shiftTab(book, tab, { axis, at, count: by });
  switch (change.op) {
    case 'put':
      return withTab(
        putRows(draft, tab, change.at, change.cells, (_, r, c) => change.cells[r]![c] ?? null),
      );
    case 'write': {
      const next = putRows(draft, tab, change.at, change.rows, (cell, r, c) => {
        const value = change.rows[r]![c]!;
        return value === null ? undefined : typedCell(value, draft.looks[cell?.l ?? 0]);
      });
      const { plan: _plan, ...made } = next;
      const { r } = parseCell(change.at.split(':')[0]!)!;
      const table = tableOf(book, tab);
      const added = table ? rowsAdded(tab, made, table, r, change.rows.length) : 0;
      return added > 0 ? grown(withTab(made), tab.id, table!.area, added) : withTab(made);
    }
    case 'table':
      return withTab(...addTable(book, draft, tab, change));
    case 'clear':
      return withTab(
        eachCell(tab, within(tab, areaIn(change.range)), (cell) => {
          if (!cell || change.what === 'all') return null;
          if (change.what === 'look') return cellWith(cell, 0);
          return cell.l ? { l: cell.l } : null;
        }),
      );
    case 'format': {
      const { op: _op, tab: _tab, range: where, format, ...looks } = change;
      const given = Object.entries({
        ...looks,
        ...(format === undefined ? {} : { format: format && sheetFormat(format) }),
      }).filter(([, value]) => value !== undefined);
      return withTab(
        dress(book, draft, tab, areaIn(where), (look) => ({
          ...look,
          ...Object.fromEntries(given),
        })),
      );
    }
    case 'border': {
      const area = within(tab, areaIn(change.range));
      return withTab(dress(book, draft, tab, area, withBorder(change, area)));
    }
    case 'options': {
      if (change.options.length === 0)
        return withTab(
          dress(book, draft, tab, areaIn(change.range), (look) => ({ ...look, list: undefined })),
        );
      const [list, next] = listOf(book, optionsOf(change.options));
      return withTab(
        dress(book, draft, tab, areaIn(change.range), (look) => ({
          ...look,
          list,
          check: undefined,
        })),
        next,
      );
    }
    case 'check':
      return withTab(
        dress(book, draft, tab, areaIn(change.range), (look) => ({
          ...{ ...look, list: undefined, check: change.on },
          ...(change.on ? { align: look.align ?? 'center' } : {}),
        })),
      );
    case 'rule': {
      const { rule } = change;
      if ([rule.when && rule.look, rule.scale, rule.bar].filter(Boolean).length !== 1)
        refuse('a rule has either "when" and "look", or "scale", or "bar"');
      const rules = tab.rules ?? [];
      const next = {
        ...rule,
        id:
          rule.id ??
          nextId(
            'r',
            rules.map((one) => one.id),
          ),
      };
      const known = rules.some((one) => one.id === next.id);
      return withTab({
        ...tab,
        rules: known ? rules.map((one) => (one.id === next.id ? next : one)) : [...rules, next],
      });
    }
    case 'remove_rule':
      return withTab({
        ...tab,
        rules: (tab.rules ?? []).filter((rule) => rule.id !== change.rule),
      });
    case 'chart':
      return withTab(withChart(tab, change));
    case 'remove_chart':
      return withTab({
        ...tab,
        charts: (tab.charts ?? []).filter((chart) => chart.id !== change.chart),
      });
    case 'insert_rows':
      return insertRows(book, tab, change.at - 1, change.count);
    case 'delete_rows':
      return shift('row', change.at - 1, -change.count);
    case 'insert_columns':
      return shift('column', columnIn(change.at), change.count);
    case 'delete_columns':
      return shift('column', columnIn(change.at), -change.count);
    case 'size': {
      const [widths, heights] = [{ ...tab.widths }, { ...tab.heights }];
      const calc = new SheetCalc(book);
      for (const [where, size] of Object.entries(change.sizes)) {
        const area = areaIn(where.includes(':') ? where : `${where}:${where}`);
        const isColumn = isWholeColumns(area);
        const [from, to] = isColumn ? [area.c1, area.c2] : [area.r1, area.r2];
        for (let at = from; at <= to; at += 1) {
          if (!isColumn) {
            if (size === null) delete heights[at];
            else heights[at] = size;
          } else widths[at] = size ?? fittingWidth(book, calc, tab, at);
        }
      }
      return withTab({ ...tab, widths, heights });
    }
    case 'merge': {
      const area = within(tab, areaIn(change.range));
      if (rowsOf(area) * columnsOf(area) < 2) refuse('joining takes at least two cells');
      const rest = (tab.merges ?? []).filter((merge) => !overlap(parseArea(merge)!, area));
      // Only what stands in the first cell is kept, as in Excel; if that is empty, the next.
      const first = tab.cells
        .slice(area.r1, area.r2 + 1)
        .flatMap((row) => row.slice(area.c1, area.c2 + 1))
        .find(isFilled);
      const kept = eachCell(tab, area, (cell, r, c) =>
        r === area.r1 && c === area.c1
          ? cellWith(
              {
                ...(first?.f === undefined ? {} : { f: first.f }),
                ...(first?.v === undefined ? {} : { v: first.v }),
              },
              cell?.l ?? first?.l ?? 0,
            )
          : cell?.l
            ? { l: cell.l }
            : null,
      );
      return withTab({ ...kept, merges: [...rest, areaName(area)] });
    }
    case 'unmerge': {
      const area = areaIn(change.range);
      return withTab({
        ...tab,
        merges: (tab.merges ?? []).filter((merge) => !overlap(parseArea(merge)!, area)),
      });
    }
    case 'freeze': {
      const { freeze: _freeze, ...rest } = tab;
      const { rows, columns } = change;
      return withTab(rows || columns ? { ...rest, freeze: { rows, columns } } : rest);
    }
    case 'sort':
      return withTab(sortRows(book, tab, change));
    case 'filter': {
      const { filter: _filter, ...rest } = tab;
      if (change.range === null) return withTab(rest);
      const area = within(tab, areaIn(change.range));
      if (rowsOf(area) < 2) refuse('a filter needs the row of names and at least one row below it');
      return withTab({ ...rest, filter: { range: areaName(area) } });
    }
    case 'filter_by': {
      const { filter } = tab;
      if (!filter) return refuse('this table has no filter; add one with "filter" first');
      const c = columnIn(change.column);
      const { [c]: _before, ...by } = filter.by ?? {};
      const { only, when } = change;
      if (only || when) by[c] = { ...(only ? { only } : {}), ...(when ? { when } : {}) };
      return withTab({
        ...tab,
        filter: { range: filter.range, ...(Object.keys(by).length > 0 ? { by } : {}) },
      });
    }
    case 'move':
      return moveCells(book, tab, change);
    case 'gridlines': {
      const { gridlines: _gridlines, ...rest } = tab;
      return withTab(change.on ? rest : { ...rest, gridlines: false });
    }
    case 'plan':
      return withTab({ ...tab, plan: change.plan });
  }
}

/** The rows that were added behind a table become part of it. */
function grown(book: SheetBook, tab: string, table: Area, count: number): SheetBook {
  const next = stretched(book, tab, table, count);
  return {
    ...next,
    tabs: next.tabs.map((one) => (one.id === tab ? carriedOn(one, table, table.r2, count) : one)),
  };
}
/** Rows put into a table, or right behind its last one, are worked out as the others are. */
function insertRows(book: SheetBook, tab: SheetTab, at: number, count: number): SheetBook {
  const table = tableOf(book, tab);
  const next = shiftTab(book, tab, { axis: 'row', at, count });
  if (!table || at <= table.area.r1 + 1 || at > table.area.r2 + 1) return next;
  if (at === table.area.r2 + 1) return grown(next, tab.id, table.area, count);
  return {
    ...next,
    tabs: next.tabs.map((one) =>
      one.id === tab.id ? carriedOn(one, table.area, at - 1, count) : one,
    ),
  };
}

/** All or nothing: one bad change leaves the workbook as it was. */
export function applySheetChanges(book: SheetBook, changes: readonly SheetChange[]): SheetBook {
  const next = changes.reduce(applyOne, book);
  const problem = bookProblem(next);
  if (problem) throw new SheetChangeError(problem);
  return next;
}

/** What differs between two states of a table, put on a third one whose rows are the same. */
function laidOver(
  now: SheetTab,
  [was, is]: readonly [SheetTab, SheetTab],
  [wasLooks, isLooks]: readonly [readonly SheetLook[], readonly SheetLook[]],
  made: readonly SheetRow[],
): SheetTab {
  const isSame = (a: unknown, b: unknown): boolean =>
    a === b || JSON.stringify(a) === JSON.stringify(b);
  const isSameCell = (a: SheetCell | null | undefined, b: SheetCell | null | undefined): boolean =>
    a === b || (a?.v === b?.v && a?.f === b?.f && isSame(wasLooks[a?.l ?? 0], isLooks[b?.l ?? 0]));
  const cells: SheetRow[] = [];
  for (let r = 0; r < Math.max(now.cells.length, was.cells.length, is.cells.length); r += 1) {
    const [before, after, row] = [was.cells[r] ?? [], is.cells[r] ?? [], now.cells[r] ?? []];
    const width = before === after ? 0 : Math.max(before.length, after.length, row.length);
    const next = Array.from({ length: width }, (_, c) =>
      isSameCell(before[c], after[c]) ? row[c] : made[r]?.[c],
    );
    while (next.length > 0 && !next.at(-1)) next.pop();
    cells.push(before === after ? row : next);
  }
  while (cells.length > 0 && cells.at(-1)!.length === 0) cells.pop();
  const [old, rest] = [
    { ...was, cells },
    { ...is, cells },
  ] as Record<string, unknown>[];
  const differing = Object.keys({ ...old, ...rest }).filter(
    (key) => !isSame(old![key], rest![key]),
  );
  const next: Record<string, unknown> = { ...now, cells };
  for (const key of differing) {
    if (rest![key] === undefined) delete next[key];
    else next[key] = rest![key];
  }
  return next as unknown as SheetTab;
}

/**
 * One table as it is in another state of the workbook, with whatever its cells need to look alike.
 * Given the state that one is told from, only what differs between the two is taken over.
 */
export function withTabFrom(
  book: SheetBook,
  other: SheetBook,
  tab: string,
  since?: SheetBook,
): SheetBook {
  const source = other.tabs.find((one) => one.id === tab);
  if (!source) return book;
  let next = book;
  const draft = new Draft(book);
  const places = other.looks.map((look, at) => {
    if (at === 0) return 0;
    const options = look.list && other.lists?.[look.list];
    if (!options) return draft.place(look);
    let list: string;
    [list, next] = listOf(next, options);
    return draft.place({ ...look, list });
  });
  const isAlike = places.every((place, at) => place === at);
  const cells = isAlike
    ? source.cells
    : source.cells.map((row) =>
        row.map((cell) =>
          cell?.l && places[cell.l] !== cell.l ? { ...cell, l: places[cell.l]! } : cell,
        ),
      );
  const [now, was] = [next, since].map((one) => one?.tabs.find((each) => each.id === tab));
  const lies = now && was && now.shape === source.shape && was.shape === source.shape;
  const made = lies
    ? laidOver(now, [was, source], [since!.looks, other.looks], cells)
    : { ...source, cells };
  return {
    ...next,
    looks: draft.looks,
    tabs: now ? next.tabs.map((one) => (one.id === tab ? made : one)) : [...next.tabs, made],
  };
}
