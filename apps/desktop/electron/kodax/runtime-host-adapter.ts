import { projectExtensionHealth } from './runtime/runtime-extension-health.js';
import { repoIntelSessionFields } from './repo-intel-gate.js';
import { stripAttachmentPathOverlay } from './attachment-path-overlay.js';
import {
  captureProductInput,
  takeBackProductInput,
  readPendingProductInput,
} from './runtime/product-input-intents.js';
import { readExecutionFactsPage } from './runtime/execution-facts-page.js';
import {
  providerCredentialEpoch,
  onProviderCredentialInvalidation,
} from '../providers/credential-invalidation.js';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

import type {
  ConnectKodaXRuntimeOptions,
  KodaXDaemonRuntime,
  RuntimeIdentity,
  RuntimeAppendNoticeInput,
  RuntimeCompactSessionInput,
  RuntimeCompactSessionResult,
  RuntimeConfirmIdentityAliasInput,
  RuntimeConfigPatch,
  RuntimeCredentialBinding,
  RuntimeConversationHistory,
  RuntimeConversationHistoryBoundary,
  RuntimeConversationHistorySliceEntry,
  RuntimeEffectiveConfigSnapshot,
  RuntimeDaemonManagementState,
  RuntimeDaemonPreflight,
  RuntimeForkSessionInput,
  RuntimeIntegrationHealth,
  RuntimeOwnerPolicyState,
  RuntimeOwnerState,
  RuntimeRecoverSessionInput,
  RuntimeRewindSessionInput,
  RuntimeRunHandle,
  RuntimeRunResult,
  RuntimeRunStopReceipt,
  RuntimeRunStatus,
  RuntimeObservationInvalidation,
  RuntimeReadOptions,
  RuntimeSessionDiagnostics,
  RuntimeSessionCancelInput,
  RuntimeSessionCancelReceipt,
  RuntimeSessionDiagnosticsInput,
  RuntimeSessionObservation,
  RuntimeSessionObservationSnapshot,
  RuntimeSessionFilter,
  RuntimeSession,
  RuntimeSessionSettings,
  RuntimeSessionSettingsPatch,
  RuntimeSessionSummary,
  RuntimeScopedCredentialBroker,
  RuntimeScopedCredentialRequest,
  RuntimeStatusSnapshot,
  RuntimeDaemonStartRunInput,
  RuntimeSubmitInput,
  RuntimeSubmitInputResult,
  RuntimeSubscription,
  RuntimeTranscript,
  RuntimeTranscriptSliceEntry,
  RuntimeTypedEvent,
} from '@kodax-ai/kodax/runtime';
import type { KodaXOutputSegmentProjection } from '@kodax-ai/kodax/coding';
import type {
  KodaXClientHostAuthorization,
  RuntimeExecutionBindingRequest,
  RuntimeExecutionAuthorization,
  ClientObservation,
  ClientStartupProgress,
  ClientSessionView,
  ClientHistoryPage,
  ClientHistoryResyncReason,
  ClientHistorySearchResult,
  ClientHistoryTurnResolution,
  ClientWorkflowStartInput,
  ClientCommandResult,
  ClientSubmitInput,
} from '@kodax-ai/kodax/client';
import type {
  ChannelInput,
  ChannelOutput,
  SessionProductView,
  SessionProductItem,
} from '@kodax-space/space-ipc-schema';
import { readSessionWorkMode, setSessionWorkMode } from './runtime/work-mode.js';
import { projectProductItems } from './runtime/product-view.js';
import { generateKodaxSessionId } from './session-id.js';
import { ensureSpaceBuiltinSkillsOnHost } from '../skill/space-builtins.js';
import type { HostItemReader } from './runtime/host-image.js';
import { workflowPolicyStore } from './workflow-policy.js';
export type {
  RuntimeExitSettlement,
  RuntimeExitSettlementInput,
} from './runtime/runtime-client-exit.js';
import {
  settleRuntimeClientExit,
  runtimeExitConfirmsHostStopped,
  type RuntimeDaemonRollbackResult,
  type RuntimeExitSettlement,
  type RuntimeExitSettlementInput,
} from './runtime/runtime-client-exit.js';
import { effortToReasoningMode } from './reasoning-effort.js';
import { resolveRuntimeToolInvocation } from './runtime-command.js';
import { getKodaxDir } from './data-paths.js';
import { stopCoderDaemonWhenSafe, type SafeDaemonStopResult } from './runtime-daemon-control.js';
import {
  loadKodaxAutoModeDefaults,
  type KodaxAutoModeDefaults,
  type SdkCustomProviderConfig,
} from './user-config.js';
import {
  invalidatePersistedSessionCache,
  isSessionNotFoundError,
  loadPersistedSessionFresh,
  persistedSessionFreshnessToken,
  preparePersistedSessionFreshnessTracking,
  SPACE_EPHEMERAL_SESSION_TAG,
} from './session-store.js';
import type { SessionHistoryItem } from '@kodax-space/space-ipc-schema';
import {
  recoverInterruptedHistory,
  readWithinRecoveryDeadline,
} from './runtime/interrupted-history.js';
import { recoverRuntimeToolHistory } from './runtime/runtime-tool-history.js';
import { readRuntimeSessionView } from './runtime/runtime-view-read.js';
import { RuntimeClientIdentityStore } from './runtime/runtime-client-identity.js';
import { RuntimeInputAuthorizationStore } from './runtime/runtime-input-authorization-store.js';
import {
  CoderSessionProjectionReducer,
  runtimeSessionIds,
  initializeCoderDaemonProjectionSdk,
  isPartnerRuntimeSessionIdentity,
  projectRuntimeProfile,
  projectRuntimeSessionSnapshot,
} from './runtime/coder-daemon-projection.js';
import {
  createPendingSdkRuntimeProjection,
  RuntimeProjectionUnavailableError,
  runtimeProjectionController,
  type RuntimeProjectionController,
} from './runtime/runtime-projection-controller.js';
import {
  parseRuntimeFailureDetail,
  runtimeFailurePresentation,
  runtimeRetryAvailableAt,
} from './runtime/runtime-failure.js';
import { pushToRenderer } from '../ipc/push.js';
import { areLearningMutationsEnabled } from './learning-policy.js';
import {
  canonProjectRoot,
  sessionEventChannel,
  spaceCoderConnectionProjectionSchema,
  spaceRuntimeRunFailureKindSchema,
  workflowProcessSnapshotSchema,
  workflowRunSchema,
  type AgentActorTreeSnapshotT,
  type WorkflowActivityPayload,
  type AgentChildLiveT,
  type WorkflowEventPayload,
  type WorkflowRunT,
  type DispatchableAgentListingT,
  type ExternalAgentRegistrationSummaryT,
  type ExternalAgentTaskEventT,
  type ExternalAgentTaskT,
  type SessionEvent,
  type SpaceRuntimeRunStopReceiptT,
  type SpaceCoderConnectionProjectionT,
  type SpaceRuntimeProfileProjectionT,
  type SpaceSessionLiveProjectionT,
} from '@kodax-space/space-ipc-schema';
import {
  decodeRuntimeActorTaskId,
  isRuntimeActorTaskId,
  projectRuntimeActorEvent,
  projectRuntimeActorTask,
  projectRuntimeDispatchable,
  projectRuntimeDispatchability,
  projectRuntimeRegistration,
} from './runtime/runtime-agent-projection.js';
import { RuntimeAgentTreeObserver } from './runtime/runtime-agent-tree-observer.js';
import { buildChildActivity, isTransientChildEvent, type ChildMeta } from './workflow-activity.js';
import { reduceChildAgentLive } from './child-agent-live.js';
import {
  createCoderOwnerRecoveryRestartError,
  isCoderOwnerRecoveryRestartRequired,
} from './coder-owner-recovery-error.js';
import {
  createRuntimeStartupTiming,
  type RuntimeStartupTimingFactory,
} from './runtime-startup-timing.js';
import { getDiagnosticsLogger } from '../diagnostics/runtime.js';
import {
  listKnownProviderIds,
  readProviderCredential,
  resolveCredentialProviderIds,
} from '../providers/credentials.js';
import { createScopedRuntimeCredentialBroker } from '../providers/runtime-credential-broker.js';

export type RuntimeHostMode = 'legacy' | 'runtime';
export type RuntimeHostState =
  | 'uninitialized'
  | 'initializing'
  | 'legacy'
  | 'ready'
  | 'failed'
  | 'closed';
export type RuntimeCapabilityOwner = 'runtime' | 'space-bridge' | 'legacy' | 'unavailable';
export type RuntimeCapabilitySupport = 'supported' | 'partial' | 'unavailable';

const EXACT_STOP_ACTIVE_PHASES: ReadonlySet<RuntimeRunStatus['phase']> = new Set([
  'running',
  'waiting_agent',
  'recovering',
  'waiting_permission',
  'waiting_user_input',
  'unknown',
]);

export interface RuntimeHostCapability {
  readonly id: string;
  readonly support: RuntimeCapabilitySupport;
  readonly owner: RuntimeCapabilityOwner;
  readonly reason?: string;
}

export interface RuntimeHostSnapshot {
  readonly selectedHost: RuntimeHostMode;
  readonly state: RuntimeHostState;
  readonly identity?: RuntimeIdentity;
  readonly error?: string;
  readonly capabilities: readonly RuntimeHostCapability[];
}

export interface RuntimeSessionIdentity {
  readonly sessionId: string;
  readonly projectRoot: string;
  readonly surface: 'code' | 'partner';
  readonly ephemeral: boolean;
}

type QueuedUserPromptFailureReason = Extract<
  SessionEvent,
  { kind: 'queued_user_prompt_failed' }
>['reason'];

const PROFILE_CHANGING_RUNTIME_EVENTS: ReadonlySet<RuntimeTypedEvent['type']> = new Set([
  'session.created',
  'run.queued',
  'run.started',
  'run.updated',
  'run.input.queued',
  'run.input.delivered',
  'user_input.requested',
  'user_input.resolved',
  'permission.requested',
  'permission.resolved',
  'run.completed',
  'run.failed',
  'run.cancelled',
  'run.interrupted',
]);

/**
 * Profile snapshots contain Session/Run/interaction summaries, not transcript deltas.
 * Refreshing them for every streamed token is both expensive and semantically misleading.
 */
export function runtimeEventChangesProfile(type: RuntimeTypedEvent['type']): boolean {
  return PROFILE_CHANGING_RUNTIME_EVENTS.has(type);
}

function outOfPageLiveRunIdsBySession(
  status: RuntimeStatusSnapshot,
): ReadonlyMap<string, ReadonlySet<string>> {
  const recentSessionIds = new Set(status.sessions.map((session) => session.id));
  const runIdsBySession = new Map<string, Set<string>>();
  for (const run of status.runs) {
    if (
      recentSessionIds.has(run.sessionId) ||
      run.phase === 'completed' ||
      run.phase === 'failed' ||
      run.phase === 'cancelled' ||
      run.phase === 'interrupted'
    ) {
      continue;
    }
    const runIds = runIdsBySession.get(run.sessionId) ?? new Set<string>();
    runIds.add(run.runId);
    runIdsBySession.set(run.sessionId, runIds);
  }
  return runIdsBySession;
}

export function runtimeConnectionSemanticallyEqual(
  left: SpaceCoderConnectionProjectionT,
  right: SpaceCoderConnectionProjectionT,
): boolean {
  return (
    left.state === right.state &&
    left.stale === right.stale &&
    left.runtimeId === right.runtimeId &&
    left.profile === right.profile &&
    left.reason === right.reason &&
    isDeepStrictEqual(left.startupProgress, right.startupProgress) &&
    JSON.stringify(left.integrations) === JSON.stringify(right.integrations) &&
    left.capabilities.length === right.capabilities.length &&
    left.capabilities.every((capability, index) => {
      const other = right.capabilities[index];
      return (
        other !== undefined &&
        capability.id === other.id &&
        capability.version === other.version &&
        capability.available === other.available &&
        capability.reason === other.reason
      );
    })
  );
}

function runtimeEventRecord(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

export function runtimeSessionEventOrigin(runtimeId: string | undefined, event: RuntimeTypedEvent) {
  return runtimeId
    ? {
        runtimeEvent: {
          runtimeId,
          runId: event.runId,
          seq: event.seq,
        },
      }
    : {};
}

function runtimeTranscriptTurnIdentity(event: RuntimeTypedEvent) {
  return event.turnId ? { turnId: event.turnId } : {};
}

function runtimeInputText(value: unknown): string | undefined {
  const items = Array.isArray(value) ? value : [value];
  const text = items
    .map((item) => runtimeEventRecord(item))
    .filter(
      (item): item is Readonly<Record<string, unknown>> =>
        item?.type === 'text' && typeof item.text === 'string',
    )
    .map((item) => item.text as string)
    .join('\n');
  return text.trim() === '' ? undefined : stripAttachmentPathOverlay(text);
}

const MAX_RUNTIME_PROMPT_EVENT_TEXT = 262_144;

function clampRuntimePromptEventText(value: string): string {
  if (value.length <= MAX_RUNTIME_PROMPT_EVENT_TEXT) return value;
  return `${value.slice(0, MAX_RUNTIME_PROMPT_EVENT_TEXT - 24)}\n\n[truncated]`;
}

function projectContextIdentity(value: unknown): {
  readonly contextId?: string;
  readonly contextKind?: 'root' | 'child';
  readonly parentContextId?: string;
  readonly agentId?: string;
  readonly contextRevision?: number;
} {
  const record = runtimeEventRecord(value);
  if (!record) return {};
  return {
    ...(typeof record.contextId === 'string' ? { contextId: record.contextId } : {}),
    ...(record.contextKind === 'root' || record.contextKind === 'child'
      ? { contextKind: record.contextKind }
      : {}),
    ...(typeof record.parentContextId === 'string'
      ? { parentContextId: record.parentContextId }
      : {}),
    ...(typeof record.agentId === 'string' ? { agentId: record.agentId } : {}),
    ...(typeof record.contextRevision === 'number'
      ? { contextRevision: record.contextRevision }
      : {}),
  };
}

function projectRuntimeContextBudgetSnapshot(
  sessionId: string,
  value: unknown,
): SessionEvent | undefined {
  const snapshot = runtimeEventRecord(value);
  if (!snapshot) return undefined;
  const parsed = sessionEventChannel.payload.safeParse({
    ...snapshot,
    kind: 'context_budget_snapshot',
    sessionId,
  });
  return parsed.success ? parsed.data : undefined;
}

function projectRuntimeProviderCacheDiagnostic(
  sessionId: string,
  value: unknown,
): SessionEvent | undefined {
  const diagnostic = runtimeEventRecord(value);
  if (!diagnostic || diagnostic.phase !== 'response') return undefined;
  const parsed = sessionEventChannel.payload.safeParse({
    ...diagnostic,
    kind: 'provider_cache_diagnostic',
    sessionId,
    ...(typeof diagnostic.cachedReadTokens === 'number'
      ? { cacheReadInputTokens: diagnostic.cachedReadTokens }
      : {}),
    ...(typeof diagnostic.cachedWriteTokens === 'number'
      ? { cacheWriteInputTokens: diagnostic.cachedWriteTokens }
      : {}),
  });
  return parsed.success ? parsed.data : undefined;
}

type RuntimeTranscriptEntry = RuntimeTranscript['transcriptEntries'][number];
type RuntimeConversationHistoryEntry = RuntimeConversationHistory['entries'][number];

export interface RuntimeConversationHistoryPage {
  readonly revision: string;
  readonly sourceRevision: string;
  readonly status: RuntimeConversationHistory['status'];
  readonly issues: RuntimeConversationHistory['issues'];
  readonly entries: readonly {
    readonly index: number;
    readonly entry: RuntimeConversationHistoryEntry;
  }[];
  readonly hasMore: boolean;
  readonly nextCursor?: string;
}

export type RuntimeConversationHistoryPageResult =
  | { readonly outcome: 'ready'; readonly page: RuntimeConversationHistoryPage | null }
  | { readonly outcome: 'data_changed' };

/** Read only the missing beginning of an interrupted turn, not the whole conversation. */
export async function expandInterruptedConversationPage(
  page: RuntimeConversationHistoryPage,
  runs: readonly Pick<RuntimeRunStatus, 'turnId' | 'phase'>[],
  readOlder: (cursor: string) => Promise<RuntimeConversationHistoryPage | null>,
  deadline = Date.now() + RUNTIME_READ_TIMEOUT_MS,
): Promise<RuntimeConversationHistoryPage> {
  const first = page.entries[0]?.entry.message;
  const turnId =
    first && typeof first === 'object' && 'turnId' in first && typeof first.turnId === 'string'
      ? first.turnId
      : undefined;
  if (
    !turnId ||
    !runs.some(
      (run) => run.turnId === turnId && ['interrupted', 'cancelled', 'failed'].includes(run.phase),
    )
  )
    return page;
  let result = page;
  let bytes = Buffer.byteLength(JSON.stringify(page));
  const visited = new Set<string>();
  while (result.hasMore && result.nextCursor && Date.now() < deadline) {
    const leading = result.entries[0]?.entry.message;
    if (leading && typeof leading === 'object' && 'turnId' in leading && leading.turnId !== turnId)
      break;
    if (visited.has(result.nextCursor))
      throw new Error('Interrupted history lookback cursor repeated.');
    visited.add(result.nextCursor);
    const older = await readWithinRecoveryDeadline(() => readOlder(result.nextCursor!), deadline);
    if (!older || older.revision !== page.revision || older.sourceRevision !== page.sourceRevision)
      throw new Error('Interrupted history changed during lookback.');
    bytes += Buffer.byteLength(JSON.stringify(older));
    if (
      bytes > MAX_RUNTIME_CONVERSATION_TOTAL_BYTES ||
      result.entries.length + older.entries.length > 2_000
    )
      break;
    result = {
      ...page,
      entries: [...older.entries, ...result.entries],
      hasMore: older.hasMore,
      nextCursor: older.nextCursor,
    };
  }
  return result;
}

const RUNTIME_READ_TIMEOUT_MS = 15_000;
const RUNTIME_TRANSCRIPT_TOTAL_TIMEOUT_MS = 60_000;
const MAX_RUNTIME_TRANSCRIPT_RESYNCS = 2;
const MAX_PROFILE_REFRESH_CONFLICT_RETRIES = 2;
const PROFILE_REFRESH_CONFLICT_RETRY_MS = 25;
const MAX_RUNTIME_CONVERSATION_ENTRY_BYTES = 32 * 1024 * 1024;
const MAX_RUNTIME_CONVERSATION_TOTAL_BYTES = 32 * 1024 * 1024;
const MAX_RUNTIME_CONVERSATION_ENTRIES = 100_000;
const MAX_SESSION_IDENTITY_READ_ATTEMPTS = 3;
const SESSION_IDENTITY_RETRY_BASE_MS = 25;

function runtimeErrorCode(error: unknown): string | undefined {
  return error && typeof error === 'object' && 'code' in error
    ? String((error as { readonly code?: unknown }).code)
    : undefined;
}

/** `writer_active` is a transient retry signal; turn callers treat it as `source_changed`. */
type HistoryTurnChangedReason = Exclude<ClientHistoryResyncReason, 'writer_active'>;
const HISTORY_RESYNC_REASONS = new Set<string>([
  'revision_mismatch',
  'source_changed',
  'selection_expired',
  'head_changed',
] satisfies HistoryTurnChangedReason[]);

/** Typed SDK history resync reason; never inferred from error text. */
export function historyTurnChangedReason(error: unknown): HistoryTurnChangedReason | undefined {
  if (runtimeErrorCode(error) !== 'resync_required') return undefined;
  const reason = (error as { readonly data?: { readonly reason?: unknown } }).data?.reason;
  return typeof reason === 'string' && HISTORY_RESYNC_REASONS.has(reason)
    ? (reason as HistoryTurnChangedReason)
    : 'source_changed';
}

function isRuntimeResyncRequired(error: unknown): boolean {
  const code = runtimeErrorCode(error);
  return code === 'resync_required' || code === 'data_changed';
}

/** A read crossed a live Session writer; a fresh read can succeed with no history change. */
function isHistoryReadBoundaryConflict(error: unknown): boolean {
  if (runtimeErrorCode(error) !== 'resync_required') return false;
  return (
    (error as { readonly data?: { readonly reason?: unknown } }).data?.reason === 'writer_active'
  );
}

function isSessionIdentityReadConflict(error: unknown): boolean {
  const code = runtimeErrorCode(error);
  return code === 'data_changed' || code === 'resync_required';
}

function isRuntimeSnapshotConflict(error: unknown): boolean {
  return runtimeErrorCode(error) === 'conflict';
}

async function waitForProfileRefreshRetry(attempt: number): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, PROFILE_REFRESH_CONFLICT_RETRY_MS * attempt);
  });
}

async function readPagedTranscriptEntry(
  runtime: KodaXDaemonRuntime,
  sessionId: string,
  revision: string,
  descriptor: RuntimeTranscriptSliceEntry,
  options: RuntimeReadOptions,
): Promise<RuntimeTranscriptEntry> {
  if (descriptor.entry) return descriptor.entry;
  const chunks: Buffer[] = [];
  let cursor: string | undefined;
  do {
    const chunk = await runtime.sessions.transcriptEntryChunk(
      {
        sessionId,
        revision,
        entryIndex: descriptor.index,
        ...(cursor ? { cursor } : {}),
      },
      options,
    );
    if (!chunk) throw new Error(`Transcript entry ${descriptor.index} is unavailable.`);
    chunks.push(Buffer.from(chunk.data, 'base64'));
    cursor = chunk.hasMore ? chunk.nextCursor : undefined;
    if (chunk.hasMore && !cursor) {
      throw new Error(`Transcript entry ${descriptor.index} omitted its continuation cursor.`);
    }
  } while (cursor);
  const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error(`Transcript entry ${descriptor.index} is malformed.`);
  }
  return parsed as RuntimeTranscriptEntry;
}

async function readPagedConversationEntry(
  runtime: KodaXDaemonRuntime,
  sessionId: string,
  revision: string,
  descriptor: RuntimeConversationHistorySliceEntry,
  options: RuntimeReadOptions,
): Promise<RuntimeConversationHistoryEntry> {
  if (!Number.isSafeInteger(descriptor.index) || descriptor.index < 0) {
    throw new Error('Conversation history contains an invalid entry index.');
  }
  if (
    !Number.isSafeInteger(descriptor.byteLength) ||
    descriptor.byteLength <= 0 ||
    descriptor.byteLength > MAX_RUNTIME_CONVERSATION_ENTRY_BYTES
  ) {
    throw new Error(`Conversation entry ${descriptor.index} has an invalid byte length.`);
  }
  if (descriptor.entry) {
    if (descriptor.oversized) {
      throw new Error(`Conversation entry ${descriptor.index} has conflicting inline metadata.`);
    }
    if (descriptor.entry.boundaryId !== descriptor.boundaryId) {
      throw new Error(`Conversation entry ${descriptor.index} changed its boundary identity.`);
    }
    const encoded = JSON.stringify(descriptor.entry);
    if (Buffer.byteLength(encoded, 'utf8') !== descriptor.byteLength) {
      throw new Error(`Conversation entry ${descriptor.index} changed its encoded byte length.`);
    }
    return descriptor.entry;
  }
  if (!descriptor.oversized) {
    throw new Error(`Conversation entry ${descriptor.index} omitted its inline body.`);
  }
  const chunks: Buffer[] = [];
  const seenCursors = new Set<string>();
  let decodedBytes = 0;
  let cursor: string | undefined;
  do {
    const chunk = await runtime.sessions.conversationEntryChunk(
      {
        sessionId,
        revision,
        entryIndex: descriptor.index,
        ...(cursor ? { cursor } : {}),
      },
      options,
    );
    if (!chunk) throw new Error(`Conversation entry ${descriptor.index} is unavailable.`);
    if (chunk.revision !== revision || chunk.entryIndex !== descriptor.index) {
      throw new Error(`Conversation entry ${descriptor.index} crossed its immutable boundary.`);
    }
    if (chunk.boundaryId !== descriptor.boundaryId) {
      throw new Error(`Conversation entry ${descriptor.index} changed its boundary identity.`);
    }
    if (chunk.encoding !== 'base64-json') {
      throw new Error(`Conversation entry ${descriptor.index} used an unsupported chunk encoding.`);
    }
    if (
      chunk.data.length === 0 ||
      chunk.data.length % 4 !== 0 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(chunk.data)
    ) {
      throw new Error(`Conversation entry ${descriptor.index} contains malformed base64 data.`);
    }
    const decoded = Buffer.from(chunk.data, 'base64');
    if (decoded.toString('base64') !== chunk.data) {
      throw new Error(`Conversation entry ${descriptor.index} contains malformed base64 data.`);
    }
    decodedBytes += decoded.byteLength;
    if (
      decodedBytes > descriptor.byteLength ||
      decodedBytes > MAX_RUNTIME_CONVERSATION_ENTRY_BYTES
    ) {
      throw new Error(`Conversation entry ${descriptor.index} exceeded its declared byte length.`);
    }
    chunks.push(decoded);
    cursor = chunk.hasMore ? chunk.nextCursor : undefined;
    if (chunk.hasMore && !cursor) {
      throw new Error(`Conversation entry ${descriptor.index} omitted its continuation cursor.`);
    }
    if (cursor) {
      if (seenCursors.has(cursor)) {
        throw new Error(`Conversation entry ${descriptor.index} repeated a continuation cursor.`);
      }
      seenCursors.add(cursor);
    }
  } while (cursor);
  if (decodedBytes !== descriptor.byteLength) {
    throw new Error(`Conversation entry ${descriptor.index} changed its encoded byte length.`);
  }
  const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error(`Conversation entry ${descriptor.index} is malformed.`);
  }
  const entry = parsed as RuntimeConversationHistoryEntry;
  if (entry.boundaryId !== descriptor.boundaryId) {
    throw new Error(`Conversation entry ${descriptor.index} changed its boundary identity.`);
  }
  return entry;
}

function conversationIssuesMatch(
  left: RuntimeConversationHistory['issues'],
  right: RuntimeConversationHistory['issues'],
): boolean {
  if (left.length !== right.length) return false;
  return left.every((issue, index) => {
    const candidate = right[index];
    return (
      candidate !== undefined &&
      issue.code === candidate.code &&
      issue.message === candidate.message &&
      issue.occurrenceCount === candidate.occurrenceCount &&
      issue.entryCount === candidate.entryCount &&
      issue.entryIds.length === candidate.entryIds.length &&
      issue.entryIds.every((entryId, entryIndex) => entryId === candidate.entryIds[entryIndex])
    );
  });
}

/**
 * Materialize exactly one immutable Runtime conversation page. Unlike the audit/full-history
 * reader below, this function never follows nextCursor, so first paint remains bounded by the
 * SDK page contract rather than total Session size.
 */
async function readRuntimeConversationHistoryPage(
  runtime: KodaXDaemonRuntime,
  input: { readonly sessionId: string; readonly cursor?: string; readonly limit?: number },
): Promise<RuntimeConversationHistoryPage | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RUNTIME_READ_TIMEOUT_MS);
  timer.unref?.();
  const readOptions: RuntimeReadOptions = {
    timeoutMs: RUNTIME_READ_TIMEOUT_MS,
    signal: controller.signal,
  };
  try {
    let requestedLimit = input.limit;
    let page = await runtime.sessions.conversationPage(input, readOptions);
    if (!page) return null;
    for (;;) {
      let declaredBytes = 0;
      for (const descriptor of page.entries) {
        if (
          !Number.isSafeInteger(descriptor.byteLength) ||
          descriptor.byteLength <= 0 ||
          descriptor.byteLength > MAX_RUNTIME_CONVERSATION_ENTRY_BYTES
        ) {
          throw new Error(`Conversation entry ${descriptor.index} has an invalid byte length.`);
        }
        declaredBytes += descriptor.byteLength;
      }
      if (declaredBytes <= MAX_RUNTIME_CONVERSATION_TOTAL_BYTES) break;
      if (page.entries.length <= 1) {
        throw new Error('Conversation history page exceeds the Space materialization limit.');
      }
      const nextLimit = Math.max(1, Math.floor(page.entries.length / 2));
      if (requestedLimit !== undefined && nextLimit >= requestedLimit) {
        throw new Error('Conversation history paging did not honor the bounded page limit.');
      }
      requestedLimit = nextLimit;
      page = await runtime.sessions.conversationPage({ ...input, limit: nextLimit }, readOptions);
      if (!page) return null;
    }
    if (page.hasMore && (!page.nextCursor || page.entries.length === 0)) {
      throw new Error('Conversation history page omitted a valid continuation.');
    }
    if (!page.hasMore && page.nextCursor !== undefined) {
      throw new Error('Conversation history page exposed a cursor without a continuation.');
    }
    if (page.entries.length > MAX_RUNTIME_CONVERSATION_ENTRIES) {
      throw new Error('Conversation history page exceeds the Space entry limit.');
    }
    const seenIndexes = new Set<number>();
    let totalBytes = 0;
    const entries: Array<{ index: number; entry: RuntimeConversationHistoryEntry }> = [];
    for (const descriptor of page.entries) {
      if (!Number.isSafeInteger(descriptor.index) || descriptor.index < 0) {
        throw new Error('Conversation history contains an invalid entry index.');
      }
      if (seenIndexes.has(descriptor.index)) {
        throw new Error(`Conversation history repeated entry index ${descriptor.index}.`);
      }
      seenIndexes.add(descriptor.index);
      totalBytes += descriptor.byteLength;
      if (totalBytes > MAX_RUNTIME_CONVERSATION_TOTAL_BYTES) {
        throw new Error('Conversation history page exceeds the Space materialization limit.');
      }
      entries.push({
        index: descriptor.index,
        entry: await readPagedConversationEntry(
          runtime,
          input.sessionId,
          page.revision,
          descriptor,
          readOptions,
        ),
      });
    }
    for (let index = 1; index < entries.length; index += 1) {
      if (entries[index - 1]!.index >= entries[index]!.index) {
        throw new Error('Conversation history page is not in canonical ascending order.');
      }
    }
    return {
      revision: page.revision,
      sourceRevision: page.sourceRevision,
      status: page.status,
      issues: page.issues,
      entries,
      hasMore: page.hasMore,
      ...(page.nextCursor !== undefined ? { nextCursor: page.nextCursor } : {}),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Rebuild the SDK-owned ordinary-conversation projection from immutable newest-first pages.
 * Space deliberately does not infer ordering or collapse raw transcript entries here.
 */
async function readPagedRuntimeConversationHistory(
  runtime: KodaXDaemonRuntime,
  sessionId: string,
): Promise<RuntimeConversationHistory | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RUNTIME_TRANSCRIPT_TOTAL_TIMEOUT_MS);
  timer.unref?.();
  const readOptions: RuntimeReadOptions = {
    timeoutMs: RUNTIME_READ_TIMEOUT_MS,
    signal: controller.signal,
  };
  try {
    for (let attempt = 0; ; attempt += 1) {
      try {
        let page = await runtime.sessions.conversationPage({ sessionId }, readOptions);
        if (!page) return null;
        const revision = page.revision;
        const sourceRevision = page.sourceRevision;
        const status = page.status;
        const issues = page.issues;
        const entriesByIndex = new Map<number, RuntimeConversationHistoryEntry>();
        const seenPageCursors = new Set<string>();
        let totalBytes = 0;
        do {
          if (
            page.revision !== revision ||
            page.sourceRevision !== sourceRevision ||
            page.status !== status ||
            !conversationIssuesMatch(page.issues, issues)
          ) {
            throw new Error('Conversation history page crossed its immutable boundary.');
          }
          if (page.hasMore && page.entries.length === 0) {
            throw new Error('Conversation history returned an empty continuation page.');
          }
          for (const descriptor of page.entries) {
            if (!Number.isSafeInteger(descriptor.index) || descriptor.index < 0) {
              throw new Error('Conversation history contains an invalid entry index.');
            }
            if (entriesByIndex.has(descriptor.index)) {
              throw new Error(`Conversation history repeated entry index ${descriptor.index}.`);
            }
            if (
              !Number.isSafeInteger(descriptor.byteLength) ||
              descriptor.byteLength <= 0 ||
              descriptor.byteLength > MAX_RUNTIME_CONVERSATION_ENTRY_BYTES
            ) {
              throw new Error(`Conversation entry ${descriptor.index} has an invalid byte length.`);
            }
            totalBytes += descriptor.byteLength;
            if (
              totalBytes > MAX_RUNTIME_CONVERSATION_TOTAL_BYTES ||
              entriesByIndex.size >= MAX_RUNTIME_CONVERSATION_ENTRIES
            ) {
              throw new Error('Conversation history exceeds the Space materialization limit.');
            }
            entriesByIndex.set(
              descriptor.index,
              await readPagedConversationEntry(
                runtime,
                sessionId,
                revision,
                descriptor,
                readOptions,
              ),
            );
          }
          const cursor: string | undefined = page.hasMore ? page.nextCursor : undefined;
          if (page.hasMore && !cursor) {
            throw new Error('Conversation history page omitted its continuation cursor.');
          }
          if (cursor) {
            if (seenPageCursors.has(cursor)) {
              throw new Error('Conversation history repeated a continuation cursor.');
            }
            seenPageCursors.add(cursor);
          }
          page = cursor
            ? await runtime.sessions.conversationPage({ sessionId, cursor }, readOptions)
            : null;
          if (cursor && !page) {
            throw new Error('Conversation history continuation page is unavailable.');
          }
        } while (page);
        const entries: RuntimeConversationHistoryEntry[] = [];
        for (let index = 0; index < entriesByIndex.size; index += 1) {
          const entry = entriesByIndex.get(index);
          if (!entry)
            throw new Error('Conversation history contains a non-contiguous entry index.');
          entries.push(entry);
        }
        return { revision, sourceRevision, status, issues, entries };
      } catch (error) {
        if (!isRuntimeResyncRequired(error) || attempt >= MAX_RUNTIME_TRANSCRIPT_RESYNCS) {
          throw error;
        }
      }
    }
  } finally {
    clearTimeout(timer);
  }
}

function isVisibleConversationUserBoundary(message: unknown): boolean {
  const record = runtimeEventRecord(message);
  if (!record || record.role !== 'user') return false;
  const source = record.source ?? record._source;
  if (source === 'sidecar-verifier') return false;
  if (record.synthetic === true || record._synthetic === true) return false;
  if (typeof record.content === 'string') return record.content.trim().length > 0;
  if (!Array.isArray(record.content)) return false;
  return record.content.some((block) => {
    const value = runtimeEventRecord(block);
    if (!value) return false;
    if (value.type === 'text')
      return typeof value.text === 'string' && value.text.trim().length > 0;
    return value.type === 'image' || value.type === 'image_url';
  });
}

export function conversationTurnEndBoundaryId(
  entries: readonly RuntimeConversationHistoryEntry[],
  turnIndex: number,
): string | null {
  if (!Number.isInteger(turnIndex) || turnIndex < 0) return null;
  let currentTurn = -1;
  let candidate: string | null = null;
  for (const entry of entries) {
    if (isVisibleConversationUserBoundary(entry.message)) {
      if (currentTurn === turnIndex) return candidate;
      currentTurn += 1;
      candidate = entry.boundaryId ?? null;
      continue;
    }
    if (currentTurn === turnIndex) {
      // The selected turn ends at its last visible entry. If that tail has no exact physical
      // boundary, reusing an earlier boundary would silently truncate part of the answer.
      candidate = entry.boundaryId ?? null;
    }
  }
  return currentTurn === turnIndex ? candidate : null;
}

async function readPagedRuntimeTranscript(
  runtime: KodaXDaemonRuntime,
  sessionId: string,
  observationSnapshot?: RuntimeSessionObservationSnapshot,
  loadedSession?: RuntimeSession,
): Promise<RuntimeTranscript | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RUNTIME_TRANSCRIPT_TOTAL_TIMEOUT_MS);
  timer.unref?.();
  const readOptions: RuntimeReadOptions = {
    timeoutMs: RUNTIME_READ_TIMEOUT_MS,
    signal: controller.signal,
  };
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        const snapshot =
          attempt === 0 &&
          observationSnapshot !== undefined &&
          (observationSnapshot.transcript === null ||
            observationSnapshot.transcript.revision === observationSnapshot.transcriptRevision)
            ? observationSnapshot
            : undefined;
        const session =
          snapshot?.session ??
          (attempt === 0 && loadedSession !== undefined
            ? loadedSession
            : await runtime.sessions.load(sessionId, readOptions));
        if (!session) return null;
        const transcriptEntries: RuntimeTranscriptEntry[] = [];
        let page = snapshot
          ? snapshot.transcript
          : await runtime.sessions.transcriptPage({ sessionId }, readOptions);
        if (!page) {
          return snapshot
            ? {
                title: session.title,
                gitRoot: session.gitRoot ?? session.workspaceRoot ?? '',
                messages: [],
                activeMessages: [],
                transcriptEntries: [],
              }
            : null;
        }
        do {
          const pageEntries: RuntimeTranscriptEntry[] = [];
          for (const descriptor of page.entries) {
            pageEntries.push(
              await readPagedTranscriptEntry(
                runtime,
                sessionId,
                page.revision,
                descriptor,
                readOptions,
              ),
            );
          }
          transcriptEntries.unshift(...pageEntries);
          const cursor: string | undefined = page.hasMore ? page.nextCursor : undefined;
          if (page.hasMore && !cursor) {
            throw new Error('Transcript page omitted its continuation cursor.');
          }
          page = cursor
            ? await runtime.sessions.transcriptPage({ sessionId, cursor }, readOptions)
            : null;
          if (cursor && !page) {
            throw new Error('Transcript continuation page is unavailable.');
          }
        } while (page);

        const visibleEntries = transcriptEntries.filter((entry) => entry.type !== 'rewind_marker');
        return {
          title: session.title,
          gitRoot: session.gitRoot ?? session.workspaceRoot ?? '',
          messages: visibleEntries.map((entry) => entry.message),
          activeMessages: visibleEntries
            .filter((entry) => entry.active)
            .map((entry) => entry.message),
          transcriptEntries,
        };
      } catch (error) {
        if (!isRuntimeResyncRequired(error) || attempt >= MAX_RUNTIME_TRANSCRIPT_RESYNCS) {
          throw error;
        }
      }
    }
  } finally {
    clearTimeout(timer);
  }
}

export function selectCommittedCompactionEntry(
  transcript: RuntimeTranscript | null,
  event: RuntimeTypedEvent,
  alreadyProjected: ReadonlySet<string> = new Set(),
): { readonly entry: RuntimeTranscriptEntry; readonly canonicalIndex: number } | undefined {
  if (!transcript || event.type !== 'context.compaction.finished') return undefined;
  return selectCommittedCompactionCandidate(
    transcript.transcriptEntries.map((entry, canonicalIndex) => ({ entry, canonicalIndex })),
    event,
    alreadyProjected,
  );
}

type RuntimeCompactionCandidate = {
  readonly entry: RuntimeTranscriptEntry;
  readonly canonicalIndex: number;
};

function selectCommittedCompactionCandidate(
  transcriptCandidates: readonly RuntimeCompactionCandidate[],
  event: RuntimeTypedEvent,
  alreadyProjected: ReadonlySet<string> = new Set(),
): RuntimeCompactionCandidate | undefined {
  if (event.type !== 'context.compaction.finished') return undefined;
  const eventPayload = runtimeEventRecord(event.payload);
  if (eventPayload?.committed !== true) return undefined;
  const isRootContext =
    eventPayload.contextKind === 'root' ||
    (eventPayload.contextKind === undefined && eventPayload.parentContextId === undefined);
  if (!isRootContext) return undefined;
  const compactionEntryId =
    typeof eventPayload.compactionEntryId === 'string' &&
    eventPayload.compactionEntryId.trim().length > 0
      ? eventPayload.compactionEntryId
      : undefined;
  // Token counts, timestamps, active state and canonical proximity are not unique identities.
  // Without the exact durable entry ID, stale paging can make an older same-facts compaction look
  // like the just-committed row. Keep the provisional visible and fail open in that case.
  if (compactionEntryId === undefined) return undefined;
  const tokensBefore =
    typeof eventPayload.tokensBefore === 'number' ? eventPayload.tokensBefore : undefined;
  const tokensAfter =
    typeof eventPayload.tokensAfter === 'number' ? eventPayload.tokensAfter : undefined;
  // The modern Runtime contract persists the same complete token pair on the durable compaction
  // and its committed finish. Without both values there is no safe bridge identity: timestamp
  // proximity alone can bind a new finish to an older tokenless entry.
  if (tokensBefore === undefined || tokensAfter === undefined) return undefined;
  const candidates: RuntimeCompactionCandidate[] = [];

  for (const { entry, canonicalIndex } of transcriptCandidates) {
    if (entry.entryId !== compactionEntryId) continue;
    if (entry.type !== 'compaction') continue;
    const payload = runtimeEventRecord(entry.payload);
    if (
      payload?.reason === 'rewind' ||
      (typeof entry.summary === 'string' && entry.summary.startsWith('[Rewind]'))
    ) {
      continue;
    }
    if (alreadyProjected.has(entry.entryId)) continue;
    const exactTokens =
      payload?.tokensBefore === tokensBefore && payload?.tokensAfter === tokensAfter;
    // Tokenless and partially populated historical entries are not candidates for a modern
    // finished event. They remain visible through history replay, but cannot lend their physical
    // identity to a different live boundary.
    if (!exactTokens) continue;
    candidates.push({ entry, canonicalIndex });
  }
  // Duplicate physical IDs are corrupt/ambiguous. Do not choose one by position.
  return candidates.length === 1 ? candidates[0] : undefined;
}

const RECENT_COMPACTION_PAGE_LIMIT = 64;
const MAX_RECENT_COMPACTION_PAGES = 2;
const MAX_RECENT_COMPACTION_DESCRIPTORS = 128;
const MAX_RECENT_COMPACTION_OVERSIZED_READS = 2;

/**
 * Read only the newest bounded transcript window used to bind a live Runtime compaction event to
 * its durable entry. This must never rebuild a long transcript on the serialized event queue.
 */
async function readRecentRuntimeCompactionCandidates(
  runtime: KodaXDaemonRuntime,
  sessionId: string,
): Promise<RuntimeCompactionCandidate[]> {
  const candidates: RuntimeCompactionCandidate[] = [];
  let cursor: string | undefined;
  let descriptorCount = 0;
  let oversizedReads = 0;

  for (let pageNumber = 0; pageNumber < MAX_RECENT_COMPACTION_PAGES; pageNumber++) {
    const readOptions: RuntimeReadOptions = { timeoutMs: RUNTIME_READ_TIMEOUT_MS };
    const page = await runtime.sessions.transcriptPage(
      {
        sessionId,
        limit: RECENT_COMPACTION_PAGE_LIMIT,
        ...(cursor ? { cursor } : {}),
      },
      readOptions,
    );
    if (!page) return candidates;
    const descriptors = [...page.entries].sort((left, right) => right.index - left.index);
    for (const descriptor of descriptors) {
      if (descriptorCount++ >= MAX_RECENT_COMPACTION_DESCRIPTORS) return candidates;
      let entry = descriptor.entry;
      if (
        !entry &&
        descriptor.oversized &&
        oversizedReads < MAX_RECENT_COMPACTION_OVERSIZED_READS
      ) {
        oversizedReads += 1;
        try {
          entry = await readPagedTranscriptEntry(
            runtime,
            sessionId,
            page.revision,
            descriptor,
            readOptions,
          );
        } catch (error) {
          if (isRuntimeResyncRequired(error)) throw error;
          continue;
        }
      }
      if (entry?.type === 'compaction') {
        candidates.push({ entry, canonicalIndex: descriptor.index });
      }
    }
    cursor = page.hasMore ? page.nextCursor : undefined;
    if (!page.hasMore || !cursor) break;
  }
  return candidates;
}

/**
 * Project Runtime-owned context telemetry into the narrow renderer protocol. The daemon emits
 * these events as generic records, so every value is validated by the shared session-event schema
 * before it can affect the context gauge or activity state.
 */
export function projectRuntimeContextSessionEvent(
  event: RuntimeTypedEvent,
): SessionEvent | undefined {
  const payload = runtimeEventRecord(event.payload);
  let candidate: unknown;

  if (event.type === 'context.budget.snapshot') {
    return projectRuntimeContextBudgetSnapshot(event.sessionId, payload);
  }
  if (event.type === 'provider.cache.diagnostics') {
    return projectRuntimeProviderCacheDiagnostic(event.sessionId, payload);
  }
  if (event.type === 'run.progress' && payload?.kind === 'iteration_start') {
    candidate = {
      kind: 'iteration_start',
      sessionId: event.sessionId,
      iter: payload.iter,
      maxIter: payload.maxIter,
      ...projectContextIdentity(payload.meta),
      ...(isTransientChildEvent(runtimeEventRecord(payload.meta) as ChildMeta)
        ? { contextKind: 'child' }
        : {}),
    };
  } else if (event.type === 'run.progress' && payload?.kind === 'iteration_end') {
    const info = runtimeEventRecord(payload.info);
    if (!info) return undefined;
    candidate = {
      kind: 'iteration_end',
      sessionId: event.sessionId,
      iter: info.iter,
      maxIter: info.maxIter,
      tokenCount: info.tokenCount,
      ...(info.tokenSource === 'api' || info.tokenSource === 'estimate'
        ? { tokenSource: info.tokenSource }
        : {}),
      ...(info.scope === 'parent' || info.scope === 'worker' ? { scope: info.scope } : {}),
      ...(runtimeEventRecord(info.usage)
        ? {
            usage: {
              inputTokens: runtimeEventRecord(info.usage)?.inputTokens,
              outputTokens: runtimeEventRecord(info.usage)?.outputTokens,
              cacheReadInputTokens: runtimeEventRecord(info.usage)?.cachedReadTokens,
              cacheWriteInputTokens: runtimeEventRecord(info.usage)?.cachedWriteTokens,
            },
          }
        : {}),
      ...(typeof info.contextId === 'string' ? { contextId: info.contextId } : {}),
      ...(info.contextKind === 'root' || info.contextKind === 'child'
        ? { contextKind: info.contextKind }
        : {}),
      ...(typeof info.parentContextId === 'string'
        ? { parentContextId: info.parentContextId }
        : {}),
      ...(typeof info.agentId === 'string' ? { agentId: info.agentId } : {}),
      ...(typeof info.contextRevision === 'number'
        ? { contextRevision: info.contextRevision }
        : {}),
    };
  } else if (event.type === 'context.compaction.started') {
    candidate = {
      kind: 'compact_start',
      sessionId: event.sessionId,
      ...projectContextIdentity(payload?.meta),
    };
  } else if (event.type === 'context.compaction.finished') {
    candidate = {
      kind: 'compact_stats',
      sessionId: event.sessionId,
      tokensBefore: payload?.tokensBefore,
      tokensAfter: payload?.tokensAfter,
      contextId: payload?.contextId,
      contextKind: payload?.contextKind,
      contextRevision: payload?.contextRevision,
      ...(typeof payload?.parentContextId === 'string'
        ? { parentContextId: payload.parentContextId }
        : {}),
      ...(typeof payload?.agentId === 'string' ? { agentId: payload.agentId } : {}),
      ...(payload?.source === 'manual' ||
      payload?.source === 'automatic_threshold' ||
      payload?.source === 'physical_capacity'
        ? { source: payload.source }
        : {}),
      ...(typeof payload?.committed === 'boolean' ? { committed: payload.committed } : {}),
      ...(typeof payload?.elapsedMs === 'number' ? { elapsedMs: payload.elapsedMs } : {}),
      ...(payload?.strategy === 'full_prefix' || payload?.strategy === 'map_reduce'
        ? { strategy: payload.strategy }
        : {}),
      ...(typeof payload?.effectiveTriggerTokens === 'number'
        ? { effectiveTriggerTokens: payload.effectiveTriggerTokens }
        : {}),
      ...(typeof payload?.protectedBudgetTokens === 'number'
        ? { protectedBudgetTokens: payload.protectedBudgetTokens }
        : {}),
      ...(typeof payload?.fixedInputTokens === 'number'
        ? { fixedInputTokens: payload.fixedInputTokens }
        : {}),
      ...(typeof payload?.eligibleTokens === 'number'
        ? { eligibleTokens: payload.eligibleTokens }
        : {}),
      ...(typeof payload?.rawTailTokens === 'number'
        ? { rawTailTokens: payload.rawTailTokens }
        : {}),
      ...(typeof payload?.summaryTokens === 'number'
        ? { summaryTokens: payload.summaryTokens }
        : {}),
      ...(typeof payload?.queryLedgerTokens === 'number'
        ? { queryLedgerTokens: payload.queryLedgerTokens }
        : {}),
      // KodaX 0.7.96-beta.4 bounded summary metrics: only the count crosses the IPC boundary.
      ...(Array.isArray(payload?.summaryRequests) && payload.summaryRequests.length > 0
        ? { summaryRequestCount: payload.summaryRequests.length }
        : {}),
      ...(typeof payload?.commitMs === 'number' ? { commitMs: payload.commitMs } : {}),
      ...(typeof payload?.beforeRevision === 'number'
        ? { beforeRevision: payload.beforeRevision }
        : {}),
      ...(typeof payload?.afterRevision === 'number'
        ? { afterRevision: payload.afterRevision }
        : {}),
      ...(typeof payload?.reason === 'string' ? { reason: payload.reason } : {}),
    };
  } else if (event.type === 'context.compaction.ended') {
    candidate = {
      kind: 'compact_end',
      sessionId: event.sessionId,
      ...projectContextIdentity(payload?.meta),
    };
  } else {
    return undefined;
  }

  const parsed = sessionEventChannel.payload.safeParse(candidate);
  return parsed.success ? parsed.data : undefined;
}

type SpaceRuntimeConnectOptions = Omit<ConnectKodaXRuntimeOptions, 'requirements'> & {
  /** Opt-in lifecycle policy for Space-managed daemons. */
  readonly daemonOrphanExitMs?: number;
  readonly requirements?: NonNullable<ConnectKodaXRuntimeOptions['requirements']> & {
    /** Sandbox-first Auto and Windows setup-generation-11 admission use the v11 contract. */
    readonly sandboxRuntime?: 11;
    /** The current daemon host actually has Space's orphan idle-exit policy enabled. */
    readonly daemonOrphanExit?: 1;
    /** Managed Run lifecycle events have canonical persistence boundaries. */
    readonly managedRunDurability?: 1;
    /** Provider/tool fragments are bounded before Runtime sequence allocation and persistence. */
    readonly runtimeEventCoalescing?: 1;
    /** Provider-request-owned live output with explicit replacement semantics. */
    readonly liveOutputSegments?: 1;
  };
};

export type SpaceRuntimeSubmitInput = RuntimeSubmitInput & { readonly inputId?: string };
export type SpaceRuntimeSubmitInputResult =
  | {
      readonly accepted: true;
      readonly delivery: RuntimeSubmitInput['delivery'];
      readonly sessionId: string;
      readonly afterRunId: string;
      readonly inputId: string;
      readonly runId?: string;
    }
  | Extract<RuntimeSubmitInputResult, { readonly accepted: false }>;

type RuntimeFactory = (options: SpaceRuntimeConnectOptions) => Promise<KodaXDaemonRuntime>;
type RuntimeEventParser = (
  event: unknown,
) =>
  | { readonly ok: true; readonly event: RuntimeTypedEvent }
  | { readonly ok: false; readonly error: string };

interface RuntimeProjectionPush {
  (channel: 'session.productChanged', payload: SessionProductView): void;
  (
    channel: 'runtime.connectionChanged',
    payload: ReturnType<RuntimeProjectionController['profileSnapshot']>['connection'],
  ): void;
  (
    channel: 'runtime.profileChanged',
    payload: ReturnType<RuntimeProjectionController['profileSnapshot']>,
  ): void;
  (
    channel: 'session.liveChanged',
    payload: import('@kodax-space/space-ipc-schema').SpaceSessionLiveChangedT,
  ): void;
  (
    channel: 'session.liveInvalidated',
    payload: import('@kodax-space/space-ipc-schema').SpaceSessionLiveInvalidatedT,
  ): void;
  (channel: 'session.event', payload: import('@kodax-space/space-ipc-schema').SessionEvent): void;
  (
    channel: 'agent.actor.changed',
    payload: import('@kodax-space/space-ipc-schema').AgentActorTreeSnapshotT,
  ): void;
  (channel: 'workflow.activity', payload: WorkflowActivityPayload): void;
  (
    channel: 'agent.childLive.changed',
    payload: { sessionId: string; children: AgentChildLiveT[] },
  ): void;
  (channel: 'workflow.event', payload: WorkflowEventPayload): void;
  (
    channel: 'workflow.observation',
    payload: { status: 'recovering' | 'ready'; runs?: WorkflowRunT[] },
  ): void;
  (
    channel: 'session.statisticsChanged',
    payload: import('@kodax-space/space-ipc-schema').SpaceSessionStatisticsT,
  ): void;
}

interface RuntimeIdentityStoreLike extends Partial<
  Pick<
    RuntimeClientIdentityStore,
    'retireInstance' | 'openExitRecovery' | 'clearExitRecovery' | 'abandonExitRecovery'
  >
> {
  openInstance(metadata: {
    readonly name: string;
    readonly title?: string;
    readonly version: string;
  }): Promise<{
    readonly clientId: string;
    readonly instanceId: string;
    readonly instanceSecret: string;
    readonly name: string;
    readonly title?: string;
    readonly version: string;
  }>;
}

type RuntimeClientIdentity = Awaited<ReturnType<RuntimeIdentityStoreLike['openInstance']>>;

export interface RuntimeInlineOwnerHandle {
  readonly profile: string;
  readonly ownerId: string;
  readonly ownerPolicy: RuntimeOwnerPolicyState;
  close(): void;
}
/** One Host serves each KODAX_HOME; the data root alone names it (ADR-075). */
interface RuntimeOwnerControl {
  acquireInline(input: {
    readonly homeDir?: string;
    readonly enableRollback?: boolean;
  }): Promise<RuntimeInlineOwnerHandle>;
  getState(input: { readonly homeDir?: string }): Promise<RuntimeOwnerState>;
  enableDaemon(input: { readonly homeDir?: string }): Promise<RuntimeOwnerPolicyState>;
}

interface SpaceCredentialLeaseBinding {
  readonly leaseId: string;
  readonly providers: readonly string[];
  readonly sessionId: string;
  readonly runBinding?: { boundRunId?: string };
  readonly broker: RuntimeScopedCredentialBroker;
}

function isAuthorizedRunCredentialPurpose(
  target: RuntimeScopedCredentialRequest['target'],
  purpose: RuntimeScopedCredentialRequest['purpose'],
): boolean {
  switch (target.kind) {
    case 'run':
    case 'actor_turn':
      return purpose !== 'workflow';
    case 'workflow':
      return true;
    case 'operation':
      return false;
  }
}

interface RuntimeActorObservationState {
  readonly runtime: KodaXDaemonRuntime;
  readonly observer: RuntimeAgentTreeObserver;
  readonly ready: Promise<void>;
}

export type RuntimeExitSettler = (
  input: RuntimeExitSettlementInput,
) => Promise<RuntimeExitSettlement>;

interface RuntimeSessionObservationState {
  productQueue?: Parameters<CoderSessionProjectionReducer['replaceProductQueue']>[0];
  inputRecovery?: Map<string, 'restoring' | 'ready' | 'unavailable' | 'blocked'>;
  productObservation?: ClientObservation;
  productViewQueue: Promise<void>;
  readonly sessionId: string;
  readonly runtime: KodaXDaemonRuntime;
  readonly observation: RuntimeSessionObservation;
  readonly reducer: CoderSessionProjectionReducer;
  activeRunId: string | undefined;
  readonly bindingRunIds: Set<string>;
  settings: RuntimeSessionObservationSnapshot['settings'];
  /** False after the first post-snapshot Runtime event is accepted for delivery. */
  transcriptSnapshotFresh: boolean;
  eventQueue: Promise<void>;
}

export interface RuntimeHostAdapterOptions {
  readonly mode?: RuntimeHostMode;
  /** Direct KodaX data/config root (normally KODAX_HOME), including sessions. */
  readonly profileRoot?: string;
  /** Optional CLI-style base directory that owns `.kodax`; omit to follow KODAX_HOME. */
  readonly runtimeHomeDir?: string;
  readonly runtimeFactory?: RuntimeFactory;
  readonly identityStore?: RuntimeIdentityStoreLike;
  readonly inputAuthorizationStore?: RuntimeInputAuthorizationStore;
  readonly projectionController?: RuntimeProjectionController;
  readonly push?: RuntimeProjectionPush;
  readonly credentialResolver?: RuntimeProviderCredentialResolver;
  readonly credentialProvidersResolver?: () => Promise<readonly string[]>;
  readonly runtimeEventParser?: RuntimeEventParser;
  readonly ownerControl?: RuntimeOwnerControl;
  readonly autoModeDefaultsResolver?: () => Promise<KodaxAutoModeDefaults>;
  readonly idleDaemonStop?: () => Promise<SafeDaemonStopResult>;
  /** Test seam for the SDK-owned full exit settlement and recovery flow. */
  readonly runtimeExitSettler?: RuntimeExitSettler | null;
  /**
   * Fallback cadence for integration-health projection. KodaX watches the
   * files inside the daemon but does not publish a management-change event.
   * Only Hosts with the preflight-free health query are polled; an older Host
   * is read once per attachment because its read runs a full daemon preflight.
   * Test/custom runtimes default to disabled unless they opt in explicitly.
   */
  readonly integrationHealthPollMs?: number;
  /** Test seam for the opt-in Runtime startup timing recorder. */
  readonly startupTimingFactory?: RuntimeStartupTimingFactory;
}

type RuntimeProviderCredentialResolver = (
  provider: string,
  connectionFingerprint?: string,
  context?: RuntimeScopedCredentialRequest,
) => Promise<string | undefined>;

export function resolveRuntimeHostMode(value: string | undefined): RuntimeHostMode {
  // Persisted legacy settings follow the SDK's single-Host upgrade path; fixture-only legacy ports stay injectable.
  void value;
  return 'runtime';
}

export async function withDarwinRuntimeDaemonTmpdir<T>(
  platform: NodeJS.Platform,
  operation: () => Promise<T>,
  env: NodeJS.ProcessEnv = process.env,
): Promise<T> {
  if (platform !== 'darwin') return operation();
  const previousTmpdir = env.TMPDIR;
  // Darwin's sockaddr_un.sun_path is only 104 bytes. Its normal /var/folders/...
  // TMPDIR can overflow once KodaX appends the scoped daemon endpoint filename.
  // Keep the SDK default endpoint (required for auto-start), but compute and
  // spawn it under the canonical short /tmp alias.
  env.TMPDIR = '/tmp';
  try {
    return await operation();
  } finally {
    if (previousTmpdir === undefined) {
      delete env.TMPDIR;
    } else {
      env.TMPDIR = previousTmpdir;
    }
  }
}

const MAX_DIAGNOSTIC_ERROR = 512;

function runtimeCapabilityVersion(runtime: KodaXDaemonRuntime, name: string): number {
  const capability = runtime.capabilities?.[name];
  if (capability === true) return 1;
  if (typeof capability !== 'object' || capability === null) return 0;
  const version = (capability as { version?: unknown }).version;
  return Number.isSafeInteger(version) && Number(version) > 0 ? Number(version) : 0;
}

function supportsIntegrationHealthQuery(runtime: KodaXDaemonRuntime): boolean {
  const capability = runtime.capabilities?.integrationConfigResilience;
  return (
    typeof capability === 'object' &&
    capability !== null &&
    (capability as { healthQuery?: unknown }).healthQuery === true
  );
}

function projectSessionStopReceipt(
  input: RuntimeSessionCancelInput,
  receipt: RuntimeSessionCancelReceipt,
): SpaceRuntimeRunStopReceiptT {
  if (
    receipt.sessionId !== input.sessionId ||
    receipt.expectedRunId !== input.expectedRunId ||
    receipt.requestId !== input.requestId ||
    receipt.receipts.some((item) => item.sessionId !== input.sessionId)
  ) {
    throw new Error('Coder daemon returned a Session Stop receipt for a different request.');
  }
  const active = receipt.receipts.find((item) => item.runId === input.expectedRunId);
  if (!active) throw new Error('Session Stop receipt is missing the bound Run.');
  return {
    ...active,
    sessionCancellation: {
      requestId: receipt.requestId,
      frontier: receipt.frontier,
      receipts: [...receipt.receipts],
    },
  };
}

function assertSpaceDaemonRequiredCapabilities(runtime: KodaXDaemonRuntime): void {
  for (const [name, version] of [
    ['productClient', 1],
    ['productInputRecovery', 1],
    ['productExecutionModeConstraint', 1],
    ['sessionDrafts', 1],
    ['productExecutionAuthorization', 2],
    ['productHistoryBoundaries', 1],
    ['productActorAuthorization', 1],
    ['productExitControl', 1],
    ['productExecutionFacts', 1],
  ] as const) {
    if (runtimeCapabilityVersion(runtime, name) < version)
      throw new Error(`KodaX Host requires ${name} v${version}.`);
  }
  const cancellation = runtimeEventRecord(runtime.capabilities?.sessionCancellation);
  if (cancellation?.version !== 1 || cancellation.durableFrontier !== true) {
    throw new Error(
      'KodaX Runtime does not support the required sessionCancellation v1 durableFrontier capability. ' +
        'Install a compatible KodaX package and restart the Coder daemon.',
    );
  }
  if (runtimeCapabilityVersion(runtime, 'toolInvocation') !== 1) {
    throw new Error(
      'KodaX Runtime does not support the required toolInvocation v1 capability. ' +
        'Install a compatible KodaX package and restart the Coder daemon.',
    );
  }
  if (runtimeCapabilityVersion(runtime, 'providerCredentialBroker') < 2) {
    throw new Error(
      'KodaX Runtime does not support the required providerCredentialBroker v2 capability. ' +
        'Install a compatible KodaX package and restart the Coder daemon.',
    );
  }
  if (runtimeCapabilityVersion(runtime, 'effectiveConfig') < 1) {
    throw new Error(
      'KodaX Runtime does not support the required effectiveConfig v1 capability. ' +
        'Install a compatible KodaX package and restart the Coder daemon.',
    );
  }
  if (runtimeCapabilityVersion(runtime, 'sandboxRuntime') < 11) {
    throw new Error(
      'KodaX Runtime does not support the required sandboxRuntime v11 capability. ' +
        'Install a compatible KodaX package and restart the Coder daemon.',
    );
  }
  if (runtimeCapabilityVersion(runtime, 'runtimeAutoModeGuardrail') < 6) {
    throw new Error(
      'KodaX Runtime does not support the required runtimeAutoModeGuardrail v6 capability. ' +
        'Install a compatible KodaX package and restart the Coder daemon.',
    );
  }
  if (runtimeCapabilityVersion(runtime, 'sharedSessionSettings') < 2) {
    throw new Error(
      'KodaX Runtime does not support the required sharedSessionSettings v2 capability. ' +
        'Install a compatible KodaX package and restart the Coder daemon.',
    );
  }
  if (runtimeCapabilityVersion(runtime, 'crashOutcomeModel') < 2) {
    throw new Error(
      'KodaX Runtime does not support the required crashOutcomeModel v2 capability. ' +
        'Install a compatible KodaX package and restart the Coder daemon.',
    );
  }
  if (runtimeCapabilityVersion(runtime, 'actorSettlementConvergence') < 3) {
    throw new Error(
      'KodaX Runtime does not support the required actorSettlementConvergence v3 capability. ' +
        'Install a compatible KodaX package and restart the Coder daemon.',
    );
  }
  if (runtimeCapabilityVersion(runtime, 'runtimeEventCoalescing') < 1) {
    throw new Error(
      'KodaX Runtime does not support the required runtimeEventCoalescing v1 capability. ' +
        'Install a compatible KodaX package and restart the Coder daemon.',
    );
  }
  if (runtimeCapabilityVersion(runtime, 'managedRunDurability') < 1) {
    throw new Error(
      'KodaX Runtime does not support the required managedRunDurability v1 capability. ' +
        'Install a compatible KodaX package and restart the Coder daemon.',
    );
  }
  if (runtimeCapabilityVersion(runtime, 'liveOutputSegments') < 1) {
    throw new Error(
      'KodaX Runtime does not support the required liveOutputSegments v1 capability. ' +
        'Install a compatible KodaX package and restart the Coder daemon.',
    );
  }
  if (runtimeCapabilityVersion(runtime, 'conversationHistory') < 2) {
    throw new Error(
      'KodaX Runtime does not support the required conversationHistory v2 capability. ' +
        'Install a compatible KodaX package and restart the Coder daemon.',
    );
  }
}

function sanitizeDiagnosticError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message
    .replace(/([A-Za-z]:[\\/][^\s]+|\\\\[^\s]+|\/[A-Za-z][^\s]+)/g, '<path>')
    .slice(0, MAX_DIAGNOSTIC_ERROR);
}

function runtimeInitializationDiagnostic(error: unknown): string {
  const diagnostic = sanitizeDiagnosticError(error);
  if (
    !error ||
    typeof error !== 'object' ||
    (error as { code?: unknown }).code !== 'daemon_capability_upgrade_required'
  ) {
    return diagnostic;
  }
  const preflight = (error as { preflight?: { blockers?: readonly string[] } }).preflight;
  const blockers =
    preflight === undefined
      ? ' Safe automatic restart status is unavailable because the SDK returned no daemon preflight; restart KodaX Space after the stale daemon is stopped.'
      : preflight.blockers?.length
        ? ` Safe automatic restart is blocked by: ${preflight.blockers.join(', ')}.`
        : ' Safe replacement was attempted but did not complete; follow the SDK diagnostic before restarting KodaX Space.';
  const capability = (error as { capability?: unknown }).capability;
  const requirement = typeof capability === 'string' ? ` (${capability})` : '';
  const ownerProfile = (error as { ownerProfile?: unknown }).ownerProfile;
  const owner = typeof ownerProfile === 'string' ? ` Host profile: ${ownerProfile}.` : '';
  const recovery = isRetryableDaemonStartupFailure(error)
    ? ' Space will retry automatically when the Host is idle.'
    : '';
  return `Coder daemon capability upgrade required${requirement}.${owner}${blockers}${recovery} ${diagnostic}`.slice(
    0,
    MAX_DIAGNOSTIC_ERROR,
  );
}

function isTransientDaemonHealthFailure(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /^Runtime daemon is unhealthy; refusing to start a competing owner\.?(?: \[state [^\r\n]*\])?$/i.test(
    message.trim(),
  );
}

function isRetryableDaemonStartupFailure(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('code' in error)) return false;
  return (
    (error.code === 'session_storage_owned' ||
      error.code === 'daemon_capability_upgrade_required' ||
      error.code === 'daemon_startup_failed') &&
    'retryable' in error &&
    error.retryable === true
  );
}

function isTransientDaemonConnectFailure(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === 'object' &&
    'code' in error &&
    (error.code === 'ENOENT' ||
      error.code === 'ECONNREFUSED' ||
      error.code === 'ECONNRESET' ||
      error.code === 'EPIPE' ||
      error.code === 'ETIMEDOUT')
  );
}

function runtimeStartupFailureData(error: unknown): Readonly<Record<string, unknown>> {
  const code =
    error !== null && typeof error === 'object' && 'code' in error
      ? (error as { readonly code?: unknown }).code
      : undefined;
  return {
    failure: error,
    errorType: error instanceof Error ? error.name : typeof error,
    ...(typeof code === 'string' || typeof code === 'number' ? { errorCode: code } : {}),
  };
}

function runtimeIdentityTimingData(
  identity: RuntimeIdentity,
  now = Date.now(),
): Readonly<Record<string, unknown>> {
  const startedAt = Date.parse(identity.startedAt);
  return {
    runtimeId: identity.runtimeId,
    mode: identity.mode,
    profile: identity.profile,
    version: identity.version,
    ...(identity.isolation === undefined ? {} : { isolation: identity.isolation }),
    ...(Number.isFinite(startedAt) ? { runtimeAgeMs: Math.max(0, now - startedAt) } : {}),
  };
}

function projectRuntimeWorkflow(snapshot: unknown): WorkflowRunT | undefined {
  const base = workflowProcessSnapshotSchema.safeParse(snapshot);
  if (!base.success) return undefined;
  const metadata = base.data.hostMetadata;
  const candidate = {
    ...base.data,
    // The published Product Client exposes pause/resume/stop, but no Host rename/delete.
    managementCapabilities: { rename: false, delete: false },
    resultSource: 'session',
    ...(metadata?.sessionId ? { sessionId: metadata.sessionId } : {}),
    ...(metadata?.surface === 'code' || metadata?.surface === 'partner'
      ? { surface: metadata.surface }
      : {}),
    ...(metadata?.projectRoot ? { projectRoot: metadata.projectRoot } : {}),
  };
  const parsed = workflowRunSchema.safeParse(candidate);
  return parsed.success ? parsed.data : undefined;
}

async function createPublishedRuntime(
  options: SpaceRuntimeConnectOptions,
): Promise<KodaXDaemonRuntime> {
  const sdk = await import('@kodax-ai/kodax/runtime');
  assertSpaceRuntimeSdkRequiredCapabilities(sdk);
  const { autoStart, endpoint, transport, ...startup } = options;
  return withDarwinRuntimeDaemonTmpdir(process.platform, () =>
    autoStart
      ? sdk.ensureKodaXRuntime(startup)
      : sdk.connectKodaXRuntime({ ...startup, endpoint, transport }),
  );
}

export function assertSpaceRuntimeSdkRequiredCapabilities(sdk: {
  readonly KODAX_RUNTIME_SDK_CAPABILITIES?: {
    readonly actorSettlementConvergence?: number;
    readonly conversationHistory?: number;
    readonly crashOutcomeModel?: number;
    readonly daemonOrphanExit?: number;
    readonly daemonShutdownVerification?: number;
    readonly effectiveConfig?: number;
    readonly liveOutputSegments?: number;
    readonly managedRunDurability?: number;
    readonly productClient?: number;
    readonly productInputRecovery?: number;
    readonly productExecutionModeConstraint?: number;
    readonly productHistoryLocation?: number;
    readonly productHistoryTurnResolution?: number;
    readonly sessionDrafts?: number;
    readonly runtimeEventCoalescing?: number;
    readonly runtimeAutoModeGuardrail?: number;
    readonly sandboxRuntime?: number;

    readonly sharedSessionSettings?: number;
  };
}): void {
  const capabilities = sdk.KODAX_RUNTIME_SDK_CAPABILITIES;
  const missing = [
    ...(capabilities?.actorSettlementConvergence === 3 ? [] : ['actorSettlementConvergence v3']),
    ...(capabilities?.conversationHistory === 2 ? [] : ['conversationHistory v2']),
    ...(capabilities?.crashOutcomeModel === 2 ? [] : ['crashOutcomeModel v2']),
    ...(capabilities?.daemonOrphanExit === 1 ? [] : ['daemonOrphanExit v1']),
    ...(capabilities?.daemonShutdownVerification === 1 ? [] : ['daemonShutdownVerification v1']),
    ...(capabilities?.effectiveConfig === 1 ? [] : ['effectiveConfig v1']),
    ...(capabilities?.liveOutputSegments === 1 ? [] : ['liveOutputSegments v1']),
    ...(capabilities?.managedRunDurability === 1 ? [] : ['managedRunDurability v1']),
    ...(capabilities?.productClient === 1 ? [] : ['productClient v1']),
    ...(capabilities?.productInputRecovery === 1 ? [] : ['productInputRecovery v1']),
    ...(capabilities?.productExecutionModeConstraint === 1
      ? []
      : ['productExecutionModeConstraint v1']),
    ...((capabilities?.productHistoryLocation ?? 0) >= 2 ? [] : ['productHistoryLocation v2']),
    ...((capabilities?.productHistoryTurnResolution ?? 0) >= 2
      ? []
      : ['productHistoryTurnResolution v2']),
    ...(capabilities?.sessionDrafts === 1 ? [] : ['sessionDrafts v1']),
    ...(capabilities?.runtimeEventCoalescing === 1 ? [] : ['runtimeEventCoalescing v1']),
    ...((capabilities?.runtimeAutoModeGuardrail ?? 0) >= 6 ? [] : ['runtimeAutoModeGuardrail v6']),
    ...((capabilities?.sandboxRuntime ?? 0) >= 11 ? [] : ['sandboxRuntime v11']),

    ...((capabilities?.sharedSessionSettings ?? 0) >= 2 ? [] : ['sharedSessionSettings v2']),
  ];
  if (missing.length > 0) {
    throw new Error(
      `The installed KodaX SDK does not support ${missing.join(' and ')}. ` +
        'Install a compatible Registry package before starting Coder.',
    );
  }
}

const publishedRuntimeOwnerControl: RuntimeOwnerControl = {
  async acquireInline() {
    throw new Error('This KodaX SDK retired the legacy inline Coder owner. Use the Runtime Host.');
  },
  async getState(input) {
    const sdk = await import('@kodax-ai/kodax/runtime');
    return sdk.getKodaXRuntimeOwnerState({ homeDir: input.homeDir });
  },
  async enableDaemon() {
    throw new Error(
      'This KodaX SDK retired manual owner transitions. Restart with the Runtime Host.',
    );
  },
};

function capability(
  id: string,
  support: RuntimeCapabilitySupport,
  owner: RuntimeCapabilityOwner,
  reason?: string,
): RuntimeHostCapability {
  return { id, support, owner, ...(reason !== undefined ? { reason } : {}) };
}

function capabilitiesFor(mode: RuntimeHostMode, state: RuntimeHostState): RuntimeHostCapability[] {
  if ((mode === 'legacy' || state === 'legacy') && state !== 'failed' && state !== 'closed') {
    return [
      capability('runtime.host', 'partial', 'legacy', 'Internal rollback path selected.'),
      capability('runtime.sessions', 'partial', 'legacy'),
      capability('runtime.runs', 'partial', 'legacy'),
      capability('runtime.events', 'partial', 'legacy'),
      capability('runtime.permissions', 'supported', 'space-bridge'),
      capability('runtime.workflows', 'partial', 'space-bridge'),
      capability('runtime.mcp', 'partial', 'space-bridge'),
      capability('runtime.externalAgents', 'partial', 'space-bridge'),
      capability('runtime.worker', 'unavailable', 'unavailable', 'v0.1.31 is inline-first.'),
      capability(
        'runtime.daemon',
        'unavailable',
        'unavailable',
        'v0.1.31 does not attach to a daemon.',
      ),
    ];
  }
  if (state === 'failed') {
    return [
      capability(
        'runtime.host',
        'unavailable',
        'unavailable',
        'Coder daemon initialization failed; inline Coder fallback is intentionally disabled.',
      ),
      capability('runtime.sessions', 'unavailable', 'unavailable'),
      capability('runtime.runs', 'unavailable', 'unavailable'),
      capability('runtime.events', 'unavailable', 'unavailable'),
      capability('runtime.permissions', 'supported', 'space-bridge'),
      capability('runtime.workflows', 'partial', 'space-bridge'),
      capability('runtime.mcp', 'partial', 'space-bridge'),
      capability('runtime.externalAgents', 'partial', 'space-bridge'),
      capability('runtime.worker', 'unavailable', 'unavailable'),
      capability('runtime.daemon', 'unavailable', 'unavailable'),
    ];
  }
  if (state === 'closed') {
    return [
      capability('runtime.host', 'unavailable', 'unavailable', `Runtime host is ${state}.`),
      capability('runtime.sessions', 'unavailable', 'unavailable'),
      capability('runtime.runs', 'unavailable', 'unavailable'),
      capability('runtime.events', 'unavailable', 'unavailable'),
      capability('runtime.permissions', 'supported', 'space-bridge'),
      capability('runtime.workflows', 'partial', 'space-bridge'),
      capability('runtime.mcp', 'partial', 'space-bridge'),
      capability('runtime.externalAgents', 'partial', 'space-bridge'),
      capability('runtime.worker', 'unavailable', 'unavailable'),
      capability('runtime.daemon', 'unavailable', 'unavailable'),
    ];
  }
  const runtimeReady = state === 'ready';
  return [
    capability('runtime.host', runtimeReady ? 'supported' : 'partial', 'runtime'),
    capability(
      'runtime.sessions',
      'partial',
      'space-bridge',
      'Runtime owns transcript, compact, fork, and rewind; Space retains compatible list, resume, title, and delete projections.',
    ),
    capability('runtime.runs', runtimeReady ? 'supported' : 'partial', 'runtime'),
    capability('runtime.events', runtimeReady ? 'supported' : 'partial', 'runtime'),
    capability('runtime.permissions', runtimeReady ? 'supported' : 'partial', 'runtime'),
    capability(
      'runtime.workflows',
      'partial',
      'space-bridge',
      'The shared Host owns single-use execution, progress and final Session responses; Space provides the launcher and presentation.',
    ),
    capability(
      'runtime.catalog',
      'partial',
      'space-bridge',
      'Runtime catalog is available, while existing Space provider and command projections remain authoritative.',
    ),
    capability(
      'runtime.mcp',
      'partial',
      'runtime',
      'The shared Host owns MCP activation, processes and logs.',
    ),
    capability(
      'runtime.artifacts',
      'partial',
      'space-bridge',
      'Space owns product artifact stores and binds its host tools only to Space-started runs.',
    ),
    capability(
      'runtime.externalAgents',
      'partial',
      'runtime',
      'The Coder daemon owns configured A2A agents; Space retains its Reference executor plane as a reviewed host provider for Partner and compatibility actions.',
    ),
    capability(
      'runtime.worker',
      'unavailable',
      'unavailable',
      'Function-valued Runtime injection is retired; public Host tool leases and Actor services remain available.',
    ),
    capability(
      'runtime.daemon',
      runtimeReady ? 'supported' : 'partial',
      'runtime',
      'Coder and Partner use the same independent shared Host.',
    ),
  ];
}

export class RuntimeSessionIdentityConflictError extends Error {
  readonly code = 'session_identity_conflict' as const;

  constructor(sessionId: string, reason: string) {
    super(`Runtime Session identity conflict for ${sessionId}: ${reason}`);
    this.name = 'RuntimeSessionIdentityConflictError';
  }
}

function canonicalRuntimeProjectRoot(projectRoot: string): string {
  return canonProjectRoot(path.resolve(projectRoot), process.platform === 'win32');
}

function assertRuntimeSessionIdentity(
  session: RuntimeSession,
  expected: {
    readonly sessionId: string;
    readonly projectRoot?: string;
    readonly surface?: RuntimeSessionIdentity['surface'];
  },
): void {
  if (session.id !== expected.sessionId) {
    throw new RuntimeSessionIdentityConflictError(
      expected.sessionId,
      `Runtime returned Session ${session.id}.`,
    );
  }
  if (
    expected.surface !== undefined &&
    (isPartnerRuntimeSessionIdentity(session) ? 'partner' : 'code') !== expected.surface
  ) {
    throw new RuntimeSessionIdentityConflictError(
      expected.sessionId,
      'Session surface does not match the trusted Space identity.',
    );
  }
  if (expected.projectRoot === undefined) return;

  const workspaceRoot =
    typeof session.workspaceRoot === 'string' && session.workspaceRoot.trim().length > 0
      ? session.workspaceRoot
      : undefined;
  const gitRoot =
    typeof session.gitRoot === 'string' && session.gitRoot.trim().length > 0
      ? session.gitRoot
      : undefined;
  const observedRoot = workspaceRoot ?? gitRoot;
  if (observedRoot === undefined) {
    throw new RuntimeSessionIdentityConflictError(
      expected.sessionId,
      'the persisted Runtime Session has no workspaceRoot or gitRoot.',
    );
  }

  const canonicalExpected = canonicalRuntimeProjectRoot(expected.projectRoot);
  if (canonicalRuntimeProjectRoot(observedRoot) !== canonicalExpected) {
    const field = workspaceRoot !== undefined ? 'workspaceRoot' : 'gitRoot';
    throw new RuntimeSessionIdentityConflictError(
      expected.sessionId,
      `${field} ${observedRoot} does not match projectRoot ${expected.projectRoot}.`,
    );
  }
}

function isSessionSettingsRevisionConflict(error: unknown): boolean {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? (error as { code?: unknown }).code
      : undefined;
  if (code === 'revision_conflict') return true;
  return /(?:session settings revision .* stale|revision[_ ]conflict)/i.test(
    error instanceof Error ? error.message : String(error),
  );
}

class RuntimeInitializationAuthorityLostError extends Error {
  constructor() {
    super('Coder daemon authority changed before Runtime initialization completed.');
    this.name = 'RuntimeInitializationAuthorityLostError';
  }
}

function isReconnectableFailure(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === 'object' &&
    'reconnectable' in error &&
    error.reconnectable === true
  );
}

function isRuntimeDaemonDisconnectFailure(error: unknown): error is {
  readonly code: 'protocol_closed' | 'transport_error' | 'invalid_frame' | 'client_closed';
  readonly connectionId: string;
  readonly reconnectable: boolean;
} {
  if (error === null || typeof error !== 'object' || !('code' in error)) return false;
  const code = error.code;
  return (
    (code === 'protocol_closed' ||
      code === 'transport_error' ||
      code === 'invalid_frame' ||
      code === 'client_closed') &&
    'connectionId' in error &&
    typeof error.connectionId === 'string' &&
    error.connectionId.length > 0 &&
    'reconnectable' in error &&
    typeof error.reconnectable === 'boolean'
  );
}

function runtimeFailureKind(value: unknown) {
  const parsed = spaceRuntimeRunFailureKindSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

function isReconnectableInitializationFailure(error: unknown): boolean {
  return error instanceof RuntimeInitializationAuthorityLostError || isReconnectableFailure(error);
}

function isDaemonEnsureRecoveryFailure(error: unknown): boolean {
  return (
    isTransientDaemonHealthFailure(error) ||
    isRetryableDaemonStartupFailure(error) ||
    isTransientDaemonConnectFailure(error)
  );
}

function isRunRecoveryInitializationFailure(error: unknown): boolean {
  return isReconnectableInitializationFailure(error) || isDaemonEnsureRecoveryFailure(error);
}

function isReconnectableRunTransportLoss(error: unknown): boolean {
  return isRuntimeDaemonDisconnectFailure(error) && error.reconnectable;
}

/** SDK rc.6: the daemon failed only this oversized response; the connection stays up. */
function isResponseTooLarge(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === 'object' &&
    'code' in error &&
    error.code === 'response_too_large'
  );
}

/**
 * A Run result too large for one frame settles from the small status instead of awaiting again:
 * Space reads only the phase and terminal fact. rc.6 rejects just the response
 * (`response_too_large`); an older Host disconnects the shared transport (`invalid_frame`) and
 * keeps the result in memory, so awaiting it again would disconnect every reconnect.
 */
function settledRunFromStatus(
  failure: unknown,
  status: RuntimeRunStatus,
): RuntimeRunResult | undefined {
  const oversized =
    isResponseTooLarge(failure) ||
    (isRuntimeDaemonDisconnectFailure(failure) && failure.code === 'invalid_frame');
  if (!oversized || !status.terminal) return;
  const { runId, sessionId, phase, terminal } = status;
  return { runId, sessionId, phase, terminal };
}

export class RuntimeHostAdapter {
  private readonly productCredentialLeases = new Map<
    string,
    Promise<{
      readonly id: string;
      readonly broker: RuntimeScopedCredentialBroker;
      readonly providers: readonly string[];
    }>
  >();
  private productRuntimeId: string | undefined;
  private productClientInstanceId: string | undefined;
  private readonly inputAuthorizationStore: RuntimeInputAuthorizationStore;
  private readonly productRunAuthorizations = new Map<
    string,
    Awaited<ReturnType<KodaXClientHostAuthorization>>
  >();
  private workflowConcurrency:
    | { readonly runtimeId: string; readonly maxConcurrency: number }
    | undefined;
  private readonly productLeaseAttachments = new WeakMap<object, Set<string>>();
  private mode: RuntimeHostMode;
  private readonly profileRoot: string;
  private readonly runtimeHomeDir: string | undefined;
  private readonly autoModeDefaultsResolver: () => Promise<KodaxAutoModeDefaults>;
  private readonly runtimeFactory: RuntimeFactory;
  private readonly identityStore: RuntimeIdentityStoreLike;
  private readonly projectionController: RuntimeProjectionController;
  private readonly push: RuntimeProjectionPush;
  private readonly credentialResolver: RuntimeProviderCredentialResolver;
  private readonly unsubscribeCredentialInvalidation: () => void;
  private readonly credentialProvidersResolver: () => Promise<readonly string[]>;
  private readonly ownerControl: RuntimeOwnerControl;
  private readonly idleDaemonStop: () => Promise<SafeDaemonStopResult>;
  private readonly runtimeExitSettler: RuntimeExitSettler | undefined;
  private readonly integrationHealthPollMs: number;
  private readonly startupTimingFactory: RuntimeStartupTimingFactory;
  private state: RuntimeHostState = 'uninitialized';
  private runtime: KodaXDaemonRuntime | null = null;
  private closingRuntime: KodaXDaemonRuntime | null = null;
  private initializePromise: Promise<void> | null = null;
  private startupAbort: AbortController | undefined;
  private startupPausedForExit = false;
  private startupAttempt = 0;
  private closePromise: Promise<void> | null = null;
  private lastError: string | undefined;
  private startupOwnerPolicyFailure: string | undefined;
  private runtimeReadyRevision = 0;
  private readonly runtimeReadyObservers = new Set<(revision: number) => void>();
  private clientExitSettlement: Promise<RuntimeExitSettlement> | undefined;
  private startupExitSettlement: Promise<RuntimeExitSettlement> | undefined;
  /** Exact Run identities accepted through this Space process, retained for child-workflow provenance. */
  private readonly spaceOwnedRunIds = new Set<string>();
  /** Exact Runtime Agent turn identities started through this Space process. */
  private readonly spaceOwnedAgentTurns = new Set<string>();
  private readonly activeRuns = new Map<string, string>();
  private readonly observations = new Map<string, RuntimeSessionObservationState>();
  private readonly productViews = new Map<string, SessionProductView>();
  private readonly childAgentLive = new Map<string, AgentChildLiveT[]>();
  private readonly childAgentLiveTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private foregroundObservationSessionId: string | undefined;
  private foregroundObservationRequest = 0;
  private readonly queueRebindAttempts = new WeakMap<RuntimeSessionObservationState, Set<string>>();
  private readonly queueRebindTasks = new Map<
    string,
    {
      readonly runtime: KodaXDaemonRuntime;
      readonly state: RuntimeSessionObservationState;
      dirty: boolean;
      task: Promise<void>;
    }
  >();
  private readonly confirmedPromotedViews = new WeakMap<KodaXDaemonRuntime, Set<string>>();
  private readonly observationPromises = new Map<string, Promise<void>>();
  private readonly observationOpenQueues = new WeakMap<KodaXDaemonRuntime, Promise<void>>();
  private readonly persistedIdentityTokens = new Map<string, string>();
  private readonly sessionSurfaces = new Map<string, RuntimeSessionIdentity['surface']>();
  /** Exact out-of-page Run generations whose persisted Session was verified for its trusted product surface. */
  private readonly verifiedOutOfPageSessionRuns = new Map<string, ReadonlySet<string>>();
  /** Exact out-of-page Run generations rejected by an authoritative Partner identity. */
  private readonly rejectedOutOfPageSessionRuns = new Map<string, ReadonlySet<string>>();
  private readonly outOfPageVerificationWarnings = new Set<string>();
  /** Recent Coder membership plus independently verified out-of-page active Run Sessions. */
  private runtimeSessionIds = new Set<string>();
  private readonly liveProjectionRevisions = new Map<
    string,
    { readonly runtimeId: string; readonly revision: number }
  >();
  private runtimeProfileSnapshotPromise: Promise<SpaceRuntimeProfileProjectionT> | null = null;
  private readonly ensureSessionPromises = new Map<
    string,
    { readonly identityKey: string; readonly promise: Promise<boolean> }
  >();
  /** Only explicit draft admissions can skip persisted history before their first saved input. */
  private readonly unsentDrafts = new Map<string, string>();
  /** One immutable full-history materialization per Session at a time; never a stale result cache. */
  private readonly transcriptPromises = new Map<
    string,
    { readonly token: symbol; readonly promise: Promise<RuntimeTranscript | null> }
  >();
  /** One SDK-owned ordinary-conversation materialization per Session at a time. */
  private readonly conversationPromises = new Map<
    string,
    { readonly token: symbol; readonly promise: Promise<RuntimeConversationHistory | null> }
  >();
  private readonly transcriptGenerations = new Map<string, number>();
  private readonly desiredObservations = new Set<string>();
  /** Keep the live observer through authorization and the owner's admission ACK. */
  private readonly pendingRunAdmissionsBySession = new Map<string, number>();
  private readonly acceptedInputObservationDemands = new Map<string, Map<string, string>>();
  /** Context compactions can outlive an individual Run terminal event. */
  private readonly activeCompactionsBySession = new Map<string, Set<string>>();
  /** Space-issued compact() calls whose command promise has not settled on this connection. */
  private readonly localCompactionCallsBySession = new Map<string, number>();
  private readonly actorObservations = new Map<string, RuntimeActorObservationState>();
  private readonly actorSnapshots = new Map<string, AgentActorTreeSnapshotT>();
  private readonly actorSnapshotPromises = new Map<
    string,
    {
      readonly runtime: KodaXDaemonRuntime;
      readonly token: symbol;
      readonly promise: Promise<AgentActorTreeSnapshotT>;
    }
  >();
  private readonly settingsUpdateLocks = new Map<string, Promise<void>>();
  private readonly runProviders = new Map<string, string>();
  /** Persisted compaction entries already projected into the live transcript in this process. */
  private readonly projectedCompactionEntries = new Map<string, Set<string>>();
  /** Stable Runtime finish-event identities already represented by a live provisional boundary. */
  private readonly projectedCompactionEvents = new Map<string, Set<string>>();
  /** Finish events whose provisional row has already been bound to a durable transcript entry. */
  private readonly resolvedCompactionEvents = new Map<string, Set<string>>();
  /** Background durable-entry binding, deliberately outside each observation's event queue. */
  private readonly compactionProjectionTasks = new Map<string, Promise<void>>();
  /** Next canonical user ordinal, but only for root turns observed from turn.started. */
  private readonly nextUserOrdinalByTurnId = new Map<string, number>();
  private readonly continuationCredentialLeases = new Map<string, string>();
  private readonly credentialLeases = new Map<string, SpaceCredentialLeaseBinding>();
  private readonly continuationPrompts = new Map<
    string,
    { readonly sessionId: string; readonly content: string }
  >();
  private profileRevision = 0;
  private readonly profileCursors = new Map<string, number>();
  private readonly profileRefreshQueues = new WeakMap<KodaXDaemonRuntime, Promise<void>>();
  private readonly scheduledProfileRefreshes = new WeakMap<
    KodaXDaemonRuntime,
    { cursor: number; version: number }
  >();
  private hostToolLeaseId: string | undefined;
  private readonly hostToolLeaseIds = new Set<string>();
  private readonly hostToolAttachments = new WeakMap<
    KodaXDaemonRuntime['hostTools'],
    Set<string>
  >();
  private connectionSubscription: RuntimeSubscription | undefined;
  private workflowSubscription: RuntimeSubscription | undefined;
  private workflowRetryTimer: ReturnType<typeof setTimeout> | undefined;
  private workflowWatchGeneration = 0;
  private workflowEventRevision = 0;
  private workflowRetryAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly runRecoveryWaiters = new Set<{
    readonly resolve: () => void;
    readonly reject: (error: Error) => void;
  }>();
  private integrationHealthPollTimer: ReturnType<typeof setTimeout> | undefined;
  private integrationHealthPollRuntime: KodaXDaemonRuntime | undefined;
  private integrationHealth: RuntimeDaemonManagementState['integrations'];
  private integrationHealthFingerprint = '';
  private integrationHealthPollWarningShown = false;
  private profileRefreshFailureWarningShown = false;
  private reconnectAttempt = 0;
  private consecutiveStartupFailures = 0;
  /** Fast retries used up: UI shows the failure and Retry; only the slow timer keeps trying. */
  private startupRetryExhausted = false;
  private slowRetryBaseMs = 30_000;
  private readonly runtimeEventParser?: RuntimeEventParser;
  private inlineOwner: RuntimeInlineOwnerHandle | undefined;
  /**
   * True after an owner transition starts and until it is either compensated
   * back to a usable host or the process restarts. Runtime initialization,
   * reconnect, and health polling must never create fresh daemon activity in
   * this window.
   */
  private rollbackInProgress = false;
  private clientVersion = '0.0.0-dev';

  constructor(options: RuntimeHostAdapterOptions = {}) {
    this.mode = options.mode ?? resolveRuntimeHostMode(process.env.KODAX_SPACE_RUNTIME_HOST);
    this.profileRoot = path.resolve(options.profileRoot ?? getKodaxDir());
    this.runtimeHomeDir =
      options.runtimeHomeDir === undefined ? undefined : path.resolve(options.runtimeHomeDir);
    this.autoModeDefaultsResolver = options.autoModeDefaultsResolver ?? loadKodaxAutoModeDefaults;
    this.runtimeFactory = options.runtimeFactory ?? createPublishedRuntime;
    this.identityStore =
      options.identityStore ??
      new RuntimeClientIdentityStore(
        path.join(this.profileRoot, 'space', 'runtime-client-identity.json'),
      );
    this.inputAuthorizationStore =
      options.inputAuthorizationStore ??
      new RuntimeInputAuthorizationStore(
        options.runtimeFactory
          ? undefined
          : path.join(this.profileRoot, 'space', 'input-authorizations'),
      );
    this.projectionController = options.projectionController ?? createPendingSdkRuntimeProjection();
    this.push = options.push ?? (() => undefined);
    this.runtimeEventParser = options.runtimeEventParser;
    this.ownerControl = options.ownerControl ?? publishedRuntimeOwnerControl;
    this.idleDaemonStop = options.idleDaemonStop ?? (() => stopCoderDaemonWhenSafe());
    this.runtimeExitSettler =
      options.runtimeExitSettler === undefined
        ? (input) => this.settlePublishedRuntimeExit(input)
        : (options.runtimeExitSettler ?? undefined);
    this.integrationHealthPollMs =
      options.integrationHealthPollMs ?? (options.runtimeFactory === undefined ? 2_000 : 0);
    this.startupTimingFactory =
      options.startupTimingFactory ??
      ((scope) => createRuntimeStartupTiming(scope, { reportSlowOrFailed: true }));
    this.credentialResolver = options.credentialResolver ?? readProviderCredential;
    this.unsubscribeCredentialInvalidation =
      this.credentialResolver === readProviderCredential
        ? onProviderCredentialInvalidation((provider) => this.invalidateProviderLeases(provider))
        : () => undefined;
    this.credentialProvidersResolver =
      options.credentialProvidersResolver ??
      (options.credentialResolver ? async () => [] : listKnownProviderIds);
  }

  selectedHost(): RuntimeHostMode {
    return this.mode;
  }

  configureStartupMode(mode: RuntimeHostMode): void {
    if (this.state !== 'uninitialized' || this.initializePromise !== null) {
      throw new Error('Coder startup mode can only be configured before initialization.');
    }
    this.mode = mode;
  }

  /**
   * Reconcile the persisted Space preference with the SDK owner policy before
   * any Runtime connection is created. Mode switches intentionally order their
   * two durable writes so the Space setting is authoritative after a crash:
   * daemon preference + unowned inline policy is safely completed here.
   */
  async reconcileStartupOwnerPolicy(): Promise<void> {
    if (this.state !== 'uninitialized' || this.initializePromise !== null) {
      throw new Error('Coder owner policy can only be reconciled before initialization.');
    }
    // The SDK launcher owns the one-way historical owner migration. Space never rewrites policy.
    if (this.ownerControl === publishedRuntimeOwnerControl) return;
    const timing = this.startupTimingFactory('runtime-owner-policy');
    timing.mark('reconcile', 'start', { selectedHost: this.mode });
    if (this.mode !== 'runtime') {
      timing.mark('reconcile', 'skipped', { reason: 'legacy-host-selected' });
      this.startupOwnerPolicyFailure = undefined;
      return;
    }
    let activeStage = 'owner_state_read';
    try {
      const ownerState = await this.ownerControl.getState({
        ...this.runtimeOwnerTarget(),
      });
      const ownerCreatedAt = ownerState.owner ? Date.parse(ownerState.owner.createdAt) : Number.NaN;
      timing.mark(activeStage, 'complete', {
        ownerStatus: ownerState.ownerStatus,
        policyMode: ownerState.policy.mode,
        policyRevision: ownerState.policy.revision,
        ...(ownerState.owner?.kind === undefined ? {} : { ownerKind: ownerState.owner.kind }),
        ...(ownerState.owner === null ? {} : { ownerPid: ownerState.owner.pid }),
        ...(Number.isFinite(ownerCreatedAt)
          ? { ownerAgeMs: Math.max(0, Date.now() - ownerCreatedAt) }
          : {}),
      });
      activeStage = 'owner_policy_validate';
      if (ownerState.ownerStatus === 'unreadable') {
        throw new Error('Coder owner state is unreadable; refusing startup policy recovery.');
      }
      if (ownerState.policy.mode !== 'inline') {
        this.startupOwnerPolicyFailure = undefined;
        timing.mark('reconcile', 'complete', { policyChanged: false });
        return;
      }
      activeStage = 'daemon_policy_enable';
      const policy = await this.ownerControl.enableDaemon({
        ...this.runtimeOwnerTarget(),
      });
      timing.mark(activeStage, 'complete', {
        policyMode: policy.mode,
        policyRevision: policy.revision,
      });
      this.startupOwnerPolicyFailure = undefined;
      timing.mark('reconcile', 'complete', { policyChanged: true });
    } catch (error: unknown) {
      timing.mark(activeStage, 'failed', runtimeStartupFailureData(error));
      const diagnostic = sanitizeDiagnosticError(error);
      this.startupOwnerPolicyFailure = diagnostic;
      this.lastError = diagnostic;
      this.state = 'failed';
      this.publishUnavailable('incompatible', diagnostic);
      throw error;
    }
  }

  isRuntimeSelected(): boolean {
    return this.mode === 'runtime';
  }

  hasReadyRuntime(): boolean {
    return this.mode === 'runtime' && this.state === 'ready' && this.runtime !== null;
  }

  subscribeRuntimeReady(observer: (revision: number) => void): () => void {
    this.runtimeReadyObservers.add(observer);
    const observedRevision = this.runtimeReadyRevision;
    if (observedRevision > 0 && this.hasReadyRuntime()) {
      queueMicrotask(() => {
        if (!this.runtimeReadyObservers.has(observer) || !this.hasReadyRuntime()) return;
        try {
          observer(observedRevision);
        } catch {
          // Readiness observers are best-effort host integrations. Runtime
          // authority must not be invalidated by a listener failure.
        }
      });
    }
    return () => {
      this.runtimeReadyObservers.delete(observer);
    };
  }

  hasLegacyOwner(): boolean {
    return this.mode === 'legacy' && this.state === 'legacy' && this.inlineOwner !== undefined;
  }

  async ensureLegacyOwner(): Promise<void> {
    if (this.mode !== 'legacy') {
      throw new Error('The inline Coder owner is available only in explicit legacy rollback mode.');
    }
    await this.initialize();
    if (!this.hasLegacyOwner()) {
      throw new Error('Space does not hold the required inline Coder owner fence.');
    }
  }

  snapshot(): RuntimeHostSnapshot {
    return {
      selectedHost: this.mode,
      state: this.state,
      ...(this.runtime !== null ? { identity: this.runtime.identity } : {}),
      ...(this.lastError !== undefined ? { error: this.lastError } : {}),
      capabilities: capabilitiesFor(this.mode, this.state),
    };
  }

  private createRuntimeConnectOptions(
    identity: RuntimeClientIdentity,
    autoStart: boolean,
  ): SpaceRuntimeConnectOptions {
    return {
      autoStart,
      ...(autoStart ? { daemonLifecycle: 'interactive' as const } : {}),
      ...(this.runtimeHomeDir !== undefined ? { homeDir: this.runtimeHomeDir } : {}),
      sessionsDir: path.join(this.profileRoot, 'sessions'),
      clientInfo: {
        name: identity.name,
        ...(identity.title !== undefined ? { title: identity.title } : {}),
        version: identity.version,
        instanceId: identity.instanceId,
        instanceSecret: identity.instanceSecret,
      },
      capabilities: {
        richEvents: true,
        permissionPrompts: true,
        contextDiagnostics: true,
      },
      requirements: {
        externalAgents: true,
        externalAgentAdmin: 1,
        actorControlPlane: 1,
        learningCenter: 1,
        skillLearningLoop: 1,
        a2aConfigReconciler: 1,

        sessionObservation: 1,
        afterTurnInput: 1,
        interruptInput: 1,
        askUserTransport: 1,
        permissionCas: 1,
        providerCredentialBroker: 2,
        providerCredentialConnectionBinding: 1,
        effectiveConfig: 1,
        runBoundHostTools: 2,
        coderOwnerFencing: 1,
        crashOutcomeModel: 2,
        coderFeatureMatrix: 1,
        sessionAdmission: 1,
        completeObservationSnapshot: 1,
        contextCompaction: 3,
        conversationHistory: 2,
        transcriptPaging: 1,
        transcriptSearch: 1,
        connectionLifecycle: 1,
        typedRuntimeEvents: 1,
        daemonSafeRunInput: 1,
        sharedSessionSettings: 2,
        durableRecoveryQueries: 1,
        daemonManagement: 1,
        managedRunDurability: 1,
        actorSettlementConvergence: 3,
        runtimeEventCoalescing: 1,
        sandboxRuntime: 11,
        productClient: 1,
        productInputRecovery: 1,
        productExecutionModeConstraint: 1,
        sessionDrafts: 1,
        productExecutionAuthorization: 2,
        productExecutionBinding: 1,
        sessionPromotion: 1,
        productActorAuthorization: 1,
        productHistoryBoundaries: 1,
        productHistoryLocation: 2,
        productHistoryTurnResolution: 2,
        productExitControl: 1,
        productExecutionFacts: 1,
        liveOutputSegments: 1,
        integrationConfigResilience: 1,
        runtimeAutoModeGuardrail: 6,
      },
    };
  }

  requestStartupRetry(): void {
    if (this.state === 'closed' || this.startupPausedForExit || this.rollbackInProgress) {
      throw new Error('Runtime startup is unavailable during shutdown or owner transition.');
    }
    if (this.initializePromise !== null || this.state === 'ready') return;
    this.startupRetryExhausted = false;
    this.consecutiveStartupFailures = 0;
    this.reconnectAttempt = 0;
    if (this.reconnectTimer !== undefined) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    // initialize records the complete failure and publishes availability; IPC
    // acknowledges admission immediately rather than waiting on a slow launch.
    void this.initialize(undefined, true).catch(() => undefined);
  }

  initialize(clientVersion?: string, autoStart = true, slowRetry = false): Promise<void> {
    const requestedClientVersion = clientVersion?.trim();
    if (requestedClientVersion) this.clientVersion = requestedClientVersion;
    if (this.rollbackInProgress) {
      return Promise.reject(
        new Error('Coder owner transition is in progress; Runtime initialization is blocked.'),
      );
    }
    if (this.startupOwnerPolicyFailure !== undefined) {
      return Promise.reject(
        new Error(
          `Coder owner policy reconciliation failed; Runtime initialization remains blocked: ${this.startupOwnerPolicyFailure}`,
        ),
      );
    }
    if (this.mode === 'legacy') {
      return this.initializeLegacyOwner();
    }
    if (this.state === 'ready') return Promise.resolve();
    if (this.state === 'closed') return Promise.reject(new Error('Runtime host is closed'));
    // Foreground callers must not spawn startups past the fast retries; only the slow timer may.
    if (this.startupRetryExhausted && !slowRetry)
      return Promise.reject(
        new Error('Automatic startup retries paused; use Retry startup to try again.'),
      );
    if (this.startupPausedForExit && this.initializePromise === null) {
      return Promise.reject(new Error('Runtime startup is paused for complete exit.'));
    }
    if (this.initializePromise !== null) return this.initializePromise;
    this.state = 'initializing';
    const startupAbort = new AbortController();
    this.startupAbort = startupAbort;
    const startupAttempt = ++this.startupAttempt;
    const version = this.clientVersion;
    let pendingRuntime: KodaXDaemonRuntime | null = null;
    let attachedHostToolLeaseId: string | undefined;
    const timing = this.startupTimingFactory('runtime-host-initialize');
    const launcherProgress: Array<{
      stage: ClientStartupProgress['stage'];
      reason?: string;
      phase?: string;
      changedAt: number;
    }> = [];
    let activeStage = 'identity_open';
    timing.mark('initialize', 'start', { selectedHost: this.mode });
    this.initializePromise = (
      this.runtimeFactory === createPublishedRuntime
        ? import('../providers/provider-storage.js').then((module) =>
            module.initializeProviderCredentialStorage(),
          )
        : Promise.resolve()
    )
      .then(() =>
        this.identityStore.openInstance({ name: 'kodax-space', title: 'KodaX Space', version }),
      )
      .then(async (identity) => {
        startupAbort.signal.throwIfAborted();
        this.productClientInstanceId = identity.instanceId;
        timing.mark(activeStage, 'complete');
        activeStage = 'runtime_factory_connect';
        const runtime = await this.runtimeFactory({
          ...this.createRuntimeConnectOptions(identity, autoStart),
          daemonStartupSignal: startupAbort.signal,
          onStartupProgress: (progress) => {
            if (this.startupAttempt !== startupAttempt || this.state !== 'initializing') return;
            const reason = progress.stage === 'waiting' ? progress.reason : undefined;
            const phase = progress.stage === 'initializing' ? progress.phase : undefined;
            const last = launcherProgress.at(-1);
            if (
              last?.stage !== progress.stage ||
              last?.reason !== reason ||
              last?.phase !== phase
            ) {
              if (launcherProgress.length === 16) launcherProgress.shift();
              launcherProgress.push({
                stage: progress.stage,
                ...(reason ? { reason } : {}),
                ...(phase ? { phase } : {}),
                changedAt: Date.now(),
              });
            }
            this.publishStartupProgress(progress, autoStart ? 'connecting' : 'reconnecting');
          },
        });
        timing.mark(activeStage, 'complete', {
          ...runtimeIdentityTimingData(runtime.identity),
          ...(launcherProgress.length > 0 ? { launcherProgress } : {}),
        });
        pendingRuntime = runtime;
        return runtime;
      })
      .then(async (runtime) => {
        // App shutdown can race the startup warm-up. Do not publish a ready
        // Runtime after close(), and make the just-created instance release itself.
        if ((this.state as RuntimeHostState) === 'closed') {
          await runtime.close();
          pendingRuntime = null;
          timing.mark('initialize', 'skipped', { reason: 'host-closed' });
          return;
        }
        activeStage = 'output_segment_projection_import';
        await initializeCoderDaemonProjectionSdk();
        timing.mark(activeStage, 'complete');
        activeStage = 'capability_validation';
        assertSpaceDaemonRequiredCapabilities(runtime);
        this.assertRequiredScopes(runtime);
        if (this.productRuntimeId !== runtime.identity.runtimeId) {
          this.productCredentialLeases.clear();
          this.productRunAuthorizations.clear();
          this.productRuntimeId = runtime.identity.runtimeId;
          this.hostToolLeaseId = undefined;
        }
        timing.mark(activeStage, 'complete');
        activeStage = 'host_tools_module_import';
        const { registerSpaceHostTools } = await import('./runtime/space-host-tools.js');
        timing.mark(activeStage, 'complete');
        activeStage = 'host_tools_register';
        let hostToolLease;
        if (this.hostToolLeaseId) {
          hostToolLease = await registerSpaceHostTools(runtime, this.hostToolLeaseId).catch(() =>
            registerSpaceHostTools(runtime),
          );
        } else {
          hostToolLease = await registerSpaceHostTools(runtime);
        }
        timing.mark(activeStage, 'complete', {
          resumedLease: this.hostToolLeaseId !== undefined,
        });
        attachedHostToolLeaseId = hostToolLease.id;
        if (this.state === 'closed') {
          await runtime.hostTools.revoke(hostToolLease.id).catch(() => false);
          await runtime.close();
          pendingRuntime = null;
          timing.mark('initialize', 'skipped', { reason: 'host-closed' });
          return;
        }
        this.hostToolLeaseId = hostToolLease.id;
        this.hostToolLeaseIds.add(hostToolLease.id);
        this.hostToolAttachments.set(runtime.hostTools, new Set([hostToolLease.id]));
        this.runtime = runtime;
        this.integrationHealth = undefined;
        this.integrationHealthFingerprint = '';
        activeStage = 'connection_validate';
        if (!runtime.connection) {
          throw new Error('Coder daemon did not expose the required connection lifecycle.');
        }
        const connection = runtime.connection.current();
        if (connection.state !== 'connected') {
          throw new Error(connection.reason ?? 'Coder daemon disconnected during initialization.');
        }
        timing.mark(activeStage, 'complete', { connectionState: connection.state });
        this.connectionSubscription?.close();
        activeStage = 'connection_subscription_ready';
        this.connectionSubscription = runtime.connection.subscribe((next) => {
          if (next.state !== 'disconnected') return;
          void this.handleConnectionLoss(
            runtime,
            new Error(next.reason ?? 'Coder daemon transport disconnected.'),
            next.reconnectable,
          );
        });
        await this.connectionSubscription.ready;
        timing.mark(activeStage, 'complete');
        this.workflowSubscription?.close();
        activeStage = 'workflow_subscription_ready';
        await this.openWorkflowObservation(runtime);
        timing.mark(activeStage, 'complete');
        this.state = 'ready';
        const workflowGeneration = this.workflowWatchGeneration;
        void this.synchronizeWorkflowObservation(runtime, workflowGeneration).catch((error) => {
          if (this.workflowWatchGeneration === workflowGeneration)
            this.retryWorkflowObservation(runtime, error);
        });
        this.lastError = undefined;
        if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
        this.reconnectTimer = undefined;
        this.reconnectAttempt = 0;
        this.consecutiveStartupFailures = 0;
        this.startupRetryExhausted = false;
        activeStage = 'credential_leases_resume';
        const credentialLeaseCount = this.credentialLeases.size;
        timing.mark(activeStage, 'complete', {
          requestedCount: credentialLeaseCount,
          background: true,
        });
        activeStage = 'profile_refresh';
        await this.refreshProfile(0);
        timing.mark(activeStage, 'complete');
        this.startIntegrationHealthPolling(runtime);
        activeStage = 'desired_observations_restore';
        timing.mark(activeStage, 'complete', {
          requestedCount: this.desiredObservations.size,
          background: true,
        });
        // Connection lifecycle callbacks can run while the post-attach warm-up
        // awaits credentials, profile reads, or desired observations. Never
        // publish readiness for an attachment that lost authority in that gap.
        if (this.runtime !== runtime || this.state !== 'ready') {
          pendingRuntime = null;
          throw new RuntimeInitializationAuthorityLostError();
        }
        pendingRuntime = null;
        this.resumeKnownCredentialLeases(runtime);
        void this.resumeProductCredentialLeases(runtime).catch((error: unknown) => {
          console.warn(
            '[runtime] product credential lease recovery failed:',
            sanitizeDiagnosticError(error),
          );
        });
        void this.restoreDesiredObservations(runtime);
        timing.mark('initialize', 'complete', runtimeIdentityTimingData(runtime.identity));
        this.initializePromise = null;
        this.runtimeReadyRevision += 1;
        const readyRevision = this.runtimeReadyRevision;
        for (const observer of [...this.runtimeReadyObservers]) {
          try {
            observer(readyRevision);
          } catch {
            // A host integration cannot revoke an otherwise authoritative
            // Runtime attachment by throwing from its observer.
          }
        }
        this.resolveRunRecoveryWaiters();
      })
      .catch(async (error: unknown) => {
        timing.mark(activeStage, startupAbort.signal.aborted ? 'skipped' : 'failed', {
          ...runtimeStartupFailureData(error),
          ...(launcherProgress.length > 0 ? { launcherProgress } : {}),
        });
        if (error instanceof RuntimeInitializationAuthorityLostError) {
          pendingRuntime = null;
          this.initializePromise = null;
          throw error;
        }
        const runtime = pendingRuntime;
        pendingRuntime = null;
        if (runtime) {
          this.stopIntegrationHealthPolling();
          this.connectionSubscription?.close();
          this.connectionSubscription = undefined;
          this.workflowSubscription?.close();
          this.workflowSubscription = undefined;
          if (attachedHostToolLeaseId) {
            await runtime.hostTools.revoke(attachedHostToolLeaseId).catch(() => false);
            this.hostToolLeaseIds.delete(attachedHostToolLeaseId);
          }
          await runtime.close().catch(() => undefined);
          if (this.runtime === runtime) this.runtime = null;
          if (this.hostToolLeaseId === attachedHostToolLeaseId) this.hostToolLeaseId = undefined;
        }
        this.initializePromise = null;
        if (this.state === 'closed') throw error;
        this.lastError = runtimeInitializationDiagnostic(error);
        const retryableFailure = isRunRecoveryInitializationFailure(error);
        if (!startupAbort.signal.aborted && isRetryableDaemonStartupFailure(error)) {
          this.consecutiveStartupFailures += 1;
          this.startupRetryExhausted = this.consecutiveStartupFailures >= 3;
        }
        this.state = startupAbort.signal.aborted ? 'uninitialized' : 'failed';
        this.publishUnavailable(
          this.startupRetryExhausted
            ? 'disconnected'
            : retryableFailure || startupAbort.signal.aborted
              ? 'reconnecting'
              : 'incompatible',
          this.lastError,
        );
        // Restart authority stays in the SDK. Retry transient attach/startup failures
        // with startup enabled when a missing or retiring Host may need replacement.
        if (retryableFailure || startupAbort.signal.aborted)
          this.scheduleReconnect(autoStart || isDaemonEnsureRecoveryFailure(error));
        if (this.startupRetryExhausted) this.rejectRunRecoveryWaiters(error);
        throw error;
      })
      .finally(() => {
        if (this.startupAbort === startupAbort) this.startupAbort = undefined;
      });
    return this.initializePromise;
  }

  private restoreDesiredObservations(runtime: KodaXDaemonRuntime): void {
    // Submit at most one background attachment at a time. sessions.observe() must stay serialized,
    // but eagerly filling that queue with every remembered Session makes a newly selected Session
    // wait behind the whole reconnect backlog. A foreground read can now enter after the one
    // attachment already in progress without making Runtime observation concurrent.
    void (async () => {
      for (const sessionId of [...this.desiredObservations]) {
        if (this.runtime !== runtime || this.state !== 'ready') return;
        await this.restoreDesiredObservation(runtime, sessionId);
      }
    })().catch((error: unknown) => {
      if (this.runtime === runtime && this.state === 'ready') {
        console.warn(
          `[runtime] desired observation recovery stopped: ${sanitizeDiagnosticError(error)}`,
        );
      }
    });
  }

  private async restoreDesiredObservation(
    runtime: KodaXDaemonRuntime,
    sessionId: string,
  ): Promise<void> {
    if (
      this.runtime !== runtime ||
      this.state !== 'ready' ||
      !this.desiredObservations.has(sessionId) ||
      this.observations.has(sessionId)
    )
      return;
    if (this.observationPromises.has(sessionId)) return;
    const pending = this.openObservation(sessionId, { attachedRuntime: runtime }).finally(() => {
      if (this.observationPromises.get(sessionId) === pending) {
        this.observationPromises.delete(sessionId);
      }
    });
    this.observationPromises.set(sessionId, pending);
    try {
      await pending;
      // Retirement may wait for a busy event queue to become stable. It must not hold the recovery
      // pump and thereby recreate cross-Session head-of-line blocking after the attach completed.
      void this.retireObservationWhenSettled(sessionId).catch((error: unknown) => {
        if (this.runtime === runtime && this.state === 'ready') {
          console.warn(
            `[runtime] restored observation retirement failed for ${sessionId}: ${sanitizeDiagnosticError(error)}`,
          );
        }
      });
    } catch (error: unknown) {
      const stillCurrent = this.runtime === runtime && this.state === 'ready';
      // A retired attachment is expected to reject its pending restoration. Its result has no
      // authority over either the replacement Runtime's desired bit or user-facing diagnostics.
      if (!stillCurrent) return;
      if (isSessionNotFoundError(error)) this.desiredObservations.delete(sessionId);
      else {
        console.warn(
          `[runtime] could not restore observation for ${sessionId}: ${sanitizeDiagnosticError(error)}`,
        );
      }
    }
  }

  private initializeLegacyOwner(): Promise<void> {
    if (this.state === 'legacy') return Promise.resolve();
    if (this.state === 'closed') return Promise.reject(new Error('Runtime host is closed'));
    if (this.initializePromise !== null) return this.initializePromise;
    this.state = 'initializing';
    this.initializePromise = this.ownerControl
      .acquireInline({
        ...this.runtimeOwnerTarget(),
        enableRollback: true,
      })
      .then((owner) => {
        if (this.state === 'closed') {
          owner.close();
          return;
        }
        this.inlineOwner = owner;
        this.state = 'legacy';
        this.lastError = undefined;
      })
      .catch((error: unknown) => {
        this.initializePromise = null;
        if (this.state === 'closed') throw error;
        this.state = 'failed';
        this.lastError = sanitizeDiagnosticError(error);
        throw error;
      });
    return this.initializePromise;
  }

  private async handleConnectionLoss(
    attached: KodaXDaemonRuntime,
    error: unknown,
    reconnectable = true,
  ): Promise<void> {
    if (this.state === 'closed' || this.runtime !== attached) return;
    const initializationInProgress = this.initializePromise !== null;
    this.stopIntegrationHealthPolling();
    if (this.runtime) this.productBindingLeases.delete(this.runtime.executionBindings);
    this.connectionSubscription?.close();
    this.connectionSubscription = undefined;
    this.workflowWatchGeneration++;
    if (this.workflowRetryTimer) clearTimeout(this.workflowRetryTimer);
    this.workflowRetryTimer = undefined;
    this.workflowSubscription?.close();
    this.workflowSubscription = undefined;
    this.lastError = sanitizeDiagnosticError(error);
    this.publishUnavailable('reconnecting', this.lastError);
    for (const state of this.observations.values()) state.observation.close();
    this.observations.clear();
    this.observationPromises.clear();
    this.transcriptPromises.clear();
    this.conversationPromises.clear();
    this.transcriptGenerations.clear();
    this.runtimeProfileSnapshotPromise = null;
    this.runtimeSessionIds.clear();
    this.verifiedOutOfPageSessionRuns.clear();
    this.rejectedOutOfPageSessionRuns.clear();
    this.outOfPageVerificationWarnings.clear();
    this.integrationHealth = undefined;
    this.integrationHealthFingerprint = '';
    this.stopAllActorObservations();
    this.actorSnapshotPromises.clear();
    // Lease attachment is connection-scoped even though the stable lease IDs
    // survive in the daemon. Rebuild this set only from successful resume calls
    // on the replacement connection.
    this.hostToolLeaseIds.clear();
    this.runtime = null;
    this.activeRuns.clear();
    // Compaction demand is derived from one connection's ordered event stream.
    // A disconnect can lose the matching `ended` event; retaining that bit would
    // prevent a fresh terminal snapshot from ever retiring the observation.
    // In-flight local compaction calls fail/reconcile through their own promise,
    // while a replacement observation rebuilds demand from its authoritative
    // snapshot and newly delivered events.
    this.activeCompactionsBySession.clear();
    this.localCompactionCallsBySession.clear();
    // User ordinals are inferred only within one observed daemon connection.
    // A reconnect may miss delivery events from the disconnected interval, so
    // retaining these counters would turn an unprovable ordinal into a false
    // strong identity and could fold two distinct user boundaries together.
    this.nextUserOrdinalByTurnId.clear();
    // Keep an in-flight initialization promise as the single-flight fence until
    // its final authority check rejects. A fully initialized attachment clears
    // this promise before publishing readiness, so ordinary reconnects remain
    // free to start a new attempt immediately.
    if (!initializationInProgress) this.initializePromise = null;
    this.state = reconnectable ? 'uninitialized' : 'failed';
    await attached.close().catch(() => undefined);
    if (this.rollbackInProgress) {
      this.enterClosedState();
      return;
    }
    if (reconnectable) this.scheduleReconnect();
    else {
      this.publishUnavailable('disconnected', this.lastError);
    }
  }

  private scheduleReconnect(ensureHost = false): void {
    if (this.state === 'closed' || this.rollbackInProgress || this.startupPausedForExit) return;
    if (this.reconnectTimer) return;
    // 30 s, 1 min, 2 min, 4 min, then every 5 min once the fast retries are exhausted.
    const delay = this.startupRetryExhausted
      ? Math.min(
          300_000,
          this.slowRetryBaseMs * 2 ** Math.min(Math.max(0, this.consecutiveStartupFailures - 3), 4),
        )
      : Math.min(30_000, 1_000 * 2 ** Math.min(this.reconnectAttempt, 5));
    this.reconnectTimer = setTimeout(() => {
      if (this.state === 'closed') {
        this.reconnectTimer = undefined;
        return;
      }
      void this.initialize(undefined, ensureHost, true)
        .then(() => {
          this.reconnectTimer = undefined;
          this.reconnectAttempt = 0;
        })
        .catch((error: unknown) => {
          // Keep the timer registered until initialize() settles. Its own error
          // path may observe the same transient health failure and request a
          // retry; retaining this handle prevents two retry chains from racing.
          this.reconnectTimer = undefined;
          if (this.state === 'closed' || this.rollbackInProgress) return;
          this.reconnectAttempt += 1;
          if (!isRunRecoveryInitializationFailure(error)) {
            this.rejectRunRecoveryWaiters(error);
            return;
          }
          // Exhausted: initialize() already published `disconnected`; keep it.
          if (!this.startupRetryExhausted) {
            this.publishUnavailable(
              'reconnecting',
              this.lastError ?? sanitizeDiagnosticError(error),
            );
          }
          this.scheduleReconnect(ensureHost || isDaemonEnsureRecoveryFailure(error));
        });
    }, delay);
    // An admitted Run waiting for recovery is real pending work: its reconnect
    // timer must keep the host event loop alive outside Electron's native loop.
    if (this.runRecoveryWaiters.size === 0) this.reconnectTimer.unref?.();
  }

  private async requireRuntime(autoStart = true): Promise<KodaXDaemonRuntime> {
    if (this.mode !== 'runtime') throw new Error('Runtime host is disabled by the legacy selector');
    if (this.rollbackInProgress) {
      throw new Error('Coder owner transition is in progress; Runtime operations are blocked.');
    }
    await this.initialize(undefined, autoStart);
    if (this.rollbackInProgress) {
      throw new Error('Coder owner transition is in progress; Runtime operations are blocked.');
    }
    if (this.runtime === null) throw new Error('Runtime host failed to initialize');
    return this.runtime;
  }

  private assertRequiredScopes(runtime: KodaXDaemonRuntime): void {
    const required = [
      'session:observe',
      'session:write',
      'run:control',
      'agent:control',
      'interaction:respond',
      'permission:respond',
      'permission:grant-admin',
      'learning:read',
      'learning:control',
      'credential:register',
      'integration:admin',
      'host-tool:register',
      'owner:admin',
      'daemon:admin',
    ] as const;
    const granted = new Set(runtime.grantedScopes ?? []);
    const missing = required.filter((scope) => !granted.has(scope));
    if (missing.length > 0) {
      throw new Error(`Coder daemon is missing required scopes: ${missing.join(', ')}`);
    }
  }

  private spaceCapabilities(runtime: KodaXDaemonRuntime) {
    const caps = runtime.capabilities ?? {};
    const available = (name: string): boolean => {
      const value = caps[name];
      return value === true || (value !== null && typeof value === 'object');
    };
    const version = (name: string): number => {
      const value = caps[name];
      if (value === true) return 1;
      if (value && typeof value === 'object' && 'version' in value) {
        const raw = (value as { version?: unknown }).version;
        if (typeof raw === 'number' && Number.isInteger(raw) && raw > 0) return raw;
      }
      return 1;
    };
    return [
      { id: 'runtime.daemon', version: 1, available: runtime.identity.mode === 'daemon' },
      {
        id: 'runtime.daemon.management',
        version: version('daemonManagement'),
        available: true,
      },
      {
        id: 'runtime.daemon.orphanExit',
        version: version('daemonOrphanExit'),
        available: available('daemonOrphanExit'),
      },
      {
        id: 'runtime.managedRuns.durability',
        version: version('managedRunDurability'),
        available: available('managedRunDurability'),
      },
      {
        id: 'runtime.actors.settlementConvergence',
        version: version('actorSettlementConvergence'),
        available: available('actorSettlementConvergence'),
      },
      {
        id: 'runtime.events.coalescing',
        version: version('runtimeEventCoalescing'),
        available: available('runtimeEventCoalescing'),
      },
      {
        id: 'runtime.statistics',
        version: version('productExecutionFacts'),
        available: available('productExecutionFacts'),
      },
      {
        id: 'runtime.product.historyBoundaries',
        version: version('productHistoryBoundaries'),
        available: available('productHistoryBoundaries'),
      },
      {
        id: 'runtime.live.outputSegments',
        version: version('liveOutputSegments'),
        available: available('liveOutputSegments'),
      },
      {
        id: 'runtime.externalAgents',
        version: version('externalAgentAdmin'),
        available: runtime.agents.enabled && available('externalAgentAdmin'),
      },
      {
        id: 'runtime.externalAgents.admin',
        version: version('externalAgentAdmin'),
        available: available('externalAgentAdmin'),
      },
      {
        id: 'runtime.externalAgents.actors',
        version: version('actorControlPlane'),
        available: available('actorControlPlane'),
      },
      {
        id: 'runtime.learning',
        version: version('learningCenter'),
        available: available('learningCenter'),
      },
      {
        id: 'runtime.learning.skillLoop',
        version: version('skillLearningLoop'),
        available: available('skillLearningLoop'),
      },
      {
        id: 'runtime.integrations.resilience',
        version: version('integrationConfigResilience'),
        available: available('integrationConfigResilience'),
      },
      {
        id: 'runtime.autoMode.guardrail',
        version: version('runtimeAutoModeGuardrail'),
        available: version('runtimeAutoModeGuardrail') >= 6,
      },
      {
        id: 'runtime.tools.sandboxObservation',
        version: 1,
        available:
          version('sandboxRuntime') >= 11 &&
          version('runtimeAutoModeGuardrail') >= 6 &&
          available('typedRuntimeEvents'),
      },
      {
        id: 'runtime.externalAgents.a2aConfig',
        version: version('a2aConfigReconciler'),
        available: available('a2aConfigReconciler'),
      },
      { id: 'runtime.live.observe', version: version('sessionObservation'), available: true },
      {
        id: 'runtime.live.completeSnapshot',
        version: version('completeObservationSnapshot'),
        available: true,
      },
      {
        id: 'runtime.context.compaction',
        version: version('contextCompaction'),
        available: available('contextCompaction'),
      },
      {
        id: 'runtime.conversation.history',
        version: version('conversationHistory'),
        available: available('conversationHistory'),
      },
      {
        id: 'runtime.transcript.paging',
        version: version('transcriptPaging'),
        available: available('transcriptPaging'),
      },
      {
        id: 'runtime.transcript.search',
        version: version('transcriptSearch'),
        available: available('transcriptSearch'),
      },
      {
        id: 'runtime.connection.lifecycle',
        version: version('connectionLifecycle'),
        available: true,
      },
      { id: 'runtime.session.admission', version: version('sessionAdmission'), available: true },
      { id: 'runtime.events.typed', version: version('typedRuntimeEvents'), available: true },
      { id: 'runtime.run.daemonSafe', version: version('daemonSafeRunInput'), available: true },
      {
        id: 'runtime.settings.shared',
        version: version('sharedSessionSettings'),
        available: true,
      },
      {
        id: 'runtime.recovery.queries',
        version: version('durableRecoveryQueries'),
        available: true,
      },
      { id: 'runtime.input.after-turn', version: version('afterTurnInput'), available: true },
      {
        id: 'runtime.input.interrupt',
        version: version('interruptInput'),
        available: available('interruptInput'),
        ...(!available('interruptInput')
          ? { reason: 'The connected KodaX Runtime does not advertise interruptInput.' }
          : {}),
      },
      { id: 'runtime.userInput', version: version('askUserTransport'), available: true },
      { id: 'runtime.permissions', version: version('permissionCas'), available: true },
      { id: 'runtime.credentials', version: version('providerCredentialBroker'), available: true },
      { id: 'runtime.hostTools', version: version('runBoundHostTools'), available: true },
      {
        id: 'runtime.managedTask.snapshot',
        version: version('completeObservationSnapshot'),
        available: true,
      },
    ] as const;
  }

  private refreshProfile(cursor: number): Promise<void> {
    const runtime = this.runtime;
    if (!runtime || this.state !== 'ready') return Promise.resolve();
    const causalCursor = this.advanceProfileCursor(runtime, cursor);
    const previous = this.profileRefreshQueues.get(runtime) ?? Promise.resolve();
    const refresh = previous.then(() => this.refreshProfileSnapshot(runtime, causalCursor));
    // Keep each Runtime attachment serial without poisoning its queue after one failed read. A
    // replaced Runtime has a different queue and must not wait behind a retired transport.
    this.profileRefreshQueues.set(
      runtime,
      refresh.catch(() => undefined),
    );
    return refresh;
  }

  private currentProfileCursor(): number {
    const runtime = this.runtime;
    return runtime ? (this.profileCursors.get(runtime.identity.runtimeId) ?? 0) : 0;
  }

  private advanceProfileCursor(runtime: KodaXDaemonRuntime, cursor: number): number {
    const runtimeId = runtime.identity.runtimeId;
    const next = Math.max(this.profileCursors.get(runtimeId) ?? 0, cursor);
    this.profileCursors.set(runtimeId, next);
    return next;
  }

  private async refreshProfileSnapshot(runtime: KodaXDaemonRuntime, cursor: number): Promise<void> {
    if (this.runtime !== runtime || this.state !== 'ready') return;
    // `status.snapshot()` does not return an atomic Runtime cursor. The requested cursor is the
    // causal lower bound captured before this read; never borrow a later Runtime cursor that may be
    // advanced by an observation while the asynchronous snapshot is in flight.
    const previousProfile = this.projectionController.profileSnapshot();
    const previousConnection = previousProfile.connection;
    const [status, userInputs] = await Promise.all([
      runtime.status.snapshot(),
      runtime.userInputs.listPending(),
    ]);
    // A reconnect can retain the same public runtimeId while replacing the attached Runtime
    // object. Never let a slow snapshot from the retired attachment overwrite the new profile.
    if (this.runtime !== runtime || this.state !== 'ready') return;
    if (status.runtimeId !== runtime.identity.runtimeId) {
      throw new Error(
        'Coder daemon status runtimeId does not match the attached Runtime identity.',
      );
    }
    for (const session of status.sessions) {
      if (!this.sessionSurfaces.has(session.id))
        this.sessionSurfaces.set(
          session.id,
          isPartnerRuntimeSessionIdentity(session) ? 'partner' : 'code',
        );
    }
    const verifiedOutOfPageSessionIds = await this.verifyOutOfPageSessions(runtime, status);
    if (this.runtime !== runtime || this.state !== 'ready') return;
    this.runtimeSessionIds = new Set(runtimeSessionIds(status, verifiedOutOfPageSessionIds));
    this.profileRevision = Math.max(
      this.profileRevision + 1,
      previousProfile.projectionRevision + 1,
    );
    const projected = projectRuntimeProfile({
      status,
      verifiedOutOfPageSessionIds,
      sessionSurfaces: this.sessionSurfaces,
      userInputs,
      cursor,
      projectionRevision: this.profileRevision,
      changedAt: Date.now(),
      capabilities: [...this.spaceCapabilities(runtime)],
      ...(this.integrationHealth ? { integrations: this.integrationHealth } : {}),
    });
    const connectionChanged = !runtimeConnectionSemanticallyEqual(
      previousConnection,
      projected.connection,
    );
    const profile = connectionChanged
      ? projected
      : { ...projected, connection: previousConnection };
    if (!this.projectionController.replaceProfile(profile)) return;
    if (connectionChanged) {
      this.push('runtime.connectionChanged', profile.connection);
    }
    this.push('runtime.profileChanged', profile);
  }

  private async verifyOutOfPageSessions(
    runtime: KodaXDaemonRuntime,
    status: RuntimeStatusSnapshot,
  ): Promise<ReadonlySet<string>> {
    const liveRunIdsBySession = outOfPageLiveRunIdsBySession(status);
    for (const sessionId of this.verifiedOutOfPageSessionRuns.keys()) {
      if (!liveRunIdsBySession.has(sessionId)) this.verifiedOutOfPageSessionRuns.delete(sessionId);
    }
    for (const sessionId of this.rejectedOutOfPageSessionRuns.keys()) {
      if (!liveRunIdsBySession.has(sessionId)) this.rejectedOutOfPageSessionRuns.delete(sessionId);
    }
    const unresolved = [...liveRunIdsBySession].filter(([sessionId, runIds]) => {
      const verified = this.verifiedOutOfPageSessionRuns.get(sessionId);
      const rejected = this.rejectedOutOfPageSessionRuns.get(sessionId);
      return [verified, rejected].every(
        (known) => known === undefined || [...runIds].some((runId) => !known.has(runId)),
      );
    });
    if (unresolved.length > 0) await preparePersistedSessionFreshnessTracking();
    await Promise.all(
      unresolved.map(([sessionId, runIds]) =>
        this.verifyOutOfPageSession(runtime, sessionId, runIds),
      ),
    );
    if (this.runtime !== runtime || this.state !== 'ready') return new Set();
    return new Set(
      [...liveRunIdsBySession]
        .filter(([sessionId, runIds]) => {
          const verified = this.verifiedOutOfPageSessionRuns.get(sessionId);
          return verified !== undefined && [...runIds].every((runId) => verified.has(runId));
        })
        .map(([sessionId]) => sessionId),
    );
  }

  private async verifyOutOfPageSession(
    runtime: KodaXDaemonRuntime,
    sessionId: string,
    runIds: ReadonlySet<string>,
  ): Promise<void> {
    try {
      const persisted = await loadPersistedSessionFresh(sessionId);
      if (this.runtime !== runtime || this.state !== 'ready') return;
      if (persisted === null) {
        this.verifiedOutOfPageSessionRuns.delete(sessionId);
        return;
      }
      if (
        (isPartnerRuntimeSessionIdentity(persisted) ? 'partner' : 'code') !==
        (this.sessionSurfaces.get(sessionId) ??
          (isPartnerRuntimeSessionIdentity(persisted) ? 'partner' : 'code'))
      ) {
        this.rejectedOutOfPageSessionRuns.set(sessionId, new Set(runIds));
        this.verifiedOutOfPageSessionRuns.delete(sessionId);
        return;
      }
      if (!this.sessionSurfaces.has(sessionId))
        this.sessionSurfaces.set(
          sessionId,
          isPartnerRuntimeSessionIdentity(persisted) ? 'partner' : 'code',
        );
      this.verifiedOutOfPageSessionRuns.set(sessionId, new Set(runIds));
      this.rejectedOutOfPageSessionRuns.delete(sessionId);
      this.outOfPageVerificationWarnings.delete(sessionId);
    } catch (error: unknown) {
      this.verifiedOutOfPageSessionRuns.delete(sessionId);
      this.rejectedOutOfPageSessionRuns.delete(sessionId);
      if (this.outOfPageVerificationWarnings.has(sessionId)) return;
      console.warn(
        `[runtime] could not verify out-of-page Coder identity for ${sessionId}: ${sanitizeDiagnosticError(error)}`,
      );
      this.outOfPageVerificationWarnings.add(sessionId);
    }
  }

  private async refreshProfileAfterConflict(cursor: number): Promise<void> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        await this.refreshProfile(cursor);
        return;
      } catch (error: unknown) {
        if (
          !isRuntimeSnapshotConflict(error) ||
          attempt >= MAX_PROFILE_REFRESH_CONFLICT_RETRIES ||
          this.state !== 'ready' ||
          this.runtime === null
        ) {
          throw error;
        }
        await waitForProfileRefreshRetry(attempt + 1);
      }
    }
  }

  private scheduleProfileRefresh(cursor: number): void {
    const runtime = this.runtime;
    if (!runtime || this.state !== 'ready') return;
    const existing = this.scheduledProfileRefreshes.get(runtime);
    if (existing !== undefined) {
      existing.cursor = Math.max(existing.cursor, cursor);
      existing.version += 1;
      return;
    }
    const scheduled = { cursor, version: 1 };
    this.scheduledProfileRefreshes.set(runtime, scheduled);
    void (async () => {
      for (;;) {
        const requestedVersion = scheduled.version;
        const requestedCursor = scheduled.cursor;
        try {
          await this.refreshProfileAfterConflict(requestedCursor);
          this.profileRefreshFailureWarningShown = false;
        } catch (error: unknown) {
          this.lastError = sanitizeDiagnosticError(error);
          // This is a background read, not a connection-lifecycle signal. The SDK connection
          // subscription is the sole authority for reconnecting/disconnected transitions.
          if (!this.profileRefreshFailureWarningShown) {
            console.warn(
              '[runtime] profile refresh failed; retaining the last known Runtime projection:',
              this.lastError,
            );
            this.profileRefreshFailureWarningShown = true;
          }
        }
        if (
          scheduled.version === requestedVersion ||
          this.runtime !== runtime ||
          this.state !== 'ready'
        ) {
          break;
        }
      }
      if (this.scheduledProfileRefreshes.get(runtime) === scheduled) {
        this.scheduledProfileRefreshes.delete(runtime);
      }
    })();
  }

  private fingerprintIntegrationHealth(
    health: RuntimeDaemonManagementState['integrations'],
  ): string {
    return JSON.stringify(health ?? null);
  }

  private startIntegrationHealthPolling(runtime: KodaXDaemonRuntime): void {
    this.stopIntegrationHealthPolling();
    if (this.integrationHealthPollMs <= 0) return;
    const scheduleNext = (): void => {
      if (this.state !== 'ready' || this.runtime !== runtime || this.rollbackInProgress) return;
      if (!supportsIntegrationHealthQuery(runtime)) return;
      this.integrationHealthPollTimer = setTimeout(() => {
        this.integrationHealthPollTimer = undefined;
        void this.pollIntegrationHealth(runtime).finally(scheduleNext);
      }, this.integrationHealthPollMs);
      this.integrationHealthPollTimer.unref?.();
    };
    // Integration health is auxiliary. Run it in its own background lane so a conflict or long
    // read cannot delay profile, history, or live recovery. The in-flight guard prevents
    // overlapping reads if one remains pending.
    void this.pollIntegrationHealth(runtime).finally(scheduleNext);
  }

  private stopIntegrationHealthPolling(): void {
    if (this.integrationHealthPollTimer) clearTimeout(this.integrationHealthPollTimer);
    this.integrationHealthPollTimer = undefined;
  }

  private async pollIntegrationHealth(runtime: KodaXDaemonRuntime): Promise<void> {
    if (
      this.integrationHealthPollRuntime === runtime ||
      this.state !== 'ready' ||
      this.runtime !== runtime ||
      this.rollbackInProgress
    ) {
      return;
    }
    this.integrationHealthPollRuntime = runtime;
    try {
      const health = await this.readRuntimeIntegrationHealth(runtime);
      if (this.state !== 'ready' || this.runtime !== runtime || this.rollbackInProgress) return;
      const nextFingerprint = this.fingerprintIntegrationHealth(health);
      if (nextFingerprint === this.integrationHealthFingerprint) {
        this.integrationHealthPollWarningShown = false;
        return;
      }
      const previousHealth = this.integrationHealth;
      const nextHealth = health;
      this.integrationHealth = nextHealth;
      try {
        await this.refreshProfile(this.currentProfileCursor());
        if (this.state !== 'ready' || this.runtime !== runtime || this.rollbackInProgress) return;
        this.integrationHealthFingerprint = nextFingerprint;
        this.integrationHealthPollWarningShown = false;
      } catch (error: unknown) {
        if (this.runtime === runtime && this.integrationHealth === nextHealth) {
          this.integrationHealth = previousHealth;
        }
        throw error;
      }
    } catch (error: unknown) {
      if (this.runtime === runtime && !this.integrationHealthPollWarningShown) {
        console.warn(
          '[runtime] integration health poll failed; retaining the last known state:',
          sanitizeDiagnosticError(error),
        );
        this.integrationHealthPollWarningShown = true;
      }
    } finally {
      if (this.integrationHealthPollRuntime === runtime) {
        this.integrationHealthPollRuntime = undefined;
      }
    }
  }

  private publishStartupProgress(
    progress: ClientStartupProgress,
    state: 'connecting' | 'reconnecting',
  ): void {
    const { reason: _reason, ...current } = this.projectionController.profileSnapshot().connection;
    if (isDeepStrictEqual(current.startupProgress, progress) && current.state === state) return;
    const parsed = spaceCoderConnectionProjectionSchema.safeParse({
      ...current,
      state,
      changedAt: Date.now(),
      stale: true,
      startupProgress: progress,
    });
    if (!parsed.success) {
      console.warn('[runtime] ignored malformed local startup progress');
      return;
    }
    if (this.projectionController.replaceConnection(parsed.data)) {
      this.push('runtime.connectionChanged', parsed.data);
    }
  }

  private publishUnavailable(
    state: 'degraded' | 'incompatible' | 'reconnecting' | 'disconnected',
    reason: string,
  ): void {
    const current = this.projectionController.profileSnapshot();
    const { startupProgress: _startupProgress, ...previous } = current.connection;
    const connection = {
      ...previous,
      state,
      changedAt: Date.now(),
      stale: true,
      reason,
    } as const;
    if (this.projectionController.replaceConnection(connection)) {
      this.push('runtime.connectionChanged', connection);
    }
  }

  private async assertPersistedSessionIdentity(
    sessionId: string,
    requestedSurface?: RuntimeSessionIdentity['surface'],
  ): Promise<void> {
    await preparePersistedSessionFreshnessTracking();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const before = persistedSessionFreshnessToken(sessionId);
      const persisted = await loadPersistedSessionFresh(sessionId);
      const after = persistedSessionFreshnessToken(sessionId);
      if (before !== after && attempt === 0) continue;
      const expectedSurface =
        requestedSurface ??
        this.sessionSurfaces.get(sessionId) ??
        (isPartnerRuntimeSessionIdentity(persisted) ? 'partner' : 'code');
      if (
        persisted !== null &&
        (isPartnerRuntimeSessionIdentity(persisted) ? 'partner' : 'code') !== expectedSurface
      ) {
        this.persistedIdentityTokens.delete(sessionId);
        this.desiredObservations.delete(sessionId);
        this.activeCompactionsBySession.delete(sessionId);
        this.localCompactionCallsBySession.delete(sessionId);
        this.stopActorObservation(sessionId);
        const observed = this.observations.get(sessionId);
        if (observed) {
          observed.observation.close();
          this.observations.delete(sessionId);
        }
        this.invalidateTranscriptBoundary(sessionId);
        this.projectionController.removeSessionLive(sessionId);
        throw new RuntimeSessionIdentityConflictError(
          sessionId,
          'the persisted Session surface differs from its trusted Space identity.',
        );
      }
      // A second concurrent mutation must not make one read spin forever. Retain the older token
      // so the next independent request verifies ownership again instead of certifying an
      // identity read that raced the writer.
      if (persisted !== null) this.sessionSurfaces.set(sessionId, expectedSurface);
      this.persistedIdentityTokens.set(sessionId, before === after ? after : before);
      return;
    }
  }

  private async assertPersistedSessionIdentityIfChanged(sessionId: string): Promise<void> {
    await preparePersistedSessionFreshnessTracking();
    const before = persistedSessionFreshnessToken(sessionId);
    if (this.persistedIdentityTokens.get(sessionId) === before) return;
    // Only positive active/queued Runtime evidence may bypass the mutable JSONL boundary. An idle
    // membership cache can outlive an external Partner retag and is therefore not identity proof.
    if (this.hasActiveRuntimeOwnershipEvidence(sessionId)) {
      // Do not certify the changed durable identity while Runtime evidence is temporarily taking
      // precedence. Once the Run becomes terminal, the unchanged token must force a real persisted
      // ownership check instead of carrying this bypass into the idle Session.
      return;
    }
    await this.assertPersistedSessionIdentity(sessionId);
  }

  private hasActiveRuntimeOwnershipEvidence(sessionId: string): boolean {
    if (!this.runtimeSessionIds.has(sessionId)) return false;
    const runtime = this.runtime;
    if (runtime === null || this.state !== 'ready') return false;
    const observed = this.observations.get(sessionId);
    if (
      (observed?.runtime === runtime && observed.reducer.snapshot().activeRun !== undefined) ||
      this.activeRuns.has(sessionId)
    ) {
      return true;
    }
    const profile = this.projectionController.profileSnapshot();
    if (
      profile.connection.state !== 'ready' ||
      profile.connection.stale ||
      profile.connection.runtimeId !== runtime.identity.runtimeId
    ) {
      return false;
    }
    const session = profile.sessions.find((candidate) => candidate.sessionId === sessionId);
    return session !== undefined && Boolean(session.activeRun || session.queuedRuns.length);
  }

  private async assertHostSession(
    runtime: KodaXDaemonRuntime,
    sessionId: string,
    options?: RuntimeReadOptions,
    expectedProjectRoot?: string,
    persistedOwnershipVerified = false,
    requestedSurface?: RuntimeSessionIdentity['surface'],
  ): Promise<RuntimeSession> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        if (!persistedOwnershipVerified) await this.assertPersistedSessionIdentity(sessionId);
        const session = await runtime.sessions.load(sessionId, options);
        assertRuntimeSessionIdentity(session, {
          sessionId,
          surface:
            requestedSurface ??
            this.sessionSurfaces.get(sessionId) ??
            (isPartnerRuntimeSessionIdentity(session) ? 'partner' : 'code'),
          ...(expectedProjectRoot !== undefined ? { projectRoot: expectedProjectRoot } : {}),
        });
        this.sessionSurfaces.set(
          sessionId,
          requestedSurface ?? (isPartnerRuntimeSessionIdentity(session) ? 'partner' : 'code'),
        );
        return session;
      } catch (error: unknown) {
        if (
          attempt >= MAX_SESSION_IDENTITY_READ_ATTEMPTS ||
          !isSessionIdentityReadConflict(error)
        ) {
          throw error;
        }
        if (options?.signal?.aborted) throw error;
        await new Promise<void>((resolve) => {
          setTimeout(resolve, SESSION_IDENTITY_RETRY_BASE_MS * attempt);
        });
      }
    }
  }

  /**
   * Runtime initialization installs one current, identity-fenced profile before the host becomes
   * ready. Reuse that exact Session identity for control admission instead of rereading the full
   * persisted Session while its actor/history writer is active. An absent profile row is
   * inconclusive because the bounded profile may omit older Sessions, so callers still fall back
   * to the strict load/create path.
   */
  private hasVerifiedProfileSession(
    runtime: KodaXDaemonRuntime,
    input: RuntimeSessionIdentity,
  ): boolean {
    const profile = this.projectionController.profileSnapshot();
    if (
      profile.connection.state !== 'ready' ||
      profile.connection.stale ||
      profile.connection.runtimeId !== runtime.identity.runtimeId ||
      profile.cursor?.runtimeId !== runtime.identity.runtimeId
    ) {
      return false;
    }
    const session = profile.sessions.find((candidate) => candidate.sessionId === input.sessionId);
    if (session === undefined) return false;
    if (session.surface !== input.surface) {
      throw new RuntimeSessionIdentityConflictError(
        input.sessionId,
        'the Runtime profile surface differs from the trusted Space identity.',
      );
    }
    // Older/bounded profile rows may omit project identity. That is not proof of a mismatch; keep
    // the strict fallback so a legacy Session without durable project identity still fails closed.
    if (session.projectRoot === undefined) return false;
    if (
      canonicalRuntimeProjectRoot(session.projectRoot) !==
      canonicalRuntimeProjectRoot(input.projectRoot)
    ) {
      throw new RuntimeSessionIdentityConflictError(
        input.sessionId,
        `profile projectRoot ${session.projectRoot} does not match projectRoot ${input.projectRoot}.`,
      );
    }
    return true;
  }

  async createSession(
    input: Omit<RuntimeSessionIdentity, 'sessionId'>,
    defaultWorkMode?: ChannelInput<'session.setWorkMode'>['workMode'],
  ): Promise<string> {
    const runtime = await this.requireRuntime();
    this.assertSurfaceCapability(runtime, input.surface);
    // Omitting sessionId selects the SDK's generated-session storage path. Supplying a newly
    // allocated ID would first search historical storage to prove that the ID does not exist.
    const session = await runtime.sessions.create({
      projectPath: input.projectRoot,
      gitRoot: input.projectRoot,
      surface: input.surface === 'partner' ? 'partner' : 'space-desktop',
      ...(input.surface === 'partner' ? { profileId: 'kodax-space.partner' } : {}),
      ...(!input.ephemeral ? { draft: true } : {}),
      tag: input.ephemeral ? SPACE_EPHEMERAL_SESSION_TAG : input.surface,
    });
    assertRuntimeSessionIdentity(session, {
      sessionId: session.id,
      surface: input.surface,
      projectRoot: input.projectRoot,
    });
    if (this.runtime !== runtime || this.state !== 'ready') {
      throw new Error('Coder daemon connection changed while creating a Session.');
    }
    this.sessionSurfaces.set(session.id, input.surface);
    if (!input.ephemeral) this.unsentDrafts.set(session.id, runtime.identity.runtimeId);
    const workMode = input.surface === 'partner' ? 'agent' : defaultWorkMode;
    if (workMode !== undefined) {
      const current = await runtime.sessions.getSettingsVersioned(session.id);
      await runtime.sessions.updateSettingsVersioned(
        session.id,
        { workMode },
        { expectedRevision: current.revision },
      );
    }
    this.scheduleProfileRefresh(this.currentProfileCursor());
    return session.id;
  }

  async ensureSession(input: RuntimeSessionIdentity): Promise<boolean> {
    const identityKey = `${canonicalRuntimeProjectRoot(input.projectRoot)}\0${input.surface}\0${input.ephemeral ? '1' : '0'}`;
    const existing = this.ensureSessionPromises.get(input.sessionId);
    if (existing !== undefined) {
      if (existing.identityKey !== identityKey) {
        throw new RuntimeSessionIdentityConflictError(
          input.sessionId,
          'concurrent admission requested a different Session identity.',
        );
      }
      return existing.promise;
    }
    const knownSurface = this.sessionSurfaces.get(input.sessionId);
    if (knownSurface !== undefined && knownSurface !== input.surface)
      throw new RuntimeSessionIdentityConflictError(input.sessionId, 'Session surface changed.');
    const pending = this.ensureSessionUnlocked(input).finally(() => {
      if (this.ensureSessionPromises.get(input.sessionId)?.promise === pending) {
        this.ensureSessionPromises.delete(input.sessionId);
      }
    });
    this.ensureSessionPromises.set(input.sessionId, { identityKey, promise: pending });
    return pending;
  }

  private async ensureSessionUnlocked(input: RuntimeSessionIdentity): Promise<boolean> {
    const runtime = await this.requireRuntime();
    this.assertSurfaceCapability(runtime, input.surface);
    const profileVerified = this.hasVerifiedProfileSession(runtime, input);
    if (profileVerified && this.hasActiveRuntimeOwnershipEvidence(input.sessionId)) return false;
    await this.assertPersistedSessionIdentity(input.sessionId, input.surface);
    if (profileVerified) return false;
    try {
      await this.assertHostSession(
        runtime,
        input.sessionId,
        undefined,
        input.projectRoot,
        true,
        input.surface,
      );
      return false;
    } catch (error: unknown) {
      if (!isSessionNotFoundError(error)) throw error;
    }
    try {
      const created = await runtime.sessions.create({
        sessionId: input.sessionId,
        projectPath: input.projectRoot,
        gitRoot: input.projectRoot,
        surface: input.surface === 'partner' ? 'partner' : 'space-desktop',
        tag: input.ephemeral ? SPACE_EPHEMERAL_SESSION_TAG : input.surface,
      });
      assertRuntimeSessionIdentity(created, {
        sessionId: input.sessionId,
        projectRoot: input.projectRoot,
        surface: input.surface,
      });
      this.sessionSurfaces.set(input.sessionId, input.surface);
    } catch (createError: unknown) {
      try {
        await this.assertHostSession(
          runtime,
          input.sessionId,
          undefined,
          input.projectRoot,
          true,
          input.surface,
        );
        return false;
      } catch (reloadError: unknown) {
        if (!isSessionNotFoundError(reloadError)) throw reloadError;
        throw createError;
      }
    }
    this.scheduleProfileRefresh(this.currentProfileCursor());
    return true;
  }

  async listSessions(filter?: RuntimeSessionFilter): Promise<readonly RuntimeSessionSummary[]> {
    const { surface, ...runtimeFilter } = filter ?? {};
    const sessions = await (await this.requireRuntime()).sessions.list(runtimeFilter);
    return sessions.filter(
      (session) =>
        surface === undefined ||
        (isPartnerRuntimeSessionIdentity(session) ? 'partner' : 'code') === surface,
    );
  }

  private assertSurfaceCapability(
    runtime: KodaXDaemonRuntime,
    surface: RuntimeSessionIdentity['surface'],
  ): void {
    if (surface !== 'partner') return;
    const admission = runtime.capabilities?.sessionAdmission;
    const profile = runtime.capabilities?.productExecutionProfile;
    if (
      !admission ||
      typeof admission !== 'object' ||
      !('surfaces' in admission) ||
      !Array.isArray(admission.surfaces) ||
      !admission.surfaces.includes('partner') ||
      !profile ||
      typeof profile !== 'object' ||
      !('version' in profile) ||
      profile.version !== 2
    ) {
      throw Object.assign(new Error('Partner execution requires an upgraded shared Host.'), {
        code: 'daemon_upgrade_required',
      });
    }
  }

  async transcript(sessionId: string): Promise<RuntimeTranscript | null> {
    const existing = this.transcriptPromises.get(sessionId);
    if (existing) return existing.promise;
    const token = Symbol(sessionId);
    const pending = this.readTranscript(sessionId, token).finally(() => {
      if (this.transcriptPromises.get(sessionId)?.token === token) {
        this.transcriptPromises.delete(sessionId);
      }
    });
    this.transcriptPromises.set(sessionId, { token, promise: pending });
    return pending;
  }

  async conversationHistory(sessionId: string): Promise<RuntimeConversationHistory | null> {
    const existing = this.conversationPromises.get(sessionId);
    if (existing) return existing.promise;
    const token = Symbol(sessionId);
    const pending = this.readConversationHistory(sessionId, token).finally(() => {
      if (this.conversationPromises.get(sessionId)?.token === token) {
        this.conversationPromises.delete(sessionId);
      }
    });
    this.conversationPromises.set(sessionId, { token, promise: pending });
    return pending;
  }

  async recoverInterruptedConversationItems(
    sessionId: string,
    items: readonly SessionHistoryItem[],
    completeTurnIds: readonly string[],
    deadline = Date.now() + RUNTIME_READ_TIMEOUT_MS,
  ): Promise<SessionHistoryItem[]> {
    const runtime = await this.requireRuntime();
    const generation = this.transcriptGenerations.get(sessionId) ?? 0;
    const runs = await readWithinRecoveryDeadline(
      () =>
        runtime.runs.list({
          sessionId,
          phase: ['interrupted', 'cancelled', 'failed'],
        }),
      deadline,
    );
    const recovered = await recoverInterruptedHistory(
      runtime.sessions,
      runs,
      sessionId,
      items,
      completeTurnIds,
      deadline,
    );
    if (
      this.runtime !== runtime ||
      this.state !== 'ready' ||
      (this.transcriptGenerations.get(sessionId) ?? 0) !== generation
    ) {
      throw new Error('Runtime changed while recovering interrupted history.');
    }
    return recovered;
  }

  async conversationHistoryPage(input: {
    readonly sessionId: string;
    readonly cursor?: string;
    readonly revision?: string;
    readonly sourceRevision?: string;
    readonly limit?: number;
    readonly recoveryDeadline?: number;
  }): Promise<RuntimeConversationHistoryPageResult> {
    const runtime = await this.requireRuntime();
    await this.assertPersistedSessionIdentityIfChanged(input.sessionId);
    const generation = this.transcriptGenerations.get(input.sessionId) ?? 0;
    // Ownership reconciliation uses Runtime status in the normal case and does not materialize the
    // Session body, preserving the bounded first-page guarantee. Runtime then resolves the exact
    // sessionId while the generation fence rejects an ownership or transcript change in flight.
    let page: RuntimeConversationHistoryPage | null;
    try {
      page = await readRuntimeConversationHistoryPage(runtime, {
        sessionId: input.sessionId,
        ...(input.cursor !== undefined ? { cursor: input.cursor } : {}),
        ...(input.limit !== undefined ? { limit: input.limit } : {}),
      });
      if (page?.hasMore) {
        const deadline = input.recoveryDeadline ?? Date.now() + RUNTIME_READ_TIMEOUT_MS;
        try {
          page = await expandInterruptedConversationPage(
            page,
            await readWithinRecoveryDeadline(
              () =>
                runtime.runs.list({
                  sessionId: input.sessionId,
                  phase: ['interrupted', 'cancelled', 'failed'],
                }),
              deadline,
            ),
            (cursor) =>
              readRuntimeConversationHistoryPage(runtime, {
                sessionId: input.sessionId,
                cursor,
                limit: input.limit,
              }),
            deadline,
          );
        } catch (error) {
          console.warn(
            '[runtime] Interrupted history lookback unavailable:',
            sanitizeDiagnosticError(error),
          );
        }
      }
    } catch (error) {
      if (isRuntimeResyncRequired(error)) return { outcome: 'data_changed' };
      // A Session the daemon has never persisted (fresh profile, mock host, or a
      // Session the replacement daemon has not loaded) has no canonical
      // conversation; the caller already treats a null page as an empty window.
      if (isSessionNotFoundError(error)) return { outcome: 'ready', page: null };
      throw error;
    }
    if (
      this.runtime !== runtime ||
      this.state !== 'ready' ||
      (this.transcriptGenerations.get(input.sessionId) ?? 0) !== generation
    ) {
      return { outcome: 'data_changed' };
    }
    if (
      page !== null &&
      ((input.revision !== undefined && page.revision !== input.revision) ||
        (input.sourceRevision !== undefined && page.sourceRevision !== input.sourceRevision))
    ) {
      return { outcome: 'data_changed' };
    }
    return { outcome: 'ready', page };
  }

  private async readConversationHistory(
    sessionId: string,
    requestToken: symbol,
  ): Promise<RuntimeConversationHistory | null> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const generation = this.transcriptGenerations.get(sessionId) ?? 0;
      const runtime = await this.requireRuntime();
      await this.assertHostSession(runtime, sessionId, { timeoutMs: RUNTIME_READ_TIMEOUT_MS });
      const conversation = await readPagedRuntimeConversationHistory(runtime, sessionId);
      if (this.runtime !== runtime || this.state !== 'ready') {
        throw new Error('Coder daemon connection changed while reading conversation history.');
      }
      if ((this.transcriptGenerations.get(sessionId) ?? 0) === generation) return conversation;
      const replacement = this.conversationPromises.get(sessionId);
      if (replacement && replacement.token !== requestToken) return replacement.promise;
    }
    throw new Error('Conversation history could not establish a stable Runtime boundary.');
  }

  async conversationTurnEndBoundary(
    sessionId: string,
    turnIndex: number,
  ): Promise<RuntimeConversationHistoryBoundary | null> {
    if (!Number.isInteger(turnIndex) || turnIndex < 0) return null;
    const history = await this.conversationHistory(sessionId);
    if (!history) return null;
    // `ambiguous` means the SDK retained more than one legacy interpretation; it does not make a
    // returned physical boundary speculative. Bind the exact candidate the user selected and
    // fence the mutation by sourceRevision. Never substitute another entry or infer by content.
    const boundaryId = conversationTurnEndBoundaryId(history.entries, turnIndex);
    return boundaryId ? { entryId: boundaryId, sourceRevision: history.sourceRevision } : null;
  }

  private invalidateTranscriptBoundary(sessionId: string): void {
    this.transcriptGenerations.set(sessionId, (this.transcriptGenerations.get(sessionId) ?? 0) + 1);
    this.transcriptPromises.delete(sessionId);
    this.conversationPromises.delete(sessionId);
  }

  private async readTranscript(
    sessionId: string,
    requestToken: symbol,
  ): Promise<RuntimeTranscript | null> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const generation = this.transcriptGenerations.get(sessionId) ?? 0;
      const runtime = await this.requireRuntime();
      const observed = this.observations.get(sessionId);
      const observationSnapshot =
        observed?.runtime === runtime && observed.transcriptSnapshotFresh
          ? observed.observation.snapshot
          : undefined;
      let transcript: RuntimeTranscript | null;
      if (observationSnapshot) {
        await this.assertPersistedSessionIdentity(sessionId);
        transcript = await readPagedRuntimeTranscript(runtime, sessionId, observationSnapshot);
      } else {
        const loadedSession = await this.assertHostSession(runtime, sessionId, {
          timeoutMs: RUNTIME_READ_TIMEOUT_MS,
        });
        transcript = await readPagedRuntimeTranscript(runtime, sessionId, undefined, loadedSession);
      }
      if (this.runtime !== runtime || this.state !== 'ready') {
        throw new Error('Coder daemon connection changed while reading Session history.');
      }
      if ((this.transcriptGenerations.get(sessionId) ?? 0) === generation) return transcript;

      // A Runtime event crossed the immutable paging boundary. A caller that arrived after the
      // event owns the newer in-flight read; share it instead of launching a third materialization.
      const replacement = this.transcriptPromises.get(sessionId);
      if (replacement && replacement.token !== requestToken) return replacement.promise;
      // Retry once from the current Runtime revision. If another live event crosses that second
      // boundary, its renderer event remains the authoritative tail after this consistent page.
    }
    throw new Error('Session history could not establish a stable Runtime boundary.');
  }

  /**
   * Capture the SDK's read-only, boundary-labelled support record. Deliberately
   * do not call sessions.load() first: diagnostics must not emit a durable
   * session.loaded event or take part in recovery/ownership mutation.
   */
  async diagnoseSession(input: RuntimeSessionDiagnosticsInput): Promise<RuntimeSessionDiagnostics> {
    const runtime = await this.requireRuntime();
    await this.assertPersistedSessionIdentity(input.sessionId);
    const diagnostic = await runtime.sessions.diagnostics(input);
    if (
      this.runtime !== runtime ||
      diagnostic.runtimeId !== runtime.identity.runtimeId ||
      diagnostic.sessionId !== input.sessionId
    ) {
      throw new Error('Coder daemon Session diagnostics crossed a Runtime or Session boundary.');
    }
    return diagnostic;
  }

  async readSessionStatistics(sessionId: string) {
    const runtime = await this.requireRuntime();
    await this.assertPersistedSessionIdentityIfChanged(sessionId);
    if (!runtime.statistics) throw new Error('Runtime does not expose productExecutionFacts v1.');
    const summary = await runtime.statistics.read(sessionId);
    if (summary.sessionId !== sessionId || this.runtime !== runtime || this.state !== 'ready') {
      throw new Error('Statistics crossed a Runtime or Session boundary.');
    }
    const { spaceSessionStatisticsSchema } = await import('@kodax-space/space-ipc-schema');
    return spaceSessionStatisticsSchema.parse({
      ...summary,
      runtimeId: runtime.identity.runtimeId,
    });
  }

  async readSessionExecutionFacts(
    input: import('@kodax-space/space-ipc-schema').ChannelInput<'session.executionFacts'>,
  ) {
    const runtime = await this.requireRuntime();
    await this.assertPersistedSessionIdentityIfChanged(input.sessionId);
    if (!runtime.statistics) throw new Error('Runtime does not expose productExecutionFacts v1.');
    const options = { cursor: input.cursor, limit: input.limit };
    const page =
      input.kind === 'requests'
        ? await readExecutionFactsPage(
            (page) => runtime.statistics!.readRequests(input.sessionId, page),
            options,
          )
        : await readExecutionFactsPage(
            (page) => runtime.statistics!.readTools(input.sessionId, page),
            options,
          );
    if (
      this.runtime !== runtime ||
      this.state !== 'ready' ||
      page.items.some((item) => item.sessionId !== input.sessionId)
    ) {
      throw new Error('Execution facts crossed a Runtime or Session boundary.');
    }
    const { sessionExecutionFactsChannel } = await import('@kodax-space/space-ipc-schema');
    return sessionExecutionFactsChannel.output.parse({
      ...page,
      kind: input.kind,
      sessionId: input.sessionId,
      runtimeId: runtime.identity.runtimeId,
    });
  }

  private publishSessionStatistics(sessionId: string): void {
    const runtime = this.runtime;
    void this.readSessionStatistics(sessionId)
      .then((summary) => this.push('session.statisticsChanged', summary))
      .catch((error: unknown) => {
        if (this.runtime !== runtime || this.state !== 'ready' || this.rollbackInProgress) return;
        console.warn('[runtime] statistics recovery failed:', sanitizeDiagnosticError(error));
      });
  }

  async appendNotice(input: RuntimeAppendNoticeInput) {
    const runtime = await this.requireRuntime();
    await this.assertHostSession(runtime, input.sessionId);
    const result = await runtime.sessions.appendNotice(input);
    if (result !== null) invalidatePersistedSessionCache(input.sessionId);
    return result;
  }

  async compactSession(input: RuntimeCompactSessionInput): Promise<RuntimeCompactSessionResult> {
    const runtime = await this.requireRuntime();
    await this.assertHostSession(runtime, input.sessionId);
    // Compaction lifecycle is Runtime-owned. Subscribe before issuing the command so the
    // renderer cannot miss the canonical start/finished/end sequence and the host does not need
    // to synthesize a second, revision-less compatibility sequence.
    await this.ensureObserved(input.sessionId);
    const commandObservation = this.observations.get(input.sessionId);
    this.localCompactionCallsBySession.set(
      input.sessionId,
      (this.localCompactionCallsBySession.get(input.sessionId) ?? 0) + 1,
    );
    let completedCompaction = false;
    let registeredCredential:
      | { readonly binding: RuntimeCredentialBinding; readonly leaseId: string }
      | undefined;
    try {
      registeredCredential =
        !input.credential && input.provider && input.provider !== 'mock'
          ? await this.registerCompactionCredentialLease(runtime, input.provider, input.sessionId)
          : undefined;
      const result = await runtime.sessions.compact({
        ...input,
        ...(registeredCredential ? { credential: registeredCredential.binding } : {}),
      });
      completedCompaction = result.compacted;
      if (result.compacted) invalidatePersistedSessionCache(input.sessionId);
      return result;
    } finally {
      if (registeredCredential) {
        await this.revokeCredentialLease(runtime, registeredCredential.leaseId);
      }
      const remaining = (this.localCompactionCallsBySession.get(input.sessionId) ?? 1) - 1;
      if (remaining > 0) this.localCompactionCallsBySession.set(input.sessionId, remaining);
      else this.localCompactionCallsBySession.delete(input.sessionId);
      // A successful compaction on the same observation remains subscribed for its canonical
      // ended/skipped event, which may be delivered just after compact() resolves. A no-op, failed
      // call, or an operation whose observation was invalidated can retire from the current fresh
      // snapshot once its already-buffered events settle.
      if (!completedCompaction || this.observations.get(input.sessionId) !== commandObservation) {
        await this.retireObservationWhenSettled(input.sessionId);
      }
    }
  }

  async resolveHistoryTurn(
    sessionId: string,
    selector: ChannelInput<'session.resolveHistoryTurn'>['selector'],
  ): Promise<ChannelOutput<'session.resolveHistoryTurn'>> {
    const runtime = await this.requireRuntime();
    if (
      !runtime.sessions.resolveHistoryTurn ||
      runtimeCapabilityVersion(runtime, 'productHistoryTurnResolution') < 2
    )
      return { status: 'unsupported' };
    if (
      selector.kind === 'item' &&
      !selector.revision &&
      (selector.source === 'history' || (!selector.inputId && !selector.outputId))
    )
      return { status: 'unavailable', reason: 'unproven_source' };
    const selected =
      selector.kind !== 'item'
        ? selector
        : selector.source === 'history'
          ? {
              kind: 'item' as const,
              source: 'history' as const,
              itemId: selector.itemId,
              revision: selector.revision!,
            }
          : { ...selector, source: 'view' as const };
    let result: ClientHistoryTurnResolution;
    try {
      result = await runtime.sessions.resolveHistoryTurn(sessionId, selected, {
        timeoutMs: RUNTIME_READ_TIMEOUT_MS,
      });
    } catch (error) {
      const reason = historyTurnChangedReason(error);
      if (reason) return { status: 'stale', reason };
      throw error;
    }
    if (result.status !== 'ready') return result;
    const activeRunId = (await this.findActiveRunId(sessionId)) ?? null;
    if (this.runtime !== runtime) return { status: 'stale', reason: 'runtime_changed' };
    const { historyBoundary, startBoundary, expectedHead, turnIndex, excerpt, hasLaterTurn } =
      result;
    return {
      status: 'ready',
      turn: { sessionId: result.sessionId, historyBoundary, startBoundary, expectedHead },
      activeRunId,
      turnIndex,
      excerpt,
      hasLaterTurn,
    };
  }

  async forkSession(input: RuntimeForkSessionInput) {
    const runtime = await this.requireRuntime();
    await this.assertHostSession(runtime, input.sessionId);
    const newSessionId =
      input.newSessionId ??
      (input.turn || input.historyBoundary ? await generateKodaxSessionId() : undefined);
    const result = await runtime.sessions
      .fork({ ...input, ...(newSessionId ? { newSessionId } : {}) })
      .catch(async (error: unknown) => {
        if (!newSessionId || !isRuntimeDaemonDisconnectFailure(error)) throw error;
        // Read the reserved child after a lost acknowledgement. Issuing a second
        // fork could otherwise leave the user with two children.
        const child = await this.requireRuntime()
          .then((host) => host.sessions.load(newSessionId))
          .catch(() => undefined);
        if (child?.id === newSessionId) return child;
        throw Object.assign(
          new Error(
            `Fork acknowledgement lost. Check the session list for ${newSessionId} before trying again.`,
            { cause: error },
          ),
          { code: 'history_write_unconfirmed' },
        );
      });
    if (result !== null) invalidatePersistedSessionCache(result.id);
    return result;
  }

  /** Runtime-owned recovery: a new Session seeded from a summary; the source stays unchanged. */
  async recoverSession(input: RuntimeRecoverSessionInput) {
    const runtime = await this.requireRuntime();
    await this.assertHostSession(runtime, input.sessionId);
    const result = await runtime.sessions.recover(input);
    invalidatePersistedSessionCache(result.id);
    return result;
  }

  async confirmSessionIdentityAlias(input: RuntimeConfirmIdentityAliasInput): Promise<void> {
    const runtime = await this.requireRuntime();
    await this.assertHostSession(runtime, input.sessionId);
    // Never infer aliases or automatically retry CAS conflicts with a newer revision.
    await runtime.sessions.confirmIdentityAlias(input);
    invalidatePersistedSessionCache(input.sessionId);
    this.invalidateTranscriptBoundary(input.sessionId);
    this.scheduleProfileRefresh(this.currentProfileCursor());
  }

  async withdrawProductInput(input: { sessionId: string; inputId: string }) {
    const runtime = await this.requireRuntime();
    await this.assertHostSession(runtime, input.sessionId);
    if (!this.productClientInstanceId) throw new Error('Main client identity is unavailable.');
    const original = await takeBackProductInput(
      runtime.runs,
      this.productClientInstanceId,
      input,
    ).catch((error: unknown) => {
      if (runtimeErrorCode(error) === 'conflict') return undefined;
      throw error;
    });
    if (!original) return { conflict: true as const };
    const { issueSessionImageAttachment } =
      await import('../window/session-attachment-protocol.js');
    const attachments = await Promise.all(
      (original.inputArtifacts ?? [])
        .filter((item) => item.kind === 'image')
        .map((item, ordinal) =>
          issueSessionImageAttachment({
            sessionId: input.sessionId,
            artifactPath: item.path,
            ordinal,
          }),
        ),
    );
    return { text: original.text, attachments };
  }

  async promoteSession(sessionId: string, tag: 'code' | 'partner'): Promise<void> {
    const runtime = await this.requireRuntime();
    const { promoteHostSession } = await import('./runtime/session-promotion.js');
    await promoteHostSession(runtime, sessionId, tag);
    invalidatePersistedSessionCache(sessionId);
    this.invalidateTranscriptBoundary(sessionId);
    this.scheduleProfileRefresh(this.currentProfileCursor());
    try {
      await this.readSessionProductView(sessionId);
    } catch (error) {
      console.warn(
        '[runtime] Display refresh after committed promotion failed:',
        sanitizeDiagnosticError(error),
      );
      this.push('session.liveInvalidated', {
        sessionId,
        runtimeId: runtime.identity.runtimeId,
        reason: 'delivery_failed',
        message: 'Session promoted; refresh its display.',
      });
    }
  }

  async rewindSession(input: RuntimeRewindSessionInput) {
    const runtime = await this.requireRuntime();
    await this.assertHostSession(runtime, input.sessionId);
    const result = await runtime.sessions.rewind(input).catch(async (error: unknown) => {
      const targetEntryId = (input.turn?.historyBoundary ?? input.historyBoundary)?.entryId;
      if (!targetEntryId || !isRuntimeDaemonDisconnectFailure(error)) throw error;
      const checked = await this.resolveHistoryTurn(input.sessionId, { kind: 'latest' }).catch(
        () => undefined,
      );
      if (
        checked?.status === 'ready' &&
        checked.turn.historyBoundary.entryId === targetEntryId &&
        checked.turn.expectedHead === targetEntryId &&
        !checked.activeRunId
      ) {
        return (await this.requireRuntime()).sessions.load(input.sessionId);
      }
      throw Object.assign(
        new Error(
          'Rewind acknowledgement lost. Refresh the saved conversation to check its head.',
          { cause: error },
        ),
        { code: 'history_write_unconfirmed' },
      );
    });
    if (result !== null) {
      invalidatePersistedSessionCache(input.sessionId);
      // Mutation success is the authoritative invalidation boundary. A caller arriving
      // immediately after rewind must never join an in-flight pre-rewind history traversal.
      this.invalidateTranscriptBoundary(input.sessionId);
      if (this.productViews.has(input.sessionId)) {
        try {
          await this.readSessionProductView(input.sessionId);
        } catch (error) {
          console.warn(
            '[runtime] Display refresh after committed Rewind failed:',
            sanitizeDiagnosticError(error),
          );
          this.push('session.liveInvalidated', {
            sessionId: input.sessionId,
            runtimeId: runtime.identity.runtimeId,
            reason: 'delivery_failed',
            message: 'Rewind committed; the SDK display needs refresh.',
          });
        }
      }
      // Rewind can replace Actor state without producing a new Actor event.
      // Drop the cached cursor so renderer reload/rewind cannot resurrect the
      // pre-rewind child tree.
      this.stopActorObservation(input.sessionId);
      if (
        this.runtime === runtime &&
        this.state === 'ready' &&
        this.desiredObservations.has(input.sessionId)
      ) {
        // Actor telemetry is best-effort here: a daemon without the agents
        // plane must not fail the completed rewind.
        try {
          await this.ensureActorObserved(runtime, input.sessionId);
        } catch (error) {
          console.warn(
            '[runtime] Agent Actor observation after rewind failed:',
            sanitizeDiagnosticError(error),
          );
        }
      }
    }
    return result;
  }

  async deleteSession(sessionId: string): Promise<'deleted' | 'not_found'> {
    const runtime = await this.requireRuntime();
    let outcome: 'deleted' | 'not_found' = 'deleted';
    try {
      await this.assertHostSession(runtime, sessionId);
      await runtime.sessions.delete(sessionId);
    } catch (error) {
      if (!isSessionNotFoundError(error)) throw error;
      outcome = 'not_found';
    }
    this.desiredObservations.delete(sessionId);
    if (this.foregroundObservationSessionId === sessionId)
      this.foregroundObservationSessionId = undefined;
    this.activeCompactionsBySession.delete(sessionId);
    this.localCompactionCallsBySession.delete(sessionId);
    this.stopActorObservation(sessionId);
    const observed = this.observations.get(sessionId);
    if (observed) {
      observed.observation.close();
      this.observations.delete(sessionId);
    }
    this.invalidateTranscriptBoundary(sessionId);
    this.activeRuns.delete(sessionId);
    this.projectedCompactionEntries.delete(sessionId);
    this.projectedCompactionEvents.delete(sessionId);
    this.resolvedCompactionEvents.delete(sessionId);
    for (const [runId, continuation] of this.continuationPrompts) {
      if (continuation.sessionId === sessionId) this.continuationPrompts.delete(runId);
    }
    const sessionCredentialLeases = [...this.credentialLeases.values()]
      .filter((binding) => binding.sessionId === sessionId)
      .map((binding) => this.revokeCredentialLease(runtime, binding.leaseId));
    await Promise.all(sessionCredentialLeases);
    this.projectionController.removeSessionLive(sessionId);
    this.persistedIdentityTokens.delete(sessionId);
    this.runtimeSessionIds.delete(sessionId);
    this.liveProjectionRevisions.delete(sessionId);
    this.productViews.delete(sessionId);
    this.childAgentLive.delete(sessionId);
    this.unsentDrafts.delete(sessionId);
    this.acceptedInputObservationDemands.delete(sessionId);
    invalidatePersistedSessionCache(sessionId);
    this.scheduleProfileRefresh(this.currentProfileCursor());
    return outcome;
  }

  async updateSessionSettings(
    sessionId: string,
    patch: RuntimeSessionSettingsPatch,
    identity?: RuntimeSessionIdentity,
  ): Promise<void> {
    const previous = this.settingsUpdateLocks.get(sessionId) ?? Promise.resolve();
    const current = previous
      .catch(() => undefined)
      .then(() => this.updateSessionSettingsUnlocked(sessionId, patch, identity));
    this.settingsUpdateLocks.set(sessionId, current);
    try {
      await current;
    } finally {
      if (this.settingsUpdateLocks.get(sessionId) === current) {
        this.settingsUpdateLocks.delete(sessionId);
      }
    }
  }

  async getSessionSettingsVersioned(sessionId: string) {
    const runtime = await this.requireRuntime();
    await this.assertHostSession(runtime, sessionId);
    return runtime.sessions.getSettingsVersioned(sessionId);
  }

  private async updateSessionSettingsUnlocked(
    sessionId: string,
    patch: RuntimeSessionSettingsPatch,
    identity?: RuntimeSessionIdentity,
  ): Promise<void> {
    const runtime = await this.requireRuntime();
    const observed = this.observations.get(sessionId);
    const hasCurrentObservation =
      observed !== undefined && observed.runtime === runtime && this.state === 'ready';
    if (identity) {
      if (identity.sessionId !== sessionId) {
        throw new Error('Runtime session identity does not match the settings target.');
      }
      await this.ensureSession(identity);
    } else if (!hasCurrentObservation) {
      // IPC/RealSession already owns the project/surface scope. Settings APIs and Runtime apply
      // their own Session identity/revision checks, so a mutable full-history read here is both
      // redundant and capable of rejecting a healthy active Session with data_changed.
      await this.assertPersistedSessionIdentity(sessionId);
    }
    this.assertPartnerWorkMode(sessionId, patch.workMode);
    let current = hasCurrentObservation
      ? structuredClone(observed.settings)
      : await runtime.sessions.getSettingsVersioned(sessionId);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const effectivePatch = await this.withMissingAutoModeDefaults(current.value, patch);
      const changed = Object.entries(effectivePatch).some(([key, value]) => {
        const currentValue = current.value[key as keyof typeof current.value];
        // Runtime patch `null` means delete, whereas a settings snapshot represents
        // an absent value as `undefined`. Treating null and undefined as different
        // caused every send/run boundary to issue a redundant revisioned write.
        return value === null
          ? currentValue !== undefined
          : !isDeepStrictEqual(currentValue, value);
      });
      if (!changed) return;
      try {
        const updated = await runtime.sessions.updateSettingsVersioned(sessionId, effectivePatch, {
          expectedRevision: current.revision,
        });
        this.recordObservedSettings(sessionId, runtime, updated);
        return;
      } catch (error) {
        if (attempt === 2 || !isSessionSettingsRevisionConflict(error)) throw error;
        current = await runtime.sessions.getSettingsVersioned(sessionId);
      }
    }
  }

  private recordObservedSettings(
    sessionId: string,
    runtime: KodaXDaemonRuntime,
    settings: RuntimeSessionObservationSnapshot['settings'],
  ): void {
    const state = this.observations.get(sessionId);
    if (
      state === undefined ||
      state.runtime !== runtime ||
      settings.revision < state.settings.revision
    ) {
      return;
    }
    state.settings = structuredClone(settings);
  }

  private async withMissingAutoModeDefaults(
    current: RuntimeSessionSettings,
    patch: RuntimeSessionSettingsPatch,
  ): Promise<RuntimeSessionSettingsPatch> {
    if (
      current.autoModeClassifierModel !== undefined ||
      patch.autoModeClassifierModel !== undefined
    ) {
      return patch;
    }
    let defaults: KodaxAutoModeDefaults;
    try {
      defaults = await this.autoModeDefaultsResolver();
    } catch (error) {
      console.warn(
        '[runtime] Auto LLM classifier defaults load failed; using SDK defaults:',
        sanitizeDiagnosticError(error),
      );
      defaults = {};
    }
    return {
      ...patch,
      ...(current.autoModeClassifierModel === undefined &&
      patch.autoModeClassifierModel === undefined &&
      defaults.classifierModel !== undefined
        ? { autoModeClassifierModel: defaults.classifierModel }
        : {}),
    };
  }

  async ensureObserved(sessionId: string): Promise<void> {
    const current = this.observations.get(sessionId);
    if (current !== undefined && current.runtime === this.runtime && this.state === 'ready') {
      this.desiredObservations.add(sessionId);
      return;
    }
    if (!this.hasActiveRuntimeOwnershipEvidence(sessionId)) {
      await this.assertPersistedSessionIdentity(sessionId);
    }
    this.desiredObservations.add(sessionId);
    if (this.observations.has(sessionId)) return;
    const existing = this.observationPromises.get(sessionId);
    if (existing) return existing;
    const pending = this.openObservation(sessionId, {
      trustPersistedOwnership: true,
    }).finally(() => {
      if (this.observationPromises.get(sessionId) === pending) {
        this.observationPromises.delete(sessionId);
      }
    });
    this.observationPromises.set(sessionId, pending);
    return pending;
  }

  async readSessionLiveSnapshot(
    sessionId: string,
    retainObservation = false,
  ): Promise<SpaceSessionLiveProjectionT> {
    const request = retainObservation ? ++this.foregroundObservationRequest : undefined;
    if (retainObservation) await this.ensureObserved(sessionId);
    const state = retainObservation ? this.observations.get(sessionId) : undefined;
    if (state && request === this.foregroundObservationRequest) {
      const previous = this.foregroundObservationSessionId;
      this.foregroundObservationSessionId = sessionId;
      if (previous && previous !== sessionId)
        void this.retireObservationWhenSettled(previous).catch((error: unknown) => {
          console.warn(
            '[runtime] previous foreground observation retirement failed:',
            sanitizeDiagnosticError(error),
          );
        });
    }
    await this.readObservedSessionLiveSnapshot(sessionId);
    const observed = this.observations.get(sessionId);
    if (observed && observed.runtime === this.runtime) {
      const view = await readRuntimeSessionView(observed.runtime.sessions, sessionId);
      if (this.observations.get(sessionId) !== observed || observed.runtime !== this.runtime) {
        throw new Error('Runtime changed while restoring the input queue.');
      }
      this.updateProductQueue(observed, view.queue);
    }
    const projection = this.projectionController.sessionLiveSnapshot(sessionId);
    const runtime = this.runtime;
    if (!runtime || runtime.identity.runtimeId !== projection.cursor.runtimeId) {
      throw new Error('Runtime changed while restoring the live transcript.');
    }
    const recovered = await recoverRuntimeToolHistory(runtime.sessions, projection);
    if (this.runtime !== runtime || this.state !== 'ready') {
      throw new Error('Runtime changed while replaying the live transcript tools.');
    }
    return recovered;
  }

  async readSessionProductView(sessionId: string): Promise<SessionProductView> {
    await this.ensureObserved(sessionId);
    // Observation also attaches Actor telemetry, whose first tree read claims the Actor runtime.
    // A cold claim rewrites Session metadata and so the history revision; on large Sessions it
    // lands after this read unless awaited. Attach failures are reported at the attach site.
    await this.actorObservations.get(sessionId)?.ready.catch(() => undefined);
    const state = this.observations.get(sessionId);
    if (state) {
      const readCurrent = async (): Promise<void> => {
        const current = await readRuntimeSessionView(state.runtime.sessions, sessionId);
        await this.confirmPromotedViewMetadata(state, current);
        await this.replaceProductView(state, current);
      };
      const read = state.productViewQueue.then(readCurrent, readCurrent);
      state.productViewQueue = read;
      await read;
      // Frames arriving during the read follow it, so a captured snapshot cannot roll them back.
      await state.productViewQueue;
      if (state.runtime !== this.runtime)
        throw new Error('Runtime changed while reading Session view.');
    }
    const view = this.productViews.get(sessionId);
    if (!view || view.runtimeId !== this.runtime?.identity.runtimeId) {
      throw new Error('SDK did not supply the current Session view.');
    }
    this.retireObservationIfQuiescent(sessionId);
    return view;
  }

  async readProductHistory(
    sessionId: string,
    cursor?: string,
    around?: ChannelInput<'session.history'>['around'],
  ): Promise<
    | {
        outcome: 'ready';
        page: (Omit<ClientHistoryPage, 'items'> & { items: SessionProductItem[] }) | null;
      }
    | { outcome: 'data_changed' }
  > {
    const runtime = await this.requireRuntime();
    await this.assertPersistedSessionIdentityIfChanged(sessionId);
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const page = await this.readProductHistoryPage(
          runtime,
          sessionId,
          cursor,
          attempt === 0,
          around,
        );
        if (this.runtime !== runtime)
          throw new Error('Runtime changed while reading Session history.');
        return { outcome: 'ready', page };
      } catch (error) {
        if (this.runtime !== runtime)
          throw new Error('Runtime changed while reading Session history.');
        // A lock conflict can precede a topology conflict after cold recovery. Both
        // refreshes stay bounded and use public reads; input and Runs are never replayed.
        // A refresh that fails is classified exactly like the read it replaced.
        const failure =
          attempt < 2 && !around && cursor === undefined && isHistoryReadBoundaryConflict(error)
            ? await runtime.sessions.load(sessionId).then(
                () => undefined,
                (refreshError: unknown) => refreshError,
              )
            : error;
        if (this.runtime !== runtime)
          throw new Error('Runtime changed while refreshing Session history.');
        if (failure === undefined) continue;
        if (isRuntimeResyncRequired(failure)) {
          getDiagnosticsLogger()?.warn('session-history', 'read_data_changed', undefined, {
            continuation: cursor !== undefined,
            located: around !== undefined,
            attempt,
            code: runtimeErrorCode(failure),
            message: failure instanceof Error ? failure.message : String(failure),
          });
          return { outcome: 'data_changed' };
        }
        if (isSessionNotFoundError(failure)) return { outcome: 'ready', page: null };
        throw failure;
      }
    }
    return { outcome: 'data_changed' };
  }

  private async readProductHistoryPage(
    runtime: KodaXDaemonRuntime,
    sessionId: string,
    cursor?: string,
    refreshView = true,
    around?: ChannelInput<'session.history'>['around'],
  ): Promise<(Omit<ClientHistoryPage, 'items'> & { items: SessionProductItem[] }) | null> {
    // First observation can update SDK-owned Session metadata. Establish it before capturing
    // the newest history revision so its continuation cursor is not stale on arrival.
    if (around && runtimeCapabilityVersion(runtime, 'productHistoryLocation') < 2) return null;
    const startedAt = performance.now();
    if (cursor === undefined && refreshView && !around)
      await this.readSessionProductView(sessionId);
    if (this.unsentDrafts.get(sessionId) === runtime.identity.runtimeId) return null;
    const readAt = performance.now();
    const page = await runtime.sessions.readHistory(
      sessionId,
      around
        ? { around, limit: 30, timeoutMs: RUNTIME_READ_TIMEOUT_MS }
        : { ...(cursor ? { cursor } : {}), limit: 150, timeoutMs: RUNTIME_READ_TIMEOUT_MS },
    );
    if (!page) return null;
    const projectAt = performance.now();
    const items = await projectProductItems(
      sessionId,
      page.items,
      [],
      this.productImageReader(runtime, sessionId, 'history'),
    );
    // F144 baseline: separates the SDK read (daemon IPC + KodaX parse) from Space projection.
    getDiagnosticsLogger()?.debug('session-history', 'page_read', undefined, {
      items: items.length,
      viewMs: Math.round(readAt - startedAt),
      sdkReadMs: Math.round(projectAt - readAt),
      projectMs: Math.round(performance.now() - projectAt),
    });
    return { ...page, items };
  }

  async sessionGoal(
    sessionId: string,
    command:
      | { readonly action: 'read' | 'pause' | 'resume' | 'clear' }
      | { readonly action: 'create'; readonly objective: string; readonly tokenBudget?: number },
  ) {
    const { kodaxHost } = await import('./host.js');
    const local = kodaxHost.get(sessionId);
    if (local)
      await this.ensureSession({
        sessionId,
        projectRoot: local.projectRoot,
        surface: local.surface,
        ephemeral: local.ephemeral ?? false,
      });
    const runtime = await this.requireRuntime();
    await this.assertHostSession(runtime, sessionId);
    switch (command.action) {
      case 'read':
        return runtime.sessions.readGoal(sessionId);
      case 'pause':
        return runtime.sessions.pauseGoal(sessionId);
      case 'resume':
        return runtime.sessions.resumeGoal(sessionId);
      case 'clear':
        await runtime.sessions.clearGoal(sessionId);
        return null;
      case 'create':
        return runtime.sessions.createGoal({
          sessionId,
          objective: command.objective,
          ...(command.tokenBudget !== undefined ? { tokenBudget: command.tokenBudget } : {}),
        });
    }
  }

  async readWorkMode(sessionId: string) {
    const runtime = await this.requireRuntime();
    await this.assertHostSession(runtime, sessionId);
    return readSessionWorkMode(runtime, sessionId);
  }

  async updateWorkMode(input: ChannelInput<'session.setWorkMode'>) {
    const runtime = await this.requireRuntime();
    await this.assertHostSession(runtime, input.sessionId);
    this.assertPartnerWorkMode(input.sessionId, input.workMode);
    const result = await setSessionWorkMode(
      runtime,
      input.sessionId,
      input.workMode,
      input.expectedRevision,
    );
    if (this.runtime !== runtime)
      throw new Error('Host changed while setting work mode; refresh the Session.');
    if (!this.observations.has(input.sessionId))
      this.projectionController.removeSessionLive(input.sessionId);
    // Idle observations may already be retired; commands must still refresh every client UI.
    this.push('session.liveInvalidated', {
      sessionId: input.sessionId,
      runtimeId: runtime.identity.runtimeId,
      reason: 'settings_changed',
      message: 'Session work mode changed; refresh the Host settings.',
    });
    return result;
  }

  private assertPartnerWorkMode(
    sessionId: string,
    workMode: RuntimeSessionSettingsPatch['workMode'],
  ): void {
    if (
      this.sessionSurfaces.get(sessionId) === 'partner' &&
      workMode !== undefined &&
      workMode !== 'agent'
    )
      throw Object.assign(new Error('Partner Sessions use Agent work mode.'), {
        code: 'invalid_input',
      });
  }

  async readProductItem(input: {
    sessionId: string;
    itemId: string;
    source: 'view' | 'history';
    part: 'text' | 'input' | 'original';
    offset: number;
  }) {
    const runtime = await this.requireRuntime();
    await this.assertPersistedSessionIdentityIfChanged(input.sessionId);
    const options = { part: input.part, offset: input.offset };
    const chunk =
      input.source === 'history'
        ? await runtime.sessions.readHistoryEntry(input.sessionId, input.itemId, options)
        : await runtime.sessions.readViewItem(input.sessionId, input.itemId, options);
    if (this.runtime !== runtime) throw new Error('Runtime changed while reading Session item.');
    return chunk;
  }

  async searchProductHistory(sessionId: string, query: string): Promise<ClientHistorySearchResult> {
    const runtime = await this.requireRuntime();
    await this.assertPersistedSessionIdentityIfChanged(sessionId);
    const result = await runtime.sessions.searchHistory(sessionId, { query });
    if (this.runtime !== runtime)
      throw new Error('Runtime changed while searching Session history.');
    return result;
  }

  /** beta.1 may retain the old tag in its view; only a formal read can confirm promotion. */
  private async confirmPromotedViewMetadata(
    state: RuntimeSessionObservationState,
    view: ClientSessionView,
  ): Promise<void> {
    if (
      view.session.tag !== SPACE_EPHEMERAL_SESSION_TAG ||
      this.confirmedPromotedViews.get(state.runtime)?.has(state.sessionId)
    )
      return;
    const metadata = await state.runtime.sessions.load(state.sessionId);
    if (metadata.id !== state.sessionId)
      throw new Error('Host returned another Session metadata record.');
    if (metadata.tag !== 'code' && metadata.tag !== 'partner') return;
    const confirmed = this.confirmedPromotedViews.get(state.runtime) ?? new Set<string>();
    confirmed.add(state.sessionId);
    this.confirmedPromotedViews.set(state.runtime, confirmed);
  }

  private async replaceProductView(
    state: RuntimeSessionObservationState,
    view: ClientSessionView,
  ): Promise<void> {
    if (view.session.id !== state.sessionId)
      throw new Error('SDK view belongs to another Session.');
    if (
      view.session.tag === SPACE_EPHEMERAL_SESSION_TAG &&
      !this.confirmedPromotedViews.get(state.runtime)?.has(state.sessionId)
    )
      return;
    const previous = this.productViews.get(state.sessionId);
    const activity =
      view.activity && (view.activity.streaming || view.activity.reasoning)
        ? {
            runId: view.activity.runId,
            ...(view.activity.streaming ? { streaming: view.activity.streaming } : {}),
            ...(view.activity.reasoning
              ? {
                  reasoning: {
                    ...view.activity.reasoning,
                    fallbacks: view.activity.reasoning.fallbacks.map((value) => ({ ...value })),
                  },
                }
              : {}),
          }
        : undefined;
    const items = await projectProductItems(
      state.sessionId,
      view.items,
      previous?.runtimeId === state.runtime.identity.runtimeId ? previous.items : [],
      this.productImageReader(state.runtime, state.sessionId, 'view'),
    );
    if (this.runtime !== state.runtime || this.observations.get(state.sessionId) !== state) return;
    if (
      (view.session.msgCount ?? 0) > 0 ||
      view.items.some((item) => item.type === 'user' && item.outputState === 'committed')
    )
      this.unsentDrafts.delete(state.sessionId);
    if (
      previous?.runtimeId !== state.runtime.identity.runtimeId ||
      !isDeepStrictEqual(previous.items, items) ||
      !isDeepStrictEqual(previous.activity, activity)
    ) {
      const next = {
        sessionId: state.sessionId,
        runtimeId: state.runtime.identity.runtimeId,
        revision: (previous?.revision ?? 0) + 1,
        ...(activity ? { activity } : {}),
        items,
      };
      this.productViews.set(state.sessionId, next);
      this.push('session.productChanged', next);
    }
    // Admission demand protects the asynchronous image projection as well as SDK delivery.
    await this.reconcileInputObservationDemands(state, view);
  }

  private productImageReader(
    runtime: KodaXDaemonRuntime,
    sessionId: string,
    source: 'view' | 'history',
  ): HostItemReader {
    return async (itemId, options) => {
      if (this.runtime !== runtime || this.state !== 'ready')
        throw new Error('Image belongs to a previous Host.');
      await this.assertPersistedSessionIdentityIfChanged(sessionId);
      const result =
        source === 'history'
          ? await runtime.sessions.readHistoryEntry(sessionId, itemId, options)
          : await runtime.sessions.readViewItem(sessionId, itemId, options);
      if (this.runtime !== runtime || this.state !== 'ready')
        throw new Error('Host changed while reading an image.');
      return result;
    };
  }

  private async readObservedSessionLiveSnapshot(
    sessionId: string,
  ): Promise<SpaceSessionLiveProjectionT> {
    await this.assertPersistedSessionIdentityIfChanged(sessionId);
    const currentObservation = this.observations.get(sessionId);
    if (
      currentObservation !== undefined &&
      currentObservation.runtime === this.runtime &&
      this.state === 'ready'
    ) {
      const pending = currentObservation.eventQueue;
      await pending;
      if (
        this.observations.get(sessionId) === currentObservation &&
        currentObservation.runtime === this.runtime &&
        this.state === 'ready'
      ) {
        const snapshot = this.projectionController.sessionLiveSnapshot(sessionId);
        if (currentObservation.eventQueue === pending) {
          this.retireObservationIfQuiescent(sessionId);
        }
        return snapshot;
      }
    }

    const opening = this.observationPromises.get(sessionId);
    if (opening !== undefined) {
      await opening;
    } else {
      const cached = this.cachedSessionLiveSnapshot(sessionId);
      if (cached !== undefined) return cached;
      this.desiredObservations.add(sessionId);
      const pending = this.openObservation(sessionId, {
        trustPersistedOwnership: true,
      }).finally(() => {
        if (this.observationPromises.get(sessionId) === pending) {
          this.observationPromises.delete(sessionId);
        }
      });
      this.observationPromises.set(sessionId, pending);
      await pending;
    }
    const installed = this.observations.get(sessionId);
    const installedQueue = installed?.eventQueue;
    if (installedQueue !== undefined) await installedQueue;
    const snapshot = this.projectionController.sessionLiveSnapshot(sessionId);
    if (installed !== undefined && installed.eventQueue === installedQueue) {
      this.retireObservationIfQuiescent(sessionId);
    }
    return snapshot;
  }

  async readRuntimeProfileSnapshot(): Promise<SpaceRuntimeProfileProjectionT> {
    if (this.runtimeProfileSnapshotPromise !== null) return this.runtimeProfileSnapshotPromise;
    const pending = (async () => {
      await this.refreshProfileAfterConflict(this.currentProfileCursor());
      return this.projectionController.profileSnapshot();
    })().finally(() => {
      if (this.runtimeProfileSnapshotPromise === pending) {
        this.runtimeProfileSnapshotPromise = null;
      }
    });
    this.runtimeProfileSnapshotPromise = pending;
    return pending;
  }

  requestRuntimeProfileRefresh(): void {
    void this.readRuntimeProfileSnapshot()
      .then(() => {
        this.profileRefreshFailureWarningShown = false;
      })
      .catch((error: unknown) => {
        this.lastError = sanitizeDiagnosticError(error);
        if (!this.profileRefreshFailureWarningShown) {
          console.warn(
            '[runtime] profile reconciliation failed; retaining the last known projection:',
            this.lastError,
          );
          this.profileRefreshFailureWarningShown = true;
        }
      });
  }

  private cachedSessionLiveSnapshot(sessionId: string): SpaceSessionLiveProjectionT | undefined {
    let cached: SpaceSessionLiveProjectionT;
    try {
      cached = this.projectionController.sessionLiveSnapshot(sessionId);
    } catch (error: unknown) {
      if (error instanceof RuntimeProjectionUnavailableError) return undefined;
      throw error;
    }
    if (this.state !== 'ready' || this.runtime?.identity.runtimeId !== cached.cursor.runtimeId) {
      return undefined;
    }
    const profile = this.projectionController.profileSnapshot();
    const session = profile.sessions.find((candidate) => candidate.sessionId === sessionId);
    if (session === undefined) return undefined;
    if (session.activeRun?.runId !== cached.activeRun?.runId) return undefined;
    if (session.activeRun?.phase !== cached.activeRun?.phase) return undefined;
    if (session.queuedRuns.length !== cached.queuedRuns.length) return undefined;
    if (
      session.queuedRuns.some(
        (run, index) =>
          run.runId !== cached.queuedRuns[index]?.runId ||
          run.phase !== cached.queuedRuns[index]?.phase,
      )
    ) {
      return undefined;
    }
    if (session.lastTerminalRun?.runId !== cached.lastTerminalRun?.runId) return undefined;
    if (session.lastTerminalRun?.phase !== cached.lastTerminalRun?.phase) return undefined;
    const profilePendingInteractions = profile.interactions
      .filter(
        (interaction) =>
          interaction.state === 'pending' && interaction.request.sessionId === sessionId,
      )
      .map((interaction) => `${interaction.kind}:${interaction.request.reqId}`)
      .sort();
    const cachedPendingInteractions = cached.interactions
      .filter((interaction) => interaction.state === 'pending')
      .map((interaction) => `${interaction.kind}:${interaction.request.reqId}`)
      .sort();
    if (
      profilePendingInteractions.length !== cachedPendingInteractions.length ||
      profilePendingInteractions.some(
        (identity, index) => identity !== cachedPendingInteractions[index],
      )
    ) {
      return undefined;
    }
    return cached;
  }

  private previousLiveProjectionRevision(sessionId: string, runtimeId: string): number {
    const watermark = this.liveProjectionRevisions.get(sessionId);
    let revision = watermark?.runtimeId === runtimeId ? watermark.revision : 0;
    try {
      const previous = this.projectionController.sessionLiveSnapshot(sessionId);
      if (previous.cursor.runtimeId === runtimeId) {
        revision = Math.max(revision, previous.projectionRevision);
      }
    } catch (error: unknown) {
      if (!(error instanceof RuntimeProjectionUnavailableError)) throw error;
    }
    return revision;
  }

  private recordLiveProjectionRevision(projection: SpaceSessionLiveProjectionT): void {
    this.liveProjectionRevisions.set(projection.sessionId, {
      runtimeId: projection.cursor.runtimeId,
      revision: projection.projectionRevision,
    });
  }

  private compactionObservationKey(event: RuntimeTypedEvent): string {
    const payload = runtimeEventRecord(event.payload);
    const meta = runtimeEventRecord(payload?.meta);
    const contextId =
      (typeof payload?.contextId === 'string' ? payload.contextId : undefined) ??
      (typeof meta?.contextId === 'string' ? meta.contextId : undefined) ??
      (typeof payload?.agentId === 'string' ? payload.agentId : undefined) ??
      (typeof meta?.agentId === 'string' ? meta.agentId : undefined) ??
      'unknown';
    return `${event.runId}\0${contextId}`;
  }

  private updateObservationDemandFromEvent(event: RuntimeTypedEvent): void {
    if (
      event.type === 'run.queued' ||
      event.type === 'run.started' ||
      event.type === 'permission.requested' ||
      event.type === 'user_input.requested'
    ) {
      this.desiredObservations.add(event.sessionId);
    }
    if (
      event.type === 'context.compaction.started' ||
      event.type === 'context.compaction.finished'
    ) {
      // `finished` means the compaction result has been produced, not that the
      // context lifecycle is over. In particular, committed boundaries may be
      // reconciled asynchronously before the canonical `ended` event arrives.
      // Replayed/restored streams may also begin at `finished`, so it must be
      // sufficient on its own to retain the observation.
      this.desiredObservations.add(event.sessionId);
      const active = this.activeCompactionsBySession.get(event.sessionId) ?? new Set<string>();
      active.add(this.compactionObservationKey(event));
      this.activeCompactionsBySession.set(event.sessionId, active);
    } else if (
      event.type === 'context.compaction.ended' ||
      event.type === 'context.compaction.skipped'
    ) {
      const active = this.activeCompactionsBySession.get(event.sessionId);
      if (active) {
        active.delete(this.compactionObservationKey(event));
        if (active.size === 0) this.activeCompactionsBySession.delete(event.sessionId);
      }
    }
  }

  /**
   * Retire long-lived Session and Actor observers once the authoritative projection is quiescent.
   * Keeping terminal Sessions in desiredObservations makes every reconnect rebuild their reducers
   * serially and leaves one Actor long-poll per historical Session running forever.
   */
  private retireObservationIfQuiescent(sessionId: string): boolean {
    const state = this.observations.get(sessionId);
    if (
      !state ||
      this.foregroundObservationSessionId === sessionId ||
      this.activeRuns.has(sessionId) ||
      this.pendingRunAdmissionsBySession.has(sessionId) ||
      this.acceptedInputObservationDemands.has(sessionId)
    )
      return false;
    const projection = state.reducer.snapshot();
    const queuedInputActive = projection.queuedInputs.some(
      (input) => input.state === 'queued' || input.state === 'delivering',
    );
    const interactionPending = projection.interactions.some(
      (interaction) => interaction.state === 'pending',
    );
    if (
      projection.activeRun !== undefined ||
      projection.queuedRuns.length > 0 ||
      queuedInputActive ||
      interactionPending ||
      (this.activeCompactionsBySession.get(sessionId)?.size ?? 0) > 0 ||
      (this.localCompactionCallsBySession.get(sessionId) ?? 0) > 0
    ) {
      return false;
    }
    this.desiredObservations.delete(sessionId);
    state.observation.close();
    this.observations.delete(sessionId);
    this.stopActorObservation(sessionId);
    return true;
  }

  /**
   * Observation bootstrap can buffer events until its immutable snapshot is installed. Wait for
   * that ordered queue before deciding that the snapshot is terminal; otherwise a synchronously
   * delivered run/interaction/compaction event could be discarded by premature retirement.
   */
  private async retireObservationWhenSettled(sessionId: string): Promise<boolean> {
    while (true) {
      const state = this.observations.get(sessionId);
      if (!state) return false;
      const pending = state.eventQueue;
      await pending;
      if (this.observations.get(sessionId) !== state) return false;
      if (state.eventQueue !== pending) continue;
      return this.retireObservationIfQuiescent(sessionId);
    }
  }

  async actorTreeSnapshot(sessionId: string): Promise<AgentActorTreeSnapshotT> {
    const runtime = await this.requireRuntime();
    const existing = this.actorSnapshotPromises.get(sessionId);
    if (existing?.runtime === runtime) return existing.promise;
    const token = Symbol(sessionId);
    const pending = this.readActorTreeSnapshot(runtime, sessionId).finally(() => {
      if (this.actorSnapshotPromises.get(sessionId)?.token === token) {
        this.actorSnapshotPromises.delete(sessionId);
      }
    });
    this.actorSnapshotPromises.set(sessionId, { runtime, token, promise: pending });
    return pending;
  }

  private async readActorTreeSnapshot(
    initialRuntime: KodaXDaemonRuntime,
    sessionId: string,
  ): Promise<AgentActorTreeSnapshotT> {
    let runtime = initialRuntime;
    await this.assertHostSession(runtime, sessionId, { timeoutMs: RUNTIME_READ_TIMEOUT_MS });
    await this.ensureObserved(sessionId);
    // ensureObserved may reconnect the daemon. Never attach the Actor cursor to
    // the pre-reconnect client captured above.
    runtime = await this.requireRuntime();
    await this.assertHostSession(runtime, sessionId, { timeoutMs: RUNTIME_READ_TIMEOUT_MS });
    try {
      const state = await this.ensureActorObserved(runtime, sessionId);
      const snapshot = state.observer.current() ?? (await state.observer.refreshNow());
      if (!snapshot) {
        throw new Error(`Coder daemon did not return an Agent Actor snapshot for ${sessionId}.`);
      }
      if (
        this.runtime !== runtime ||
        this.state !== 'ready' ||
        this.actorObservations.get(sessionId) !== state
      ) {
        throw new Error('Coder daemon connection changed while reading Agent Actor snapshot.');
      }
      return snapshot;
    } finally {
      // A one-shot Actor snapshot for an already-terminal Session must not turn
      // into a permanent Session observation plus 30-second Actor long-poll.
      // Active/queued/pending work keeps the observers alive through the same
      // authoritative quiescence predicate.
      await this.retireObservationWhenSettled(sessionId);
    }
  }

  private async observeSessionSerially(
    runtime: KodaXDaemonRuntime,
    sessionId: string,
    onEvent: Parameters<KodaXDaemonRuntime['sessions']['observe']>[1],
  ): Promise<RuntimeSessionObservation> {
    const previous = this.observationOpenQueues.get(runtime) ?? Promise.resolve();
    // Every caller receives its own failing promise. The queue barrier only converts the previous
    // caller's already-reported outcome into readiness for the next independent Session.
    const barrier = previous.then(
      () => undefined,
      () => undefined,
    );
    const pending = barrier.then(async () => {
      if (this.runtime !== runtime || this.state !== 'ready') {
        throw new Error('Coder daemon connection changed before session observation.');
      }
      return runtime.sessions.observe(sessionId, onEvent, { timeoutMs: RUNTIME_READ_TIMEOUT_MS });
    });
    // The caller still receives `pending` and its factual failure. Only the private queue tail is
    // made non-rejecting so one failed Session cannot poison later observation recovery.
    this.observationOpenQueues.set(
      runtime,
      pending.then(
        () => undefined,
        () => undefined,
      ),
    );
    return pending;
  }

  private projectObservationSnapshot(snapshot: RuntimeSessionObservationSnapshot): {
    readonly projection: SpaceSessionLiveProjectionT;
    readonly outputSegment?: KodaXOutputSegmentProjection;
  } {
    const projected = projectRuntimeSessionSnapshot(snapshot);
    const outputSegment = projected.activeRun
      ? snapshot.live.outputSegmentsByRun[projected.activeRun.runId]
      : undefined;
    return {
      projection: projected,
      ...(outputSegment ? { outputSegment } : {}),
    };
  }

  private async openObservation(
    sessionId: string,
    options: {
      readonly attachedRuntime?: KodaXDaemonRuntime;
      readonly trustPersistedOwnership?: boolean;
    } = {},
  ): Promise<void> {
    if (!options.trustPersistedOwnership) {
      await this.assertPersistedSessionIdentity(sessionId);
    }
    const runtime = options.attachedRuntime ?? (await this.requireRuntime());
    if (
      options.attachedRuntime !== undefined &&
      (this.runtime !== options.attachedRuntime || this.state !== 'ready')
    ) {
      throw new Error('Coder daemon connection changed before observation recovery.');
    }
    const parseRuntimeEvent =
      this.runtimeEventParser ?? (await import('@kodax-ai/kodax/runtime')).parseRuntimeEvent;
    const buffered: RuntimeTypedEvent[] = [];
    let state: RuntimeSessionObservationState | undefined;
    const observation = await this.observeSessionSerially(runtime, sessionId, (event) => {
      const parsed = parseRuntimeEvent(event);
      if (!parsed.ok) {
        throw new Error(`Malformed Runtime observation event: ${parsed.error}`);
      }
      if (!state) {
        buffered.push(parsed.event);
        return;
      }
      this.enqueueRuntimeEvent(state, parsed.event);
    });
    let installed = false;
    try {
      if (this.runtime !== runtime || this.state !== 'ready') {
        throw new Error('Coder daemon connection changed while opening a session observation.');
      }
      const session = observation.snapshot.session;
      if (!options.trustPersistedOwnership) {
        await this.assertPersistedSessionIdentity(sessionId);
      }
      if (this.runtime !== runtime || this.state !== 'ready') {
        throw new Error('Coder daemon connection changed while validating session observation.');
      }
      assertRuntimeSessionIdentity(session, { sessionId });
      const replayed = this.projectObservationSnapshot(observation.snapshot);
      const initialProjection = {
        ...replayed.projection,
        projectionRevision: Math.max(
          replayed.projection.projectionRevision,
          this.previousLiveProjectionRevision(sessionId, replayed.projection.cursor.runtimeId) + 1,
        ),
      };
      const reducer = new CoderSessionProjectionReducer(
        initialProjection,
        observation.snapshot.runs,
        replayed.outputSegment,
      );
      const initial = reducer.snapshot();
      for (const run of observation.snapshot.runs) this.runProviders.set(run.runId, run.provider);
      state = {
        sessionId,
        runtime,
        observation: {
          ...observation,
          close: () => {
            state?.productObservation?.close();
            observation.close();
          },
        },
        reducer,
        activeRunId: initial.activeRun?.runId,
        bindingRunIds: new Set(
          observation.snapshot.runs
            .filter(
              (run) =>
                run.phase !== 'completed' &&
                run.phase !== 'failed' &&
                run.phase !== 'cancelled' &&
                run.phase !== 'interrupted',
            )
            .map((run) => run.runId),
        ),
        settings: structuredClone(observation.snapshot.settings),
        transcriptSnapshotFresh: true,
        eventQueue: Promise.resolve(),
        productViewQueue: Promise.resolve(),
      };
      if (this.runtime !== runtime || this.state !== 'ready') {
        throw new Error('Coder daemon connection changed while opening a session observation.');
      }
      if (!this.desiredObservations.has(sessionId)) return;
      this.observations.set(sessionId, state);
      installed = true;
      void observation.invalidated
        .then((invalidation) => this.handleObservationInvalidation(state!, invalidation))
        .catch((error: unknown) => {
          console.warn(
            `[runtime] observation invalidation signal failed for ${sessionId}:`,
            sanitizeDiagnosticError(error),
          );
        });
      this.advanceProfileCursor(runtime, observation.snapshot.seq);
      // A retired observation deliberately leaves its final projection cached for cheap reads.
      // Once a new daemon observation has been installed, that snapshot supersedes the cache even
      // when its daemon cursor is unchanged. Remove the old cache atomically before applying the
      // fresh snapshot; the independent revision watermark still prevents renderer rollback.
      this.projectionController.removeSessionLive(sessionId);
      if (!this.projectionController.replaceSessionLive(initial)) {
        throw new Error(`Runtime rejected the authoritative live snapshot for ${sessionId}.`);
      }
      this.recordLiveProjectionRevision(initial);
      this.publishSessionStatistics(sessionId);
      state.productObservation = await runtime.sessions.observeView(
        sessionId,
        (view) => {
          if (!state || this.observations.get(sessionId) !== state || this.runtime !== runtime)
            return;
          this.updateProductQueue(state, view.queue);
          const currentState = state;
          currentState.productViewQueue = currentState.productViewQueue.then(
            () => this.replaceProductView(currentState, view),
            () => this.replaceProductView(currentState, view),
          );
          void currentState.productViewQueue.catch((error: unknown) => {
            console.warn(
              '[runtime] SDK Session view delivery failed:',
              sanitizeDiagnosticError(error),
            );
          });
        },
        {
          onStatus: (status) => {
            if (
              status.state === 'live' ||
              (status.state === 'closed' && status.reason === 'client') ||
              !state ||
              this.runtime !== runtime ||
              this.observations.get(sessionId) !== state ||
              this.rollbackInProgress
            )
              return;
            void this.handleObservationInvalidation(state, {
              code: 'observation_invalidated',
              reason: 'delivery_failed',
              runtimeId: runtime.identity.runtimeId,
              message: status.message ?? 'Product view is unavailable.',
            }).catch((error) =>
              console.warn(
                '[runtime] product view recovery failed:',
                sanitizeDiagnosticError(error),
              ),
            );
          },
        },
      );
      if (this.observations.get(sessionId) !== state || this.runtime !== runtime) {
        state.productObservation.close();
        return;
      }
      await state.productViewQueue;
      for (const event of buffered) {
        this.enqueueRuntimeEvent(state, event);
      }
      // Credential/host-tool lease attachment and Space settings persistence are recovery side
      // effects, not prerequisites for painting the immutable Runtime snapshot. Keep them outside
      // both the cold-observe queue and this Session's core live projection path.
      void this.resumeSnapshotBindings(runtime, observation.snapshot, state).catch(
        (error: unknown) => {
          if (this.runtime !== runtime || this.state !== 'ready') return;
          console.warn(
            `[runtime] session binding recovery failed for ${sessionId}:`,
            sanitizeDiagnosticError(error),
          );
        },
      );
      void this.syncSpaceSessionSettings(
        runtime,
        sessionId,
        observation.snapshot.settings.revision,
        observation.snapshot.settings.value,
      ).catch((error: unknown) => {
        if (this.runtime !== runtime || this.state !== 'ready') return;
        console.warn(
          `[runtime] session settings recovery failed for ${sessionId}:`,
          sanitizeDiagnosticError(error),
        );
      });
      // Actor telemetry is best-effort: a daemon without the agents plane (or a
      // telemetry attach failure) must not fail session observation — the same
      // policy as the post-rewind re-attach below. actorTreeSnapshot still
      // surfaces the factual error to the renderer on demand.
      void this.ensureActorObserved(runtime, sessionId).catch((error: unknown) => {
        console.warn(
          '[runtime] Agent Actor observation attach failed:',
          sanitizeDiagnosticError(error),
        );
      });
      for (const run of observation.snapshot.runs) {
        const continuation = this.continuationPrompts.get(run.runId);
        if (continuation && run.phase !== 'queued') {
          this.continuationPrompts.delete(run.runId);
          this.push('session.event', {
            kind: 'queued_user_prompt_started',
            sessionId: continuation.sessionId,
            queueId: run.productInput?.inputId ?? run.runId,
            queueMode: 'after-turn',
            content: continuation.content,
            ...(run.turnId ? { turnId: run.turnId, turnUserOrdinal: 0 } : {}),
          });
        }
      }
    } catch (error) {
      if (installed && this.observations.get(sessionId) === state) {
        this.observations.delete(sessionId);
      }
      installed = false;
      throw error;
    } finally {
      if (!installed) observation.close();
    }
  }

  private async handleObservationInvalidation(
    state: RuntimeSessionObservationState,
    invalidation: RuntimeObservationInvalidation,
  ): Promise<void> {
    if (this.observations.get(state.sessionId) !== state) return;
    const invalidationMessage =
      sanitizeDiagnosticError(invalidation.message) ||
      'The Runtime observation must be rebuilt from a fresh snapshot.';
    console.warn(
      `[runtime] observation invalidated for ${state.sessionId} (${invalidation.reason}): ${invalidationMessage}`,
    );
    this.observations.delete(state.sessionId);
    state.observation.close();
    this.stopActorObservation(state.sessionId);
    // The replacement snapshot is authoritative for runs/queues/interactions but exposes no
    // active-compaction state. Markers derived from the invalid event stream are therefore no
    // longer provable. A Space-issued compact() still awaiting its command promise remains
    // protected independently by localCompactionCallsBySession.
    this.activeCompactionsBySession.delete(state.sessionId);
    this.projectionController.removeSessionLive(state.sessionId);

    // Tell the renderer to discard its stale projection immediately. Reopening
    // the daemon observation may involve transport recovery and must not keep
    // the invalid snapshot visible for that entire wait.
    this.push('session.liveInvalidated', {
      sessionId: state.sessionId,
      runtimeId: invalidation.runtimeId,
      reason: invalidation.reason,
      message: invalidationMessage,
    });

    let resyncError: unknown;
    if (
      this.desiredObservations.has(state.sessionId) &&
      this.runtime === state.runtime &&
      this.state === 'ready'
    ) {
      try {
        // This is recovery of an observation whose persisted Coder ownership and daemon Session
        // identity were already validated. Re-reading the full persisted Session here races the
        // active Run's normal writer lock and can keep live controls absent for minutes. The same
        // Runtime identity plus the fresh daemon snapshot are the recovery fence; a new explicit
        // ensureObserved() still performs the full persisted ownership check.
        const existing = this.observationPromises.get(state.sessionId);
        if (existing) {
          await existing;
        }
        // An invalidation may arrive after the initial observation installed its state but before
        // that opening promise's finally handler ran. Re-check after awaiting it; otherwise the
        // invalidation would consume the only recovery attempt.
        if (!this.observations.has(state.sessionId)) {
          const pending = this.openObservation(state.sessionId, {
            attachedRuntime: state.runtime,
            trustPersistedOwnership: true,
          }).finally(() => {
            if (this.observationPromises.get(state.sessionId) === pending) {
              this.observationPromises.delete(state.sessionId);
            }
          });
          this.observationPromises.set(state.sessionId, pending);
          await pending;
        }
        await this.retireObservationWhenSettled(state.sessionId);
      } catch (error) {
        resyncError = error;
      }
    }

    if (resyncError !== undefined) {
      this.lastError = sanitizeDiagnosticError(resyncError);
      // The profile is the bounded fallback for controls while session.live is absent. Reconcile
      // it from the same Runtime so a terminal Run that raced the failed observation cannot leave
      // Stop visible forever. A successful snapshot is fresh even though this one Session's
      // detailed observation failed, and must remain usable if the Run is still active. Only when
      // the profile read itself fails do we mark the connection stale and reject the old fallback.
      try {
        await this.refreshProfile(this.currentProfileCursor());
      } catch (profileError) {
        console.warn(
          `[runtime] profile reconciliation after observation failure also failed for ${state.sessionId}:`,
          sanitizeDiagnosticError(profileError),
        );
        this.publishUnavailable('degraded', this.lastError);
      }
      console.warn(`[runtime] observation resync failed for ${state.sessionId}:`, this.lastError);
    }
  }

  private async ensureActorObserved(
    runtime: KodaXDaemonRuntime,
    sessionId: string,
  ): Promise<RuntimeActorObservationState> {
    const existing = this.actorObservations.get(sessionId);
    if (existing?.runtime === runtime) {
      await existing.ready;
      return existing;
    }
    if (!runtime.agents.enabled) {
      // Without this guard a daemon with the agents plane disabled would attach
      // an observer whose every refresh fails and retries forever.
      throw new Error(
        'This Coder daemon does not enable the agents plane; Agent Actor telemetry is unavailable.',
      );
    }
    this.stopActorObservation(sessionId);

    let state: RuntimeActorObservationState;
    const observer = new RuntimeAgentTreeObserver({
      runtimeId: runtime.identity.runtimeId,
      sessionId,
      source: runtime.agents,
      onSnapshot: (snapshot) => {
        if (
          this.actorObservations.get(sessionId) !== state ||
          this.runtime !== runtime ||
          this.state !== 'ready'
        ) {
          return;
        }
        const previous = this.actorSnapshots.get(sessionId);
        if (
          previous?.runtimeId === snapshot.runtimeId &&
          previous.revision === snapshot.revision &&
          previous.eventCursor >= snapshot.eventCursor
        ) {
          return;
        }
        this.actorSnapshots.set(sessionId, snapshot);
        this.push('agent.actor.changed', snapshot);
      },
      shouldRetry: (error) => !isSessionNotFoundError(error) && this.state !== 'closed',
      onError: (error, consecutiveFailures, retryDelayMs) => {
        if (consecutiveFailures !== 1 && consecutiveFailures % 10 !== 0) return;
        console.warn(
          `[runtime] Agent Actor observation for ${sessionId} failed ` +
            `(attempt ${consecutiveFailures}, retry ${retryDelayMs}ms): ` +
            sanitizeDiagnosticError(error),
        );
      },
    });
    // Publish the state before starting so concurrent session bootstrap and explicit Actor reads
    // join the same initial events/tree traversal instead of queueing a second refresh behind it.
    const ready = Promise.resolve()
      .then(() => observer.start())
      .then(() => undefined);
    state = { runtime, observer, ready };
    this.actorObservations.set(sessionId, state);
    try {
      await ready;
    } catch (error) {
      if (this.actorObservations.get(sessionId) === state) {
        this.stopActorObservation(sessionId);
      }
      throw error;
    }
    return state;
  }

  private stopActorObservation(sessionId: string): void {
    this.actorObservations.get(sessionId)?.observer.stop();
    this.actorObservations.delete(sessionId);
    this.actorSnapshots.delete(sessionId);
  }

  private stopAllActorObservations(): void {
    for (const state of this.actorObservations.values()) state.observer.stop();
    this.actorObservations.clear();
    this.actorSnapshots.clear();
  }

  private async resumeSnapshotBindings(
    runtime: KodaXDaemonRuntime,
    snapshot: RuntimeSessionObservationSnapshot,
    state: RuntimeSessionObservationState,
  ): Promise<void> {
    const { registerSpaceHostTools } = await import('./runtime/space-host-tools.js');
    // Accepted queued inputs do not have Runs yet. Their captured credential
    // allowlist may differ from every Run in the observation snapshot.
    for (const input of state.reducer.snapshot().queuedInputs) {
      try {
        const captured = await this.readCapturedInputAuthorization(
          runtime,
          state.sessionId,
          input.inputId,
        );
        if (this.runtime !== runtime || this.observations.get(state.sessionId) !== state) return;
        if (captured) await this.restoreProductAuthorization(runtime, state.sessionId, captured);
      } catch (error) {
        if (this.runtime !== runtime || this.observations.get(state.sessionId) !== state) return;
        // Revoked/expired authority stays rejected. It must not prevent another
        // accepted input or the unrelated active Run from restoring its lease.
        console.warn(
          `[runtime] queued input binding recovery failed for ${input.inputId}:`,
          sanitizeDiagnosticError(error),
        );
      }
    }
    for (const run of snapshot.runs) {
      if (run.productInput) {
        const captured = await this.readCapturedInputAuthorization(
          runtime,
          run.sessionId,
          run.productInput.inputId,
        );
        if (captured) {
          await this.restoreProductAuthorization(runtime, run.sessionId, captured);
          this.productRunAuthorizations.set(run.runId, captured);
        }
        // Product leases belong to a Session's captured input authorization. A
        // per-Run legacy broker would overwrite that shared lease on reconnect.
        continue;
      }
      const credential = run.requirements?.credential;
      if (
        credential &&
        credential.state === 'ready' &&
        this.observations.get(run.sessionId) === state &&
        state.bindingRunIds.has(run.runId) &&
        !this.credentialLeases.has(credential.leaseId)
      ) {
        const providers = await resolveCredentialProviderIds(
          credential.provider,
          this.credentialProvidersResolver,
        );
        const runBinding = { boundRunId: run.runId };
        const leaseBinding: { leaseId?: string } = { leaseId: credential.leaseId };
        const binding: SpaceCredentialLeaseBinding = {
          leaseId: credential.leaseId,
          providers,
          sessionId: run.sessionId,
          runBinding,
          broker: this.createRunCredentialBroker(
            leaseBinding,
            providers,
            run.sessionId,
            runBinding,
          ),
        };
        try {
          await runtime.credentials.resumeScoped(credential.leaseId, binding.broker);
          if (
            this.runtime === runtime &&
            this.state === 'ready' &&
            this.observations.get(run.sessionId) === state &&
            state.bindingRunIds.has(run.runId) &&
            !this.credentialLeases.has(credential.leaseId)
          ) {
            this.credentialLeases.set(credential.leaseId, binding);
          }
        } catch {
          // A CLI/IDE-owned lease is expected to fail stable-client ownership.
        }
      }

      const hostTools = run.requirements?.hostTools;
      if (
        hostTools &&
        hostTools.state !== 'expired' &&
        hostTools.state !== 'terminal' &&
        this.observations.get(run.sessionId) === state &&
        state.bindingRunIds.has(run.runId) &&
        !this.hostToolLeaseIds.has(hostTools.leaseId)
      ) {
        try {
          const lease = await registerSpaceHostTools(runtime, hostTools.leaseId);
          if (
            this.runtime === runtime &&
            this.state === 'ready' &&
            this.observations.get(run.sessionId) === state &&
            state.bindingRunIds.has(run.runId)
          ) {
            this.hostToolLeaseIds.add(lease.id);
          }
        } catch {
          // Stable-client ownership rejects leases registered by other clients.
        }
      }
    }
  }

  private async captureResolvedRunAuthorization(
    runtime: KodaXDaemonRuntime,
    runId: string,
    identity?: { readonly sessionId: string; readonly inputId: string },
  ): Promise<void> {
    if (this.resolvedProductInputs.size === 0) return;
    const run = identity ? undefined : await runtime.runs.get(runId);
    const sessionId = identity?.sessionId ?? run?.sessionId;
    const inputId = identity?.inputId ?? run?.productInput?.inputId;
    const resolved =
      sessionId && inputId
        ? this.resolvedProductInputs.get(this.resolvedInputKey(runtime, sessionId, inputId))
        : undefined;
    if (!sessionId || !inputId || !resolved || this.runtime !== runtime) return;
    this.productRunAuthorizations.set(runId, resolved);
    try {
      await this.captureInputAuthorization(runtime, sessionId, inputId, resolved);
    } catch (error) {
      // Host acceptance already committed. Losing a local recovery record must not imply "not sent".
      console.warn(
        '[runtime] Admitted Partner authorization could not be saved:',
        sanitizeDiagnosticError(error),
      );
    }
  }

  private enqueueRuntimeEvent(
    state: RuntimeSessionObservationState,
    event: RuntimeTypedEvent,
  ): void {
    if (event.type === 'run.started') {
      if (this.sessionSurfaces.get(event.sessionId) === 'partner')
        void this.captureResolvedRunAuthorization(state.runtime, event.runId).catch(
          (error: unknown) => {
            console.warn(
              '[runtime] Admitted Partner authorization could not be saved:',
              sanitizeDiagnosticError(error),
            );
          },
        );
      state.activeRunId = event.runId;
      state.bindingRunIds.add(event.runId);
    } else if (event.type === 'run.queued') {
      state.bindingRunIds.add(event.runId);
    } else if (
      event.type === 'run.completed' ||
      event.type === 'run.failed' ||
      event.type === 'run.cancelled' ||
      event.type === 'run.interrupted'
    ) {
      state.bindingRunIds.delete(event.runId);
      if (state.activeRunId === event.runId) state.activeRunId = undefined;
    }
    if (event.type === 'session.settings.updated') {
      const payload = runtimeEventRecord(event.payload);
      const revision = payload?.revision;
      const settings = runtimeEventRecord(payload?.settings);
      if (Number.isInteger(revision) && settings !== undefined) {
        this.recordObservedSettings(event.sessionId, state.runtime, {
          revision: Number(revision),
          value: structuredClone(settings) as RuntimeSessionSettings,
        });
      }
    }
    // The observation snapshot is immutable. Once any later event is accepted, a future history
    // request must start a fresh transcript revision instead of silently replaying the old tail.
    state.transcriptSnapshotFresh = false;
    // Do not let a caller arriving after this event join an older immutable paging boundary.
    // Existing callers either share a newer replacement or retry once in readTranscript().
    this.invalidateTranscriptBoundary(event.sessionId);
    state.eventQueue = state.eventQueue
      .then(() => this.applyRuntimeEvent(state, event))
      .catch((error: unknown) => {
        this.lastError = sanitizeDiagnosticError(error);
        console.warn(
          `[runtime] observation delivery failed for ${event.type} (${event.id}): ${this.lastError}`,
        );
        void this.handleObservationInvalidation(state, {
          code: 'observation_invalidated',
          reason: 'delivery_failed',
          runtimeId: state.runtime.identity.runtimeId,
          message: this.lastError,
        });
      });
  }

  private async applyRuntimeEvent(
    state: RuntimeSessionObservationState,
    event: RuntimeTypedEvent,
  ): Promise<void> {
    const runtime = this.runtime;
    if (!runtime || this.state !== 'ready' || this.observations.get(event.sessionId) !== state)
      return;
    const eventPayload =
      event.payload !== null && typeof event.payload === 'object'
        ? (event.payload as Readonly<Record<string, unknown>>)
        : undefined;
    if (typeof eventPayload?.provider === 'string') {
      this.runProviders.set(event.runId, eventPayload.provider);
    }
    this.updateObservationDemandFromEvent(event);
    let change;
    if (
      event.type === 'permission.requested' ||
      event.type === 'permission.resolved' ||
      event.type === 'user_input.requested' ||
      event.type === 'user_input.resolved'
    ) {
      const [permissions, userInputs] = await Promise.all([
        runtime.permissions.listPending({ sessionId: event.sessionId }),
        runtime.userInputs.listPending({ sessionId: event.sessionId }),
      ]);
      change = state.reducer.replaceInteractions(event.seq, permissions, userInputs);
    } else {
      change = state.reducer.apply(event);
    }
    if (change) {
      const projection = state.reducer.snapshot();
      if (event.type === 'session.settings.updated' && projection.settings) {
        void this.syncSpaceSessionSettings(
          runtime,
          event.sessionId,
          projection.settings.revision,
          projection.settings.value,
        ).catch((error: unknown) => {
          if (this.runtime !== runtime || this.state !== 'ready') return;
          console.warn(
            `[runtime] session settings event sync failed for ${event.sessionId}:`,
            sanitizeDiagnosticError(error),
          );
        });
      }
      if (this.projectionController.replaceSessionLive(projection)) {
        this.recordLiveProjectionRevision(projection);
        this.push('session.liveChanged', change);
      }
    }
    if (
      event.type === 'run.completed' ||
      event.type === 'run.failed' ||
      event.type === 'run.cancelled' ||
      event.type === 'run.interrupted'
    ) {
      const continuation = this.continuationPrompts.get(event.runId);
      if (continuation) {
        this.continuationPrompts.delete(event.runId);
        this.push('session.event', {
          ...runtimeSessionEventOrigin(runtime.identity.runtimeId, event),
          kind: 'queued_user_prompt_started',
          sessionId: continuation.sessionId,
          queueId: event.runId,
          queueMode: 'after-turn',
          content: continuation.content,
          ...(event.turnId ? { turnId: event.turnId, turnUserOrdinal: 0 } : {}),
        });
      }
      const leaseId = this.continuationCredentialLeases.get(event.runId);
      if (leaseId) {
        await this.revokeCredentialLease(runtime, leaseId);
      }
    }
    // These transcript events synthesize user-visible rows from the same projection state. If the
    // reducer rejected their run/turn owner, bridging them anyway would bypass the causal gate and
    // make retired queries reappear until the next reload.
    const bridgeRequiresProjectionAcceptance = event.type === 'run.input.delivered';
    if (!bridgeRequiresProjectionAcceptance || change) {
      await this.bridgeRuntimeEvent(event, runtime.identity.runtimeId);
    }
    if (runtimeEventChangesProfile(event.type)) {
      this.scheduleProfileRefresh(event.seq);
    }
    if (
      this.productViews.has(event.sessionId) &&
      ['run.completed', 'run.failed', 'run.cancelled', 'run.interrupted'].includes(event.type)
    ) {
      await this.readSessionProductView(event.sessionId);
    }
    this.retireObservationIfQuiescent(event.sessionId);
  }

  private async syncSpaceSessionSettings(
    runtime: KodaXDaemonRuntime,
    sessionId: string,
    revision: number,
    settings: RuntimeSessionSettings,
  ): Promise<void> {
    const isCurrentRevision = (): boolean => {
      const state = this.observations.get(sessionId);
      return (
        this.runtime === runtime &&
        this.state === 'ready' &&
        state?.runtime === runtime &&
        state.settings.revision === revision
      );
    };
    if (!isCurrentRevision()) return;
    const { kodaxHost, resolveEffectiveProviderModel } = await import('./host.js');
    if (!isCurrentRevision()) return;
    const session = kodaxHost.get(sessionId);
    if (!session) return;
    const previousProvider = session.provider;
    if (typeof settings.provider === 'string' && settings.provider.length > 0) {
      session.provider = settings.provider;
    }
    // Runtime settings are an override snapshot. An absent snapshot model means
    // "no daemon override", NOT "use the provider default": at admission time
    // the daemon snapshot legitimately precedes Space's first settings push, so
    // an explicit create-time model must survive this install-time recovery.
    // Materialize the provider default only when Space has no model of its own,
    // or the provider switched in this same snapshot.
    if (settings.model?.trim()) {
      session.model = resolveEffectiveProviderModel(session.provider, settings.model);
    } else if (session.provider !== previousProvider) {
      session.model = resolveEffectiveProviderModel(session.provider, undefined);
    }
    session.thinking = settings.thinking;
    const effortMode = effortToReasoningMode(settings.effort);
    if (effortMode !== undefined) {
      session.reasoningMode = effortMode;
    } else if (
      settings.reasoningMode === 'off' ||
      settings.reasoningMode === 'auto' ||
      settings.reasoningMode === 'quick' ||
      settings.reasoningMode === 'balanced' ||
      settings.reasoningMode === 'deep'
    ) {
      session.reasoningMode = effortToReasoningMode(settings.reasoningMode) ?? 'auto';
    }
    if (
      settings.permissionMode === 'plan' ||
      settings.permissionMode === 'accept-edits' ||
      settings.permissionMode === 'auto' ||
      settings.permissionMode === 'full-access'
    ) {
      session.permissionMode = settings.permissionMode;
    }
    if (settings.agentMode === 'ama' || settings.agentMode === 'sa') {
      session.agentMode = settings.agentMode;
    }
    if (!isCurrentRevision()) return;
    await kodaxHost.persistRuntime(sessionId);
  }

  private observeRootTurnStart(turnId: string, deliveryKind: unknown): void {
    if (this.nextUserOrdinalByTurnId.has(turnId)) return;
    // An initial turn has already consumed its prompt at ordinal zero. A queued turn is created
    // immediately before run.input.delivered, so that delivered input itself owns ordinal zero.
    // Other or future delivery kinds do not prove either shape and must remain fail-open.
    if (deliveryKind === 'initial') this.nextUserOrdinalByTurnId.set(turnId, 1);
    else if (deliveryKind === 'queued') this.nextUserOrdinalByTurnId.set(turnId, 0);
  }

  private takeObservedUserOrdinal(turnId: string | undefined): number | undefined {
    if (turnId === undefined) return undefined;
    const ordinal = this.nextUserOrdinalByTurnId.get(turnId);
    if (ordinal === undefined) return undefined;
    this.nextUserOrdinalByTurnId.set(turnId, ordinal + 1);
    return ordinal;
  }

  /** Child stream deltas arrive many times a second; the renderer needs at most four frames. */
  private foldChildAgentLive(event: RuntimeTypedEvent): void {
    const children = reduceChildAgentLive(
      this.childAgentLive.get(event.sessionId) ?? [],
      event,
      Date.now(),
    );
    if (!children) return;
    this.childAgentLive.set(event.sessionId, children);
    if (this.childAgentLiveTimers.has(event.sessionId)) return;
    const timer = setTimeout(() => {
      this.childAgentLiveTimers.delete(event.sessionId);
      this.push('agent.childLive.changed', {
        sessionId: event.sessionId,
        children: this.childAgentLive.get(event.sessionId) ?? [],
      });
    }, 250);
    timer.unref?.();
    this.childAgentLiveTimers.set(event.sessionId, timer);
  }

  private async bridgeRuntimeEvent(event: RuntimeTypedEvent, runtimeId?: string): Promise<void> {
    this.foldChildAgentLive(event);
    if (
      this.productViews.has(event.sessionId) &&
      ['assistant.delta', 'thinking.delta', 'thinking.finished', 'output.segment.started'].includes(
        event.type,
      )
    )
      return;
    if (
      event.type === 'provider.cache.diagnostics' ||
      event.type === 'run.completed' ||
      event.type === 'run.failed' ||
      event.type === 'run.cancelled' ||
      event.type === 'context.compaction.ended'
    )
      this.publishSessionStatistics(event.sessionId);
    const payload =
      event.payload !== null && typeof event.payload === 'object'
        ? (event.payload as Readonly<Record<string, unknown>>)
        : undefined;
    const contextEvent = projectRuntimeContextSessionEvent(event);
    if (contextEvent) {
      this.push('session.event', {
        ...contextEvent,
        ...runtimeSessionEventOrigin(runtimeId, event),
      });
      if (event.type === 'context.compaction.finished') {
        this.projectCommittedCompactionBoundary(event);
      }
      return;
    }
    const activityMeta = runtimeEventRecord(payload?.meta) as ChildMeta;
    if (isTransientChildEvent(activityMeta)) {
      if (event.type === 'tool.started') {
        const tool = runtimeEventRecord(payload?.tool);
        this.pushRuntimeChildActivity(activityMeta, 'tool_use', {
          ...(typeof tool?.name === 'string' ? { toolName: tool.name } : {}),
        });
        return;
      }
      if (event.type === 'tool.finished') {
        const result = runtimeEventRecord(payload?.result);
        this.pushRuntimeChildActivity(activityMeta, 'tool_result', {
          ...(typeof result?.name === 'string' ? { toolName: result.name } : {}),
        });
        return;
      }
      if (event.type === 'child_activity.finished') {
        this.pushRuntimeChildActivity(activityMeta, 'end', {});
        return;
      }
      if (
        event.type === 'output.segment.started' ||
        event.type === 'assistant.delta' ||
        event.type === 'thinking.delta' ||
        event.type === 'thinking.finished' ||
        event.type === 'provider.recovery' ||
        event.type === 'repo_intelligence.trace' ||
        event.type === 'tool.progress' ||
        event.type === 'tool.sandbox' ||
        event.type === 'todo.updated'
      ) {
        return;
      }
    }
    if (
      event.type === 'output.segment.started' &&
      typeof payload?.responseId === 'string' &&
      typeof payload?.providerRequestId === 'string' &&
      (payload.mode === 'append' || payload.mode === 'replace')
    ) {
      const sentAt = Date.parse(event.time);
      this.push('session.event', {
        ...runtimeSessionEventOrigin(runtimeId, event),
        ...runtimeTranscriptTurnIdentity(event),
        kind: 'output_segment_started',
        sessionId: event.sessionId,
        responseId: payload.responseId,
        providerRequestId: payload.providerRequestId,
        mode: payload.mode,
        ...(Number.isFinite(sentAt) ? { sentAt } : {}),
      });
      return;
    }
    if (event.type === 'assistant.delta' && typeof payload?.text === 'string') {
      this.push('session.event', {
        ...runtimeSessionEventOrigin(runtimeId, event),
        ...runtimeTranscriptTurnIdentity(event),
        kind: 'text_delta',
        sessionId: event.sessionId,
        text: payload.text,
        ...(typeof payload.providerRequestId === 'string'
          ? { providerRequestId: payload.providerRequestId }
          : {}),
      });
      return;
    }
    if (event.type === 'thinking.delta' && typeof payload?.text === 'string') {
      this.push('session.event', {
        ...runtimeSessionEventOrigin(runtimeId, event),
        ...runtimeTranscriptTurnIdentity(event),
        kind: 'thinking_delta',
        sessionId: event.sessionId,
        text: payload.text,
        ...(typeof payload.providerRequestId === 'string'
          ? { providerRequestId: payload.providerRequestId }
          : {}),
      });
      return;
    }
    if (event.type === 'thinking.finished' && typeof payload?.thinking === 'string') {
      this.push('session.event', {
        ...runtimeSessionEventOrigin(runtimeId, event),
        ...runtimeTranscriptTurnIdentity(event),
        kind: 'thinking_end',
        sessionId: event.sessionId,
        thinking: payload.thinking,
      });
      return;
    }
    if (event.type === 'provider.recovery') {
      const recovery = runtimeEventRecord(payload?.event);
      if (!recovery) return;
      if (payload?.kind === 'reasoning_resolved') {
        const parsed = sessionEventChannel.payload.safeParse({
          ...runtimeSessionEventOrigin(runtimeId, event),
          ...runtimeTranscriptTurnIdentity(event),
          kind: 'reasoning_resolved',
          sessionId: event.sessionId,
          resolution: recovery,
        });
        if (parsed.success) this.push('session.event', parsed.data);
        return;
      }
      const parsed = sessionEventChannel.payload.safeParse({
        ...runtimeSessionEventOrigin(runtimeId, event),
        ...runtimeTranscriptTurnIdentity(event),
        kind: 'provider_recovery',
        sessionId: event.sessionId,
        stage: recovery.stage,
        errorClass: recovery.errorClass,
        attempt: recovery.attempt,
        maxAttempts: recovery.maxAttempts,
        delayMs: recovery.delayMs,
        recoveryAction: recovery.recoveryAction,
        ladderStep: recovery.ladderStep,
        fallbackUsed: recovery.fallbackUsed,
      });
      if (parsed.success && parsed.data.kind === 'provider_recovery') {
        this.push('session.event', parsed.data);
      }
      return;
    }
    if (event.type === 'repo_intelligence.trace') {
      const capability = runtimeEventRecord(payload?.capability);
      const trace = runtimeEventRecord(payload?.trace);
      const parsed = sessionEventChannel.payload.safeParse({
        kind: 'repointel_trace',
        ...runtimeSessionEventOrigin(runtimeId, event),
        sessionId: event.sessionId,
        event: {
          kind: payload?.stage,
          ...(typeof capability?.mode === 'string' ? { mode: capability.mode } : {}),
          ...(typeof capability?.engine === 'string' ? { engine: capability.engine } : {}),
          ...(typeof capability?.status === 'string' ? { status: capability.status } : {}),
          ...(typeof trace?.cacheHit === 'boolean' ? { cacheHit: trace.cacheHit } : {}),
        },
      });
      if (parsed.success && parsed.data.kind === 'repointel_trace') {
        this.push('session.event', parsed.data);
      }
      return;
    }
    if (event.type === 'tool.started') {
      const tool =
        payload?.tool !== null && typeof payload?.tool === 'object'
          ? (payload.tool as Readonly<Record<string, unknown>>)
          : undefined;
      const meta =
        payload?.meta !== null && typeof payload?.meta === 'object'
          ? (payload.meta as Readonly<Record<string, unknown>>)
          : undefined;
      const toolId =
        typeof meta?.toolCallId === 'string'
          ? meta.toolCallId
          : typeof tool?.id === 'string'
            ? tool.id
            : event.id;
      const toolName = typeof tool?.name === 'string' ? tool.name : 'tool';
      const input =
        tool?.input !== null && typeof tool?.input === 'object' && !Array.isArray(tool.input)
          ? (tool.input as Record<string, unknown>)
          : {};
      this.push('session.event', {
        ...runtimeSessionEventOrigin(runtimeId, event),
        ...runtimeTranscriptTurnIdentity(event),
        kind: 'tool_start',
        sessionId: event.sessionId,
        toolId,
        toolName,
        input,
      });
      return;
    }
    if (event.type === 'tool.progress') {
      const meta =
        payload?.meta !== null && typeof payload?.meta === 'object'
          ? (payload.meta as Readonly<Record<string, unknown>>)
          : undefined;
      const update =
        payload?.update !== null && typeof payload?.update === 'object'
          ? (payload.update as Readonly<Record<string, unknown>>)
          : undefined;
      const toolId =
        (typeof meta?.toolCallId === 'string' ? meta.toolCallId : undefined) ??
        (typeof update?.id === 'string' ? update.id : undefined) ??
        event.id;
      if (typeof update?.message === 'string') {
        this.push('session.event', {
          ...runtimeSessionEventOrigin(runtimeId, event),
          ...runtimeTranscriptTurnIdentity(event),
          kind: 'tool_progress',
          sessionId: event.sessionId,
          toolId,
          message: update.message,
        });
      } else if (typeof payload?.partialJson === 'string') {
        this.push('session.event', {
          ...runtimeSessionEventOrigin(runtimeId, event),
          ...runtimeTranscriptTurnIdentity(event),
          kind: 'tool_input_delta',
          sessionId: event.sessionId,
          toolId,
          toolName: typeof payload.toolName === 'string' ? payload.toolName : 'tool',
          partialJson: payload.partialJson,
        });
      }
      return;
    }
    if (event.type === 'tool.sandbox') {
      // Structured sandbox state is projected through session.liveChanged only.
      // It must never become model-visible or ordinary conversation history.
      return;
    }
    if (event.type === 'tool.finished') {
      const result =
        payload?.result !== null && typeof payload?.result === 'object'
          ? (payload.result as Readonly<Record<string, unknown>>)
          : undefined;
      const meta =
        payload?.meta !== null && typeof payload?.meta === 'object'
          ? (payload.meta as Readonly<Record<string, unknown>>)
          : undefined;
      const toolId =
        typeof meta?.toolCallId === 'string'
          ? meta.toolCallId
          : typeof result?.id === 'string'
            ? result.id
            : event.id;
      const toolName = typeof result?.name === 'string' ? result.name : 'tool';
      const content =
        typeof result?.content === 'string'
          ? result.content
          : typeof payload?.result === 'string'
            ? payload.result
            : '';
      this.push('session.event', {
        ...runtimeSessionEventOrigin(runtimeId, event),
        ...runtimeTranscriptTurnIdentity(event),
        kind: 'tool_result',
        sessionId: event.sessionId,
        toolId,
        toolName,
        content,
      });
      return;
    }
    if (event.type === 'todo.updated') {
      const projection = this.observations.get(event.sessionId)?.reducer.snapshot();
      if (projection) {
        this.push('session.event', {
          kind: 'todo_update',
          sessionId: event.sessionId,
          items: projection.todos,
        });
      }
      return;
    }
    if (event.type === 'run.input.delivered') {
      const sentAt = Date.parse(event.time);
      const inputs = Array.isArray(payload?.inputs) ? payload.inputs : [];
      for (const value of inputs) {
        const delivered = runtimeEventRecord(value);
        const content = runtimeInputText(delivered?.input);
        if (!content) continue;
        const queueId =
          typeof delivered?.inputId === 'string' && delivered.inputId.length <= 128
            ? delivered.inputId
            : undefined;
        const entryId =
          typeof delivered?.entryId === 'string' &&
          delivered.entryId.length > 0 &&
          delivered.entryId.length <= 256
            ? delivered.entryId
            : undefined;
        const turnUserOrdinal = this.takeObservedUserOrdinal(event.turnId);
        const parsed = sessionEventChannel.payload.safeParse({
          ...runtimeSessionEventOrigin(runtimeId, event),
          kind: 'mid_turn_user_prompt',
          sessionId: event.sessionId,
          ...(queueId ? { queueId } : {}),
          ...(entryId ? { entryId } : {}),
          content: clampRuntimePromptEventText(content),
          ...(event.turnId ? { turnId: event.turnId } : {}),
          ...(turnUserOrdinal !== undefined ? { turnUserOrdinal } : {}),
          ...(Number.isFinite(sentAt) ? { sentAt } : {}),
        });
        if (parsed.success) this.push('session.event', parsed.data);
      }
      return;
    }
    // `run.input.delivered` is the canonical daemon interrupt-consumption event. Runtime emits a
    // legacy progress mirror immediately afterward, but that mirror has MessageQueue ids rather
    // than the public per-input ids returned by submitInput. Do not project both into the
    // transcript or one Runtime delivery would create two user boundaries.
    if (event.type === 'run.progress' && payload?.kind === 'mid_turn_user_messages') return;
    if (event.type === 'run.progress' && payload?.kind === 'managed_task_status') {
      const parsed = sessionEventChannel.payload.safeParse({
        kind: 'managed_task_status',
        sessionId: event.sessionId,
        status: payload.status,
      });
      if (parsed.success) this.push('session.event', parsed.data);
      return;
    }
    if (event.type === 'turn.completed' || event.type === 'turn.failed') {
      if (event.turnId) this.nextUserOrdinalByTurnId.delete(event.turnId);
      return;
    }
    // Runtime allocates canonical turn identity after run admission. Real daemon
    // run.started events therefore have no turnId; turn.started is the first
    // lifecycle event that can bind the optimistic renderer turn to durable history.
    if (event.type === 'turn.started') {
      if (payload?.contextKind === 'child') return;
      const turnId =
        event.turnId ?? (typeof payload?.turnId === 'string' ? payload.turnId : undefined);
      if (!turnId) return;
      this.observeRootTurnStart(turnId, payload?.deliveryKind);
      // A queued turn's first real user boundary is run.input.delivered. Projecting a
      // session_start first lets the renderer's positional fallback claim a stale anonymous
      // owner before the canonical input identity arrives, which can relocate an older segment.
      if (payload?.deliveryKind === 'queued') return;
      this.push('session.event', {
        ...runtimeSessionEventOrigin(runtimeId, event),
        kind: 'session_start',
        sessionId: event.sessionId,
        provider: this.runProviders.get(event.runId) ?? 'unknown',
        turnId,
      });
      return;
    }
    if (event.type === 'run.started') {
      const continuation = this.continuationPrompts.get(event.runId);
      if (continuation) {
        this.continuationPrompts.delete(event.runId);
        this.push('session.event', {
          ...runtimeSessionEventOrigin(runtimeId, event),
          kind: 'queued_user_prompt_started',
          sessionId: continuation.sessionId,
          queueId: event.runId,
          queueMode: 'after-turn',
          content: continuation.content,
          ...(event.turnId ? { turnId: event.turnId, turnUserOrdinal: 0 } : {}),
        });
      }
      const provider =
        (typeof payload?.provider === 'string' ? payload.provider : undefined) ??
        this.runProviders.get(event.runId) ??
        'unknown';
      if (provider !== 'unknown') this.runProviders.set(event.runId, provider);
      this.push('session.event', {
        ...runtimeSessionEventOrigin(runtimeId, event),
        kind: 'session_start',
        sessionId: event.sessionId,
        provider,
        ...(event.turnId ? { turnId: event.turnId } : {}),
      });
      return;
    }
    if (event.type === 'run.completed') {
      this.pushTerminalInterruptFailures(event.sessionId, payload, 'run_completed');
      this.push('session.event', {
        ...runtimeSessionEventOrigin(runtimeId, event),
        kind: 'session_complete',
        sessionId: event.sessionId,
        ...(event.turnId ? { turnId: event.turnId } : {}),
      });
      if (event.turnId) this.nextUserOrdinalByTurnId.delete(event.turnId);
      return;
    }
    if (
      event.type === 'run.failed' ||
      event.type === 'run.cancelled' ||
      event.type === 'run.interrupted'
    ) {
      this.pushTerminalInterruptFailures(
        event.sessionId,
        payload,
        event.type === 'run.failed'
          ? 'run_failed'
          : event.type === 'run.cancelled'
            ? 'run_cancelled'
            : 'run_interrupted',
      );
      if (event.turnId) this.nextUserOrdinalByTurnId.delete(event.turnId);
      const terminal = runtimeEventRecord(payload?.terminal);
      const failureDetailResult = parseRuntimeFailureDetail(payload?.failureDetail);
      if (failureDetailResult.issuePaths.length > 0) {
        console.warn('[runtime] sanitized malformed failureDetail', {
          eventType: event.type,
          runId: event.runId,
          issuePaths: failureDetailResult.issuePaths,
        });
      }
      const failureDetail = failureDetailResult.detail;
      const failureKind = failureDetail?.failureKind ?? runtimeFailureKind(terminal?.failureKind);
      const error =
        failureDetail?.safeMessage ??
        (event.type === 'run.cancelled'
          ? 'cancelled'
          : event.type === 'run.interrupted'
            ? 'Runtime run interrupted'
            : 'Runtime run failed');
      const endedAt = payload?.endedAt;
      const retryAvailableAt = runtimeRetryAvailableAt(
        typeof endedAt === 'string' || typeof endedAt === 'number' ? endedAt : undefined,
        failureDetail?.retryAfterMs,
      );
      const failurePresentation = runtimeFailurePresentation(
        failureKind,
        failureDetail?.providerErrorCode,
        retryAvailableAt !== undefined ? failureDetail?.retryAfterMs : undefined,
      );
      const hasStructuredFailure = failureDetail !== undefined;
      this.push('session.event', {
        ...runtimeSessionEventOrigin(runtimeId, event),
        kind: 'session_error',
        sessionId: event.sessionId,
        ...(event.turnId ? { turnId: event.turnId } : {}),
        error,
        ...(failureKind !== undefined ? { failureKind } : {}),
        ...(failureDetail !== undefined ? { failureDetail } : {}),
        category:
          hasStructuredFailure || event.type !== 'run.cancelled'
            ? failurePresentation.category
            : 'cancelled',
        retriable:
          hasStructuredFailure || event.type === 'run.failed'
            ? failurePresentation.retriable
            : true,
        ...(retryAvailableAt !== undefined ? { retryAvailableAt } : {}),
        ...((hasStructuredFailure || event.type === 'run.failed') &&
        failurePresentation.action !== undefined
          ? { action: failurePresentation.action }
          : {}),
      });
    }
  }

  private projectCommittedCompactionBoundary(event: RuntimeTypedEvent): void {
    const payload = runtimeEventRecord(event.payload);
    if (event.type !== 'context.compaction.finished' || payload?.committed !== true) return;
    const isRootContext =
      payload.contextKind === 'root' ||
      (payload.contextKind === undefined && payload.parentContextId === undefined);
    if (!isRootContext) return;

    const provisionalId = `runtime-compaction:${event.id}`;
    const projectedEvents =
      this.projectedCompactionEvents.get(event.sessionId) ??
      (() => {
        const ids = new Set<string>();
        this.projectedCompactionEvents.set(event.sessionId, ids);
        return ids;
      })();
    if (!projectedEvents.has(provisionalId)) {
      projectedEvents.add(provisionalId);
      const sentAt = Date.parse(event.time);
      this.push('session.event', {
        kind: 'lineage_notice',
        sessionId: event.sessionId,
        noticeKind: 'compaction',
        text: 'Compaction',
        provisionalId,
        displayId: provisionalId,
        ...(typeof payload.contextId === 'string' ? { contextId: payload.contextId } : {}),
        ...(typeof payload.contextRevision === 'number'
          ? { contextRevision: payload.contextRevision }
          : {}),
        ...(typeof payload.afterRevision === 'number'
          ? { afterRevision: payload.afterRevision }
          : {}),
        ...(payload.source === 'manual' ||
        payload.source === 'automatic_threshold' ||
        payload.source === 'physical_capacity'
          ? { source: payload.source }
          : {}),
        ...(typeof payload.tokensBefore === 'number' ? { tokensBefore: payload.tokensBefore } : {}),
        ...(typeof payload.tokensAfter === 'number' ? { tokensAfter: payload.tokensAfter } : {}),
        ...(Number.isFinite(sentAt) ? { sentAt } : {}),
      });
    }

    const runtime = this.runtime;
    if (!runtime || this.state !== 'ready') return;
    invalidatePersistedSessionCache(event.sessionId);
    // Current Runtime releases do not expose the persisted compaction ID on the finish event.
    // The provisional boundary is already complete for display; exact enrichment is attempted
    // only when a future/compatible Runtime supplies authoritative physical identity.
    if (
      typeof payload.compactionEntryId !== 'string' ||
      payload.compactionEntryId.trim().length === 0
    ) {
      return;
    }
    const taskKey = `${event.sessionId}\0${provisionalId}`;
    if (this.resolvedCompactionEvents.get(event.sessionId)?.has(provisionalId)) return;
    if (this.compactionProjectionTasks.has(taskKey)) return;
    const task = this.reconcileCommittedCompactionBoundary(runtime, event, provisionalId)
      .catch(() => undefined)
      .finally(() => {
        if (this.compactionProjectionTasks.get(taskKey) === task) {
          this.compactionProjectionTasks.delete(taskKey);
        }
      });
    this.compactionProjectionTasks.set(taskKey, task);
  }

  private async reconcileCommittedCompactionBoundary(
    runtime: KodaXDaemonRuntime,
    event: RuntimeTypedEvent,
    provisionalId: string,
  ): Promise<void> {
    const payload = runtimeEventRecord(event.payload);
    if (!payload) return;
    const seen =
      this.projectedCompactionEntries.get(event.sessionId) ??
      (() => {
        const ids = new Set<string>();
        this.projectedCompactionEntries.set(event.sessionId, ids);
        return ids;
      })();

    // Persistence precedes the finished event, but daemon paging can lag by a few milliseconds.
    // The provisional row is already visible at the exact event slot, so these bounded retries
    // only enrich its provenance and can fail without deleting or moving the boundary.
    for (const delayMs of [0, 25, 100]) {
      if (delayMs > 0) await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
      if (
        this.runtime !== runtime ||
        this.state !== 'ready' ||
        !this.projectedCompactionEvents.get(event.sessionId)?.has(provisionalId)
      ) {
        return;
      }
      let candidates: RuntimeCompactionCandidate[];
      try {
        candidates = await readRecentRuntimeCompactionCandidates(runtime, event.sessionId);
      } catch {
        continue;
      }
      if (
        this.runtime !== runtime ||
        this.state !== 'ready' ||
        !this.projectedCompactionEvents.get(event.sessionId)?.has(provisionalId)
      ) {
        return;
      }
      const resolved = selectCommittedCompactionCandidate(candidates, event, seen);
      if (!resolved) continue;
      const { entry, canonicalIndex } = resolved;
      const resolvedEvents =
        this.resolvedCompactionEvents.get(event.sessionId) ??
        (() => {
          const ids = new Set<string>();
          this.resolvedCompactionEvents.set(event.sessionId, ids);
          return ids;
        })();
      const sentAt = Date.parse(entry.timestamp);
      const text =
        typeof entry.summary === 'string' && entry.summary.trim().length > 0
          ? entry.summary.slice(0, 262_144)
          : 'Compaction';
      this.push('session.event', {
        kind: 'lineage_notice',
        sessionId: event.sessionId,
        noticeKind: 'compaction',
        text,
        provisionalId,
        displayId: provisionalId,
        entryId: entry.entryId,
        parentId: entry.parentId,
        logicalId: entry.logicalId,
        ...(entry.sourceEntryId !== undefined ? { sourceEntryId: entry.sourceEntryId } : {}),
        canonicalIndex,
        ...(entry.turnId !== undefined ? { turnId: entry.turnId } : {}),
        ...(typeof payload.contextId === 'string' ? { contextId: payload.contextId } : {}),
        ...(typeof payload.contextRevision === 'number'
          ? { contextRevision: payload.contextRevision }
          : {}),
        ...(typeof payload.afterRevision === 'number'
          ? { afterRevision: payload.afterRevision }
          : {}),
        ...(payload.source === 'manual' ||
        payload.source === 'automatic_threshold' ||
        payload.source === 'physical_capacity'
          ? { source: payload.source }
          : {}),
        ...(typeof payload.tokensBefore === 'number' ? { tokensBefore: payload.tokensBefore } : {}),
        ...(typeof payload.tokensAfter === 'number' ? { tokensAfter: payload.tokensAfter } : {}),
        ...(Number.isFinite(sentAt) ? { sentAt } : {}),
      });
      seen.add(entry.entryId);
      resolvedEvents.add(provisionalId);
      return;
    }
  }

  private pushRuntimeChildActivity(
    meta: ChildMeta,
    kind: 'tool_use' | 'tool_result' | 'end',
    extra: { toolName?: string },
  ): void {
    const activity = buildChildActivity(meta, kind, extra);
    if (activity) this.push('workflow.activity', activity);
  }

  private pushTerminalInterruptFailures(
    sessionId: string,
    payload: Readonly<Record<string, unknown>> | undefined,
    reason: QueuedUserPromptFailureReason,
  ): void {
    const interruptInputs = Array.isArray(payload?.interruptInputs) ? payload.interruptInputs : [];
    for (const value of interruptInputs) {
      const input = runtimeEventRecord(value);
      if (input?.state !== 'terminal') continue;
      const parsed = sessionEventChannel.payload.safeParse({
        kind: 'queued_user_prompt_failed',
        sessionId,
        queueId: input.inputId,
        queueMode: 'interrupt',
        content: input.contentPreview,
        reason,
      });
      if (parsed.success) this.push('session.event', parsed.data);
    }
  }

  private updateProductQueue(
    state: RuntimeSessionObservationState,
    queue: readonly {
      readonly inputId: string;
      readonly text: string;
      readonly enqueuedAt: number;
      readonly admissionError?: {
        readonly code:
          | 'execution_binding_unavailable'
          | 'execution_binding_rejected'
          | 'execution_binding_changed'
          | 'default_skill_unavailable'
          | 'execution_mode_mismatch';
        readonly message: string;
      };
    }[],
  ): void {
    state.productQueue = queue;
    const enriched = queue.map((item) => ({
      ...item,
      recovery: state.inputRecovery?.get(item.inputId),
    }));
    const change = state.reducer.replaceProductQueue(enriched);
    if (!change) return;
    const projection = state.reducer.snapshot();
    if (this.projectionController.replaceSessionLive(projection)) {
      this.recordLiveProjectionRevision(projection);
      this.push('session.liveChanged', change);
    }
    this.scheduleQueuedInputRecovery(state);
  }

  private setInputRecovery(
    state: RuntimeSessionObservationState,
    inputId: string,
    status: 'restoring' | 'ready' | 'unavailable' | 'blocked',
  ): void {
    if (this.runtime !== state.runtime || this.observations.get(state.sessionId) !== state) return;
    state.inputRecovery ??= new Map();
    state.inputRecovery.set(inputId, status);
    this.updateProductQueue(state, state.productQueue ?? []);
  }

  private queueRebindKey(sessionId: string, inputId: string, reason = 'initial'): string {
    return JSON.stringify([sessionId, inputId, reason]);
  }

  private markQueueRebindAttempt(state: RuntimeSessionObservationState, key: string): boolean {
    const attempts = this.queueRebindAttempts.get(state) ?? new Set<string>();
    if (attempts.has(key)) return false;
    attempts.add(key);
    this.queueRebindAttempts.set(state, attempts);
    if (attempts.size > 512) attempts.delete(attempts.values().next().value!);
    return true;
  }

  private scheduleQueuedInputRecovery(state: RuntimeSessionObservationState): void {
    if (
      this.runtime !== state.runtime ||
      this.state !== 'ready' ||
      this.observations.get(state.sessionId) !== state
    )
      return;
    const existing = this.queueRebindTasks.get(state.sessionId);
    if (existing?.state === state) {
      existing.dirty = true;
      return;
    }
    const queue = state.productQueue ?? [];
    const pending = queue.filter(
      (input) =>
        !this.queueRebindAttempts
          .get(state)
          ?.has(this.queueRebindKey(state.sessionId, input.inputId, input.admissionError?.code)),
    );
    if (!pending.length) return;
    const job = { runtime: state.runtime, state, dirty: false, task: Promise.resolve() };
    this.queueRebindTasks.set(state.sessionId, job);
    job.task = (async () => {
      for (const input of pending)
        await this.recoverQueuedProductInput(state, input.inputId, input.admissionError?.code);
    })()
      .catch((error) =>
        console.warn('[runtime] queued recovery stopped:', sanitizeDiagnosticError(error)),
      )
      .finally(() => {
        if (this.queueRebindTasks.get(state.sessionId) !== job) return;
        this.queueRebindTasks.delete(state.sessionId);
        if (job.dirty) this.scheduleQueuedInputRecovery(state);
      });
  }

  private async recoverQueuedProductInput(
    state: RuntimeSessionObservationState,
    inputId: string,
    reason?: string,
  ): Promise<void> {
    const runtime = state.runtime;
    const current = () =>
      this.runtime === runtime &&
      this.state === 'ready' &&
      this.observations.get(state.sessionId) === state;
    if (
      !current() ||
      !this.productClientInstanceId ||
      !this.markQueueRebindAttempt(state, this.queueRebindKey(state.sessionId, inputId, reason))
    )
      return;
    this.setInputRecovery(state, inputId, 'restoring');
    try {
      const fact = await runtime.runs.getInput(state.sessionId, inputId);
      if (!current() || fact?.state !== 'queued' || fact.runId) return;
      const original = await readPendingProductInput(
        this.productClientInstanceId,
        state.sessionId,
        inputId,
      );
      if (!current()) return;
      if (!original) {
        this.setInputRecovery(state, inputId, 'unavailable');
        return;
      }
      if (reason !== undefined && reason !== 'execution_binding_unavailable') {
        this.setInputRecovery(state, inputId, 'blocked');
        return;
      }
      const session = await this.assertHostSession(runtime, state.sessionId);
      const projectRoot = session.workspaceRoot ?? session.gitRoot;
      if (!current() || !projectRoot) return;
      await this.ensureExecutionSession(state.sessionId, projectRoot);
      if (!current()) return;
      await this.acceptProductIntent(runtime, original, true, current);
      if (current()) this.setInputRecovery(state, inputId, 'ready');
    } catch (error) {
      if (current()) {
        this.setInputRecovery(state, inputId, 'blocked');
        console.warn('[runtime] queued input remains pending:', sanitizeDiagnosticError(error));
      }
    }
  }

  private resolvedInputKey(
    runtime: KodaXDaemonRuntime,
    sessionId: string,
    inputId: string,
  ): string {
    return JSON.stringify([runtime.identity.runtimeId, sessionId, inputId]);
  }

  private readonly productBindingLeases = new WeakMap<object, Promise<{ readonly id: string }>>();
  private readonly resolvedProductInputs = new Map<string, RuntimeExecutionAuthorization>();

  private readonly authorizeProductExecution: KodaXClientHostAuthorization = async (
    request,
    services,
  ) => {
    const sessionId = 'sessionId' in request.input ? request.input.sessionId : undefined;
    if (
      sessionId &&
      this.sessionSurfaces.get(sessionId) === 'partner' &&
      (request.kind === 'recovery' ||
        (request.kind === 'input' && request.input.delivery !== 'steer'))
    ) {
      const runtime = this.runtime;
      if (!runtime || this.state !== 'ready')
        throw new Error('Main authorization Host is unavailable.');
      if (runtimeCapabilityVersion(runtime, 'productExecutionBinding') !== 1)
        throw Object.assign(new Error('Partner execution requires an upgraded Host.'), {
          code: 'daemon_upgrade_required',
        });
      let pending = this.productBindingLeases.get(runtime.executionBindings);
      if (!pending) {
        pending = runtime.executionBindings.register(async (binding, scoped, signal) => {
          signal.throwIfAborted();
          if (this.runtime !== runtime || this.state !== 'ready')
            throw new Error('Main authorization Host retired.');
          const execution =
            binding.phase === 'recovery'
              ? {
                  kind: 'recovery' as const,
                  input: { sessionId: binding.sessionId, runId: binding.recovery!.runId },
                }
              : { kind: 'input' as const, input: binding.input! };
          const authorization = await this.resolveProductExecution(execution, scoped, binding);
          signal.throwIfAborted();
          if (this.runtime !== runtime || this.state !== 'ready')
            throw new Error('Main authorization Host retired.');
          if (!authorization) throw new Error('Partner execution authorization is unavailable.');
          if (binding.input)
            this.resolvedProductInputs.set(
              this.resolvedInputKey(runtime, binding.sessionId, binding.input.inputId),
              authorization,
            );
          if (binding.recovery)
            this.productRunAuthorizations.set(binding.recovery.runId, authorization);
          return authorization;
        });
        this.productBindingLeases.set(runtime.executionBindings, pending);
        void pending.catch(() => this.productBindingLeases.delete(runtime.executionBindings));
      }
      return { binding: { leaseId: (await pending).id } };
    }
    return this.resolveProductExecution(request, services);
  };

  private readonly resolveProductExecution = async (
    request: Parameters<KodaXClientHostAuthorization>[0],
    services: Parameters<KodaXClientHostAuthorization>[1],
    bindingRequest?: RuntimeExecutionBindingRequest,
  ): ReturnType<KodaXClientHostAuthorization> => {
    const runtime = this.runtime;
    if (!runtime || this.state !== 'ready')
      throw new Error('Main authorization Host is unavailable.');
    if (
      services.identity.runtimeId !== runtime.identity.runtimeId ||
      services.identity.profile !== runtime.identity.profile
    )
      throw new Error('Main authorization Host identity changed.');
    if (request.kind === 'provider_probe') return this.authorizeProviderProbe(request, services);
    const sessionId = 'sessionId' in request.input ? request.input.sessionId : undefined;
    if (!sessionId) throw new Error('Space execution requires an identified Coder Session.');
    await ensureSpaceBuiltinSkillsOnHost(runtime, this.profileRoot);
    await this.ensureObserved(sessionId);
    if (request.kind === 'agent_spawn' && request.input.agent.kind === 'external') return undefined;
    const inputId = 'inputId' in request.input ? request.input.inputId : undefined;
    if (inputId && !bindingRequest) {
      const captured = await this.readCapturedInputAuthorization(runtime, sessionId, inputId);
      if (captured) {
        await this.restoreProductAuthorization(runtime, sessionId, captured);
        return captured;
      }
    }
    if (
      request.kind === 'input' &&
      request.input.delivery === 'steer' &&
      request.input.targetRunId
    ) {
      const target = await runtime.runs.get(request.input.targetRunId);
      if (target.sessionId !== sessionId)
        throw new Error('Steer target belongs to a different Session.');
      const captured =
        (target.productInput
          ? this.resolvedProductInputs.get(
              this.resolvedInputKey(runtime, sessionId, target.productInput.inputId),
            )
          : undefined) ??
        (this.productRunAuthorizations.get(target.runId)?.binding
          ? undefined
          : this.productRunAuthorizations.get(target.runId)) ??
        (target.productInput
          ? await this.readCapturedInputAuthorization(
              runtime,
              sessionId,
              target.productInput.inputId,
            )
          : undefined);
      if (!captured)
        throw new Error(
          'The original Main authorization for this Run is unavailable; start a new input after it settles.',
        );
      await this.restoreProductAuthorization(runtime, sessionId, captured);
      await this.captureInputAuthorization(runtime, sessionId, request.input.inputId, captured);
      return captured;
    }
    const recovery =
      request.kind === 'recovery' ? await runtime.runs.get(request.input.runId) : undefined;
    if (recovery && recovery.sessionId !== sessionId)
      throw new Error('Recovery belongs to another Session.');
    const view = await readRuntimeSessionView(runtime.sessions, sessionId);
    const selectedProvider = recovery ? recovery.provider : view.settings.provider;
    if (!selectedProvider)
      throw new Error('Host did not supply an effective Provider for execution.');
    const providers = await resolveCredentialProviderIds(
      selectedProvider,
      this.credentialProvidersResolver,
    );
    const key = JSON.stringify([sessionId, providers]);
    let lease = this.productCredentialLeases.get(key);
    const attachments = this.productLeaseAttachments.get(services.credentials) ?? new Set<string>();
    this.productLeaseAttachments.set(services.credentials, attachments);
    if (!lease) {
      const leaseBinding: { leaseId?: string } = {};
      const broker = createScopedRuntimeCredentialBroker({
        leaseBinding,
        providers,
        sessionId,
        authorize: (call) => isAuthorizedRunCredentialPurpose(call.target, call.purpose),
        credentialEpoch:
          this.credentialResolver === readProviderCredential ? providerCredentialEpoch : undefined,
        requireConnectionProof: this.credentialResolver === readProviderCredential,
        readCredential: this.credentialResolver,
      });
      lease = services.credentials.registerScoped({ providers }, broker).then((value) => {
        leaseBinding.leaseId = value.id;
        attachments.add(value.id);
        return { id: value.id, broker, providers };
      });
      this.productCredentialLeases.set(key, lease);
      void lease.catch(() => {
        if (this.productCredentialLeases.get(key) === lease)
          this.productCredentialLeases.delete(key);
      });
    }
    const credential = await lease;
    if (!attachments.has(credential.id)) {
      await services.credentials.resumeScoped(credential.id, credential.broker);
      attachments.add(credential.id);
    }
    if (!this.hostToolLeaseId)
      throw new Error('Space Host Tools have not attached to the current Host.');
    const policy = workflowPolicyStore.get();
    await this.syncWorkflowConcurrency(runtime, policy.maxConcurrency);
    const independentActor = request.kind === 'agent_spawn' || request.kind === 'agent_followup';
    const partner =
      !independentActor && this.sessionSurfaces.get(sessionId) === 'partner'
        ? await (
            await import('./runtime/partner-host-tools.js')
          ).registerPartnerHostExecution(runtime, sessionId, undefined, {
            explicitMethod: request.kind === 'command' || request.kind === 'tool',
            ...(request.kind === 'input' ? { query: request.input.text } : {}),
            ...(recovery
              ? {
                  recovery: {
                    agentProfile:
                      bindingRequest?.recovery?.profile.agentProfile ??
                      recovery.effectiveConfig?.agentProfile,
                    ...(bindingRequest?.recovery
                      ? {
                          binding: bindingRequest.recovery.snapshot,
                          profile: bindingRequest.recovery.profile,
                        }
                      : {}),
                  },
                }
              : {}),
          })
        : undefined;
    if (partner) {
      this.hostToolLeaseIds.add(partner.lease.id);
      this.hostToolAttachments.get(runtime.hostTools)?.add(partner.lease.id);
    }
    const authorization = {
      ...(partner
        ? {
            profile: await services.createExecutionProfile(partner.context, partner.lease.tools),
            businessBinding: partner.businessBinding,
          }
        : {}),
      credential: { leaseId: credential.id, mode: 'scoped' as const, providers },
      hostTools: { leaseId: partner?.lease.id ?? this.hostToolLeaseId },
      ...(!['agent_spawn', 'agent_followup'].includes(request.kind)
        ? { workflowHostPolicy: { maxAgents: policy.maxAgents, tokenBudget: policy.tokenBudget } }
        : {}),
    };
    if (inputId && !bindingRequest)
      await this.captureInputAuthorization(runtime, sessionId, inputId, authorization);
    return authorization;
  };

  private authorizationServices(
    runtime: KodaXDaemonRuntime,
    input: { readonly sessionId?: string },
  ): Parameters<KodaXClientHostAuthorization>[1] {
    return {
      identity: runtime.identity,
      credentials: runtime.credentials,
      hostTools: runtime.hostTools,
      executionBindings: runtime.executionBindings,
      createExecutionProfile: async (context, hostTools = []) => {
        if (runtimeCapabilityVersion(runtime, 'productExecutionProfile') !== 2)
          throw Object.assign(new Error('Execution profiles require an upgraded Host.'), {
            code: 'daemon_upgrade_required',
          });
        if (!input.sessionId || !runtime.catalog.executionTools)
          throw new Error('The Session Host tool catalog is unavailable.');
        const catalog = await runtime.catalog.executionTools(input.sessionId);
        const { createExecutionProfile } = await import('@kodax-ai/kodax/client');
        const names = new Set(catalog.map((tool) => tool.name));
        for (const tool of hostTools) {
          if (names.has(tool.name))
            throw new Error(`Host tool collides with a registered tool: ${tool.name}`);
          names.add(tool.name);
        }
        return createExecutionProfile(context, [
          ...catalog,
          ...hostTools.map((tool) => ({
            name: tool.name,
            sideEffect:
              tool.sideEffect === 'none' ? ('readonly' as const) : ('mutates-state' as const),
            planModeAllowed: tool.sideEffect === 'none',
          })),
        ]);
      },
    };
  }

  private async authorizeProviderProbe(
    request: Extract<Parameters<KodaXClientHostAuthorization>[0], { kind: 'provider_probe' }>,
    services: Parameters<KodaXClientHostAuthorization>[1],
  ) {
    const provider = request.input.provider;
    const binding: { leaseId?: string } = {};
    const epoch =
      this.credentialResolver === readProviderCredential
        ? providerCredentialEpoch(provider)
        : undefined;
    const lease = await services.credentials.registerScoped(
      { providers: [provider] },
      async (call) => {
        if (
          call.leaseId !== binding.leaseId ||
          call.provider !== provider ||
          call.purpose !== 'utility' ||
          call.target.kind !== 'operation' ||
          call.target.operation !== 'provider.reasoning.probe' ||
          call.sessionId !== call.target.operationId ||
          (this.credentialResolver === readProviderCredential &&
            (!/^[a-f0-9]{64}$/.test(call.connectionFingerprint ?? '') ||
              epoch !== providerCredentialEpoch(provider)))
        )
          return undefined;
        const value = await this.credentialResolver(provider, call.connectionFingerprint, call);
        return this.credentialResolver !== readProviderCredential ||
          epoch === providerCredentialEpoch(provider)
          ? value
          : undefined;
      },
    );
    binding.leaseId = lease.id;
    return { credential: { leaseId: lease.id, mode: 'scoped' as const, providers: [provider] } };
  }

  async probeReasoningEfforts(
    input: Extract<
      Parameters<KodaXClientHostAuthorization>[0],
      { kind: 'provider_probe' }
    >['input'],
  ) {
    const runtime = await this.requireRuntime();
    if (runtimeCapabilityVersion(runtime, 'providerProbeAuthorization') !== 1)
      throw Object.assign(new Error('Provider probes require an upgraded Host.'), {
        code: 'daemon_upgrade_required',
      });
    const authorization = await this.authorizeProviderProbe(
      { kind: 'provider_probe', input },
      this.authorizationServices(runtime, {}),
    );
    try {
      return await runtime.catalog.probeReasoningEfforts({
        ...input,
        credential: authorization.credential,
      });
    } finally {
      await runtime.credentials.revoke(authorization.credential.leaseId);
    }
  }

  private async readCapturedInputAuthorization(
    runtime: KodaXDaemonRuntime,
    sessionId: string,
    inputId: string,
  ) {
    if (!this.productClientInstanceId) throw new Error('Main client identity is unavailable.');
    return this.inputAuthorizationStore.read(
      runtime.identity.runtimeId,
      this.productClientInstanceId,
      sessionId,
      inputId,
    );
  }

  private async captureInputAuthorization(
    runtime: KodaXDaemonRuntime,
    sessionId: string,
    inputId: string,
    authorization: NonNullable<Awaited<ReturnType<KodaXClientHostAuthorization>>>,
  ) {
    if (!this.productClientInstanceId) throw new Error('Main client identity is unavailable.');
    await this.inputAuthorizationStore.capture(
      runtime.identity.runtimeId,
      this.productClientInstanceId,
      { sessionId, inputId, authorization },
    );
  }

  private async restoreProductAuthorization(
    runtime: KodaXDaemonRuntime,
    sessionId: string,
    authorization: NonNullable<Awaited<ReturnType<KodaXClientHostAuthorization>>>,
  ) {
    const credential = authorization.credential;
    const attachments = this.productLeaseAttachments.get(runtime.credentials) ?? new Set<string>();
    this.productLeaseAttachments.set(runtime.credentials, attachments);
    if (credential && !attachments.has(credential.leaseId)) {
      const broker = createScopedRuntimeCredentialBroker({
        leaseBinding: { leaseId: credential.leaseId },
        providers: credential.providers,
        sessionId,
        authorize: (call) => isAuthorizedRunCredentialPurpose(call.target, call.purpose),
        credentialEpoch:
          this.credentialResolver === readProviderCredential ? providerCredentialEpoch : undefined,
        requireConnectionProof: this.credentialResolver === readProviderCredential,
        readCredential: this.credentialResolver,
      });
      await runtime.credentials.resumeScoped(credential.leaseId, broker);
      attachments.add(credential.leaseId);
      this.productCredentialLeases.set(
        JSON.stringify([sessionId, credential.providers]),
        Promise.resolve({ id: credential.leaseId, broker, providers: credential.providers }),
      );
    }
    if (
      authorization.hostTools &&
      !this.hostToolAttachments.get(runtime.hostTools)?.has(authorization.hostTools.leaseId)
    ) {
      const { registerSpaceHostTools } = await import('./runtime/space-host-tools.js');
      const lease =
        this.sessionSurfaces.get(sessionId) === 'partner'
          ? (
              await (
                await import('./runtime/partner-host-tools.js')
              ).registerPartnerHostExecution(runtime, sessionId, authorization.hostTools.leaseId, {
                recovery: {
                  agentProfile: authorization.profile?.agentProfile,
                  profile: authorization.profile,
                  ...(authorization.businessBinding
                    ? {
                        binding: {
                          businessBinding: authorization.businessBinding,
                          ...(authorization.profile?.defaultSkill
                            ? { defaultSkill: authorization.profile.defaultSkill }
                            : {}),
                        },
                      }
                    : {}),
                },
              })
            ).lease
          : await registerSpaceHostTools(runtime, authorization.hostTools.leaseId);
      this.hostToolLeaseIds.add(lease.id);
      this.hostToolAttachments.get(runtime.hostTools)?.add(lease.id);
    }
  }

  private async syncWorkflowConcurrency(
    runtime: KodaXDaemonRuntime,
    maxConcurrency: number,
  ): Promise<void> {
    if (
      this.workflowConcurrency?.runtimeId === runtime.identity.runtimeId &&
      this.workflowConcurrency.maxConcurrency === maxConcurrency
    )
      return;
    const config = runtimeEventRecord(await runtime.config.read());
    if (runtimeEventRecord(config?.workflow)?.maxConcurrency !== maxConcurrency) {
      await runtime.config.patch({ workflow: { maxConcurrency } });
    }
    if (this.runtime !== runtime || this.state !== 'ready')
      throw new Error('Host changed while applying Workflow concurrency.');
    this.workflowConcurrency = { runtimeId: runtime.identity.runtimeId, maxConcurrency };
  }

  private async resumeProductCredentialLeases(runtime: KodaXDaemonRuntime): Promise<void> {
    const attachments = this.productLeaseAttachments.get(runtime.credentials) ?? new Set<string>();
    this.productLeaseAttachments.set(runtime.credentials, attachments);
    for (const pending of this.productCredentialLeases.values()) {
      const lease = await pending;
      if (attachments.has(lease.id)) continue;
      await runtime.credentials.resumeScoped(lease.id, lease.broker);
      attachments.add(lease.id);
    }
  }

  async startManagedRun(input: RuntimeDaemonStartRunInput): Promise<RuntimeRunHandle> {
    const sessionId = input.sessionId;
    this.pendingRunAdmissionsBySession.set(
      sessionId,
      (this.pendingRunAdmissionsBySession.get(sessionId) ?? 0) + 1,
    );
    try {
      return await this.admitManagedRun(input);
    } finally {
      const remaining = (this.pendingRunAdmissionsBySession.get(sessionId) ?? 1) - 1;
      if (remaining > 0) this.pendingRunAdmissionsBySession.set(sessionId, remaining);
      else this.pendingRunAdmissionsBySession.delete(sessionId);
      this.retireObservationIfQuiescent(sessionId);
    }
  }

  private async syncRepoIntelligencePolicy(sessionId: string): Promise<void> {
    const fields = await repoIntelSessionFields();
    await this.ensureObserved(sessionId);
    await this.updateSessionSettings(sessionId, fields);
  }

  async inspectRepoIntelligence(sessionId: string, prewarm = false) {
    const runtime = await this.requireRuntime();
    await this.assertHostSession(runtime, sessionId);
    if (runtimeCapabilityVersion(runtime, 'repoIntelligenceDiagnostics') !== 1)
      throw Object.assign(new Error('Repository diagnostics require an upgraded Host.'), {
        code: 'daemon_upgrade_required',
      });
    if (prewarm) await this.syncRepoIntelligencePolicy(sessionId);
    const read = prewarm
      ? runtime.catalog.prewarmRepoIntelligence
      : runtime.catalog.inspectRepoIntelligence;
    if (!read) throw new Error('Host repository diagnostics are unavailable.');
    const status = await read.call(runtime.catalog, sessionId);
    if (
      this.runtime !== runtime ||
      status.runtimeId !== runtime.identity.runtimeId ||
      status.sessionId !== sessionId
    )
      throw new Error('Repository diagnostics belong to another Host or Session.');
    return status;
  }

  private async admitManagedRun(input: RuntimeDaemonStartRunInput): Promise<RuntimeRunHandle> {
    const runtime = await this.requireRuntime();
    if (
      input.options?.toolInvocation &&
      runtimeCapabilityVersion(runtime, 'toolInvocation') !== 1
    ) {
      throw new Error(
        'Explicit tool execution requires toolInvocation v1; upgrade the Runtime owner.',
      );
    }
    // Every Space start path calls ensureSession() before reaching this method. Do not put a
    // second history-grade persisted read between factual admission and runs.start(): normal
    // Session writers may make that read report data_changed even though Runtime can safely
    // validate and admit the exact Session operation itself.
    await this.ensureObserved(input.sessionId);
    const items =
      input.input === undefined ? [] : Array.isArray(input.input) ? input.input : [input.input];
    await this.syncRepoIntelligencePolicy(input.sessionId);
    const text =
      input.options?.context?.rawUserInput ??
      input.prompt ??
      items
        .filter((item) => item.type === 'text')
        .map((item) => (item.type === 'text' ? item.text : ''))
        .join('\n');
    const inputId = input.inputId ?? `space-input-${randomUUID()}`;
    const artifacts = items.flatMap((item) => {
      if (item.type !== 'image' && item.type !== 'file' && item.type !== 'video') return [];
      const { type, ...artifact } = item;
      return [{ ...artifact, kind: type }];
    });
    const tool = input.options?.toolInvocation;
    const request = tool
      ? {
          kind: 'tool' as const,
          input: {
            sessionId: input.sessionId,
            inputId,
            name: tool.name,
            input: tool.input,
            rawInput: text,
          },
        }
      : {
          kind: 'input' as const,
          input: {
            sessionId: input.sessionId,
            inputId,
            text,
            delivery: 'immediate' as const,
            ...(artifacts.length ? { inputArtifacts: artifacts } : {}),
          },
        };
    const authorization = await this.authorizeProductExecution(
      request,
      this.authorizationServices(runtime, request.input),
    );
    const accepted =
      request.kind === 'tool'
        ? await runtime.runs.start({
            sessionId: input.sessionId,
            inputId,
            prompt: text,
            options: { toolInvocation: { name: request.input.name, input: request.input.input } },
            authorization,
          })
        : await runtime.runs.acceptInput({ ...request.input, authorization });
    if (!accepted.runId) throw new Error('Immediate product input did not return an admitted Run.');
    this.productRunAuthorizations.set(
      accepted.runId,
      this.resolvedProductInputs.get(this.resolvedInputKey(runtime, input.sessionId, inputId)) ??
        authorization,
    );
    await this.captureResolvedRunAuthorization(runtime, accepted.runId, {
      sessionId: input.sessionId,
      inputId,
    });
    const handle: RuntimeRunHandle = {
      runId: accepted.runId,
      sessionId: input.sessionId,
      result: 'result' in accepted ? accepted.result : runtime.runs.await(accepted.runId),
    };
    this.spaceOwnedRunIds.add(handle.runId);
    this.activeRuns.set(input.sessionId, handle.runId);
    const result = this.awaitRunResultAcrossReconnects(
      runtime,
      input.sessionId,
      handle.runId,
      handle.result,
    ).finally(async () => {
      if (this.activeRuns.get(input.sessionId) === handle.runId) {
        this.activeRuns.delete(input.sessionId);
      }
      this.retireObservationIfQuiescent(input.sessionId);
    });
    return { ...handle, result };
  }

  private async awaitRunResultAcrossReconnects(
    attached: KodaXDaemonRuntime,
    sessionId: string,
    runId: string,
    initial: Promise<RuntimeRunResult>,
  ): Promise<RuntimeRunResult> {
    let runtime = attached;
    let runOwner = attached;
    let failure: unknown;
    try {
      return await initial;
    } catch (error: unknown) {
      failure = error;
    }
    for (;;) {
      if (isResponseTooLarge(failure)) {
        const settled = settledRunFromStatus(
          failure,
          await this.exactRunStatus(runtime, sessionId, runId),
        );
        if (settled) return settled;
        throw failure;
      }
      if (!isReconnectableRunTransportLoss(failure)) throw failure;
      const disconnectFailure = failure;
      try {
        runtime = await this.requireRuntime(false);
      } catch (error: unknown) {
        if (!isRunRecoveryInitializationFailure(error)) throw error;
        const recovery = this.waitForRunRecovery();
        this.scheduleReconnect();
        await recovery;
        // Initialization failures describe replacement attachment, not the admitted Run's
        // result. Preserve the typed disconnect fact that authorized exact-runId recovery.
        failure = disconnectFailure;
        continue;
      }
      try {
        const status = await this.exactRunStatus(runtime, sessionId, runId);
        const settled = settledRunFromStatus(disconnectFailure, status);
        if (settled) return settled;
        if (this.runtime !== runtime || this.state !== 'ready') {
          // runs.get() described the exact admitted Run, but the attachment that answered
          // may have disconnected before we could await its terminal result. Preserve the
          // typed transport-loss fact that authorizes another exact-runId recovery cycle;
          // turning this guard into an ordinary Error would permanently reject the admitted
          // Run even when a healthy replacement Runtime is already available.
          failure = disconnectFailure;
          continue;
        }
        runOwner = await this.resumeCheckpointedRun(runOwner, runtime, status);
        if (this.runtime !== runtime || this.state !== 'ready') {
          failure = disconnectFailure;
          continue;
        }
        return await runtime.runs.await(runId);
      } catch (error: unknown) {
        failure = error;
      }
    }
  }

  private async exactRunStatus(
    runtime: KodaXDaemonRuntime,
    sessionId: string,
    runId: string,
  ): Promise<RuntimeRunStatus> {
    const status = await runtime.runs.get(runId);
    if (status.runId !== runId || status.sessionId !== sessionId) {
      throw new Error('Coder daemon returned a recovered Run with a different identity.');
    }
    return status;
  }

  /** Resume a generation boundary on a replacement Host without resubmitting any input. */
  private async resumeCheckpointedRun(
    attached: KodaXDaemonRuntime,
    runtime: KodaXDaemonRuntime,
    status: RuntimeRunStatus,
  ): Promise<KodaXDaemonRuntime> {
    if (
      runtime.identity.runtimeId === attached.identity.runtimeId ||
      status.phase !== 'recovering' ||
      !status.contextRecovery?.checkpoint ||
      status.stop ||
      status.terminal
    )
      return runtime;
    const { sessionId, runId } = status;
    const authorization = await this.authorizeProductExecution(
      { kind: 'recovery', input: { sessionId, runId } },
      this.authorizationServices(runtime, { sessionId }),
    );
    const settings = await runtime.sessions.getSettings(sessionId);
    if (this.runtime !== runtime || this.state !== 'ready') return attached;
    const recovered = await runtime.runs.recover({
      runId,
      options: {
        provider: settings.provider,
        model: settings.model,
        reasoningMode: settings.reasoningMode,
      },
      authorization,
    });
    if (recovered.runId !== runId || recovered.sessionId !== sessionId)
      throw new Error('Checkpoint recovery returned a different Run identity.');
    // The verified acknowledgement establishes Run ownership even if this
    // connection closes before the caller can await the result.
    return runtime;
  }

  private waitForRunRecovery(): Promise<void> {
    if (this.hasReadyRuntime()) return Promise.resolve();
    if (this.state === 'closed') {
      return Promise.reject(new Error('Runtime host closed during Run recovery.'));
    }
    return new Promise<void>((resolve, reject) => {
      this.runRecoveryWaiters.add({ resolve, reject });
      // The pending reconnect timer may have been created (unref'd) before this
      // waiter existed; ref it so Run recovery cannot outlive the event loop.
      this.reconnectTimer?.ref?.();
    });
  }

  private resolveRunRecoveryWaiters(): void {
    for (const waiter of this.runRecoveryWaiters) waiter.resolve();
    this.runRecoveryWaiters.clear();
  }

  private rejectRunRecoveryWaiters(error: unknown): void {
    const reason = error instanceof Error ? error : new Error(String(error));
    for (const waiter of this.runRecoveryWaiters) waiter.reject(reason);
    this.runRecoveryWaiters.clear();
  }

  private enterClosedState(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.state = 'closed';
    if (this.projectionController.profileSnapshot().connection.startupProgress) {
      this.publishUnavailable('disconnected', 'Runtime startup stopped.');
    }
    this.rejectRunRecoveryWaiters(new Error('Runtime host closed during Run recovery.'));
  }

  private async registerCompactionCredentialLease(
    runtime: KodaXDaemonRuntime,
    provider: string,
    sessionId: string,
  ): Promise<{ readonly binding: RuntimeCredentialBinding; readonly leaseId: string }> {
    const providers = await resolveCredentialProviderIds(
      provider,
      this.credentialProvidersResolver,
    );
    const leaseBinding: { leaseId?: string } = {};
    let boundOperationId: string | undefined;
    const broker = createScopedRuntimeCredentialBroker({
      leaseBinding,
      providers,
      sessionId,
      authorize: (request) => {
        if (
          request.purpose !== 'compaction' ||
          request.target.kind !== 'operation' ||
          request.target.operation !== 'session.compact'
        )
          return false;
        boundOperationId ??= request.target.operationId;
        return request.target.operationId === boundOperationId;
      },
      credentialEpoch:
        this.credentialResolver === readProviderCredential ? providerCredentialEpoch : undefined,
      requireConnectionProof: this.credentialResolver === readProviderCredential,
      readCredential: this.credentialResolver,
    });
    const lease = await runtime.credentials.registerScoped({ providers }, broker);
    leaseBinding.leaseId = lease.id;
    this.credentialLeases.set(lease.id, {
      leaseId: lease.id,
      providers,
      sessionId,
      broker,
    });
    return {
      binding: { leaseId: lease.id, mode: 'scoped', providers },
      leaseId: lease.id,
    };
  }

  private createRunCredentialBroker(
    leaseBinding: { leaseId?: string },
    providers: readonly string[],
    sessionId: string,
    runBinding: { boundRunId?: string },
    _operationId?: string,
  ): RuntimeScopedCredentialBroker {
    return createScopedRuntimeCredentialBroker({
      leaseBinding,
      providers,
      sessionId,
      authorize: (request) => {
        if (!isAuthorizedRunCredentialPurpose(request.target, request.purpose)) return false;
        const target = request.target;
        if (target.kind === 'run') {
          if (runBinding.boundRunId !== undefined && target.runId !== runBinding.boundRunId) {
            return false;
          }
          runBinding.boundRunId = target.runId;
          return true;
        }
        return (
          (target.kind === 'actor_turn' || target.kind === 'workflow') &&
          runBinding.boundRunId !== undefined &&
          target.parentRunId === runBinding.boundRunId
        );
      },
      credentialEpoch:
        this.credentialResolver === readProviderCredential ? providerCredentialEpoch : undefined,
      requireConnectionProof: this.credentialResolver === readProviderCredential,
      readCredential: this.credentialResolver,
    });
  }

  private resumeKnownCredentialLeases(runtime: KodaXDaemonRuntime): void {
    for (const [leaseId, binding] of [...this.credentialLeases]) {
      void runtime.credentials.resumeScoped(leaseId, binding.broker).then(
        () => {
          if (
            this.runtime === runtime &&
            this.state === 'ready' &&
            !this.credentialLeases.has(leaseId)
          ) {
            void runtime.credentials.revoke(leaseId).catch(() => false);
          }
        },
        () => {
          if (
            this.runtime !== runtime ||
            this.state !== 'ready' ||
            this.credentialLeases.get(leaseId) !== binding
          ) {
            return;
          }
          this.credentialLeases.delete(leaseId);
          for (const [runId, candidate] of this.continuationCredentialLeases) {
            if (candidate === leaseId) this.continuationCredentialLeases.delete(runId);
          }
        },
      );
    }
  }

  private async invalidateProviderLeases(provider: string): Promise<void> {
    const runtime = this.runtime;
    const ids = new Set<string>();
    for (const [key, pending] of [...this.productCredentialLeases]) {
      const lease = await pending;
      if (lease.providers.includes(provider)) {
        this.productCredentialLeases.delete(key);
        ids.add(lease.id);
      }
    }
    for (const [id, lease] of [...this.credentialLeases]) {
      if (lease.providers.includes(provider)) {
        this.credentialLeases.delete(id);
        ids.add(id);
      }
    }
    if (runtime) {
      const results = await Promise.allSettled(
        [...ids].map((id) => runtime.credentials.revoke(id)),
      );
      if (results.some((result) => result.status === 'rejected'))
        throw new Error('Credential was fenced locally but Host cleanup failed.');
    }
  }
  private async revokeCredentialLease(runtime: KodaXDaemonRuntime, leaseId: string): Promise<void> {
    this.credentialLeases.delete(leaseId);
    for (const [runId, candidate] of this.continuationCredentialLeases) {
      if (candidate === leaseId) this.continuationCredentialLeases.delete(runId);
    }
    await runtime.credentials.revoke(leaseId).catch(() => false);
  }

  activeRunId(sessionId: string): string | undefined {
    const observed = this.observations.get(sessionId)?.activeRunId;
    return observed ?? this.activeRuns.get(sessionId);
  }

  async findActiveRunId(sessionId: string): Promise<string | undefined> {
    const runtime = await this.requireRuntime();
    // Positive observation evidence is immediately authoritative. An idle cursor is not negative
    // proof: another client may have admitted a Run whose run.started event has not reached this
    // attachment yet, so confirm that case against the Runtime run index.
    const observed = this.observations.get(sessionId);
    if (observed !== undefined && observed.runtime === runtime && this.state === 'ready') {
      if (observed.activeRunId !== undefined) return observed.activeRunId;
      const statuses = await runtime.runs.list({
        sessionId,
        phase: [
          'running',
          'waiting_agent',
          'recovering',
          'waiting_permission',
          'waiting_user_input',
          'unknown',
        ],
      });
      if (statuses.some((candidate) => candidate.sessionId !== sessionId)) {
        throw new Error('Coder daemon returned a Run status for a different Session identity.');
      }
      if (this.runtime !== runtime || this.state !== 'ready') {
        throw new Error('Coder Runtime changed while resolving the active Run.');
      }
      return statuses.slice().sort((a, b) => (a.sessionOrder ?? 0) - (b.sessionOrder ?? 0))[0]
        ?.runId;
    }
    // Run control/status is already fenced by the daemon's Session admission and Runtime
    // identity. Do not put a full persisted-Session read in front of it: an executing Run owns
    // the Session write lock, so that history-grade boundary can legitimately report
    // `data_changed` at the exact moment the user needs Stop to remain available.
    const status = await runtime.sessions.status(sessionId);
    if (status.sessionId !== sessionId) {
      throw new Error('Coder daemon Session status belongs to a different Session identity.');
    }
    if (status.runtimeId !== runtime.identity.runtimeId) {
      throw new Error('Coder daemon Session status belongs to a different Runtime identity.');
    }
    if (this.runtime !== runtime || this.state !== 'ready') {
      throw new Error('Coder Runtime changed while resolving the active Run.');
    }
    switch (status.phase) {
      case 'running':
      case 'waiting_agent':
      case 'recovering':
      case 'waiting_permission':
      case 'waiting_user_input':
      case 'unknown':
        if (!status.runId) {
          throw new Error(
            `Coder daemon reported ${status.phase} for ${sessionId} without a Run identity.`,
          );
        }
        return status.runId;
      default:
        return undefined;
    }
  }

  async abortSessionRun(
    sessionId: string,
    expectedRunId?: string,
  ): Promise<RuntimeRunStopReceipt | undefined> {
    // Runtime-selected-but-disconnected is an availability failure, not evidence that the
    // Session has no active Run. Requiring the authoritative Runtime here either reconnects or
    // fails the IPC explicitly; returning undefined would make the UI claim "no active run".
    const runtime = await this.requireRuntime();
    // An exact Stop must prove Run/Session ownership and visible active phase before invoking the
    // destructive abort. Queued Runs have separate controls; accepting one here could make Host
    // clean interactions owned by a different active Run in the same Session.
    // The session-scoped fallback remains list-based so active transcript writes cannot block Stop.
    const exactStatus =
      expectedRunId === undefined ? undefined : await runtime.runs.get(expectedRunId);
    if (expectedRunId !== undefined && exactStatus === undefined) return undefined;
    if (
      exactStatus !== undefined &&
      (exactStatus.runId !== expectedRunId || exactStatus.sessionId !== sessionId)
    ) {
      throw new Error('Coder daemon returned a Run status for a different Session identity.');
    }
    if (exactStatus !== undefined && !EXACT_STOP_ACTIVE_PHASES.has(exactStatus.phase)) {
      return undefined;
    }
    const statuses =
      expectedRunId === undefined
        ? await runtime.runs.list({
            sessionId,
            phase: [
              'running',
              'waiting_agent',
              'recovering',
              'waiting_permission',
              'waiting_user_input',
              'unknown',
              'queued',
            ],
          })
        : [];
    if (statuses.some((candidate) => candidate.sessionId !== sessionId)) {
      throw new Error('Coder daemon returned a Run status for a different Session identity.');
    }
    if (this.runtime !== runtime || this.state !== 'ready') {
      throw new Error('Coder Runtime changed before the Stop request could be delivered.');
    }
    const status = statuses.slice().sort((a, b) => {
      const rank = (run: RuntimeRunStatus): number => (run.phase === 'queued' ? 1 : 0);
      return rank(a) - rank(b) || (a.sessionOrder ?? 0) - (b.sessionOrder ?? 0);
    })[0];
    const runId = expectedRunId ?? status?.runId ?? this.activeRunId(sessionId);
    if (!runId) return undefined;
    const receipt = await runtime.runs.abort(runId);
    if (receipt.runId !== runId || receipt.sessionId !== sessionId) {
      throw new Error('Coder daemon returned a Stop receipt for a different Run or Session.');
    }
    // Terminal events normally refresh both projections. A Stop can instead race observation
    // invalidation or transport recovery, so schedule an authoritative profile reconciliation as
    // a second, bounded path rather than leaving the renderer on a stale active-Run summary.
    this.scheduleProfileRefresh(this.currentProfileCursor());
    return receipt;
  }

  async cancelSessionRuns(
    sessionId: string,
    expectedRunId?: string,
    requestId?: string,
    _retry?: 'accepted' | 'unconfirmed',
  ): Promise<SpaceRuntimeRunStopReceiptT | undefined> {
    const runtime = await this.requireRuntime();
    const runId = expectedRunId ?? (await this.findActiveRunId(sessionId));
    if (!runId) return undefined;
    if (this.runtime !== runtime || this.state !== 'ready') {
      throw new Error('Coder Runtime changed before Session Stop.');
    }
    // Legacy/internal callers have no renderer request identity. The exact Run binding gives
    // those retries a stable identity too; user requests supply their own UUID through IPC.
    const stableId = createHash('sha256').update(`${sessionId}:${runId}`).digest('hex');
    const input: RuntimeSessionCancelInput = {
      sessionId,
      expectedRunId: runId,
      requestId: requestId ?? `space-stop-${stableId}`,
    };
    // The owner atomically rejects stale first requests and replays accepted ones.
    // The owner decides acceptance even when the first response was lost.
    const receipt = await runtime.sessions.cancel(input).catch((error: unknown) => {
      const detail = runtimeEventRecord(error);
      const denial = runtimeEventRecord(detail?.data) ?? detail;
      if (
        detail?.code === 'conflict' &&
        denial?.denialSource === 'stale_run' &&
        denial.retryable === false
      ) {
        this.scheduleProfileRefresh(this.currentProfileCursor());
        return undefined;
      }
      throw error;
    });
    if (!receipt) return undefined;
    const stop = projectSessionStopReceipt(input, receipt);
    // The result transport may lag behind the owner's confirmed terminal receipt. Retire only
    // this Run's admission hints; a newer Run and the SDK-owned product view remain authoritative.
    if (
      this.runtime === runtime &&
      this.state === 'ready' &&
      stop.state === 'confirmed' &&
      ['completed', 'cancelled', 'failed', 'interrupted'].includes(stop.phase)
    ) {
      if (this.activeRuns.get(sessionId) === stop.runId) this.activeRuns.delete(sessionId);
      const observed = this.observations.get(sessionId);
      if (observed?.runtime === runtime && observed.activeRunId === stop.runId) {
        observed.activeRunId = undefined;
      }
    }
    this.scheduleProfileRefresh(this.currentProfileCursor());
    return stop;
  }

  /**
   * Best-effort cancellation used only after the user explicitly confirms a
   * forced Space exit. Session identity is deliberately not used as client
   * ownership: several Runtime clients may attach to one Session concurrently.
   */
  /** `preserveHost`: peers keep the Host, so only this client's exit is requested. */
  async stopSpaceOwnedRuntimeWorkForForcedExit(options?: {
    readonly preserveHost?: boolean;
  }): Promise<{
    readonly attempted: number;
    readonly failed: number;
    readonly message?: string;
  }> {
    if (!this.hasReadyRuntime()) {
      return { attempted: 0, failed: 0 };
    }
    const settlement = await this.requestClientExitSettlement(
      await this.requireRuntime(),
      options?.preserveHost !== true,
    );
    const cleanup = settlement.receipt?.cleanup;
    return {
      attempted: cleanup
        ? cleanup.runIds.length +
          cleanup.actorTurns.length +
          cleanup.operationIds.length +
          cleanup.withdrawnInputs.length
        : 0,
      ...(settlement.status === 'blocked'
        ? { failed: 1, message: settlement.message }
        : { failed: 0 }),
    };
  }

  /** The first caller fixes the shutdown intent; later callers share its one SDK receipt. */
  private requestClientExitSettlement(
    runtime?: KodaXDaemonRuntime,
    shutdownHost = true,
  ): Promise<RuntimeExitSettlement> {
    if (!this.clientExitSettlement) {
      this.clientExitSettlement = (
        this.runtimeExitSettler ?? ((input) => this.settlePublishedRuntimeExit(input))
      )({
        configHome: this.runtimeConfigHome(),
        ...(runtime ? { runtime } : {}),
        shutdownHost,
      });
    }
    return this.clientExitSettlement;
  }

  private releaseInputObservationDemand(sessionId: string, inputId: string): void {
    const pending = this.acceptedInputObservationDemands.get(sessionId);
    if (!pending) return;
    pending.delete(inputId);
    if (pending.size === 0) this.acceptedInputObservationDemands.delete(sessionId);
  }

  private async reconcileInputObservationDemands(
    state: RuntimeSessionObservationState,
    view: ClientSessionView,
  ): Promise<void> {
    if (this.runtime !== state.runtime || this.observations.get(state.sessionId) !== state) return;
    const pending = this.acceptedInputObservationDemands.get(state.sessionId);
    if (!pending) return;
    const visible = new Set(view.queue.map((input) => input.inputId));
    for (const item of view.items)
      if (item.type === 'user')
        for (const inputId of [item.inputId, ...(item.inputIds ?? [])])
          if (inputId) visible.add(inputId);
    for (const [inputId, runtimeId] of pending) {
      if (runtimeId !== state.runtime.identity.runtimeId || visible.has(inputId)) {
        this.releaseInputObservationDemand(state.sessionId, inputId);
        continue;
      }
      if (this.activeRuns.has(state.sessionId) || state.reducer.snapshot().activeRun) continue;
      try {
        const fact = await state.runtime.runs.getInput(state.sessionId, inputId);
        if (this.runtime !== state.runtime || this.observations.get(state.sessionId) !== state)
          return;
        const run =
          fact?.state === 'submitted' && fact.runId
            ? (view.runs.find((run) => run.runId === fact.runId) ??
              (await state.runtime.runs.get(fact.runId)))
            : undefined;
        if (this.runtime !== state.runtime || this.observations.get(state.sessionId) !== state)
          return;
        // null is not rejection: a lost reply may race admission, or belong to a retired Host.
        // Batched after_turn inputs and undelivered steer inputs need this identity query.
        if (
          fact &&
          (fact.state === 'dropped' ||
            fact.state === 'withdrawn' ||
            (run &&
              ['completed', 'cancelled', 'failed', 'interrupted', 'unknown'].includes(run.phase)))
        )
          this.releaseInputObservationDemand(state.sessionId, inputId);
      } catch (error) {
        if (this.runtime !== state.runtime || this.observations.get(state.sessionId) !== state)
          return;
        console.warn(
          '[runtime] input acceptance remains unconfirmed:',
          sanitizeDiagnosticError(error),
        );
      }
    }
  }

  async submitInput(input: SpaceRuntimeSubmitInput): Promise<SpaceRuntimeSubmitInputResult> {
    const sessionId = input.sessionId;
    this.pendingRunAdmissionsBySession.set(
      sessionId,
      (this.pendingRunAdmissionsBySession.get(sessionId) ?? 0) + 1,
    );
    try {
      return await this.admitProductInput(input);
    } finally {
      const remaining = (this.pendingRunAdmissionsBySession.get(sessionId) ?? 1) - 1;
      if (remaining > 0) this.pendingRunAdmissionsBySession.set(sessionId, remaining);
      else this.pendingRunAdmissionsBySession.delete(sessionId);
      this.retireObservationIfQuiescent(sessionId);
    }
  }

  private async admitProductInput(
    input: SpaceRuntimeSubmitInput,
  ): Promise<SpaceRuntimeSubmitInputResult> {
    const runtime = await this.requireRuntime();
    await this.ensureObserved(input.sessionId);
    if (input.credential !== undefined || input.hostTools !== undefined) {
      throw new Error('Space input bindings are selected by trusted Main.');
    }
    const items = Array.isArray(input.input) ? input.input : [input.input];
    const text = items
      .filter((item) => item.type === 'text')
      .map((item) => (item.type === 'text' ? item.text : ''))
      .join('\n');
    const inputId = input.inputId ?? `space-input-${randomUUID()}`;
    const request = {
      kind: 'input' as const,
      input: {
        sessionId: input.sessionId,
        inputId,
        text,
        delivery: input.delivery === 'interrupt' ? ('steer' as const) : ('after_turn' as const),
        ...(input.delivery === 'interrupt' ? { targetRunId: input.afterRunId } : {}),
        inputArtifacts: items.flatMap((item) => {
          if (item.type !== 'image' && item.type !== 'file' && item.type !== 'video') return [];
          const { type, ...artifact } = item;
          return [{ ...artifact, kind: type }];
        }),
      },
    };
    if (!this.productClientInstanceId) throw new Error('Main client identity is unavailable.');
    await captureProductInput(this.productClientInstanceId, request.input);
    const accepted = await this.acceptProductIntent(runtime, request.input);
    if (accepted.state === 'dropped' || accepted.state === 'withdrawn') {
      this.releaseInputObservationDemand(input.sessionId, inputId);
      return {
        accepted: false,
        delivery: input.delivery,
        sessionId: input.sessionId,
        afterRunId: input.afterRunId,
        reason: 'stale_run',
      };
    }
    return {
      accepted: true,
      delivery: input.delivery,
      sessionId: input.sessionId,
      afterRunId: input.afterRunId,
      inputId: accepted.inputId,
      ...(accepted.runId ? { runId: accepted.runId } : {}),
    };
  }

  private async acceptProductIntent(
    runtime: KodaXDaemonRuntime,
    input: ClientSubmitInput,
    rebinding = false,
    observationCurrent: () => boolean = () => true,
  ) {
    const current = () =>
      this.runtime === runtime && this.state === 'ready' && observationCurrent();
    if (!current()) throw new Error('The input belongs to a retired Host attachment.');
    await this.syncRepoIntelligencePolicy(input.sessionId);
    const authorization = await this.authorizeProductExecution(
      { kind: 'input', input },
      this.authorizationServices(runtime, input),
    );
    if (!current()) throw new Error('Host changed while authorizing the input.');
    if (rebinding) {
      const fact = await runtime.runs.getInput(input.sessionId, input.inputId);
      if (!current()) throw new Error('Host changed while checking the queued input.');
      if (!fact) throw new Error('The Host no longer confirms this queued input.');
      if (fact.state !== 'queued' || fact.runId) return fact;
    }
    const pending =
      this.acceptedInputObservationDemands.get(input.sessionId) ?? new Map<string, string>();
    pending.set(input.inputId, runtime.identity.runtimeId);
    this.acceptedInputObservationDemands.set(input.sessionId, pending);
    const observed = this.observations.get(input.sessionId);
    if (observed?.runtime === runtime)
      this.markQueueRebindAttempt(observed, this.queueRebindKey(input.sessionId, input.inputId));
    const accepted = await runtime.runs.acceptInput({ ...input, authorization });
    if (accepted.runId) {
      this.spaceOwnedRunIds.add(accepted.runId);
      this.productRunAuthorizations.set(
        accepted.runId,
        this.resolvedProductInputs.get(
          this.resolvedInputKey(runtime, input.sessionId, input.inputId),
        ) ?? authorization,
      );
      await this.captureResolvedRunAuthorization(runtime, accepted.runId, {
        sessionId: input.sessionId,
        inputId: input.inputId,
      });
    }
    if (accepted.state === 'dropped' || accepted.state === 'withdrawn')
      this.releaseInputObservationDemand(input.sessionId, input.inputId);
    return accepted;
  }

  hasPendingPermission(requestId: string): boolean {
    return this.projectionController.hasPendingInteraction('permission', requestId);
  }

  hasPendingUserInput(requestId: string): boolean {
    return this.projectionController.hasPendingInteraction('ask-user', requestId);
  }

  async respondPermission(
    requestId: string,
    decision: 'allow_once' | 'allow_always' | 'deny',
  ): Promise<boolean> {
    const runtime = await this.requireRuntime();
    const request = (await runtime.permissions.listPending()).find((item) => item.id === requestId);
    if (!request) return false;
    const persistentSuggestion = request.grantSuggestions?.find(
      (suggestion) => suggestion.kind === 'persistent',
    );
    if (decision === 'allow_always' && !persistentSuggestion) return false;
    return runtime.permissions.respond(
      requestId,
      decision === 'allow_always'
        ? {
            type: 'allow_always',
            suggestionId: persistentSuggestion!.id,
          }
        : decision === 'allow_once'
          ? { type: 'allow_once' }
          : { type: 'reject' },
      { runId: request.runId },
    );
  }

  async listPermissionGrants() {
    const runtime = await this.requireRuntime();
    return runtime.permissions.listGrants();
  }

  async revokePermissionGrant(grantId: string, expectedRevision: number): Promise<boolean> {
    const runtime = await this.requireRuntime();
    return runtime.permissions.revokeGrant(grantId, expectedRevision);
  }

  async resolveRuntimeCommandInfo(name: string, projectRoot: string) {
    const runtime = await this.requireRuntime();
    const command = await runtime.catalog.resolveCommand({ name, projectRoot });
    if (!command) return null;
    const prepared = await runtime.invocations.prepareCommand({ name: command.name, projectRoot });
    return { ...command, promptCommand: prepared.kind === 'prepared' };
  }

  private async ensureExecutionSession(sessionId: string, projectRoot: string): Promise<void> {
    let surface = this.sessionSurfaces.get(sessionId);
    if (surface === undefined) {
      const { kodaxHost } = await import('./host.js');
      surface = kodaxHost.get(sessionId)?.surface;
    }
    if (surface === undefined) {
      await this.assertPersistedSessionIdentity(sessionId);
      surface = this.sessionSurfaces.get(sessionId);
    }
    if (surface === undefined) {
      try {
        const session = await this.assertHostSession(
          await this.requireRuntime(),
          sessionId,
          undefined,
          projectRoot,
        );
        surface = isPartnerRuntimeSessionIdentity(session) ? 'partner' : 'code';
      } catch (error) {
        if (!isSessionNotFoundError(error)) throw error;
        surface = 'code';
      }
    }
    await this.ensureSession({ sessionId, projectRoot, surface, ephemeral: false });
    await this.syncRepoIntelligencePolicy(sessionId);
    if (surface === 'partner') {
      const runtime = await this.requireRuntime();
      const mode = await readSessionWorkMode(runtime, sessionId);
      if (!mode.supported)
        throw Object.assign(new Error('Partner Agent mode requires an upgraded Host.'), {
          code: 'daemon_upgrade_required',
        });
      if (mode.workMode !== 'agent')
        await setSessionWorkMode(runtime, sessionId, 'agent', mode.revision);
      if (runtime !== this.runtime)
        throw new Error('Host changed while preparing Partner Agent mode.');
    }
  }

  async executeProductCommand(input: {
    sessionId: string;
    projectRoot: string;
    name: string;
    args: readonly string[];
    inputId: string;
  }): Promise<ClientCommandResult> {
    await this.ensureExecutionSession(input.sessionId, input.projectRoot);
    const runtime = await this.requireRuntime();
    await this.ensureObserved(input.sessionId);
    const command = {
      sessionId: input.sessionId,
      name: input.name,
      args: input.args,
      inputId: input.inputId,
    };
    const request = {
      kind: input.name === 'review' ? ('review' as const) : ('command' as const),
      input: command,
    };
    const authorization = await this.authorizeProductExecution(
      request,
      this.authorizationServices(runtime, request.input),
    );
    const result =
      input.name === 'review'
        ? await runtime.invocations.startReview({ ...command, authorization })
        : await runtime.invocations.executeCommand({ ...command, authorization });
    if (result.kind === 'started') {
      this.productRunAuthorizations.set(result.runId, authorization);
      this.spaceOwnedRunIds.add(result.runId);
      this.activeRuns.set(input.sessionId, result.runId);
      void this.awaitRunResultAcrossReconnects(
        runtime,
        input.sessionId,
        result.runId,
        runtime.runs.await(result.runId),
      )
        .finally(() => {
          if (this.activeRuns.get(input.sessionId) === result.runId)
            this.activeRuns.delete(input.sessionId);
          this.retireObservationIfQuiescent(input.sessionId);
        })
        .catch((error: unknown) =>
          console.warn(
            '[runtime] command result observation failed:',
            sanitizeDiagnosticError(error),
          ),
        );
    }
    return result;
  }

  async startWorkflow(
    input: ClientWorkflowStartInput,
  ): Promise<{ runId: string } | { error: string }> {
    if (!input.sessionId) throw new Error('A Coder Session is required for workflow execution.');
    await this.ensureExecutionSession(input.sessionId, input.projectRoot);
    const runtime = await this.requireRuntime();
    const authorization = await this.authorizeProductExecution(
      { kind: 'workflow', input },
      this.authorizationServices(runtime, input),
    );
    const result = await runtime.workflows.start({
      ...input,
      settingsDefaults: 'product',
      authorization,
    });
    return result.kind === 'started' ? { runId: result.runId } : { error: result.reason };
  }

  async workflowRunDirectory(runId: string): Promise<string> {
    const runtime = await this.requireRuntime();
    const run = (await runtime.workflows.list({ runId, limit: 1 })).find(
      (candidate) => candidate.runId === runId,
    );
    if (!run) throw new Error('Workflow is not owned by the current Host.');
    return run.runDir;
  }

  async readWorkflowResult(runId: string): Promise<string | undefined> {
    const runtime = await this.requireRuntime();
    const run = await this.getWorkflow(runId);
    if (!run?.sessionId) throw new Error('Host Workflow has no owning Session.');
    const { readHostWorkflowResult } = await import('./runtime/workflow-result.js');
    const result = await readHostWorkflowResult(runtime.sessions, run.sessionId, runId);
    if (this.runtime !== runtime) throw new Error('Host changed while reading Workflow result.');
    return result;
  }

  private async openWorkflowObservation(
    runtime: KodaXDaemonRuntime,
    reconcile = false,
  ): Promise<void> {
    const generation = ++this.workflowWatchGeneration;
    const current = () =>
      this.runtime === runtime &&
      this.state !== 'closed' &&
      generation === this.workflowWatchGeneration;
    this.workflowEventRevision = 0;
    const subscription = runtime.workflows.subscribe(
      {},
      (event) => {
        if (!current()) return;
        this.workflowEventRevision++;
        const snapshot = projectRuntimeWorkflow(event.snapshot);
        if (!snapshot) {
          console.warn('[runtime] ignored malformed workflow snapshot');
          return;
        }
        const { sessionId, surface, projectRoot, ...processSnapshot } = snapshot;
        const message = 'message' in event ? event.message : undefined;
        this.push('workflow.event', {
          type: event.type,
          snapshot: processSnapshot,
          ...(message !== undefined ? { message: message.slice(0, 8192) } : {}),
          ...(sessionId !== undefined ? { sessionId } : {}),
          ...(surface !== undefined ? { surface } : {}),
          ...(projectRoot !== undefined ? { projectRoot } : {}),
        });
      },
      (error) => {
        if (current()) this.retryWorkflowObservation(runtime, error);
      },
    );
    if (!current()) {
      subscription.close();
      return;
    }
    this.workflowSubscription = subscription;
    await subscription.ready;
    if (!current()) {
      subscription.close();
      return;
    }
    if (reconcile) await this.synchronizeWorkflowObservation(runtime, generation);
  }

  private async synchronizeWorkflowObservation(
    runtime: KodaXDaemonRuntime,
    generation: number,
  ): Promise<void> {
    const current = () =>
      this.runtime === runtime &&
      this.state === 'ready' &&
      this.workflowWatchGeneration === generation;
    if (!current()) return;
    for (let pass = 0; pass < 3; pass++) {
      const before = this.workflowEventRevision;
      const runs = await this.listWorkflows();
      if (!current()) return;
      if (before !== this.workflowEventRevision) continue;
      this.push('workflow.observation', { status: 'ready', runs });
      this.workflowRetryAttempt = 0;
      return;
    }
    throw new Error('Workflow snapshot changed during reconciliation.');
  }

  private retryWorkflowObservation(runtime: KodaXDaemonRuntime, error: unknown): void {
    if (this.runtime !== runtime || this.state === 'closed' || this.workflowRetryTimer) return;
    this.workflowWatchGeneration++;
    this.workflowSubscription?.close();
    this.workflowSubscription = undefined;
    this.push('workflow.observation', { status: 'recovering' });
    console.warn('[runtime] workflow observation recovering:', sanitizeDiagnosticError(error));
    const delay = Math.min(30_000, 100 * 2 ** Math.min(this.workflowRetryAttempt++, 9));
    this.workflowRetryTimer = setTimeout(() => {
      this.workflowRetryTimer = undefined;
      if (this.runtime !== runtime || this.state !== 'ready') return;
      const generation = this.workflowWatchGeneration + 1;
      void this.openWorkflowObservation(runtime, true).catch((failure) => {
        if (this.workflowWatchGeneration === generation)
          this.retryWorkflowObservation(runtime, failure);
      });
    }, delay);
    this.workflowRetryTimer.unref?.();
  }

  async extensionHealth() {
    const runtime = await this.requireRuntime();
    const catalog = await runtime.catalog.extensions();
    if (this.runtime !== runtime || this.state !== 'ready')
      throw new Error('Extension catalog Host changed.');
    return projectExtensionHealth(catalog);
  }

  async listWorkflows(input?: { readonly sessionId?: string }): Promise<WorkflowRunT[]> {
    const runtime = await this.requireRuntime();
    const snapshots = await runtime.workflows.list({ limit: 500 });
    return (await Promise.all(snapshots.map((run) => runtime.workflows.get(run.runId))))
      .map(projectRuntimeWorkflow)
      .filter((item): item is WorkflowRunT => item !== undefined)
      .filter((item) => input?.sessionId === undefined || item.sessionId === input.sessionId)
      .slice(0, 500);
  }

  async getWorkflow(runId: string): Promise<WorkflowRunT | undefined> {
    const runtime = await this.requireRuntime();
    return projectRuntimeWorkflow(await runtime.workflows.get(runId));
  }

  async controlWorkflow(action: 'pause' | 'resume' | 'stop', runId: string): Promise<boolean> {
    const runtime = await this.requireRuntime();
    return runtime.workflows[action](runId);
  }

  async listLearnedCapabilities(query?: Parameters<KodaXDaemonRuntime['learning']['list']>[0]) {
    const runtime = await this.requireRuntime();
    return runtime.learning.list(query);
  }

  async getLearnedCapability(nameOrSlug: string) {
    const runtime = await this.requireRuntime();
    return runtime.learning.get(nameOrSlug);
  }

  async learningSnapshot() {
    const runtime = await this.requireRuntime();
    return runtime.learning.getSnapshot();
  }

  async learningContext(): Promise<{ readonly runtimeId: string }> {
    const runtime = await this.requireRuntime();
    const capabilities = this.spaceCapabilities(runtime);
    const learning = capabilities.find((item) => item.id === 'runtime.learning');
    const skillLoop = capabilities.find((item) => item.id === 'runtime.learning.skillLoop');
    if (
      learning?.available !== true ||
      learning.version < 1 ||
      skillLoop?.available !== true ||
      skillLoop.version < 1
    ) {
      throw new Error(
        'Learned Skill safety requires Runtime learningCenter:1 and skillLearningLoop:1.',
      );
    }
    return { runtimeId: runtime.identity.runtimeId };
  }

  async learningEvents(afterRevision?: number) {
    const runtime = await this.requireRuntime();
    return runtime.learning.events(afterRevision);
  }

  subscribeToLearning(options?: Parameters<KodaXDaemonRuntime['learning']['subscribe']>[0]) {
    if (!this.hasReadyRuntime() || this.runtime === null) {
      throw new Error('Runtime learning subscription requires a ready shared daemon.');
    }
    return this.runtime.learning.subscribe(options);
  }

  async acknowledgeLearnedCapability(capabilityId: string): Promise<void> {
    const runtime = await this.requireRuntime();
    await runtime.learning.acknowledge(capabilityId);
  }

  async controlLearnedCapability(
    action: 'review' | 'trust' | 'reject' | 'disable' | 'rollback',
    nameOrSlug: string,
  ): Promise<void> {
    if (!areLearningMutationsEnabled()) {
      throw new Error('Space learned Skill mutation controls are disabled by rollout policy.');
    }
    const runtime = await this.requireRuntime();
    await runtime.learning[action](nameOrSlug);
  }

  async reloadRuntimeConfig(): Promise<void> {
    const runtime = await this.requireRuntime();
    await runtime.config.reload();
    await this.refreshProfile(this.currentProfileCursor());
  }

  async readRuntimeConfig(): Promise<unknown> {
    return (await this.requireRuntime()).config.read();
  }

  async readEffectiveRuntimeConfig(): Promise<RuntimeEffectiveConfigSnapshot> {
    return (await this.requireRuntime()).config.readEffective();
  }

  async patchRuntimeConfig(patch: RuntimeConfigPatch): Promise<unknown> {
    return (await this.requireRuntime()).config.patch(patch);
  }

  async listRuntimeCustomProviders(): Promise<readonly SdkCustomProviderConfig[]> {
    const runtime = await this.requireRuntime();
    return runtime.catalog.customProviders();
  }

  async upsertRuntimeCustomProvider(
    config: SdkCustomProviderConfig,
  ): Promise<SdkCustomProviderConfig> {
    const runtime = await this.requireRuntime();
    return runtime.catalog.upsertCustomProvider(config);
  }

  async deleteRuntimeCustomProvider(name: string): Promise<boolean> {
    const runtime = await this.requireRuntime();
    return runtime.catalog.deleteCustomProvider(name);
  }

  async memoryForProject(projectRoot: string) {
    return (await this.requireRuntime()).memory.forProject(projectRoot);
  }

  async listRuntimeMcpConfig() {
    return (await this.requireRuntime()).mcp.listServers();
  }

  async listRuntimeMcpStatus() {
    return (await this.requireRuntime()).mcp.status();
  }

  async reloadRuntimeMcp() {
    const runtime = await this.requireRuntime();
    return runtime.mcp.reloadServers();
  }

  async listRuntimeMcpTools(server: string, forceRefresh?: boolean) {
    const runtime = await this.requireRuntime();
    const lists = await runtime.mcp.listTools({
      server,
      ...(forceRefresh ? { forceRefresh } : {}),
    });
    return lists.find((item) => item.serverId === server) ?? { serverId: server, tools: [] };
  }

  async listRuntimeSkills(projectRoot: string) {
    const runtime = await this.requireRuntime();
    await ensureSpaceBuiltinSkillsOnHost(runtime, this.profileRoot);
    return runtime.catalog.skills({ projectRoot });
  }

  async listRuntimeCommands(projectRoot?: string) {
    const runtime = await this.requireRuntime();
    const commands = await runtime.catalog.commands(projectRoot);
    if (!commands.some((command) => command.source === 'extension')) return commands;
    const extensions = await runtime.catalog.extensions();
    const tools = new Set(extensions.diagnostics?.tools.map((tool) => tool.name));
    return commands.filter(
      (command) =>
        command.source !== 'extension' || tools.has(`extension_command__${command.name}`),
    );
  }

  async resolveToolInvocation(prompt: string, projectRoot: string) {
    return resolveRuntimeToolInvocation(prompt, async (name) => {
      const runtime = await this.requireRuntime();
      const command = await runtime.catalog.resolveCommand({ name, projectRoot });
      if (command?.source === 'extension') {
        const extensions = await runtime.catalog.extensions();
        if (
          !extensions.diagnostics?.tools.some(
            (tool) => tool.name === `extension_command__${command.name}`,
          )
        ) {
          throw new Error(
            'This extension command has no managed execution tool. Configuration-only commands must run in the KodaX CLI owner.',
          );
        }
      }
      return command;
    });
  }

  async listRuntimeAgentRegistrations(input?: {
    readonly projectRoot?: string;
  }): Promise<ExternalAgentRegistrationSummaryT[]> {
    const runtime = await this.requireRuntime();
    const query = {
      actorId: 'space:renderer',
      ...(input?.projectRoot ? { projectId: input.projectRoot } : {}),
      readOnly: true,
    };
    const [registrations, dispatchable] = await Promise.all([
      runtime.admin.agentRegistrations.list(),
      runtime.agents.listDispatchable(query),
    ]);
    const listings = new Map(dispatchable.map((item) => [item.descriptor.agentId, item]));
    return registrations.map((registration) =>
      projectRuntimeRegistration(registration, listings.get(registration.agentId)),
    );
  }

  async listRuntimeDispatchableAgents(input: {
    readonly projectRoot?: string;
    readonly readOnly: boolean;
  }): Promise<DispatchableAgentListingT[]> {
    const runtime = await this.requireRuntime();
    const listings = await runtime.agents.listDispatchable({
      actorId: 'space:renderer',
      ...(input.projectRoot ? { projectId: input.projectRoot } : {}),
      readOnly: input.readOnly,
    });
    return listings.map(projectRuntimeDispatchable).slice(0, 256);
  }

  async preflightRuntimeAgent(input: {
    readonly agentId: string;
    readonly projectRoot?: string;
    readonly readOnly: boolean;
    readonly expectedConfigurationRevision?: string;
  }) {
    const runtime = await this.requireRuntime();
    const result = await runtime.agents.preflight({
      agentId: input.agentId,
      query: {
        actorId: 'space:renderer',
        ...(input.projectRoot ? { projectId: input.projectRoot } : {}),
        readOnly: input.readOnly,
      },
      ...(input.expectedConfigurationRevision
        ? { expectedConfigurationRevision: input.expectedConfigurationRevision }
        : {}),
    });
    return {
      ok: result.ok,
      ...(result.descriptor
        ? {
            descriptor: projectRuntimeDispatchable({
              descriptor: result.descriptor,
              dispatchability: result.dispatchability,
            }).descriptor,
          }
        : {}),
      dispatchability: projectRuntimeDispatchability(result.dispatchability),
      reasons: [...result.reasons].slice(0, 32),
    };
  }

  async listRuntimeActorTasks(sessionId: string, agentId?: string): Promise<ExternalAgentTaskT[]> {
    const runtime = await this.requireRuntime();
    await this.assertHostSession(runtime, sessionId);
    const tree = await runtime.agents.tree(sessionId);
    const details = await Promise.all(
      tree.actors
        .filter((actor) => actor.kind === 'external')
        .map((actor) => runtime.agents.detail(sessionId, actor.path)),
    );
    const tasks = details.flatMap((detail) =>
      detail.turns
        .filter((turn) => {
          const candidate = turn.metadata?.agentId;
          return agentId === undefined || candidate === agentId;
        })
        .map((turn) => projectRuntimeActorTask(sessionId, detail, turn)),
    );
    return tasks.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt)).slice(0, 256);
  }

  async startRuntimeActorTask(input: {
    readonly sessionId: string;
    readonly agentId: string;
    readonly objective: string;
    readonly projectRoot?: string;
    readonly readOnly: boolean;
    readonly expectedConfigurationRevision?: string;
  }): Promise<ExternalAgentTaskT> {
    const runtime = await this.requireRuntime();
    await this.assertHostSession(runtime, input.sessionId);
    const preflight = await runtime.agents.preflight({
      agentId: input.agentId,
      query: {
        actorId: 'space:renderer',
        ...(input.projectRoot ? { projectId: input.projectRoot } : {}),
        parentTaskId: input.sessionId,
        readOnly: input.readOnly,
      },
      ...(input.expectedConfigurationRevision
        ? { expectedConfigurationRevision: input.expectedConfigurationRevision }
        : {}),
    });
    if (!preflight.ok || !preflight.descriptor) {
      throw new Error(preflight.reasons.join('; ') || 'external agent is not dispatchable');
    }
    const taskName = `external-${input.agentId.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 48)}`;
    const started = await runtime.agents.spawn(input.sessionId, {
      taskName,
      objective: input.objective,
      kind: 'external',
      metadata: {
        agentId: input.agentId,
        configurationRevision: preflight.descriptor.configurationRevision,
        protocol: preflight.descriptor.protocol,
        readOnly: input.readOnly,
      },
    });
    this.spaceOwnedAgentTurns.add(
      `${input.sessionId}\u0000${started.actorPath}\u0000${started.turnId}`,
    );
    const detail = await runtime.agents.detail(input.sessionId, started.actorPath);
    const turn = detail.turns.find((item) => item.turnId === started.turnId);
    if (!turn) throw new Error('Coder daemon did not retain the accepted external Agent turn.');
    return projectRuntimeActorTask(input.sessionId, detail, turn);
  }

  async runtimeActorTaskEvents(
    sessionId: string,
    taskId: string,
    cursor: number,
  ): Promise<{ events: ExternalAgentTaskEventT[]; nextCursor: number }> {
    const { runtime, identity } = await this.runtimeActorTaskContext(sessionId, taskId);
    const events = await runtime.agents.events(sessionId, cursor);
    return {
      events: events
        .filter(
          (event) =>
            event.actorPath === identity.actorPath &&
            (event.turnId === undefined || event.turnId === identity.turnId),
        )
        .map(projectRuntimeActorEvent)
        .filter((event): event is ExternalAgentTaskEventT => event !== undefined)
        .slice(0, 512),
      nextCursor: events.reduce((next, event) => Math.max(next, event.sequence), cursor),
    };
  }

  private async runtimeActorTask(sessionId: string, taskId: string): Promise<ExternalAgentTaskT> {
    const { runtime, identity, detail, turn } = await this.runtimeActorTaskContext(
      sessionId,
      taskId,
    );
    const output = await runtime.agents.output(sessionId, identity.actorPath, identity.turnId);
    return projectRuntimeActorTask(sessionId, detail, turn, output);
  }

  private async runtimeActorTaskContext(sessionId: string, taskId: string) {
    const runtime = await this.requireRuntime();
    await this.assertHostSession(runtime, sessionId);
    const identity = decodeRuntimeActorTaskId(taskId);
    const detail = await runtime.agents.detail(sessionId, identity.actorPath);
    const turn = detail.turns.find((item) => item.turnId === identity.turnId);
    if (!turn || detail.actor.kind !== 'external') {
      throw new Error('external Agent turn does not belong to the selected session');
    }
    return { runtime, identity, detail, turn };
  }

  async sendRuntimeActorTaskInput(
    sessionId: string,
    taskId: string,
    content: string,
  ): Promise<ExternalAgentTaskT> {
    const { runtime, identity } = await this.runtimeActorTaskContext(sessionId, taskId);
    await runtime.agents.send(sessionId, identity.actorPath, content, 'internal');
    return this.runtimeActorTask(sessionId, taskId);
  }

  async cancelRuntimeActorTask(
    sessionId: string,
    taskId: string,
    reason?: string,
  ): Promise<ExternalAgentTaskT> {
    const { runtime, identity } = await this.runtimeActorTaskContext(sessionId, taskId);
    await runtime.agents.interrupt(sessionId, identity.actorPath, reason);
    return this.runtimeActorTask(sessionId, taskId);
  }

  async reconcileRuntimeActorTask(sessionId: string, taskId: string): Promise<ExternalAgentTaskT> {
    return this.runtimeActorTask(sessionId, taskId);
  }

  ownsRuntimeActorTask(taskId: string): boolean {
    return isRuntimeActorTaskId(taskId);
  }

  async respondUserInput(
    requestId: string,
    reply: {
      readonly cancelled?: true;
      readonly reason?: 'skipped' | 'non_interactive';
      readonly value?: unknown;
    },
  ): Promise<boolean> {
    const runtime = await this.requireRuntime();
    const request = (await runtime.userInputs.listPending()).find((item) => item.id === requestId);
    if (!request) return false;
    const resolution = await runtime.userInputs.respond(
      requestId,
      reply.cancelled ? { unanswered: true, reason: reply.reason ?? 'skipped' } : reply.value,
      { expectedRevision: request.revision, runId: request.runId },
    );
    return resolution.accepted;
  }

  async preflightDaemonStop(): Promise<RuntimeDaemonPreflight> {
    return (await this.inspectDaemonStop()).preflight;
  }

  async readIntegrationHealth(): Promise<RuntimeIntegrationHealth | undefined> {
    return this.readRuntimeIntegrationHealth(await this.requireRuntime());
  }

  /** Reads health without the daemon preflight when the Host supports it (KodaX Issue 430). */
  private async readRuntimeIntegrationHealth(
    runtime: KodaXDaemonRuntime,
  ): Promise<RuntimeIntegrationHealth | undefined> {
    if (supportsIntegrationHealthQuery(runtime)) return runtime.daemon.integrations();
    const management = await runtime.daemon.inspect();
    if (management.runtimeId !== runtime.identity.runtimeId) {
      throw new Error(
        'Coder daemon management runtimeId does not match the attached Runtime identity.',
      );
    }
    return management.integrations;
  }

  async inspectDaemonStop(): Promise<RuntimeDaemonManagementState> {
    const runtime = await this.requireRuntime();
    const state = await runtime.daemon.inspect();
    if (state.runtimeId !== runtime.identity.runtimeId) {
      throw new Error('Coder daemon management Runtime identity changed during inspection.');
    }
    if (
      state.owner.runtimeId !== state.runtimeId ||
      state.owner.kind !== 'daemon' ||
      !Number.isSafeInteger(state.owner.pid) ||
      state.owner.pid <= 0
    ) {
      throw new Error('Coder daemon management returned an invalid owner identity.');
    }
    return state;
  }

  async prepareInlineRollback(operationId?: string): Promise<RuntimeDaemonRollbackResult> {
    const management = await this.inspectDaemonStop();
    return this.prepareInlineRollbackFromManagement(management, operationId);
  }

  private async prepareInlineRollbackFromManagement(
    management: RuntimeDaemonManagementState,
    operationId?: string,
  ): Promise<RuntimeDaemonRollbackResult> {
    const runtime = await this.requireRuntime();
    if (!management.preflight.canStop) {
      const error = new Error(
        `Coder daemon cannot stop safely: ${management.preflight.blockers.join(', ') || 'unknown blocker'}.`,
      ) as Error & { code: 'conflict'; data: RuntimeDaemonPreflight };
      error.code = 'conflict';
      error.data = management.preflight;
      throw error;
    }
    this.rollbackInProgress = true;
    try {
      const settlement = await this.settlePublishedRuntimeExit({
        configHome: this.runtimeConfigHome(),
        runtime,
        requestId: operationId,
      });
      if (settlement.status === 'blocked') throw new Error(settlement.message);
      const owner = await this.ownerControl.getState(this.runtimeOwnerTarget());
      if (owner.ownerStatus !== 'unowned') throw new Error('Another client still owns the Host.');
      await this.completeInlineRollbackOwnerTransition(management.runtimeId);
    } catch (error) {
      this.rollbackInProgress = false;
      throw error;
    }
    const state = await this.ownerControl.getState(this.runtimeOwnerTarget());
    if (state.policy.mode !== 'inline')
      throw new Error('Inline owner transition was not confirmed.');
    const rollback: RuntimeDaemonRollbackResult = {
      accepted: true,
      runtimeId: management.runtimeId,
      revision: management.revision,
      ownerPolicy: { ...state.policy, mode: 'inline' },
    };
    return rollback;
  }

  /**
   * Stop the Space-selected Coder daemon while this process still owns a live
   * Runtime control plane. A ready daemon uses the revisioned stopForInline
   * transaction, not the inspect-then-CLI path. The temporary inline fence
   * closes the owner hand-off race and is held until the SDK verifies the exact
   * daemon's durable cleanup outcome and containment boundary. It is released
   * only after daemon policy is restored, leaving the profile both unowned and
   * ready for the next launch.
   */
  async stopDaemonForCompleteExit(_operationId?: string): Promise<boolean> {
    if (this.mode !== 'runtime') {
      // Embedded Coder has no detached daemon. Closing the inline owner is the
      // complete shutdown operation and preserves the persisted inline policy.
      try {
        await this.close();
      } catch (error) {
        throw createCoderOwnerRecoveryRestartError(
          [error],
          'Embedded Coder shutdown did not finish cleanly; restart required.',
        );
      }
      return false;
    }
    return this.stopDaemonWithRuntimeExitSettlement();
  }

  /** Cancel local startup waits before draining admitted requests; keep SDK exit verification. */
  pauseStartupForCompleteExit(): () => void {
    this.startupPausedForExit = true;
    if (this.reconnectTimer !== undefined) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.startupAbort?.abort(
      new DOMException('Runtime startup paused for complete exit.', 'AbortError'),
    );
    return () => {
      if (!this.startupPausedForExit) return;
      this.startupPausedForExit = false;
      if (this.mode === 'runtime' && !this.hasReadyRuntime()) this.scheduleReconnect(true);
    };
  }

  private async settlePublishedRuntimeExit(
    input: RuntimeExitSettlementInput,
  ): Promise<RuntimeExitSettlement> {
    const metadata = {
      name: 'kodax-space',
      title: 'KodaX Space',
      version: this.clientVersion,
    };
    const recovery = await this.identityStore.openExitRecovery?.(metadata);
    const identity =
      !input.runtime && recovery ? recovery : await this.identityStore.openInstance(metadata);
    let passive: KodaXDaemonRuntime | undefined;
    if (!input.runtime && !input.recoverOnly && !recovery) {
      try {
        passive = await this.runtimeFactory(this.createRuntimeConnectOptions(identity, false));
      } catch (error: unknown) {
        const owner = await this.ownerControl.getState(this.runtimeOwnerTarget());
        if (owner.ownerStatus !== 'unowned') throw error;
      }
    }
    try {
      const result = await settleRuntimeClientExit({
        ...input,
        runtime: input.runtime ?? passive,
        homeDir: this.runtimeHomeDir,
        clientInfo: identity,
        onAccepted: async (receipt) => {
          await this.identityStore.retireInstance?.(identity.instanceId, receipt);
        },
      });
      if (result.status !== 'blocked' && !input.runtime) {
        const confirmed = await this.identityStore.openExitRecovery?.(metadata);
        if (confirmed) await this.identityStore.clearExitRecovery?.(confirmed.instanceId);
      }
      return result;
    } finally {
      if (passive)
        void passive
          .close()
          .catch((error) =>
            console.warn('[runtime] exit attachment close failed:', sanitizeDiagnosticError(error)),
          );
    }
  }

  /**
   * Stop re-reading an exit the SDK cannot verify, so the next startup is not blocked again.
   * The SDK owner lock and sandbox admission still guard against a live competing Host.
   */
  abandonPendingRuntimeExit(): Promise<boolean> {
    return this.identityStore.abandonExitRecovery?.() ?? Promise.resolve(false);
  }

  /** Resume SDK-owned exit recovery before startup owner reconciliation. */
  resumePendingRuntimeExitSettlement(): Promise<RuntimeExitSettlement> {
    // A UI wait can expire while the SDK is still inspecting the old owner.
    // Explicit retries join that inspection instead of running cleanup concurrently.
    this.startupExitSettlement ??= this.readPendingRuntimeExitSettlement().finally(() => {
      this.startupExitSettlement = undefined;
    });
    return this.startupExitSettlement;
  }

  private async readPendingRuntimeExitSettlement(): Promise<RuntimeExitSettlement> {
    const settler = this.runtimeExitSettler ?? ((input) => this.settlePublishedRuntimeExit(input));
    try {
      const settlement = await settler({
        configHome: this.runtimeConfigHome(),
        recoverOnly: true,
      });
      return settlement;
    } catch (error: unknown) {
      this.startupTimingFactory('runtime-exit-recovery').mark(
        'inspection',
        'failed',
        runtimeStartupFailureData(error),
      );
      return {
        status: 'blocked',
        reason: 'cleanup_unverified',
        nextAction: 'manual-recovery',
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }

  private async stopDaemonWithRuntimeExitSettlement(): Promise<boolean> {
    if (this.startupPausedForExit) await this.initializePromise?.catch(() => undefined);
    if (this.state === 'initializing' || this.initializePromise !== null) {
      throw new Error('Wait for Coder initialization to settle before complete exit.');
    }
    const runtime = this.hasReadyRuntime() ? await this.requireRuntime() : undefined;
    const previousRollbackState = this.rollbackInProgress;
    this.rollbackInProgress = true;
    if (this.reconnectTimer !== undefined) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    let settlement: RuntimeExitSettlement;
    try {
      settlement = await this.requestClientExitSettlement(runtime);
    } catch (error: unknown) {
      if (isCoderOwnerRecoveryRestartRequired(error)) throw error;
      throw createCoderOwnerRecoveryRestartError(
        [error],
        'Coder Runtime exit settlement failed after its mutation boundary; recovery relaunch required.',
      );
    }
    if (settlement.status === 'blocked') {
      if (settlement.nextAction === 'keep-open') {
        this.clientExitSettlement = undefined;
        this.rollbackInProgress = previousRollbackState;
        if (this.state === 'uninitialized') this.scheduleReconnect();
        throw new Error(settlement.message);
      }
      throw createCoderOwnerRecoveryRestartError(
        [new Error(settlement.message)],
        `Coder Runtime exit settlement is blocked (${settlement.reason}).`,
      );
    }
    // The receipt already proves personal cleanup. Transport close can remain
    // pending during disconnect; it must not hold up a verified application exit.
    this.enterClosedState();
    if (runtime)
      void runtime
        .close()
        .catch((error) =>
          console.warn('[runtime] exit transport close failed:', sanitizeDiagnosticError(error)),
        );
    this.runtime = null;
    this.closingRuntime = null;
    await this.close();
    this.rollbackInProgress = previousRollbackState;
    return runtimeExitConfirmsHostStopped(settlement);
  }

  async prepareEmbeddedRestart(operationId?: string): Promise<void> {
    if (this.mode !== 'runtime') {
      throw new Error('Embedded restart preparation requires the daemon Coder host.');
    }
    if (this.hasReadyRuntime()) {
      await this.prepareInlineRollback(operationId);
      return;
    }
    if (this.state === 'initializing' || this.initializePromise !== null) {
      throw new Error('Wait for Coder initialization to settle before changing its runtime mode.');
    }

    const shouldResumeReconnect = this.reconnectTimer !== undefined;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    const previousState = this.state;
    this.rollbackInProgress = true;
    try {
      const stopped = await this.idleDaemonStop();
      if (!stopped.stopped && stopped.reason !== 'missing') {
        throw new Error(
          stopped.message ??
            `Coder daemon cannot stop safely (${stopped.reason ?? 'unknown reason'}).`,
        );
      }
      const ownerState = await this.ownerControl.getState({
        ...this.runtimeOwnerTarget(),
      });
      if (ownerState.ownerStatus !== 'unowned') {
        throw new Error(
          ownerState.ownerStatus === 'unreadable'
            ? 'Coder owner state is unreadable; refusing to enable embedded mode.'
            : 'Another Coder owner is still active; refusing to enable embedded mode.',
        );
      }
      this.inlineOwner = await this.ownerControl.acquireInline({
        ...this.runtimeOwnerTarget(),
        enableRollback: true,
      });
      this.enterClosedState();
      this.lastError = undefined;
    } catch (error) {
      let restoreError: unknown;
      try {
        // acquireInline() writes inline policy before acquiring the owner fence.
        // A failed acquisition therefore still requires an explicit daemon
        // policy compensation before Space can reopen admission.
        await this.restoreDaemonOwner();
      } catch (caught) {
        restoreError = caught;
      }
      if (restoreError === undefined) {
        this.state = previousState;
        this.lastError = sanitizeDiagnosticError(error);
        if (shouldResumeReconnect && previousState === 'uninitialized') this.scheduleReconnect();
        throw error;
      }
      this.state = 'failed';
      this.lastError =
        `${sanitizeDiagnosticError(error)}; daemon policy recovery failed: ` +
        sanitizeDiagnosticError(restoreError);
      throw createCoderOwnerRecoveryRestartError(
        [error, restoreError],
        'Space could not enter embedded mode or restore daemon owner policy.',
      );
    }
  }

  async prepareDaemonRestart(): Promise<RuntimeOwnerPolicyState> {
    if (this.mode !== 'legacy') {
      throw new Error('Daemon restart preparation requires the embedded Coder owner.');
    }
    if (this.state === 'initializing') {
      throw new Error('Wait for Coder initialization to settle before changing its runtime mode.');
    }
    const recoveringFailedUnownedOwner = this.state === 'failed' && this.inlineOwner === undefined;
    if (!this.hasLegacyOwner() && !recoveringFailedUnownedOwner) {
      throw new Error('Daemon restart preparation requires the embedded Coder owner.');
    }
    if (recoveringFailedUnownedOwner) {
      const ownerState = await this.ownerControl.getState({
        ...this.runtimeOwnerTarget(),
      });
      if (ownerState.ownerStatus !== 'unowned') {
        throw new Error(
          ownerState.ownerStatus === 'unreadable'
            ? 'Coder owner state is unreadable; refusing to enable daemon mode.'
            : 'Another Coder owner is still active; refusing to enable daemon mode.',
        );
      }
    }
    this.rollbackInProgress = true;
    try {
      this.releaseInlineOwner();
      const policy = await this.ownerControl.enableDaemon({
        ...this.runtimeOwnerTarget(),
      });
      this.enterClosedState();
      this.lastError = undefined;
      return policy;
    } catch (error) {
      this.lastError = sanitizeDiagnosticError(error);
      if (this.inlineOwner !== undefined) {
        this.state = 'legacy';
        this.rollbackInProgress = false;
        throw error;
      }
      try {
        this.inlineOwner = await this.ownerControl.acquireInline({
          ...this.runtimeOwnerTarget(),
          enableRollback: true,
        });
        this.state = 'legacy';
        this.rollbackInProgress = false;
      } catch (fenceError) {
        this.state = 'failed';
        this.lastError = `${this.lastError}; failed to reacquire inline owner fence: ${sanitizeDiagnosticError(fenceError)}`;
        throw createCoderOwnerRecoveryRestartError(
          [error, fenceError],
          'Space could not enable daemon mode or restore the embedded Coder owner.',
        );
      }
      throw error;
    }
  }

  async restoreDaemonOwner(): Promise<RuntimeOwnerPolicyState> {
    if (!this.rollbackInProgress) {
      throw new Error('Space does not have an inline rollback to restore.');
    }
    this.releaseInlineOwner();
    try {
      const policy = await this.ownerControl.enableDaemon({
        ...this.runtimeOwnerTarget(),
      });
      this.rollbackInProgress = false;
      this.enterClosedState();
      this.lastError = undefined;
      return policy;
    } catch (error) {
      this.lastError = sanitizeDiagnosticError(error);
      try {
        // Enabling daemon policy can fail transiently. Reacquire the inline fence
        // so the caller can retry without exposing an unowned inline profile.
        this.inlineOwner = await this.ownerControl.acquireInline({
          ...this.runtimeOwnerTarget(),
          enableRollback: true,
        });
        this.enterClosedState();
      } catch (fenceError) {
        this.state = 'failed';
        this.lastError = `${this.lastError}; failed to reacquire inline owner fence: ${sanitizeDiagnosticError(fenceError)}`;
        throw createCoderOwnerRecoveryRestartError(
          [error, fenceError],
          'Space could not restore daemon mode or retain the embedded Coder owner; restart required.',
        );
      }
      throw createCoderOwnerRecoveryRestartError(
        [error],
        `Space could not restore daemon mode (${sanitizeDiagnosticError(error)}); restart required.`,
      );
    }
  }

  private async completeInlineRollbackOwnerTransition(runtimeId: string): Promise<void> {
    try {
      await this.waitForDaemonOwnerRelease(runtimeId);
      await this.close();
      this.inlineOwner = await this.ownerControl.acquireInline({
        ...this.runtimeOwnerTarget(),
        enableRollback: true,
      });
    } catch (error) {
      // The daemon may already have committed the stop at this point. Do not
      // leave the profile stranded in inline policy just because Space failed
      // to finish closing its Runtime connection or acquire the replacement
      // owner fence.
      await this.close().catch(() => undefined);
      try {
        await this.restoreDaemonOwner();
      } catch (restoreError) {
        const errors = [error, restoreError];
        const message =
          'Coder daemon stopped, but Space could not complete or recover inline rollback.';
        if (isCoderOwnerRecoveryRestartRequired(restoreError)) {
          throw createCoderOwnerRecoveryRestartError(errors, message);
        }
        throw new AggregateError(errors, message);
      }
      throw error;
    }
  }

  private async waitForDaemonOwnerRelease(runtimeId: string): Promise<void> {
    const deadline = Date.now() + 30_000;
    while (true) {
      const state = await this.ownerControl.getState({
        ...this.runtimeOwnerTarget(),
      });
      if (state.ownerStatus === 'unowned') return;
      if (state.ownerStatus === 'unreadable') {
        throw new Error('Coder owner state became unreadable during inline rollback.');
      }
      if (state.owner?.runtimeId !== runtimeId) {
        throw new Error('A different Coder owner acquired the profile during inline rollback.');
      }
      if (Date.now() >= deadline) {
        throw new Error('Timed out waiting for the Coder daemon owner to release.');
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 25));
    }
  }

  async close(): Promise<void> {
    if (this.closePromise !== null) return this.closePromise;
    const runtime = this.closingRuntime ?? this.runtime;
    if (runtime !== null) this.closingRuntime = runtime;
    const initializing = this.initializePromise;
    this.unsubscribeCredentialInvalidation();
    if (this.runtime) this.productBindingLeases.delete(this.runtime.executionBindings);
    this.connectionSubscription?.close();
    this.connectionSubscription = undefined;
    this.workflowWatchGeneration++;
    if (this.workflowRetryTimer) clearTimeout(this.workflowRetryTimer);
    this.workflowRetryTimer = undefined;
    this.workflowSubscription?.close();
    this.workflowSubscription = undefined;
    this.stopIntegrationHealthPolling();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.runtime = null;
    this.hostToolLeaseId = undefined;
    this.hostToolLeaseIds.clear();
    this.spaceOwnedRunIds.clear();
    this.spaceOwnedAgentTurns.clear();
    this.activeRuns.clear();
    this.runProviders.clear();
    this.projectedCompactionEntries.clear();
    this.projectedCompactionEvents.clear();
    this.resolvedCompactionEvents.clear();
    this.compactionProjectionTasks.clear();
    this.activeCompactionsBySession.clear();
    this.localCompactionCallsBySession.clear();
    this.nextUserOrdinalByTurnId.clear();
    this.continuationCredentialLeases.clear();
    this.credentialLeases.clear();
    this.continuationPrompts.clear();
    this.profileCursors.clear();
    this.persistedIdentityTokens.clear();
    this.runtimeSessionIds.clear();
    this.verifiedOutOfPageSessionRuns.clear();
    this.rejectedOutOfPageSessionRuns.clear();
    this.outOfPageVerificationWarnings.clear();
    this.liveProjectionRevisions.clear();
    this.productViews.clear();
    this.unsentDrafts.clear();
    this.acceptedInputObservationDemands.clear();
    this.runtimeProfileSnapshotPromise = null;
    this.integrationHealth = undefined;
    this.integrationHealthFingerprint = '';
    this.stopAllActorObservations();
    this.actorSnapshotPromises.clear();
    for (const state of this.observations.values()) state.observation.close();
    this.observations.clear();
    this.observationPromises.clear();
    this.transcriptPromises.clear();
    this.conversationPromises.clear();
    this.transcriptGenerations.clear();
    this.desiredObservations.clear();
    this.runtimeReadyObservers.clear();
    this.enterClosedState();
    this.startupAbort?.abort(new Error('Runtime host closed during startup'));
    const closing = (async () => {
      const errors: unknown[] = [];
      try {
        if (runtime) {
          await runtime.close();
          if (this.closingRuntime === runtime) this.closingRuntime = null;
        } else await (initializing?.catch(() => undefined) ?? Promise.resolve());
      } catch (error) {
        errors.push(error);
      }
      try {
        await this.releaseInlineOwnerForClose();
      } catch (error) {
        errors.push(error);
      }
      if (errors.length === 1) throw errors[0];
      if (errors.length > 1) throw new AggregateError(errors, 'Runtime host close failed.');
    })();
    this.closePromise = closing;
    void closing.catch(() => {
      if (this.closePromise === closing) this.closePromise = null;
    });
    return closing;
  }

  private releaseInlineOwner(): void {
    const inlineOwner = this.inlineOwner;
    if (inlineOwner === undefined) return;
    inlineOwner.close();
    if (this.inlineOwner === inlineOwner) this.inlineOwner = undefined;
  }

  private async releaseInlineOwnerForClose(): Promise<void> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        this.releaseInlineOwner();
        return;
      } catch (error) {
        if (attempt === 4) throw error;
        await new Promise<void>((resolve) => setTimeout(resolve, 10));
      }
    }
  }

  private runtimeOwnerTarget(): { readonly homeDir?: string } {
    return {
      ...(this.runtimeHomeDir !== undefined ? { homeDir: this.runtimeHomeDir } : {}),
    };
  }

  private runtimeConfigHome(): string {
    return this.runtimeHomeDir === undefined
      ? this.profileRoot
      : path.join(this.runtimeHomeDir, '.kodax');
  }
}

export const runtimeHostAdapter = new RuntimeHostAdapter({
  projectionController: runtimeProjectionController,
  push: pushToRenderer,
});
