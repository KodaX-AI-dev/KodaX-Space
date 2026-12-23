import { create } from 'zustand';

/** The deck has the window to itself, with the conversation put aside. */
export const useDeckExpanded = create<{
  readonly expanded: boolean;
  readonly setExpanded: (expanded: boolean) => void;
}>()((set) => ({ expanded: false, setExpanded: (expanded) => set({ expanded }) }));
