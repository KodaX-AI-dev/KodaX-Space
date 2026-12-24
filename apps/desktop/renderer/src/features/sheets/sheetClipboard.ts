// Copying and pasting: between the cells here with formulas and looks, and to and from Excel, WPS,
// Word and mail as an ordinary table.

import {
  cellName,
  copiedFormula,
  lookOf,
  sheetColor,
  sheetStyle,
  type Area,
  type LooseCell,
  type SheetCalc,
  type SheetChange,
  type SheetTyped,
} from '@kodax-space/space-ipc-schema';
import { looseCell } from './sheetDrafts.js';

interface Held {
  /** What was given to the clipboard; when it still says this, the cells below are meant. */
  readonly text: string;
  readonly cells: readonly (readonly (LooseCell | null)[])[];
  readonly area: Area;
  readonly tab: string;
  readonly cut: boolean;
}
let held: Held | null = null;
export const isCutting = (): Held | null => (held?.cut ? held : null);
export const forgetCut = (): void => {
  if (held?.cut) held = null;
};

const html = (text: string): string =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('\n', '<br>');

export function copyCells(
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
    ...{ text, area, tab: tab.id, cut },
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

/** What pasting does at a place. A single value fills all that is selected. */
export function pasteCells(tab: string, target: Area, text: string): Pasted | null {
  if (text === '') return null;
  const own = held && held.text.replaceAll('\r', '') === text.replaceAll('\r', '') ? held : null;
  const rows = own ? own.cells : readRows(text);
  const [height, width] = [rows.length, Math.max(...rows.map((row) => row.length))];
  const [tall, wide] = [target.r2 - target.r1 + 1, target.c2 - target.c1 + 1];
  // A selection that is a whole number of times as large is filled with copies.
  const fits = tall % height === 0 && wide % width === 0 && !own?.cut;
  const [down, across] = fits ? [tall, wide] : [height, width];
  const area = {
    ...{ r1: target.r1, c1: target.c1 },
    ...{ r2: target.r1 + down - 1, c2: target.c1 + across - 1 },
  };
  const at = cellName(target.r1, target.c1);
  if (own?.cut && own.tab === tab) {
    held = null;
    const from = `${cellName(own.area.r1, own.area.c1)}:${cellName(own.area.r2, own.area.c2)}`;
    return { changes: [{ op: 'move', tab, from, to: at }], area };
  }
  const grid = <T>(cell: (y: number, x: number, r: number, c: number) => T): T[][] =>
    Array.from({ length: down }, (_, r) =>
      Array.from({ length: across }, (__, c) => cell(r % height, c % width, r, c)),
    );
  if (!own) {
    const typed = rows as readonly (readonly string[])[];
    const cells = grid((y, x): SheetTyped => typed[y]![x] ?? '');
    return { changes: [{ op: 'write', tab, at, rows: cells }], area };
  }
  const cells = grid((y, x, r, c): LooseCell | null => {
    const cell = own.cells[y]![x] ?? null;
    if (cell?.f === undefined) return cell;
    const [rows2, columns] = [target.r1 + r - own.area.r1 - y, target.c1 + c - own.area.c1 - x];
    return { ...cell, f: copiedFormula(cell.f, rows2, columns) };
  });
  const changes: SheetChange[] = [{ op: 'put', tab, at, cells }];
  if (own.cut) {
    const from = `${cellName(own.area.r1, own.area.c1)}:${cellName(own.area.r2, own.area.c2)}`;
    changes.push({ op: 'clear', tab: own.tab, range: from, what: 'all' });
    held = null;
  }
  return { changes, area };
}
