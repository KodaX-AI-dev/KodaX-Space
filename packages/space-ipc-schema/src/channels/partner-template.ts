// Templates of the user's own: a work made here, or a file from elsewhere, kept to start others
// from. What one holds is a deck, a document or a workbook as its editor stores it.

import { z } from 'zod';
import { MAX_PARTNER_ASSET_BYTES } from './partner-asset.js';

export const MAX_PARTNER_TEMPLATES = 200;
export const partnerTemplateKindSchema = z.enum(['slides', 'doc', 'sheet', 'board']);
export type PartnerTemplateKindT = z.infer<typeof partnerTemplateKindSchema>;
export const partnerTemplateIdSchema = z.string().regex(/^[a-f0-9]{16}$/);

export const partnerTemplateSchema = z.object({
  id: partnerTemplateIdSchema,
  kind: partnerTemplateKindSchema,
  name: z.string().min(1).max(120),
  /** The file it was read from; left out for a work made here. */
  file: z.string().max(200).optional(),
  addedAt: z.number().int().nonnegative(),
});
export type PartnerTemplateT = z.infer<typeof partnerTemplateSchema>;

/** What a file has that could not be taken along, and how much of it. */
export const partnerTemplateLossSchema = z.object({
  what: z.enum([
    ...(['pictures', 'charts', 'pages', 'tables', 'boxes'] as const),
    ...(['length', 'math', 'hidden', 'footers'] as const),
    ...(['elements', 'chartData', 'hiddenPages'] as const),
    ...(['formulas', 'lists', 'rules', 'comments', 'columns', 'words'] as const),
    ...(['drawings', 'hiddenTables'] as const),
  ]),
  count: z.number().int().positive(),
});
export type PartnerTemplateLossT = z.infer<typeof partnerTemplateLossSchema>;

const list = z.object({ templates: z.array(partnerTemplateSchema).max(MAX_PARTNER_TEMPLATES) });
const refusalSchema = z.enum(['type', 'old', 'size', 'full', 'large', 'unreadable']);
export type PartnerTemplateRefusalT = z.infer<typeof refusalSchema>;

export const partnerTemplatesListChannel = {
  name: 'partner.templates.list',
  direction: 'invoke',
  input: z.undefined(),
  output: list,
} as const;

/** Reads a file into a template. The file itself is neither kept nor changed. */
export const partnerTemplatesImportChannel = {
  name: 'partner.templates.import',
  direction: 'invoke',
  input: z.object({
    name: z.string().min(1).max(200),
    base64: z
      .string()
      .min(1)
      .max(Math.ceil((MAX_PARTNER_ASSET_BYTES * 4) / 3) + 4),
  }),
  output: z.discriminatedUnion('ok', [
    z.object({
      ok: z.literal(true),
      template: partnerTemplateSchema,
      lost: z.array(partnerTemplateLossSchema).max(20),
    }),
    z.object({ ok: z.literal(false), reason: refusalSchema }),
  ]),
} as const;

/** Keeps a work made here as it is now. */
export const partnerTemplatesSaveChannel = {
  name: 'partner.templates.save',
  direction: 'invoke',
  input: z.object({ artifactId: z.string().min(1).max(128) }),
  output: z.discriminatedUnion('ok', [
    z.object({ ok: z.literal(true), template: partnerTemplateSchema }),
    z.object({ ok: z.literal(false), reason: refusalSchema }),
  ]),
} as const;

export const partnerTemplatesRenameChannel = {
  name: 'partner.templates.rename',
  direction: 'invoke',
  input: z.object({ id: partnerTemplateIdSchema, name: z.string().trim().min(1).max(120) }),
  output: z.object({ template: partnerTemplateSchema.nullable() }),
} as const;

export const partnerTemplatesRemoveChannel = {
  name: 'partner.templates.remove',
  direction: 'invoke',
  input: z.object({ id: partnerTemplateIdSchema }),
  output: z.object({ removed: z.boolean() }),
} as const;

export const partnerTemplatesReadChannel = {
  name: 'partner.templates.read',
  direction: 'invoke',
  input: z.object({ id: partnerTemplateIdSchema }),
  output: z.object({ content: z.string().nullable() }),
} as const;

export const partnerTemplatesChangedChannel = {
  name: 'partner.templates.changed',
  direction: 'push',
  payload: z.object({}),
} as const;
