// Cells of a table in a document that are one. The rows stay a full grid, so that whatever goes
// through the words of a table need not know: a joined cell has them in its first place, and the
// places it covers are empty.

import type { DocAlign, DocBlock, DocJoin, DocRun } from './docs.js';

type Table = Extract<DocBlock, { type: 'table' }>;

const placesOf = <T>(grid: readonly (readonly T[])[], join: DocJoin): T[] =>
  grid
    .slice(join.row, join.row + join.down)
    .flatMap((row) => row.slice(join.column, join.column + join.across));

/** For every place of the grid the cell that is there; one that is not joined is there alone. */
export function docCells({ rows, joins }: Pick<Table, 'rows' | 'joins'>): readonly DocJoin[][] {
  const cells = rows.map((row, at) =>
    row.map((_, column): DocJoin => ({ row: at, column, down: 1, across: 1 })),
  );
  for (const join of joins ?? []) {
    const places = placesOf(cells, join);
    // One that sticks out of the table, or meets another, is left out.
    if (places.length !== join.down * join.across) continue;
    if (places.some((place) => place.down * place.across > 1)) continue;
    for (const { row, column } of places) cells[row]![column] = join;
  }
  return cells;
}

/** The cells a row has to show: those that begin in it. */
export const docRowCells = (cells: readonly DocJoin[][], row: number): readonly DocJoin[] =>
  cells[row]!.filter((cell, column) => cell.row === row && cell.column === column);

/** How the words in a cell are set. */
export const docCellAlign = ({ aligns }: Pick<Table, 'aligns'>, cell: DocJoin): DocAlign =>
  cell.align ?? aligns?.[cell.column] ?? 'left';

/** Joined cells without what goes without saying: that they are set like their column. */
export const plainJoins = (
  joins: readonly DocJoin[],
  aligns: readonly DocAlign[] | undefined,
): DocJoin[] =>
  joins.map(({ align, ...join }) =>
    align === undefined || align === (aligns?.[join.column] ?? 'left') ? join : { ...join, align },
  );

/** The full grid of rows that only name the cells beginning in them, as a web page has them. */
export function docGrid(
  rows: readonly (readonly {
    readonly runs: DocRun[];
    readonly down: number;
    readonly across: number;
    readonly align?: DocAlign | undefined;
  }[])[],
  most: number,
): Pick<Table, 'rows' | 'joins'> {
  const grid: DocRun[][][] = rows.map(() => []);
  const joins: DocJoin[] = [];
  rows.forEach((cells, row) => {
    let column = 0;
    for (const { runs, ...size } of cells) {
      while (grid[row]![column]) column += 1;
      if (column >= most) break;
      const down = Math.min(size.down, rows.length - row);
      const across = Math.min(size.across, most - column);
      for (let y = 0; y < down; y += 1)
        for (let x = 0; x < across; x += 1) grid[row + y]![column + x] ??= [];
      grid[row]![column] = runs;
      if (down * across > 1)
        joins.push({
          row,
          column,
          down,
          across,
          ...(across > 1 && size.align ? { align: size.align } : {}),
        });
      column += across;
    }
  });
  const wide = Math.max(1, ...grid.map((row) => row.length));
  return {
    rows: grid.map((row) => Array.from({ length: wide }, (_, column) => row[column] ?? [])),
    ...(joins.length > 0 ? { joins } : {}),
  };
}
