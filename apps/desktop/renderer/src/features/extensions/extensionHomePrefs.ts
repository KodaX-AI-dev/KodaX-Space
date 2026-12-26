import {
  createEmptyHomePrefsSnapshot,
  type PushPayload,
  type SpaceExtensionHiddenEntryT,
  type SpaceExtensionHomePrefsSnapshotT,
  type SpaceExtensionItemOrderT,
  type SpaceExtensionSectionOrderT,
  type SpaceExtensionSelectedHomeLayoutT,
  type SpaceExtensionSurfaceHomePrefsT,
  type Surface,
} from '@kodax-space/space-ipc-schema';

export interface HomePrefsSurfaceUpdatePatch {
  readonly selectedHomeLayout?: SpaceExtensionSelectedHomeLayoutT | null;
  readonly minimalMode?: boolean;
  readonly hiddenEntries?: SpaceExtensionHiddenEntryT[];
  readonly sectionOrder?: SpaceExtensionSectionOrderT;
  readonly itemOrder?: SpaceExtensionItemOrderT;
}

export interface HomePrefsMutationResponse {
  readonly surfacePrefs: SpaceExtensionSurfaceHomePrefsT;
  readonly prefs: SpaceExtensionHomePrefsSnapshotT;
}

export interface HomePrefsApi {
  get(): Promise<SpaceExtensionHomePrefsSnapshotT>;
  set(
    surface: Surface,
    expectedRevision: number,
    selectedHomeLayout: SpaceExtensionSelectedHomeLayoutT | null,
  ): Promise<HomePrefsMutationResponse>;
  update(
    surface: Surface,
    expectedRevision: number,
    patch: HomePrefsSurfaceUpdatePatch,
  ): Promise<HomePrefsMutationResponse>;
  setMinimalMode(
    surface: Surface,
    expectedRevision: number,
    minimalMode: boolean,
  ): Promise<HomePrefsMutationResponse>;
  resetDefault(surface: Surface, expectedRevision: number): Promise<HomePrefsMutationResponse>;
  subscribe(listener: (payload: PushPayload<'extension.homePrefs.changed'>) => void): () => void;
}

export interface HomePrefsStoreSnapshot {
  readonly prefs: SpaceExtensionHomePrefsSnapshotT;
  readonly loading: boolean;
  readonly error: string | null;
}

export const EMPTY_HOME_PREFS: SpaceExtensionHomePrefsSnapshotT = createEmptyHomePrefsSnapshot();

export function isHomePrefsConflictError(error: unknown): boolean {
  if (typeof error === 'object' && error !== null) {
    const candidate = error as { readonly code?: unknown; readonly message?: unknown };
    if (candidate.code === 'REVISION_CONFLICT') return true;
    if (typeof candidate.message === 'string' && /revision conflict/i.test(candidate.message)) {
      return true;
    }
  }
  return typeof error === 'string' && /revision conflict/i.test(error);
}

function normalizeSurfacePrefs(
  surface: Surface,
  raw: Partial<SpaceExtensionSurfaceHomePrefsT> | undefined,
): SpaceExtensionSurfaceHomePrefsT {
  return {
    surface,
    revision: raw?.revision ?? 0,
    selectedHomeLayout: raw?.selectedHomeLayout ?? null,
    minimalMode: raw?.minimalMode ?? false,
    hiddenEntries: raw?.hiddenEntries ?? [],
    sectionOrder: {
      homeSections: raw?.sectionOrder?.homeSections ?? [],
      applicationMenus: raw?.sectionOrder?.applicationMenus ?? [],
    },
    itemOrder: {
      homeSections: raw?.itemOrder?.homeSections ?? [],
      applicationMenus: raw?.itemOrder?.applicationMenus ?? [],
    },
  };
}

/**
 * Renderer store for per-surface home & menu preferences.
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
  ): SpaceExtensionHomePrefsSnapshotT => {
    const nextCode = normalizeSurfacePrefs('code', incoming.code);
    const nextPartner = normalizeSurfacePrefs('partner', incoming.partner);
    return {
      code: forceAll || nextCode.revision >= snapshot.prefs.code.revision ? nextCode : snapshot.prefs.code,
      partner:
        forceAll || nextPartner.revision >= snapshot.prefs.partner.revision
          ? nextPartner
          : snapshot.prefs.partner,
    };
  };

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

  const runMutation = async (
    mutate: () => Promise<HomePrefsMutationResponse>,
  ): Promise<SpaceExtensionSurfaceHomePrefsT> => {
    try {
      const result = await mutate();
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
    applyLayout: (
      surface: Surface,
      selectedHomeLayout: SpaceExtensionSelectedHomeLayoutT | null,
    ): Promise<SpaceExtensionSurfaceHomePrefsT> => {
      const expectedRevision = snapshot.prefs[surface].revision;
      return runMutation(() => api.set(surface, expectedRevision, selectedHomeLayout));
    },
    updateSurface: (
      surface: Surface,
      patch: HomePrefsSurfaceUpdatePatch,
    ): Promise<SpaceExtensionSurfaceHomePrefsT> => {
      const expectedRevision = snapshot.prefs[surface].revision;
      return runMutation(() => api.update(surface, expectedRevision, patch));
    },
    setMinimalMode: (
      surface: Surface,
      minimalMode: boolean,
    ): Promise<SpaceExtensionSurfaceHomePrefsT> => {
      const expectedRevision = snapshot.prefs[surface].revision;
      return runMutation(() => api.setMinimalMode(surface, expectedRevision, minimalMode));
    },
    resetDefault: (surface: Surface): Promise<SpaceExtensionSurfaceHomePrefsT> => {
      const expectedRevision = snapshot.prefs[surface].revision;
      return runMutation(() => api.resetDefault(surface, expectedRevision));
    },
  };
}

export type HomePrefsStore = ReturnType<typeof createHomePrefsStore>;
