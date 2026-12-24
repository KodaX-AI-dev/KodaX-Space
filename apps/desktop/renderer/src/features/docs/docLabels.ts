// The states a label can say. A label is nothing but a few words on a color, so any other words will
// do as well; these are the ones that are ready to be chosen.

import {
  DOC_MARKER,
  DOC_MARKS,
  isWritten,
  type DocBlock,
  type DocRun,
} from '@kodax-space/space-ipc-schema';

type Color = keyof typeof DOC_MARKS;
export interface DocLabel {
  readonly text: string;
  readonly color: string;
}

const sets = (
  words: readonly (readonly (readonly [string, Color])[])[],
): readonly (readonly DocLabel[])[] =>
  words.map((set) => set.map(([text, color]) => ({ text, color: DOC_MARKS[color] })));
const CHINESE = sets([
  [
    ['未开始', 'gray'],
    ['进行中', 'blue'],
    ['已完成', 'green'],
    ['有风险', 'red'],
  ],
  [
    ['高', 'red'],
    ['中', 'amber'],
    ['低', 'green'],
  ],
  [
    ['待审批', 'amber'],
    ['已通过', 'green'],
    ['已驳回', 'red'],
  ],
  [
    ['是', 'green'],
    ['否', 'gray'],
  ],
]);
const ENGLISH = sets([
  [
    ['Not started', 'gray'],
    ['In progress', 'blue'],
    ['Done', 'green'],
    ['At risk', 'red'],
  ],
  [
    ['High', 'red'],
    ['Medium', 'amber'],
    ['Low', 'green'],
  ],
  [
    ['Waiting', 'amber'],
    ['Approved', 'green'],
    ['Rejected', 'red'],
  ],
  [
    ['Yes', 'green'],
    ['No', 'gray'],
  ],
]);
export const docLabels = (locale: string): readonly (readonly DocLabel[])[] =>
  locale === 'zh-CN' ? CHINESE : ENGLISH;

/** Longer ones are words someone has marked. The yellow of a marker pen is never a label. */
const LONGEST = 12;
export const isLabel = (text: string, color: string | undefined): color is string =>
  color !== undefined &&
  color !== DOC_MARKER &&
  Object.values(DOC_MARKS).some((known) => known === color) &&
  text.trim() !== '' &&
  text.length <= LONGEST;

/** The labels someone has made up for this document, which are then ready to be chosen too. */
export function ownLabels(blocks: readonly DocBlock[], locale: string): readonly DocLabel[] {
  const known = new Set(docLabels(locale).flatMap((set) => set.map(({ text }) => text)));
  const runs = blocks.flatMap((block): readonly DocRun[] =>
    isWritten(block) ? block.runs : block.type === 'table' ? block.rows.flat(2) : [],
  );
  const own = new Map<string, DocLabel>();
  for (const { text, highlight } of runs)
    if (isLabel(text, highlight) && !known.has(text)) own.set(text, { text, color: highlight });
  return [...own.values()].slice(0, 12);
}
