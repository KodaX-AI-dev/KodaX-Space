// The part of an element someone is in right now: words they have marked, or cells of a table. The
// tools act on that part; without one they act on the whole element.

import { create } from 'zustand';
import {
  cellBlock,
  looksAt,
  slideCellText,
  wholeBlock,
  withCells,
  type CellBlock,
  type SlideChange,
  type SlideColor,
  type SlideElement,
  type SlideFormat,
  type SlideLooks,
  type SlideStyle,
  type SlideTable,
  type SlideWords,
} from '@kodax-space/space-ipc-schema';

export interface Point {
  readonly x: number;
  readonly y: number;
}
/** What is being typed. The deck gets it when the typing ends. */
export interface Typing {
  readonly words: SlideWords;
  readonly start: number;
  readonly end: number;
  /** Changes the marked words. False when nothing is marked, or it only makes sense for the whole. */
  readonly mark: (change: SlideFormat) => boolean;
}
interface WordsPart extends Typing {
  readonly kind: 'words';
  readonly id: string;
}
interface CellsPart extends CellBlock {
  readonly kind: 'cells';
  readonly id: string;
  /** Where to begin in a single cell: under the pointer, behind its words, or with all marked. */
  readonly from: Point | 'end' | null;
  /** Another one with every choice of cells, even of the same ones. */
  readonly turn: number;
  readonly typing: Typing | null;
}
export type SlidePart = WordsPart | CellsPart;

export const useSlidePart = create<{
  readonly part: SlidePart | null;
  readonly setPart: (part: SlidePart | null) => void;
}>()((set) => ({ part: null, setPart: (part) => set({ part }) }));

let turns = 0;
/** Goes into a cell, or chooses a block of them; a joined cell is always taken whole. */
export function pickCells(
  table: SlideTable,
  block: CellBlock,
  from: CellsPart['from'] = null,
): void {
  const { rows, columns } = wholeBlock(table, block);
  turns += 1;
  const part = { kind: 'cells', id: table.id, rows, columns, from, turn: turns } as const;
  useSlidePart.getState().setPart({ ...part, typing: null });
}

/** Whether a block is one cell, joined or not. */
export function isCell(table: SlideTable, { rows, columns }: CellBlock): boolean {
  const cell = cellBlock(table, rows[0], columns[0]);
  return cell.rows.join() === rows.join() && cell.columns.join() === columns.join();
}

/** A block as a change to the deck names it. */
export const partOf = ({ rows, columns }: CellBlock) => ({
  rows: [rows[0], rows[1]] as [number, number],
  columns: [columns[0], columns[1]] as [number, number],
});

/** The table with what is being typed in it; the same one when there is nothing new. */
export function tableNow(table: SlideTable, part: SlidePart | null): SlideTable {
  if (part?.kind !== 'cells' || part.id !== table.id || !part.typing) return table;
  const [row, column] = [part.rows[0], part.columns[0]];
  const { text, marks } = part.typing.words;
  const before = table.cells?.find((cell) => cell.row === row && cell.column === column);
  const { marks: known = [], ...own } = before ?? { row, column };
  if (text === table.rows[row]?.[column] && JSON.stringify(marks) === JSON.stringify(known))
    return table;
  return withCells(
    {
      ...table,
      rows: table.rows.map((line, y) =>
        line.map((words, x) => (y === row && x === column ? text : words)),
      ),
    },
    [
      ...(table.cells ?? []).filter((cell) => cell !== before),
      { ...own, ...(marks.length > 0 ? { marks: [...marks] } : {}) },
    ],
  );
}

/** Puts what is being typed into the deck, for a change that is about the whole of it. */
export function typedChanges(
  page: string,
  element: SlideElement,
  part: SlidePart | null,
): SlideChange[] {
  if (part?.id !== element.id) return [];
  const at = { page, element: element.id };
  if (element.type === 'table') {
    const { rows, cells = [] } = tableNow(element, part);
    return rows === element.rows ? [] : [{ op: 'table', ...at, rows, cells }];
  }
  return part.kind === 'words' ? wordsChanges(page, element, part.words) : [];
}
/** Other words, or others of them that look different; nothing when all is as it was. */
export function wordsChanges(
  page: string,
  element: SlideElement,
  { text, marks }: SlideWords,
): SlideChange[] {
  const known = element.type === 'text' ? element : { text: '', marks: undefined };
  const same = text === known.text && JSON.stringify(marks) === JSON.stringify(known.marks ?? []);
  const at = { page, element: element.id };
  // What a person types keeps its size; the box grows instead.
  return same ? [] : [{ op: 'text', ...at, text, marks: [...marks], fit: false }];
}

/** How the part looks, or else the whole: what the tools show as chosen. */
export function looksNow(
  element: SlideElement,
  part: SlidePart | null,
  style: SlideStyle,
): SlideLooks & Pick<SlideFormat, 'align' | 'valign'> & { readonly fill?: SlideColor } {
  const own = part?.id === element.id ? part : null;
  if (element.type === 'text') {
    const { align, valign } = element;
    if (own?.kind !== 'words') return { ...looksAt({ ...element, marks: [] }, 0), align, valign };
    const { words, start } = own;
    return { ...looksAt({ ...element, text: words.text, marks: [...words.marks] }, start), align };
  }
  if (element.type !== 'table') return {};
  if (own?.kind !== 'cells') {
    const { size, typeface } = element;
    return { ...looksNow(slideCellText(element, 0, 0, style), null, style), size, typeface };
  }
  const cell = slideCellText(tableNow(element, own), own.rows[0], own.columns[0], style);
  const { align, valign, fill } = cell;
  return { ...looksAt(cell, own.typing?.start ?? 0), align, valign, fill };
}

/** Clicking a tool must not end the typing it is for; only its fields may take the keyboard. */
export const keepsTyping = {
  'data-keeps-typing': true,
  onMouseDown: (event: { target: EventTarget; preventDefault: () => void }): void => {
    if (!(event.target as HTMLElement).closest('input, select, textarea')) event.preventDefault();
  },
} as const;
/** Whether the keyboard went to a tool that works on what is being typed. */
export const staysTyping = (to: EventTarget | null): boolean =>
  !document.hasFocus() || (to as HTMLElement | null)?.closest('[data-keeps-typing]') != null;
