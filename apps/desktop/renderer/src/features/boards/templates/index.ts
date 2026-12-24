// Whole boards to start from. Each is said the way the agent says a board: which parts there are
// and what is in them; where everything goes is worked out in one place for all of them.

import {
  boardOfParts,
  boardPartSchema,
  type Board,
  type BoardPartInput,
  type BoardStyleId,
} from '@kodax-space/space-ipc-schema';
import { EN } from './en.js';
import { ZH } from './zh.js';

export const BOARD_TEMPLATES = [
  { id: 'flow', style: 'clear' },
  { id: 'lanes', style: 'calm' },
  { id: 'mindmap', style: 'clear' },
  { id: 'ideas', style: 'vivid' },
  { id: 'retro', style: 'vivid' },
  { id: 'roadmap', style: 'calm' },
  { id: 'matrix', style: 'clear' },
  { id: 'org', style: 'calm' },
] as const satisfies readonly { readonly id: string; readonly style: BoardStyleId }[];
export type BoardTemplateId = (typeof BOARD_TEMPLATES)[number]['id'];

export interface BoardTemplateText {
  readonly name: string;
  readonly about: string;
  readonly title: string;
  readonly subtitle: string;
  readonly parts: readonly (BoardPartInput & { readonly title: string })[];
}
export const boardTemplateText = (id: BoardTemplateId, locale: string): BoardTemplateText =>
  (locale.startsWith('zh') ? ZH : EN)[id];

const made = new Map<string, Board>();
/** The template as a board. */
export function boardOfTemplate(id: BoardTemplateId, style: BoardStyleId, locale: string): Board {
  const key = `${id} ${style} ${locale.slice(0, 2)}`;
  const known = made.get(key);
  if (known) return known;
  const { title, subtitle, parts } = boardTemplateText(id, locale);
  const board = boardOfParts({
    ...{ title, subtitle, style },
    parts: parts.map((part) => boardPartSchema.parse(part)),
  });
  made.set(key, board);
  return board;
}
