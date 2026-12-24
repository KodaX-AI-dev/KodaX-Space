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
  /** The workbook as it would be without these changes: what is edited by hand is in it as well. */
  readonly before: SheetBook;
  /** The changed cells by table; null when rows or columns came or went as well. */
  readonly tabs: Readonly<Record<string, readonly string[] | null>>;
  /** Tables of the latter kind that were edited by hand since, which cannot be told apart. */
  readonly mixed: readonly string[];
}
/** A state to go back to, with what was still to be gone over then. */
type Moment = Pick<SheetDraft, 'book' | 'changed'>;

export interface SheetDraft {
  readonly sessionId: string;
  readonly book: SheetBook;
  /** The stored version this workbook is, or was made from. */
  readonly version: number;
  readonly changed: SheetChanged | null;
  /** The table the agent has just filled in for the first time. */
  readonly arrived: { readonly tab: string; readonly turn: number } | null;
  readonly past: readonly Moment[];
  readonly future: readonly Moment[];
}

type Step =
  | readonly SheetChange[]
  /** From one state to another, in these tables. */
  | { readonly from?: SheetBook; readonly back: SheetBook; readonly tabs: readonly string[] };
interface Sitting {
  /** The version this sitting wrote and may still write into. */
  own: number | null;
  /** Null until it has been said for the first time. */
  agentWorking: boolean | null;
  /** The agent has only just made it and is still at it: what comes in is the making. */
  isBeingMade: boolean;
  unsaved: readonly Step[];
  whole: boolean;
  saving: Promise<void> | null;
  /** Ends the wait for more to store. */
  hurry: (() => void) | null;
  failed: boolean;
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
    ...{ own: null, agentWorking: null, isBeingMade: false },
    ...{ unsaved: [], whole: false, saving: null },
    ...{ hurry: null, failed: false },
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
  const before = beforeBoth(known, earlier);
  const tabs = Object.fromEntries(
    after.tabs.flatMap((tab) => {
      const was = before.tabs.find((one) => one.id === tab.id);
      const cells = was ? changedCells(was, tab) : null;
      return cells === null || cells.length > 0 ? [[tab.id, cells]] : [];
    }),
  );
  const mixed = (earlier?.mixed ?? []).filter((id) => tabs[id] === null);
  return Object.keys(tabs).length > 0 ? { before, tabs, mixed } : null;
}
/** The workbook as it is known, but for what the agent had changed in it already. */
function beforeBoth(known: SheetBook, earlier: SheetChanged | null): SheetBook {
  if (!earlier) return known;
  const ids = Object.keys(earlier.tabs);
  const wasThere = (id: string): boolean => earlier.before.tabs.some((tab) => tab.id === id);
  const book = ids.reduce((now, id) => withTabFrom(now, earlier.before, id), known);
  return { ...book, tabs: book.tabs.filter(({ id }) => !ids.includes(id) || wasThere(id)) };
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

const withPast = ({ past, book, changed }: SheetDraft): readonly Moment[] =>
  [...past, { book, changed }].slice(-MAX_UNDO);

let turns = 0;
function takeOver(
  known: SheetDraft,
  book: SheetBook,
  version: number,
  isBeingMade: boolean,
): SheetDraft {
  const filled = filledTab(known.book, book);
  return {
    ...known,
    ...{ book, version },
    changed: isBeingMade ? null : changesBetween(known.book, book, known.changed),
    arrived: filled ? { tab: filled, turn: (turns += 1) } : null,
    // What the agent did can be undone like anything else.
    past: withPast(known),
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
      ? takeOver(known, book, version, sitting.isBeingMade)
      : {
          ...{ sessionId, book, version, changed: null },
          ...{ arrived: null, past: [], future: [] },
        },
  );
}

export function setAgentCounting(id: string, working: boolean): void {
  const sitting = sittingOf(id);
  // Its first version, seen while the agent is still at work.
  const isNew = sitting.agentWorking === null && draftOf(id)?.version === 1;
  sitting.isBeingMade = working && (isNew || sitting.isBeingMade);
  sitting.agentWorking = working;
  if (working) sitting.own = null;
}

/** Ends the sitting, such as when the workbook is closed: the next edit starts a new version. */
export function endCounting(id: string): void {
  sittingOf(id).own = null;
}

const doStep = (book: SheetBook, step: Step): SheetBook =>
  'back' in step
    ? step.tabs.reduce((now, tab) => withTabFrom(now, step.back, tab, step.from), book)
    : applySheetChanges(book, step);

/** Rows that came or went in a table make the addresses in a step those of other cells. */
function isAbout(step: Step, moved: readonly SheetTab[]): boolean {
  if ('back' in step) return moved.some(({ id }) => step.tabs.includes(id));
  const words = JSON.stringify(step);
  return moved.some(
    ({ id, name }) => step.some((one) => 'tab' in one && one.tab === id) || words.includes(name),
  );
}

/** Someone else saved first: their version, with the unsaved edits on top where they still apply. */
async function catchUp(
  bridge: KodaXSpaceBridge,
  id: string,
  sent: readonly Step[],
  whole: boolean,
): Promise<void> {
  const latest = await bridge.invoke('artifact.read', { id });
  const book = latest.ok ? parseBook(latest.data.content ?? '') : null;
  if (!latest.ok || !book)
    throw new Error(latest.ok ? 'unreadable workbook' : latest.error.message);
  const sitting = sittingOf(id);
  const known = draftOf(id)!;
  // Also what was typed while the other version was on its way here.
  const unsaved = [...sent, ...sitting.unsaved];
  const isWhole = whole || sitting.whole;
  const moved = book.tabs.filter(
    ({ id: tab, shape }) => (sitting.shapes.get(tab) ?? shape) !== shape,
  );
  Object.assign(sitting, { own: null, whole: false, shapes: shapesOf(book) });
  const kept: Step[] = [];
  let merged = book;
  for (const step of isWhole ? [] : unsaved) {
    if (isAbout(step, moved)) continue;
    try {
      merged = doStep(merged, step);
      kept.push(step);
    } catch (error) {
      if (!(error instanceof SheetChangeError)) throw error;
    }
  }
  sitting.unsaved = kept;
  // What was typed is in both, and so is not among what the agent changed.
  put(id, takeOver(known, merged, latest.data.version, sitting.isBeingMade));
  if (isWhole || kept.length < unsaved.length)
    pushToast(translateMessage('sheets.replaced'), 'info');
}

async function save(id: string): Promise<void> {
  const bridge = window.kodaxSpace;
  const sitting = sittingOf(id);
  while (bridge && (sitting.unsaved.length > 0 || sitting.whole)) {
    const { unsaved: sent, whole } = sitting;
    const { sessionId, book, version } = draftOf(id)!;
    Object.assign(sitting, { unsaved: [], whole: false });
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
        await catchUp(bridge, id, sent, whole);
        continue;
      }
      sitting.failed = false;
      sitting.own = result.data.version;
      sitting.shapes = shapesOf(book);
      put(id, { ...draftOf(id)!, version: result.data.version });
    } catch (error) {
      sitting.unsaved = [...sent, ...sitting.unsaved];
      sitting.whole ||= whole;
      console.warn('[sheets] an edit by hand was not saved', error);
      // Said once; it is tried again until it works, with everything edited since.
      if (!sitting.failed) pushToast(translateMessage('slides.edit.notSaved'), 'error');
      sitting.failed = true;
      setTimeout(() => startSaving(id), AGAIN);
      return;
    }
  }
}

/** Typing comes cell by cell; a moment's wait stores a few of them at once. */
const WAIT = 350;
const AGAIN = 5000;
function startSaving(id: string): void {
  const sitting = sittingOf(id);
  if (sitting.saving) return;
  sitting.saving = new Promise<void>((resolve) => {
    sitting.hurry = resolve;
    setTimeout(resolve, WAIT);
  })
    .then(() => save(id))
    .finally(() => {
      sitting.saving = null;
    });
}

/** What someone has gone over by editing it needs no more going over. */
function without(
  changed: SheetChanged | null,
  now: SheetBook,
  edits: readonly SheetChange[],
): SheetChanged | null {
  if (!changed) return null;
  let { before } = changed;
  const mixed = new Set(changed.mixed);
  // The same edits in the workbook without the agent's changes leave only those between the two.
  for (const edit of edits) {
    if (!('tab' in edit) || edit.op === 'comment') continue;
    const { tab } = edit;
    if (changed.tabs[tab] === null) mixed.add(tab);
    else if (before.tabs.some((one) => one.id === tab))
      try {
        before = applySheetChanges(before, [edit]);
      } catch (error) {
        if (!(error instanceof SheetChangeError)) throw error;
        mixed.add(tab);
      }
  }
  const tabs = Object.fromEntries(
    Object.entries(changed.tabs).flatMap(([id, cells]): [string, readonly string[] | null][] => {
      const [was, is] = [before, now].map((one) => one.tabs.find((tab) => tab.id === id));
      if (!is) return [];
      const left = cells && was && !mixed.has(id) ? changedCells(was, is) : null;
      return left?.length === 0 ? [] : [[id, left]];
    }),
  );
  const left = [...mixed].filter((id) => tabs[id] === null);
  return Object.keys(tabs).length > 0 ? { before, tabs, mixed: left } : null;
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
      changed: without(draft.changed, book, [...asked, ...more]),
      arrived: null,
      past: withPast(draft),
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
  { book, changed }: Moment,
  past: readonly Moment[],
  future: readonly Moment[],
): void {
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
    sitting.unsaved = [...sitting.unsaved, { from: draft.book, back: book, tabs }];
  } else sitting.whole = true;
  put(id, { ...draft, book, past, future, arrived: null, changed });
  startSaving(id);
}

export function undoBook(id: string): void {
  const draft = draftOf(id);
  const before = draft?.past.at(-1);
  if (before) goTo(id, before, draft!.past.slice(0, -1), [draft!, ...draft!.future]);
}
export function redoBook(id: string): void {
  const draft = draftOf(id);
  const [next, ...future] = draft?.future ?? [];
  if (next) goTo(id, next, withPast(draft!), future);
}

/** The person has gone over what the agent changed. */
export function acceptSheet(id: string): void {
  const draft = draftOf(id);
  if (!draft) return;
  // Undoing something else later does not bring it up again.
  const past = draft.past.map(({ book }) => ({ book, changed: null }));
  put(id, { ...draft, changed: null, past });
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
  const { before, tabs, mixed } = draft.changed;
  const steps: Step[] = [];
  const changes: SheetChange[] = [];
  for (const [tab, cells] of Object.entries(tabs)) {
    if ((only && only.tab !== tab) || mixed.includes(tab)) continue;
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
  // Taking such a table back would take along what was done by hand since.
  if (!only && mixed.length > 0) pushToast(translateMessage('sheets.change.mixed'), 'info', 6000);
  const all: Step[] = changes.length > 0 ? [...steps, changes] : steps;
  if (all.length === 0) return;
  const book = all.reduce(doStep, draft.book);
  const sitting = sittingOf(id);
  sitting.unsaved = [...sitting.unsaved, ...all];
  const rest = { before, mixed, tabs: Object.fromEntries(mixed.map((tab) => [tab, null])) };
  put(id, {
    ...draft,
    book,
    changed: only ? without(draft.changed, book, []) : mixed.length > 0 ? rest : null,
    past: withPast(draft),
    future: [],
  });
  startSaving(id);
}

/** Makes an earlier version the current one again. */
export function restoreBook(id: string, book: SheetBook): void {
  const draft = draftOf(id);
  if (draft) goTo(id, { book, changed: null }, withPast(draft), []);
}

/** Stores what has been edited so far at once, and says whether that worked. */
export async function bookSaved(id: string): Promise<boolean> {
  const sitting = sittings.get(id);
  if (!sitting) return true;
  if (sitting.unsaved.length > 0 || sitting.whole) startSaving(id);
  sitting.hurry?.();
  await sitting.saving;
  return sitting.unsaved.length === 0 && !sitting.whole;
}
