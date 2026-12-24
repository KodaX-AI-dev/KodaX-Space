// Finding words in a document, in its lines, its tables and what is written below its figures.

import {
  isWritten,
  plainWords,
  replaceInRuns,
  type DocBlock,
  type DocChange,
  type DocRun,
} from '@kodax-space/space-ipc-schema';

export interface DocHit {
  readonly block: string;
  /** The place of the block in the document. */
  readonly at: number;
  /** Which of its words: a cell, counted row by row. */
  readonly part: number;
  readonly start: number;
}

const wordsOf = (block: DocBlock): readonly (readonly DocRun[])[] => {
  if (isWritten(block)) return [block.runs];
  if (block.type === 'table') return block.rows.flat();
  return 'caption' in block && block.caption ? [[{ text: block.caption }]] : [];
};

function startsOf(text: string, query: string, exact: boolean): number[] {
  const [inside, words] = exact ? [text, query] : [text.toLowerCase(), query.toLowerCase()];
  const starts: number[] = [];
  for (let at = inside.indexOf(words); at >= 0; at = inside.indexOf(words, at + words.length))
    starts.push(at);
  return starts;
}

export function findInDoc(
  blocks: readonly DocBlock[],
  query: string,
  exact: boolean,
): readonly DocHit[] {
  if (query === '') return [];
  return blocks.flatMap((block, at) =>
    wordsOf(block).flatMap((runs, part) =>
      startsOf(plainWords(runs), query, exact).map((start) => ({
        ...{ block: block.id, at, part, start },
      })),
    ),
  );
}

export function replaceInDoc(
  blocks: readonly DocBlock[],
  hits: readonly DocHit[],
  length: number,
  by: string,
): readonly DocChange[] {
  return blocks.flatMap((block): DocChange[] => {
    const here = hits.filter((hit) => hit.block === block.id);
    if (here.length === 0) return [];
    // From the back, so that the places further in front stay right.
    const words = wordsOf(block).map((runs, part) =>
      here
        .filter((hit) => hit.part === part)
        .sort((a, b) => b.start - a.start)
        .reduce<DocRun[]>(
          (now, { start }) => replaceInRuns(now, start, start + length, by),
          [...runs],
        ),
    );
    if (isWritten(block)) return [{ op: 'put', block: { ...block, runs: words[0]! } }];
    if (block.type === 'table') {
      const across = block.rows[0]!.length;
      const rows = block.rows.map((_, row) => words.slice(row * across, (row + 1) * across));
      return [{ op: 'put', block: { ...block, rows } }];
    }
    const caption = plainWords(words[0]!);
    return [{ op: 'put', block: { ...block, caption } as DocBlock }];
  });
}
