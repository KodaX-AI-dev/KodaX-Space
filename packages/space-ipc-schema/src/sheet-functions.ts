// The functions a formula can use. They take what Excel and WPS take and say what those say, so a
// saved file comes to the same numbers when it is opened there.

import {
  asNumber,
  asText,
  asTruth,
  CellRange,
  compareValues,
  fifteen,
  raised,
  type FormulaResult,
  type SheetTable,
} from './sheet-values.js';
import type { FormulaRun } from './sheet-calc.js';
import {
  dayParts,
  daySerial,
  formatValue,
  numberIn,
  roundTo,
  SHEET_ERRORS,
  SheetError,
  typedValue,
  type SheetValue,
} from './sheet-format.js';
import type { FormulaNode } from './sheet-formula.js';

type Args = readonly FormulaNode[];
type SheetFunction = (args: Args, run: FormulaRun) => FormulaResult;

const { divide, missing, number: noNumber, ref: noRef, value: noValue } = SHEET_ERRORS;
const fail = (error: SheetError): never => {
  throw error;
};
const need = (ok: boolean, error: SheetError = noValue): void => {
  if (!ok) throw error;
};

/** Goes through all that was given: every filled cell, and what stands there by itself. */
function visit(
  args: Args,
  run: FormulaRun,
  act: (value: SheetValue, isWithin: boolean) => void,
): void {
  for (const arg of args) {
    const value = run.all(arg);
    if (value instanceof CellRange) value.visit((item) => act(item, true));
    else if (Array.isArray(value)) value.forEach((row) => row.forEach((item) => act(item, true)));
    else act(value, false);
  }
}
function values(args: Args, run: FormulaRun): SheetValue[] {
  const list: SheetValue[] = [];
  visit(args, run, (item) => list.push(item));
  return list;
}
/** The numbers in a range, which many rows may ask for one after another. An error is not passed over. */
function numbersIn(range: CellRange): readonly number[] {
  const make = (): number[] => {
    const list: number[] = [];
    range.visit((item) => {
      if (item instanceof SheetError) throw item;
      if (typeof item === 'number') list.push(item);
    });
    return list;
  };
  return range.calc.keep(range, 'numbers', make) ?? make();
}
/** The numbers in what was given. Words within cells are passed over. */
function numbers(args: Args, run: FormulaRun): readonly number[] {
  const lists = args.flatMap((arg): (readonly number[])[] => {
    if (arg.t === 'none') return [];
    const value = run.all(arg);
    if (value instanceof CellRange) return [numbersIn(value)];
    if (!Array.isArray(value)) return [[asNumber(value)]];
    return value.map((row) =>
      row.filter((item): item is number => {
        if (item instanceof SheetError) throw item;
        return typeof item === 'number';
      }),
    );
  });
  return lists.length === 1 ? lists[0]! : lists.flat();
}
function sortedIn(node: FormulaNode | undefined, run: FormulaRun): readonly number[] {
  need(node !== undefined);
  const value = run.all(node!);
  const make = (): number[] => sorted(numbers([node!], run));
  return (value instanceof CellRange && value.calc.keep(value, 'sorted', make)) || make();
}

const sum = (list: readonly number[]): number => {
  // Money added up a thousand times should not end in a tiny rest.
  let [total, rest] = [0, 0];
  for (const item of list) {
    const next = total + item;
    rest += Math.abs(total) >= Math.abs(item) ? total - next + item : item - next + total;
    total = next;
  }
  return total + rest;
};
const average = (list: readonly number[]): number => {
  need(list.length > 0, divide);
  return sum(list) / list.length;
};
const spread = (list: readonly number[], less: 0 | 1): number => {
  need(list.length > less, divide);
  const middle = average(list);
  return sum(list.map((item) => (item - middle) ** 2)) / (list.length - less);
};
const sorted = (list: readonly number[]): number[] => [...list].sort((a, b) => a - b);
/** The list is in rising order. */
function percentile(all: readonly number[], share: number): number {
  need(all.length > 0 && share >= 0 && share <= 1, noNumber);
  const at = (all.length - 1) * share;
  const [low, high] = [all[Math.floor(at)]!, all[Math.ceil(at)]!];
  return low + (high - low) * (at - Math.floor(at));
}

const overNumbers =
  (act: (list: readonly number[]) => number): SheetFunction =>
  (args, run) =>
    act(numbers(args, run));
const ofNumber =
  (act: (value: number) => number): SheetFunction =>
  ([a], run) =>
    act(run.number(a));
const ofText =
  (act: (text: string) => SheetValue): SheetFunction =>
  ([a], run) =>
    act(run.text(a));
const ofValue =
  (act: (value: SheetValue) => SheetValue): SheetFunction =>
  ([a], run) => {
    need(a !== undefined);
    try {
      return act(run.one(a!));
    } catch (error) {
      if (error instanceof SheetError) return act(error);
      throw error;
    }
  };

// ---- what a cell is asked, as in ">=100" or "张*"

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Words with * and ? in them as a pattern, of the whole or of a part; null when there are none. */
function pattern(text: SheetValue, isPart = false): RegExp | null {
  if (typeof text !== 'string' || !/[*?]/.test(text)) return null;
  const source = text.replace(/~[*?~]|[*?]|[^*?~]+|~/g, (part) =>
    part === '*' ? '.*' : part === '?' ? '.' : escaped(part.replace(/^~(?=.)/, '')),
  );
  return new RegExp(isPart ? source : `^${source}$`, 'is');
}

interface Asked {
  readonly sign: string;
  readonly target: SheetValue;
  readonly like: RegExp | null;
}
function askedFor(asked: SheetValue): Asked {
  if (typeof asked !== 'string') return { sign: '', target: asked ?? 0, like: null };
  const [, sign = '', rest = ''] = /^(<=|>=|<>|=|<|>)?(.*)$/s.exec(asked)!;
  const target = rest === '' ? '' : typedValue(rest).value;
  return { sign, target, like: pattern(target) };
}
export function criterion(asked: SheetValue): (value: SheetValue) => boolean {
  if (asked instanceof SheetError) return (value) => value === asked;
  const { sign, target, like } = askedFor(asked);
  if (sign === '' || sign === '=' || sign === '<>') {
    const same = (value: SheetValue): boolean =>
      target === ''
        ? value === null || (sign === '' && value === '')
        : like
          ? typeof value === 'string' && like.test(value)
          : sameKind(value, target);
    return sign === '<>' ? (value) => !same(value) : same;
  }
  return (value) => {
    if (value === null || value instanceof SheetError || typeof value !== typeof target)
      return false;
    const by = compareValues(value, target);
    return sign === '<' ? by < 0 : sign === '>' ? by > 0 : sign === '<=' ? by <= 0 : by >= 0;
  };
}
/** "5" typed as words and the number 5 count as the same when something is looked for. */
const sameKind = (value: SheetValue, target: SheetValue): boolean => {
  if (value === null || value instanceof SheetError) return false;
  if (typeof value === typeof target) return compareValues(value, target) === 0;
  return typeof target === 'number' && typeof value === 'string' && numberOf(value) === target;
};
const numberOf = (words: string): number => (words.trim() === '' ? NaN : Number(words));

/** Where each value stands in a range, by its place from the first cell on, row by row. */
interface Places {
  readonly same: ReadonlyMap<SheetValue, readonly number[]>;
  /** Numbers that were typed as words. */
  readonly words: ReadonlyMap<number, readonly number[]>;
}
/** Values that count as the same have the same key. */
const keyOf = (value: SheetValue): SheetValue =>
  typeof value === 'number'
    ? fifteen(value)
    : typeof value === 'string'
      ? value.toLowerCase()
      : value;
function placesIn(range: CellRange): Places {
  const [same, words] = [new Map<SheetValue, number[]>(), new Map<number, number[]>()];
  const add = <K>(map: Map<K, number[]>, key: K, place: number): void => {
    const known = map.get(key);
    if (known) known.push(place);
    else map.set(key, [place]);
  };
  const { asked, width } = range;
  range.visit((value, r, c) => {
    if (value === null || value instanceof SheetError) return;
    const place = (r - asked.r1) * width + c - asked.c1;
    add(same, keyOf(value), place);
    if (typeof value === 'string' && !Number.isNaN(numberOf(value)))
      add(words, numberOf(value), place);
  });
  return { same, words };
}
const placesOf = (range: CellRange): Places | null =>
  range.calc.keep(range, 'places', () => placesIn(range));

const NOWHERE: readonly number[] = [];
/** The places in a range of what is asked for. */
function matching(range: CellRange, asked: SheetValue): readonly number[] {
  const test = criterion(asked);
  const { sign, target, like } = askedFor(asked);
  const isPlain = (sign === '' || sign === '=') && target !== '' && !like;
  const known = isPlain && !(asked instanceof SheetError) ? placesOf(range) : null;
  if (known) {
    const same = known.same.get(keyOf(target)) ?? NOWHERE;
    const words = (typeof target === 'number' && known.words.get(target)) || NOWHERE;
    return words.length === 0 ? same : [...same, ...words].sort((a, b) => a - b);
  }
  // The cells below the last filled one are empty, which may be what is asked for.
  const size = (test(null) ? range.height : range.filled) * range.width;
  const hits: number[] = [];
  for (let place = 0; place < size; place += 1) if (test(valueAt(range, place))) hits.push(place);
  return hits;
}
const valueAt = (range: CellRange, place: number): SheetValue =>
  range.at(Math.floor(place / range.width), place % range.width);

const rangeIn = (node: FormulaNode, run: FormulaRun): CellRange => {
  const range = run.all(node);
  return range instanceof CellRange ? range : fail(noValue);
};
/** The places where every one of the pairs "cells, what is asked" holds. */
function passing(
  pairs: Args,
  run: FormulaRun,
): { readonly hits: readonly number[]; readonly width: number } {
  const first = rangeIn(pairs[0]!, run);
  let hits = matching(first, run.one(pairs[1]!));
  for (let at = 2; at < pairs.length; at += 2) {
    const range = rangeIn(pairs[at]!, run);
    need(range.width === first.width && range.height === first.height);
    const test = criterion(run.one(pairs[at + 1]!));
    hits = hits.filter((place) => test(valueAt(range, place)));
  }
  return { hits, width: first.width };
}
function picked(
  node: FormulaNode,
  hits: readonly number[],
  width: number,
  run: FormulaRun,
): number[] {
  const range = rangeIn(node, run);
  const list: number[] = [];
  for (const place of hits) {
    const value = range.at(Math.floor(place / width), place % width);
    if (value instanceof SheetError) throw value;
    if (typeof value === 'number') list.push(value);
  }
  return list;
}
/** SUMIF and its like: the cells to add up come last there, and first in SUMIFS. */
const ifOne =
  (act: (list: number[]) => number): SheetFunction =>
  ([range, asked, source], run) => {
    const { hits, width } = passing([range!, asked!], run);
    return act(picked(source ?? range!, hits, width, run));
  };
const ifAll =
  (act: (list: number[]) => number): SheetFunction =>
  ([source, ...pairs], run) => {
    const { hits, width } = passing(pairs, run);
    return act(picked(source!, hits, width, run));
  };

// ---- looking things up

type List = CellRange | readonly SheetValue[];
function listed(list: List): readonly SheetValue[] {
  if (!(list instanceof CellRange)) return list;
  const make = (): SheetValue[] => {
    const all: SheetValue[] = [];
    list.visit((value) => all.push(value));
    return all;
  };
  return list.calc.keep(list, 'cells', make) ?? make();
}
/** Where the very same value stands, or one like the pattern; the first one or the last. */
function findSame(list: List, wanted: SheetValue, like: RegExp | null, isLast = false): number {
  if (wanted instanceof SheetError) throw wanted;
  const target = wanted ?? 0;
  const known = !like && list instanceof CellRange ? placesOf(list) : null;
  if (known) return known.same.get(keyOf(target))?.at(isLast ? -1 : 0) ?? -1;
  const all = listed(list);
  const isIt = (item: SheetValue): boolean =>
    like
      ? typeof item === 'string' && like.test(item)
      : typeof item === typeof target && compareValues(item, target) === 0;
  if (!isLast) return all.findIndex(isIt);
  for (let at = all.length - 1; at >= 0; at -= 1) if (isIt(all[at]!)) return at;
  return -1;
}
/** The largest that is not above it in a rising list, or the smallest not below it in a falling one. */
function findNear(list: List, wanted: SheetValue, isRising: boolean): number {
  if (wanted instanceof SheetError) throw wanted;
  let last = -1;
  const all = listed(list);
  for (let at = 0; at < all.length; at += 1) {
    const item = all[at]!;
    if (item === null || item instanceof SheetError || typeof item !== typeof wanted) continue;
    const by = compareValues(item, wanted);
    if (isRising ? by <= 0 : by >= 0) last = at;
    else break;
  }
  return last;
}
/** The one closest to it from below or from above, in whatever order they are. */
function findClosest(list: List, wanted: SheetValue, isBelow: boolean): number {
  const all = listed(list);
  let best = -1;
  all.forEach((item, at) => {
    if (typeof item !== typeof wanted || item === null || item instanceof SheetError) return;
    const by = compareValues(item, wanted) * (isBelow ? 1 : -1);
    if (by > 0) return;
    if (best < 0 || compareValues(item, all[best]!) * (isBelow ? 1 : -1) > 0) best = at;
  });
  return best;
}

const lookup =
  (across: boolean): SheetFunction =>
  ([wanted, table, index, near], run) => {
    const source = run.table(table);
    const place = Math.trunc(run.number(index)) - 1;
    need(place >= 0);
    need(place < (across ? source.height : source.width), noRef);
    const [list, target] = [source.line(across), run.one(wanted!)];
    const at = run.truth(near, true)
      ? findNear(list, target, true)
      : findSame(list, target, pattern(target));
    need(at >= 0, missing);
    return (across ? source.at(place, at) : source.at(at, place)) ?? 0;
  };
/** The only row of a table, or its first column. */
const lineOf = (table: SheetTable): List => table.line(table.height === 1);

const xlookup: SheetFunction = ([wanted, where, from, otherwise, mode, order], run) => {
  const table = run.table(where);
  const [list, target] = [lineOf(table), run.one(wanted!)];
  const [how, way] = [run.number(mode, 0), run.number(order, 1)];
  need([0, -1, 1, 2].includes(how) && [1, -1, 2, -2].includes(way));
  let at = findSame(list, target, how === 2 ? pattern(target) : null, way < 0);
  if (at < 0 && (how === -1 || how === 1)) at = findClosest(list, target, how === -1);
  if (at < 0) {
    if (otherwise && otherwise.t !== 'none') return run.one(otherwise);
    throw missing;
  }
  const values = run.table(from);
  return (table.height === 1 && values.height === 1 ? values.at(0, at) : values.at(at, 0)) ?? 0;
};

const index: SheetFunction = ([table, row, column], run) => {
  need(table !== undefined);
  const value = run.all(table!);
  const range = value instanceof CellRange ? value : null;
  const grid = range ? null : run.grid(table);
  const height = range ? range.asked.r2 - range.asked.r1 + 1 : grid!.length;
  const width = range ? range.asked.c2 - range.asked.c1 + 1 : (grid![0]?.length ?? 0);
  let [r, c] = [Math.trunc(run.number(row, 0)), Math.trunc(run.number(column, 0))];
  // With one row, the only number says which column.
  if (height === 1 && column === undefined) [r, c] = [1, r];
  need(r >= 0 && c >= 0 && r <= height && c <= width, noRef);
  if (!range) return grid![Math.max(0, r - 1)]?.[Math.max(0, c - 1)] ?? 0;
  const { r1, c1, r2, c2 } = range.asked;
  const area = {
    ...{ r1: r === 0 ? r1 : r1 + r - 1, r2: r === 0 ? r2 : r1 + r - 1 },
    ...{ c1: c === 0 ? c1 : c1 + c - 1, c2: c === 0 ? c2 : c1 + c - 1 },
  };
  const last = { r2: Math.min(area.r2, range.area.r2), c2: Math.min(area.c2, range.area.c2) };
  return new CellRange(run.calc, range.tab, { ...area, ...last }, area);
};

const placeIn: SheetFunction = ([wanted, where, mode], run) => {
  const [list, target] = [lineOf(run.table(where)), run.one(wanted!)];
  const how = run.number(mode, 1);
  const at = how === 0 ? findSame(list, target, pattern(target)) : findNear(list, target, how > 0);
  need(at >= 0, missing);
  return at + 1;
};

// ---- days

const day = (node: FormulaNode | undefined, run: FormulaRun): number => run.number(node);
const ofDay =
  (act: (parts: ReturnType<typeof dayParts>) => number): SheetFunction =>
  ([a], run) =>
    act(dayParts(day(a, run)));

function monthsLater(serial: number, months: number, atEnd: boolean): number {
  const { year, month, day: date } = dayParts(serial);
  const count = year * 12 + month - 1 + months;
  const [y, m] = [Math.floor(count / 12), (count % 12) + 1];
  const last = daySerial(y, m + 1, 0);
  return atEnd ? last : Math.min(daySerial(y, m, date), last);
}

function between(from: number, to: number, unit: string): number {
  need(from <= to, noNumber);
  const [a, b] = [dayParts(from), dayParts(to)];
  const months = (b.year - a.year) * 12 + b.month - a.month - (b.day < a.day ? 1 : 0);
  switch (unit.toUpperCase()) {
    case 'D':
      return Math.floor(to) - Math.floor(from);
    case 'M':
      return months;
    case 'Y':
      return Math.floor(months / 12);
    case 'YM':
      return months % 12;
    case 'MD':
      return Math.floor(to) - monthsLater(Math.floor(from), months, false);
    case 'YD':
      return Math.floor(to) - monthsLater(Math.floor(from), Math.floor(months / 12) * 12, false);
    default:
      throw noNumber;
  }
}

const freeDays = (node: FormulaNode | undefined, run: FormulaRun): ReadonlySet<number> =>
  new Set(
    (node ? values([node], run) : []).flatMap((item) =>
      item === null ? [] : [Math.floor(asNumber(item))],
    ),
  );
/** The day of the week, 0 to 6, that a week begins on, by the numbers Excel has for it. */
function weekStart(kind: number): number {
  if (kind === 1 || kind === 2) return kind - 1;
  need(kind >= 11 && kind <= 17, noNumber);
  return (kind - 10) % 7;
}
/** The week of the year as in ISO 8601: the first is the one with a Thursday in it. */
function isoWeek(serial: number): number {
  const thursday = serial - ((dayParts(serial).weekday + 6) % 7) + 3;
  return Math.floor((thursday - daySerial(dayParts(thursday).year, 1, 1)) / 7) + 1;
}
const isWorkday = (serial: number, free: ReadonlySet<number>): boolean =>
  ![0, 6].includes(dayParts(serial).weekday) && !free.has(serial);

// ---- money over time

const payment = (rate: number, count: number, now: number, later = 0, early = 0): number => {
  need(count !== 0, noNumber);
  if (rate === 0) return -(now + later) / count;
  const grown = (1 + rate) ** count;
  return (-rate * (now * grown + later)) / ((1 + rate * early) * (grown - 1));
};

/** The rate at which these come to nothing together; found step by step. */
function rateOf(worth: (rate: number) => number, guess: number): number {
  let [low, high] = [-0.99, Math.max(1, guess * 4)];
  for (let step = 0; step < 60 && worth(low) * worth(high) > 0; step += 1) high *= 1.6;
  need(worth(low) * worth(high) <= 0, noNumber);
  for (let step = 0; step < 200; step += 1) {
    const middle = (low + high) / 2;
    if (worth(low) * worth(middle) <= 0) high = middle;
    else low = middle;
    if (high - low < 1e-13) break;
  }
  return (low + high) / 2;
}

const lengthIn = (node: FormulaNode | undefined, run: FormulaRun): number => {
  const length = Math.trunc(run.number(node, 1));
  return length >= 0 ? length : fail(noValue);
};
const cut = (text: string, from: number, to?: number): string => [...text].slice(from, to).join('');
const step = (value: number, by: number, round: (value: number) => number): number =>
  by === 0 ? 0 : roundTo(round(roundTo(value / by, 10)) * by, 10);

/** How many of a rising list are below a value, or not above it. */
function countBelow(list: readonly number[], value: number, orSame: boolean): number {
  let [low, high] = [0, list.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (orSame ? list[middle]! <= value : list[middle]! < value) low = middle + 1;
    else high = middle;
  }
  return low;
}
const rankOf =
  (middle: boolean): SheetFunction =>
  ([value, range, order], run) => {
    const [list, own] = [sortedIn(range, run), run.number(value)];
    const [below, upTo] = [countBelow(list, own, false), countBelow(list, own, true)];
    const same = upTo - below;
    need(same > 0, missing);
    const before = run.number(order, 0) !== 0 ? below : list.length - upTo;
    return before + 1 + (middle ? (same - 1) / 2 : 0);
  };

const SUBTOTALS: Readonly<Record<number, string>> = {
  ...{ 1: 'AVERAGE', 2: 'COUNT', 3: 'COUNTA', 4: 'MAX', 5: 'MIN', 6: 'PRODUCT' },
  ...{ 7: 'STDEV', 8: 'STDEVP', 9: 'SUM', 10: 'VAR', 11: 'VARP' },
};
/** What a subtotal goes over: the rows in sight, without the subtotals among them. */
function inSight(range: CellRange, isByHand: boolean): FormulaNode {
  const { calc, tab } = range;
  const { cells, heights } = calc.book.tabs[tab]!;
  const [out, row] = [calc.filtered(tab), [] as FormulaNode[]];
  range.visit((value, r, c) => {
    if (value === null || out.has(r) || (isByHand && heights?.[r] === 0)) return;
    if (/\bSUBTOTAL\s*\(/i.test(cells[r]?.[c]?.f ?? '')) return;
    row.push(
      value instanceof SheetError ? { t: 'error', code: value.code } : { t: 'value', value },
    );
  });
  return { t: 'list', rows: [row] };
}

export const SHEET_FUNCTIONS: Readonly<Record<string, SheetFunction>> = {
  // ---- adding up and counting
  SUM: overNumbers(sum),
  PRODUCT: overNumbers((list) => list.reduce((all, item) => all * item, list.length > 0 ? 1 : 0)),
  SUMIF: ifOne(sum),
  SUMIFS: ifAll(sum),
  SUMPRODUCT: (args, run) => {
    const grids = args.map((arg) => run.grid(arg).flat());
    need(grids.length > 0 && grids.every((grid) => grid.length === grids[0]!.length));
    return sum(
      grids[0]!.map((_, at) =>
        grids.reduce((all, grid) => {
          const item = grid[at]!;
          if (item instanceof SheetError) throw item;
          return all * (typeof item === 'number' ? item : 0);
        }, 1),
      ),
    );
  },
  SUMSQ: overNumbers((list) => sum(list.map((item) => item ** 2))),
  SUBTOTAL: ([kind, ...rest], run) => {
    const which = Math.trunc(run.number(kind));
    const name = SUBTOTALS[which % 100];
    need(name !== undefined && which < 112);
    return SHEET_FUNCTIONS[name!]!(
      rest.map((arg) => inSight(rangeIn(arg, run), which > 100)),
      run,
    );
  },
  AVERAGE: overNumbers(average),
  AVERAGEIF: ifOne(average),
  AVERAGEIFS: ifAll(average),
  COUNT: (args, run) => values(args, run).filter((item) => typeof item === 'number').length,
  COUNTA: (args, run) => values(args, run).filter((item) => item !== null).length,
  COUNTBLANK: ([range], run) => {
    const { r1, r2, c1, c2 } = rangeIn(range!, run).asked;
    const filled = values([range!], run).filter((item) => item !== null && item !== '').length;
    return (r2 - r1 + 1) * (c2 - c1 + 1) - filled;
  },
  COUNTIF: (args, run) => passing(args, run).hits.length,
  COUNTIFS: (args, run) => passing(args, run).hits.length,
  MAX: overNumbers((list) => list.reduce((most, item) => Math.max(most, item), list[0] ?? 0)),
  MIN: overNumbers((list) => list.reduce((least, item) => Math.min(least, item), list[0] ?? 0)),
  MAXIFS: ifAll((list) => list.reduce((most, item) => Math.max(most, item), list[0] ?? 0)),
  MINIFS: ifAll((list) => list.reduce((least, item) => Math.min(least, item), list[0] ?? 0)),
  MEDIAN: overNumbers((list) => percentile(sorted(list), 0.5)),
  MODE: overNumbers((list) => {
    const counts = new Map<number, number>();
    for (const item of list) counts.set(item, (counts.get(item) ?? 0) + 1);
    const most = Math.max(...counts.values());
    need(most > 1, missing);
    return list.find((item) => counts.get(item) === most)!;
  }),
  LARGE: ([range, at], run) => {
    const list = sortedIn(range, run);
    return list[list.length - Math.trunc(run.number(at))] ?? noNumber;
  },
  SMALL: ([range, at], run) => sortedIn(range, run)[Math.trunc(run.number(at)) - 1] ?? noNumber,
  RANK: rankOf(false),
  'RANK.EQ': rankOf(false),
  'RANK.AVG': rankOf(true),
  STDEV: overNumbers((list) => Math.sqrt(spread(list, 1))),
  'STDEV.S': overNumbers((list) => Math.sqrt(spread(list, 1))),
  STDEVP: overNumbers((list) => Math.sqrt(spread(list, 0))),
  'STDEV.P': overNumbers((list) => Math.sqrt(spread(list, 0))),
  VAR: overNumbers((list) => spread(list, 1)),
  'VAR.S': overNumbers((list) => spread(list, 1)),
  VARP: overNumbers((list) => spread(list, 0)),
  'VAR.P': overNumbers((list) => spread(list, 0)),
  PERCENTILE: ([range, share], run) => percentile(sortedIn(range, run), run.number(share)),
  'PERCENTILE.INC': ([range, share], run) => percentile(sortedIn(range, run), run.number(share)),
  QUARTILE: ([range, part], run) => percentile(sortedIn(range, run), run.number(part) / 4),
  'QUARTILE.INC': ([range, part], run) => percentile(sortedIn(range, run), run.number(part) / 4),
  CORREL: ([a, b], run) => {
    const [x, y] = [run.grid(a).flat(), run.grid(b).flat()];
    const both = x.flatMap((item, at) =>
      typeof item === 'number' && typeof y[at] === 'number' ? [[item, y[at]] as const] : [],
    );
    const [p, q] = [average(both.map(([item]) => item)), average(both.map(([, item]) => item))];
    const along = sum(both.map(([i, j]) => (i - p) * (j - q)));
    const size = Math.sqrt(
      sum(both.map(([i]) => (i - p) ** 2)) * sum(both.map(([, j]) => (j - q) ** 2)),
    );
    need(size !== 0, divide);
    return along / size;
  },

  // ---- numbers
  ABS: ofNumber(Math.abs),
  SIGN: ofNumber(Math.sign),
  INT: ofNumber((value) => Math.floor(roundTo(value, 12))),
  SQRT: ofNumber(Math.sqrt),
  EXP: ofNumber(Math.exp),
  LN: ofNumber(Math.log),
  LOG10: ofNumber(Math.log10),
  LOG: ([value, base], run) => {
    const [x, by] = [run.number(value), run.number(base, 10)];
    need(x > 0 && by > 0 && by !== 1, noNumber);
    return roundTo(Math.log(x) / Math.log(by), 14);
  },
  PI: () => Math.PI,
  POWER: ([a, b], run) => raised(run.number(a), run.number(b)),
  ROUND: ([value, digits], run) => roundTo(run.number(value), Math.trunc(run.number(digits, 0))),
  ROUNDUP: ([value, digits], run) => away(run.number(value), run.number(digits, 0), Math.ceil),
  ROUNDDOWN: ([value, digits], run) => away(run.number(value), run.number(digits, 0), Math.floor),
  TRUNC: ([value, digits], run) => away(run.number(value), run.number(digits, 0), Math.floor),
  MROUND: ([value, by], run) => step(run.number(value), run.number(by), Math.round),
  CEILING: ([value, by], run) => step(run.number(value), run.number(by, 1), Math.ceil),
  FLOOR: ([value, by], run) => step(run.number(value), run.number(by, 1), Math.floor),
  MOD: ([a, b], run) => {
    const [x, y] = [run.number(a), run.number(b)];
    need(y !== 0, divide);
    return roundTo(x - y * Math.floor(x / y), 12);
  },
  QUOTIENT: ([a, b], run) => {
    const by = run.number(b);
    need(by !== 0, divide);
    return Math.trunc(run.number(a) / by);
  },
  RAND: () => Math.random(),
  RANDBETWEEN: ([low, high], run) => {
    const [from, to] = [Math.ceil(run.number(low)), Math.floor(run.number(high))];
    need(from <= to, noNumber);
    return from + Math.floor(Math.random() * (to - from + 1));
  },

  // ---- one or the other
  IF: ([test, yes, no], run) => {
    const chosen = run.truth(test) ? yes : no;
    return chosen ? run.one(chosen) : false;
  },
  IFS: (args, run) => {
    for (let at = 0; at + 1 < args.length; at += 2)
      if (run.truth(args[at])) return run.one(args[at + 1]!);
    throw missing;
  },
  IFERROR: ([value, otherwise], run) => caught(value, otherwise, run, () => true),
  IFNA: ([value, otherwise], run) => caught(value, otherwise, run, (error) => error === missing),
  SWITCH: ([value, ...rest], run) => {
    need(value !== undefined);
    const target = run.one(value!);
    for (let at = 0; at + 1 < rest.length; at += 2)
      if (compareValues(run.one(rest[at]!), target) === 0) return run.one(rest[at + 1]!);
    if (rest.length % 2 === 1) return run.one(rest.at(-1)!);
    throw missing;
  },
  AND: (args, run) => truths(args, run).every(Boolean),
  OR: (args, run) => truths(args, run).some(Boolean),
  XOR: (args, run) => truths(args, run).filter(Boolean).length % 2 === 1,
  NOT: ([a], run) => !run.truth(a),
  TRUE: () => true,
  FALSE: () => false,

  // ---- looking up
  VLOOKUP: lookup(false),
  HLOOKUP: lookup(true),
  XLOOKUP: xlookup,
  LOOKUP: ([wanted, where, from], run) => {
    const table = run.table(where);
    const at = findNear(lineOf(table), run.one(wanted!), true);
    need(at >= 0, missing);
    const source = from ? run.table(from) : table;
    if (source.height === 1) return source.at(0, at) ?? 0;
    return source.at(at, from ? 0 : source.width - 1) ?? 0;
  },
  INDEX: index,
  MATCH: placeIn,
  CHOOSE: ([at, ...rest], run) => {
    const chosen = rest[Math.trunc(run.number(at)) - 1];
    need(chosen !== undefined);
    return run.one(chosen!);
  },
  ROW: ([a], run) => {
    if (!a) return run.r + 1;
    const { asked, height } = rangeIn(a, run);
    return Array.from({ length: height }, (_, r) => [asked.r1 + r + 1]);
  },
  COLUMN: ([a], run) => {
    if (!a) return run.c + 1;
    const { asked, width } = rangeIn(a, run);
    return [Array.from({ length: width }, (_, c) => asked.c1 + c + 1)];
  },
  ROWS: ([a], run) => {
    const area = cornerOf(a, run);
    return area.r2 - area.r1 + 1;
  },
  COLUMNS: ([a], run) => {
    const area = cornerOf(a, run);
    return area.c2 - area.c1 + 1;
  },

  // ---- words
  LEN: ofText((text) => [...text].length),
  LEFT: ([a, count], run) => cut(run.text(a), 0, lengthIn(count, run)),
  RIGHT: ([a, count], run) => {
    const [text, last] = [run.text(a), lengthIn(count, run)];
    return cut(text, Math.max(0, [...text].length - last));
  },
  MID: ([a, from, count], run) => {
    const start = run.number(from) - 1;
    need(start >= 0);
    return cut(run.text(a), start, start + lengthIn(count, run));
  },
  LOWER: ofText((text) => text.toLowerCase()),
  UPPER: ofText((text) => text.toUpperCase()),
  PROPER: ofText((text) =>
    text.toLowerCase().replace(/(?<![\p{L}'])\p{L}/gu, (letter) => letter.toUpperCase()),
  ),
  TRIM: ofText((text) => text.trim().replace(/ +/g, ' ')),
  CLEAN: ofText((text) => text.replace(/[\u0000-\u001f]/g, '')),
  VALUE: ofText((text) => numberIn(text) ?? noValue),
  EXACT: ([a, b], run) => run.text(a) === run.text(b),
  REPT: ([a, count], run) => {
    const [text, times] = [run.text(a), Math.trunc(run.number(count))];
    need(times >= 0 && text.length * times <= 8000);
    return text.repeat(times);
  },
  CONCAT: (args, run) => values(args, run).map(asText).join(''),
  CONCATENATE: (args, run) => args.map((arg) => run.text(arg)).join(''),
  TEXTJOIN: ([by, skip, ...rest], run) => {
    const all = rest.flatMap((arg) => run.grid(arg).flat()).map(asText);
    return (run.truth(skip, true) ? all.filter((text) => text !== '') : all).join(run.text(by, ''));
  },
  FIND: ([wanted, within, from], run) =>
    placeOf(run.text(wanted), run.text(within), run.number(from, 1)),
  SEARCH: ([wanted, within, from], run) => {
    const words = run.text(wanted).toLowerCase();
    const start = run.number(from, 1);
    return placeOf(pattern(words, true) ?? words, run.text(within).toLowerCase(), start);
  },
  SUBSTITUTE: ([a, before, after, which], run) => {
    const [text, old, next] = [run.text(a), run.text(before), run.text(after)];
    if (old === '') return text;
    if (!which) return text.replaceAll(old, () => next);
    const parts = text.split(old);
    const at = Math.trunc(run.number(which));
    need(at >= 1);
    if (at >= parts.length) return text;
    return `${parts.slice(0, at).join(old)}${next}${parts.slice(at).join(old)}`;
  },
  REPLACE: ([a, from, count, by], run) => {
    const [text, start] = [run.text(a), run.number(from) - 1];
    return `${cut(text, 0, start)}${run.text(by)}${cut(text, start + run.number(count))}`;
  },
  TEXT: ([value, code], run) => {
    const [shown, format] = [run.one(value!), run.text(code)];
    if (shown instanceof SheetError) throw shown;
    const isWords = typeof shown !== 'string' || format.includes('@');
    return formatValue(isWords ? shown : (numberIn(shown) ?? shown), format).text;
  },
  CHAR: ofNumber0((value) => String.fromCodePoint(value)),
  CODE: ofText((text) => text.codePointAt(0) ?? noValue),
  T: ofValue((value) => (typeof value === 'string' ? value : '')),

  // ---- days
  TODAY: (_, run) => Math.floor(run.calc.now),
  NOW: (_, run) => run.calc.now,
  DATE: ([y, m, d], run) => {
    const serial = daySerial(run.number(y), run.number(m), run.number(d));
    need(serial >= 0, noNumber);
    return serial;
  },
  TIME: ([h, m, s], run) =>
    ((run.number(h) * 3600 + run.number(m) * 60 + run.number(s, 0)) / 86_400) % 1,
  DATEVALUE: ([a], run) => Math.floor(day(a, run)),
  YEAR: ofDay((parts) => parts.year),
  MONTH: ofDay((parts) => parts.month),
  DAY: ofDay((parts) => parts.day),
  HOUR: ofDay((parts) => parts.hour),
  MINUTE: ofDay((parts) => parts.minute),
  SECOND: ofDay((parts) => parts.second),
  WEEKDAY: ([a, kind], run) => {
    const at = dayParts(day(a, run)).weekday;
    const how = Math.trunc(run.number(kind, 1));
    return how === 3 ? (at + 6) % 7 : ((at - weekStart(how) + 7) % 7) + 1;
  },
  WEEKNUM: ([a, kind], run) => {
    const [serial, how] = [Math.floor(day(a, run)), Math.trunc(run.number(kind, 1))];
    if (how === 21) return isoWeek(serial);
    const first = daySerial(dayParts(serial).year, 1, 1);
    const lead = (dayParts(first).weekday - weekStart(how) + 7) % 7;
    return Math.floor((serial - first + lead) / 7) + 1;
  },
  EDATE: ([a, months], run) => monthsLater(day(a, run), Math.trunc(run.number(months)), false),
  EOMONTH: ([a, months], run) => monthsLater(day(a, run), Math.trunc(run.number(months)), true),
  DAYS: ([to, from], run) => Math.floor(day(to, run)) - Math.floor(day(from, run)),
  DATEDIF: ([from, to, unit], run) => between(day(from, run), day(to, run), run.text(unit)),
  NETWORKDAYS: ([from, to, holidays], run) => {
    const [a, b] = [Math.floor(day(from, run)), Math.floor(day(to, run))];
    const free = freeDays(holidays, run);
    need(Math.abs(b - a) < 100_000, noNumber);
    let count = 0;
    for (let at = Math.min(a, b); at <= Math.max(a, b); at += 1)
      if (isWorkday(at, free)) count += 1;
    return a <= b ? count : -count;
  },
  WORKDAY: ([from, count, holidays], run) => {
    let [at, left] = [Math.floor(day(from, run)), Math.trunc(run.number(count))];
    const free = freeDays(holidays, run);
    need(Math.abs(left) < 50_000, noNumber);
    const by = left < 0 ? -1 : 1;
    while (left !== 0) {
      at += by;
      if (isWorkday(at, free)) left -= by;
    }
    return at;
  },

  // ---- money over time
  PMT: ([rate, count, now, later, early], run) =>
    payment(
      ...([run.number(rate), run.number(count), run.number(now)] as const),
      ...([run.number(later, 0), run.number(early, 0)] as const),
    ),
  FV: ([rate, count, paid, now, early], run) => {
    const [by, n, each] = [run.number(rate), run.number(count), run.number(paid, 0)];
    const start = run.number(now, 0);
    if (by === 0) return -(start + each * n);
    const grown = (1 + by) ** n;
    return -(start * grown + (each * (1 + by * run.number(early, 0)) * (grown - 1)) / by);
  },
  PV: ([rate, count, paid, later, early], run) => {
    const [by, n, each] = [run.number(rate), run.number(count), run.number(paid, 0)];
    const end = run.number(later, 0);
    if (by === 0) return -(end + each * n);
    const grown = (1 + by) ** n;
    return -(end + (each * (1 + by * run.number(early, 0)) * (grown - 1)) / by) / grown;
  },
  NPER: ([rate, paid, now, later, early], run) => {
    const [by, start, end] = [run.number(rate), run.number(now), run.number(later, 0)];
    // A payment at the start of a term bears interest for one term more.
    const each = run.number(paid) * (1 + by * run.number(early, 0));
    if (by === 0) return -(start + end) / each;
    return Math.log((each - end * by) / (each + start * by)) / Math.log(1 + by);
  },
  NPV: ([rate, ...rest], run) => {
    const by = run.number(rate);
    return sum(numbers(rest, run).map((item, at) => item / (1 + by) ** (at + 1)));
  },
  IRR: ([range, guess], run) => {
    const flows = numbers([range!], run);
    need(flows.some((item) => item > 0) && flows.some((item) => item < 0), noNumber);
    return rateOf(
      (rate) => sum(flows.map((item, at) => item / (1 + rate) ** at)),
      run.number(guess, 0.1),
    );
  },
  RATE: ([count, paid, now, later, early, guess], run) => {
    const [n, each, start] = [run.number(count), run.number(paid), run.number(now)];
    const [end, atStart] = [run.number(later, 0), run.number(early, 0)];
    return rateOf(
      (rate) => {
        if (Math.abs(rate) < 1e-12) return start + each * n + end;
        const grown = (1 + rate) ** n;
        return start * grown + (each * (1 + rate * atStart) * (grown - 1)) / rate + end;
      },
      run.number(guess, 0.1),
    );
  },

  // ---- what is in a cell
  ISBLANK: ofValue((value) => value === null),
  ISNUMBER: ofValue((value) => typeof value === 'number'),
  ISTEXT: ofValue((value) => typeof value === 'string'),
  ISLOGICAL: ofValue((value) => typeof value === 'boolean'),
  ISERROR: ofValue((value) => value instanceof SheetError),
  ISERR: ofValue((value) => value instanceof SheetError && value !== missing),
  ISNA: ofValue((value) => value === missing),
  ISEVEN: ([a], run) => Math.trunc(Math.abs(run.number(a))) % 2 === 0,
  ISODD: ([a], run) => Math.trunc(Math.abs(run.number(a))) % 2 === 1,
  N: ofValue((value) =>
    typeof value === 'number' || value instanceof SheetError ? value : value === true ? 1 : 0,
  ),
  NA: () => {
    throw missing;
  },
};

function ofNumber0(act: (value: number) => string): SheetFunction {
  return ([a], run) => act(Math.trunc(run.number(a)));
}
function away(value: number, digits: number, round: (value: number) => number): number {
  const by = 10 ** Math.trunc(digits);
  return Math.sign(value) * roundTo(round(roundTo(Math.abs(value) * by, 9)) / by, 12);
}
function caught(
  value: FormulaNode | undefined,
  otherwise: FormulaNode | undefined,
  run: FormulaRun,
  isMeant: (error: SheetError) => boolean,
): SheetValue {
  let result: SheetValue;
  try {
    result = run.one(value!);
  } catch (error) {
    if (!(error instanceof SheetError)) throw error;
    result = error;
  }
  if (!(result instanceof SheetError)) return result;
  return isMeant(result) ? run.one(otherwise!) : result;
}
function truths(args: Args, run: FormulaRun): boolean[] {
  const list: boolean[] = [];
  visit(args, run, (item, isWithin) => {
    // Words within cells say nothing here.
    if (!isWithin || (item !== null && typeof item !== 'string')) list.push(asTruth(item));
  });
  need(list.length > 0);
  return list;
}
function placeOf(wanted: string | RegExp, within: string, from: number): number {
  const [letters, start] = [[...within], Math.trunc(from) - 1];
  need(start >= 0 && start <= letters.length);
  const rest = letters.slice(start).join('');
  const at = typeof wanted === 'string' ? rest.indexOf(wanted) : rest.search(wanted);
  need(at >= 0);
  return [...rest.slice(0, at)].length + start + 1;
}
function cornerOf(node: FormulaNode | undefined, run: FormulaRun): CellRange['asked'] {
  const value = run.table(node);
  if (value instanceof CellRange) return value.asked;
  return { r1: 0, c1: 0, r2: value.height - 1, c2: value.width - 1 };
}

export const isSheetFunction = (name: string): boolean => name.toUpperCase() in SHEET_FUNCTIONS;
