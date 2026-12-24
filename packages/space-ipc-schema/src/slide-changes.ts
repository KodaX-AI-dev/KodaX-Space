// Applies addressed edits to a deck. Every edit names a page id and an element id, so changing one
// title cannot disturb anything else on the deck. The agent's tool and the person editing by hand
// use the same list of edits, so neither can undo what the other did elsewhere.

import { z } from 'zod';
import { slidePictureIdSchema } from './slide-pictures.js';
import { slideContentSchema } from './slide-content.js';
import {
  fitTextSize,
  layoutSlidePage,
  pageInStyle,
  textElement,
  textHeight,
} from './slide-layout.js';
import {
  cellsOfRow,
  inBlock,
  joinCells,
  splitCells,
  tidyCells,
  wholeBlock,
  withCells,
  type CellBlock,
  type SlideTable,
} from './slide-table.js';
import { MARK_KEYS, markAll, markWords } from './slide-words.js';
import {
  MAX_SLIDE_PAGES,
  slideAlignSchema,
  slideBorderSchema,
  slideCellSchema,
  slideChartKindSchema,
  slideColorSchema,
  slideCropSchema,
  slideDeckSchema,
  slideElementSchema,
  slideHeightsSchema,
  slideMarkSchema,
  slidePageSchema,
  slidePlanSchema,
  slideRowsSchema,
  slideSeriesSchema,
  slideShapeSchema,
  slideStrokesSchema,
  slideStyleIdSchema,
  slideToneSchema,
  slideTypefaceSchema,
  slideValignSchema,
  slideWidthsSchema,
  type SlideCell,
  type SlideDeck,
  type SlideElement,
  type SlidePage,
  type SlidePlan,
} from './slides.js';

const target = { page: z.string().min(1).max(40), element: z.string().min(1).max(40) };
const position = z.number().finite().optional();
/** From one to another, both included. */
const span = z.tuple([z.number().int().min(0), z.number().int().min(0)]);

export const slideChangeSchema = z.discriminatedUnion('op', [
  z
    .object({
      op: z.literal('text'),
      ...target,
      text: z.string().max(4000),
      /** Parts that look different; none when left out. */
      marks: z.array(slideMarkSchema).max(400).optional(),
      /** False keeps the size as it is, for someone typing it in themselves. */
      fit: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal('format'),
      ...target,
      /** Only this part: words of a text, or a block of cells counted from 0. */
      part: z
        .union([
          z.string().min(1).max(400),
          z.object({ start: z.number().int().min(0), end: z.number().int().min(1) }).strict(),
          z.object({ rows: span, columns: span }).strict(),
        ])
        .optional(),
      size: z.number().min(8).max(200).optional(),
      bold: z.boolean().optional(),
      italic: z.boolean().optional(),
      underline: z.boolean().optional(),
      strike: z.boolean().optional(),
      header: z.boolean().optional(),
      /** Makes one cell of the block of cells, or takes a joined one apart again. */
      merge: z.boolean().optional(),
      flipX: z.boolean().optional(),
      flipY: z.boolean().optional(),
      color: slideColorSchema.optional(),
      align: slideAlignSchema.optional(),
      valign: slideValignSchema.optional(),
      spacing: z.number().min(0).max(20).optional(),
      shape: slideShapeSchema.optional(),
      rotate: z.number().min(-180).max(180).optional(),
      opacity: z.number().min(0.05).max(1).optional(),
      locked: z.boolean().optional(),
      // Null takes these away again.
      typeface: slideTypefaceSchema.nullish(),
      highlight: slideColorSchema.nullish(),
      list: z.enum(['bullet', 'number']).nullish(),
      leading: z.number().min(0.8).max(3).nullish(),
      /** The ground of a shape, or one behind a text. */
      fill: slideColorSchema.nullish(),
      border: slideBorderSchema.nullish(),
      group: z.string().min(1).max(40).nullish(),
    })
    .strict(),
  z
    .object({ op: z.literal('box'), ...target, x: position, y: position, w: position, h: position })
    .strict(),
  z
    .object({
      op: z.literal('chart'),
      ...target,
      chart: slideChartKindSchema.optional(),
      categories: z.array(z.string().max(60)).min(1).max(24).optional(),
      series: z.array(slideSeriesSchema).min(1).max(6).optional(),
      highlight: z.string().max(60).optional(),
      /** The category whose value is called out; null for none. */
      mark: z.string().max(60).nullish(),
    })
    .strict(),
  z
    .object({
      op: z.literal('table'),
      ...target,
      rows: slideRowsSchema,
      /** The row that matters, counted with the header as 0; null for none. */
      mark: z.number().int().min(1).max(29).nullish(),
      widths: slideWidthsSchema.optional(),
      heights: slideHeightsSchema.optional(),
      cells: z.array(slideCellSchema).max(360).optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal('image'),
      ...target,
      image: slidePictureIdSchema.optional(),
      fit: z.enum(['cover', 'contain']).optional(),
      /** Null shows the whole picture again, the way `fit` says. */
      crop: slideCropSchema.nullish(),
    })
    .strict(),
  z
    .object({
      op: z.literal('add_image'),
      page: target.page,
      image: slidePictureIdSchema,
      x: z.number(),
      y: z.number(),
      w: z.number(),
      h: z.number(),
      fit: z.enum(['cover', 'contain']).default('contain'),
    })
    .strict(),
  z.object({ op: z.literal('remove'), ...target }).strict(),
  z
    .object({
      op: z.literal('order'),
      ...target,
      to: z.enum(['front', 'forward', 'backward', 'back']),
    })
    .strict(),
  z
    .object({
      op: z.literal('add'),
      page: target.page,
      /** A whole element; the id it carries is replaced by a new one. */
      element: slideElementSchema,
    })
    .strict(),
  z.object({ op: z.literal('notes'), page: target.page, notes: z.string().max(4000) }).strict(),
  z
    .object({
      op: z.literal('comment'),
      page: target.page,
      element: target.element.optional(),
      x: z.number().default(0),
      y: z.number().default(0),
      marks: slideStrokesSchema.optional(),
      text: z.string().trim().min(1).max(1000),
    })
    .strict(),
  z
    .object({
      op: z.literal('reply'),
      page: target.page,
      comment: z.string().max(40),
      text: z.string().trim().min(1).max(1000),
      by: z.enum(['user', 'agent']).default('agent'),
    })
    .strict(),
  z
    .object({
      op: z.literal('remove_comment'),
      page: target.page,
      comment: z.string().max(40),
    })
    .strict(),
  z.object({ op: z.literal('tone'), page: target.page, tone: slideToneSchema.optional() }).strict(),
  z
    .object({
      op: z.literal('background'),
      page: target.page,
      /** Left out, the page goes back to the style's own. */
      color: slideColorSchema.optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal('add_text'),
      page: target.page,
      text: z.string().min(1).max(4000),
      x: z.number(),
      y: z.number(),
      w: z.number(),
      h: z.number(),
      size: z.number().min(8).max(200).optional(),
      color: slideColorSchema.optional(),
    })
    .strict(),
  z
    .object({ op: z.literal('replace_page'), page: target.page, content: slideContentSchema })
    .strict(),
  z
    .object({
      op: z.literal('add_page'),
      after: z.string().max(40).optional(),
      content: slideContentSchema,
    })
    .strict(),
  z.object({ op: z.literal('duplicate_page'), page: target.page }).strict(),
  /** A page copied before, here or in another deck; it gets an id of its own. */
  z
    .object({ op: z.literal('paste_page'), after: z.string().max(40), copy: slidePageSchema })
    .strict(),
  z.object({ op: z.literal('skip'), page: target.page, skip: z.boolean() }).strict(),
  z
    .object({
      op: z.literal('move_page'),
      page: target.page,
      /** The page it goes behind; left out, it becomes the first. */
      after: z.string().max(40).optional(),
    })
    .strict(),
  z.object({ op: z.literal('remove_page'), page: target.page }).strict(),
  z.object({ op: z.literal('style'), style: slideStyleIdSchema }).strict(),
  z.object({ op: z.literal('brand'), brand: z.string().trim().max(60) }).strict(),
  /** What is to come, every page of it, in order. */
  z
    .object({ op: z.literal('plan'), coming: z.array(slidePlanSchema).min(1).max(MAX_SLIDE_PAGES) })
    .strict(),
  /** The user is done with the plan, so its pages can be written. */
  z.object({ op: z.literal('start') }).strict(),
  /** No more pages are coming, though more were planned. */
  z.object({ op: z.literal('finish') }).strict(),
]);
export type SlideChange = z.infer<typeof slideChangeSchema>;

export class SlideChangeError extends Error {}

function pageAt(deck: SlideDeck, id: string): number {
  const index = deck.pages.findIndex((page) => page.id === id);
  if (index < 0) {
    const known = deck.pages.map((page) => page.id).join(', ');
    throw new SlideChangeError(`page "${id}" does not exist (pages: ${known})`);
  }
  return index;
}

/** A page id never used on this deck, so an old reference cannot point at a different page. */
export function nextPageId(pages: readonly SlidePage[]): string {
  const used = pages.map((page) => Number(/^p(\d+)$/.exec(page.id)?.[1] ?? 0));
  return `p${Math.max(0, ...used) + 1}`;
}

function nextElementId(page: SlidePage, type: SlideElement['type']): string {
  const kind = type === 'rect' ? 'shape' : type;
  let index = 1;
  while (page.elements.some((element) => element.id === `${kind}-${index}`)) index += 1;
  return `${kind}-${index}`;
}

const withElement = (page: SlidePage, element: SlideElement): SlidePage => ({
  ...page,
  elements: [...page.elements, { ...element, id: nextElementId(page, element.type) }],
});

function defined<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined),
  ) as Partial<T>;
}

const HELD = ['locked', 'group'] as const;
const LOOKS = [...HELD, 'rotate', 'opacity', 'border'] as const;
/** What can be formatted on each kind of element; anything else is refused. */
const FORMATS: Readonly<Record<SlideElement['type'], readonly string[]>> = {
  text: [...LOOKS, ...MARK_KEYS, 'align', 'valign', 'spacing', 'leading', 'list', 'fill', 'shape'],
  rect: [...LOOKS, 'fill', 'shape', 'flipX', 'flipY'],
  image: [...LOOKS, 'shape', 'flipX', 'flipY'],
  table: [...HELD, 'size', 'typeface', 'header'],
  chart: HELD,
};

export type SlideFormat = Omit<
  Extract<SlideChange, { op: 'format' }>,
  'op' | 'page' | 'element' | 'part'
>;
/** What every kind has unless told otherwise; null where there is simply none. */
const PLAIN = {
  size: undefined,
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  color: undefined,
  align: 'left',
  valign: 'top',
  spacing: 0,
  leading: null,
  typeface: null,
  fill: null,
  shape: 'rect',
  opacity: 1,
  border: null,
} as const;

/** The looks of one element, as a format for another: whatever both kinds can have. */
export function copiedLooks(from: SlideElement, to: SlideElement): SlideFormat {
  const shared = Object.entries(PLAIN).filter(
    ([key]) => FORMATS[from.type].includes(key) && FORMATS[to.type].includes(key),
  );
  const looks = shared.map(([key, plain]) => [key, from[key as keyof SlideElement] ?? plain]);
  // A shape without a ground is nothing at all.
  const kept = looks.filter(([key, value]) => !(to.type === 'rect' && key === 'fill' && !value));
  return defined(Object.fromEntries(kept) as SlideFormat);
}

type ElementChange = Exclude<Extract<SlideChange, { element: string }>, { op: 'remove' | 'order' }>;

type TextElement = Extract<SlideElement, { type: 'text' }>;

/** A shape someone writes in: a text with that shape as its ground. */
export function textInShape(shape: Extract<SlideElement, { type: 'rect' }>): TextElement {
  const { flipX: _x, flipY: _y, ...rest } = shape;
  return {
    ...rest,
    type: 'text',
    text: '',
    size: 28,
    bold: false,
    // Whatever the shape's color, the style knows which of its two ends stands out on it.
    color: onGround(shape.fill),
    align: 'center',
    valign: 'middle',
    font: 'body',
  };
}
const onGround = (fill: string): TextElement['color'] =>
  ['panel', 'background', 'line', 'second', 'third'].includes(fill) ? 'ink' : 'background';

const CELL_KEYS = [
  'bold',
  'italic',
  'underline',
  'strike',
  'color',
  'highlight',
  'size',
  'typeface',
  'fill',
  'align',
  'valign',
] as const;

/** Only some words of a text. Null when they are not there or cannot look like that. */
function formatWords(
  element: TextElement,
  part: Extract<SlideChange, { op: 'format' }>['part'],
  given: object,
): SlideElement | null {
  const known: readonly string[] = MARK_KEYS;
  if (Object.keys(given).some((key) => !known.includes(key))) return null;
  const start = typeof part === 'string' ? element.text.indexOf(part) : -1;
  const range =
    typeof part === 'string'
      ? { start, end: start + part.length }
      : part && 'start' in part
        ? part
        : null;
  if (!range || range.start < 0) return null;
  const words = { text: element.text, marks: element.marks ?? [] };
  const marks = markWords(words, range.start, range.end, given);
  const { marks: _before, ...plain } = element;
  return { ...plain, ...(marks.length > 0 ? { marks } : {}) };
}

/** A block of cells, or the table as a whole. Null when it cannot look like that. */
function formatTable(
  table: SlideTable,
  part: Extract<SlideChange, { op: 'format' }>['part'],
  given: object,
): SlideElement | null {
  const { merge, ...looks } = given as { readonly merge?: boolean };
  const block = typeof part === 'object' && 'rows' in part ? wholeBlock(table, part) : null;
  if ((part !== undefined && !block) || (merge !== undefined && !block)) return null;
  const own: readonly string[] = block ? [] : FORMATS.table;
  const whole = Object.entries(looks).filter(([key]) => own.includes(key));
  const cells = Object.entries(looks).filter(([key]) => !own.includes(key));
  const known: readonly string[] = CELL_KEYS;
  if (cells.some(([key]) => !known.includes(key))) return null;
  const all = {
    rows: [0, table.rows.length - 1],
    columns: [0, table.rows[0]!.length - 1],
  } as const;
  // What the whole table is told to be, no cell of it goes on being different in.
  const cleared = whole.filter(([key]) => known.includes(key)).map(([key]) => [key, null] as const);
  const base =
    merge === undefined ? table : merge ? joinCells(table, block!) : splitCells(table, block!);
  const formatted = formatCells(base, block ?? all, Object.fromEntries([...cleared, ...cells]));
  const entries = Object.entries({ ...formatted, ...Object.fromEntries(whole) });
  return Object.fromEntries(entries.filter(([, value]) => value !== null)) as SlideTable;
}

function formatCells(table: SlideTable, block: CellBlock, looks: object): SlideTable {
  if (Object.keys(looks).length === 0) return table;
  const known = table.cells ?? [];
  const { highlight: _highlight, ...own } = looks as { readonly highlight?: string | null };
  return withCells(table, [
    ...known.filter((cell) => !inBlock(block, cell.row, cell.column)),
    ...table.rows.flatMap((_, y) =>
      cellsOfRow(table, y)
        .filter(({ rows, columns }) => inBlock(block, rows[0], columns[0]))
        .map(({ rows: [row], columns: [column] }) => {
          const before = known.find((cell) => cell.row === row && cell.column === column);
          const words = { text: table.rows[row]![column]!, marks: before?.marks ?? [] };
          const marks = markAll(words, looks);
          const next = Object.entries({
            ...{ row, column, ...before, ...own },
            marks: marks.length > 0 ? marks : null,
          });
          return Object.fromEntries(next.filter(([, value]) => value !== null)) as SlideCell;
        }),
    ),
  ]);
}

/** Cells keep their looks when their words change, but not which of the words looked different. */
function cellsAfter(table: SlideTable, rows: readonly (readonly string[])[]): SlideCell[] {
  return (table.cells ?? []).map((cell) => {
    const { marks: _marks, ...plain } = cell;
    const { row, column } = cell;
    return rows[row]?.[column] === table.rows[row]?.[column] ? cell : plain;
  });
}

/** Another picture is shown whole; a cut made for the one before means nothing to it. */
function withCrop(
  { crop: before, ...element }: Extract<SlideElement, { type: 'image' }>,
  { image, fit, crop }: Extract<SlideChange, { op: 'image' }>,
): SlideElement {
  const kept = image === undefined && fit === undefined && crop === undefined ? before : crop;
  return { ...element, ...defined({ asset: image, fit }), ...(kept ? { crop: kept } : {}) };
}

function changeElement(element: SlideElement, change: ElementChange): SlideElement {
  const mismatch = (): never => {
    throw new SlideChangeError(`"${change.op}" does not apply to a ${element.type} element`);
  };
  switch (change.op) {
    case 'text': {
      const { text, marks, fit = true } = change;
      const words = element.type === 'rect' ? textInShape(element) : element;
      if (words.type !== 'text') return mismatch();
      const { marks: _before, ...rest } = words;
      const [size, { w, h }] = [words.size, words];
      return {
        ...rest,
        text,
        ...(marks && marks.length > 0 ? { marks } : {}),
        // Longer text shrinks to stay inside its box; shorter text keeps the size it had.
        size: fit ? fitTextSize(text, size, Math.min(size, 14), w, h * 1.12) : size,
      };
    }
    case 'format': {
      const { op: _op, page: _page, element: _element, part, color, ...rest } = change;
      if (element.type === 'table')
        return formatTable(element, part, defined({ color, ...rest })) ?? mismatch();
      if (part !== undefined)
        return (
          (element.type === 'text' && formatWords(element, part, defined({ color, ...rest }))) ||
          mismatch()
        );
      const painted = element.type === 'rect' ? { fill: color ?? rest.fill } : { color };
      const given = defined({ ...rest, ...painted });
      const allowed: readonly string[] = FORMATS[element.type];
      if (Object.keys(given).some((key) => !allowed.includes(key))) return mismatch();
      const entries = Object.entries({ ...element, ...given }).filter(
        ([, value]) => value !== null,
      );
      const next = Object.fromEntries(entries) as SlideElement;
      if (next.type !== 'text') return next;
      const {
        marks: before = [],
        highlight: _highlight,
        ...plain
      } = next as typeof next & {
        highlight?: never;
      };
      const marks = markAll({ text: next.text, marks: before }, given);
      const dressed = { ...plain, ...(marks.length > 0 ? { marks } : {}) };
      return given.size === undefined
        ? dressed
        : { ...dressed, h: Math.max(dressed.h, textHeight(dressed)) };
    }
    case 'box':
      return {
        ...element,
        ...defined({ x: change.x, y: change.y, w: change.w, h: change.h }),
      } as SlideElement;
    case 'chart': {
      if (element.type !== 'chart') return mismatch();
      const { chart, categories, series, highlight } = change;
      const { mark: before, ...rest } = element;
      const mark = change.mark === undefined ? before : (change.mark ?? undefined);
      return { ...rest, ...defined({ chart, categories, series, highlight, mark }) };
    }
    case 'table': {
      if (element.type !== 'table') return mismatch();
      const { mark: before, widths: across, heights: down, ...rest } = element;
      const { rows, widths = across, heights = down, cells = cellsAfter(element, rows) } = change;
      const mark = change.mark === undefined ? before : (change.mark ?? undefined);
      return tidyCells({
        ...rest,
        rows,
        cells,
        ...defined({ mark }),
        ...(widths?.length === rows[0]!.length ? { widths } : {}),
        ...(heights?.length === rows.length ? { heights } : {}),
      });
    }
    case 'image':
      return element.type === 'image' ? withCrop(element, change) : mismatch();
  }
}

function withComing({ coming: _before, ...deck }: SlideDeck, coming: SlidePlan[]): SlideDeck {
  return coming.length > 0 ? { ...deck, coming } : begun(deck);
}

const begun = ({ planning: _planning, ...deck }: SlideDeck): SlideDeck => deck;

/** One step up or down in the pile, or all the way. */
function reorder(
  elements: readonly SlideElement[],
  element: SlideElement,
  to: 'front' | 'forward' | 'backward' | 'back',
): SlideElement[] {
  const at = elements.indexOf(element);
  const rest = elements.filter((item) => item !== element);
  const place = {
    front: rest.length,
    forward: Math.min(rest.length, at + 1),
    backward: Math.max(0, at - 1),
    back: 0,
  }[to];
  return [...rest.slice(0, place), element, ...rest.slice(place)];
}

function changeComments(
  page: SlidePage,
  change: Extract<SlideChange, { op: 'comment' | 'reply' | 'remove_comment' }>,
): SlidePage {
  const comments = page.comments ?? [];
  if (change.op === 'comment') {
    const { element, x, y, marks, text } = change;
    const used = comments.map((comment) => Number(comment.id.slice(1)) || 0);
    const id = `c${Math.max(0, ...used) + 1}`;
    const place = { id, x, y, ...defined({ element, marks }) };
    return { ...page, comments: [...comments, { ...place, thread: [{ by: 'user', text }] }] };
  }
  if (!comments.some((comment) => comment.id === change.comment))
    throw new SlideChangeError(`comment "${change.comment}" is not on ${page.id}`);
  return {
    ...page,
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

function applyOne(deck: SlideDeck, change: SlideChange): SlideDeck {
  if (change.op === 'style')
    return {
      ...deck,
      style: change.style,
      pages: deck.pages.map((page) => pageInStyle(page, change.style)),
    };
  if (change.op === 'brand') return { ...deck, brand: change.brand };
  if (change.op === 'plan') return withComing(deck, change.coming);
  if (change.op === 'start') return begun(deck);
  if (change.op === 'finish') return withComing(deck, []);
  const pages = [...deck.pages];
  const insert = (at: number, page: SlidePage): SlideDeck => {
    if (pages.length >= MAX_SLIDE_PAGES)
      throw new SlideChangeError(`a deck holds at most ${MAX_SLIDE_PAGES} pages`);
    pages.splice(at, 0, page);
    return { ...deck, pages };
  };
  if (change.op === 'add_page') {
    if (deck.planning)
      throw new SlideChangeError(
        'the user is still going over the outline; pages come after they say to start',
      );
    const planned = change.after === undefined;
    const at = planned ? pages.length : pageAt(deck, change.after!) + 1;
    const next = insert(at, layoutSlidePage(nextPageId(pages), change.content, deck.style));
    // A page at the end is the next one of the plan, if there is a plan.
    return planned && deck.coming ? withComing(next, deck.coming.slice(1)) : next;
  }
  if (change.op === 'paste_page') {
    const { comments: _comments, ...copy } = change.copy;
    return insert(pageAt(deck, change.after) + 1, { ...copy, id: nextPageId(pages) });
  }
  const index = pageAt(deck, change.page);
  const page = pages[index]!;
  switch (change.op) {
    case 'duplicate_page': {
      const { comments: _comments, ...copy } = page;
      return insert(index + 1, { ...copy, id: nextPageId(pages) });
    }
    case 'move_page': {
      if (change.after === page.id) return deck;
      pages.splice(index, 1);
      const at = change.after === undefined ? 0 : pageAt({ ...deck, pages }, change.after) + 1;
      pages.splice(at, 0, page);
      break;
    }
    case 'remove_page':
      if (pages.length === 1) throw new SlideChangeError('a deck needs at least one page');
      pages.splice(index, 1);
      break;
    case 'replace_page':
      pages[index] = {
        ...layoutSlidePage(page.id, change.content, deck.style),
        ...defined({ comments: page.comments }),
      };
      break;
    case 'comment':
    case 'reply':
    case 'remove_comment':
      pages[index] = changeComments(page, change);
      break;
    case 'tone': {
      const { tone: _before, ...rest } = page;
      pages[index] = change.tone === undefined ? rest : { ...rest, tone: change.tone };
      break;
    }
    case 'notes':
      pages[index] = { ...page, notes: change.notes };
      break;
    case 'skip': {
      const { skip: _before, ...rest } = page;
      pages[index] = change.skip ? { ...rest, skip: true } : rest;
      break;
    }
    case 'background': {
      const { background: _before, ...rest } = page;
      pages[index] = change.color === undefined ? rest : { ...rest, background: change.color };
      break;
    }
    case 'add':
      pages[index] = withElement(
        page,
        change.element.type === 'table' ? tidyCells(change.element) : change.element,
      );
      break;
    case 'add_text': {
      const { text, x, y, w, h, size = 26, color = 'ink' } = change;
      pages[index] = withElement(page, textElement('text', text, { x, y, w, h }, { size, color }));
      break;
    }
    case 'add_image': {
      const { image, x, y, w, h, fit } = change;
      pages[index] = withElement(page, {
        type: 'image',
        id: 'image',
        x,
        y,
        w,
        h,
        asset: image,
        fit,
      });
      break;
    }
    default: {
      const element = page.elements.find((item) => item.id === change.element);
      if (!element) {
        const known = page.elements.map((item) => item.id).join(', ');
        throw new SlideChangeError(
          `element "${change.element}" is not on ${page.id} (elements: ${known})`,
        );
      }
      const rest = page.elements.filter((item) => item !== element);
      const elements =
        change.op === 'remove'
          ? rest
          : change.op === 'order'
            ? reorder(page.elements, element, change.to)
            : page.elements.map((item) =>
                item === element ? changeElement(element, change) : item,
              );
      pages[index] = { ...page, elements };
    }
  }
  return { ...deck, pages };
}

/** All or nothing: one bad change leaves the deck as it was. */
export function applySlideChanges(deck: SlideDeck, changes: readonly SlideChange[]): SlideDeck {
  const parsed = slideDeckSchema.safeParse(changes.reduce(applyOne, deck));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new SlideChangeError(`${issue?.path.join('.')}: ${issue?.message}`);
  }
  return parsed.data;
}
