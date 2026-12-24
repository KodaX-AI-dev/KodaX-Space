// Turns a file of the user's own into a template: what is kept is a deck, a document or a workbook.

import path from 'node:path';
import {
  bookText,
  MAX_ARTIFACT_CONTENT_BYTES,
  MAX_PARTNER_ASSET_BYTES,
  parseBook,
  parseDoc,
  parseSlideDeck,
  type Doc,
  type PartnerTemplateKindT,
  type PartnerTemplateLossT,
  type PartnerTemplateRefusalT,
  type SlideDeck,
} from '@kodax-space/space-ipc-schema';

import { readTables } from '../sheets/sheets-read.js';
import { readDocx } from './docx-read.js';
import { readPptx, type KeepPicture } from './pptx-read.js';

export type ImportedTemplate =
  | {
      readonly ok: true;
      readonly kind: PartnerTemplateKindT;
      readonly name: string;
      readonly content: string;
      readonly lost: readonly PartnerTemplateLossT[];
    }
  | { readonly ok: false; readonly reason: PartnerTemplateRefusalT };

/** There are no files of other programs that would become a whiteboard. */
type FileKind = Exclude<PartnerTemplateKindT, 'board'>;
const KINDS: Readonly<Record<string, FileKind>> = {
  ...{ pptx: 'slides', potx: 'slides', pptm: 'slides', potm: 'slides', ppsx: 'slides' },
  ...{ docx: 'doc', dotx: 'doc', docm: 'doc', dotm: 'doc' },
  ...{ xlsx: 'sheet', xltx: 'sheet', xlsm: 'sheet', xltm: 'sheet', xls: 'sheet', csv: 'sheet' },
  // Those of WPS for tables are Excel's older kind under another name.
  ...{ xlt: 'sheet', et: 'sheet', ett: 'sheet' },
};
/** Older kinds of slides and texts, and those of WPS alone; the program they come from can save them as one of the above. */
const OLD = new Set(['ppt', 'pot', 'pps', 'dpt', 'dps', 'doc', 'dot', 'wps', 'wpt', 'rtf']);
/** Only some pages of a deck end up in a work made from it, so it may be larger than one. */
const MOST_BYTES = 4 * 1024 * 1024;

export async function importTemplate(
  fileName: string,
  bytes: Buffer,
  keep: KeepPicture,
): Promise<ImportedTemplate> {
  const extension = path.extname(fileName).slice(1).toLowerCase();
  const name = path.basename(fileName, path.extname(fileName)).trim().slice(0, 120) || 'template';
  const kind = KINDS[extension];
  if (!kind) return { ok: false, reason: OLD.has(extension) ? 'old' : 'type' };
  if (bytes.length === 0 || bytes.length > MAX_PARTNER_ASSET_BYTES)
    return { ok: false, reason: 'size' };
  try {
    const { content, lost } = await READERS[kind](fileName, name, bytes, keep);
    // Better refused now than there and of no use later.
    if (!OPENED[kind](content)) throw new Error('what was read cannot be opened again');
    if (Buffer.byteLength(content) > (kind === 'slides' ? MOST_BYTES : MAX_ARTIFACT_CONTENT_BYTES))
      return { ok: false, reason: 'large' };
    return { ok: true, kind, name, content, lost };
  } catch (error) {
    // Locked with a password, cut short, or something else under that name.
    console.warn('[templates] a file could not be read', error);
    return { ok: false, reason: 'unreadable' };
  }
}

const OPENED: Readonly<Record<FileKind, (content: string) => unknown>> = {
  slides: parseSlideDeck,
  doc: parseDoc,
  sheet: parseBook,
};

type Reader = (
  fileName: string,
  name: string,
  bytes: Buffer,
  keep: KeepPicture,
) => Promise<{ readonly content: string; readonly lost: readonly PartnerTemplateLossT[] }>;
const counted = (lost: ReadonlyMap<PartnerTemplateLossT['what'], number>): PartnerTemplateLossT[] =>
  [...lost].map(([what, count]) => ({ what, count }));

const READERS: Readonly<Record<FileKind, Reader>> = {
  slides: async (_, name, bytes, keep) => {
    const { pages, style, brand, lost } = await readPptx(bytes, keep);
    const deck = {
      version: 1,
      title: name,
      style,
      ...(brand ? { brand } : {}),
      pages,
    } as SlideDeck;
    return { content: JSON.stringify(deck), lost: counted(lost) };
  },
  doc: async (_, name, bytes, keep) => {
    const { title, style, header, blocks, lost } = await readDocx(bytes, name, keep);
    const doc = { version: 1, title, style, ...(header ? { header } : {}), blocks } as Doc;
    return { content: JSON.stringify(doc), lost: counted(lost) };
  },
  sheet: async (fileName, name, bytes) => {
    // One made as a template differs from any other workbook by its name only.
    const { book, lost } = await readTables(
      fileName.replace(/\.xlt([xm])$/i, '.xls$1'),
      bytes,
      name,
    );
    return { content: bookText(book), lost };
  },
};
