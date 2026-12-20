// AutomationController — Seam 1 deep module for F097 Local Automations.

import { randomUUID } from 'node:crypto';
import { constants as fsConstants, promises as fs } from 'node:fs';
import path from 'node:path';
import type {
  AutomationBudgetT,
  AutomationChangedPayloadT,
  AutomationDefinitionT,
  AutomationRunRecordT,
  AutomationRunStatusT,
  AutomationTriggerKindT,
  ChannelInput,
  ChannelOutput,
} from '@kodax-space/space-ipc-schema';
import { isHostError } from '../kodax/runtime/host-catalog.js';
import { runtimeHostAdapter } from '../kodax/runtime-host-adapter.js';
import { validateProjectRoot } from '../ipc/validate.js';
import { AutomationScheduler, type ScheduledDispatchTarget } from './scheduler.js';
import { AutomationStore, type AutomationListFilter } from './store.js';
import {
  allTriggersConsumed,
  previewNextRuns,
  summarizeTriggers,
  type TimeTriggerT,
} from './time.js';
import { resolveAutomationToolPolicy } from './tool-profiles.js';

const DEFAULT_WAIT_TIMEOUT_MS = 15_000;
const MAX_SUMMARY_CHARS = 1000;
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

export interface AutomationHostDispatchRequest {
  readonly definition: AutomationDefinitionT;
  readonly requestId: string;
  readonly policy: {
    readonly tools?: readonly string[];
    readonly allowBackgroundShell: boolean;
    readonly interactions: 'wait';
    readonly budget?: AutomationBudgetT;
  };
}

export interface AutomationHostDispatchResult {
  readonly sessionId: string;
  readonly runId: string;
}

export interface AutomationHostRunObservation {
  readonly phase: string;
  readonly outcome?: {
    readonly status: 'completed' | 'failed' | 'cancelled' | 'interrupted' | 'unknown';
    readonly finalText?: string;
    readonly message?: string;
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

export interface AutomationControllerOptions {
  readonly dbPath?: string;
  readonly hostAdapter?: AutomationHostAdapter;
  readonly clock?: AutomationClock;
  readonly onChanged?: (event: AutomationChangedPayloadT) => void;
  readonly assertProjectAccessible?: (projectRoot: string) => Promise<string>;
  readonly generateId?: () => string;
}

export type AutomationCreateInput = Omit<
  ChannelInput<'automation.create'>,
  'enabled' | 'sessionMode' | 'toolProfile' | 'permissionMode' | 'missedRun' | 'overlap' | 'triggers'
> &
  Partial<
    Pick<
      ChannelInput<'automation.create'>,
      'enabled' | 'sessionMode' | 'toolProfile' | 'permissionMode' | 'missedRun' | 'overlap' | 'triggers'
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

export function createProductionAutomationHostAdapter(): AutomationHostAdapter {
  return {
    async dispatchRun(req) {
      const client = await runtimeHostAdapter.hostClient();
      const { definition } = req;
      const { session } = await client.call('session.create', {
        requestId: `${req.requestId}:session`,
        projectRoot: definition.projectRoot,
        surface: definition.surface === 'partner' ? 'partner' : 'space-desktop',
        ...(definition.surface === 'partner' ? { profileId: 'kodax-space.partner' } : {}),
        tag: definition.surface,
        title: definition.name,
      });

      const currentSettings = await client.call('session.settings.get', {
        sessionId: session.id,
      });
      await client.call('session.settings.update', {
        requestId: `${req.requestId}:settings`,
        sessionId: session.id,
        ifRevision: currentSettings.revision,
        patch: {
          permissionMode: definition.permissionMode,
          ...(definition.provider ? { provider: definition.provider } : {}),
          ...(definition.model ? { model: definition.model } : {}),
        },
      });

      const effectiveProvider = definition.provider ?? currentSettings.settings.provider;
      const { assertCanSubmit, ...leases } = await runtimeHostAdapter.issueRunLeasesForSession(
        client,
        session.id,
        effectiveProvider,
      );

      await client.call('session.policy.update', {
        requestId: `${req.requestId}:policy`,
        sessionId: session.id,
        policy: {
          ...(req.policy.tools ? { tools: [...req.policy.tools] } : {}),
          allowBackgroundShell: req.policy.allowBackgroundShell,
          interactions: 'wait',
          ...(req.policy.budget ? { budget: req.policy.budget } : {}),
          ...(leases.credential || leases.hostTools ? { leases } : {}),
        },
      });

      assertCanSubmit?.();
      const { input: accepted } = await client.call('input.submit', {
        requestId: req.requestId,
        sessionId: session.id,
        text: definition.prompt,
        delivery: 'immediate',
        ...(leases.credential || leases.hostTools ? { leases } : {}),
      });
      if (!accepted.runId) {
        throw new Error('Host accepted automation input without returning a runId.');
      }
      return { sessionId: session.id, runId: accepted.runId };
    },

    async waitForRunStep(runId, options) {
      const client = await runtimeHostAdapter.hostClient();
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
    readonly usage?: { readonly totalTokens?: number };
  };
}): AutomationHostRunObservation {
  if (!run.outcome) return { phase: run.phase };
  return {
    phase: run.phase,
    outcome: {
      status: run.outcome.status,
      ...(run.outcome.finalText !== undefined ? { finalText: run.outcome.finalText } : {}),
      ...(run.outcome.message !== undefined ? { message: run.outcome.message } : {}),
      ...(run.outcome.usage?.totalTokens !== undefined
        ? { totalTokens: run.outcome.usage.totalTokens }
        : {}),
    },
  };
}

export class AutomationController {
  private readonly store: AutomationStore;
  private readonly hostAdapter: AutomationHostAdapter;
  private readonly clock: AutomationClock;
  private readonly onChanged?: (event: AutomationChangedPayloadT) => void;
  private readonly assertProjectAccessible: (projectRoot: string) => Promise<string>;
  private readonly generateId: () => string;
  private readonly scheduler: AutomationScheduler;
  private readonly activeTrackers = new Set<Promise<void>>();
  private readonly activeRunDefinitions = new Set<string>();
  private readonly trackerAbort = new AbortController();
  private closed = false;

  constructor(options: AutomationControllerOptions = {}) {
    this.store = new AutomationStore(options.dbPath);
    this.hostAdapter = options.hostAdapter ?? createProductionAutomationHostAdapter();
    this.clock = options.clock ?? { now: () => Date.now() };
    this.onChanged = options.onChanged;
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
    });
  }

  start(): void {
    if (this.closed) return;
    this.scheduler.start();
  }

  stop(): void {
    this.scheduler.stop();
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
      toolProfile: input.toolProfile ?? 'monitor_readonly',
      permissionMode: input.permissionMode ?? 'accept-edits',
      ...(input.provider ? { provider: input.provider } : {}),
      ...(input.model ? { model: input.model } : {}),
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
    this.emit({ reason: 'created', definitionId: persisted.id });
    return persisted;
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
    const nextBudget = input.budget === null ? undefined : (input.budget ?? existing.budget);
    const nextTriggers = input.triggers ?? existing.triggers;
    const nextState =
      existing.state === 'completed' && existing.enabled && !allTriggersConsumed(nextTriggers)
        ? 'ready'
        : existing.state;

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
      sessionMode: input.sessionMode ?? existing.sessionMode,
      toolProfile: input.toolProfile ?? existing.toolProfile,
      permissionMode: input.permissionMode ?? existing.permissionMode,
      provider: nextProvider,
      model: nextModel,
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
    },
  ): Promise<{ readonly run: AutomationRunRecordT; readonly automation: AutomationDefinitionT }> {
    const verifiedRoot = await this.assertProjectAccessible(existing.projectRoot);
    const requestId = `f097:${existing.id}:${existing.revisionId}:${meta.triggerInstance}`;

    const duplicate = this.store.getRunByRequestId(requestId);
    if (duplicate) {
      return { run: duplicate, automation: existing };
    }

    const startedAt = this.nowIso();
    const toolPolicy = resolveAutomationToolPolicy(existing.toolProfile);
    const dispatchDef: AutomationDefinitionT = { ...existing, projectRoot: verifiedRoot };

    const dispatched = await this.hostAdapter.dispatchRun({
      definition: dispatchDef,
      requestId,
      policy: {
        ...(toolPolicy.tools ? { tools: toolPolicy.tools } : {}),
        allowBackgroundShell: toolPolicy.allowBackgroundShell,
        interactions: 'wait',
        ...(existing.budget ? { budget: existing.budget } : {}),
      },
    });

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
    this.store.insertRun(runRecord);

    const updatedDef: AutomationDefinitionT = {
      ...existing,
      state: 'running',
      lastRunAt: startedAt,
      lastRunStatus: 'dispatched',
      lastRunSessionId: dispatched.sessionId,
      firedHits: existing.firedHits + 1,
      updatedAt: startedAt,
    };
    this.store.updateDefinition(updatedDef);
    this.emit({ reason: 'run_updated', definitionId: existing.id, runId: runRecord.id });

    this.startRunTracker(runRecord, dispatched.runId);
    return { run: runRecord, automation: updatedDef };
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
      if (this.closed) return;
      const nowIso = this.nowIso();
      const requestId = `f097:${existing.id}:${existing.revisionId}:${triggerInstance}:failed`;
      if (!this.store.getRunByRequestId(requestId)) {
        const failedRun: AutomationRunRecordT = {
          id: `run-${this.generateId()}`,
          definitionId: existing.id,
          revisionId: existing.revisionId,
          triggerId: target.triggerId,
          triggerKind: target.triggerKind,
          requestId,
          status: 'failed',
          errorClass: 'runtime',
          errorMessage: truncate(err instanceof Error ? err.message : String(err), MAX_ERROR_CHARS),
          startedAt: nowIso,
          endedAt: nowIso,
        };
        this.store.insertRun(failedRun);
        const consumed = allTriggersConsumed(existing.triggers);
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
      }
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
    const requestId = `f097:${def.id}:${def.revisionId}:${trigger.id}:${slotMs}:${suffix}`;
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
          this.persistRunTransition(failedRun, true);
          return;
        }

        if (this.closed || this.trackerAbort.signal.aborted) return;

        if (obs.outcome) {
          const endedAt = this.nowIso();
          const finalStatus = mapOutcomeStatus(obs.outcome.status);
          const terminalRun: AutomationRunRecordT = {
            ...current,
            status: finalStatus,
            ...(obs.outcome.finalText
              ? { summary: truncate(obs.outcome.finalText, MAX_SUMMARY_CHARS) }
              : {}),
            ...(finalStatus === 'failed'
              ? {
                  errorClass: 'runtime',
                  errorMessage: truncate(obs.outcome.message ?? 'Run failed', MAX_ERROR_CHARS),
                }
              : {}),
            ...(obs.outcome.totalTokens !== undefined ? { totalTokens: obs.outcome.totalTokens } : {}),
            endedAt,
          };
          this.persistRunTransition(terminalRun, true);
          return;
        }

        const nextStatus: AutomationRunStatusT = WAITING_INTERACTION_PHASES.has(obs.phase)
          ? 'waiting_interaction'
          : 'dispatched';
        if (nextStatus !== current.status) {
          current = { ...current, status: nextStatus };
          this.persistRunTransition(current, false);
        }
      }
    } finally {
      await this.drainPendingSerialized(current.definitionId);
    }
  }

  private persistRunTransition(run: AutomationRunRecordT, terminal: boolean): void {
    if (this.closed) return;
    this.store.updateRun(run);
    const def = this.store.getDefinition(run.definitionId);
    if (def) {
      const consumed = allTriggersConsumed(def.triggers);
      const nextState = terminal
        ? consumed
          ? 'completed'
          : def.enabled
            ? 'ready'
            : 'paused'
        : def.state;
      this.store.updateDefinition({
        ...def,
        state: nextState,
        enabled: terminal && consumed ? false : def.enabled,
        nextFireAt: terminal && consumed ? undefined : def.nextFireAt,
        lastRunStatus: run.status,
        ...(run.sessionId ? { lastRunSessionId: run.sessionId } : {}),
        updatedAt: this.nowIso(),
      });
    }
    this.emit({ reason: 'run_updated', definitionId: run.definitionId, runId: run.id });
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
    this.store.close();
  }
}
