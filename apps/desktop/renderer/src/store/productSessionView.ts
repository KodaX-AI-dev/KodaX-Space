import { productItemBodyLength } from '../lib/productItemContent.js';
import { useRef, useSyncExternalStore } from 'react';
import type { SessionProductItem, SessionProductView } from '@kodax-space/space-ipc-schema';

/** Loaded items in conversation order with no unknown content between them. */
export interface TranscriptSegment {
  readonly items: readonly SessionProductItem[];
  /** Reads the saved page just above this segment. */
  readonly olderCursor?: string;
  /** Reads the saved page just below this segment. */
  readonly newerCursor?: string;
  /** The segment opens the conversation. */
  readonly start?: boolean;
  /** The segment held the newest saved item when it was read. */
  readonly end?: boolean;
}
/** Content known to exist between two segments (or after the last one) but not loaded. */
export interface TranscriptGap {
  /** Index in `items` of the first item below the gap. */
  readonly at: number;
  readonly afterId?: string;
  readonly beforeId?: string;
  /** Saved history ends (or starts) before either side shares an id with the other. */
  readonly unjoinable: boolean;
}
/** One continuous transcript per Session: SDK stable ids join the view and saved pages. */
export interface ProductTranscript {
  readonly view?: SessionProductView;
  readonly epoch?: string;
  readonly segments: readonly TranscriptSegment[];
  readonly gaps: readonly TranscriptGap[];
  /** Every loaded item in order, with read bodies completed. */
  readonly items: readonly SessionProductItem[];
}
export interface ProductHistoryPage {
  readonly items: readonly SessionProductItem[];
  readonly nextCursor?: string;
  readonly newerCursor?: string;
}
/** A cursor page sits right above (`older`) or below (`newer`) the segment edge item it was
 * read from; a newest or located page joins wherever its ids overlap. */
export type ProductHistoryPlacement =
  | 'newest'
  /** The newest page after the saved conversation changed: it replaces every saved segment. */
  | 'rebuild'
  | 'around'
  | { readonly older: string }
  | { readonly newer: string };

const transcripts = new Map<string, ProductTranscript>();
const listeners = new Set<() => void>();
let pendingBodyNotification: number | undefined;
function notifyListeners(): void {
  for (const listener of listeners) listener();
}
/** Read bodies by item id, then by preview key. A new epoch drops them with the transcript. */
const bodies = new Map<string, Map<string, Map<string, string>>>();

// A settled item's text never changes within an epoch, so state and length fence a body; the
// key must stay stable when the body completes the preview, or its readers would remount.
export function productItemBodyKey(item: SessionProductItem, part: 'text' | 'input'): string {
  return JSON.stringify([item.id, part, item.outputState, productItemBodyLength(item, part)]);
}
function completeItems(
  sessionId: string,
  items: readonly SessionProductItem[],
): SessionProductItem[] {
  const cache = bodies.get(sessionId);
  if (!cache?.size) return [...items];
  return items.map((item) => {
    const read = cache.get(item.id);
    if (!read) return item;
    const text = read.get(productItemBodyKey(item, 'text'));
    const input = read.get(productItemBodyKey(item, 'input'));
    return text === undefined && input === undefined
      ? item
      : {
          ...item,
          ...(text !== undefined ? { text, textOffset: 0, totalTextLength: text.length } : {}),
          ...(input !== undefined && item.tool ? { tool: { ...item.tool, inputText: input } } : {}),
        };
  });
}

/** Merge two ordered runs that share ids: shared ids are sync points, `incoming` wins. */
function unionById(
  base: readonly SessionProductItem[],
  incoming: readonly SessionProductItem[],
): SessionProductItem[] | undefined {
  const incomingById = new Map(incoming.map((item) => [item.id, item]));
  if (!base.some((item) => incomingById.has(item.id))) return undefined;
  const baseIds = new Set(base.map((item) => item.id));
  const merged: SessionProductItem[] = [];
  let next = 0;
  for (const item of base) {
    const shared = incomingById.get(item.id);
    if (!shared) {
      merged.push(item);
      continue;
    }
    while (next < incoming.length && incoming[next]!.id !== item.id) {
      if (!baseIds.has(incoming[next]!.id)) merged.push(incoming[next]!);
      next++;
    }
    next++;
    merged.push(shared);
  }
  for (; next < incoming.length; next++) {
    if (!baseIds.has(incoming[next]!.id)) merged.push(incoming[next]!);
  }
  return merged;
}

/**
 * The view is the latest read of the conversation from its first item on, so there it alone
 * decides: a loaded item it does not hold was withdrawn (provider retry) or read under another
 * revision's id. Above the view a settled item stays; a draft that left it was withdrawn.
 */
function overlayView(
  items: readonly SessionProductItem[],
  view: SessionProductView,
): SessionProductItem[] | undefined {
  const current = new Set(view.items.map((item) => item.id));
  const first = items.findIndex((item) => current.has(item.id));
  if (first < 0) return undefined;
  // Parallel tools can finish in a different order from the Host's settled view.
  const older = items.slice(0, first).filter((item) => item.outputState !== 'draft');
  return [...older, ...view.items];
}

function withoutDrafts(segment: TranscriptSegment): TranscriptSegment {
  // Newer content exists now, so the saved end seen earlier may have moved.
  const { end: _moved, ...rest } = segment;
  return { ...rest, items: segment.items.filter((item) => item.outputState !== 'draft') };
}

const olderEdge = ({ olderCursor, start }: TranscriptSegment): Partial<TranscriptSegment> => ({
  ...(olderCursor ? { olderCursor } : {}),
  ...(start ? { start } : {}),
});
const newerEdge = ({ newerCursor, end }: TranscriptSegment): Partial<TranscriptSegment> => ({
  ...(newerCursor ? { newerCursor } : {}),
  ...(end ? { end } : {}),
});
/** No cursor past a page edge means the conversation starts, or saved history ends, there. */
const pageSegment = (page: ProductHistoryPage): TranscriptSegment => ({
  items: page.items,
  ...(page.nextCursor ? { olderCursor: page.nextCursor } : { start: true }),
  ...(page.newerCursor ? { newerCursor: page.newerCursor } : { end: true }),
});

/** Two overlapping segments as one: each edge comes from the parts that reach it. */
function joinSegments(
  above: TranscriptSegment,
  below: TranscriptSegment,
  items: readonly SessionProductItem[],
): TranscriptSegment {
  const reachTop = (segment: TranscriptSegment) => segment.items[0]?.id === items[0]?.id;
  const reachBottom = (segment: TranscriptSegment) => segment.items.at(-1)?.id === items.at(-1)?.id;
  return {
    items,
    ...(reachTop(below) ? olderEdge(below) : {}),
    ...(reachTop(above) ? olderEdge(above) : {}),
    ...(reachBottom(above) ? newerEdge(above) : {}),
    ...(reachBottom(below) ? newerEdge(below) : {}),
  };
}

/** Adjacent segments that came to share an id are one segment. */
function normalize(segments: readonly TranscriptSegment[]): TranscriptSegment[] {
  const joined: TranscriptSegment[] = [];
  for (const segment of segments) {
    const above = joined.at(-1);
    const items = above && unionById(above.items, segment.items);
    if (above && items) joined[joined.length - 1] = joinSegments(above, segment, items);
    else joined.push(segment);
  }
  return joined;
}

function viewSegments(
  segments: readonly TranscriptSegment[],
  view: SessionProductView,
): TranscriptSegment[] {
  const tail = segments.at(-1);
  const items = tail && overlayView(tail.items, view);
  if (tail && items) return [...segments.slice(0, -1), { ...tail, items }];
  const kept = segments.map((segment, index) =>
    index === segments.length - 1 ? withoutDrafts(segment) : segment,
  );
  return [...kept.filter((segment) => segment.items.length > 0), { items: view.items }];
}

type CursorPlacement = { readonly older: string } | { readonly newer: string };

/** A cursor page is adjacent to the edge item it was read from; ids join it when they overlap. */
function placeCursorPage(
  segments: readonly TranscriptSegment[],
  page: ProductHistoryPage,
  placement: CursorPlacement,
): TranscriptSegment[] | undefined {
  const older = 'older' in placement;
  const edgeId = 'older' in placement ? placement.older : placement.newer;
  const index = segments.findIndex(
    (segment) => (older ? segment.items[0] : segment.items.at(-1))?.id === edgeId,
  );
  const segment = segments[index];
  if (!segment) return undefined;
  const read = pageSegment(page);
  const joined = unionById(segment.items, page.items);
  const extended = older
    ? {
        items: joined ?? [...page.items, ...segment.items],
        ...olderEdge(read),
        ...newerEdge(segment),
      }
    : {
        items: joined ?? [...segment.items, ...page.items],
        ...olderEdge(segment),
        ...newerEdge(read),
      };
  return normalize(segments.map((current, i) => (i === index ? extended : current)));
}

/** A newest or located page joins every segment it overlaps. Without overlap its order is known
 * only against the view: the newest page lies just above it; a located page replaces the other
 * saved segments, whose order relative to it is unknown. */
function placeOverlappingPage(
  segments: readonly TranscriptSegment[],
  page: ProductHistoryPage,
  newest: boolean,
  hasView: boolean,
): TranscriptSegment[] {
  const read = pageSegment(page);
  const hits = segments.flatMap((segment, index) =>
    unionById(segment.items, page.items) ? [index] : [],
  );
  if (hits.length > 0) {
    let merged = read;
    for (const index of hits) {
      const segment = segments[index]!;
      const items = unionById(segment.items, merged.items)!;
      merged =
        segment.items[0]?.id === items[0]?.id
          ? joinSegments(segment, merged, items)
          : joinSegments(merged, segment, items);
    }
    return normalize([...segments.slice(0, hits[0]), merged, ...segments.slice(hits.at(-1)! + 1)]);
  }
  const tail = hasView ? segments.slice(-1) : [];
  if (!newest) return [read, ...tail];
  if (page.items.length === 0) {
    return segments.length === 0
      ? [read]
      : segments.map((segment, index) => (index === 0 ? { ...segment, start: true } : segment));
  }
  return hasView ? [...segments.slice(0, -1), read, ...tail] : [...segments, read];
}

function gapEdges(
  above: TranscriptSegment,
  below?: TranscriptSegment,
): { afterId?: string; beforeId?: string } {
  const afterId = above.items.at(-1)?.id;
  const beforeId = below?.items[0]?.id;
  return { ...(afterId ? { afterId } : {}), ...(beforeId ? { beforeId } : {}) };
}

function transcriptGaps(segments: readonly TranscriptSegment[], hasView: boolean): TranscriptGap[] {
  const gaps: TranscriptGap[] = [];
  let at = 0;
  segments.forEach((segment, index) => {
    const above = segments[index - 1];
    if (above) {
      const unjoinable = above.end === true || segment.start === true;
      gaps.push({ at, ...gapEdges(above, segment), unjoinable });
    }
    at += segment.items.length;
  });
  const last = segments.at(-1);
  if (!hasView && last && !last.end) gaps.push({ at, ...gapEdges(last), unjoinable: false });
  return gaps;
}

// A body lives while its item is loaded.
function pruneBodyCache(sessionId: string, items: readonly SessionProductItem[]): void {
  const cache = bodies.get(sessionId);
  if (!cache?.size) return;
  const loaded = new Set(items.map((item) => item.id));
  for (const id of cache.keys()) if (!loaded.has(id)) cache.delete(id);
}

function publish(
  sessionId: string,
  view: SessionProductView | undefined,
  segments: readonly TranscriptSegment[],
  deferBodyNotification = false,
): void {
  const loaded = segments.flatMap((segment) => segment.items);
  pruneBodyCache(sessionId, loaded);
  transcripts.set(sessionId, {
    ...(view ? { view, epoch: view.epoch } : {}),
    segments,
    gaps: transcriptGaps(segments, view !== undefined),
    items: completeItems(sessionId, loaded),
  });
  // Keep completed bodies immediately readable, while coalescing their render
  // notifications. A cold history load can finish dozens of IPC reads together;
  // publishing every reply synchronously can exceed React's nested update limit.
  if (!deferBodyNotification || typeof requestAnimationFrame !== 'function') {
    notifyListeners();
    return;
  }
  if (pendingBodyNotification !== undefined) return;
  pendingBodyNotification = requestAnimationFrame(() => {
    pendingBodyNotification = undefined;
    notifyListeners();
  });
}
export function productTranscriptSnapshot(sessionId: string | null): ProductTranscript | undefined {
  return sessionId ? transcripts.get(sessionId) : undefined;
}
/** Returns true when a new epoch replaced the transcript: its saved pages must be read again. */
export function replaceProductSessionView(view: SessionProductView): boolean {
  const previous = transcripts.get(view.sessionId);
  // A new epoch is another conversation (rewind, branch, Host restart).
  const sameEpoch = previous?.epoch === undefined || previous.epoch === view.epoch;
  if (
    sameEpoch &&
    previous?.view?.runtimeId === view.runtimeId &&
    previous.view.revision >= view.revision
  )
    return false;
  if (!sameEpoch) bodies.delete(view.sessionId);
  publish(
    view.sessionId,
    view,
    sameEpoch ? viewSegments(previous?.segments ?? [], view) : [{ items: view.items }],
  );
  return !sameEpoch;
}
/** Installs a saved page read while `epoch` was current; returns false when it no longer fits. */
export function installProductHistoryPage(
  sessionId: string,
  page: ProductHistoryPage,
  placement: ProductHistoryPlacement,
  epoch: string | undefined,
): boolean {
  const previous = transcripts.get(sessionId);
  if (previous?.epoch !== epoch) return false;
  const view = previous?.view;
  const loaded = previous?.segments ?? [];
  const segments = placement !== 'rebuild' ? loaded : view ? [{ items: view.items }] : [];
  const placed =
    typeof placement === 'object'
      ? placeCursorPage(segments, page, placement)
      : placeOverlappingPage(segments, page, placement !== 'around', view !== undefined);
  if (!placed) return false;
  const tail = placed.at(-1);
  const items = view && tail && overlayView(tail.items, view);
  if (tail && items) placed[placed.length - 1] = { ...tail, items };
  publish(sessionId, view, placed);
  return true;
}
/** The saved conversation changed under its cursors: keep what was read, read by id from now on. */
export function forgetProductHistoryCursors(sessionId: string): void {
  const previous = transcripts.get(sessionId);
  if (!previous) return;
  const segments = previous.segments.map(
    ({ olderCursor: _older, newerCursor: _newer, ...segment }) => segment,
  );
  publish(sessionId, previous.view, segments);
}
export function installProductItemContent(
  sessionId: string,
  item: SessionProductItem,
  part: 'text' | 'input',
  text: string,
): void {
  const previous = transcripts.get(sessionId);
  const key = productItemBodyKey(item, part);
  if (!previous?.items.some((current) => productItemBodyKey(current, part) === key)) return;
  const cache = bodies.get(sessionId) ?? new Map<string, Map<string, string>>();
  const read = cache.get(item.id) ?? new Map<string, string>();
  read.set(key, text);
  cache.set(item.id, read);
  bodies.set(sessionId, cache);
  publish(sessionId, previous.view, previous.segments, true);
}
export function resetProductSessionViews(sessionId?: string): void {
  if (sessionId) {
    transcripts.delete(sessionId);
    bodies.delete(sessionId);
  } else {
    transcripts.clear();
    bodies.clear();
  }
  notifyListeners();
}
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export function useProductSessionTranscript(
  sessionId: string | null,
): ProductTranscript | undefined {
  const read = () => productTranscriptSnapshot(sessionId);
  return useSyncExternalStore(subscribe, read, read);
}
/**
 * A value derived from a Session's transcript. `select` gets its last value back: returning it
 * unchanged keeps the component from re-rendering on transcript frames it does not care about.
 */
export function useProductTranscriptSelector<T>(
  sessionId: string | null,
  select: (transcript: ProductTranscript | undefined, previous: T | undefined) => T,
): T {
  const last = useRef<
    { sessionId: string | null; transcript?: ProductTranscript; value: T } | undefined
  >(undefined);
  const read = (): T => {
    const transcript = productTranscriptSnapshot(sessionId);
    const cached = last.current;
    if (cached?.sessionId === sessionId && cached.transcript === transcript) return cached.value;
    const value = select(transcript, cached?.sessionId === sessionId ? cached.value : undefined);
    last.current = { sessionId, transcript, value };
    return value;
  };
  return useSyncExternalStore(subscribe, read, read);
}
