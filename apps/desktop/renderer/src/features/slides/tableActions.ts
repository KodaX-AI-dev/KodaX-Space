import type { SlideChange, SlideTable } from '@kodax-space/space-ipc-schema';
import { growBy, heightWithout, insertLine, removeLines } from './slideData.js';
import { isCell, partOf, pickCells, tableNow, useSlidePart } from './slidePart.js';

/** Rows and columns, around the cell someone is in, or at the end when they are in none. */
export function tableActions(
  element: SlideTable,
  pageId: string,
  onChange: (changes: readonly SlideChange[]) => void,
) {
  const { part } = useSlidePart.getState();
  const own = part?.kind === 'cells' && part.id === element.id ? part : null;
  const table = tableNow(element, own);
  const { rows, cells = [] } = table;
  const [height, width] = [rows.length, rows[0]!.length];
  const at = { page: pageId, element: element.id };
  const add = (along: 'row' | 'column', before: boolean) => (): void => {
    const lines = along === 'row' ? own?.rows : own?.columns;
    const end = along === 'row' ? height : width;
    const place = lines ? (before ? lines[0] : lines[1] + 1) : before ? 0 : end;
    const h = growBy(table, along);
    const change = insertLine(table, along, place);
    onChange([
      { op: 'table', ...at, ...change },
      ...(h === undefined ? [] : [{ op: 'box', ...at, h } as const]),
    ]);
    if (!own) return;
    const [row, column] =
      along === 'row' ? [place, own.columns[0]] : ([own.rows[0], place] as const);
    pickCells({ ...table, cells: change.cells }, { rows: [row, row], columns: [column, column] });
  };
  const drop = (along: 'row' | 'column') => (): void => {
    const last = (along === 'row' ? height : width) - 1;
    const gone = (along === 'row' ? own?.rows : own?.columns) ?? ([last, last] as const);
    const change = removeLines(table, along, gone);
    onChange([
      { op: 'table', ...at, ...change },
      ...(along === 'row' ? [{ op: 'box', ...at, h: heightWithout(table, gone) } as const] : []),
    ]);
    if (!own) return;
    const rest = Math.max(0, Math.min(gone[0], last - (gone[1] - gone[0] + 1)));
    const [row, column] = along === 'row' ? [rest, own.columns[0]] : ([own.rows[0], rest] as const);
    pickCells({ ...table, cells: change.cells }, { rows: [row, row], columns: [column, column] });
  };
  const all = (along: 'row' | 'column'): boolean => {
    const lines = along === 'row' ? own?.rows : own?.columns;
    const count = lines ? lines[1] - lines[0] + 1 : 1;
    return count >= (along === 'row' ? height : width);
  };
  const marked = own !== null && own.rows[0] === element.mark;
  const change = (more: Partial<Extract<SlideChange, { op: 'table' }>>) => (): void =>
    onChange([{ op: 'table', ...at, rows, cells, ...more }]);
  const merge = (on: boolean) => (): void => {
    const block = partOf(own!);
    onChange([
      ...(table === element ? [] : [{ op: 'table', ...at, rows, cells } as const]),
      { op: 'format', ...at, part: block, merge: on },
    ]);
    // Out of a joined cell come several; the first one still has the words.
    const [row, column] = [block.rows[0], block.columns[0]];
    if (on) pickCells(element, block, 'end');
    else
      pickCells({ ...element, cells: [] }, { rows: [row, row], columns: [column, column] }, 'end');
  };
  const single = own !== null && isCell(table, own);
  const joined = single && (own.rows[1] > own.rows[0] || own.columns[1] > own.columns[0]);
  return {
    inCell: own !== null,
    rowAbove: { disabled: height >= 30, run: add('row', true) },
    rowBelow: { disabled: height >= 30, run: add('row', false) },
    columnLeft: { disabled: width >= 12, run: add('column', true) },
    columnRight: { disabled: width >= 12, run: add('column', false) },
    dropRow: { disabled: all('row'), run: drop('row') },
    dropColumn: { disabled: all('column'), run: drop('column') },
    merge: { disabled: own === null || single, run: merge(true) },
    split: { disabled: !joined, run: merge(false) },
    marked,
    markRow: {
      disabled: own === null || own.rows[0] === 0,
      run: change({ mark: marked ? null : (own?.rows[0] ?? null) }),
    },
    evenColumns: {
      disabled: width === 1,
      run: change({ widths: rows[0]!.map(() => 1 / width) }),
    },
    evenRows: { disabled: height === 1, run: change({ heights: rows.map(() => 1 / height) }) },
  };
}
