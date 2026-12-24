// Puts the parts of a board in their places: how large everything has to be for its words, where it
// goes within its part, and where the parts go on the board.

import { layoutGraph, type GraphNode } from './board-graph.js';
import { boardWays, type BoardPoint } from './board-routes.js';
import type { BoardNoteText, BoardPart, BoardPartOf, BoardTree } from './board-parts.js';
import {
  boardIds,
  boxAround,
  isBoxed,
  itemsIn,
  type Board,
  type BoardBox,
  type BoardColor,
  type BoardItem,
  type BoardOf,
  type BoardShape,
  type BoardSide,
  type BoardStyleId,
} from './boards.js';
import { estimateLines, textWidth } from './slide-layout.js';

export class BoardLayoutError extends Error {}

/** Ids are given last, so that a part can be laid out without knowing the board. */
type Loose = BoardItem extends infer Item
  ? Item extends BoardItem
    ? Omit<Item, 'id'>
    : never
  : never;
interface Laid {
  readonly items: readonly (Loose & { readonly key?: string })[];
}

const LINE = 1.38;
export const BOARD_WORDS = 16;
/** Room between an area and what is in it. */
export const BOARD_INSET = 28;
const ROOM = { x: 12, y: 10 } as const;

/** How large something has to be for its words: as wide as they are, up to `most`. */
function sizeFor(
  text: string,
  {
    size = BOARD_WORDS,
    least,
    most,
    low = 0,
    room = 1,
  }: {
    readonly size?: number;
    readonly least: number;
    readonly most: number;
    readonly low?: number;
    /** Share of the box that words have room in. */
    readonly room?: number;
  },
): { w: number; h: number } {
  const natural = Math.max(...text.split('\n').map(textWidth)) * size * 1.04;
  const w = Math.round(Math.min(most, Math.max(least, (natural + ROOM.x * 2) / room)));
  const lines = estimateLines(text, size, w * room - ROOM.x * 2);
  return { w, h: Math.round(Math.max(low, (lines * size * LINE + ROOM.y * 2) / room)) };
}
const textBox = (text: string, size: number, most: number): { w: number; h: number } => {
  const natural = Math.max(...text.split('\n').map(textWidth)) * size * 1.06 + 4;
  const w = Math.ceil(Math.min(most, natural));
  return { w, h: Math.ceil(estimateLines(text, size, w) * size * LINE) };
};

const ORDER: readonly BoardColor[] = [
  ...(['blue', 'green', 'orange', 'purple', 'teal', 'pink', 'yellow', 'red'] as const),
];
const inTurn = (at: number): BoardColor => ORDER[at % ORDER.length]!;
const NOTE = 172;
const said = (note: BoardNoteText): { text: string; color?: BoardColor | undefined } =>
  typeof note === 'string' ? { text: note } : note;

/** Notes in rows, all of one size, so that they read as one lot. */
function noteGrid(
  notes: readonly { readonly text: string; readonly color: BoardColor }[],
  across: number,
  w = NOTE,
  least = 92,
): Loose[] {
  const sizes = notes.map(({ text }) => sizeFor(text, { least: w, most: w, low: 92 }));
  const h = Math.max(least, ...sizes.map((one) => one.h));
  return notes.map(({ text, color }, at) => ({
    ...{ type: 'note', text, color, w, h },
    x: (at % across) * (w + 14),
    y: Math.floor(at / across) * (h + 14),
  }));
}

// ---- each kind of part

const ROLES: Readonly<Record<string, { shape: BoardShape; color: BoardColor }>> = {
  step: { shape: 'round', color: 'blue' },
  start: { shape: 'pill', color: 'green' },
  end: { shape: 'pill', color: 'gray' },
  decision: { shape: 'diamond', color: 'yellow' },
  document: { shape: 'document', color: 'purple' },
  data: { shape: 'cylinder', color: 'teal' },
};

type Sides = readonly [BoardSide, BoardSide];
type Leg = readonly [BoardPoint, BoardPoint];
const legsOf = (points: readonly BoardPoint[]): Leg[] =>
  points.slice(1).map((point, at) => [points[at]!, point]);

/** What it costs a line to lie over another one, or to cross it. */
function clash([a, b]: Leg, [c, d]: Leg): number {
  const isFlat = Math.abs(a.y - b.y) < 0.5;
  const isAlike = isFlat === Math.abs(c.y - d.y) < 0.5;
  const shared = (key: 'x' | 'y'): number =>
    Math.min(Math.max(a[key], b[key]), Math.max(c[key], d[key])) -
    Math.max(Math.min(a[key], b[key]), Math.min(c[key], d[key]));
  if (!isAlike) return shared('x') >= 0 && shared('y') >= 0 ? 170 : 0;
  const [along, across] = isFlat ? (['x', 'y'] as const) : (['y', 'x'] as const);
  return shared(along) > 12 && Math.abs(a[across] - c[across]) < 10 ? 260 : 0;
}

/**
 * Where each link leaves and arrives: the way that is short, runs around the steps between, and
 * neither lies on another line nor leaves where one comes in.
 */
function sidesOfLinks(
  links: readonly { readonly from: string; readonly to: string }[],
  boxes: ReadonlyMap<string, BoardBox>,
  isDown: boolean,
): Sides[] {
  const [out, back]: Sides = isDown ? ['bottom', 'top'] : ['right', 'left'];
  const used = new Map<string, 'out' | 'in'>();
  const taken = (id: string, side: BoardSide, as: 'out' | 'in'): number => {
    const other = used.get(`${id} ${side}`);
    if (!other) return 0;
    // Several may well arrive together; ways out are told apart by where they leave.
    return other !== as ? 260 : as === 'in' ? 20 : 120;
  };
  const drawn: Leg[] = [];
  const chosen = new Map<number, Sides>();
  const gap = ({ from, to }: (typeof links)[number]): number => {
    const [a, b] = [boxes.get(from)!, boxes.get(to)!];
    const [ahead, aside] = isDown
      ? [b.y - a.y, b.x + b.w / 2 - a.x - a.w / 2]
      : [b.x - a.x, b.y + b.h / 2 - a.y - a.h / 2];
    // Straight on first, then to the side, and the ways back around all of them.
    return (ahead > 0 ? 0 : 1e6) + Math.abs(aside) * 10 + Math.abs(ahead);
  };
  const order = links.map((link, at) => ({ link, at })).sort((a, b) => gap(a.link) - gap(b.link));
  for (const { link, at } of order) {
    const [a, b] = [boxes.get(link.from)!, boxes.get(link.to)!];
    const others = [...boxes].flatMap(([id, box]) =>
      id === link.from || id === link.to ? [] : [box],
    );
    const costs = boardWays({ box: a }, { box: b }, others).map((way) => ({
      way,
      cost:
        way.cost +
        taken(link.from, way.from.side, 'out') +
        taken(link.to, way.to.side, 'in') +
        (way.from.side === back ? 90 : 0) +
        (way.to.side === back ? 0 : 24) +
        (way.to.side === out ? 90 : 0) +
        legsOf(way.points).reduce(
          (sum, leg) => sum + drawn.reduce((all, one) => all + clash(leg, one), 0),
          0,
        ),
    }));
    const { way } = costs.reduce((least, one) => (one.cost < least.cost - 0.5 ? one : least));
    used.set(`${link.from} ${way.from.side}`, 'out').set(`${link.to} ${way.to.side}`, 'in');
    drawn.push(...legsOf(way.points));
    chosen.set(at, [way.from.side, way.to.side]);
  }
  return links.map((_, at) => chosen.get(at)!);
}

function flow(part: BoardPartOf<'flow'>): Laid {
  const steps = part.steps.map((step, at) => ({ ...step, id: step.id ?? `${at + 1}` }));
  const ids = new Set(steps.map((step) => step.id));
  if (ids.size !== steps.length) throw new BoardLayoutError('two steps of the flow have one id');
  const links =
    part.links ??
    steps.slice(1).map((step, at) => ({
      ...{ from: steps[at]!.id, to: step.id },
      ...{ text: undefined, dash: undefined },
    }));
  for (const link of links)
    for (const end of [link.from, link.to])
      if (!ids.has(end))
        throw new BoardLayoutError(
          `a link goes to "${end}", which is no step (steps: ${[...ids].join(', ')})`,
        );
  const lanes = [...new Set(steps.flatMap((step) => step.lane ?? []))];
  const isDown = part.direction === 'down' && lanes.length === 0;
  const looks = steps.map((step) => {
    const role = ROLES[step.role ?? 'step']!;
    const shape = step.shape ?? role.shape;
    const isPointed = shape === 'diamond' || shape === 'hexagon' || shape === 'triangle';
    const size = isPointed
      ? sizeFor(step.text, { least: 150, most: 240, low: 96, room: 0.62 })
      : sizeFor(step.text, { least: 132, most: 208, low: shape === 'cylinder' ? 84 : 60 });
    return { shape, isPointed, size, color: step.color ?? part.color ?? role.color };
  });
  // Steps side by side are of one height, as far as their words allow.
  const plain = looks.filter((one) => !one.isPointed);
  const h = Math.max(60, ...plain.map((one) => one.size.h));
  const nodes = steps.map(({ id, lane }, at): GraphNode => {
    const { isPointed, size } = looks[at]!;
    return {
      ...{ id, w: size.w, h: isPointed ? size.h : h },
      ...(lanes.length > 0 ? { lane: Math.max(0, lanes.indexOf(lane ?? lanes[0]!)) } : {}),
    };
  });
  const {
    at,
    w,
    lanes: rows,
  } = layoutGraph(
    nodes,
    links.map(({ from, to, text }) => ({
      ...{ from, to },
      ...(text ? { label: Math.min(160, textWidth(text) * 14) } : {}),
    })),
    { down: isDown, lanes: lanes.length },
  );
  const left = lanes.length > 0 ? 24 : 0;
  const sides = sidesOfLinks(
    links,
    new Map(nodes.map((node) => [node.id, { ...at.get(node.id)!, w: node.w, h: node.h }])),
    isDown,
  );
  return {
    items: [
      ...rows.map(
        ({ y, h: height }, lane): Loose => ({
          ...{ type: 'section', x: 0, y: y + lane * 34, w: w + left * 2, h: height },
          ...{ text: lanes[lane]!, color: 'gray' },
        }),
      ),
      ...steps.map((step, place): Loose & { key: string } => {
        const node = nodes[place]!;
        const { x, y } = at.get(step.id)!;
        return {
          ...{ key: step.id, type: 'shape', shape: looks[place]!.shape, text: step.text },
          ...{ x: x + left, y: y + (node.lane ?? 0) * 34, w: node.w, h: node.h },
          ...{ color: looks[place]!.color, fill: 'soft' },
        };
      }),
      ...links.map(({ from, to, text, dash }, place): Loose => {
        const [out, back] = sides[place]!;
        return {
          ...{ type: 'line', from: { item: from, side: out }, to: { item: to, side: back } },
          ...(text ? { text } : {}),
          ...(dash ? { dash: true as const } : {}),
        };
      }),
    ],
  };
}

const leavesOf = (node: BoardTree): number =>
  node.children?.length ? node.children.reduce((sum, one) => sum + leavesOf(one), 0) : 1;

function mindmap({ center, branches, color }: BoardPartOf<'mindmap'>): Laid {
  const items: (Loose & { key?: string })[] = [];
  const GAP = { x: 56, y: 12 } as const;
  const sizeOf = (node: BoardTree, depth: number): { w: number; h: number } =>
    depth === 1
      ? sizeFor(node.text, { least: 96, most: 190, low: 40 })
      : sizeFor(node.text, { size: 14, least: 56, most: 220, low: 32 });
  const heightOf = (node: BoardTree, depth: number): number => {
    const below = (node.children ?? []).map((one) => heightOf(one, depth + 1));
    const all = below.reduce((sum, one) => sum + one + GAP.y, -GAP.y);
    return Math.max(sizeOf(node, depth).h, all);
  };
  let count = 0;
  const grow = (
    node: BoardTree,
    depth: number,
    from: string,
    at: { readonly x: number; readonly top: number; readonly way: 1 | -1 },
    tint: BoardColor,
  ): void => {
    const { w, h } = sizeOf(node, depth);
    const tall = heightOf(node, depth);
    const key = `m${(count += 1)}`;
    const x = at.way > 0 ? at.x : at.x - w;
    items.push({
      ...{ key, type: 'shape', shape: depth === 1 ? 'pill' : 'round', text: node.text },
      ...{ x, y: at.top + (tall - h) / 2, w, h, color: tint },
      ...(depth === 1 ? { fill: 'full', bold: true } : { fill: 'soft', size: 14 }),
    });
    items.push({
      ...{ type: 'line', way: 'curve', heads: 'none', color: tint },
      from: { item: from, side: at.way > 0 ? 'right' : 'left' },
      to: { item: key, side: at.way > 0 ? 'left' : 'right' },
    });
    const all = (node.children ?? []).map((one) => heightOf(one, depth + 1));
    let top = at.top + (tall - all.reduce((sum, one) => sum + one + GAP.y, -GAP.y)) / 2;
    (node.children ?? []).forEach((one, place) => {
      const next = at.way > 0 ? x + w + GAP.x : x - GAP.x;
      grow(one, depth + 1, key, { x: next, top, way: at.way }, tint);
      top += all[place]! + GAP.y;
    });
  };
  const hub = sizeFor(center, { size: 20, least: 150, most: 260, low: 64 });
  // The first ones to the right, until that side has half of what there is.
  const all = branches.reduce((sum, one) => sum + leavesOf(one), 0);
  let taken = 0;
  const split = branches.findIndex((one) => (taken += leavesOf(one)) >= all / 2) + 1;
  const sides = [branches.slice(0, split), branches.slice(split)] as const;
  items.push({
    ...{ key: 'hub', type: 'shape', shape: 'round', text: center, size: 20, bold: true },
    ...{ x: -hub.w / 2, y: -hub.h / 2, ...hub, color: color ?? 'white', fill: 'soft' },
  });
  sides.forEach((list, side) => {
    const way = side === 0 ? 1 : -1;
    const heights = list.map((one) => heightOf(one, 1));
    let top = -heights.reduce((sum, one) => sum + one + GAP.y * 2, -GAP.y * 2) / 2;
    list.forEach((one, at) => {
      grow(one, 1, 'hub', { x: way * (hub.w / 2 + 72), top, way }, inTurn(side * split + at));
      top += heights[at]! + GAP.y * 2;
    });
  });
  return { items };
}

function tree({ root, color }: BoardPartOf<'tree'>): Laid {
  const items: (Loose & { key?: string })[] = [];
  const GAP = { x: 22, y: 52 } as const;
  const all: BoardTree[] = [];
  const walk = (node: BoardTree): void => {
    all.push(node);
    node.children?.forEach(walk);
  };
  walk(root);
  const sizes = all.map((node) => sizeFor(node.text, { least: 116, most: 176, low: 48 }));
  const [w, h] = [Math.max(...sizes.map((one) => one.w)), Math.max(...sizes.map((one) => one.h))];
  /** Many at the end of a branch hang below each other, or the tree would get too wide. */
  const isStack = (node: BoardTree, depth: number): boolean =>
    depth > 0 &&
    (node.children?.length ?? 0) > 1 &&
    node.children!.every((one) => !one.children?.length);
  const widthOf = (node: BoardTree, depth: number): number => {
    if (!node.children?.length) return w;
    if (isStack(node, depth)) return w + 26;
    const below = node.children.map((one) => widthOf(one, depth + 1));
    return Math.max(
      w,
      below.reduce((sum, one) => sum + one + GAP.x, -GAP.x),
    );
  };
  let count = 0;
  const grow = (
    node: BoardTree,
    depth: number,
    left: number,
    y: number,
    tint: BoardColor,
  ): string => {
    const key = `t${(count += 1)}`;
    const wide = widthOf(node, depth);
    const stacked = isStack(node, depth);
    const x = stacked ? left : left + (wide - w) / 2;
    items.push({
      ...{ key, type: 'shape', shape: 'round', text: node.text, x, y, w, h, color: tint },
      ...(depth < 2 ? { fill: 'full', bold: true } : { fill: 'soft' }),
    });
    let next = left;
    const below = node.children ?? [];
    if (!stacked)
      next +=
        (wide - below.reduce((sum, one) => sum + widthOf(one, depth + 1) + GAP.x, -GAP.x)) / 2;
    below.forEach((one, at) => {
      const own = depth === 0 ? (color ?? inTurn(at)) : tint;
      const child = stacked
        ? grow(one, depth + 1, left + 26, y + (h + 16) * (at + 1), own)
        : grow(one, depth + 1, next, y + h + GAP.y, own);
      next += widthOf(one, depth + 1) + GAP.x;
      items.push({
        ...{ type: 'line', heads: 'none' },
        from: { item: key, side: 'bottom' },
        to: { item: child, side: stacked ? 'left' : 'top' },
      });
    });
    return key;
  };
  grow(root, 0, 0, 0, color ?? 'gray');
  return { items };
}

const IN_A_ROW = 6;
function timeline({ items: given, color }: BoardPartOf<'timeline'>): Laid {
  const items: (Loose & { key?: string })[] = [];
  const rows = Math.ceil(given.length / IN_A_ROW);
  const each = Math.ceil(given.length / rows);
  const W = 178;
  const chips = given.map((one) => sizeFor(one.when, { least: 104, most: W, low: 38 }));
  const chip = Math.max(...chips.map((one) => one.h));
  const cards = given.map((one) => sizeFor(one.text, { least: W, most: W, low: 56 }));
  const card = Math.max(...cards.map((one) => one.h));
  const abouts = given.map((one) =>
    one.about ? sizeFor(one.about, { size: 14, least: W, most: W, low: 48 }).h : 0,
  );
  const about = Math.max(...abouts);
  const tall = chip + 14 + card + (about > 0 ? about + 10 : 0);
  given.forEach((one, at) => {
    const [x, y] = [(at % each) * (W + 30), Math.floor(at / each) * (tall + 44)];
    const { w } = chips[at]!;
    const tint = one.color ?? color ?? 'blue';
    items.push({
      ...{ key: `w${at}`, type: 'shape', shape: 'pill', text: one.when, bold: true },
      ...{ x: x + (W - w) / 2, y, w, h: chip, color: tint, fill: 'full' },
    });
    if (at % each > 0)
      items.push({ type: 'line', from: { item: `w${at - 1}` }, to: { item: `w${at}` } });
    items.push({
      ...{ type: 'shape', shape: 'round', text: one.text, color: tint, fill: 'soft' },
      ...{ x, y: y + chip + 14, w: W, h: card },
    });
    if (one.about)
      items.push({
        ...{ type: 'shape', shape: 'round', text: one.about, color: 'white', size: 14 },
        ...{ x, y: y + chip + 14 + card + 10, w: W, h: about, fill: 'soft' },
      });
  });
  return { items };
}

function columns({ columns: given }: BoardPartOf<'columns'>): Laid {
  const notes = given.flatMap((column) => column.notes.map(said));
  const h = Math.max(92, ...notes.map(({ text }) => sizeFor(text, { least: NOTE, most: NOTE }).h));
  const head = Math.max(
    44,
    ...given.map((column) => sizeFor(column.name, { least: NOTE, most: NOTE }).h),
  );
  let x = 0;
  return {
    items: given.flatMap((column, at): Loose[] => {
      const tint = column.color ?? inTurn(at);
      // A long column goes on beside itself.
      const across = column.notes.length > 6 ? 2 : 1;
      const w = across * (NOTE + 14) - 14;
      const left = x;
      x += w + 30;
      return [
        {
          ...{ type: 'shape', shape: 'round', text: column.name, bold: true, size: 17 },
          ...{ x: left, y: 0, w, h: head, color: tint, fill: 'full' },
        },
        ...column.notes.map(said).map(
          (note, place): Loose => ({
            ...{ type: 'note', text: note.text, color: note.color ?? tint, w: NOTE, h },
            x: left + (place % across) * (NOTE + 14),
            y: head + 16 + Math.floor(place / across) * (h + 14),
          }),
        ),
      ];
    }),
  };
}

function matrix({ across, up, quarters, notes }: BoardPartOf<'matrix'>): Laid {
  const W = 158;
  const lots = quarters.map((_, at) => notes.filter((note) => note.in === at + 1));
  const rows = Math.max(2, ...lots.map((lot) => Math.ceil(lot.length / 2)));
  const h = Math.max(84, ...notes.map(({ text }) => sizeFor(text, { least: W, most: W }).h));
  const [wide, tall] = [W * 2 + 14 + 40, rows * (h + 14) - 14 + 40];
  const tints = ['blue', 'green', 'gray', 'yellow'] as const;
  const [left, gapY] = [40, 40];
  const quarter = (at: number): { x: number; y: number } => ({
    x: left + (at % 2) * (wide + 16),
    y: Math.floor(at / 2) * (tall + gapY),
  });
  const bottom = tall * 2 + gapY + 18;
  const right = left + wide * 2 + 16;
  const axes: Loose[] = [
    { type: 'line', way: 'straight', from: { x: left, y: bottom }, to: { x: right, y: bottom } },
    { type: 'line', way: 'straight', from: { x: 22, y: bottom - 18 }, to: { x: 22, y: -26 } },
  ];
  const label = (
    text: string,
    x: number,
    y: number,
    align: 'left' | 'center' | 'right',
  ): Loose => ({
    ...{ type: 'text', text, size: 14, align, w: 160, h: 20, wraps: true },
    ...{ x: align === 'left' ? x : align === 'center' ? x - 80 : x - 160, y },
  });
  return {
    items: [
      ...quarters.map(
        (text, at): Loose => ({
          ...{ type: 'section', ...quarter(at), w: wide, h: tall, text, color: tints[at]! },
        }),
      ),
      ...lots.flatMap((lot, at) =>
        noteGrid(
          lot.map(({ text }) => ({ text, color: tints[at]! })),
          2,
          W,
          h,
        ).map((note) => {
          const { x, y } = quarter(at);
          return {
            ...note,
            x: (note as BoardBox).x + x + 20,
            y: (note as BoardBox).y + y + 20,
          } as Loose;
        }),
      ),
      ...axes,
      label(across.low ?? '', left, bottom + 8, 'left'),
      label(across.name, (left + right) / 2, bottom + 8, 'center'),
      label(across.high ?? '', right, bottom + 8, 'right'),
      // The words of the other axis stand at its two ends.
      label(up.high ? `${up.name} · ${up.high}` : up.name, 0, -52, 'left'),
      ...(up.low ? [label(up.low, 0, bottom + 30, 'left')] : []),
    ].filter((one) => !('text' in one) || one.text !== ''),
  };
}

function grid({ columns: names, rows }: BoardPartOf<'grid'>): Laid {
  const W = 168;
  const cells = rows.flatMap((row) => row.cells.slice(0, names.length));
  const h = Math.max(
    64,
    ...cells.map((text) => sizeFor(text || ' ', { size: 14, least: W, most: W }).h),
  );
  const head = Math.max(42, ...names.map((text) => sizeFor(text, { least: W, most: W }).h));
  const side = 128;
  return {
    items: [
      ...names.map(
        (text, at): Loose => ({
          ...{ type: 'shape', shape: 'round', text, bold: true, color: 'gray', fill: 'full' },
          ...{ x: side + 14 + at * (W + 12), y: 0, w: W, h: head },
        }),
      ),
      ...rows.flatMap((row, line): Loose[] => {
        const y = head + 14 + line * (h + 12);
        const tint = row.color ?? inTurn(line);
        return [
          {
            ...{ type: 'shape', shape: 'round', text: row.name, bold: true, color: tint },
            ...{ x: 0, y, w: side, h, fill: 'full' },
          },
          ...row.cells.slice(0, names.length).flatMap((text, at): Loose[] =>
            text === ''
              ? []
              : [
                  {
                    ...{ type: 'shape', shape: 'round', text, size: 14, color: tint, fill: 'soft' },
                    ...{ x: side + 14 + at * (W + 12), y, w: W, h },
                  },
                ],
          ),
        ];
      }),
    ],
  };
}

const TABLE_WORDS = 15;
/** Shares of the width by column, and how high the table comes to stand. */
export function boardTableSize(
  rows: readonly (readonly string[])[],
  width?: number,
  size = TABLE_WORDS,
): { w: number; h: number; widths: number[] } {
  const across = rows[0]!.length;
  const natural = Array.from({ length: across }, (_, column) =>
    Math.min(
      260,
      Math.max(72, ...rows.map((row) => textWidth(row[column] ?? '') * size * 1.06 + 26)),
    ),
  );
  const sum = natural.reduce((all, one) => all + one, 0);
  const w = Math.round(width ?? sum);
  const widths = natural.map((one) => one / sum);
  const h = rows.reduce((all, row) => {
    const lines = row.map((text, column) => estimateLines(text, size, w * widths[column]! - 26));
    return all + Math.max(1, ...lines) * size * LINE + 18;
  }, 0);
  return { w, h: Math.round(h), widths };
}
function table({ rows, color }: BoardPartOf<'table'>): Laid {
  const across = Math.max(...rows.map((row) => row.length));
  const full = rows.map((row) => Array.from({ length: across }, (_, at) => row[at] ?? ''));
  const { w, h, widths } = boardTableSize(full);
  return {
    items: [{ type: 'table', x: 0, y: 0, w, h, rows: full, widths, ...(color ? { color } : {}) }],
  };
}

function notes(part: BoardPartOf<'notes'>): Laid {
  const across = Math.min(7, Math.max(2, Math.ceil(Math.sqrt(part.notes.length * 1.9))));
  const tint = part.color ?? 'yellow';
  return {
    items: noteGrid(
      part.notes.map(said).map(({ text, color }) => ({ text, color: color ?? tint })),
      across,
    ),
  };
}

function cycle({ steps, color }: BoardPartOf<'cycle'>): Laid {
  const sizes = steps.map((text) => sizeFor(text, { least: 128, most: 176, low: 60 }));
  const [w, h] = [Math.max(...sizes.map((one) => one.w)), Math.max(...sizes.map((one) => one.h))];
  const angles = steps.map((_, at) => (at / steps.length) * Math.PI * 2 - Math.PI / 2);
  let [rx, ry] = [w * 0.95, h * 1.6];
  // Larger until there is room for an arrow between any two that follow each other.
  const isTight = (): boolean =>
    angles.some((angle, at) => {
      const next = angles[(at + 1) % angles.length]!;
      const across = Math.abs(Math.cos(angle) - Math.cos(next)) * rx;
      const down = Math.abs(Math.sin(angle) - Math.sin(next)) * ry;
      return across < w + 30 && down < h + 30;
    });
  while (isTight()) [rx, ry] = [rx * 1.06, ry * 1.06];
  return {
    items: [
      ...steps.map((text, at): Loose & { key: string } => {
        const angle = angles[at]!;
        return {
          ...{ key: `c${at}`, type: 'shape', shape: 'round', text, w, h },
          ...{ x: Math.cos(angle) * rx - w / 2, y: Math.sin(angle) * ry - h / 2 },
          ...{ color: color ?? inTurn(at), fill: 'soft' },
        };
      }),
      ...steps.map(
        (_, at): Loose => ({
          ...{ type: 'line', way: 'curve' },
          ...{ from: { item: `c${at}` }, to: { item: `c${(at + 1) % steps.length}` } },
        }),
      ),
    ],
  };
}

function fishbone({ problem, causes, color }: BoardPartOf<'fishbone'>): Laid {
  const items: (Loose & { key?: string })[] = [];
  const texts = causes.map((cause) => cause.items.map((text) => textBox(text, 14, 190)));
  const step = 26;
  const reach = Math.max(
    120,
    ...texts.map((list) => list.reduce((sum, one) => sum + one.h + 8, 0) + step),
  );
  const pairs = Math.ceil(causes.length / 2);
  const W = 292;
  causes.forEach((cause, at) => {
    const [place, isUp] = [Math.floor(at / 2), at % 2 === 0];
    const head = sizeFor(cause.name, { least: 110, most: 180, low: 40 });
    const x = place * W;
    const y = isUp ? -reach - head.h : reach;
    const tint = inTurn(at);
    items.push({
      ...{ key: `f${at}`, type: 'shape', shape: 'round', text: cause.name, bold: true },
      ...{ x, y, ...head, color: tint, fill: 'full' },
    });
    items.push({
      ...{ type: 'line', way: 'straight', color: tint, heads: 'none', width: 2 },
      from: { item: `f${at}`, side: isUp ? 'bottom' : 'top' },
      to: { x: x + head.w / 2 + 88, y: 0 },
    });
    let line = isUp ? -reach + 14 : step;
    cause.items.forEach((text, place2) => {
      const { w, h } = texts[at]![place2]!;
      // Beside the bone, which leans to the right on its way to the middle.
      const share = isUp ? (reach + line + h / 2) / reach : (reach - line - h / 2) / reach;
      items.push({
        ...{ type: 'text', text, size: 14, w, h, wraps: true },
        ...{ x: x + head.w / 2 + 88 * share + 14, y: line },
      });
      line += h + 8;
    });
  });
  const end = sizeFor(problem, { size: 18, least: 150, most: 220, low: 72 });
  const right = Math.max(...items.map((item) => (item.type === 'text' ? item.x + item.w : 0)));
  items.push({
    ...{ key: 'problem', type: 'shape', shape: 'round', text: problem, size: 18, bold: true },
    ...{
      x: Math.max(pairs * W + 40, right + 24),
      y: -end.h / 2,
      ...end,
      color: color ?? 'red',
      fill: 'full',
    },
  });
  items.push({
    ...{ type: 'line', way: 'straight', width: 3 },
    ...{ from: { x: 20, y: 0 }, to: { item: 'problem', side: 'left' } },
  });
  return { items };
}

const LAYOUTS: { readonly [Kind in BoardPart['kind']]: (part: BoardPartOf<Kind>) => Laid } = {
  ...{ flow, mindmap, tree, timeline, columns, matrix },
  ...{ grid, table, notes, cycle, fishbone },
};
const TINTS: Readonly<Record<BoardPart['kind'], BoardColor>> = {
  ...{ flow: 'blue', mindmap: 'gray', tree: 'gray', timeline: 'gray', columns: 'gray' },
  ...{ matrix: 'white', grid: 'gray', table: 'white', notes: 'yellow', cycle: 'teal' },
  fishbone: 'gray',
};

/** An area with everything of a part in it, its corner at the given place. */
export function layoutBoardPart(
  part: BoardPart,
  nextId: () => string,
  { x, y } = { x: 0, y: 0 },
): BoardItem[] {
  const { items } = (LAYOUTS[part.kind] as (part: BoardPart) => Laid)(part);
  const ids = new Map(items.flatMap(({ key }) => (key ? [[key, nextId()] as const] : [])));
  const boxes = items.filter((item): item is typeof item & BoardBox => item.type !== 'line');
  const around = boxAround([...boxes, ...freeEnds(items)])!;
  // Areas have their names above them.
  const top = Math.max(
    0,
    ...boxes.map((one) => (one.type === 'section' ? 26 - (one.y - around.y) : 0)),
  );
  const [dx, dy] = [x + BOARD_INSET - around.x, y + BOARD_INSET + top - around.y];
  const section: BoardOf<'section'> = {
    ...{ type: 'section', id: nextId(), auto: true, text: part.title ?? '' },
    ...{ x, y, w: around.w + BOARD_INSET * 2, h: around.h + top + BOARD_INSET * 2 },
    color: part.kind === 'notes' && part.color ? part.color : TINTS[part.kind],
  };
  return [
    section,
    ...items.map(({ key, ...item }): BoardItem => {
      const id = key ? ids.get(key)! : nextId();
      const placed = movedBy({ ...item, id } as BoardItem, dx, dy);
      if (placed.type !== 'line') return placed;
      const named = (end: typeof placed.from): typeof placed.from =>
        'item' in end ? { ...end, item: ids.get(end.item)! } : end;
      return { ...placed, from: named(placed.from), to: named(placed.to) };
    }),
  ];
}
const freeEnds = (items: readonly Loose[]): BoardBox[] =>
  items.flatMap((item) =>
    item.type === 'line'
      ? [item.from, item.to].flatMap((end) => ('item' in end ? [] : [{ ...end, w: 0, h: 0 }]))
      : [],
  );

/** An item somewhere else; of a line only the ends that hold on to nothing. */
export function movedBy<Item extends BoardItem>(item: Item, dx: number, dy: number): Item {
  if (item.type !== 'line') return { ...item, x: item.x + dx, y: item.y + dy };
  const shifted = (end: BoardOf<'line'>['from']): BoardOf<'line'>['from'] =>
    'item' in end ? end : { x: end.x + dx, y: end.y + dy };
  return { ...item, from: shifted(item.from), to: shifted(item.to) };
}

/** Once someone has moved an area it stays where they put it. */
export function withoutAuto<Item extends BoardItem>(item: Item): Item {
  if (item.type !== 'section' || !item.auto) return item;
  const { auto: _auto, ...rest } = item;
  return rest as Item;
}

// ---- the parts on the board

/** A board with one more part on it, where there is room for it. */
export function addBoardPart(
  items: readonly BoardItem[],
  part: BoardPart,
  nextId: () => string,
): BoardItem[] {
  const all = boxAround(items.filter(isBoxed));
  const bottom = all ? all.y + all.h : 0;
  const { parts, others } = partsOf(items);
  // The areas close ranks as long as they are all there is. Once someone has put something of
  // their own beside them, or moved one, everything stays where it is.
  const isFree = others.length === 0;
  const at = { x: all?.x ?? 0, y: all ? bottom + (isFree ? 4000 : BELOW) : 0 };
  const added = layoutBoardPart(part, nextId, at);
  return isFree || parts.length === 0 ? arrangeBoard([...items, ...added]) : [...items, ...added];
}

/** The areas nobody has moved, what stands over them, and all that is neither. */
function partsOf(items: readonly BoardItem[]) {
  const parts = items.filter(
    (item): item is BoardOf<'section'> =>
      item.type === 'section' && item.auto === true && !item.locked,
  );
  const carried = parts.map((part) => carriedWith(items, part));
  const inPart = new Set([...parts.map((part) => part.id), ...carried.flatMap((ids) => [...ids])]);
  const rest = items.filter(isBoxed).filter((item) => !inPart.has(item.id));
  const first = Math.min(...parts.map((part) => part.y));
  return {
    ...{ parts, carried },
    heading: rest.filter((item) => item.y + item.h <= first),
    others: rest.filter((item) => item.y + item.h > first),
  };
}

/** How wide a board gets before it goes on below. */
const WIDE = 1640;
const [BETWEEN, BELOW] = [36, 74];

/** What moves along with an area: what is in it, and lines that are. */
export function carriedWith(
  items: readonly BoardItem[],
  section: BoardOf<'section'>,
): ReadonlySet<string> {
  const inside = new Set(itemsIn(items, section).map((item) => item.id));
  const isIn = (end: BoardOf<'line'>['from']): boolean =>
    'item' in end
      ? inside.has(end.item)
      : end.x >= section.x &&
        end.x <= section.x + section.w &&
        end.y >= section.y &&
        end.y <= section.y + section.h;
  for (const item of items)
    if (item.type === 'line' && isIn(item.from) && isIn(item.to)) inside.add(item.id);
  return inside;
}

/**
 * Puts the areas nobody has moved into rows below their heading. Those in one row are of one
 * height, and together as wide as the others. Whatever else is in their way goes below them.
 */
export function arrangeBoard(items: readonly BoardItem[]): BoardItem[] {
  const { parts, carried, heading, others } = partsOf(items);
  if (parts.length === 0) return [...items];
  const above = boxAround(heading);
  /** As large as an area has to be for what is in it. */
  const needs = parts.map((part, at) => {
    const own = items.filter((item) => carried[at]!.has(item.id));
    const inside = boxAround([...own.filter(isBoxed), ...freeEnds(own)]);
    const top = Math.max(
      0,
      ...own.map((one) => (one.type === 'section' ? 26 - (one.y - (inside?.y ?? 0)) : 0)),
    );
    return inside
      ? { inside, top, w: inside.w + BOARD_INSET * 2, h: inside.h + top + BOARD_INSET * 2 }
      : { inside, top, w: part.w, h: part.h };
  });
  const wide = Math.max(WIDE, ...needs.map((need) => need.w));
  const rows: number[][] = [];
  let used = Infinity;
  needs.forEach((need, at) => {
    if (used + BETWEEN + need.w > wide) {
      rows.push([]);
      used = -BETWEEN;
    }
    rows.at(-1)!.push(at);
    used += BETWEEN + need.w;
  });
  const widthOf = (row: readonly number[]): number =>
    row.reduce((sum, at) => sum + needs[at]!.w + BETWEEN, -BETWEEN);
  const widest = Math.max(...rows.map(widthOf));
  const moves = new Map<string, readonly [number, number]>();
  const places = new Map<string, BoardBox>();
  const left = above?.x ?? Math.min(...parts.map((part) => part.x));
  const top = above ? above.y + above.h + 66 : Math.min(...parts.map((part) => part.y));
  let y = top;
  for (const row of rows) {
    const h = Math.max(...row.map((at) => needs[at]!.h));
    const natural = widthOf(row);
    // A row with only little in it stays as it is; stretched it would look empty.
    const more = natural > widest * 0.6 ? (widest - natural) / row.length : 0;
    let x = left;
    for (const at of row) {
      const [part, need] = [parts[at]!, needs[at]!];
      const w = need.w + more;
      places.set(part.id, { x, y, w, h });
      if (need.inside) {
        const dx = x + (w - need.inside.w) / 2 - need.inside.x;
        const dy = y + need.top + BOARD_INSET + Math.min(40, (h - need.h) / 2) - need.inside.y;
        for (const id of carried[at]!) moves.set(id, [dx, dy]);
      }
      x += w + BETWEEN;
    }
    y += h + BELOW;
  }
  const loose = boxAround(others);
  const isInTheWay =
    loose !== null &&
    [...places.values()].some(
      (box) =>
        box.x < loose.x + loose.w &&
        box.x + box.w > loose.x &&
        box.y < loose.y + loose.h &&
        box.y + box.h > loose.y,
    );
  if (isInTheWay) for (const { id } of others) moves.set(id, [0, y - loose.y]);
  return items.map((item): BoardItem => {
    const box = places.get(item.id);
    if (box) return { ...item, ...box } as BoardItem;
    const move = moves.get(item.id);
    return move ? movedBy(item, ...move) : item;
  });
}

// ---- things put into an area later

/** Large enough for what it says now; nothing gets smaller by itself. */
export function fittedItem<Item extends BoardItem>(item: Item): Item {
  if (item.type === 'text') {
    const size = item.size ?? BOARD_WORDS;
    return {
      ...item,
      ...(item.wraps
        ? { h: textBox(item.text, size, item.w).h }
        : textBox(item.text, size, Math.max(640, size * 26))),
    };
  }
  if (item.type !== 'note' && item.type !== 'shape') return item;
  const isPointed =
    item.type === 'shape' &&
    ['diamond', 'hexagon', 'triangle', 'ellipse', 'star', 'cloud'].includes(item.shape);
  const { h } = sizeFor(item.text, {
    ...{ size: item.size ?? BOARD_WORDS, least: item.w, most: item.w },
    room: isPointed ? 0.62 : 1,
  });
  return h > item.h ? { ...item, h } : item;
}

/** The first free place in an area, row by row; below everything when there is none. */
export function placeInArea(
  items: readonly BoardItem[],
  area: BoardBox,
  { w, h }: { readonly w: number; readonly h: number },
): { readonly x: number; readonly y: number } {
  const taken = items.filter(
    (item): item is Exclude<BoardItem, { type: 'line' }> =>
      isBoxed(item) && item.type !== 'section',
  );
  const isFree = (x: number, y: number): boolean =>
    !taken.some(
      (one) =>
        x < one.x + one.w + 10 &&
        x + w + 10 > one.x &&
        y < one.y + one.h + 10 &&
        y + h + 10 > one.y,
    );
  const [left, top] = [area.x + BOARD_INSET, area.y + BOARD_INSET];
  for (let y = top; y + h <= area.y + area.h - BOARD_INSET / 2; y += 12)
    for (let x = left; x + w <= area.x + area.w - BOARD_INSET / 2; x += 12)
      if (isFree(x, y)) return { x, y };
  const inside = taken.filter(
    (one) =>
      one.x < area.x + area.w &&
      one.x + one.w > area.x &&
      one.y < area.y + area.h &&
      one.y + one.h > area.y,
  );
  return { x: left, y: Math.max(top, ...inside.map((one) => one.y + one.h + 14)) };
}

/**
 * Whether an area can be straightened up without losing what its places mean: a flow along its
 * lines, loose notes in rows. Lanes, quarters, columns, axes and rings have a form of their own.
 */
export function canTidy(items: readonly BoardItem[], section: BoardOf<'section'>): boolean {
  const inside = itemsIn(items, section);
  if (section.locked || inside.some((item) => item.type === 'section' || item.locked)) return false;
  const ids = new Set(inside.map((item) => item.id));
  const lines = items.filter((item): item is BoardOf<'line'> => item.type === 'line');
  const carried = carriedWith(items, section);
  if (lines.some((line) => carried.has(line.id) && !('item' in line.from && 'item' in line.to)))
    return false;
  const links = lines.flatMap(({ from, to }) =>
    'item' in from && 'item' in to && ids.has(from.item) && ids.has(to.item)
      ? [[from.item, to.item] as const]
      : [],
  );
  if (links.length === 0) return inside.length > 1 && inside.every((item) => item.type === 'note');
  const tied = new Set(links.flat());
  // Cards under a timeline hang on no line, and would be left behind.
  if (inside.some((item) => !tied.has(item.id) && item.type !== 'note')) return false;
  const isRing = [...tied].every(
    (id) => links.some(([from]) => from === id) && links.some(([, to]) => to === id),
  );
  return !isRing;
}

/** Straightens up what is in an area: along its lines where there are some, in rows otherwise. */
export function tidyArea(items: readonly BoardItem[], section: BoardOf<'section'>): BoardItem[] {
  const inside = itemsIn(items, section).filter((item) => item.type !== 'section' && !item.locked);
  if (inside.length < 2) return [...items];
  const ids = new Set(inside.map((item) => item.id));
  const lines = items.flatMap((item) =>
    item.type === 'line' &&
    'item' in item.from &&
    'item' in item.to &&
    ids.has(item.from.item) &&
    ids.has(item.to.item)
      ? [
          {
            from: item.from.item,
            to: item.to.item,
            ...(item.text ? { label: textWidth(item.text) * 14 } : {}),
          },
        ]
      : [],
  );
  const around = boxAround(inside)!;
  const at = new Map<string, { readonly x: number; readonly y: number }>();
  if (lines.length > 0) {
    const tied = inside.filter((item) =>
      lines.some(({ from, to }) => from === item.id || to === item.id),
    );
    const places = layoutGraph(tied, lines, { down: around.h > around.w * 1.2 });
    for (const [id, one] of places.at) at.set(id, one);
    let x = 0;
    for (const item of inside)
      if (!at.has(item.id)) {
        at.set(item.id, { x, y: places.h + 36 });
        x += item.w + 16;
      }
  } else {
    // As one reads them: rows by how high they are, and from the left in each.
    const tallest = Math.max(...inside.map((item) => item.h));
    const sorted = [...inside].sort(
      (a, b) => Math.round((a.y - b.y) / (tallest * 0.6)) || a.x - b.x,
    );
    const most = Math.max(section.w - BOARD_INSET * 2, Math.max(...inside.map((item) => item.w)));
    let [x, y, high] = [0, 0, 0];
    for (const item of sorted) {
      if (x > 0 && x + item.w > most) [x, y, high] = [0, y + high + 14, 0];
      at.set(item.id, { x, y });
      x += item.w + 14;
      high = Math.max(high, item.h);
    }
  }
  const moved = items.map((item): BoardItem => {
    const place = at.get(item.id);
    return place && isBoxed(item)
      ? { ...item, x: section.x + BOARD_INSET + place.x, y: section.y + BOARD_INSET + place.y }
      : item;
  });
  const now = boxAround(moved.filter((item) => ids.has(item.id)) as unknown as BoardBox[])!;
  const size = {
    w: Math.max(section.w, now.w + BOARD_INSET * 2),
    h: Math.max(section.h, now.h + BOARD_INSET * 2),
  };
  return moved.map((item) => (item.id === section.id ? ({ ...item, ...size } as BoardItem) : item));
}

/** A board of several parts, with its name written large at the top. */
export function boardOfParts({
  title,
  subtitle,
  style,
  parts,
}: {
  readonly title: string;
  readonly subtitle?: string | undefined;
  readonly style: BoardStyleId;
  readonly parts: readonly BoardPart[];
}): Board {
  const at = { type: 'text', x: 0, w: 1, h: 1 } as const;
  const name = fittedItem({ ...at, id: 'title', y: 0, text: title, size: 42, bold: true });
  const start: BoardItem[] = [name];
  if (subtitle)
    start.push(
      fittedItem({
        ...{ ...at, id: 'subtitle', y: name.h + 8 },
        ...{ text: subtitle, size: 20, color: 'gray' },
      }),
    );
  const nextId = boardIds({ items: start });
  const items = parts.reduce((all, part) => addBoardPart(all, part, nextId), start);
  return { version: 1, title, style, items };
}
