// Pictures that come with Space, for covers and picture pages. They were rendered for it, so a deck
// may be passed on with them. The files are in apps/desktop/public/slide-pictures.

import { z } from 'zod';
import { partnerAssetIdSchema } from './channels/partner-asset.js';

interface BuiltInPicture {
  readonly width: number;
  readonly height: number;
  /** What the agent is told is on it. */
  readonly about: string;
  /** Its left half is calm enough for words. */
  readonly open?: true;
}

export const SLIDE_PICTURES = {
  'space-silk': { width: 2560, height: 1440, about: 'folds of silk, cream to wine red' },
  'space-wave': { width: 2560, height: 1440, about: 'flowing folds, white to deep blue' },
  'space-ridge': {
    ...{ width: 2560, height: 1440, open: true },
    about: 'a mountain drawn as a glowing grid on navy blue',
  },
  'space-orbs': {
    ...{ width: 1920, height: 1080, open: true },
    about: 'glass and pearl spheres in pale blue light',
  },
  'space-form': {
    ...{ width: 1920, height: 1080, open: true },
    about: 'plain white porcelain shapes on warm paper',
  },
  'space-dune': {
    ...{ width: 1920, height: 1080, open: true },
    about: 'sand dunes under a pale sky',
  },
  'space-bloom': { width: 1080, height: 1080, about: 'a large pale red flower on black' },
  'space-cup': {
    ...{ width: 1920, height: 1080, open: true },
    about: 'a white cup of coffee on warm paper',
  },
  'space-cup-close': { width: 960, height: 1280, about: 'a white cup of coffee, close up' },
  'space-arch': { width: 960, height: 1280, about: 'an arch and a sphere in window light' },
  'space-vase': { width: 960, height: 1280, about: 'a white vase with one branch' },
  'space-stones': { width: 960, height: 1280, about: 'balanced stones before a green wall' },
  'space-stairs': { width: 960, height: 1280, about: 'white stairs and an orange ball, blue wall' },
  'space-ring': { width: 960, height: 1280, about: 'a ring, a cone and a ball, sand colors' },
} as const satisfies Readonly<Record<string, BuiltInPicture>>;
export type BuiltInPictureId = keyof typeof SLIDE_PICTURES;

export const builtInPicture = (id: string): BuiltInPicture | undefined =>
  Object.hasOwn(SLIDE_PICTURES, id) ? SLIDE_PICTURES[id as BuiltInPictureId] : undefined;

/** One of the user's own, or one of these. */
export const slidePictureIdSchema = z.union([
  partnerAssetIdSchema,
  z.enum(Object.keys(SLIDE_PICTURES) as [BuiltInPictureId, ...BuiltInPictureId[]]),
]);
