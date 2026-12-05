// Pure state helpers for the Wiki Markdown reader & history stack (F154 T4).

import type { WikiPageEntryT } from '@kodax-space/space-ipc-schema';

export const MAX_WIKI_HISTORY = 100;

export interface WikiHistoryEntry {
  readonly wikiId: string;
  readonly relPath: string;
  readonly heading?: string;
}

export interface WikiHistoryState {
  readonly entries: readonly WikiHistoryEntry[];
  readonly index: number;
}

export interface WikiPageGroupSection {
  readonly group: string;
  readonly pages: readonly WikiPageEntryT[];
}

export function createWikiHistory(initial?: WikiHistoryEntry): WikiHistoryState {
  if (!initial) return { entries: [], index: -1 };
  return { entries: [initial], index: 0 };
}

function sameHistoryEntry(a: WikiHistoryEntry | undefined, b: WikiHistoryEntry): boolean {
  if (!a) return false;
  return a.wikiId === b.wikiId && a.relPath === b.relPath && a.heading === b.heading;
}

export function pushWikiHistory(
  state: WikiHistoryState,
  entry: WikiHistoryEntry,
): WikiHistoryState {
  const current = state.entries[state.index];
  if (sameHistoryEntry(current, entry)) return state;

  const prefix = state.index >= 0 ? state.entries.slice(0, state.index + 1) : [];
  const next = [...prefix, entry];
  const trimmed = next.length > MAX_WIKI_HISTORY ? next.slice(next.length - MAX_WIKI_HISTORY) : next;
  return { entries: trimmed, index: trimmed.length - 1 };
}

export function canGoBack(state: WikiHistoryState): boolean {
  return state.index > 0;
}

export function canGoForward(state: WikiHistoryState): boolean {
  return state.index >= 0 && state.index < state.entries.length - 1;
}

export function stepWikiHistoryBack(state: WikiHistoryState): WikiHistoryState {
  if (!canGoBack(state)) return state;
  return { entries: state.entries, index: state.index - 1 };
}

export function stepWikiHistoryForward(state: WikiHistoryState): WikiHistoryState {
  if (!canGoForward(state)) return state;
  return { entries: state.entries, index: state.index + 1 };
}

export function currentHistoryEntry(state: WikiHistoryState): WikiHistoryEntry | null {
  return state.entries[state.index] ?? null;
}

export function pickDefaultWikiPage(pages: readonly WikiPageEntryT[]): WikiPageEntryT | null {
  if (pages.length === 0) return null;
  const indexPage = pages.find((page) => page.relPath.toLowerCase() === 'index.md');
  return indexPage ?? pages[0] ?? null;
}

export function groupWikiPages(
  pages: readonly WikiPageEntryT[],
  query: string,
): WikiPageGroupSection[] {
  const needle = query.trim().toLowerCase();
  const filtered = needle
    ? pages.filter(
        (page) =>
          page.title.toLowerCase().includes(needle) ||
          page.relPath.toLowerCase().includes(needle),
      )
    : pages;

  const map = new Map<string, WikiPageEntryT[]>();
  for (const page of filtered) {
    const existing = map.get(page.group);
    if (existing) {
      existing.push(page);
    } else {
      map.set(page.group, [page]);
    }
  }

  return Array.from(map.entries()).map(([group, groupPages]) => ({
    group,
    pages: groupPages,
  }));
}

export function formatBytesCompact(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
