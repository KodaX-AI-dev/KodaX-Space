// The numbers behind a chart and the cells of a table, as one grid of text to type or paste into.

import {
  inBlock,
  splitCells,
  type CellBlock,
  type SlideCell,
  type SlideChange,
  type SlideElement,
  type SlideTable,
} from '@kodax-space/space-ipc-schema';

export type Grid = readonly (readonly string[])[];
export type DataElement = Extract<SlideElement, { type: 'chart' | 'table' }>;

const LIMITS = {
  chart: { rows: 25, columns: 7 },
  table: { rows: 30, columns: 12 },
} as const;

/** A chart is one row per category and one column per series; the top left corner is empty. */
export function gridOf(element: DataElement): Grid {
  if (element.type === 'table') return element.rows;
  return [
    ['', ...element.series.map((series) => series.name)],
    ...element.categories.map((category, at) => [
      category,
      ...element.series.map((series) => String(series.values[at] ?? 0)),
    ]),
  ];
}

/** Reads what people type and what spreadsheets copy: "1,246", "¥41", "62%". Null when not a number. */
export function readNumber(text: string): number | null {
  const plain = text
    .replace(/[\s,，¥￥$€£%％]/g, '')
    .replace(/^[−–]/, '-')
    .replace(/^\((.+)\)$/, '-$1');
  if (plain === '') return 0;
  const value = Number(plain);
  return Number.isFinite(value) ? value : null;
}

/** Cells of a chart that are not numbers, as "row:column". */
export function badCells(element: DataElement, grid: Grid): ReadonlySet<string> {
  const bad = new Set<string>();
  if (element.type === 'chart')
    grid.forEach((row, y) =>
      row.forEach((cell, x) => {
        if (y > 0 && x > 0 && readNumber(cell) === null) bad.add(`${y}:${x}`);
      }),
    );
  return bad;
}

/** The change that puts the grid into the deck; null while a chart still has a cell to correct. */
export function gridChange(page: string, element: DataElement, grid: Grid): SlideChange | null {
  const at = { page, element: element.id };
  if (element.type === 'table') return { op: 'table', ...at, rows: grid.map((row) => [...row]) };
  if (badCells(element, grid).size > 0) return null;
  const [head, ...rows] = grid as [readonly string[], ...(readonly string[])[]];
  const names = head.slice(1);
  return {
    op: 'chart',
    ...at,
    categories: rows.map((row) => row[0] ?? ''),
    series: names.map((name, x) => ({
      name: name.trim() || String(x + 1),
      values: rows.map((row) => readNumber(row[x + 1] ?? '') ?? 0),
    })),
  };
}

export const setCell = (grid: Grid, y: number, x: number, text: string): Grid =>
  grid.map((row, at) => (at === y ? row.map((cell, col) => (col === x ? text : cell)) : row));

export function canGrow(element: DataElement, grid: Grid, by: 'row' | 'column'): boolean {
  const { rows, columns } = LIMITS[element.type];
  return by === 'row' ? grid.length < rows : grid[0]!.length < columns;
}
export const addRow = (grid: Grid): Grid => [...grid, grid[0]!.map(() => '')];
export const addColumn = (grid: Grid): Grid => grid.map((row) => [...row, '']);

/** A chart keeps its names, and so does at least one row and one column of numbers. */
export const canShrink = (element: DataElement, grid: Grid, by: 'row' | 'column'): boolean =>
  by === 'row'
    ? grid.length > (element.type === 'chart' ? 2 : 1)
    : grid[0]!.length > (element.type === 'chart' ? 2 : 1);
export const removeRow = (grid: Grid, y: number): Grid => grid.filter((_, at) => at !== y);
export const removeColumn = (grid: Grid, x: number): Grid =>
  grid.map((row) => row.filter((_, at) => at !== x));

export type TableChange = Omit<Extract<SlideChange, { op: 'table' }>, 'op' | 'page' | 'element'>;
type Along = 'row' | 'column';
const SPANS = { row: 'rowSpan', column: 'colSpan' } as const;

/** The same cell over another stretch of rows or columns. */
function stretched(cell: SlideCell, along: Along, at: number, count: number): SlideCell {
  const { [SPANS[along]]: _before, ...rest } = cell;
  return { ...rest, [along]: at, ...(count > 1 ? { [SPANS[along]]: count } : {}) };
}

/** Shares with room made for one more, the others giving way evenly. */
function moreShares(shares: readonly number[], at: number): number[] {
  const share = 1 / (shares.length + 1);
  const smaller = shares.map((size) => size * (1 - share));
  return [...smaller.slice(0, at), share, ...smaller.slice(at)];
}

/** Puts in an empty row or column before `at`; what the cells look like moves along with them. */
export function insertLine(table: SlideTable, along: Along, at: number): TableChange {
  const { rows, mark, widths, heights } = table;
  const cells = (table.cells ?? []).map((cell) => {
    const [from, count] = [cell[along], cell[SPANS[along]] ?? 1];
    if (from >= at) return { ...cell, [along]: from + 1 };
    // Inside a joined cell the new line becomes a part of it.
    return from + count > at ? stretched(cell, along, from, count + 1) : cell;
  });
  if (along === 'row')
    return {
      rows: [...rows.slice(0, at), rows[0]!.map(() => ''), ...rows.slice(at)],
      cells,
      ...(mark === undefined ? {} : { mark: mark >= at ? mark + 1 : mark }),
      ...(heights ? { heights: moreShares(heights, at) } : {}),
    };
  return {
    rows: rows.map((row) => [...row.slice(0, at), '', ...row.slice(at)]),
    cells,
    ...(widths ? { widths: moreShares(widths, at) } : {}),
  };
}

/** Takes out rows or columns, from one to another; at least one of them stays. */
export function removeLines(
  table: SlideTable,
  along: Along,
  [from, to]: readonly [number, number],
): TableChange {
  const { mark, widths, heights } = table;
  const count = to - from + 1;
  const gone = (at: number): boolean => at >= from && at <= to;
  const rows = table.rows.map((row) => [...row]);
  const cells = (table.cells ?? []).flatMap((cell) => {
    const [start, size] = [cell[along], cell[SPANS[along]] ?? 1];
    const lost = Array.from({ length: size }, (_, at) => start + at).filter(gone).length;
    if (lost === size) return [];
    const first = start > to ? start - count : Math.min(start, from);
    // A joined cell that loses its first line goes on from the next one, with its words.
    if (gone(start)) {
      const next = along === 'row' ? rows[to + 1]! : rows[cell.row]!;
      next[along === 'row' ? cell.column : to + 1] = table.rows[cell.row]![cell.column]!;
    }
    return [stretched(cell, along, first, size - lost)];
  });
  const kept = (shares: readonly number[]): number[] => {
    const left = shares.filter((_, at) => !gone(at));
    const all = left.reduce((sum, share) => sum + share, 0);
    return left.map((share) => share / all);
  };
  if (along === 'column')
    return {
      rows: rows.map((row) => row.filter((_, at) => !gone(at))),
      cells,
      ...(widths ? { widths: kept(widths) } : {}),
    };
  const moved = mark === undefined || mark <= to ? mark : mark - count;
  return {
    rows: rows.filter((_, at) => !gone(at)),
    cells,
    ...(mark === undefined ? {} : { mark: gone(mark) || moved! < 1 ? null : moved }),
    ...(heights ? { heights: kept(heights) } : {}),
  };
}

/** The height a table needs for one more row like the ones it has. */
export const growBy = (table: SlideTable, along: Along): number | undefined =>
  along === 'row' ? Math.round(table.h * (1 + 1 / table.rows.length)) : undefined;
/** The height left without some of its rows. */
export function heightWithout(table: SlideTable, [from, to]: readonly [number, number]): number {
  const shares = table.heights ?? table.rows.map(() => 1 / table.rows.length);
  const gone = shares.slice(from, to + 1).reduce((sum, share) => sum + share, 0);
  return Math.round(table.h * (1 - gone));
}

export const evenWidths = (table: SlideTable): number[] =>
  table.widths ?? table.rows[0]!.map(() => 1 / table.rows[0]!.length);

/** Moves the line between two columns; the others stay as they are. */
export function moveBorder(table: SlideTable, column: number, by: number): number[] {
  const widths = evenWidths(table);
  const [left, right] = [widths[column]!, widths[column + 1]!];
  const room = Math.min(0.04, left, right);
  const shift = Math.min(right - room, Math.max(room - left, by));
  return widths.map((width, at) =>
    at === column ? left + shift : at === column + 1 ? right - shift : width,
  );
}

/** Makes one row taller or lower; the others keep their height, so the table grows with it. */
export function moveRow(
  tall: readonly number[],
  row: number,
  by: number,
  least: number,
): { readonly h: number; readonly heights: number[] } {
  const next = tall.map((height, at) => (at === row ? Math.max(least, height + by) : height));
  const h = next.reduce((sum, height) => sum + height, 0);
  return { h: Math.round(h), heights: next.map((height) => height / h) };
}

/** Cells copied from a spreadsheet, laid over a table from one cell on. */
export function pasteInto(
  table: SlideTable,
  row: number,
  column: number,
  text: string,
): TableChange {
  const rows = pasteCells(table, table.rows, row, column, text);
  const lines = text.trimEnd().split('\n');
  const block: CellBlock = {
    rows: [row, row + lines.length - 1],
    columns: [column, column + Math.max(...lines.map((line) => line.split('\t').length)) - 1],
  };
  // Every one of them needs a cell of its own to be seen in, and none keeps marks of other words.
  const { cells = [] } = splitCells(table, block);
  return {
    rows: rows.map((line) => [...line]),
    cells: cells.map((cell) => {
      const { marks: _marks, ...plain } = cell;
      return inBlock(block, cell.row, cell.column) ? plain : cell;
    }),
  };
}

/** Cells copied from a spreadsheet, laid over the grid from one cell on; it grows as far as it may. */
export function pasteCells(
  element: DataElement,
  grid: Grid,
  y: number,
  x: number,
  text: string,
): Grid {
  const cells = text
    .replace(/\r/g, '')
    .replace(/\n+$/, '')
    .split('\n')
    .map((line) => line.split('\t').map((cell) => cell.trim()));
  const limit = LIMITS[element.type];
  const height = Math.min(limit.rows, Math.max(grid.length, y + cells.length));
  const width = Math.min(
    limit.columns,
    Math.max(grid[0]!.length, x + Math.max(...cells.map((line) => line.length))),
  );
  return Array.from({ length: height }, (_, row) =>
    Array.from(
      { length: width },
      (_, column) => cells[row - y]?.[column - x] ?? grid[row]?.[column] ?? '',
    ),
  );
}
