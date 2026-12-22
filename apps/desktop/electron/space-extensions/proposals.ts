import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import {
  serializeExtensionManifest,
  spaceExtensionManifestSchema,
  SPACE_EXTENSION_MAX_MANIFEST_BYTES_V5,
  type SpaceExtensionManifestT,
  type SpaceExtensionProposalT,
  type SpaceExtensionReplaceConfirmationT,
  type SpaceExtensionT,
} from '@kodax-space/space-ipc-schema';
import type { SpaceExtensionStore } from './store.js';

const ARCHIVE_DATE = new Date('2000-01-01T00:00:00.000Z');
const DEFAULT_TTL_MS = 15 * 60 * 1000;
const MAX_PENDING_PROPOSALS = 8;

export interface DeclarativeManifestDraftSuccess {
  readonly ok: true;
  readonly manifest: SpaceExtensionManifestT;
}

export interface DeclarativeManifestDraftFailure {
  readonly ok: false;
  readonly errors: readonly string[];
}

export type DeclarativeManifestDraftResult =
  | DeclarativeManifestDraftSuccess
  | DeclarativeManifestDraftFailure;

function hasSkillBindingCommand(commands: unknown): boolean {
  if (!Array.isArray(commands)) return false;
  return commands.some((item) => {
    if (typeof item !== 'object' || item === null) return false;
    const action = (item as { readonly action?: unknown }).action;
    return (
      typeof action === 'object' &&
      action !== null &&
      (action as { readonly type?: unknown }).type === 'composer.prepareSkill'
    );
  });
}

/**
 * Normalizes ergonomic envelope defaults (formatVersion, hostApiVersion, requiredHostCapabilities)
 * and validates strictly against canonical `spaceExtensionManifestSchema` (v5/v6 declarative only).
 */
export function normalizeDeclarativeManifestDraft(raw: unknown): DeclarativeManifestDraftResult {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, errors: ['manifest: expected a JSON object'] };
  }
  const source = raw as Record<string, unknown>;
  const usesSkillBinding = hasSkillBindingCommand(source.commands);
  const hostApiVersion =
    source.hostApiVersion === undefined ? (usesSkillBinding ? 6 : 5) : source.hostApiVersion;
  if (hostApiVersion !== 5 && hostApiVersion !== 6) {
    return {
      ok: false,
      errors: [
        'hostApiVersion: declarative proposals support only hostApiVersion 5 (insertText) or 6 (with composer.prepareSkill)',
      ],
    };
  }
  const requiredHostCapabilities =
    source.requiredHostCapabilities === undefined
      ? hostApiVersion === 6
        ? ['spaceUiQuickActionsV1', 'spaceSkillDraftV1']
        : ['spaceUiQuickActionsV1']
      : source.requiredHostCapabilities;

  const candidate: Record<string, unknown> = {
    ...source,
    formatVersion: source.formatVersion === undefined ? 1 : source.formatVersion,
    hostApiVersion,
    requiredHostCapabilities,
    ...(source.description === undefined ? { description: '' } : {}),
  };

  const parsed = spaceExtensionManifestSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((issue) => {
        const location = issue.path.length > 0 ? issue.path.join('.') : 'manifest';
        return `${location}: ${issue.message}`;
      }),
    };
  }

  const manifest = parsed.data;
  const totalContributes =
    manifest.contributes.composerQuickActions.length +
    manifest.contributes.composerMenus.length +
    manifest.contributes.commandPalette.length;
  if (totalContributes === 0) {
    return {
      ok: false,
      errors: [
        'contributes: declare at least one UI entry in composerQuickActions, composerMenus, or commandPalette',
      ],
    };
  }

  const serializedBytes = Buffer.byteLength(
    JSON.stringify(serializeExtensionManifest(manifest), null, 2),
    'utf8',
  );
  if (serializedBytes > SPACE_EXTENSION_MAX_MANIFEST_BYTES_V5) {
    return {
      ok: false,
      errors: [
        `manifest: serialized size ${serializedBytes} bytes exceeds ${SPACE_EXTENSION_MAX_MANIFEST_BYTES_V5}-byte limit`,
      ],
    };
  }

  return { ok: true, manifest };
}

/** Packs a validated v5/v6 declarative manifest into a canonical `.space-extension` ZIP buffer. */
export async function packDeclarativeManifestArchive(
  manifest: SpaceExtensionManifestT,
): Promise<Buffer> {
  if (manifest.hostApiVersion !== 5 && manifest.hostApiVersion !== 6) {
    throw new Error(`Unsupported declarative hostApiVersion v${manifest.hostApiVersion}`);
  }
  const serialized = JSON.stringify(serializeExtensionManifest(manifest), null, 2);
  if (Buffer.byteLength(serialized, 'utf8') > SPACE_EXTENSION_MAX_MANIFEST_BYTES_V5) {
    throw new Error(`Manifest exceeds ${SPACE_EXTENSION_MAX_MANIFEST_BYTES_V5}-byte limit`);
  }
  const zip = new JSZip();
  zip.file('manifest.json', serialized, {
    date: ARCHIVE_DATE,
    createFolders: false,
    unixPermissions: 0o100644,
  });
  return zip.generateAsync({
    type: 'nodebuffer',
    platform: 'UNIX',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
}

interface StoredProposal {
  readonly proposal: SpaceExtensionProposalT;
  readonly stagedArchivePath: string;
  readonly timer: ReturnType<typeof setTimeout>;
}

export interface SpaceExtensionProposalServiceOptions {
  readonly store: SpaceExtensionStore;
  readonly stagedDir: string;
  readonly ttlMs?: number;
  readonly now?: () => number;
  readonly onChange?: (proposals: readonly SpaceExtensionProposalT[]) => void;
}

export interface ProposeExtensionInput {
  readonly sessionId: string;
  readonly manifest: unknown;
  readonly summary?: string;
}

export interface ApplyExtensionProposalInput {
  readonly proposalId: string;
  readonly enable: boolean;
  readonly expectedArchiveSha256: string;
  readonly replaceConfirmation?: SpaceExtensionReplaceConfirmationT;
}

export interface ApplyExtensionProposalDeps {
  readonly deactivateConnector?: <T>(
    extensionId: string,
    operation: () => Promise<T>,
  ) => Promise<T>;
}

async function unlinkIfExists(filePath: string): Promise<void> {
  try {
    await fs.unlink(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

export class SpaceExtensionProposalService {
  private readonly store: SpaceExtensionStore;
  private readonly stagedDir: string;
  private readonly ttlMs: number;
  private readonly now: () => number;
  private readonly onChange?: (proposals: readonly SpaceExtensionProposalT[]) => void;
  private readonly pending = new Map<string, StoredProposal>();

  constructor(options: SpaceExtensionProposalServiceOptions) {
    this.store = options.store;
    this.stagedDir = options.stagedDir;
    this.ttlMs = Math.max(1_000, options.ttlMs ?? DEFAULT_TTL_MS);
    this.now = options.now ?? Date.now;
    this.onChange = options.onChange;
  }

  list(): SpaceExtensionProposalT[] {
    this.evictExpired();
    return [...this.pending.values()]
      .map((entry) => entry.proposal)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  async propose(input: ProposeExtensionInput): Promise<SpaceExtensionProposalT> {
    this.evictExpired();
    const validated = normalizeDeclarativeManifestDraft(input.manifest);
    if (!validated.ok) {
      throw new Error(`Invalid declarative extension manifest:\n- ${validated.errors.join('\n- ')}`);
    }

    const proposalId = randomUUID();
    const bytes = await packDeclarativeManifestArchive(validated.manifest);
    await fs.mkdir(this.stagedDir, { recursive: true, mode: 0o700 });
    const stagedArchivePath = path.join(this.stagedDir, `${proposalId}.space-extension`);
    await fs.writeFile(stagedArchivePath, bytes, { flag: 'wx', mode: 0o600 });

    let inspection;
    try {
      inspection = await this.store.inspectArchive(stagedArchivePath);
    } catch (error) {
      await unlinkIfExists(stagedArchivePath);
      throw error;
    }

    // Replace any older pending proposal for the same (sessionId, extensionId) so iterative edits stay clean.
    for (const [existingId, entry] of this.pending.entries()) {
      if (
        entry.proposal.sessionId === input.sessionId &&
        entry.proposal.manifest.id === validated.manifest.id
      ) {
        await this.removeEntry(existingId, false);
      }
    }

    // Cap concurrent pending proposals by evicting the oldest entry if full.
    while (this.pending.size >= MAX_PENDING_PROPOSALS) {
      const oldest = [...this.pending.values()].sort(
        (a, b) => a.proposal.createdAt - b.proposal.createdAt,
      )[0];
      if (!oldest) break;
      await this.removeEntry(oldest.proposal.proposalId, false);
    }

    const createdAt = this.now();
    const expiresAt = createdAt + this.ttlMs;
    const trimmedSummary = input.summary?.trim().slice(0, 280);
    const proposal: SpaceExtensionProposalT = {
      proposalId,
      sessionId: input.sessionId,
      createdAt,
      expiresAt,
      ...(trimmedSummary ? { summary: trimmedSummary } : {}),
      manifest: validated.manifest,
      inspection,
    };

    const timer = setTimeout(() => {
      void this.removeEntry(proposalId, true);
    }, this.ttlMs);
    timer.unref?.();

    this.pending.set(proposalId, { proposal, stagedArchivePath, timer });
    this.emitChanged();
    return proposal;
  }

  async apply(
    input: ApplyExtensionProposalInput,
    deps: ApplyExtensionProposalDeps = {},
  ): Promise<{ readonly extension: SpaceExtensionT }> {
    this.evictExpired();
    const entry = this.pending.get(input.proposalId);
    if (!entry) {
      throw new Error('Extension proposal has expired or was already handled');
    }
    if (entry.proposal.inspection.archiveSha256 !== input.expectedArchiveSha256) {
      throw new Error('Extension proposal integrity hash mismatch; please review again');
    }

    if (
      input.replaceConfirmation &&
      input.replaceConfirmation.expectedArchiveSha256 !== input.expectedArchiveSha256
    ) {
      throw new Error('Extension proposal replacement hash mismatch; please review again');
    }

    const installOptions = input.replaceConfirmation
      ? { replaceConfirmation: input.replaceConfirmation }
      : { expectedArchiveSha256: input.expectedArchiveSha256 };
    const plan = await this.store.prepareInstall(entry.stagedArchivePath, installOptions);
    if (plan.kind === 'confirm-required') {
      throw new Error(
        'An extension with this ID is already installed; explicit replacement confirmation is required',
      );
    }

    const commit = () => this.store.install(entry.stagedArchivePath, installOptions);
    const result =
      plan.kind === 'replace-ready' && plan.existing.connectorCount > 0 && deps.deactivateConnector
        ? await deps.deactivateConnector(plan.existing.id, commit)
        : await commit();
    if ('replaceConfirmationRequired' in result) {
      throw new Error(
        'Installed extension state changed before confirmation; please review the updated proposal',
      );
    }

    let extension = result.extension;
    if (input.enable) {
      extension = await this.store.setEnabled(extension.id, true, extension.installationId);
    }

    await this.removeEntry(input.proposalId, true);
    return { extension };
  }

  async dismiss(proposalId: string): Promise<boolean> {
    return this.removeEntry(proposalId, true);
  }

  async dispose(): Promise<void> {
    const ids = [...this.pending.keys()];
    for (const id of ids) {
      await this.removeEntry(id, false);
    }
  }

  private evictExpired(): void {
    const now = this.now();
    let changed = false;
    for (const [id, entry] of this.pending.entries()) {
      if (entry.proposal.expiresAt <= now) {
        clearTimeout(entry.timer);
        this.pending.delete(id);
        void unlinkIfExists(entry.stagedArchivePath);
        changed = true;
      }
    }
    if (changed) this.emitChanged();
  }

  private async removeEntry(proposalId: string, notify: boolean): Promise<boolean> {
    const entry = this.pending.get(proposalId);
    if (!entry) return false;
    clearTimeout(entry.timer);
    this.pending.delete(proposalId);
    await unlinkIfExists(entry.stagedArchivePath);
    if (notify) this.emitChanged();
    return true;
  }

  private emitChanged(): void {
    this.onChange?.(this.list());
  }
}
