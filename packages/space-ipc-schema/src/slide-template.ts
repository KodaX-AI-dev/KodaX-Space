// Pages from a template of the user's own: what the agent is told about them, and the page that
// comes of it when it says what goes where. Everything it does not touch stays as it was drawn.

import type { AnySlideContent, OwnSlideContent } from './slide-content.js';
import { fitTextSize, layoutSlidePage, LIST_INDENT } from './slide-layout.js';
import { SlideChangeError, type SlideDeck, type SlideElement, type SlidePage } from './slides.js';

type TextElement = Extract<SlideElement, { type: 'text' }>;
type Put = NonNullable<OwnSlideContent['put']>[number];

/** What is drawn on every page of a kind, such as a logo or a line at the foot, is not written to. */
const isFixed = (element: SlideElement): boolean => element.locked === true;
const LINE = 1.3;
/** Pictures no larger than this are icons and ornaments. */
const ORNAMENT = 150;
/** What the agent is told about, and says something in the place of. */
const isPart = (element: SlideElement): boolean =>
  element.type === 'image'
    ? element.w > ORNAMENT && element.h > ORNAMENT
    : ['text', 'table', 'chart'].includes(element.type);

/** Other words in the place of those of the template, a little smaller when they need the room. */
function reworded(element: TextElement, text: string): TextElement {
  const { marks: _marks, ...rest } = element;
  const width = element.list ? element.w - element.size * LIST_INDENT : element.w;
  const least = Math.max(10, Math.round(element.size * 0.6));
  // Boxes are often drawn around a single line, which more words may well grow out of.
  const height = Math.max(element.h, element.size * LINE);
  return { ...rest, text, size: fitTextSize(text, element.size, least, width, height) };
}

/** A chart, a table or a picture as large as the part whose place it takes. */
function putIn(element: SlideElement, wanted: Put): SlideElement {
  const { id, x, y, w, h } = element;
  const box = { id, x, y, w, h };
  const { chart, categories, series, mark, rows, image } = wanted;
  if (image)
    return {
      ...{ type: 'image', ...box, asset: image, fit: 'cover' },
      ...(element.type === 'image' && element.shape ? { shape: element.shape } : {}),
    };
  if (rows) {
    if (element.type !== 'table') return { type: 'table', ...box, rows, size: 18 };
    // The looks of a table are those of its columns and its header, as far as there are as many.
    const isAlike = element.rows[0]!.length === rows[0]!.length;
    const { heights: _heights, cells, widths, ...rest } = element;
    // Which cells of the header were one says nothing about the new words.
    const kept = (cells ?? []).flatMap(({ colSpan: _across, rowSpan: _down, ...cell }) =>
      cell.row === 0 ? [cell] : [],
    );
    return { ...rest, rows, ...(isAlike ? { widths, cells: kept } : {}) };
  }
  if (chart && categories && series)
    return { type: 'chart', ...box, chart, categories, series, ...(mark ? { mark } : {}) };
  throw new SlideChangeError(
    `put in "${wanted.in}" needs chart with categories and series, or rows, or image`,
  );
}

type Box = Pick<SlideElement, 'x' | 'y' | 'w' | 'h'>;
const PAGE = 1280 * 720;
/** Room between two boxes; none where they meet. */
const between = (a: Box, b: Box): number =>
  Math.hypot(
    Math.max(0, a.x - b.x - b.w, b.x - a.x - a.w),
    Math.max(0, a.y - b.y - b.h, b.y - a.y - a.h),
  );
const isOn = (a: Box, b: Box): boolean => {
  const [x, y] = [b.x + b.w / 2, b.y + b.h / 2];
  return x >= a.x && x <= a.x + a.w && y >= a.y && y <= a.y + a.h;
};

/**
 * The words, tables and charts a drawing goes with, such as a circle with its number or the line
 * over a card: when they go it has nothing to say either. None for what belongs to the page.
 */
function partsOf(drawing: SlideElement, all: readonly SlideElement[]): readonly SlideElement[] {
  if (isFixed(drawing) || isPart(drawing)) return [];
  const parts = all.filter((one) => !isFixed(one) && isPart(one));
  const grouped = parts.filter((one) => one.group !== undefined && one.group === drawing.group);
  if (grouped.length > 0) return grouped;
  // As large as this it is the ground the page is built on.
  if (drawing.w * drawing.h > PAGE * 0.2) return [];
  const on = parts.filter((one) => isOn(drawing, one));
  if (on.length > 0) return on;
  const near = Math.min(...parts.map((one) => between(drawing, one)));
  const beside = parts.filter((one) => between(drawing, one) <= near + 2);
  const [w, h] = [Math.max(...beside.map((one) => one.w)), Math.max(...beside.map((one) => one.h))];
  return near <= 40 && drawing.w <= w * 1.25 + 20 && drawing.h <= h * 1.25 + 20 ? beside : [];
}

function filledPage(id: string, content: OwnSlideContent): SlidePage {
  const { page, from, title, notes, put = [], drop = [] } = content;
  if (!page) throw new SlideChangeError(`there is no page "${from}" in the template`);
  const texts: Readonly<Record<string, string>> = { title, ...content.texts };
  const ids = new Set(page.elements.map((element) => element.id));
  const unknown = [...Object.keys(content.texts ?? {}), ...put.map((one) => one.in), ...drop].find(
    (part) => !ids.has(part),
  );
  if (unknown !== undefined)
    throw new SlideChangeError(
      `"${unknown}" is not on page "${from}" of the template (parts: ${[...ids].join(', ')})`,
    );
  /** What a part becomes; null when it goes. */
  const next = (element: SlideElement): SlideElement | null => {
    if (drop.includes(element.id)) return null;
    const wanted = put.find((one) => one.in === element.id);
    if (wanted) return putIn(element, wanted);
    if (isFixed(element)) return element;
    // Samples nobody has written over would pass for what the page says.
    if (element.type === 'table' || element.type === 'chart') return null;
    if (element.type !== 'text') return element;
    const text = texts[element.id];
    return text === undefined || text.trim() === '' ? null : reworded(element, text);
  };
  const made = page.elements.map((element) => ({ element, next: next(element) }));
  const isGone = (parts: readonly SlideElement[]): boolean =>
    parts.length > 0 &&
    parts.every((part) => made.find(({ element }) => element === part)!.next === null);
  const { comments: _comments, notes: _notes, skip: _skip, ...rest } = page;
  return {
    ...rest,
    id,
    elements: made.flatMap(({ element, next: one }) =>
      one === null || (one === element && isGone(partsOf(element, page.elements))) ? [] : [one],
    ),
    ...(notes ? { notes } : {}),
  };
}

/** The page some content comes to: put together here, or taken from a template. */
export const slidePageOf = (id: string, content: AnySlideContent, styleId: string): SlidePage =>
  content.layout === 'own' ? filledPage(id, content) : layoutSlidePage(id, content, styleId);

/** The same content with the page of the template it names. */
export const withTemplatePage = <T extends AnySlideContent>(content: T, template: SlideDeck): T =>
  content.layout === 'own'
    ? { ...content, page: template.pages.find((page) => page.id === content.from) }
    : content;

const cut = (text: string, most: number): string =>
  text.length > most ? `${text.slice(0, most)}…` : text;
/** About how many characters have room in a part at the size it has. */
const roomIn = ({ w, h, size, text }: TextElement): number =>
  Math.max(text.length, Math.floor(w / size) * Math.max(1, Math.floor(h / (size * LINE))));

function describePart(element: SlideElement): string {
  const { id, type } = element;
  if (type === 'text') return `${id} ${JSON.stringify(cut(element.text, 24))} ≤${roomIn(element)}`;
  if (type === 'table') return `${id} table ${element.rows[0]!.length}x${element.rows.length}`;
  if (type === 'chart') return `${id} ${element.chart} chart`;
  if (type === 'image')
    return `${id} picture ${Math.round(element.w)}x${Math.round(element.h)} (stays unless dropped)`;
  return '';
}
/** The pages of a template with their parts, for the agent to choose from and write into. */
export function templatePages(deck: SlideDeck): readonly string[] {
  return deck.pages.map((page, at) => {
    const parts = page.elements.filter((element) => !isFixed(element) && isPart(element));
    return `${page.id} (page ${at + 1}): ${parts.map(describePart).join(' | ')}`;
  });
}
