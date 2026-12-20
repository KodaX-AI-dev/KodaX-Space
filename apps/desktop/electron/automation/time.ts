// Local wall-clock time engine for F097 1:N time triggers (schedule / timer / once).
// Adapted from KBot duty-time.mjs with Space AutomationTriggerT semantics.

import type {
  AutomationMissedPolicyT,
  AutomationTriggerT,
} from '@kodax-space/space-ipc-schema';

export const SCHEDULER_POLL_MS = 3_000;
export const SKIP_GRACE_MS = 60_000;
export const MAX_STAGGER_MS = 120_000;
export const SCHEDULE_CATCHUP_WINDOW_MS = 4 * 3_600_000;
export const TIMER_MAX_CATCHUP_WINDOW_MS = 30 * 60_000;

export type ScheduleTriggerT = Extract<AutomationTriggerT, { kind: 'schedule' }>;
export type TimerTriggerT = Extract<AutomationTriggerT, { kind: 'timer' }>;
export type OnceTriggerT = Extract<AutomationTriggerT, { kind: 'once' }>;
export type TimeTriggerT = ScheduleTriggerT | TimerTriggerT | OnceTriggerT;

export interface WindowBounds {
  readonly start: number;
  readonly end: number;
}

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function isTimeTrigger(trigger: AutomationTriggerT): trigger is TimeTriggerT {
  return trigger.kind === 'schedule' || trigger.kind === 'timer' || trigger.kind === 'once';
}

function localSlot(day: Date, offsetDays: number, hhmm: string): Date {
  const [hourStr, minStr] = hhmm.split(':');
  const hour = Number(hourStr);
  const minute = Number(minStr);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + offsetDays, hour, minute, 0, 0);
}

function matchesScheduleDay(
  cadence: ScheduleTriggerT['cadence'],
  weekdays: readonly number[] | undefined,
  dayOfWeek: number,
): boolean {
  if (cadence === 'daily') return true;
  if (cadence === 'weekdays') return dayOfWeek >= 1 && dayOfWeek <= 5;
  return Boolean(weekdays && weekdays.includes(dayOfWeek));
}

function sortedUniqueTimes(times: readonly string[]): string[] {
  return [...new Set(times)].sort();
}

export function staggerOffsetMs(
  definitionId: string | undefined,
  trigger: AutomationTriggerT,
): number {
  if (!definitionId || trigger.kind !== 'schedule' || trigger.exactTime) return 0;
  let hash = 2166136261;
  for (let i = 0; i < definitionId.length; i += 1) {
    hash = Math.imul(hash ^ definitionId.charCodeAt(i), 16777619);
  }
  return 1 + ((hash >>> 0) % MAX_STAGGER_MS);
}

export function windowBounds(
  window: NonNullable<TimerTriggerT['window']>,
  day: Date,
  offsetDays: number,
): WindowBounds | null {
  const start = localSlot(day, offsetDays, window.start);
  if (window.weekdays && !window.weekdays.includes(start.getDay())) return null;
  const overnight = window.start > window.end;
  const end = localSlot(day, offsetDays + (overnight ? 1 : 0), window.end);
  return { start: start.getTime(), end: end.getTime() };
}

export function withinWindow(
  trigger: TimerTriggerT,
  now: number,
  wake: boolean,
  dueMs?: number,
): boolean {
  if (!trigger.window) return true;
  const day = new Date(now);
  const periodMs = Math.round(trigger.seconds * 1000);
  for (const offset of [-1, 0]) {
    const bounds = windowBounds(trigger.window, day, offset);
    if (!bounds || bounds.start > now) continue;
    if (now <= bounds.end) return true;
    if (
      !wake &&
      dueMs !== undefined &&
      now - bounds.end <= SCHEDULER_POLL_MS &&
      dueMs <= bounds.end &&
      (bounds.end - bounds.start) % periodMs === 0
    ) {
      return true;
    }
  }
  return false;
}

function nextCalendarSlot(trigger: ScheduleTriggerT, afterMs: number): number | null {
  const times = sortedUniqueTimes(trigger.times);
  if (times.length === 0) return null;
  const startDay = new Date(afterMs);
  for (let offset = 0; offset <= 8; offset += 1) {
    for (const time of times) {
      const slot = localSlot(startDay, offset, time);
      if (
        slot.getTime() > afterMs &&
        matchesScheduleDay(trigger.cadence, trigger.weekdays, slot.getDay())
      ) {
        return slot.getTime();
      }
    }
  }
  return null;
}

function nextWindowSlot(trigger: TimerTriggerT, now: number, periodMs: number): number | null {
  if (!trigger.window) return null;
  const firstAtMs = trigger.firstAt ? Date.parse(trigger.firstAt) : Number.NEGATIVE_INFINITY;
  const earliest = Math.max(now + 1, Number.isNaN(firstAtMs) ? Number.NEGATIVE_INFINITY : firstAtMs);
  const day = new Date(earliest);
  for (let offset = -1; offset <= 8; offset += 1) {
    const bounds = windowBounds(trigger.window, day, offset);
    if (!bounds) continue;
    const steps = Math.max(0, Math.ceil((earliest - bounds.start) / periodMs));
    const slot = bounds.start + steps * periodMs;
    if (slot <= bounds.end) return slot;
  }
  return null;
}

function nextUnwindowedTimerSlot(
  trigger: TimerTriggerT,
  now: number,
  periodMs: number,
  previousDue?: number,
): number {
  const firstAtMs = trigger.firstAt ? Date.parse(trigger.firstAt) : undefined;
  const validFirstAt = firstAtMs !== undefined && !Number.isNaN(firstAtMs) ? firstAtMs : undefined;
  const anchor = previousDue ?? validFirstAt;
  if (anchor === undefined) return now + periodMs;
  if (anchor > now) return anchor;
  return anchor + (Math.floor((now - anchor) / periodMs) + 1) * periodMs;
}

export function nextTriggerDue(
  trigger: AutomationTriggerT,
  now: number,
  definitionId?: string,
  options?: { readonly previousDue?: number },
): number | null {
  if (trigger.kind === 'schedule') {
    const stagger = staggerOffsetMs(definitionId, trigger);
    const wallSlot = nextCalendarSlot(trigger, now - stagger);
    return wallSlot === null ? null : wallSlot + stagger;
  }
  if (trigger.kind === 'once') {
    if (trigger.firedAt) return null;
    const atMs = Date.parse(trigger.at);
    return !Number.isNaN(atMs) && atMs > now ? atMs : null;
  }
  if (trigger.kind === 'timer') {
    const periodMs = Math.round(trigger.seconds * 1000);
    if (trigger.window) return nextWindowSlot(trigger, now, periodMs);
    return nextUnwindowedTimerSlot(trigger, now, periodMs, options?.previousDue);
  }
  return null;
}

export function nextDefinitionDue(
  triggers: readonly AutomationTriggerT[],
  now: number,
  definitionId?: string,
): number | null {
  let earliest: number | null = null;
  for (const trigger of triggers) {
    const due = nextTriggerDue(trigger, now, definitionId);
    if (due !== null && (earliest === null || due < earliest)) {
      earliest = due;
    }
  }
  return earliest;
}

export function previewNextRuns(
  triggers: readonly AutomationTriggerT[],
  now: number,
  count = 3,
  definitionId?: string,
): number[] {
  const boundedCount = Math.max(1, Math.min(10, Math.floor(count)));
  const cursors: Array<number | null> = triggers.map((trigger) =>
    nextTriggerDue(trigger, now, definitionId),
  );
  const results: number[] = [];

  for (let step = 0; step < boundedCount; step += 1) {
    let minDue: number | null = null;
    for (const due of cursors) {
      if (due !== null && (minDue === null || due < minDue)) {
        minDue = due;
      }
    }
    if (minDue === null) break;
    results.push(minDue);

    for (let i = 0; i < triggers.length; i += 1) {
      if (cursors[i] !== minDue) continue;
      const trigger = triggers[i]!;
      cursors[i] =
        trigger.kind === 'once'
          ? null
          : nextTriggerDue(trigger, minDue, definitionId, { previousDue: minDue });
    }
  }
  return results;
}

export function latestDueSlot(
  trigger: AutomationTriggerT,
  now: number,
  storedDueMs: number | null | undefined,
  definitionId?: string,
): number | null {
  if (storedDueMs == null || storedDueMs > now) return null;
  if (trigger.kind === 'once') return trigger.firedAt ? null : storedDueMs;
  if (trigger.kind === 'timer') {
    const periodMs = Math.round(trigger.seconds * 1000);
    if (!trigger.window) {
      return storedDueMs + Math.floor((now - storedDueMs) / periodMs) * periodMs;
    }
    const day = new Date(now);
    for (let offset = 0; offset >= -8; offset -= 1) {
      const bounds = windowBounds(trigger.window, day, offset);
      if (!bounds || bounds.start > now) continue;
      const steps = Math.floor((Math.min(now, bounds.end) - bounds.start) / periodMs);
      return Math.max(storedDueMs, bounds.start + steps * periodMs);
    }
    return storedDueMs;
  }
  if (trigger.kind === 'schedule') {
    const stagger = staggerOffsetMs(definitionId, trigger);
    const effectiveDay = new Date(now - stagger);
    const times = sortedUniqueTimes(trigger.times);
    let latest = storedDueMs;
    for (let offset = 0; offset >= -8; offset -= 1) {
      let matchedOnDay = false;
      for (const time of times) {
        const wall = localSlot(effectiveDay, offset, time);
        if (!matchesScheduleDay(trigger.cadence, trigger.weekdays, wall.getDay())) continue;
        const effectiveSlot = wall.getTime() + stagger;
        if (effectiveSlot > now || effectiveSlot < latest) continue;
        latest = effectiveSlot;
        matchedOnDay = true;
      }
      if (matchedOnDay) break;
    }
    return latest;
  }
  return null;
}

export function dueInGrace(
  trigger: AutomationTriggerT,
  now: number,
  wake: boolean,
  missedRun: AutomationMissedPolicyT = 'skip',
  slot: number | null,
): boolean {
  if (slot === null || !isTimeTrigger(trigger)) return false;
  if (trigger.kind === 'timer' && trigger.window && !withinWindow(trigger, now, wake, slot)) {
    return false;
  }
  const latenessMs = now - slot;
  if (latenessMs < 0) return false;
  if (missedRun === 'run-once') {
    const catchupWindowMs =
      trigger.kind === 'timer'
        ? Math.min(TIMER_MAX_CATCHUP_WINDOW_MS, Math.round(trigger.seconds * 1000))
        : SCHEDULE_CATCHUP_WINDOW_MS;
    return latenessMs <= catchupWindowMs;
  }
  return latenessMs < SKIP_GRACE_MS;
}

export function allTriggersConsumed(triggers: readonly AutomationTriggerT[]): boolean {
  if (triggers.length === 0) return false;
  return triggers.every((trigger) => trigger.kind === 'once' && trigger.firedAt !== undefined);
}

function formatInterval(seconds: number): string {
  if (seconds % 86_400 === 0) return `${seconds / 86_400}d`;
  if (seconds % 3_600 === 0) return `${seconds / 3_600}h`;
  if (seconds % 60 === 0) return `${seconds / 60}m`;
  return `${seconds}s`;
}

function formatWeekdays(weekdays: readonly number[]): string {
  return [...new Set(weekdays)]
    .sort((a, b) => a - b)
    .map((day) => WEEKDAY_SHORT[day] ?? String(day))
    .join('/');
}

function formatTriggerSummary(trigger: AutomationTriggerT): string {
  if (trigger.kind === 'schedule') {
    const times = sortedUniqueTimes(trigger.times).join(', ');
    const exact = trigger.exactTime ? ' (exact)' : '';
    if (trigger.cadence === 'daily') return `Daily at ${times}${exact}`;
    if (trigger.cadence === 'weekdays') return `Weekdays at ${times}${exact}`;
    const days = trigger.weekdays ? formatWeekdays(trigger.weekdays) : 'Weekly';
    return `${days} at ${times}${exact}`;
  }
  if (trigger.kind === 'timer') {
    const base = `Every ${formatInterval(trigger.seconds)}`;
    if (!trigger.window) return base;
    const days = trigger.window.weekdays ? `${formatWeekdays(trigger.window.weekdays)} ` : '';
    return `${base} (${days}${trigger.window.start}–${trigger.window.end})`;
  }
  if (trigger.kind === 'once') {
    if (trigger.firedAt) return 'Once (completed)';
    const date = new Date(trigger.at);
    if (Number.isNaN(date.getTime())) return `Once at ${trigger.at}`;
    const pad = (n: number): string => String(n).padStart(2, '0');
    const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
    return `Once at ${stamp}`;
  }
  if (trigger.kind === 'watch') return `Watch ${trigger.path}`;
  if (trigger.kind === 'feed') return `Feed ${trigger.url}`;
  return `Data watch ${trigger.url}`;
}

export function summarizeTriggers(triggers: readonly AutomationTriggerT[]): string {
  if (triggers.length === 0) return 'Manual only';
  return triggers.map(formatTriggerSummary).join('; ');
}
