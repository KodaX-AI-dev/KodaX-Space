// Slide deck contract shared by the agent tools (main) and the slide view (renderer).
//
// A deck is a list of pages; a page is a list of elements with stable ids and pixel boxes on a
// fixed 1280x720 canvas. The agent, the person and the PPTX writer all work on this one list.
// Colors are palette roles, so changing the style recolors a page without moving anything.

import { z } from 'zod';
import { ownSlideLookSchema, ownStyleSchema } from './own-styles.js';
import { slidePictureIdSchema } from './slide-pictures.js';

export type SlidePictureId = z.infer<typeof slidePictureIdSchema>;

export const SLIDE_WIDTH = 1280;
export const SLIDE_HEIGHT = 720;
export const MAX_SLIDE_PAGES = 60;

/** Names of the shared styles, in the order they are offered; slide-styles.ts has what they are. */
export const SLIDE_STYLE_IDS = [
  'mist',
  'silk',
  'ridge',
  'gallery',
  'studio',
  'vermilion',
  'noir',
  'dune',
] as const;
/** Marks the versions stored while a deck is being made page by page; the history leaves them out. */
export const SLIDES_IN_THE_MAKING = 'in-the-making';
export const DEFAULT_SLIDE_STYLE = 'mist';
export const slideStyleIdSchema = z.union([
  z.enum(SLIDE_STYLE_IDS),
  ownStyleSchema(ownSlideLookSchema),
]);
export type SlideStyleId = z.infer<typeof slideStyleIdSchema>;

export const SLIDE_COLOR_ROLES = [
  'ink',
  'muted',
  'main',
  'second',
  'third',
  'spark',
  'panel',
  'line',
  'background',
  'accent',
  // For what lies on a ground of the ink color, such as the one card that stands out.
  'ink-muted',
  'ink-panel',
] as const;
export const slideColorSchema = z.union([
  z.enum(SLIDE_COLOR_ROLES),
  z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'color must be a role or #RRGGBB'),
]);
export type SlideColor = z.infer<typeof slideColorSchema>;

/** How a page wears the style: quiet, on the main color, in the dark, or a shade off the quiet one. */
export const slideToneSchema = z.enum(['base', 'bold', 'deep', 'soft']);
export type SlideTone = z.infer<typeof slideToneSchema>;

const idSchema = z.string().regex(/^[a-z0-9-]{1,40}$/, 'id must be lowercase letters, digits or -');
const boxShape = {
  x: z
    .number()
    .min(-SLIDE_WIDTH)
    .max(SLIDE_WIDTH * 2),
  y: z
    .number()
    .min(-SLIDE_HEIGHT)
    .max(SLIDE_HEIGHT * 2),
  w: z
    .number()
    .min(1)
    .max(SLIDE_WIDTH * 2),
  h: z
    .number()
    .min(1)
    .max(SLIDE_HEIGHT * 2),
};

export const slideSeriesSchema = z.object({
  name: z.string().min(1).max(60),
  values: z.array(z.number().finite()).min(1).max(24),
});

export const slideChartKindSchema = z.enum(['bar', 'line', 'area', 'pie', 'donut']);
export const SLIDE_SHAPES = [
  'rect',
  'round',
  'pill',
  'ellipse',
  'triangle',
  'diamond',
  'arrow',
  'star',
] as const;
export const slideShapeSchema = z.enum(SLIDE_SHAPES);
export type SlideShape = z.infer<typeof slideShapeSchema>;

const STAR = Array.from({ length: 10 }, (_, at): readonly [number, number] => {
  const [angle, reach] = [(at * Math.PI) / 5 - Math.PI / 2, at % 2 === 0 ? 0.5 : 0.19];
  return [0.5 + Math.cos(angle) * reach, 0.5 + Math.sin(angle) * reach];
});
/** Corners of the shapes made of straight lines, as parts of their box. */
export const SLIDE_POLYGONS: Partial<Record<SlideShape, readonly (readonly [number, number])[]>> = {
  triangle: [
    [0.5, 0],
    [1, 1],
    [0, 1],
  ],
  diamond: [
    [0.5, 0],
    [1, 0.5],
    [0.5, 1],
    [0, 0.5],
  ],
  arrow: [
    [0, 0.25],
    [0.6, 0.25],
    [0.6, 0],
    [1, 0.5],
    [0.6, 1],
    [0.6, 0.75],
    [0, 0.75],
  ],
  star: STAR,
};

/** How far a shape's corners are rounded, in canvas pixels. */
export function slideCornerRadius(shape: SlideShape | undefined, w: number, h: number): number {
  if (shape === 'round') return Math.min(18, w / 2, h / 2);
  return shape === 'pill' ? Math.min(w, h) / 2 : 0;
}

/** Typefaces to choose from by what they look like; without one, text follows the style. */
export const SLIDE_TYPEFACES = ['sans', 'serif', 'kai', 'fangsong', 'mono'] as const;
export const slideTypefaceSchema = z.enum(SLIDE_TYPEFACES);
export type SlideTypeface = z.infer<typeof slideTypefaceSchema>;
export const slideBorderSchema = z
  .object({ color: slideColorSchema, width: z.number().min(1).max(24) })
  .strict();

/** A part of a text that looks different, from one character up to another. */
export const slideMarkSchema = z
  .object({
    start: z.number().int().min(0),
    end: z.number().int().min(1),
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    underline: z.boolean().optional(),
    strike: z.boolean().optional(),
    color: slideColorSchema.optional(),
    /** A color behind the words, like a marker pen. */
    highlight: slideColorSchema.optional(),
    size: z.number().min(8).max(200).optional(),
    typeface: slideTypefaceSchema.optional(),
  })
  .strict();
export type SlideMark = z.infer<typeof slideMarkSchema>;

export const slideAlignSchema = z.enum(['left', 'center', 'right', 'justify']);
export const slideValignSchema = z.enum(['top', 'middle', 'bottom']);
/** The words of a table, row by row. */
export const slideRowsSchema = z
  .array(z.array(z.string().max(1000)).min(1).max(12))
  .min(1)
  .max(30);
/** How a table shares out its width or height: parts of the whole, in order. */
const sharesSchema = (most: number) => z.array(z.number().min(0.005).max(1)).max(most);
export const slideWidthsSchema = sharesSchema(12);
export const slideHeightsSchema = sharesSchema(30);

/** A cell that looks different from the rest of its table. */
export const slideCellSchema = z
  .object({
    row: z.number().int().min(0).max(29),
    column: z.number().int().min(0).max(11),
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    underline: z.boolean().optional(),
    strike: z.boolean().optional(),
    color: slideColorSchema.optional(),
    size: z.number().min(8).max(200).optional(),
    typeface: slideTypefaceSchema.optional(),
    fill: slideColorSchema.optional(),
    align: slideAlignSchema.optional(),
    valign: slideValignSchema.optional(),
    /** Parts of its words that look different. */
    marks: z.array(slideMarkSchema).max(100).optional(),
    /** Joined with the cells below it and to its right. */
    rowSpan: z.number().int().min(2).max(30).optional(),
    colSpan: z.number().int().min(2).max(12).optional(),
  })
  .strict();
export type SlideCell = z.infer<typeof slideCellSchema>;

/** The part of a picture that is shown, as shares of its width and height. */
export const slideCropSchema = z
  .object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    w: z.number().min(0.02).max(1),
    h: z.number().min(0.02).max(1),
  })
  .strict();
export type SlideCrop = z.infer<typeof slideCropSchema>;

const held = {
  /** Stays where it is until it is unlocked. */
  locked: z.boolean().optional(),
  /** Elements that share a group are picked and moved together. */
  group: idSchema.optional(),
};
const looks = {
  ...held,
  /** Degrees, clockwise around the middle. */
  rotate: z.number().min(-180).max(180).optional(),
  opacity: z.number().min(0.05).max(1).optional(),
  border: slideBorderSchema.optional(),
};
const flips = { flipX: z.boolean().optional(), flipY: z.boolean().optional() };

export const slideElementSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('text'),
    id: idSchema,
    ...boxShape,
    ...looks,
    text: z.string().max(4000),
    size: z.number().min(8).max(200),
    bold: z.boolean(),
    color: slideColorSchema,
    align: slideAlignSchema,
    /** Headings follow the style's typeface and weight; body text stays regular. */
    font: z.enum(['heading', 'body']),
    typeface: slideTypefaceSchema.optional(),
    italic: z.boolean().optional(),
    underline: z.boolean().optional(),
    strike: z.boolean().optional(),
    /** Every line is a point of its own, with a dot or a number in front. */
    list: z.enum(['bullet', 'number']).optional(),
    /** Parts of the text that look different. */
    marks: z.array(slideMarkSchema).max(400).optional(),
    /** Extra room between letters, for small labels. */
    spacing: z.number().min(0).max(20).optional(),
    /** Distance between lines, in heights of the letters. */
    leading: z.number().min(0.8).max(3).optional(),
    valign: slideValignSchema.optional(),
    /** A ground of its own, which makes it a tag, a button or a badge. */
    fill: slideColorSchema.optional(),
    shape: slideShapeSchema.optional(),
  }),
  z.object({
    type: z.literal('table'),
    id: idSchema,
    ...boxShape,
    ...held,
    /** The first row is the header. */
    rows: slideRowsSchema,
    size: z.number().min(8).max(60),
    /** The row that matters, counted with the header as 0. */
    mark: z.number().int().min(1).max(29).optional(),
    /** Shares of the width by column; even when left out. */
    widths: slideWidthsSchema.optional(),
    /** Shares of the height by row; as the words need it when left out. */
    heights: slideHeightsSchema.optional(),
    cells: z.array(slideCellSchema).max(360).optional(),
    /** False when the first row is a row like the others. */
    header: z.boolean().optional(),
    typeface: slideTypefaceSchema.optional(),
  }),
  z.object({
    type: z.literal('chart'),
    id: idSchema,
    ...boxShape,
    ...held,
    /** A pie, a donut and an area show the first series only. */
    chart: slideChartKindSchema,
    categories: z.array(z.string().max(60)).min(1).max(24),
    series: z.array(slideSeriesSchema).min(1).max(6),
    highlight: z.string().max(60).optional(),
    /** The category whose value is called out. */
    mark: z.string().max(60).optional(),
  }),
  z.object({
    type: z.literal('rect'),
    id: idSchema,
    ...boxShape,
    ...looks,
    ...flips,
    fill: slideColorSchema,
    /** A plain rectangle when omitted. */
    shape: slideShapeSchema.optional(),
  }),
  z.object({
    type: z.literal('image'),
    id: idSchema,
    ...boxShape,
    ...looks,
    /** A picture in the asset library or one of Space's own; the bytes stay out of the deck. */
    asset: slidePictureIdSchema,
    /** `cover` fills the box and crops; `contain` shows all of the picture inside it. */
    fit: z.enum(['cover', 'contain']),
    ...flips,
    /** Cut by hand; `fit` has no say then. */
    crop: slideCropSchema.optional(),
    /** The outline it is cut to. */
    shape: z.enum(['rect', 'round', 'ellipse']).optional(),
    /** One of its own, by its corners as shares of the box, as a file of the user's had it. */
    outline: z
      .array(z.tuple([z.number().min(-1).max(2), z.number().min(-1).max(2)]))
      .min(3)
      .max(240)
      .optional(),
  }),
]);
export type SlideElement = z.infer<typeof slideElementSchema>;

/** A line drawn over the page by hand: its corners, in order. */
export const slideStrokeSchema = z
  .array(z.tuple([z.number().int(), z.number().int()]))
  .min(2)
  .max(240);
export type SlideStroke = z.infer<typeof slideStrokeSchema>;
export const slideStrokesSchema = z.array(slideStrokeSchema).min(1).max(20);

/** A remark pinned to a page. The agent sees it, does what it asks, and answers below it. */
export const slideCommentSchema = z.object({
  id: idSchema,
  /** It hangs on this element, or else on its own place. */
  element: idSchema.optional(),
  x: z.number().min(0).max(SLIDE_WIDTH),
  y: z.number().min(0).max(SLIDE_HEIGHT),
  /** Drawn around what it is about; then it hangs on no element. */
  marks: slideStrokesSchema.optional(),
  thread: z
    .array(z.object({ by: z.enum(['user', 'agent']), text: z.string().min(1).max(1000) }))
    .min(1)
    .max(20),
});
export type SlideComment = z.infer<typeof slideCommentSchema>;

export const slidePageSchema = z.object({
  id: idSchema,
  layout: z.string().min(1).max(40),
  elements: z.array(slideElementSchema).max(80),
  /** What the layout usually wears when left out. */
  tone: slideToneSchema.optional(),
  /** The tone's own when left out. */
  background: slideColorSchema.optional(),
  notes: z.string().max(4000).optional(),
  comments: z.array(slideCommentSchema).max(50).optional(),
  /** Left out when the deck is presented; it stays in the file. */
  skip: z.literal(true).optional(),
});
export type SlidePage = z.infer<typeof slidePageSchema>;

/** A page still to be written: what it will say, and the layout meant for it. */
export const slidePlanSchema = z.preprocess(
  // A plan of nothing but titles is one too.
  (item) => (typeof item === 'string' ? { title: item } : item),
  z.object({
    title: z.string().trim().min(1).max(160),
    about: z.string().trim().max(600).optional(),
    layout: z.string().max(40).optional(),
  }),
);
export type SlidePlan = z.infer<typeof slidePlanSchema>;

export const slideDeckSchema = z.object({
  version: z.literal(1),
  title: z.string().min(1).max(256),
  /** A deck in a style there is no longer still opens, in the usual one. */
  style: slideStyleIdSchema.catch(DEFAULT_SLIDE_STYLE),
  /** The template of the user's own it is made from, whose pages the agent goes on taking. */
  template: z.string().max(64).optional(),
  /** Whose deck it is; small at the foot of every page. */
  brand: z.string().max(60).optional(),
  pages: z.array(slidePageSchema).min(1).max(MAX_SLIDE_PAGES),
  /** The pages still to be written, while the deck is being made page by page. */
  coming: z.array(slidePlanSchema).max(MAX_SLIDE_PAGES).optional(),
  /** The user is still going over what is to come; no page is written before they are done. */
  planning: z.literal(true).optional(),
});
export type SlideDeck = z.infer<typeof slideDeckSchema>;

/** Why a change to a deck was not made, in words for whoever asked for it. */
export class SlideChangeError extends Error {}

/** Reads stored deck JSON; null when it is not a deck this version can show. */
export function parseSlideDeck(content: string): SlideDeck | null {
  try {
    const parsed = slideDeckSchema.safeParse(JSON.parse(content));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
