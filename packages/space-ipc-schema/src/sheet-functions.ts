// The functions a formula can use. They take what Excel and WPS take and say what those say, so a
// saved file comes to the same numbers when it is opened there.

import { asNumber, asText, asTruth, CellRange, compareValues, FormulaRun } from './sheet-calc.js';
import type { FormulaResult } from './sheet-calc.js';
import {
  dayParts,
  daySerial,
  formatValue,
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
const need = (ok: boolean, error: SheetError = noValue): void => {
  if (!ok) throw error;
};

/** The numbers in what was given. Words within cells are passed over; an error is not. */
function numbers(args: Args, run: FormulaRun): number[] {
  return args.flatMap((arg) => {
    if (arg.t === 'none') return [];
    const value = run.all(arg);
    if (value instanceof CellRange || Array.isArray(value)) {
      const grid = value instanceof CellRange ? value.grid() : value;
      return grid.flatMap((row) =>
        row.flatMap((item) => {
          if (item instanceof SheetError) throw item;
          return typeof item === 'number' ? [item] : [];
        }),
      );
    }
    return [asNumber(value)];
  });
}
const values = (args: Args, run: FormulaRun): SheetValue[] =>
  args.flatMap((arg) => run.grid(arg).flat());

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
function percentile(list: readonly number[], share: number): number {
  need(list.length > 0 && share >= 0 && share <= 1, noNumber);
  const all = sorted(list);
  const at = (all.length - 1) * share;
  const [low, high] = [all[Math.floor(at)]!, all[Math.ceil(at)]!];
  return low + (high - low) * (at - Math.floor(at));
}

const overNumbers =
  (act: (list: number[]) => number): SheetFunction =>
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
/** Words with * and ? in them as a pattern; null when there are none. */
function pattern(text: string): RegExp | null {
  if (!/[*?]/.test(text)) return null;
  const source = text.replace(/~[*?~]|[*?]|[^*?~]+|~/g, (part) =>
    part === '*' ? '.*' : part === '?' ? '.' : escaped(part.replace(/^~(?=.)/, '')),
  );
  return new RegExp(`^${source}$`, 'is');
}

export function criterion(asked: SheetValue): (value: SheetValue) => boolean {
  if (asked instanceof SheetError) return (value) => value === asked;
  if (typeof asked !== 'string')
    return (value) => (asked === null ? value === 0 : sameKind(value, asked));
  const [, sign = '', rest = ''] = /^(<=|>=|<>|=|<|>)?(.*)$/s.exec(asked)!;
  const target = rest === '' ? '' : typedValue(rest).value;
  if (sign === '' || sign === '=' || sign === '<>') {
    const like = typeof target === 'string' ? pattern(target) : null;
    const same = (value: SheetValue): boolean =>
      target === ''
        ? value === null || (sign !== '=' && value === '')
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
const sameKind = (value: SheetValue, target: SheetValue): boolean =>
  value !== null &&
  !(value instanceof SheetError) &&
  (compareValues(value, target) === 0 ||
    (typeof value === 'string' &&
      typeof target === 'number' &&
      Number(value) === target &&
      value.trim() !== ''));

/** The places where every one of the pairs "cells, what is asked" holds. */
function passing(
  pairs: Args,
  run: FormulaRun,
): { readonly hits: number[]; readonly width: number } {
  need(pairs.length >= 2 && pairs.length % 2 === 0);
  let [hits, size, width]: [number[] | null, number, number] = [null, 0, 1];
  for (let at = 0; at < pairs.length; at += 2) {
    const range = run.all(pairs[at]!);
    need(range instanceof CellRange);
    const { asked, area } = range as CellRange;
    width = asked.c2 - asked.c1 + 1;
    const cells = (range as CellRange).grid();
    // The cells beyond the last filled one are empty; one of them can still be what is asked for.
    const height = area.r2 - area.r1 + 1;
    need(size === 0 || size === (asked.r2 - asked.r1 + 1) * width);
    size = (asked.r2 - asked.r1 + 1) * width;
    const test = criterion(run.one(pairs[at + 1]!));
    const last = Math.min(asked.r2 - asked.r1 + 1, Math.max(height, 0));
    const passes = (index: number): boolean =>
      test(cells[Math.floor(index / width)]?.[index % width] ?? null);
    hits = hits
      ? hits.filter(passes)
      : Array.from({ length: last * width }, (_, index) => index).filter(passes);
  }
  return { hits: hits ?? [], width };
}
function picked(
  node: FormulaNode,
  hits: readonly number[],
  width: number,
  run: FormulaRun,
): number[] {
  const range = run.all(node);
  need(range instanceof CellRange);
  const { calc, tab, asked } = range as CellRange;
  return hits.flatMap((index) => {
    const value = calc.value(tab, asked.r1 + Math.floor(index / width), asked.c1 + (index % width));
    if (value instanceof SheetError) throw value;
    return typeof value === 'number' ? [value] : [];
  });
}
/** SUMIF and its like: the cells to add up come last there, and first in SUMIFS. */
const ifOne =
  (act: (list: number[]) => number): SheetFunction =>
  ([range, asked, source], run) => {
    need(range !== undefined && asked !== undefined);
    const { hits, width } = passing([range!, asked!], run);
    return act(picked(source ?? range!, hits, width, run));
  };
const ifAll =
  (act: (list: number[]) => number): SheetFunction =>
  ([source, ...pairs], run) => {
    need(source !== undefined);
    const { hits, width } = passing(pairs, run);
    return act(picked(source!, hits, width, run));
  };

// ---- looking things up

function found(list: readonly SheetValue[], wanted: SheetValue, mode: number): number {
  if (wanted instanceof SheetError) throw wanted;
  if (mode === 0) {
    const like = typeof wanted === 'string' ? pattern(wanted) : null;
    return list.findIndex((item) =>
      like
        ? typeof item === 'string' && like.test(item)
        : item !== null && !(item instanceof SheetError) && compareValues(item, wanted) === 0,
    );
  }
  // The largest that is not above it in a rising list, or the smallest not below it in a falling one.
  let last = -1;
  for (let at = 0; at < list.length; at += 1) {
    const item = list[at]!;
    if (item === null || item instanceof SheetError || typeof item !== typeof wanted) continue;
    const by = compareValues(item, wanted);
    if (mode > 0 ? by <= 0 : by >= 0) last = at;
    else break;
  }
  return last;
}

const lookup =
  (across: boolean): SheetFunction =>
  ([wanted, table, index, near], run) => {
    need(wanted !== undefined && index !== undefined);
    const grid = run.grid(table);
    const place = Math.trunc(run.number(index)) - 1;
    need(place >= 0);
    need(place < (across ? grid.length : (grid[0]?.length ?? 0)), noRef);
    const list = across ? (grid[0] ?? []) : grid.map((row) => row[0] ?? null);
    const at = found(list, run.one(wanted!), run.truth(near, true) ? 1 : 0);
    need(at >= 0, missing);
    return (across ? grid[place]![at] : grid[at]![place]) ?? 0;
  };

const xlookup: SheetFunction = ([wanted, where, from, otherwise, mode], run) => {
  need(wanted !== undefined && from !== undefined);
  const grid = run.grid(where);
  const flat = grid.length === 1 ? grid[0]! : grid.map((row) => row[0] ?? null);
  const target = run.one(wanted!);
  const how = run.number(mode, 0);
  let at = found(flat, target, 0);
  if (at < 0 && (how === -1 || how === 1)) {
    const near = flat
      .map((item, index) => ({ item, index }))
      .filter(
        ({ item }) =>
          item !== null &&
          !(item instanceof SheetError) &&
          typeof item === typeof target &&
          (how === -1 ? compareValues(item, target) < 0 : compareValues(item, target) > 0),
      )
      .sort((a, b) => compareValues(a.item, b.item) * -how);
    at = near.at(-1)?.index ?? -1;
  }
  if (at < 0) {
    if (otherwise && otherwise.t !== 'none') return run.one(otherwise);
    throw missing;
  }
  const values = run.grid(from);
  return (grid.length === 1 && values.length === 1 ? values[0]![at] : values[at]?.[0]) ?? 0;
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
  need(wanted !== undefined);
  const grid = run.grid(where);
  const flat = grid.length === 1 ? grid[0]! : grid.map((row) => row[0] ?? null);
  const at = found(flat, run.one(wanted!), run.number(mode, 1));
  need(at >= 0, missing);
  return at + 1;
};

// ---- days

const dayOf = (value: SheetValue): number => {
  if (typeof value !== 'string') return asNumber(value);
  const typed = typedValue(value).value;
  need(typeof typed === 'number');
  return typed as number;
};
const day = (node: FormulaNode | undefined, run: FormulaRun): number => {
  need(node !== undefined);
  return dayOf(run.one(node!));
};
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
    node
      ? run
          .grid(node)
          .flatMap((row) => row.flatMap((item) => (item === null ? [] : [Math.floor(dayOf(item))])))
      : [],
  );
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

const cut = (text: string, from: number, to?: number): string => [...text].slice(from, to).join('');
const step = (value: number, by: number, round: (value: number) => number): number =>
  by === 0 ? 0 : roundTo(round(roundTo(value / by, 10)) * by, 10);

const rankOf =
  (middle: boolean): SheetFunction =>
  ([value, range, order], run) => {
    const list = numbers(range ? [range] : [], run);
    const own = run.number(value);
    const rising = run.number(order, 0) !== 0;
    const same = list.filter((item) => item === own).length;
    need(same > 0, missing);
    const before = list.filter((item) => (rising ? item < own : item > own)).length;
    return before + 1 + (middle ? (same - 1) / 2 : 0);
  };

const SUBTOTALS: Readonly<Record<number, string>> = {
  ...{ 1: 'AVERAGE', 2: 'COUNT', 3: 'COUNTA', 4: 'MAX', 5: 'MIN', 6: 'PRODUCT' },
  ...{ 7: 'STDEV', 8: 'STDEVP', 9: 'SUM', 10: 'VAR', 11: 'VARP' },
};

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
    const name = SUBTOTALS[Math.trunc(run.number(kind)) % 100];
    need(name !== undefined);
    return SHEET_FUNCTIONS[name!]!(rest, run);
  },
  AVERAGE: overNumbers(average),
  AVERAGEIF: ifOne(average),
  AVERAGEIFS: ifAll(average),
  COUNT: (args, run) => values(args, run).filter((item) => typeof item === 'number').length,
  COUNTA: (args, run) => values(args, run).filter((item) => item !== null).length,
  COUNTBLANK: ([range], run) => {
    need(range !== undefined);
    const value = run.all(range!);
    const all = run.grid(range).flat();
    const { r1, r2, c1, c2 } =
      value instanceof CellRange ? value.asked : { r1: 0, r2: 0, c1: 0, c2: 0 };
    return (
      (r2 - r1 + 1) * (c2 - c1 + 1) - all.filter((item) => item !== null && item !== '').length
    );
  },
  COUNTIF: ([range, asked], run) => {
    need(range !== undefined && asked !== undefined);
    return passing([range!, asked!], run).hits.length;
  },
  COUNTIFS: (args, run) => passing(args, run).hits.length,
  MAX: overNumbers((list) => list.reduce((most, item) => Math.max(most, item), list[0] ?? 0)),
  MIN: overNumbers((list) => list.reduce((least, item) => Math.min(least, item), list[0] ?? 0)),
  MAXIFS: ifAll((list) => list.reduce((most, item) => Math.max(most, item), list[0] ?? 0)),
  MINIFS: ifAll((list) => list.reduce((least, item) => Math.min(least, item), list[0] ?? 0)),
  MEDIAN: overNumbers((list) => percentile(list, 0.5)),
  MODE: overNumbers((list) => {
    const counts = new Map<number, number>();
    for (const item of list) counts.set(item, (counts.get(item) ?? 0) + 1);
    const most = Math.max(...counts.values());
    need(most > 1, missing);
    return list.find((item) => counts.get(item) === most)!;
  }),
  LARGE: ([range, at], run) => {
    const list = sorted(numbers([range!], run));
    return list[list.length - Math.trunc(run.number(at))] ?? noNumber;
  },
  SMALL: ([range, at], run) =>
    sorted(numbers([range!], run))[Math.trunc(run.number(at)) - 1] ?? noNumber,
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
  PERCENTILE: ([range, share], run) => percentile(numbers([range!], run), run.number(share)),
  'PERCENTILE.INC': ([range, share], run) => percentile(numbers([range!], run), run.number(share)),
  QUARTILE: ([range, part], run) => percentile(numbers([range!], run), run.number(part) / 4),
  'QUARTILE.INC': ([range, part], run) => percentile(numbers([range!], run), run.number(part) / 4),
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
  SQRT: ofNumber((value) => (value < 0 ? NaN : Math.sqrt(value))),
  EXP: ofNumber(Math.exp),
  LN: ofNumber((value) => (value <= 0 ? NaN : Math.log(value))),
  LOG10: ofNumber((value) => (value <= 0 ? NaN : Math.log10(value))),
  LOG: ([value, base], run) => {
    const [x, by] = [run.number(value), run.number(base, 10)];
    need(x > 0 && by > 0 && by !== 1, noNumber);
    return roundTo(Math.log(x) / Math.log(by), 14);
  },
  PI: () => Math.PI,
  POWER: ([a, b], run) => run.number(a) ** run.number(b),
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
    need(test !== undefined);
    const asked = run.all(test!);
    const isMany =
      Array.isArray(asked) ||
      (asked instanceof CellRange &&
        (asked.asked.r1 < asked.asked.r2 || asked.asked.c1 < asked.asked.c2));
    // One or the other for each of many, as in =SUM(IF(A1:A9>0,A1:A9)).
    if (isMany)
      return run.each(
        [asked, yes ? run.all(yes) : true, no ? run.all(no) : false],
        (passes = null, then = null, otherwise = null) => (asTruth(passes) ? then : otherwise),
      );
    const chosen = run.truth(test) ? yes : no;
    return chosen ? run.one(chosen) : run.truth(test);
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
    need(wanted !== undefined);
    const grid = run.grid(where);
    const flat = grid.length === 1 ? grid[0]! : grid.map((row) => row[0] ?? null);
    const at = found(flat, run.one(wanted!), 1);
    need(at >= 0, missing);
    const source = from ? run.grid(from) : grid;
    return (source.length === 1 ? source[0]![at] : source[at]!.at(from ? 0 : -1)) ?? 0;
  },
  INDEX: index,
  MATCH: placeIn,
  CHOOSE: ([at, ...rest], run) => {
    const chosen = rest[Math.trunc(run.number(at)) - 1];
    need(chosen !== undefined);
    return run.one(chosen!);
  },
  ROW: ([a], run) => (a ? cornerOf(a, run).r1 : run.r) + 1,
  COLUMN: ([a], run) => (a ? cornerOf(a, run).c1 : run.c) + 1,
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
  LEFT: ([a, count], run) => cut(run.text(a), 0, run.number(count, 1)),
  RIGHT: ([a, count], run) => {
    const [text, last] = [run.text(a), run.number(count, 1)];
    return last <= 0 ? '' : cut(text, Math.max(0, [...text].length - last));
  },
  MID: ([a, from, count], run) => {
    const start = run.number(from) - 1;
    need(start >= 0);
    return cut(run.text(a), start, start + run.number(count));
  },
  LOWER: ofText((text) => text.toLowerCase()),
  UPPER: ofText((text) => text.toUpperCase()),
  PROPER: ofText((text) =>
    text.toLowerCase().replace(/(?<![\p{L}'])\p{L}/gu, (letter) => letter.toUpperCase()),
  ),
  TRIM: ofText((text) => text.trim().replace(/ +/g, ' ')),
  CLEAN: ofText((text) => text.replace(/[\u0000-\u001f]/g, '')),
  VALUE: ofText((text) => {
    const { value } = typedValue(text);
    return typeof value === 'number' ? value : noValue;
  }),
  EXACT: ([a, b], run) => run.text(a) === run.text(b),
  REPT: ([a, count], run) => {
    const [text, times] = [run.text(a), Math.trunc(run.number(count))];
    need(times >= 0 && text.length * times <= 8000);
    return text.repeat(times);
  },
  CONCAT: (args, run) => values(args, run).map(asText).join(''),
  CONCATENATE: (args, run) => args.map((arg) => run.text(arg)).join(''),
  TEXTJOIN: ([by, skip, ...rest], run) => {
    const all = values(rest, run).map(asText);
    return (run.truth(skip, true) ? all.filter((text) => text !== '') : all).join(run.text(by, ''));
  },
  FIND: ([wanted, within, from], run) =>
    placeOf(run.text(wanted), run.text(within), run.number(from, 1)),
  SEARCH: ([wanted, within, from], run) =>
    placeOf(run.text(wanted).toLowerCase(), run.text(within).toLowerCase(), run.number(from, 1)),
  SUBSTITUTE: ([a, before, after, which], run) => {
    const [text, old, next] = [run.text(a), run.text(before), run.text(after)];
    if (old === '') return text;
    if (!which) return text.replaceAll(old, next);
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
    need(value !== undefined);
    const shown = run.one(value!);
    if (shown instanceof SheetError) throw shown;
    return formatValue(shown, run.text(code)).text;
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
    const how = run.number(kind, 1);
    return how === 2 ? ((at + 6) % 7) + 1 : how === 3 ? (at + 6) % 7 : at + 1;
  },
  WEEKNUM: ([a, kind], run) => {
    const serial = Math.floor(day(a, run));
    const first = daySerial(dayParts(serial).year, 1, 1);
    const lead = (dayParts(first).weekday + (run.number(kind, 1) === 2 ? 6 : 0)) % 7;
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
  NPER: ([rate, paid, now, later], run) => {
    const [by, each, start] = [run.number(rate), run.number(paid), run.number(now)];
    const end = run.number(later, 0);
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
  RATE: ([count, paid, now, later], run) => {
    const [n, each, start, end] = [
      ...[run.number(count), run.number(paid), run.number(now), run.number(later, 0)],
    ] as [number, number, number, number];
    return rateOf(
      (rate) =>
        Math.abs(rate) < 1e-12
          ? start + each * n + end
          : start * (1 + rate) ** n + (each * ((1 + rate) ** n - 1)) / rate + end,
      0.1,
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
  need(value !== undefined && otherwise !== undefined);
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
  const all = args.flatMap((arg) => {
    const value = run.all(arg);
    if (value instanceof CellRange || Array.isArray(value))
      // Words within cells say nothing here.
      return run
        .grid(arg)
        .flat()
        .flatMap((item) => (item === null || typeof item === 'string' ? [] : [asTruth(item)]));
    return [asTruth(value)];
  });
  need(all.length > 0);
  return all;
}
function placeOf(wanted: string, within: string, from: number): number {
  const [letters, start] = [[...within], Math.trunc(from) - 1];
  need(start >= 0 && start <= letters.length);
  const at = letters.slice(start).join('').indexOf(wanted);
  need(at >= 0);
  return [...letters.slice(start).join('').slice(0, at)].length + start + 1;
}
function cornerOf(node: FormulaNode | undefined, run: FormulaRun): CellRange['asked'] {
  need(node !== undefined);
  const value = run.all(node!);
  if (value instanceof CellRange) return value.asked;
  const grid = Array.isArray(value) ? value : [[value]];
  return { r1: 0, c1: 0, r2: grid.length - 1, c2: (grid[0]?.length ?? 1) - 1 };
}

export const isSheetFunction = (name: string): boolean => name.toUpperCase() in SHEET_FUNCTIONS;
