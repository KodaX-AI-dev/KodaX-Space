// Finding words anywhere on a board, and putting others in their place.

import type { Board, BoardChange, BoardItem } from '@kodax-space/space-ipc-schema';

export interface BoardHit {
  readonly item: string;
  /** Which of its texts: a cell, counted through the rows. */
  readonly part: number;
  readonly start: number;
}
const textsOf = (item: BoardItem): readonly string[] =>
  item.type === 'table' ? item.rows.flat() : 'text' in item && item.text ? [item.text] : [];

export function findOnBoard(board: Board, query: string, exact: boolean): readonly BoardHit[] {
  if (query === '') return [];
  const words = exact ? query : query.toLowerCase();
  return board.items.flatMap((item) =>
    textsOf(item).flatMap((text, part) => {
      const inside = exact ? text : text.toLowerCase();
      const hits: BoardHit[] = [];
      for (let at = inside.indexOf(words); at >= 0; at = inside.indexOf(words, at + words.length))
        hits.push({ item: item.id, part, start: at });
      return hits;
    }),
  );
}

/** From the last place to the first, so that none moves before it is its turn. */
export function replaceOnBoard(
  board: Board,
  hits: readonly BoardHit[],
  length: number,
  by: string,
): readonly BoardChange[] {
  return board.items.flatMap((item): BoardChange[] => {
    const own = hits.filter((hit) => hit.item === item.id).sort((a, b) => b.start - a.start);
    if (own.length === 0 || item.locked) return [];
    const changed = (text: string, part: number): string =>
      own
        .filter((hit) => hit.part === part)
        .reduce((now, { start }) => now.slice(0, start) + by + now.slice(start + length), text);
    if (item.type !== 'table')
      return [{ op: 'text', item: item.id, text: changed(textsOf(item)[0]!, 0) }];
    const across = item.rows[0]!.length;
    const rows = item.rows.map((row, r) => row.map((text, c) => changed(text, r * across + c)));
    return [{ op: 'rows', item: item.id, rows }];
  });
}
