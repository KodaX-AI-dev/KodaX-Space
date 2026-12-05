import { useSyncExternalStore } from 'react';
import type {
  ChannelInput,
  SessionHistoryItem,
  SessionProductItem,
  SessionProductView,
} from '@kodax-space/space-ipc-schema';
import { registerSessionViewLifecycleReset, useAppStore } from '../store/appStore.js';
import { invokeWithTimeout } from '../lib/ipcInvokeWithTimeout.js';
import { startHistoryLoadTrace } from '../lib/historyLoadDiagnostics.js';
import {
  forgetProductHistoryCursors,
  installProductHistoryPage,
  productTranscriptSnapshot,
  replaceProductSessionView,
  resetProductSessionViews,
  type ProductHistoryPlacement,
} from '../store/productSessionView.js';
import {
  runtimeConnectionHasFreshLiveAuthority,
  runtimeProfileSessionHasActivity,
  runtimeTerminalEvidenceCandidates,
  sessionLiveProjectionHasActivity,
  type RuntimeTerminalEvidence,
} from '../store/runtimeProjectionState.js';

export interface SessionHistoryPagingState {
  readonly phase: 'idle' | 'waiting' | 'loading' | 'ready' | 'error';
  /** The loaded transcript does not reach the conversation start. */
  readonly hasMore: boolean;
  readonly conversationStatus?: 'resolved' | 'partial' | 'ambiguous';
  readonly surface?: 'code' | 'partner';
  /** Cause of the current waiting/error cycle: the shared Runtime is not ready for this
   * surface. Cleared by ready/data_changed/epoch-reset publishes and re-set by each
   * runtime_unavailable response, so it never outlives the cycle it describes. */
  readonly runtimeUnavailable?: boolean;
  readonly runtimeFailureReason?: string;
}
const IDLE_HISTORY_STATE: SessionHistoryPagingState = {
  phase: 'idle',
  hasMore: false,
};

const states = new Map<string, SessionHistoryPagingState>();
const listeners = new Map<string, Set<() => void>>();
const inFlight = new Map<
  string,
  {
    readonly token: symbol;
    readonly continuation: boolean;
    readonly promise: Promise<void>;
  }
>();
const runtimeReadyWakeups = new Map<
  string,
  { readonly token: symbol; readonly promise: Promise<void> }
>();
const retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
const retryAttempts = new Map<string, number>();
const activeTokens = new Map<string, symbol>();
const cacheOrder = new Map<string, true>();
const invalidationEpochs = new Map<string, number>();
const loadedEpochs = new Map<string, number>();
/** A page next to a loaded edge item: through its cursor, or around the item when none is left. */
interface HistoryEdgeTarget {
  readonly side: 'older' | 'newer';
  readonly edgeId: string;
  readonly cursor?: string;
}
/** Saved pages no longer read even by item id: the next newest page replaces them. */
const rebuildOnNewest = new Set<string>();
type TerminalHistoryWorkflowStatus = 'pending' | 'in-flight' | 'completed';
interface TerminalHistoryWorkflowGroup {
  readonly runtimeId: string;
  readonly nextGeneration: number;
  readonly runs: readonly {
    readonly runId: string;
    readonly generation: number;
    readonly status: TerminalHistoryWorkflowStatus;
  }[];
}
const terminalHistoryEvidenceBySession = new Map<string, TerminalHistoryWorkflowGroup>();
const MAX_TERMINAL_HISTORY_RUN_IDS = 16;
const MAX_RUNTIME_RETRY_ATTEMPTS = 30;
const MAX_CACHED_SESSION_HISTORIES = 32;
let historyRequestOrdinal = 0;

function updateTerminalHistoryWorkflow(
  sessionId: string,
  runId: string,
  status: TerminalHistoryWorkflowStatus,
): void {
  const group = terminalHistoryEvidenceBySession.get(sessionId);
  if (group === undefined) return;
  terminalHistoryEvidenceBySession.set(sessionId, {
    ...group,
    runs: group.runs.map((run) => (run.runId === runId ? { ...run, status } : run)),
  });
}

function updateAllTerminalHistoryWorkflows(
  sessionId: string,
  from: TerminalHistoryWorkflowStatus,
  to: TerminalHistoryWorkflowStatus,
): void {
  const group = terminalHistoryEvidenceBySession.get(sessionId);
  if (group === undefined) return;
  terminalHistoryEvidenceBySession.set(sessionId, {
    ...group,
    runs: group.runs.map((run) => (run.status === from ? { ...run, status: to } : run)),
  });
}

function terminalHistoryWorkflowPending(sessionId: string): boolean {
  return (
    terminalHistoryEvidenceBySession
      .get(sessionId)
      ?.runs.some((run) => run.status !== 'completed') === true
  );
}

/** The newest-page read starting now settles every terminal Run already pending. */
function markTerminalHistoryReadsInFlight(sessionId: string): void {
  const group = terminalHistoryEvidenceBySession.get(sessionId);
  if (group === undefined) return;
  terminalHistoryEvidenceBySession.set(sessionId, {
    ...group,
    runs: group.runs.map((run) =>
      run.status === 'completed' ? run : { ...run, status: 'in-flight' as const },
    ),
  });
}

function nextHistoryRequestId(): string {
  historyRequestOrdinal += 1;
  return `history-${historyRequestOrdinal}`;
}

function clearRetry(sessionId: string): void {
  const timer = retryTimers.get(sessionId);
  if (timer !== undefined) clearTimeout(timer);
  retryTimers.delete(sessionId);
  retryAttempts.delete(sessionId);
}

function touchCache(sessionId: string): void {
  cacheOrder.delete(sessionId);
  cacheOrder.set(sessionId, true);
  while (cacheOrder.size > MAX_CACHED_SESSION_HISTORIES) {
    const cachedSessionIds = Array.from(cacheOrder.keys());
    const inactiveCandidates = cachedSessionIds.filter(
      (cachedSessionId) => !activeTokens.has(cachedSessionId),
    );
    const candidate =
      inactiveCandidates.find(
        (cachedSessionId) => !sessionHasKnownRuntimeActivity(cachedSessionId),
      ) ??
      inactiveCandidates[0] ??
      cachedSessionIds.find((cachedSessionId) => cachedSessionId !== sessionId);
    if (candidate === undefined) break;
    // Runtime activity makes a canonical history window the last eviction choice, not an
    // unbounded exemption. The independent live projection remains available and selection will
    // reload the evicted history. The final fallback also invalidates a pathological surplus of
    // simultaneous paging activations so their late replies cannot repopulate the cache.
    activeTokens.delete(candidate);
    cacheOrder.delete(candidate);
    clearRetry(candidate);
    states.delete(candidate);
    invalidationEpochs.delete(candidate);
    rebuildOnNewest.delete(candidate);
    loadedEpochs.delete(candidate);
    terminalHistoryEvidenceBySession.delete(candidate);
    listeners.delete(candidate);
    inFlight.delete(candidate);
    resetProductSessionViews(candidate);
  }
}

function sessionHasKnownRuntimeActivity(sessionId: string): boolean {
  const state = useAppStore.getState();
  if (sessionLiveProjectionHasActivity(state.liveProjectionBySession[sessionId])) return true;
  if (!runtimeConnectionHasFreshLiveAuthority(state.runtimeConnection)) return false;
  const profile = state.runtimeProfile;
  if (profile === null || profile.connection.runtimeId !== state.runtimeConnection.runtimeId) {
    return false;
  }
  return runtimeProfileSessionHasActivity(
    profile.sessions.find((session) => session.sessionId === sessionId),
  );
}

function publish(sessionId: string, state: SessionHistoryPagingState): void {
  states.set(sessionId, state);
  for (const listener of listeners.get(sessionId) ?? []) listener();
}

function subscribe(sessionId: string, listener: () => void): () => void {
  let bucket = listeners.get(sessionId);
  if (!bucket) {
    bucket = new Set();
    listeners.set(sessionId, bucket);
  }
  bucket.add(listener);
  return () => {
    bucket!.delete(listener);
    if (bucket!.size === 0) listeners.delete(sessionId);
  };
}

export function sessionHistoryPagingSnapshot(sessionId: string): SessionHistoryPagingState {
  return states.get(sessionId) ?? IDLE_HISTORY_STATE;
}

/**
 * Runtime observation is substantially more expensive than the bounded canonical history read
 * and shares the same daemon transport. During a Session switch, let the visible history settle
 * first so live/Actor bootstrap cannot head-of-line block the first paint. An error is terminal for
 * this activation attempt and must release the gate rather than leaving Runtime state unavailable.
 */
export function historyPhaseAllowsRuntimeObservation(
  phase: SessionHistoryPagingState['phase'],
): boolean {
  return phase === 'ready' || phase === 'error';
}

export function sessionHistoryAllowsRuntimeObservation(sessionId: string): boolean {
  return historyPhaseAllowsRuntimeObservation(sessionHistoryPagingSnapshot(sessionId).phase);
}

/** Runtime-recovery wakes must also reach the terminal runtime-unavailable error state: the
 * visible transcript notice promises that history returns with the Runtime, and App-level
 * runtime edges are its only automatic trigger. */
function wakableFromRuntimeRecovery(state: SessionHistoryPagingState): boolean {
  return (
    state.phase === 'waiting' || (state.phase === 'error' && state.runtimeUnavailable === true)
  );
}

/** The paging cache is the sole authority for whether Shell may skip a canonical reload. */
export function hasReadySessionHistory(sessionId: string): boolean {
  const state = states.get(sessionId);
  return (
    state?.phase === 'ready' &&
    loadedEpochs.get(sessionId) === (invalidationEpochs.get(sessionId) ?? 0) &&
    state.conversationStatus !== 'partial' &&
    state.conversationStatus !== 'ambiguous'
  );
}

/**
 * These live events are emitted only after a Runtime operation can have changed canonical
 * conversation storage. They invalidate a cached page boundary; ordinary streaming fragments do
 * not. The next activation therefore re-reads the authoritative newest page without polling on
 * every token or guessing from timestamps/content.
 */
export function invalidateSessionHistoryPaging(sessionId: string): void {
  if (!states.has(sessionId) && !loadedEpochs.has(sessionId) && !inFlight.has(sessionId)) return;
  invalidationEpochs.set(sessionId, (invalidationEpochs.get(sessionId) ?? 0) + 1);
  const state = states.get(sessionId);
  if (
    activeTokens.has(sessionId) &&
    state?.phase === 'ready' &&
    (state.conversationStatus === 'partial' || state.conversationStatus === 'ambiguous')
  ) {
    // A warning already visible in the active Session must not wait for a switch-away/back cycle
    // to discover that terminal persistence repaired it. Normal resolved pages remain lazy so a
    // terminal event cannot yank an actively scrolled transcript back to its newest window.
    void requestHistory(sessionId, false, state.surface, true).catch((error: unknown) => {
      console.error('[session.history] active reconciliation failed', { sessionId, error });
    });
  }
}

/**
 * A terminal Runtime boundary means the newest canonical page may now contain rows that were not
 * durable during the preceding live read. Reconcile the newest page for the exact Runtime Run;
 * the read that satisfies evidence must start after that evidence exists. Duplicate profile/live
 * facts are idempotent and a request cannot settle evidence that arrived while it was in flight.
 * The newest page joins the loaded transcript by id, so older pages being read stay in place.
 */
export function reconcileTerminalSessionHistory(evidence: RuntimeTerminalEvidence): Promise<void> {
  const previousGroup = terminalHistoryEvidenceBySession.get(evidence.sessionId);
  const currentGroup =
    previousGroup?.runtimeId === evidence.runtimeId
      ? previousGroup
      : { runtimeId: evidence.runtimeId, nextGeneration: 1, runs: [] };
  const previousRun = currentGroup.runs.find((run) => run.runId === evidence.runId);
  if (previousRun !== undefined) {
    return inFlight.get(evidence.sessionId)?.promise ?? Promise.resolve();
  }
  terminalHistoryEvidenceBySession.set(evidence.sessionId, {
    ...currentGroup,
    nextGeneration: currentGroup.nextGeneration + 1,
    runs: [
      ...currentGroup.runs,
      {
        runId: evidence.runId,
        generation: currentGroup.nextGeneration,
        status: 'pending' as const,
      },
    ].slice(-MAX_TERMINAL_HISTORY_RUN_IDS),
  });

  const state = sessionHistoryPagingSnapshot(evidence.sessionId);
  if (
    !states.has(evidence.sessionId) &&
    !loadedEpochs.has(evidence.sessionId) &&
    !inFlight.has(evidence.sessionId)
  ) {
    return Promise.resolve();
  }

  invalidateSessionHistoryPaging(evidence.sessionId);
  if (!activeTokens.has(evidence.sessionId)) return Promise.resolve();
  updateTerminalHistoryWorkflow(evidence.sessionId, evidence.runId, 'in-flight');
  return requestHistory(evidence.sessionId, false, state.surface, state.phase === 'ready');
}

/**
 * Transcript windowing can replace several estimated row heights with real ones after the first
 * restored paint. Recheck the canonical anchor sparsely for a bounded half-second window: this covers the
 * delayed materialization without forcing layout on every animation frame.
 */
export const PREPEND_ANCHOR_CORRECTION_FRAME_OFFSETS = [0, 1, 2, 4, 6, 9, 13, 18, 24, 32] as const;

/**
 * A repeated upward gesture at the physical top cannot move the transcript. During the short
 * prepend restoration window it must not cancel the only operation that makes the newly inserted
 * page continuous. Once restoration has moved away from the boundary, the next real gesture wins.
 */
export function preservesPrependAnchorForBoundaryInput(
  phase: 'loading' | 'restoring' | undefined,
  towardOlderHistory: boolean,
  scrollTop: number,
): boolean {
  return phase === 'restoring' && towardOlderHistory && scrollTop <= 1;
}

export function useSessionHistoryPaging(sessionId: string | null): SessionHistoryPagingState {
  return useSyncExternalStore(
    (listener) => (sessionId === null ? () => undefined : subscribe(sessionId, listener)),
    () => (sessionId === null ? IDLE_HISTORY_STATE : sessionHistoryPagingSnapshot(sessionId)),
    () => IDLE_HISTORY_STATE,
  );
}

interface HistoryResultData {
  readonly productItems?: readonly SessionProductItem[];
  readonly sessionId: string;
  readonly requestId: string;
  readonly items: readonly SessionHistoryItem[];
  readonly conversation?: { readonly status: 'resolved' | 'partial' | 'ambiguous' };
  readonly page?:
    | {
        readonly outcome: 'ready';
        readonly nextCursor?: string;
        readonly newerCursor?: string;
        readonly locatedItemId?: string;
      }
    | { readonly outcome: 'data_changed' }
    | { readonly outcome: 'runtime_unavailable' };
}

function scheduleRuntimeRetry(
  sessionId: string,
  surface: 'code' | 'partner' | undefined,
  retainReadyProjection = false,
): void {
  if (!activeTokens.has(sessionId)) return;
  const current = sessionHistoryPagingSnapshot(sessionId);
  const connection = useAppStore.getState().runtimeConnection;
  if (current.runtimeUnavailable && connection.state === 'incompatible') {
    clearRetry(sessionId);
    publish(sessionId, {
      ...current,
      phase: 'error',
      ...(connection.reason ? { runtimeFailureReason: connection.reason } : {}),
    });
    updateAllTerminalHistoryWorkflows(sessionId, 'in-flight', 'pending');
    return;
  }
  if (retryTimers.has(sessionId)) return;
  const attempt = (retryAttempts.get(sessionId) ?? 0) + 1;
  if (attempt > MAX_RUNTIME_RETRY_ATTEMPTS) {
    publish(sessionId, { ...current, phase: 'error' });
    retryAttempts.delete(sessionId);
    updateAllTerminalHistoryWorkflows(sessionId, 'in-flight', 'pending');
    return;
  }
  retryAttempts.set(sessionId, attempt);
  const delayMs = Math.min(1_000, 100 * 2 ** Math.min(4, attempt - 1));
  const timer = setTimeout(() => {
    retryTimers.delete(sessionId);
    if (!activeTokens.has(sessionId)) return;
    void requestHistory(sessionId, false, surface, retainReadyProjection).catch(
      (error: unknown) => {
        console.error('[session.history] retry failed', { sessionId, error });
        if (activeTokens.has(sessionId)) {
          scheduleRuntimeRetry(sessionId, surface, retainReadyProjection);
        }
      },
    );
  }, delayMs);
  retryTimers.set(sessionId, timer);
}

function sessionHasOpenLiveTurn(sessionId: string): boolean {
  const state = useAppStore.getState();
  if (state.pendingSendBySession[sessionId] === true) return true;
  const snapshotRequired = state.runtimeSnapshotRequiredBySession[sessionId] === true;
  let activeRunId: string | undefined;
  if (!snapshotRequired && runtimeConnectionHasFreshLiveAuthority(state.runtimeConnection)) {
    const runtimeId = state.runtimeConnection.runtimeId;
    const terminalRunIds = new Set(
      runtimeTerminalEvidenceCandidates(
        {
          connection: state.runtimeConnection,
          profile: state.runtimeProfile,
          liveBySession: state.liveProjectionBySession,
        },
        sessionId,
      ).map((terminal) => terminal.runId),
    );
    const live = state.liveProjectionBySession[sessionId];
    const liveActiveRunId =
      live !== undefined &&
      live.cursor.runtimeId === runtimeId &&
      live.activeRun !== undefined &&
      !terminalRunIds.has(live.activeRun.runId)
        ? live.activeRun?.runId
        : undefined;
    const runtimeProfile = state.runtimeProfile;
    const profileSession =
      runtimeProfile !== null && runtimeProfile.connection.runtimeId === runtimeId
        ? runtimeProfile.sessions.find((session) => session.sessionId === sessionId)
        : undefined;
    const profileActiveRunId =
      profileSession?.activeRun !== undefined && !terminalRunIds.has(profileSession.activeRun.runId)
        ? profileSession.activeRun.runId
        : undefined;
    activeRunId = liveActiveRunId ?? profileActiveRunId;
  }
  return activeRunId !== undefined;
}

/** The placement and Host reference that read the page next to a loaded edge. */
function edgeRead(target: HistoryEdgeTarget): {
  readonly reference: Pick<ChannelInput<'session.history'>, 'cursor' | 'around'>;
  readonly placement: ProductHistoryPlacement;
} {
  if (target.cursor === undefined) {
    return { reference: { around: { itemId: target.edgeId } }, placement: 'around' };
  }
  return {
    reference: { cursor: target.cursor },
    placement: target.side === 'older' ? { older: target.edgeId } : { newer: target.edgeId },
  };
}

/** The top of the loaded transcript is the conversation start, or nothing is loaded. */
function productHistoryHasMore(sessionId: string): boolean {
  const top = productTranscriptSnapshot(sessionId)?.segments[0];
  return top !== undefined && top.start !== true;
}

async function requestHistory(
  sessionId: string,
  continuation: boolean,
  expectedSurface?: 'code' | 'partner',
  retainReadyProjection = false,
  edge?: HistoryEdgeTarget,
): Promise<void> {
  const activeToken = activeTokens.get(sessionId);
  if (activeToken === undefined) return;
  const existing = inFlight.get(sessionId);
  if (existing?.token === activeToken) return existing.promise;
  const previous = sessionHistoryPagingSnapshot(sessionId);
  const requestedEpoch = invalidationEpochs.get(sessionId) ?? 0;
  // Saved pages join the transcript by SDK id, so they are fenced by the view epoch they were
  // read in; the persistence-boundary epoch only decides whether a newest read may settle.
  const transcriptEpoch = productTranscriptSnapshot(sessionId)?.epoch;
  if (!continuation) markTerminalHistoryReadsInFlight(sessionId);

  const pending = (async () => {
    const bridge = window.kodaxSpace;
    if (!bridge) throw new Error('KodaX Space bridge is unavailable.');
    const boundary = sessionHistoryPagingSnapshot(sessionId);
    const surface = expectedSurface ?? boundary.surface;
    if (!(retainReadyProjection && boundary.phase === 'ready')) {
      publish(sessionId, { ...boundary, phase: 'loading', ...(surface ? { surface } : {}) });
    }
    const trace = startHistoryLoadTrace(edge?.side ?? 'newest');
    const invokeHistoryPage = async (
      reference: Pick<ChannelInput<'session.history'>, 'cursor' | 'around'> = {},
    ): Promise<HistoryResultData> => {
      const requestId = nextHistoryRequestId();
      const response = await invokeWithTimeout(bridge, 'session.history', {
        sessionId,
        requestId,
        ...(surface !== undefined ? { expectedSurface: surface } : {}),
        ...reference,
      });
      if (!response.ok) throw new Error(response.error?.message ?? 'Session history load failed.');
      trace.received();
      if (response.data.sessionId !== sessionId || response.data.requestId !== requestId) {
        console.error('[session.history] rejected a response with foreign ownership', {
          requestedSessionId: sessionId,
          responseSessionId: response.data.sessionId,
          requestId,
          responseRequestId: response.data.requestId,
        });
        throw new Error('Session history response ownership mismatch.');
      }
      return response.data;
    };
    let read = edge ? edgeRead(edge) : undefined;
    let result = await invokeHistoryPage(read?.reference);
    if (activeTokens.get(sessionId) !== activeToken) return;
    // The Host fences every cursor to its saved conversation: an expired one is `data_changed`.
    // Loaded items keep their ids, so the same edge is read again by id.
    if (edge?.cursor !== undefined && result.page?.outcome === 'data_changed') {
      forgetProductHistoryCursors(sessionId);
      read = edgeRead({ side: edge.side, edgeId: edge.edgeId });
      result = await invokeHistoryPage(read.reference);
      if (activeTokens.get(sessionId) !== activeToken) return;
    }
    if (!continuation && (invalidationEpochs.get(sessionId) ?? 0) !== requestedEpoch) {
      // A terminal/lineage persistence boundary overtook this read. Do not install a page or a
      // diagnostic from the older source generation; restart from the newest canonical boundary.
      loadedEpochs.delete(sessionId);
      publish(sessionId, {
        ...(retainReadyProjection && previous.phase === 'ready'
          ? previous
          : { ...IDLE_HISTORY_STATE, phase: 'waiting' as const }),
        ...(surface ? { surface } : {}),
        ...(previous.conversationStatus !== undefined
          ? { conversationStatus: previous.conversationStatus }
          : {}),
      });
      scheduleRuntimeRetry(sessionId, surface, retainReadyProjection);
      return;
    }
    const page = result.page;
    if (page?.outcome === 'data_changed') {
      const retainsReady = (continuation || retainReadyProjection) && previous.phase === 'ready';
      if (!retainsReady) loadedEpochs.delete(sessionId);
      publish(sessionId, {
        ...(retainsReady ? previous : IDLE_HISTORY_STATE),
        ...(surface ? { surface } : {}),
        ...(boundary.conversationStatus !== undefined
          ? { conversationStatus: boundary.conversationStatus }
          : {}),
      });
      // Even the item ids no longer read: rebuild from the newest page, keeping what is shown.
      rebuildOnNewest.add(sessionId);
      scheduleRuntimeRetry(sessionId, surface, retainsReady);
      return;
    }
    if (page?.outcome === 'runtime_unavailable') {
      publish(sessionId, {
        ...(retainReadyProjection && previous.phase === 'ready'
          ? previous
          : { ...IDLE_HISTORY_STATE, phase: 'waiting' as const, runtimeUnavailable: true }),
        runtimeUnavailable: true,
        ...(surface ? { surface } : {}),
        ...(boundary.conversationStatus !== undefined
          ? { conversationStatus: boundary.conversationStatus }
          : {}),
      });
      scheduleRuntimeRetry(sessionId, surface, retainReadyProjection);
      return;
    }
    if (result.productItems === undefined || page?.outcome !== 'ready') {
      // Only the Runtime Host's Product view carries a transcript; a legacy reader page has none.
      throw new Error('Session history returned no Product view page.');
    }
    // The SDK owns the bodies; Space's local receipts come with the same reply.
    useAppStore.getState().restoreLocalNotices(
      sessionId,
      result.items.filter((item) => item.kind === 'local_notice'),
    );
    const installed = installProductHistoryPage(
      sessionId,
      {
        items: result.productItems,
        ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
        ...(page.newerCursor ? { newerCursor: page.newerCursor } : {}),
      },
      read?.placement ?? (rebuildOnNewest.has(sessionId) ? 'rebuild' : 'newest'),
      transcriptEpoch,
    );
    if (installed && !read) rebuildOnNewest.delete(sessionId);
    if (!installed && !continuation) {
      // The view moved to another epoch while this page was read.
      publish(sessionId, previous.phase === 'ready' ? previous : boundary);
      scheduleRuntimeRetry(sessionId, surface, previous.phase === 'ready');
      return;
    }
    if (!continuation) {
      updateAllTerminalHistoryWorkflows(sessionId, 'in-flight', 'completed');
      loadedEpochs.set(sessionId, requestedEpoch);
      clearRetry(sessionId);
    }
    publish(sessionId, {
      phase: 'ready',
      ...(surface ? { surface } : {}),
      hasMore: productHistoryHasMore(sessionId),
      ...(result.conversation
        ? { conversationStatus: result.conversation.status }
        : previous.conversationStatus
          ? { conversationStatus: previous.conversationStatus }
          : {}),
    });
    trace.installed(result.productItems.length);
  })()
    .catch((error: unknown) => {
      if (activeTokens.get(sessionId) === activeToken) {
        publish(sessionId, {
          ...previous,
          phase: retainReadyProjection && previous.phase === 'ready' ? 'ready' : 'error',
        });
      }
      updateAllTerminalHistoryWorkflows(sessionId, 'in-flight', 'pending');
      if (activeTokens.has(sessionId) && terminalHistoryWorkflowPending(sessionId)) {
        scheduleRuntimeRetry(sessionId, expectedSurface ?? previous.surface, retainReadyProjection);
      }
      throw error;
    })
    .finally(() => {
      if (inFlight.get(sessionId)?.promise === pending) inFlight.delete(sessionId);
    });
  inFlight.set(sessionId, { token: activeToken, continuation, promise: pending });
  return pending;
}

/**
 * A ready Runtime edge should not wait for the exponential retry timer left by startup. Join an
 * older in-flight read first, then issue exactly one current-generation retry if it still reports
 * waiting. The normal request token, epoch, and ownership fences remain the only install path.
 */
export function wakeWaitingSessionHistory(sessionId: string): Promise<void> {
  const activeToken = activeTokens.get(sessionId);
  if (activeToken === undefined) return Promise.resolve();
  const existingWake = runtimeReadyWakeups.get(sessionId);
  if (existingWake?.token === activeToken) return existingWake.promise;
  const existingRead = inFlight.get(sessionId);
  if (
    !wakableFromRuntimeRecovery(sessionHistoryPagingSnapshot(sessionId)) &&
    existingRead?.token !== activeToken
  ) {
    return Promise.resolve();
  }

  const pending = (async () => {
    clearRetry(sessionId);
    if (existingRead?.token === activeToken) {
      await existingRead.promise.catch(() => undefined);
    }
    if (activeTokens.get(sessionId) !== activeToken) return;
    const state = sessionHistoryPagingSnapshot(sessionId);
    if (!wakableFromRuntimeRecovery(state)) return;
    clearRetry(sessionId);
    await requestHistory(sessionId, false, state.surface);
  })().finally(() => {
    if (runtimeReadyWakeups.get(sessionId)?.promise === pending) {
      runtimeReadyWakeups.delete(sessionId);
    }
  });
  runtimeReadyWakeups.set(sessionId, { token: activeToken, promise: pending });
  return pending;
}

export function restoreNewestSessionHistory(
  sessionId: string,
  expectedSurface: 'code' | 'partner',
): Promise<void> {
  clearRetry(sessionId);
  activateSessionHistoryPaging(sessionId);
  // An invalidation makes the cached page ineligible as durable authority, but it does not make
  // the already-painted projection unsafe to retain. Reactivation can overlap the next open Run;
  // use the same open-turn deferral as ordinary revalidation so an in-flight canonical copy never
  // enters the renderer beside its live owner. A truly cold activation still installs directly.
  const cached = sessionHistoryPagingSnapshot(sessionId);
  const retainReadyProjection =
    cached.phase === 'ready' &&
    cached.conversationStatus !== 'partial' &&
    cached.conversationStatus !== 'ambiguous';
  return requestHistory(sessionId, false, expectedSurface, retainReadyProjection);
}

/**
 * Return to the latest rows below a trailing gap: after the read in flight lands, the newest page
 * replaces the saved rows that do not reach it. Without a trailing gap the latest rows are loaded.
 */
export async function returnToLatestSessionHistory(
  sessionId: string,
  expectedSurface: 'code' | 'partner',
): Promise<void> {
  // The read in flight reports its own failure to its caller.
  await inFlight.get(sessionId)?.promise.catch(() => undefined);
  const gaps = productTranscriptSnapshot(sessionId)?.gaps ?? [];
  if (!gaps.some((gap) => gap.beforeId === undefined)) return;
  rebuildOnNewest.add(sessionId);
  return restoreNewestSessionHistory(sessionId, expectedSurface);
}

/**
 * Read the page next to a loaded edge item: above a segment (`older`) or below it (`newer`).
 * A gap is filled from either side until the ids of both sides overlap.
 */
export async function loadSessionHistoryEdge(
  sessionId: string,
  side: 'older' | 'newer',
  edgeId: string,
): Promise<void> {
  const activeToken = activeTokens.get(sessionId);
  if (activeToken === undefined) return;
  const existing = inFlight.get(sessionId);
  if (existing?.token === activeToken) {
    if (existing.continuation) return existing.promise;
    // A retained newest revalidation leaves the edge usable. Preserve the user's explicit
    // intent: wait for that read to join the transcript, then continue from the same token.
    await existing.promise.catch(() => undefined);
    if (activeTokens.get(sessionId) !== activeToken) return;
  }
  const segment = productTranscriptSnapshot(sessionId)?.segments.find((candidate) =>
    side === 'older' ? candidate.items[0]?.id === edgeId : candidate.items.at(-1)?.id === edgeId,
  );
  // A segment that reaches the conversation start or end has nothing to read on that side.
  if (!segment || (side === 'older' ? segment.start : segment.end)) return;
  const cursor = side === 'older' ? segment.olderCursor : segment.newerCursor;
  return requestHistory(sessionId, true, undefined, false, {
    side,
    edgeId,
    ...(cursor !== undefined ? { cursor } : {}),
  });
}

/** Read above the top of the loaded transcript until it reaches the conversation start. */
export function loadOlderSessionHistory(sessionId: string): Promise<void> {
  const top = productTranscriptSnapshot(sessionId)?.segments[0];
  const edgeId = top?.items[0]?.id;
  if (!top || top.start || edgeId === undefined) return Promise.resolve();
  return loadSessionHistoryEdge(sessionId, 'older', edgeId);
}

/** The located item's turn: its neighbours up to the surrounding user messages open with it. */
function locatedTurnItemIds(items: readonly SessionProductItem[], index: number): string[] {
  if (items[index]?.type === 'user') return [items[index].id];
  let start = index;
  let end = index + 1;
  while (start > 0 && items[start - 1]?.type !== 'user') start--;
  while (end < items.length && items[end]?.type !== 'user') end++;
  return items.slice(start, end).map((candidate) => candidate.id);
}

/** Read the page around a search position or item and join it to the transcript by id. */
export async function openLocatedHistory(
  sessionId: string,
  around: NonNullable<ChannelInput<'session.history'>['around']>,
  signal: AbortSignal,
): Promise<{ itemId: string; itemIds: readonly string[] } | 'stale' | undefined> {
  const bridge = window.kodaxSpace;
  const token = activeTokens.get(sessionId);
  const origin = productTranscriptSnapshot(sessionId);
  if (!bridge || !token || !origin || signal.aborted) return;
  const state = sessionHistoryPagingSnapshot(sessionId);
  if (state.phase === 'loading') return;
  const requestId = nextHistoryRequestId();
  const trace = startHistoryLoadTrace('around');
  const reply = await invokeWithTimeout(bridge, 'session.history', {
    sessionId,
    requestId,
    expectedSurface: state.surface ?? 'code',
    around,
  });
  trace.received();
  if (signal.aborted || activeTokens.get(sessionId) !== token) return;
  if (!reply.ok) throw new Error(reply.error.message);
  const data = reply.data;
  const page = data.page;
  if (data.requestId !== requestId || data.sessionId !== sessionId) return;
  if (page?.outcome === 'data_changed') return 'stale';
  if (page?.outcome !== 'ready' || !page.locatedItemId || !data.productItems) return;
  const index = data.productItems.findIndex((candidate) => candidate.id === page.locatedItemId);
  const item = data.productItems[index];
  if (!item) return;
  const installed = installProductHistoryPage(
    sessionId,
    {
      items: data.productItems,
      ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
      ...(page.newerCursor ? { newerCursor: page.newerCursor } : {}),
    },
    'around',
    origin.epoch,
  );
  if (!installed) return 'stale';
  publish(sessionId, {
    ...sessionHistoryPagingSnapshot(sessionId),
    hasMore: productHistoryHasMore(sessionId),
  });
  trace.installed(data.productItems.length);
  return { itemId: item.id, itemIds: locatedTurnItemIds(data.productItems, index) };
}

/**
 * A ready renderer page is only a paint cache, not durable authority: another KodaX process may
 * mutate the same Session without a renderer event. Revalidate on every reactivation while
 * retaining the prior projection until the generation-fenced newest page arrives.
 */
export function revalidateNewestSessionHistory(
  sessionId: string,
  expectedSurface: 'code' | 'partner',
): Promise<void> {
  clearRetry(sessionId);
  return requestHistory(sessionId, false, expectedSurface, true);
}

/** A view frame. A new epoch rebuilds the transcript, so its newest saved page is read again. */
export function applyProductSessionView(view: SessionProductView): void {
  if (!replaceProductSessionView(view)) return;
  const { sessionId } = view;
  const surface = sessionHistoryPagingSnapshot(sessionId).surface ?? 'code';
  void revalidateNewestSessionHistory(sessionId, surface).catch((error: unknown) => {
    console.error('[session.history] reread after a new view epoch failed', { sessionId, error });
  });
}

/**
 * Periodic convergence for the selected Session. During an open Run the live view is current and
 * the Run's terminal event reconciles newest history, so a newest read would only compete with
 * the writer.
 */
export function convergeNewestSessionHistory(
  sessionId: string,
  expectedSurface: 'code' | 'partner',
): Promise<void> {
  if (sessionHasOpenLiveTurn(sessionId)) return Promise.resolve();
  return revalidateNewestSessionHistory(sessionId, expectedSurface);
}

export function activateSessionHistoryPaging(sessionId: string): void {
  activeTokens.set(sessionId, Symbol(sessionId));
  touchCache(sessionId);
}

/** Stop retries and make every in-flight response stale when a Session leaves the active view. */
export function deactivateSessionHistoryPaging(sessionId: string): void {
  activeTokens.delete(sessionId);
  clearRetry(sessionId);
}

/**
 * Clear every paging generation and make all outstanding replies stale. Project changes can
 * legitimately reselect an identical Session id, so retaining a ready state or loaded window
 * across resetSessionView would either suppress the canonical reload or replay the old project.
 */
export function resetSessionHistoryPagingLifecycle(): void {
  const subscribers = [...listeners.values()].flatMap((bucket) => [...bucket]);
  for (const sessionId of retryTimers.keys()) clearRetry(sessionId);
  activeTokens.clear();
  inFlight.clear();
  runtimeReadyWakeups.clear();
  states.clear();
  cacheOrder.clear();
  invalidationEpochs.clear();
  rebuildOnNewest.clear();
  loadedEpochs.clear();
  terminalHistoryEvidenceBySession.clear();
  for (const listener of new Set(subscribers)) listener();
}

registerSessionViewLifecycleReset(resetSessionHistoryPagingLifecycle);
registerSessionViewLifecycleReset(resetProductSessionViews);
