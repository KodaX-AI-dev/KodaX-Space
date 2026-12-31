import { useProductSessionTranscript } from '../store/productSessionView.js';
import { productStreamingProgress } from './productStreaming.js';
// ActivitySpinner — alpha.1 / P0 polish
//
// 流式响应中的活动指示器，跟在对话流末尾。KodaX Run 标记（RunMark）+
// 实时状态文案（"Thinking…" / "Reading file…" / "Running bash…"）+ 当前 iter / tokens +
// 已用秒数（spinner stats tail，对齐 KodaX TUI）。
//
// 数据源：
//   - pendingSendBySession[currentSessionId] → Runtime 接纳 Run 之前的等待期也亮 spinner
//   - session.live / runtime.status 的 activeRun、iteration、activeTools → 是否在跑、在干什么、iter
//   - Product view 的 activity → 正在流式生成的块的 token 估算
//
// 不 streaming 且不 pending 时 return null，所以挂在 BottomBar 里零成本。

import { useEffect, useState, type JSX as ReactJSX } from 'react';
import type {
  SpaceRuntimeBackgroundShellT,
  SpaceRuntimeProfileProjectionT,
  SpaceRuntimeRunPhaseT,
  SpaceRuntimeToolSandboxT,
  SpaceSessionLiveProjectionT,
} from '@kodax-space/space-ipc-schema';
import { useAppStore } from '../store/appStore.js';
import { runtimeConnectionHasFreshLiveAuthority } from '../store/runtimeProjectionState.js';
import { useI18n } from '../i18n/I18nProvider.js';
import { useChildAgentLive } from '../store/childAgentLive.js';
import { childAgentRows } from './childAgentRows.js';
import { RunMark } from './RunMark.js';
import { CompactingMarker } from '../features/session/messages/TimelineMarker.js';
import { ChildAgentLiveRows } from './ChildAgentLiveRows.js';
import { requestTaskDockFocus } from './taskDockControl.js';
import type { MessageKey } from '../i18n/messages.js';
import { activityStatusKind, activityStatusText, formatTokens } from './activityStatus.js';

export interface ActivitySnapshot {
  readonly streaming: boolean;
  readonly status: string;
  readonly contextCapacity?: { readonly required: number; readonly available: number };
  /** Nested root compaction lifecycle, independent from the translated status label. */
  readonly compacting?: boolean;
  /** Only a queued Run exists: the previous Run's transcript tail is settled, not live. */
  readonly queuedOnly?: true;
  readonly iter?: { current: number; max: number };
  /** session_start 的时间戳（spinner 计算 elapsed s 用）；pending 时退回 null。 */
  readonly startedAt: number | null;
  /** Thinking…/Writing… 状态时的累积估算 token 数 (倒扫到上个非 thinking_delta 边界)。 */
  readonly thinkingTokens?: number;
  /** Running tool… 状态时当前 toolId 累积 tool_input_delta partialJson 的估算 token 数。 */
  readonly toolInputTokens?: number;
  /** True when `status` comes verbatim from an active todo so it never collides with phase tokens. */
  readonly isTaskStatus?: true;
  /** Runtime's structured, non-model-visible sandbox decision for the active tool. */
  readonly sandbox?: RuntimeSandboxPresentation;
}

export interface RuntimeSandboxPresentation {
  readonly label: string;
  readonly title: string;
  readonly tone: 'safe' | 'warning' | 'muted';
}

const SANDBOX_FALLBACK_REASONS = {
  not_ready: 'sandbox is not ready',
  prepare_failed: 'sandbox preparation failed',
  backend_failed: 'sandbox backend failed',
  session_reset_pending: 'sandbox session is resetting',
  acl_transition_pending: 'sandbox access is being updated',
} as const;

export function presentRuntimeSandbox(
  sandbox: SpaceRuntimeToolSandboxT,
): RuntimeSandboxPresentation {
  if (sandbox.state === 'applied') {
    const degraded = sandbox.degradedReadRoots ?? [];
    if (degraded.length > 0) {
      return {
        label: 'Sandbox degraded',
        title: `Sandbox active (${sandbox.backend}) but cannot read ${degraded.join(', ')}; run \`kodax sandbox setup\`.`,
        tone: 'warning',
      };
    }
    return {
      label: 'Sandboxed',
      title: `Sandbox active (${sandbox.backend}).`,
      tone: 'safe',
    };
  }
  if (sandbox.state === 'fallback') {
    return {
      label: 'Sandbox fallback',
      title: `${SANDBOX_FALLBACK_REASONS[sandbox.reason]}; this tool continues under the normal permission policy.`,
      tone: 'warning',
    };
  }
  return {
    label: 'No sandbox',
    title: 'Sandboxing was not selected for this tool.',
    tone: 'muted',
  };
}

export function snapshotFromRuntimeProjection(
  projection: SpaceSessionLiveProjectionT | undefined,
): ActivitySnapshot | undefined {
  if (!projection) return undefined;
  return snapshotFromRuntimeRunState(projection.activeRun, projection.queuedRuns, projection);
}

type RuntimeProfileSession = SpaceRuntimeProfileProjectionT['sessions'][number];
/**
 * The profile projection is independently maintained by the daemon and survives a temporary
 * session-observation invalidation. It intentionally carries less detail than session.live, but
 * is still authoritative for whether a Run is active and therefore whether Stop must remain
 * available.
 */
export function snapshotFromRuntimeProfileSession(
  session: RuntimeProfileSession | undefined,
): ActivitySnapshot | undefined {
  if (!session) return undefined;
  return snapshotFromRuntimeRunState(session.activeRun, session.queuedRuns);
}

function resolveRunPhaseStatus(
  run: NonNullable<RuntimeProfileSession['activeRun']>,
  stopping: boolean,
  contextCapacity: ActivitySnapshot['contextCapacity'],
): string | undefined {
  if (stopping) return 'Stopping…';
  if (run.phase === 'waiting_permission') return 'Waiting for permission…';
  if (run.phase === 'waiting_user_input') return 'Waiting for input…';
  if (run.phase === 'waiting_agent') {
    return run.activeSubtaskCount !== undefined
      ? `Waiting for ${run.activeSubtaskCount} agent${run.activeSubtaskCount === 1 ? '' : 's'}…`
      : 'Waiting for agents…';
  }
  if (run.phase === 'recovering') {
    if (contextCapacity) return 'Waiting for context capacity…';
    return run.contextRecovery ? 'Recovering saved progress…' : 'Recovering…';
  }
  if (run.phase === 'unknown') {
    if (run.lifecycleError?.code === 'actor_settlement_not_persisted') {
      return 'Stopping and repairing run state…';
    }
    return run.stop?.state === 'unknown' ? 'Stop status unknown…' : 'Run status unknown…';
  }
  return run.requirements?.hostTools === 'waiting_host' ? 'Waiting for Space…' : undefined;
}

function snapshotFromRuntimeRunState(
  run: RuntimeProfileSession['activeRun'],
  queuedRuns: RuntimeProfileSession['queuedRuns'],
  detail?: SpaceSessionLiveProjectionT,
): ActivitySnapshot {
  if (!run) {
    if (queuedRuns.length === 0) {
      return { streaming: false, status: '', startedAt: null };
    }
    const queued = queuedRuns[0]!;
    return {
      streaming: true,
      status: 'Queued…',
      queuedOnly: true,
      startedAt: queued.queuedAt ?? queued.startedAt ?? Date.now(),
    };
  }
  const activeTodo = detail?.todos.find((todo) => todo.status === 'in_progress');
  const activeTool = detail?.activeTools.at(-1);
  const required = run.contextRecovery?.requiredTokens;
  const available = run.contextRecovery?.availableTokens;
  const contextCapacity =
    run.phase === 'recovering' &&
    required !== undefined &&
    available !== undefined &&
    required > available
      ? { required, available }
      : undefined;
  const stopping =
    run.phase === 'cancelling' || (run.stop !== undefined && run.phase !== 'unknown');
  const phaseStatus = resolveRunPhaseStatus(run, stopping, contextCapacity);
  const activeTodoLabel = activeTodo?.activeForm?.trim() || undefined;
  const isTaskStatus = phaseStatus === undefined && activeTodoLabel !== undefined;
  const status =
    phaseStatus ??
    (activeTodoLabel
      ? `${activeTodoLabel}…`
      : activeTool
        ? `Running ${activeTool.name}…`
        : detail?.assistantDraft
          ? 'Writing…'
          : detail?.thinkingDraft
            ? 'Thinking…'
            : 'Working…');
  return {
    streaming: true,
    status,
    ...(isTaskStatus ? { isTaskStatus: true as const } : {}),
    ...(contextCapacity ? { contextCapacity } : {}),
    startedAt: run.startedAt ?? run.queuedAt ?? Date.now(),
    ...(detail?.iteration?.runId === run.runId
      ? { iter: { current: detail.iteration.current, max: detail.iteration.max } }
      : {}),
    ...(activeTool?.sandbox ? { sandbox: presentRuntimeSandbox(activeTool.sandbox) } : {}),
  };
}

/** Runs either observation has seen end: their stale active rows from the other one never count. */
function endedRunIds(
  projection: SpaceSessionLiveProjectionT | undefined,
  profileSession: RuntimeProfileSession | undefined,
): ReadonlySet<string> {
  const ids = [projection?.lastTerminalRun?.runId, profileSession?.lastTerminalRun?.runId];
  return new Set(ids.filter((id): id is string => id !== undefined));
}

/** Exact active Run shared by spinner, Stop identity and composer queue semantics. */
export function selectEffectiveRuntimeActiveRun(
  projection: SpaceSessionLiveProjectionT | undefined,
  profileSession: RuntimeProfileSession | undefined,
  runtimeConnectionAuthoritative: boolean,
): RuntimeProfileSession['activeRun'] {
  if (!runtimeConnectionAuthoritative) return undefined;
  const terminalRunIds = endedRunIds(projection, profileSession);
  const liveRun = projection?.activeRun;
  const profileRun = profileSession?.activeRun;
  if (liveRun !== undefined && !terminalRunIds.has(liveRun.runId)) {
    if (
      profileRun?.runId === liveRun.runId &&
      (liveRun.phase === 'unknown' || profileRun.phase === 'unknown')
    ) {
      return liveRun.phase === 'unknown' ? liveRun : profileRun;
    }
    return liveRun;
  }
  return profileRun !== undefined && !terminalRunIds.has(profileRun.runId) ? profileRun : undefined;
}

export interface RuntimeStopIdentity {
  readonly requiresExactRunId: boolean;
  readonly runId?: string;
}

export interface RuntimeActivityScope {
  /** Presence of this object means Runtime identity is known to the caller, even when undefined. */
  readonly currentRuntimeId?: string;
}

function scopeRuntimeActivitySources(
  projection: SpaceSessionLiveProjectionT | undefined,
  profileSession: RuntimeProfileSession | undefined,
  profileCursor: SpaceRuntimeProfileProjectionT['cursor'] | undefined,
  scope: RuntimeActivityScope | undefined,
): {
  readonly projection: SpaceSessionLiveProjectionT | undefined;
  readonly profileSession: RuntimeProfileSession | undefined;
} {
  if (scope === undefined) return { projection, profileSession };
  const runtimeId = scope.currentRuntimeId;
  return {
    projection:
      runtimeId !== undefined && projection?.cursor.runtimeId === runtimeId
        ? projection
        : undefined,
    profileSession:
      runtimeId !== undefined && profileCursor?.runtimeId === runtimeId
        ? profileSession
        : undefined,
  };
}

/** Keep a stale Runtime Run identity only as a safe exact Stop target; never retarget by Session. */
export function selectRuntimeStopIdentity(
  projection: SpaceSessionLiveProjectionT | undefined,
  profileSession: RuntimeProfileSession | undefined,
  runtimeConnectionAuthoritative: boolean,
  profileCursor?: SpaceRuntimeProfileProjectionT['cursor'],
  scope?: RuntimeActivityScope,
): RuntimeStopIdentity {
  const scoped = scopeRuntimeActivitySources(projection, profileSession, profileCursor, scope);
  const activeRun = selectEffectiveRuntimeActiveRun(
    scoped.projection,
    scoped.profileSession,
    runtimeConnectionAuthoritative,
  );
  const terminalRunIds = endedRunIds(scoped.projection, scoped.profileSession);
  const fallbackLiveRunId =
    scoped.projection?.activeRun && !terminalRunIds.has(scoped.projection.activeRun.runId)
      ? scoped.projection.activeRun.runId
      : undefined;
  const fallbackProfileRunId =
    scoped.profileSession?.activeRun && !terminalRunIds.has(scoped.profileSession.activeRun.runId)
      ? scoped.profileSession.activeRun.runId
      : undefined;
  const runId = activeRun?.runId ?? fallbackLiveRunId ?? fallbackProfileRunId;
  return runId === undefined ? { requiresExactRunId: false } : { requiresExactRunId: true, runId };
}

const IDLE: ActivitySnapshot = { streaming: false, status: '', startedAt: null };

export function selectActivitySnapshot(
  projection: SpaceSessionLiveProjectionT | undefined,
  pending: boolean,
  profileSession?: RuntimeProfileSession,
  runtimeConnectionAuthoritative = true,
  profileCursor?: SpaceRuntimeProfileProjectionT['cursor'],
  scope?: RuntimeActivityScope,
): ActivitySnapshot {
  const scoped = scopeRuntimeActivitySources(projection, profileSession, profileCursor, scope);
  projection = scoped.projection;
  profileSession = scoped.profileSession;
  if (!runtimeConnectionAuthoritative)
    return pending ? { streaming: true, status: 'Sending…', startedAt: Date.now() } : IDLE;
  // session.live and runtime.status are delivered independently, so they are arbitrated by
  // explicit Run identity rather than by cursor recency.
  const terminalRunIds = endedRunIds(projection, profileSession);
  const effectiveActiveRun = selectEffectiveRuntimeActiveRun(projection, profileSession, true);
  const runtimeSnapshot =
    projection !== undefined
      ? snapshotFromRuntimeRunState(
          projection.activeRun?.runId === effectiveActiveRun?.runId
            ? effectiveActiveRun
            : undefined,
          projection.queuedRuns.filter((run) => !terminalRunIds.has(run.runId)),
          projection,
        )
      : undefined;
  const profileSnapshot =
    profileSession !== undefined
      ? snapshotFromRuntimeRunState(
          profileSession.activeRun?.runId === effectiveActiveRun?.runId
            ? effectiveActiveRun
            : undefined,
          profileSession.queuedRuns.filter((run) => !terminalRunIds.has(run.runId)),
        )
      : undefined;
  const iteration =
    effectiveActiveRun && projection?.iteration?.runId === effectiveActiveRun.runId
      ? { current: projection.iteration.current, max: projection.iteration.max }
      : undefined;
  // Compaction is a nested Runtime activity and is not represented by activeRun requirements.
  // It outranks the Run's own phase while it lasts, and it can run with no Run at all (/compact).
  if (projection?.compacting) {
    return {
      streaming: true,
      status: 'Compacting context…',
      compacting: true,
      startedAt: runtimeSnapshot?.startedAt ?? Date.now(),
      ...(iteration ? { iter: iteration } : {}),
    };
  }
  // An active (non-queued) Run snapshot outranks a lagging queued-only observation from the other
  // channel; an idle snapshot is only absence and must not clear the other one.
  if (runtimeSnapshot?.streaming && !runtimeSnapshot.queuedOnly)
    return { ...runtimeSnapshot, ...(iteration ? { iter: iteration } : {}) };
  if (profileSnapshot?.streaming && !profileSnapshot.queuedOnly)
    return { ...profileSnapshot, ...(iteration ? { iter: iteration } : {}) };
  if (runtimeSnapshot?.streaming)
    return { ...runtimeSnapshot, ...(iteration ? { iter: iteration } : {}) };
  if (profileSnapshot?.streaming)
    return { ...profileSnapshot, ...(iteration ? { iter: iteration } : {}) };
  // A local send begins before Runtime admission can update either observation.
  if (pending) return { streaming: true, status: 'Sending…', startedAt: Date.now() };
  return IDLE;
}

/**
 * Merges Run-scoped product activity (provider retry or streaming tokens) onto the base snapshot.
 * Higher-priority phases (stopping, compacting, context recovery/capacity, waiting_host) never
 * yield; provider retry upgrades plain 'Recovering…' or 'running' (including active todos), while
 * streaming applies only while 'running'.
 */
function mergeProductActivity(
  baseSnapshot: ActivitySnapshot,
  activeRun: RuntimeProfileSession['activeRun'],
  product: { readonly runtimeId?: string; readonly activity?: Parameters<typeof productStreamingProgress>[0] } | undefined,
  scope: { readonly currentRuntimeId?: string; readonly authoritative: boolean },
): ActivitySnapshot {
  if (!scope.authoritative || baseSnapshot.compacting) return baseSnapshot;
  if (product?.runtimeId !== scope.currentRuntimeId) return baseSnapshot;
  if (activeRun?.phase !== 'running' && activeRun?.phase !== 'recovering') return baseSnapshot;
  const progress = productStreamingProgress(product?.activity, activeRun.runId);
  if (!progress) return baseSnapshot;
  const baseKind = activityStatusKind(baseSnapshot.status, baseSnapshot.isTaskStatus);
  if (product?.activity?.providerRetry) {
    if (baseKind === 'phase' && baseSnapshot.status !== 'Recovering…') return baseSnapshot;
    return { ...baseSnapshot, ...progress, isTaskStatus: undefined, sandbox: undefined };
  }
  if (activeRun.phase !== 'running' || baseKind === 'phase') return baseSnapshot;
  return {
    ...baseSnapshot,
    ...progress,
    ...(baseKind === 'task' ? { status: baseSnapshot.status } : {}),
  };
}

// elapsed 秒数 → 人类可读：< 60s 显示 "Ns"；>= 60s 显示 "Mm SSs"（对齐 KodaX TUI）。
function formatElapsed(sec: number): string {
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m${s.toString().padStart(2, '0')}s`;
}

const SANDBOX_LABEL_KEYS: Readonly<Record<string, MessageKey>> = {
  Sandboxed: 'activity.sandboxed',
  'Sandbox degraded': 'activity.sandboxDegraded',
  'Sandbox fallback': 'activity.sandboxFallback',
  'No sandbox': 'activity.noSandbox',
};

function selectRunningBackgroundShells(
  projection: SpaceSessionLiveProjectionT | undefined,
  runtimeConnectionAuthoritative: boolean,
  currentRuntimeId: string | undefined,
): readonly SpaceRuntimeBackgroundShellT[] {
  if (!runtimeConnectionAuthoritative) return [];
  if (currentRuntimeId !== undefined && projection?.cursor.runtimeId !== currentRuntimeId) {
    return [];
  }
  return (projection?.backgroundShells ?? []).filter((shell) => shell.status === 'running');
}

/**
 * Run-level progress at the transcript end. While the transcript's live group shows the work
 * (`liveWorkVisible`), the spinner drops its work verb and keeps the Run mark, task label, elapsed
 * time, step and token totals; any phase the live group cannot show brings the verb back.
 */
export function ActivitySpinner({
  liveWorkVisible = false,
  compact = false,
}: {
  readonly liveWorkVisible?: boolean;
  /** Mark, elapsed time and sub-agent count only: the return button's view of a scrolled-away Run. */
  readonly compact?: boolean;
}): ReactJSX.Element | null {
  const { t } = useI18n();
  const currentSessionId = useAppStore((s) => s.currentSessionId);
  const pending = useAppStore((s) =>
    currentSessionId ? Boolean(s.pendingSendBySession[currentSessionId]) : false,
  );
  const pendingStartedAt = useAppStore((s) =>
    currentSessionId
      ? s.pendingSendRuntimeBaselineBySession[currentSessionId]?.startedAt
      : undefined,
  );
  const runtimeLive = useAppStore((s) =>
    currentSessionId ? s.liveProjectionBySession[currentSessionId] : undefined,
  );
  const runtimeProfileSession = useAppStore((s) =>
    currentSessionId
      ? s.runtimeProfile?.sessions.find((session) => session.sessionId === currentSessionId)
      : undefined,
  );
  const runtimeProfileCursor = useAppStore((s) => s.runtimeProfile?.cursor);
  const currentRuntimeId = useAppStore((s) => s.runtimeConnection.runtimeId);
  const runtimeConnectionAuthoritative = useAppStore((s) =>
    runtimeConnectionHasFreshLiveAuthority(s.runtimeConnection),
  );

  const product = useProductSessionTranscript(currentSessionId)?.view;
  const childAgents = useChildAgentLive(currentSessionId);
  const runningBackgroundShells = selectRunningBackgroundShells(
    runtimeLive,
    runtimeConnectionAuthoritative,
    currentRuntimeId,
  );
  const baseSnapshot = selectActivitySnapshot(
    runtimeLive,
    pending,
    runtimeProfileSession,
    runtimeConnectionAuthoritative,
    runtimeProfileCursor,
    { currentRuntimeId },
  );
  const scopedSources = scopeRuntimeActivitySources(
    runtimeLive,
    runtimeProfileSession,
    runtimeProfileCursor,
    { currentRuntimeId },
  );
  const activeRun = selectEffectiveRuntimeActiveRun(
    scopedSources.projection,
    scopedSources.profileSession,
    runtimeConnectionAuthoritative,
  );
  const snap = mergeProductActivity(baseSnapshot, activeRun, product, {
    currentRuntimeId,
    authoritative: runtimeConnectionAuthoritative,
  });
  const hasRunningBackground = runningBackgroundShells.length > 0;
  const spinnerActive = snap.streaming || hasRunningBackground;
  // Elapsed display still ticks once per second; the Run mark animates outside React.
  const [, forceTick] = useState(0);

  useEffect(() => {
    if (!spinnerActive) return undefined;
    const elapsedId = setInterval(() => forceTick((n) => (n + 1) % 1000), 1_000);
    return () => clearInterval(elapsedId);
  }, [spinnerActive]);

  if (!spinnerActive) return null;

  const bgStr = hasRunningBackground
    ? t('activity.backgroundShells', { count: String(runningBackgroundShells.length) })
    : '';

  if (!snap.streaming && hasRunningBackground) {
    const earliestStartedAt = Math.min(...runningBackgroundShells.map((shell) => shell.startedAt));
    const elapsedSec = Math.max(0, Math.round((Date.now() - earliestStartedAt) / 1000));
    const elapsedStr = elapsedSec > 0 ? formatElapsed(elapsedSec) : '';
    const bgLabel =
      runningBackgroundShells.length === 1
        ? t('activity.backgroundShellRunning')
        : t('activity.backgroundShellsRunning', { count: runningBackgroundShells.length });
    const commandPreview = runningBackgroundShells[0]!.command;
    if (compact) {
      return (
        <span
          className="inline-flex items-center gap-1.5 font-mono tabular-nums text-fg-muted"
          data-testid="activity-spinner-compact"
        >
          <RunMark size={14} />
          {[elapsedStr, bgStr].filter(Boolean).join(' · ')}
        </span>
      );
    }
    return (
      <div className="relative">
        <span aria-hidden className="rail-node rail-node--live" style={{ top: 2 }}>
          <RunMark size={18} />
        </span>
        <span aria-hidden className="activity-rail-end" />
        <div className="flex min-h-[22px] items-center gap-2 text-xs text-fg-muted font-mono pr-1 py-0.5 min-w-0">
          <button
            type="button"
            onClick={() => requestTaskDockFocus('background')}
            className="text-sweep text-fg-secondary hover:text-fg-primary shrink-0 text-left"
          >
            {bgLabel}
          </button>
          <code
            className="min-w-0 max-w-[320px] truncate text-fg-muted"
            title={commandPreview}
          >
            {commandPreview}
          </code>
          {elapsedStr && <span className="shrink-0 text-fg-muted">· {elapsedStr}</span>}
        </div>
      </div>
    );
  }

  // Pending snapshots are recomputed on every timer tick. Measure from the send action so the
  // elapsed label survives rerenders and Session switches, and a retry starts its own clock.
  const isSendingPhase = !snap.isTaskStatus && snap.status === 'Sending…';
  const startedAt = isSendingPhase ? (pendingStartedAt ?? snap.startedAt) : snap.startedAt;
  const elapsedSec =
    startedAt !== null ? Math.max(0, Math.round((Date.now() - startedAt) / 1000)) : 0;
  const elapsedStr = elapsedSec > 0 ? formatElapsed(elapsedSec) : '';

  const iterStr = snap.iter
    ? `${t('agent.iteration')} ${snap.iter.current}${snap.iter.max > 0 ? '/' + snap.iter.max : ''}`
    : '';

  // The Host's estimate for the block being streamed; the Run's own totals are not reported yet.
  const liveEstimate = snap.thinkingTokens ?? snap.toolInputTokens;
  const tokenStr = liveEstimate !== undefined ? `~${formatTokens(liveEstimate)} tokens` : '';

  // Pending includes local history reads and initialization before the model is contacted.
  const sendingTooLong = isSendingPhase && elapsedSec >= 2;
  const statusBase = snap.contextCapacity
    ? t('activity.contextCapacity', {
        required: formatTokens(snap.contextCapacity.required),
        available: formatTokens(snap.contextCapacity.available),
      })
    : activityStatusText(snap.status, sendingTooLong, t, snap.isTaskStatus);
  const statusKind = activityStatusKind(snap.status, snap.isTaskStatus);
  const showStatus = !liveWorkVisible || statusKind !== 'work';

  const childStr =
    childAgents.length > 0 ? t('activity.childAgents', { count: String(childAgents.length) }) : '';
  if (compact) {
    return (
      <span
        className="inline-flex items-center gap-1.5 font-mono tabular-nums text-fg-muted"
        data-testid="activity-spinner-compact"
      >
        <RunMark size={14} />
        {[elapsedStr, childStr, bgStr].filter(Boolean).join(' · ')}
      </span>
    );
  }
  const tail = [elapsedStr, iterStr, tokenStr, childStr, bgStr].filter(Boolean).join(' · ');
  const children = childAgentRows(childAgents, Date.now());
  // Compaction is drawn where its marker will land, so running and settled read as one boundary.
  if (snap.compacting && !snap.contextCapacity) {
    return (
      <div>
        <CompactingMarker label={statusBase} {...(elapsedStr ? { elapsed: elapsedStr } : {})} />
        <ChildAgentLiveRows rows={children.rows} overflow={children.overflow} />
      </div>
    );
  }

  // The Run mark is the rail's last node; the line ends at it rather than running past the work.
  return (
    <div className="relative">
      <span aria-hidden className="rail-node rail-node--live" style={{ top: 2 }}>
        <RunMark size={18} />
      </span>
      <span aria-hidden className="activity-rail-end" />
      <div className="flex min-h-[22px] items-center gap-2 text-xs text-fg-muted font-mono pr-1 py-0.5">
        {showStatus && <span className="text-sweep text-fg-secondary">{statusBase}</span>}
        {snap.sandbox && (
          <span
            className={
              snap.sandbox.tone === 'warning'
                ? 'rounded border border-warn/40 bg-warn/10 px-1.5 py-0.5 text-warn'
                : snap.sandbox.tone === 'safe'
                  ? 'rounded border border-ok/35 bg-ok/10 px-1.5 py-0.5 text-ok'
                  : 'rounded border border-border-default px-1.5 py-0.5 text-fg-muted'
            }
            title={snap.sandbox.title}
          >
            {SANDBOX_LABEL_KEYS[snap.sandbox.label]
              ? t(SANDBOX_LABEL_KEYS[snap.sandbox.label]!)
              : snap.sandbox.label}
          </span>
        )}
        {tail && (
          <span className="text-fg-muted">
            {showStatus ? '· ' : ''}
            {tail}
          </span>
        )}
      </div>
      <ChildAgentLiveRows rows={children.rows} overflow={children.overflow} />
    </div>
  );
}

export interface LiveWork {
  /** The transcript's last row belongs to the current Run (live, even while it waits). */
  readonly tailLive: boolean;
  /** The Run is producing work right now, so the live group spins and its clock ticks. */
  readonly working: boolean;
}

export function selectLiveWork(
  snapshot: ActivitySnapshot,
  activeRun: RuntimeProfileSession['activeRun'],
): LiveWork {
  const tailLive = snapshot.streaming && snapshot.queuedOnly !== true;
  const runWorking = activeRun ? activeRun.phase === 'running' && !activeRun.stop : true;
  return { tailLive, working: tailLive && snapshot.compacting !== true && runWorking };
}

export interface ActivityState {
  readonly iteration?: ActivitySnapshot['iter'];
  readonly isStreaming: boolean;
  readonly isCompacting: boolean;
  readonly runningBackgroundShellCount: number;
  readonly runtimeActiveRun: RuntimeProfileSession['activeRun'];
  readonly runtimePhase?: SpaceRuntimeRunPhaseT;
  readonly runtimeStopIdentity: RuntimeStopIdentity;
  readonly activityGeneration?: string;
  readonly tailLive: boolean;
  readonly working: boolean;
}

export function selectRuntimeDisplayPhase(
  activeRun: RuntimeProfileSession['activeRun'],
  streaming: boolean,
  projection: SpaceSessionLiveProjectionT | undefined,
  profileSession: RuntimeProfileSession | undefined,
  authoritative: boolean,
): SpaceRuntimeRunPhaseT | undefined {
  if (!authoritative) return undefined;
  if (activeRun) return activeRun.phase;
  if (streaming) return undefined;
  const live = projection?.lastTerminalRun;
  const profile = profileSession?.lastTerminalRun;
  return (
    !live || (profile && (profile.completedAt ?? 0) > (live.completedAt ?? 0)) ? profile : live
  )?.phase;
}

/** Shared live activity state for controls that need both run and nested compaction status. */
export function useActivityState(): ActivityState {
  const currentSessionId = useAppStore((s) => s.currentSessionId);
  const pending = useAppStore((s) =>
    currentSessionId ? Boolean(s.pendingSendBySession[currentSessionId]) : false,
  );
  const runtimeLive = useAppStore((s) =>
    currentSessionId ? s.liveProjectionBySession[currentSessionId] : undefined,
  );
  const runtimeProfileSession = useAppStore((s) =>
    currentSessionId
      ? s.runtimeProfile?.sessions.find((session) => session.sessionId === currentSessionId)
      : undefined,
  );
  const runtimeProfileCursor = useAppStore((s) => s.runtimeProfile?.cursor);
  const currentRuntimeId = useAppStore((s) => s.runtimeConnection.runtimeId);
  const runtimeConnectionAuthoritative = useAppStore((s) =>
    runtimeConnectionHasFreshLiveAuthority(s.runtimeConnection),
  );
  const runtimeScope = { currentRuntimeId };
  const scoped = scopeRuntimeActivitySources(
    runtimeLive,
    runtimeProfileSession,
    runtimeProfileCursor,
    runtimeScope,
  );
  const snapshot = selectActivitySnapshot(
    runtimeLive,
    pending,
    runtimeProfileSession,
    runtimeConnectionAuthoritative,
    runtimeProfileCursor,
    runtimeScope,
  );
  const runtimeStopIdentity = selectRuntimeStopIdentity(
    runtimeLive,
    runtimeProfileSession,
    runtimeConnectionAuthoritative,
    runtimeProfileCursor,
    runtimeScope,
  );
  const runtimeActiveRun = selectEffectiveRuntimeActiveRun(
    scoped.projection,
    scoped.profileSession,
    runtimeConnectionAuthoritative,
  );
  const liveWork = selectLiveWork(snapshot, runtimeActiveRun);
  const runningBackgroundShellCount = selectRunningBackgroundShells(
    scoped.projection,
    runtimeConnectionAuthoritative,
    currentRuntimeId,
  ).length;
  return {
    ...liveWork,
    iteration: snapshot.iter,
    isStreaming: snapshot.streaming,
    isCompacting: snapshot.streaming && snapshot.compacting === true,
    runningBackgroundShellCount,
    runtimeActiveRun,
    runtimePhase: selectRuntimeDisplayPhase(
      runtimeActiveRun,
      snapshot.streaming,
      scoped.projection,
      scoped.profileSession,
      runtimeConnectionAuthoritative,
    ),
    runtimeStopIdentity,
    activityGeneration: runtimeStopIdentity.runId && `runtime:${runtimeStopIdentity.runId}`,
  };
}

/** Hook 版给只关心 streaming bool（含 pendingSend）的调用方使用。 */
export function useIsStreaming(): boolean {
  return useActivityState().isStreaming;
}
