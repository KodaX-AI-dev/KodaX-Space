import { create } from 'zustand';

export type SearchMode = 'all' | 'titles' | 'body';
export interface SearchRequest {
  query: string;
  projectRoot?: string;
  mode: SearchMode;
}
interface Navigation {
  filter: string;
  recent: boolean;
  request: SearchRequest | null;
  jump: { sessionId: string; itemId: string; request: SearchRequest } | null;
}
export const useSearchNavigation = create<Navigation>(() => ({
  filter: '',
  recent: false,
  request: null,
  jump: null,
}));
export function openSessionSearch(projectRoot?: string): void {
  useSearchNavigation.setState({
    request: {
      query: useSearchNavigation.getState().filter,
      projectRoot,
      mode: projectRoot ? 'titles' : 'all',
    },
  });
}
