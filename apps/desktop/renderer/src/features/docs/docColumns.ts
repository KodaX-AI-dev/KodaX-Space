// Where the columns of a table are on the page. A joined cell takes several, so the place of a cell
// in its row does not tell its column.

export interface DrawnColumns {
  readonly widths: number[];
  /** The column each cell begins in. */
  readonly starts: ReadonlyMap<HTMLTableCellElement, number>;
}

export function drawnColumns(table: HTMLTableElement): DrawnColumns {
  const starts = new Map<HTMLTableCellElement, number>();
  // Until which row the cells above reach, by column.
  const taken: number[] = [];
  [...table.rows].forEach((row, at) => {
    let column = 0;
    for (const cell of row.cells) {
      while ((taken[column] ?? 0) > at) column += 1;
      starts.set(cell, column);
      for (let more = 0; more < cell.colSpan; more += 1) taken[column + more] = at + cell.rowSpan;
      column += cell.colSpan;
    }
  });
  // The edges are where cells begin and end; one that nothing begins at is between its neighbours.
  const { left, right } = table.getBoundingClientRect();
  const edges: (number | undefined)[] = [left, ...Array<undefined>(taken.length - 1), right];
  for (const [cell, column] of starts) edges[column] ??= cell.getBoundingClientRect().left;
  const widths = taken.map((_, column) => {
    const from = edges[column]!;
    let next = column + 1;
    while (edges[next] === undefined) next += 1;
    const width = (edges[next]! - from) / (next - column);
    edges[column + 1] ??= from + width;
    return width;
  });
  return { widths, starts };
}
