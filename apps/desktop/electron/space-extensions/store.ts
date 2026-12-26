import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  getDeclaredBrandImage,
  serializeExtensionManifest,
  spaceExtensionIdSchema,
  spaceExtensionManifestSchema,
  spaceExtensionSourceSchema,
  SPACE_EXTENSION_BRAND_IMAGE_PATH,
  SPACE_EXTENSION_MAX_BRAND_IMAGE_BYTES,
  SPACE_EXTENSION_MAX_HTML_BYTES,
  SPACE_EXTENSION_MAX_MANIFEST_BYTES_V4,
  SPACE_EXTENSION_MAX_MANIFEST_BYTES_V5,
  type SpaceExtensionArchiveInspectionT,
  type SpaceExtensionHealthStatusT,
  type SpaceExtensionManifestT,
  type SpaceExtensionRegistryKindT,
  type SpaceExtensionReplaceConfirmationT,
  type SpaceExtensionSourceT,
  type SpaceExtensionT,
  type SpaceExtensionUiCatalogEntryT,
} from '@kodax-space/space-ipc-schema';
import { replaceFileWithoutFollowingAliases } from '../kodax/atomic-file.js';
import { getDiagnosticsLogger } from '../diagnostics/runtime.js';
import {
  readSpaceExtensionArchive,
  verifyExtensionHtml,
  type SpaceExtensionArchive,
} from './archive.js';
import {
  BRAND_IMAGE_SAFE_ERROR_MESSAGES,
  verifyAndReencodeBrandImage,
} from './brand-image.js';
import { assertOwnedDirectory, readRegularFile } from './files.js';

const MAX_EXTENSIONS_TOTAL = 64;
const MAX_LEGACY_REGISTRY_BYTES = 1024 * 1024;
const MAX_V2_REGISTRY_BYTES = 256 * 1024;
const MAX_SUPPORTED_HOST_API_VERSION = 7;

const legacyEntrySchema = z
  .object({
    directory: z.string().uuid(),
    manifest: spaceExtensionManifestSchema,
    enabled: z.boolean(),
    installedAt: z.number().int().nonnegative(),
  })
  .strict();

const legacyRegistrySchema = z
  .object({
    version: z.literal(1),
    entries: z.array(legacyEntrySchema).max(MAX_EXTENSIONS_TOTAL),
    provisionedBundledIds: z.array(z.string().min(1).max(128)).max(MAX_EXTENSIONS_TOTAL).default([]),
  })
  .strict();

const v2EntrySchema = z
  .object({
    installationId: z.string().uuid(),
    id: spaceExtensionIdSchema,
    formatVersion: z.number().int().positive(),
    hostApiVersion: z.number().int().min(5),
    name: z.string().min(1).max(80),
    description: z.string().max(280),
    version: z.string().min(1).max(64),
    enabled: z.boolean(),
    source: spaceExtensionSourceSchema,
    firstInstalledAt: z.number().int().nonnegative(),
    installedAt: z.number().int().nonnegative(),
    manifestSha256: z.string().regex(/^[a-f0-9]{64}$/),
    hasView: z.boolean(),
    commandCount: z.number().int().min(0).max(32),
    expertCount: z.number().int().min(0).max(128),
    connectorCount: z.number().int().min(0).max(64),
  })
  .passthrough();

const v2RegistryEnvelopeSchema = z
  .object({
    version: z.literal(2),
    entries: z.array(z.unknown()).max(MAX_EXTENSIONS_TOTAL),
    bundledInstallationIds: z.array(z.string().uuid()).max(MAX_EXTENSIONS_TOTAL).default([]),
  })
  .strict();

type LegacyEntry = z.infer<typeof legacyEntrySchema>;
type LegacyRegistry = z.infer<typeof legacyRegistrySchema>;
type V2Entry = z.infer<typeof v2EntrySchema>;
type EntryStatusCode = 'active' | 'disabled' | 'incompatible' | 'duplicate-id' | 'corrupt';

interface EvaluatedEntry {
  readonly registry: SpaceExtensionRegistryKindT;
  readonly installationId: string;
  readonly statusCode: EntryStatusCode;
  readonly summary: SpaceExtensionT;
  readonly manifest?: SpaceExtensionManifestT;
  readonly brandImageDataUrl?: string;
  readonly legacyEntry?: LegacyEntry;
  readonly v2Entry?: V2Entry;
}

export interface SpaceExtensionStoreHooks {
  readonly onBeforeWriteLegacyRegistry?: () => Promise<void>;
  readonly onBeforeWriteV2Registry?: () => Promise<void>;
}

export interface SpaceExtensionInstallOptions {
  readonly expectedArchiveSha256?: string;
  readonly replaceConfirmation?: SpaceExtensionReplaceConfirmationT;
}

export type SpaceExtensionInstallPlan =
  | { readonly kind: 'fresh' }
  | {
      readonly kind: 'confirm-required';
      readonly inspection: SpaceExtensionArchiveInspectionT;
    }
  | { readonly kind: 'replace-ready'; readonly existing: SpaceExtensionT };

export type SpaceExtensionInstallResult =
  | { readonly extension: SpaceExtensionT }
  | {
      readonly replaceConfirmationRequired: true;
      readonly inspection: SpaceExtensionArchiveInspectionT;
    };

const SAFE_STATUS_MESSAGES = new Set<string>([
  'Space Extension manifest integrity mismatch',
  'Space Extension manifest metadata mismatch',
  'Space Extension HTML integrity mismatch',
  'Space Extension does not declare a UI view',
  ...BRAND_IMAGE_SAFE_ERROR_MESSAGES,
]);

const CONFLICT_REASON =
  'Duplicate extension ID conflict across registries; uninstall one copy to resolve';
const CORRUPT_REGISTRY_REASON = 'Extension registry record is corrupted; uninstall to clean up';
const rootQueues = new Map<string, Promise<unknown>>();

function rawV2InstallationId(raw: unknown): string | undefined {
  if (typeof raw !== 'object' || raw === null || !('installationId' in raw)) return undefined;
  const parsed = z.string().uuid().safeParse((raw as Record<string, unknown>).installationId);
  return parsed.success ? parsed.data : undefined;
}

function evaluateCorruptV2Entry(raw: unknown): EvaluatedEntry | null {
  const installationId = rawV2InstallationId(raw);
  const idParsed =
    typeof raw === 'object' && raw !== null && 'id' in raw
      ? spaceExtensionIdSchema.safeParse((raw as Record<string, unknown>).id)
      : { success: false as const };
  if (!installationId || !idParsed.success) {
    getDiagnosticsLogger()?.warn(
      'space-extensions',
      'corrupt_v2_registry_entry',
      'Skipped unidentifiable corrupted v2 registry entry',
    );
    return null;
  }
  const rec = raw as Record<string, unknown>;
  const name =
    typeof rec.name === 'string' && rec.name.trim().length > 0
      ? rec.name.trim().slice(0, 80)
      : idParsed.data;
  const version =
    typeof rec.version === 'string' && rec.version.trim().length > 0
      ? rec.version.trim().slice(0, 64)
      : '0.0.0';
  return {
    registry: 'v2',
    installationId,
    statusCode: 'corrupt',
    summary: {
      installationId,
      id: idParsed.data,
      name,
      description: '',
      version,
      enabled: false,
      status: 'invalid',
      statusReason: CORRUPT_REGISTRY_REASON,
      source: 'user',
      firstInstalledAt: 0,
      installedAt: 0,
      hasView: false,
      commandCount: 0,
      expertCount: 0,
      connectorCount: 0,
    },
  };
}

function compareSemver(a: string, b: string): number {
  const parse = (raw: string) => {
    const [core = '0.0.0', pre = ''] = raw.split('-', 2);
    const nums = core.split('.').map((part) => Number.parseInt(part, 10) || 0);
    return { major: nums[0] ?? 0, minor: nums[1] ?? 0, patch: nums[2] ?? 0, pre };
  };
  const va = parse(a);
  const vb = parse(b);
  if (va.major !== vb.major) return va.major - vb.major;
  if (va.minor !== vb.minor) return va.minor - vb.minor;
  if (va.patch !== vb.patch) return va.patch - vb.patch;
  if (va.pre === vb.pre) return 0;
  if (va.pre === '') return 1;
  if (vb.pre === '') return -1;
  return va.pre.localeCompare(vb.pre);
}

function toSafeExtensionStatusReason(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as NodeJS.ErrnoException).code)
      : '';
  if (code === 'ENOENT') return 'Extension files are missing; reinstall or uninstall this extension';
  if (code === 'EACCES' || code === 'EPERM') {
    return 'Extension files are unreadable due to filesystem permissions';
  }
  if (error instanceof SyntaxError || error instanceof z.ZodError) {
    return 'Extension manifest is corrupted or invalid';
  }
  if (error instanceof Error && SAFE_STATUS_MESSAGES.has(error.message)) {
    return error.message;
  }
  return 'Extension files could not be verified; reinstall or uninstall this extension';
}

function buildV2IndexEntry(
  bundle: SpaceExtensionArchive,
  installationId: string,
  manifestSha256: string,
  meta: {
    readonly enabled: boolean;
    readonly source: SpaceExtensionSourceT;
    readonly firstInstalledAt: number;
    readonly installedAt: number;
  },
): V2Entry {
  return {
    installationId,
    id: bundle.manifest.id,
    formatVersion: bundle.manifest.formatVersion,
    hostApiVersion: bundle.manifest.hostApiVersion,
    name: bundle.manifest.name,
    description: bundle.manifest.description,
    version: bundle.manifest.version,
    enabled: meta.enabled,
    source: meta.source,
    firstInstalledAt: meta.firstInstalledAt,
    installedAt: meta.installedAt,
    manifestSha256,
    hasView: false,
    commandCount: bundle.manifest.commands.length,
    expertCount: 0,
    connectorCount: 0,
  };
}

function declaredSkills(manifest?: SpaceExtensionManifestT): Pick<SpaceExtensionT, 'skillBindings'> {
  if (manifest?.hostApiVersion !== 6 && manifest?.hostApiVersion !== 7) return {};
  const skillBindings: NonNullable<SpaceExtensionT['skillBindings']> = [];
  for (const { id, action } of manifest.commands) {
    if (action.type !== 'composer.prepareSkill') continue;
    const { target } = action;
    const group = skillBindings.find(
      (item) => item.target.provider === target.provider && item.target.key === target.key,
    );
    if (group) group.commandIds.push(id);
    else skillBindings.push({ target, commandIds: [id] });
  }
  return skillBindings.length > 0 ? { skillBindings } : {};
}

/** Owns only immutable extension bundles and their activation registries, never user documents. */
export class SpaceExtensionStore {
  private uiRevision = 0;
  private readonly activations = new Map<string, AbortController>();
  private readonly deactivatedListeners = new Set<(installationId: string) => void>();

  /** Subscribes to installation deactivation (disable, replace, uninstall, corruption, conflict). */
  onDeactivated(listener: (installationId: string) => void): () => void {
    this.deactivatedListeners.add(listener);
    return () => {
      this.deactivatedListeners.delete(listener);
    };
  }

  /** Only the affected installation loses its outstanding draft references. */
  activationSignal(installationId: string): AbortSignal {
    const current = this.activations.get(installationId) ?? new AbortController();
    this.activations.set(installationId, current);
    return current.signal;
  }

  private endActivation(installationId: string): void {
    this.activations.get(installationId)?.abort();
    this.activations.delete(installationId);
    for (const listener of this.deactivatedListeners) {
      listener(installationId);
    }
  }

  /** Invalidates ongoing read-only checks even if disable and re-enable restore the same catalog. */
  get uiCatalogRevision(): number {
    return this.uiRevision;
  }

  private readonly rootDir: string;
  private readonly hooks: SpaceExtensionStoreHooks;

  constructor(rootDir: string, hooks: SpaceExtensionStoreHooks = {}) {
    if (!path.isAbsolute(rootDir) || path.parse(rootDir).root === path.resolve(rootDir)) {
      throw new Error('Space Extension root must be an absolute application-owned directory');
    }
    this.rootDir = path.resolve(rootDir);
    this.hooks = hooks;
  }

  list(): Promise<SpaceExtensionT[]> {
    return this.serialize(async () => (await this.evaluateAll()).map((item) => item.summary));
  }

  listUiCatalog(): Promise<SpaceExtensionUiCatalogEntryT[]> {
    return this.serialize(async () => {
      const evaluated = await this.evaluateAll();
      return evaluated
        .filter(
          (item): item is EvaluatedEntry & { readonly manifest: SpaceExtensionManifestT } =>
            item.statusCode === 'active' &&
            item.manifest !== undefined &&
            (item.manifest.hostApiVersion === 5 ||
              item.manifest.hostApiVersion === 6 ||
              item.manifest.hostApiVersion === 7),
        )
        .sort(
          (a, b) =>
            a.summary.firstInstalledAt - b.summary.firstInstalledAt ||
            a.summary.id.localeCompare(b.summary.id),
        )
        .map((item) => ({
          installationId: item.installationId,
          extensionId: item.summary.id,
          extensionName: item.summary.name,
          extensionVersion: item.summary.version,
          firstInstalledAt: item.summary.firstInstalledAt,
          installedAt: item.summary.installedAt,
          ...(item.v2Entry ? { manifestSha256: item.v2Entry.manifestSha256 } : {}),
          ...(item.brandImageDataUrl ? { brandImageDataUrl: item.brandImageDataUrl } : {}),
          commands: item.manifest.commands,
          contributes: item.manifest.contributes,
        }));
    });
  }

  /** Validate the installed bytes and register the handoff in the same lifecycle transaction. */
  withSkillInstallation<T>(
    installationId: string,
    check: (active?: { manifest: SpaceExtensionManifestT; digest: string }) => T,
  ): Promise<T> {
    return this.serialize(async () => {
      const entry = (await this.evaluateAll()).find((item) => item.installationId === installationId);
      const supportsSkill =
        entry?.manifest?.hostApiVersion === 6 ||
        (entry?.manifest?.hostApiVersion === 7 &&
          entry.manifest.commands.some((cmd) => cmd.action.type === 'composer.prepareSkill'));
      if (entry?.statusCode !== 'active' || !entry.v2Entry || !supportsSkill || !entry.manifest)
        return check();
      return check({ manifest: entry.manifest, digest: entry.v2Entry.manifestSha256 });
    });
  }

  /** Pure read-only archive inspection; never mutates registries, disk, or connectors. */
  inspectArchive(archivePath: string): Promise<SpaceExtensionArchiveInspectionT> {
    return this.serialize(async () => {
      const bundle = await readSpaceExtensionArchive(archivePath);
      return this.buildInspection(archivePath, bundle, await this.evaluateAll());
    });
  }

  hasConnectors(extensionId: string, installationId?: string): Promise<boolean> {
    return this.serialize(async () => {
      const evaluated = await this.evaluateAll();
      return evaluated.some(
        (item) =>
          item.summary.id === extensionId &&
          (installationId === undefined || item.installationId === installationId) &&
          item.summary.connectorCount > 0,
      );
    });
  }

  /** Only application startup supplies an installer-owned archive; never exposed through IPC. */
  provisionBundled(archivePath: string, expectedId: string): Promise<void> {
    return this.serialize(async () => {
      const legacy = await this.readLegacyRegistryDocument();
      if (legacy.provisionedBundledIds.includes(expectedId)) return;
      const bundle = await readSpaceExtensionArchive(archivePath);
      if (bundle.manifest.id !== expectedId) throw new Error('Bundled extension identity mismatch');
      const provisionedIds = [...legacy.provisionedBundledIds, expectedId];
      if ((await this.evaluateAll()).some((item) => item.summary.id === expectedId)) {
        await this.writeLegacyRegistry(legacy.entries, provisionedIds);
        return;
      }
      await this.installBundle(bundle, {
        enabled: true,
        source: 'bundled',
        provisionedBundledIds: provisionedIds,
      });
    });
  }

  /** Pure read-only preflight: validates archive & replace confirmation BEFORE external side effects. */
  prepareInstall(
    archivePath: string,
    options: SpaceExtensionInstallOptions = {},
  ): Promise<SpaceExtensionInstallPlan> {
    return this.serialize(async () => {
      const bundle = await readSpaceExtensionArchive(archivePath);
      const evaluated = await this.evaluateAll();
      const existing = evaluated.filter((item) => item.summary.id === bundle.manifest.id);
      this.verifyFreshInspection(bundle, options, existing.length);
      const { replaceConfirmation } = options;
      if (existing.length === 1 && !replaceConfirmation) {
        return {
          kind: 'confirm-required',
          inspection: this.buildInspection(archivePath, bundle, evaluated),
        };
      }
      const displaced = this.validateInstallPreconditions(bundle, evaluated, replaceConfirmation);
      return displaced
        ? { kind: 'replace-ready', existing: displaced.summary }
        : { kind: 'fresh' };
    });
  }

  /** Unified serialized install entrypoint: always enforces same-ID replace confirmation. */
  install(
    archivePath: string,
    options?: SpaceExtensionInstallOptions,
  ): Promise<SpaceExtensionInstallResult> {
    return this.serialize(async () => {
      const bundle = await readSpaceExtensionArchive(archivePath);
      const evaluated = await this.evaluateAll();
      const existing = evaluated.filter((item) => item.summary.id === bundle.manifest.id);
      this.verifyFreshInspection(bundle, options, existing.length);
      if (existing.length === 1 && !options?.replaceConfirmation) {
        return {
          replaceConfirmationRequired: true,
          inspection: this.buildInspection(archivePath, bundle, evaluated),
        };
      }
      const extension = await this.installBundle(bundle, {
        enabled: false,
        source: 'user',
        replaceConfirmation: options?.replaceConfirmation,
      });
      return { extension };
    });
  }

  setEnabled(
    extensionId: string,
    enabled: boolean,
    installationId?: string,
  ): Promise<SpaceExtensionT> {
    return this.serialize(async () => {
      const target = this.selectSingleEntry(await this.evaluateAll(), extensionId, installationId);
      if (enabled) await this.verifyTargetBeforeEnable(target);
      await this.persistEnabledFlag(target, enabled);
      if (!enabled) this.endActivation(target.installationId);
      const refreshed = await this.evaluateAll();
      const result = refreshed.find((item) => item.installationId === target.installationId);
      if (!result) throw new Error('Space Extension is not installed');
      return result.summary;
    });
  }

  uninstall(extensionId: string, installationId?: string): Promise<boolean> {
    return this.serialize(async () => {
      const matches = (await this.evaluateAll()).filter(
        (item) =>
          item.summary.id === extensionId &&
          (installationId === undefined || item.installationId === installationId),
      );
      if (matches.length === 0) return false;
      if (matches.length > 1) {
        throw new Error(
          'Multiple installations exist for this extension ID; specify installationId to resolve conflict',
        );
      }
      const target = matches[0]!;
      await this.assertPackageDirectory(target.installationId, true);
      await this.removeEntryFromRegistry(target);
      this.endActivation(target.installationId);
      await this.cleanCommittedBundle(target.summary.id, target.installationId);
      return true;
    });
  }

  getView(
    extensionId: string,
    installationId?: string,
  ): Promise<{ extension: SpaceExtensionT; html: string }> {
    return this.serialize(async () => {
      const target = this.selectSingleEntry(await this.evaluateAll(), extensionId, installationId);
      if (target.statusCode === 'duplicate-id') throw new Error(CONFLICT_REASON);
      if (!target.summary.enabled) throw new Error('Space Extension is disabled');
      if (!target.summary.hasView || target.registry !== 'legacy-v1' || !target.legacyEntry) {
        throw new Error('Space Extension does not declare a UI view');
      }
      return { extension: target.summary, html: await this.readLegacyView(target.legacyEntry) };
    });
  }

  getManifest(extensionId: string): Promise<SpaceExtensionManifestT> {
    return this.serialize(async () => {
      const target = this.selectSingleEntry(await this.evaluateAll(), extensionId);
      if (target.statusCode === 'duplicate-id') throw new Error(CONFLICT_REASON);
      if (!target.summary.enabled) throw new Error('Space Extension is disabled');
      if (target.registry === 'legacy-v1' && target.legacyEntry) {
        return this.readVerifiedLegacyManifest(target.legacyEntry);
      }
      if (target.registry === 'v2' && target.v2Entry) {
        return this.readV2Manifest(target.v2Entry);
      }
      throw new Error('Space Extension is not available');
    });
  }

  private async verifyTargetBeforeEnable(target: EvaluatedEntry): Promise<void> {
    if (target.statusCode === 'incompatible') {
      throw new Error(target.summary.statusReason ?? 'Space Extension is incompatible');
    }
    if (target.statusCode === 'duplicate-id') throw new Error(CONFLICT_REASON);
    if (target.statusCode === 'corrupt') {
      throw new Error(target.summary.statusReason ?? CORRUPT_REGISTRY_REASON);
    }
    if (target.registry === 'legacy-v1' && target.legacyEntry) {
      await this.readLegacyView(target.legacyEntry);
    } else if (target.registry === 'v2' && target.v2Entry) {
      await this.readV2Manifest(target.v2Entry);
    }
  }

  private async persistEnabledFlag(target: EvaluatedEntry, enabled: boolean): Promise<void> {
    if (target.registry === 'legacy-v1') {
      const legacy = await this.readLegacyRegistryDocument();
      const entry = legacy.entries.find((item) => item.directory === target.installationId);
      if (!entry) throw new Error('Space Extension is not installed');
      entry.enabled = enabled;
      await this.writeLegacyRegistry(legacy.entries, legacy.provisionedBundledIds);
      return;
    }
    const v2Doc = await this.readV2RegistryDocument();
    const updated = v2Doc.entries.map((raw) => {
      const parsed = v2EntrySchema.safeParse(raw);
      return parsed.success && parsed.data.installationId === target.installationId
        ? { ...parsed.data, enabled }
        : raw;
    });
    await this.writeV2Registry(updated, v2Doc.bundledInstallationIds);
  }

  private async removeEntryFromRegistry(target: EvaluatedEntry): Promise<void> {
    if (target.registry === 'legacy-v1') {
      const legacy = await this.readLegacyRegistryDocument();
      await this.writeLegacyRegistry(
        legacy.entries.filter((item) => item.directory !== target.installationId),
        legacy.provisionedBundledIds,
      );
      return;
    }
    const v2Doc = await this.readV2RegistryDocument();
    await this.writeV2Registry(
      v2Doc.entries.filter((raw) => rawV2InstallationId(raw) !== target.installationId),
      v2Doc.bundledInstallationIds.filter((id) => id !== target.installationId),
    );
  }

  private buildInspection(
    filePath: string,
    bundle: SpaceExtensionArchive,
    evaluated: readonly EvaluatedEntry[],
  ): SpaceExtensionArchiveInspectionT {
    const incomingRegistry: SpaceExtensionRegistryKindT =
      bundle.manifest.hostApiVersion >= 5 ? 'v2' : 'legacy-v1';
    const existingMatches = evaluated.filter((item) => item.summary.id === bundle.manifest.id);
    const existing = existingMatches.length === 1 ? existingMatches[0] : undefined;
    const replace = existing
      ? {
          existingInstallationId: existing.installationId,
          existingVersion: existing.summary.version,
          existingSource: existing.summary.source,
          existingRegistry: existing.registry,
          existingInstalledAt: existing.summary.installedAt,
          existingSkillBindings: existing.summary.skillBindings,
          incomingRegistry,
          crossRegistryMigration: existing.registry !== incomingRegistry,
          isDowngrade: compareSemver(bundle.manifest.version, existing.summary.version) < 0,
          addedCapabilities: bundle.manifest.requiredHostCapabilities.filter(
            (cap) => !(existing.manifest?.requiredHostCapabilities ?? []).includes(cap),
          ),
        }
      : undefined;
    return {
      filePath,
      archiveSha256: bundle.archiveSha256,
      id: bundle.manifest.id,
      name: bundle.manifest.name,
      description: bundle.manifest.description,
      version: bundle.manifest.version,
      hostApiVersion: bundle.manifest.hostApiVersion,
      hasView: bundle.manifest.ui !== undefined,
      commandCount: bundle.manifest.commands.length,
      expertCount: bundle.manifest.experts.length,
      connectorCount: bundle.manifest.connectors.length,
      requiredHostCapabilities: bundle.manifest.requiredHostCapabilities,
      ...(bundle.brandImageDataUrl ? { brandImageDataUrl: bundle.brandImageDataUrl } : {}),
      ...declaredSkills(bundle.manifest),
      ...(replace ? { replace } : {}),
    };
  }

  private verifyFreshInspection(
    bundle: SpaceExtensionArchive,
    options: SpaceExtensionInstallOptions | undefined,
    existingCount: number,
  ): void {
    if (options?.expectedArchiveSha256 === undefined) return;
    if (options.expectedArchiveSha256 !== bundle.archiveSha256) {
      throw new Error('Extension archive changed during confirmation; inspect and confirm again');
    }
    if (existingCount > 0 || options.replaceConfirmation) {
      throw new Error('Installed extension state changed during confirmation; inspect and confirm again');
    }
  }

  private validateInstallPreconditions(
    bundle: SpaceExtensionArchive,
    evaluated: readonly EvaluatedEntry[],
    replaceConfirmation?: SpaceExtensionReplaceConfirmationT,
  ): EvaluatedEntry | undefined {
    const existingMatches = evaluated.filter((item) => item.summary.id === bundle.manifest.id);
    if (existingMatches.length > 1) {
      throw new Error(
        'Cannot install while duplicate extension ID conflict exists across registries; uninstall a conflicting copy first',
      );
    }
    const displaced = existingMatches[0];
    if (replaceConfirmation) {
      if (replaceConfirmation.expectedArchiveSha256 !== bundle.archiveSha256) {
        throw new Error('Extension archive changed during confirmation; inspect and confirm again');
      }
      if (
        !displaced ||
        displaced.installationId !== replaceConfirmation.expectedInstallationId ||
        displaced.summary.version !== replaceConfirmation.expectedVersion ||
        displaced.summary.installedAt !== replaceConfirmation.expectedInstalledAt
      ) {
        throw new Error(
          'Installed extension state changed during confirmation; inspect and confirm again',
        );
      }
    }
    if (!displaced && evaluated.length >= MAX_EXTENSIONS_TOTAL) {
      throw new Error(`Space Extension limit of ${MAX_EXTENSIONS_TOTAL} installed packages reached`);
    }
    return displaced;
  }

  private async stagePackageFiles(
    bundle: SpaceExtensionArchive,
    installationId: string,
  ): Promise<{ readonly manifestSha256: string }> {
    await assertOwnedDirectory(this.rootDir, true);
    await assertOwnedDirectory(path.join(this.rootDir, 'packages'), true);
    const stage = await fs.mkdtemp(path.join(this.rootDir, '.install-'));
    try {
      const manifestJson = JSON.stringify(serializeExtensionManifest(bundle.manifest));
      const manifestSha256 = createHash('sha256')
        .update(Buffer.from(manifestJson, 'utf8'))
        .digest('hex');
      await fs.writeFile(path.join(stage, 'manifest.json'), manifestJson, { mode: 0o600 });
      if (bundle.manifest.hostApiVersion <= 4 && bundle.html !== undefined) {
        await fs.mkdir(path.join(stage, 'ui'), { mode: 0o700 });
        await fs.writeFile(path.join(stage, 'ui/index.html'), bundle.html, { mode: 0o600 });
      }
      if (bundle.manifest.hostApiVersion === 7 && bundle.brandImageBytes !== undefined) {
        await fs.mkdir(path.join(stage, 'assets'), { mode: 0o700 });
        await fs.writeFile(
          path.join(stage, SPACE_EXTENSION_BRAND_IMAGE_PATH),
          bundle.brandImageBytes,
          { mode: 0o600 },
        );
      }
      await fs.rename(stage, this.packagePath(installationId));
      return { manifestSha256 };
    } catch (error) {
      await fs.rm(stage, { recursive: true, force: true });
      throw error;
    }
  }

  private async installBundle(
    bundle: SpaceExtensionArchive,
    options: {
      readonly enabled: boolean;
      readonly source: SpaceExtensionSourceT;
      readonly provisionedBundledIds?: string[];
      readonly replaceConfirmation?: SpaceExtensionReplaceConfirmationT;
    },
  ): Promise<SpaceExtensionT> {
    const evaluated = await this.evaluateAll();
    const displaced = this.validateInstallPreconditions(bundle, evaluated, options.replaceConfirmation);
    if (displaced) await this.assertPackageDirectory(displaced.installationId, true);

    const installedAt = Date.now();
    const installationId = randomUUID();
    const firstInstalledAt = displaced?.summary.firstInstalledAt ?? installedAt;
    const { manifestSha256 } = await this.stagePackageFiles(bundle, installationId);
    let primaryCommitted = false;
    const markCommitted = (): void => {
      primaryCommitted = true;
      if (displaced) this.endActivation(displaced.installationId);
    };
    const commitMeta = { ...options, firstInstalledAt, installedAt, displaced, markCommitted };
    try {
      if (bundle.manifest.hostApiVersion >= 5) {
        await this.commitV2Install(bundle, installationId, manifestSha256, commitMeta);
      } else {
        await this.commitLegacyInstall(bundle, installationId, commitMeta);
      }
    } catch (error) {
      if (!primaryCommitted) {
        await fs.rm(this.packagePath(installationId), { recursive: true, force: true });
      }
      throw error;
    }

    if (displaced) await this.cleanCommittedBundle(displaced.summary.id, displaced.installationId);
    const created = (await this.evaluateAll()).find((item) => item.installationId === installationId);
    if (!created) throw new Error('Failed to load newly installed Space Extension');
    return created.summary;
  }

  private async commitV2Install(
    bundle: SpaceExtensionArchive,
    installationId: string,
    manifestSha256: string,
    meta: {
      readonly enabled: boolean;
      readonly source: SpaceExtensionSourceT;
      readonly provisionedBundledIds?: string[];
      readonly firstInstalledAt: number;
      readonly installedAt: number;
      readonly displaced?: EvaluatedEntry;
      readonly markCommitted: () => void;
    },
  ): Promise<void> {
    const v2Doc = await this.readV2RegistryDocument();
    const nextEntry = buildV2IndexEntry(bundle, installationId, manifestSha256, meta);
    const filteredV2 = v2Doc.entries.filter(
      (raw) => rawV2InstallationId(raw) !== meta.displaced?.installationId,
    );
    const nextBundled = v2Doc.bundledInstallationIds.filter(
      (id) => id !== meta.displaced?.installationId,
    );
    await this.writeV2Registry([...filteredV2, nextEntry], nextBundled);
    meta.markCommitted();
    if (meta.displaced?.registry === 'legacy-v1') {
      const legacy = await this.readLegacyRegistryDocument();
      await this.writeLegacyRegistry(
        legacy.entries.filter((item) => item.directory !== meta.displaced!.installationId),
        meta.provisionedBundledIds ?? legacy.provisionedBundledIds,
      );
    }
  }

  private async commitLegacyInstall(
    bundle: SpaceExtensionArchive,
    installationId: string,
    meta: {
      readonly enabled: boolean;
      readonly source: SpaceExtensionSourceT;
      readonly provisionedBundledIds?: string[];
      readonly installedAt: number;
      readonly displaced?: EvaluatedEntry;
      readonly markCommitted: () => void;
    },
  ): Promise<void> {
    const v2Doc = await this.readV2RegistryDocument();
    const nextBundled = v2Doc.bundledInstallationIds.filter(
      (id) => id !== meta.displaced?.installationId,
    );
    if (meta.source === 'bundled') nextBundled.push(installationId);
    const needsV2PreWrite =
      meta.source === 'bundled' || nextBundled.length !== v2Doc.bundledInstallationIds.length;
    if (needsV2PreWrite && meta.displaced?.registry !== 'v2') {
      await this.writeV2Registry(v2Doc.entries, nextBundled);
    }

    const legacy = await this.readLegacyRegistryDocument();
    const nextEntry: LegacyEntry = {
      directory: installationId,
      manifest: bundle.manifest,
      enabled: meta.enabled,
      installedAt: meta.installedAt,
    };
    const kept = legacy.entries.filter((item) => item.directory !== meta.displaced?.installationId);
    await this.writeLegacyRegistry([...kept, nextEntry], meta.provisionedBundledIds ?? legacy.provisionedBundledIds);
    meta.markCommitted();

    if (meta.displaced?.registry === 'v2') {
      const latestV2 = await this.readV2RegistryDocument();
      const keptV2 = latestV2.entries.filter(
        (raw) => rawV2InstallationId(raw) !== meta.displaced!.installationId,
      );
      await this.writeV2Registry(keptV2, nextBundled);
    }
  }

  private selectSingleEntry(
    evaluated: readonly EvaluatedEntry[],
    extensionId: string,
    installationId?: string,
  ): EvaluatedEntry {
    const matches = evaluated.filter(
      (item) =>
        item.summary.id === extensionId &&
        (installationId === undefined || item.installationId === installationId),
    );
    if (matches.length === 0) throw new Error('Space Extension is not installed');
    if (matches.length > 1) throw new Error(CONFLICT_REASON);
    return matches[0]!;
  }

  private async evaluateAll(): Promise<EvaluatedEntry[]> {
    const legacy = await this.readLegacyRegistryDocument();
    const v2Doc = await this.readV2RegistryDocument();
    const bundledInstallations = new Set(v2Doc.bundledInstallationIds);

    const evaluated: EvaluatedEntry[] = [];
    for (const entry of legacy.entries) {
      evaluated.push(await this.evaluateLegacyEntry(entry, bundledInstallations));
    }
    for (const raw of v2Doc.entries) {
      const item = await this.evaluateV2Entry(raw);
      if (item) evaluated.push(item);
    }
    return this.quarantineDuplicateIds(evaluated);
  }

  private async evaluateLegacyEntry(
    entry: LegacyEntry,
    bundledInstallations: ReadonlySet<string>,
  ): Promise<EvaluatedEntry> {
    const source: SpaceExtensionSourceT = bundledInstallations.has(entry.directory)
      ? 'bundled'
      : 'user';
    let statusCode: EntryStatusCode = entry.enabled ? 'active' : 'disabled';
    let statusReason: string | undefined;
    if (entry.enabled) {
      try {
        await this.readLegacyView(entry);
      } catch (error) {
        statusCode = 'corrupt';
        statusReason = toSafeExtensionStatusReason(error);
        this.endActivation(entry.directory);
      }
    }
    const status: SpaceExtensionHealthStatusT = statusCode === 'corrupt' ? 'invalid' : statusCode;
    return {
      registry: 'legacy-v1',
      installationId: entry.directory,
      statusCode,
      legacyEntry: entry,
      manifest: entry.manifest,
      summary: {
        installationId: entry.directory,
        id: entry.manifest.id,
        name: entry.manifest.name,
        description: entry.manifest.description,
        version: entry.manifest.version,
        enabled: entry.enabled,
        status,
        ...(statusReason ? { statusReason } : {}),
        source,
        firstInstalledAt: entry.installedAt,
        installedAt: entry.installedAt,
        hasView: entry.manifest.ui !== undefined,
        commandCount: entry.manifest.commands.length,
        expertCount: entry.manifest.experts.length,
        connectorCount: entry.manifest.connectors.length,
      },
    };
  }

  private async evaluateV2Entry(raw: unknown): Promise<EvaluatedEntry | null> {
    const parsed = v2EntrySchema.safeParse(raw);
    if (!parsed.success) return evaluateCorruptV2Entry(raw);
    const entry = parsed.data;
    let statusCode: EntryStatusCode = entry.enabled ? 'active' : 'disabled';
    let statusReason: string | undefined;
    let manifest: SpaceExtensionManifestT | undefined;
    let brandImageDataUrl: string | undefined;

    if (entry.formatVersion !== 1 || entry.hostApiVersion > MAX_SUPPORTED_HOST_API_VERSION) {
      statusCode = 'incompatible';
      statusReason = `Requires KodaX Space host API v${entry.hostApiVersion}`;
      this.endActivation(entry.installationId);
    } else if (entry.enabled || entry.hostApiVersion === 6 || entry.hostApiVersion === 7) {
      try {
        const verified = await this.readVerifiedV2Package(entry);
        manifest = verified.manifest;
        brandImageDataUrl = verified.brandImageDataUrl;
      } catch (error) {
        statusCode = 'corrupt';
        statusReason = toSafeExtensionStatusReason(error);
        this.endActivation(entry.installationId);
      }
    }
    const status: SpaceExtensionHealthStatusT = statusCode === 'corrupt' ? 'invalid' : statusCode;
    return {
      registry: 'v2',
      installationId: entry.installationId,
      statusCode,
      v2Entry: entry,
      manifest,
      brandImageDataUrl,
      summary: {
        installationId: entry.installationId,
        id: entry.id,
        name: entry.name,
        description: entry.description,
        version: entry.version,
        enabled: entry.enabled,
        status,
        ...(statusReason ? { statusReason } : {}),
        source: entry.source,
        firstInstalledAt: entry.firstInstalledAt,
        installedAt: entry.installedAt,
        hasView: entry.hasView,
        commandCount: entry.commandCount,
        ...(manifest?.contributes.homeLayouts?.length
          ? { homeLayoutCount: manifest.contributes.homeLayouts.length }
          : {}),
        ...(manifest?.contributes.applicationMenus?.length
          ? { applicationMenuCount: manifest.contributes.applicationMenus.length }
          : {}),
        manifestSha256: entry.manifestSha256,
        ...declaredSkills(manifest),
        expertCount: entry.expertCount,
        connectorCount: entry.connectorCount,
      },
    };
  }

  private quarantineDuplicateIds(evaluated: EvaluatedEntry[]): EvaluatedEntry[] {
    const countsById = new Map<string, number>();
    for (const item of evaluated) {
      countsById.set(item.summary.id, (countsById.get(item.summary.id) ?? 0) + 1);
    }
    return evaluated.map((item) => {
      if ((countsById.get(item.summary.id) ?? 0) > 1) {
        this.endActivation(item.installationId);
        return {
          ...item,
          statusCode: 'duplicate-id',
          summary: { ...item.summary, status: 'invalid', statusReason: CONFLICT_REASON },
        };
      }
      return item;
    });
  }

  private packagePath(installationId: string): string {
    return path.join(this.rootDir, 'packages', installationId);
  }

  private async readLegacyView(entry: LegacyEntry): Promise<string> {
    if (!entry.manifest.ui) throw new Error('Space Extension does not declare a UI view');
    await this.assertPackageDirectory(entry.directory);
    await assertOwnedDirectory(path.join(this.packagePath(entry.directory), 'ui'));
    const bytes = await readRegularFile(
      path.join(this.packagePath(entry.directory), entry.manifest.ui.entry),
      SPACE_EXTENSION_MAX_HTML_BYTES,
    );
    return verifyExtensionHtml(entry.manifest, bytes);
  }

  private async readVerifiedLegacyManifest(entry: LegacyEntry): Promise<SpaceExtensionManifestT> {
    await this.readLegacyView(entry);
    const bytes = await readRegularFile(
      path.join(this.packagePath(entry.directory), 'manifest.json'),
      SPACE_EXTENSION_MAX_MANIFEST_BYTES_V4,
    );
    const manifest = spaceExtensionManifestSchema.parse(JSON.parse(bytes.toString('utf8')));
    if (
      JSON.stringify(serializeExtensionManifest(manifest)) !==
      JSON.stringify(serializeExtensionManifest(entry.manifest))
    ) {
      throw new Error('Space Extension manifest integrity mismatch');
    }
    return manifest;
  }

  private async readVerifiedV2Package(entry: V2Entry): Promise<{
    readonly manifest: SpaceExtensionManifestT;
    readonly brandImageDataUrl?: string;
  }> {
    await this.assertPackageDirectory(entry.installationId);
    const bytes = await readRegularFile(
      path.join(this.packagePath(entry.installationId), 'manifest.json'),
      SPACE_EXTENSION_MAX_MANIFEST_BYTES_V5,
    );
    const sha = createHash('sha256').update(bytes).digest('hex');
    if (sha !== entry.manifestSha256) {
      throw new Error('Space Extension manifest integrity mismatch');
    }
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    const manifest = spaceExtensionManifestSchema.parse(JSON.parse(text));
    if (
      manifest.id !== entry.id ||
      manifest.version !== entry.version ||
      manifest.hostApiVersion !== entry.hostApiVersion
    ) {
      throw new Error('Space Extension manifest metadata mismatch');
    }
    const declaredBrand = getDeclaredBrandImage(manifest);
    if (!declaredBrand) return { manifest };
    await assertOwnedDirectory(path.join(this.packagePath(entry.installationId), 'assets'));
    const brandBytes = await readRegularFile(
      path.join(this.packagePath(entry.installationId), declaredBrand.path),
      SPACE_EXTENSION_MAX_BRAND_IMAGE_BYTES,
    );
    const verifiedBrand = verifyAndReencodeBrandImage(brandBytes, declaredBrand.sha256);
    return { manifest, brandImageDataUrl: verifiedBrand.dataUrl };
  }

  private async readV2Manifest(entry: V2Entry): Promise<SpaceExtensionManifestT> {
    return (await this.readVerifiedV2Package(entry)).manifest;
  }

  private async readLegacyRegistryDocument(): Promise<LegacyRegistry> {
    try {
      await assertOwnedDirectory(this.rootDir);
      const bytes = await readRegularFile(
        path.join(this.rootDir, 'registry.json'),
        MAX_LEGACY_REGISTRY_BYTES,
      );
      return legacyRegistrySchema.parse(JSON.parse(bytes.toString('utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        return { version: 1, entries: [], provisionedBundledIds: [] };
      throw error;
    }
  }

  private async writeLegacyRegistry(
    entries: LegacyEntry[],
    provisionedBundledIds?: string[],
  ): Promise<void> {
    await this.hooks.onBeforeWriteLegacyRegistry?.();
    const registry = legacyRegistrySchema.parse({
      version: 1,
      entries,
      provisionedBundledIds:
        provisionedBundledIds ?? (await this.readLegacyRegistryDocument()).provisionedBundledIds,
    });
    // Serialize v1-v4 manifests strictly without v5-only keys so shipped v0.1.47 clients parse registry.json.
    const serializedRegistry = {
      version: registry.version,
      entries: registry.entries.map((entry) => ({
        directory: entry.directory,
        manifest: serializeExtensionManifest(entry.manifest),
        enabled: entry.enabled,
        installedAt: entry.installedAt,
      })),
      provisionedBundledIds: registry.provisionedBundledIds,
    };
    const bytes = Buffer.from(JSON.stringify(serializedRegistry));
    if (bytes.length > MAX_LEGACY_REGISTRY_BYTES) {
      throw new Error(
        `Space Extension registry exceeds size limit ${MAX_LEGACY_REGISTRY_BYTES} bytes`,
      );
    }
    await assertOwnedDirectory(this.rootDir, true);
    await replaceFileWithoutFollowingAliases(
      path.join(this.rootDir, 'registry.json'),
      bytes,
      'Space Extension registry changed while saving',
    );
  }

  private async readV2RegistryDocument(): Promise<{
    readonly version: 2;
    readonly entries: unknown[];
    readonly bundledInstallationIds: string[];
  }> {
    try {
      await assertOwnedDirectory(this.rootDir);
      const bytes = await readRegularFile(
        path.join(this.rootDir, 'registry-v2.json'),
        MAX_V2_REGISTRY_BYTES,
      );
      return v2RegistryEnvelopeSchema.parse(JSON.parse(bytes.toString('utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return { version: 2, entries: [], bundledInstallationIds: [] };
      }
      throw error;
    }
  }

  private async writeV2Registry(
    entries: unknown[],
    bundledInstallationIds?: string[],
  ): Promise<void> {
    await this.hooks.onBeforeWriteV2Registry?.();
    const existingBundled =
      bundledInstallationIds ?? (await this.readV2RegistryDocument()).bundledInstallationIds;
    const envelope = v2RegistryEnvelopeSchema.parse({
      version: 2,
      entries,
      bundledInstallationIds: existingBundled,
    });
    const bytes = Buffer.from(JSON.stringify(envelope));
    if (bytes.length > MAX_V2_REGISTRY_BYTES) {
      throw new Error(
        `Space Extension v2 registry exceeds size limit ${MAX_V2_REGISTRY_BYTES} bytes`,
      );
    }
    await assertOwnedDirectory(this.rootDir, true);
    await replaceFileWithoutFollowingAliases(
      path.join(this.rootDir, 'registry-v2.json'),
      bytes,
      'Space Extension v2 registry changed while saving',
    );
    this.uiRevision += 1;
  }

  private async removePackage(installationId: string): Promise<void> {
    if (!(await this.assertPackageDirectory(installationId, true))) return;
    await fs.rm(this.packagePath(installationId), { recursive: true, force: true });
  }

  private async cleanCommittedBundle(extensionId: string, installationId: string): Promise<void> {
    try {
      await this.removePackage(installationId);
    } catch (error) {
      const message =
        'Space Extension registry change committed; failed to clean unregistered bundle';
      const detail = {
        extensionId,
        bundleDirectory: installationId,
        code: (error as NodeJS.ErrnoException).code ?? 'UNSAFE_OR_UNAVAILABLE',
      };
      const logger = getDiagnosticsLogger();
      if (logger) logger.warn('space-extensions', 'bundle_cleanup_failed', message, detail);
      else
        process.emitWarning(message, {
          code: 'SPACE_EXTENSION_CLEANUP_FAILED',
          detail: JSON.stringify(detail),
        });
    }
  }

  private async assertPackageDirectory(
    installationId: string,
    allowMissing = false,
  ): Promise<boolean> {
    await assertOwnedDirectory(this.rootDir);
    try {
      await assertOwnedDirectory(path.join(this.rootDir, 'packages'));
      await assertOwnedDirectory(this.packagePath(installationId));
      return true;
    } catch (error) {
      if (allowMissing && (error as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw error;
    }
  }

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const previous = rootQueues.get(this.rootDir) ?? Promise.resolve();
    const next = previous.then(operation, operation);
    const settled = next.then(
      () => undefined,
      () => undefined,
    );
    rootQueues.set(this.rootDir, settled);
    void settled.then(() => {
      if (rootQueues.get(this.rootDir) === settled) rootQueues.delete(this.rootDir);
    });
    return next;
  }
}
