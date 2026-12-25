import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Clock, Loader2, Square, Terminal, Trash2, X } from 'lucide-react';
import type {
  SessionScheduleItemT,
  SpaceRuntimeBackgroundShellT,
  SpaceRuntimeWakeStateT,
  ChannelOutput,
} from '@kodax-space/space-ipc-schema';
import { useAppStore } from '../store/appStore.js';
import { useI18n } from '../i18n/I18nProvider.js';
import type { MessageKey } from '../i18n/messages.js';
import { Caret } from '../components/Caret.js';
import type { TaskDockFocusState } from './taskDockControl.js';

const FOLD_ENDED_THRESHOLD = 3;

const WAKE_REASON_KEYS: Readonly<Record<string, MessageKey>> = {
  awaiting_user: 'right.backgroundWakeReason.awaiting_user',
  awaiting_handoff: 'right.backgroundWakeReason.awaiting_handoff',
  run_paused: 'right.backgroundWakeReason.run_paused',
  budget_limit: 'right.backgroundWakeReason.budget_limit',
  no_client: 'right.backgroundWakeReason.no_client',
};

export function formatWakeHeldReason(
  reason: string,
  t: (key: MessageKey, vars?: Record<string, string | number>) => string,
): string {
  const key = WAKE_REASON_KEYS[reason];
  return key ? t(key) : reason;
}

function formatScheduleTime(epochMs: number): string {
  try {
    return new Date(epochMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return String(epochMs);
  }
}

function formatShellElapsed(startedAt: number, nowMs: number): string {
  const sec = Math.max(0, Math.round((nowMs - startedAt) / 1000));
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m${s.toString().padStart(2, '0')}s`;
}

export function BackgroundTasksSection({
  focusRequest,
}: {
  readonly focusRequest: TaskDockFocusState;
}): JSX.Element | null {
  const { t } = useI18n();
  const currentSessionId = useAppStore((s) => s.currentSessionId);
  const live = useAppStore((s) =>
    s.currentSessionId ? s.liveProjectionBySession[s.currentSessionId] : undefined,
  );
  const shells: readonly SpaceRuntimeBackgroundShellT[] = useMemo(
    () => live?.backgroundShells ?? [],
    [live?.backgroundShells],
  );
  const wake: SpaceRuntimeWakeStateT | undefined = live?.wake;
  const projectionRevision = live?.projectionRevision ?? 0;

  const [schedules, setSchedules] = useState<readonly SessionScheduleItemT[]>([]);
  const [open, setOpen] = useState(true);
  const [showEnded, setShowEnded] = useState(false);
  const [logSelection, setLogSelection] = useState<{ sessionId: string; shellId: string }>();
  const [stoppingId, setStoppingId] = useState<string | null>(null);
  const [stoppingAll, setStoppingAll] = useState(false);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [, forceTick] = useState(0);
  const sectionRef = useRef<HTMLElement | null>(null);

  const loadSchedules = useCallback(async (sessionId: string): Promise<void> => {
    const bridge = window.kodaxSpace;
    if (!bridge) {
      setSchedules([]);
      return;
    }
    try {
      const result = await bridge.invoke('session.listSchedules', { sessionId });
      setSchedules(result.ok ? result.data.items : []);
    } catch {
      setSchedules([]);
    }
  }, []);

  useEffect(() => {
    if (!currentSessionId) {
      setSchedules([]);
      return;
    }
    void loadSchedules(currentSessionId);
  }, [currentSessionId, projectionRevision, loadSchedules]);

  useEffect(() => {
    if (focusRequest.section !== 'background') return;
    setOpen(true);
    const frame = requestAnimationFrame(() => {
      sectionRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusRequest]);

  const runningShells = useMemo(
    () => shells.filter((shell) => shell.status === 'running'),
    [shells],
  );
  const endedShells = useMemo(
    () =>
      shells
        .filter((shell) => shell.status !== 'running')
        .sort(
          (left, right) => (right.endedAt ?? right.startedAt) - (left.endedAt ?? left.startedAt),
        ),
    [shells],
  );

  useEffect(() => {
    if (runningShells.length === 0) return undefined;
    const id = setInterval(() => forceTick((n) => (n + 1) % 1000), 1_000);
    return () => clearInterval(id);
  }, [runningShells.length]);

  const hasContent =
    shells.length > 0 ||
    schedules.length > 0 ||
    (wake !== undefined && (wake.pending > 0 || wake.held !== undefined));

  if (!currentSessionId || !hasContent) return null;

  const totalActive = runningShells.length + schedules.length;

  const handleStopShell = async (shellId?: string): Promise<void> => {
    const bridge = window.kodaxSpace;
    if (!bridge) return;
    if (shellId) setStoppingId(shellId);
    else setStoppingAll(true);
    try {
      await bridge.invoke('session.stopBackground', {
        sessionId: currentSessionId,
        ...(shellId ? { shellId } : {}),
      });
    } finally {
      setStoppingId(null);
      setStoppingAll(false);
    }
  };

  const handleRevokeSchedule = async (scheduleId: string): Promise<void> => {
    const bridge = window.kodaxSpace;
    if (!bridge) return;
    setRevokingId(scheduleId);
    try {
      const result = await bridge.invoke('session.deleteSchedule', {
        sessionId: currentSessionId,
        scheduleId,
      });
      if (result.ok && result.data.deleted) {
        setSchedules((prev) => prev.filter((item) => item.id !== scheduleId));
      }
      setConfirmRevokeId(null);
    } finally {
      setRevokingId(null);
    }
  };

  const nowMs = runningShells.length > 0 ? Date.now() : 0;
  const foldEndedByDefault = endedShells.length > FOLD_ENDED_THRESHOLD;
  const visibleEnded = showEnded ? endedShells : endedShells.slice(0, FOLD_ENDED_THRESHOLD);
  const selectedLog =
    logSelection?.sessionId === currentSessionId
      ? shells.find(({ id }) => id === logSelection.shellId)
      : undefined;
  const renderLogButton = (shell: SpaceRuntimeBackgroundShellT): JSX.Element | null =>
    shell.outputFile ? (
      <button
        type="button"
        aria-expanded={selectedLog?.id === shell.id}
        onClick={() =>
          setLogSelection(
            selectedLog?.id === shell.id
              ? undefined
              : {
                  sessionId: currentSessionId,
                  shellId: shell.id,
                },
          )
        }
        className="shrink-0 rounded border border-border-strong bg-surface px-1.5 py-0.5 text-fg-secondary hover:bg-hover-bg"
      >
        {t('right.backgroundViewLog')}
      </button>
    ) : null;

  return (
    <section
      ref={sectionRef}
      data-testid="task-dock-background-section"
      className="border-b border-border-default/80"
    >
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[13px] font-medium text-fg-primary hover:text-accent-ink"
        >
          <Caret open={open} className="text-fg-muted" />
          {runningShells.length > 0 && (
            <Loader2
              className="h-3 w-3 shrink-0 animate-spin text-run motion-reduce:animate-none"
              aria-hidden
            />
          )}
          <span className="truncate">{t('right.background')}</span>
          <span
            className={`rounded-full border px-1.5 font-mono text-[11px] ${
              runningShells.length > 0
                ? 'border-run/40 bg-run/10 text-run'
                : 'border-border-default bg-surface-2 text-fg-secondary'
            }`}
          >
            {totalActive}
          </span>
        </button>
        {runningShells.length > 0 && (
          <button
            type="button"
            data-testid="background-stop-all-btn"
            disabled={stoppingAll}
            onClick={() => void handleStopShell()}
            className="shrink-0 rounded border border-danger/35 bg-danger/10 px-2 py-0.5 text-[11px] font-medium text-danger hover:bg-danger/15 disabled:opacity-60"
          >
            {stoppingAll ? t('right.backgroundStopping') : t('right.backgroundStopAll')}
          </button>
        )}
      </div>

      {open && (
        <div className="space-y-2.5 px-3 pb-3">
          {wake && (wake.pending > 0 || wake.held) && (
            <div
              data-testid="background-wake-banner"
              className="rounded-md border border-warn/40 bg-warn/10 px-2.5 py-2 text-xs"
            >
              <div className="flex items-center justify-between gap-2 font-medium text-warn">
                <span>{t('right.backgroundWakePending', { count: wake.pending })}</span>
                {wake.held && <span>{t('right.backgroundWakeHeld')}</span>}
              </div>
              {wake.held && (
                <div className="mt-0.5 text-fg-secondary">
                  {t('right.backgroundWakeReason', {
                    reason: formatWakeHeldReason(wake.held.reason, t),
                  })}
                </div>
              )}
            </div>
          )}

          {shells.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-fg-secondary">
                <Terminal className="h-3 w-3 text-fg-muted" aria-hidden />
                <span>{t('right.backgroundRunning', { count: runningShells.length })}</span>
              </div>

              {runningShells.length === 0 ? (
                <div className="rounded-md border border-border-default bg-surface-2/70 px-2.5 py-1.5 text-xs text-fg-muted">
                  {t('right.backgroundEmpty')}
                </div>
              ) : (
                runningShells.map((shell) => (
                  <div
                    key={shell.id}
                    data-testid={`background-shell-${shell.id}`}
                    className="space-y-1.5 rounded-md border border-run/35 bg-run/5 p-2"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Loader2
                        className="h-3 w-3 shrink-0 animate-spin text-run motion-reduce:animate-none"
                        aria-hidden
                      />
                      <code
                        className="min-w-0 flex-1 truncate font-mono text-[11px] text-fg-primary"
                        title={shell.command}
                      >
                        {shell.command}
                      </code>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-fg-muted">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono">{shell.id}</span>
                        <span className="font-mono tabular-nums text-fg-secondary">
                          {formatShellElapsed(shell.startedAt, nowMs)}
                        </span>
                        {shell.monitor && (
                          <span className="rounded border border-info/35 bg-info/10 px-1 text-info">
                            {t('right.backgroundMonitor')}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {renderLogButton(shell)}
                        <button
                          type="button"
                          data-testid={`background-stop-${shell.id}`}
                          disabled={stoppingId === shell.id || stoppingAll}
                          onClick={() => void handleStopShell(shell.id)}
                          className="inline-flex items-center gap-1 rounded border border-danger/35 bg-surface px-1.5 py-0.5 font-medium text-danger hover:bg-danger/10 disabled:opacity-60"
                        >
                          <Square className="h-2.5 w-2.5" aria-hidden />
                          <span>{t('right.backgroundStop')}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ))
              )}

              {endedShells.length > 0 && (
                <div>
                  {foldEndedByDefault && (
                    <button
                      type="button"
                      onClick={() => setShowEnded((value) => !value)}
                      aria-expanded={showEnded}
                      className="flex w-full items-center justify-between rounded px-1 py-1 text-[11px] text-fg-muted hover:bg-hover-bg"
                    >
                      <span className="inline-flex items-center gap-1">
                        <ChevronRight
                          className={`h-3 w-3 transition-transform motion-reduce:transition-none ${showEnded ? 'rotate-90' : ''}`}
                          aria-hidden
                        />
                        {t('right.backgroundEarlierEnded', {
                          count: endedShells.length - FOLD_ENDED_THRESHOLD,
                        })}
                      </span>
                    </button>
                  )}
                  <div className="mt-1 space-y-1">
                    {visibleEnded.map((shell) => (
                      <div
                        key={shell.id}
                        className="flex items-center justify-between gap-2 rounded border border-border-default/70 bg-surface-2/50 px-2 py-1 text-[11px]"
                      >
                        <code
                          className="min-w-0 flex-1 truncate font-mono text-fg-secondary"
                          title={shell.command}
                        >
                          {shell.command}
                        </code>
                        <span
                          className={`shrink-0 font-mono ${
                            shell.status === 'done'
                              ? 'text-ok'
                              : shell.status === 'failed'
                                ? 'text-danger'
                                : 'text-fg-muted'
                          }`}
                        >
                          {shell.status}
                          {shell.exitCode !== undefined ? ` (${shell.exitCode})` : ''}
                        </span>
                        {renderLogButton(shell)}
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {selectedLog && (
                <BackgroundLog
                  key={`${currentSessionId}:${selectedLog.id}`}
                  sessionId={currentSessionId}
                  shell={selectedLog}
                  onClose={() => setLogSelection(undefined)}
                />
              )}
            </div>
          )}

          {schedules.length > 0 && (
            <div className="space-y-1.5 border-t border-border-default/70 pt-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="inline-flex items-center gap-1 font-medium text-fg-secondary">
                  <Clock className="h-3 w-3 text-fg-muted" aria-hidden />
                  {t('right.schedules', { count: schedules.length })}
                </span>
                <span className="text-fg-muted">{t('right.schedulesHint')}</span>
              </div>
              {schedules.map((schedule) => {
                const confirming = confirmRevokeId === schedule.id;
                return (
                  <div
                    key={schedule.id}
                    data-testid={`background-schedule-${schedule.id}`}
                    className="space-y-1.5 rounded-md border border-border-default bg-surface-2/80 p-2 text-xs"
                  >
                    <div className="break-words text-fg-primary">{schedule.prompt}</div>
                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-fg-muted">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {schedule.cron && (
                          <code className="rounded border border-border-default bg-surface px-1 font-mono text-fg-secondary">
                            {schedule.cron}
                          </code>
                        )}
                        <span>
                          {t('right.schedulesNext', { time: formatScheduleTime(schedule.next) })}
                        </span>
                      </div>
                      {confirming ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            data-testid={`confirm-revoke-schedule-${schedule.id}`}
                            disabled={revokingId === schedule.id}
                            onClick={() => void handleRevokeSchedule(schedule.id)}
                            className="rounded border border-danger/40 bg-danger/10 px-1.5 py-0.5 font-medium text-danger hover:bg-danger/15 disabled:opacity-60"
                          >
                            {t('right.schedulesConfirmRevoke')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRevokeId(null)}
                            className="rounded border border-border-default bg-surface px-1.5 py-0.5 text-fg-secondary hover:bg-hover-bg"
                          >
                            {t('right.schedulesCancelRevoke')}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          data-testid={`revoke-schedule-${schedule.id}`}
                          onClick={() => setConfirmRevokeId(schedule.id)}
                          className="inline-flex items-center gap-1 rounded border border-border-strong bg-surface px-1.5 py-0.5 text-fg-secondary hover:text-danger"
                        >
                          <Trash2 className="h-2.5 w-2.5" aria-hidden />
                          <span>{t('right.schedulesRevoke')}</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <p
            data-testid="task-dock-g02-automations-hint"
            className="text-[11px] leading-snug text-fg-muted"
          >
            {t('right.backgroundAutomationsHint')}
          </p>
        </div>
      )}
    </section>
  );
}

function BackgroundLog({
  sessionId,
  shell,
  onClose,
}: {
  readonly sessionId: string;
  readonly shell: SpaceRuntimeBackgroundShellT;
  readonly onClose: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const [output, setOutput] = useState<ChannelOutput<'session.readBackgroundLog'>>();
  const [failed, setFailed] = useState(false);
  const viewport = useRef<HTMLPreElement>(null);
  const following = useRef(true);
  const { id, status } = shell;

  useEffect(() => viewport.current?.scrollIntoView({ block: 'nearest' }), []);

  useEffect(() => {
    let closed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async (): Promise<void> => {
      try {
        const result = await window.kodaxSpace?.invoke('session.readBackgroundLog', {
          sessionId,
          shellId: id,
        });
        if (closed) return;
        setFailed(!result?.ok);
        if (result?.ok)
          setOutput((previous) =>
            previous?.text === result.data.text && previous.truncated === result.data.truncated
              ? previous
              : result.data,
          );
      } catch {
        if (!closed) setFailed(true);
      }
      if (!closed && status === 'running') timer = setTimeout(() => void read(), 1_000);
    };
    void read();
    return () => {
      closed = true;
      clearTimeout(timer);
    };
  }, [sessionId, id, status]);

  useLayoutEffect(() => {
    const el = viewport.current;
    if (el && following.current) el.scrollTop = el.scrollHeight;
  }, [output]);

  return (
    <div
      className="rounded border border-border-default bg-surface-2 p-2 text-xs"
      data-testid="background-shell-log"
    >
      <div className="mb-1 flex items-center gap-2 text-fg-secondary">
        <span className="min-w-0 flex-1 truncate" title={shell.command}>
          {shell.command}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('common.close')}
          className="shrink-0 rounded p-1 hover:bg-hover-bg"
        >
          <X className="h-3 w-3" aria-hidden />
        </button>
      </div>
      {failed && (
        <div role="status" className="text-warn">
          {t('right.backgroundLogUnavailable')}
        </div>
      )}
      {output?.truncated && (
        <div className="text-fg-muted">{t('right.backgroundLogTruncated')}</div>
      )}
      <pre
        ref={viewport}
        tabIndex={0}
        className="max-h-64 overflow-auto whitespace-pre-wrap break-words font-mono"
        onScroll={({ currentTarget: el }) => {
          following.current = el.scrollHeight - el.clientHeight - el.scrollTop < 2;
        }}
      >
        {output?.text || t(failed || output ? 'right.backgroundLogEmpty' : 'common.loading')}
      </pre>
    </div>
  );
}
