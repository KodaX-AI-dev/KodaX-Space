import { create } from 'zustand';

/** The place in the row of the tabs that the tools for a whole work go to, while there is one. */
export const useDocHeader = create<{ readonly slot: HTMLElement | null }>(() => ({ slot: null }));
export const setDocHeader = (slot: HTMLElement | null): void => useDocHeader.setState({ slot });
