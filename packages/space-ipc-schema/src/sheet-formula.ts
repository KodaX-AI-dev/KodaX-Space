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
/** As far as Excel goes; a formula may speak of rows below the last one there is here. */
const isOnSheet = ({ r, c }: RefCorner): boolean =>
  (r === null || (r >= 0 && r < 1_048_576)) && (c === null || (c >= 0 && c < 16_384));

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
  // Words stand between "", the name of a table between ''.
  let within = '';
  return [...typed]
    .map((letter) => {
      const mark = /["“”]/.test(letter) ? '"' : letter === "'" ? "'" : '';
      if (mark && (within === '' || within === mark)) {
        within = within ? '' : mark;
        return mark;
      }
      return within ? letter : (signs[letter] ?? letter);
    })
    .join('');
}

// ---- the tree

export type FormulaNode =
  | { readonly t: 'value'; readonly value: string | number | boolean | null }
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

type Places = (at: number) => boolean;
interface Taken {
  readonly least: number;
  readonly most: number;
  /** Which of its values may be many, by their place; any other one is taken by itself. */
  readonly many: Places;
  /** Whether the ones behind the least come two by two. */
  readonly pairs?: boolean;
}
const ANY = 255;
const none: Places = () => false;
const all: Places = () => true;
const only =
  (...places: readonly number[]): Places =>
  (at) =>
    places.includes(at);
const TAKEN: ReadonlyMap<string, Taken> = new Map(
  (
    [
      ['SUM PRODUCT SUMSQ SUMPRODUCT AVERAGE COUNT COUNTA MAX MIN MEDIAN MODE', 1, ANY, all],
      ['STDEV STDEV.S STDEVP STDEV.P VAR VAR.S VARP VAR.P AND OR XOR CONCAT', 1, ANY, all],
      ['SUBTOTAL NPV', 2, ANY, all],
      ['COUNTBLANK ROWS COLUMNS', 1, 1, all],
      ['ROW COLUMN', 0, 1, all],
      ['CORREL', 2, 2, all],
      ['IRR', 1, 2, only(0)],
      ['COUNTIF LARGE SMALL PERCENTILE PERCENTILE.INC QUARTILE QUARTILE.INC', 2, 2, only(0)],
      ['SUMIF AVERAGEIF', 2, 3, only(0, 2)],
      ['SUMIFS AVERAGEIFS MAXIFS MINIFS', 3, ANY, (at) => at === 0 || at % 2 === 1, true],
      ['COUNTIFS', 2, ANY, (at) => at % 2 === 0, true],
      ['RANK RANK.EQ RANK.AVG MATCH', 2, 3, only(1)],
      ['VLOOKUP HLOOKUP', 3, 4, only(1)],
      ['XLOOKUP', 3, 6, only(1, 2)],
      ['LOOKUP', 2, 3, only(1, 2)],
      ['INDEX', 2, 3, only(0)],
      ['TEXTJOIN', 3, ANY, (at) => at > 1],
      ['NETWORKDAYS WORKDAY', 2, 3, only(2)],
      ['PI RAND TRUE FALSE NA TODAY NOW', 0, 0, none],
      ['ABS SIGN INT SQRT EXP LN LOG10 ISEVEN ISODD NOT N T LEN LOWER UPPER PROPER', 1, 1, none],
      ['TRIM CLEAN VALUE CHAR CODE DATEVALUE YEAR MONTH DAY HOUR MINUTE SECOND', 1, 1, none],
      ['ISBLANK ISNUMBER ISTEXT ISLOGICAL ISERROR ISERR ISNA', 1, 1, none],
      ['LOG TRUNC LEFT RIGHT WEEKDAY WEEKNUM', 1, 2, none],
      ['POWER ROUND ROUNDUP ROUNDDOWN MROUND CEILING FLOOR MOD QUOTIENT RANDBETWEEN', 2, 2, none],
      ['IFERROR IFNA EXACT REPT TEXT EDATE EOMONTH DAYS', 2, 2, none],
      ['IF FIND SEARCH', 2, 3, none],
      ['IFS', 2, ANY, none, true],
      ['SWITCH', 3, ANY, none],
      ['CHOOSE', 2, ANY, none],
      ['CONCATENATE', 1, ANY, none],
      ['MID DATE TIME DATEDIF', 3, 3, none],
      ['SUBSTITUTE', 3, 4, none],
      ['REPLACE', 4, 4, none],
      ['PMT FV PV NPER', 3, 5, none],
      ['RATE', 3, 6, none],
    ] as readonly (readonly [string, number, number, Places, boolean?])[]
  ).flatMap(([names, least, most, many, pairs]) =>
    names.split(' ').map((name) => [name, { least, most, many, ...(pairs ? { pairs } : {}) }]),
  ),
);
/** What a function takes; undefined when it is not known here. */
export const takenBy = (name: string): Taken | undefined => TAKEN.get(name);

/** Excel does not open a file with a formula that has too few values in it, or too many. */
function checkCount(name: string, count: number): void {
  const taken = takenBy(name);
  if (!taken) return;
  const { least, most, pairs } = taken;
  if (count >= least && count <= most && !(pairs && (count - least) % 2)) return;
  const wanted = pairs
    ? `${least} values, ${least + 2}, ${least + 4} and so on`
    : `${least === most ? least : most === ANY ? `at least ${least}` : `${least} to ${most}`} values`;
  throw new SheetFormulaError(`${name} takes ${wanted}, not ${count}`);
}

/** Whether a part of a formula comes to many values where many have a place. */
export function isMany(node: FormulaNode): boolean {
  switch (node.t) {
    case 'ref':
      return node.ref.to !== undefined;
    case 'list':
      return true;
    case 'minus':
    case 'percent':
      return isMany(node.a);
    case 'pair':
      return isMany(node.a) || isMany(node.b);
    case 'call': {
      const { name, args } = node;
      if (name === 'ROW' || name === 'COLUMN') return args.some(isMany);
      // A whole row or column of it.
      const isWhole = (arg: FormulaNode): boolean =>
        arg.t === 'none' || (arg.t === 'value' && arg.value === 0);
      if (name === 'INDEX' && args.slice(1).some(isWhole)) return true;
      return args.some((arg, at) => takenBy(name)?.many(at) === false && isMany(arg));
    }
    default:
      return false;
  }
}

const partsOf = (node: FormulaNode): readonly FormulaNode[] =>
  node.t === 'call'
    ? node.args
    : node.t === 'pair'
      ? [node.a, node.b]
      : node.t === 'minus' || node.t === 'percent'
        ? [node.a]
        : [];
/** SUMPRODUCT goes through many cells by itself, but not where it has to choose. */
const choosesMany = (node: FormulaNode): boolean =>
  (node.t === 'call' &&
    /^(?:IF|IFS|IFERROR|IFNA|SWITCH|CHOOSE)$/.test(node.name) &&
    isMany(node)) ||
  partsOf(node).some(choosesMany);
/** Whether Excel has to be told that a formula works on many cells at once. */
export function needsArray(node: FormulaNode): boolean {
  if (node.t === 'call') {
    const { name, args } = node;
    const isWorked = (arg: FormulaNode): boolean =>
      isMany(arg) &&
      !['ref', 'list'].includes(arg.t) &&
      !(arg.t === 'call' && arg.name === 'INDEX');
    const asks = name === 'SUMPRODUCT' ? choosesMany : isWorked;
    if (args.some((arg, at) => takenBy(name)?.many(at) && asks(arg))) return true;
  }
  return partsOf(node).some(needsArray);
}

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

  const listed = (): FormulaNode => {
    const item = expression(0);
    const { t } = item.t === 'minus' ? item.a : item;
    if (t !== 'value' && t !== 'error')
      throw new SheetFormulaError('only numbers and words can stand between { }');
    return item;
  };
  const list = (): FormulaNode => {
    const rows: FormulaNode[][] = [[]];
    do {
      rows.at(-1)!.push(listed());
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
        if (sign('(')) {
          const given = args();
          checkCount(name, given.length);
          return { t: 'call', name, args: given };
        }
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
