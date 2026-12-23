// The request being written on the home page: what it is for, and what the agent is told about that.

import { create } from 'zustand';
import type { SlideTemplateChoice } from '../slides/slideTemplateChoice.js';
import type { PartnerOfficeTaskId, PartnerTaskId } from './partnerOfficeTasks.js';

/** A deck that was just asked for and has no page yet. */
export interface DeckStart {
  readonly sessionId: string;
  readonly request: string;
  readonly template: SlideTemplateChoice | null;
}

export const usePartnerRequest = create<{
  /** What the user chose to have done; it belongs to the request being written. */
  readonly task: PartnerTaskId | null;
  /** Waits for the panel beside the conversation to take it up. */
  readonly deckStart: DeckStart | null;
}>(() => ({ task: null, deckStart: null }));

const RESULTS: Readonly<Record<PartnerOfficeTaskId, string>> = {
  slides: 'a slide deck',
  document: 'an editable Word document',
  spreadsheet: 'an Excel workbook that calculates with formulas and lists missing or unusual data',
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
