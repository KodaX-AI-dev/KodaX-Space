// The table within a tab: its row of names, its rows, and the totals below them. A row that is added
// at its end belongs to it, so that everything that spoke of all rows goes on doing so: totals,
// summaries elsewhere, charts, rules and the filter.

import { copiedFormula, mapRefs, refArea, type FormulaRef } from './sheet-formula.js';
import { areaName, parseArea, rowsOf, type Area } from './sheet-refs.js';
import {
  isFilled,
  lookOf,
  type SheetBook,
  type SheetCell,
  type SheetRow,
  type SheetTab,
} from './sheets.js';

export interface SheetTableArea {
  /** The row of names and the rows below it, without the totals. */
  readonly area: Area;
  /** Whether a row of totals comes right behind. */
  readonly totals: boolean;
}

const TOTAL = /^\s*(?:合计|总计|小计|共计|总和|平均|汇总|grand total|total|sum|average)/i;
export const isTotalWord = (value: unknown): boolean =>
  typeof value === 'string' && TOTAL.test(value);

const filledIn = (row: SheetRow | undefined, c1: number, c2: number): boolean => {
  for (let c = c1; c <= c2; c += 1) if (isFilled(row?.[c])) return true;
  return false;
};
/** A row that sums up what stands above it: it says so, or its formulas reach up to there. */
function isTotals(tab: SheetTab, r: number, { r1, c1, c2 }: Area): boolean {
  const row = tab.cells[r];
  if (!filledIn(row, c1, c2)) return false;
  for (let c = c1; c <= c2; c += 1) {
    const cell = row?.[c];
    if (isTotalWord(cell?.v)) return true;
    if (cell?.f === undefined) continue;
    let sums = false;
    mapRefs(cell.f, (ref) => {
      const area = refArea(ref);
      if (!ref.tab && ref.to && area.r1 <= r1 + 1 && area.r2 >= r1 + 1 && area.r2 < r) sums = true;
      return ref;
    });
    if (sums) return true;
  }
  return false;
}

/** The table below the first row in which cells beside each other are names. */
function tableBelow(
  tab: SheetTab,
  isName: (cell: SheetCell | null | undefined) => boolean,
  least: number,
): SheetTableArea | null {
  for (let r1 = 0; r1 < Math.min(tab.cells.length, 40); r1 += 1) {
    const row = tab.cells[r1]!;
    const c1 = row.findIndex(isName);
    if (c1 < 0) continue;
    let c2 = c1;
    while (isName(row[c2 + 1])) c2 += 1;
    if (c2 - c1 + 1 < least) continue;
    let area = { r1, c1, r2: r1, c2 };
    while (filledIn(tab.cells[area.r2 + 1], c1, c2) && !isTotals(tab, area.r2 + 1, area))
      area = { ...area, r2: area.r2 + 1 };
    return area.r2 > r1 ? { area, totals: isTotals(tab, area.r2 + 1, area) } : null;
  }
  return null;
}

/** The table of a tab: where its filter is, or below its row of names. */
export function tableOf(book: SheetBook, tab: SheetTab): SheetTableArea | null {
  if (tab.filter) {
    const area = parseArea(tab.filter.range)!;
    return { area, totals: isTotals(tab, area.r2 + 1, area) };
  }
  const isDressed = (cell: SheetCell | null | undefined): boolean =>
    isFilled(cell) && lookOf(book, cell).fill === 'head' && lookOf(book, cell).bold === true;
  // One from a file is told by its words only.
  return (
    tableBelow(tab, isDressed, 1) ??
    tableBelow(tab, (cell) => typeof cell?.v === 'string' && cell.f === undefined, 2)
  );
}

const NOTE = /^\s*(?:备注|说明|注[:：]|注释|数据来源|来源|notes?\b|sources?\b)/i;
/** How many of the rows just written go on a table that ended right above them. */
export function rowsAdded(
  before: SheetTab,
  after: SheetTab,
  { area, totals }: SheetTableArea,
  from: number,
  count: number,
): number {
  const { r2, c1, c2 } = area;
  if (from !== r2 + 1 || totals || filledIn(before.cells[from], c1, c2)) return 0;
  let added = 0;
  for (let r = from; r < from + count; r += 1) {
    const row = after.cells[r];
    const first = row?.slice(c1, c2 + 1).find(isFilled)?.v;
    const isNote = typeof first === 'string' && NOTE.test(first);
    if (!filledIn(row, c1, c2) || isNote || isTotals(after, r, area)) break;
    added += 1;
  }
  return added;
}

/** The columns of a table that are worked out the same way in every row. */
export function workedOut(tab: SheetTab, { r1, r2, c1, c2 }: Area): ReadonlyMap<number, string> {
  const columns = new Map<number, string>();
  for (let c = c1; c <= c2; c += 1) {
    const last = tab.cells[r2]?.[c]?.f;
    if (last === undefined) continue;
    const before = r2 - 1 > r1 ? tab.cells[r2 - 1]?.[c]?.f : undefined;
    if (r2 - 1 > r1 && (before === undefined || copiedFormula(before, 1, 0) !== last)) continue;
    columns.set(c, last);
  }
  return columns;
}

/** Puts the formulas of the row above into rows that have just been added to a table. */
export function carriedOn(tab: SheetTab, table: Area, from: number, count: number): SheetTab {
  const columns = workedOut(tab, { ...table, r2: from });
  if (columns.size === 0) return tab;
  const cells = [...tab.cells];
  for (let r = from + 1; r <= from + count; r += 1) {
    while (cells.length <= r) cells.push([]);
    const row: (SheetCell | null | undefined)[] = [...cells[r]!];
    for (const [c, formula] of columns) {
      while (row.length <= c) row.push(null);
      if (isFilled(row[c])) continue;
      row[c] = { ...row[c], f: copiedFormula(formula, r - from, 0) };
    }
    cells[r] = row;
  }
  return { ...tab, cells };
}

/**
 * Lets everything that reaches to the last row of a table reach `count` rows further. Formulas in
 * the table itself are left alone: a running total goes as far as its own row.
 */
export function stretched(book: SheetBook, tab: string, table: Area, count: number): SheetBook {
  const own = book.tabs.find((one) => one.id === tab)!;
  const reaches = (area: Area): boolean =>
    rowsOf(area) > 1 &&
    area.r2 === table.r2 &&
    area.r1 >= table.r1 &&
    area.c1 <= table.c2 &&
    area.c2 >= table.c1;
  const longer =
    (within: string) =>
    (ref: FormulaRef): FormulaRef => {
      const isOwn = (ref.tab ?? within).toLowerCase() === own.name.toLowerCase();
      if (!isOwn || !ref.to || ref.to.r === null || !reaches(refArea(ref))) return ref;
      const last = ref.from.r! > ref.to.r ? 'from' : 'to';
      return { ...ref, [last]: { ...ref[last]!, r: ref[last]!.r! + count } };
    };
  const range = (text: string): string => {
    const area = parseArea(text)!;
    return reaches(area) ? areaName({ ...area, r2: area.r2 + count }) : text;
  };
  const source = (text: string, within: string): string =>
    text.startsWith('=')
      ? `=${mapRefs(text.slice(1), longer(within))}`
      : mapRefs(text, longer(within));
  const isBody = (at: string, r: number, c: number): boolean =>
    at === tab && r > table.r1 && r <= table.r2 && c >= table.c1 && c <= table.c2;
  return {
    ...book,
    tabs: book.tabs.map((one) => {
      let any = false;
      const cells = one.cells.map((row, r) => {
        let next: (SheetCell | null | undefined)[] | null = null;
        row.forEach((cell, c) => {
          if (cell?.f === undefined || isBody(one.id, r, c)) return;
          const formula = mapRefs(cell.f, longer(one.name));
          if (formula === cell.f) return;
          next ??= [...row];
          next[c] = { ...cell, f: formula };
          any = true;
        });
        return next ?? row;
      });
      const isOwn = one.id === tab;
      return {
        ...one,
        ...(any ? { cells } : {}),
        ...(isOwn && one.filter
          ? { filter: { ...one.filter, range: range(one.filter.range) } }
          : {}),
        ...(isOwn && one.rules
          ? {
              // Also one that has a single row so far.
              rules: one.rules.map((rule) => {
                const area = parseArea(rule.range)!;
                const isOnRows = area.r1 > table.r1 && area.r2 === table.r2;
                return isOnRows
                  ? { ...rule, range: areaName({ ...area, r2: area.r2 + count }) }
                  : rule;
              }),
            }
          : {}),
        ...(one.charts
          ? {
              charts: one.charts.map((chart) => ({
                ...chart,
                names: source(chart.names, one.name),
                series: chart.series.map(({ name, values }) => ({
                  name: name.startsWith('=') ? source(name, one.name) : name,
                  values: source(values, one.name),
                })),
              })),
            }
          : {}),
      };
    }),
  };
}
