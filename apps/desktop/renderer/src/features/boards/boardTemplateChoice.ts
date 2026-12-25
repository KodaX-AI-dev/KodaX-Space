// The template picked for the next whiteboard. It travels beside the user's words: its parts and
// its look are for the agent, and the transcript shows only its name.

import { create } from 'zustand';
import type { BoardStyleId } from '@kodax-space/space-ipc-schema';
import { ownBoardPrompt, type OwnBoardChoice } from '../templates/ownTemplatePrompt.js';
import type { BoardTemplateId, BoardTemplateText } from './templates/index.js';

export interface SharedBoardTemplate {
  readonly id: BoardTemplateId;
  /** The template's own look, or another one the user preferred. */
  readonly style: BoardStyleId;
  /** Comes along, so that nothing here has to load the templates for it. */
  readonly text: BoardTemplateText;
}
/** One that comes with Space, or one of the user's own. */
export type BoardTemplateChoice = SharedBoardTemplate | OwnBoardChoice;
export const boardChoiceName = (choice: BoardTemplateChoice): string =>
  'own' in choice ? choice.name : choice.text.name;

export const useBoardTemplate = create<{
  readonly chosen: BoardTemplateChoice | null;
  readonly choose: (chosen: BoardTemplateChoice | null) => void;
}>()((set) => ({ chosen: null, choose: (chosen) => set({ chosen }) }));

const MEANS: readonly (readonly [BoardTemplateId, RegExp])[] = [
  ['lanes', /泳道|跨部门|协作流程|各部门|swim ?lanes?|across teams/i],
  ['org', /组织架构|架构图|汇报关系|上下级|org(?:ani[sz]ation)? ?chart/i],
  ['mindmap', /思维导图|脑图|导图|mind ?map/i],
  ['matrix', /四象限|象限|优先级|重要.{0,3}紧急|SWOT|matrix|prioriti/i],
  ['retro', /复盘|回顾|retro/i],
  ['roadmap', /路线图|时间线|时间轴|里程碑|排期|计划|roadmap|timeline|milestone/i],
  ['ideas', /头脑风暴|点子|想法|创意|brainstorm|ideas/i],
  ['flow', /流程|步骤|审批|process|flow/i],
];
/** The template the words come closest to; it is shown first, and any other is a press away. */
export const likelyBoard = (request: string): BoardTemplateId | undefined =>
  MEANS.find(([, words]) => words.test(request))?.[0];

/** What a part is made of, without its sample words. */
function partOf(part: BoardTemplateText['parts'][number]): string {
  switch (part.kind) {
    case 'flow': {
      const lanes = [...new Set(part.steps.flatMap((step) => step.lane ?? []))];
      const who = lanes.length > 0 ? ', each step in the lane of who does it' : '';
      return `flow, direction ${part.direction ?? 'right'}, with decisions${who}`;
    }
    case 'columns':
      return `columns: ${part.columns.map(({ name }) => name).join(' | ')}`;
    case 'matrix':
      return `matrix: across ${part.across.name}, up ${part.up.name}, quarters ${part.quarters.join(' | ')}`;
    case 'grid':
      return `grid: columns ${part.columns.join(' | ')}; rows ${part.rows.map(({ name }) => name).join(' | ')}`;
    case 'table':
      return `table: ${part.rows[0]!.join(' | ')}`;
    default:
      return part.kind;
  }
}

export function boardTemplatePrompt(choice: BoardTemplateChoice): string {
  if ('own' in choice) return ownBoardPrompt(choice);
  const { style, text } = choice;
  const { name, about, parts } = text;
  return [
    '<board_template>',
    `name=${name}`,
    `The user picked this template: ${about}. Make the whiteboard with create_board, style "${style}", with these parts in this order, one part per call. Add, drop or change a part only when their request calls for it.`,
    ...parts.map((part) => `- ${part.title}: ${partOf(part)}`),
    'The names are samples that show what each part is for. Fill it with what the user gave you; never carry over a name, a date or a number from a sample.',
    '</board_template>',
  ].join('\n');
}

const TEMPLATE_BLOCK = /\n\n<board_template>\nname=([^\n]+)\n[\s\S]*?\n<\/board_template>/;

/** Separates what the user typed from the template that was sent along with it. */
export function splitBoardTemplate(text: string): {
  readonly text: string;
  readonly template?: string;
} {
  const match = TEMPLATE_BLOCK.exec(text);
  return match ? { text: text.replace(match[0], ''), template: match[1]! } : { text };
}
