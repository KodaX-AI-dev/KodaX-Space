// Finding words anywhere in a deck, and putting others in their place: texts, cells, the names in a
// chart and the notes. Words that look different go on looking different.

import {
  replaceWords,
  type SlideChange,
  type SlideDeck,
  type SlideElement,
  type SlidePage,
  type SlideWords,
} from '@kodax-space/space-ipc-schema';

export interface SlideHit {
  /** Counted from 0. */
  readonly page: number;
  /** Left out for the notes of the page. */
  readonly element?: string;
  /** Which of the words of an element: a cell or a name, counted from 0. */
  readonly part: number;
  readonly start: number;
}

/** Everything written in an element, in a fixed order. */
function wordsIn(element: SlideElement): readonly SlideWords[] {
  if (element.type === 'text') return [{ text: element.text, marks: element.marks ?? [] }];
  if (element.type === 'table')
    return element.rows.flatMap((line, row) =>
      line.map((text, column) => ({
        text,
        marks:
          element.cells?.find((cell) => cell.row === row && cell.column === column)?.marks ?? [],
      })),
    );
  if (element.type === 'chart')
    return [...element.categories, ...element.series.map(({ name }) => name)].map((text) => ({
      text,
      marks: [],
    }));
  return [];
}

function startsOf(text: string, query: string, exact: boolean): number[] {
  const [inside, words] = exact ? [text, query] : [text.toLowerCase(), query.toLowerCase()];
  const starts: number[] = [];
  for (let at = inside.indexOf(words); at >= 0; at = inside.indexOf(words, at + words.length))
    starts.push(at);
  return starts;
}

export function findWords(deck: SlideDeck, query: string, exact: boolean): readonly SlideHit[] {
  if (query === '') return [];
  return deck.pages.flatMap((page, number) => [
    ...page.elements.flatMap((element) =>
      wordsIn(element).flatMap(({ text }, part) =>
        startsOf(text, query, exact).map((start) => ({
          ...{ page: number, element: element.id, part, start },
        })),
      ),
    ),
    ...startsOf(page.notes ?? '', query, exact).map((start) => ({ page: number, part: 0, start })),
  ]);
}

function changeOf(
  page: SlidePage,
  element: SlideElement,
  words: readonly SlideWords[],
): SlideChange[] {
  const at = { page: page.id, element: element.id };
  const texts = words.map(({ text }) => text);
  if (element.type === 'text')
    return [{ op: 'text', ...at, text: texts[0]!, marks: [...words[0]!.marks] }];
  if (element.type === 'table') {
    const across = element.rows[0]!.length;
    return [
      {
        ...{ op: 'table', ...at },
        rows: element.rows.map((_, row) => texts.slice(row * across, (row + 1) * across)),
        cells: element.cells?.map(({ marks: _marks, ...cell }) => {
          const { marks } = words[cell.row * across + cell.column]!;
          return { ...cell, ...(marks.length > 0 ? { marks: [...marks] } : {}) };
        }),
      },
    ];
  }
  if (element.type !== 'chart') return [];
  const { categories, series, highlight, mark } = element;
  const names = texts.slice(categories.length);
  // What stands out is known by its name.
  const now = (name: string, before: readonly string[], after: readonly string[]): string =>
    after[before.indexOf(name)] ?? name;
  const before = series.map(({ name }) => name);
  return [
    {
      ...{ op: 'chart', ...at },
      categories: texts.slice(0, categories.length),
      series: series.map((item, place) => ({ ...item, name: names[place]! })),
      ...(highlight === undefined ? {} : { highlight: now(highlight, before, names) }),
      ...(mark === undefined ? {} : { mark: now(mark, categories, texts) }),
    },
  ];
}

/** Puts `by` where the hits are. */
export function replaceHits(
  deck: SlideDeck,
  hits: readonly SlideHit[],
  length: number,
  by: string,
): readonly SlideChange[] {
  // From the back, so that the places further in front stay right.
  const within = (words: SlideWords, starts: readonly number[]): SlideWords =>
    [...starts]
      .sort((a, b) => b - a)
      .reduce((now, start) => {
        // New words look like what they stand behind, so the first letter goes only afterwards.
        const put = replaceWords(now, start + 1, start + length, by);
        return replaceWords(put, start, start + 1, '');
      }, words);
  return deck.pages.flatMap((page, number) => {
    const here = hits.filter((hit) => hit.page === number);
    const starts = (element: string | undefined, part: number): number[] =>
      here.filter((hit) => hit.element === element && hit.part === part).map(({ start }) => start);
    const inNotes = starts(undefined, 0);
    const { text: notes } = within({ text: page.notes ?? '', marks: [] }, inNotes);
    return [
      ...page.elements
        .filter((element) => here.some((hit) => hit.element === element.id))
        .flatMap((element) =>
          changeOf(
            page,
            element,
            wordsIn(element).map((words, part) => within(words, starts(element.id, part))),
          ),
        ),
      ...(inNotes.length > 0 ? [{ op: 'notes', page: page.id, notes } as const] : []),
    ];
  });
}
