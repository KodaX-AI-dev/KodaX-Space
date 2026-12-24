// Document contract shared by the agent tools (main) and the editor (renderer).
//
// A document is a flat list of blocks with stable ids: headings, paragraphs, list items, tables,
// charts, pictures. Words are runs that look the same throughout. The agent reads and writes blocks
// as Markdown (doc-markdown.ts); the person types in them; the Word writer takes the same list.

import { z } from 'zod';
import { ownDocLookSchema, ownStyleSchema } from './own-styles.js';
import { slidePictureIdSchema } from './slide-pictures.js';
import { slideChartKindSchema, slideSeriesSchema, slideTypefaceSchema } from './slides.js';

/** Marks the versions stored while a document is being written; the history leaves them out. */
export const DOC_IN_THE_MAKING = 'in-the-making';
export const MAX_DOC_BLOCKS = 2000;
export const MAX_DOC_COLUMNS = 24;
export const MAX_DOC_FOOT = 1000;

export const DOC_STYLE_IDS = ['plain', 'report', 'serif', 'official', 'contract', 'fresh'] as const;
export const docStyleIdSchema = z.union([z.enum(DOC_STYLE_IDS), ownStyleSchema(ownDocLookSchema)]);
export type DocStyleId = z.infer<typeof docStyleIdSchema>;
/** One of those that come with Space. */
export type SharedDocStyleId = (typeof DOC_STYLE_IDS)[number];
export const DEFAULT_DOC_STYLE: DocStyleId = 'plain';

const idSchema = z.string().regex(/^[a-z0-9-]{1,40}$/, 'id must be lowercase letters, digits or -');

/** `main` follows the style; `muted` is for what is said in passing. */
export const docColorSchema = z.union([
  z.enum(['main', 'muted']),
  z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'color must be main, muted or #RRGGBB'),
]);
export type DocColor = z.infer<typeof docColorSchema>;

/** How some words look; what is left out is as the style has it. */
export const docLooksSchema = z.object({
  bold: z.literal(true).optional(),
  italic: z.literal(true).optional(),
  underline: z.literal(true).optional(),
  strike: z.literal(true).optional(),
  code: z.literal(true).optional(),
  color: docColorSchema.optional(),
  highlight: docColorSchema.optional(),
  /** In points, as in Word. */
  size: z.number().min(6).max(96).optional(),
  face: slideTypefaceSchema.optional(),
  link: z.string().min(1).max(2000).optional(),
  /** What a small number behind these words says at the foot of the page. */
  foot: z.string().min(1).max(MAX_DOC_FOOT).optional(),
});
export type DocLooks = z.infer<typeof docLooksSchema>;
export const docRunSchema = docLooksSchema.extend({ text: z.string().min(1).max(20_000) });
export type DocRun = z.infer<typeof docRunSchema>;
const runsSchema = z.array(docRunSchema).max(2000);

export const docAlignSchema = z.enum(['left', 'center', 'right', 'justify']);
export type DocAlign = z.infer<typeof docAlignSchema>;
export const docListSchema = z.enum(['bullet', 'number', 'check']);
export type DocList = z.infer<typeof docListSchema>;
export const docToneSchema = z.enum(['info', 'good', 'warn']);
export type DocTone = z.infer<typeof docToneSchema>;

const written = {
  id: idSchema,
  runs: runsSchema,
  align: docAlignSchema.optional(),
  /** Distance between lines, in heights of the letters. */
  leading: z.number().min(1).max(3).optional(),
};

/** Cells of a table that are one, by the first of them; rows and columns count from 0. */
const joinSchema = z.object({
  row: z.number().int().min(0).max(299),
  column: z
    .number()
    .int()
    .min(0)
    .max(MAX_DOC_COLUMNS - 1),
  down: z.number().int().min(1).max(300),
  across: z.number().int().min(1).max(MAX_DOC_COLUMNS),
  /** Its own, where it is over several columns and not set like the first of them. */
  align: docAlignSchema.optional(),
});
export type DocJoin = z.infer<typeof joinSchema>;

export const docBlockSchema = z.discriminatedUnion('type', [
  /** Level 0 is the title of the document itself. */
  z.object({ type: z.literal('heading'), ...written, level: z.number().int().min(0).max(3) }),
  /** `small` is for a line about the document, such as who wrote it and when. */
  z.object({ type: z.literal('text'), ...written, small: z.literal(true).optional() }),
  z.object({
    type: z.literal('item'),
    ...written,
    list: docListSchema,
    level: z.number().int().min(0).max(4),
    checked: z.literal(true).optional(),
  }),
  z.object({ type: z.literal('quote'), ...written }),
  /** Words set apart in a box. */
  z.object({ type: z.literal('note'), ...written, tone: docToneSchema }),
  /** Letters of one width, with their line breaks and spaces as they are. */
  z.object({ type: z.literal('code'), ...written }),
  z.object({
    type: z.literal('table'),
    id: idSchema,
    /** Rows of cells of runs; every row has as many cells as the first. */
    rows: z.array(z.array(runsSchema).min(1).max(MAX_DOC_COLUMNS)).min(1).max(300),
    /** False when the first row is a row like the others. */
    header: z.literal(false).optional(),
    /** Shares of the width by column; as the words need it when left out. */
    widths: z.array(z.number().min(0.02).max(1)).max(MAX_DOC_COLUMNS).optional(),
    aligns: z.array(docAlignSchema).max(MAX_DOC_COLUMNS).optional(),
    joins: z.array(joinSchema).max(3600).optional(),
  }),
  z.object({
    type: z.literal('chart'),
    id: idSchema,
    chart: slideChartKindSchema,
    categories: z.array(z.string().max(60)).min(1).max(24),
    series: z.array(slideSeriesSchema).min(1).max(6),
    /** The category whose value is called out. */
    mark: z.string().max(60).optional(),
    caption: z.string().max(200).optional(),
  }),
  z.object({
    type: z.literal('image'),
    id: idSchema,
    asset: slidePictureIdSchema,
    /** Share of the width of the text. */
    width: z.number().min(0.1).max(1),
    align: z.enum(['left', 'center', 'right']).optional(),
    caption: z.string().max(200).optional(),
  }),
  z.object({ type: z.literal('rule'), id: idSchema }),
  z.object({ type: z.literal('break'), id: idSchema }),
  /** The table of contents, drawn from the headings. */
  z.object({ type: z.literal('toc'), id: idSchema }),
  /** A part still to be written, and what it will say. */
  z.object({ type: z.literal('pending'), id: idSchema, about: z.string().max(600) }),
]);
export type DocBlock = z.infer<typeof docBlockSchema>;
export type DocWritten = Extract<DocBlock, { runs: DocRun[] }>;

/** A remark on a block, or on some words in it. The agent answers below it. */
export const docCommentSchema = z.object({
  id: idSchema,
  block: idSchema,
  quote: z.string().max(400).optional(),
  thread: z
    .array(z.object({ by: z.enum(['user', 'agent']), text: z.string().min(1).max(1000) }))
    .min(1)
    .max(20),
});
export type DocComment = z.infer<typeof docCommentSchema>;

export const docSchema = z.object({
  version: z.literal(1),
  title: z.string().min(1).max(256),
  /** A document in a style there is no longer still opens, in the usual one. */
  style: docStyleIdSchema.catch(DEFAULT_DOC_STYLE),
  /** Small at the head of every page of the file. */
  header: z.string().max(80).optional(),
  blocks: z.array(docBlockSchema).min(1).max(MAX_DOC_BLOCKS),
  comments: z.array(docCommentSchema).max(200).optional(),
  /** The user is still going over the outline; nothing is written before they are done. */
  planning: z.literal(true).optional(),
});
export type Doc = z.infer<typeof docSchema>;

/** Reads a stored document; null when it is not one this version can show. */
export function parseDoc(content: string): Doc | null {
  try {
    const parsed = docSchema.safeParse(JSON.parse(content));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export const isWritten = (block: DocBlock): block is DocWritten => 'runs' in block;
export const plainWords = (runs: readonly DocRun[]): string => runs.map((run) => run.text).join('');

/** What a block says, without how it looks. */
export function blockWords(block: DocBlock): string {
  if (isWritten(block)) return plainWords(block.runs);
  if (block.type === 'table')
    return block.rows.map((row) => row.map(plainWords).join('\t')).join('\n');
  if (block.type === 'pending') return block.about;
  return 'caption' in block ? (block.caption ?? '') : '';
}

/** The headings with the blocks each one opens, for the list beside the page. */
export const docHeadings = (doc: Doc): readonly Extract<DocBlock, { type: 'heading' }>[] =>
  doc.blocks.filter((block) => block.type === 'heading');

const LOOK_KEYS = Object.keys(docLooksSchema.shape) as (keyof DocLooks)[];
export const looksOf = (run: DocRun): DocLooks => {
  const { text: _text, ...looks } = run;
  return looks;
};
const alike = (a: DocRun, b: DocRun): boolean => LOOK_KEYS.every((key) => a[key] === b[key]);

/** Neighbours that look the same become one, and empty ones go. */
export function tidyRuns(runs: readonly DocRun[]): DocRun[] {
  const tidy: DocRun[] = [];
  for (const run of runs) {
    if (run.text === '') continue;
    const last = tidy.at(-1);
    if (last && alike(last, run)) tidy[tidy.length - 1] = { ...last, text: last.text + run.text };
    else tidy.push(run);
  }
  return tidy;
}

/** The runs from one character to another. */
export function sliceRuns(runs: readonly DocRun[], start: number, end = Infinity): DocRun[] {
  let at = 0;
  return runs.flatMap((run) => {
    const [from, to] = [Math.max(0, start - at), Math.min(run.text.length, end - at)];
    at += run.text.length;
    return to > from ? [{ ...run, text: run.text.slice(from, to) }] : [];
  });
}

/** Puts words in the place of others; they look like the first of those and keep their footnote. */
export function replaceInRuns(
  runs: readonly DocRun[],
  start: number,
  end: number,
  text: string,
): DocRun[] {
  const [model] = sliceRuns(runs, start, Math.max(end, start + 1));
  const { foot: _foot, ...looks } = model ? looksOf(model) : ({} as DocLooks);
  const foot = sliceRuns(runs, start, end)
    .flatMap((run) => run.foot ?? [])
    .at(-1);
  const before = [...sliceRuns(runs, 0, start), { ...looks, text }];
  return tidyRuns([
    ...(foot && text !== '' ? withFoot(before, foot) : before),
    ...sliceRuns(runs, end),
  ]);
}

/** Puts a footnote behind the last character, which it goes along with; two there become one. */
export function withFoot(runs: readonly DocRun[], foot: string): DocRun[] {
  const text = plainWords(runs);
  const at = text.length - ([...text].at(-1)?.length ?? 0);
  const last = sliceRuns(runs, at).map((run) => ({
    ...run,
    foot: [...(run.foot ? [run.foot] : []), foot].join('\n').slice(0, MAX_DOC_FOOT),
  }));
  return [...sliceRuns(runs, 0, at), ...last];
}

/** Whether the number of a footnote stands behind this run: it may be over several. */
export const endsFoot = (runs: readonly DocRun[], at: number): boolean =>
  runs[at]!.foot !== undefined && runs[at + 1]?.foot !== runs[at]!.foot;

/** The footnotes in the order of their numbers, each with the block it is in. */
export const docFeet = (
  blocks: readonly DocBlock[],
): readonly { readonly block: string; readonly text: string }[] =>
  blocks.flatMap((block) => {
    const lines = isWritten(block) ? [block.runs] : block.type === 'table' ? block.rows.flat() : [];
    return lines.flatMap((runs) =>
      runs.flatMap((run, at) => (endsFoot(runs, at) ? [{ block: block.id, text: run.foot! }] : [])),
    );
  });

const inOrder = (_: string, value: unknown): unknown =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
    : value;
/** Whether two states of a block say the same, whatever order they name it in. */
export const sameBlock = (a: DocBlock, b: DocBlock): boolean =>
  a === b || JSON.stringify(a, inOrder) === JSON.stringify(b, inOrder);
