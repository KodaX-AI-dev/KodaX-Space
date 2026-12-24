// What rules and filters come to: which cells stand out, and which rows are out of sight.

import { compareValues, SheetCalc } from './sheet-calc.js';
import { SheetError, typedValue, type SheetValue } from './sheet-format.js';
import { isInside, parseArea, type Area } from './sheet-refs.js';
import { sheetColor, sheetStyle, type SheetStyle } from './sheet-styles.js';
import type { SheetRule, SheetTab, SheetTest } from './sheets.js';

/** Days and numbers may be written as people write them; "=" makes it a formula. */
function wanted(calc: SheetCalc, tab: number, value: string | number | undefined): SheetValue {
  if (typeof value !== 'string') return value ?? null;
  return value.startsWith('=') ? calc.read(value.slice(1), tab) : typedValue(value).value;
}

/** Whether a value passes; `all` are the values it stands among. */
export function sheetTest(
  calc: SheetCalc,
  tab: number,
  test: SheetTest,
  all: () => readonly SheetValue[],
): (value: SheetValue, shown: () => string) => boolean {
  const target = wanted(calc, tab, test.value);
  const numbers = (): number[] => all().filter((item): item is number => typeof item === 'number');
  const isAlike = (value: SheetValue): boolean =>
    value !== null && !(value instanceof SheetError) && typeof value === typeof target;
  switch (test.is) {
    case 'empty':
      return (value) => value === null || value === '';
    case 'filled':
      return (value) => value !== null && value !== '';
    case 'contains':
    case 'without': {
      const words = String(test.value ?? '').toLowerCase();
      return (_, shown) => shown().toLowerCase().includes(words) === (test.is === 'contains');
    }
    case 'between': {
      const to = wanted(calc, tab, test.to);
      return (value) =>
        isAlike(value) && compareValues(value, target) >= 0 && compareValues(value, to) <= 0;
    }
    case 'twice': {
      const counts = new Map<string, number>();
      const key = (value: SheetValue): string => `${typeof value}:${String(value).toLowerCase()}`;
      for (const item of all())
        if (item !== null && item !== '') counts.set(key(item), (counts.get(key(item)) ?? 0) + 1);
      return (value) => value !== null && (counts.get(key(value)) ?? 0) > 1;
    }
    case 'top':
    case 'bottom': {
      const list = numbers().sort((a, b) => (test.is === 'top' ? b - a : a - b));
      const last = list[Math.max(1, Math.trunc(Number(target) || 10)) - 1] ?? list.at(-1);
      return (value) =>
        typeof value === 'number' &&
        last !== undefined &&
        (test.is === 'top' ? value >= last : value <= last);
    }
    case 'above':
    case 'below': {
      const list = numbers();
      const middle = list.reduce((sum, item) => sum + item, 0) / (list.length || 1);
      return (value) =>
        typeof value === 'number' && (test.is === 'above' ? value > middle : value < middle);
    }
    case 'eq':
      return (value) => value !== null && compareValues(value, target) === 0;
    case 'ne':
      return (value) => value !== null && compareValues(value, target) !== 0;
    default: {
      const passes = {
        gt: (by: number) => by > 0,
        ge: (by: number) => by >= 0,
        lt: (by: number) => by < 0,
        le: (by: number) => by <= 0,
      }[test.is];
      return (value) => isAlike(value) && passes(compareValues(value, target));
    }
  }
}

function valuesOf(calc: SheetCalc, tab: number, area: Area): SheetValue[] {
  const values: SheetValue[] = [];
  const cells = calc.book.tabs[tab]!.cells;
  for (let r = area.r1; r <= Math.min(area.r2, cells.length - 1); r += 1)
    for (let c = area.c1; c <= Math.min(area.c2, cells[r]!.length - 1); c += 1)
      values.push(calc.value(tab, r, c));
  return values;
}

/** What the rules make of a cell. */
export interface RuledLook {
  readonly bold?: true;
  readonly strike?: true;
  readonly color?: string;
  readonly fill?: string;
  /** How much of the cell a bar fills, from 0 to 1, and its color. */
  readonly bar?: { readonly share: number; readonly color: string };
}

/** The color some way along from one to the next. */
export function mixedColor(colors: readonly string[], share: number): string {
  const along = Math.max(0, Math.min(1, share)) * (colors.length - 1);
  const at = Math.min(colors.length - 2, Math.floor(along));
  const parts = (color: string): number[] =>
    [1, 3, 5].map((from) => parseInt(color.slice(from, from + 2), 16));
  const [from, to] = [parts(colors[at]!), parts(colors[at + 1]!)];
  return `#${from
    .map((part, i) =>
      Math.round(part + (to[i]! - part) * (along - at))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

type Ruled = (r: number, c: number) => RuledLook | null;
function ruleLook(calc: SheetCalc, tab: number, rule: SheetRule, style: SheetStyle): Ruled {
  const area = parseArea(rule.range)!;
  let known: readonly SheetValue[] | null = null;
  const all = (): readonly SheetValue[] => (known ??= valuesOf(calc, tab, area));
  const colors = rule.scale?.map((color) => sheetColor(color, style));
  if (colors || rule.bar) {
    let ends: readonly [number, number] | null = null;
    return (r, c) => {
      const value = calc.value(tab, r, c);
      if (typeof value !== 'number') return null;
      if (!ends) {
        const numbers = all().filter((item): item is number => typeof item === 'number');
        const least = numbers.reduce((a, b) => Math.min(a, b), Infinity);
        const most = numbers.reduce((a, b) => Math.max(a, b), -Infinity);
        ends = [least, most];
      }
      const [least, most] = ends;
      if (!colors) {
        const from = Math.min(0, least);
        const share = most === from ? 0 : (value - from) / (most - from);
        return { bar: { share, color: sheetColor(rule.bar!, style) } };
      }
      return { fill: mixedColor(colors, most === least ? 1 : (value - least) / (most - least)) };
    };
  }
  if (!rule.when || !rule.look) return () => null;
  const test = sheetTest(calc, tab, rule.when, all);
  const { color, fill, bold, strike } = rule.look;
  const look: RuledLook = {
    ...(bold ? { bold } : {}),
    ...(strike ? { strike } : {}),
    ...(color ? { color: sheetColor(color, style) } : {}),
    ...(fill ? { fill: sheetColor(fill, style) } : {}),
  };
  return (r, c) => (test(calc.value(tab, r, c), () => calc.shown(tab, r, c).text) ? look : null);
}

/** What the rules of a table make of each cell. The first one that says something about it counts. */
export function ruledLooks(calc: SheetCalc, tab: number): Ruled {
  const { rules = [] } = calc.book.tabs[tab]!;
  if (rules.length === 0) return () => null;
  const style = sheetStyle(calc.book.style);
  const each = rules.map((rule) => ({
    area: parseArea(rule.range)!,
    look: ruleLook(calc, tab, rule, style),
  }));
  return (r, c) => {
    let found: RuledLook | null = null;
    for (const { area, look } of each) {
      if (!isInside(area, r, c)) continue;
      const next = look(r, c);
      if (next) found = found ? { ...next, ...(found as RuledLook) } : next;
    }
    return found;
  };
}

/** The rows a filter keeps out of sight, and those that were hidden by hand. */
export function hiddenRows(calc: SheetCalc, at: number): ReadonlySet<number> {
  const byHand = Object.entries(calc.book.tabs[at]!.heights ?? {});
  return new Set([
    ...byHand.flatMap(([r, height]) => (height === 0 ? [Number(r)] : [])),
    ...filteredRows(calc, at),
  ]);
}

/** Only those a filter keeps out of sight. What is done to a selection leaves them alone. */
export function filteredRows(calc: SheetCalc, at: number): ReadonlySet<number> {
  const tab = calc.book.tabs[at]!;
  const hidden = new Set<number>();
  if (!tab.filter?.by) return hidden;
  const area = parseArea(tab.filter.range)!;
  for (const [column, { only, when }] of Object.entries(tab.filter.by)) {
    const c = Number(column);
    const words = only && new Set(only);
    const test =
      when &&
      sheetTest(calc, at, when, () =>
        valuesOf(calc, at, { ...area, r1: area.r1 + 1, c1: c, c2: c }),
      );
    for (let r = area.r1 + 1; r <= area.r2; r += 1) {
      if (hidden.has(r)) continue;
      const shown = (): string => calc.shown(at, r, c).text;
      if ((words && !words.has(shown())) || (test && !test(calc.value(at, r, c), shown)))
        hidden.add(r);
    }
  }
  return hidden;
}

/** The different words in a column below a filter, with how often each is there. */
export function filterWords(
  calc: SheetCalc,
  at: number,
  c: number,
): readonly { readonly text: string; readonly count: number }[] {
  const area = parseArea(calc.book.tabs[at]!.filter!.range)!;
  const counts = new Map<string, { count: number; value: SheetValue }>();
  for (let r = area.r1 + 1; r <= area.r2; r += 1) {
    const { text } = calc.shown(at, r, c);
    const known = counts.get(text);
    if (known) known.count += 1;
    else counts.set(text, { count: 1, value: calc.value(at, r, c) });
  }
  return [...counts]
    .sort(([, a], [, b]) =>
      a.value === null ? 1 : b.value === null ? -1 : compareValues(a.value, b.value),
    )
    .map(([text, { count }]) => ({ text, count }));
}

/** The names and numbers a chart draws, as they are now. */
export interface ChartData {
  readonly names: readonly string[];
  readonly series: readonly {
    readonly name: string;
    readonly values: readonly number[];
    readonly format?: string;
  }[];
}
export function chartData(
  calc: SheetCalc,
  at: number,
  chart: NonNullable<SheetTab['charts']>[number],
): ChartData {
  const cells = (source: string): readonly (readonly [number, number, number])[] => {
    const range = calc.place(source, at);
    if (!range) return [];
    const { r1, r2, c1, c2 } = range.area;
    const hidden = hiddenRows(calc, range.tab);
    const places: [number, number, number][] = [];
    for (let r = r1; r <= r2; r += 1)
      if (!hidden.has(r)) for (let c = c1; c <= c2; c += 1) places.push([range.tab, r, c]);
    return places.slice(0, 500);
  };
  const names = cells(chart.names).map((place) => calc.shown(...place).text);
  const series = chart.series.map(({ name, values }) => {
    const places = cells(values);
    const numbers = places.map((place) => calc.value(...place));
    const format = places[0] && calc.formatAt(...places[0]);
    const [from] = name.startsWith('=') ? cells(name.slice(1)) : [];
    return {
      name: from ? calc.shown(...from).text : name.replace(/^=.*/, ''),
      values: numbers.map((value) => (typeof value === 'number' ? value : 0)),
      ...(format ? { format } : {}),
    };
  });
  return { names, series };
}
