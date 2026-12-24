// Whole documents to start from: a look, an order of parts, and words that show what each part is
// for. A template is Markdown like the agent writes, not a format of its own.

import {
  docBlocks,
  docIds,
  docTitle,
  type Doc,
  type DocStyleId,
} from '@kodax-space/space-ipc-schema';
import { EN } from './en.js';
import { ZH } from './zh.js';

export const DOC_TEMPLATES = [
  { id: 'report', style: 'report' },
  { id: 'proposal', style: 'plain' },
  { id: 'minutes', style: 'plain' },
  { id: 'notice', style: 'official' },
  { id: 'contract', style: 'contract' },
  { id: 'research', style: 'serif' },
  { id: 'plan', style: 'fresh' },
  { id: 'guide', style: 'fresh' },
] as const satisfies readonly { readonly id: string; readonly style: DocStyleId }[];
export type DocTemplate = (typeof DOC_TEMPLATES)[number];
export type DocTemplateId = DocTemplate['id'];

export interface DocTemplateText {
  readonly name: string;
  readonly about: string;
  readonly markdown: string;
}
export type DocTemplateTexts = Readonly<Record<DocTemplateId, DocTemplateText>>;

export const docTemplateText = (id: DocTemplateId, locale: string): DocTemplateText =>
  (locale.startsWith('zh') ? ZH : EN)[id];

/** The template as a document, with another title when there is one already. */
export function docOfTemplate(
  id: DocTemplateId,
  style: DocStyleId,
  locale: string,
  title?: string | null,
): Doc {
  const { markdown, name } = docTemplateText(id, locale);
  const text = title ? markdown.replace(/^# .*/, () => `# ${title.replace(/\n/g, ' ')}`) : markdown;
  const blocks = docBlocks(text, docIds({ blocks: [] }));
  return { version: 1, title: docTitle(blocks, name), style, blocks };
}
