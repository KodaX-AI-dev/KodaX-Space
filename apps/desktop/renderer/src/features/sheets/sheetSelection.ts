import { create } from 'zustand';

/** The workbook someone has open and can edit. */
export interface SheetView {
  readonly sessionId: string;
  readonly artifactId: string;
  readonly version: number;
  /** The table in front. */
  readonly tab: { readonly id: string; readonly name: string };
  /** Nothing is filled in yet, there is only a plan. */
  readonly planning?: true;
}
/** The cells they have selected, for the agent to see; never an instruction. */
export interface SheetPicked {
  readonly range: string;
  /** What is in the first of them. */
  readonly words: string;
  /** The chart that is picked instead of cells. */
  readonly chart?: string;
}
export interface SheetContext extends SheetView {
  readonly picked: SheetPicked | null;
}

export const useSheetSelection = create<{
  readonly view: SheetView | null;
  readonly picked: SheetPicked | null;
}>()(() => ({ view: null, picked: null }));

export function sheetContext(sessionId: string): SheetContext | null {
  const { view, picked } = useSheetSelection.getState();
  return view?.sessionId === sessionId ? { ...view, picked } : null;
}

/** Tells the agent which workbook is open and what is selected in it, quoted as data. */
export function sheetContextPrompt({
  artifactId,
  version,
  tab,
  picked,
  planning,
}: SheetContext): string {
  const quoted = (text: string): string => JSON.stringify(text).replaceAll('<', '\\u003c');
  const where = picked ? (picked.chart ? `chart:${picked.chart}` : picked.range) : 'none';
  return [
    '<sheet_selection>',
    `artifactId=${artifactId} version=${version} tab=${tab.id} range=${where}`,
    `name=${quoted(tab.name)}`,
    `cells=${quoted(picked?.words.slice(0, 1600) ?? '')}`,
    planning
      ? 'The plan of this workbook is in front of the user and nothing of it is filled in. Read it with read_sheet; they may have changed it. Change it with update_sheet (plan, add_tab, remove_tab, rename_tab), and only when they say it is fine, {op:"start"}.'
      : picked
        ? 'The user selected this; their message is about nothing else. Change only it, with update_sheet, unless what they ask for plainly needs cells beside it.'
        : 'The user has this workbook open in the editor. "Here" and "this table" mean the table named above. Their message may just as well be about something else.',
    '</sheet_selection>',
  ].join('\n');
}

/** Where a message pointed in a workbook, as kept in the transcript. */
export interface SheetReference {
  readonly cells: string;
}

const SELECTION_BLOCK =
  /\n\n<sheet_selection>\nartifactId=\S+ version=\d+ tab=\S+ range=(\S+)\nname=("[^\n]*")\ncells=("[^\n]*")\n[^<]*<\/sheet_selection>/;

/** Separates what the user typed from what was sent along with it. */
export function splitSheetSelection(text: string): {
  readonly text: string;
  readonly about?: SheetReference;
} {
  const match = SELECTION_BLOCK.exec(text);
  if (!match) return { text };
  const said = text.replace(match[0], '');
  const [, range, name] = match;
  if (range === 'none') return { text: said };
  const tab = JSON.parse(name!) as string;
  return { text: said, about: { cells: range!.startsWith('chart:') ? tab : `${tab} ${range}` } };
}
