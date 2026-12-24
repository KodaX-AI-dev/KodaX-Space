// Whole workbooks to start from: tables with their columns, formulas, lists and charts, and sample
// rows that show what each is for. They are made of the same changes the agent makes.

import {
  applySheetChanges,
  sheetChangeSchema,
  type SheetBook,
  type SheetChange,
  type SheetStyleId,
} from '@kodax-space/space-ipc-schema';
import { EN } from './en.js';
import { ZH } from './zh.js';

export const SHEET_TEMPLATES = [
  { id: 'budget', style: 'blue' },
  { id: 'sales', style: 'green' },
  { id: 'project', style: 'slate' },
  { id: 'monthly', style: 'blue' },
  { id: 'stock', style: 'green' },
  { id: 'expense', style: 'lined' },
  { id: 'roster', style: 'warm' },
  { id: 'event', style: 'warm' },
] as const satisfies readonly { readonly id: string; readonly style: SheetStyleId }[];
export type SheetTemplateId = (typeof SHEET_TEMPLATES)[number]['id'];

type Unplaced = { readonly op: SheetChange['op'] } & Readonly<Record<string, unknown>>;
export interface SheetTemplateText {
  readonly name: string;
  readonly about: string;
  readonly title: string;
  /** What is done to each table; the name of the table goes without saying. */
  readonly tabs: readonly { readonly name: string; readonly changes: readonly Unplaced[] }[];
}

export const sheetTemplateText = (id: SheetTemplateId, locale: string): SheetTemplateText =>
  (locale.startsWith('zh') ? ZH : EN)[id]!;

const made = new Map<string, SheetBook>();
/** The template as a workbook. */
export function bookOfTemplate(
  id: SheetTemplateId,
  style: SheetStyleId,
  locale: string,
): SheetBook {
  const key = `${id} ${style} ${locale.slice(0, 2)}`;
  const known = made.get(key);
  if (known) return known;
  const { title, tabs } = sheetTemplateText(id, locale);
  const empty: SheetBook = {
    ...{ version: 1, title, style, looks: [{}] },
    tabs: tabs.map(({ name }, at) => ({ id: `s${at + 1}`, name, shape: 0, cells: [] })),
  };
  const book = applySheetChanges(
    empty,
    tabs.flatMap(({ changes }, at) =>
      changes.map((change) => sheetChangeSchema.parse({ tab: `s${at + 1}`, ...change })),
    ),
  );
  made.set(key, book);
  return book;
}
