// Copying and pasting: between the cells here with formulas and looks, and to and from Excel, WPS,
// Word and mail as an ordinary table.

import {
  areaName,
  cellName,
  columnsOf,
  copiedFormula,
  holds,
  isInside,
  lookOf,
  parseArea,
  rowsOf,
  sheetColor,
  sheetStyle,
  type Area,
  type LooseCell,
  type SheetBook,
  type SheetCalc,
  type SheetChange,
  type SheetTab,
  type SheetTyped,
} from '@kodax-space/space-ipc-schema';
import { exceptRows } from './sheetActions.js';
import { looseCell } from './sheetDrafts.js';

interface Held {
  /** What was given to the clipboard; when it still says this, the cells below are meant. */
  readonly text: string;
  readonly cells: readonly (readonly (LooseCell | null)[])[];
  readonly area: Area;
  /** Which rows they came from: those a filter kept out of sight are not among them. */
  readonly rows: readonly number[];
  /** The workbook and the table, and how often the rows and columns of that had moved. */
  readonly from: string;
  readonly tab: string;
  readonly shape: number;
  readonly cut: boolean;
}
let held: Held | null = null;
export const isCutting = (id: string): Held | null => (held?.cut && held.from === id ? held : null);
export const forgetCut = (): void => {
  if (held?.cut) held = null;
};

const html = (text: string): string =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('\n', '<br>');

export function copyCells(
  id: string,
  calc: SheetCalc,
  at: number,
  area: Area,
  hidden: ReadonlySet<number>,
  cut: boolean,
): { readonly text: string; readonly html: string } {
  const { book } = calc;
  const tab = book.tabs[at]!;
  const style = sheetStyle(book.style);
  // What a filter keeps out of sight is not meant either.
  const rows = Array.from({ length: area.r2 - area.r1 + 1 }, (_, y) => area.r1 + y).filter(
    (r) => !hidden.has(r) || area.r1 === area.r2,
  );
  const columns = Array.from({ length: area.c2 - area.c1 + 1 }, (_, x) => area.c1 + x);
  const text = rows
    .map((r) =>
      columns
        .map((c) => {
          const { text: shown } = calc.shown(at, r, c);
          return /[\t\n"]/.test(shown) ? `"${shown.replaceAll('"', '""')}"` : shown;
        })
        .join('\t'),
    )
    .join('\n');
  const lines = rows.map((r) => {
    const cells = columns.map((c) => {
      const look = lookOf(book, tab.cells[r]?.[c]);
      const css = [
        look.bold ? 'font-weight:bold' : '',
        look.color ? `color:${sheetColor(look.color, style)}` : '',
        look.fill ? `background:${sheetColor(look.fill, style)}` : '',
        `text-align:${look.align ?? (typeof calc.value(at, r, c) === 'number' ? 'right' : 'left')}`,
      ];
      return `<td style="border:1px solid ${style.line};padding:2px 6px;${css.filter(Boolean).join(';')}">${html(calc.shown(at, r, c).text)}</td>`;
    });
    return `<tr>${cells.join('')}</tr>`;
  });
  held = {
    ...{ text, area, rows, from: id, tab: tab.id, shape: tab.shape, cut },
    cells: rows.map((r) => columns.map((c) => looseCell(book, tab.cells[r]?.[c]))),
  };
  return { text, html: `<table style="border-collapse:collapse">${lines.join('')}</table>` };
}

/** Rows and columns out of plain text, as Excel and WPS hand them over. */
export function readRows(text: string): string[][] {
  const rows: string[][] = [[]];
  let [field, quoted] = ['', false];
  const plain = text.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  for (let at = 0; at < plain.length; at += 1) {
    const letter = plain[at]!;
    if (quoted) {
      if (letter !== '"') field += letter;
      else if (plain[at + 1] === '"') {
        field += '"';
        at += 1;
      } else quoted = false;
    } else if (letter === '"' && field === '' && /"(?=\t|\n|$)/.test(plain.slice(at + 1)))
      quoted = true;
    else if (letter === '\t' || letter === '\n') {
      rows.at(-1)!.push(field);
      field = '';
      if (letter === '\n') rows.push([]);
    } else field += letter;
  }
  rows.at(-1)!.push(field);
  return rows;
}

export interface Pasted {
  readonly changes: readonly SheetChange[];
  /** What is selected afterwards. */
  readonly area: Area;
}

/** Cells that were cut are only taken along while they still stand where they were cut. */
const isStillThere = ({ from, tab, shape }: Held, id: string, book: SheetBook): boolean =>
  from === id && book.tabs.some((one) => one.id === tab && one.shape === shape);

/**
 * What pasting does at a place. A single value fills all that is selected. Rows a filter keeps out of
 * sight are passed over: nobody would see that they were written to.
 */
export function pasteCells(
  id: string,
  book: SheetBook,
  { id: tab, merges }: SheetTab,
  target: Area,
  text: string,
  unseen: ReadonlySet<number> = new Set(),
): Pasted | null {
  if (text === '') return null;
  const own = held && held.text.replaceAll('\r', '') === text.replaceAll('\r', '') ? held : null;
  const isCut = own?.cut === true && isStillThere(own, id, book);
  const rows = own ? own.cells : readRows(text);
  const [height, width] = [rows.length, Math.max(...rows.map((row) => row.length))];
  const at = cellName(target.r1, target.c1);
  const joined = (merges ?? []).map((merge) => parseArea(merge)!);
  if (own && isCut && own.tab === tab && own.rows.length === rowsOf(own.area)) {
    held = null;
    const area = { ...target, r2: target.r1 + height - 1, c2: target.c1 + width - 1 };
    return { changes: [{ op: 'move', tab, from: areaName(own.area), to: at }], area };
  }
  const isSeen = (r: number): boolean => !unseen.has(r);
  const chosen = Array.from({ length: rowsOf(target) }, (_, y) => target.r1 + y);
  // Joined cells are one place, however many they were.
  const isOne = joined.some((one) => holds(one, target));
  const [tall, wide] = isOne ? [1, 1] : [chosen.filter(isSeen).length, columnsOf(target)];
  // A selection that is a whole number of times as large is filled with copies.
  const fits = tall > 0 && tall % height === 0 && wide % width === 0 && !isCut;
  const [down, across] = fits ? [tall, wide] : [height, width];
  const places: number[] = [];
  for (let r = target.r1; places.length < down; r += 1) if (isSeen(r)) places.push(r);
  const [r1, r2] = [target.r1, places.at(-1)!];
  const area = { r1, c1: target.c1, r2, c2: target.c1 + across - 1 };
  const isBehind = (r: number, c: number): boolean =>
    joined.some((one) => isInside(one, r, c) && (one.r1 !== r || one.c1 !== c));
  // What stands in the rows in between is left out again below.
  const grid = <T>(cell: (y: number, x: number, r: number, c: number) => T): (T | null)[][] => {
    const lines = Array.from({ length: r2 - r1 + 1 }, (): (T | null)[] => []);
    places.forEach((r, n) => {
      lines[r - r1] = Array.from({ length: across }, (_, x) =>
        isBehind(r, target.c1 + x) ? null : cell(n % height, x % width, r, target.c1 + x),
      );
    });
    return lines;
  };
  if (!own) {
    const typed = rows as readonly (readonly string[])[];
    const cells = grid((y, x): SheetTyped => typed[y]![x] ?? '');
    return { changes: exceptRows([{ op: 'write', tab, at, rows: cells }], unseen), area };
  }
  const cells = grid((y, x, r, c): LooseCell | null => {
    const cell = own.from === id ? own.cells[y]![x] : withoutList(own.cells[y]![x]);
    if (cell?.f === undefined) return cell ?? null;
    return { ...cell, f: copiedFormula(cell.f, r - own.rows[y]!, c - own.area.c1 - x) };
  });
  const changes = exceptRows([{ op: 'put', tab, at, cells }], unseen);
  if (!isCut) return { changes, area };
  held = null;
  const left = new Set<number>();
  for (let r = own.area.r1; r <= own.area.r2; r += 1) if (!own.rows.includes(r)) left.add(r);
  const clear = { op: 'clear', tab: own.tab, range: areaName(own.area), what: 'all' } as const;
  // Cleared first: they may be put down over where they came from.
  return { changes: [...exceptRows([clear], left), ...changes], area };
}

/** The options of a cell stay behind in the workbook they belong to. */
const withoutList = (cell: LooseCell | null | undefined): LooseCell | null =>
  cell?.look?.list ? { ...cell, look: { ...cell.look, list: undefined } } : (cell ?? null);
