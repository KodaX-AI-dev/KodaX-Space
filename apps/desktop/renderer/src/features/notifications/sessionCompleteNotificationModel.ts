import type {
  SpaceRuntimeRunProjectionT,
  SpaceSessionLiveProjectionT,
} from '@kodax-space/space-ipc-schema';

const LONG_TASK_THRESHOLD_MS = 60_000;

/** v2 session.list omits start times. Its completion can arrive before or after the live update. */
export function completionStartedAt(
  run: SpaceRuntimeRunProjectionT,
  runtimeId: string | undefined,
  live: Pick<SpaceSessionLiveProjectionT, 'cursor' | 'activeRun' | 'lastTerminalRun'> | undefined,
): number | undefined {
  if (run.startedAt !== undefined) return run.startedAt;
  if (!live || live.cursor.runtimeId !== runtimeId) return undefined;
  return [live.lastTerminalRun, live.activeRun].find(
    (candidate) => candidate?.sessionId === run.sessionId && candidate.runId === run.runId,
  )?.startedAt;
}

export interface CompletionFocusSnapshot {
  readonly hidden: boolean;
  readonly focused: boolean;
}

export function shouldNotifyForCompletion(input: {
  readonly startedAt: number;
  readonly now: number;
  readonly focus: CompletionFocusSnapshot;
}): boolean {
  const elapsedMs = input.now - input.startedAt;
  if (elapsedMs < LONG_TASK_THRESHOLD_MS) return false;
  return input.focus.hidden || !input.focus.focused;
}

export function formatElapsed(ms: number): string {
  const sec = Math.floor(ms / 1000);
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  if (min < 60) return rem > 0 ? `${min}m ${rem}s` : `${min}m`;
  const hr = Math.floor(min / 60);
  const m2 = min % 60;
  return m2 > 0 ? `${hr}h ${m2}m` : `${hr}h`;
}
