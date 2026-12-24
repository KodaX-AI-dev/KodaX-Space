// Moving and resizing on a plane without edges, and the camera over it. Pure numbers; the canvas
// does the pointers.

import {
  boardTableSize,
  boxAround,
  isBoxed,
  type BoardBox,
  type BoardItem,
  type BoardSide,
} from '@kodax-space/space-ipc-schema';

/** A place on the board is drawn at `place * z + (x, y)` in the window of the board. */
export interface Camera {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}
export interface Spot {
  readonly x: number;
  readonly y: number;
}
export const [NEAREST, FARTHEST] = [4, 0.05];
const held = (z: number): number => Math.min(NEAREST, Math.max(FARTHEST, z));

export const toBoard = ({ x, y, z }: Camera, at: Spot): Spot => ({
  x: (at.x - x) / z,
  y: (at.y - y) / z,
});
export const toScreen = ({ x, y, z }: Camera, at: Spot): Spot => ({
  x: at.x * z + x,
  y: at.y * z + y,
});

/** Nearer or farther, with what is under the pointer staying there. */
export function zoomAt(camera: Camera, z: number, at: Spot): Camera {
  const next = held(z);
  const under = toBoard(camera, at);
  return { x: at.x - under.x * next, y: at.y - under.y * next, z: next };
}
/** All of a box in the middle of the window, no larger than `most`. */
export function fitted(
  box: BoardBox,
  room: { readonly w: number; readonly h: number },
  { most = 1, top = 64, foot = 76, side = 40 } = {},
): Camera {
  const [w, h] = [Math.max(80, room.w - side * 2), Math.max(80, room.h - top - foot)];
  const z = held(Math.min(most, w / Math.max(1, box.w), h / Math.max(1, box.h)));
  return {
    x: side + (w - box.w * z) / 2 - box.x * z,
    y: top + (h - box.h * z) / 2 - box.y * z,
    z,
  };
}
export const inSight = (camera: Camera, box: BoardBox, room: { w: number; h: number }): boolean => {
  const at = toScreen(camera, box);
  return (
    at.x < room.w && at.y < room.h && at.x + box.w * camera.z > 0 && at.y + box.h * camera.z > 0
  );
};

// ---- lining up

export interface Guide {
  readonly along: 'x' | 'y';
  /** Where it is, and from where to where it goes. */
  readonly at: number;
  readonly from: number;
  readonly to: number;
}
const REACH = 7;

interface Snap {
  readonly shift: number;
  readonly guides: readonly Guide[];
}
function snapAlong(
  box: BoardBox,
  others: readonly BoardBox[],
  along: 'x' | 'y',
  reach: number,
): Snap {
  const [size, cross, high] =
    along === 'x' ? (['w', 'y', 'h'] as const) : (['h', 'x', 'w'] as const);
  const edges = (one: BoardBox): readonly number[] => [
    one[along],
    one[along] + one[size] / 2,
    one[along] + one[size],
  ];
  let shift: number | null = null;
  for (const other of others)
    edges(other).forEach((line, kind) =>
      edges(box).forEach((edge, own) => {
        // Middles line up with middles, and edges with edges.
        if ((kind === 1) !== (own === 1)) return;
        const by = line - edge;
        if (Math.abs(by) <= reach && (shift === null || Math.abs(by) < Math.abs(shift))) shift = by;
      }),
    );
  if (shift === null) return { shift: 0, guides: [] };
  const by: number = shift;
  const lines = new Map<number, Guide>();
  for (const other of others)
    for (const line of edges(other))
      if (edges(box).some((edge) => Math.abs(edge + by - line) < 0.5)) {
        const known = lines.get(line);
        lines.set(line, {
          ...{ along, at: line },
          from: Math.min(known?.from ?? Infinity, other[cross], box[cross]),
          to: Math.max(known?.to ?? -Infinity, other[cross] + other[high], box[cross] + box[high]),
        });
      }
  return { shift: by, guides: [...lines.values()] };
}

/** By how much a box really moves, lined up with what is around it. */
export function movedWithGuides(
  box: BoardBox,
  dx: number,
  dy: number,
  others: readonly BoardBox[],
  zoom: number,
): { readonly dx: number; readonly dy: number; readonly guides: readonly Guide[] } {
  const moved = { ...box, x: box.x + dx, y: box.y + dy };
  // Only what is near: a far away line nobody can see would hold it fast.
  const near = others.filter(
    (one) =>
      one.x < moved.x + moved.w + 700 &&
      one.x + one.w > moved.x - 700 &&
      one.y < moved.y + moved.h + 700 &&
      one.y + one.h > moved.y - 700,
  );
  const reach = REACH / zoom;
  const x = snapAlong(moved, near, 'x', reach);
  const y = snapAlong({ ...moved, x: moved.x + x.shift }, near, 'y', reach);
  return {
    ...{ dx: Math.round(dx + x.shift), dy: Math.round(dy + y.shift) },
    guides: [...x.guides, ...y.guides],
  };
}

export const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;
export type Handle = (typeof HANDLES)[number];
const LEAST = 24;

/** Drags one handle of what is around several things; the opposite side stays where it is. */
export function resized(
  box: BoardBox,
  handle: Handle,
  dx: number,
  dy: number,
  keeps: boolean,
): BoardBox {
  const [west, north] = [handle.includes('w'), handle.includes('n')];
  const [across, down] = [west || handle.includes('e'), north || handle.includes('s')];
  let w = Math.max(LEAST, across ? box.w + (west ? -dx : dx) : box.w);
  let h = Math.max(LEAST, down ? box.h + (north ? -dy : dy) : box.h);
  if (keeps && across && down) {
    const scale = Math.max(w / box.w, h / box.h);
    [w, h] = [box.w * scale, box.h * scale];
  }
  return {
    ...{
      x: Math.round(west ? box.x + box.w - w : box.x),
      y: Math.round(north ? box.y + box.h - h : box.y),
    },
    ...{ w: Math.round(w), h: Math.round(h) },
  };
}

/** An item as large as it is when what is around it goes from one box to another. */
export function scaledInto<Item extends Exclude<BoardItem, { type: 'line' }>>(
  item: Item,
  from: BoardBox,
  to: BoardBox,
): Item {
  const [sx, sy] = [to.w / from.w, to.h / from.h];
  const box = {
    ...{
      x: Math.round(to.x + (item.x - from.x) * sx),
      y: Math.round(to.y + (item.y - from.y) * sy),
    },
    ...{ w: Math.max(4, Math.round(item.w * sx)), h: Math.max(4, Math.round(item.h * sy)) },
  };
  if (item.type === 'pen')
    return {
      ...item,
      ...box,
      points: item.points.map(
        (value, at) => Math.round(value * (at % 2 === 0 ? sx : sy) * 10) / 10,
      ),
    };
  // Words on the plane grow with their box, where both sides do.
  if (item.type === 'text' && Math.abs(sx - sy) < 0.02)
    return {
      ...item,
      ...box,
      size: Math.min(200, Math.max(8, Math.round((item.size ?? 16) * sx * 10) / 10)),
    };
  // A table is never lower than what it says needs.
  if (item.type === 'table')
    return { ...item, ...box, h: Math.max(box.h, boardTableSize(item.rows, box.w, item.size).h) };
  return { ...item, ...box };
}

const OUT: Readonly<Record<BoardSide, Spot>> = {
  ...{ top: { x: 0, y: -1 }, right: { x: 1, y: 0 } },
  ...{ bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 } },
};
const NEXT = 64;
/** The place for the next thing on one side of an item, moved along until nothing is in it. */
export function besideItem(
  item: BoardBox,
  side: BoardSide,
  size: { readonly w: number; readonly h: number },
  items: readonly BoardItem[],
): Spot {
  const { x: dx, y: dy } = OUT[side];
  const middle = { x: item.x + item.w / 2, y: item.y + item.h / 2 };
  const at = {
    x: middle.x + dx * (item.w / 2 + NEXT + size.w / 2) - size.w / 2,
    y: middle.y + dy * (item.h / 2 + NEXT + size.h / 2) - size.h / 2,
  };
  const taken = items.filter(isBoxed).filter((one) => one.type !== 'section');
  const step = dx === 0 ? { x: size.w + 20, y: 0 } : { x: 0, y: size.h + 20 };
  // Below or to the right first, then to the other side, farther each time.
  for (let turn = 0; turn < 40; turn += 1) {
    const by = turn === 0 ? 0 : Math.ceil(turn / 2) * (turn % 2 === 1 ? 1 : -1);
    const place = { x: at.x + step.x * by, y: at.y + step.y * by };
    const isTaken = taken.some(
      (one) =>
        place.x < one.x + one.w + 8 &&
        place.x + size.w + 8 > one.x &&
        place.y < one.y + one.h + 8 &&
        place.y + size.h + 8 > one.y,
    );
    if (!isTaken) return { x: Math.round(place.x), y: Math.round(place.y) };
  }
  return { x: Math.round(at.x), y: Math.round(at.y) };
}

export const touches = (a: BoardBox, b: BoardBox): boolean =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
export const holds = (outer: BoardBox, inner: BoardBox): boolean =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.w <= outer.x + outer.w &&
  inner.y + inner.h <= outer.y + outer.h;
export const boxOf = (a: Spot, b: Spot): BoardBox => ({
  ...{ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) },
  ...{ w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) },
});

/** What lies next to an item in one direction, the nearer the better and straight on before aside. */
export function neighbour(
  items: readonly BoardItem[],
  from: BoardBox,
  way: Spot,
): BoardItem | undefined {
  const middle = ({ x, y, w, h }: BoardBox): Spot => ({ x: x + w / 2, y: y + h / 2 });
  const start = middle(from);
  const reach = (box: BoardBox): number => {
    const to = middle(box);
    const [dx, dy] = [to.x - start.x, to.y - start.y];
    const ahead = dx * way.x + dy * way.y;
    return ahead < 1 ? Infinity : ahead + Math.abs(dx * way.y + dy * way.x) * 2;
  };
  return items
    .filter(isBoxed)
    .filter((item) => item.type !== 'section' && reach(item) < Infinity)
    .sort((a, b) => reach(a) - reach(b))[0];
}

export type Alignment = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';
/** Several things on one line, or with even gaps between them. */
export function aligned(boxes: readonly BoardBox[], how: Alignment): Spot[] {
  const all = boxAround(boxes)!;
  return boxes.map(({ x, y, w, h }) => ({
    x:
      how === 'left'
        ? all.x
        : how === 'center'
          ? all.x + (all.w - w) / 2
          : how === 'right'
            ? all.x + all.w - w
            : x,
    y:
      how === 'top'
        ? all.y
        : how === 'middle'
          ? all.y + (all.h - h) / 2
          : how === 'bottom'
            ? all.y + all.h - h
            : y,
  }));
}
export function spaced(boxes: readonly BoardBox[], along: 'x' | 'y'): Spot[] {
  const size = along === 'x' ? 'w' : 'h';
  const all = boxAround(boxes)!;
  const order = boxes.map((_, at) => at).sort((a, b) => boxes[a]![along] - boxes[b]![along]);
  const taken = boxes.reduce((sum, box) => sum + box[size], 0);
  const gap = (all[size] - taken) / Math.max(1, boxes.length - 1);
  const places: Spot[] = boxes.map(({ x, y }) => ({ x, y }));
  let next = all[along];
  for (const at of order) {
    places[at] = { ...places[at]!, [along]: Math.round(next) };
    next += boxes[at]![size] + gap;
  }
  return places;
}
