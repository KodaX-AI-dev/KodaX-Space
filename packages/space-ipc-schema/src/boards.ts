// Whiteboard contract shared by the agent tools (main) and the board (renderer).
//
// A board is one plane without edges and a list of items on it, from the back to the front. Lines
// hold on to the items they join, so they follow wherever those go. The agent says what a part of
// the board is about, and board-layout.ts puts it in its place; from then on every item is free.

import { z } from 'zod';
import { slidePictureIdSchema } from './slide-pictures.js';

export const MAX_BOARD_ITEMS = 2000;
export const BOARD_STYLE_IDS = ['clear', 'vivid', 'calm', 'ink'] as const;
export const boardStyleIdSchema = z.enum(BOARD_STYLE_IDS);
export type BoardStyleId = z.infer<typeof boardStyleIdSchema>;
export const DEFAULT_BOARD_STYLE: BoardStyleId = 'clear';

/** By name, so that another look changes the colors and not what they stand for. */
export const BOARD_COLORS = [
  ...(['yellow', 'orange', 'red', 'pink', 'purple'] as const),
  ...(['blue', 'teal', 'green', 'gray', 'white'] as const),
] as const;
export const boardColorSchema = z.union([
  z.enum(BOARD_COLORS),
  z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'color must be a name or #RRGGBB'),
]);
export type BoardColor = z.infer<typeof boardColorSchema>;

export const BOARD_SHAPES = [
  ...(['rect', 'round', 'pill', 'ellipse', 'diamond', 'hexagon'] as const),
  ...(['parallelogram', 'cylinder', 'document', 'cloud', 'triangle', 'star'] as const),
] as const;
export const boardShapeSchema = z.enum(BOARD_SHAPES);
export type BoardShape = z.infer<typeof boardShapeSchema>;

export const boardIdSchema = z
  .string()
  .regex(/^[a-z0-9-]{1,40}$/, 'id must be lowercase letters, digits or -');
const FAR = 200_000;
const place = { x: z.number().min(-FAR).max(FAR), y: z.number().min(-FAR).max(FAR) };
const box = { ...place, w: z.number().min(1).max(FAR), h: z.number().min(1).max(FAR) };
const held = {
  id: boardIdSchema,
  /** Not moved, changed or removed until it is let go again. */
  locked: z.literal(true).optional(),
  /** Items with the same name move together. */
  group: boardIdSchema.optional(),
};
export const boardAlignSchema = z.enum(['left', 'center', 'right']);
/** How the words of an item look, all of them alike. */
const looks = {
  size: z.number().min(8).max(200).optional(),
  bold: z.boolean().optional(),
  italic: z.literal(true).optional(),
  underline: z.literal(true).optional(),
  strike: z.literal(true).optional(),
  align: boardAlignSchema.optional(),
};
export type BoardAlign = z.infer<typeof boardAlignSchema>;

const words = z.string().max(4000);
export const boardSideSchema = z.enum(['top', 'right', 'bottom', 'left']);
export type BoardSide = z.infer<typeof boardSideSchema>;
const endSchema = z.union([
  /** On an item, at the side that suits best unless one is named. */
  z.object({ item: boardIdSchema, side: boardSideSchema.optional() }).strict(),
  z.object(place).strict(),
]);
export type BoardEnd = z.infer<typeof endSchema>;

export const boardItemSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('note'),
    ...held,
    ...box,
    text: words,
    color: boardColorSchema,
    ...looks,
  }),
  z.object({
    type: z.literal('shape'),
    ...held,
    ...box,
    shape: boardShapeSchema,
    text: words,
    color: boardColorSchema,
    /** Filled in its color; a light shade of it with an outline; or the outline alone. */
    fill: z.enum(['full', 'soft', 'none']).optional(),
    ...looks,
  }),
  /** Words on the plane itself. */
  z.object({
    type: z.literal('text'),
    ...held,
    ...box,
    text: words,
    color: boardColorSchema.optional(),
    /** Keeps to the width it was given; otherwise it is as wide as its words. */
    wraps: z.literal(true).optional(),
    ...looks,
  }),
  /** An area with a name; what lies in it goes where it goes. */
  z.object({
    type: z.literal('section'),
    ...held,
    ...box,
    text: z.string().max(200),
    color: boardColorSchema,
    /** Put here by the program, which may still make room; gone once someone has moved it. */
    auto: z.literal(true).optional(),
  }),
  z.object({
    type: z.literal('line'),
    ...held,
    from: endSchema,
    to: endSchema,
    way: z.enum(['elbow', 'straight', 'curve']).optional(),
    /** Where there is an arrow head; at the end when left out. */
    heads: z.enum(['end', 'start', 'both', 'none']).optional(),
    dash: z.literal(true).optional(),
    width: z.number().min(1).max(12).optional(),
    color: boardColorSchema.optional(),
    text: z.string().max(200).optional(),
    /** How far the middle leg was pulled out of its place. */
    bend: z.number().min(-FAR).max(FAR).optional(),
  }),
  z.object({
    type: z.literal('pen'),
    ...held,
    ...box,
    /** x and y in turn, from the corner of the box. */
    points: z.array(z.number()).min(2).max(8000),
    color: boardColorSchema,
    width: z.number().min(1).max(60),
    /** Broad, and what is below can be seen through it. */
    marker: z.literal(true).optional(),
  }),
  z.object({
    type: z.literal('image'),
    ...held,
    ...box,
    asset: slidePictureIdSchema,
  }),
  z.object({
    type: z.literal('table'),
    ...held,
    ...box,
    rows: z
      .array(z.array(z.string().max(1000)).min(1).max(12))
      .min(1)
      .max(60),
    /** Shares of the width, by column. */
    widths: z.array(z.number().min(0.02).max(1)).max(12).optional(),
    size: z.number().min(8).max(60).optional(),
    color: boardColorSchema.optional(),
  }),
]);
export type BoardItem = z.infer<typeof boardItemSchema>;
export type BoardKind = BoardItem['type'];
export type BoardOf<Kind extends BoardKind> = Extract<BoardItem, { type: Kind }>;
/** Everything but lines lies in a box of its own. */
export type BoardBoxed = Exclude<BoardItem, { type: 'line' }>;
export type BoardWorded = Extract<BoardItem, { type: 'note' | 'shape' | 'text' }>;

/** A remark on an item, or on a place. The agent answers below it. */
export const boardCommentSchema = z.object({
  id: boardIdSchema,
  item: boardIdSchema.optional(),
  ...place,
  thread: z
    .array(z.object({ by: z.enum(['user', 'agent']), text: z.string().min(1).max(1000) }))
    .min(1)
    .max(20),
});
export type BoardComment = z.infer<typeof boardCommentSchema>;

export const boardSchema = z.object({
  version: z.literal(1),
  title: z.string().min(1).max(256),
  /** A board in a look there is no longer still opens, in the usual one. */
  style: boardStyleIdSchema.catch(DEFAULT_BOARD_STYLE),
  items: z.array(boardItemSchema).max(MAX_BOARD_ITEMS),
  comments: z.array(boardCommentSchema).max(200).optional(),
  /** What the agent has still to put on it, by name. */
  coming: z.array(z.string().min(1).max(200)).max(40).optional(),
});
export type Board = z.infer<typeof boardSchema>;

/** Reads a stored board; null when it is not one this version can show. */
export function parseBoard(content: string): Board | null {
  try {
    const parsed = boardSchema.safeParse(JSON.parse(content));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export interface BoardBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}
export const isBoxed = (item: BoardItem): item is BoardBoxed => item.type !== 'line';
export const isWorded = (item: BoardItem): item is BoardWorded =>
  item.type === 'note' || item.type === 'shape' || item.type === 'text';

export function boxAround(boxes: readonly BoardBox[]): BoardBox | null {
  if (boxes.length === 0) return null;
  const x = Math.min(...boxes.map((one) => one.x));
  const y = Math.min(...boxes.map((one) => one.y));
  const right = Math.max(...boxes.map((one) => one.x + one.w));
  const bottom = Math.max(...boxes.map((one) => one.y + one.h));
  return { x, y, w: right - x, h: bottom - y };
}

/** Empty room around a board in a file. */
export const BOARD_MARGIN = 48;
/** What is taken up on a board, the names of its areas and free ends of lines included. */
export function boardExtent(items: readonly BoardItem[], room = 0): BoardBox | null {
  const boxes = items.flatMap((item): BoardBox[] => {
    if (item.type === 'section') return [{ x: item.x, y: item.y - 28, w: item.w, h: item.h + 28 }];
    if (item.type !== 'line') return [item];
    return [item.from, item.to].flatMap((end) => ('item' in end ? [] : [{ ...end, w: 0, h: 0 }]));
  });
  const all = boxAround(boxes);
  return all && { x: all.x - room, y: all.y - room, w: all.w + room * 2, h: all.h + room * 2 };
}

/** Whether the middle of one box lies in another. */
export const liesIn = (inner: BoardBox, outer: BoardBox): boolean => {
  const [x, y] = [inner.x + inner.w / 2, inner.y + inner.h / 2];
  return x >= outer.x && x <= outer.x + outer.w && y >= outer.y && y <= outer.y + outer.h;
};

/** What goes along with a section: whatever lies in it, areas inside of it included. */
export function itemsIn(items: readonly BoardItem[], section: BoardOf<'section'>): BoardBoxed[] {
  return items.filter(
    (item): item is BoardBoxed =>
      isBoxed(item) &&
      item.id !== section.id &&
      liesIn(item, section) &&
      // Of two areas over each other the smaller one is the one inside.
      (item.type !== 'section' || item.w * item.h < section.w * section.h),
  );
}

/** What an item says, for finding things and for the agent. */
export function boardWords(item: BoardItem): string {
  if (item.type === 'table') return item.rows.map((row) => row.join('\t')).join('\n');
  return 'text' in item ? (item.text ?? '') : '';
}

/** Ids for new items, none of them ever used here, so an old reference cannot point elsewhere. */
export function boardIds(board: Pick<Board, 'items' | 'comments'>): () => string {
  const known = [
    ...board.items.map((item) => item.id),
    ...(board.comments ?? []).flatMap((comment) => comment.item ?? []),
  ];
  let last = Math.max(0, ...known.map((name) => Number(/^i(\d+)$/.exec(name)?.[1] ?? 0)));
  return () => {
    last += 1;
    return `i${last}`;
  };
}
