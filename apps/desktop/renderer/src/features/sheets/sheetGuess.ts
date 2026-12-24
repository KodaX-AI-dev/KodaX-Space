// What a chart of some cells would most likely show: names in the first column, numbers beside them.

import {
  areaName,
  cellName,
  isDateFormat,
  lookOf,
  type Area,
  type SheetCalc,
  type SheetChange,
} from '@kodax-space/space-ipc-schema';
import { regionAround } from './sheetGeometry.js';

type ChartChange = Extract<SheetChange, { op: 'chart' }>['chart'];

export function guessChart(calc: SheetCalc, at: number, selected: Area): ChartChange | null {
  const tab = calc.book.tabs[at]!;
  const isOne = selected.r1 === selected.r2 && selected.c1 === selected.c2;
  const area = isOne ? regionAround(tab, selected.r1, selected.c1) : selected;
  const r2 = Math.min(area.r2, tab.cells.length - 1);
  const c2 = Math.min(
    area.c2,
    Math.max(...tab.cells.slice(area.r1, r2 + 1).map((row) => row.length)) - 1,
  );
  const isAmount = (r: number, c: number): boolean =>
    typeof calc.value(at, r, c) === 'number' && !isDateFormat(calc.formatAt(at, r, c));
  // A title above the table is one cell with nothing beside it.
  let first = area.r1;
  const filledIn = (r: number): number => {
    let count = 0;
    for (let c = area.c1; c <= c2; c += 1) if (calc.value(at, r, c) !== null) count += 1;
    return count;
  };
  while (first < r2 && c2 > area.c1 && filledIn(first) < 2) first += 1;
  let hasNames = false;
  for (let c = area.c1; c <= c2; c += 1)
    if (typeof calc.value(at, first, c) === 'string') hasNames = true;
  for (let c = area.c1; c <= c2; c += 1) if (isAmount(first, c)) hasNames = false;
  const start = hasNames ? first + 1 : first;
  // The row of totals would dwarf the rest.
  const last =
    r2 > start + 1 &&
    lookOf(calc.book, tab.cells[r2]?.[area.c1]).bold &&
    !lookOf(calc.book, tab.cells[r2 - 1]?.[area.c1]).bold
      ? r2 - 1
      : r2;
  const columns = Array.from({ length: Math.max(0, c2 - area.c1 + 1) }, (_, i) => area.c1 + i);
  const amounts = columns.filter((c) => {
    let count = 0;
    for (let r = start; r <= last; r += 1) if (isAmount(r, c)) count += 1;
    return count > 0 && count * 2 >= last - start + 1;
  });
  const names = columns.find((c) => !amounts.includes(c)) ?? columns[0]!;
  const series = amounts.filter((c) => c !== names).slice(0, 4);
  if (series.length === 0 || last < start) return null;
  const down = (c: number): string => areaName({ r1: start, r2: last, c1: c, c2: c });
  const isOverTime =
    /[月年日季周]|\d{4}|jan|mon|week|q\d/i.test(calc.shown(at, start, names).text) &&
    last - start >= 3;
  return {
    kind: isOverTime ? 'line' : 'bar',
    names: down(names),
    series: series.map((c) => ({
      name: hasNames ? `=${cellName(first, c)}` : `${c - names}`,
      values: down(c),
    })),
    ...(hasNames && series.length === 1 ? { title: calc.shown(at, first, series[0]!).text } : {}),
    ...{ w: 460, h: 280 },
  };
}
