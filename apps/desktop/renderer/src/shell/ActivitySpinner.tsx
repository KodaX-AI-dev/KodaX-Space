import { useProductSessionTranscript } from '../store/productSessionView.js';
import { productStreamingProgress } from './productStreaming.js';
// ActivitySpinner — alpha.1 / P0 polish
//
// 流式响应中的活动指示器，跟在对话流末尾。KodaX Run 标记（RunMark）+
// 实时状态文案（"Thinking…" / "Reading file…" / "Running bash…"）+ 当前 iter / tokens +
// 已用秒数（spinner stats tail，对齐 KodaX TUI）。
//
// 数据源：
//   - pendingSendBySession[currentSessionId] → session_start 还没到的等待期也亮 spinner
//   - eventsBySession[currentSessionId] 末尾 lifecycle 事件 → streaming?
//   - 末尾 tool_call/iteration_end 等 → 当前在干什么 + iter / token 数
//
// 不 streaming 且不 pending 时 return null，所以挂在 BottomBar 里零成本。

import { useEffect, useState, type JSX as ReactJSX } from 'react';
import type {
  SessionEvent,
  SpaceRuntimeProfileProjectionT,
  SpaceRuntimeRunPhaseT,
  SpaceRuntimeToolSandboxT,
  SpaceSessionLiveProjectionT,
} from '@kodax-space/space-ipc-schema';
import { useAppStore } from '../store/appStore.js';
import { runtimeConnectionHasFreshLiveAuthority } from '../store/runtimeProjectionState.js';
import { FileNameText } from '../components/FileNameText.js';
import { useI18n } from '../i18n/I18nProvider.js';
import { useChildAgentLive } from '../store/childAgentLive.js';
import { childAgentRows } from './childAgentRows.js';
import { RunMark } from './RunMark.js';
import { CompactingMarker } from '../features/session/messages/TimelineMarker.js';
import { ChildAgentLiveRows } from './ChildAgentLiveRows.js';
import type { MessageKey } from '../i18n/messages.js';
import {
  activityStatusKind,
  activityStatusText,
  formatTokens,
  runTokenTotals,
} from './activityStatus.js';

const EMPTY_EVENTS: readonly SessionEvent[] = [];

export interface ActivitySnapshot {
  readonly streaming: boolean;
  readonly status: string;
  readonly contextCapacity?: { readonly required: number; readonly available: number };
  /** Nested root compaction lifecycle, independent from the translated status label. */
  readonly compacting?: boolean;
  /** Only a queued Run exists: the previous Run's transcript tail is settled, not live. */
  readonly queuedOnly?: true;
  readonly iter?: { current: number; max: number };
  readonly tokens?: number;
  /** session_start 的时间戳（spinner 计算 elapsed s 用）；pending 时退回 null。 */
  readonly startedAt: number | null;
  /** 当前 tool 正在操作的 path（write/edit/read 等 toolInput 含 path/file_path）— 渲染时显示 basename。*/
  readonly toolPath?: string;
  /** Thinking…/Writing… 状态时的累积估算 token 数 (倒扫到上个非 thinking_delta 边界)。 */
  readonly thinkingTokens?: number;
  /** Running tool… 状态时当前 toolId 累积 tool_input_delta partialJson 的估算 token 数。 */
  readonly toolInputTokens?: number;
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

export function snapshotFromEvents(
  events: readonly SessionEvent[],
  pending: boolean,
  managedPhase: string | undefined,
): ActivitySnapshot {
  // Child contexts share the session event stream but not the root context
  // gauge/activity lifecycle. Letting a short reviewer iteration or compact
  // overwrite this snapshot recreates the exact stale/oscillating UI that the
  // context identity fields are intended to prevent.
  const visibleEvents = events.filter(
    (event) => !('contextKind' in event && event.contextKind === 'child'),
  );
  if (visibleEvents.length === 0) {
    // pending 但还没事件 → 显示 "Sending…" 占位，让 spinner 在 invoke 瞬间就亮
    return pending
      ? { streaming: true, status: 'Sending…', startedAt: Date.now() }
      : { streaming: false, status: '', startedAt: null };
  }

  // 倒序扫到最近的 lifecycle 事件，确定 streaming
  let streaming = false;
  let compacting = false;
  let completedCompactions = 0;
  let startedAt: number | null = null;
  // session_start 不带时间戳；用 events 数组在 store 里追加顺序近似——精确不可用时用
  // Date.now() 作为下限（只影响 elapsed s 显示，业务无依赖）。
  for (let i = visibleEvents.length - 1; i >= 0; i--) {
    const ev = visibleEvents[i];
    if (ev.kind === 'compact_end') {
      completedCompactions += 1;
      continue;
    }
    if (ev.kind === 'compact_start') {
      if (completedCompactions > 0) {
        completedCompactions -= 1;
        continue;
      }
      streaming = true;
      compacting = true;
      break;
    }
    if (ev.kind === 'session_complete' || ev.kind === 'session_error') {
      streaming = false;
      break;
    }
    if (
      ev.kind === 'session_start' ||
      ev.kind === 'queued_user_prompt_started' ||
      ev.kind === 'mid_turn_user_prompt'
    ) {
      streaming = true;
      break;
    }
  }
  if (!streaming) {
    // session_start 没在末尾找到 → 如果还在 pending（新 send 还没回事件）也保持亮
    if (pending) return { streaming: true, status: 'Sending…', startedAt: Date.now() };
    return { streaming: false, status: '', startedAt: null };
  }
  // streaming 中：取最新 session_start 索引近似 startedAt。store 不存时间戳，
  // 这里只做"第一次见到 session_start 时记一次"——用模块级 WeakMap 缓存（session 切换重置）。
  // 简化：用 events.length 比较，第一次为新流时 reset
  startedAt = resolveStartedAtMemo(visibleEvents);

  // 从倒序的"内容"事件推断当前在干什么 + 取最新 iter / tokens
  let status = compacting ? 'Compacting context…' : 'Thinking…';
  let iter: { current: number; max: number } | undefined;
  let tokens: number | undefined;
  let activeToolId: string | undefined;

  for (let i = visibleEvents.length - 1; i >= 0; i--) {
    const ev = visibleEvents[i];
    // 状态文案 — 只用最新一条匹配的（外层 break 前先抓 iter/tokens）
    if (!compacting && status === 'Thinking…') {
      if (
        ev.kind === 'tool_start' ||
        ev.kind === 'tool_input_delta' ||
        ev.kind === 'tool_progress'
      ) {
        const name = (ev as { toolName?: string }).toolName ?? 'tool';
        status = `Running ${name}…`;
        activeToolId = (ev as { toolId?: string }).toolId;
      } else if (ev.kind === 'tool_result') {
        status = 'Processing result…';
      } else if (ev.kind === 'thinking_delta' || ev.kind === 'thinking_end') {
        status = 'Thinking…';
      } else if (ev.kind === 'text_delta') {
        status = 'Writing…';
      } else if (ev.kind === 'mid_turn_user_prompt' || ev.kind === 'queued_user_prompt_started') {
        break;
      }
    }
    if (!iter && ev.kind === 'iteration_end') {
      iter = { current: ev.iter, max: ev.maxIter };
      tokens = ev.tokenCount;
    } else if (!iter && ev.kind === 'iteration_start') {
      iter = { current: ev.iter, max: ev.maxIter };
    }
    if (iter && status !== 'Thinking…') break; // 都抓到就提前出
  }

  // 找当前 activeTool 的 path：tool_input_delta 是 partial JSON，没法可靠抽 path；
  // 倒扫匹配 toolId 的 tool_start (input 已包含 path/file_path)。
  let toolPath: string | undefined;
  if (activeToolId) {
    for (let i = visibleEvents.length - 1; i >= 0; i--) {
      const ev = visibleEvents[i];
      if (ev.kind === 'tool_start' && (ev as { toolId?: string }).toolId === activeToolId) {
        const input = (ev as { input?: Record<string, unknown> }).input;
        const raw = input?.path ?? input?.file_path;
        if (typeof raw === 'string' && raw.length > 0 && raw.length < 256) toolPath = raw;
        break;
      }
    }
  }

  // 估算 token 实时计数。SDK 只在 iteration_end 给权威 tokenCount;两次 iteration 之间
  // 这里从 streaming delta 文本估算 token(同 bubbles.approxTokens 启发式:ASCII 4 chars≈
  // 1 token,CJK/emoji≈1 token/char),让用户看到 LLM 实际在产出多少(而不只是"...转圈")。
  // 之前显示的是原始字符数(chars),对中文会 4× 低估 token —— 改估算 token 单位一致。
  //   - thinking: 累计最近一段连续的 thinking_delta (从最后一个非 thinking 事件起)
  //   - tool_input: 累计当前 activeToolId 的所有 tool_input_delta partialJson
  // 都从尾巴扫,边界是: session_start / iteration_end / tool_result / text_delta 等"打断"事件。
  let thinkingTokens: number | undefined;
  if (status === 'Thinking…' || status === 'Writing…') {
    const acc = { ascii: 0, nonAscii: 0 };
    for (let i = visibleEvents.length - 1; i >= 0; i--) {
      const ev = visibleEvents[i];
      if (ev.kind === 'thinking_delta') {
        tallyChars(ev.text, acc);
      } else if (ev.kind === 'thinking_end') {
        // thinking_end 携带完整 thinking text;比逐条 delta 更权威。但若当前 turn 里有多个
        // thinking block (extended thinking with interleaved tool calls),一个老 thinking_end
        // 会先碰到。**仅在尚未累积任何 delta 时**才信它 — 否则当前 block 的 delta 已经在跑,
        // 老 end 不该覆盖 (审查 M3)。
        if (acc.ascii === 0 && acc.nonAscii === 0) tallyChars(ev.thinking, acc);
        break;
      } else if (
        ev.kind === 'text_delta' ||
        ev.kind === 'tool_start' ||
        ev.kind === 'tool_result' ||
        ev.kind === 'iteration_end' ||
        ev.kind === 'session_start' ||
        ev.kind === 'mid_turn_user_prompt' ||
        ev.kind === 'queued_user_prompt_started' ||
        ev.kind === 'session_complete'
      ) {
        break;
      }
    }
    if (acc.ascii + acc.nonAscii > 0) thinkingTokens = estTokens(acc.ascii, acc.nonAscii);
  }

  let toolInputTokens: number | undefined;
  if (activeToolId) {
    const acc = { ascii: 0, nonAscii: 0 };
    for (let i = visibleEvents.length - 1; i >= 0; i--) {
      const ev = visibleEvents[i];
      if (ev.kind === 'tool_input_delta' && (ev as { toolId?: string }).toolId === activeToolId) {
        tallyChars(ev.partialJson, acc);
      } else if (ev.kind === 'tool_start' && (ev as { toolId?: string }).toolId === activeToolId) {
        break;
      } else if (ev.kind === 'tool_result' || ev.kind === 'iteration_end') {
        break;
      }
    }
    if (acc.ascii + acc.nonAscii > 0) toolInputTokens = estTokens(acc.ascii, acc.nonAscii);
  }

  // The managed phase describes in-run result review, including older saved activities.
  if (managedPhase === 'verifying' && !compacting) {
    status = 'Verifying…';
    toolPath = undefined;
    thinkingTokens = undefined;
    toolInputTokens = undefined;
  }

  return {
    streaming: true,
    status,
    ...(compacting ? { compacting: true } : {}),
    iter,
    tokens,
    startedAt,
    toolPath,
    thinkingTokens,
    toolInputTokens,
  };
}

export function snapshotFromRuntimeProjection(
  projection: SpaceSessionLiveProjectionT | undefined,
): ActivitySnapshot | undefined {
  if (!projection) return undefined;
  return snapshotFromRuntimeRunState(projection.activeRun, projection.queuedRuns, projection);
}

type RuntimeProfileSession = SpaceRuntimeProfileProjectionT['sessions'][number];
type RuntimeActivityOrigin = NonNullable<
  Extract<SessionEvent, { readonly kind: 'session_start' }>['runtimeEvent']
>;

/**
 * Find the newest Runtime event inside the currently open root activity span. A bridge event can
 * arrive before the independently observed session.live/profile snapshots. Its Runtime sequence
 * is therefore the only safe way to distinguish a genuinely newer active Run from stale restored
 * lifecycle rows. Content alone is never treated as activity authority.
 */
function latestRuntimeActivityOrigin(
  events: readonly SessionEvent[],
): RuntimeActivityOrigin | undefined {
  let boundary = -1;
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]!;
    if ('contextKind' in event && event.contextKind === 'child') continue;
    if (event.kind === 'session_complete' || event.kind === 'session_error') return undefined;
    if (
      event.kind === 'session_start' ||
      event.kind === 'queued_user_prompt_started' ||
      event.kind === 'mid_turn_user_prompt'
    ) {
      boundary = index;
      break;
    }
  }
  if (boundary < 0) return undefined;
  for (let index = events.length - 1; index >= boundary; index -= 1) {
    const event = events[index]!;
    if ('contextKind' in event && event.contextKind === 'child') continue;
    if ('runtimeEvent' in event && event.runtimeEvent !== undefined) {
      return event.runtimeEvent;
    }
  }
  return undefined;
}

function runtimeActivityOriginBelongsToCurrentRuntime(
  origin: RuntimeActivityOrigin | undefined,
  projectionCursor: SpaceSessionLiveProjectionT['cursor'] | undefined,
  profileCursor: SpaceRuntimeProfileProjectionT['cursor'] | undefined,
): boolean {
  if (origin === undefined) return false;
  const currentRuntimeId =
    profileCursor?.runtimeId ?? projectionCursor?.runtimeId ?? origin.runtimeId;
  return origin.runtimeId === currentRuntimeId;
}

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
  const status = stopping
    ? 'Stopping…'
    : run.phase === 'waiting_permission'
      ? 'Waiting for permission…'
      : run.phase === 'waiting_user_input'
        ? 'Waiting for input…'
        : run.phase === 'waiting_agent'
          ? run.activeSubtaskCount !== undefined
            ? `Waiting for ${run.activeSubtaskCount} agent${run.activeSubtaskCount === 1 ? '' : 's'}…`
            : 'Waiting for agents…'
          : run.phase === 'recovering'
            ? contextCapacity
              ? 'Waiting for context capacity…'
              : run.contextRecovery
                ? 'Recovering saved progress…'
                : 'Recovering…'
            : run.phase === 'unknown'
              ? run.lifecycleError?.code === 'actor_settlement_not_persisted'
                ? 'Stopping and repairing run state…'
                : run.stop?.state === 'unknown'
                  ? 'Stop status unknown…'
                  : 'Run status unknown…'
              : run.stage === 'finalizing'
                ? 'Finalizing…'
                : run.stage === 'verifying'
                  ? 'Verifying…'
                  : run.requirements?.hostTools === 'waiting_host'
                    ? 'Waiting for Space…'
                    : activeTodo?.activeForm
                      ? `${activeTodo.activeForm}…`
                      : activeTool
                        ? `Running ${activeTool.name}…`
                        : detail?.assistantDraft
                          ? 'Writing…'
                          : detail?.thinkingDraft
                            ? 'Thinking…'
                            : detail?.managedTask?.phase === 'verifying'
                              ? 'Verifying…'
                              : 'Working…';
  return {
    streaming: true,
    status,
    ...(contextCapacity ? { contextCapacity } : {}),
    startedAt: run.startedAt ?? run.queuedAt ?? Date.now(),
    ...(detail?.iteration?.runId === run.runId
      ? { iter: { current: detail.iteration.current, max: detail.iteration.max } }
      : {}),
    ...(activeTool?.sandbox ? { sandbox: presentRuntimeSandbox(activeTool.sandbox) } : {}),
  };
}

function currentRuntimeTerminalRunIds(
  projection: SpaceSessionLiveProjectionT | undefined,
  events: readonly SessionEvent[],
  profileSession: RuntimeProfileSession | undefined,
  profileCursor: SpaceRuntimeProfileProjectionT['cursor'] | undefined,
): ReadonlySet<string> {
  const terminalRunIds = new Set<string>();
  if (projection?.lastTerminalRun) terminalRunIds.add(projection.lastTerminalRun.runId);
  if (profileSession?.lastTerminalRun) terminalRunIds.add(profileSession.lastTerminalRun.runId);
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]!;
    if (
      (event.kind === 'session_complete' || event.kind === 'session_error') &&
      'runtimeEvent' in event &&
      event.runtimeEvent !== undefined &&
      runtimeActivityOriginBelongsToCurrentRuntime(
        event.runtimeEvent,
        projection?.cursor,
        profileCursor,
      )
    ) {
      // Run IDs are terminal identities. Keep every observed terminal fence: a later terminal for
      // another Run must not revive stale profile/live activity for an earlier completed Run.
      terminalRunIds.add(event.runtimeEvent.runId);
    }
  }
  return terminalRunIds;
}

/** Exact active Run shared by spinner, Stop identity and composer queue semantics. */
export function selectEffectiveRuntimeActiveRun(
  projection: SpaceSessionLiveProjectionT | undefined,
  events: readonly SessionEvent[],
  profileSession: RuntimeProfileSession | undefined,
  runtimeConnectionAuthoritative: boolean,
  profileCursor?: SpaceRuntimeProfileProjectionT['cursor'],
): RuntimeProfileSession['activeRun'] {
  if (!runtimeConnectionAuthoritative) return undefined;
  const terminalRunIds = currentRuntimeTerminalRunIds(
    projection,
    events,
    profileSession,
    profileCursor,
  );
  const liveRun = projection?.activeRun;
  const profileRun = profileSession?.activeRun;
  if (liveRun !== undefined && !terminalRunIds.has(liveRun.runId)) {
    if (
      profileRun?.runId === liveRun.runId &&
      (liveRun.phase === 'unknown' || profileRun.phase === 'unknown')
    ) {
      // These snapshots can arrive out of order. Stage timestamps belong to the
      // same Run; profile and session cursor sequences need not be comparable.
      if (
        liveRun.stageChangedAt !== undefined &&
        profileRun.stageChangedAt !== undefined &&
        liveRun.stageChangedAt !== profileRun.stageChangedAt
      )
        return liveRun.stageChangedAt > profileRun.stageChangedAt ? liveRun : profileRun;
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
  events: readonly SessionEvent[],
  profileSession: RuntimeProfileSession | undefined,
  profileCursor: SpaceRuntimeProfileProjectionT['cursor'] | undefined,
  scope: RuntimeActivityScope | undefined,
): {
  readonly projection: SpaceSessionLiveProjectionT | undefined;
  readonly events: readonly SessionEvent[];
  readonly profileSession: RuntimeProfileSession | undefined;
  readonly profileCursor: SpaceRuntimeProfileProjectionT['cursor'] | undefined;
} {
  if (scope === undefined) return { projection, events, profileSession, profileCursor };
  const runtimeId = scope.currentRuntimeId;
  return {
    projection:
      runtimeId !== undefined && projection?.cursor.runtimeId === runtimeId
        ? projection
        : undefined,
    events: events.filter((event) => {
      const origin = 'runtimeEvent' in event ? event.runtimeEvent : undefined;
      return origin === undefined || (runtimeId !== undefined && origin.runtimeId === runtimeId);
    }),
    profileSession:
      runtimeId !== undefined && profileCursor?.runtimeId === runtimeId
        ? profileSession
        : undefined,
    profileCursor:
      runtimeId !== undefined && profileCursor?.runtimeId === runtimeId ? profileCursor : undefined,
  };
}

/** Keep a stale Runtime Run identity only as a safe exact Stop target; never retarget by Session. */
export function selectRuntimeStopIdentity(
  projection: SpaceSessionLiveProjectionT | undefined,
  events: readonly SessionEvent[],
  profileSession: RuntimeProfileSession | undefined,
  runtimeConnectionAuthoritative: boolean,
  profileCursor?: SpaceRuntimeProfileProjectionT['cursor'],
  scope?: RuntimeActivityScope,
): RuntimeStopIdentity {
  const scoped = scopeRuntimeActivitySources(
    projection,
    events,
    profileSession,
    profileCursor,
    scope,
  );
  const activeRun = selectEffectiveRuntimeActiveRun(
    scoped.projection,
    scoped.events,
    scoped.profileSession,
    runtimeConnectionAuthoritative,
    scoped.profileCursor,
  );
  if (activeRun !== undefined) {
    return { requiresExactRunId: true, runId: activeRun.runId };
  }
  const eventOrigin = latestRuntimeActivityOrigin(scoped.events);
  const runId =
    eventOrigin?.runId ??
    scoped.projection?.activeRun?.runId ??
    scoped.profileSession?.activeRun?.runId;
  return runId === undefined ? { requiresExactRunId: false } : { requiresExactRunId: true, runId };
}

export function selectActivityGeneration(
  events: readonly SessionEvent[],
  runtimeRunId: string | undefined,
): string | undefined {
  if (runtimeRunId !== undefined) return `runtime:${runtimeRunId}`;
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]!;
    if ('contextKind' in event && event.contextKind === 'child') continue;
    if (
      event.kind !== 'session_start' &&
      event.kind !== 'queued_user_prompt_started' &&
      event.kind !== 'mid_turn_user_prompt'
    )
      continue;
    if ('turnId' in event && typeof event.turnId === 'string') return `turn:${event.turnId}`;
    if ('queueId' in event && typeof event.queueId === 'string') return `queue:${event.queueId}`;
    return `event:${index}:${event.kind}`;
  }
  return undefined;
}

export function selectActivitySnapshot(
  projection: SpaceSessionLiveProjectionT | undefined,
  events: readonly SessionEvent[],
  pending: boolean,
  managedPhase: string | undefined,
  profileSession?: RuntimeProfileSession,
  runtimeConnectionAuthoritative = true,
  profileCursor?: SpaceRuntimeProfileProjectionT['cursor'],
  scope?: RuntimeActivityScope,
): ActivitySnapshot {
  const scoped = scopeRuntimeActivitySources(
    projection,
    events,
    profileSession,
    profileCursor,
    scope,
  );
  projection = scoped.projection;
  events = scoped.events;
  profileSession = scoped.profileSession;
  profileCursor = scoped.profileCursor;
  // Runtime bridge events are appended in the daemon's monotonic per-Runtime sequence, and root
  // admission cannot start a successor Run before its predecessor has terminalized. The event-only
  // lifecycle below relies on that contract: a terminal for an older root Run cannot legally arrive
  // after a newer root Run's start. Cross-IPC live/profile snapshots do not share that ordering and
  // are therefore arbitrated by explicit Run identity below instead of cursor recency.
  const eventSnapshot = snapshotFromEvents(events, pending, managedPhase);
  const activeEventOrigin = eventSnapshot.streaming
    ? latestRuntimeActivityOrigin(events)
    : undefined;
  const projectionCursor = projection?.cursor;
  const terminalRunIds = currentRuntimeTerminalRunIds(
    projection,
    events,
    profileSession,
    profileCursor,
  );
  const effectiveActiveRun = selectEffectiveRuntimeActiveRun(
    projection,
    events,
    profileSession,
    runtimeConnectionAuthoritative,
    profileCursor,
  );
  const runtimeSnapshot =
    runtimeConnectionAuthoritative && projection !== undefined
      ? snapshotFromRuntimeRunState(
          projection.activeRun?.runId === effectiveActiveRun?.runId
            ? effectiveActiveRun
            : undefined,
          projection.queuedRuns.filter((run) => !terminalRunIds.has(run.runId)),
          projection,
        )
      : undefined;
  const profileSnapshot =
    runtimeConnectionAuthoritative && profileSession !== undefined
      ? snapshotFromRuntimeRunState(
          profileSession.activeRun?.runId === effectiveActiveRun?.runId
            ? effectiveActiveRun
            : undefined,
          profileSession.queuedRuns.filter((run) => !terminalRunIds.has(run.runId)),
        )
      : undefined;
  const activeCurrentRuntimeEvent =
    runtimeConnectionAuthoritative &&
    activeEventOrigin !== undefined &&
    runtimeActivityOriginBelongsToCurrentRuntime(
      activeEventOrigin,
      projectionCursor,
      profileCursor,
    ) &&
    !terminalRunIds.has(activeEventOrigin.runId);
  const iteration = effectiveActiveRun
    ? iterationForActiveRun(effectiveActiveRun.runId, projection, events, profileCursor)
    : undefined;
  // Compaction is a nested Runtime activity and is not represented by activeRun requirements.
  // Prefer its explicit lifecycle while active; otherwise the daemon live projection remains the
  // authority for ordinary queued/running/waiting states.
  if (eventSnapshot.streaming && eventSnapshot.compacting) {
    return { ...eventSnapshot, ...(iteration ? { iter: iteration } : {}) };
  }
  // session.live, runtime.status and bridge events are independently delivered. Positive activity
  // from any current-Runtime plane remains authoritative until that exact Run has an explicit
  // terminal fact. An idle snapshot is only absence; letting its unrelated/global cursor clear a
  // positive source caused spinner/Stop to flicker whenever the three streams alternated.
  if (runtimeSnapshot?.streaming)
    return { ...runtimeSnapshot, ...(iteration ? { iter: iteration } : {}) };
  if (profileSnapshot?.streaming)
    return { ...profileSnapshot, ...(iteration ? { iter: iteration } : {}) };
  if (activeCurrentRuntimeEvent) return eventSnapshot;
  // A local send begins before Runtime admission can update the last projection.
  // Preserve that short pending state even when the previous authoritative snapshot was idle.
  if (pending) return eventSnapshot;
  if (runtimeSnapshot) return runtimeSnapshot;
  if (profileSnapshot) return profileSnapshot;
  // Legacy/embedded sessions have no Runtime origin. Preserve their event-driven lifecycle only
  // when no authoritative Runtime observation exists.
  if (projection === undefined && profileSession === undefined) return eventSnapshot;
  return { streaming: false, status: '', startedAt: null };
}

function iterationForActiveRun(
  runId: string,
  projection: SpaceSessionLiveProjectionT | undefined,
  events: readonly SessionEvent[],
  profileCursor: SpaceRuntimeProfileProjectionT['cursor'] | undefined,
): ActivitySnapshot['iter'] {
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index]!;
    if (
      event.kind === 'session_start' ||
      event.kind === 'session_complete' ||
      event.kind === 'session_error'
    )
      break;
    if (event.kind !== 'iteration_start' && event.kind !== 'iteration_end') continue;
    if (event.contextKind === 'child' || event.runtimeEvent?.runId !== runId) continue;
    if (
      projection?.cursor.journalEpoch &&
      event.runtimeEvent.journalEpoch !== projection.cursor.journalEpoch
    )
      continue;
    if (
      !runtimeActivityOriginBelongsToCurrentRuntime(
        event.runtimeEvent,
        projection?.cursor,
        profileCursor,
      )
    )
      continue;
    // A newer snapshot without iteration is a reset, not missing telemetry.
    if (projection && event.runtimeEvent.seq <= projection.cursor.seq) break;
    return { current: event.iter, max: event.maxIter };
  }
  return projection?.iteration?.runId === runId
    ? { current: projection.iteration.current, max: projection.iteration.max }
    : undefined;
}

/** Tally a string's ASCII vs non-ASCII chars into an accumulator (for token estimation). */
function tallyChars(text: string, acc: { ascii: number; nonAscii: number }): void {
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) < 128) acc.ascii++;
    else acc.nonAscii++;
  }
}

/** Estimate tokens from tallied chars — ASCII 4≈1 token, CJK/emoji≈1 token/char
 *  (same heuristic as bubbles.approxTokens; ±20% is fine for a live spinner). */
function estTokens(ascii: number, nonAscii: number): number {
  return Math.max(1, Math.round(ascii / 4 + nonAscii));
}

// elapsed 秒数 → 人类可读：< 60s 显示 "Ns"；>= 60s 显示 "Mm SSs"（对齐 KodaX TUI）。
function formatElapsed(sec: number): string {
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m${s.toString().padStart(2, '0')}s`;
}

// 每个 session 第一次进入 streaming 时记 startedAt；session_complete/error 时清。
// 用 WeakMap key 不行（events 数组每次新引用），用 events.length=1 的"首次见到 session_start"
// 做指纹粗略 memo 一下；不准也没关系，仅 spinner elapsed 展示用。
const startedAtCache = new Map<number, number>(); // key: events ref-identity proxy (first ev sessionId hash?)
function resolveStartedAtMemo(events: readonly SessionEvent[]): number {
  // 找最近一段 streaming 的 session_start 索引；该索引同 events.length 一起作为 key
  let lastStartIdx = -1;
  for (let i = events.length - 1; i >= 0; i--) {
    const k = events[i].kind;
    if (k === 'session_complete' || k === 'session_error') break;
    if (
      k === 'session_start' ||
      k === 'queued_user_prompt_started' ||
      k === 'mid_turn_user_prompt'
    ) {
      lastStartIdx = i;
      break;
    }
  }
  if (lastStartIdx < 0) return Date.now();
  // key = lastStartIdx + length 后缀简化指纹（不同 streaming run 必不同 key 段）
  const key = lastStartIdx * 1_000_003 + events.length;
  const cached = startedAtCache.get(key);
  if (cached !== undefined) return cached;
  const now = Date.now();
  startedAtCache.set(key, now);
  // 限制 cache 大小防内存涨
  if (startedAtCache.size > 64) {
    const firstKey = startedAtCache.keys().next().value;
    if (firstKey !== undefined) startedAtCache.delete(firstKey);
  }
  return now;
}

const SANDBOX_LABEL_KEYS: Readonly<Record<string, MessageKey>> = {
  Sandboxed: 'activity.sandboxed',
  'Sandbox degraded': 'activity.sandboxDegraded',
  'Sandbox fallback': 'activity.sandboxFallback',
  'No sandbox': 'activity.noSandbox',
};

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
  const events = useAppStore((s) =>
    currentSessionId ? (s.eventsBySession[currentSessionId] ?? EMPTY_EVENTS) : EMPTY_EVENTS,
  );
  const pending = useAppStore((s) =>
    currentSessionId ? Boolean(s.pendingSendBySession[currentSessionId]) : false,
  );
  const pendingStartedAt = useAppStore((s) =>
    currentSessionId
      ? s.pendingSendRuntimeBaselineBySession[currentSessionId]?.startedAt
      : undefined,
  );
  const managedPhase = useAppStore((s) =>
    currentSessionId ? s.managedTaskStatusBySession[currentSessionId]?.phase : undefined,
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
  const baseSnapshot = selectActivitySnapshot(
    runtimeLive,
    events,
    pending,
    managedPhase,
    runtimeProfileSession,
    runtimeConnectionAuthoritative,
    runtimeProfileCursor,
    { currentRuntimeId },
  );
  const activeRun = runtimeLive?.activeRun ?? runtimeProfileSession?.activeRun;
  const productProgress =
    runtimeConnectionAuthoritative &&
    product?.runtimeId === currentRuntimeId &&
    activeRun?.phase === 'running'
      ? productStreamingProgress(product?.activity, activeRun.runId)
      : undefined;
  // The active todo's wording outranks the streaming verb; the estimate still applies.
  const baseKind = activityStatusKind(baseSnapshot.status);
  const snap = {
    ...baseSnapshot,
    thinkingTokens: undefined,
    toolInputTokens: undefined,
    ...productProgress,
    ...(baseKind === 'task' ? { status: baseSnapshot.status } : {}),
  };
  // Elapsed display still ticks once per second; the Run mark animates outside React.
  const [, forceTick] = useState(0);

  useEffect(() => {
    if (!snap.streaming) return undefined;
    const elapsedId = setInterval(() => forceTick((n) => (n + 1) % 1000), 1_000);
    return () => clearInterval(elapsedId);
  }, [snap.streaming]);

  if (!snap.streaming) return null;

  // Pending snapshots are recomputed on every timer tick. Measure from the send action so the
  // elapsed label survives rerenders and Session switches, and a retry starts its own clock.
  const startedAt =
    snap.status === 'Sending…' ? (pendingStartedAt ?? snap.startedAt) : snap.startedAt;
  const elapsedSec =
    startedAt !== null ? Math.max(0, Math.round((Date.now() - startedAt) / 1000)) : 0;
  const elapsedStr = elapsedSec > 0 ? formatElapsed(elapsedSec) : '';

  const iterStr = snap.iter
    ? `${t('agent.iteration')} ${snap.iter.current}${snap.iter.max > 0 ? '/' + snap.iter.max : ''}`
    : '';

  // Runtime Runs: ↑ input (cache included) and ↓ output summed over the Run's root steps, with the
  // streaming block's estimate added to ↓ ("~"). Legacy streams keep the latest context count.
  const totals = activeRun ? runTokenTotals(events, activeRun.runId) : undefined;
  const liveEstimate = snap.thinkingTokens ?? snap.toolInputTokens;
  let tokenStr = '';
  if (totals || (activeRun && liveEstimate !== undefined)) {
    const down = (totals?.down ?? 0) + (liveEstimate ?? 0);
    tokenStr = [
      totals ? `↑${formatTokens(totals.up)}` : '',
      `↓${liveEstimate !== undefined ? '~' : ''}${formatTokens(down)}`,
    ]
      .filter(Boolean)
      .join(' ');
  } else if (snap.tokens !== undefined) {
    tokenStr = `${formatTokens(snap.tokens)} tokens`;
    if (elapsedSec >= 2) {
      const rate = Math.round(snap.tokens / elapsedSec);
      if (rate > 0) tokenStr += ` (${formatTokens(rate)}/s)`;
    }
  }

  // Pending includes local history reads and initialization before the model is contacted.
  const sendingTooLong = snap.status === 'Sending…' && elapsedSec >= 2;
  const statusBase = snap.contextCapacity
    ? t('activity.contextCapacity', {
        required: formatTokens(snap.contextCapacity.required),
        available: formatTokens(snap.contextCapacity.available),
      })
    : activityStatusText(snap.status, sendingTooLong, t);
  const statusKind = activityStatusKind(snap.status);
  const showStatus = !liveWorkVisible || statusKind !== 'work';

  // tool path 显示 basename — 全路径太长，basename + dim 灰显
  const toolBase = snap.toolPath ? snap.toolPath.split(/[\\/]/).filter(Boolean).pop() : null;

  // Live 估算 token：thinking 中显示 "~850 tok"；工具 input partial JSON 累积时同理。
  // `~` 标记是估算（区别于 iteration_end 的权威 tokens），单位统一为 token 而非 chars。
  let liveTokStr = '';
  if (activeRun) {
    // Already folded into the ↓ total.
  } else if (snap.thinkingTokens !== undefined) {
    liveTokStr = `~${formatTokens(snap.thinkingTokens)} tokens`;
  } else if (snap.toolInputTokens !== undefined) {
    liveTokStr = `~${formatTokens(snap.toolInputTokens)} tokens`;
  }

  const childStr =
    childAgents.length > 0 ? t('activity.childAgents', { count: String(childAgents.length) }) : '';
  if (compact) {
    return (
      <span
        className="inline-flex items-center gap-1.5 font-mono tabular-nums text-fg-muted"
        data-testid="activity-spinner-compact"
      >
        <RunMark size={14} />
        {[elapsedStr, childStr].filter(Boolean).join(' · ')}
      </span>
    );
  }
  const tail = [elapsedStr, iterStr, tokenStr, liveTokStr, childStr].filter(Boolean).join(' · ');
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
        {showStatus && toolBase && (
          <FileNameText
            name={toolBase}
            className="max-w-[280px] text-fg-muted"
            title={snap.toolPath}
          />
        )}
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
  const events = useAppStore((s) =>
    currentSessionId ? (s.eventsBySession[currentSessionId] ?? EMPTY_EVENTS) : EMPTY_EVENTS,
  );
  const pending = useAppStore((s) =>
    currentSessionId ? Boolean(s.pendingSendBySession[currentSessionId]) : false,
  );
  const managedPhase = useAppStore((s) =>
    currentSessionId ? s.managedTaskStatusBySession[currentSessionId]?.phase : undefined,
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
    events,
    runtimeProfileSession,
    runtimeProfileCursor,
    runtimeScope,
  );
  const snapshot = selectActivitySnapshot(
    scoped.projection,
    scoped.events,
    pending,
    managedPhase,
    scoped.profileSession,
    runtimeConnectionAuthoritative,
    scoped.profileCursor,
  );
  const runtimeStopIdentity = selectRuntimeStopIdentity(
    scoped.projection,
    scoped.events,
    scoped.profileSession,
    runtimeConnectionAuthoritative,
    scoped.profileCursor,
  );
  const runtimeActiveRun = selectEffectiveRuntimeActiveRun(
    scoped.projection,
    scoped.events,
    scoped.profileSession,
    runtimeConnectionAuthoritative,
    scoped.profileCursor,
  );
  const liveWork = selectLiveWork(snapshot, runtimeActiveRun);
  return {
    ...liveWork,
    iteration: snapshot.iter,
    isStreaming: snapshot.streaming,
    isCompacting: snapshot.streaming && snapshot.compacting === true,
    runtimeActiveRun,
    runtimePhase: selectRuntimeDisplayPhase(
      runtimeActiveRun,
      snapshot.streaming,
      scoped.projection,
      scoped.profileSession,
      runtimeConnectionAuthoritative,
    ),
    runtimeStopIdentity,
    activityGeneration: selectActivityGeneration(scoped.events, runtimeStopIdentity.runId),
  };
}

/** Hook 版给只关心 streaming bool（含 pendingSend）的调用方使用。 */
export function useIsStreaming(): boolean {
  return useActivityState().isStreaming;
}
