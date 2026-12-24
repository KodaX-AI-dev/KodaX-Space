// The asset library on disk: <space data>/assets/index.json and one file per asset.
//
// Removing an asset hides it but keeps its file: decks refer to pictures by id, and one already
// made must not lose a picture because the library was tidied.

import { createHash, randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  MAX_PARTNER_ASSET_BYTES,
  MAX_PARTNER_ASSETS,
  partnerAssetSchema,
  type PartnerAssetT,
} from '@kodax-space/space-ipc-schema';
import { getSpaceDataDir } from '../kodax/data-paths.js';
import { replaceFileWithoutFollowingAliases } from '../kodax/atomic-file.js';

const FILE_TYPES = new Set([
  'pdf',
  'doc',
  'docx',
  'ppt',
  'pptx',
  'xls',
  'xlsx',
  'csv',
  'md',
  'txt',
]);
const entrySchema = partnerAssetSchema.extend({ removed: z.literal(true).optional() });
type Entry = z.infer<typeof entrySchema>;
const indexSchema = z.object({ version: z.literal(1), assets: z.array(entrySchema) });

export interface ImageInfo {
  readonly extension: 'png' | 'jpg';
  readonly width: number;
  readonly height: number;
}

/** Reads type and size from the bytes; the name of a file proves neither. PNG and JPEG only. */
export function readImageInfo(bytes: Buffer): ImageInfo | null {
  if (bytes.length > 24 && bytes.readUInt32BE(0) === 0x89504e47) {
    const [width, height] = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
    return width > 0 && height > 0 ? { extension: 'png', width, height } : null;
  }
  if (bytes.length < 4 || bytes.readUInt16BE(0) !== 0xffd8) return null;
  let at = 2;
  while (at + 9 < bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1]!;
    // Start-of-frame markers carry the size; C4, C8 and CC share the range but are not frames.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      const [height, width] = [bytes.readUInt16BE(at + 5), bytes.readUInt16BE(at + 7)];
      return width > 0 && height > 0 ? { extension: 'jpg', width, height } : null;
    }
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  return null;
}

export type AddAssetResult =
  | { readonly ok: true; readonly asset: PartnerAssetT }
  | { readonly ok: false; readonly reason: 'type' | 'size' | 'full' };

function publicAsset({ removed: _removed, ...asset }: Entry): PartnerAssetT {
  return asset;
}

export class AssetStore {
  private readonly dir: string;
  private entries: Entry[] | null = null;
  private lock: Promise<unknown> = Promise.resolve();

  constructor(dataDir: string = getSpaceDataDir()) {
    this.dir = path.join(dataDir, 'assets');
  }

  async list(): Promise<PartnerAssetT[]> {
    return (await this.load()).filter((entry) => !entry.removed).map(publicAsset);
  }

  /** Also finds removed assets, which existing decks may still show. */
  async get(id: string): Promise<PartnerAssetT | null> {
    const entry = (await this.load()).find((item) => item.id === id);
    return entry ? publicAsset(entry) : null;
  }

  async logo(): Promise<PartnerAssetT | null> {
    return (await this.list()).find((asset) => asset.logo) ?? null;
  }

  pathOf(asset: PartnerAssetT): string {
    return path.join(this.dir, `${asset.id}.${asset.extension}`);
  }

  async readBytes(id: string): Promise<{ asset: PartnerAssetT; bytes: Buffer } | null> {
    const asset = await this.get(id);
    if (!asset) return null;
    return { asset, bytes: await fs.readFile(this.pathOf(asset)) };
  }

  async add(name: string, bytes: Buffer): Promise<AddAssetResult> {
    if (bytes.length === 0 || bytes.length > MAX_PARTNER_ASSET_BYTES)
      return { ok: false, reason: 'size' };
    const image = readImageInfo(bytes);
    const extension = path.extname(name).slice(1).toLowerCase();
    if (!image && !FILE_TYPES.has(extension)) return { ok: false, reason: 'type' };
    return this.mutate<AddAssetResult>(async (entries) => {
      if (entries.filter((entry) => !entry.removed).length >= MAX_PARTNER_ASSETS)
        return { next: entries, result: { ok: false, reason: 'full' } };
      const asset: PartnerAssetT = {
        id: randomBytes(8).toString('hex'),
        name: path.basename(name, path.extname(name)).trim().slice(0, 200) || 'asset',
        kind: image ? 'image' : 'file',
        extension: image?.extension ?? extension,
        sizeBytes: bytes.length,
        ...(image ? { width: image.width, height: image.height } : {}),
        addedAt: Date.now(),
      };
      await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
      await fs.writeFile(this.pathOf(asset), bytes, { mode: 0o600, flag: 'wx' });
      return { next: [asset, ...entries], result: { ok: true, asset } };
    });
  }

  /**
   * Keeps a picture that belongs to a template and not to the library: works made from it find it,
   * and it is not listed. The same picture is kept once. Null when it is not one that can be shown.
   */
  async keep(name: string, bytes: Buffer): Promise<string | null> {
    const image = readImageInfo(bytes);
    if (!image || bytes.length > MAX_PARTNER_ASSET_BYTES) return null;
    const id = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
    return this.mutate(async (entries) => {
      if (entries.some((entry) => entry.id === id)) return { next: entries, result: id };
      const { extension, width, height } = image;
      const asset: Entry = {
        ...{ id, name: path.basename(name, path.extname(name)).slice(0, 200) || 'picture' },
        ...{ kind: 'image', extension, sizeBytes: bytes.length, width, height },
        ...{ addedAt: Date.now(), removed: true },
      };
      await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
      await fs.writeFile(this.pathOf(asset), bytes, { mode: 0o600 });
      return { next: [...entries, asset], result: id };
    });
  }

  async update(
    id: string,
    change: { readonly name?: string; readonly logo?: boolean },
  ): Promise<PartnerAssetT | null> {
    return this.mutate(async (entries) => {
      const current = entries.find((entry) => entry.id === id && !entry.removed);
      if (!current || (change.logo === true && current.kind !== 'image'))
        return { next: entries, result: null };
      const updated: Entry = { ...current, ...(change.name ? { name: change.name } : {}) };
      if (change.logo === true) updated.logo = true;
      else if (change.logo === false) delete updated.logo;
      const next = entries.map((entry) => {
        if (entry.id === id) return updated;
        if (change.logo !== true || !entry.logo) return entry;
        const { logo: _logo, ...other } = entry;
        return other;
      });
      return { next, result: publicAsset(updated) };
    });
  }

  async remove(id: string): Promise<boolean> {
    return this.mutate(async (entries) => {
      const found = entries.some((entry) => entry.id === id && !entry.removed);
      const next = entries.map((entry): Entry => {
        if (entry.id !== id) return entry;
        const { logo: _logo, ...kept } = entry;
        return { ...kept, removed: true };
      });
      return { next: found ? next : entries, result: found };
    });
  }

  private async load(): Promise<Entry[]> {
    if (this.entries) return this.entries;
    let raw: string;
    try {
      raw = await fs.readFile(path.join(this.dir, 'index.json'), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return (this.entries = []);
    }
    // A damaged index is reported, never replaced: writing over it would orphan every file.
    return (this.entries = indexSchema.parse(JSON.parse(raw)).assets);
  }

  /** One change at a time, on disk before it is visible. */
  private mutate<T>(
    change: (entries: Entry[]) => Promise<{ next: Entry[]; result: T }>,
  ): Promise<T> {
    const run = this.lock.then(async () => {
      const entries = await this.load();
      const { next, result } = await change(entries);
      if (next !== entries) {
        await replaceFileWithoutFollowingAliases(
          path.join(this.dir, 'index.json'),
          Buffer.from(JSON.stringify({ version: 1, assets: next }, null, 2), 'utf8'),
          'asset index changed during atomic replacement',
        );
        this.entries = next;
      }
      return result;
    });
    this.lock = run.catch(() => undefined);
    return run;
  }
}

export const assetStore = new AssetStore();
