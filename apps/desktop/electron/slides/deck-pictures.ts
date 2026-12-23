import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { builtInPicture } from '@kodax-space/space-ipc-schema';
import { assetStore } from '../assets/asset-store.js';
import type { DeckPicture } from './slides-pptx.js';

/** The picture behind a deck's image element, including ones since removed from the library. */
export async function readDeckPicture(id: string): Promise<DeckPicture | null> {
  const own = builtInPicture(id);
  if (own) {
    const { width, height } = own;
    // They lie with the pages that show them; __dirname is that of the main bundle, as in main.ts.
    const file = path.join(__dirname, '../apps/desktop/dist/slide-pictures', `${id}.jpg`);
    const bytes = await readFile(file);
    return { bytes, extension: 'jpg', width, height };
  }
  const found = await assetStore.readBytes(id);
  if (!found?.asset.width || !found.asset.height) return null;
  const { extension, width, height } = found.asset;
  return { bytes: found.bytes, extension, width, height };
}
