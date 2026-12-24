// The template picked for the next deck. It travels beside the user's words, like a selection does:
// its page order and style are for the agent, and the transcript shows only its name.

import { create } from 'zustand';
import type { SlideContent } from '@kodax-space/space-ipc-schema';
import { ownDeckPrompt, type OwnDeckChoice } from '../templates/ownTemplatePrompt.js';
import { slideTemplateText, type SlideTemplateId } from './templates/index.js';

export interface SharedSlideTemplate {
  readonly id: SlideTemplateId;
  /** The template's own style, or another one the user preferred. */
  readonly style: string;
}
/** One that comes with Space, or one of the user's own. */
export type SlideTemplateChoice = SharedSlideTemplate | OwnDeckChoice;
export const slideChoiceName = (choice: SlideTemplateChoice, locale: string): string =>
  'own' in choice ? choice.name : slideTemplateText(choice.id, locale).name;

export const useSlideTemplate = create<{
  readonly chosen: SlideTemplateChoice | null;
  readonly choose: (chosen: SlideTemplateChoice | null) => void;
}>()((set) => ({ chosen: null, choose: (chosen) => set({ chosen }) }));

/** What a page of the template has besides its title, so the deck made from it is as full. */
function partsOf(page: SlideContent): string {
  const { layout, title: _title, notes: _notes, ...parts } = page;
  const kind = page.layout === 'chart' ? `${layout} "${page.chart}"` : layout;
  const [item] = 'items' in page && Array.isArray(page.items) ? page.items : [];
  const names = Object.keys(parts).filter((name) => name !== 'chart');
  const inside = typeof item === 'object' ? ` {${Object.keys(item).join(', ')}}` : '';
  return `${kind} (${names.map((name) => (name === 'items' ? name + inside : name)).join(', ')})`;
}

export function slideTemplatePrompt(choice: SlideTemplateChoice, locale: string): string {
  if ('own' in choice) return ownDeckPrompt(choice);
  const { id, style } = choice;
  const { name, pages } = slideTemplateText(id, locale);
  return [
    '<slide_template>',
    `name=${name}`,
    `The user picked this template. Make the deck with create_slides, style "${style}", following its pages in this order. Add, merge or drop a page only when their request or material calls for it.`,
    ...pages.map((page, at) => `${at + 1}. ${partsOf(page)}: ${JSON.stringify(page.title)}`),
    'The titles are samples that show what each page is for. Write everything from what the user gave you; never carry over a name or a number from a sample.',
    '</slide_template>',
  ].join('\n');
}

const TEMPLATE_BLOCK = /\n\n<slide_template>\nname=([^\n]+)\n[\s\S]*?\n<\/slide_template>/;

/** Separates what the user typed from the template that was sent along with it. */
export function splitSlideTemplate(text: string): {
  readonly text: string;
  readonly template?: string;
} {
  const match = TEMPLATE_BLOCK.exec(text);
  return match ? { text: text.replace(match[0], ''), template: match[1]! } : { text };
}
