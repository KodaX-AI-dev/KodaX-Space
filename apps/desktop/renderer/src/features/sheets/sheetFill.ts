// Pulling cells on by the corner: numbers and days go on counting, lists go on, formulas follow.

import {
  cellName,
  copiedFormula,
  isDateFormat,
  roundTo,
  type Area,
  type LooseCell,
  type SheetBook,
  type SheetChange,
  type SheetTab,
} from '@kodax-space/space-ipc-schema';
import { looseCell } from './sheetDrafts.js';

const LISTS: readonly (readonly string[])[] = [
  [
    '一月',
    '二月',
    '三月',
    '四月',
    '五月',
    '六月',
    '七月',
    '八月',
    '九月',
    '十月',
    '十一月',
    '十二月',
  ],
  ['周一', '周二', '周三', '周四', '周五', '周六', '周日'],
  ['星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日'],
  ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'],
  ['第一季度', '第二季度', '第三季度', '第四季度'],
  ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
  ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸'],
];

/** What comes `by` places after the last of these, or before the first when `by` is negative. */
export function nextInLine(cells: readonly (LooseCell | null)[], by: number): LooseCell | null {
  const at = by > 0 ? cells.length - 1 + by : by;
  const again = cells[((at % cells.length) + cells.length) % cells.length] ?? null;
  const values = cells.map((cell) => cell?.v);
  if (!again || again.f !== undefined || cells.some((cell) => cell?.f !== undefined)) return again;
  if (values.every((value): value is number => typeof value === 'number')) {
    const isDay = isDateFormat(again.look?.format);
    // One number is repeated, two or more say how far it is from one to the next.
    if (values.length === 1 && !isDay) return again;
    const step = values.length === 1 ? 1 : (values.at(-1)! - values[0]!) / (values.length - 1);
    const even = values.every((value, i) => Math.abs(values[0]! + step * i - value) < 1e-9);
    if (!even) return again;
    return { ...again, v: roundTo(values[0]! + step * at, 10) };
  }
  if (!values.every((value): value is string => typeof value === 'string')) return again;
  const list = LISTS.find((words) => values.every((value) => words.includes(value)));
  if (list) {
    const places = values.map((value) => list.indexOf(value));
    const step = places.length > 1 ? places[1]! - places[0]! || 1 : 1;
    const place = places[0]! + step * at;
    return { ...again, v: list[((place % list.length) + list.length) % list.length]! };
  }
  // "第1周", "2026 年 3 月", "A-007": the last number in the words goes on counting.
  const parts = values.map((value) => /^(.*?)(\d+)(\D*)$/s.exec(value));
  const [first] = parts;
  if (!first || !parts.every((part) => part && part[1] === first[1] && part[3] === first[3]))
    return again;
  const numbers = parts.map((part) => Number(part![2]));
  const step = numbers.length > 1 ? numbers[1]! - numbers[0]! : 1;
  const next = numbers[0]! + step * at;
  if (next < 0) return again;
  return { ...again, v: `${first[1]}${String(next).padStart(first[2]!.length, '0')}${first[3]}` };
}

/** The changes that carry the cells of `from` on over the rest of `to`, which it is part of. */
export function fillChanges(
  book: SheetBook,
  tab: SheetTab,
  from: Area,
  to: Area,
): readonly SheetChange[] {
  const isDown = to.r1 !== from.r1 || to.r2 !== from.r2;
  const cellAt = (r: number, c: number): LooseCell | null => looseCell(book, tab.cells[r]?.[c]);
  const target = isDown
    ? {
        ...from,
        r1: to.r1 < from.r1 ? to.r1 : from.r2 + 1,
        r2: to.r1 < from.r1 ? from.r1 - 1 : to.r2,
      }
    : {
        ...from,
        c1: to.c1 < from.c1 ? to.c1 : from.c2 + 1,
        c2: to.c1 < from.c1 ? from.c1 - 1 : to.c2,
      };
  const size = isDown ? from.r2 - from.r1 + 1 : from.c2 - from.c1 + 1;
  const lines = new Map<number, readonly (LooseCell | null)[]>();
  const lineOf = (across: number): readonly (LooseCell | null)[] => {
    const known = lines.get(across);
    if (known) return known;
    const line = Array.from({ length: size }, (_, at) =>
      isDown ? cellAt(from.r1 + at, across) : cellAt(across, from.c1 + at),
    );
    lines.set(across, line);
    return line;
  };
  const cells = Array.from({ length: target.r2 - target.r1 + 1 }, (_, y) =>
    Array.from({ length: target.c2 - target.c1 + 1 }, (__, x) => {
      const [r, c] = [target.r1 + y, target.c1 + x];
      const line = lineOf(isDown ? c : r);
      const place = isDown ? r - from.r1 : c - from.c1;
      const by = place < 0 ? place : place - size + 1;
      const next = nextInLine(line, by);
      if (next?.f === undefined) return next;
      const source = ((place % size) + size) % size;
      const [rows, columns] = isDown ? [place - source, 0] : [0, place - source];
      return { ...next, f: copiedFormula(next.f, rows, columns) };
    }),
  );
  if (cells.length === 0 || cells[0]!.length === 0) return [];
  return [{ op: 'put', tab: tab.id, at: cellName(target.r1, target.c1), cells }];
}
