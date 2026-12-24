import { create } from 'zustand';

/** The place in the row of the tabs that a document's own tools go to, while there is one. */
export const useDocHeader = create<{ readonly slot: HTMLElement | null }>(() => ({ slot: null }));
export const setDocHeader = (slot: HTMLElement | null): void => useDocHeader.setState({ slot });
