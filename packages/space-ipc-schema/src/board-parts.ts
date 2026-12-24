// What the agent says about a part of a board: what kind of thing it is and what is in it. It never
// says where anything goes; board-layout.ts works that out.

import { z } from 'zod';
import { boardColorSchema, boardShapeSchema } from './boards.js';

const words = z.string().trim().min(1).max(400);
const name = z.string().trim().min(1).max(120);
const key = z.string().trim().min(1).max(40);
const shared = {
  /** Over the area the part is in. */
  title: z.string().trim().max(120).optional(),
  color: boardColorSchema.optional(),
};

export interface BoardTree {
  readonly text: string;
  readonly children?: readonly BoardTree[] | undefined;
}
const treeSchema: z.ZodType<BoardTree> = z.lazy(() =>
  z.object({ text: words, children: z.array(treeSchema).max(24).optional() }).strict(),
);
const noteSchema = z.union([
  words,
  z.object({ text: words, color: boardColorSchema.optional() }).strict(),
]);
export type BoardNoteText = z.infer<typeof noteSchema>;

export const boardPartSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('flow'),
      ...shared,
      direction: z.enum(['right', 'down']).optional(),
      steps: z
        .array(
          z
            .object({
              id: key.optional(),
              text: words,
              role: z.enum(['step', 'start', 'end', 'decision', 'document', 'data']).optional(),
              shape: boardShapeSchema.optional(),
              color: boardColorSchema.optional(),
              /** Who does it, for a flow through several departments. */
              lane: name.optional(),
            })
            .strict(),
        )
        .min(1)
        .max(60),
      /** One after the other when left out. */
      links: z
        .array(
          z
            .object({ from: key, to: key, text: name.optional(), dash: z.boolean().optional() })
            .strict(),
        )
        .max(120)
        .optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('mindmap'),
      ...shared,
      center: words,
      branches: z.array(treeSchema).min(1).max(12),
    })
    .strict(),
  z.object({ kind: z.literal('tree'), ...shared, root: treeSchema }).strict(),
  z
    .object({
      kind: z.literal('timeline'),
      ...shared,
      items: z
        .array(
          z
            .object({
              when: name,
              text: words,
              about: words.optional(),
              color: boardColorSchema.optional(),
            })
            .strict(),
        )
        .min(1)
        .max(24),
    })
    .strict(),
  z
    .object({
      kind: z.literal('columns'),
      ...shared,
      columns: z
        .array(
          z
            .object({
              name,
              color: boardColorSchema.optional(),
              notes: z.array(noteSchema).max(30).default([]),
            })
            .strict(),
        )
        .min(1)
        .max(8),
    })
    .strict(),
  z
    .object({
      kind: z.literal('matrix'),
      ...shared,
      /** What goes from low to high: to the right, and upwards. */
      across: z.object({ name, low: name.optional(), high: name.optional() }).strict(),
      up: z.object({ name, low: name.optional(), high: name.optional() }).strict(),
      /** Top left, top right, bottom left, bottom right. */
      quarters: z.array(name).length(4),
      notes: z
        .array(z.object({ text: words, in: z.number().int().min(1).max(4) }).strict())
        .max(60)
        .default([]),
    })
    .strict(),
  z
    .object({
      kind: z.literal('grid'),
      ...shared,
      columns: z.array(name).min(1).max(10),
      rows: z
        .array(
          z
            .object({
              name,
              color: boardColorSchema.optional(),
              cells: z.array(z.string().trim().max(400)).max(10),
            })
            .strict(),
        )
        .min(1)
        .max(12),
    })
    .strict(),
  z
    .object({
      kind: z.literal('table'),
      ...shared,
      rows: z
        .array(z.array(z.string().max(400)).min(1).max(12))
        .min(1)
        .max(40),
    })
    .strict(),
  z
    .object({ kind: z.literal('notes'), ...shared, notes: z.array(noteSchema).min(1).max(60) })
    .strict(),
  z.object({ kind: z.literal('cycle'), ...shared, steps: z.array(words).min(3).max(10) }).strict(),
  z
    .object({
      kind: z.literal('fishbone'),
      ...shared,
      problem: words,
      causes: z
        .array(z.object({ name, items: z.array(words).max(6).default([]) }).strict())
        .min(2)
        .max(8),
    })
    .strict(),
]);
export type BoardPart = z.infer<typeof boardPartSchema>;
/** As it is written down, before what may be left out has been filled in. */
export type BoardPartInput = z.input<typeof boardPartSchema>;
export type BoardPartOf<Kind extends BoardPart['kind']> = Extract<BoardPart, { kind: Kind }>;
