import path from 'node:path';
import { z } from 'zod';
import {
  spaceExtensionSelectedHomeLayoutSchema,
  type SpaceExtensionHomePrefsSnapshotT,
  type SpaceExtensionSelectedHomeLayoutT,
  type SpaceExtensionSurfaceHomePrefsT,
  type SpaceExtensionUiCatalogEntryT,
  type Surface,
} from '@kodax-space/space-ipc-schema';
import { replaceFileWithoutFollowingAliases } from '../kodax/atomic-file.js';
import { getDiagnosticsLogger } from '../diagnostics/runtime.js';
import { assertOwnedDirectory, readRegularFile } from './files.js';
import type { SpaceExtensionStore } from './store.js';

const MAX_HOME_PREFS_BYTES = 64 * 1024;
const prefsQueues = new Map<string, Promise<unknown>>();

const persistedSurfaceSchema = z
  .object({
    revision: z.number().int().nonnegative(),
    selectedHomeLayout: spaceExtensionSelectedHomeLayoutSchema.nullable(),
  })
  .strict();

const persistedHomePrefsFileSchema = z
  .object({
    version: z.literal(1),
    surfaces: z
      .object({
        code: persistedSurfaceSchema,
        partner: persistedSurfaceSchema,
      })
      .strict(),
  })
  .strict();

type PersistedHomePrefsFile = z.infer<typeof persistedHomePrefsFileSchema>;

export class HomePrefsConflictError extends Error {
  readonly code = 'REVISION_CONFLICT' as const;
  readonly surface: Surface;
  readonly expectedRevision: number;
  readonly currentRevision: number;

  constructor(surface: Surface, expectedRevision: number, currentRevision: number) {
    super(
      `Home preferences revision conflict on ${surface} (expected ${expectedRevision}, current ${currentRevision})`,
    );
    this.name = 'HomePrefsConflictError';
    this.surface = surface;
    this.expectedRevision = expectedRevision;
    this.currentRevision = currentRevision;
  }
}

export interface HomePrefsMutationResult {
  readonly surfacePrefs: SpaceExtensionSurfaceHomePrefsT;
  readonly prefs: SpaceExtensionHomePrefsSnapshotT;
}

function defaultPersistedFile(): PersistedHomePrefsFile {
  return {
    version: 1,
    surfaces: {
      code: { revision: 0, selectedHomeLayout: null },
      partner: { revision: 0, selectedHomeLayout: null },
    },
  };
}

function toSnapshot(file: PersistedHomePrefsFile): SpaceExtensionHomePrefsSnapshotT {
  return {
    code: {
      surface: 'code',
      revision: file.surfaces.code.revision,
      selectedHomeLayout: file.surfaces.code.selectedHomeLayout,
    },
    partner: {
      surface: 'partner',
      revision: file.surfaces.partner.revision,
      selectedHomeLayout: file.surfaces.partner.selectedHomeLayout,
    },
  };
}

/**
 * Verifies a layout reference against live active uiCatalog entries.
 * Never trusts renderer-supplied layout payloads.
 */
export function verifySelectedHomeLayoutInCatalog(
  catalog: readonly SpaceExtensionUiCatalogEntryT[],
  surface: Surface,
  ref: SpaceExtensionSelectedHomeLayoutT,
): void {
  const entry = catalog.find((item) => item.installationId === ref.installationId);
  if (!entry) {
    throw new Error('Selected home layout extension is not active or installed');
  }
  if (entry.extensionId !== ref.extensionId) {
    throw new Error('Selected home layout extension ID mismatch');
  }
  if (!entry.manifestSha256 || entry.manifestSha256 !== ref.manifestSha256) {
    throw new Error('Selected home layout manifest digest mismatch');
  }
  const layout = entry.contributes.homeLayouts?.find((item) => item.id === ref.layoutId);
  if (!layout) {
    throw new Error(`Home layout "${ref.layoutId}" not found in extension`);
  }
  if (layout.surfaces && !layout.surfaces.includes(surface)) {
    throw new Error(`Home layout "${ref.layoutId}" is not applicable to surface "${surface}"`);
  }
}

/**
 * Persists per-surface home layout preferences atomically under `<KODAX_HOME>/space/extension-home-prefs.json`.
 * Designed cleanly so T6 can add per-surface hide/order/minimalMode fields without breaking v1 persistence.
 */
export class SpaceExtensionHomePrefsStore {
  private readonly filePath: string;
  private readonly extensionStore: SpaceExtensionStore;

  constructor(filePath: string, extensionStore: SpaceExtensionStore) {
    if (!path.isAbsolute(filePath)) {
      throw new Error('Home preferences path must be absolute');
    }
    this.filePath = path.resolve(filePath);
    this.extensionStore = extensionStore;
  }

  get(): Promise<SpaceExtensionHomePrefsSnapshotT> {
    return this.serialize(async () => toSnapshot(await this.readDocument()));
  }

  setSelectedHomeLayout(
    surface: Surface,
    expectedRevision: number,
    selectedHomeLayout: SpaceExtensionSelectedHomeLayoutT | null,
  ): Promise<HomePrefsMutationResult> {
    return this.serialize(async () => {
      const doc = await this.readDocument();
      const current = doc.surfaces[surface];
      if (current.revision !== expectedRevision) {
        throw new HomePrefsConflictError(surface, expectedRevision, current.revision);
      }
      if (selectedHomeLayout !== null) {
        const catalog = await this.extensionStore.listUiCatalog();
        verifySelectedHomeLayoutInCatalog(catalog, surface, selectedHomeLayout);
      }
      const nextDoc: PersistedHomePrefsFile = {
        version: 1,
        surfaces: {
          ...doc.surfaces,
          [surface]: {
            revision: current.revision + 1,
            selectedHomeLayout,
          },
        },
      };
      await this.writeDocument(nextDoc);
      const prefs = toSnapshot(nextDoc);
      return { surfacePrefs: prefs[surface], prefs };
    });
  }

  resetDefault(surface: Surface, expectedRevision: number): Promise<HomePrefsMutationResult> {
    return this.setSelectedHomeLayout(surface, expectedRevision, null);
  }

  private async readDocument(): Promise<PersistedHomePrefsFile> {
    const dir = path.dirname(this.filePath);
    try {
      await assertOwnedDirectory(dir);
      const bytes = await readRegularFile(this.filePath, MAX_HOME_PREFS_BYTES);
      return persistedHomePrefsFileSchema.parse(JSON.parse(bytes.toString('utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return defaultPersistedFile();
      }
      getDiagnosticsLogger()?.warn(
        'space-extensions',
        'home_prefs_corrupt',
        'Resetting corrupted extension home preferences to defaults',
      );
      return defaultPersistedFile();
    }
  }

  private async writeDocument(doc: PersistedHomePrefsFile): Promise<void> {
    const validated = persistedHomePrefsFileSchema.parse(doc);
    const bytes = Buffer.from(JSON.stringify(validated, null, 2), 'utf8');
    if (bytes.length > MAX_HOME_PREFS_BYTES) {
      throw new Error(`Home preferences exceed size limit ${MAX_HOME_PREFS_BYTES} bytes`);
    }
    await assertOwnedDirectory(path.dirname(this.filePath), true);
    await replaceFileWithoutFollowingAliases(
      this.filePath,
      bytes,
      'Home preferences file changed while saving',
    );
  }

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const previous = prefsQueues.get(this.filePath) ?? Promise.resolve();
    const next = previous.then(operation, operation);
    const settled = next.then(
      () => undefined,
      () => undefined,
    );
    prefsQueues.set(this.filePath, settled);
    void settled.then(() => {
      if (prefsQueues.get(this.filePath) === settled) prefsQueues.delete(this.filePath);
    });
    return next;
  }
}
