const LONG_TASK_THRESHOLD_MS = 60_000;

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
