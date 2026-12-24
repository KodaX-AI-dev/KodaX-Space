// What a formula works with on its way: single values, cells it points at, and how two values are
// put together or held against each other.

import type { SheetCalc } from './sheet-calc.js';
import {
  formatValue,
  numberIn,
  SHEET_ERRORS,
  SheetError,
  wholeNumber,
  type SheetValue,
} from './sheet-format.js';
import { MAX_SHEET_COLUMNS, MAX_SHEET_ROWS, type Area } from './sheet-refs.js';

/** Something that can be looked into: cells, or values a formula has made on the way. */
export interface SheetTable {
  readonly width: number;
  readonly height: number;
  at(r: number, c: number): SheetValue;
  /** Its first row or its first column. */
  line(across: boolean): CellRange | readonly SheetValue[];
}

/** Some cells a formula points at; they are read when a function wants them. */
export class CellRange implements SheetTable {
  constructor(
    readonly calc: SheetCalc,
    readonly tab: number,
    /** Only as far as the table is filled, or a whole column would be thousands of empty cells. */
    readonly area: Area,
    readonly asked: Area = area,
  ) {}
  /** What reaches to the end of the sheet goes as far as any table is filled. */
  get width(): number {
    const { c1, c2 } = this.asked;
    return (c2 < MAX_SHEET_COLUMNS - 1 ? c2 : Math.max(c1, this.calc.end.c)) - c1 + 1;
  }
  get height(): number {
    const { r1, r2 } = this.asked;
    return (r2 < MAX_SHEET_ROWS - 1 ? r2 : Math.max(r1, this.calc.end.r)) - r1 + 1;
  }
  /** How many of its rows have something in them, or stand above one that has. */
  get filled(): number {
    return Math.max(0, this.area.r2 - this.area.r1 + 1);
  }
  at(r: number, c: number): SheetValue {
    return this.calc.value(this.tab, this.asked.r1 + r, this.asked.c1 + c);
  }
  grid(): SheetValue[][] {
    const { width, height } = this;
    return Array.from({ length: height }, (_, r) =>
      Array.from({ length: width }, (__, c) => this.at(r, c)),
    );
  }
  /** Goes through the cells down to the last filled one. */
  visit(act: (value: SheetValue, r: number, c: number) => void): void {
    const { r1, c1, r2, c2 } = this.area;
    for (let r = r1; r <= r2; r += 1)
      for (let c = c1; c <= c2; c += 1) act(this.calc.value(this.tab, r, c), r, c);
  }
  line(across: boolean): CellRange {
    const one = (area: Area): Area =>
      across ? { ...area, r2: Math.min(area.r2, area.r1) } : { ...area, c2: area.c1 };
    return new CellRange(this.calc, this.tab, one(this.area), one(this.asked));
  }
  get first(): SheetValue {
    return this.calc.value(this.tab, this.asked.r1, this.asked.c1);
  }
}
export type FormulaResult = SheetValue | SheetValue[][] | CellRange;

/** An error on the way becomes a value: one bad cell among many leaves the others as they are. */
export function held<T>(act: () => T): T | SheetError {
  try {
    return act();
  } catch (error) {
    if (error instanceof SheetError) return error;
    throw error;
  }
}
export const isGrid = (value: FormulaResult): value is SheetValue[][] => Array.isArray(value);
/** One value of what may be several: that of the upper left corner. */
export const single = (value: FormulaResult): SheetValue =>
  value instanceof CellRange ? value.first : isGrid(value) ? (value[0]?.[0] ?? null) : value;

export function asNumber(value: SheetValue): number {
  if (typeof value === 'number') return value;
  if (value instanceof SheetError) throw value;
  if (typeof value === 'string') return numberIn(value) ?? fail(SHEET_ERRORS.value);
  return value ? 1 : 0;
}
export function asText(value: SheetValue): string {
  if (value instanceof SheetError) throw value;
  return typeof value === 'number' ? wholeNumber(value) : formatValue(value).text;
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
export const fail = (error: SheetError): never => {
  throw error;
};

/** An empty cell counts as an empty word, as no or as nothing, whatever it is held against. */
const emptyFor = (other: SheetValue): SheetValue =>
  typeof other === 'string' ? '' : typeof other === 'boolean' ? false : 0;
const rank = (value: SheetValue): number =>
  typeof value === 'number' ? 0 : typeof value === 'string' ? 1 : 2;
/** Fifteen digits count, as in Excel: 0.1 and 0.2 are 0.3. */
export const fifteen = (value: number): number =>
  Number.isInteger(value) ? value : Number(value.toPrecision(15));
/** The order of values: numbers, then words, then true and false. Capitals make no difference. */
export function compareValues(a: SheetValue, b: SheetValue): number {
  if (typeof a === 'number' && typeof b === 'number') {
    const by = a - b;
    return Math.abs(by) > Math.abs(a) * 1e-14 ? by : fifteen(a) - fifteen(b);
  }
  const [x, y] = [a ?? emptyFor(b), b ?? emptyFor(a)];
  if (rank(x) !== rank(y)) return rank(x) - rank(y);
  if (typeof x === 'string' && typeof y === 'string') {
    const [one, other] = [x.toLowerCase(), y.toLowerCase()];
    return one === other ? 0 : one.localeCompare(other, 'zh-Hans-CN');
  }
  return Number(x) - Number(y);
}

export function pair(sign: string, a: SheetValue, b: SheetValue): SheetValue {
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
      return finite(x * y);
    case '/':
      return y === 0 ? SHEET_ERRORS.divide : finite(x / y);
    default:
      return raised(x, y);
  }
}
/** What has no number is an error, which a formula around it can catch. */
export const finite = (value: number): number =>
  Number.isFinite(value) ? value : fail(SHEET_ERRORS.number);
export function raised(value: number, power: number): number {
  if (value === 0 && power < 0) throw SHEET_ERRORS.divide;
  return value === 0 && power === 0 ? fail(SHEET_ERRORS.number) : finite(value ** power);
}
/** 0.3 - 0.1 - 0.2 is nothing, not some tiny rest of the way numbers are stored. */
const steady = (result: number, x: number, y: number): number =>
  Math.abs(result) < Math.max(Math.abs(x), Math.abs(y)) * 1e-15 ? 0 : result;
