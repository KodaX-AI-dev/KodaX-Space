// What the agent writes: the words and numbers of a page, by the kind of page. Where they go and how
// large they are is decided in slide-layout.ts.

import { z } from 'zod';
import { slidePictureIdSchema } from './slide-pictures.js';
import { slideChartKindSchema, slideSeriesSchema, slideToneSchema } from './slides.js';

const line = z.string().trim().min(1).max(400);
const short = z.string().trim().min(1).max(60);
const title = z.string().trim().min(1).max(160);
/** What every page can have: a small label over the title, a tone, and notes for the speaker. */
const common = {
  title,
  eyebrow: short.optional(),
  tone: slideToneSchema.optional(),
  notes: z.string().max(4000).optional(),
};
const figure = z.object({ value: z.string().min(1).max(24), label: line }).strict();
const column = z.object({ heading: line, points: z.array(line).min(1).max(6) }).strict();

export const slideContentSchema = z.discriminatedUnion('layout', [
  z
    .object({
      layout: z.literal('cover'),
      ...common,
      subtitle: line.optional(),
      /** Small at the foot: the occasion, the date, who presents. */
      meta: line.optional(),
      image: slidePictureIdSchema.optional(),
    })
    .strict(),
  z.object({ layout: z.literal('section'), ...common, subtitle: line.optional() }).strict(),
  z
    .object({
      layout: z.literal('closing'),
      ...common,
      subtitle: line.optional(),
      /** What happens next, each with when and who. */
      actions: z
        .array(z.object({ when: short, what: line, who: short.optional() }).strict())
        .min(1)
        .max(3)
        .optional(),
    })
    .strict(),
  z
    .object({
      layout: z.literal('agenda'),
      ...common,
      items: z
        .array(z.object({ title: line, note: line.optional(), aside: short.optional() }).strict())
        .min(2)
        .max(6),
    })
    .strict(),
  z
    .object({
      layout: z.literal('cards'),
      ...common,
      items: z
        .array(
          z
            .object({
              /** Over the heading, as wide as the card. */
              image: slidePictureIdSchema.optional(),
              eyebrow: short.optional(),
              heading: line,
              body: line,
              tags: z.array(z.string().trim().min(1).max(16)).min(1).max(3).optional(),
              points: z.array(line).min(1).max(3).optional(),
            })
            .strict(),
        )
        .min(2)
        .max(4),
      /** The card that matters most, counted from 1. */
      mark: z.number().int().min(1).max(4).optional(),
      source: line.optional(),
    })
    .strict(),
  z
    .object({
      layout: z.literal('steps'),
      ...common,
      items: z
        .array(z.object({ when: line, heading: line, body: line.optional() }).strict())
        .min(2)
        .max(5),
      mark: z.number().int().min(1).max(5).optional(),
      /** One thing to watch, in a strip below. */
      remark: z
        .object({ label: z.string().trim().min(1).max(10), text: line })
        .strict()
        .optional(),
      source: line.optional(),
    })
    .strict(),
  z
    .object({
      layout: z.literal('points'),
      ...common,
      items: z.array(line).min(1).max(7),
    })
    .strict(),
  z
    .object({
      layout: z.literal('numbers'),
      ...common,
      items: z.array(figure).min(1).max(4),
      source: line.optional(),
    })
    .strict(),
  z
    .object({
      layout: z.literal('figure'),
      ...common,
      value: z.string().trim().min(1).max(12),
      items: z.array(figure).min(1).max(3).optional(),
      source: line.optional(),
    })
    .strict(),
  z
    .object({
      layout: z.literal('chart'),
      ...common,
      chart: slideChartKindSchema,
      categories: z.array(z.string().min(1).max(60)).min(1).max(24),
      series: z.array(slideSeriesSchema).min(1).max(6),
      highlight: z.string().max(60).optional(),
      mark: z.string().max(60).optional(),
      /** The number to remember, large beside the chart. */
      figure: figure.optional(),
      /** What to read from it, beside the chart. */
      points: z.array(line).min(1).max(4).optional(),
      source: line.optional(),
    })
    .strict(),
  z
    .object({
      layout: z.literal('table'),
      ...common,
      rows: z
        .array(z.array(z.string().max(400)).min(1).max(12))
        .min(2)
        .max(16),
      mark: z.number().int().min(1).max(15).optional(),
      source: line.optional(),
    })
    .strict(),
  z.object({ layout: z.literal('compare'), ...common, left: column, right: column }).strict(),
  z
    .object({
      layout: z.literal('picture'),
      ...common,
      image: slidePictureIdSchema,
      points: z.array(line).min(1).max(5).optional(),
      source: line.optional(),
    })
    .strict(),
  z
    .object({
      layout: z.literal('quote'),
      ...common,
      by: short,
      role: line.optional(),
      source: line.optional(),
    })
    .strict(),
  z
    .object({ layout: z.literal('statement'), ...common, body: z.string().max(600).optional() })
    .strict(),
]);
export type SlideContent = z.infer<typeof slideContentSchema>;
