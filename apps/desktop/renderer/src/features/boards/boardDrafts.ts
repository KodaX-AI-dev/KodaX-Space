// The whiteboards open for editing by hand in this window.
//
// As with a deck, edits are the same addressed changes the agent makes: when a save finds a newer
// version, the unsaved edits are applied to that one. One sitting of editing is one version in the
// history; it ends when the agent starts working, because from then on it may have read that one.

import { create } from 'zustand';
import {
  applyBoardChanges,
  BoardChangeError,
  MAX_ARTIFACT_CONTENT_BYTES,
  parseBoard,
  SLIDES_IN_THE_MAKING,
  type Board,
  type BoardChange,
} from '@kodax-space/space-ipc-schema';
import { translateMessage } from '../../i18n/I18nProvider.js';
import { pushToast } from '../../store/toastStore.js';
import { HAND_EDIT } from '../slides/deckDrafts.js';

const MAX_HISTORY = 100;

export interface BoardDraft {
  readonly sessionId: string;
  readonly board: Board;
  /** The stored version this board is, or was made from. */
  readonly version: number;
  readonly past: readonly Board[];
  readonly future: readonly Board[];
  /** What the agent has just put on it or changed, by id. */
  readonly fresh: readonly string[];
}

function changedIn(before: Board, after: Board): readonly string[] {
  const known = new Map(before.items.map((item) => [item.id, JSON.stringify(item)]));
  return after.items.flatMap((item) =>
    known.get(item.id) === JSON.stringify(item) ? [] : [item.id],
  );
}

/** `whole` after an undo, which is not a list of edits. */
type Unsaved = readonly BoardChange[] | 'whole' | null;
interface Sitting {
  /** The version this sitting wrote and may still write into. */
  own: number | null;
  agentWorking: boolean;
  unsaved: Unsaved;
  saving: Promise<void> | null;
}

export const useBoardDrafts = create<{ readonly drafts: Readonly<Record<string, BoardDraft>> }>(
  () => ({ drafts: {} }),
);
const sittings = new Map<string, Sitting>();

function sittingOf(id: string): Sitting {
  const known = sittings.get(id);
  if (known) return known;
  const sitting: Sitting = { own: null, agentWorking: false, unsaved: null, saving: null };
  sittings.set(id, sitting);
  return sitting;
}

const draftOf = (id: string): BoardDraft | undefined => useBoardDrafts.getState().drafts[id];

function put(id: string, draft: BoardDraft): void {
  useBoardDrafts.setState(({ drafts }) => ({ drafts: { ...drafts, [id]: draft } }));
}

const withPast = (draft: BoardDraft, board: Board): BoardDraft => ({
  ...draft,
  board,
  past: [...draft.past.slice(1 - MAX_HISTORY), draft.board],
  future: [],
});

/** Takes over what is stored, unless this window knows something newer. */
export function openBoard(id: string, sessionId: string, version: number, content: string): void {
  const sitting = sittingOf(id);
  const known = draftOf(id);
  if (known && (version < known.version || sitting.unsaved !== null || sitting.saving)) return;
  if (known && version === known.version && sitting.own === version) return;
  const board = parseBoard(content);
  if (
    !board ||
    (known && JSON.stringify(board) === JSON.stringify(known.board) && version === known.version)
  )
    return;
  sitting.own = null;
  // Undo can go back over what the agent did too.
  put(
    id,
    known
      ? { ...withPast(known, board), version, fresh: changedIn(known.board, board) }
      : {
          ...{ sessionId, board, version, past: [], future: [] },
          // One still being made is new to whoever is watching, from its first part on.
          fresh: board.coming ? board.items.map((item) => item.id) : [],
        },
  );
}

/** It has been looked at, so what is new on it no longer is. */
export function seeBoard(id: string): void {
  const draft = draftOf(id);
  if (draft && draft.fresh.length > 0)
    useBoardDrafts.setState(({ drafts }) => ({
      drafts: { ...drafts, [id]: { ...draft, fresh: [] } },
    }));
}

export function setAgentWorking(id: string, working: boolean): void {
  const sitting = sittingOf(id);
  sitting.agentWorking = working;
  if (working) sitting.own = null;
}

/** Ends the sitting, such as when the board is closed: the next edit starts a new version. */
export function endSitting(id: string): void {
  sittingOf(id).own = null;
}

/** More than can be stored: it is refused right away, before anything is only in this window. */
const isTooLarge = (board: Board): boolean => {
  const content = JSON.stringify(board);
  return (
    content.length > MAX_ARTIFACT_CONTENT_BYTES / 4 &&
    new TextEncoder().encode(content).length > MAX_ARTIFACT_CONTENT_BYTES
  );
};

const joined = (first: Unsaved, second: Unsaved): Unsaved =>
  first === 'whole' || second === 'whole' ? 'whole' : [...(first ?? []), ...(second ?? [])];

/** Someone else saved first: their version, with the unsaved edits on top where they still apply. */
async function catchUp(bridge: KodaXSpaceBridge, id: string, sent: Unsaved): Promise<void> {
  const latest = await bridge.invoke('artifact.read', { id });
  const board = latest.ok ? parseBoard(latest.data.content ?? '') : null;
  if (!latest.ok || !board) throw new Error(latest.ok ? 'unreadable board' : latest.error.message);
  const sitting = sittingOf(id);
  const known = draftOf(id)!;
  // Also what was done while the other version was on its way here.
  const unsaved = joined(sent, sitting.unsaved);
  const theirs = {
    ...withPast(known, board),
    version: latest.data.version,
    fresh: changedIn(known.board, board),
  };
  sitting.own = null;
  sitting.unsaved = null;
  if (Array.isArray(unsaved)) {
    try {
      put(id, withPast(theirs, applyBoardChanges(board, unsaved as readonly BoardChange[])));
      sitting.unsaved = unsaved;
      return;
    } catch (error) {
      if (!(error instanceof BoardChangeError)) throw error;
    }
  }
  put(id, theirs);
  pushToast(translateMessage('boards.replaced'), 'info');
}

async function save(id: string): Promise<void> {
  const bridge = window.kodaxSpace;
  const sitting = sittingOf(id);
  while (bridge && sitting.unsaved !== null) {
    const sent = sitting.unsaved;
    const { sessionId, board, version } = draftOf(id)!;
    sitting.unsaved = null;
    try {
      const result = await bridge.invoke('artifact.create', {
        id,
        sessionId,
        surface: 'partner',
        kind: 'board',
        title: board.title,
        content: JSON.stringify(board),
        // Until it is whole, no version is one to go back to.
        summary: board.coming ? SLIDES_IN_THE_MAKING : HAND_EDIT,
        baseVersion: version,
        amend: sitting.own === version && !sitting.agentWorking,
      });
      if (!result.ok) throw new Error(result.error.message);
      if (result.data.outdated) {
        await catchUp(bridge, id, sent);
        continue;
      }
      sitting.own = result.data.version;
      put(id, { ...draftOf(id)!, version: result.data.version });
    } catch (error) {
      // Kept, so the next edit tries again with everything.
      sitting.unsaved = joined(sent, sitting.unsaved);
      console.warn('[boards] a hand edit was not saved', error);
      pushToast(translateMessage('slides.edit.notSaved'), 'error');
      return;
    }
  }
}

function startSaving(id: string): void {
  const sitting = sittingOf(id);
  if (sitting.saving) return;
  sitting.saving = save(id).finally(() => {
    sitting.saving = null;
  });
}

/** Applies edits and saves them. Null when they no longer fit the board, which is then left alone. */
export function changeBoard(
  id: string,
  changes: readonly BoardChange[],
  /** Belongs to the edit before it, and is undone with it. */
  isMore = false,
): Board | null {
  const draft = draftOf(id);
  if (!draft) return null;
  try {
    const board = applyBoardChanges(draft.board, changes);
    if (isTooLarge(board) && JSON.stringify(board).length > JSON.stringify(draft.board).length) {
      pushToast(translateMessage('boards.full'), 'error', 7000);
      return null;
    }
    const sitting = sittingOf(id);
    sitting.unsaved = joined(sitting.unsaved, changes);
    put(id, isMore ? { ...draft, board, future: [] } : withPast(draft, board));
    startSaving(id);
    return board;
  } catch (error) {
    if (!(error instanceof BoardChangeError)) throw error;
    pushToast(translateMessage('slides.edit.refused'), 'error');
    return null;
  }
}

function replace(id: string, next: BoardDraft): void {
  sittingOf(id).unsaved = 'whole';
  put(id, next);
  startSaving(id);
}

export function undoBoard(id: string): void {
  const draft = draftOf(id);
  const board = draft?.past.at(-1);
  if (draft && board)
    replace(id, {
      ...draft,
      board,
      past: draft.past.slice(0, -1),
      future: [draft.board, ...draft.future],
    });
}

export function redoBoard(id: string): void {
  const draft = draftOf(id);
  const board = draft?.future[0];
  if (draft && board)
    replace(id, {
      ...draft,
      board,
      past: [...draft.past, draft.board],
      future: draft.future.slice(1),
    });
}

/** Makes an earlier version the current one again; undo brings the newer one back. */
export function restoreBoard(id: string, board: Board): void {
  const draft = draftOf(id);
  if (draft) replace(id, withPast(draft, board));
}

/** Resolves when everything done by hand so far has been stored, so an export has it. */
export async function boardSaved(id: string): Promise<void> {
  await sittings.get(id)?.saving;
}
