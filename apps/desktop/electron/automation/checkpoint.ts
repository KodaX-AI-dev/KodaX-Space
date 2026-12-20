// Two-Phase Commit (2PC) trigger checkpoints and crash recovery for F097 (T4).

import type {
  AutomationDefinitionT,
  AutomationResolveReviewActionT,
  AutomationRunRecordT,
  AutomationToolProfileT,
  AutomationTriggerT,
} from '@kodax-space/space-ipc-schema';
import type { AutomationStore } from './store.js';
import { allTriggersConsumed } from './time.js';

const MAX_TRANSIENT_BACKOFF_MS = 6 * 3_600_000;
const BASE_TRANSIENT_BACKOFF_MS = 30_000;

export const READONLY_CRASH_MESSAGE = 'Recovered after unexpected restart.';
export const WRITE_CRASH_REVIEW_REASON =
  'Write-capable run interrupted after unexpected restart. Review side effects, then commit cursor to continue or skip pending cursor to resume.';
export const WRITE_FAILURE_REVIEW_REASON =
  'Write-capable triggered run did not complete cleanly. Review side effects before resuming.';

export function isWriteCapableToolProfile(toolProfile: AutomationToolProfileT): boolean {
  return toolProfile !== 'monitor_readonly';
}

export function computeTransientBackoffMs(consecutiveFailures: number): number {
  const exponent = Math.min(10, Math.max(0, consecutiveFailures));
  return Math.min(MAX_TRANSIENT_BACKOFF_MS, BASE_TRANSIENT_BACKOFF_MS * 2 ** exponent);
}

function buildCooldownMap(
  triggers: readonly AutomationTriggerT[],
  nowMs: number,
): Map<string, number> {
  const map = new Map<string, number>();
  for (const trigger of triggers) {
    if (
      (trigger.kind === 'watch' || trigger.kind === 'feed' || trigger.kind === 'data_watch') &&
      trigger.cooldownSeconds &&
      trigger.cooldownSeconds > 0
    ) {
      map.set(trigger.id, nowMs + trigger.cooldownSeconds * 1000);
    }
  }
  return map;
}

export function commitTerminalRunTransition(
  store: AutomationStore,
  params: {
    readonly run: AutomationRunRecordT;
    readonly isQuiet: boolean;
    readonly nowMs: number;
    readonly nowIso: string;
  },
): AutomationDefinitionT | null {
  const { run, isQuiet, nowMs, nowIso } = params;
  return store.transaction(() => {
    store.updateRun(run);
    const def = store.getDefinition(run.definitionId);
    if (!def) return null;

    let enteredNeedsReview = false;
    if (run.status === 'completed') {
      const cooldowns = buildCooldownMap(def.triggers, nowMs);
      store.commitTriggerPendingForRun(def.id, run.id, nowIso, cooldowns);
    } else if (run.status === 'failed' || run.status === 'stopped') {
      const hasPending = store.hasPendingCursorForRun(def.id, run.id);
      if (hasPending && isWriteCapableToolProfile(def.toolProfile)) {
        enteredNeedsReview = true;
      } else {
        store.rollbackTriggerPendingForRun(def.id, run.id, nowIso);
      }
    }

    const consumed = allTriggersConsumed(def.triggers);
    const nextState = enteredNeedsReview
      ? 'needs_review'
      : consumed
        ? 'completed'
        : def.enabled
          ? 'ready'
          : 'paused';
    const nextEnabled = enteredNeedsReview ? false : consumed ? false : def.enabled;

    store.updateDefinition({
      ...def,
      state: nextState,
      enabled: nextEnabled,
      nextFireAt: consumed || enteredNeedsReview ? undefined : def.nextFireAt,
      lastRunStatus: run.status,
      ...(run.sessionId ? { lastRunSessionId: run.sessionId } : {}),
      quietHits: isQuiet ? def.quietHits + 1 : def.quietHits,
      ...(enteredNeedsReview ? { reviewReason: WRITE_FAILURE_REVIEW_REASON } : {}),
      updatedAt: nowIso,
    });
    return store.getDefinition(def.id);
  });
}

function recoverSingleDefinition(
  store: AutomationStore,
  definitionId: string,
  nowIso: string,
): boolean {
  return store.transaction(() => {
    const def = store.getDefinition(definitionId);
    if (!def) return false;
    const inFlightRuns = store.listInFlightRuns(definitionId);
    const writeCapable = isWriteCapableToolProfile(def.toolProfile);

    if (!writeCapable) {
      for (const run of inFlightRuns) {
        store.updateRun({
          ...run,
          status: 'failed',
          errorClass: 'runtime',
          errorMessage: READONLY_CRASH_MESSAGE,
          endedAt: nowIso,
        });
      }
      store.rollbackAllTriggerPending(definitionId, nowIso);
      const consumed = allTriggersConsumed(def.triggers);
      store.updateDefinition({
        ...def,
        state: consumed ? 'completed' : def.enabled ? 'ready' : 'paused',
        enabled: consumed ? false : def.enabled,
        ...(inFlightRuns.length > 0 ? { lastRunStatus: 'failed' } : {}),
        updatedAt: nowIso,
      });
      return true;
    }

    for (const run of inFlightRuns) {
      store.updateRun({
        ...run,
        status: 'needs_review',
        errorClass: 'runtime',
        errorMessage: WRITE_CRASH_REVIEW_REASON,
        endedAt: nowIso,
      });
    }
    store.updateDefinition({
      ...def,
      state: 'needs_review',
      enabled: false,
      nextFireAt: undefined,
      reviewReason: WRITE_CRASH_REVIEW_REASON,
      ...(inFlightRuns.length > 0 ? { lastRunStatus: 'needs_review' } : {}),
      updatedAt: nowIso,
    });
    return true;
  });
}

export function recoverAutomationsOnBoot(store: AutomationStore, nowIso: string): string[] {
  const ids = store.listDefinitionIdsNeedingRecovery();
  const recovered: string[] = [];
  for (const id of ids) {
    if (recoverSingleDefinition(store, id, nowIso)) {
      recovered.push(id);
    }
  }
  return recovered;
}

export function rollbackPreDispatchTriggerPending(
  store: AutomationStore,
  params: {
    readonly definitionId: string;
    readonly triggerId: string;
    readonly nowIso: string;
    readonly nowMs: number;
    readonly errorMessage: string;
  },
): void {
  store.transaction(() => {
    const prev = store.getTriggerState(params.definitionId, params.triggerId);
    const backoffUntil = params.nowMs + computeTransientBackoffMs(prev?.consecutiveFailures ?? 0);
    store.rollbackTriggerPending(params.definitionId, params.triggerId, params.nowIso);
    store.recordTriggerError(
      params.definitionId,
      params.triggerId,
      'runtime',
      params.errorMessage,
      params.nowIso,
      backoffUntil,
    );
  });
}

export function resolveAutomationReview(
  store: AutomationStore,
  params: {
    readonly definition: AutomationDefinitionT;
    readonly action: AutomationResolveReviewActionT;
    readonly nextRevisionId: string;
    readonly nowIso: string;
  },
): AutomationDefinitionT {
  const { definition, action, nextRevisionId, nowIso } = params;
  return store.transaction(() => {
    if (action === 'commit_continue') {
      store.commitAllTriggerPending(definition.id, nowIso);
    } else {
      store.rollbackAllTriggerPending(definition.id, nowIso);
    }
    store.updateDefinition({
      ...definition,
      revisionId: nextRevisionId,
      state: 'ready',
      enabled: true,
      reviewReason: undefined,
      blockedReason: undefined,
      updatedAt: nowIso,
    });
    return store.getDefinition(definition.id) ?? definition;
  });
}
