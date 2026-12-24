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
  isMany,
  parseFormula,
  refArea,
  SheetFormulaError,
  takenBy,
  type FormulaNode,
  type FormulaRef,
} from './sheet-formula.js';
import { SHEET_FUNCTIONS } from './sheet-functions.js';
import { filteredRows } from './sheet-rules.js';
import {
  held,
  isGrid,
  single,
  asNumber,
  asText,
  asTruth,
  fail,
  pair,
  finite,
  CellRange,
  type FormulaResult,
  type SheetTable,
} from './sheet-values.js';
import { cellOf, lookOf, usedArea, type SheetBook, type SheetCell } from './sheets.js';
import type { Area, CellAt } from './sheet-refs.js';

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
  /** Where the longest and the widest table end. */
  readonly end: CellAt;
  private readonly kept = new Map<string, unknown>();
  private readonly unseen = new Map<number, ReadonlySet<number>>();
  private deep = 0;

  constructor(
    readonly book: SheetBook,
    readonly now: number = nowSerial(),
  ) {
    this.known = book.tabs.map(() => new Map());
    this.tabs = new Map(book.tabs.map((tab, at) => [tab.name.toLowerCase(), at]));
    this.used = book.tabs.map((tab) => usedArea(tab) ?? { r1: 0, c1: 0, r2: -1, c2: -1 });
    this.end = {
      r: Math.max(...this.used.map(({ r2 }) => r2)),
      c: Math.max(...this.used.map(({ c2 }) => c2)),
    };
  }

  /**
   * What is made of a range to find things in it, once it is asked for again: a running total has
   * another range in every row. Null the first time.
   */
  keep<T extends object>({ tab, asked }: CellRange, what: string, make: () => T): T | null {
    const key = `${what}:${tab}:${asked.r1}:${asked.c1}:${asked.r2}:${asked.c2}`;
    const found = this.kept.get(key);
    if (found) return found as T;
    const made = this.kept.has(key) ? make() : null;
    this.kept.set(key, made);
    return made;
  }

  /** The rows a filter keeps out of sight, by what the cells come to without any filter. */
  filtered(tab: number): ReadonlySet<number> {
    let rows = this.unseen.get(tab);
    if (!rows) {
      const plain = new SheetCalc(this.book, this.now);
      this.book.tabs.forEach((_, at) => plain.unseen.set(at, new Set()));
      rows = filteredRows(plain, tab);
      this.unseen.set(tab, rows);
    }
    return rows;
  }

  /** Takes it that a formula comes to this. */
  suppose(tab: number, r: number, c: number, value: SheetValue): void {
    this.known[tab]!.set(r * 1000 + c, value);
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
      // A formula that points at an empty cell shows a zero, as in Excel.
      return new FormulaRun(this, tab, r, c).one(tree) ?? 0;
    } catch (error) {
      if (error instanceof SheetError) return error;
      throw error;
    }
  }

  /** What a formula comes to that no cell has, such as one in a rule. */
  read(formula: string, tab: number, r = 0, c = 0): SheetValue {
    this.deep = 0;
    return this.calculate({ f: formula }, tab, r, c);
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

type FormulaCall = Extract<FormulaNode, { t: 'call' }>;
/** One formula being worked out, in the cell it stands in. */
export class FormulaRun {
  constructor(
    readonly calc: SheetCalc,
    readonly tab: number,
    readonly r: number,
    readonly c: number,
  ) {}

  /** What a part comes to where many values have a place. */
  all(node: FormulaNode): FormulaResult {
    switch (node.t) {
      case 'ref':
        return this.range(node.ref);
      case 'list':
        return node.rows.map((row) => row.map((item) => held(() => this.one(item))));
      case 'minus':
        return this.each([this.all(node.a)], (value) => -asNumber(value));
      case 'percent':
        return this.each([this.all(node.a)], (value) => asNumber(value) / 100);
      case 'pair':
        return this.each([this.all(node.a), this.all(node.b)], (a, b) => pair(node.sign, a, b));
      case 'call':
        return this.takesEach(node) ? this.oneByOne(node) : this.call(node);
      default:
        return this.one(node);
    }
  }

  /** What a part comes to where only one value has a place. */
  one(node: FormulaNode): SheetValue {
    switch (node.t) {
      case 'value':
        return node.value;
      case 'none':
        return null;
      case 'error':
        throw errorOf(node.code);
      case 'ref':
        return this.here(this.range(node.ref));
      case 'list':
        return this.one(node.rows[0]![0]!);
      case 'minus':
        return -asNumber(this.one(node.a));
      case 'percent':
        return asNumber(this.one(node.a)) / 100;
      case 'pair':
        return pair(node.sign, this.one(node.a), this.one(node.b));
      case 'call': {
        const value = this.call(node);
        return value instanceof CellRange ? this.here(value) : single(value);
      }
    }
  }

  private range(ref: FormulaRef): CellRange {
    return this.calc.range(ref, this.tab) ?? fail(SHEET_ERRORS.ref);
  }
  /** A whole column stands for the cell in the same row, as in Excel before it knew better. */
  private here({ tab, asked: { r1, r2, c1, c2 } }: CellRange): SheetValue {
    if (r1 === r2 && c1 === c2) return this.calc.value(tab, r1, c1);
    if (c1 === c2 && this.r >= r1 && this.r <= r2) return this.calc.value(tab, this.r, c1);
    if (r1 === r2 && this.c >= c1 && this.c <= c2) return this.calc.value(tab, r1, this.c);
    throw SHEET_ERRORS.value;
  }

  private call({ name, args }: FormulaCall): FormulaResult {
    const run = SHEET_FUNCTIONS[name];
    if (!run) throw SHEET_ERRORS.name;
    const value = run(args, this);
    return typeof value === 'number' ? finite(value) : value;
  }
  private takesEach({ name, args }: FormulaCall): boolean {
    const taken = takenBy(name);
    return taken !== undefined && args.some((arg, at) => !taken.many(at) && isMany(arg));
  }
  /** A function that takes one value, for each of many: the month of every day in a column. */
  private oneByOne({ t, name, args }: FormulaCall): FormulaResult {
    const { many } = takenBy(name)!;
    const places = args.flatMap((arg, at) => (many(at) || arg.t === 'none' ? [] : [at]));
    return this.each(
      places.map((at) => held(() => this.all(args[at]!))),
      (...values) => {
        const given = [...args];
        values.forEach((value, i) => {
          given[places[i]!] =
            value instanceof SheetError ? { t: 'error', code: value.code } : { t: 'value', value };
        });
        return single(this.call({ t, name, args: given }));
      },
    );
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

  /** The same as something to look things up in. */
  table(node: FormulaNode | undefined): SheetTable {
    if (!node) throw SHEET_ERRORS.value;
    const value = this.all(node);
    if (value instanceof CellRange) return value;
    const grid = isGrid(value) ? value : [[value]];
    return {
      ...{ height: grid.length, width: grid[0]?.length ?? 0 },
      at: (r, c) => grid[r]?.[c] ?? null,
      line: (across) => (across ? (grid[0] ?? []) : grid.map((row) => row[0] ?? null)),
    };
  }

  /** Does something to one value or to each of many; a smaller side is used again and again. */
  private each(
    parts: readonly FormulaResult[],
    act: (...values: SheetValue[]) => SheetValue,
  ): FormulaResult {
    const grids = parts.map((value) => {
      if (isGrid(value)) return value;
      return value instanceof CellRange && value.width * value.height > 1 ? value.grid() : null;
    });
    const alone = parts.map((value) => (isGrid(value) ? null : single(value)));
    if (grids.every((grid) => grid === null)) return act(...alone);
    const rows = Math.max(...grids.map((grid) => grid?.length ?? 1));
    const columns = Math.max(...grids.map((grid) => grid?.[0]?.length ?? 1));
    const at = (part: number, r: number, c: number): SheetValue => {
      const grid = grids[part];
      if (!grid) return alone[part]!;
      const row = grid[grid.length === 1 ? 0 : r];
      const found = row?.[row.length === 1 ? 0 : c];
      return found === undefined ? SHEET_ERRORS.missing : found;
    };
    return Array.from({ length: rows }, (_, r) =>
      Array.from({ length: columns }, (__, c) =>
        held(() => act(...parts.map((_part, part) => at(part, r, c)))),
      ),
    );
  }
}
