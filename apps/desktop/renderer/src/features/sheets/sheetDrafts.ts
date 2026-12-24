// The workbooks open for editing in this window: what of them has been stored, what has not, and
// what can be undone. An edit is a list of changes, the same kind the agent makes, so when a save
// finds a newer version the unsaved ones are put on top of that one.

import { create } from 'zustand';
import {
  applySheetChanges,
  bookText,
  cellName,
  parseBook,
  parseCell,
  SHEET_IN_THE_MAKING,
  SheetChangeError,
  withTabFrom,
  type LooseCell,
  type SheetBook,
  type SheetCell,
  type SheetChange,
  type SheetTab,
} from '@kodax-space/space-ipc-schema';
import { translateMessage } from '../../i18n/I18nProvider.js';
import { pushToast } from '../../store/toastStore.js';
import { HAND_EDIT } from '../slides/deckDrafts.js';

/** What the agent has changed and nobody has gone over yet. */
export interface SheetChanged {
  /** The workbook before the first of these changes. */
  readonly before: SheetBook;
  /** The changed cells by table; null when rows or columns came or went as well. */
  readonly tabs: Readonly<Record<string, readonly string[] | null>>;
}

export interface SheetDraft {
  readonly sessionId: string;
  readonly book: SheetBook;
  /** The stored version this workbook is, or was made from. */
  readonly version: number;
  readonly changed: SheetChanged | null;
  /** The table the agent has just filled in for the first time. */
  readonly arrived: { readonly tab: string; readonly turn: number } | null;
  readonly past: readonly SheetBook[];
  readonly future: readonly SheetBook[];
}

type Step = readonly SheetChange[] | { readonly back: SheetBook; readonly tabs: readonly string[] };
interface Sitting {
  /** The version this sitting wrote and may still write into. */
  own: number | null;
  agentWorking: boolean;
  unsaved: readonly Step[];
  whole: boolean;
  saving: Promise<void> | null;
  /** How often the rows and columns of each table had moved in the version last seen or stored. */
  shapes: ReadonlyMap<string, number>;
}

export const useSheetDrafts = create<{ readonly drafts: Readonly<Record<string, SheetDraft>> }>(
  () => ({ drafts: {} }),
);
const sittings = new Map<string, Sitting>();
const MAX_UNDO = 100;

const shapesOf = (book: SheetBook): ReadonlyMap<string, number> =>
  new Map(book.tabs.map((tab) => [tab.id, tab.shape]));

function sittingOf(id: string): Sitting {
  const known = sittings.get(id);
  if (known) return known;
  const sitting: Sitting = {
    ...{ own: null, agentWorking: false, unsaved: [], whole: false, saving: null },
    shapes: new Map(),
  };
  sittings.set(id, sitting);
  return sitting;
}

const draftOf = (id: string): SheetDraft | undefined => useSheetDrafts.getState().drafts[id];
const put = (id: string, draft: SheetDraft): void =>
  useSheetDrafts.setState(({ drafts }) => ({ drafts: { ...drafts, [id]: draft } }));

const sameCell = (a: SheetCell | null | undefined, b: SheetCell | null | undefined): boolean =>
  a === b || (a?.v === b?.v && a?.f === b?.f);

/** The cells in which two states of a table differ; null when they cannot be laid over each other. */
export function changedCells(before: SheetTab, after: SheetTab): readonly string[] | null {
  if (before.shape !== after.shape) return null;
  const names: string[] = [];
  for (let r = 0; r < Math.max(before.cells.length, after.cells.length); r += 1) {
    const [was, is] = [before.cells[r] ?? [], after.cells[r] ?? []];
    if (was === is) continue;
    for (let c = 0; c < Math.max(was.length, is.length); c += 1)
      if (!sameCell(was[c], is[c])) names.push(cellName(r, c));
  }
  return names;
}

/** What the agent did to a workbook, for the person to go over. */
export function changesBetween(
  known: SheetBook,
  after: SheetBook,
  earlier: SheetChanged | null,
): SheetChanged | null {
  // While it is being made for the first time, what comes in is the making, not a change to it.
  if (known.tabs.some((tab) => tab.plan) || known.planning) return null;
  const before = earlier?.before ?? known;
  const tabs = Object.fromEntries(
    after.tabs.flatMap((tab) => {
      const was = before.tabs.find((one) => one.id === tab.id);
      const cells = was ? changedCells(was, tab) : null;
      return cells === null || cells.length > 0 ? [[tab.id, cells]] : [];
    }),
  );
  return Object.keys(tabs).length > 0 ? { before, tabs } : null;
}

/** The table that has something in it now and had nothing before. */
function filledTab(before: SheetBook, after: SheetBook): string | null {
  const known = new Map(before.tabs.map((tab) => [tab.id, tab]));
  const filled = after.tabs.find((tab) => {
    const was = known.get(tab.id);
    return tab.cells.length > 0 && (!was || was.cells.length === 0);
  });
  return filled?.id ?? null;
}

let turns = 0;
function takeOver(known: SheetDraft, book: SheetBook, version: number): SheetDraft {
  const filled = filledTab(known.book, book);
  return {
    ...known,
    ...{ book, version },
    changed: changesBetween(known.book, book, known.changed),
    arrived: filled ? { tab: filled, turn: (turns += 1) } : null,
    // What the agent did can be undone like anything else.
    past: [...known.past, known.book].slice(-MAX_UNDO),
    future: [],
  };
}

/** Takes over what is stored, unless this window knows something newer. */
export function openBook(id: string, sessionId: string, version: number, content: string): void {
  const sitting = sittingOf(id);
  const known = draftOf(id);
  if (known && (version < known.version || sitting.unsaved.length > 0 || sitting.saving)) return;
  if (known && version === known.version) return;
  const book = parseBook(content);
  if (!book) return;
  sitting.own = null;
  sitting.shapes = shapesOf(book);
  put(
    id,
    known
      ? takeOver(known, book, version)
      : {
          ...{ sessionId, book, version, changed: null },
          ...{ arrived: null, past: [], future: [] },
        },
  );
}

export function setAgentCounting(id: string, working: boolean): void {
  const sitting = sittingOf(id);
  sitting.agentWorking = working;
  if (working) sitting.own = null;
}

/** Ends the sitting, such as when the workbook is closed: the next edit starts a new version. */
export function endCounting(id: string): void {
  sittingOf(id).own = null;
}

const doStep = (book: SheetBook, step: Step): SheetBook =>
  'back' in step
    ? step.tabs.reduce((now, tab) => withTabFrom(now, step.back, tab), book)
    : applySheetChanges(book, step);

/** Someone else saved first: their version, with the unsaved edits on top where they still apply. */
async function catchUp(bridge: KodaXSpaceBridge, id: string, unsaved: readonly Step[]) {
  const latest = await bridge.invoke('artifact.read', { id });
  const book = latest.ok ? parseBook(latest.data.content ?? '') : null;
  if (!latest.ok || !book)
    throw new Error(latest.ok ? 'unreadable workbook' : latest.error.message);
  const sitting = sittingOf(id);
  const known = draftOf(id)!;
  sitting.own = null;
  sitting.unsaved = [];
  const lost = (): void => {
    put(id, takeOver(known, book, latest.data.version));
    pushToast(translateMessage('sheets.replaced'), 'info');
  };
  if (sitting.whole) {
    sitting.whole = false;
    return lost();
  }
  // Rows that came or went meanwhile make the addresses of the unsaved edits those of other cells.
  const { shapes } = sitting;
  sitting.shapes = shapesOf(book);
  const moved = book.tabs.some((tab) => (shapes.get(tab.id) ?? tab.shape) !== tab.shape);
  if (moved) return lost();
  try {
    const merged = unsaved.reduce(doStep, book);
    // What was typed is in both, and so is not among what the agent changed.
    put(id, takeOver(known, merged, latest.data.version));
    sitting.unsaved = unsaved;
  } catch (error) {
    if (!(error instanceof SheetChangeError)) throw error;
    lost();
  }
}

async function save(id: string): Promise<void> {
  const bridge = window.kodaxSpace;
  const sitting = sittingOf(id);
  while (bridge && (sitting.unsaved.length > 0 || sitting.whole)) {
    const sent = sitting.unsaved;
    const { sessionId, book, version } = draftOf(id)!;
    sitting.unsaved = [];
    try {
      const result = await bridge.invoke('artifact.create', {
        id,
        sessionId,
        surface: 'partner',
        kind: 'sheet',
        title: book.title,
        content: bookText(book),
        // Until it is whole, no version is one to go back to.
        summary: book.tabs.some((tab) => tab.plan) ? SHEET_IN_THE_MAKING : HAND_EDIT,
        baseVersion: version,
        amend: sitting.own === version && !sitting.agentWorking,
      });
      if (!result.ok) throw new Error(result.error.message);
      if (result.data.outdated) {
        await catchUp(bridge, id, [...sent, ...sitting.unsaved]);
        continue;
      }
      sitting.whole = false;
      sitting.own = result.data.version;
      sitting.shapes = shapesOf(book);
      put(id, { ...draftOf(id)!, version: result.data.version });
    } catch (error) {
      // Kept, so the next edit tries again with everything.
      sitting.unsaved = [...sent, ...sitting.unsaved];
      console.warn('[sheets] an edit by hand was not saved', error);
      pushToast(translateMessage('slides.edit.notSaved'), 'error');
      return;
    }
  }
}

/** Typing comes cell by cell; a moment's wait stores a few of them at once. */
const WAIT = 350;
function startSaving(id: string): void {
  const sitting = sittingOf(id);
  if (sitting.saving) return;
  sitting.saving = new Promise<void>((resolve) => setTimeout(resolve, WAIT))
    .then(() => save(id))
    .finally(() => {
      sitting.saving = null;
    });
}

/** What someone has gone over by editing it needs no more going over. */
function without(
  changed: SheetChanged | null,
  book: SheetBook,
  now: SheetBook,
): SheetChanged | null {
  if (!changed) return null;
  const tabs = Object.fromEntries(
    Object.entries(changed.tabs).flatMap(([id, cells]): [string, readonly string[] | null][] => {
      const [was, is] = [book, now].map((one) => one.tabs.find((tab) => tab.id === id));
      if (!was || !is) return [];
      const touched = changedCells(was, is);
      if (touched === null || cells === null) return [[id, null]];
      const rest = cells.filter((cell) => !touched.includes(cell));
      return rest.length > 0 ? [[id, rest]] : [];
    }),
  );
  return Object.keys(tabs).length > 0 ? { ...changed, tabs } : null;
}

/** The words why a change was refused, or null when it was made. */
export function changeBook(
  id: string,
  asked: readonly SheetChange[],
  /** What has to follow from it, such as room for a longer number; undone together with it. */
  after?: (book: SheetBook) => readonly SheetChange[],
): string | null {
  const draft = draftOf(id);
  if (!draft) return null;
  try {
    const made = applySheetChanges(draft.book, asked);
    const more = after?.(made) ?? [];
    const book = more.length > 0 ? applySheetChanges(made, more) : made;
    const sitting = sittingOf(id);
    sitting.unsaved = [...sitting.unsaved, [...asked, ...more]];
    put(id, {
      ...draft,
      book,
      changed: without(draft.changed, draft.book, book),
      arrived: null,
      past: [...draft.past, draft.book].slice(-MAX_UNDO),
      future: [],
    });
    startSaving(id);
    return null;
  } catch (error) {
    if (!(error instanceof SheetChangeError)) throw error;
    return error.message;
  }
}

/** Another state of the workbook, as changes to those of its tables that differ. */
function goTo(
  id: string,
  book: SheetBook,
  past: readonly SheetBook[],
  future: readonly SheetBook[],
) {
  const draft = draftOf(id)!;
  const sitting = sittingOf(id);
  const known = new Map(draft.book.tabs.map((tab) => [tab.id, tab]));
  const isSameList =
    book.tabs.length === draft.book.tabs.length &&
    book.tabs.every((tab, at) => draft.book.tabs[at]!.id === tab.id);
  const { tabs: _tabs, looks: _looks, ...rest } = book;
  const { tabs: _before, looks: _worn, ...now } = draft.book;
  if (isSameList && JSON.stringify(rest) === JSON.stringify(now)) {
    const tabs = book.tabs.filter((tab) => known.get(tab.id) !== tab).map((tab) => tab.id);
    sitting.unsaved = [...sitting.unsaved, { back: book, tabs }];
  } else sitting.whole = true;
  put(id, { ...draft, book, past, future, arrived: null, changed: null });
  startSaving(id);
}

export function undoBook(id: string): void {
  const draft = draftOf(id);
  const before = draft?.past.at(-1);
  if (before) goTo(id, before, draft!.past.slice(0, -1), [draft!.book, ...draft!.future]);
}
export function redoBook(id: string): void {
  const draft = draftOf(id);
  const [next, ...future] = draft?.future ?? [];
  if (next) goTo(id, next, [...draft!.past, draft!.book], future);
}

/** The person has gone over what the agent changed. */
export function acceptSheet(id: string): void {
  const draft = draftOf(id);
  if (draft) put(id, { ...draft, changed: null });
}

export const looseCell = (book: SheetBook, cell: SheetCell | null | undefined): LooseCell | null =>
  cell
    ? {
        ...(cell.v === undefined ? {} : { v: cell.v }),
        ...(cell.f === undefined ? {} : { f: cell.f }),
        ...(cell.l ? { look: book.looks[cell.l]! } : {}),
      }
    : null;

/** Puts cells back to what they were before the agent changed them: one, or all of them. */
export function putBack(id: string, only?: { readonly tab: string; readonly cell: string }): void {
  const draft = draftOf(id);
  if (!draft?.changed) return;
  const { before, tabs } = draft.changed;
  const steps: Step[] = [];
  const changes: SheetChange[] = [];
  for (const [tab, cells] of Object.entries(tabs)) {
    if (only && only.tab !== tab) continue;
    const was = before.tabs.find((one) => one.id === tab);
    if (cells === null) {
      if (was) steps.push({ back: before, tabs: [tab] });
      else changes.push({ op: 'remove_tab', tab });
      continue;
    }
    for (const cell of only ? cells.filter((one) => one === only.cell) : cells) {
      const { r, c } = parseCell(cell)!;
      changes.push({ op: 'put', tab, at: cell, cells: [[looseCell(before, was!.cells[r]?.[c])]] });
    }
  }
  const all: Step[] = changes.length > 0 ? [...steps, changes] : steps;
  const book = all.reduce(doStep, draft.book);
  const sitting = sittingOf(id);
  sitting.unsaved = [...sitting.unsaved, ...all];
  put(id, {
    ...draft,
    book,
    changed: only ? without(draft.changed, draft.book, book) : null,
    past: [...draft.past, draft.book].slice(-MAX_UNDO),
    future: [],
  });
  startSaving(id);
}

/** Makes an earlier version the current one again. */
export function restoreBook(id: string, book: SheetBook): void {
  const draft = draftOf(id);
  if (draft) goTo(id, book, [...draft.past, draft.book].slice(-MAX_UNDO), []);
}

/** Resolves when everything edited so far has been stored, so an export has it. */
export async function bookSaved(id: string): Promise<void> {
  await sittings.get(id)?.saving;
}
