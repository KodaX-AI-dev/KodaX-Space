// The documents open for writing in this window.
//
// The text editor holds the words while someone types; here is what of it has been stored, and what
// has not. Typing arrives as changes to blocks, the same kind the agent makes, so a document both
// are writing in is never overwritten: when a save finds a newer version, the unsaved changes are
// put on top of that one, and the editor is told to show the result.

import { create } from 'zustand';
import {
  applyDocChanges,
  DOC_IN_THE_MAKING,
  DocChangeError,
  parseDoc,
  sameBlock,
  type Doc,
  type DocBlock,
  type DocChange,
} from '@kodax-space/space-ipc-schema';
import { translateMessage } from '../../i18n/I18nProvider.js';
import { pushToast } from '../../store/toastStore.js';
import { HAND_EDIT } from '../slides/deckDrafts.js';

/** A block the agent has changed, as it was before; null when there was none. */
export type DocChanged = Readonly<Record<string, DocBlock | null>>;

export interface DocDraft {
  readonly sessionId: string;
  readonly doc: Doc;
  /** The stored version this document is, or was made from. */
  readonly version: number;
  /** Counts what did not come from the text editor, which then has to show it. */
  readonly turn: number;
  /** The blocks of the last turn that are the agent's: to be written out, or to light up. */
  readonly arrived: readonly string[];
  /** What the agent has changed and nobody has gone over yet. */
  readonly changed: DocChanged;
}

interface Sitting {
  /** The version this sitting wrote and may still write into. */
  own: number | null;
  /** Null until it has been said for the first time. */
  agentWorking: boolean | null;
  /** The agent has only just made it and is still at it: what comes in is the making. */
  isBeingMade: boolean;
  unsaved: readonly DocChange[] | 'whole' | null;
  saving: Promise<void> | null;
  /** Hands over what has been typed since the last time. */
  flush: (() => void) | null;
}

export const useDocDrafts = create<{ readonly drafts: Readonly<Record<string, DocDraft>> }>(() => ({
  drafts: {},
}));
const sittings = new Map<string, Sitting>();

function sittingOf(id: string): Sitting {
  const known = sittings.get(id);
  if (known) return known;
  const sitting: Sitting = {
    ...{ own: null, agentWorking: null, isBeingMade: false },
    ...{ unsaved: null, saving: null, flush: null },
  };
  sittings.set(id, sitting);
  return sitting;
}

const draftOf = (id: string): DocDraft | undefined => useDocDrafts.getState().drafts[id];
const put = (id: string, draft: DocDraft): void =>
  useDocDrafts.setState(({ drafts }) => ({ drafts: { ...drafts, [id]: draft } }));

/**
 * What the agent did to a document, for the person to go over. `earlier` is what they have not gone
 * over yet: the agent may change a document several times in one answer.
 */
export function changedBlocks(before: Doc, after: Doc, earlier: DocChanged = {}): DocChanged {
  const known = new Map(before.blocks.map((block) => [block.id, block]));
  // While it is being written for the first time, what comes in is the writing, not a change to it.
  const making = before.blocks.some((block) => block.type === 'pending');
  return Object.fromEntries(
    after.blocks.flatMap((block) => {
      const was = known.get(block.id);
      const first = block.id in earlier ? earlier[block.id]! : (was ?? null);
      if (first && sameBlock(first, block)) return [];
      if (block.id in earlier) return [[block.id, first]];
      if (was && sameBlock(was, block)) return [];
      if (block.type === 'pending' || was?.type === 'pending' || (!was && making)) return [];
      return [[block.id, first]];
    }),
  );
}

function arrivedBlocks(before: Doc, after: Doc): readonly string[] {
  const known = new Map(before.blocks.map((block) => [block.id, block]));
  return after.blocks.flatMap((block) => {
    const was = known.get(block.id);
    return block.type === 'pending' || (was && sameBlock(was, block)) ? [] : [block.id];
  });
}

/** Typing sends the same block again and again; only its last state has to be kept. */
function joined(first: Sitting['unsaved'], second: Sitting['unsaved']): Sitting['unsaved'] {
  if (first === 'whole' || second === 'whole') return 'whole';
  const all = [...(first ?? [])];
  for (const change of second ?? []) {
    const last = all.at(-1);
    const again =
      change.op === 'put' &&
      change.after === undefined &&
      last?.op === 'put' &&
      last.block.id === change.block.id;
    if (again) all[all.length - 1] = { ...last, block: change.block };
    else all.push(change);
  }
  return all;
}

/** The text editor of this document, while there is one. */
export function watchTyping(id: string, flush: () => void): () => void {
  const sitting = sittingOf(id);
  sitting.flush = flush;
  return () => {
    if (sitting.flush === flush) sitting.flush = null;
  };
}

/** Takes over what is stored, unless this window knows something newer. */
export function openDoc(id: string, sessionId: string, version: number, content: string): void {
  const sitting = sittingOf(id);
  if (draftOf(id)) sitting.flush?.();
  const known = draftOf(id);
  if (known && (version < known.version || sitting.unsaved !== null || sitting.saving)) return;
  if (known && version === known.version && sitting.own === version) return;
  const doc = parseDoc(content);
  if (!doc) return;
  if (known && version === known.version && JSON.stringify(doc) === JSON.stringify(known.doc))
    return;
  sitting.own = null;
  put(id, {
    ...{ sessionId, doc, version, turn: (known?.turn ?? 0) + 1 },
    arrived: known ? arrivedBlocks(known.doc, doc) : [],
    changed: known ? changesTo(id, known, doc) : {},
  });
}
/** What the agent changed in it, once it has been made. */
const changesTo = (id: string, known: DocDraft, doc: Doc): DocChanged =>
  sittingOf(id).isBeingMade ? {} : changedBlocks(known.doc, doc, known.changed);

export function setAgentWriting(id: string, working: boolean): void {
  const sitting = sittingOf(id);
  // Its first version, seen while the agent is still at work.
  const isNew = sitting.agentWorking === null && draftOf(id)?.version === 1;
  sitting.isBeingMade = working && (isNew || sitting.isBeingMade);
  sitting.agentWorking = working;
  if (working) sitting.own = null;
}

/** Ends the sitting, such as when the document is closed: the next edit starts a new version. */
export function endWriting(id: string): void {
  sittingOf(id).own = null;
}

/** Someone else saved first: their version, with the unsaved edits on top where they still apply. */
async function catchUp(
  bridge: KodaXSpaceBridge,
  id: string,
  sent: Sitting['unsaved'],
): Promise<void> {
  const latest = await bridge.invoke('artifact.read', { id });
  const doc = latest.ok ? parseDoc(latest.data.content ?? '') : null;
  if (!latest.ok || !doc) throw new Error(latest.ok ? 'unreadable document' : latest.error.message);
  const sitting = sittingOf(id);
  const known = draftOf(id)!;
  // Also what was typed while the other version was on its way here.
  const unsaved = joined(sent, sitting.unsaved);
  const theirs: DocDraft = {
    ...known,
    ...{ doc, version: latest.data.version, turn: known.turn + 1 },
    arrived: arrivedBlocks(known.doc, doc),
    changed: changesTo(id, known, doc),
  };
  sitting.own = null;
  sitting.unsaved = null;
  if (Array.isArray(unsaved)) {
    try {
      const merged = applyDocChanges(doc, unsaved as readonly DocChange[]);
      // What was typed is in both, and so is not among what the agent changed.
      put(id, {
        ...theirs,
        doc: merged,
        arrived: arrivedBlocks(known.doc, merged),
        changed: changesTo(id, known, merged),
      });
      sitting.unsaved = unsaved;
      return;
    } catch (error) {
      if (!(error instanceof DocChangeError)) throw error;
    }
  }
  put(id, theirs);
  pushToast(translateMessage('docs.replaced'), 'info');
}

async function save(id: string): Promise<void> {
  const bridge = window.kodaxSpace;
  const sitting = sittingOf(id);
  while (bridge && sitting.unsaved !== null) {
    const sent = sitting.unsaved;
    const { sessionId, doc, version } = draftOf(id)!;
    sitting.unsaved = null;
    try {
      const result = await bridge.invoke('artifact.create', {
        id,
        sessionId,
        surface: 'partner',
        kind: 'doc',
        title: doc.title,
        content: JSON.stringify(doc),
        // Until it is whole, no version is one to go back to.
        summary: doc.blocks.some((block) => block.type === 'pending')
          ? DOC_IN_THE_MAKING
          : HAND_EDIT,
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
      console.warn('[docs] an edit by hand was not saved', error);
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

function apply(id: string, changes: readonly DocChange[], typed: boolean): Doc | null {
  const draft = draftOf(id);
  if (!draft) return null;
  try {
    const doc = applyDocChanges(draft.doc, changes);
    const sitting = sittingOf(id);
    sitting.unsaved = joined(sitting.unsaved, changes);
    const shown = typed || JSON.stringify(doc.blocks) === JSON.stringify(draft.doc.blocks);
    // What is typed over needs no more going over.
    const known = new Set(doc.blocks.map((block) => block.id));
    const touched = new Set(
      changes.flatMap((change) => (change.op === 'put' ? [change.block.id] : [])),
    );
    const changed = Object.fromEntries(
      Object.entries(draft.changed).filter(([block]) => known.has(block) && !touched.has(block)),
    );
    put(id, { ...draft, doc, changed, arrived: [], turn: draft.turn + (shown ? 0 : 1) });
    startSaving(id);
    return doc;
  } catch (error) {
    if (!(error instanceof DocChangeError)) throw error;
    pushToast(translateMessage('slides.edit.refused'), 'error');
    return null;
  }
}

/** What was typed: the editor shows it already. */
export const typeDoc = (id: string, changes: readonly DocChange[]): Doc | null =>
  apply(id, changes, true);

/** Changes from anywhere else, on top of what was typed so far. */
export function changeDoc(id: string, changes: readonly DocChange[]): Doc | null {
  sittingOf(id).flush?.();
  return apply(id, changes, false);
}

/** The person has gone over a change, or over all of them. */
export function acceptChanges(id: string, block?: string): void {
  const draft = draftOf(id);
  if (!draft) return;
  const changed =
    block === undefined
      ? {}
      : Object.fromEntries(Object.entries(draft.changed).filter(([known]) => known !== block));
  put(id, { ...draft, changed });
}

/** Puts a block back to what it was before the agent changed it. */
export function undoChange(id: string, block: string): void {
  const draft = draftOf(id);
  const before = draft?.changed[block];
  if (before === undefined) return;
  changeDoc(id, [before ? { op: 'put', block: before } : { op: 'remove', block }]);
}

/** Makes an earlier version the current one again. */
export function restoreDoc(id: string, doc: Doc): void {
  const draft = draftOf(id);
  if (!draft) return;
  sittingOf(id).unsaved = 'whole';
  put(id, { ...draft, doc, changed: {}, arrived: [], turn: draft.turn + 1 });
  startSaving(id);
}

/** Resolves when everything written by hand so far has been stored, so an export has it. */
export async function docSaved(id: string): Promise<void> {
  const sitting = sittings.get(id);
  sitting?.flush?.();
  await sitting?.saving;
}
