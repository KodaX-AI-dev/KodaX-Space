import { create } from 'zustand';

/** The document someone has open and can write in. */
export interface DocView {
  readonly sessionId: string;
  readonly artifactId: string;
  readonly version: number;
  /** Nothing is written yet, there is only an outline. */
  readonly planning?: true;
}
/** What they have marked: some words, or whole blocks. For the agent to see; never an instruction. */
export interface DocPick {
  readonly blocks: readonly string[];
  readonly words: string;
  /** Not marked, but where the caret is, for something to be written; the words are those before. */
  readonly here?: true;
}
export interface DocContext extends DocView {
  readonly picked: DocPick | null;
}

export const useDocSelection = create<{
  readonly view: DocView | null;
  readonly picked: DocPick | null;
}>()(() => ({ view: null, picked: null }));

export function docContext(sessionId: string): DocContext | null {
  const { view, picked } = useDocSelection.getState();
  return view?.sessionId === sessionId ? { ...view, picked } : null;
}

/** Tells the agent which document is open and what is marked in it, quoted as data. */
export function docContextPrompt({ artifactId, version, picked, planning }: DocContext): string {
  const quoted = JSON.stringify(picked?.words.slice(0, 1600) ?? '').replaceAll('<', '\\u003c');
  return [
    '<doc_selection>',
    `artifactId=${artifactId} version=${version} blocks=${picked?.blocks.join(',') || 'none'}`,
    `words=${quoted}`,
    planning
      ? 'The outline of this document is in front of the user and nothing of it is written. Read it with read_doc; they may have changed it. Change it with update_doc, and only when they say it is fine, {op:"start"}.'
      : picked?.here
        ? 'The caret is on this empty line, behind these words, and their message says what to write there. Put it in the place of the line with update_doc {op:"write"}, and change nothing else.'
        : picked
          ? 'The user marked these words; their message is about nothing else. Change only them, with update_doc.'
          : 'The user has this document open in the editor, with nothing marked. "Here" and "this document" mean it. Their message may just as well be about something else.',
    '</doc_selection>',
  ].join('\n');
}

/** Where a message pointed in a document, as kept in the transcript. */
export interface DocReference {
  readonly words: string;
}

const SELECTION_BLOCK =
  /\n\n<doc_selection>\nartifactId=\S+ version=\d+ blocks=(\S+)\nwords=("[^\n]*")\n[^<]*<\/doc_selection>/;

/** Separates what the user typed from what was sent along with it. */
export function splitDocSelection(text: string): {
  readonly text: string;
  readonly about?: DocReference;
} {
  const match = SELECTION_BLOCK.exec(text);
  if (!match) return { text };
  const said = text.replace(match[0], '');
  if (match[1] === 'none') return { text: said };
  return { text: said, about: { words: JSON.parse(match[2]!) as string } };
}
