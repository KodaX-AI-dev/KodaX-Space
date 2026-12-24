// What of a work made here is kept in a template: all of it but what belongs to its making.

import {
  bookText,
  parseBoard,
  parseBook,
  parseDoc,
  parseSlideDeck,
  type PartnerTemplateKindT,
} from '@kodax-space/space-ipc-schema';

export function templateContent(
  kind: string,
  content: string,
): { readonly kind: PartnerTemplateKindT; readonly content: string } | null {
  if (kind === 'slides') {
    const deck = parseSlideDeck(content);
    if (!deck) return null;
    const { coming: _coming, planning: _planning, template: _template, ...rest } = deck;
    const pages = rest.pages.map(({ comments: _comments, ...page }) => page);
    return { kind, content: JSON.stringify({ ...rest, pages }) };
  }
  if (kind === 'doc') {
    const doc = parseDoc(content);
    if (!doc) return null;
    const { comments: _comments, planning: _planning, ...rest } = doc;
    const blocks = rest.blocks.filter((block) => block.type !== 'pending');
    return { kind, content: JSON.stringify({ ...rest, blocks }) };
  }
  if (kind === 'board') {
    const board = parseBoard(content);
    if (!board) return null;
    const { comments: _comments, coming: _coming, ...rest } = board;
    return { kind, content: JSON.stringify(rest) };
  }
  if (kind !== 'sheet') return null;
  const book = parseBook(content);
  if (!book) return null;
  const { comments: _comments, planning: _planning, ...rest } = book;
  const tabs = rest.tabs.map(({ plan: _plan, ...tab }) => tab);
  return { kind, content: bookText({ ...rest, tabs }) };
}
