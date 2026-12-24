// Names of places in a table: "C3", "A1:B9", "B:B". Rows and columns count from 0 in the code and
// from 1 and A on the page.

export const MAX_SHEET_ROWS = 20_000;
export const MAX_SHEET_COLUMNS = 200;

export interface CellAt {
  readonly r: number;
  readonly c: number;
}
/** Both corners belong to it. */
export interface Area {
  readonly r1: number;
  readonly c1: number;
  readonly r2: number;
  readonly c2: number;
}

export function columnName(c: number): string {
  let [name, rest] = ['', c + 1];
  while (rest > 0) {
    name = String.fromCharCode(65 + ((rest - 1) % 26)) + name;
    rest = Math.floor((rest - 1) / 26);
  }
  return name;
}

export const columnIndex = (name: string): number =>
  [...name.toUpperCase()].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;

export const cellName = (r: number, c: number): string => `${columnName(c)}${r + 1}`;

export function parseCell(name: string): CellAt | null {
  const match = /^\$?([A-Za-z]{1,3})\$?([1-9]\d{0,6})$/.exec(name.trim());
  if (!match) return null;
  const at = { r: Number(match[2]) - 1, c: columnIndex(match[1]!) };
  return at.r < MAX_SHEET_ROWS && at.c < MAX_SHEET_COLUMNS ? at : null;
}

export const areaOf = (a: CellAt, b: CellAt = a): Area => ({
  r1: Math.min(a.r, b.r),
  c1: Math.min(a.c, b.c),
  r2: Math.max(a.r, b.r),
  c2: Math.max(a.c, b.c),
});

/** "B:D" and "2:5" reach to the end of the sheet. */
export function parseArea(name: string): Area | null {
  const [first = '', second = first] = name.trim().split(':');
  const [a, b] = [parseCell(first), parseCell(second)];
  if (a && b) return areaOf(a, b);
  const columns = [first, second].map((part) => /^\$?([A-Za-z]{1,3})$/.exec(part.trim())?.[1]);
  if (columns[0] && columns[1] && name.includes(':')) {
    const [c1, c2] = [columnIndex(columns[0]), columnIndex(columns[1])];
    if (Math.max(c1, c2) >= MAX_SHEET_COLUMNS) return null;
    return { r1: 0, c1: Math.min(c1, c2), r2: MAX_SHEET_ROWS - 1, c2: Math.max(c1, c2) };
  }
  const rows = [first, second].map((part) => Number(/^\$?([1-9]\d{0,6})$/.exec(part.trim())?.[1]));
  if (rows[0] && rows[1] && name.includes(':') && Math.max(rows[0], rows[1]) <= MAX_SHEET_ROWS)
    return {
      ...{ r1: Math.min(rows[0], rows[1]) - 1, c1: 0 },
      ...{ r2: Math.max(rows[0], rows[1]) - 1, c2: MAX_SHEET_COLUMNS - 1 },
    };
  return null;
}

export const isWholeColumns = (area: Area): boolean =>
  area.r1 === 0 && area.r2 >= MAX_SHEET_ROWS - 1;
export const isWholeRows = (area: Area): boolean =>
  area.c1 === 0 && area.c2 >= MAX_SHEET_COLUMNS - 1;

export function areaName(area: Area): string {
  if (isWholeColumns(area)) return `${columnName(area.c1)}:${columnName(area.c2)}`;
  if (isWholeRows(area)) return `${area.r1 + 1}:${area.r2 + 1}`;
  const [first, last] = [cellName(area.r1, area.c1), cellName(area.r2, area.c2)];
  return first === last ? first : `${first}:${last}`;
}

export const isInside = (area: Area, r: number, c: number): boolean =>
  r >= area.r1 && r <= area.r2 && c >= area.c1 && c <= area.c2;
export const holds = (outer: Area, inner: Area): boolean =>
  isInside(outer, inner.r1, inner.c1) && isInside(outer, inner.r2, inner.c2);
export const overlap = (a: Area, b: Area): Area | null => {
  const both = {
    ...{ r1: Math.max(a.r1, b.r1), c1: Math.max(a.c1, b.c1) },
    ...{ r2: Math.min(a.r2, b.r2), c2: Math.min(a.c2, b.c2) },
  };
  return both.r1 <= both.r2 && both.c1 <= both.c2 ? both : null;
};
export const joinAreas = (a: Area, b: Area): Area => ({
  ...{ r1: Math.min(a.r1, b.r1), c1: Math.min(a.c1, b.c1) },
  ...{ r2: Math.max(a.r2, b.r2), c2: Math.max(a.c2, b.c2) },
});
export const rowsOf = (area: Area): number => area.r2 - area.r1 + 1;
export const columnsOf = (area: Area): number => area.c2 - area.c1 + 1;

/** Rows or columns put in before `at`, or taken away from `at` on when `count` is negative. */
export interface Shift {
  readonly axis: 'row' | 'column';
  readonly at: number;
  readonly count: number;
}

/** Where a stretch of rows or columns ends up; null when all of it was taken away. */
export function shiftSpan(
  from: number,
  to: number,
  { at, count }: Shift,
  max: number,
): readonly [number, number] | null {
  // What reaches to the end of the sheet goes on doing so.
  const open = to >= max - 1;
  if (count >= 0) {
    const end = open ? to : to >= at ? to + count : to;
    return [open && from === 0 ? 0 : from >= at ? from + count : from, Math.min(end, max - 1)];
  }
  const gone = -count;
  const start = from < at ? from : Math.max(at, from - gone);
  const end = open ? to : to < at ? to : Math.max(at - 1, to - gone);
  return start > end ? null : [start, end];
}

export function shiftArea(area: Area, shift: Shift): Area | null {
  const row = shift.axis === 'row';
  const span = row
    ? shiftSpan(area.r1, area.r2, shift, MAX_SHEET_ROWS)
    : shiftSpan(area.c1, area.c2, shift, MAX_SHEET_COLUMNS);
  if (!span) return null;
  return row ? { ...area, r1: span[0], r2: span[1] } : { ...area, c1: span[0], c2: span[1] };
}

/** The same for a range kept by its name; null when it is gone. */
export function shiftRange(range: string, shift: Shift): string | null {
  const area = parseArea(range);
  const next = area && shiftArea(area, shift);
  return next ? areaName(next) : null;
}
