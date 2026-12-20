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
  ChannelInput,
} from '@kodax-space/space-ipc-schema';
import { isHostError } from '../kodax/runtime/host-catalog.js';
import { runtimeHostAdapter } from '../kodax/runtime-host-adapter.js';
import { validateProjectRoot } from '../ipc/validate.js';
import { AutomationStore, type AutomationListFilter } from './store.js';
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
  private readonly activeTrackers = new Set<Promise<void>>();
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
    this.emit({ reason: 'created', definitionId: def.id });
    return def;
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
      sessionMode: input.sessionMode ?? existing.sessionMode,
      toolProfile: input.toolProfile ?? existing.toolProfile,
      permissionMode: input.permissionMode ?? existing.permissionMode,
      provider: nextProvider,
      model: nextModel,
      missedRun: input.missedRun ?? existing.missedRun,
      overlap: input.overlap ?? existing.overlap,
      budget: nextBudget,
      triggers: input.triggers ?? existing.triggers,
      updatedAt: this.nowIso(),
    };

    const applied = this.store.updateDefinition(updated, input.expectedRevisionId);
    if (!applied) throw new AutomationConflictError(input.id);
    this.emit({ reason: 'updated', definitionId: updated.id });
    return updated;
  }

  async delete(id: string): Promise<boolean> {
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
      updatedAt: this.nowIso(),
    };
    const applied = this.store.updateDefinition(updated, existing.revisionId);
    if (!applied) throw new AutomationConflictError(input.id);
    this.emit({ reason: 'enabled_changed', definitionId: updated.id });
    return updated;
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

    const verifiedRoot = await this.assertProjectAccessible(existing.projectRoot);
    const triggerInstance = options?.triggerInstance ?? `manual-${this.clock.now()}`;
    const requestId = `f097:${existing.id}:${existing.revisionId}:${triggerInstance}`;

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
      triggerKind: 'manual',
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

  private startRunTracker(initialRun: AutomationRunRecordT, hostRunId: string): void {
    const promise = this.trackRunLifecycle(initialRun, hostRunId).finally(() => {
      this.activeTrackers.delete(promise);
    });
    this.activeTrackers.add(promise);
  }

  private async trackRunLifecycle(
    initialRun: AutomationRunRecordT,
    hostRunId: string,
  ): Promise<void> {
    let current = initialRun;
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
  }

  private persistRunTransition(run: AutomationRunRecordT, terminal: boolean): void {
    if (this.closed) return;
    this.store.updateRun(run);
    const def = this.store.getDefinition(run.definitionId);
    if (def) {
      const nextState = terminal ? (def.enabled ? 'ready' : 'paused') : def.state;
      this.store.updateDefinition({
        ...def,
        state: nextState,
        lastRunStatus: run.status,
        ...(run.sessionId ? { lastRunSessionId: run.sessionId } : {}),
        updatedAt: this.nowIso(),
      });
    }
    this.emit({ reason: 'run_updated', definitionId: run.definitionId, runId: run.id });
  }

  async waitForIdle(): Promise<void> {
    await Promise.allSettled([...this.activeTrackers]);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.trackerAbort.abort();
    await Promise.allSettled([...this.activeTrackers]);
    this.store.close();
  }
}
