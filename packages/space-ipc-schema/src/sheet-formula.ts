// Formulas: read into a tree to be worked out, and rewritten when rows come and go. They are kept as
// Excel writes them, without the sign in front.

import {
  columnIndex,
  columnName,
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  shiftSpan,
  type Area,
  type Shift,
} from './sheet-refs.js';

export class SheetFormulaError extends Error {}

/** One corner of a reference. Without a row it is a whole column, and the other way round. */
export interface RefCorner {
  readonly r: number | null;
  readonly c: number | null;
  readonly fixedRow: boolean;
  readonly fixedColumn: boolean;
}
export interface FormulaRef {
  /** The name of another table of the workbook. */
  readonly tab?: string;
  readonly from: RefCorner;
  readonly to?: RefCorner;
}

export type FormulaToken =
  | {
      readonly kind: 'number' | 'string' | 'name' | 'sign' | 'space' | 'error';
      readonly text: string;
    }
  | { readonly kind: 'ref'; readonly text: string; readonly ref: FormulaRef };

const TAB = "(?:(?:'((?:[^']|'')+)'|([\\p{L}_][\\p{L}\\p{N}_.]*))!)?";
const CORNER = '\\$?[A-Za-z]{1,3}\\$?[1-9]\\d{0,6}';
const REF = new RegExp(
  `^${TAB}(${CORNER}(?::${CORNER})?|\\$?[A-Za-z]{1,3}:\\$?[A-Za-z]{1,3}|\\$?[1-9]\\d{0,6}:\\$?[1-9]\\d{0,6})(?![\\p{L}\\p{N}_(.!])`,
  'u',
);
const NUMBER = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/;
const STRING = /^"(?:[^"]|"")*"/;
const NAME = /^[\p{L}_][\p{L}\p{N}_.]*/u;
const ERROR = /^#(?:REF!|DIV\/0!|N\/A|NAME\?|NULL!|NUM!|VALUE!)/;
const SIGN = /^(?:<=|>=|<>|[-+*/^&=<>%(),;{}:])/;
const SPACE = /^\s+/;

function cornerOf(text: string): RefCorner {
  const [, fixedColumn, column, fixedRow, row] = /^(\$?)([A-Za-z]*)(\$?)(\d*)$/.exec(text)!;
  return {
    r: row ? Number(row) - 1 : null,
    c: column ? columnIndex(column) : null,
    // "$3" alone has its sign in the first place.
    fixedRow: fixedRow === '$' || (!column && fixedColumn === '$'),
    fixedColumn: Boolean(column) && fixedColumn === '$',
  };
}

export function formulaTokens(formula: string): FormulaToken[] {
  const tokens: FormulaToken[] = [];
  let rest = formula;
  while (rest !== '') {
    const ref = REF.exec(rest);
    if (ref) {
      const [text, quoted, plain, place] = ref;
      const [from, to] = place!.split(':');
      const tab = quoted?.replaceAll("''", "'") ?? plain;
      tokens.push({
        ...{ kind: 'ref', text },
        ref: {
          ...(tab === undefined ? {} : { tab }),
          from: cornerOf(from!),
          ...(to === undefined ? {} : { to: cornerOf(to) }),
        },
      });
      rest = rest.slice(text.length);
      continue;
    }
    const [kind, text] = (
      [
        ['space', SPACE],
        ['number', NUMBER],
        ['string', STRING],
        ['error', ERROR],
        ['name', NAME],
        ['sign', SIGN],
      ] as const
    ).reduce<readonly [Exclude<FormulaToken['kind'], 'ref'>, string]>(
      (found, [name, pattern]) => (found[1] ? found : [name, pattern.exec(rest)?.[0] ?? '']),
      ['sign', ''],
    );
    if (!text) throw new SheetFormulaError(`"${rest.slice(0, 12)}" is not part of a formula`);
    tokens.push({ kind, text });
    rest = rest.slice(text.length);
  }
  return tokens;
}

const PLAIN_TAB = /^[\p{L}_][\p{L}\p{N}_.]*$/u;
/** The name of a table as it stands in a formula. */
export const tabRef = (name: string): string =>
  PLAIN_TAB.test(name) && !/^[A-Za-z]{1,3}\d*$/.test(name)
    ? name
    : `'${name.replaceAll("'", "''")}'`;

const cornerText = ({ r, c, fixedRow, fixedColumn }: RefCorner): string =>
  `${c === null ? '' : `${fixedColumn ? '$' : ''}${columnName(c)}`}${
    r === null ? '' : `${fixedRow ? '$' : ''}${r + 1}`
  }`;
export const refText = ({ tab, from, to }: FormulaRef): string =>
  `${tab === undefined ? '' : `${tabRef(tab)}!`}${cornerText(from)}${to ? `:${cornerText(to)}` : ''}`;

/** The cells a reference covers, its corners in order. */
export function refArea({ from, to = from }: FormulaRef): Area {
  const [r1, r2] = [from.r ?? 0, to.r ?? MAX_SHEET_ROWS - 1];
  const [c1, c2] = [from.c ?? 0, to.c ?? MAX_SHEET_COLUMNS - 1];
  return {
    ...{ r1: Math.min(r1, r2), r2: Math.max(r1, r2) },
    ...{ c1: Math.min(c1, c2), c2: Math.max(c1, c2) },
  };
}

/** Rewrites every reference and leaves all else as it was typed; null in place of one is a lost one. */
export function mapRefs(formula: string, change: (ref: FormulaRef) => FormulaRef | null): string {
  let tokens: FormulaToken[];
  try {
    tokens = formulaTokens(formula);
  } catch (error) {
    if (error instanceof SheetFormulaError) return formula;
    throw error;
  }
  return tokens
    .map((token) => {
      if (token.kind !== 'ref') return token.text;
      const next = change(token.ref);
      return next === token.ref ? token.text : next ? refText(next) : '#REF!';
    })
    .join('');
}

const movedCorner = (corner: RefCorner, rows: number, columns: number): RefCorner => ({
  ...corner,
  r: corner.r === null || corner.fixedRow ? corner.r : corner.r + rows,
  c: corner.c === null || corner.fixedColumn ? corner.c : corner.c + columns,
});
const isOnSheet = ({ r, c }: RefCorner): boolean =>
  (r === null || (r >= 0 && r < MAX_SHEET_ROWS)) &&
  (c === null || (c >= 0 && c < MAX_SHEET_COLUMNS));

/** A formula copied to another cell: what is not held by a $ goes along. */
export function copiedFormula(formula: string, rows: number, columns: number): string {
  if (rows === 0 && columns === 0) return formula;
  return mapRefs(formula, ({ to, ...ref }) => {
    const from = movedCorner(ref.from, rows, columns);
    const end = to && movedCorner(to, rows, columns);
    if (!isOnSheet(from) || (end && !isOnSheet(end))) return null;
    return { ...ref, from, ...(end ? { to: end } : {}) };
  });
}

/** Puts new corners in, keeping the signs that hold them. */
function withArea(ref: FormulaRef, area: Area): FormulaRef {
  const { from, to } = ref;
  const [first, last] = [
    { ...from, r: from.r === null ? null : area.r1, c: from.c === null ? null : area.c1 },
    to && { ...to, r: to.r === null ? null : area.r2, c: to.c === null ? null : area.c2 },
  ];
  return { ...ref, from: first, ...(last ? { to: last } : {}) };
}

/** A formula after rows or columns came or went in the table `tab`; `own` is the one it stands in. */
export function shiftedFormula(formula: string, own: string, tab: string, shift: Shift): string {
  return mapRefs(formula, (ref) => {
    if ((ref.tab ?? own).toLowerCase() !== tab.toLowerCase()) return ref;
    const area = refArea(ref);
    const row = shift.axis === 'row';
    if ((row ? ref.from.r : ref.from.c) === null) return ref;
    const span = row
      ? shiftSpan(area.r1, area.r2, shift, MAX_SHEET_ROWS)
      : shiftSpan(area.c1, area.c2, shift, MAX_SHEET_COLUMNS);
    if (!span) return null;
    return withArea(
      ref,
      row ? { ...area, r1: span[0], r2: span[1] } : { ...area, c1: span[0], c2: span[1] },
    );
  });
}

/** A formula after some cells were moved elsewhere on the same table. */
export function followedFormula(
  formula: string,
  own: string,
  tab: string,
  moved: Area,
  rows: number,
  columns: number,
): string {
  return mapRefs(formula, (ref) => {
    if ((ref.tab ?? own).toLowerCase() !== tab.toLowerCase()) return ref;
    const area = refArea(ref);
    const inside =
      area.r1 >= moved.r1 && area.r2 <= moved.r2 && area.c1 >= moved.c1 && area.c2 <= moved.c2;
    if (!inside) return ref;
    return withArea(ref, {
      ...{ r1: area.r1 + rows, r2: area.r2 + rows },
      ...{ c1: area.c1 + columns, c2: area.c2 + columns },
    });
  });
}

export const renamedFormula = (formula: string, before: string, after: string): string =>
  mapRefs(formula, (ref) =>
    ref.tab?.toLowerCase() === before.toLowerCase() ? { ...ref, tab: after } : ref,
  );

/** A formula typed with a Chinese keyboard: its signs are the full-width ones. */
export function plainFormula(typed: string): string {
  const signs: Readonly<Record<string, string>> = {
    ...{ '，': ',', '（': '(', '）': ')', '：': ':', '；': ',', '＝': '=', '＋': '+', '－': '-' },
    ...{ '×': '*', '＊': '*', '÷': '/', '／': '/', '＜': '<', '＞': '>', '％': '%', '！': '!' },
    ...{ '“': '"', '”': '"', '＆': '&', '≥': '>=', '≤': '<=', '≠': '<>', '\u3000': ' ' },
  };
  let quoted = false;
  return [...typed]
    .map((letter) => {
      if (letter === '"' || letter === '“' || letter === '”') {
        quoted = !quoted;
        return '"';
      }
      return quoted ? letter : (signs[letter] ?? letter);
    })
    .join('');
}

// ---- the tree

export type FormulaNode =
  | { readonly t: 'value'; readonly value: string | number | boolean }
  | { readonly t: 'error'; readonly code: string }
  | { readonly t: 'ref'; readonly ref: FormulaRef }
  | { readonly t: 'call'; readonly name: string; readonly args: readonly FormulaNode[] }
  | {
      readonly t: 'pair';
      readonly sign: string;
      readonly a: FormulaNode;
      readonly b: FormulaNode;
    }
  | { readonly t: 'minus' | 'percent'; readonly a: FormulaNode }
  | { readonly t: 'list'; readonly rows: readonly (readonly FormulaNode[])[] }
  /** Nothing between two commas. */
  | { readonly t: 'none' };

const BINDS: Readonly<Record<string, number>> = {
  ...{ '=': 1, '<>': 1, '<': 1, '>': 1, '<=': 1, '>=': 1 },
  ...{ '&': 2, '+': 3, '-': 3, '*': 4, '/': 4, '^': 5 },
};
const MAX_DEEP = 100;

/** Reads a formula; throws in words when it cannot be read. */
export function parseFormula(formula: string): FormulaNode {
  const tokens = formulaTokens(formula).filter((token) => token.kind !== 'space');
  let [at, deep] = [0, 0];
  const sign = (text: string): boolean =>
    tokens[at]?.kind === 'sign' && tokens[at]!.text === text && ((at += 1), true);
  const must = (text: string): void => {
    if (!sign(text)) throw new SheetFormulaError(`a "${text}" is missing`);
  };

  const list = (): FormulaNode => {
    const rows: FormulaNode[][] = [[]];
    do {
      rows.at(-1)!.push(expression(0));
      if (sign(';')) {
        rows.push([]);
        continue;
      }
      if (!sign(',')) break;
    } while (at < tokens.length);
    must('}');
    return { t: 'list', rows };
  };
  const args = (): FormulaNode[] => {
    const given: FormulaNode[] = [];
    if (sign(')')) return given;
    for (;;) {
      const next = tokens[at];
      const none = next?.kind === 'sign' && (next.text === ',' || next.text === ')');
      given.push(none ? { t: 'none' } : expression(0));
      if (sign(')')) return given;
      must(',');
    }
  };
  const atom = (): FormulaNode => {
    const token = tokens[at];
    if (!token) throw new SheetFormulaError('the formula is not finished');
    at += 1;
    switch (token.kind) {
      case 'number':
        return { t: 'value', value: Number(token.text) };
      case 'string':
        return { t: 'value', value: token.text.slice(1, -1).replaceAll('""', '"') };
      case 'error':
        return { t: 'error', code: token.text };
      case 'ref':
        return { t: 'ref', ref: token.ref };
      case 'name': {
        const name = token.text.toUpperCase().replace(/^_XLFN\./, '');
        if (sign('(')) return { t: 'call', name, args: args() };
        if (name === 'TRUE' || name === 'FALSE') return { t: 'value', value: name === 'TRUE' };
        throw new SheetFormulaError(`"${token.text}" is not known here`);
      }
      default:
        if (token.text === '(') {
          const inner = expression(0);
          must(')');
          return inner;
        }
        if (token.text === '{') return list();
        if (token.text === '-') return { t: 'minus', a: expression(6) };
        if (token.text === '+') return expression(6);
        throw new SheetFormulaError(`"${token.text}" cannot stand there`);
    }
  };
  const expression = (least: number): FormulaNode => {
    deep += 1;
    if (deep > MAX_DEEP) throw new SheetFormulaError('the formula goes too deep');
    let left = atom();
    for (;;) {
      if (sign('%')) {
        left = { t: 'percent', a: left };
        continue;
      }
      const token = tokens[at];
      const binds = token?.kind === 'sign' ? BINDS[token.text] : undefined;
      if (binds === undefined || binds <= least) break;
      at += 1;
      left = { t: 'pair', sign: token!.text, a: left, b: expression(binds) };
    }
    deep -= 1;
    return left;
  };
  const tree = expression(0);
  if (at < tokens.length) throw new SheetFormulaError(`"${tokens[at]!.text}" cannot stand there`);
  return tree;
}
