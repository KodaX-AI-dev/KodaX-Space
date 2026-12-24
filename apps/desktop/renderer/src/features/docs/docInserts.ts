// What can be put into a document, from the bar at the foot or by typing a slash.

import {
  CalendarDays,
  ChartColumn,
  CodeXml,
  Heading1,
  Heading2,
  Heading3,
  ImagePlus,
  Info,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  Quote,
  Scissors,
  Superscript,
  Table2,
  TableOfContents,
  Tag,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import type { DocContent, DocList, DocTone } from '@kodax-space/space-ipc-schema';
import type { MessageKey } from '../../i18n/messages.js';
import type { LineKind } from './docCommands.js';

/** What asks for something first, in a small panel where the caret is. */
export type DocPanel = 'ask' | 'image' | 'label' | 'date' | 'foot';
export type DocInsert =
  | { readonly what: 'line'; readonly kind: LineKind; readonly tone?: DocTone }
  | { readonly what: 'list'; readonly list: DocList }
  | { readonly what: 'table'; readonly rows: number; readonly columns: number }
  | { readonly what: 'image'; readonly asset: string }
  | { readonly what: 'chart' | 'toc' | 'rule' | 'break' }
  | { readonly what: 'panel'; readonly panel: DocPanel };

export interface DocInsertItem {
  readonly name: MessageKey;
  /** Other words people look for it by, Chinese ones as they are typed on the keyboard. */
  readonly more: string;
  readonly insert: DocInsert;
  readonly Icon: LucideIcon;
  /** The sign that does the same at the start of a line. */
  readonly sign?: string;
  /** Goes into a line of words, and so into a cell. */
  readonly inLine?: true;
}

const item = (
  name: MessageKey,
  more: string,
  insert: DocInsert,
  Icon: LucideIcon,
  rest: Pick<DocInsertItem, 'sign' | 'inLine'> = {},
): DocInsertItem => ({ name, more, insert, Icon, ...rest });
const inLine = true as const;

/** In groups that belong together. */
export const DOC_INSERTS: readonly (readonly DocInsertItem[])[] = [
  [
    item('docs.kind.h1', 'heading title biaoti bt h1', { what: 'line', kind: 'h1' }, Heading1, {
      sign: '#',
    }),
    item('docs.kind.h2', 'heading title biaoti bt h2', { what: 'line', kind: 'h2' }, Heading2, {
      sign: '##',
    }),
    item('docs.kind.h3', 'heading title biaoti bt h3', { what: 'line', kind: 'h3' }, Heading3, {
      sign: '###',
    }),
  ],
  [
    item(
      'docs.list.bullet',
      'bullet list xiangmufuhao xmfh liebiao lb',
      { what: 'list', list: 'bullet' },
      List,
      { sign: '-' },
    ),
    item(
      'docs.list.number',
      'numbered list bianhao bh liebiao lb',
      { what: 'list', list: 'number' },
      ListOrdered,
      { sign: '1.' },
    ),
    item(
      'docs.list.check',
      'check todo list daibanqingdan daiban db qingdan qd',
      { what: 'list', list: 'check' },
      ListChecks,
      { sign: '[]' },
    ),
  ],
  [
    item('slides.kind.table', 'table biaoge bg', { what: 'table', rows: 3, columns: 3 }, Table2),
    item(
      'slides.kind.image',
      'image picture photo tupian tp zhaopian zp',
      { what: 'panel', panel: 'image' },
      ImagePlus,
    ),
    item('slides.kind.chart', 'chart graph tubiao tb', { what: 'chart' }, ChartColumn),
    item(
      'docs.label.title',
      'label status dropdown tag zhuangtai zt biaoqian bq',
      { what: 'panel', panel: 'label' },
      Tag,
      { inLine },
    ),
    item(
      'docs.date.title',
      'date calendar today riqi rq jintian jt',
      { what: 'panel', panel: 'date' },
      CalendarDays,
      { inLine },
    ),
    item(
      'docs.foot.title',
      'footnote note source jiaozhu jz zhushi zs',
      { what: 'panel', panel: 'foot' },
      Superscript,
      { inLine },
    ),
  ],
  [
    item(
      'docs.kind.note',
      'note callout box info tishikuang ts',
      { what: 'line', kind: 'note' },
      Info,
    ),
    item(
      'docs.kind.warn',
      'warning callout box risk zhuyikuang zy fengxian fx',
      { what: 'line', kind: 'note', tone: 'warn' },
      TriangleAlert,
    ),
    item('docs.kind.quote', 'quote yinyong yy', { what: 'line', kind: 'quote' }, Quote, {
      sign: '>',
    }),
    item('docs.kind.code', 'code daima dm', { what: 'line', kind: 'code' }, CodeXml, {
      sign: '```',
    }),
  ],
  [
    item('docs.insert.toc', 'contents toc mulu ml', { what: 'toc' }, TableOfContents),
    item('docs.insert.rule', 'rule line divider fengexian fgx', { what: 'rule' }, Minus),
    item('docs.insert.break', 'page break fenye fy', { what: 'break' }, Scissors),
  ],
];

/** Where in the document something is to be put in. */
export interface DocSpot {
  /** In a cell, or in the middle of a sentence: a heading or a chart has no place there. */
  readonly inWords: boolean;
  /** There are words before it in its line, for a footnote to belong to. */
  readonly behindWords: boolean;
}
export const fitsAt = (
  { insert, inLine }: DocInsertItem,
  { inWords, behindWords }: DocSpot,
): boolean =>
  (!inWords || inLine === true) &&
  (behindWords || insert.what !== 'panel' || insert.panel !== 'foot');

/** By its name, or by the beginning of another word for it. */
export function isMeant(item: DocInsertItem, name: string, typed: string): boolean {
  const words = typed.toLowerCase();
  return (
    words === '' ||
    name.toLowerCase().includes(words) ||
    item.more.split(' ').some((word) => word.startsWith(words))
  );
}

export function contentOf(
  insert: Exclude<DocInsert, { what: 'line' | 'list' | 'panel' }>,
  series: string,
): DocContent {
  switch (insert.what) {
    case 'table':
      return {
        type: 'table',
        rows: Array.from({ length: insert.rows }, () =>
          Array.from({ length: insert.columns }, () => []),
        ),
      };
    case 'image':
      return { type: 'image', asset: insert.asset, width: 0.8 };
    case 'chart':
      return {
        ...{ type: 'chart', chart: 'bar', categories: ['A', 'B', 'C'] },
        series: [{ name: series, values: [30, 50, 40] }],
      };
    default:
      return { type: insert.what };
  }
}
