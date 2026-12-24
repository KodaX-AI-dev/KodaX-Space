// Works out what the formulas of a workbook come to. Nothing is worked out before it is asked for,
// so opening a large table costs as much as what is seen of it.

import {
  errorOf,
  formatValue,
  nowSerial,
  SHEET_ERRORS,
  SHEET_FORMATS,
  SheetError,
  type SheetValue,
  type ShownValue,
} from './sheet-format.js';
import {
  parseFormula,
  refArea,
  SheetFormulaError,
  type FormulaNode,
  type FormulaRef,
} from './sheet-formula.js';
import { SHEET_FUNCTIONS } from './sheet-functions.js';
import { cellOf, lookOf, usedArea, type SheetBook, type SheetCell } from './sheets.js';
import type { Area } from './sheet-refs.js';

/** Some cells a formula points at; they are read when a function wants them. */
export class CellRange {
  constructor(
    readonly calc: SheetCalc,
    readonly tab: number,
    /** Only as far as the table is filled, or a whole column would be thousands of empty cells. */
    readonly area: Area,
    readonly asked: Area = area,
  ) {}
  grid(): SheetValue[][] {
    const { r1, c1, r2, c2 } = this.area;
    return Array.from({ length: Math.max(0, r2 - r1 + 1) }, (_, r) =>
      Array.from({ length: Math.max(0, c2 - c1 + 1) }, (__, c) =>
        this.calc.value(this.tab, r1 + r, c1 + c),
      ),
    );
  }
  get first(): SheetValue {
    return this.calc.value(this.tab, this.asked.r1, this.asked.c1);
  }
}
export type FormulaResult = SheetValue | SheetValue[][] | CellRange;

/** How deep formulas may lead into each other before a cell of its own turn is made of it. */
const MAX_DEEP = 40;
class Deeper extends Error {
  constructor(
    readonly tab: number,
    readonly r: number,
    readonly c: number,
  ) {
    super('deeper');
  }
}

const trees = new WeakMap<SheetCell, FormulaNode | SheetError>();
function treeOf(cell: SheetCell): FormulaNode | SheetError {
  const found = trees.get(cell);
  if (found) return found;
  let tree: FormulaNode | SheetError;
  try {
    tree = parseFormula(cell.f!);
  } catch (error) {
    if (!(error instanceof SheetFormulaError)) throw error;
    tree = SHEET_ERRORS.name;
  }
  trees.set(cell, tree);
  return tree;
}

const DATED = new Set(['TODAY', 'DATE', 'EDATE', 'EOMONTH', 'WORKDAY', 'DATEVALUE']);
const ALIKE = new Set([
  ...[
    'SUM',
    'SUMIF',
    'SUMIFS',
    'AVERAGE',
    'AVERAGEIF',
    'AVERAGEIFS',
    'MAX',
    'MIN',
    'MAXIFS',
    'MINIFS',
  ],
  ...[
    'MEDIAN',
    'LARGE',
    'SMALL',
    'ABS',
    'ROUND',
    'ROUNDUP',
    'ROUNDDOWN',
    'INDEX',
    'IFERROR',
    'IFNA',
  ],
  ...['SUBTOTAL', 'MOD'],
]);

export class SheetCalc {
  private readonly known: Map<number, SheetValue>[];
  private readonly busy = new Set<string>();
  private readonly tabs: ReadonlyMap<string, number>;
  private readonly used: readonly Area[];
  private deep = 0;

  constructor(
    readonly book: SheetBook,
    readonly now: number = nowSerial(),
  ) {
    this.known = book.tabs.map(() => new Map());
    this.tabs = new Map(book.tabs.map((tab, at) => [tab.name.toLowerCase(), at]));
    this.used = book.tabs.map((tab) => usedArea(tab) ?? { r1: 0, c1: 0, r2: -1, c2: -1 });
  }

  /** What a cell comes to. */
  value(tab: number, r: number, c: number): SheetValue {
    const cell = cellOf(this.book.tabs[tab]!, r, c);
    if (!cell) return null;
    if (cell.f === undefined) return cell.v ?? null;
    const key = r * 1000 + c;
    const known = this.known[tab]!;
    const found = known.get(key);
    if (found !== undefined || known.has(key)) return found!;
    if (this.deep >= MAX_DEEP) throw new Deeper(tab, r, c);
    if (this.deep > 0) return this.workOut(tab, r, c, cell);
    // A long chain, such as a running balance, is taken link by link instead of all at once.
    const waiting: [number, number, number][] = [[tab, r, c]];
    while (waiting.length > 0) {
      const [t, row, column] = waiting.at(-1)!;
      try {
        this.workOut(t, row, column, cellOf(this.book.tabs[t]!, row, column)!);
        waiting.pop();
      } catch (error) {
        if (!(error instanceof Deeper)) throw error;
        const again = waiting.some(
          ([t2, r2, c2]) => t2 === error.tab && r2 === error.r && c2 === error.c,
        );
        if (again) {
          this.known[error.tab]!.set(error.r * 1000 + error.c, SHEET_ERRORS.circle);
          continue;
        }
        waiting.push([error.tab, error.r, error.c]);
      }
    }
    return known.get(key)!;
  }

  private workOut(tab: number, r: number, c: number, cell: SheetCell): SheetValue {
    const known = this.known[tab]!;
    const key = r * 1000 + c;
    const found = known.get(key);
    if (found !== undefined) return found;
    const name = `${tab}:${key}`;
    if (this.busy.has(name)) return SHEET_ERRORS.circle;
    this.busy.add(name);
    this.deep += 1;
    try {
      const value = this.calculate(cell, tab, r, c);
      known.set(key, value);
      return value;
    } finally {
      this.deep -= 1;
      this.busy.delete(name);
    }
  }

  private calculate(cell: SheetCell, tab: number, r: number, c: number): SheetValue {
    const tree = treeOf(cell);
    if (tree instanceof SheetError) return tree;
    try {
      const value = new FormulaRun(this, tab, r, c).one(tree);
      if (typeof value === 'number' && !Number.isFinite(value)) return SHEET_ERRORS.number;
      // A formula that points at an empty cell shows a zero, as in Excel.
      return value ?? 0;
    } catch (error) {
      if (error instanceof SheetError) return error;
      throw error;
    }
  }

  /** What a formula that stands in no cell comes to, such as one in a rule. */
  read(formula: string, tab: number): SheetValue {
    this.deep = 0;
    return this.calculate({ f: formula }, tab, 0, 0);
  }

  /** The cells a reference means; null when it names a table there is not. */
  range(ref: FormulaRef, own: number): CellRange | null {
    const tab = ref.tab === undefined ? own : this.tabs.get(ref.tab.toLowerCase());
    if (tab === undefined) return null;
    const asked = refArea(ref);
    const used = this.used[tab]!;
    return new CellRange(
      this,
      tab,
      { ...asked, r2: Math.min(asked.r2, used.r2), c2: Math.min(asked.c2, used.c2) },
      asked,
    );
  }

  /** The cells a chart takes its numbers from; null when they are gone. */
  place(source: string, own: number): CellRange | null {
    try {
      const tree = parseFormula(source.replace(/^=/, ''));
      return tree.t === 'ref' ? this.range(tree.ref, own) : null;
    } catch (error) {
      if (error instanceof SheetFormulaError) return null;
      throw error;
    }
  }

  /** How the value of a cell is written: as it was told to, or like the cells it is made from. */
  formatAt(tab: number, r: number, c: number, deep = 0): string | undefined {
    const cell = cellOf(this.book.tabs[tab]!, r, c);
    const format = lookOf(this.book, cell).format;
    if (format !== undefined || cell?.f === undefined || deep > 6) return format;
    const tree = treeOf(cell);
    return tree instanceof SheetError ? undefined : this.formatOf(tree, tab, deep + 1);
  }

  private formatOf(node: FormulaNode, tab: number, deep: number): string | undefined {
    switch (node.t) {
      case 'ref': {
        const range = this.range(node.ref, tab);
        return range ? this.formatAt(range.tab, range.asked.r1, range.asked.c1, deep) : undefined;
      }
      case 'minus':
        return this.formatOf(node.a, tab, deep);
      case 'pair': {
        if (node.sign !== '+' && node.sign !== '-') return undefined;
        const [a, b] = [this.formatOf(node.a, tab, deep), this.formatOf(node.b, tab, deep)];
        // A day less another day is a number of days.
        if (node.sign === '-' && a !== undefined && a === b && /[yd]/.test(a)) return undefined;
        return a ?? b;
      }
      case 'call':
        if (DATED.has(node.name)) return SHEET_FORMATS.date;
        if (node.name === 'NOW') return SHEET_FORMATS.datetime;
        if (node.name === 'IF' && node.args[1]) return this.formatOf(node.args[1], tab, deep);
        if (/^(?:SUM|AVERAGE)IFS?$/.test(node.name)) {
          const source = node.name.endsWith('S') ? node.args[0] : (node.args[2] ?? node.args[0]);
          return source && this.formatOf(source, tab, deep);
        }
        if (/^[VHX]LOOKUP$/.test(node.name)) return undefined;
        return ALIKE.has(node.name) && node.args[0]
          ? this.formatOf(node.args[node.name === 'SUBTOTAL' ? 1 : 0] ?? node.args[0], tab, deep)
          : undefined;
      default:
        return undefined;
    }
  }

  /** What a cell shows. */
  shown(tab: number, r: number, c: number): ShownValue {
    return formatValue(this.value(tab, r, c), this.formatAt(tab, r, c));
  }
}

const isGrid = (value: FormulaResult): value is SheetValue[][] => Array.isArray(value);
/** One value of what may be several: that of the upper left corner. */
const single = (value: FormulaResult): SheetValue =>
  value instanceof CellRange ? value.first : isGrid(value) ? (value[0]?.[0] ?? null) : value;

export function asNumber(value: SheetValue): number {
  if (value instanceof SheetError) throw value;
  if (typeof value === 'number') return value;
  if (value === null || value === '') return value === null ? 0 : fail(SHEET_ERRORS.value);
  if (typeof value === 'boolean') return value ? 1 : 0;
  const text = value.trim().replaceAll(',', '');
  const percent = text.endsWith('%');
  const number = Number(percent ? text.slice(0, -1) : text);
  if (text === '' || Number.isNaN(number)) throw SHEET_ERRORS.value;
  return percent ? number / 100 : number;
}
export function asText(value: SheetValue): string {
  if (value instanceof SheetError) throw value;
  return formatValue(value).text;
}
export function asTruth(value: SheetValue): boolean {
  if (value instanceof SheetError) throw value;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (value === null) return false;
  if (/^true$/i.test(value)) return true;
  if (/^false$/i.test(value)) return false;
  throw SHEET_ERRORS.value;
}
const fail = (error: SheetError): never => {
  throw error;
};

const rank = (value: SheetValue): number =>
  typeof value === 'number' ? 0 : typeof value === 'string' ? 1 : 2;
/** The order of values: numbers, then words, then true and false. Capitals make no difference. */
export function compareValues(a: SheetValue, b: SheetValue): number {
  const [x, y] = [a ?? (typeof b === 'string' ? '' : 0), b ?? (typeof a === 'string' ? '' : 0)];
  if (rank(x) !== rank(y)) return rank(x) - rank(y);
  if (typeof x === 'string' && typeof y === 'string') {
    const [one, other] = [x.toLowerCase(), y.toLowerCase()];
    return one === other ? 0 : one.localeCompare(other, 'zh-Hans-CN');
  }
  return Number(x) - Number(y);
}

function pair(sign: string, a: SheetValue, b: SheetValue): SheetValue {
  if (a instanceof SheetError) return a;
  if (b instanceof SheetError) return b;
  switch (sign) {
    case '&':
      return asText(a) + asText(b);
    case '=':
      return compareValues(a, b) === 0;
    case '<>':
      return compareValues(a, b) !== 0;
    case '<':
      return compareValues(a, b) < 0;
    case '>':
      return compareValues(a, b) > 0;
    case '<=':
      return compareValues(a, b) <= 0;
    case '>=':
      return compareValues(a, b) >= 0;
  }
  const [x, y] = [asNumber(a), asNumber(b)];
  switch (sign) {
    case '+':
      return steady(x + y, x, y);
    case '-':
      return steady(x - y, x, y);
    case '*':
      return x * y;
    case '/':
      return y === 0 ? SHEET_ERRORS.divide : x / y;
    default:
      return x === 0 && y === 0 ? SHEET_ERRORS.number : x ** y;
  }
}
/** 0.3 - 0.1 - 0.2 is nothing, not some tiny rest of the way numbers are stored. */
const steady = (result: number, x: number, y: number): number =>
  Math.abs(result) < Math.max(Math.abs(x), Math.abs(y)) * 1e-15 ? 0 : result;

/** One formula being worked out, in the cell it stands in. */
export class FormulaRun {
  constructor(
    readonly calc: SheetCalc,
    readonly tab: number,
    readonly r: number,
    readonly c: number,
  ) {}

  /** What a part comes to; it may be many values. */
  all(node: FormulaNode): FormulaResult {
    switch (node.t) {
      case 'value':
        return node.value;
      case 'none':
        return null;
      case 'error':
        throw errorOf(node.code);
      case 'ref':
        return this.calc.range(node.ref, this.tab) ?? fail(SHEET_ERRORS.ref);
      case 'list':
        return node.rows.map((row) => row.map((item) => this.one(item)));
      case 'minus':
        return this.each([this.all(node.a)], (value = null) =>
          value instanceof SheetError ? value : -asNumber(value),
        );
      case 'percent':
        return this.each([this.all(node.a)], (value = null) =>
          value instanceof SheetError ? value : asNumber(value) / 100,
        );
      case 'pair':
        return this.each([this.all(node.a), this.all(node.b)], (a = null, b = null) =>
          pair(node.sign, a, b),
        );
      case 'call': {
        const run = SHEET_FUNCTIONS[node.name];
        if (!run) throw SHEET_ERRORS.name;
        return run(node.args, this);
      }
    }
  }

  /** What a part comes to where only one value has a place. */
  one(node: FormulaNode): SheetValue {
    const value = this.all(node);
    // A whole column stands for the cell in the same row, as in Excel before it knew better.
    if (value instanceof CellRange) {
      const { r1, r2, c1, c2 } = value.asked;
      if (r1 === r2 && c1 === c2) return value.first;
      if (c1 === c2 && this.r >= r1 && this.r <= r2) return this.calc.value(value.tab, this.r, c1);
      if (r1 === r2 && this.c >= c1 && this.c <= c2) return this.calc.value(value.tab, r1, this.c);
      throw SHEET_ERRORS.value;
    }
    return single(value);
  }
  number(node: FormulaNode | undefined, otherwise?: number): number {
    if (!node || node.t === 'none') return otherwise ?? fail(SHEET_ERRORS.value);
    return asNumber(this.one(node));
  }
  text(node: FormulaNode | undefined, otherwise?: string): string {
    if (!node) return otherwise ?? fail(SHEET_ERRORS.value);
    return asText(this.one(node));
  }
  truth(node: FormulaNode | undefined, otherwise = false): boolean {
    return !node || node.t === 'none' ? otherwise : asTruth(this.one(node));
  }
  /** The values of a part as rows, also when it is only one. */
  grid(node: FormulaNode | undefined): SheetValue[][] {
    if (!node) throw SHEET_ERRORS.value;
    const value = this.all(node);
    return value instanceof CellRange ? value.grid() : isGrid(value) ? value : [[value]];
  }

  /** Does something to one value or to each of many; a smaller side is used again and again. */
  each(
    parts: readonly FormulaResult[],
    act: (...values: SheetValue[]) => SheetValue,
  ): FormulaResult {
    const grids = parts.map((value) => {
      if (isGrid(value)) return value;
      if (!(value instanceof CellRange)) return null;
      const { r1, r2, c1, c2 } = value.asked;
      return r1 === r2 && c1 === c2 ? null : value.grid();
    });
    if (grids.every((grid) => grid === null)) return act(...parts.map(single));
    const rows = Math.max(...grids.map((grid) => grid?.length ?? 1));
    const columns = Math.max(...grids.map((grid) => grid?.[0]?.length ?? 1));
    const at = (part: number, r: number, c: number): SheetValue => {
      const grid = grids[part];
      if (!grid) return single(parts[part]!);
      const row = grid[grid.length === 1 ? 0 : r];
      const found = row?.[row.length === 1 ? 0 : c];
      return found === undefined ? SHEET_ERRORS.missing : found;
    };
    return Array.from({ length: rows }, (_, r) =>
      Array.from({ length: columns }, (__, c) => {
        try {
          return act(...parts.map((_part, part) => at(part, r, c)));
        } catch (error) {
          if (error instanceof SheetError) return error;
          throw error;
        }
      }),
    );
  }
}
