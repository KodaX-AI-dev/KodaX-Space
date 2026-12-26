import type {
  SpaceExtensionArchiveInspectionT,
  SpaceExtensionReplaceConfirmationT,
  SpaceExtensionT,
  SpaceExtensionUiCatalogEntryT,
} from '@kodax-space/space-ipc-schema';

export type ExtensionInstallResult =
  | { cancelled: true }
  | { replaceConfirmationRequired: true; inspection: SpaceExtensionArchiveInspectionT }
  | { extension: SpaceExtensionT };

export interface ExtensionInstallParams {
  readonly filePath?: string;
  readonly expectedArchiveSha256?: string;
  readonly replaceConfirmation?: SpaceExtensionReplaceConfirmationT;
}

export interface ExtensionCatalogApi {
  list(): Promise<SpaceExtensionT[]>;
  listUiCatalog?(): Promise<SpaceExtensionUiCatalogEntryT[]>;
  install(params?: ExtensionInstallParams): Promise<ExtensionInstallResult>;
  setEnabled(
    extensionId: string,
    enabled: boolean,
    installationId?: string,
  ): Promise<SpaceExtensionT>;
  uninstall(extensionId: string, installationId?: string): Promise<void>;
  subscribe(listener: (extensions: SpaceExtensionT[]) => void): () => void;
}

export interface ExtensionCatalogSnapshot {
  readonly extensions: readonly SpaceExtensionT[];
  readonly uiCatalog: readonly SpaceExtensionUiCatalogEntryT[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly generation?: number;
}

function sameInstallation(a: SpaceExtensionT, b: SpaceExtensionT): boolean {
  if (a.installationId && b.installationId) {
    return a.installationId === b.installationId;
  }
  return a.id === b.id;
}

/** Owns the installed-package and declarative UI catalog projection, not Skill discovery or agent execution. */
export function createExtensionCatalog(api: ExtensionCatalogApi) {
  let snapshot: ExtensionCatalogSnapshot = {
    extensions: [],
    uiCatalog: [],
    loading: true,
    error: null,
    generation: 0,
  };
  let revision = 0;
  let uiRevision = 0;
  let generation = 0;
  const listeners = new Set<() => void>();
  const publish = (next: ExtensionCatalogSnapshot): void => {
    snapshot = next;
    for (const listener of listeners) listener();
  };

  const refreshUiCatalog = async (expectedRevision: number): Promise<void> => {
    if (!api.listUiCatalog) return;
    const reqUiRev = ++uiRevision;
    try {
      const uiCatalog = await api.listUiCatalog();
      if (revision === expectedRevision && uiRevision === reqUiRev) {
        publish({ ...snapshot, uiCatalog, generation: ++generation });
      }
    } catch (error) {
      // Fail closed on UI catalog errors: clear stale quick actions and surface the error.
      if (revision === expectedRevision && uiRevision === reqUiRev) {
        publish({
          ...snapshot,
          uiCatalog: [],
          error: error instanceof Error ? error.message : String(error),
          generation: ++generation,
        });
      }
    }
  };

  const accept = (
    extensions: readonly SpaceExtensionT[],
    uiCatalog?: readonly SpaceExtensionUiCatalogEntryT[],
  ): void => {
    revision += 1;
    const currentRev = revision;
    const activeIds = new Set(
      extensions
        .filter((entry) => (entry.status ? entry.status === 'active' : entry.enabled))
        .map((entry) => entry.installationId ?? entry.id),
    );
    const prunedUi =
      uiCatalog ??
      snapshot.uiCatalog.filter((entry) => activeIds.has(entry.installationId ?? entry.extensionId));
    publish({
      extensions,
      uiCatalog: prunedUi,
      loading: false,
      error: null,
      generation: ++generation,
    });
    if (uiCatalog === undefined) {
      void refreshUiCatalog(currentRev);
    }
  };

  const refresh = async (): Promise<void> => {
    const requestRevision = ++revision;
    publish({ ...snapshot, loading: true, error: null });
    try {
      const extensions = await api.list();
      if (revision !== requestRevision) return;
      if (!api.listUiCatalog) {
        accept(extensions, []);
        return;
      }
      try {
        const uiCatalog = await api.listUiCatalog();
        if (revision === requestRevision) accept(extensions, uiCatalog);
      } catch (uiError) {
        if (revision !== requestRevision) return;
        revision += 1;
        publish({
          extensions,
          uiCatalog: [],
          loading: false,
          error: uiError instanceof Error ? uiError.message : String(uiError),
          generation: ++generation,
        });
      }
    } catch (error) {
      if (revision !== requestRevision) return;
      publish({
        ...snapshot,
        loading: false,
        error: error instanceof Error ? error.message : String(error),
        generation: ++generation,
      });
    }
  };

  const upsert = (extension: SpaceExtensionT): void => {
    accept([
      ...snapshot.extensions.filter((entry) => !sameInstallation(entry, extension)),
      extension,
    ]);
  };

  return {
    getSnapshot: (): ExtensionCatalogSnapshot => snapshot,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    connect: (): (() => void) => {
      let unsubscribe: () => void;
      try {
        unsubscribe = api.subscribe((extensions) => accept(extensions));
      } catch (error) {
        revision += 1;
        publish({
          extensions: [],
          uiCatalog: [],
          loading: false,
          error: error instanceof Error ? error.message : String(error),
          generation: ++generation,
        });
        return () => undefined;
      }
      void refresh();
      return () => {
        revision += 1;
        uiRevision += 1;
        unsubscribe();
      };
    },
    refresh,
    install: async (params?: ExtensionInstallParams): Promise<ExtensionInstallResult> => {
      const startedAtRevision = revision;
      const result = await api.install(params);
      if ('extension' in result) {
        if (revision === startedAtRevision) {
          const displacedId = params?.replaceConfirmation?.expectedInstallationId;
          accept([
            ...snapshot.extensions.filter(
              (entry) =>
                !sameInstallation(entry, result.extension) &&
                (displacedId === undefined || entry.installationId !== displacedId),
            ),
            result.extension,
          ]);
        } else {
          await refresh();
        }
      }
      return result;
    },
    setEnabled: async (
      extensionId: string,
      enabled: boolean,
      installationId?: string,
    ): Promise<void> => {
      const startedAtRevision = revision;
      const extension = await api.setEnabled(extensionId, enabled, installationId);
      if (revision === startedAtRevision) upsert(extension);
      else await refresh();
    },
    uninstall: async (extensionId: string, installationId?: string): Promise<void> => {
      const startedAtRevision = revision;
      await api.uninstall(extensionId, installationId);
      if (revision === startedAtRevision) {
        accept(
          snapshot.extensions.filter((entry) =>
            installationId !== undefined
              ? entry.installationId !== installationId
              : entry.id !== extensionId,
          ),
        );
      } else {
        await refresh();
      }
    },
  };
}

export type ExtensionCatalog = ReturnType<typeof createExtensionCatalog>;
