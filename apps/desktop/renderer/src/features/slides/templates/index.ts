// Ready-made decks to start from. A template is content in the shared layouts plus a style: the
// agent gets its page order as an outline, and the previews are drawn by the same code as a deck.

import { layoutSlidePage, type SlideContent, type SlideDeck } from '@kodax-space/space-ipc-schema';
import { en } from './en.js';
import { zh } from './zh.js';

export const SLIDE_TEMPLATES = [
  { id: 'business-review', style: 'silk' },
  { id: 'product-launch', style: 'studio' },
  { id: 'strategy', style: 'ridge' },
  { id: 'portfolio', style: 'gallery' },
  { id: 'brand-guide', style: 'vermilion' },
  { id: 'event-plan', style: 'noir' },
  { id: 'year-review', style: 'dune' },
  { id: 'training', style: 'mist' },
] as const;
export type SlideTemplateId = (typeof SLIDE_TEMPLATES)[number]['id'];

export interface SlideTemplateText {
  readonly name: string;
  readonly about: string;
  /** Whose deck it is, at the foot of its pages. */
  readonly brand?: string;
  readonly pages: readonly SlideContent[];
}
export type SlideTemplateTexts = Readonly<Record<SlideTemplateId, SlideTemplateText>>;

export function slideTemplateText(id: SlideTemplateId, locale: string): SlideTemplateText {
  return (locale.startsWith('zh') ? zh : en)[id];
}

const decks = new Map<string, SlideDeck>();

/** The template as a real deck, in its own style. Laid out once per language. */
export function slideTemplateDeck(id: SlideTemplateId, locale: string): SlideDeck {
  const key = `${id}:${locale.startsWith('zh') ? 'zh' : 'en'}`;
  const known = decks.get(key);
  if (known) return known;
  const { name, brand, pages } = slideTemplateText(id, locale);
  const { style } = SLIDE_TEMPLATES.find((template) => template.id === id)!;
  const deck: SlideDeck = {
    version: 1,
    title: name,
    style,
    ...(brand ? { brand } : {}),
    pages: pages.map((content, index) => layoutSlidePage(`p${index + 1}`, content, style)),
  };
  decks.set(key, deck);
  return deck;
}
