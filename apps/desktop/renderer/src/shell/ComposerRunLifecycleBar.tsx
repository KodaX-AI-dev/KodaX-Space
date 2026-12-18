import { useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { useAppStore } from '../store/appStore.js';
import { useI18n } from '../i18n/I18nProvider.js';
import { pushToast } from '../store/toastStore.js';
import { requestTaskDockFocus } from './taskDockControl.js';
import { formatWakeHeldReason } from './BackgroundTasksSection.js';

export function ComposerPauseResumeButton({
  sessionId,
  runId,
  waitingKind,
}: {
  readonly sessionId: string | null;
  readonly runId: string | undefined;
  readonly waitingKind: 'context' | 'paused' | 'handoff' | 'unknown' | undefined;
}): JSX.Element | null {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);

  if (!sessionId || !runId || waitingKind === 'handoff') return null;

  const isPaused = waitingKind === 'paused';

  const handleToggle = async (): Promise<void> => {
    const bridge = window.kodaxSpace;
    if (!bridge || busy) return;
    setBusy(true);
    try {
      const result = isPaused
        ? await bridge.invoke('session.resumeRun', { sessionId, runId })
        : await bridge.invoke('session.pauseRun', { sessionId, runId });
      if (!result.ok) {
        pushToast(result.error?.message ?? 'Operation failed', 'error');
      }
    } catch (error) {
      pushToast(error instanceof Error ? error.message : String(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  if (isPaused) {
    return (
      <button
        type="button"
        data-testid="composer-resume-run-btn"
        disabled={busy}
        onClick={() => void handleToggle()}
        className="btn-accent inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-60"
        title={t('bottom.resumeRunTitle')}
        aria-label={t('bottom.resumeRun')}
      >
        <Play className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden />
        <span>{busy ? t('bottom.resumingRun') : t('bottom.resumeRun')}</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      data-testid="composer-pause-run-btn"
      disabled={busy}
      onClick={() => void handleToggle()}
      className="inline-flex h-8 items-center gap-1 rounded-lg border border-border-strong bg-surface px-2.5 text-xs font-medium text-fg-primary hover:bg-hover-bg disabled:cursor-not-allowed disabled:opacity-60"
      title={t('bottom.pauseRunTitle')}
      aria-label={t('bottom.pauseRun')}
    >
      <Pause className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
      <span>{busy ? t('bottom.pausingRun') : t('bottom.pauseRun')}</span>
    </button>
  );
}

export function ComposerRunLifecycleBar(): JSX.Element | null {
  const { t } = useI18n();
  const currentSessionId = useAppStore((s) => s.currentSessionId);
  const live = useAppStore((s) =>
    s.currentSessionId ? s.liveProjectionBySession[s.currentSessionId] : undefined,
  );
  const [resuming, setResuming] = useState(false);
  const [stoppingBg, setStoppingBg] = useState(false);

  if (!currentSessionId || !live) return null;

  const activeRun = live.activeRun;
  const isPaused = activeRun?.waiting?.kind === 'paused';
  const runningShells = (live.backgroundShells ?? []).filter((shell) => shell.status === 'running');
  const wake = live.wake;
  const hasBackgroundStatus =
    runningShells.length > 0 || (wake !== undefined && (wake.pending > 0 || wake.held !== undefined));

  if (!isPaused && !hasBackgroundStatus) return null;

  const handleResume = async (): Promise<void> => {
    const bridge = window.kodaxSpace;
    if (!bridge || !activeRun || resuming) return;
    setResuming(true);
    try {
      const result = await bridge.invoke('session.resumeRun', {
        sessionId: currentSessionId,
        runId: activeRun.runId,
      });
      if (!result.ok) pushToast(result.error?.message ?? 'Resume failed', 'error');
    } finally {
      setResuming(false);
    }
  };

  const handleStopAllBackground = async (): Promise<void> => {
    const bridge = window.kodaxSpace;
    if (!bridge || stoppingBg) return;
    setStoppingBg(true);
    try {
      const result = await bridge.invoke('session.stopBackground', {
        sessionId: currentSessionId,
      });
      if (!result.ok) pushToast(result.error?.message ?? 'Stop background failed', 'error');
    } finally {
      setStoppingBg(false);
    }
  };

  const backgroundLabel =
    runningShells.length > 0
      ? wake?.held
        ? t('bottom.backgroundActiveWithWake', {
            shells: runningShells.length,
            reason: formatWakeHeldReason(wake.held.reason, t),
          })
        : t('bottom.backgroundActive', { shells: runningShells.length })
      : t('bottom.backgroundWakeOnly', { count: wake?.pending ?? 0 });

  return (
    <div className="space-y-1.5">
      {isPaused && activeRun && (
        <div
          data-testid="composer-paused-banner"
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warn/40 bg-warn/10 px-3 py-1.5 text-xs"
        >
          <span className="min-w-0 flex-1 truncate font-medium text-fg-primary">
            {activeRun.waiting?.reason
              ? t('bottom.pausedBannerWithReason', { reason: activeRun.waiting.reason })
              : t('bottom.pausedBannerTitle')}
          </span>
          <button
            type="button"
            disabled={resuming}
            onClick={() => void handleResume()}
            className="btn-accent shrink-0 rounded px-2.5 py-0.5 text-xs font-semibold disabled:opacity-60"
          >
            {resuming ? t('bottom.resumingRun') : t('bottom.resumeRun')}
          </button>
        </div>
      )}

      {hasBackgroundStatus && (
        <div
          data-testid="composer-background-bar"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-default bg-surface-2 px-3 py-1.5 text-xs text-fg-secondary"
        >
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                runningShells.length > 0 ? 'bg-run animate-pulse motion-reduce:animate-none' : 'bg-warn'
              }`}
              aria-hidden
            />
            <span className="truncate">{backgroundLabel}</span>
          </div>
          <div className="flex shrink-0 items-center gap-2.5">
            {runningShells.length > 0 && (
              <button
                type="button"
                data-testid="composer-stop-all-bg-btn"
                disabled={stoppingBg}
                onClick={() => void handleStopAllBackground()}
                className="text-danger hover:underline disabled:opacity-60"
              >
                {t('bottom.backgroundStopAll')}
              </button>
            )}
            <button
              type="button"
              data-testid="composer-focus-bg-dock-btn"
              onClick={() => requestTaskDockFocus('background')}
              className="text-info hover:underline"
            >
              {t('bottom.backgroundViewInDock')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
