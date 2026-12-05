// Navigation bridge from chat [[wikilink]] clicks to the Wiki viewer (F154 T4).

import { create } from 'zustand';
import { translateMessage } from '../../i18n/I18nProvider.js';
import { useAppStore } from '../../store/appStore.js';
import { pushToast } from '../../store/toastStore.js';

export const OPEN_WIKI_PANEL_EVENT = 'kodax-space.wiki.open';

export interface WikiPageTarget {
  readonly wikiId: string;
  readonly relPath: string;
  readonly heading?: string;
}

export interface WikiPageNavigationRequest extends WikiPageTarget {
  readonly requestId: number;
}

interface WikiNavigationState {
  readonly pendingRequest: WikiPageNavigationRequest | null;
  requestOpenPage(target: WikiPageTarget): number;
  consumePendingRequest(requestId: number): void;
  reset(): void;
}

let nextWikiRequestId = 0;

export const useWikiNavigationStore = create<WikiNavigationState>((set) => ({
  pendingRequest: null,
  requestOpenPage(target) {
    const requestId = ++nextWikiRequestId;
    set({ pendingRequest: { ...target, requestId } });
    return requestId;
  },
  consumePendingRequest(requestId) {
    set((state) =>
      state.pendingRequest?.requestId === requestId ? { pendingRequest: null } : state,
    );
  },
  reset() {
    set({ pendingRequest: null });
  },
}));

export function openWikiPageInViewer(target: WikiPageTarget): void {
  useWikiNavigationStore.getState().requestOpenPage(target);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OPEN_WIKI_PANEL_EVENT));
  }
}

export async function openWikiLinkFromChat(target: string): Promise<void> {
  if (typeof window === 'undefined') return;
  const bridge = window.kodaxSpace;
  if (!bridge) return;

  const projectRoot = useAppStore.getState().currentProjectPath;
  try {
    const res = await bridge.invoke('wiki.resolveLink', {
      target,
      ...(projectRoot ? { projectRoot } : {}),
    });
    if (!res.ok) {
      pushToast(res.error.message, 'error');
      return;
    }
    if (res.data.resolved) {
      openWikiPageInViewer({
        wikiId: res.data.wikiId,
        relPath: res.data.relPath,
        ...(res.data.heading ? { heading: res.data.heading } : {}),
      });
      return;
    }
    pushToast(
      translateMessage('wiki.unresolvedLinkToast', { target: res.data.target }),
      'info',
    );
  } catch (error) {
    pushToast(error instanceof Error ? error.message : String(error), 'error');
  }
}
