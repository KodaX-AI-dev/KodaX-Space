// The way a line takes from one item to another. With corners it leaves and arrives square to the
// sides, and of all the ways there are it takes the one that is short, has few corners and does not
// go through what lies between.

import {
  boxAround,
  type BoardBox,
  type BoardEnd,
  type BoardItem,
  type BoardOf,
  type BoardSide,
} from './boards.js';

export interface BoardPoint {
  readonly x: number;
  readonly y: number;
}
export interface BoardRoute {
  readonly way: 'elbow' | 'straight' | 'curve';
  /** The corners; of a curve its two ends and what pulls them. */
  readonly points: readonly BoardPoint[];
  /** Where the words on it stand. */
  readonly middle: BoardPoint;
  /** The leg that can be pulled to either side, if there is one: which way it moves. */
  readonly bends?: 'x' | 'y';
}

/** How far a line goes straight out before it may turn. */
const STUB = 20;
/** Room between a line and what it goes around. */
const CLEAR = 24;
/** What a corner, and going through something, are worth in length. */
const [CORNER, THROUGH] = [36, 900];
/** What it is worth to leave or arrive where it was asked for. */
const OTHER_SIDE = 220;
const SIDES: readonly BoardSide[] = ['right', 'bottom', 'left', 'top'];
const OUT: Readonly<Record<BoardSide, BoardPoint>> = {
  top: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
};
const middleOf = ({ x, y, w, h }: BoardBox): BoardPoint => ({ x: x + w / 2, y: y + h / 2 });

/** How far in the middle of a slanted side lies. */
function slant(item: BoardItem | undefined, side: BoardSide): number {
  if (item?.type !== 'shape' || side === 'top' || side === 'bottom') return 0;
  if (item.shape === 'triangle') return item.w * 0.25;
  if (item.shape === 'parallelogram') return Math.min(item.w * 0.25, item.h * 0.4) / 2;
  return 0;
}
/** The middle of a side, where lines take hold. */
export function boardAnchor(box: BoardBox, side: BoardSide, item?: BoardItem): BoardPoint {
  const { x, y } = middleOf(box);
  const { x: dx, y: dy } = OUT[side];
  return { x: x + dx * (box.w / 2 - slant(item, side)), y: y + (dy * box.h) / 2 };
}

/** Where a straight line to another place leaves the outline of an item. */
function edgeTowards(item: BoardItem | undefined, box: BoardBox, to: BoardPoint): BoardPoint {
  const from = middleOf(box);
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  if (dx === 0 && dy === 0) return from;
  const [a, b] = [Math.abs(dx) / (box.w / 2), Math.abs(dy) / (box.h / 2)];
  const shape = item?.type === 'shape' ? item.shape : null;
  const reach =
    shape === 'ellipse' || shape === 'cloud'
      ? Math.hypot(a, b)
      : shape === 'diamond'
        ? a + b
        : Math.max(a, b);
  return { x: from.x + dx / reach, y: from.y + dy / reach };
}

/** Without corners that are none, and places named twice. */
function tidy(points: readonly BoardPoint[]): BoardPoint[] {
  const kept: BoardPoint[] = [];
  for (const point of points) {
    const [before, last] = [kept.at(-2), kept.at(-1)];
    if (last && Math.abs(last.x - point.x) < 0.5 && Math.abs(last.y - point.y) < 0.5) continue;
    const isStraight =
      before &&
      last &&
      ((Math.abs(before.x - last.x) < 0.5 && Math.abs(last.x - point.x) < 0.5) ||
        (Math.abs(before.y - last.y) < 0.5 && Math.abs(last.y - point.y) < 0.5));
    if (isStraight) kept.pop();
    kept.push(point);
  }
  return kept;
}

interface Start {
  readonly at: BoardPoint;
  readonly side: BoardSide;
}
const flat = (side: BoardSide): boolean => side === 'left' || side === 'right';
const turned = ({ x, y }: BoardPoint): BoardPoint => ({ x: y, y: x });
const TURNED: Readonly<Record<BoardSide, BoardSide>> = {
  ...{ top: 'left', left: 'top', right: 'bottom', bottom: 'right' },
};

/** All ways between two sides; `around` has what they may have to go around. */
function waysBetween(a: Start, b: Start, around: readonly BoardBox[]): BoardPoint[][] {
  if (!flat(a.side) && !flat(b.side)) {
    const lying = around.map(({ x, y, w, h }) => ({ x: y, y: x, w: h, h: w }));
    const as = (one: Start): Start => ({ at: turned(one.at), side: TURNED[one.side] });
    return waysBetween(as(a), as(b), lying).map((way) => way.map(turned));
  }
  if (!flat(a.side)) return waysBetween(b, a, around).map((way) => [...way].reverse());
  const [out, back] = [OUT[a.side].x, OUT[b.side]];
  const from = { x: a.at.x + out * STUB, y: a.at.y };
  if (flat(b.side)) {
    const to = { x: b.at.x + back.x * STUB, y: b.at.y };
    const through = (x: number): BoardPoint[] => [a.at, { x, y: a.at.y }, { x, y: b.at.y }, b.at];
    if (out === back.x) return [through(out > 0 ? Math.max(from.x, to.x) : Math.min(from.x, to.x))];
    if ((b.at.x - a.at.x) * out >= STUB * 2) {
      // Between the two, or close to either where the middle is taken.
      const middle = (a.at.x + b.at.x) / 2;
      const near = [from.x, to.x].filter((x) => Math.abs(x - middle) > STUB);
      return [middle, ...near].map(through);
    }
    const rows = [
      ...around.flatMap((box) => [box.y - CLEAR, box.y + box.h + CLEAR]),
      (a.at.y + b.at.y) / 2,
    ];
    return rows.map((y) => [a.at, from, { x: from.x, y }, { x: to.x, y }, to, b.at]);
  }
  const to = { x: b.at.x, y: b.at.y + back.y * STUB };
  const isAhead = (b.at.x - a.at.x) * out >= STUB && (a.at.y - b.at.y) * back.y >= STUB;
  if (isAhead) return [[a.at, { x: b.at.x, y: a.at.y }, b.at]];
  return [
    ...[STUB, STUB / 2].map((room) => {
      const x = a.at.x + out * room;
      return [a.at, { x, y: a.at.y }, { x, y: to.y }, to, b.at];
    }),
    ...around.flatMap((box) =>
      [box.x - CLEAR, box.x + box.w + CLEAR].map((x) => [
        ...[a.at, { x, y: a.at.y }, { x, y: to.y }, to, b.at],
      ]),
    ),
  ];
}

const isThrough = (a: BoardPoint, b: BoardPoint, box: BoardBox, room: number): boolean =>
  Math.min(a.x, b.x) < box.x + box.w - room &&
  Math.max(a.x, b.x) > box.x + room &&
  Math.min(a.y, b.y) < box.y + box.h - room &&
  Math.max(a.y, b.y) > box.y + room;
function costOf(
  way: readonly BoardPoint[],
  ends: readonly BoardBox[],
  others: readonly BoardBox[],
): number {
  let cost = (way.length - 2) * CORNER;
  for (let at = 1; at < way.length; at += 1) {
    const [a, b] = [way[at - 1]!, way[at]!];
    cost += Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
    // Close by is nearly as bad as through.
    cost += others.filter((box) => isThrough(a, b, box, -6)).length * THROUGH;
    cost += ends.filter((box) => isThrough(a, b, box, 2)).length * THROUGH * 2;
  }
  return cost;
}

const lengthOf = (a: BoardPoint, b: BoardPoint): number => Math.hypot(a.x - b.x, a.y - b.y);
function halfway(points: readonly BoardPoint[]): BoardPoint {
  const all = points.slice(1).reduce((sum, point, at) => sum + lengthOf(points[at]!, point), 0);
  let left = all / 2;
  for (let at = 1; at < points.length; at += 1) {
    const [a, b] = [points[at - 1]!, points[at]!];
    const length = lengthOf(a, b);
    if (length >= left && length > 0) {
      const share = left / length;
      return { x: a.x + (b.x - a.x) * share, y: a.y + (b.y - a.y) * share };
    }
    left -= length;
  }
  return points[0]!;
}

/** What a line needs to know about an item. */
export interface BoardThing {
  readonly box: BoardBox;
  readonly item?: BoardItem;
}
const thingOf = (end: BoardEnd, find: (id: string) => BoardThing | undefined): BoardThing | null =>
  'item' in end ? (find(end.item) ?? null) : { box: { x: end.x, y: end.y, w: 0, h: 0 } };

/** The best way for each pair of sides, and what it costs. */
export interface BoardWay {
  readonly from: Start;
  readonly to: Start;
  readonly points: readonly BoardPoint[];
  readonly cost: number;
}
export function boardWays(
  a: BoardThing,
  b: BoardThing,
  /** Everything it should not go through. */
  others: readonly BoardBox[],
): BoardWay[] {
  const isPlace = ({ box }: BoardThing): boolean => box.w === 0 && box.h === 0;
  const starts = (thing: BoardThing): Start[] =>
    SIDES.map((side) => ({
      side,
      at: isPlace(thing) ? middleOf(thing.box) : boardAnchor(thing.box, side, thing.item),
    }));
  const ends = [a, b].filter((thing) => !isPlace(thing)).map((thing) => thing.box);
  const bestOf = (from: Start, to: Start, around: readonly BoardBox[]): BoardWay =>
    waysBetween(from, to, around)
      .map((raw) => {
        const points = tidy(raw);
        return { from, to, points, cost: costOf(points, ends, others) };
      })
      .reduce((best, way) => (way.cost < best.cost - 0.5 ? way : best));
  return starts(a).flatMap((from) =>
    starts(b).map((to) => {
      const way = bestOf(from, to, [a.box, b.box]);
      if (way.cost < THROUGH) return way;
      const hit = others.filter((box) =>
        way.points.some((point, at) => at > 0 && isThrough(way.points[at - 1]!, point, box, -6)),
      );
      if (hit.length === 0) return way;
      const around = bestOf(from, to, [a.box, b.box, ...hit]);
      return around.cost < way.cost ? around : way;
    }),
  );
}

/** The way of a line. Null when an item it was tied to is gone. */
export function boardRoute(
  line: Pick<BoardOf<'line'>, 'from' | 'to' | 'way' | 'bend'>,
  find: (id: string) => BoardThing | undefined,
  /** Everything it should not go through. */
  others: readonly BoardBox[] = [],
): BoardRoute | null {
  const [a, b] = [thingOf(line.from, find), thingOf(line.to, find)];
  if (!a || !b) return null;
  const way = line.way ?? 'elbow';
  if (way === 'straight') {
    const at = (thing: BoardThing, end: BoardEnd, to: BoardThing): BoardPoint =>
      'item' in end && end.side
        ? boardAnchor(thing.box, end.side, thing.item)
        : 'item' in end
          ? edgeTowards(thing.item, thing.box, middleOf(to.box))
          : { x: end.x, y: end.y };
    const points = [at(a, line.from, b), at(b, line.to, a)];
    return { way, points, middle: halfway(points) };
  }
  // A side that was asked for is kept until it would lead the line astray.
  const wish = (end: BoardEnd, side: BoardSide): number =>
    'item' in end && end.side && end.side !== side ? OTHER_SIDE : 0;
  const costs = boardWays(a, b, others).map((one) => ({
    ...one,
    cost: one.cost + wish(line.from, one.from.side) + wish(line.to, one.to.side),
  }));
  const best = costs.reduce((least, one) => (one.cost < least.cost - 0.5 ? one : least));
  if (way === 'curve') {
    const { from, to } = best;
    const pull = Math.max(36, lengthOf(from.at, to.at) * 0.42);
    const from2 = {
      x: from.at.x + OUT[from.side].x * pull,
      y: from.at.y + OUT[from.side].y * pull,
    };
    const to2 = { x: to.at.x + OUT[to.side].x * pull, y: to.at.y + OUT[to.side].y * pull };
    const mid = (p: 'x' | 'y'): number => (from.at[p] + 3 * from2[p] + 3 * to2[p] + to.at[p]) / 8;
    return { way, points: [from.at, from2, to2, to.at], middle: { x: mid('x'), y: mid('y') } };
  }
  const { points } = best;
  if (points.length !== 4) return { way, points, middle: halfway(points) };
  // Three legs: the one in the middle can be pulled aside.
  const bends = Math.abs(points[1]!.x - points[2]!.x) < 0.5 ? 'x' : 'y';
  const by = line.bend ?? 0;
  const pulled = points.map((point, at) =>
    at === 0 || at === 3 ? point : { ...point, [bends]: point[bends] + by },
  );
  return {
    ...{ way, points: pulled, bends },
    middle: {
      x: (pulled[1]!.x + pulled[2]!.x) / 2,
      y: (pulled[1]!.y + pulled[2]!.y) / 2,
    },
  };
}

const at = ({ x, y }: BoardPoint): string =>
  `${Math.round(x * 10) / 10} ${Math.round(y * 10) / 10}`;
/** A route as the path of a drawing, its corners rounded. */
export function boardRoutePath({ way, points }: BoardRoute, radius = 10): string {
  const [first, ...rest] = points;
  if (way === 'curve') return `M${at(first!)}C${rest.map(at).join(' ')}`;
  return rest.reduce(
    (path, point, place) => {
      const next = rest[place + 1];
      if (!next) return `${path}L${at(point)}`;
      const before = points[place]!;
      const r = Math.min(radius, lengthOf(before, point) / 2, lengthOf(point, next) / 2);
      const towards = (to: BoardPoint): BoardPoint => {
        const length = lengthOf(point, to) || 1;
        return {
          x: point.x + ((to.x - point.x) / length) * r,
          y: point.y + ((to.y - point.y) / length) * r,
        };
      };
      return `${path}L${at(towards(before))}Q${at(point)} ${at(towards(next))}`;
    },
    `M${at(first!)}`,
  );
}

/** All the things lines may take hold of, and what they go around: everything but areas. */
export function boardThings(items: readonly BoardItem[]): {
  readonly find: (id: string) => BoardThing | undefined;
  readonly inTheWay: (line: Pick<BoardOf<'line'>, 'from' | 'to'>) => readonly BoardBox[];
} {
  const known = new Map(
    items.flatMap((item) =>
      item.type === 'line' ? [] : [[item.id, { box: item, item }] as const],
    ),
  );
  const solid = items.flatMap((item) =>
    item.type === 'note' || item.type === 'shape' || item.type === 'table' || item.type === 'image'
      ? [item]
      : [],
  );
  return {
    find: (id) => known.get(id),
    inTheWay: ({ from, to }) => {
      const ends = [from, to].flatMap((end) => ('item' in end ? [end.item] : []));
      const boxes = ends.flatMap((id) => known.get(id)?.box ?? []);
      if (boxes.length < 2) return [];
      // Far from both nothing can be in the way.
      const [left, right] = [
        Math.min(...boxes.map((box) => box.x)) - 200,
        Math.max(...boxes.map((box) => box.x + box.w)) + 200,
      ];
      const [top, bottom] = [
        Math.min(...boxes.map((box) => box.y)) - 200,
        Math.max(...boxes.map((box) => box.y + box.h)) + 200,
      ];
      return solid.filter(
        (box) =>
          !ends.includes(box.id) &&
          box.x < right &&
          box.x + box.w > left &&
          box.y < bottom &&
          box.y + box.h > top,
      );
    },
  };
}

/** What is taken up on a board, the names of its areas and the ways of its lines included. */
export function boardExtent(items: readonly BoardItem[], room = 0): BoardBox | null {
  const { find, inTheWay } = boardThings(items);
  const boxes = items.flatMap((item): BoardBox[] => {
    if (item.type === 'section') return [{ x: item.x, y: item.y - 28, w: item.w, h: item.h + 28 }];
    if (item.type !== 'line') return [item];
    const { points = [] } = boardRoute(item, find, inTheWay(item)) ?? {};
    return points.map((point) => ({ ...point, w: 0, h: 0 }));
  });
  const all = boxAround(boxes);
  return all && { x: all.x - room, y: all.y - room, w: all.w + room * 2, h: all.h + room * 2 };
}
