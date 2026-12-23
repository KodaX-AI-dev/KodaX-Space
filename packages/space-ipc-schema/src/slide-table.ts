// The cells of a table: which of them are joined into one, and how each of them looks. The grid of
// a table is always whole. A joined cell is kept at its top left corner, with the rows and columns
// it takes; the cells it lies over stay in the grid, empty, and come back when it is split.

import { resolveSlideColor, slideInkOn, type SlideStyle } from './slide-styles.js';
import type { SlideCell, SlideElement } from './slides.js';
import { joinWords } from './slide-words.js';

export type SlideTable = Extract<SlideElement, { type: 'table' }>;
/** From one row and column to another, all of them included. */
export interface CellBlock {
  readonly rows: readonly [number, number];
  readonly columns: readonly [number, number];
}

export const inBlock = ({ rows, columns }: CellBlock, row: number, column: number): boolean =>
  row >= rows[0] && row <= rows[1] && column >= columns[0] && column <= columns[1];
const reach = ({ row, column, rowSpan = 1, colSpan = 1 }: SlideCell): CellBlock => ({
  rows: [row, row + rowSpan - 1],
  columns: [column, column + colSpan - 1],
});
const joined = ({ cells = [] }: SlideTable): SlideCell[] =>
  cells.filter((cell) => cell.rowSpan !== undefined || cell.colSpan !== undefined);

/** The cell seen at a place of the grid, which may be a joined one that starts elsewhere. */
export function cellBlock(table: SlideTable, row: number, column: number): CellBlock {
  const over = joined(table).find((cell) => inBlock(reach(cell), row, column));
  return reach(over ?? { row, column });
}

/** The cells to be seen that start in a row. */
export const cellsOfRow = (table: SlideTable, row: number): CellBlock[] =>
  table.rows[row]!.map((_, column) => cellBlock(table, row, column)).filter(
    ({ rows, columns }, column) => rows[0] === row && columns[0] === column,
  );

/** The block with every joined cell it touches taken in whole. */
export function wholeBlock(table: SlideTable, { rows, columns }: CellBlock): CellBlock {
  const touching = joined(table)
    .map(reach)
    .filter(
      (cell) =>
        cell.rows[0] <= rows[1] &&
        cell.rows[1] >= rows[0] &&
        cell.columns[0] <= columns[1] &&
        cell.columns[1] >= columns[0],
    );
  const around = (along: 'rows' | 'columns', own: readonly [number, number]) =>
    [
      Math.min(own[0], ...touching.map((cell) => cell[along][0])),
      Math.max(own[1], ...touching.map((cell) => cell[along][1])),
    ] as const;
  const grown = { rows: around('rows', rows), columns: around('columns', columns) };
  // Growing may touch another one.
  return grown.rows.join() === rows.join() && grown.columns.join() === columns.join()
    ? grown
    : wholeBlock(table, grown);
}

/** The table with other cells; one that says nothing about its place is left out. */
export function withCells(
  { cells: _before, ...table }: SlideTable,
  cells: readonly SlideCell[],
): SlideTable {
  const telling = cells.filter((cell) => Object.keys(cell).length > 2);
  return telling.length > 0 ? { ...table, cells: telling } : table;
}

/** Makes one cell of a block. The words of all of them go into it, one below the other. */
export function joinCells(table: SlideTable, block: CellBlock): SlideTable {
  const { rows, columns } = wholeBlock(table, block);
  const [row, column] = [rows[0], columns[0]];
  const inside = (y: number, x: number): boolean => inBlock({ rows, columns }, y, x);
  const all = table.cells ?? [];
  const words = joinWords(
    table.rows.flatMap((line, y) =>
      line.flatMap((text, x) =>
        inside(y, x) && text.trim() !== ''
          ? [{ text, marks: all.find((cell) => cell.row === y && cell.column === x)?.marks ?? [] }]
          : [],
      ),
    ),
  );
  const own = all.find((cell) => cell.row === row && cell.column === column);
  const { marks: _marks, rowSpan: _rowSpan, colSpan: _colSpan, ...looks } = own ?? { row, column };
  const [rowSpan, colSpan] = [rows[1] - row + 1, columns[1] - column + 1];
  return withCells(
    {
      ...table,
      rows: table.rows.map((line, y) =>
        line.map((text, x) => (!inside(y, x) ? text : y === row && x === column ? words.text : '')),
      ),
    },
    [
      ...all.filter((cell) => !inside(cell.row, cell.column)),
      {
        ...looks,
        ...(words.marks.length > 0 ? { marks: [...words.marks] } : {}),
        ...(rowSpan > 1 ? { rowSpan } : {}),
        ...(colSpan > 1 ? { colSpan } : {}),
      },
    ],
  );
}

/** Takes the joined cells of a block apart again; the words stay in the first of each. */
export function splitCells(table: SlideTable, block: CellBlock): SlideTable {
  const whole = wholeBlock(table, block);
  return withCells(
    table,
    (table.cells ?? []).map((cell) => {
      const { rowSpan: _rowSpan, colSpan: _colSpan, ...own } = cell;
      return inBlock(whole, cell.row, cell.column) ? own : cell;
    }),
  );
}

/** Keeps the cells inside the grid, and no two joined ones over the same place. */
export function tidyCells(table: SlideTable): SlideTable {
  const [height, width] = [table.rows.length, table.rows[0]!.length];
  const taken: CellBlock[] = [];
  const cells = (table.cells ?? [])
    .filter((cell) => cell.row < height && cell.column < width)
    .map((cell): SlideCell => {
      const { rowSpan = 1, colSpan = 1, ...own } = cell;
      const [down, across] = [
        Math.min(rowSpan, height - cell.row),
        Math.min(colSpan, width - cell.column),
      ];
      const block = reach({ ...own, rowSpan: down, colSpan: across });
      const free = taken.every(
        ({ rows, columns }) =>
          rows[0] > block.rows[1] ||
          rows[1] < block.rows[0] ||
          columns[0] > block.columns[1] ||
          columns[1] < block.columns[0],
      );
      if (down * across === 1 || !free) return own;
      taken.push(block);
      return {
        ...own,
        ...(down > 1 ? { rowSpan: down } : {}),
        ...(across > 1 ? { colSpan: across } : {}),
      };
    });
  return withCells(table, cells);
}

/**
 * A cell as the text it is, with everything the table says about it: the header is small and quiet,
 * the row that matters is bold. The page, the field for typing and the file all draw this.
 */
export function slideCellText(
  table: SlideTable,
  row: number,
  column: number,
  style: SlideStyle,
): Extract<SlideElement, { type: 'text' }> {
  const { header = true, mark, rows, size, typeface } = table;
  const { columns } = cellBlock(table, row, column);
  const {
    row: _row,
    column: _column,
    rowSpan: _rowSpan,
    colSpan: _colSpan,
    ...own
  } = table.cells?.find((cell) => cell.row === row && cell.column === column) ?? { row, column };
  const [top, marked] = [header && row === 0, row === mark];
  const onFill =
    own.fill === undefined
      ? undefined
      : slideInkOn(style, resolveSlideColor(style, own.fill)) === style.ink
        ? 'ink'
        : 'background';
  const plain = top ? 'muted' : marked && columns[1] === rows[0]!.length - 1 ? 'spark' : 'ink';
  return {
    type: 'text',
    id: table.id,
    ...{ x: 0, y: 0, w: table.w, h: table.h },
    text: rows[row]?.[column] ?? '',
    size: top ? size * 0.8 : size,
    bold: marked,
    color: onFill ?? plain,
    // A cell over several columns is mostly the title of them.
    align: columns[1] > columns[0] ? 'center' : column === 0 ? 'left' : 'right',
    valign: 'middle',
    font: 'body',
    leading: 1.25,
    ...(typeface ? { typeface } : {}),
    ...own,
  };
}
