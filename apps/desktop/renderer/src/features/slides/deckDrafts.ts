// The decks open for editing by hand in this window.
//
// Edits are the same addressed changes the agent makes, so a deck both are working on is never
// overwritten: when a save finds a newer version, the unsaved edits are applied to that one. One
// sitting of editing is one version in the history; it ends when the agent starts working, because
// from then on the agent may have read that version.

import { create } from 'zustand';
import {
  applySlideChanges,
  parseSlideDeck,
  SlideChangeError,
  SLIDES_IN_THE_MAKING,
  type SlideChange,
  type SlideDeck,
} from '@kodax-space/space-ipc-schema';
import { translateMessage } from '../../i18n/I18nProvider.js';
import { pushToast } from '../../store/toastStore.js';
import { slideContentOf, useSlideSelection } from './slideSelection.js';

const MAX_HISTORY = 100;
/** Marks the versions made by hand in the history; shown in the user's language. */
export const HAND_EDIT = 'hand-edit';

export interface DeckDraft {
  readonly sessionId: string;
  readonly deck: SlideDeck;
  /** The stored version this deck is, or was made from. */
  readonly version: number;
  readonly past: readonly SlideDeck[];
  readonly future: readonly SlideDeck[];
  /** What the agent has just changed: page ids, and `page/element` on pages that were there. */
  readonly fresh: readonly string[];
}

function changedIn(before: SlideDeck, after: SlideDeck): readonly string[] {
  const known = new Map(before.pages.map((page) => [page.id, page]));
  return after.pages.flatMap((page) => {
    const was = known.get(page.id);
    if (!was) return [page.id];
    const same = new Set(was.elements.map((element) => JSON.stringify(element)));
    const changed = page.elements.filter((element) => !same.has(JSON.stringify(element)));
    const looks = was.tone !== page.tone || was.background !== page.background;
    return changed.length > 0 || looks || was.elements.length !== page.elements.length
      ? [page.id, ...changed.map((element) => `${page.id}/${element.id}`)]
      : [];
  });
}

/** `whole` after an undo, which is not a list of edits. */
type Unsaved = readonly SlideChange[] | 'whole' | null;
interface Sitting {
  /** The version this sitting wrote and may still write into. */
  own: number | null;
  agentWorking: boolean;
  unsaved: Unsaved;
  saving: Promise<void> | null;
}

export const useDeckDrafts = create<{ readonly drafts: Readonly<Record<string, DeckDraft>> }>(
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

const draftOf = (id: string): DeckDraft | undefined => useDeckDrafts.getState().drafts[id];

/** What is picked stays picked through an edit by hand, and says what is there now. */
function keepSelection(id: string, { deck, version }: DeckDraft): void {
  const { view, picked, look, pick } = useSlideSelection.getState();
  if (view?.artifactId !== id) return;
  const index = deck.pages.findIndex((page) => page.id === view.pageId);
  const page = deck.pages[index];
  if (!page) return;
  look({ ...view, version, pageNumber: index + 1 });
  if (picked.length > 0)
    pick(
      picked.flatMap((item) => {
        const element = page.elements.find((candidate) => candidate.id === item.id);
        return element ? [{ id: item.id, current: slideContentOf(element) }] : [];
      }),
    );
}

function put(id: string, draft: DeckDraft): void {
  useDeckDrafts.setState(({ drafts }) => ({ drafts: { ...drafts, [id]: draft } }));
  keepSelection(id, draft);
}

const withPast = (draft: DeckDraft, deck: SlideDeck): DeckDraft => ({
  ...draft,
  deck,
  past: [...draft.past.slice(1 - MAX_HISTORY), draft.deck],
  future: [],
});

/** Takes over what is stored, unless this window knows something newer. */
export function openDeck(id: string, sessionId: string, version: number, content: string): void {
  const sitting = sittingOf(id);
  const known = draftOf(id);
  if (known && (version < known.version || sitting.unsaved !== null || sitting.saving)) return;
  if (known && version === known.version && sitting.own === version) return;
  const deck = parseSlideDeck(content);
  if (
    !deck ||
    (known && JSON.stringify(deck) === JSON.stringify(known.deck) && version === known.version)
  )
    return;
  sitting.own = null;
  // The agent changed it: undo can go back over that too, and what was picked is done with.
  if (known) {
    const { view, pick } = useSlideSelection.getState();
    if (view?.artifactId === id) pick([]);
  }
  put(
    id,
    known
      ? { ...withPast(known, deck), version, fresh: changedIn(known.deck, deck) }
      : {
          ...{ sessionId, deck, version, past: [], future: [] },
          // A deck still being made is new to whoever is watching, from its first page on.
          fresh: deck.coming ? deck.pages.map((page) => page.id) : [],
        },
  );
}

/** The page has been looked at, so what is new on it no longer is. */
export function seePage(id: string, pageId: string): void {
  const draft = draftOf(id);
  const fresh = draft?.fresh.filter((key) => key !== pageId && !key.startsWith(`${pageId}/`));
  if (draft && fresh && fresh.length < draft.fresh.length)
    useDeckDrafts.setState(({ drafts }) => ({ drafts: { ...drafts, [id]: { ...draft, fresh } } }));
}

export function setAgentWorking(id: string, working: boolean): void {
  const sitting = sittingOf(id);
  sitting.agentWorking = working;
  if (working) sitting.own = null;
}

/** Ends the sitting, such as when the deck is closed: the next edit starts a new version. */
export function endSitting(id: string): void {
  sittingOf(id).own = null;
}

const joined = (first: Unsaved, second: Unsaved): Unsaved =>
  first === 'whole' || second === 'whole' ? 'whole' : [...(first ?? []), ...(second ?? [])];

/** Someone else saved first: their version, with the unsaved edits on top where they still apply. */
async function catchUp(bridge: KodaXSpaceBridge, id: string, sent: Unsaved): Promise<void> {
  const latest = await bridge.invoke('artifact.read', { id });
  const deck = latest.ok ? parseSlideDeck(latest.data.content ?? '') : null;
  if (!latest.ok || !deck) throw new Error(latest.ok ? 'unreadable deck' : latest.error.message);
  const sitting = sittingOf(id);
  const known = draftOf(id)!;
  // Also what was done while the other version was on its way here.
  const unsaved = joined(sent, sitting.unsaved);
  const theirs = {
    ...withPast(known, deck),
    version: latest.data.version,
    fresh: changedIn(known.deck, deck),
  };
  sitting.own = null;
  sitting.unsaved = null;
  if (Array.isArray(unsaved)) {
    try {
      put(id, withPast(theirs, applySlideChanges(deck, unsaved as readonly SlideChange[])));
      sitting.unsaved = unsaved;
      return;
    } catch (error) {
      if (!(error instanceof SlideChangeError)) throw error;
    }
  }
  put(id, theirs);
  pushToast(translateMessage('slides.edit.replaced'), 'info');
}

async function save(id: string): Promise<void> {
  const bridge = window.kodaxSpace;
  const sitting = sittingOf(id);
  while (bridge && sitting.unsaved !== null) {
    const sent = sitting.unsaved;
    const { sessionId, deck, version } = draftOf(id)!;
    sitting.unsaved = null;
    try {
      const result = await bridge.invoke('artifact.create', {
        id,
        sessionId,
        surface: 'partner',
        kind: 'slides',
        title: deck.title,
        content: JSON.stringify(deck),
        // Until it is whole, no version is one to go back to.
        summary: deck.coming ? SLIDES_IN_THE_MAKING : HAND_EDIT,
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
      console.warn('[slides] a hand edit was not saved', error);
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

/** Applies edits and saves them. Null when they no longer fit the deck, which is then left alone. */
export function changeDeck(id: string, changes: readonly SlideChange[]): SlideDeck | null {
  const draft = draftOf(id);
  if (!draft) return null;
  try {
    const deck = applySlideChanges(draft.deck, changes);
    const sitting = sittingOf(id);
    sitting.unsaved = joined(sitting.unsaved, changes);
    put(id, withPast(draft, deck));
    startSaving(id);
    return deck;
  } catch (error) {
    if (!(error instanceof SlideChangeError)) throw error;
    pushToast(translateMessage('slides.edit.refused'), 'error');
    return null;
  }
}

function replace(id: string, next: DeckDraft): void {
  sittingOf(id).unsaved = 'whole';
  put(id, next);
  startSaving(id);
}

export function undoDeck(id: string): void {
  const draft = draftOf(id);
  const deck = draft?.past.at(-1);
  if (draft && deck)
    replace(id, {
      ...draft,
      deck,
      past: draft.past.slice(0, -1),
      future: [draft.deck, ...draft.future],
    });
}

export function redoDeck(id: string): void {
  const draft = draftOf(id);
  const deck = draft?.future[0];
  if (draft && deck)
    replace(id, {
      ...draft,
      deck,
      past: [...draft.past, draft.deck],
      future: draft.future.slice(1),
    });
}

/** Makes an earlier version the current one again; undo brings the newer one back. */
export function restoreDeck(id: string, deck: SlideDeck): void {
  const draft = draftOf(id);
  if (draft) replace(id, withPast(draft, deck));
}

/** Resolves when everything done by hand so far has been stored, so an export has it. */
export async function deckSaved(id: string): Promise<void> {
  await sittings.get(id)?.saving;
}
