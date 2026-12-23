// Words that differ from the rest of their text: a bold name, a red number. A text element keeps its
// words as one plain string, and lists the parts that look different beside it, so the agent can
// read and replace the words without knowing about any of this. Places are counted the way
// JavaScript and the browser count them.

import type { SlideElement, SlideMark } from './slides.js';

export interface SlideWords {
  readonly text: string;
  readonly marks: readonly SlideMark[];
}
export type SlideLooks = Omit<SlideMark, 'start' | 'end'>;
export const MARK_KEYS = [
  'bold',
  'italic',
  'underline',
  'strike',
  'color',
  'highlight',
  'size',
  'typeface',
] as const satisfies readonly (keyof SlideLooks)[];

/** One entry per character, which makes every change below a matter of plain lists. */
function spread({ text, marks }: SlideWords): SlideLooks[] {
  const looks = Array<SlideLooks>(text.length).fill({});
  for (const { start, end, ...own } of marks)
    for (let at = start; at < Math.min(end, text.length); at += 1)
      looks[at] = { ...looks[at], ...own };
  return looks;
}

const nameOf = (looks: SlideLooks): string =>
  MARK_KEYS.map((key) => (looks[key] === undefined ? '' : `${key}:${looks[key]}`)).join();

function gather(looks: readonly SlideLooks[]): SlideMark[] {
  const marks: SlideMark[] = [];
  looks.forEach((own, at) => {
    const last = marks.at(-1);
    if (nameOf(own).replaceAll(',', '') === '') return;
    if (last?.end === at && nameOf(last) === nameOf(own)) last.end = at + 1;
    else marks.push({ ...own, start: at, end: at + 1 });
  });
  return marks;
}

/** Puts `insert` where `start` to `end` was. It looks like what it is typed behind. */
export function replaceWords(
  words: SlideWords,
  start: number,
  end: number,
  insert: string,
): SlideWords {
  const looks = spread(words);
  const like = looks[start - 1] ?? looks[end] ?? {};
  return {
    text: words.text.slice(0, start) + insert + words.text.slice(end),
    marks: gather([
      ...looks.slice(0, start),
      ...Array<SlideLooks>(insert.length).fill(like),
      ...looks.slice(end),
    ]),
  };
}

/** The same words after someone typed: what is new is found by what is still the same around it. */
export function retypeWords(words: SlideWords, text: string): SlideWords {
  const before = words.text;
  const shorter = Math.min(before.length, text.length);
  let head = 0;
  while (head < shorter && before[head] === text[head]) head += 1;
  let tail = 0;
  while (tail < shorter - head && before.at(-1 - tail) === text.at(-1 - tail)) tail += 1;
  return replaceWords(words, head, before.length - tail, text.slice(head, text.length - tail));
}

/** Looks to give; null takes one away again. */
export type MarkChange = { readonly [Key in keyof SlideLooks]?: SlideLooks[Key] | null };

/** Changes how a part looks. */
export function markWords(
  words: SlideWords,
  start: number,
  end: number,
  change: MarkChange,
): SlideMark[] {
  const set = (looks: SlideLooks): SlideLooks =>
    Object.fromEntries(
      Object.entries({ ...looks, ...change }).filter(([, value]) => value !== null),
    ) as SlideLooks;
  return gather(spread(words).map((looks, at) => (at >= start && at < end ? set(looks) : looks)));
}

/** Several words as one, each on lines of its own. */
export function joinWords(parts: readonly SlideWords[]): SlideWords {
  return parts.reduce<SlideWords>(
    (all, { text, marks }, at) => {
      const before = at === 0 ? '' : `${all.text}\n`;
      const moved = marks.map((mark) => ({
        ...mark,
        start: mark.start + before.length,
        end: mark.end + before.length,
      }));
      return { text: before + text, marks: [...all.marks, ...moved] };
    },
    { text: '', marks: [] },
  );
}

/** Makes all of it look one way: no part goes on being different in that. */
export function markAll(words: SlideWords, looks: MarkChange): SlideMark[] {
  const same = Object.fromEntries(
    MARK_KEYS.filter((key) => key in looks).map((key) => [key, null]),
  );
  const marks = markWords(words, 0, words.text.length, same);
  // Only a part can be highlighted, so all of it is one part then.
  const { highlight } = looks;
  return highlight ? markWords({ ...words, marks }, 0, words.text.length, { highlight }) : marks;
}

export interface SlideRun {
  readonly text: string;
  readonly looks: SlideLooks;
}

/** The words by line, each line in runs that look the same throughout. */
export function wordLines(words: SlideWords): readonly (readonly SlideRun[])[] {
  const looks = spread(words);
  let from = 0;
  return words.text.split('\n').map((line) => {
    const runs: { text: string; looks: SlideLooks }[] = [];
    [...Array(line.length).keys()].forEach((at) => {
      const own = looks[from + at]!;
      const last = runs.at(-1);
      if (last && nameOf(last.looks) === nameOf(own)) last.text += line[at]!;
      else runs.push({ text: line[at]!, looks: own });
    });
    from += line.length + 1;
    return runs;
  });
}

type TextElement = Extract<SlideElement, { type: 'text' }>;

/** How the text looks at one place: its own looks, with those of the part on top. */
export function looksAt(element: TextElement, at: number): SlideLooks {
  const own = (element.marks ?? []).find((mark) => at >= mark.start && at < mark.end);
  const { bold, italic, underline, strike, color, size, typeface } = element;
  const { start: _start, end: _end, ...part } = own ?? { start: 0, end: 0 };
  return { bold, italic, underline, strike, color, size, typeface, ...part };
}
