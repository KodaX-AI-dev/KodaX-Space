// What can be put into a document, from the bar at the foot or by typing a slash.

import {
  ChartColumn,
  Heading1,
  Heading2,
  Heading3,
  Info,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  Quote,
  Scissors,
  Table2,
  TableOfContents,
  type LucideIcon,
} from 'lucide-react';
import type { DocContent, DocList } from '@kodax-space/space-ipc-schema';
import type { MessageKey } from '../../i18n/messages.js';
import type { LineKind } from './docCommands.js';

export type DocInsert =
  | { readonly what: 'line'; readonly kind: LineKind }
  | { readonly what: 'list'; readonly list: DocList }
  | { readonly what: 'table'; readonly rows: number; readonly columns: number }
  | { readonly what: 'image'; readonly asset: string }
  | { readonly what: 'chart' | 'toc' | 'rule' | 'break' };

/** By name, with other words people look for them by. */
export const DOC_INSERTS: readonly (readonly [MessageKey, string, DocInsert, LucideIcon])[] = [
  ['docs.kind.h1', 'heading title bt h1', { what: 'line', kind: 'h1' }, Heading1],
  ['docs.kind.h2', 'heading title bt h2', { what: 'line', kind: 'h2' }, Heading2],
  ['docs.kind.h3', 'heading title bt h3', { what: 'line', kind: 'h3' }, Heading3],
  ['docs.list.bullet', 'bullet list lb', { what: 'list', list: 'bullet' }, List],
  ['docs.list.number', 'numbered list bh lb', { what: 'list', list: 'number' }, ListOrdered],
  ['docs.list.check', 'check todo list db lb', { what: 'list', list: 'check' }, ListChecks],
  ['slides.kind.table', 'table bg', { what: 'table', rows: 3, columns: 3 }, Table2],
  ['slides.kind.chart', 'chart graph tb', { what: 'chart' }, ChartColumn],
  ['docs.kind.note', 'note callout box ts', { what: 'line', kind: 'note' }, Info],
  ['docs.kind.quote', 'quote yy', { what: 'line', kind: 'quote' }, Quote],
  ['docs.insert.toc', 'contents toc ml', { what: 'toc' }, TableOfContents],
  ['docs.insert.rule', 'rule line divider fgx', { what: 'rule' }, Minus],
  ['docs.insert.break', 'page break fy', { what: 'break' }, Scissors],
];

export function contentOf(
  insert: Exclude<DocInsert, { what: 'line' | 'list' }>,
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
