// What can be done with whole pages, one or several, as changes to the deck. Pages are always taken
// in the order they have in the deck, whatever the order they were picked in.

import type { SlideChange, SlideDeck, SlidePage } from '@kodax-space/space-ipc-schema';

/** Changes, and the page to have open afterwards. */
export interface PageEdit {
  readonly changes: readonly SlideChange[];
  readonly open: number;
}

const inOrder = (deck: SlideDeck, ids: readonly string[]): readonly SlidePage[] =>
  deck.pages.filter((page) => ids.includes(page.id));

/** Puts the pages into a gap, counted in pages before it. Null when that changes nothing. */
export function movePages(deck: SlideDeck, ids: readonly string[], gap: number): PageEdit | null {
  const moving = inOrder(deck, ids).map((page) => page.id);
  const before = deck.pages.slice(0, gap).filter((page) => !moving.includes(page.id));
  const rest = deck.pages.filter((page) => !moving.includes(page.id));
  const order = [...before, ...inOrder(deck, ids), ...rest.slice(before.length)];
  if (order.every((page, at) => page === deck.pages[at])) return null;
  return {
    changes: moving.map((page, at) => {
      const after = at === 0 ? before.at(-1)?.id : moving[at - 1];
      return { op: 'move_page', page, ...(after === undefined ? {} : { after }) };
    }),
    open: before.length,
  };
}

/** One place up or down, all of them together. */
export function shiftPages(deck: SlideDeck, ids: readonly string[], by: 1 | -1): PageEdit | null {
  const places = inOrder(deck, ids).map((page) => deck.pages.indexOf(page));
  const gap = by === 1 ? places.at(-1)! + 2 : places[0]! - 1;
  return gap < 0 || gap > deck.pages.length ? null : movePages(deck, ids, gap);
}

/** Null when no page would be left. */
export function removePages(deck: SlideDeck, ids: readonly string[]): PageEdit | null {
  const going = inOrder(deck, ids);
  if (going.length === deck.pages.length) return null;
  const first = deck.pages.indexOf(going[0]!);
  return {
    changes: going.map((page) => ({ op: 'remove_page', page: page.id })),
    open: Math.min(first, deck.pages.length - going.length - 1),
  };
}

/** Puts copies behind a page; they may come from another deck. */
export function pastePages(
  deck: SlideDeck,
  after: string,
  copies: readonly SlidePage[],
): PageEdit | null {
  if (copies.length === 0) return null;
  return {
    // Each goes right behind the same page, so the last one is put there first.
    changes: [...copies].reverse().map((copy) => ({ op: 'paste_page', after, copy })),
    open: deck.pages.findIndex((page) => page.id === after) + 1,
  };
}

/** Behind the last of them. */
export function duplicatePages(deck: SlideDeck, ids: readonly string[]): PageEdit | null {
  const copies = inOrder(deck, ids);
  return pastePages(deck, copies.at(-1)!.id, copies);
}

export const pagesOf = inOrder;

/** The page before or after this one in the show, which leaves some out. */
export function nextShown(deck: SlideDeck, from: number, by: 1 | -1): number | null {
  for (let at = from + by; deck.pages[at]; at += by) if (!deck.pages[at]!.skip) return at;
  return null;
}
