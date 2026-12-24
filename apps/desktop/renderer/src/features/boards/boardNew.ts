// Things as they are when they are new.

import {
  areaAround,
  itemsIn,
  withoutAuto,
  withRoomFor,
  type BoardBoxed,
  type BoardColor,
  type BoardItem,
  type BoardOf,
  type BoardShape,
  type BoardSide,
} from '@kodax-space/space-ipc-schema';
import { besideItem, type Spot } from './boardGeometry.js';

export type BoardTool =
  | 'select'
  | 'hand'
  | 'note'
  | 'text'
  | 'shape'
  | 'line'
  | 'section'
  | 'pen'
  | 'marker'
  | 'eraser'
  | 'comment';

const DIAMOND = { w: 168, h: 108 } as const;
export const shapeSize = (shape: BoardShape): { readonly w: number; readonly h: number } =>
  ['diamond', 'triangle', 'star', 'hexagon', 'cloud', 'ellipse'].includes(shape)
    ? DIAMOND
    : shape === 'cylinder'
      ? { w: 148, h: 96 }
      : { w: 168, h: 64 };
export const NOTE_SIZE = { w: 172, h: 112 } as const;
export const SECTION_SIZE = { w: 640, h: 380 } as const;

const around = (at: Spot, { w, h }: { readonly w: number; readonly h: number }) => ({
  ...{ x: Math.round(at.x - w / 2), y: Math.round(at.y - h / 2) },
  ...{ w, h },
});
export const newNote = (id: string, at: Spot, color: BoardColor): BoardOf<'note'> => ({
  ...{ type: 'note', id, text: '', color },
  ...around(at, NOTE_SIZE),
});
export const newShape = (
  id: string,
  at: Spot,
  shape: BoardShape,
  color: BoardColor,
): BoardOf<'shape'> => ({
  ...{ type: 'shape', id, shape, text: '', color, fill: 'soft' },
  ...around(at, shapeSize(shape)),
});
/** Its corner where the pointer is, and its first line at that height. */
export const newText = (id: string, at: Spot): BoardOf<'text'> => ({
  ...{ type: 'text', id, text: '', x: Math.round(at.x), y: Math.round(at.y - 13) },
  ...{ w: 20, h: 26, size: 18 },
});
export const newTable = (
  id: string,
  at: Spot,
  rows: number,
  columns: number,
): BoardOf<'table'> => ({
  ...{ type: 'table', id },
  rows: Array.from({ length: rows }, () => Array<string>(columns).fill('')),
  ...around(at, { w: columns * 128, h: rows * 40 }),
});

/** Made by hand: a name the agent, who counts, never gives to something else meanwhile. */
export const newId = (): string => `h${crypto.randomUUID().slice(0, 12)}`;

/** What more can be pulled out of. */
export const canGrow = (item: BoardItem): item is BoardBoxed =>
  !item.locked && !['line', 'section', 'pen', 'text'].includes(item.type);

/** Another thing of the same kind, tied to the one it was pulled from. */
export function grownFrom(
  from: BoardBoxed,
  side: BoardSide,
  items: readonly BoardItem[],
  color: BoardColor,
  at?: Spot,
): { readonly id: string; readonly items: BoardItem[] } {
  const area = areaAround(items, from.id);
  const isAlike = from.type === 'note' || from.type === 'shape';
  const size = isAlike ? { w: from.w, h: from.h } : shapeSize('round');
  const place = at
    ? { x: Math.round(at.x - size.w / 2), y: Math.round(at.y - size.h / 2) }
    : besideItem(from, side, size, area ? itemsIn(items, area) : items);
  const id = newId();
  const {
    locked: _locked,
    group: _group,
    ...like
  } = isAlike ? { ...from, text: '' } : newShape(id, place, 'round', color);
  const line: BoardOf<'line'> = {
    ...{ type: 'line', id: newId(), to: { item: id } },
    from: { item: from.id, ...(at ? {} : { side }) },
  };
  const next = { ...like, id, ...place, ...size } as BoardItem;
  // Dropped somewhere by hand it stays just there; otherwise its area makes room for it.
  if (!area || area.locked || at) return { id, items: [next, line] };
  const known = new Set<BoardItem>(items);
  const all = withRoomFor([...items, next], area, id);
  return { id, items: [...all.filter((item) => !known.has(item)), line] };
}

/** Copies under other names, with the lines among them; lines to something else are left out. */
export function copiesOf(items: readonly BoardItem[], by: Spot): BoardItem[] {
  const names = new Map(items.map((item) => [item.id, newId()]));
  const groups = new Map<string, string>();
  const moved = (end: BoardOf<'line'>['from']): BoardOf<'line'>['from'] | null => {
    if (!('item' in end)) return { x: end.x + by.x, y: end.y + by.y };
    const item = names.get(end.item);
    return item ? { ...end, item } : null;
  };
  return items.flatMap((item): BoardItem[] => {
    const { locked: _locked, group, ...rest } = withoutAuto(item);
    if (group && !groups.has(group)) groups.set(group, newId());
    const own = {
      ...rest,
      id: names.get(item.id)!,
      ...(group ? { group: groups.get(group)! } : {}),
    } as BoardItem;
    if (own.type !== 'line') return [{ ...own, x: own.x + by.x, y: own.y + by.y }];
    const [from, to] = [moved(own.from), moved(own.to)];
    return from && to ? [{ ...own, from, to }] : [];
  });
}

/** Fewer points, without the line looking any different. */
export function thinned(points: readonly number[], least: number): number[] {
  const kept = points.slice(0, 2);
  for (let at = 2; at < points.length; at += 2) {
    const [x, y] = [points[at]!, points[at + 1]!];
    const isLast = at === points.length - 2;
    if (isLast || Math.hypot(x - kept.at(-2)!, y - kept.at(-1)!) >= least) kept.push(x, y);
  }
  return kept;
}
const MOST_POINTS = 6000;
/** What was drawn by hand, as an item with a box around it. */
export function penItem(
  id: string,
  given: readonly number[],
  look: { readonly color: BoardColor; readonly width: number; readonly marker: boolean },
): BoardOf<'pen'> {
  // However long it gets, it can be kept.
  let points = given;
  for (let least = 2; points.length > MOST_POINTS; least *= 1.5) points = thinned(given, least);
  const [xs, ys] = [points.filter((_, at) => at % 2 === 0), points.filter((_, at) => at % 2 === 1)];
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return {
    ...{ type: 'pen', id, x, y, color: look.color, width: look.width },
    ...{ w: Math.max(1, Math.max(...xs) - x), h: Math.max(1, Math.max(...ys) - y) },
    points: points.map((value, at) => Math.round((value - (at % 2 === 0 ? x : y)) * 10) / 10),
    ...(look.marker ? { marker: true as const } : {}),
  };
}
