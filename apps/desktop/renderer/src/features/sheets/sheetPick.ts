// What is selected in a table, and how it changes with the keys.

import {
  areaOf,
  cellName,
  holds,
  isWholeColumns,
  isWholeRows,
  joinAreas,
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  mergeAt,
  overlap,
  parseArea,
  type Area,
  type CellAt,
  type SheetTab,
} from '@kodax-space/space-ipc-schema';
import type { Geometry, Track } from './sheetGeometry.js';

export interface SheetPick {
  readonly area: Area;
  /** The cell that takes what is typed. */
  readonly active: CellAt;
  /** The corner that moves when the selection grows. */
  readonly far: CellAt;
}

/** An area as large as it has to be for every joined cell in it to be in it as a whole. */
export function covering(tab: SheetTab, area: Area): Area {
  let next = area;
  for (let again = true; again; ) {
    again = false;
    for (const merge of tab.merges ?? []) {
      const joined = parseArea(merge)!;
      if (!overlap(joined, next) || holds(next, joined)) continue;
      next = joinAreas(next, joined);
      again = true;
    }
  }
  return next;
}

export function pickOne(tab: SheetTab, at: CellAt): SheetPick {
  const area = covering(tab, areaOf(at));
  const active = { r: area.r1, c: area.c1 };
  return { area, active, far: { r: area.r2, c: area.c2 } };
}
export const pickArea = (tab: SheetTab, area: Area, active?: CellAt): SheetPick => ({
  area: covering(tab, area),
  active: active ?? { r: area.r1, c: area.c1 },
  far: { r: area.r2, c: area.c2 },
});
export function pickTo(tab: SheetTab, pick: SheetPick, far: CellAt): SheetPick {
  return { ...pick, area: covering(tab, areaOf(pick.active, far)), far };
}
export const wholeRows = (from: number, to: number): Area => ({
  ...{ r1: Math.min(from, to), r2: Math.max(from, to), c1: 0, c2: MAX_SHEET_COLUMNS - 1 },
});
export const wholeColumns = (from: number, to: number): Area => ({
  ...{ c1: Math.min(from, to), c2: Math.max(from, to), r1: 0, r2: MAX_SHEET_ROWS - 1 },
});

/** Whole columns or rows that are selected, with one more or less of them; null for cells. */
export function widened({ area, active }: SheetPick, way: Way): SheetPick | null {
  const by = way === 'up' || way === 'left' ? -1 : 1;
  const isAcross = way === 'left' || way === 'right';
  if (isAcross ? !isWholeColumns(area) : !isWholeRows(area)) return null;
  const [from, first, last] = isAcross
    ? [active.c, area.c1, area.c2]
    : [active.r, area.r1, area.r2];
  const most = (isAcross ? MAX_SHEET_COLUMNS : MAX_SHEET_ROWS) - 1;
  const to = Math.max(0, Math.min(most, (from === first ? last : first) + by));
  const next = isAcross ? wholeColumns(from, to) : wholeRows(from, to);
  return { area: next, active, far: isAcross ? { r: 0, c: to } : { r: to, c: 0 } };
}

export type Way = 'up' | 'down' | 'left' | 'right';
export const ARROWS: Readonly<Record<string, Way>> = {
  ...{ ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' },
};

/** The cell beside one, past hidden and joined ones; as far as the filled cells go with `far`. */
export function cellBeside(
  tab: SheetTab,
  { rows, columns }: Geometry,
  from: CellAt,
  way: Way,
  far = false,
): CellAt {
  const by = way === 'up' || way === 'left' ? -1 : 1;
  const isRow = way === 'up' || way === 'down';
  const track: Track = isRow ? rows : columns;
  const next = (at: CellAt): CellAt => {
    const place = track.step(isRow ? at.r : at.c, by);
    return isRow ? { ...at, r: place } : { ...at, c: place };
  };
  const filled = (at: CellAt): boolean => {
    const cell = tab.cells[at.r]?.[at.c];
    return cell?.v !== undefined || cell?.f !== undefined;
  };
  const same = (a: CellAt, b: CellAt): boolean => a.r === b.r && a.c === b.c;
  if (!far) {
    const joined = covering(tab, areaOf(from));
    const edge = {
      r: way === 'up' ? joined.r1 : way === 'down' ? joined.r2 : from.r,
      c: way === 'left' ? joined.c1 : way === 'right' ? joined.c2 : from.c,
    };
    return next(edge);
  }
  // To the end of the filled cells, or over the empty ones to where the next begin.
  let at = next(from);
  if (same(at, from)) return from;
  const runs = filled(from) && filled(at);
  for (;;) {
    const beyond = next(at);
    if (same(beyond, at)) return at;
    if (runs ? !filled(beyond) : filled(at)) return at;
    at = beyond;
  }
}

/** The next cell within a selection of several, row by row or column by column. */
export function nextWithin(
  tab: SheetTab,
  pick: SheetPick,
  geometry: Geometry,
  down: boolean,
  back: boolean,
): CellAt {
  const { area, active } = pick;
  const by = back ? -1 : 1;
  const [rows, columns] = [area.r2 - area.r1 + 1, area.c2 - area.c1 + 1];
  let place = down
    ? (active.c - area.c1) * rows + active.r - area.r1
    : (active.r - area.r1) * columns + active.c - area.c1;
  for (let tries = 0; tries < rows * columns; tries += 1) {
    place = (place + by + rows * columns) % (rows * columns);
    const at = down
      ? { r: area.r1 + (place % rows), c: area.c1 + Math.floor(place / rows) }
      : { r: area.r1 + Math.floor(place / columns), c: area.c1 + (place % columns) };
    // Of joined cells only the first one takes anything.
    const joined = mergeAt(tab, at.r, at.c);
    const isBehind = joined !== null && (joined.r1 !== at.r || joined.c1 !== at.c);
    if (!isBehind && geometry.rows.size(at.r) > 0 && geometry.columns.size(at.c) > 0) return at;
  }
  return active;
}

export const isOneCell = (tab: SheetTab, { area, active }: SheetPick): boolean =>
  holds(covering(tab, areaOf(active)), area);
export const nameOfPick = (tab: SheetTab, pick: SheetPick, name: string): string =>
  isOneCell(tab, pick) ? cellName(pick.active.r, pick.active.c) : name;
