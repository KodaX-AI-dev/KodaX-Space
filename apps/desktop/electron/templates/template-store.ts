// Templates on disk: <space data>/templates/index.json and one file per template.

import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  MAX_PARTNER_TEMPLATES,
  parseBoard,
  parseBook,
  parseDoc,
  parseSlideDeck,
  partnerTemplateSchema,
  type Board,
  type Doc,
  type PartnerTemplateKindT,
  type PartnerTemplateT,
  type SheetBook,
  type SlideDeck,
} from '@kodax-space/space-ipc-schema';
import { replaceFileWithoutFollowingAliases } from '../kodax/atomic-file.js';
import { getSpaceDataDir } from '../kodax/data-paths.js';

const indexSchema = z.object({ version: z.literal(1), templates: z.array(partnerTemplateSchema) });

/** What a file of a template holds, told by what it can be read as. */
function opened(content: string): { kind: PartnerTemplateKindT; title: string } | null {
  for (const [kind, parse] of [
    ['slides', parseSlideDeck],
    ['doc', parseDoc],
    ['sheet', parseBook],
    ['board', parseBoard],
  ] as const) {
    const work = parse(content);
    if (work) return { kind, title: work.title };
  }
  return null;
}

export class TemplateStore {
  private readonly dir: string;
  private known: PartnerTemplateT[] | null = null;
  private lock: Promise<unknown> = Promise.resolve();

  constructor(dataDir: string = getSpaceDataDir()) {
    this.dir = path.join(dataDir, 'templates');
  }

  async list(): Promise<readonly PartnerTemplateT[]> {
    if (this.known) return this.known;
    let raw: string;
    try {
      raw = await fs.readFile(path.join(this.dir, 'index.json'), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return (this.known = []);
    }
    try {
      return (this.known = indexSchema.parse(JSON.parse(raw)).templates);
    } catch (error) {
      console.warn('[templates] the list is damaged and is made anew from the files', error);
      return (this.known = await this.recovered());
    }
  }

  /** The list again from what the files hold; the damaged one is kept beside it. */
  private async recovered(): Promise<PartnerTemplateT[]> {
    await fs.copyFile(
      path.join(this.dir, 'index.json'),
      path.join(this.dir, `index.damaged-${Date.now()}.json`),
    );
    const found: PartnerTemplateT[] = [];
    for (const file of await fs.readdir(this.dir)) {
      const id = /^([a-f0-9]{16})\.json$/.exec(file)?.[1];
      if (!id) continue;
      const content = await fs.readFile(this.pathOf(id), 'utf8');
      const work = opened(content);
      if (!work) continue;
      const { mtimeMs } = await fs.stat(this.pathOf(id));
      found.push({
        ...{ id, kind: work.kind },
        ...{ name: work.title.slice(0, 120), addedAt: Math.round(mtimeMs) },
      });
    }
    return found.sort((a, b) => b.addedAt - a.addedAt).slice(0, MAX_PARTNER_TEMPLATES);
  }

  /** Null when there are as many as there may be. */
  async add(
    template: {
      readonly kind: PartnerTemplateKindT;
      readonly name: string;
      readonly file?: string;
    },
    content: string,
  ): Promise<PartnerTemplateT | null> {
    return this.mutate(async (all) => {
      if (all.length >= MAX_PARTNER_TEMPLATES) return { next: all, result: null };
      const added = { ...template, id: randomBytes(8).toString('hex'), addedAt: Date.now() };
      await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
      await fs.writeFile(this.pathOf(added.id), content, { mode: 0o600, flag: 'wx' });
      return { next: [added, ...all], result: added };
    });
  }

  rename(id: string, name: string): Promise<PartnerTemplateT | null> {
    return this.mutate(async (all) => {
      const next = all.map((one) => (one.id === id ? { ...one, name } : one));
      return { next, result: next.find((one) => one.id === id) ?? null };
    });
  }

  /** Works made from it are copies, and keep all they have. */
  remove(id: string): Promise<boolean> {
    return this.mutate(async (all) => {
      const next = all.filter((one) => one.id !== id);
      if (next.length === all.length) return { next: all, result: false };
      await fs.rm(this.pathOf(id), { force: true });
      return { next, result: true };
    });
  }

  async read(id: string): Promise<string | null> {
    if (!(await this.list()).some((one) => one.id === id)) return null;
    try {
      return await fs.readFile(this.pathOf(id), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }
  readonly deck = (id: string): Promise<SlideDeck | null> => this.readAs(id, parseSlideDeck);
  readonly doc = (id: string): Promise<Doc | null> => this.readAs(id, parseDoc);
  readonly book = (id: string): Promise<SheetBook | null> => this.readAs(id, parseBook);
  readonly board = (id: string): Promise<Board | null> => this.readAs(id, parseBoard);
  private async readAs<T>(id: string, parse: (content: string) => T | null): Promise<T | null> {
    const content = await this.read(id);
    return content === null ? null : parse(content);
  }

  private pathOf(id: string): string {
    return path.join(this.dir, `${id}.json`);
  }

  /** One change at a time, on disk before it is visible. */
  private mutate<T>(
    change: (
      all: readonly PartnerTemplateT[],
    ) => Promise<{ readonly next: readonly PartnerTemplateT[]; readonly result: T }>,
  ): Promise<T> {
    const run = this.lock.then(async () => {
      const all = await this.list();
      const { next, result } = await change(all);
      if (next !== all) {
        await replaceFileWithoutFollowingAliases(
          path.join(this.dir, 'index.json'),
          Buffer.from(JSON.stringify({ version: 1, templates: next }, null, 2), 'utf8'),
          'template index changed during atomic replacement',
        );
        this.known = [...next];
      }
      return result;
    });
    this.lock = run.catch(() => undefined);
    return run;
  }
}

export const templateStore = new TemplateStore();
