// Applies addressed edits to a document. The agent names blocks and writes Markdown; the person's
// typing arrives as whole blocks. Both are the same list of changes, so an edit in one place never
// undoes what the other did elsewhere.

import { z } from 'zod';
import {
  blockWords,
  docAlignSchema,
  docBlockSchema,
  docColorSchema,
  docSchema,
  docStyleIdSchema,
  isWritten,
  looksOf,
  plainWords,
  replaceInRuns,
  sameBlock,
  sliceRuns,
  tidyRuns,
  type Doc,
  type DocBlock,
  type DocComment,
  type DocLooks,
  type DocRun,
} from './docs.js';
import { DocMarkdownError, parseDocMarkdown, parseDocWords } from './doc-markdown.js';
import { docCells } from './doc-tables.js';

const id = z.string().min(1).max(40);
const markdown = z.string().min(1).max(60_000);
const look = z.boolean().optional();

export const docChangeSchema = z.discriminatedUnion('op', [
  /** What a person typed: a block as it is now, or a new one behind another. */
  z
    .object({ op: z.literal('put'), block: docBlockSchema, after: id.nullable().optional() })
    .strict(),
  z.object({ op: z.literal('write'), block: id, markdown }).strict(),
  z.object({ op: z.literal('insert'), after: id.optional(), markdown }).strict(),
  z
    .object({
      op: z.literal('text'),
      block: id,
      find: z.string().min(1).max(4000),
      replace: z.string().max(4000),
    })
    .strict(),
  /** One cell of a table, an empty one too; row and column count from 1. */
  z
    .object({
      op: z.literal('cell'),
      block: id,
      row: z.number().int().min(1),
      column: z.number().int().min(1),
      text: z.string().max(4000),
    })
    .strict(),
  z
    .object({
      op: z.literal('format'),
      block: id,
      /** Only these words, exactly as they stand; the whole block when left out. */
      part: z.string().min(1).max(400).optional(),
      bold: look,
      italic: look,
      underline: look,
      strike: look,
      // Null takes these away again.
      color: docColorSchema.nullish(),
      highlight: docColorSchema.nullish(),
      size: z.number().min(6).max(96).nullish(),
      align: docAlignSchema.nullish(),
    })
    .strict(),
  z.object({ op: z.literal('remove'), block: id }).strict(),
  /** Without `after` it becomes the first. */
  z.object({ op: z.literal('move'), block: id, after: id.optional() }).strict(),
  z.object({ op: z.literal('style'), style: docStyleIdSchema }).strict(),
  z.object({ op: z.literal('header'), header: z.string().trim().max(80) }).strict(),
  z
    .object({
      op: z.literal('comment'),
      block: id,
      quote: z.string().max(400).optional(),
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
  /** The user is done with the outline, so its parts can be written. */
  z.object({ op: z.literal('start') }).strict(),
  /** What is not written yet will not be. */
  z.object({ op: z.literal('finish') }).strict(),
]);
export type DocChange = z.infer<typeof docChangeSchema>;

export class DocChangeError extends Error {}

function placeOf(blocks: readonly DocBlock[], wanted: string): number {
  const at = blocks.findIndex((block) => block.id === wanted);
  if (at < 0) throw new DocChangeError(`block "${wanted}" does not exist; read the document again`);
  return at;
}

/** Ids for new blocks, none of them ever used here, so an old reference cannot point elsewhere. */
export function docIds(doc: Pick<Doc, 'blocks' | 'comments'>): () => string {
  const known = [
    ...doc.blocks.map((block) => block.id),
    ...(doc.comments ?? []).map((c) => c.block),
  ];
  let last = Math.max(0, ...known.map((name) => Number(/^b(\d+)$/.exec(name)?.[1] ?? 0)));
  return () => {
    last += 1;
    return `b${last}`;
  };
}

export function docBlocks(text: string, nextId: () => string): DocBlock[] {
  try {
    return parseDocMarkdown(text).map((block) => ({ ...block, id: nextId() }) as DocBlock);
  } catch (error) {
    if (error instanceof DocMarkdownError) throw new DocChangeError(error.message);
    throw error;
  }
}

type Rewrite = (runs: readonly DocRun[]) => DocRun[];
/** Changes the words of a block wherever it has some: in its line, or in its cells. */
function rewrite(block: DocBlock, change: Rewrite): DocBlock | null {
  if (isWritten(block)) return { ...block, runs: change(block.runs) };
  if (block.type === 'table') return { ...block, rows: block.rows.map((row) => row.map(change)) };
  return null;
}

const placesIn = (text: string, find: string): number[] => {
  const places: number[] = [];
  for (let at = text.indexOf(find); at >= 0; at = text.indexOf(find, at + find.length))
    places.push(at);
  return places;
};

/** Puts other words in the place of `find`, wherever it stands; they look like what was there. */
export function replaceInBlock(block: DocBlock, find: string, replace: string): DocBlock | null {
  let found = false;
  const next = rewrite(block, (runs) => {
    const places = placesIn(plainWords(runs), find);
    found ||= places.length > 0;
    return places.reduceRight<DocRun[]>(
      (now, at) => replaceInRuns(now, at, at + find.length, replace),
      [...runs],
    );
  });
  return found ? next : null;
}

/** Fills one cell; its words look like those before, or like others in its row. */
function fillCell(block: DocBlock, change: Extract<DocChange, { op: 'cell' }>): DocBlock {
  if (block.type !== 'table') throw new DocChangeError(`${block.id} is not a table`);
  // In a joined cell every place of it leads to its words.
  const cell = docCells(block)[change.row - 1]?.[change.column - 1];
  if (!cell)
    throw new DocChangeError(
      `${block.id} has ${block.rows.length} rows of ${block.rows[0]!.length} columns, counted from 1`,
    );
  const line = block.rows[cell.row]!;
  const [first] = line[cell.column]!;
  const like = line.flat()[0];
  const { foot: _foot, ...looks }: DocLooks = first
    ? looksOf(first)
    : { ...(like?.size ? { size: like.size } : {}), ...(like?.face ? { face: like.face } : {}) };
  const runs = tidyRuns(parseDocWords(change.text).map((run) => ({ ...looks, ...run })));
  return {
    ...block,
    rows: block.rows.map((row, at) =>
      at === cell.row ? row.map((now, column) => (column === cell.column ? runs : now)) : row,
    ),
  };
}

/** A table written anew over one with as many columns keeps how those were. */
function withColumns(before: DocBlock, [first, ...others]: DocBlock[]): DocBlock[] {
  if (before.type !== 'table' || first?.type !== 'table') return first ? [first, ...others] : [];
  if (before.rows[0]!.length !== first.rows[0]!.length) return [first, ...others];
  const { widths, aligns, joins } = before;
  const places = (joined: typeof joins): string =>
    JSON.stringify(joined?.map(({ row, column, down, across }) => [row, column, down, across]));
  return [
    {
      ...(widths ? { widths } : {}),
      // Without a line under the header nothing was said about these.
      ...(aligns && first.header === false ? { aligns } : {}),
      ...first,
      ...(joins && places(joins) === places(first.joins) ? { joins } : {}),
    },
    ...others,
  ];
}

function formatBlock(
  block: DocBlock,
  change: Extract<DocChange, { op: 'format' }>,
): DocBlock | null {
  const { op: _op, block: _block, part, align, ...looks } = change;
  const given = Object.entries(looks).filter(([, value]) => value !== undefined);
  const dress = (run: DocRun): DocRun => ({
    ...(Object.fromEntries(
      Object.entries({ ...looksOf(run), ...Object.fromEntries(given) }).filter(([, value]) =>
        Boolean(value),
      ),
    ) as object),
    text: run.text,
  });
  let found = part === undefined;
  const words = rewrite(block, (runs) => {
    if (part === undefined) return tidyRuns(runs.map(dress));
    const places = placesIn(plainWords(runs), part);
    found ||= places.length > 0;
    return places.reduce<DocRun[]>(
      (now, at) =>
        tidyRuns([
          ...sliceRuns(now, 0, at),
          ...sliceRuns(now, at, at + part.length).map(dress),
          ...sliceRuns(now, at + part.length),
        ]),
      [...runs],
    );
  });
  if (!words || !found) return null;
  if (align === undefined || !isWritten(words)) return words;
  const { align: _before, ...rest } = words;
  return align === null ? rest : { ...rest, align };
}

function changeComments(
  doc: Doc,
  change: Extract<DocChange, { op: 'comment' | 'reply' | 'remove_comment' }>,
): Doc {
  const comments = doc.comments ?? [];
  if (change.op === 'comment') {
    placeOf(doc.blocks, change.block);
    const used = comments.map((comment) => Number(comment.id.slice(1)) || 0);
    const added: DocComment = {
      id: `c${Math.max(0, ...used) + 1}`,
      block: change.block,
      ...(change.quote ? { quote: change.quote } : {}),
      thread: [{ by: 'user', text: change.text }],
    };
    return { ...doc, comments: [...comments, added] };
  }
  if (!comments.some((comment) => comment.id === change.comment))
    throw new DocChangeError(`comment "${change.comment}" does not exist`);
  return {
    ...doc,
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

function applyOne(doc: Doc, change: DocChange): Doc {
  const blocks = [...doc.blocks];
  switch (change.op) {
    case 'style':
      return { ...doc, style: change.style };
    case 'header': {
      const { header: _before, ...rest } = doc;
      return change.header === '' ? rest : { ...rest, header: change.header };
    }
    case 'start': {
      const { planning: _planning, ...rest } = doc;
      const nextId = docIds(doc);
      return {
        ...rest,
        // A heading the user put into the outline has something to be written below it too.
        blocks: blocks.flatMap((block, at): DocBlock[] => {
          const next = blocks[at + 1];
          const bare =
            block.type === 'heading' &&
            block.level > 0 &&
            (!next || (next.type === 'heading' && next.level <= block.level));
          return bare ? [block, { type: 'pending', id: nextId(), about: '' }] : [block];
        }),
      };
    }
    case 'finish': {
      const { planning: _planning, ...rest } = doc;
      return { ...rest, blocks: blocks.filter((block) => block.type !== 'pending') };
    }
    case 'comment':
    case 'reply':
    case 'remove_comment':
      return changeComments(doc, change);
    case 'put': {
      const at = blocks.findIndex((block) => block.id === change.block.id);
      if (at >= 0 && change.after === undefined) blocks[at] = change.block;
      else {
        if (at >= 0) blocks.splice(at, 1);
        // What it went behind may be gone by now; the end is where new text usually belongs.
        const after = blocks.findIndex((block) => block.id === change.after);
        blocks.splice(
          change.after === null ? 0 : after < 0 ? blocks.length : after + 1,
          0,
          change.block,
        );
      }
      return { ...doc, blocks };
    }
    case 'insert': {
      const at = change.after === undefined ? blocks.length : placeOf(blocks, change.after) + 1;
      blocks.splice(at, 0, ...docBlocks(change.markdown, docIds(doc)));
      return { ...doc, blocks };
    }
    case 'move': {
      const [moved] = blocks.splice(placeOf(blocks, change.block), 1);
      const at = change.after === undefined ? 0 : placeOf(blocks, change.after) + 1;
      blocks.splice(at, 0, moved!);
      return { ...doc, blocks };
    }
  }
  const at = placeOf(blocks, change.block);
  const block = blocks[at]!;
  switch (change.op) {
    case 'write': {
      // The first one takes the place, and with it the comments on it.
      const nextId = docIds(doc);
      const ids = [block.id];
      const written = docBlocks(change.markdown, () => ids.pop() ?? nextId());
      if (written.length === 0) throw new DocChangeError('there is nothing to write in "markdown"');
      blocks.splice(at, 1, ...withColumns(block, written));
      break;
    }
    case 'text': {
      const next = replaceInBlock(block, change.find, change.replace);
      if (!next)
        throw new DocChangeError(
          `"${change.find}" is not in ${block.id}, which says: ${JSON.stringify(blockWords(block).slice(0, 300))}`,
        );
      blocks[at] = next;
      break;
    }
    case 'cell':
      blocks[at] = fillCell(block, change);
      break;
    case 'format': {
      const next = formatBlock(block, change);
      if (!next)
        throw new DocChangeError(`"format" does not fit ${block.id}, or the part is not in it`);
      blocks[at] = next;
      break;
    }
    case 'remove':
      if (blocks.length === 1) throw new DocChangeError('a document needs at least one block');
      blocks.splice(at, 1);
      return {
        ...doc,
        blocks,
        ...(doc.comments
          ? { comments: doc.comments.filter((comment) => comment.block !== block.id) }
          : {}),
      };
  }
  return { ...doc, blocks };
}

/** What the document is called: its title line, or whatever it was called before. */
export function docTitle(blocks: readonly DocBlock[], before: string): string {
  const title = blocks.find((block) => block.type === 'heading' && block.level === 0);
  return (title && blockWords(title).trim().slice(0, 256)) || before;
}

/** All or nothing: one bad change leaves the document as it was. */
export function applyDocChanges(doc: Doc, changes: readonly DocChange[]): Doc {
  const next = changes.reduce(applyOne, doc);
  const parsed = docSchema.safeParse({ ...next, title: docTitle(next.blocks, doc.title) });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new DocChangeError(`${issue?.path.join('.')}: ${issue?.message}`);
  }
  return parsed.data;
}

/** The changes that make one list of blocks of another; what stays as it is is not named. */
export function docDifference(
  before: readonly DocBlock[],
  after: readonly DocBlock[],
): readonly DocChange[] {
  const known = new Map(before.map((block) => [block.id, block]));
  const kept = new Set(after.map((block) => block.id));
  const removed = before.filter((block) => !kept.has(block.id));
  const order = before.filter((block) => kept.has(block.id)).map((block) => block.id);
  const changes: DocChange[] = [];
  let last: string | null = null;
  for (const block of after) {
    const was = known.get(block.id);
    if (was && order[0] === block.id) {
      order.shift();
      if (!sameBlock(was, block)) changes.push({ op: 'put', block });
    } else {
      if (was) order.splice(order.indexOf(block.id), 1);
      changes.push({ op: 'put', block, after: last });
    }
    last = block.id;
  }
  return [...changes, ...removed.map((block) => ({ op: 'remove', block: block.id }) as const)];
}
