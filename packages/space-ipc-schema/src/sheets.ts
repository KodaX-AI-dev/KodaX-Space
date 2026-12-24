// Workbook contract shared by the agent tools (main) and the editor (renderer).
//
// A workbook is a list of tables, "tabs", each a grid of cells. A cell holds what was typed: a value
// or a formula. What formulas come to is worked out where it is needed (sheet-calc.ts) and never
// stored. How cells look is kept once for all that look the same.

import { z } from 'zod';
import { SHEET_STYLE_IDS } from './sheet-styles.js';
import {
  cellName,
  isInside,
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  parseArea,
  type Area,
} from './sheet-refs.js';

/** Marks the versions stored while a workbook is being made; the history leaves them out. */
export const SHEET_IN_THE_MAKING = 'in-the-making';
export const MAX_SHEET_CELLS = 100_000;
export const MAX_SHEET_TABS = 40;
/** As many letters as a cell of Excel holds. */
export const MAX_SHEET_WORDS = 32_767;

export const sheetStyleIdSchema = z.enum(SHEET_STYLE_IDS);
export type SheetStyleId = z.infer<typeof sheetStyleIdSchema>;
export const DEFAULT_SHEET_STYLE: SheetStyleId = 'blue';

const idSchema = z.string().regex(/^[a-z0-9-]{1,40}$/, 'id must be lowercase letters, digits or -');
const rangeSchema = z
  .string()
  .max(40)
  .refine((text) => parseArea(text) !== null, 'a range is written like B2:D9, B:D or 2:5');

/** Colors by name follow the style; `head` is the row of names, `soft` a quiet ground. */
export const SHEET_COLOR_NAMES = ['head', 'onhead', 'soft', 'accent', 'muted', 'line'] as const;
export const sheetColorSchema = z.union([
  z.enum(SHEET_COLOR_NAMES),
  z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'color must be #RRGGBB, head, soft, accent or muted'),
]);
export type SheetColor = z.infer<typeof sheetColorSchema>;

export const sheetEdgeSchema = z.object({
  weight: z.enum(['thin', 'medium']),
  color: sheetColorSchema.optional(),
});
export type SheetEdge = z.infer<typeof sheetEdgeSchema>;
export const SHEET_SIDES = ['top', 'right', 'bottom', 'left'] as const;
export type SheetSide = (typeof SHEET_SIDES)[number];

/** How a cell looks and what it takes; what is left out is ordinary. */
export const sheetLookSchema = z.object({
  bold: z.literal(true).optional(),
  italic: z.literal(true).optional(),
  underline: z.literal(true).optional(),
  strike: z.literal(true).optional(),
  /** In points, as in Excel; ordinary is 11. */
  size: z.number().min(6).max(72).optional(),
  color: sheetColorSchema.optional(),
  fill: sheetColorSchema.optional(),
  align: z.enum(['left', 'center', 'right']).optional(),
  valign: z.enum(['top', 'middle', 'bottom']).optional(),
  wrap: z.literal(true).optional(),
  /** An Excel number format. */
  format: z.string().min(1).max(120).optional(),
  edges: z.record(z.enum(SHEET_SIDES), sheetEdgeSchema).optional(),
  /** Takes one of these words, picked from a list. */
  list: idSchema.optional(),
  /** Is ticked or not. */
  check: z.literal(true).optional(),
});
export type SheetLook = z.infer<typeof sheetLookSchema>;

export interface SheetCell {
  readonly v?: string | number | boolean;
  /** Without the sign in front. */
  readonly f?: string;
  /** Where its look is among the looks of the workbook; the first is the ordinary one. */
  readonly l?: number;
}
export type SheetRow = readonly (SheetCell | null | undefined)[];

export const sheetOptionSchema = z.object({
  text: z.string().trim().min(1).max(60),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
});
export type SheetOption = z.infer<typeof sheetOptionSchema>;

/** What a rule or a filter asks of a cell. A value beginning with "=" is a formula. */
export const sheetTestSchema = z.object({
  is: z.enum([
    ...(['gt', 'ge', 'lt', 'le', 'eq', 'ne', 'between', 'contains', 'without'] as const),
    ...(['empty', 'filled', 'twice', 'top', 'bottom', 'above', 'below'] as const),
  ]),
  value: z.union([z.string().max(200), z.number()]).optional(),
  to: z.union([z.string().max(200), z.number()]).optional(),
});
export type SheetTest = z.infer<typeof sheetTestSchema>;

export const sheetRuleSchema = z.object({
  id: idSchema,
  range: rangeSchema,
  /** Either a look for the cells that pass, or a color for each by how large it is. */
  when: sheetTestSchema.optional(),
  look: sheetLookSchema.pick({ bold: true, color: true, fill: true, strike: true }).optional(),
  scale: z.array(sheetColorSchema).min(2).max(3).optional(),
  bar: sheetColorSchema.optional(),
});
export type SheetRule = z.infer<typeof sheetRuleSchema>;

const sourceSchema = z.string().min(1).max(120);
/** Upright bars, lying bars, bars on top of each other, and the usual others. */
export const SHEET_CHART_KINDS = ['bar', 'row', 'stacked', 'line', 'area', 'pie', 'donut'] as const;
export const sheetChartKindSchema = z.enum(SHEET_CHART_KINDS);
export type SheetChartKind = z.infer<typeof sheetChartKindSchema>;
export const sheetChartSchema = z.object({
  id: idSchema,
  kind: sheetChartKindSchema,
  title: z.string().max(120).optional(),
  /** Where the names along the axis stand, such as A3:A9, or another table's: 'By month'!A3:A9. */
  names: sourceSchema,
  series: z
    .array(
      z.object({
        /** The name itself, or "=" and the cell it stands in. */
        name: z.string().max(120),
        values: sourceSchema,
      }),
    )
    .min(1)
    .max(8),
  /** The cell at its upper left corner, and how far from there it begins. */
  at: rangeSchema,
  dx: z.number().min(0).max(4000).optional(),
  dy: z.number().min(0).max(4000).optional(),
  w: z.number().min(160).max(2400),
  h: z.number().min(120).max(1600),
});
export type SheetChart = z.infer<typeof sheetChartSchema>;

export const sheetPlanSchema = z.object({
  /** What this table will say and where its numbers come from. */
  about: z.string().max(600),
  columns: z
    .array(z.object({ name: z.string().max(80), about: z.string().max(200).optional() }))
    .max(60),
});
export type SheetPlan = z.infer<typeof sheetPlanSchema>;

const sizesSchema = z.record(z.string().regex(/^\d+$/), z.number().min(0).max(2000));

const tabSchema = z.object({
  id: idSchema,
  /** As it is in formulas, spaces at its ends included. */
  name: z.string().min(1).max(31),
  /** Widths of columns and heights of rows by their number, in points of the screen; 0 is hidden. */
  widths: sizesSchema.optional(),
  heights: sizesSchema.optional(),
  merges: z.array(rangeSchema).max(2000).optional(),
  freeze: z
    .object({ rows: z.number().int().min(0).max(50), columns: z.number().int().min(0).max(20) })
    .optional(),
  filter: z
    .object({
      /** The row of names is the first of it. */
      range: rangeSchema,
      /** What is let through, by the number of the column: these words, or what passes a test. */
      by: z
        .record(
          z.string().regex(/^\d+$/),
          z.object({
            only: z.array(z.string()).max(MAX_SHEET_ROWS).optional(),
            when: sheetTestSchema.optional(),
          }),
        )
        .optional(),
    })
    .optional(),
  rules: z.array(sheetRuleSchema).max(100).optional(),
  charts: z.array(sheetChartSchema).max(40).optional(),
  gridlines: z.literal(false).optional(),
  /** A table still to be made. */
  plan: sheetPlanSchema.optional(),
  /** Counts the times rows or columns changed places, so an address from before is known as old. */
  shape: z.number().int().min(0).default(0),
});
export type SheetTab = z.infer<typeof tabSchema> & { readonly cells: readonly SheetRow[] };

export const sheetCommentSchema = z.object({
  id: idSchema,
  tab: idSchema,
  range: rangeSchema,
  thread: z
    .array(z.object({ by: z.enum(['user', 'agent']), text: z.string().min(1).max(1000) }))
    .min(1)
    .max(20),
});
export type SheetComment = z.infer<typeof sheetCommentSchema>;

const bookSchema = z.object({
  version: z.literal(1),
  title: z.string().min(1).max(256),
  /** A workbook in a style there is no longer still opens, in the usual one. */
  style: sheetStyleIdSchema.catch(DEFAULT_SHEET_STYLE),
  looks: z.array(sheetLookSchema).min(1).max(4000),
  lists: z.record(idSchema, z.array(sheetOptionSchema).min(1).max(100)).optional(),
  comments: z.array(sheetCommentSchema).max(200).optional(),
  /** The user is still going over what will be made; nothing is filled in before they are done. */
  planning: z.literal(true).optional(),
});
export type SheetBook = z.infer<typeof bookSchema> & { readonly tabs: readonly SheetTab[] };

// ---- how it is stored
//
// Row by row what was typed, formulas with their "=", and the looks as stretches down each column:
// a table of many thousand rows has few of those.

type StoredValue = string | number | boolean | null;
const storedValue = (cell: SheetCell | null | undefined): StoredValue => {
  if (cell?.f !== undefined) return `=${cell.f}`;
  const value = cell?.v ?? null;
  if (typeof value !== 'string') return value;
  const kept = value.slice(0, MAX_SHEET_WORDS);
  return /^[=']/.test(kept) ? `'${kept}` : kept;
};
const valueSchema = z.union([
  z.string().max(MAX_SHEET_WORDS + 1),
  z.number(),
  z.boolean(),
  z.null(),
]);
const storedTabSchema = tabSchema.extend({
  rows: z.array(z.array(valueSchema).max(MAX_SHEET_COLUMNS)).max(MAX_SHEET_ROWS),
  /** Column, first row, how many rows, and which look. */
  dress: z.array(z.tuple([z.number(), z.number(), z.number(), z.number()])).optional(),
});
const storedBookSchema = bookSchema.extend({
  tabs: z.array(storedTabSchema).min(1).max(MAX_SHEET_TABS),
});

export function bookText(book: SheetBook): string {
  const tabs = book.tabs.map(({ cells, ...tab }) => {
    const rows = cells.map((row) => {
      const values = Array.from(row, storedValue);
      while (values.length > 0 && values.at(-1) === null) values.pop();
      return values;
    });
    while (rows.length > 0 && rows.at(-1)!.length === 0) rows.pop();
    const open = new Map<number, [number, number, number, number]>();
    const dress: [number, number, number, number][] = [];
    cells.forEach((row, r) => {
      for (let c = 0; c < row.length; c += 1) {
        const look = row[c]?.l;
        if (!look) continue;
        const run = open.get(c);
        if (run && run[3] === look && run[1] + run[2] === r) run[2] += 1;
        else {
          const next: [number, number, number, number] = [c, r, 1, look];
          open.set(c, next);
          dress.push(next);
        }
      }
    });
    return { ...tab, rows, ...(dress.length > 0 ? { dress } : {}) };
  });
  return JSON.stringify({ ...book, tabs });
}

function openTab(stored: z.infer<typeof storedTabSchema>, looks: number): SheetTab {
  const { rows, dress, ...tab } = stored;
  const cells: (SheetCell | null)[][] = rows.map((row) =>
    row.map((value) => {
      if (value === null) return null;
      if (typeof value !== 'string') return { v: value };
      if (value.startsWith('=')) return { f: value.slice(1) };
      return { v: value.startsWith("'") ? value.slice(1) : value };
    }),
  );
  for (const [c, first, count, look] of dress ?? []) {
    if (look >= looks || c >= MAX_SHEET_COLUMNS || first + count > MAX_SHEET_ROWS) continue;
    for (let r = first; r < first + count; r += 1) {
      while (cells.length <= r) cells.push([]);
      const row = cells[r]!;
      while (row.length <= c) row.push(null);
      row[c] = { ...row[c], l: look };
    }
  }
  return { ...tab, cells };
}

/** Reads a stored workbook; null when it is not one this version can show. */
export function parseBook(content: string): SheetBook | null {
  try {
    const parsed = storedBookSchema.safeParse(JSON.parse(content));
    if (!parsed.success) return null;
    const { tabs, ...book } = parsed.data;
    return { ...book, tabs: tabs.map((tab) => openTab(tab, book.looks.length)) };
  } catch {
    return null;
  }
}

/** Says what is wrong with a workbook apart from its cells; null when nothing is. */
export function bookProblem(book: SheetBook): string | null {
  const names = book.tabs.map((tab) => tab.name.toLowerCase());
  const twice = names.find((name, at) => names.indexOf(name) !== at);
  if (twice !== undefined) return `there are two tables called "${twice}"`;
  const odd = book.tabs.find((tab) => /[[\]:*?/\\]/.test(tab.name) || /^'|'$/.test(tab.name));
  if (odd) return `the name of a table cannot have [ ] : * ? / \\ in it: "${odd.name}"`;
  if (book.tabs.length === 0 || book.tabs.length > MAX_SHEET_TABS)
    return `a workbook has 1 to ${MAX_SHEET_TABS} tables`;
  const cells = book.tabs.reduce(
    (sum, tab) => sum + tab.cells.reduce((count, row) => count + row.length, 0),
    0,
  );
  if (cells > MAX_SHEET_CELLS)
    return `a workbook holds at most ${MAX_SHEET_CELLS} cells, this would be ${cells}`;
  const { tabs, ...rest } = book;
  const parsed = [
    bookSchema.safeParse(rest),
    ...tabs.map(({ cells: _cells, ...tab }) => tabSchema.safeParse(tab)),
  ].find((result) => !result.success);
  const issue = parsed?.error?.issues[0];
  return issue ? `${issue.path.join('.')}: ${issue.message}` : null;
}

// ---- looking into it

export const cellOf = (tab: SheetTab, r: number, c: number): SheetCell | null =>
  tab.cells[r]?.[c] ?? null;
const ORDINARY: SheetLook = {};
export const lookOf = (book: SheetBook, cell: SheetCell | null | undefined): SheetLook =>
  (cell?.l === undefined ? undefined : book.looks[cell.l]) ?? ORDINARY;
export const isFilled = (cell: SheetCell | null | undefined): boolean =>
  cell?.v !== undefined || cell?.f !== undefined;

/** The rows and columns in use, from the first cell on. Without `looks`, those with something in. */
export function usedArea(tab: SheetTab, looks = false): Area | null {
  let [r2, c2] = [-1, -1];
  tab.cells.forEach((row, r) => {
    for (let c = row.length - 1; c >= 0; c -= 1) {
      const cell = row[c];
      if (!isFilled(cell) && !(looks && cell?.l)) continue;
      r2 = r;
      c2 = Math.max(c2, c);
      break;
    }
  });
  return r2 < 0 ? null : { r1: 0, c1: 0, r2, c2 };
}

export const tabOf = (book: SheetBook, id: string): SheetTab | undefined =>
  book.tabs.find((tab) => tab.id === id);

/** The joined cells this one belongs to, if any. */
export function mergeAt(tab: SheetTab, r: number, c: number): Area | null {
  for (const range of tab.merges ?? []) {
    const area = parseArea(range)!;
    if (isInside(area, r, c)) return area;
  }
  return null;
}

export const commentCell = (comment: SheetComment): string => {
  const area = parseArea(comment.range)!;
  return cellName(area.r1, area.c1);
};
