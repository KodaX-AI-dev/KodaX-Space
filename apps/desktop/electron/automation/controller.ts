// AutomationController — Seam 1 deep module for F097 Local Automations.

import { createHash, randomUUID } from 'node:crypto';
import { constants as fsConstants, promises as fs } from 'node:fs';
import path from 'node:path';
import type { HostCallParams, HostCallResult } from '@kodax-ai/kodax/client';
import type {
  AutomationBudgetT,
  AutomationChangedPayloadT,
  AutomationDefinitionT,
  AutomationErrorKindT,
  AutomationResolveReviewActionT,
  AutomationRunRecordT,
  AutomationRunStatusT,
  AutomationSessionModeT,
  AutomationTriggerKindT,
  ChannelInput,
  ChannelOutput,
} from '@kodax-space/space-ipc-schema';
import { isHostError } from '../kodax/runtime/host-catalog.js';
import { runtimeHostAdapter } from '../kodax/runtime-host-adapter.js';
import { loadKodaxCustomProviders, loadKodaxProviderModelTiers } from '../kodax/user-config.js';
import { providerConfigStore } from '../providers/config.js';
import { validateProjectRoot } from '../ipc/validate.js';
import {
  commitTerminalRunTransition,
  computeTransientBackoffMs,
  recoverAutomationsOnBoot,
  resolveAutomationReview,
  rollbackPreDispatchTriggerPending,
} from './checkpoint.js';
import {
  WatchProbeError,
  probeWatchTrigger,
  type WatchTriggerT,
} from './file-streams.js';
import { AUTOMATION_QUIET_SIGNAL_REASON } from './mark-quiet-tool.js';
import type { AutomationNetworkClient } from './network-policy.js';
import {
  SCHEMA_DRIFT_RECHECK_MS,
  TRANSIENT_WARNING_THRESHOLD,
  computeNetworkTransientBackoffMs,
  isNetworkTriggerDue,
  probeDataWatchTrigger,
  probeFeedTrigger,
  type NetworkTriggerT,
} from './probes.js';
import { AutomationScheduler, type ScheduledDispatchTarget } from './scheduler.js';
import { AutomationStore, type AutomationListFilter, type AutomationTriggerState } from './store.js';
import {
  allTriggersConsumed,
  previewNextRuns,
  summarizeTriggers,
  type TimeTriggerT,
} from './time.js';
import { resolveAutomationToolPolicy } from './tool-profiles.js';

const DEFAULT_WAIT_TIMEOUT_MS = 15_000;
const MAX_SUMMARY_CHARS = 1000;
const MAX_QUIET_REASON_CHARS = 512;
const MAX_CONTINUITY_CONTEXT_CHARS = 1000;
const MAX_ERROR_CHARS = 1024;
const WAITING_INTERACTION_PHASES = new Set(['waiting_permission', 'waiting_user_input']);

export class AutomationNotFoundError extends Error {
  readonly code = 'AUTOMATION_NOT_FOUND';
  constructor(id: string) {
    super(`Automation not found: ${id}`);
    this.name = 'AutomationNotFoundError';
  }
}

export class AutomationConflictError extends Error {
  readonly code = 'AUTOMATION_REVISION_CONFLICT';
  constructor(id: string) {
    super(`Automation revision conflict for ${id}; refresh and retry.`);
    this.name = 'AutomationConflictError';
  }
}

export class AutomationValidationError extends Error {
  readonly code = 'AUTOMATION_VALIDATION_ERROR';
  constructor(message: string) {
    super(message);
    this.name = 'AutomationValidationError';
  }
}

export interface AutomationClock {
  now(): number;
}

export const AUTOMATION_HOST_REQUEST_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

export function buildAutomationRequestId(
  definitionId: string,
  revisionId: string,
  triggerInstance: string,
): string {
  const digest = createHash('sha256')
    .update(`${definitionId}\0${revisionId}\0${triggerInstance}`)
    .digest('hex')
    .slice(0, 48);
  return `f097_${digest}`;
}

export type HostSessionPolicy = HostCallParams<'session.policy.update'>['policy'];

export interface AutomationPromptContextEntry {
  readonly key: string;
  readonly kind: 'rule' | 'reference';
  readonly text: string;
}

export interface AutomationHostDispatchRequest {
  readonly definition: AutomationDefinitionT;
  readonly requestId: string;
  readonly targetSessionId?: string;
  readonly onSessionResolved?: (sessionId: string) => void;
  readonly policy: {
    readonly tools?: readonly string[];
    readonly allowBackgroundShell: boolean;
    readonly interactions: 'wait';
    readonly budget?: AutomationBudgetT;
    readonly prompt?: {
      readonly context: readonly AutomationPromptContextEntry[];
    };
  };
}

export interface AutomationHostDispatchResult {
  readonly sessionId: string;
  readonly runId: string;
}

export interface AutomationRunUsage {
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly totalTokens?: number;
}

export interface AutomationHostRunObservation {
  readonly phase: string;
  readonly outcome?: {
    readonly status: 'completed' | 'failed' | 'cancelled' | 'interrupted' | 'unknown';
    readonly finalText?: string;
    readonly message?: string;
    readonly signalReason?: string;
    readonly usage?: AutomationRunUsage;
    readonly totalTokens?: number;
  };
}

export interface AutomationHostAdapter {
  dispatchRun(req: AutomationHostDispatchRequest): Promise<AutomationHostDispatchResult>;
  waitForRunStep(
    runId: string,
    options?: { readonly timeoutMs?: number; readonly signal?: AbortSignal },
  ): Promise<AutomationHostRunObservation>;
}

export interface AutomationNotificationEvent {
  readonly kind: 'completed' | 'waiting_interaction' | 'failed' | 'needs_review' | 'warning';
  readonly definition: AutomationDefinitionT;
  readonly run?: AutomationRunRecordT;
  readonly message?: string;
  readonly errorKind?: AutomationErrorKindT;
}

export interface AutomationControllerOptions {
  readonly dbPath?: string;
  readonly hostAdapter?: AutomationHostAdapter;
  readonly networkClient?: AutomationNetworkClient;
  readonly clock?: AutomationClock;
  readonly random?: () => number;
  readonly onChanged?: (event: AutomationChangedPayloadT) => void;
  readonly archiveSession?: (sessionId: string) => Promise<void>;
  readonly notify?: (event: AutomationNotificationEvent) => void | Promise<void>;
  readonly assertProjectAccessible?: (projectRoot: string) => Promise<string>;
  readonly generateId?: () => string;
}

export type AutomationCreateInput = Omit<
  ChannelInput<'automation.create'>,
  | 'enabled'
  | 'sessionMode'
  | 'continuityRuns'
  | 'toolProfile'
  | 'permissionMode'
  | 'missedRun'
  | 'overlap'
  | 'triggers'
> &
  Partial<
    Pick<
      ChannelInput<'automation.create'>,
      | 'enabled'
      | 'sessionMode'
      | 'continuityRuns'
      | 'toolProfile'
      | 'permissionMode'
      | 'missedRun'
      | 'overlap'
      | 'triggers'
    >
  >;

export type AutomationUpdateInput = ChannelInput<'automation.update'>;
export type AutomationSetEnabledInput = ChannelInput<'automation.setEnabled'>;
export type AutomationPreviewScheduleInput = Omit<
  ChannelInput<'automation.previewSchedule'>,
  'count'
> & { readonly count?: number };

function truncate(text: string | undefined, maxLen: number): string | undefined {
  if (!text) return undefined;
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  return trimmed.length <= maxLen ? trimmed : `${trimmed.slice(0, maxLen - 1)}…`;
}

function mapOutcomeStatus(
  status: NonNullable<AutomationHostRunObservation['outcome']>['status'],
): AutomationRunStatusT {
  if (status === 'completed') return 'completed';
  if (status === 'cancelled' || status === 'interrupted') return 'stopped';
  return 'failed';
}

function parseQuietSignalReason(signalReason: string | undefined): {
  readonly quiet: boolean;
  readonly quietReason?: string;
} {
  if (!signalReason) return { quiet: false };
  const trimmed = signalReason.trim();
  if (trimmed === AUTOMATION_QUIET_SIGNAL_REASON || trimmed === 'quiet') {
    return { quiet: true };
  }
  if (trimmed.startsWith(`${AUTOMATION_QUIET_SIGNAL_REASON}:`)) {
    const detail = trimmed.slice(AUTOMATION_QUIET_SIGNAL_REASON.length + 1).trim();
    return { quiet: true, ...(detail ? { quietReason: detail } : {}) };
  }
  return { quiet: false };
}

function buildContinuityContext(runs: readonly AutomationRunRecordT[]): string | undefined {
  if (runs.length === 0) return undefined;
  const chronological = [...runs].reverse();
  const header =
    'Previous completed runs of this automation (for continuity — avoid repeating unchanged findings):';
  const parts: string[] = [header];
  let used = header.length;
  for (const run of chronological) {
    const summary = run.summary?.trim();
    if (!summary) continue;
    const prefix = `\n- [${run.endedAt ?? run.startedAt}] `;
    const remaining = MAX_CONTINUITY_CONTEXT_CHARS - used - prefix.length;
    if (remaining <= 16) break;
    const clipped =
      summary.length <= remaining ? summary : `${summary.slice(0, remaining - 1)}…`;
    parts.push(`${prefix}${clipped}`);
    used += prefix.length + clipped.length;
  }
  return parts.length > 1 ? parts.join('') : undefined;
}

export interface AutomationProductionHostClient {
  call<
    M extends
      | 'session.get'
      | 'session.create'
      | 'session.settings.get'
      | 'session.settings.update'
      | 'session.policy.get'
      | 'session.policy.update'
      | 'input.submit'
      | 'run.wait'
      | 'run.get',
  >(
    method: M,
    params: HostCallParams<M>,
    options?: { readonly signal?: AbortSignal },
  ): Promise<HostCallResult<M, 'local'>>;
}

export interface ProductionHostAdapterDeps {
  readonly getClient?: () => Promise<AutomationProductionHostClient>;
  readonly issueRunLeases?: (
    client: AutomationProductionHostClient,
    sessionId: string,
    provider?: string,
  ) => Promise<{
    readonly credential?: string;
    readonly hostTools?: string;
    readonly assertCanSubmit?: () => void;
  }>;
  readonly syncSessionPolicyAndWikis?: (
    sessionId: string,
    options: { readonly projectRoot: string; readonly activeProvider?: string },
  ) => Promise<void>;
  readonly resolveTierModel?: (
    providerId: string | undefined,
    tier: 'default' | 'fast' | 'deep' | undefined,
  ) => Promise<string | undefined>;
}

async function resolveDefaultAutomationTierModel(
  providerId: string | undefined,
  tier: 'default' | 'fast' | 'deep' | undefined,
): Promise<string | undefined> {
  if (!providerId || !tier || tier === 'default') return undefined;
  const builtinTiers = await loadKodaxProviderModelTiers();
  const builtinEntry = builtinTiers[providerId];
  const builtinModel = tier === 'fast' ? builtinEntry?.fast : builtinEntry?.deep;
  if (builtinModel) return builtinModel;

  await providerConfigStore.load();
  const spaceCustom = providerConfigStore.getCustom(providerId);
  if (spaceCustom) {
    return tier === 'fast' ? spaceCustom.fastModel : spaceCustom.deepModel;
  }
  const kodaxCustom = (await loadKodaxCustomProviders()).find((c) => c.id === providerId);
  if (kodaxCustom) {
    return tier === 'fast' ? kodaxCustom.fastModel : kodaxCustom.deepModel;
  }
  return undefined;
}

export function mergeAutomationSessionPolicy(
  existingPolicy: HostSessionPolicy | undefined,
  automationPolicy: AutomationHostDispatchRequest['policy'],
  leases?: { readonly credential?: string; readonly hostTools?: string },
): HostSessionPolicy {
  const base: HostSessionPolicy = existingPolicy ? { ...existingPolicy } : {};
  const preservedContext = (base.prompt?.context ?? []).filter(
    (entry) => !entry.key.startsWith('f097-'),
  );
  const mergedContext = [
    ...preservedContext,
    ...(automationPolicy.prompt?.context ?? []),
  ];
  const mergedPrompt =
    mergedContext.length > 0 || base.prompt?.kodaxGuidance !== undefined
      ? {
          ...(base.prompt?.kodaxGuidance !== undefined
            ? { kodaxGuidance: base.prompt.kodaxGuidance }
            : {}),
          ...(mergedContext.length > 0 ? { context: mergedContext } : {}),
        }
      : undefined;

  const mergedLeases =
    leases?.credential || leases?.hostTools
      ? {
          ...(base.leases ?? {}),
          ...(leases.credential ? { credential: leases.credential } : {}),
          ...(leases.hostTools ? { hostTools: leases.hostTools } : {}),
        }
      : base.leases;

  const mergedBudget = automationPolicy.budget
    ? { ...(base.budget ?? {}), ...automationPolicy.budget }
    : base.budget;

  const {
    tools: _droppedTools,
    prompt: _droppedPrompt,
    leases: _droppedLeases,
    budget: _droppedBudget,
    ...rest
  } = base;

  return {
    ...rest,
    ...(automationPolicy.tools ? { tools: [...automationPolicy.tools] } : {}),
    allowBackgroundShell: automationPolicy.allowBackgroundShell,
    interactions: 'wait',
    ...(mergedBudget ? { budget: mergedBudget } : {}),
    ...(mergedPrompt ? { prompt: mergedPrompt } : {}),
    ...(mergedLeases ? { leases: mergedLeases } : {}),
  };
}

async function resolveSessionIdForDispatch(
  client: AutomationProductionHostClient,
  req: AutomationHostDispatchRequest,
): Promise<string> {
  const { definition } = req;
  if (definition.sessionMode === 'reuse_dedicated' && req.targetSessionId) {
    try {
      await client.call('session.get', { sessionId: req.targetSessionId });
      return req.targetSessionId;
    } catch (err) {
      if (!isHostError(err, 'not_found')) throw err;
    }
  }
  const { session } = await client.call('session.create', {
    requestId: `${req.requestId}_session`,
    projectRoot: definition.projectRoot,
    surface: definition.surface === 'partner' ? 'partner' : 'space-desktop',
    ...(definition.surface === 'partner' ? { profileId: 'kodax-space.partner' } : {}),
    tag: definition.surface,
    title: definition.name,
  });
  return session.id;
}

async function defaultAssertProjectAccessible(rawProjectRoot: string): Promise<string> {
  let normalized: string;
  try {
    normalized = validateProjectRoot(rawProjectRoot);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new AutomationValidationError(`Invalid projectRoot: ${detail}`);
  }
  try {
    const stats = await fs.stat(normalized);
    if (!stats.isDirectory()) {
      throw new AutomationValidationError(`projectRoot is not a directory: ${path.basename(normalized)}`);
    }
    await fs.access(normalized, fsConstants.R_OK);
  } catch (err) {
    if (err instanceof AutomationValidationError) throw err;
    throw new AutomationValidationError(`projectRoot is missing or inaccessible: ${path.basename(normalized)}`);
  }
  return normalized;
}

export function createProductionAutomationHostAdapter(
  deps: ProductionHostAdapterDeps = {},
): AutomationHostAdapter {
  const getClient: () => Promise<AutomationProductionHostClient> =
    deps.getClient ?? (() => runtimeHostAdapter.hostClient());
  const issueRunLeases: NonNullable<ProductionHostAdapterDeps['issueRunLeases']> =
    deps.issueRunLeases ??
    ((client, sessionId, provider) =>
      runtimeHostAdapter.issueRunLeasesForSession(
        client as Awaited<ReturnType<typeof runtimeHostAdapter.hostClient>>,
        sessionId,
        provider,
      ));
  const syncSessionPolicyAndWikis: NonNullable<
    ProductionHostAdapterDeps['syncSessionPolicyAndWikis']
  > =
    deps.syncSessionPolicyAndWikis ??
    ((sessionId, options) => runtimeHostAdapter.syncWikiMountsForSession(sessionId, options));
  const resolveTierModel: NonNullable<ProductionHostAdapterDeps['resolveTierModel']> =
    deps.resolveTierModel ?? resolveDefaultAutomationTierModel;

  return {
    async dispatchRun(req) {
      const client = await getClient();
      const { definition } = req;
      const sessionId = await resolveSessionIdForDispatch(client, req);

      const currentSettings = await client.call('session.settings.get', {
        sessionId,
      });
      const effectiveProvider = definition.provider ?? currentSettings.settings.provider;
      const tierModel =
        !definition.model && definition.modelTier && definition.modelTier !== 'default'
          ? await resolveTierModel(effectiveProvider, definition.modelTier)
          : undefined;
      const effectiveModel = definition.model ?? tierModel;
      await client.call('session.settings.update', {
        requestId: `${req.requestId}_settings`,
        sessionId,
        ifRevision: currentSettings.revision,
        patch: {
          permissionMode: definition.permissionMode,
          ...(definition.provider ? { provider: definition.provider } : {}),
          ...(effectiveModel ? { model: effectiveModel } : {}),
        },
      });

      await syncSessionPolicyAndWikis(sessionId, {
        projectRoot: definition.projectRoot,
        ...(effectiveProvider ? { activeProvider: effectiveProvider } : {}),
      });

      const { assertCanSubmit, ...leases } = await issueRunLeases(
        client,
        sessionId,
        effectiveProvider,
      );

      const { policy: existingPolicy } = await client.call('session.policy.get', {
        sessionId,
      });
      const mergedPolicy = mergeAutomationSessionPolicy(existingPolicy, req.policy, leases);

      await client.call('session.policy.update', {
        requestId: `${req.requestId}_policy`,
        sessionId,
        policy: mergedPolicy,
      });

      req.onSessionResolved?.(sessionId);
      assertCanSubmit?.();
      const { input: accepted } = await client.call('input.submit', {
        requestId: `${req.requestId}_input`,
        sessionId,
        text: definition.prompt,
        delivery: 'immediate',
        ...(leases.credential || leases.hostTools ? { leases } : {}),
      });
      if (!accepted.runId) {
        throw new Error('Host accepted automation input without returning a runId.');
      }
      return { sessionId, runId: accepted.runId };
    },

    async waitForRunStep(runId, options) {
      const client = await getClient();
      const timeoutMs = options?.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS;
      try {
        const { run } = await client.call(
          'run.wait',
          { runId, timeoutMs },
          options?.signal ? { signal: options.signal } : undefined,
        );
        return toRunObservation(run);
      } catch (err) {
        if (
          isHostError(err, 'timeout', 'run_in_progress') ||
          isHostError(err, 'timeout', 'run_waiting')
        ) {
          const { run } = await client.call('run.get', { runId });
          return toRunObservation(run);
        }
        throw err;
      }
    },
  };
}

function toRunObservation(run: {
  readonly phase: string;
  readonly outcome?: {
    readonly status: 'completed' | 'failed' | 'cancelled' | 'interrupted' | 'unknown';
    readonly finalText?: string;
    readonly message?: string;
    readonly signalReason?: string;
    readonly usage?: {
      readonly inputTokens?: number;
      readonly outputTokens?: number;
      readonly totalTokens?: number;
    };
  };
}): AutomationHostRunObservation {
  if (!run.outcome) return { phase: run.phase };
  const usage = run.outcome.usage
    ? {
        ...(run.outcome.usage.inputTokens !== undefined
          ? { inputTokens: run.outcome.usage.inputTokens }
          : {}),
        ...(run.outcome.usage.outputTokens !== undefined
          ? { outputTokens: run.outcome.usage.outputTokens }
          : {}),
        ...(run.outcome.usage.totalTokens !== undefined
          ? { totalTokens: run.outcome.usage.totalTokens }
          : {}),
      }
    : undefined;
  return {
    phase: run.phase,
    outcome: {
      status: run.outcome.status,
      ...(run.outcome.finalText !== undefined ? { finalText: run.outcome.finalText } : {}),
      ...(run.outcome.message !== undefined ? { message: run.outcome.message } : {}),
      ...(run.outcome.signalReason !== undefined
        ? { signalReason: run.outcome.signalReason }
        : {}),
      ...(usage ? { usage } : {}),
      ...(run.outcome.usage?.totalTokens !== undefined
        ? { totalTokens: run.outcome.usage.totalTokens }
        : {}),
    },
  };
}

export class AutomationController {
  private readonly store: AutomationStore;
  private readonly hostAdapter: AutomationHostAdapter;
  private readonly networkClient?: AutomationNetworkClient;
  private readonly clock: AutomationClock;
  private readonly random: () => number;
  private readonly onChanged?: (event: AutomationChangedPayloadT) => void;
  private readonly archiveSession?: (sessionId: string) => Promise<void>;
  private readonly notify?: (event: AutomationNotificationEvent) => void | Promise<void>;
  private readonly assertProjectAccessible: (projectRoot: string) => Promise<string>;
  private readonly generateId: () => string;
  private readonly scheduler: AutomationScheduler;
  private readonly activeTrackers = new Set<Promise<void>>();
  private readonly activeRunDefinitions = new Set<string>();
  private readonly pendingSessionModes = new Map<string, AutomationSessionModeT>();
  private readonly archivedQuietSessions = new Set<string>();
  private readonly trackerAbort = new AbortController();
  private closed = false;

  constructor(options: AutomationControllerOptions = {}) {
    this.store = new AutomationStore(options.dbPath);
    this.hostAdapter = options.hostAdapter ?? createProductionAutomationHostAdapter();
    this.networkClient = options.networkClient;
    this.clock = options.clock ?? { now: () => Date.now() };
    this.random = options.random ?? Math.random;
    this.onChanged = options.onChanged;
    this.archiveSession = options.archiveSession;
    this.notify = options.notify;
    this.assertProjectAccessible =
      options.assertProjectAccessible ?? defaultAssertProjectAccessible;
    this.generateId = options.generateId ?? (() => randomUUID());
    this.scheduler = new AutomationScheduler({
      store: this.store,
      clock: this.clock,
      isRunning: (definitionId) => this.activeRunDefinitions.has(definitionId),
      dispatchScheduled: (target) => this.dispatchScheduled(target),
      recordSkippedRun: (def, trigger, slotMs, status, summary) =>
        this.recordSkippedRun(def, trigger, slotMs, status, summary),
      onDefinitionUpdated: (definitionId) =>
        this.emit({ reason: 'updated', definitionId }),
      evaluateProbeTriggers: (def) => this.evaluateProbeTriggers(def),
    });
  }

  lookupAutomationSession(
    sessionId: string,
  ): { readonly sessionMode: AutomationSessionModeT } | null {
    if (this.closed) return null;
    const pendingMode = this.pendingSessionModes.get(sessionId);
    if (pendingMode) {
      return { sessionMode: pendingMode };
    }
    const found = this.store.findRunBySessionId(sessionId);
    return found ? { sessionMode: found.sessionMode } : null;
  }

  async archiveQuietSession(sessionId: string): Promise<void> {
    if (this.closed || this.archivedQuietSessions.has(sessionId)) return;
    const archived = await this.safeArchiveSession(sessionId);
    if (archived) {
      this.archivedQuietSessions.add(sessionId);
    }
  }

  start(): void {
    if (this.closed) return;
    this.scheduler.start();
  }

  stop(): void {
    this.scheduler.stop();
  }

  recoverOnBoot(): string[] {
    if (this.closed) return [];
    const recoveredIds = recoverAutomationsOnBoot(this.store, this.nowIso());
    for (const id of recoveredIds) {
      const def = this.store.getDefinition(id);
      if (def && def.enabled && def.state === 'ready') {
        const nextFireAt = this.scheduler.syncTriggerDueTimes(def);
        if (nextFireAt !== def.nextFireAt) {
          this.store.updateDefinition({
            ...def,
            ...(nextFireAt !== undefined ? { nextFireAt } : { nextFireAt: undefined }),
          });
        }
      }
      this.emit({ reason: 'updated', definitionId: id });
    }
    return recoveredIds;
  }

  async resolveReview(
    definitionId: string,
    action: AutomationResolveReviewActionT,
  ): Promise<AutomationDefinitionT> {
    const existing = this.store.getDefinition(definitionId);
    if (!existing) throw new AutomationNotFoundError(definitionId);
    if (existing.state !== 'needs_review') {
      throw new AutomationValidationError(
        `Automation ${definitionId} is not awaiting review (current state: ${existing.state}).`,
      );
    }
    const resolved = resolveAutomationReview(this.store, {
      definition: existing,
      action,
      nextRevisionId: `rev-${this.generateId()}`,
      nowIso: this.nowIso(),
    });
    const nextFireAt = this.scheduler.syncTriggerDueTimes(resolved);
    if (nextFireAt !== resolved.nextFireAt) {
      this.store.updateDefinition({
        ...resolved,
        ...(nextFireAt !== undefined ? { nextFireAt } : { nextFireAt: undefined }),
      });
    }
    const hydrated = this.store.getDefinition(resolved.id) ?? resolved;
    this.emit({ reason: 'updated', definitionId: hydrated.id });
    return hydrated;
  }

  async dryRunTrigger(
    input: ChannelInput<'automation.dryRunTrigger'>,
  ): Promise<ChannelOutput<'automation.dryRunTrigger'>> {
    if (input.trigger.kind === 'feed') {
      const result = await probeFeedTrigger({
        trigger: input.trigger,
        previousCursor: input.previousCursor,
        dryRun: true,
        networkClient: this.networkClient,
        clock: () => this.clock.now(),
      });
      return this.formatNetworkDryRunOutput(result);
    }
    if (input.trigger.kind === 'data_watch') {
      const result = await probeDataWatchTrigger({
        trigger: input.trigger,
        previousCursor: input.previousCursor,
        networkClient: this.networkClient,
        clock: () => this.clock.now(),
      });
      return this.formatNetworkDryRunOutput(result);
    }
    if (input.trigger.kind !== 'watch') {
      return {
        matched: false,
        zeroTokenQuiet: true,
        summary: 'Dry-run probe is supported for watch, feed, and data_watch triggers.',
      };
    }
    try {
      const result = await probeWatchTrigger({
        projectRoot: input.projectRoot,
        trigger: input.trigger,
        previousCursor: input.previousCursor,
      });
      return {
        matched: result.changed,
        zeroTokenQuiet: result.zeroTokenQuiet,
        summary: truncate(result.summary, MAX_SUMMARY_CHARS) ?? result.summary,
        ...(result.delta ? { deltaPreview: result.delta } : {}),
        nextCursor: result.nextCursor,
      };
    } catch (err) {
      const errorKind = err instanceof WatchProbeError ? err.errorKind : 'runtime';
      const rawMessage = err instanceof Error ? err.message : String(err);
      const message = truncate(rawMessage, MAX_ERROR_CHARS) ?? 'Watch probe failed.';
      return {
        matched: false,
        zeroTokenQuiet: false,
        summary: truncate(message, MAX_SUMMARY_CHARS) ?? message,
        errorKind,
        errorMessage: message,
      };
    }
  }

  private formatNetworkDryRunOutput(
    result: Awaited<ReturnType<typeof probeFeedTrigger>>,
  ): ChannelOutput<'automation.dryRunTrigger'> {
    if (!result.ok) {
      const message = truncate(result.error, MAX_ERROR_CHARS) ?? 'Network probe failed.';
      return {
        matched: false,
        zeroTokenQuiet: false,
        summary: truncate(message, MAX_SUMMARY_CHARS) ?? message,
        errorKind: result.errorKind,
        errorMessage: message,
      };
    }
    return {
      matched: result.matched,
      zeroTokenQuiet: result.zeroTokenQuiet,
      summary: truncate(result.summary, MAX_SUMMARY_CHARS) ?? result.summary,
      ...(result.delta ? { deltaPreview: result.delta } : {}),
      nextCursor: result.nextCursor,
    };
  }

  async tick(): Promise<void> {
    if (this.closed) return;
    await this.scheduler.tick();
  }

  notifySystemResume(): void {
    if (this.closed) return;
    this.scheduler.notifySystemResume();
  }

  previewSchedule(
    input: AutomationPreviewScheduleInput,
  ): ChannelOutput<'automation.previewSchedule'> {
    const now = this.clock.now();
    const count = input.count ?? 3;
    return {
      nextRuns: previewNextRuns(input.triggers, now, count, input.definitionId),
      summary: summarizeTriggers(input.triggers),
    };
  }

  private nowIso(): string {
    return new Date(this.clock.now()).toISOString();
  }

  private emit(event: AutomationChangedPayloadT): void {
    this.onChanged?.(event);
  }

  async list(filter?: AutomationListFilter): Promise<AutomationDefinitionT[]> {
    return this.store.listDefinitions(filter);
  }

  async get(id: string): Promise<AutomationDefinitionT | null> {
    return this.store.getDefinition(id);
  }

  async create(input: AutomationCreateInput): Promise<AutomationDefinitionT> {
    const now = this.nowIso();
    const enabled = input.enabled ?? true;
    const def: AutomationDefinitionT = {
      id: `auto-${this.generateId()}`,
      revisionId: `rev-${this.generateId()}`,
      name: input.name.trim(),
      prompt: input.prompt.trim(),
      projectRoot: validateProjectRoot(input.projectRoot),
      surface: input.surface,
      enabled,
      state: enabled ? 'ready' : 'paused',
      sessionMode: input.sessionMode ?? 'isolated',
      continuityRuns: input.continuityRuns ?? 3,
      toolProfile: input.toolProfile ?? 'monitor_readonly',
      permissionMode: input.permissionMode ?? 'accept-edits',
      ...(input.provider ? { provider: input.provider } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(input.modelTier ? { modelTier: input.modelTier } : {}),
      missedRun: input.missedRun ?? 'skip',
      overlap: input.overlap ?? 'skip',
      ...(input.budget ? { budget: input.budget } : {}),
      triggers: input.triggers ?? [],
      quietHits: 0,
      firedHits: 0,
      createdAt: now,
      updatedAt: now,
    };
    this.store.insertDefinition(def);
    const nextFireAt = this.scheduler.syncTriggerDueTimes(def);
    const persisted = nextFireAt !== undefined ? { ...def, nextFireAt } : def;
    if (nextFireAt !== undefined) {
      this.store.updateDefinition(persisted);
    }
    const hydrated = this.store.getDefinition(persisted.id) ?? persisted;
    this.emit({ reason: 'created', definitionId: hydrated.id });
    return hydrated;
  }

  async update(input: AutomationUpdateInput): Promise<AutomationDefinitionT> {
    const existing = this.store.getDefinition(input.id);
    if (!existing) throw new AutomationNotFoundError(input.id);
    if (existing.revisionId !== input.expectedRevisionId) {
      throw new AutomationConflictError(input.id);
    }

    const nextProvider =
      input.provider === null ? undefined : (input.provider ?? existing.provider);
    const nextModel = input.model === null ? undefined : (input.model ?? existing.model);
    const nextModelTier =
      input.modelTier === null ? undefined : (input.modelTier ?? existing.modelTier);
    const nextBudget = input.budget === null ? undefined : (input.budget ?? existing.budget);
    const nextTriggers = input.triggers ?? existing.triggers;
    const nextState =
      existing.state === 'completed' && existing.enabled && !allTriggersConsumed(nextTriggers)
        ? 'ready'
        : existing.state;

    const nextSessionMode = input.sessionMode ?? existing.sessionMode;
    const updated: AutomationDefinitionT = {
      ...existing,
      revisionId: `rev-${this.generateId()}`,
      name: input.name !== undefined ? input.name.trim() : existing.name,
      prompt: input.prompt !== undefined ? input.prompt.trim() : existing.prompt,
      projectRoot:
        input.projectRoot !== undefined
          ? validateProjectRoot(input.projectRoot)
          : existing.projectRoot,
      surface: input.surface ?? existing.surface,
      state: nextState,
      sessionMode: nextSessionMode,
      dedicatedSessionId:
        nextSessionMode === 'isolated' ? undefined : existing.dedicatedSessionId,
      continuityRuns: input.continuityRuns ?? existing.continuityRuns,
      toolProfile: input.toolProfile ?? existing.toolProfile,
      permissionMode: input.permissionMode ?? existing.permissionMode,
      provider: nextProvider,
      model: nextModel,
      modelTier: nextModelTier,
      missedRun: input.missedRun ?? existing.missedRun,
      overlap: input.overlap ?? existing.overlap,
      budget: nextBudget,
      triggers: nextTriggers,
      updatedAt: this.nowIso(),
    };

    const applied = this.store.updateDefinition(updated, input.expectedRevisionId);
    if (!applied) throw new AutomationConflictError(input.id);
    const nextFireAt = this.scheduler.syncTriggerDueTimes(updated, {
      preserveFrom: existing.triggers,
    });
    const finalized: AutomationDefinitionT = {
      ...updated,
      ...(nextFireAt !== undefined ? { nextFireAt } : { nextFireAt: undefined }),
    };
    if (finalized.nextFireAt !== updated.nextFireAt) {
      this.store.updateDefinition(finalized);
    }
    this.emit({ reason: 'updated', definitionId: finalized.id });
    return finalized;
  }

  async delete(id: string): Promise<boolean> {
    this.scheduler.clearPendingSerialized(id);
    const deleted = this.store.deleteDefinition(id);
    if (deleted) {
      this.emit({ reason: 'deleted', definitionId: id });
    }
    return deleted;
  }

  async setEnabled(input: AutomationSetEnabledInput): Promise<AutomationDefinitionT> {
    const existing = this.store.getDefinition(input.id);
    if (!existing) throw new AutomationNotFoundError(input.id);
    if (existing.state === 'needs_review') {
      throw new AutomationValidationError(
        'Automation requires review before changing enabled state',
      );
    }
    if (input.expectedRevisionId && existing.revisionId !== input.expectedRevisionId) {
      throw new AutomationConflictError(input.id);
    }

    if (!input.enabled) {
      this.scheduler.clearPendingSerialized(input.id);
    }

    const nextState = input.enabled
      ? existing.state === 'paused' || existing.state === 'completed'
        ? 'ready'
        : existing.state
      : 'paused';

    const updated: AutomationDefinitionT = {
      ...existing,
      revisionId: `rev-${this.generateId()}`,
      enabled: input.enabled,
      state: nextState,
      nextFireAt: undefined,
      updatedAt: this.nowIso(),
    };
    const applied = this.store.updateDefinition(updated, existing.revisionId);
    if (!applied) throw new AutomationConflictError(input.id);
    const nextFireAt = this.scheduler.syncTriggerDueTimes(updated);
    const finalized: AutomationDefinitionT = {
      ...updated,
      ...(nextFireAt !== undefined ? { nextFireAt } : { nextFireAt: undefined }),
    };
    if (finalized.nextFireAt !== updated.nextFireAt) {
      this.store.updateDefinition(finalized);
    }
    this.emit({ reason: 'enabled_changed', definitionId: finalized.id });
    return finalized;
  }

  async listRuns(definitionId: string, limit = 50): Promise<AutomationRunRecordT[]> {
    return this.store.listRuns(definitionId, limit);
  }

  async runNow(
    id: string,
    options?: { readonly triggerInstance?: string },
  ): Promise<{ readonly run: AutomationRunRecordT; readonly automation: AutomationDefinitionT }> {
    const existing = this.store.getDefinition(id);
    if (!existing) throw new AutomationNotFoundError(id);
    const triggerInstance = options?.triggerInstance ?? `manual-${this.clock.now()}`;
    return this.executeDispatch(existing, {
      triggerKind: 'manual',
      triggerInstance,
    });
  }

  private async executeDispatch(
    existing: AutomationDefinitionT,
    meta: {
      readonly triggerId?: string;
      readonly triggerKind: AutomationTriggerKindT;
      readonly triggerInstance: string;
      readonly triggerDelta?: string;
      readonly bindPendingTriggerId?: string;
    },
  ): Promise<{ readonly run: AutomationRunRecordT; readonly automation: AutomationDefinitionT }> {
    const verifiedRoot = await this.assertProjectAccessible(existing.projectRoot);
    const requestId = buildAutomationRequestId(existing.id, existing.revisionId, meta.triggerInstance);

    const duplicate = this.store.getRunByRequestId(requestId);
    if (duplicate) {
      return { run: duplicate, automation: existing };
    }

    const startedAt = this.nowIso();
    const toolPolicy = resolveAutomationToolPolicy(existing.toolProfile);
    const dispatchDef: AutomationDefinitionT = { ...existing, projectRoot: verifiedRoot };
    const continuityText =
      existing.sessionMode === 'isolated' && existing.continuityRuns > 0
        ? buildContinuityContext(
            this.store.listRecentContinuityRuns(existing.id, existing.continuityRuns),
          )
        : undefined;

    const contextEntries: AutomationPromptContextEntry[] = [];
    if (continuityText) {
      contextEntries.push({
        key: 'f097-continuity',
        kind: 'reference',
        text: continuityText,
      });
    }
    if (meta.triggerDelta) {
      contextEntries.push({
        key: 'f097-trigger-delta',
        kind: 'reference',
        text: meta.triggerDelta,
      });
    }

    let resolvedSessionId: string | undefined;
    let dispatched: AutomationHostDispatchResult;
    try {
      dispatched = await this.hostAdapter.dispatchRun({
        definition: dispatchDef,
        requestId,
        ...(existing.sessionMode === 'reuse_dedicated' && existing.dedicatedSessionId
          ? { targetSessionId: existing.dedicatedSessionId }
          : {}),
        onSessionResolved: (sessionId) => {
          resolvedSessionId = sessionId;
          this.pendingSessionModes.set(sessionId, existing.sessionMode);
        },
        policy: {
          ...(toolPolicy.tools ? { tools: toolPolicy.tools } : {}),
          allowBackgroundShell: toolPolicy.allowBackgroundShell,
          interactions: 'wait',
          ...(existing.budget ? { budget: existing.budget } : {}),
          ...(contextEntries.length > 0 ? { prompt: { context: contextEntries } } : {}),
        },
      });
    } catch (err) {
      if (resolvedSessionId) {
        this.pendingSessionModes.delete(resolvedSessionId);
      }
      throw err;
    }

    const runRecord: AutomationRunRecordT = {
      id: `run-${this.generateId()}`,
      definitionId: existing.id,
      revisionId: existing.revisionId,
      ...(meta.triggerId ? { triggerId: meta.triggerId } : {}),
      triggerKind: meta.triggerKind,
      requestId,
      status: 'dispatched',
      sessionId: dispatched.sessionId,
      runId: dispatched.runId,
      startedAt,
    };

    const updatedDef: AutomationDefinitionT = {
      ...existing,
      state: 'running',
      ...(existing.sessionMode === 'reuse_dedicated'
        ? { dedicatedSessionId: dispatched.sessionId }
        : {}),
      lastRunAt: startedAt,
      lastRunStatus: 'dispatched',
      lastRunSessionId: dispatched.sessionId,
      firedHits: existing.firedHits + 1,
      updatedAt: startedAt,
    };

    this.store.transaction(() => {
      this.store.insertRun(runRecord);
      if (meta.bindPendingTriggerId) {
        this.store.bindTriggerPendingRun(
          existing.id,
          meta.bindPendingTriggerId,
          runRecord.id,
          startedAt,
        );
      }
      this.store.updateDefinition(updatedDef);
    });
    if (resolvedSessionId) {
      this.pendingSessionModes.delete(resolvedSessionId);
    }

    const hydrated = this.store.getDefinition(existing.id) ?? updatedDef;
    this.emit({ reason: 'run_updated', definitionId: existing.id, runId: runRecord.id });

    this.startRunTracker(runRecord, dispatched.runId);
    return { run: runRecord, automation: hydrated };
  }

  private async evaluateProbeTriggers(def: AutomationDefinitionT): Promise<void> {
    for (const trigger of def.triggers) {
      if (this.closed || this.activeRunDefinitions.has(def.id)) return;
      let dispatched = false;
      if (trigger.kind === 'watch') {
        dispatched = await this.evaluateSingleWatchTrigger(def, trigger);
      } else if (trigger.kind === 'feed' || trigger.kind === 'data_watch') {
        dispatched = await this.evaluateSingleNetworkTrigger(def, trigger);
      } else {
        continue;
      }
      if (dispatched) return;
      const latest = this.store.getDefinition(def.id);
      if (!latest || !latest.enabled || latest.state !== 'ready') return;
    }
  }

  private async evaluateSingleNetworkTrigger(
    def: AutomationDefinitionT,
    trigger: NetworkTriggerT,
  ): Promise<boolean> {
    const nowMs = this.clock.now();
    const nowIso = new Date(nowMs).toISOString();
    const state = this.store.getTriggerState(def.id, trigger.id);

    if (!isNetworkTriggerDue(trigger, state, nowMs)) return false;

    if (
      trigger.kind === 'feed' &&
      state?.pendingCursorJson !== null &&
      state?.pendingCursorJson !== undefined &&
      state.pendingRunRecordId === null
    ) {
      const releaseAt = Math.max(state.debounceUntil ?? 0, state.cooldownUntil ?? 0);
      if (nowMs >= releaseAt) {
        await this.dispatchChangeTrigger(def, trigger.id, 'feed', nowMs, state.pendingDelta ?? '');
        return true;
      }
    }

    const result =
      trigger.kind === 'feed'
        ? await probeFeedTrigger({
            trigger,
            previousCursor: state?.cursorJson ?? undefined,
            reportedItemKeys: this.store.listReportedItemKeys(def.id),
            dryRun: false,
            networkClient: this.networkClient,
            clock: () => this.clock.now(),
            signal: this.trackerAbort.signal,
          })
        : await probeDataWatchTrigger({
            trigger,
            previousCursor: state?.cursorJson ?? undefined,
            networkClient: this.networkClient,
            clock: () => this.clock.now(),
            signal: this.trackerAbort.signal,
          });

    if (!result.ok) {
      await this.handleNetworkProbeError(def, trigger, state, result.errorKind, result.error, nowMs, nowIso);
      return false;
    }

    if (result.baseline) {
      this.store.saveTriggerBaseline(def.id, trigger.id, result.nextCursor, nowIso);
      return false;
    }

    if (!result.matched) {
      this.store.recordTriggerZeroTokenQuiet(def.id, trigger.id, nowIso, false, result.nextCursor);
      this.emit({ reason: 'updated', definitionId: def.id });
      return false;
    }

    const pendingMetaJson =
      result.reportedItemKeys && result.reportedItemKeys.length > 0
        ? JSON.stringify({ reportedItemKeys: result.reportedItemKeys })
        : null;
    const debounceMs = trigger.kind === 'feed' ? (trigger.debounceSeconds ?? 0) * 1000 : 0;
    const inCooldown =
      state?.cooldownUntil !== null && state?.cooldownUntil !== undefined && nowMs < state.cooldownUntil;
    const deltaText = result.delta ?? '';

    if (inCooldown || debounceMs > 0) {
      const debounceUntil = debounceMs > 0 ? nowMs + debounceMs : null;
      this.store.stageTriggerPending(
        def.id,
        trigger.id,
        result.nextCursor,
        deltaText,
        debounceUntil,
        nowIso,
        pendingMetaJson,
      );
      if (trigger.kind === 'data_watch' && inCooldown) {
        this.store.recordTriggerZeroTokenQuiet(def.id, trigger.id, nowIso, true, result.nextCursor);
        this.emit({ reason: 'updated', definitionId: def.id });
      }
      return false;
    }

    this.store.stageTriggerPending(
      def.id,
      trigger.id,
      result.nextCursor,
      deltaText,
      null,
      nowIso,
      pendingMetaJson,
    );
    await this.dispatchChangeTrigger(def, trigger.id, trigger.kind, nowMs, deltaText);
    return true;
  }

  private async handleNetworkProbeError(
    def: AutomationDefinitionT,
    trigger: NetworkTriggerT,
    state: AutomationTriggerState | null,
    errorKind: AutomationErrorKindT,
    rawError: string,
    nowMs: number,
    nowIso: string,
  ): Promise<void> {
    const message = truncate(rawError, MAX_ERROR_CHARS) ?? 'Network probe failed.';

    if (errorKind === 'policy' || errorKind === 'auth') {
      const paused = this.pauseForReview(def, trigger.id, errorKind, message, nowIso);
      await this.safeNotify({ kind: 'needs_review', definition: paused, errorKind, message });
      return;
    }

    if (errorKind === 'schema_drift') {
      const prevDriftCount = state?.errorKind === 'schema_drift' ? state.consecutiveFailures : 0;
      if (prevDriftCount >= 1) {
        const paused = this.pauseForReview(def, trigger.id, 'schema_drift', message, nowIso);
        await this.safeNotify({
          kind: 'needs_review',
          definition: paused,
          errorKind: 'schema_drift',
          message,
        });
        return;
      }
      this.store.recordTriggerError(
        def.id,
        trigger.id,
        'schema_drift',
        message,
        nowIso,
        nowMs + SCHEMA_DRIFT_RECHECK_MS,
        1,
      );
      return;
    }

    const nextFailures = (state?.errorKind === 'transient' ? state.consecutiveFailures : 0) + 1;
    const backoffMs = computeNetworkTransientBackoffMs(
      trigger.intervalSeconds,
      nextFailures,
      this.random,
    );
    this.store.recordTriggerError(
      def.id,
      trigger.id,
      'transient',
      message,
      nowIso,
      nowMs + backoffMs,
      nextFailures,
    );
    if (nextFailures === TRANSIENT_WARNING_THRESHOLD) {
      const latest = this.store.getDefinition(def.id) ?? def;
      await this.safeNotify({
        kind: 'warning',
        definition: latest,
        errorKind: 'transient',
        message: `Probe failed ${nextFailures} consecutive times: ${message}`,
      });
    }
  }

  private pauseForReview(
    def: AutomationDefinitionT,
    triggerId: string,
    errorKind: AutomationErrorKindT,
    message: string,
    nowIso: string,
  ): AutomationDefinitionT {
    let pausedDef = def;
    this.store.transaction(() => {
      this.store.recordTriggerError(def.id, triggerId, errorKind, message, nowIso, null);
      const latest = this.store.getDefinition(def.id) ?? def;
      pausedDef = {
        ...latest,
        state: 'needs_review',
        enabled: false,
        nextFireAt: undefined,
        reviewReason: message,
        updatedAt: nowIso,
      };
      this.store.updateDefinition(pausedDef);
    });
    const hydrated = this.store.getDefinition(def.id) ?? pausedDef;
    this.emit({ reason: 'updated', definitionId: def.id });
    return hydrated;
  }

  private async evaluateSingleWatchTrigger(
    def: AutomationDefinitionT,
    trigger: WatchTriggerT,
  ): Promise<boolean> {
    const nowMs = this.clock.now();
    const nowIso = new Date(nowMs).toISOString();
    const state = this.store.getTriggerState(def.id, trigger.id);

    if (state?.cooldownUntil !== null && state?.cooldownUntil !== undefined && nowMs < state.cooldownUntil) {
      return false;
    }
    if (state?.backoffUntil !== null && state?.backoffUntil !== undefined && nowMs < state.backoffUntil) {
      return false;
    }

    let probeResult;
    try {
      probeResult = await probeWatchTrigger({
        projectRoot: def.projectRoot,
        trigger,
        previousCursor: state?.cursorJson ?? undefined,
      });
    } catch (err) {
      this.handleWatchProbeError(def, trigger, state?.consecutiveFailures ?? 0, err, nowMs, nowIso);
      return false;
    }

    if (probeResult.baseline) {
      this.store.saveTriggerBaseline(def.id, trigger.id, probeResult.nextCursor, nowIso);
      return false;
    }

    if (!probeResult.changed) {
      this.store.recordTriggerZeroTokenQuiet(
        def.id,
        trigger.id,
        nowIso,
        state?.pendingCursorJson !== null,
      );
      this.emit({ reason: 'updated', definitionId: def.id });
      return false;
    }

    const debounceMs = (trigger.debounceSeconds ?? 0) * 1000;
    const deltaText = probeResult.delta ?? '';
    if (debounceMs > 0) {
      if (state?.pendingCursorJson !== probeResult.nextCursor) {
        this.store.stageTriggerPending(
          def.id,
          trigger.id,
          probeResult.nextCursor,
          deltaText,
          nowMs + debounceMs,
          nowIso,
        );
        return false;
      }
      if (state.debounceUntil !== null && nowMs < state.debounceUntil) {
        this.store.touchTriggerChecked(def.id, trigger.id, nowIso);
        return false;
      }
    } else {
      this.store.stageTriggerPending(
        def.id,
        trigger.id,
        probeResult.nextCursor,
        deltaText,
        null,
        nowIso,
      );
    }

    const dispatchDelta = state?.pendingCursorJson === probeResult.nextCursor
      ? (state.pendingDelta ?? deltaText)
      : deltaText;
    await this.dispatchChangeTrigger(def, trigger.id, 'watch', nowMs, dispatchDelta);
    return true;
  }

  private handleWatchProbeError(
    def: AutomationDefinitionT,
    trigger: WatchTriggerT,
    consecutiveFailures: number,
    err: unknown,
    nowMs: number,
    nowIso: string,
  ): void {
    const errorKind = err instanceof WatchProbeError ? err.errorKind : 'runtime';
    const rawMessage = err instanceof Error ? err.message : String(err);
    const message = truncate(rawMessage, MAX_ERROR_CHARS) ?? 'Watch probe failed.';

    if (errorKind === 'policy' || errorKind === 'auth') {
      const paused = this.pauseForReview(def, trigger.id, errorKind, message, nowIso);
      void this.safeNotify({ kind: 'needs_review', definition: paused, errorKind, message });
      return;
    }

    const backoffUntil = nowMs + computeTransientBackoffMs(consecutiveFailures);
    this.store.recordTriggerError(def.id, trigger.id, errorKind, message, nowIso, backoffUntil);
  }

  private async recordDispatchFailure(params: {
    readonly existing: AutomationDefinitionT;
    readonly triggerId: string;
    readonly triggerKind: AutomationTriggerKindT;
    readonly triggerInstance: string;
    readonly err: unknown;
    readonly checkConsumed: boolean;
  }): Promise<void> {
    if (this.closed) return;
    const { existing, triggerId, triggerKind, triggerInstance, err, checkConsumed } = params;
    const nowIso = this.nowIso();
    const requestId = `${buildAutomationRequestId(existing.id, existing.revisionId, triggerInstance)}_failed`;
    if (this.store.getRunByRequestId(requestId)) return;

    const failedRun: AutomationRunRecordT = {
      id: `run-${this.generateId()}`,
      definitionId: existing.id,
      revisionId: existing.revisionId,
      triggerId,
      triggerKind,
      requestId,
      status: 'failed',
      errorClass: 'runtime',
      errorMessage: truncate(err instanceof Error ? err.message : String(err), MAX_ERROR_CHARS),
      startedAt: nowIso,
      endedAt: nowIso,
    };
    this.store.insertRun(failedRun);
    const consumed = checkConsumed && allTriggersConsumed(existing.triggers);
    this.store.updateDefinition({
      ...existing,
      state: consumed ? 'completed' : existing.enabled ? 'ready' : 'paused',
      enabled: consumed ? false : existing.enabled,
      nextFireAt: consumed ? undefined : existing.nextFireAt,
      lastRunAt: nowIso,
      lastRunStatus: 'failed',
      updatedAt: nowIso,
    });
    this.emit({ reason: 'run_updated', definitionId: existing.id, runId: failedRun.id });
    const latestDef = this.store.getDefinition(existing.id) ?? existing;
    await this.safeNotify({ kind: 'failed', definition: latestDef, run: failedRun });
  }

  private async dispatchChangeTrigger(
    existing: AutomationDefinitionT,
    triggerId: string,
    triggerKind: 'watch' | 'feed' | 'data_watch',
    nowMs: number,
    delta: string,
  ): Promise<void> {
    if (this.closed) return;
    const triggerInstance = `${triggerKind}-${triggerId}-${nowMs}`;
    try {
      await this.executeDispatch(existing, {
        triggerId,
        triggerKind,
        triggerInstance,
        triggerDelta: delta,
        bindPendingTriggerId: triggerId,
      });
    } catch (err) {
      if (this.closed) return;
      const errorMessage =
        truncate(err instanceof Error ? err.message : String(err), MAX_ERROR_CHARS) ??
        'Host dispatch failed.';
      rollbackPreDispatchTriggerPending(this.store, {
        definitionId: existing.id,
        triggerId,
        nowIso: this.nowIso(),
        nowMs: this.clock.now(),
        errorMessage,
      });
      await this.recordDispatchFailure({
        existing,
        triggerId,
        triggerKind,
        triggerInstance,
        err,
        checkConsumed: false,
      });
    }
  }

  private async dispatchScheduled(target: ScheduledDispatchTarget): Promise<void> {
    if (this.closed) return;
    const existing = this.store.getDefinition(target.definitionId);
    if (
      !existing ||
      !existing.enabled ||
      existing.state === 'paused' ||
      existing.state === 'needs_review'
    ) {
      return;
    }
    const triggerInstance = `${target.triggerId}-${target.slotMs}`;
    try {
      await this.executeDispatch(existing, {
        triggerId: target.triggerId,
        triggerKind: target.triggerKind,
        triggerInstance,
      });
    } catch (err) {
      await this.recordDispatchFailure({
        existing,
        triggerId: target.triggerId,
        triggerKind: target.triggerKind,
        triggerInstance,
        err,
        checkConsumed: true,
      });
    }
  }

  private recordSkippedRun(
    def: AutomationDefinitionT,
    trigger: TimeTriggerT,
    slotMs: number,
    status: 'skipped_missed' | 'skipped_overlap',
    summary: string,
  ): void {
    if (this.closed) return;
    const suffix = status === 'skipped_missed' ? 'missed' : 'overlap';
    const requestId = `${buildAutomationRequestId(def.id, def.revisionId, `${trigger.id}\0${slotMs}`)}_${suffix}`;
    if (this.store.getRunByRequestId(requestId)) return;
    const nowIso = this.nowIso();
    const record: AutomationRunRecordT = {
      id: `run-${this.generateId()}`,
      definitionId: def.id,
      revisionId: def.revisionId,
      triggerId: trigger.id,
      triggerKind: trigger.kind,
      requestId,
      status,
      summary: truncate(summary, MAX_SUMMARY_CHARS),
      startedAt: nowIso,
      endedAt: nowIso,
    };
    this.store.insertRun(record);
    const latest = this.store.getDefinition(def.id) ?? def;
    this.store.updateDefinition({
      ...latest,
      lastRunAt: nowIso,
      lastRunStatus: status,
      updatedAt: nowIso,
    });
    this.emit({ reason: 'run_updated', definitionId: def.id, runId: record.id });
  }

  private startRunTracker(initialRun: AutomationRunRecordT, hostRunId: string): void {
    this.activeRunDefinitions.add(initialRun.definitionId);
    const promise = this.trackRunLifecycle(initialRun, hostRunId).finally(() => {
      this.activeTrackers.delete(promise);
    });
    this.activeTrackers.add(promise);
  }

  private async drainPendingSerialized(definitionId: string): Promise<void> {
    this.activeRunDefinitions.delete(definitionId);
    if (this.closed) return;
    const pending = this.scheduler.consumePendingSerialized(definitionId);
    if (!pending) return;
    await this.dispatchScheduled(pending);
  }

  private async trackRunLifecycle(
    initialRun: AutomationRunRecordT,
    hostRunId: string,
  ): Promise<void> {
    let current = initialRun;
    try {
      while (!this.closed && !this.trackerAbort.signal.aborted) {
        let obs: AutomationHostRunObservation;
        try {
          obs = await this.hostAdapter.waitForRunStep(hostRunId, {
            timeoutMs: DEFAULT_WAIT_TIMEOUT_MS,
            signal: this.trackerAbort.signal,
          });
        } catch (err) {
          if (this.closed || this.trackerAbort.signal.aborted) return;
          const endedAt = this.nowIso();
          const failedRun: AutomationRunRecordT = {
            ...current,
            status: 'failed',
            errorClass: 'runtime',
            errorMessage: truncate(err instanceof Error ? err.message : String(err), MAX_ERROR_CHARS),
            endedAt,
          };
          const updatedDef = this.persistRunTransition(failedRun, true, false);
          if (updatedDef) {
            await this.safeNotify({ kind: 'failed', definition: updatedDef, run: failedRun });
          }
          return;
        }

        if (this.closed || this.trackerAbort.signal.aborted) return;

        if (obs.outcome) {
          const endedAt = this.nowIso();
          const finalStatus = mapOutcomeStatus(obs.outcome.status);
          const quietInfo =
            finalStatus === 'completed'
              ? parseQuietSignalReason(obs.outcome.signalReason)
              : { quiet: false };
          const inputTokens = obs.outcome.usage?.inputTokens;
          const outputTokens = obs.outcome.usage?.outputTokens;
          const totalTokens = obs.outcome.usage?.totalTokens ?? obs.outcome.totalTokens;
          const terminalRun: AutomationRunRecordT = {
            ...current,
            status: finalStatus,
            ...(quietInfo.quiet ? { quiet: true } : {}),
            ...(quietInfo.quiet && (quietInfo.quietReason || obs.outcome.finalText)
              ? {
                  quietReason: truncate(
                    quietInfo.quietReason ?? obs.outcome.finalText,
                    MAX_QUIET_REASON_CHARS,
                  ),
                }
              : {}),
            ...(!quietInfo.quiet && obs.outcome.finalText
              ? { summary: truncate(obs.outcome.finalText, MAX_SUMMARY_CHARS) }
              : {}),
            ...(finalStatus === 'failed'
              ? {
                  errorClass: 'runtime',
                  errorMessage: truncate(obs.outcome.message ?? 'Run failed', MAX_ERROR_CHARS),
                }
              : {}),
            ...(inputTokens !== undefined ? { inputTokens } : {}),
            ...(outputTokens !== undefined ? { outputTokens } : {}),
            ...(totalTokens !== undefined ? { totalTokens } : {}),
            endedAt,
          };
          const updatedDef = this.persistRunTransition(terminalRun, true, quietInfo.quiet);
          if (quietInfo.quiet) {
            if (updatedDef?.sessionMode === 'isolated' && terminalRun.sessionId) {
              await this.archiveQuietSession(terminalRun.sessionId);
            }
          } else if (updatedDef && (finalStatus === 'completed' || finalStatus === 'failed')) {
            await this.safeNotify({ kind: finalStatus, definition: updatedDef, run: terminalRun });
          }
          return;
        }

        const nextStatus: AutomationRunStatusT = WAITING_INTERACTION_PHASES.has(obs.phase)
          ? 'waiting_interaction'
          : 'dispatched';
        if (nextStatus !== current.status) {
          current = { ...current, status: nextStatus };
          const updatedDef = this.persistRunTransition(current, false, false);
          if (nextStatus === 'waiting_interaction' && updatedDef) {
            await this.safeNotify({
              kind: 'waiting_interaction',
              definition: updatedDef,
              run: current,
            });
          }
        }
      }
    } finally {
      if (current.sessionId) {
        this.archivedQuietSessions.delete(current.sessionId);
      }
      await this.drainPendingSerialized(current.definitionId);
    }
  }

  private async safeArchiveSession(sessionId: string): Promise<boolean> {
    if (!this.archiveSession) return false;
    try {
      await this.archiveSession(sessionId);
      return true;
    } catch (err) {
      console.warn(
        '[AutomationController] failed to auto-archive quiet session:',
        err instanceof Error ? err.message : String(err),
      );
      return false;
    }
  }

  private async safeNotify(event: AutomationNotificationEvent): Promise<void> {
    if (!this.notify) return;
    try {
      await this.notify(event);
    } catch (err) {
      console.warn(
        '[AutomationController] failed to dispatch automation notification:',
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  private persistRunTransition(
    run: AutomationRunRecordT,
    terminal: boolean,
    isQuiet: boolean,
  ): AutomationDefinitionT | null {
    if (this.closed) return null;
    let refreshed: AutomationDefinitionT | null;
    if (terminal) {
      refreshed = commitTerminalRunTransition(this.store, {
        run,
        isQuiet,
        nowMs: this.clock.now(),
        nowIso: this.nowIso(),
      });
    } else {
      this.store.updateRun(run);
      const def = this.store.getDefinition(run.definitionId);
      refreshed = null;
      if (def) {
        this.store.updateDefinition({
          ...def,
          lastRunStatus: run.status,
          ...(run.sessionId ? { lastRunSessionId: run.sessionId } : {}),
          updatedAt: this.nowIso(),
        });
        refreshed = this.store.getDefinition(run.definitionId);
      }
    }
    this.emit({ reason: 'run_updated', definitionId: run.definitionId, runId: run.id });
    return refreshed;
  }

  async waitForIdle(): Promise<void> {
    while (this.activeTrackers.size > 0) {
      await Promise.allSettled([...this.activeTrackers]);
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.scheduler.stop();
    this.trackerAbort.abort();
    await this.waitForIdle();
    this.store.checkpointAndClose();
  }
}
