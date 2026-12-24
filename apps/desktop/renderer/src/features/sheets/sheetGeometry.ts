// Where rows and columns stand. Everything is in pixels of the screen, with the zoom worked in.

import {
  lookOf,
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  parseArea,
  usedArea,
  USUAL_WIDTH as COLUMN_WIDTH,
  wordsWidth,
  type Area,
  type SheetBook,
  type SheetRow,
  type SheetTab,
} from '@kodax-space/space-ipc-schema';

export const HEAD_WIDTH = 46;
export const HEAD_HEIGHT = 26;
export const ROW_HEIGHT = 28;

/** Rows or columns one after another, some of them wider than others and some of them hidden. */
export class Track {
  /** Where each one begins; one more for the end. */
  readonly starts: Float64Array;
  constructor(
    readonly count: number,
    size: (at: number) => number,
  ) {
    this.starts = new Float64Array(count + 1);
    for (let at = 0; at < count; at += 1)
      this.starts[at + 1] = this.starts[at]! + Math.round(size(at));
  }
  start(at: number): number {
    return this.starts[Math.max(0, Math.min(at, this.count))]!;
  }
  size(at: number): number {
    return this.start(at + 1) - this.start(at);
  }
  /** From the beginning of one to the end of another. */
  span(from: number, to: number): number {
    return this.start(to + 1) - this.start(from);
  }
  get length(): number {
    return this.starts[this.count]!;
  }
  /** The one that stands at some distance from the beginning. */
  at(distance: number): number {
    let [low, high] = [0, this.count - 1];
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (this.starts[middle]! <= distance) low = middle;
      else high = middle - 1;
    }
    // Hidden ones begin where the next one does; the one that can be seen is meant.
    while (low > 0 && this.size(low) === 0) low -= 1;
    return low;
  }
  /** The next one that can be seen in a direction, or the one it is at. */
  step(at: number, by: 1 | -1): number {
    for (let next = at + by; next >= 0 && next < this.count; next += by)
      if (this.size(next) > 0) return next;
    return at;
  }
}

export interface Geometry {
  readonly rows: Track;
  readonly columns: Track;
  /** How much of the beginning stays in place. */
  readonly heldRows: number;
  readonly heldColumns: number;
  readonly zoom: number;
}

const heights = new WeakMap<SheetRow, { readonly key: string; readonly height: number }>();
/** As high as the words in the row need, where they may go on in another line. */
function neededHeight(
  book: SheetBook,
  tab: SheetTab,
  r: number,
  tall: ReadonlySet<number>,
): number {
  const row = tab.cells[r];
  if (!row) return ROW_HEIGHT;
  let any = false;
  for (const cell of row) if (cell?.l && tall.has(cell.l)) any = true;
  if (!any) return ROW_HEIGHT;
  const key = row.map((_, c) => tab.widths?.[c] ?? 0).join();
  const known = heights.get(row);
  if (known?.key === key) return known.height;
  let most = ROW_HEIGHT;
  row.forEach((cell, c) => {
    const look = lookOf(book, cell);
    const line = (look.size ?? 11) * (96 / 72) * 1.42;
    let lines = 1;
    if (look.wrap && typeof cell?.v === 'string') {
      const room = (tab.widths?.[c] ?? COLUMN_WIDTH) - 16;
      lines = cell.v
        .split('\n')
        .reduce(
          (sum, part) =>
            sum + Math.max(1, Math.ceil(wordsWidth(part, look.size, look.bold) / room)),
          0,
        );
    }
    most = Math.max(most, Math.ceil(lines * line + 9));
  });
  heights.set(row, { key, height: most });
  return most;
}

const SPARE_ROWS = 60;
const SPARE_COLUMNS = 12;

export function geometryOf(
  book: SheetBook,
  tab: SheetTab,
  hidden: ReadonlySet<number>,
  zoom: number,
  /** At least as far as someone has gone. */
  reach: { readonly r: number; readonly c: number },
): Geometry {
  const used = usedArea(tab, true);
  const chart = (tab.charts ?? []).map((one) => parseArea(one.at)!);
  const last = {
    r: Math.max(used?.r2 ?? 0, reach.r, ...chart.map((area) => area.r1 + 16)),
    c: Math.max(used?.c2 ?? 0, reach.c, ...chart.map((area) => area.c1 + 6)),
  };
  const rowCount = Math.min(MAX_SHEET_ROWS, Math.max(100, last.r + 1 + SPARE_ROWS));
  const columnCount = Math.min(MAX_SHEET_COLUMNS, Math.max(26, last.c + 1 + SPARE_COLUMNS));
  const tall = new Set(
    book.looks.flatMap((look, at) => (look.wrap || (look.size ?? 11) > 13 ? [at] : [])),
  );
  return {
    rows: new Track(rowCount, (r) =>
      hidden.has(r) ? 0 : (tab.heights?.[r] ?? neededHeight(book, tab, r, tall)) * zoom,
    ),
    columns: new Track(columnCount, (c) => (tab.widths?.[c] ?? COLUMN_WIDTH) * zoom),
    heldRows: Math.min(tab.freeze?.rows ?? 0, rowCount - 1),
    heldColumns: Math.min(tab.freeze?.columns ?? 0, columnCount - 1),
    zoom,
  };
}

export interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}
export const boxOf = ({ rows, columns }: Geometry, area: Area): Box => ({
  left: columns.start(area.c1),
  top: rows.start(area.r1),
  width: columns.span(area.c1, Math.min(area.c2, columns.count - 1)),
  height: rows.span(area.r1, Math.min(area.r2, rows.count - 1)),
});

/** The filled cells around one, up to the next empty row and column: what is meant by "this table". */
export function regionAround(tab: SheetTab, r: number, c: number): Area {
  const filled = (row: number, column: number): boolean => {
    const cell = tab.cells[row]?.[column];
    return cell?.v !== undefined || cell?.f !== undefined;
  };
  let area = { r1: r, c1: c, r2: r, c2: c };
  for (let grown = true; grown; ) {
    grown = false;
    const inRow = (row: number): boolean => {
      for (let column = Math.max(0, area.c1 - 1); column <= area.c2 + 1; column += 1)
        if (filled(row, column)) return true;
      return false;
    };
    const inColumn = (column: number): boolean => {
      for (let row = Math.max(0, area.r1 - 1); row <= area.r2 + 1; row += 1)
        if (filled(row, column)) return true;
      return false;
    };
    while (area.r1 > 0 && inRow(area.r1 - 1)) [area, grown] = [{ ...area, r1: area.r1 - 1 }, true];
    while (area.r2 < tab.cells.length && inRow(area.r2 + 1))
      [area, grown] = [{ ...area, r2: area.r2 + 1 }, true];
    if (area.c1 > 0 && inColumn(area.c1 - 1)) [area, grown] = [{ ...area, c1: area.c1 - 1 }, true];
    if (area.c2 < MAX_SHEET_COLUMNS - 1 && inColumn(area.c2 + 1))
      [area, grown] = [{ ...area, c2: area.c2 + 1 }, true];
  }
  return area;
}
