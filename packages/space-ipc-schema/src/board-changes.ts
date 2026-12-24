// Applies addressed edits to a whiteboard. The agent names items and says what is to be there; the
// person's dragging and typing arrives as whole items. Both are one list of changes, so an edit in
// one place never undoes what the other did elsewhere.

import { z } from 'zod';
import {
  addBoardPart,
  arrangeBoard,
  BOARD_INSET,
  BoardLayoutError,
  boardTableSize,
  canTidy,
  carriedWith,
  fittedItem,
  movedBy,
  placeInArea,
  tidyArea,
  withoutAuto,
} from './board-layout.js';
import { boardPartSchema } from './board-parts.js';
import {
  boardColorSchema,
  boardIds,
  boardIdSchema,
  boardItemSchema,
  boardSchema,
  boardShapeSchema,
  boardStyleIdSchema,
  boxAround,
  isBoxed,
  isWorded,
  itemsIn,
  liesIn,
  type Board,
  type BoardComment,
  type BoardItem,
  type BoardOf,
} from './boards.js';

const id = boardIdSchema;
const ids = z.array(id).min(1).max(500);
const words = z.string().trim().min(1).max(4000);

export const boardChangeSchema = z.discriminatedUnion('op', [
  /** What a person did: items as they are now, or new ones on top of the others. */
  z.object({ op: z.literal('put'), items: z.array(boardItemSchema).min(1).max(2000) }).strict(),
  z.object({ op: z.literal('add_part'), part: boardPartSchema }).strict(),
  z
    .object({
      op: z.literal('add'),
      type: z.enum(['note', 'shape', 'text']).default('note'),
      text: words,
      color: boardColorSchema.optional(),
      shape: boardShapeSchema.optional(),
      /** The area it goes into; below everything when left out. */
      in: id.optional(),
      /** Lines that come from there, or lead there. */
      from: id.optional(),
      to: id.optional(),
    })
    .strict(),
  z.object({ op: z.literal('text'), item: id, text: z.string().max(4000) }).strict(),
  z
    .object({
      op: z.literal('look'),
      items: ids,
      color: boardColorSchema.optional(),
      fill: z.enum(['full', 'soft', 'none']).optional(),
      shape: boardShapeSchema.optional(),
      size: z.number().min(8).max(200).optional(),
      bold: z.boolean().optional(),
      dash: z.boolean().optional(),
    })
    .strict(),
  /** Into an area, or by so much. */
  z
    .object({
      op: z.literal('move'),
      items: ids,
      to: id.optional(),
      by: z.object({ x: z.number(), y: z.number() }).strict().optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal('link'),
      from: id,
      to: id,
      text: z.string().trim().max(200).optional(),
      dash: z.boolean().optional(),
    })
    .strict(),
  /** An area goes with everything in it, and an item with the lines to it. */
  z.object({ op: z.literal('remove'), items: ids }).strict(),
  z
    .object({
      op: z.literal('order'),
      items: ids,
      to: z.enum(['front', 'forward', 'backward', 'back']),
    })
    .strict(),
  z.object({ op: z.literal('tidy'), section: id }).strict(),
  z.object({ op: z.literal('arrange') }).strict(),
  z
    .object({
      op: z.literal('rows'),
      item: id,
      rows: z
        .array(z.array(z.string().max(1000)).min(1).max(12))
        .min(1)
        .max(60),
    })
    .strict(),
  z.object({ op: z.literal('title'), title: z.string().trim().min(1).max(256) }).strict(),
  z.object({ op: z.literal('style'), style: boardStyleIdSchema }).strict(),
  z
    .object({
      op: z.literal('comment'),
      item: id.optional(),
      x: z.number(),
      y: z.number(),
      text: z.string().trim().min(1).max(1000),
    })
    .strict(),
  z
    .object({
      op: z.literal('reply'),
      comment: id,
      text: z.string().trim().min(1).max(1000),
      by: z.enum(['user', 'agent']).default('agent'),
    })
    .strict(),
  z.object({ op: z.literal('remove_comment'), comment: id }).strict(),
  /** What has not been put on it yet will not be. */
  z.object({ op: z.literal('finish') }).strict(),
]);
export type BoardChange = z.infer<typeof boardChangeSchema>;

export class BoardChangeError extends Error {}

const missing = (what: string): BoardChangeError =>
  new BoardChangeError(`"${what}" is not on the board; read it again`);

function found(items: readonly BoardItem[], wanted: string): BoardItem {
  const item = items.find((one) => one.id === wanted);
  if (!item) throw missing(wanted);
  return item;
}
/** What the user has locked is theirs to unlock. */
function unlocked(items: readonly BoardItem[], wanted: string): BoardItem {
  const item = found(items, wanted);
  if (item.locked)
    throw new BoardChangeError(`"${wanted}" is locked by the user; leave it, or ask them`);
  return item;
}
function areaOf(items: readonly BoardItem[], wanted: string): BoardOf<'section'> {
  const item = found(items, wanted);
  if (item.type !== 'section') throw new BoardChangeError(`"${wanted}" is not an area`);
  return item;
}

/** Lines always end on something: with an item go the lines to it. */
function without(items: readonly BoardItem[], gone: ReadonlySet<string>): BoardItem[] {
  const isLost = (end: BoardOf<'line'>['from']): boolean => 'item' in end && gone.has(end.item);
  return items.filter(
    (item) =>
      !gone.has(item.id) && !(item.type === 'line' && (isLost(item.from) || isLost(item.to))),
  );
}

/**
 * Makes an area as large as it has to be for one more item, and the areas around it with it. What
 * is beside it goes aside by as much as it grew, and what is below goes down.
 */
export function withRoomFor(
  items: readonly BoardItem[],
  section: BoardOf<'section'>,
  newest: string,
  /** What is in it, where it no longer all lies in there. */
  known: ReadonlySet<string> = carriedWith(items, section),
): BoardItem[] {
  const own = new Set([...known, newest]);
  const inside = boxAround(
    items
      .filter(isBoxed)
      .filter((item) => own.has(item.id))
      // The name of an area stands over it.
      .map((item) =>
        item.type === 'section' ? { ...item, y: item.y - 26, h: item.h + 26 } : item,
      ),
  );
  if (!inside) return [...items];
  const left = Math.min(section.x, inside.x - BOARD_INSET);
  const top = Math.min(section.y, inside.y - BOARD_INSET);
  const right = Math.max(section.x + section.w, inside.x + inside.w + BOARD_INSET);
  const bottom = Math.max(section.y + section.h, inside.y + inside.h + BOARD_INSET);
  const [aside, down] = [right - section.x - section.w, bottom - section.y - section.h];
  const outer = areaAround(items, section.id);
  // What lies outside of the area around it is moved when that one has grown, and only once.
  const near = outer ? new Set(carriedWith(items, outer)) : null;
  const placeOf = (item: BoardItem): { x: number; y: number; h: number } => {
    if (isBoxed(item)) return item;
    const free = [item.from, item.to].flatMap((end) => ('item' in end ? [] : [end]));
    return {
      ...{ x: Math.min(...free.map((end) => end.x)), y: Math.min(...free.map((end) => end.y)) },
      h: 0,
    };
  };
  const next = items.map((item): BoardItem => {
    if (item.id === section.id)
      return { ...section, x: left, y: top, w: right - left, h: bottom - top };
    if (own.has(item.id) || item.locked || (near && !near.has(item.id))) return item;
    if (item.type === 'section' && outer) {
      // Lanes stay as wide as each other, and quarters in one row as high.
      if (item.x === section.x && item.w === section.w)
        return {
          ...item,
          ...{ x: left, w: right - left },
          y: item.y >= section.y + section.h - 1 ? item.y + down : item.y,
        };
      if (item.y === section.y && item.h === section.h)
        return {
          ...item,
          ...{ y: top, h: bottom - top },
          x: item.x >= section.x + section.w - 1 ? item.x + aside : item.x,
        };
    }
    const { x, y, h } = placeOf(item);
    if (x === Infinity) return item;
    if (y >= section.y + section.h - 1) return down > 0 ? movedBy(item, 0, down) : item;
    const isBeside = x >= section.x + section.w - 1 && y + h > section.y - 30;
    return isBeside && aside > 0 ? movedBy(item, aside, 0) : item;
  });
  if (!outer) return next;
  const around = next.find((item) => item.id === outer.id) as BoardOf<'section'>;
  return withRoomFor(next, around, section.id, near!);
}

const GAP = 48;
type NewThing = Extract<BoardItem, { type: 'note' | 'shape' | 'text' }>;
function added(
  items: readonly BoardItem[],
  change: Extract<BoardChange, { op: 'add' }>,
  nextId: () => string,
): BoardItem[] {
  const { type, text, color, shape } = change;
  const own = { id: nextId(), x: 0, y: 0, text };
  const near = change.from ?? change.to;
  const model = near ? found(items, near) : undefined;
  const thing: NewThing = fittedItem(
    type === 'note'
      ? { ...own, type, w: 172, h: 92, color: color ?? 'yellow' }
      : type === 'text'
        ? { ...own, type, w: 10, h: 10, ...(color ? { color } : {}) }
        : {
            ...{ ...own, type, shape: shape ?? 'round', color: color ?? 'blue', fill: 'soft' },
            // As large as the one it is tied to, so that they look alike.
            ...(model?.type === 'shape' ? { w: model.w, h: model.h } : { w: 168, h: 64 }),
          },
  );
  const section = change.in ? areaOf(items, change.in) : null;
  const all = boxAround(items.filter(isBoxed));
  const isFree = (x: number, y: number): boolean =>
    !items.some(
      (one) =>
        isBoxed(one) &&
        one.type !== 'section' &&
        x < one.x + one.w + 12 &&
        x + thing.w + 12 > one.x &&
        y < one.y + one.h + 12 &&
        y + thing.h + 12 > one.y,
    );
  /** Of a lane or a quarter only its own height will do; to the right it can grow. */
  const isIn = (y: number): boolean =>
    !section || (y >= section.y && y + thing.h <= section.y + section.h);
  const beside =
    model && isBoxed(model)
      ? [
          { x: model.x + model.w + GAP, y: model.y + (model.h - thing.h) / 2 },
          { x: model.x + (model.w - thing.w) / 2, y: model.y + model.h + GAP },
          { x: model.x - thing.w - GAP, y: model.y + (model.h - thing.h) / 2 },
          // In another lane than the one before it: the same way on, but at the height of its own.
          ...(section
            ? [
                {
                  x: Math.max(section.x + BOARD_INSET, model.x + model.w + GAP),
                  y: section.y + (section.h - thing.h) / 2,
                },
              ]
            : []),
        ].find((at) => isIn(at.y) && isFree(at.x, at.y))
      : undefined;
  const at =
    beside ??
    (section
      ? placeInArea(items, section, thing)
      : { x: all?.x ?? 0, y: all ? all.y + all.h + 40 : 0 });
  const line = (from: string, to: string): BoardItem => ({
    ...{ type: 'line', id: nextId() },
    ...{ from: { item: from }, to: { item: to } },
  });
  const next = [
    ...items,
    { ...thing, ...at },
    ...(change.from ? [line(change.from, thing.id)] : []),
    ...(change.to ? [line(thing.id, change.to)] : []),
  ];
  if (change.to) found(items, change.to);
  return section ? withRoomFor(next, section, thing.id) : next;
}

function changeComments(
  board: Board,
  change: Extract<BoardChange, { op: 'comment' | 'reply' | 'remove_comment' }>,
): Board {
  const comments = board.comments ?? [];
  if (change.op === 'comment') {
    if (change.item) found(board.items, change.item);
    const used = comments.map((comment) => Number(comment.id.slice(1)) || 0);
    const comment: BoardComment = {
      id: `c${Math.max(0, ...used) + 1}`,
      ...(change.item ? { item: change.item } : {}),
      ...{ x: Math.round(change.x), y: Math.round(change.y) },
      thread: [{ by: 'user', text: change.text }],
    };
    return { ...board, comments: [...comments, comment] };
  }
  if (!comments.some((comment) => comment.id === change.comment))
    throw new BoardChangeError(`comment "${change.comment}" does not exist`);
  return {
    ...board,
    comments:
      change.op === 'remove_comment'
        ? comments.filter((comment) => comment.id !== change.comment)
        : comments.map((comment) =>
            comment.id === change.comment
              ? { ...comment, thread: [...comment.thread, { by: change.by, text: change.text }] }
              : comment,
          ),
  };
}

function reordered(
  items: readonly BoardItem[],
  change: Extract<BoardChange, { op: 'order' }>,
): BoardItem[] {
  const picked = new Set(change.items);
  // An area takes along what is in it, or it would come to lie over that.
  for (const item of items)
    if (item.type === 'section' && change.items.includes(item.id))
      for (const one of carriedWith(items, item)) picked.add(one);
  if (change.to === 'front' || change.to === 'back') {
    const [own, others] = [
      items.filter((item) => picked.has(item.id)),
      items.filter((item) => !picked.has(item.id)),
    ];
    return change.to === 'front' ? [...others, ...own] : [...own, ...others];
  }
  const step = change.to === 'forward' ? 1 : -1;
  const next = [...items];
  const order = step > 0 ? [...next.keys()].reverse() : [...next.keys()];
  for (const at of order) {
    const [own, other] = [next[at]!, next[at + step]];
    if (!other || !picked.has(own.id) || picked.has(other.id)) continue;
    [next[at], next[at + step]] = [other, own];
  }
  return next;
}

function changeItems(
  items: readonly BoardItem[],
  change: BoardChange,
  nextId: () => string,
): BoardItem[] {
  const edit = (wanted: readonly string[], how: (item: BoardItem) => BoardItem): BoardItem[] => {
    for (const one of wanted) unlocked(items, one);
    return items.map((item) => (wanted.includes(item.id) ? how(item) : item));
  };
  switch (change.op) {
    case 'put': {
      const given = new Map(change.items.map((item) => [item.id, item]));
      const known = new Set(items.map((item) => item.id));
      const fresh = change.items.filter((item) => !known.has(item.id));
      const next = items.map((item) => given.get(item.id) ?? item);
      // A new area goes below what may come to lie in it, and above the one it lies in itself.
      for (const area of fresh)
        if (area.type === 'section') {
          const isUnder = (item: BoardItem): boolean =>
            item.type === 'section' && liesIn(area, item) && item.w * item.h > area.w * area.h;
          const under = next.reduce((last, item, at) => (isUnder(item) ? at : last), -1);
          next.splice(under + 1, 0, area);
        }
      const all = [...next, ...fresh.filter((item) => item.type !== 'section')];
      // A line always ends on something that is there.
      const there = new Set(all.map((item) => item.id));
      const isHeld = (end: BoardOf<'line'>['from']): boolean =>
        !('item' in end) || there.has(end.item);
      return all.filter((item) => item.type !== 'line' || (isHeld(item.from) && isHeld(item.to)));
    }
    case 'add_part':
      return addBoardPart(items, change.part, nextId);
    case 'add':
      return added(items, change, nextId);
    case 'text': {
      const next = edit([change.item], (item) => {
        if (item.type === 'line' || item.type === 'section')
          return { ...item, text: change.text.slice(0, 200) };
        if (!isWorded(item))
          throw new BoardChangeError(`"${item.id}" is a ${item.type} and has no words of its own`);
        return fittedItem({ ...item, text: change.text });
      });
      // It was in there before it got so long.
      const area = areaAround(items, change.item);
      return area ? withRoomFor(next, area, change.item) : next;
    }
    case 'look': {
      const { color, fill, shape, size, bold, dash } = change;
      const next = edit(change.items, (item) =>
        fittedItem({
          ...item,
          ...(color !== undefined && item.type !== 'image' ? { color } : {}),
          ...(item.type === 'shape' && fill ? { fill } : {}),
          ...(item.type === 'shape' && shape ? { shape } : {}),
          ...(size !== undefined && (isWorded(item) || item.type === 'table') ? { size } : {}),
          ...(bold !== undefined && isWorded(item) ? { bold } : {}),
          ...(dash !== undefined && item.type === 'line'
            ? { dash: dash ? (true as const) : undefined }
            : {}),
        } as BoardItem),
      );
      if (size === undefined && shape === undefined) return next;
      // Larger words may need more room than their area has.
      return change.items.reduce((all, one) => {
        const area = areaAround(items, one);
        const now = area && all.find((item) => item.id === area.id);
        return now ? withRoomFor(all, now as BoardOf<'section'>, one) : all;
      }, next);
    }
    case 'move': {
      if (change.by) {
        const { x, y } = change.by;
        const along = new Set(change.items);
        for (const one of change.items) {
          const item = unlocked(items, one);
          if (item.type === 'section')
            for (const other of carriedWith(items, item)) along.add(other);
        }
        return items.map((item) =>
          along.has(item.id) && !item.locked ? withoutAuto(movedBy(item, x, y)) : item,
        );
      }
      if (!change.to) throw new BoardChangeError('"move" needs "to", an area, or "by"');
      let next = [...items];
      for (const one of change.items) {
        const [item, area] = [unlocked(next, one), areaOf(next, change.to)];
        if (!isBoxed(item)) throw new BoardChangeError(`"${one}" is a line and goes with its ends`);
        const others = next.filter((other) => other.id !== one);
        const at = placeInArea(others, area, item);
        next = withRoomFor(
          next.map((other) => (other.id === one ? ({ ...other, ...at } as BoardItem) : other)),
          area,
          one,
        );
      }
      return next;
    }
    case 'link': {
      for (const end of [change.from, change.to])
        if (!isBoxed(found(items, end))) throw new BoardChangeError(`"${end}" is a line itself`);
      if (change.from === change.to) throw new BoardChangeError('a line needs two different ends');
      return [
        ...items,
        {
          ...{ type: 'line', id: nextId(), from: { item: change.from }, to: { item: change.to } },
          ...(change.text ? { text: change.text } : {}),
          ...(change.dash ? { dash: true as const } : {}),
        },
      ];
    }
    case 'remove': {
      const gone = new Set(change.items);
      for (const one of change.items) {
        const item = unlocked(items, one);
        if (item.type !== 'section') continue;
        const inside = carriedWith(items, item);
        for (const other of items) if (inside.has(other.id) && !other.locked) gone.add(other.id);
      }
      return without(items, gone);
    }
    case 'order':
      return reordered(items, change);
    case 'tidy':
      if (!canTidy(items, areaOf(items, change.section)))
        throw new BoardChangeError(
          `"${change.section}" has a form of its own, such as lanes, quarters or columns, and stays as it is; only a flow or loose notes can be tidied`,
        );
      return tidyArea(items, areaOf(items, change.section));
    case 'arrange': {
      // All of them, wherever they have been put; areas inside another one stay in it.
      const inner = new Set(
        items.flatMap((item) =>
          item.type === 'section' ? itemsIn(items, item).map((one) => one.id) : [],
        ),
      );
      return arrangeBoard(
        items.map((item) =>
          item.type === 'section' && !inner.has(item.id) && !item.locked
            ? { ...item, auto: true as const }
            : item,
        ),
      );
    }
    case 'rows':
      return edit([change.item], (item) => {
        if (item.type !== 'table') throw new BoardChangeError(`"${item.id}" is not a table`);
        const across = Math.max(...change.rows.map((row) => row.length));
        const rows = change.rows.map((row) =>
          Array.from({ length: across }, (_, at) => row[at] ?? ''),
        );
        const isAlike = item.widths?.length === across;
        const { h, widths } = boardTableSize(rows, item.w, item.size);
        return { ...item, rows, h, widths: isAlike ? item.widths : widths };
      });
    default:
      return [...items];
  }
}

/** The smallest area an item lies in. */
export function areaAround(
  items: readonly BoardItem[],
  wanted: string,
): BoardOf<'section'> | undefined {
  const item = items.find((one) => one.id === wanted);
  if (!item || !isBoxed(item)) return undefined;
  return items
    .filter((area): area is BoardOf<'section'> => area.type === 'section' && area.id !== wanted)
    .filter(
      (area) =>
        liesIn(item, area) && (item.type !== 'section' || item.w * item.h < area.w * area.h),
    )
    .sort((a, b) => a.w * a.h - b.w * b.h)[0];
}

function applyOne(board: Board, change: BoardChange): Board {
  switch (change.op) {
    case 'title':
      return { ...board, title: change.title };
    case 'style':
      return { ...board, style: change.style };
    case 'comment':
    case 'reply':
    case 'remove_comment':
      return changeComments(board, change);
    case 'finish': {
      const { coming: _coming, ...rest } = board;
      return rest;
    }
    default:
      break;
  }
  const items = changeItems(board.items, change, boardIds(board));
  const there = new Set(items.map((item) => item.id));
  const { comments, coming, ...rest } = board;
  // The first of what was still to come is this one.
  const left = change.op === 'add_part' ? (coming ?? []).slice(1) : (coming ?? []);
  return {
    ...{ ...rest, items },
    ...(comments
      ? {
          // What was said about something that is gone stays where it was said.
          comments: comments.map(({ item, ...comment }) =>
            item && there.has(item) ? { ...comment, item } : comment,
          ),
        }
      : {}),
    ...(left.length > 0 ? { coming: left } : {}),
  };
}

/** All of them or none. Throws BoardChangeError, in words for whoever asked for them. */
export function applyBoardChanges(board: Board, changes: readonly BoardChange[]): Board {
  let next = board;
  for (const change of changes) {
    try {
      next = applyOne(next, change);
    } catch (error) {
      if (error instanceof BoardLayoutError) throw new BoardChangeError(error.message);
      throw error;
    }
  }
  const checked = boardSchema.safeParse(next);
  if (!checked.success) {
    const issue = checked.error.issues[0]!;
    throw new BoardChangeError(`${issue.path.join('.')}: ${issue.message}`);
  }
  return next;
}

const NAMED: Readonly<Record<BoardItem['type'], string>> = {
  ...{ note: 'note', shape: 'shape', text: 'text', section: 'area', line: 'line' },
  ...{ pen: 'drawn by hand', image: 'picture', table: 'table' },
};
function described(item: BoardItem): string {
  const color = 'color' in item && item.color ? ` ${item.color}` : '';
  const locked = item.locked ? ' locked' : '';
  if (item.type === 'line') {
    const end = (one: BoardOf<'line'>['from']): string =>
      'item' in one ? one.item : `(${Math.round(one.x)},${Math.round(one.y)})`;
    return `${item.id} line ${end(item.from)} -> ${end(item.to)}${item.text ? ` ${JSON.stringify(item.text)}` : ''}`;
  }
  const kind = item.type === 'shape' && item.shape !== 'round' ? ` ${item.shape}` : '';
  const said =
    item.type === 'table'
      ? ` ${JSON.stringify(item.rows)}`
      : 'text' in item
        ? ` ${JSON.stringify(item.text)}`
        : '';
  return `${item.id} ${NAMED[item.type]}${kind}${color}${locked}${said}`;
}

/** The board in words for the agent: each area with what is in it, then what lies outside. */
export function describeBoard({ items, comments = [] }: Board, only?: string): string {
  const areas = items.filter((item): item is BoardOf<'section'> => item.type === 'section');
  const home = new Map(items.map((item) => [item.id, areaAround(items, item.id)?.id]));
  for (const item of items)
    if (item.type === 'line')
      home.set(item.id, 'item' in item.from ? home.get(item.from.item) : undefined);
  const lines = (area: string | undefined, indent: string): string[] =>
    items
      .filter((item) => home.get(item.id) === area && item.id !== area)
      .sort((a, b) => Number(a.type === 'line') - Number(b.type === 'line') || readingOrder(a, b))
      .flatMap((item) => [
        `${indent}${described(item)}`,
        ...(item.type === 'section' ? lines(item.id, `${indent}  `) : []),
      ]);
  const wanted = only ? areas.filter((area) => area.id === only) : null;
  const said = comments.map(({ id: name, item, x, y, thread }) => {
    const talk = thread.map(({ by, text }) => `${by}: ${JSON.stringify(text)}`).join(' / ');
    const open = thread.at(-1)!.by === 'user' ? ' [unanswered]' : '';
    return `comment ${name} on ${item ?? `the board at ${x},${y}`}${open} ${talk}`;
  });
  return [
    ...(wanted
      ? wanted.flatMap((area) => [described(area), ...lines(area.id, '  ')])
      : lines(undefined, '')),
    ...said,
  ].join('\n');
}
function readingOrder(a: BoardItem, b: BoardItem): number {
  if (!isBoxed(a) || !isBoxed(b)) return 0;
  return Math.abs(a.y - b.y) > Math.min(a.h, b.h) / 2 ? a.y - b.y : a.x - b.x;
}
