// The template picked for the next workbook. It travels beside the user's words: its tables and its
// look are for the agent, and the transcript shows only its name.

import { create } from 'zustand';
import type { SheetStyleId } from '@kodax-space/space-ipc-schema';
import { ownBookPrompt, type OwnBookChoice } from '../templates/ownTemplatePrompt.js';
import type { SheetTemplateId, SheetTemplateText } from './templates/index.js';

export interface SharedSheetTemplate {
  readonly id: SheetTemplateId;
  /** The template's own look, or another one the user preferred. */
  readonly style: SheetStyleId;
  /** Comes along, so that nothing here has to load the templates for it. */
  readonly text: SheetTemplateText;
}
/** One that comes with Space, or one of the user's own. */
export type SheetTemplateChoice = SharedSheetTemplate | OwnBookChoice;
export const sheetChoiceName = (choice: SheetTemplateChoice): string =>
  'own' in choice ? choice.name : choice.text.name;

export const useSheetTemplate = create<{
  readonly chosen: SheetTemplateChoice | null;
  readonly choose: (chosen: SheetTemplateChoice | null) => void;
}>()((set) => ({ chosen: null, choose: (chosen) => set({ chosen }) }));

const MEANS: readonly (readonly [SheetTemplateId, RegExp])[] = [
  ['expense', /报销|expense/i],
  ['roster', /排班|值班|考勤|rota|roster|shift/i],
  ['stock', /库存|进销存|盘点|出入库|stock|inventory/i],
  ['sales', /销售|客户|跟进|线索|商机|sales|pipeline|customer/i],
  ['project', /排期|进度|项目|任务|甘特|project|schedule|task/i],
  ['monthly', /经营|月度|营收|收入|利润|业绩|revenue|monthly/i],
  ['budget', /预算|费用|成本|花费|budget|cost/i],
  ['event', /活动|筹备|清单|待办|event|checklist/i],
];
/** The template the words come closest to; it is shown first, and any other is a press away. */
export const likelyTemplate = (request: string): SheetTemplateId | undefined =>
  MEANS.find(([, words]) => words.test(request))?.[0];

interface Column {
  readonly name: string;
  readonly format?: string;
  readonly options?: readonly (string | { readonly text: string })[];
  readonly check?: boolean;
}
/** The columns of a table, each with what makes it more than words. */
function columnsOf(change: Readonly<Record<string, unknown>>): string {
  const [row = []] = change.rows as readonly (readonly unknown[])[];
  return (change.columns as readonly Column[])
    .map(({ name, format, options, check }, at) => {
      const formula = typeof row[at] === 'string' && row[at].startsWith('=') ? row[at] : null;
      const about = [
        format ? `format ${format}` : '',
        options
          ? `one of ${options.map((option) => (typeof option === 'string' ? option : option.text)).join('/')}`
          : '',
        check ? 'ticked or not' : '',
        formula ? `formula such as ${formula}` : '',
      ].filter(Boolean);
      return about.length > 0 ? `${name} (${about.join(', ')})` : name;
    })
    .join(' | ');
}

export function sheetTemplatePrompt(choice: SheetTemplateChoice): string {
  if ('own' in choice) return ownBookPrompt(choice);
  const { style, text } = choice;
  const { name, about, tabs } = text;
  const lines = tabs.flatMap(({ name: tab, changes }) => {
    const table = changes.find((change) => change.op === 'table');
    const charts = changes.flatMap((change) =>
      change.op === 'chart' ? [(change.chart as { title?: string }).title ?? 'a chart'] : [],
    );
    const rules = changes.filter((change) => change.op === 'rule').length;
    return [
      `- ${tab}: ${table ? columnsOf(table) : 'a form'}${table?.total ? '; a row of totals' : ''}${charts.length > 0 ? `; chart: ${charts.join(', ')}` : ''}${rules > 0 ? '; a rule that marks what needs attention' : ''}`,
    ];
  });
  return [
    '<sheet_template>',
    `name=${name}`,
    `The user picked this template: ${about}. Make the workbook with create_sheet, style "${style}", with these tables. Add, rename or drop a column or a table only when their request or material calls for it.`,
    ...lines,
    'The names are samples that show what each part is for. Fill it with what the user gave you; never carry over a name or a number from a sample.',
    '</sheet_template>',
  ].join('\n');
}

const TEMPLATE_BLOCK = /\n\n<sheet_template>\nname=([^\n]+)\n[\s\S]*?\n<\/sheet_template>/;

/** Separates what the user typed from the template that was sent along with it. */
export function splitSheetTemplate(text: string): {
  readonly text: string;
  readonly template?: string;
} {
  const match = TEMPLATE_BLOCK.exec(text);
  return match ? { text: text.replace(match[0], ''), template: match[1]! } : { text };
}
