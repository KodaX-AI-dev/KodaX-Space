// What the tools and menus do, as changes to the workbook.

import {
  areaName,
  cellName,
  columnName,
  isFilled,
  isInside,
  isWholeColumns,
  isWholeRows,
  lookOf,
  MOST_WIDTH,
  parseArea,
  parseCell,
  SheetCalc,
  usedArea,
  USUAL_WIDTH,
  wordsWidth,
  type Area,
  type CellAt,
  type SheetBook,
  type SheetChange,
  type SheetOption,
  type SheetTab,
} from '@kodax-space/space-ipc-schema';
import { regionAround } from './sheetGeometry.js';
import { editText } from './sheetTyping.js';

const isAmount = (calc: SheetCalc, at: number, r: number, c: number): boolean =>
  typeof calc.value(at, r, c) === 'number';

/** Adds up what stands above the cell, or left of it; below each column when several are selected. */
export function sumChanges(
  calc: SheetCalc,
  at: number,
  area: Area,
  name: string,
): readonly SheetChange[] {
  const tab = calc.book.tabs[at]!;
  const formula = (range: Area): string => `=${name}(${areaName(range)})`;
  if (area.r1 !== area.r2 || area.c1 !== area.c2) {
    if (area.r1 === area.r2)
      return [
        { op: 'write', tab: tab.id, at: cellName(area.r1, area.c2 + 1), rows: [[formula(area)]] },
      ];
    const bottom = tab.cells[area.r2] ?? [];
    const isFree = !bottom.slice(area.c1, area.c2 + 1).some(isFilled);
    const [r2, target] = isFree ? [area.r2 - 1, area.r2] : [area.r2, area.r2 + 1];
    const row = Array.from({ length: area.c2 - area.c1 + 1 }, (_, i) =>
      formula({ r1: area.r1, r2, c1: area.c1 + i, c2: area.c1 + i }),
    );
    return [{ op: 'write', tab: tab.id, at: cellName(target, area.c1), rows: [row] }];
  }
  const { r1: r, c1: c } = area;
  let top = r;
  while (top > 0 && isAmount(calc, at, top - 1, c)) top -= 1;
  let left = c;
  while (left > 0 && isAmount(calc, at, r, left - 1)) left -= 1;
  const range =
    top < r
      ? { r1: top, r2: r - 1, c1: c, c2: c }
      : left < c
        ? { r1: r, r2: r, c1: left, c2: c - 1 }
        : null;
  return range ? [{ op: 'write', tab: tab.id, at: cellName(r, c), rows: [[formula(range)]] }] : [];
}

const TOTAL = /^(?:合计|总计|小计|共计|总和|total|sum)/i;
/** The rows around a cell that can change places: without the names above and the totals below. */
export function bodyAround(calc: SheetCalc, at: number, { r, c }: CellAt): Area | null {
  const tab = calc.book.tabs[at]!;
  const filter = tab.filter && parseArea(tab.filter.range)!;
  if (filter && isInside(filter, r, c)) return { ...filter, r1: filter.r1 + 1 };
  const area = regionAround(tab, r, c);
  const words = (row: number): boolean => {
    for (let column = area.c1; column <= area.c2; column += 1) {
      const value = calc.value(at, row, column);
      if (value !== null && typeof value !== 'string') return false;
    }
    return true;
  };
  let { r1, r2 } = area;
  const filled = (row: number): number =>
    (tab.cells[row] ?? []).slice(area.c1, area.c2 + 1).filter(isFilled).length;
  while (r1 < r2 && area.c2 > area.c1 && filled(r1) < 2) r1 += 1;
  if (words(r1) && (lookOf(calc.book, tab.cells[r1]?.[area.c1]).bold || !words(r1 + 1))) r1 += 1;
  if (r2 > r1 && TOTAL.test(String(calc.value(at, r2, area.c1) ?? ''))) r2 -= 1;
  return r2 > r1 ? { ...area, r1, r2 } : null;
}

export function sortChanges(
  calc: SheetCalc,
  at: number,
  cell: CellAt,
  down: boolean,
): readonly SheetChange[] {
  const area = bodyAround(calc, at, cell);
  if (!area) return [];
  const by = [{ column: columnName(cell.c), down }];
  return [{ op: 'sort', tab: calc.book.tabs[at]!.id, range: areaName(area), by }];
}

/** Puts a filter over the table around a cell, or takes the one there is away. */
export function filterChanges(calc: SheetCalc, at: number, cell: CellAt): readonly SheetChange[] {
  const tab = calc.book.tabs[at]!;
  if (tab.filter) return [{ op: 'filter', tab: tab.id, range: null }];
  const area = bodyAround(calc, at, cell);
  if (!area || area.r1 === 0) return [];
  return [{ op: 'filter', tab: tab.id, range: areaName({ ...area, r1: area.r1 - 1 }) }];
}

/** Other words in a list; cells that had one of the old ones get the new one in its place. */
export function listChanges(
  book: SheetBook,
  list: string,
  options: readonly SheetOption[],
): readonly SheetChange[] {
  const before = book.lists?.[list] ?? [];
  const kept = new Set(options.map((option) => option.text));
  const renamed = new Map(
    before.flatMap((option, at): [string, string][] => {
      const next = options[at]?.text;
      const isNew = next !== undefined && !before.some((one) => one.text === next);
      return !kept.has(option.text) && isNew ? [[option.text, next]] : [];
    }),
  );
  const changes: SheetChange[] = [{ op: 'list', list, options: [...options] }];
  if (renamed.size === 0) return changes;
  for (const tab of book.tabs)
    tab.cells.forEach((row, r) =>
      row.forEach((cell, c) => {
        const next = typeof cell?.v === 'string' ? renamed.get(cell.v) : undefined;
        if (next && lookOf(book, cell).list === list)
          changes.push({ op: 'write', tab: tab.id, at: cellName(r, c), rows: [[next]] });
      }),
    );
  return changes;
}

export const rowsNamed = (area: Area): { readonly at: number; readonly count: number } => ({
  ...{ at: area.r1 + 1, count: area.r2 - area.r1 + 1 },
});
export const columnsNamed = (area: Area): { readonly at: string; readonly count: number } => ({
  ...{ at: columnName(area.c1), count: area.c2 - area.c1 + 1 },
});
export const sizesOf = (axis: 'row' | 'column', from: number, to: number, size: number | null) => ({
  [axis === 'row' ? `${from + 1}:${to + 1}` : `${columnName(from)}:${columnName(to)}`]: size,
});

export interface SheetHitWords {
  readonly tab: string;
  readonly r: number;
  readonly c: number;
}
/** What is meant by a whole column reaches no further than the table does. */
export function inUse(tab: SheetTab, some: Area): Area {
  const used = usedArea(tab, true);
  return {
    ...some,
    r2: isWholeColumns(some) ? Math.max(some.r1, used?.r2 ?? 0) : some.r2,
    c2: isWholeRows(some) ? Math.max(some.c1, used?.c2 ?? 0) : some.c2,
  };
}

/** Every cell in which some words stand, as it is shown or as it was typed. */
export function findInBook(
  calc: SheetCalc,
  query: string,
  exact: boolean,
): readonly SheetHitWords[] {
  if (query === '') return [];
  const plain = (text: string): string => (exact ? text : text.toLowerCase());
  const wanted = plain(query);
  return calc.book.tabs.flatMap((tab, at) =>
    tab.cells.flatMap((row, r) =>
      row.flatMap((cell, c) =>
        isFilled(cell) && plain(calc.shown(at, r, c).text).includes(wanted)
          ? [{ tab: tab.id, r, c }]
          : [],
      ),
    ),
  );
}

/** Other words in place of some, in cells that hold words or numbers; formulas stay as they are. */
export function replaceInBook(
  calc: SheetCalc,
  hits: readonly SheetHitWords[],
  query: string,
  by: string,
  exact: boolean,
): readonly SheetChange[] {
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), exact ? 'g' : 'gi');
  return hits.flatMap(({ tab, r, c }): SheetChange[] => {
    const at = calc.book.tabs.findIndex((one) => one.id === tab);
    if (calc.book.tabs[at]?.cells[r]?.[c]?.v === undefined) return [];
    // In a day or an amount, what is meant is what one would see when editing it.
    const words = editText(calc, at, r, c);
    const next = words.replace(pattern, () => by);
    return next === words ? [] : [{ op: 'write', tab, at: cellName(r, c), rows: [[next]] }];
  });
}

/** What is in some cells, for the agent to see: the first few rows of it. */
export function wordsOf(calc: SheetCalc, at: number, area: Area): string {
  const { cells } = calc.book.tabs[at]!;
  const lines: string[] = [];
  for (let r = area.r1; r <= Math.min(area.r2, cells.length - 1) && lines.length < 12; r += 1) {
    const row: string[] = [];
    for (let c = area.c1; c <= Math.min(area.c2, area.c1 + 11); c += 1)
      row.push(calc.shown(at, r, c).text);
    lines.push(row.join('\t'));
  }
  return lines.join('\n').slice(0, 1200);
}

export const hiddenWithin = (
  tab: SheetTab,
  axis: 'row' | 'column',
  from: number,
  to: number,
): boolean => {
  const sizes = axis === 'row' ? tab.heights : tab.widths;
  for (let at = Math.max(0, from - 1); at <= to + 1; at += 1) if (sizes?.[at] === 0) return true;
  return false;
};

/** A number that has just been typed and does not fit its column makes it wider. */
export function roomFor(book: SheetBook, tab: string, { r, c }: CellAt): readonly SheetChange[] {
  const at = book.tabs.findIndex((one) => one.id === tab);
  const calc = new SheetCalc(book);
  const width = book.tabs[at]!.widths?.[c] ?? USUAL_WIDTH;
  if (width === 0 || typeof calc.value(at, r, c) !== 'number') return [];
  const { size, bold } = lookOf(book, book.tabs[at]!.cells[r]?.[c]);
  const needed = Math.ceil(wordsWidth(calc.shown(at, r, c).text, size, bold) + 18);
  return needed > width
    ? [{ op: 'size', tab, sizes: { [columnName(c)]: Math.min(MOST_WIDTH, needed) } }]
    : [];
}

/** Today as it would be typed. */
export function today(): string {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-');
}

/** The same changes without the rows a filter keeps out of sight: what is not seen is not meant. */
export function exceptRows(
  changes: readonly SheetChange[],
  unseen: ReadonlySet<number>,
): readonly SheetChange[] {
  if (unseen.size === 0) return changes;
  const spans = (r1: number, r2: number): readonly (readonly [number, number])[] => {
    const found: [number, number][] = [];
    for (let r = r1; r <= r2; r += 1) {
      if (unseen.has(r)) continue;
      const last = found.at(-1);
      if (last?.[1] === r - 1) last[1] = r;
      else found.push([r, r]);
    }
    return found;
  };
  return changes.flatMap((change): readonly SheetChange[] => {
    if (change.op === 'put' || change.op === 'write') {
      const { r, c } = parseCell(change.at)!;
      const lines: readonly unknown[] = change.op === 'put' ? change.cells : change.rows;
      return spans(r, r + lines.length - 1).map(([from, to]) => {
        const [at, part] = [cellName(from, c), [from - r, to - r + 1] as const];
        return change.op === 'put'
          ? { ...change, at, cells: change.cells.slice(...part) }
          : { ...change, at, rows: change.rows.slice(...part) };
      });
    }
    if (change.op === 'delete_rows') {
      const from = change.at - 1;
      // From the bottom up, so that the rows above keep their numbers.
      const parts = [...spans(from, from + change.count - 1)].reverse();
      return parts.map(([r1, r2]) => ({ ...change, at: r1 + 1, count: r2 - r1 + 1 }));
    }
    const isDress = change.op === 'format' || change.op === 'options' || change.op === 'check';
    if (change.op !== 'clear' && !isDress) return [change];
    const area = parseArea(change.range)!;
    // A whole column is dressed as a whole.
    if (isWholeColumns(area)) return [change];
    return spans(area.r1, area.r2).map(([r1, r2]) => ({
      ...change,
      range: areaName({ ...area, r1, r2 }),
    }));
  });
}
