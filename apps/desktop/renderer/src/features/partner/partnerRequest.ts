// The request being written on the home page: what it is for, and what the agent is told about that.

import { create } from 'zustand';
import type { BoardTemplateChoice } from '../boards/boardTemplateChoice.js';
import type { DocTemplateChoice } from '../docs/docTemplateChoice.js';
import type { SheetTemplateChoice } from '../sheets/sheetTemplateChoice.js';
import type { SlideTemplateChoice } from '../slides/slideTemplateChoice.js';
import type { PartnerOfficeTaskId, PartnerTaskId } from './partnerOfficeTasks.js';

/** A deck, a document, a workbook or a whiteboard that was just asked for and has nothing in it yet. */
export type WorkStart =
  | { readonly work: 'slides'; readonly template: SlideTemplateChoice | null }
  | { readonly work: 'document'; readonly template: DocTemplateChoice | null }
  | { readonly work: 'spreadsheet'; readonly template: SheetTemplateChoice | null }
  | { readonly work: 'whiteboard'; readonly template: BoardTemplateChoice | null };
export type DeckStart = WorkStart & { readonly sessionId: string; readonly request: string };

export const usePartnerRequest = create<{
  /** What the user chose to have done; it belongs to the request being written. */
  readonly task: PartnerTaskId | null;
  /** Waits for the panel beside the conversation to take it up. */
  readonly deckStart: DeckStart | null;
}>(() => ({ task: null, deckStart: null }));

const RESULTS: Readonly<Record<PartnerOfficeTaskId, string>> = {
  slides: 'a slide deck',
  document:
    'a document they read and edit as it is written, made with create_doc, and can save as Word',
  spreadsheet:
    'a workbook they see filling in and edit like Excel, made with create_sheet, that calculates with formulas and can be saved as Excel; an Excel or CSV file they added is what it starts from',
  whiteboard:
    'a whiteboard they see being drawn and move things on, made with create_board, one part per call: a flow, a mind map, a timeline, columns of notes, whatever shows it best',
  review:
    'an answer from their materials that names, for each conclusion, the file and the place in it',
};

/** The words alone may not say what they are for. It goes beside them, never into them. */
export function partnerTaskPrompt(task: PartnerTaskId | null): string | null {
  const result = task && (RESULTS as Readonly<Record<string, string>>)[task];
  return result
    ? `<requested_work>\nThe user chose what to make of this request: ${result}. Work from what they gave you and mark anything it does not support.\n</requested_work>`
    : null;
}

const TASK_BLOCK = /\n\n<requested_work>\n[^<]*\n<\/requested_work>/;

/** What the user typed, without what was sent along with it. */
export const withoutTaskPrompt = (text: string): string => text.replace(TASK_BLOCK, '');
