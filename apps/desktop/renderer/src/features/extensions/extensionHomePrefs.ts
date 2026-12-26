import type {
  PushPayload,
  SpaceExtensionHomePrefsSnapshotT,
  SpaceExtensionSelectedHomeLayoutT,
  SpaceExtensionSurfaceHomePrefsT,
  Surface,
} from '@kodax-space/space-ipc-schema';

export interface HomePrefsApi {
  get(): Promise<SpaceExtensionHomePrefsSnapshotT>;
  set(
    surface: Surface,
    expectedRevision: number,
    selectedHomeLayout: SpaceExtensionSelectedHomeLayoutT | null,
  ): Promise<{
    readonly surfacePrefs: SpaceExtensionSurfaceHomePrefsT;
    readonly prefs: SpaceExtensionHomePrefsSnapshotT;
  }>;
  resetDefault(
    surface: Surface,
    expectedRevision: number,
  ): Promise<{
    readonly surfacePrefs: SpaceExtensionSurfaceHomePrefsT;
    readonly prefs: SpaceExtensionHomePrefsSnapshotT;
  }>;
  subscribe(listener: (payload: PushPayload<'extension.homePrefs.changed'>) => void): () => void;
}

export interface HomePrefsStoreSnapshot {
  readonly prefs: SpaceExtensionHomePrefsSnapshotT;
  readonly loading: boolean;
  readonly error: string | null;
}

export const EMPTY_HOME_PREFS: SpaceExtensionHomePrefsSnapshotT = {
  code: { surface: 'code', revision: 0, selectedHomeLayout: null },
  partner: { surface: 'partner', revision: 0, selectedHomeLayout: null },
};

/**
 * Renderer store for per-surface home preferences.
 * Ignores stale out-of-order push notifications and refreshes automatically after conflict errors.
 */
export function createHomePrefsStore(api: HomePrefsApi) {
  let snapshot: HomePrefsStoreSnapshot = {
    prefs: EMPTY_HOME_PREFS,
    loading: true,
    error: null,
  };
  let loadSeq = 0;
  const listeners = new Set<() => void>();

  const publish = (next: HomePrefsStoreSnapshot): void => {
    snapshot = next;
    for (const listener of listeners) listener();
  };

  const mergeIncoming = (
    incoming: SpaceExtensionHomePrefsSnapshotT,
    forceAll = false,
  ): SpaceExtensionHomePrefsSnapshotT => ({
    code:
      forceAll || incoming.code.revision >= snapshot.prefs.code.revision
        ? incoming.code
        : snapshot.prefs.code,
    partner:
      forceAll || incoming.partner.revision >= snapshot.prefs.partner.revision
        ? incoming.partner
        : snapshot.prefs.partner,
  });

  const refresh = async (): Promise<void> => {
    const seq = ++loadSeq;
    try {
      const prefs = await api.get();
      if (seq !== loadSeq) return;
      publish({ prefs: mergeIncoming(prefs, true), loading: false, error: null });
    } catch (error) {
      if (seq !== loadSeq) return;
      publish({
        ...snapshot,
        loading: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };

  return {
    getSnapshot: (): HomePrefsStoreSnapshot => snapshot,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    connect: (): (() => void) => {
      const unsubscribe = api.subscribe((payload) => {
        if (payload.revision < snapshot.prefs[payload.surface].revision) return;
        publish({
          prefs: mergeIncoming(payload.prefs, false),
          loading: false,
          error: null,
        });
      });
      void refresh();
      return () => {
        loadSeq += 1;
        unsubscribe();
      };
    },
    refresh,
    applyLayout: async (
      surface: Surface,
      selectedHomeLayout: SpaceExtensionSelectedHomeLayoutT | null,
    ): Promise<SpaceExtensionSurfaceHomePrefsT> => {
      const expectedRevision = snapshot.prefs[surface].revision;
      try {
        const result = await api.set(surface, expectedRevision, selectedHomeLayout);
        publish({
          prefs: mergeIncoming(result.prefs, false),
          loading: false,
          error: null,
        });
        return result.surfacePrefs;
      } catch (error) {
        await refresh();
        throw error;
      }
    },
    resetDefault: async (surface: Surface): Promise<SpaceExtensionSurfaceHomePrefsT> => {
      const expectedRevision = snapshot.prefs[surface].revision;
      try {
        const result = await api.resetDefault(surface, expectedRevision);
        publish({
          prefs: mergeIncoming(result.prefs, false),
          loading: false,
          error: null,
        });
        return result.surfacePrefs;
      } catch (error) {
        await refresh();
        throw error;
      }
    },
  };
}

export type HomePrefsStore = ReturnType<typeof createHomePrefsStore>;
