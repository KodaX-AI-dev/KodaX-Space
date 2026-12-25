// The template picked for the next document. It travels beside the user's words: its parts and its
// look are for the agent, and the transcript shows only its name.

import { create } from 'zustand';
import type { DocStyleId } from '@kodax-space/space-ipc-schema';
import { ownDocPrompt, type OwnDocChoice } from '../templates/ownTemplatePrompt.js';
import type { DocTemplateId, DocTemplateText } from './templates/index.js';

export interface SharedDocTemplate {
  readonly id: DocTemplateId;
  /** The template's own look, or another one the user preferred. */
  readonly style: DocStyleId;
  /** Comes along, so that nothing here has to load the templates for it. */
  readonly text: DocTemplateText;
}
/** One that comes with Space, or one of the user's own. */
export type DocTemplateChoice = SharedDocTemplate | OwnDocChoice;
export const docChoiceName = (choice: DocTemplateChoice): string =>
  'own' in choice ? choice.name : choice.text.name;

export const useDocTemplate = create<{
  readonly chosen: DocTemplateChoice | null;
  readonly choose: (chosen: DocTemplateChoice | null) => void;
}>()((set) => ({ chosen: null, choose: (chosen) => set({ chosen }) }));

/** The headings with what stands below each, so that the document made from it is as full. */
function partsOf(markdown: string): string[] {
  const kinds = [
    [/^\|/m, 'a table'],
    [/^```chart/m, 'a chart'],
    [/^- \[/m, 'a checklist'],
    [/^\d+\. /m, 'numbered points'],
    [/^- (?!\[)/m, 'points'],
    [/^> \[!/m, 'a note'],
    [/^> (?!\[!)/m, 'a quote'],
  ] as const;
  return markdown
    .split(/^(?=#{2,3} )/m)
    .slice(1)
    .map((part) => {
      const [heading = '', ...rest] = part.split('\n');
      const body = rest.join('\n');
      const found = kinds.flatMap(([sign, name]) => (sign.test(body) ? [name] : []));
      return `${heading}${found.length > 0 ? ` (${found.join(', ')})` : ''}`;
    });
}

export function docTemplatePrompt(choice: DocTemplateChoice): string {
  if ('own' in choice) return ownDocPrompt(choice);
  const { style, text } = choice;
  const { name, about, markdown } = text;
  return [
    '<doc_template>',
    `name=${name}`,
    `The user picked this template: ${about}. Make the document with create_doc, style "${style}", with these parts in this order. Add, merge or drop one only when their request or material calls for it.`,
    ...partsOf(markdown),
    'The headings are samples that show what each part is for. Write everything from what the user gave you; never carry over a name or a number from a sample.',
    '</doc_template>',
  ].join('\n');
}

const TEMPLATE_BLOCK = /\n\n<doc_template>\nname=([^\n]+)\n[\s\S]*?\n<\/doc_template>/;

/** Separates what the user typed from the template that was sent along with it. */
export function splitDocTemplate(text: string): {
  readonly text: string;
  readonly template?: string;
} {
  const match = TEMPLATE_BLOCK.exec(text);
  return match ? { text: text.replace(match[0], ''), template: match[1]! } : { text };
}
