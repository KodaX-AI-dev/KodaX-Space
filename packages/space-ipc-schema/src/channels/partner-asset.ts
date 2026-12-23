// Assets: the user's own pictures and files that are used again and again, such as a logo, product
// photos or a company profile. One library for every project, kept by Space.

import { z } from 'zod';

/** Raw size of one file. It crosses IPC as base64, so this also bounds the message. */
export const MAX_PARTNER_ASSET_BYTES = 30 * 1024 * 1024;
export const MAX_PARTNER_ASSETS = 500;

export const partnerAssetIdSchema = z.string().regex(/^[a-f0-9]{16}$/, 'not an asset id');

export const partnerAssetSchema = z.object({
  id: partnerAssetIdSchema,
  name: z.string().min(1).max(200),
  kind: z.enum(['image', 'file']),
  extension: z.string().min(1).max(8),
  sizeBytes: z.number().int().nonnegative(),
  /** Pictures only, in pixels. */
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  /** The one picture that new decks carry on their cover. */
  logo: z.boolean().optional(),
  addedAt: z.number().int().nonnegative(),
});
export type PartnerAssetT = z.infer<typeof partnerAssetSchema>;

export const partnerAssetsListChannel = {
  name: 'partner.assets.list',
  direction: 'invoke',
  input: z.undefined(),
  output: z.object({ assets: z.array(partnerAssetSchema).max(MAX_PARTNER_ASSETS) }),
} as const;

export const partnerAssetsAddChannel = {
  name: 'partner.assets.add',
  direction: 'invoke',
  input: z.object({
    name: z.string().min(1).max(200),
    base64: z
      .string()
      .min(1)
      .max(Math.ceil((MAX_PARTNER_ASSET_BYTES * 4) / 3) + 4),
  }),
  output: z.discriminatedUnion('ok', [
    z.object({ ok: z.literal(true), asset: partnerAssetSchema }),
    z.object({ ok: z.literal(false), reason: z.enum(['type', 'size', 'full']) }),
  ]),
} as const;

export const partnerAssetsUpdateChannel = {
  name: 'partner.assets.update',
  direction: 'invoke',
  input: z.object({
    id: partnerAssetIdSchema,
    name: z.string().trim().min(1).max(200).optional(),
    logo: z.boolean().optional(),
  }),
  output: z.object({ asset: partnerAssetSchema.nullable() }),
} as const;

export const partnerAssetsRemoveChannel = {
  name: 'partner.assets.remove',
  direction: 'invoke',
  input: z.object({ id: partnerAssetIdSchema }),
  output: z.object({ removed: z.boolean() }),
} as const;

/** A picture to show. Null for a file, which has none. */
export const partnerAssetsReadChannel = {
  name: 'partner.assets.read',
  direction: 'invoke',
  input: z.object({ id: partnerAssetIdSchema }),
  output: z.object({ dataUrl: z.string().nullable() }),
} as const;

/** Opens a file saved a moment ago with the system's own program. Takes only paths that
 * artifact.export has written since Space started, never one of the caller's. */
export const partnerOpenSavedChannel = {
  name: 'partner.openSaved',
  direction: 'invoke',
  input: z.object({ path: z.string().min(1).max(4096) }),
  output: z.object({ opened: z.boolean() }),
} as const;

export const partnerAssetsChangedChannel = {
  name: 'partner.assets.changed',
  direction: 'push',
  payload: z.object({}),
} as const;
