// What the request being typed is about, so that the sample on the home page can carry its name.
// It only labels a preview: when nothing usable is found the sample keeps its own title.

import { create } from 'zustand';
import type { BoardTemplateId } from '../boards/templates/index.js';
import type { DocTemplateId } from '../docs/templates/index.js';
import type { SheetTemplateId } from '../sheets/templates/index.js';
import type { SlideTemplateId } from '../slides/templates/index.js';
import type { PartnerOfficeTaskId, PartnerTaskId } from './partnerOfficeTasks.js';
import { usePartnerRequest } from './partnerRequest.js';

/** The request shown above the empty line. Enter sends it; typing makes it go away. */
export type HomeExample = { readonly text: string } & (
  | { readonly kind: 'review' | null }
  // With the template it was written for.
  | { readonly kind: 'slides'; readonly id: SlideTemplateId }
  | { readonly kind: 'document'; readonly id: DocTemplateId }
  | { readonly kind: 'spreadsheet'; readonly id: SheetTemplateId }
  | { readonly kind: 'whiteboard'; readonly id: BoardTemplateId }
);

/** What the stage follows. Kept apart: neither typing nor pointing may redraw the whole page. */
export const useHomeStage = create<{
  /** The composer's text. */
  readonly draft: string;
  /** Files or pictures wait in the composer; an example has nothing to do with them. */
  readonly attached: boolean;
  /** The names of the files among them. */
  readonly files: readonly string[];
  /** The kind of work under the pointer, which is shown for as long as it is there. */
  readonly pointed: PartnerOfficeTaskId | null;
  readonly example: HomeExample | null;
}>(() => ({ draft: '', attached: false, files: [], pointed: null, example: null }));
export const showHomeDraft = (
  draft: string,
  attached: boolean,
  files: readonly string[] = [],
): void => useHomeStage.setState({ draft, attached, files });
export const pointHomeKind = (pointed: PartnerOfficeTaskId | null): void =>
  useHomeStage.setState({ pointed });

const DRAWN =
  '(?:白板|流程图|泳道图|思维导图|脑图|组织架构图|架构图|关系图|路线图|时间线|时间轴|四象限|鱼骨图|头脑风暴)';
const NOUNS = `(?:PPT|演示文稿|演示|幻灯片|报告|方案|文档|通知|表格|汇报|总结|纪要|介绍|${DRAWN})`;
const ABOUT = new RegExp(`关于(.+?)的?(?:\\s*${NOUNS})?(?=[，。,.；;：:\\n]|$)`, 'i');
const LEAD =
  /^(?:请|麻烦|帮我|帮忙|给我|替我|我要|我想|我需要|需要|想)*(?:根据.{0,12}?[，,])?(?:做|写|画(?=[一个张下出])|整理|准备|起草|生成|制作|弄|出|(?:排|列|建|统计|汇总)(?=[一个张份]))?(?:一下|一份|一个|一篇|一套|一张|份|个|篇|张)?/;
const TAIL = new RegExp(`(?:的)?\\s*${NOUNS}$`, 'i');
const MAX_LENGTH = 22;

/** `whole` keeps the word for the format: a document is called a report, a deck is not called a PPT. */
export function draftTopic(draft: string, whole = false): string | null {
  const text = draft.trim();
  if (text === '' || text.startsWith('/')) return null;
  const english = /\babout (.+?)(?= for |[,.;:\n]|$)/i.exec(text)?.[1];
  const chinese = ABOUT.exec(text)?.[1];
  const plain = text
    .replace(LEAD, '')
    .split(/[，。,.；;：:！!？?\n]/)[0]!
    .trim();
  // "季度汇报" is itself a name; only a longer phrase loses the word for its format.
  const named = plain.length > 6 && !whole ? plain.replace(TAIL, '').trim() : plain;
  const topic = (chinese ?? english ?? named).trim();
  // A bracket is a blank of the starting text that has not been filled in yet.
  if (topic.length < 2 || /[【】[\]]/.test(topic)) return null;
  return topic.length > MAX_LENGTH ? `${topic.slice(0, MAX_LENGTH)}…` : topic;
}

const MENTIONS: readonly (readonly [PartnerOfficeTaskId, RegExp])[] = [
  ['slides', /PPT|幻灯片|演示|slides|deck|presentation/i],
  [
    'whiteboard',
    new RegExp(
      `${DRAWN}|\\b(?:whiteboard|flow ?chart|mind ?map|org chart|roadmap|brainstorm)`,
      'i',
    ),
  ],
  ['spreadsheet', /表格|Excel|spreadsheet/i],
  ['document', /文档|报告|方案|通知|纪要|总结|邮件|Word|document|report|email|memo/i],
];

/** What the request mentions, so the stage can show it before a kind has been chosen. */
export function draftKind(draft: string): PartnerOfficeTaskId | null {
  return MENTIONS.find(([, words]) => words.test(draft))?.[0] ?? null;
}

/** The kind that is meant: pointed at, chosen, or named in what has been typed. */
export function useAppliedKind(): PartnerTaskId | null {
  const pointed = useHomeStage((state) => state.pointed);
  const named = useHomeStage((state) => draftKind(state.draft));
  const task = usePartnerRequest((state) => state.task);
  return pointed ?? task ?? named;
}

const DECK = '(?:PPT|幻灯片|演示文稿|\\bslides?\\b|\\b(?:slide )?deck\\b|\\bpresentation\\b)';
// "这份 PPT" and "PPT 的第三页" are about a deck there already is.
const NEW_DECK = new RegExp(
  `(?<!(?:这|那|该)(?:个|份|套)?\\s*|\\b(?:this|that) )${DECK}(?!\\s*(?:的|里|中|上|第|模版|模板))`,
  'i',
);
const WORK_ON_ONE =
  /看看|看下|看一|阅读|读一|翻译|修改|改一|改下|检查|提取|润色|美化|压缩|打开|导出|总结一下|\b(?:summari[sz]e|translate|proofread|fix|edit|check)\b/i;

/** Whether the words ask for a new deck, which is when its look is to be chosen. */
export const wantsDeck = (request: string): boolean =>
  NEW_DECK.test(request) && !WORK_ON_ONE.test(request);

// Something to be written, and a word for writing it: "这份合同" alone may be about anything.
const NEW_PAPER =
  /(?:写|起草|拟|做|整理|准备|生成|弄|出)[^，。,.\n]{0,24}(?:文档|报告|汇报|总结|方案|通知|纪要|合同|协议|手册|计划书|Word)|\b(?:write|draft|prepare|make)\b[^.,\n]{0,40}\b(?:document|report|proposal|notice|minutes|contract|agreement|handbook|plan)\b/i;
// "预算表", "一张排班表" and "整理成表格"; "表示" and "代表" have nothing to do with it.
const NEW_SHEET =
  /(?:做|建|制作|整理|准备|生成|弄|出|列|统计|汇总|写|排)[^，。,.\n]{0,24}(?:表格|Excel|台账|报表|(?<![代发])表(?![示达明现面演扬态情]))|\b(?:make|build|create|prepare|set up)\b[^.,\n]{0,40}\b(?:spreadsheet|workbook|tracker|budget|schedule|excel)\b/i;
// It has to be the last thing named: "头脑风暴会议纪要" and "带时间线的计划表" are something else.
const NEW_BOARD = new RegExp(
  `(?:画|做|整理|梳理|排|搭|建|制作|生成|准备|来|弄|出|开)[^，。,.\\n]{0,30}${DRAWN}(?=\\s*(?:$|[，。；：、,.;:!！?？\\n]|吧|给|讲|说|来))|画[^，。,.\\n]{0,24}流程(?=\\s*(?:$|[，。,.\\n]))|\\b(?:draw|make|create|build|prepare|sketch|map out)\\b[^.,\\n]{0,40}\\b(?:whiteboard|flow ?chart|mind ?map|org(?:ani[sz]ation)? chart|roadmap|timeline|brainstorm(?: board)?|swim ?lanes?)(?=\\s*(?:$|[,.;:!?\\n]|\\b(?:for|of|about|on|with|showing)\\b))`,
  'i',
);
/** Whether the words ask for something drawn: a flow, a mind map, a wall of notes. */
export const wantsBoard = (request: string): boolean =>
  NEW_BOARD.test(request) &&
  !WORK_ON_ONE.test(request) &&
  !/PPT|幻灯片|演示|Word|Excel|\b(?:slides?|deck|presentation|document|report|spreadsheet|workbook|budget|tracker|memo|proposal|minutes|notice|email|schedule)\b/i.test(
    request,
  );
/** Whether the words ask for a table of its own. */
export const wantsSheet = (request: string): boolean =>
  NEW_SHEET.test(request) &&
  !WORK_ON_ONE.test(request) &&
  !/PPT|幻灯片|演示|Word|\b(?:slides?|deck|presentation|document|report)\b/i.test(request);
/** Whether the words ask for a new document. A deck has its own word, whatever it is about. */
export const wantsDocument = (request: string): boolean =>
  NEW_PAPER.test(request) &&
  !WORK_ON_ONE.test(request) &&
  !/PPT|幻灯片|演示|表格|Excel|\b(?:slides?|deck|presentation|spreadsheet)\b/i.test(request);

const MAKE =
  '(?:写|起草|拟|做|填|建|制作|整理|准备|生成|弄|出(?=一|份|张|个)|\\b(?:write|draft|prepare|make|build|create|fill)\\b)';
const AFTER = '(?:一份|一下|吧)?(?:模版|模板|格式|样子|template)?';
const NOT_FROM_ONE = /(?:不要|不用|别用|不按|不照|without)[^，。,.]{0,12}(?:模版|模板|template)/i;
/**
 * A template of the user's own that the request calls by its name: "写一份林一的应聘登记表", or
 * "按周报写本周的进展". The name has to be what is to be made, not something the text is about.
 */
export function templateNamed<T extends { readonly name: string }>(
  request: string,
  templates: readonly T[],
): T | null {
  if (WORK_ON_ONE.test(request) || NOT_FROM_ONE.test(request)) return null;
  const named = templates.flatMap((template) => {
    const name = template.name.replace(/[\s_-]*(?:空白)?(?:模版|模板|范本|template)$/i, '').trim();
    // "a" and "1" are in anything that is said.
    if (!/[㐀-鿿]{2}/.test(name) && name.length < 4) return [];
    const sign = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const word = `${/^\w/.test(name) ? '\\b' : ''}${sign}${/\w$/.test(name) ? '\\b' : ''}`;
    const made = new RegExp(
      `${MAKE}[^，。；,.;\n]{0,40}?${word}${AFTER}(?=\\s*(?:$|[，。；！,.;!\n]|\\b(?:for|about|on|with|from|in)\\b))`,
      'i',
    );
    const followed = new RegExp(
      `(?:按|照|用|套用|参照|根据|\\busing\\b|\\bfrom\\b)[^，。；,.;\n]{0,8}?${word}${AFTER}(?:的)?(?:来|再)?\\s*(?:$|[，。；,.;\n]|${MAKE})`,
      'i',
    );
    return made.test(request) || followed.test(request) ? [{ template, length: name.length }] : [];
  });
  return named.sort((a, b) => b.length - a.length)[0]?.template ?? null;
}
