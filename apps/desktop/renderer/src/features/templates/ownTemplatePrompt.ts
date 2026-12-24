// What the agent is told when the user has picked a template of their own: which one it is, what is
// in it, and that it is to be filled in and not made anew.

import {
  blockWords,
  itemsIn,
  tableOf,
  templatePages,
  type Board,
  type Doc,
  type SheetBook,
  type SlideDeck,
} from '@kodax-space/space-ipc-schema';
import type { OwnTemplate } from './ownTemplates.js';

export interface OwnChoice<Work> {
  readonly own: string;
  readonly name: string;
  readonly work: Work;
}
export type OwnDeckChoice = OwnChoice<SlideDeck>;
export type OwnDocChoice = OwnChoice<Doc>;
export type OwnBookChoice = OwnChoice<SheetBook>;
export type OwnBoardChoice = OwnChoice<Board>;

const nameFor = (name: string): string => name.replace(/[\n<>]/g, ' ').trim();

export const deckChoice = ({ template, work }: OwnTemplate): OwnDeckChoice | null =>
  work?.kind === 'slides'
    ? { own: template.id, name: nameFor(template.name), work: work.deck }
    : null;
export const docChoice = ({ template, work }: OwnTemplate): OwnDocChoice | null =>
  work?.kind === 'doc' ? { own: template.id, name: nameFor(template.name), work: work.doc } : null;
export const bookChoice = ({ template, work }: OwnTemplate): OwnBookChoice | null =>
  work?.kind === 'sheet'
    ? { own: template.id, name: nameFor(template.name), work: work.book }
    : null;

export const boardChoice = ({ template, work }: OwnTemplate): OwnBoardChoice | null =>
  work?.kind === 'board'
    ? { own: template.id, name: nameFor(template.name), work: work.board }
    : null;

export const ownDeckPrompt = ({ own, name, work }: OwnDeckChoice): string =>
  [
    '<slide_template>',
    `name=${name}`,
    `The user picked a template of their own. Make the deck with create_slides and template "${own}", without a style. Work in the usual order: ask, outline, then page by page.`,
    'Every page is one of the pages below with other words in it: {layout:"own", from:"t3", title, texts:{"e4":"…"}, put:[{in:"e7", chart, categories, series} | {in:"e7", rows} | {in:"e7", image}], drop:["e9"]}. title goes into the part called title. Words, tables and charts you leave out are taken away, so name every part the page needs. Pictures stay: drop a portrait, a logo or a photo that belongs to the sample, or put one of the user’s in its place. Keep to about the length of the sample; ≤ says how many characters there is room for. put sets a chart, a table or a picture in the place of a part, such as the body of a page.',
    'In the outline, layout is the id of the page meant. Take the cover for the cover and the last page for the end, pages with as many items as you have points, and not the same page again and again. Use another layout of create_slides only for what none of these can show.',
    'The words in quotes are samples. Never carry over a name or a number from them.',
    ...templatePages(work),
    '</slide_template>',
  ].join('\n');

export function ownDocPrompt({ own, name, work }: OwnDocChoice): string {
  const headings = work.blocks.flatMap((block) =>
    block.type === 'heading' && block.level > 0
      ? [`${'#'.repeat(block.level + 1)} ${block.runs.map((run) => run.text).join('')}`]
      : [],
  );
  const said = work.blocks.filter((block) => blockWords(block).trim() !== '').length;
  if (said < 3)
    return [
      '<doc_template>',
      `name=${name}`,
      `The user picked a template of their own that has a look but no text. Write the document with create_doc as usual, with an outline where it has three sections or more, and pass template "${own}" in the place of a style.`,
      '</doc_template>',
    ].join('\n');
  return [
    '<doc_template>',
    `name=${name}`,
    `The user picked a template of their own: a document of theirs that is to be filled in, not written anew. Ask first what is still open, as usual. Then call create_doc with only template "${own}" and title; it answers with everything that stands in it, and with how to go on.`,
    ...(headings.length > 0 ? ['Its parts:', ...headings.slice(0, 40)] : []),
    '</doc_template>',
  ].join('\n');
}

export function ownBookPrompt({ own, name, work }: OwnBookChoice): string {
  const tabs = work.tabs.map((tab) => {
    const area = tableOf(work, tab)?.area;
    const names = area
      ? (tab.cells[area.r1] ?? []).slice(area.c1, area.c2 + 1).map((cell) => String(cell?.v ?? ''))
      : [];
    return `- ${tab.name}${names.length > 0 ? `: ${names.join(' | ')}` : ''}`;
  });
  return [
    '<sheet_template>',
    `name=${name}`,
    `The user picked a template of their own: a workbook of theirs that is to be filled in, not made anew. Ask first what is still open, as usual. Then call create_sheet with only title and template "${own}"; it answers with everything that stands in it, and with how to go on.`,
    ...['Its tables:', ...tabs],
    '</sheet_template>',
  ].join('\n');
}

export function ownBoardPrompt({ own, name, work }: OwnBoardChoice): string {
  const areas = work.items.flatMap((item) =>
    item.type === 'section' && item.text
      ? [`- ${item.text}: ${itemsIn(work.items, item).length} things`]
      : [],
  );
  return [
    '<board_template>',
    `name=${name}`,
    `The user picked a template of their own: a whiteboard of theirs that is to be filled in, not made anew. Ask first what is still open, as usual. Then call create_board with only title and template "${own}"; it answers with everything that is on it, and with how to go on.`,
    ...(areas.length > 0 ? ['Its areas:', ...areas.slice(0, 40)] : []),
    '</board_template>',
  ].join('\n');
}
