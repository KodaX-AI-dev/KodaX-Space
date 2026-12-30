// v2 Session Wiki Mount Sync & Run Snapshot Coordinator (F154 T5).
//
// Coordinates:
// 1. Project mount evaluation (writable / read-only / degraded / provider-blocked)
// 2. Syncing writableRoots, readOnlyRoots, and PromptSpec.context to v2 Host sessions
// 3. Run-start/Run-end snapshot baselines, conditional commit on mutation (Q27),
//    and explicit user-initiated Save-to-KB (Q8) intent tracking.

import { randomUUID } from 'node:crypto';
import type { HostCallParams, HostCallResult } from '@kodax-ai/kodax/client';
import type { WikiMountEvaluationT, WikiProjectMountT } from '@kodax-space/space-ipc-schema';
import { getKodaxDir } from '../kodax/data-paths.js';
import { isHostError } from '../kodax/runtime/host-catalog.js';
import { prepareWikiSessionMounts } from './mounts.js';
import { wikiRegistryStore, type WikiRegistryStore } from './registry-store.js';
import { setWikiSessionAllowedRoots } from './session-access-store.js';
import { beginWikiSnapshot, finishWikiSnapshotIfChanged } from './snapshots.js';
import type {
  FinishWikiSnapshotResult,
  PreparedWikiMount,
  PreparedWikiSessionMounts,
  WikiMountSpec,
  WikiOperationKind,
  WikiSnapshotHandle,
  WikiTokenUsage,
} from './types.js';

export const WIKI_MOUNTS_PROMPT_KEY = 'wiki-mounts';
const MAX_WIKI_PROMPT_CHARS = 8_000;
const MAX_SUMMARY_CHARS = 160;
const MAX_SETTINGS_CAS_ATTEMPTS = 3;

export type WikiSessionPolicy = HostCallParams<'session.policy.update'>['policy'];
export type WikiSessionSettingsSnapshot = Pick<
  HostCallResult<'session.settings.get', 'local'>,
  'settings' | 'revision'
>;

export interface WikiSyncHostClient {
  call<
    M extends
      | 'session.policy.get'
      | 'session.settings.get'
      | 'session.settings.update'
      | 'session.policy.update',
  >(
    method: M,
    params: HostCallParams<M>,
  ): Promise<HostCallResult<M, 'local'>>;
}

export interface WikiSessionSyncOptions {
  readonly store?: WikiRegistryStore;
  readonly kodaxHome?: string;
}

export interface SyncWikiSessionInput {
  readonly client: WikiSyncHostClient;
  readonly sessionId: string;
  readonly projectRoot: string;
  readonly activeProvider?: string;
  readonly basePolicy?: WikiSessionPolicy;
  readonly forcePolicyUpdate?: boolean;
  readonly initialSettings?: WikiSessionSettingsSnapshot;
  readonly kodaxHome?: string;
}

export interface ProjectMountEvaluationResult {
  readonly mounts: readonly WikiProjectMountT[];
  readonly prepared: PreparedWikiSessionMounts;
  readonly evaluations: readonly WikiMountEvaluationT[];
}

export interface PendingSaveIntent {
  readonly inputId?: string;
  readonly wikiId: string;
  readonly wikiName: string;
  readonly summary: string;
}

interface CapturedWikiBaseline {
  readonly wikiId: string;
  readonly wikiName: string;
  readonly rootDir: string;
  readonly handle: WikiSnapshotHandle;
}

export interface PendingWikiRunSnapshot {
  readonly sessionId: string;
  readonly kind: WikiOperationKind;
  readonly summary: string;
  readonly baselines: readonly CapturedWikiBaseline[];
}

export interface QueuedWikiRunIntent {
  readonly sessionId: string;
  readonly inputId: string;
  readonly requestId?: string;
  readonly projectRoot: string;
  readonly activeProvider?: string;
  readonly kind: WikiOperationKind;
  readonly summary: string;
  readonly fallbackSnapshot: PendingWikiRunSnapshot;
}

export interface CommittedWikiRunSnapshot {
  readonly wikiId: string;
  readonly wikiName: string;
  readonly result: FinishWikiSnapshotResult;
}

function withinPromptLimit(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length <= MAX_WIKI_PROMPT_CHARS) return trimmed;
  const cut = trimmed.lastIndexOf('\n', MAX_WIKI_PROMPT_CHARS);
  return trimmed.slice(0, cut > 0 ? cut : MAX_WIKI_PROMPT_CHARS);
}

function summarizeRunPrompt(prompt: string | undefined, kind: WikiOperationKind): string {
  const cleaned = (prompt ?? '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return kind === 'save' ? 'Save assistant message to wiki' : 'Chat wiki update';
  if (cleaned.length <= MAX_SUMMARY_CHARS) return cleaned;
  return `${cleaned.slice(0, MAX_SUMMARY_CHARS - 1)}…`;
}

function sameRootList(current: readonly string[] | undefined, desired: readonly string[]): boolean {
  const a = current ?? [];
  if (a.length !== desired.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== desired[i]) return false;
  }
  return true;
}

function mapSkipReasonToStatus(
  reason: PreparedWikiSessionMounts['skipped'][number]['reason'],
): WikiMountEvaluationT['status'] {
  switch (reason) {
    case 'provider_not_allowed':
      return 'provider_disallowed';
    case 'workspace_conflict':
      return 'workspace_conflict';
    case 'mount_overlap_conflict':
      return 'mount_overlap_conflict';
    case 'read_only_limit_exceeded':
      return 'read_only_limit_exceeded';
    case 'missing_root':
      return 'missing_root';
    case 'duplicate_root':
      return 'duplicate_root';
  }
}

export async function evaluateProjectMounts(
  store: WikiRegistryStore,
  projectRoot: string,
  options: { readonly activeProvider?: string; readonly kodaxHome?: string } = {},
): Promise<ProjectMountEvaluationResult> {
  const [mounts, wikis] = await Promise.all([
    store.listProjectMounts(projectRoot),
    store.listWikis(),
  ]);
  const wikiById = new Map(wikis.map((wiki) => [wiki.id, wiki]));
  const specs: WikiMountSpec[] = [];
  for (const mount of mounts) {
    const wiki = wikiById.get(mount.wikiId);
    if (!wiki) continue;
    specs.push({ wikiId: wiki.id, rootDir: wiki.rootDir, readOnly: mount.readOnly });
  }

  const prepared = await prepareWikiSessionMounts(specs, {
    ...(options.activeProvider !== undefined ? { activeProvider: options.activeProvider } : {}),
    workspaceRoot: projectRoot,
    kodaxHome: options.kodaxHome ?? getKodaxDir(),
  });

  const activeById = new Map(prepared.activeMounts.map((item) => [item.wikiId, item]));
  const skippedById = new Map(prepared.skipped.map((item) => [item.wikiId, item]));
  const warningById = new Map(
    prepared.warnings
      .filter(
        (warning) => warning.wikiId !== undefined && warning.code === 'writable_limit_degraded',
      )
      .map((warning) => [warning.wikiId!, warning]),
  );

  const evaluations: WikiMountEvaluationT[] = [];
  for (const mount of mounts) {
    const active = activeById.get(mount.wikiId);
    if (active) {
      const degradedWarning = active.degradedToReadOnly ? warningById.get(mount.wikiId) : undefined;
      evaluations.push({
        wikiId: mount.wikiId,
        requestedReadOnly: mount.readOnly,
        effectiveReadOnly: active.readOnly,
        active: true,
        status: active.degradedToReadOnly
          ? 'degraded_read_only'
          : active.readOnly
            ? 'read_only'
            : 'writable',
        ...(degradedWarning ? { reason: degradedWarning.message } : {}),
      });
      continue;
    }
    const skipped = skippedById.get(mount.wikiId);
    if (skipped) {
      evaluations.push({
        wikiId: mount.wikiId,
        requestedReadOnly: mount.readOnly,
        effectiveReadOnly: true,
        active: false,
        status: mapSkipReasonToStatus(skipped.reason),
        reason: skipped.message,
      });
    }
  }

  return { mounts, prepared, evaluations };
}

function mergeWikiPromptIntoPolicy(
  basePolicy: WikiSessionPolicy | undefined,
  promptText: string,
): WikiSessionPolicy {
  const existingPolicy: WikiSessionPolicy = basePolicy ? { ...basePolicy } : {};
  const existingPrompt = existingPolicy.prompt;
  const remainingContext = (existingPrompt?.context ?? []).filter(
    (entry) => entry.key !== WIKI_MOUNTS_PROMPT_KEY,
  );
  const nextContext = promptText
    ? [
        ...remainingContext,
        { key: WIKI_MOUNTS_PROMPT_KEY, kind: 'reference' as const, text: promptText },
      ]
    : remainingContext;

  const nextPrompt =
    nextContext.length > 0 || existingPrompt?.kodaxGuidance !== undefined
      ? {
          ...(existingPrompt?.kodaxGuidance !== undefined
            ? { kodaxGuidance: existingPrompt.kodaxGuidance }
            : {}),
          ...(nextContext.length > 0 ? { context: nextContext } : {}),
        }
      : undefined;

  const { prompt: _droppedPrompt, ...rest } = existingPolicy;
  return nextPrompt ? { ...rest, prompt: nextPrompt } : rest;
}

async function syncSessionRoots(
  client: WikiSyncHostClient,
  sessionId: string,
  writableRoots: readonly string[],
  readOnlyRoots: readonly string[],
  initialSettings?: WikiSessionSettingsSnapshot,
): Promise<void> {
  for (let attempt = 0; attempt < MAX_SETTINGS_CAS_ATTEMPTS; attempt += 1) {
    const current =
      attempt === 0 && initialSettings !== undefined
        ? initialSettings
        : await client.call('session.settings.get', { sessionId });
    const writableChanged = !sameRootList(current.settings.writableRoots, writableRoots);
    const readOnlyChanged = !sameRootList(current.settings.readOnlyRoots, readOnlyRoots);
    if (!writableChanged && !readOnlyChanged) return;

    const patch: HostCallParams<'session.settings.update'>['patch'] = {
      ...(writableChanged
        ? { writableRoots: writableRoots.length > 0 ? [...writableRoots] : null }
        : {}),
      ...(readOnlyChanged
        ? { readOnlyRoots: readOnlyRoots.length > 0 ? [...readOnlyRoots] : null }
        : {}),
    };

    try {
      await client.call('session.settings.update', {
        requestId: randomUUID(),
        sessionId,
        patch,
        ifRevision: current.revision,
      });
      return;
    } catch (error) {
      if (
        attempt === MAX_SETTINGS_CAS_ATTEMPTS - 1 ||
        !isHostError(error, 'conflict', 'revision_mismatch')
      ) {
        throw error;
      }
    }
  }
}

export function buildSaveToWikiPrompt(input: {
  readonly wikiName: string;
  readonly rootDir: string;
  readonly indexPath: string;
  readonly schemaPath: string;
  readonly messageContent: string;
}): string {
  const safeContent = input.messageContent
    .trim()
    .replace(/<\/?assistant-message-to-save/gi, (match) => `&lt;${match.slice(1)}`);
  return [
    `Save the verified insights from the assistant reply below into the mounted knowledge wiki "${input.wikiName}".`,
    `Follow the built-in \`wiki\` Skill and read \`${input.schemaPath}\` and \`${input.indexPath}\` before creating or updating pages under \`${input.rootDir}\`.`,
    '- Preserve exact figures, conditions, commands, and caveats; do not invent facts.',
    '- Update `index.md` for any new or renamed pages and cross-link related pages with `[[Page Title]]`.',
    '- Never modify or delete files under `raw/`.',
    '- Briefly summarize which wiki pages were created or updated when done.',
    '',
    '<assistant-message-to-save>',
    safeContent,
    '</assistant-message-to-save>',
  ].join('\n');
}

export class WikiSessionSyncCoordinator {
  private readonly store: WikiRegistryStore;
  private readonly kodaxHome?: string;
  private readonly syncLocks = new Map<string, Promise<void>>();
  private readonly lastPromptBySession = new Map<string, string>();
  private readonly pendingSaveIntents = new Map<string, PendingSaveIntent[]>();
  private readonly queuedRunIntents = new Map<string, QueuedWikiRunIntent[]>();
  private readonly activeRunSnapshots = new Map<string, PendingWikiRunSnapshot>();

  constructor(options: WikiSessionSyncOptions = {}) {
    this.store = options.store ?? wikiRegistryStore;
    this.kodaxHome = options.kodaxHome;
  }

  private async runSerialized<T>(sessionId: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.syncLocks.get(sessionId) ?? Promise.resolve();
    let result!: T;
    const next = previous
      .catch(() => undefined)
      .then(async () => {
        result = await operation();
      });
    this.syncLocks.set(sessionId, next);
    try {
      await next;
      return result;
    } finally {
      if (this.syncLocks.get(sessionId) === next) {
        this.syncLocks.delete(sessionId);
      }
    }
  }

  async syncSession(input: SyncWikiSessionInput): Promise<PreparedWikiSessionMounts> {
    return this.runSerialized(input.sessionId, async () => {
      const effectiveKodaxHome = input.kodaxHome ?? this.kodaxHome ?? getKodaxDir();
      const evaluated = await evaluateProjectMounts(this.store, input.projectRoot, {
        ...(input.activeProvider !== undefined ? { activeProvider: input.activeProvider } : {}),
        kodaxHome: effectiveKodaxHome,
      });
      const { prepared } = evaluated;

      await setWikiSessionAllowedRoots(
        effectiveKodaxHome,
        input.sessionId,
        prepared.activeMounts.map((mount) => mount.rootDir),
        {
          readOnlyRoots: prepared.activeMounts
            .filter((mount) => mount.readOnly)
            .map((mount) => mount.rootDir),
        },
      );

      await syncSessionRoots(
        input.client,
        input.sessionId,
        prepared.writableRoots,
        prepared.readOnlyRoots,
        input.initialSettings,
      );

      const promptText = prepared.promptSection ? withinPromptLimit(prepared.promptSection) : '';
      const previousPrompt = this.lastPromptBySession.get(input.sessionId);

      if (input.basePolicy !== undefined) {
        const nextPolicy = mergeWikiPromptIntoPolicy(input.basePolicy, promptText);
        await input.client.call('session.policy.update', {
          requestId: randomUUID(),
          sessionId: input.sessionId,
          policy: nextPolicy,
        });
        this.lastPromptBySession.set(input.sessionId, promptText);
      } else {
        const shouldSkip =
          !input.forcePolicyUpdate && previousPrompt !== undefined && promptText === previousPrompt;
        if (!shouldSkip) {
          for (let attempt = 0; attempt < MAX_SETTINGS_CAS_ATTEMPTS; attempt += 1) {
            const { policy: existingPolicy } = await input.client.call('session.policy.get', {
              sessionId: input.sessionId,
            });
            const hadWikiEntry = Boolean(
              existingPolicy?.prompt?.context?.some(
                (entry) => entry.key === WIKI_MOUNTS_PROMPT_KEY,
              ),
            );
            if (promptText !== '' || hadWikiEntry) {
              const nextPolicy = mergeWikiPromptIntoPolicy(existingPolicy, promptText);
              const promptOnlyPolicy: WikiSessionPolicy =
                nextPolicy.prompt !== undefined ? { prompt: nextPolicy.prompt } : {};
              try {
                await input.client.call('session.policy.update', {
                  requestId: randomUUID(),
                  sessionId: input.sessionId,
                  ifPrompt: existingPolicy?.prompt ?? null,
                  policy: promptOnlyPolicy,
                });
              } catch (error) {
                if (attempt < MAX_SETTINGS_CAS_ATTEMPTS - 1 && isHostError(error, 'conflict')) {
                  continue;
                }
                throw error;
              }
            }
            this.lastPromptBySession.set(input.sessionId, promptText);
            break;
          }
        }
      }

      return prepared;
    });
  }

  forgetSession(sessionId: string): void {
    this.lastPromptBySession.delete(sessionId);
    this.pendingSaveIntents.delete(sessionId);
    this.queuedRunIntents.delete(sessionId);
  }

  markPendingSaveIntent(sessionId: string, intent: PendingSaveIntent): () => void {
    const queue = this.pendingSaveIntents.get(sessionId) ?? [];
    queue.push(intent);
    this.pendingSaveIntents.set(sessionId, queue);
    return () => {
      const current = this.pendingSaveIntents.get(sessionId);
      if (!current) return;
      const idx = current.indexOf(intent);
      if (idx >= 0) current.splice(idx, 1);
      if (current.length === 0) this.pendingSaveIntents.delete(sessionId);
    };
  }

  private consumePendingSaveIntent(
    sessionId: string,
    inputId?: string,
  ): PendingSaveIntent | undefined {
    const queue = this.pendingSaveIntents.get(sessionId);
    if (!queue || queue.length === 0) return undefined;
    let index = -1;
    if (inputId !== undefined) {
      index = queue.findIndex((item) => item.inputId === inputId);
    }
    if (index < 0) {
      index = queue.findIndex((item) => item.inputId === undefined);
    }
    if (index < 0) return undefined;
    const [matched] = queue.splice(index, 1);
    if (queue.length === 0) this.pendingSaveIntents.delete(sessionId);
    return matched;
  }

  private async captureWritableBaselines(input: {
    readonly projectRoot: string;
    readonly activeProvider?: string;
    readonly prepared?: PreparedWikiSessionMounts;
  }): Promise<CapturedWikiBaseline[]> {
    const prepared =
      input.prepared ??
      (
        await evaluateProjectMounts(this.store, input.projectRoot, {
          ...(input.activeProvider !== undefined ? { activeProvider: input.activeProvider } : {}),
          ...(this.kodaxHome ? { kodaxHome: this.kodaxHome } : {}),
        })
      ).prepared;

    const writableMounts: readonly PreparedWikiMount[] = prepared.activeMounts.filter(
      (mount) => !mount.readOnly,
    );
    const baselines: CapturedWikiBaseline[] = [];
    for (const mount of writableMounts) {
      const handle = await beginWikiSnapshot(mount.rootDir);
      baselines.push({
        wikiId: mount.wikiId,
        wikiName: mount.name,
        rootDir: mount.rootDir,
        handle,
      });
    }
    return baselines;
  }

  async beginRunSnapshots(input: {
    readonly sessionId: string;
    readonly projectRoot: string;
    readonly activeProvider?: string;
    readonly prepared?: PreparedWikiSessionMounts;
    readonly inputId?: string;
    readonly promptSummary?: string;
  }): Promise<PendingWikiRunSnapshot | null> {
    const saveIntent = this.consumePendingSaveIntent(input.sessionId, input.inputId);
    const baselines = await this.captureWritableBaselines({
      projectRoot: input.projectRoot,
      ...(input.activeProvider !== undefined ? { activeProvider: input.activeProvider } : {}),
      ...(input.prepared !== undefined ? { prepared: input.prepared } : {}),
    });
    if (baselines.length === 0) return null;

    const kind: WikiOperationKind = saveIntent ? 'save' : 'ingest';
    const summary = saveIntent ? saveIntent.summary : summarizeRunPrompt(input.promptSummary, kind);

    return {
      sessionId: input.sessionId,
      kind,
      summary,
      baselines,
    };
  }

  enqueueQueuedRunIntent(input: {
    readonly sessionId: string;
    readonly inputId: string;
    readonly requestId?: string;
    readonly projectRoot: string;
    readonly activeProvider?: string;
    readonly pending: PendingWikiRunSnapshot;
  }): void {
    const queue = this.queuedRunIntents.get(input.sessionId) ?? [];
    const existingIndex = queue.findIndex(
      (item) =>
        item.inputId === input.inputId ||
        (input.requestId !== undefined &&
          (item.inputId === input.requestId || item.requestId === input.requestId)),
    );
    if (existingIndex >= 0) {
      const existing = queue[existingIndex]!;
      queue[existingIndex] = {
        ...existing,
        inputId: input.inputId,
        ...(input.requestId !== undefined ? { requestId: input.requestId } : {}),
        projectRoot: input.projectRoot,
        ...(input.activeProvider !== undefined ? { activeProvider: input.activeProvider } : {}),
        fallbackSnapshot: {
          ...input.pending,
          kind: existing.kind,
          summary: existing.summary,
        },
      };
    } else {
      queue.push({
        sessionId: input.sessionId,
        inputId: input.inputId,
        ...(input.requestId !== undefined ? { requestId: input.requestId } : {}),
        projectRoot: input.projectRoot,
        ...(input.activeProvider !== undefined ? { activeProvider: input.activeProvider } : {}),
        kind: input.pending.kind,
        summary: input.pending.summary,
        fallbackSnapshot: input.pending,
      });
    }
    this.queuedRunIntents.set(input.sessionId, queue);
  }

  cancelQueuedRunIntent(sessionId: string, inputId: string): boolean {
    const queue = this.queuedRunIntents.get(sessionId);
    if (!queue || queue.length === 0) return false;
    const idx = queue.findIndex((item) => item.inputId === inputId || item.requestId === inputId);
    if (idx < 0) return false;
    queue.splice(idx, 1);
    if (queue.length === 0) this.queuedRunIntents.delete(sessionId);
    return true;
  }

  hasQueuedRunIntents(sessionId: string): boolean {
    return (this.queuedRunIntents.get(sessionId)?.length ?? 0) > 0;
  }

  hasActiveRunSnapshot(runId: string): boolean {
    return this.activeRunSnapshots.has(runId);
  }

  async refreshNextQueuedBaseline(sessionId: string): Promise<void> {
    const queue = this.queuedRunIntents.get(sessionId);
    if (!queue || queue.length === 0) return;
    const next = queue[0]!;
    const baselines = await this.captureWritableBaselines({
      projectRoot: next.projectRoot,
      ...(next.activeProvider !== undefined ? { activeProvider: next.activeProvider } : {}),
    });
    if (baselines.length === 0) return;
    const currentQueue = this.queuedRunIntents.get(sessionId);
    const currentIdx = currentQueue ? currentQueue.indexOf(next) : -1;
    if (currentIdx < 0 || !currentQueue) return;
    currentQueue[currentIdx] = {
      ...next,
      fallbackSnapshot: {
        sessionId: next.sessionId,
        kind: next.kind,
        summary: next.summary,
        baselines,
      },
    };
  }

  async activateQueuedRunSnapshot(input: {
    readonly sessionId: string;
    readonly runId: string;
    readonly inputId?: string;
    readonly refreshBaseline?: boolean;
  }): Promise<PendingWikiRunSnapshot | null> {
    if (this.activeRunSnapshots.has(input.runId)) return null;
    const queue = this.queuedRunIntents.get(input.sessionId);
    if (!queue || queue.length === 0) return null;

    let index = -1;
    if (input.inputId !== undefined) {
      index = queue.findIndex(
        (item) => item.inputId === input.inputId || item.requestId === input.inputId,
      );
    } else {
      index = 0;
    }
    if (index < 0) return null;

    const [intent] = queue.splice(index, 1);
    if (queue.length === 0) this.queuedRunIntents.delete(input.sessionId);
    if (!intent) return null;

    let snapshot: PendingWikiRunSnapshot;
    if (input.refreshBaseline !== false) {
      const baselines = await this.captureWritableBaselines({
        projectRoot: intent.projectRoot,
        ...(intent.activeProvider !== undefined ? { activeProvider: intent.activeProvider } : {}),
      });
      if (baselines.length === 0) return null;
      snapshot = {
        sessionId: intent.sessionId,
        kind: intent.kind,
        summary: intent.summary,
        baselines,
      };
    } else {
      snapshot = intent.fallbackSnapshot;
    }

    this.attachRunSnapshot(input.runId, snapshot);
    return snapshot;
  }

  attachRunSnapshot(runId: string, pending: PendingWikiRunSnapshot): void {
    this.activeRunSnapshots.set(runId, pending);
  }

  discardRunSnapshot(runId: string): void {
    this.activeRunSnapshots.delete(runId);
  }

  async finishRunSnapshots(
    runId: string,
    options: { readonly usage?: WikiTokenUsage; readonly phase?: string } = {},
  ): Promise<CommittedWikiRunSnapshot[]> {
    const pending = this.activeRunSnapshots.get(runId);
    if (!pending) return [];
    this.activeRunSnapshots.delete(runId);

    const committed: CommittedWikiRunSnapshot[] = [];
    for (const baseline of pending.baselines) {
      const result = await finishWikiSnapshotIfChanged(baseline.rootDir, baseline.handle, {
        kind: pending.kind,
        summary: pending.summary,
        ...(options.usage ? { usage: options.usage } : {}),
      });
      if (result) {
        committed.push({
          wikiId: baseline.wikiId,
          wikiName: baseline.wikiName,
          result,
        });
      }
    }
    return committed;
  }
}

export const wikiSessionSync = new WikiSessionSyncCoordinator();
