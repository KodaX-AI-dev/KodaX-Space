// Local wall-clock scheduler & floodgate for F097 1:N time triggers.

import type { AutomationDefinitionT, AutomationTriggerT } from '@kodax-space/space-ipc-schema';
import type { AutomationStore } from './store.js';
import {
  SCHEDULER_POLL_MS,
  allTriggersConsumed,
  dueInGrace,
  isTimeTrigger,
  latestDueSlot,
  nextTriggerDue,
  type TimeTriggerT,
} from './time.js';

export const CLOCK_JUMP_THRESHOLD_MS = 60_000;
export const RESUME_HOLD_MS = 30_000;

export interface ScheduledDispatchTarget {
  readonly definitionId: string;
  readonly triggerId: string;
  readonly triggerKind: TimeTriggerT['kind'];
  readonly slotMs: number;
}

export interface AutomationSchedulerDeps {
  readonly store: AutomationStore;
  readonly clock: { now(): number };
  readonly isRunning: (definitionId: string) => boolean;
  readonly dispatchScheduled: (target: ScheduledDispatchTarget) => Promise<void>;
  readonly recordSkippedRun: (
    def: AutomationDefinitionT,
    trigger: TimeTriggerT,
    slotMs: number,
    status: 'skipped_missed' | 'skipped_overlap',
    summary: string,
  ) => void;
  readonly onDefinitionUpdated: (definitionId: string) => void;
  readonly evaluateWatchTriggers?: (def: AutomationDefinitionT) => Promise<void>;
}

interface DueTriggerCandidate {
  readonly trigger: TimeTriggerT;
  readonly storedDueMs: number;
  readonly slotMs: number;
}

function triggersEqual(a: AutomationTriggerT, b: AutomationTriggerT): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function earliestDueIso(dueMap: ReadonlyMap<string, number>, triggers: readonly AutomationTriggerT[]): string | undefined {
  let earliest: number | null = null;
  for (const trigger of triggers) {
    if (!isTimeTrigger(trigger)) continue;
    const due = dueMap.get(trigger.id);
    if (due !== undefined && (earliest === null || due < earliest)) {
      earliest = due;
    }
  }
  return earliest !== null ? new Date(earliest).toISOString() : undefined;
}

export class AutomationScheduler {
  private readonly deps: AutomationSchedulerDeps;
  private readonly pendingSerialized = new Map<string, ScheduledDispatchTarget>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private lastTickMs: number | null = null;
  private resumeHoldUntil: number | null = null;
  private pendingWake = false;
  private tickInFlight = false;
  private stopped = false;

  constructor(deps: AutomationSchedulerDeps) {
    this.deps = deps;
  }

  start(): void {
    if (this.pollTimer !== null) return;
    this.stopped = false;
    this.lastTickMs = this.deps.clock.now();
    this.pollTimer = setInterval(() => {
      void this.tick();
    }, SCHEDULER_POLL_MS);
    this.pollTimer.unref?.();
  }

  stop(): void {
    this.stopped = true;
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.pendingSerialized.clear();
  }

  notifySystemResume(): void {
    const now = this.deps.clock.now();
    this.resumeHoldUntil = Math.max(this.resumeHoldUntil ?? 0, now + RESUME_HOLD_MS);
    this.pendingWake = true;
  }

  clearPendingSerialized(definitionId: string): void {
    this.pendingSerialized.delete(definitionId);
  }

  consumePendingSerialized(definitionId: string): ScheduledDispatchTarget | undefined {
    const pending = this.pendingSerialized.get(definitionId);
    if (pending) {
      this.pendingSerialized.delete(definitionId);
    }
    return pending;
  }

  syncTriggerDueTimes(
    def: AutomationDefinitionT,
    options?: { readonly preserveFrom?: readonly AutomationTriggerT[] },
  ): string | undefined {
    const now = this.deps.clock.now();
    const nowIso = new Date(now).toISOString();
    const keepIds = def.triggers.map((trigger) => trigger.id);
    this.deps.store.deleteTriggerStatesExcept(def.id, keepIds);

    const prevById = new Map((options?.preserveFrom ?? []).map((trigger) => [trigger.id, trigger]));
    for (const trigger of def.triggers) {
      const prev = prevById.get(trigger.id);
      if (!prev) continue;
      if (
        trigger.kind === 'watch' &&
        (prev.kind !== 'watch' || prev.path !== trigger.path || prev.stream !== trigger.stream)
      ) {
        this.deps.store.deleteTriggerState(def.id, trigger.id);
      } else if (
        trigger.kind === 'feed' &&
        (prev.kind !== 'feed' || prev.url !== trigger.url)
      ) {
        this.deps.store.deleteTriggerState(def.id, trigger.id);
      } else if (
        trigger.kind === 'data_watch' &&
        (prev.kind !== 'data_watch' ||
          prev.url !== trigger.url ||
          JSON.stringify(prev.extract) !== JSON.stringify(trigger.extract))
      ) {
        this.deps.store.deleteTriggerState(def.id, trigger.id);
      }
    }

    if (!def.enabled || def.state === 'paused' || def.state === 'completed' || def.state === 'needs_review') {
      return undefined;
    }

    const existingDue = this.deps.store.getTriggerDueMap(def.id);
    const updatedDue = new Map<string, number>();

    for (const trigger of def.triggers) {
      if (!isTimeTrigger(trigger)) continue;
      const prev = prevById.get(trigger.id);
      const preserved = prev && triggersEqual(prev, trigger) ? existingDue.get(trigger.id) : undefined;
      const dueAtMs = preserved ?? nextTriggerDue(trigger, now, def.id);
      this.deps.store.upsertTriggerDue(def.id, trigger.id, dueAtMs, nowIso);
      if (dueAtMs !== null) {
        updatedDue.set(trigger.id, dueAtMs);
      }
    }
    return earliestDueIso(updatedDue, def.triggers);
  }

  async tick(): Promise<void> {
    if (this.stopped || this.tickInFlight) return;
    this.tickInFlight = true;
    try {
      const wake = this.evaluateFloodgate();
      if (wake === null) return;
      const defs = this.deps.store.listDefinitions();
      for (const def of defs) {
        if (this.stopped) return;
        if (!def.enabled || def.state === 'paused' || def.state === 'completed' || def.state === 'needs_review') {
          continue;
        }
        await this.evaluateDefinition(def, wake);
      }
    } finally {
      this.tickInFlight = false;
    }
  }

  private evaluateFloodgate(): boolean | null {
    const now = this.deps.clock.now();
    if (this.lastTickMs !== null && now - this.lastTickMs > CLOCK_JUMP_THRESHOLD_MS) {
      this.resumeHoldUntil = Math.max(this.resumeHoldUntil ?? 0, now + RESUME_HOLD_MS);
      this.pendingWake = true;
    }
    this.lastTickMs = now;
    if (this.resumeHoldUntil !== null) {
      if (now < this.resumeHoldUntil) return null;
      this.resumeHoldUntil = null;
    }
    const wake = this.pendingWake;
    this.pendingWake = false;
    return wake;
  }

  private collectDueCandidates(
    def: AutomationDefinitionT,
    now: number,
    dueMap: Map<string, number>,
    nowIso: string,
  ): DueTriggerCandidate[] {
    const candidates: DueTriggerCandidate[] = [];
    for (const trigger of def.triggers) {
      if (!isTimeTrigger(trigger)) continue;
      let storedDueMs = dueMap.get(trigger.id);
      if (storedDueMs === undefined) {
        const computed = nextTriggerDue(trigger, now, def.id);
        this.deps.store.upsertTriggerDue(def.id, trigger.id, computed, nowIso);
        if (computed !== null) dueMap.set(trigger.id, computed);
        storedDueMs = computed ?? undefined;
      }
      const slotMs = latestDueSlot(trigger, now, storedDueMs, def.id);
      if (slotMs !== null && storedDueMs !== undefined) {
        candidates.push({ trigger, storedDueMs, slotMs });
      }
    }
    candidates.sort((a, b) => a.slotMs - b.slotMs);
    return candidates;
  }

  private advanceTriggerAfterSlot(
    def: AutomationDefinitionT,
    trigger: TimeTriggerT,
    storedDueMs: number,
    now: number,
    nowIso: string,
    dueMap: Map<string, number>,
  ): AutomationDefinitionT {
    let nextTriggers = def.triggers;
    let nextDueMs: number | null;
    if (trigger.kind === 'once') {
      nextTriggers = def.triggers.map((item) =>
        item.id === trigger.id && item.kind === 'once' ? { ...item, firedAt: nowIso } : item,
      );
      nextDueMs = null;
    } else {
      nextDueMs = nextTriggerDue(trigger, now, def.id, { previousDue: storedDueMs });
    }
    this.deps.store.upsertTriggerDue(def.id, trigger.id, nextDueMs, nowIso);
    if (nextDueMs !== null) {
      dueMap.set(trigger.id, nextDueMs);
    } else {
      dueMap.delete(trigger.id);
    }
    const nextFireAt = earliestDueIso(dueMap, nextTriggers);
    const updated: AutomationDefinitionT = {
      ...def,
      triggers: nextTriggers,
      ...(nextFireAt !== undefined ? { nextFireAt } : { nextFireAt: undefined }),
      updatedAt: nowIso,
    };
    this.deps.store.updateDefinition(updated);
    return updated;
  }

  private async evaluateDefinition(initialDef: AutomationDefinitionT, wake: boolean): Promise<void> {
    const now = this.deps.clock.now();
    const nowIso = new Date(now).toISOString();
    const dueMap = this.deps.store.getTriggerDueMap(initialDef.id);
    const candidates = this.collectDueCandidates(initialDef, now, dueMap, nowIso);

    let def = initialDef;
    let dispatchedSlotInTick: number | null = null;

    for (const { trigger, storedDueMs, slotMs } of candidates) {
      const inGrace = dueInGrace(trigger, now, wake, def.missedRun, slotMs);
      def = this.advanceTriggerAfterSlot(def, trigger, storedDueMs, now, nowIso, dueMap);

      if (!inGrace) {
        def = this.finalizeConsumedIfIdle(def, nowIso);
        this.deps.recordSkippedRun(
          def,
          trigger,
          slotMs,
          'skipped_missed',
          'Skipped missed scheduled run outside grace window.',
        );
        continue;
      }

      if (dispatchedSlotInTick !== null && dispatchedSlotInTick === slotMs) {
        this.deps.onDefinitionUpdated(def.id);
        continue;
      }

      if (this.deps.isRunning(def.id) || def.state === 'running' || dispatchedSlotInTick !== null) {
        this.handleOverlap(def, trigger, slotMs);
        continue;
      }

      dispatchedSlotInTick = slotMs;
      await this.deps.dispatchScheduled({
        definitionId: def.id,
        triggerId: trigger.id,
        triggerKind: trigger.kind,
        slotMs,
      });
      const reloaded = this.deps.store.getDefinition(def.id);
      if (reloaded) def = reloaded;
    }

    if (
      !this.stopped &&
      dispatchedSlotInTick === null &&
      this.deps.evaluateWatchTriggers &&
      !this.deps.isRunning(def.id)
    ) {
      const fresh = this.deps.store.getDefinition(def.id) ?? def;
      if (fresh.enabled && fresh.state === 'ready') {
        await this.deps.evaluateWatchTriggers(fresh);
      }
    }
  }

  private finalizeConsumedIfIdle(def: AutomationDefinitionT, nowIso: string): AutomationDefinitionT {
    if (!allTriggersConsumed(def.triggers) || this.deps.isRunning(def.id) || def.state === 'running') {
      return def;
    }
    const completed: AutomationDefinitionT = {
      ...def,
      state: 'completed',
      enabled: false,
      nextFireAt: undefined,
      updatedAt: nowIso,
    };
    this.deps.store.updateDefinition(completed);
    return completed;
  }

  private handleOverlap(def: AutomationDefinitionT, trigger: TimeTriggerT, slotMs: number): void {
    if (def.overlap === 'serialize' && !this.pendingSerialized.has(def.id)) {
      this.pendingSerialized.set(def.id, {
        definitionId: def.id,
        triggerId: trigger.id,
        triggerKind: trigger.kind,
        slotMs,
      });
      this.deps.onDefinitionUpdated(def.id);
      return;
    }
    const reason =
      def.overlap === 'serialize'
        ? 'Skipped because a serialized follow-up run is already queued.'
        : 'Skipped because a previous run is already active.';
    this.deps.recordSkippedRun(def, trigger, slotMs, 'skipped_overlap', reason);
  }
}
