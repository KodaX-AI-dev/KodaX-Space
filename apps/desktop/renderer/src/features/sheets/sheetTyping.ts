// What is being typed into a cell: which words of a formula are cells, which function is being
// looked for, and where a cell someone points at would go.

import {
  areaName,
  cellName,
  copiedFormula,
  formulaTokens,
  isDateFormat,
  plainFormula,
  refArea,
  refText,
  SHEET_FORMATS,
  SheetFormulaError,
  tabRef,
  typedValue,
  type Area,
  type CellAt,
  type FormulaToken,
  type SheetCalc,
} from '@kodax-space/space-ipc-schema';

export interface SheetTypingState {
  readonly tab: string;
  /** How often the rows and columns of that table had moved when this was begun. */
  readonly shape: number;
  readonly at: CellAt;
  readonly text: string;
  /** After F2 or a double click the arrows move within the text; otherwise they leave the cell. */
  readonly mode: 'enter' | 'edit';
  /** The part of the text that a cell pointed at has put there, and may still replace. */
  readonly pointed: { readonly start: number; readonly end: number; readonly from: CellAt } | null;
}

export const isFormula = (text: string): boolean => /^\s*[=＝]/.test(text);

const COLORS = ['#7a4fd0', '#1f8f63', '#c2542d', '#2577b5', '#b43a86', '#8a6d1d'] as const;

export interface TypedPart {
  readonly text: string;
  readonly color?: string;
}
export interface UsedCells {
  readonly area: Area;
  readonly color: string;
  /** The name of the table; undefined is the one the formula stands in. */
  readonly tab?: string;
}

/** As much of a formula as can be read while it is still being written. */
function readable(formula: string): {
  readonly tokens: readonly FormulaToken[];
  readonly rest: string;
} {
  for (let end = formula.length; end >= 0; end -= 1) {
    try {
      return { tokens: formulaTokens(formula.slice(0, end)), rest: formula.slice(end) };
    } catch {
      // Not whole up to here; one letter less may be.
    }
  }
  return { tokens: [], rest: formula };
}

/** A formula in pieces, the cells in it each in a color of their own. */
export function coloredFormula(text: string): {
  readonly parts: readonly TypedPart[];
  readonly used: readonly UsedCells[];
} {
  if (!isFormula(text)) return { parts: [{ text }], used: [] };
  const start = text.search(/[=＝]/) + 1;
  const { tokens, rest } = readable(plainFormula(text.slice(start)));
  const colors = new Map<string, string>();
  const used: UsedCells[] = [];
  let at = start;
  const parts: TypedPart[] = [{ text: text.slice(0, start) }];
  for (const token of tokens) {
    // The words as they were typed, which may have been full-width signs.
    const typed = text.slice(at, at + token.text.length);
    at += token.text.length;
    if (token.kind !== 'ref') {
      parts.push({ text: typed });
      continue;
    }
    const key = refText(token.ref).replaceAll('$', '').toLowerCase();
    const color = colors.get(key) ?? COLORS[colors.size % COLORS.length]!;
    if (!colors.has(key)) {
      colors.set(key, color);
      const { tab } = token.ref;
      used.push({ area: refArea(token.ref), color, ...(tab === undefined ? {} : { tab }) });
    }
    parts.push({ text: typed, color });
  }
  if (rest) parts.push({ text: text.slice(at) });
  return { parts, used };
}

/** Whether a cell could stand at this place of the text, so that a press on one puts it there. */
export function canPoint(text: string, caret: number): boolean {
  if (!isFormula(text)) return false;
  const before = plainFormula(text.slice(0, caret)).trimEnd();
  if ((before.match(/"/g)?.length ?? 0) % 2 === 1) return false;
  return /[-+*/^&=<>(,:;{]$/.test(before);
}

export function pointAt(
  typing: SheetTypingState,
  caret: number,
  area: Area,
  /** The table the cells are in, when it is another one. */
  tabName: string | null,
  from: CellAt,
): { readonly typing: SheetTypingState; readonly caret: number } {
  const { pointed, text } = typing;
  const [start, end] = pointed ? [pointed.start, pointed.end] : [caret, caret];
  const name = `${tabName === null ? '' : `${tabRef(tabName)}!`}${areaName(area)}`;
  const next = `${text.slice(0, start)}${name}${text.slice(end)}`;
  return {
    typing: { ...typing, text: next, pointed: { start, end: start + name.length, from } },
    caret: start + name.length,
  };
}

/** The word before the caret that may become the name of a function. */
export function functionBeing(
  text: string,
  caret: number,
): { readonly word: string; readonly start: number } | null {
  if (!isFormula(text)) return null;
  const before = text.slice(0, caret);
  if ((before.match(/["“”]/g)?.length ?? 0) % 2 === 1) return null;
  const word = /[-+*/^&=＝<>(（,，;\s]([\p{L}][\p{L}\p{N}.]*)$/u.exec(before)?.[1];
  // "=A1" is a cell and not the beginning of a function.
  if (!word || /^[A-Za-z]{1,3}\d+$/.test(word)) return null;
  return { word, start: caret - word.length };
}

/** The function the caret stands in, and which of its parts is being written. */
export function functionAround(
  text: string,
  caret: number,
): { readonly name: string; readonly part: number } | null {
  if (!isFormula(text)) return null;
  const before = plainFormula(text.slice(0, caret));
  let [deep, part, quoted] = [0, 0, false];
  for (let at = before.length - 1; at >= 0; at -= 1) {
    const letter = before[at]!;
    if (letter === '"') quoted = !quoted;
    if (quoted) continue;
    if (letter === ')') deep += 1;
    else if (letter === '(') {
      if (deep > 0) deep -= 1;
      else {
        const name = /([A-Za-z][A-Za-z0-9.]*)$/.exec(before.slice(0, at))?.[1];
        return name ? { name: name.toUpperCase(), part } : null;
      }
    } else if (letter === ',' && deep === 0) part += 1;
  }
  return null;
}

/** The reference at the caret held in place in another way: A1, $A$1, A$1, $A1 and back again. */
export function heldNext(
  text: string,
  caret: number,
): { readonly text: string; readonly caret: number } | null {
  const start = text.search(/[=＝]/) + 1;
  let at = start;
  for (const token of readable(plainFormula(text.slice(start))).tokens) {
    const end = at + token.text.length;
    if (token.kind === 'ref' && caret >= at && caret <= end) {
      const { from } = token.ref;
      const next = from.fixedColumn
        ? from.fixedRow
          ? { fixedColumn: false, fixedRow: true }
          : { fixedColumn: false, fixedRow: false }
        : from.fixedRow
          ? { fixedColumn: true, fixedRow: false }
          : { fixedColumn: true, fixedRow: true };
      const { to } = token.ref;
      const held = refText({
        ...token.ref,
        ...{ from: { ...from, ...next } },
        ...(to ? { to: { ...to, ...next } } : {}),
      });
      return { text: `${text.slice(0, at)}${held}${text.slice(end)}`, caret: at + held.length };
    }
    at = end;
  }
  return null;
}

/** The formula as it reads some rows and columns further on. One that cannot be read stays. */
export function formulaFor(text: string, rows: number, columns: number): string {
  if (!isFormula(text) || (rows === 0 && columns === 0)) return text;
  try {
    return `=${copiedFormula(plainFormula(text.trim()).slice(1), rows, columns)}`;
  } catch (error) {
    if (error instanceof SheetFormulaError) return text;
    throw error;
  }
}

/** Puts in the brackets that are still missing at the end. */
export function closedFormula(text: string): string {
  if (!isFormula(text)) return text;
  const plain = plainFormula(text).trimEnd();
  const bare = plain.replace(/"[^"]*"/g, '');
  const open = (bare.match(/\(/g)?.length ?? 0) - (bare.match(/\)/g)?.length ?? 0);
  return open > 0 ? `${plain}${')'.repeat(open)}` : plain;
}

/** What stands in a cell, as someone would have typed it. */
export function editText(calc: SheetCalc, at: number, r: number, c: number): string {
  const cell = calc.book.tabs[at]!.cells[r]?.[c];
  if (cell?.f !== undefined) return `=${cell.f}`;
  const value = cell?.v;
  if (value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  const format = calc.formatAt(at, r, c);
  if (typeof value === 'number') {
    if (isDateFormat(format)) {
      const shown = calc.shown(at, r, c).text;
      if (typedValue(shown).value === value) return shown;
      const date = new Date(
        Date.UTC(1899, 11, 30) + Math.round(value * 86_400) * 1000,
      ).toISOString();
      return Number.isInteger(value)
        ? date.slice(0, 10)
        : `${date.slice(0, 10)} ${date.slice(11, 16)}`;
    }
    if (format?.includes('%')) return `${Number((value * 100).toPrecision(12))}%`;
    return String(value);
  }
  // Words that would be read as something else keep the sign that says they are words.
  const isRead = typedValue(value).value !== value || /^[=＝']/.test(value);
  return isRead && format !== SHEET_FORMATS.text ? `'${value}` : value;
}

export const placeName = (at: CellAt): string => cellName(at.r, at.c);
