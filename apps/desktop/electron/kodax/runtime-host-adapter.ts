import { projectExtensionHealth } from './runtime/runtime-extension-health.js';
import type { SkillHandoff } from './skill-host.js';
import { confirmedSkillRun, SkillRejected, submitExactSkill } from './skill-admission.js';
import { repoIntelSessionFields } from './repo-intel-gate.js';
import { notAdmitted } from './send-admission.js';
import {
  captureProductInput,
  readPendingProductInput,
  type ProductInputIntent,
} from './runtime/product-input-intents.js';
import { readExecutionFactsPage } from './runtime/execution-facts-page.js';
import {
  activeHostRunId,
  activeViewRunId,
  ENDED_RUN_PHASES,
  hostRunResult,
  projectHostStopReceipt,
  type HostRun,
  type HostRunResult,
} from './runtime/host-run-control.js';
import {
  answeredInteraction,
  permissionResponse,
  questionResponse,
  type SpacePermissionDecision,
  type SpaceQuestionReply,
} from './runtime/host-interactions.js';
import {
  buildHostWorkflowStartParams,
  diffViewWorkflows,
  isTerminalWorkflowStatus,
  normalizeWorkflowPolicy,
  projectHostWorkflow,
  type HostWorkflowOwnership,
  type WorkflowPolicy,
} from './runtime/host-workflow.js';
import { HostLeaseBook } from './runtime/host-leases.js';
import {
  asCustomProvider,
  findHostCommand,
  isHostError,
  projectHostEffectiveConfig,
  projectHostIntegrationHealth,
  projectHostMcpServer,
  projectHostMcpTools,
  projectHostRepoIntelligence,
  projectHostRequestFact,
  projectHostSessionDiagnostics,
  projectHostStatistics,
  projectHostToolFact,
  type HostIntegrationHealth,
  type HostSession,
  type HostSessionDiagnostics,
} from './runtime/host-catalog.js';
import {
  providerCredentialEpoch,
  onProviderCredentialInvalidation,
} from '../providers/credential-invalidation.js';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { readLogTail } from '../diagnostics/log-collection.js';

import type {
  KodaXClientHostAuthorization,
  ClientStartupProgress,
  ClientWorkflowStartInput,
  ClientCommandResult,
  ClientSubmitInput,
  HostCallParams,
  HostCallResult,
  HostConnectionState,
  HostCredentialRequest,
  HostSessionObservation,
  KodaXHostClient,
  KodaXHostClientOptions,
} from '@kodax-ai/kodax/client';
import type { McpServerConfig, McpServerStatus } from '@kodax-ai/kodax/mcp';
import type { SkillSource } from '@kodax-ai/kodax/skills';
import type {
  ChannelInput,
  ChannelOutput,
  HistoryTurnTarget,
  SessionProductView,
  SessionProductItem,
} from '@kodax-space/space-ipc-schema';
import {
  readSessionWorkMode,
  setSessionToolMode,
  setSessionWorkMode,
} from './runtime/work-mode.js';
import { projectProductItems } from './runtime/product-view.js';
import { ensureSpaceBuiltinSkillsOnHost } from '../skill/space-builtins.js';
import type { HostBlobReader } from './runtime/host-image.js';
import {
  toProductActivity,
  toProductQueue,
  type HostHistoryPage,
  type HostView,
  type ProductQueueItem,
} from './runtime/host-transcript.js';
export type {
  HostExitRecord,
  RuntimeExitSettlement,
  RuntimeExitSettlementInput,
} from './runtime/runtime-client-exit.js';
import {
  settleRuntimeClientExit,
  runtimeExitConfirmsHostStopped,
  type RuntimeExitSettlement,
  type RuntimeExitSettlementInput,
} from './runtime/runtime-client-exit.js';
import { effortToReasoningMode } from './reasoning-effort.js';
import { resolveRuntimeToolInvocation, type RuntimeToolInvocation } from './runtime-command.js';
import { getKodaxDir } from './data-paths.js';
import { type SdkCustomProviderConfig } from './user-config.js';
import {
  invalidatePersistedSessionCache,
  isSessionNotFoundError,
  loadPersistedSessionFresh,
  persistedSessionFreshnessToken,
  preparePersistedSessionFreshnessTracking,
  SPACE_EPHEMERAL_SESSION_TAG,
} from './session-store.js';
import { RuntimeClientIdentityStore } from './runtime/runtime-client-identity.js';
import { RuntimeInputAuthorizationStore } from './runtime/runtime-input-authorization-store.js';
import {
  runtimeSessionIds,
  isPartnerRuntimeSessionIdentity,
  projectRuntimeProfile,
  type HostDocument,
} from './runtime/coder-daemon-projection.js';
import {
  liveViewChanges,
  projectLiveView,
  viewChildLive,
  type InputRecovery,
  type LiveBody,
  type LiveChange,
} from './runtime/host-live.js';
import {
  createPendingSdkRuntimeProjection,
  RuntimeProjectionUnavailableError,
  runtimeProjectionController,
  type RuntimeProjectionController,
} from './runtime/runtime-projection-controller.js';
import { pushToRenderer } from '../ipc/push.js';
import {
  canonProjectRoot,
  spaceCoderConnectionProjectionSchema,
  type AgentActorTreeSnapshotT,
  type WorkflowActivityPayload,
  type AgentChildLiveT,
  type WorkflowEventPayload,
  type WorkflowRunT,
  type DispatchableAgentListingT,
  type ExternalAgentRegistrationSummaryT,
  type ExternalAgentTaskEventT,
  type ExternalAgentTaskT,
  type SpaceRuntimeRunStopReceiptT,
  type SpaceCoderConnectionProjectionT,
  type SpaceRuntimeProfileProjectionT,
  type SpaceSessionLiveProjectionT,
  type WikiChangesRecordedT,
} from '@kodax-space/space-ipc-schema';
import {
  decodeRuntimeActorTaskId,
  isRuntimeActorTaskId,
  preflightHostAgent,
  projectHostDispatchableAgent,
  projectHostRegistration,
  projectHostRegistrationAsDispatchable,
  projectRuntimeActorTask,
  projectRuntimeActorTaskEvents,
} from './runtime/runtime-agent-projection.js';
import { RuntimeAgentTreeObserver } from './runtime/runtime-agent-tree-observer.js';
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
import type { RuntimeScopedCredentialRequest } from '../providers/runtime-credential-context.js';
import {
  wikiSessionSync,
  type PendingWikiRunSnapshot,
  type WikiSessionSettingsSnapshot,
  type WikiSessionSyncCoordinator,
} from '../wiki/session-sync.js';
import type { WikiMaintenanceHostClient } from '../wiki/maintenance-runner.js';
import type { PreparedWikiSessionMounts } from '../wiki/types.js';

export type RuntimeHostState = 'uninitialized' | 'initializing' | 'ready' | 'failed' | 'closed';
export type RuntimeCapabilityOwner = 'runtime' | 'space-bridge' | 'unavailable';
export type RuntimeCapabilitySupport = 'supported' | 'partial' | 'unavailable';

export interface RuntimeHostCapability {
  readonly id: string;
  readonly support: RuntimeCapabilitySupport;
  readonly owner: RuntimeCapabilityOwner;
  readonly reason?: string;
}

export interface RuntimeHostIdentity {
  readonly runtimeId: string;
  readonly mode: string;
  readonly profile: string;
  readonly startedAt: string;
  readonly version: string;
  readonly build?: { readonly origin: string; readonly fingerprint: string };
  readonly isolation?: string;
}

export interface RuntimeHostSnapshot {
  readonly state: RuntimeHostState;
  readonly identity?: RuntimeHostIdentity;
  readonly error?: string;
  readonly capabilities: readonly RuntimeHostCapability[];
}

export interface RuntimeSessionIdentity {
  readonly sessionId: string;
  readonly projectRoot: string;
  readonly surface: 'code' | 'partner';
  readonly ephemeral: boolean;
}

export interface SpaceCompactSessionInput {
  readonly sessionId: string;
  readonly customInstructions?: string;
  readonly provider?: string;
}

export interface SpaceSessionDiagnosticsInput {
  readonly sessionId: string;
  readonly runId?: string;
  readonly timeoutMs?: number;
}

export interface SpaceRuntimeRunHandle {
  readonly runId: string;
  readonly sessionId: string;
  readonly result: Promise<HostRunResult>;
}

export type SpaceRuntimeInput =
  | { readonly type: 'text'; readonly text: string }
  | {
      readonly type: 'image' | 'file' | 'video';
      readonly path: string;
      readonly mediaType?: string;
      readonly name?: string;
      readonly source?: 'user-inline' | 'clipboard' | 'drag-drop' | 'file-picker';
      readonly description?: string;
    };

export interface SpaceRuntimeRunOptions {
  readonly provider?: string;
  readonly model?: string;
  readonly agentMode?: 'sa' | 'ama' | 'amaw';
  readonly toolInvocation?: RuntimeToolInvocation;
  readonly context?: {
    readonly rawUserInput?: string;
    readonly [key: string]: unknown;
  };
  readonly [key: string]: unknown;
}

export interface SpaceRuntimeStartRunInput {
  readonly handoff?: SkillHandoff;
  readonly sessionId: string;
  readonly inputId?: string;
  readonly prompt?: string;
  readonly input?: SpaceRuntimeInput | readonly SpaceRuntimeInput[];
  readonly mode?: string;
  readonly permissionBroker?: string;
  readonly options?: SpaceRuntimeRunOptions;
}

export type HostStopPreflight = HostCallResult<'host.preflight', 'local'>;

export interface HostStopInspection {
  readonly runtimeId: string;
  readonly preflight: HostStopPreflight;
  readonly integrations?: HostIntegrationHealth;
}

interface HostObservationInvalidation {
  readonly code: 'observation_invalidated';
  readonly reason:
    | 'settings_changed'
    | 'event_overflow'
    | 'event_order'
    | 'delivery_failed'
    | 'runtime_changed'
    | 'transport_disconnected';
  readonly runtimeId: string;
  readonly message: string;
}

const PROFILE_DOMAINS: ReadonlySet<string> = new Set(['run', 'terminal', 'interaction', 'queue']);

function outOfPageLiveRunIdsBySession(
  document: Pick<HostDocument, 'sessions' | 'runs'>,
): ReadonlyMap<string, ReadonlySet<string>> {
  const recentSessionIds = new Set(document.sessions.map((session) => session.id));
  const runIdsBySession = new Map<string, Set<string>>();
  for (const run of document.runs) {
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
    runIds.add(run.id);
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

const RUNTIME_READ_TIMEOUT_MS = 15_000;
/** The longest single `run.wait` the Host holds, so asking again never spins. */
const RUN_WAIT_MS = 60_000;
const MAX_PROFILE_REFRESH_CONFLICT_RETRIES = 2;
const PROFILE_REFRESH_CONFLICT_RETRY_MS = 25;
const MAX_SESSION_IDENTITY_READ_ATTEMPTS = 3;
const SESSION_IDENTITY_RETRY_BASE_MS = 25;

function runtimeErrorCode(error: unknown): string | undefined {
  return error && typeof error === 'object' && 'code' in error
    ? String((error as { readonly code?: unknown }).code)
    : undefined;
}

/** A v2 history command found its turn moved; the caller reloads the transcript. */
export function historyTurnChangedReason(error: unknown): 'source_changed' | undefined {
  return isHostError(error, 'resync_required') ? 'source_changed' : undefined;
}

function isSessionIdentityReadConflict(error: unknown): boolean {
  const code = runtimeErrorCode(error);
  return (
    code === 'data_changed' || code === 'resync_required' || isHostError(error, 'resync_required')
  );
}

/** The local store says "Session not found" in its message; the v2 Host says `not_found`. */
function isSessionMissing(error: unknown): boolean {
  return isSessionNotFoundError(error) || isHostError(error, 'not_found');
}

let sdkClientModulePromise: Promise<typeof import('@kodax-ai/kodax/client')> | undefined;

async function createHostRequestId(): Promise<string> {
  sdkClientModulePromise ??= import('@kodax-ai/kodax/client');
  return (await sdkClientModulePromise).createRequestId();
}

function hostErrorRetryAfterMs(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('retryAfterMs' in error)) return undefined;
  const value = (error as { readonly retryAfterMs?: unknown }).retryAfterMs;
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function translateExternalAgentSpawnError(agentId: string, error: unknown): Error | undefined {
  if (isHostError(error, 'not_found', 'agent_not_found')) {
    return new Error(`External agent "${agentId}" is not registered on the Host.`, {
      cause: error,
    });
  }
  if (isHostError(error, 'conflict', 'revision_mismatch')) {
    return new Error(
      `External agent "${agentId}" configuration changed since the last refresh; refresh external agents and try again.`,
      { cause: error },
    );
  }
  if (isHostError(error, 'unavailable', 'agent_busy')) {
    const retryAfterMs = hostErrorRetryAfterMs(error);
    const suffix =
      retryAfterMs !== undefined
        ? `; retry after ${Math.max(1, Math.ceil(retryAfterMs / 1_000))}s`
        : '; try again later';
    return new Error(`External agent "${agentId}" is busy${suffix}.`, { cause: error });
  }
  if (
    isHostError(error, 'invalid_state', 'agent_unavailable') ||
    isHostError(error, 'unavailable', 'agent_unavailable')
  ) {
    const retryAfterMs = hostErrorRetryAfterMs(error);
    const suffix =
      retryAfterMs !== undefined
        ? `; retry after ${Math.max(1, Math.ceil(retryAfterMs / 1_000))}s`
        : '';
    return new Error(`External agent "${agentId}" is currently unavailable${suffix}.`, {
      cause: error,
    });
  }
  if (isHostError(error, 'invalid_params', 'agent_params')) {
    return new Error(`Invalid dispatch parameters for external agent "${agentId}".`, {
      cause: error,
    });
  }
  return undefined;
}

type SessionWorkMode = ChannelInput<'session.setWorkMode'>['workMode'];
type SessionToolMode = ChannelInput<'session.setToolMode'>['toolMode'];

interface UnsentDraft {
  readonly runtimeId: string;
  readonly request: HostCallParams<'session.create'>;
  readonly workMode?: SessionWorkMode;
  readonly toolMode?: SessionToolMode;
}

function isRuntimeSnapshotConflict(error: unknown): boolean {
  return runtimeErrorCode(error) === 'conflict';
}

const STEER_CONFLICT_PATTERNS: ReadonlyArray<
  readonly [RegExp, 'stale_run' | 'interrupt_window_closed' | 'unsupported_capability']
> = [
  [/Steer or redirect target (?:is no longer the active Run|does not belong)/i, 'stale_run'],
  [/Steer was not accepted \(stale_run\)/i, 'stale_run'],
  [/Steer window is closed/i, 'interrupt_window_closed'],
  [/Steer was not accepted \(interrupt_window_closed\)/i, 'interrupt_window_closed'],
  [/Run is paused;|Run is waiting for a human handoff response;/i, 'interrupt_window_closed'],
  [/Steer is not supported|Steer cannot (?:replace|enter)/i, 'unsupported_capability'],
  [/Steer was not accepted \(unsupported_capability\)/i, 'unsupported_capability'],
];

function classifySteerConflictRejection(
  error: unknown,
): 'stale_run' | 'interrupt_window_closed' | 'unsupported_capability' | undefined {
  if (!isHostError(error, 'conflict') && !isRuntimeSnapshotConflict(error)) return undefined;
  const message = error instanceof Error ? error.message : String(error);
  return STEER_CONFLICT_PATTERNS.find(([pattern]) => pattern.test(message))?.[1];
}

function isDefinitePreAdmissionInputConflict(error: unknown): boolean {
  const code = runtimeErrorCode(error);
  if (code === 'session_archived') return true;
  if (!isHostError(error, 'conflict') && !isRuntimeSnapshotConflict(error)) return false;
  const message = error instanceof Error ? error.message : String(error);
  return /Queued follow-up limit reached|Only one Skill may be invoked by one input/i.test(message);
}

async function waitForProfileRefreshRetry(attempt: number): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, PROFILE_REFRESH_CONFLICT_RETRY_MS * attempt);
  });
}

export interface SpaceHostClientConnectOptions {
  readonly autoStart: boolean;
  readonly homeDir?: string;
  readonly client: {
    readonly name: string;
    readonly version: string;
    readonly instanceId: string;
    readonly instanceSecret: string;
  };
  readonly exitWhenIdle?: boolean;
  readonly onStartupProgress?: (progress: ClientStartupProgress) => void | Promise<void>;
  readonly onError?: (error: unknown) => void;
  readonly recoveryLeases?: KodaXHostClientOptions['recoveryLeases'];
  readonly signal?: AbortSignal;
}

export type HostClientFactory = (
  options: SpaceHostClientConnectOptions,
) => Promise<KodaXHostClient<'local'>>;

export interface SpaceRuntimeSubmitInput {
  readonly sessionId: string;
  readonly afterRunId: string;
  readonly delivery: 'interrupt' | 'after_turn';
  readonly input: SpaceRuntimeInput | readonly SpaceRuntimeInput[];
  readonly inputId?: string;
  readonly credential?: unknown;
  readonly hostTools?: unknown;
}

export type SpaceRuntimeSubmitInputResult =
  | {
      readonly accepted: true;
      readonly delivery: SpaceRuntimeSubmitInput['delivery'];
      readonly sessionId: string;
      readonly afterRunId: string;
      readonly inputId: string;
      readonly runId?: string;
    }
  | {
      readonly accepted: false;
      readonly delivery: SpaceRuntimeSubmitInput['delivery'];
      readonly sessionId: string;
      readonly afterRunId: string;
      readonly reason: 'stale_run' | 'unsupported_capability' | 'interrupt_window_closed';
    };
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
  (channel: 'wiki.changes.recorded', payload: WikiChangesRecordedT): void;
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

/** One Host serves each KODAX_HOME; the data root alone names it (ADR-075). */
interface RuntimeOwnerStateLike {
  readonly ownerStatus: string;
  readonly owner: {
    readonly kind?: string;
    readonly pid?: number;
    readonly createdAt: string;
    readonly runtimeId?: string;
  } | null;
  readonly policy: {
    readonly mode: string;
    readonly revision: number;
  };
}

interface RuntimeOwnerControl {
  getState(input: { readonly homeDir?: string }): Promise<RuntimeOwnerStateLike>;
  enableDaemon(input: {
    readonly homeDir?: string;
  }): Promise<{ readonly mode: string; readonly revision: number }>;
}

/** The Host builds a v2 key request from the v1 one, so only the names of the call differ. */
function scopedCredentialRequest({
  callId,
  kind: _kind,
  _meta,
  ...request
}: HostCredentialRequest): RuntimeScopedCredentialRequest {
  return { ...request, requestId: callId } as RuntimeScopedCredentialRequest;
}

/** Space names its own v2 credential leases; the v1 SDK named the v1 ones. */
const HOST_CREDENTIAL_LEASE = 'space-credential-';

/** The v2 leases an input went with, recorded with the input so a restart finds them. */
type HostInputLeases = {
  readonly credential: {
    readonly leaseId: string;
    readonly mode: 'scoped';
    readonly providers: readonly string[];
  };
  readonly hostTools: { readonly leaseId: string };
};

function hostInputLeasesOf(
  authorization: NonNullable<Awaited<ReturnType<KodaXClientHostAuthorization>>>,
): HostInputLeases | undefined {
  const { credential, hostTools } = authorization;
  return credential?.leaseId.startsWith(HOST_CREDENTIAL_LEASE) && hostTools
    ? { credential, hostTools }
    : undefined;
}

/** A change to a Session's v2 settings. It has no `agentMode`, `reasoningMode`, `thinking` or `executionCwd`. */
export type HostSettingsPatch = HostCallParams<'session.settings.update'>['patch'];

export type SessionGoalCommand =
  | { readonly action: 'read' | 'pause' | 'clear' }
  | { readonly action: 'resume'; readonly tokenBudget?: number }
  | { readonly action: 'create'; readonly objective: string; readonly tokenBudget?: number }
  | {
      readonly action: 'update';
      readonly objective?: string;
      readonly tokenBudget?: number | null;
    };

/** The part of a patch that changes the settings: `null` clears one, and an absent one is clear. */
function changedSettings(
  current: Readonly<Record<string, unknown>>,
  patch: HostSettingsPatch,
): HostSettingsPatch | undefined {
  const changed = Object.entries(patch).filter(([key, value]) =>
    value === null ? current[key] !== undefined : !isDeepStrictEqual(current[key], value),
  );
  return changed.length ? (Object.fromEntries(changed) as HostSettingsPatch) : undefined;
}

function extractSettingsSnapshot(result: unknown): WikiSessionSettingsSnapshot | undefined {
  if (!result || typeof result !== 'object') return undefined;
  const record = result as {
    readonly settings?: WikiSessionSettingsSnapshot['settings'];
    readonly revision?: unknown;
  };
  if (!record.settings || typeof record.settings !== 'object') return undefined;
  if (typeof record.revision !== 'string' || !record.revision) return undefined;
  return { settings: record.settings, revision: record.revision };
}

function runLeases(leases: HostInputLeases) {
  return { credential: leases.credential.leaseId, hostTools: leases.hostTools.leaseId };
}

function leaseDigest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

/** v2 local attachments name only what the Host reads; other artifact fields are Space's own. */
function localAttachments(artifacts: ClientSubmitInput['inputArtifacts']) {
  return (artifacts ?? []).map((artifact) => {
    const {
      kind,
      path: file,
      mediaType,
      name,
      source,
      description,
    } = artifact as {
      kind: 'file' | 'image' | 'video';
      path: string;
      mediaType?: string;
      name?: string;
      source?: 'user-inline' | 'clipboard' | 'drag-drop' | 'file-picker';
      description?: string;
    };
    return {
      kind,
      path: file,
      ...(mediaType === undefined ? {} : { mediaType }),
      ...(name === undefined ? {} : { name }),
      ...(source === undefined ? {} : { source }),
      ...(description === undefined ? {} : { description }),
    };
  });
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
  readonly client: KodaXHostClient<'local'>;
  readonly observer: RuntimeAgentTreeObserver;
  readonly ready: Promise<void>;
}

export type RuntimeExitSettler = (
  input: RuntimeExitSettlementInput,
) => Promise<RuntimeExitSettlement>;

/** The view last committed to the live projection, what was made of it, and its revision. */
interface CommittedFrame {
  readonly view: HostView;
  readonly live: LiveBody;
  readonly epoch: string;
  readonly revision: number;
}

interface RuntimeSessionObservationState {
  productQueue?: readonly ProductQueueItem[];
  inputRecovery?: Map<string, InputRecovery>;
  /** The SDK v2 Session observation; absent until the Host answers the subscribe. */
  observation?: HostSessionObservation;
  /** Set once the observation is closed; a view still in flight is then dropped. */
  closed: boolean;
  /** The newest SDK v2 view and its epoch, re-projected after a promotion check. */
  productView?: { readonly view: HostView; readonly epoch: string };
  /** Every view is committed in order, one at a time. */
  productViewQueue: Promise<void>;
  readonly sessionId: string;
  readonly client: KodaXHostClient<'local'>;
  activeRunId: string | undefined;
  frame?: CommittedFrame;
  /** `run.get` answers for the working and the last Run, and the view entry each was read for. */
  readonly runFacts: Map<string, HostRun>;
  readonly runFactKeys: Map<string, string>;
  settingsRevision: number;
  /** The settings in effect as the v2 view last showed them; a change there is copied to Space. */
  viewSettings?: HostView['settings'];
  /** The v2 settings revision last copied into Space's Session, and the copy in flight. */
  syncedSettingsRevision?: string;
  settingsSync: Promise<void>;
  /** Last observed `view.workflows` summary keys for this Session. */
  workflowKeys: Map<string, string>;
  /** False until the first view frame of this observation has seeded `workflowKeys`. */
  workflowsInitialized: boolean;
  /** Serializes `workflow.get` projections pushed from `view.workflows` changes. */
  workflowSyncQueue: Promise<void>;
}

export interface RuntimeHostAdapterOptions {
  /** Direct KodaX data/config root (normally KODAX_HOME), including sessions. */
  readonly profileRoot?: string;
  /** Optional CLI-style base directory that owns `.kodax`; omit to follow KODAX_HOME. */
  readonly runtimeHomeDir?: string;
  readonly identityStore?: RuntimeIdentityStoreLike;
  readonly inputAuthorizationStore?: RuntimeInputAuthorizationStore;
  readonly projectionController?: RuntimeProjectionController;
  readonly push?: RuntimeProjectionPush;
  readonly credentialResolver?: RuntimeProviderCredentialResolver;
  readonly credentialProvidersResolver?: () => Promise<readonly string[]>;
  readonly ownerControl?: RuntimeOwnerControl;
  /** Test seam for the SDK-owned full exit settlement and recovery flow. */
  readonly runtimeExitSettler?: RuntimeExitSettler | null;
  /**
   * Fallback cadence for integration-health projection via `host.get`.
   * Test/custom host clients default to disabled unless they opt in explicitly.
   */
  readonly integrationHealthPollMs?: number;
  /** Test seam for the opt-in Runtime startup timing recorder. */
  readonly startupTimingFactory?: RuntimeStartupTimingFactory;
  /** Test seam for opening the v2 Host client without spawning a real Host. */
  readonly hostClientFactory?: HostClientFactory;
  /** Test seam for injecting a custom wiki session sync coordinator. */
  readonly wikiSessionSync?: WikiSessionSyncCoordinator;
}

type RuntimeProviderCredentialResolver = (
  provider: string,
  connectionFingerprint?: string,
  context?: RuntimeScopedCredentialRequest,
) => Promise<string | undefined>;

const DARWIN_RUNTIME_DAEMON_TMPDIR = '/tmp';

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
  env.TMPDIR = DARWIN_RUNTIME_DAEMON_TMPDIR;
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

const REQUIRED_HOST_METHODS = [
  'host.get',
  'host.preflight',
  'client.exit.request',
  'client.exit.get',
  'session.create',
  'session.get',
  'session.settings.get',
  'session.settings.update',
  'session.cancel',
  'input.submit',
  'run.get',
  'run.wait',
  'interaction.respond',
  'lease.register',
] as const;

function assertHostRequiredMethods(client: KodaXHostClient<'local'>): void {
  const methods = client.handshake?.methods;
  if (!Array.isArray(methods) || methods.length === 0) return;
  const granted = new Set(methods);
  const missing = REQUIRED_HOST_METHODS.filter((method) => !granted.has(method));
  if (missing.length > 0) {
    throw new Error(
      `KodaX Host is missing required v2 methods: ${missing.join(', ')}. ` +
        'Install a compatible KodaX package and restart the Host.',
    );
  }
}

async function closeHostClientInstance(client: KodaXHostClient<'local'>): Promise<void> {
  const result: unknown = client.close();
  if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
    await (result as PromiseLike<unknown>);
  }
  await client.closed;
}

const NON_RETRYABLE_NATIVE_ARTIFACT_CODES: ReadonlySet<string> = new Set([
  'native_artifact_missing',
  'native_artifact_removed_after_provision',
  'native_artifact_provision_access_denied',
  'native_artifact_cache_path_unsupported',
]);

function isNonRetryableNativeArtifactFailure(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { readonly code?: unknown; readonly reason?: unknown };
  if (
    typeof candidate.code === 'string' &&
    NON_RETRYABLE_NATIVE_ARTIFACT_CODES.has(candidate.code)
  ) {
    return true;
  }
  if (
    typeof candidate.reason === 'string' &&
    NON_RETRYABLE_NATIVE_ARTIFACT_CODES.has(candidate.reason)
  ) {
    return true;
  }
  const message = error instanceof Error ? error.message : '';
  for (const code of NON_RETRYABLE_NATIVE_ARTIFACT_CODES) {
    if (message.includes(`[${code}]`)) return true;
  }
  return false;
}

function sanitizeDiagnosticError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message
    .replace(
      /([A-Za-z]:[\\/][^\s:;'"<>|()[\],]*(?: [^\s\\/:;'"<>|()[\],]+[\\/][^\s:;'"<>|()[\],]*)*|\\\\[^\s]+|\/[A-Za-z][^\s]+)/g,
      '<path>',
    )
    .slice(0, MAX_DIAGNOSTIC_ERROR);
}

function runtimeInitializationDiagnostic(error: unknown): string {
  const diagnostic = sanitizeDiagnosticError(error);
  if (isHostError(error, 'unavailable', 'host_busy')) {
    return `Host upgrade is waiting for active work to finish. Space will retry automatically when the Host is idle. ${diagnostic}`.slice(
      0,
      MAX_DIAGNOSTIC_ERROR,
    );
  }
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

function isRetryableHostProtocolFailure(error: unknown): boolean {
  if (
    !isHostError(error, 'unavailable') &&
    !isHostError(error, 'overloaded') &&
    !isHostError(error, 'timeout')
  ) {
    return false;
  }
  return (error as { readonly retryable?: unknown }).retryable === true;
}

function isRetryableDaemonStartupFailure(error: unknown): boolean {
  if (isRetryableHostProtocolFailure(error)) return true;
  if (!error || typeof error !== 'object' || !('code' in error)) return false;
  if (isNonRetryableNativeArtifactFailure(error)) return false;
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
    error !== null && typeof error === 'object' && 'kodaxCode' in error
      ? (error as { readonly kodaxCode?: unknown }).kodaxCode
      : error !== null && typeof error === 'object' && 'code' in error
        ? (error as { readonly code?: unknown }).code
        : undefined;
  const reason =
    error !== null && typeof error === 'object' && 'reason' in error
      ? (error as { readonly reason?: unknown }).reason
      : undefined;
  return {
    failure: error,
    errorType: error instanceof Error ? error.name : typeof error,
    ...(typeof code === 'string' || typeof code === 'number' ? { errorCode: code } : {}),
    ...(typeof reason === 'string' ? { errorReason: reason } : {}),
  };
}

function runtimeIdentityTimingData(
  identity: RuntimeHostIdentity,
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

async function createPublishedHostClient(
  options: SpaceHostClientConnectOptions,
): Promise<KodaXHostClient<'local'>> {
  const sdk = await import('@kodax-ai/kodax/client');
  if (!options.autoStart) {
    const owner = await publishedRuntimeOwnerControl.getState({
      ...(options.homeDir !== undefined ? { homeDir: options.homeDir } : {}),
    });
    if (owner.ownerStatus === 'unowned') {
      throw new sdk.HostProtocolError('unavailable', 'No KodaX Host is currently running.', {
        reason: 'connect_failed',
        retryable: true,
      });
    }
  }
  const signal = options.signal;
  signal?.throwIfAborted();
  const opening = withDarwinRuntimeDaemonTmpdir(process.platform, () =>
    sdk.ensureKodaXHostClient({
      client: options.client,
      ...(options.homeDir !== undefined ? { homeDir: options.homeDir } : {}),
      ...(options.exitWhenIdle !== undefined ? { exitWhenIdle: options.exitWhenIdle } : {}),
      ...(options.onStartupProgress !== undefined
        ? { onStartupProgress: options.onStartupProgress }
        : {}),
      ...(options.onError !== undefined ? { onError: options.onError } : {}),
      ...(options.recoveryLeases !== undefined ? { recoveryLeases: options.recoveryLeases } : {}),
    }),
  );
  if (!signal) return opening;
  let onAbort: (() => void) | undefined;
  try {
    const client = await Promise.race([
      opening,
      new Promise<never>((_resolve, reject) => {
        onAbort = () =>
          reject(signal.reason ?? new DOMException('Host startup aborted.', 'AbortError'));
        if (signal.aborted) onAbort();
        else signal.addEventListener('abort', onAbort, { once: true });
      }),
    ]);
    if (signal.aborted) {
      client.close();
      throw signal.reason ?? new DOMException('Host startup aborted.', 'AbortError');
    }
    return client;
  } catch (error) {
    if (signal.aborted) {
      void opening.then(
        (lateClient) => lateClient.close(),
        () => undefined,
      );
    }
    throw error;
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
}

const publishedRuntimeOwnerControl: RuntimeOwnerControl = {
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

function capabilitiesFor(state: RuntimeHostState): RuntimeHostCapability[] {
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
  session: { readonly id: string; readonly workspaceRoot?: string; readonly gitRoot?: string },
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

function isReconnectableInitializationFailure(error: unknown): boolean {
  return error instanceof RuntimeInitializationAuthorityLostError || isReconnectableFailure(error);
}

function isDaemonEnsureRecoveryFailure(error: unknown): boolean {
  return isRetryableDaemonStartupFailure(error) || isTransientDaemonConnectFailure(error);
}

function isRunRecoveryInitializationFailure(error: unknown): boolean {
  return isReconnectableInitializationFailure(error) || isDaemonEnsureRecoveryFailure(error);
}

export class RuntimeHostAdapter {
  private productRuntimeId: string | undefined;
  private productClientInstanceId: string | undefined;
  private readonly inputAuthorizationStore: RuntimeInputAuthorizationStore;
  private readonly profileRoot: string;
  private readonly runtimeHomeDir: string | undefined;
  private readonly hostClientFactory: HostClientFactory;
  private readonly identityStore: RuntimeIdentityStoreLike;
  private readonly projectionController: RuntimeProjectionController;
  private readonly push: RuntimeProjectionPush;
  private readonly credentialResolver: RuntimeProviderCredentialResolver;
  private readonly unsubscribeCredentialInvalidation: () => void;
  private readonly credentialProvidersResolver: () => Promise<readonly string[]>;
  private readonly ownerControl: RuntimeOwnerControl;
  private readonly runtimeExitSettler: RuntimeExitSettler | undefined;
  private readonly integrationHealthPollMs: number;
  private readonly startupTimingFactory: RuntimeStartupTimingFactory;
  private state: RuntimeHostState = 'uninitialized';
  private client: KodaXHostClient<'local'> | null = null;
  private closingClient: KodaXHostClient<'local'> | null = null;
  private hostIdentity: RuntimeHostIdentity | undefined;
  private hostDocument: HostDocument | undefined;
  /** True once observeHost delivered an authoritative HostDocument push on this connection. */
  private hostDocumentAuthoritative = false;
  private hostObservation: HostSessionObservation | undefined;
  private profileReadingSessionList = false;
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
  private foregroundObservationSessionId: string | undefined;
  private foregroundObservationRequest = 0;
  private readonly queueRebindAttempts = new WeakMap<RuntimeSessionObservationState, Set<string>>();
  private readonly queueRebindTasks = new Map<
    string,
    {
      readonly client: KodaXHostClient<'local'>;
      readonly state: RuntimeSessionObservationState;
      dirty: boolean;
      task: Promise<void>;
    }
  >();
  private readonly observationPromises = new Map<string, Promise<void>>();
  private readonly persistedIdentityTokens = new Map<string, string>();
  private readonly sessionSurfaces = new Map<string, RuntimeSessionIdentity['surface']>();
  private readonly sessionProjectRoots = new Map<string, string>();
  private readonly wikiSync: WikiSessionSyncCoordinator;
  private readonly trackedWikiRunWaits = new Set<string>();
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
  /**
   * Drafts with no saved input yet: the Host they live on, and the request that made them, which
   * makes the same Session again on a Host that restarted before the first input.
   */
  private readonly unsentDrafts = new Map<string, UnsentDraft>();
  /**
   * The Host admitted these drafts' first input. The admission reply can arrive before the
   * observation shows the saved input, and history must not stay suppressed in between.
   */
  private readonly submittedDrafts = new Set<string>();
  private readonly desiredObservations = new Set<string>();
  /** Keep the live observer through authorization and the owner's admission ACK. */
  private readonly pendingRunAdmissionsBySession = new Map<string, number>();
  private readonly acceptedInputObservationDemands = new Map<string, Map<string, string>>();
  /** Space-issued compact() calls whose command promise has not settled on this connection. */
  private readonly localCompactionCallsBySession = new Map<string, number>();
  private readonly actorObservations = new Map<string, RuntimeActorObservationState>();
  /** Cold observation opens enter one Host at a time; a burst must not stall it. */
  private readonly observationOpenQueues = new WeakMap<KodaXHostClient<'local'>, Promise<void>>();
  private readonly actorSnapshots = new Map<string, AgentActorTreeSnapshotT>();
  private readonly actorSnapshotPromises = new Map<
    string,
    {
      readonly client: KodaXHostClient<'local'>;
      readonly token: symbol;
      readonly promise: Promise<AgentActorTreeSnapshotT>;
    }
  >();
  private readonly settingsUpdateLocks = new Map<string, Promise<void>>();
  private profileRevision = 0;
  private readonly profileCursors = new Map<string, number>();
  private readonly profileRefreshQueues = new WeakMap<KodaXHostClient<'local'>, Promise<void>>();
  private readonly scheduledProfileRefreshes = new WeakMap<
    KodaXHostClient<'local'>,
    { cursor: number; version: number; requiresSessionList: boolean }
  >();
  private stopConnectionListener: (() => void) | undefined;
  private hostDraining = false;
  /** Maps v2 workflow runId -> owning sessionId (learned from start, view.workflows, and list). */
  private readonly workflowSessionIds = new Map<string, string>();
  /** Cached Session ownership metadata for v2 workflow projections. */
  private readonly workflowSessionOwnership = new Map<string, HostWorkflowOwnership>();
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  /** Aborted when the adapter closes: a Run wait still pending then rejects. */
  private runWaits = new AbortController();
  /** Settles when Space stops pausing for exit and may open its v2 link again. */
  private exitPauseEnded: Promise<void> = Promise.resolve();
  private integrationHealthPollTimer: ReturnType<typeof setTimeout> | undefined;
  private integrationHealthPollClient: KodaXHostClient<'local'> | undefined;
  private integrationHealth: HostIntegrationHealth | undefined;
  private integrationHealthFingerprint = '';
  private integrationHealthPollWarningShown = false;
  private profileRefreshFailureWarningShown = false;
  private reconnectAttempt = 0;
  private consecutiveStartupFailures = 0;
  /** Fast retries used up: UI shows the failure and Retry; only the slow timer keeps trying. */
  private startupRetryExhausted = false;
  private slowRetryBaseMs = 30_000;
  /**
   * True while complete-exit settlement owns the Host. Runtime initialization,
   * reconnect, and health polling must never create fresh daemon activity in
   * this window.
   */
  private rollbackInProgress = false;
  private clientVersion = '0.0.0-dev';
  private readonly hostLeaseBooks = new WeakMap<KodaXHostClient<'local'>, HostLeaseBook>();
  /** v2 credential lease request ids and the providers they lend, to fence a changed key. */
  private readonly hostCredentialLeases = new Map<string, readonly string[]>();

  constructor(options: RuntimeHostAdapterOptions = {}) {
    this.profileRoot = path.resolve(options.profileRoot ?? getKodaxDir());
    this.runtimeHomeDir =
      options.runtimeHomeDir === undefined ? undefined : path.resolve(options.runtimeHomeDir);
    this.hostClientFactory = options.hostClientFactory ?? createPublishedHostClient;
    this.wikiSync = options.wikiSessionSync ?? wikiSessionSync;
    this.identityStore =
      options.identityStore ??
      new RuntimeClientIdentityStore(
        path.join(this.profileRoot, 'space', 'host-client-identity.json'),
      );
    this.inputAuthorizationStore =
      options.inputAuthorizationStore ??
      new RuntimeInputAuthorizationStore(
        options.hostClientFactory
          ? undefined
          : path.join(this.profileRoot, 'space', 'input-authorizations'),
      );
    this.projectionController = options.projectionController ?? createPendingSdkRuntimeProjection();
    this.push = options.push ?? (() => undefined);
    this.ownerControl = options.ownerControl ?? publishedRuntimeOwnerControl;
    this.runtimeExitSettler =
      options.runtimeExitSettler === undefined
        ? (input) => this.settlePublishedRuntimeExit(input)
        : (options.runtimeExitSettler ?? undefined);
    this.integrationHealthPollMs =
      options.integrationHealthPollMs ?? (options.hostClientFactory === undefined ? 2_000 : 0);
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
    timing.mark('reconcile', 'start');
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

  hasReadyRuntime(): boolean {
    return this.state === 'ready' && this.client !== null;
  }

  /** Catalog reads must never start or reconnect the Host. */
  readyClient() {
    return this.hasReadyRuntime() ? this.client : null;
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

  snapshot(): RuntimeHostSnapshot {
    return {
      state: this.state,
      ...(this.client !== null && this.hostIdentity !== undefined
        ? { identity: this.hostIdentity }
        : {}),
      ...(this.lastError !== undefined ? { error: this.lastError } : {}),
      capabilities: capabilitiesFor(this.state),
    };
  }

  private createHostClientConnectOptions(
    identity: RuntimeClientIdentity,
    autoStart: boolean,
  ): SpaceHostClientConnectOptions {
    return {
      autoStart,
      ...(autoStart ? { exitWhenIdle: true } : {}),
      ...(this.runtimeHomeDir !== undefined ? { homeDir: this.runtimeHomeDir } : {}),
      client: {
        name: identity.name,
        version: identity.version,
        instanceId: identity.instanceId,
        instanceSecret: identity.instanceSecret,
      },
      recoveryLeases: (runId) => this.hostRecoveryLeases(runId),
      onError: (error) =>
        getDiagnosticsLogger()?.warn('runtime-host', 'host_client_error', undefined, {
          error: String(error),
        }),
    };
  }

  private hostIdentityFromGet(
    client: KodaXHostClient<'local'>,
    info: HostCallResult<'host.get', 'local'> | undefined,
  ): RuntimeHostIdentity {
    const handshakeHost = client.handshake.host;
    if (info) {
      if (info.host.id !== handshakeHost.id) {
        throw new Error('Host metadata runtimeId does not match the connected Host handshake.');
      }
      return {
        runtimeId: info.host.id,
        mode: info.host.mode,
        profile: info.host.profile,
        startedAt: new Date(info.host.startedAt).toISOString(),
        version: info.host.version,
        ...(info.host.build ? { build: info.host.build } : {}),
        isolation: 'process',
      };
    }
    return {
      runtimeId: handshakeHost.id,
      mode: 'daemon',
      profile: 'default',
      startedAt: new Date().toISOString(),
      version: handshakeHost.version ?? '0.0.0',
      isolation: 'process',
    };
  }

  private async readHostMetadata(client: KodaXHostClient<'local'>): Promise<{
    readonly identity: RuntimeHostIdentity;
    readonly integrations: HostIntegrationHealth | undefined;
  }> {
    try {
      const info = await client.call('host.get');
      return {
        identity: this.hostIdentityFromGet(client, info),
        integrations: projectHostIntegrationHealth(info.integrations),
      };
    } catch (error) {
      if (isHostError(error, 'method_not_found')) {
        return { identity: this.hostIdentityFromGet(client, undefined), integrations: undefined };
      }
      throw error;
    }
  }

  requestStartupRetry(): void {
    if (this.state === 'closed' || this.startupPausedForExit || this.rollbackInProgress) {
      throw new Error('Runtime startup is unavailable during shutdown.');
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
    let pendingClient: KodaXHostClient<'local'> | null = null;
    const timing = this.startupTimingFactory('runtime-host-initialize');
    const launcherProgress: Array<{
      stage: ClientStartupProgress['stage'];
      reason?: string;
      phase?: string;
      changedAt: number;
    }> = [];
    let activeStage = 'identity_open';
    timing.mark('initialize', 'start');
    this.initializePromise = (
      this.hostClientFactory === createPublishedHostClient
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
        activeStage = 'host_client_connect';
        const client = await this.hostClientFactory({
          ...this.createHostClientConnectOptions(identity, autoStart),
          signal: startupAbort.signal,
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
        pendingClient = client;
        const connectedIdentity = this.hostIdentityFromGet(client, undefined);
        timing.mark(activeStage, 'complete', {
          ...runtimeIdentityTimingData(connectedIdentity),
          ...(launcherProgress.length > 0 ? { launcherProgress } : {}),
        });
        return client;
      })
      .then(async (client) => {
        // App shutdown can race the startup warm-up. Do not publish a ready
        // Host client after close(), and make the just-created instance release itself.
        if ((this.state as RuntimeHostState) === 'closed') {
          await closeHostClientInstance(client);
          pendingClient = null;
          timing.mark('initialize', 'skipped', { reason: 'host-closed' });
          return;
        }
        activeStage = 'capability_validation';
        assertHostRequiredMethods(client);
        const identity = this.hostIdentityFromGet(client, undefined);
        const hostId = client.handshake.host.id;
        timing.mark(activeStage, 'complete');
        if (this.productRuntimeId !== hostId) {
          this.workflowSessionIds.clear();
          this.workflowSessionOwnership.clear();
          this.productRuntimeId = hostId;
        }
        this.client = client;
        this.hostIdentity = identity;
        this.integrationHealth = undefined;
        this.integrationHealthFingerprint = '';
        activeStage = 'connection_subscription_ready';
        this.stopConnectionListener?.();
        let connectionClosedDuringInit: Error | undefined;
        let wasReconnecting = false;
        let inInitialConnectionCallback = true;
        this.hostDraining = false;
        this.stopConnectionListener = client.onConnectionChange((next: HostConnectionState) => {
          if (this.client !== client) return;
          const nextDraining = next.state === 'connected' && next.draining === true;
          const drainingChanged = next.state === 'connected' && this.hostDraining !== nextDraining;
          if (next.state === 'connected') this.hostDraining = nextDraining;
          if (inInitialConnectionCallback) {
            if (next.state === 'closed') {
              connectionClosedDuringInit =
                next.error ?? new Error('Host disconnected during initialization.');
            }
            return;
          }
          if (drainingChanged) {
            this.scheduleProfileRefresh(this.currentProfileCursor() + 1, {
              reuseHostDocument: this.hostDocumentAuthoritative,
            });
          }
          if (next.state === 'closed') {
            void this.handleConnectionLoss(
              client,
              next.error ?? new Error('Coder Host transport disconnected.'),
              next.error?.retryable === true,
            );
            return;
          }
          if (next.state === 'reconnecting') {
            wasReconnecting = true;
            this.lastError = sanitizeDiagnosticError(
              next.error ?? new Error('Host connection lost; reconnecting.'),
            );
            this.publishUnavailable('reconnecting', this.lastError);
            const hadObservedWorkflows = [...this.observations.values()].some(
              (state) => state.workflowKeys.size > 0,
            );
            if (hadObservedWorkflows) this.push('workflow.observation', { status: 'recovering' });
            return;
          }
          if (next.state === 'connected') {
            const nextHostId = next.handshake.host.id;
            const hostChanged = nextHostId !== this.productRuntimeId;
            if (hostChanged) {
              this.productRuntimeId = nextHostId;
              this.workflowSessionIds.clear();
              this.workflowSessionOwnership.clear();
              this.activeRuns.clear();
              this.localCompactionCallsBySession.clear();
            }
            if (wasReconnecting || hostChanged) {
              wasReconnecting = false;
              this.lastError = undefined;
              void this.readHostMetadata(client)
                .then((updated) => {
                  if (this.client !== client) return;
                  this.hostIdentity = updated.identity;
                  this.integrationHealth = updated.integrations;
                  this.integrationHealthFingerprint = this.fingerprintIntegrationHealth(
                    updated.integrations,
                  );
                  this.scheduleProfileRefresh(this.currentProfileCursor() + 1, {
                    reuseHostDocument: this.hostDocumentAuthoritative,
                  });
                })
                .catch(() => {
                  if (this.client === client) {
                    this.scheduleProfileRefresh(this.currentProfileCursor() + 1, {
                      reuseHostDocument: this.hostDocumentAuthoritative,
                    });
                  }
                });
            }
          }
        });
        inInitialConnectionCallback = false;
        if (connectionClosedDuringInit) throw connectionClosedDuringInit;
        timing.mark(activeStage, 'complete');
        activeStage = 'host_observation';
        this.hostObservation?.close();
        this.hostDocument = undefined;
        this.hostDocumentAuthoritative = false;
        let hostObservedInitial = false;
        this.hostObservation = await client.observeHost({
          onView: (document) => {
            if (this.client !== client) return;
            this.hostDocument = document;
            const populated =
              document.sessions.length > 0 ||
              document.runs.length > 0 ||
              document.interactions.length > 0;
            if (!this.profileReadingSessionList && (populated || hostObservedInitial)) {
              this.hostDocumentAuthoritative = true;
            }
            if (hostObservedInitial && this.state === 'ready' && !this.profileReadingSessionList) {
              this.scheduleProfileRefresh(this.currentProfileCursor() + 1, {
                reuseHostDocument: true,
              });
            }
          },
          onClosed: (reason) => {
            if (this.client !== client) return;
            this.hostDocumentAuthoritative = false;
            if (this.state !== 'ready' || this.rollbackInProgress) return;
            console.warn(
              `[runtime] Host document observation closed: ${sanitizeDiagnosticError(reason)}`,
            );
          },
        });
        hostObservedInitial = true;
        timing.mark(activeStage, 'complete');
        this.state = 'ready';
        this.lastError = undefined;
        if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
        this.reconnectTimer = undefined;
        this.reconnectAttempt = 0;
        this.consecutiveStartupFailures = 0;
        this.startupRetryExhausted = false;
        activeStage = 'profile_refresh';
        await this.refreshProfile(0, { reuseHostDocument: this.hostDocumentAuthoritative });
        timing.mark(activeStage, 'complete');
        this.startIntegrationHealthPolling(client);
        activeStage = 'desired_observations_restore';
        timing.mark(activeStage, 'complete', {
          requestedCount: this.desiredObservations.size,
          background: true,
        });
        // Connection lifecycle callbacks can run while the post-attach warm-up
        // awaits credentials, profile reads, or desired observations. Never
        // publish readiness for an attachment that lost authority in that gap.
        if (this.client !== client || this.state !== 'ready') {
          pendingClient = null;
          throw new RuntimeInitializationAuthorityLostError();
        }
        pendingClient = null;
        void this.restoreDesiredObservations(client);
        timing.mark('initialize', 'complete', runtimeIdentityTimingData(identity));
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
      })
      .catch(async (error: unknown) => {
        timing.mark(activeStage, startupAbort.signal.aborted ? 'skipped' : 'failed', {
          ...runtimeStartupFailureData(error),
          ...(launcherProgress.length > 0 ? { launcherProgress } : {}),
        });
        if (error instanceof RuntimeInitializationAuthorityLostError) {
          pendingClient = null;
          this.initializePromise = null;
          throw error;
        }
        const client = pendingClient;
        pendingClient = null;
        if (client) {
          this.stopIntegrationHealthPolling();
          this.stopConnectionListener?.();
          this.stopConnectionListener = undefined;
          this.hostObservation?.close();
          this.hostObservation = undefined;
          this.hostDocument = undefined;
          this.hostDocumentAuthoritative = false;
          await closeHostClientInstance(client).catch((closeError: unknown) => {
            console.warn(
              `[runtime] failed to close aborted Host client during initialization: ${sanitizeDiagnosticError(closeError)}`,
            );
          });
          if (this.client === client) {
            this.client = null;
            this.hostIdentity = undefined;
          }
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
        throw error;
      })
      .finally(() => {
        if (this.startupAbort === startupAbort) this.startupAbort = undefined;
      });
    return this.initializePromise;
  }

  private restoreDesiredObservations(client: KodaXHostClient<'local'>): void {
    // Submit at most one background attachment at a time. Session observations stay serialized
    // so a newly selected Session does not wait behind the whole reconnect backlog.
    void (async () => {
      for (const sessionId of [...this.desiredObservations]) {
        if (this.client !== client || this.state !== 'ready') return;
        await this.restoreDesiredObservation(client, sessionId);
      }
    })().catch((error: unknown) => {
      if (this.client === client && this.state === 'ready') {
        console.warn(
          `[runtime] desired observation recovery stopped: ${sanitizeDiagnosticError(error)}`,
        );
      }
    });
  }

  private async restoreDesiredObservation(
    client: KodaXHostClient<'local'>,
    sessionId: string,
  ): Promise<void> {
    if (
      this.client !== client ||
      this.state !== 'ready' ||
      !this.desiredObservations.has(sessionId) ||
      this.observations.has(sessionId)
    )
      return;
    if (this.observationPromises.has(sessionId)) return;
    const pending = this.openObservation(sessionId, { attachedClient: client }).finally(() => {
      if (this.observationPromises.get(sessionId) === pending) {
        this.observationPromises.delete(sessionId);
      }
    });
    this.observationPromises.set(sessionId, pending);
    try {
      await pending;
      void this.retireObservationWhenSettled(sessionId).catch((error: unknown) => {
        if (this.client === client && this.state === 'ready') {
          console.warn(
            `[runtime] restored observation retirement failed for ${sessionId}: ${sanitizeDiagnosticError(error)}`,
          );
        }
      });
    } catch (error: unknown) {
      const stillCurrent = this.client === client && this.state === 'ready';
      if (!stillCurrent) return;
      if (isSessionMissing(error)) this.desiredObservations.delete(sessionId);
      else {
        console.warn(
          `[runtime] could not restore observation for ${sessionId}: ${sanitizeDiagnosticError(error)}`,
        );
      }
    }
  }

  private async handleConnectionLoss(
    attached: KodaXHostClient<'local'>,
    error: unknown,
    reconnectable = true,
  ): Promise<void> {
    if (this.state === 'closed' || this.client !== attached) return;
    const initializationInProgress = this.initializePromise !== null;
    this.stopIntegrationHealthPolling();
    this.stopConnectionListener?.();
    this.stopConnectionListener = undefined;
    this.hostObservation?.close();
    this.hostObservation = undefined;
    this.hostDocument = undefined;
    this.hostDocumentAuthoritative = false;
    this.lastError = sanitizeDiagnosticError(error);
    this.publishUnavailable('reconnecting', this.lastError);
    const hadObservedWorkflows = [...this.observations.values()].some(
      (state) => state.workflowKeys.size > 0,
    );
    if (hadObservedWorkflows) this.push('workflow.observation', { status: 'recovering' });
    for (const state of this.observations.values()) this.closeObservationState(state);
    this.observations.clear();
    this.observationPromises.clear();
    this.runtimeProfileSnapshotPromise = null;
    this.runtimeSessionIds.clear();
    this.verifiedOutOfPageSessionRuns.clear();
    this.rejectedOutOfPageSessionRuns.clear();
    this.outOfPageVerificationWarnings.clear();
    this.integrationHealth = undefined;
    this.integrationHealthFingerprint = '';
    this.stopAllActorObservations();
    this.actorSnapshotPromises.clear();
    this.client = null;
    this.hostIdentity = undefined;
    this.activeRuns.clear();
    this.localCompactionCallsBySession.clear();
    if (!initializationInProgress) this.initializePromise = null;
    this.state = reconnectable ? 'uninitialized' : 'failed';
    await closeHostClientInstance(attached).catch((closeError: unknown) => {
      console.warn(
        `[runtime] failed to close disconnected Host client: ${sanitizeDiagnosticError(closeError)}`,
      );
    });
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
          this.reconnectTimer = undefined;
          if (this.state === 'closed' || this.rollbackInProgress) return;
          this.reconnectAttempt += 1;
          if (!isRunRecoveryInitializationFailure(error)) return;
          if (!this.startupRetryExhausted) {
            this.publishUnavailable(
              'reconnecting',
              this.lastError ?? sanitizeDiagnosticError(error),
            );
          }
          this.scheduleReconnect(ensureHost || isDaemonEnsureRecoveryFailure(error));
        });
    }, delay);
    this.reconnectTimer.unref?.();
  }

  private async requireClient(autoStart = true): Promise<KodaXHostClient<'local'>> {
    if (this.rollbackInProgress) {
      throw new Error('Coder owner transition is in progress; Runtime operations are blocked.');
    }
    await this.initialize(undefined, autoStart);
    if (this.rollbackInProgress) {
      throw new Error('Coder owner transition is in progress; Runtime operations are blocked.');
    }
    if (this.client === null) throw new Error('Runtime host failed to initialize');
    return this.client;
  }

  /** Draining still permits receipt lookups, Run waits and cancellation on this link. */
  private assertCanStartWork(client: KodaXHostClient<'local'>): void {
    if (this.client !== client) throw notAdmitted('Host changed while preparing new work.');
    if (this.hostDraining) throw notAdmitted('Host is draining. Retry after it reconnects.');
  }

  private spaceCapabilities(client: KodaXHostClient<'local'>) {
    const handshake = client.handshake;
    const methods = new Set(handshake?.methods ?? []);
    const has = (method: string): boolean => methods.size === 0 || methods.has(method);
    const exactSkillSupported =
      handshake?.protocol === 'kodax/2' &&
      Number.isInteger(handshake.revision) &&
      handshake.revision >= 9 &&
      methods.has('skill.resolve') &&
      methods.has('input.submit') &&
      methods.has('input.get');
    const mode = this.hostIdentity?.mode ?? 'daemon';
    return [
      { id: 'runtime.daemon', version: 1, available: mode === 'daemon' },
      { id: 'runtime.daemon.management', version: 1, available: has('host.preflight') },
      { id: 'runtime.daemon.orphanExit', version: 1, available: true },
      { id: 'runtime.managedRuns.durability', version: 1, available: has('run.wait') },
      { id: 'runtime.actors.settlementConvergence', version: 3, available: has('actor.tree') },
      { id: 'runtime.events.coalescing', version: 1, available: true },
      { id: 'runtime.statistics', version: 1, available: has('stats.get') },
      { id: 'runtime.product.historyBoundaries', version: 1, available: has('history.read') },
      { id: 'runtime.live.outputSegments', version: 1, available: true },
      { id: 'runtime.externalAgents', version: 1, available: has('actor.agents') },
      { id: 'runtime.externalAgents.admin', version: 1, available: has('agent.registration.list') },
      { id: 'runtime.externalAgents.actors', version: 1, available: has('actor.tree') },
      { id: 'runtime.integrations.resilience', version: 1, available: has('host.get') },
      { id: 'runtime.autoMode.guardrail', version: 6, available: true },
      { id: 'runtime.tools.sandboxObservation', version: 1, available: true },
      {
        id: 'runtime.externalAgents.a2aConfig',
        version: 1,
        available: has('agent.registration.list'),
      },
      { id: 'runtime.live.observe', version: 1, available: true },
      { id: 'runtime.live.completeSnapshot', version: 1, available: true },
      { id: 'runtime.context.compaction', version: 3, available: has('session.compact') },
      { id: 'runtime.conversation.history', version: 2, available: has('history.read') },
      { id: 'runtime.transcript.paging', version: 1, available: has('history.read') },
      { id: 'runtime.transcript.search', version: 1, available: has('history.search') },
      { id: 'runtime.connection.lifecycle', version: 1, available: true },
      {
        id: 'runtime.session.admission',
        version: 1,
        available: has('session.create') && !this.hostDraining,
        ...(this.hostDraining ? { reason: 'draining' } : {}),
      },
      {
        id: 'runtime.skill.exact',
        version: 1,
        available: exactSkillSupported && !this.hostDraining,
        ...(this.hostDraining
          ? { reason: 'draining' }
          : !exactSkillSupported
            ? { reason: 'unsupported' }
            : {}),
      },
      { id: 'runtime.events.typed', version: 1, available: true },
      { id: 'runtime.run.daemonSafe', version: 1, available: has('input.submit') },
      { id: 'runtime.settings.shared', version: 2, available: has('session.settings.update') },
      { id: 'runtime.recovery.queries', version: 1, available: has('run.recover') },
      { id: 'runtime.input.after-turn', version: 1, available: has('input.submit') },
      { id: 'runtime.input.interrupt', version: 1, available: has('input.submit') },
      { id: 'runtime.userInput', version: 1, available: has('interaction.respond') },
      { id: 'runtime.permissions', version: 1, available: has('permission.grant.list') },
      { id: 'runtime.credentials', version: 2, available: has('lease.register') },
      { id: 'runtime.hostTools', version: 2, available: has('lease.register') },
      { id: 'runtime.managedTask.snapshot', version: 1, available: true },
    ] as const;
  }

  private refreshProfile(
    cursor: number,
    options?: { readonly reuseHostDocument?: boolean },
  ): Promise<void> {
    const client = this.client;
    if (!client || this.state !== 'ready') return Promise.resolve();
    const causalCursor = this.advanceProfileCursor(client, cursor);
    const previous = this.profileRefreshQueues.get(client) ?? Promise.resolve();
    const refresh = previous.then(() => this.refreshProfileSnapshot(client, causalCursor, options));
    this.profileRefreshQueues.set(
      client,
      refresh.catch(() => undefined),
    );
    return refresh;
  }

  private currentProfileCursor(): number {
    const client = this.client;
    return client ? (this.profileCursors.get(client.handshake.host.id) ?? 0) : 0;
  }

  private advanceProfileCursor(client: KodaXHostClient<'local'>, cursor: number): number {
    const runtimeId = client.handshake.host.id;
    const next = Math.max(this.profileCursors.get(runtimeId) ?? 0, cursor);
    this.profileCursors.set(runtimeId, next);
    return next;
  }

  private async refreshProfileSnapshot(
    client: KodaXHostClient<'local'>,
    cursor: number,
    options?: { readonly reuseHostDocument?: boolean },
  ): Promise<void> {
    if (this.client !== client || this.state !== 'ready') return;
    const previousProfile = this.projectionController.profileSnapshot();
    const previousConnection = previousProfile.connection;
    let document: HostDocument;
    if (options?.reuseHostDocument && this.hostDocument !== undefined) {
      document = this.hostDocument;
    } else {
      let listed: HostCallResult<'session.list', 'local'>;
      this.profileReadingSessionList = true;
      try {
        listed = await client.call('session.list', { limit: 50 });
      } finally {
        this.profileReadingSessionList = false;
      }
      if (this.client !== client || this.state !== 'ready') return;
      const baseDocument = this.hostDocument;
      document =
        baseDocument !== undefined
          ? {
              ...baseDocument,
              sessions:
                listed.items.length > 0 || baseDocument.sessions.length === 0
                  ? listed.items
                  : baseDocument.sessions,
            }
          : { items: [], sessions: listed.items, runs: [], interactions: [] };
    }
    const runtimeId = client.handshake.host.id;
    for (const session of document.sessions) {
      if (!this.sessionSurfaces.has(session.id))
        this.sessionSurfaces.set(
          session.id,
          isPartnerRuntimeSessionIdentity(session) ? 'partner' : 'code',
        );
    }
    const verifiedOutOfPageSessionIds = await this.verifyOutOfPageSessions(client, document);
    if (this.client !== client || this.state !== 'ready') return;
    this.runtimeSessionIds = new Set(runtimeSessionIds(document, verifiedOutOfPageSessionIds));
    this.profileRevision = Math.max(
      this.profileRevision + 1,
      previousProfile.projectionRevision + 1,
    );
    const projected = projectRuntimeProfile({
      runtimeId,
      profile: this.hostIdentity?.profile,
      document,
      verifiedOutOfPageSessionIds,
      sessionSurfaces: this.sessionSurfaces,
      cursor,
      projectionRevision: this.profileRevision,
      changedAt: Date.now(),
      capabilities: [...this.spaceCapabilities(client)],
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
    client: KodaXHostClient<'local'>,
    document: Pick<HostDocument, 'sessions' | 'runs'>,
  ): Promise<ReadonlySet<string>> {
    const liveRunIdsBySession = outOfPageLiveRunIdsBySession(document);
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
        this.verifyOutOfPageSession(client, sessionId, runIds),
      ),
    );
    if (this.client !== client || this.state !== 'ready') return new Set();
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
    client: KodaXHostClient<'local'>,
    sessionId: string,
    runIds: ReadonlySet<string>,
  ): Promise<void> {
    try {
      const persisted = await loadPersistedSessionFresh(sessionId);
      if (this.client !== client || this.state !== 'ready') return;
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

  private async refreshProfileAfterConflict(
    cursor: number,
    options?: { readonly reuseHostDocument?: boolean },
  ): Promise<void> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        await this.refreshProfile(cursor, options);
        return;
      } catch (error: unknown) {
        if (
          (!isRuntimeSnapshotConflict(error) && !isHostError(error, 'conflict')) ||
          attempt >= MAX_PROFILE_REFRESH_CONFLICT_RETRIES ||
          this.state !== 'ready' ||
          this.client === null
        ) {
          throw error;
        }
        await waitForProfileRefreshRetry(attempt + 1);
      }
    }
  }

  private scheduleProfileRefresh(
    cursor: number,
    options?: { readonly reuseHostDocument?: boolean },
  ): void {
    const client = this.client;
    if (!client || this.state !== 'ready') return;
    const requiresSessionList = options?.reuseHostDocument !== true;
    const existing = this.scheduledProfileRefreshes.get(client);
    if (existing !== undefined) {
      existing.cursor = Math.max(existing.cursor, cursor);
      existing.requiresSessionList = existing.requiresSessionList || requiresSessionList;
      existing.version += 1;
      return;
    }
    const scheduled = { cursor, version: 1, requiresSessionList };
    this.scheduledProfileRefreshes.set(client, scheduled);
    void (async () => {
      for (;;) {
        const requestedVersion = scheduled.version;
        const requestedCursor = scheduled.cursor;
        const reuseHostDocument = !scheduled.requiresSessionList;
        scheduled.requiresSessionList = false;
        try {
          await this.refreshProfileAfterConflict(requestedCursor, { reuseHostDocument });
          this.profileRefreshFailureWarningShown = false;
        } catch (error: unknown) {
          this.lastError = sanitizeDiagnosticError(error);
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
          this.client !== client ||
          this.state !== 'ready'
        ) {
          break;
        }
      }
      if (this.scheduledProfileRefreshes.get(client) === scheduled) {
        this.scheduledProfileRefreshes.delete(client);
      }
    })();
  }

  private fingerprintIntegrationHealth(health: HostIntegrationHealth | undefined): string {
    return JSON.stringify(health ?? null);
  }

  private startIntegrationHealthPolling(client: KodaXHostClient<'local'>): void {
    this.stopIntegrationHealthPolling();
    if (this.integrationHealthPollMs <= 0) return;
    const poll = async (): Promise<void> => {
      const start = Date.now();
      await this.pollIntegrationHealth(client);
      if (this.state !== 'ready' || this.client !== client || this.rollbackInProgress) return;
      // host.get also enumerates saved sessions. Keep slow fallback checks near
      // 10% duty cycle, but never delay the next health refresh by over a minute.
      const backoff = Math.min(60_000, 9 * (Date.now() - start));
      this.integrationHealthPollTimer = setTimeout(() => {
        this.integrationHealthPollTimer = undefined;
        void poll();
      }, Math.max(this.integrationHealthPollMs, backoff));
      this.integrationHealthPollTimer.unref?.();
    };
    void poll();
  }

  private stopIntegrationHealthPolling(): void {
    if (this.integrationHealthPollTimer) clearTimeout(this.integrationHealthPollTimer);
    this.integrationHealthPollTimer = undefined;
  }

  private async pollIntegrationHealth(client: KodaXHostClient<'local'>): Promise<void> {
    if (
      this.integrationHealthPollClient === client ||
      this.state !== 'ready' ||
      this.client !== client ||
      this.rollbackInProgress
    ) {
      return;
    }
    this.integrationHealthPollClient = client;
    try {
      const health = await this.readRuntimeIntegrationHealth(client);
      if (this.state !== 'ready' || this.client !== client || this.rollbackInProgress) return;
      const nextFingerprint = this.fingerprintIntegrationHealth(health);
      if (nextFingerprint === this.integrationHealthFingerprint) {
        this.integrationHealthPollWarningShown = false;
        return;
      }
      const previousHealth = this.integrationHealth;
      const nextHealth = health;
      this.integrationHealth = nextHealth;
      try {
        await this.refreshProfile(this.currentProfileCursor(), {
          reuseHostDocument: this.hostDocumentAuthoritative,
        });
        if (this.state !== 'ready' || this.client !== client || this.rollbackInProgress) return;
        this.integrationHealthFingerprint = nextFingerprint;
        this.integrationHealthPollWarningShown = false;
      } catch (error: unknown) {
        if (this.client === client && this.integrationHealth === nextHealth) {
          this.integrationHealth = previousHealth;
        }
        throw error;
      }
    } catch (error: unknown) {
      if (this.client === client && !this.integrationHealthPollWarningShown) {
        console.warn(
          '[runtime] integration health poll failed; retaining the last known state:',
          sanitizeDiagnosticError(error),
        );
        this.integrationHealthPollWarningShown = true;
      }
    } finally {
      if (this.integrationHealthPollClient === client) {
        this.integrationHealthPollClient = undefined;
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
        this.localCompactionCallsBySession.delete(sessionId);
        this.stopActorObservation(sessionId);
        const observed = this.observations.get(sessionId);
        if (observed) {
          this.closeObservationState(observed);
          this.observations.delete(sessionId);
        }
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
    const client = this.client;
    if (client === null || this.state !== 'ready') return false;
    const observed = this.observations.get(sessionId);
    if (
      (observed?.client === client && observed.frame?.live.activeRun !== undefined) ||
      this.activeRuns.has(sessionId)
    ) {
      return true;
    }
    const profile = this.projectionController.profileSnapshot();
    if (
      profile.connection.state !== 'ready' ||
      profile.connection.stale ||
      profile.connection.runtimeId !== client.handshake.host.id
    ) {
      return false;
    }
    const session = profile.sessions.find((candidate) => candidate.sessionId === sessionId);
    return session !== undefined && Boolean(session.activeRun || session.queuedRuns.length);
  }

  private async assertHostSession(
    client: KodaXHostClient<'local'>,
    sessionId: string,
    options?: { readonly signal?: AbortSignal },
    expectedProjectRoot?: string,
    persistedOwnershipVerified = false,
    requestedSurface?: RuntimeSessionIdentity['surface'],
  ): Promise<HostSession> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        if (!persistedOwnershipVerified) await this.assertPersistedSessionIdentity(sessionId);
        const { session } = await client.call('session.get', { sessionId }, options);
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

  private hasVerifiedProfileSession(
    client: KodaXHostClient<'local'>,
    input: RuntimeSessionIdentity,
  ): boolean {
    const profile = this.projectionController.profileSnapshot();
    const hostId = client.handshake.host.id;
    if (
      profile.connection.state !== 'ready' ||
      profile.connection.stale ||
      profile.connection.runtimeId !== hostId ||
      profile.cursor?.runtimeId !== hostId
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
    defaultWorkMode?: SessionWorkMode,
    defaultToolMode?: SessionToolMode,
  ): Promise<string> {
    const client = await this.requireClient();
    const request: HostCallParams<'session.create'> = {
      requestId: randomUUID(),
      projectRoot: input.projectRoot,
      surface: input.surface === 'partner' ? 'partner' : 'space-desktop',
      ...(input.surface === 'partner' ? { profileId: 'kodax-space.partner' } : {}),
      ...(!input.ephemeral ? { draft: true } : {}),
      tag: input.ephemeral ? SPACE_EPHEMERAL_SESSION_TAG : input.surface,
    };
    const workMode = input.surface === 'partner' ? 'agent' : defaultWorkMode;
    const toolMode = input.surface === 'partner' ? undefined : defaultToolMode;
    const sessionId = await this.createHostSession(client, input, request, workMode, toolMode);
    if (!input.ephemeral)
      this.unsentDrafts.set(sessionId, {
        runtimeId: client.handshake.host.id,
        request,
        ...(workMode !== undefined ? { workMode } : {}),
        ...(toolMode !== undefined ? { toolMode } : {}),
      });
    this.scheduleProfileRefresh(this.currentProfileCursor());
    return sessionId;
  }

  /** Sends `session.create` and gives the new Session its initial work/tool mode. */
  private async createHostSession(
    client: KodaXHostClient<'local'>,
    input: Omit<RuntimeSessionIdentity, 'sessionId'>,
    request: HostCallParams<'session.create'>,
    workMode: SessionWorkMode | undefined,
    toolMode: SessionToolMode | undefined,
    expectedId?: string,
  ): Promise<string> {
    const { session } = await client.call('session.create', request);
    assertRuntimeSessionIdentity(session, {
      sessionId: expectedId ?? session.id,
      surface: input.surface,
      projectRoot: input.projectRoot,
    });
    if (this.client !== client || this.state !== 'ready') {
      throw new Error('Coder daemon connection changed while creating a Session.');
    }
    this.sessionSurfaces.set(session.id, input.surface);
    this.sessionProjectRoots.set(session.id, input.projectRoot);
    if (workMode !== undefined || toolMode !== undefined) {
      const { revision } = await client.call('session.settings.get', { sessionId: session.id });
      await client.call('session.settings.update', {
        requestId: randomUUID(),
        sessionId: session.id,
        patch: {
          ...(workMode !== undefined ? { workMode } : {}),
          ...(toolMode !== undefined ? { toolMode } : {}),
        },
        ifRevision: revision,
      });
    }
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
    const client = await this.requireClient();
    const profileVerified = this.hasVerifiedProfileSession(client, input);
    if (profileVerified && this.hasActiveRuntimeOwnershipEvidence(input.sessionId)) return false;
    await this.assertPersistedSessionIdentity(input.sessionId, input.surface);
    if (profileVerified) return false;
    try {
      await this.assertHostSession(
        client,
        input.sessionId,
        undefined,
        input.projectRoot,
        true,
        input.surface,
      );
      return false;
    } catch (error: unknown) {
      if (!isSessionMissing(error)) throw error;
    }
    const draft = this.unsentDrafts.get(input.sessionId);
    if (!draft)
      throw Object.assign(
        new Error(
          'The Host no longer has this Session, and Space does not create an empty one in its place.',
        ),
        { code: 'session_not_found' },
      );
    await this.createHostSession(
      client,
      input,
      draft.request,
      draft.workMode,
      draft.toolMode,
      input.sessionId,
    );
    this.unsentDrafts.set(input.sessionId, { ...draft, runtimeId: client.handshake.host.id });
    this.scheduleProfileRefresh(this.currentProfileCursor());
    return true;
  }

  /**
   * Capture the SDK's read-only, boundary-labelled support record.
   */
  async diagnoseSession(input: SpaceSessionDiagnosticsInput): Promise<HostSessionDiagnostics> {
    const client = await this.requireClient();
    await this.assertPersistedSessionIdentity(input.sessionId);
    const { diagnostics } = await client.call(
      'session.diagnostics',
      { sessionId: input.sessionId, ...(input.runId === undefined ? {} : { runId: input.runId }) },
      input.timeoutMs === undefined ? undefined : { signal: AbortSignal.timeout(input.timeoutMs) },
    );
    if (this.client !== client)
      throw new Error('Coder daemon Session diagnostics crossed a Runtime or Session boundary.');
    return projectHostSessionDiagnostics(diagnostics, {
      runtimeId: client.handshake.host.id,
      sessionId: input.sessionId,
    });
  }

  async readSessionStatistics(sessionId: string) {
    const client = await this.requireClient();
    await this.assertPersistedSessionIdentityIfChanged(sessionId);
    const { stats } = await client.call('stats.get', { sessionId });
    if (this.client !== client || this.state !== 'ready') {
      throw new Error('Statistics crossed a Runtime or Session boundary.');
    }
    const { spaceSessionStatisticsSchema } = await import('@kodax-space/space-ipc-schema');
    return spaceSessionStatisticsSchema.parse(
      projectHostStatistics(stats, { runtimeId: client.handshake.host.id, sessionId }),
    );
  }

  async readSessionExecutionFacts(
    input: import('@kodax-space/space-ipc-schema').ChannelInput<'session.executionFacts'>,
  ) {
    const client = await this.requireClient();
    const { sessionId } = input;
    await this.assertPersistedSessionIdentityIfChanged(sessionId);
    const ids = { runtimeId: client.handshake.host.id, sessionId };
    const params = (page: { readonly cursor?: string; readonly limit?: number }) => ({
      sessionId,
      ...(page.cursor === undefined ? {} : { cursor: page.cursor }),
      ...(page.limit === undefined ? {} : { limit: page.limit }),
    });
    const options = { cursor: input.cursor, limit: input.limit };
    const page =
      input.kind === 'requests'
        ? await readExecutionFactsPage(async (page) => {
            const read = await client.call('stats.requests', params(page));
            return { ...read, items: read.items.map((item) => projectHostRequestFact(item, ids)) };
          }, options)
        : await readExecutionFactsPage(async (page) => {
            const read = await client.call('stats.tools', params(page));
            return { ...read, items: read.items.map((item) => projectHostToolFact(item, ids)) };
          }, options);
    if (this.client !== client || this.state !== 'ready') {
      throw new Error('Execution facts crossed a Runtime or Session boundary.');
    }
    const { sessionExecutionFactsChannel } = await import('@kodax-space/space-ipc-schema');
    return sessionExecutionFactsChannel.output.parse({
      kind: input.kind,
      ...ids,
      revision: page.revision,
      items: page.items,
      ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }),
      ...(page.reset ? { reset: true } : {}),
    });
  }

  private publishSessionStatistics(sessionId: string): void {
    const client = this.client;
    void this.readSessionStatistics(sessionId)
      .then((summary) => this.push('session.statisticsChanged', summary))
      .catch((error: unknown) => {
        if (this.client !== client || this.state !== 'ready' || this.rollbackInProgress) return;
        console.warn('[runtime] statistics recovery failed:', sanitizeDiagnosticError(error));
      });
  }

  async compactSession(
    input: SpaceCompactSessionInput,
  ): Promise<HostCallResult<'session.compact', 'local'>> {
    const client = await this.requireClient();
    this.assertCanStartWork(client);
    await this.assertHostSession(client, input.sessionId);
    await this.ensureObserved(input.sessionId);
    const commandObservation = this.observations.get(input.sessionId);
    this.localCompactionCallsBySession.set(
      input.sessionId,
      (this.localCompactionCallsBySession.get(input.sessionId) ?? 0) + 1,
    );
    let completedCompaction = false;
    const book = this.hostLeases(client);
    const leaseRequestId = `space-compaction-${randomUUID()}`;
    let leased = false;
    try {
      const credential = input.provider
        ? await this.registerCompactionCredentialLease(
            book,
            input.provider,
            input.sessionId,
            leaseRequestId,
          )
        : undefined;
      leased = credential !== undefined;
      this.assertCanStartWork(client);
      const result = await client.call('session.compact', {
        requestId: randomUUID(),
        sessionId: input.sessionId,
        ...(input.customInstructions ? { instructions: input.customInstructions } : {}),
        ...(credential ? { leases: { credential } } : {}),
      });
      completedCompaction = result.compacted;
      if (result.compacted) invalidatePersistedSessionCache(input.sessionId);
      return result;
    } finally {
      this.hostCredentialLeases.delete(leaseRequestId);
      if (leased)
        await book.release(leaseRequestId).catch((error: unknown) =>
          getDiagnosticsLogger()?.warn(
            'runtime-host',
            'compaction_lease_release_failed',
            undefined,
            {
              error: String(error),
            },
          ),
        );
      const remaining = (this.localCompactionCallsBySession.get(input.sessionId) ?? 1) - 1;
      if (remaining > 0) this.localCompactionCallsBySession.set(input.sessionId, remaining);
      else this.localCompactionCallsBySession.delete(input.sessionId);
      if (!completedCompaction || this.observations.get(input.sessionId) !== commandObservation) {
        await this.retireObservationWhenSettled(input.sessionId);
      }
    }
  }

  async resolveHistoryTurn(
    sessionId: string,
    selector: ChannelInput<'session.resolveHistoryTurn'>['selector'],
  ): Promise<ChannelOutput<'session.resolveHistoryTurn'>> {
    const client = await this.requireClient();
    const { turn, unavailable } = await client.call('history.resolveTurn', {
      sessionId,
      turn: selector,
    });
    if (!turn) return { status: 'unavailable', reason: unavailable ?? 'turn_not_found' };
    const activeRunId = (await this.findActiveRunId(sessionId)) ?? null;
    if (this.client !== client) return { status: 'stale', reason: 'runtime_changed' };
    return {
      status: 'ready',
      turn: { sessionId, ref: turn.ref },
      activeRunId,
      turnIndex: turn.index,
      excerpt: turn.excerpt,
      hasLaterTurn: turn.hasLaterTurn,
    };
  }

  /** A lost reply is resent under the same requestId, so the Host makes one fork at most. */
  async forkSession(input: {
    readonly sessionId: string;
    readonly turn: HistoryTurnTarget;
    readonly title?: string;
  }): Promise<HostSession> {
    const client = await this.requireClient();
    await this.assertHostSession(client, input.sessionId);
    const { session } = await client.call('session.fork', {
      requestId: randomUUID(),
      sessionId: input.sessionId,
      turn: input.turn.ref,
      ...(input.title !== undefined ? { title: input.title } : {}),
    });
    invalidatePersistedSessionCache(session.id);
    return session;
  }

  /** Runtime-owned recovery: a new Session seeded from a summary; the source stays unchanged. */
  async recoverSession(sessionId: string) {
    const client = await this.requireClient();
    await this.assertHostSession(client, sessionId);
    const { session } = await client.call('session.recover', {
      requestId: randomUUID(),
      sessionId,
    });
    invalidatePersistedSessionCache(session.id);
    return session;
  }

  async withdrawProductInput(input: { sessionId: string; inputId: string }) {
    const client = await this.requireClient();
    await this.assertHostSession(client, input.sessionId);
    return this.withdrawHostInput(client, input);
  }

  /** A queued input taken back from the v2 Host with what it carried. */
  private async withdrawHostInput(
    client: KodaXHostClient<'local'>,
    input: { sessionId: string; inputId: string },
  ) {
    const withdrawn = await client
      .call('input.withdraw', {
        requestId: `space-withdraw-${leaseDigest(input.inputId)}`,
        ...input,
      })
      .then((answer) => answer.input)
      .catch((error: unknown) => {
        if (isHostError(error, 'conflict') || isHostError(error, 'invalid_state')) return undefined;
        throw error;
      });
    if (!withdrawn) return { conflict: true as const };
    this.wikiSync.cancelQueuedRunIntent(input.sessionId, input.inputId);
    const { issueSessionImageAttachment } =
      await import('../window/session-attachment-protocol.js');
    const attachments = await Promise.all(
      (withdrawn.localAttachments ?? [])
        .filter((item) => item.kind === 'image')
        .map((item, ordinal) =>
          issueSessionImageAttachment({
            sessionId: input.sessionId,
            artifactPath: item.path,
            ordinal,
          }),
        ),
    );
    return { text: withdrawn.text, attachments };
  }

  async promoteSession(sessionId: string, tag: 'code' | 'partner'): Promise<void> {
    const client = await this.requireClient();
    const { promoteHostSession } = await import('./runtime/session-promotion.js');
    await promoteHostSession(client, sessionId, tag);
    invalidatePersistedSessionCache(sessionId);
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
        runtimeId: client.handshake.host.id,
        reason: 'delivery_failed',
        message: 'Session promoted; refresh its display.',
      });
    }
  }

  /** The TurnRef carries its own head check; a rewind already in place changes nothing. */
  async rewindSession(input: {
    readonly sessionId: string;
    readonly turn: HistoryTurnTarget;
  }): Promise<HostSession> {
    const client = await this.requireClient();
    await this.assertHostSession(client, input.sessionId);
    const { session } = await client.call('session.rewind', {
      requestId: randomUUID(),
      sessionId: input.sessionId,
      turn: input.turn.ref,
    });
    invalidatePersistedSessionCache(input.sessionId);
    this.stopActorObservation(input.sessionId);
    if (
      this.client === client &&
      this.state === 'ready' &&
      this.desiredObservations.has(input.sessionId)
    ) {
      try {
        await this.ensureActorObserved(client, input.sessionId);
      } catch (error) {
        console.warn(
          '[runtime] Agent Actor observation after rewind failed:',
          sanitizeDiagnosticError(error),
        );
      }
    }
    return session;
  }

  async deleteSession(sessionId: string): Promise<'deleted' | 'not_found'> {
    const client = await this.requireClient();
    let outcome: 'deleted' | 'not_found' = 'deleted';
    try {
      await this.assertHostSession(client, sessionId);
      await client.call('session.delete', { requestId: randomUUID(), sessionId });
    } catch (error) {
      if (!isSessionMissing(error)) throw error;
      outcome = 'not_found';
    }
    this.desiredObservations.delete(sessionId);
    if (this.foregroundObservationSessionId === sessionId)
      this.foregroundObservationSessionId = undefined;
    this.localCompactionCallsBySession.delete(sessionId);
    this.stopActorObservation(sessionId);
    const observed = this.observations.get(sessionId);
    if (observed) {
      this.closeObservationState(observed);
      this.observations.delete(sessionId);
    }
    this.activeRuns.delete(sessionId);
    this.projectionController.removeSessionLive(sessionId);
    this.persistedIdentityTokens.delete(sessionId);
    this.runtimeSessionIds.delete(sessionId);
    this.liveProjectionRevisions.delete(sessionId);
    this.productViews.delete(sessionId);
    this.childAgentLive.delete(sessionId);
    this.unsentDrafts.delete(sessionId);
    this.submittedDrafts.delete(sessionId);
    this.acceptedInputObservationDemands.delete(sessionId);
    invalidatePersistedSessionCache(sessionId);
    this.scheduleProfileRefresh(this.currentProfileCursor());
    return outcome;
  }

  /**
   * Sync a user-chosen session title to the v2 Host (`session.rename`), marking
   * `titleSource: 'custom'` so automatic first-turn naming never overwrites it.
   */
  async renameSession(sessionId: string, title: string): Promise<boolean> {
    if (!this.client) return false;
    try {
      await this.assertHostSession(this.client, sessionId);
      await this.client.call('session.rename', {
        requestId: randomUUID(),
        sessionId,
        title: title.slice(0, 200),
      });
      this.scheduleProfileRefresh(this.currentProfileCursor());
      return true;
    } catch (error) {
      if (isSessionMissing(error)) return false;
      console.warn(
        `[runtime-host-adapter] session.rename failed for ${sessionId}:`,
        error instanceof Error ? error.message : error,
      );
      return false;
    }
  }

  /** Exact admission uses the existing policy. Never refresh the Partner preset
   * or Wiki policy on a provider write, or overwrite a concurrent settings edit. */
  async prepareSkillSettings(sessionId: string, patch: HostSettingsPatch) {
    const client = await this.requireClient();
    const { settings, effective, revision } = await client.call('session.settings.get', {
      sessionId,
    });
    // A cleared override inherits the Host's defaults. Never pin the cached mode back onto it.
    const { permissionMode, ...updates } = patch;
    if (!permissionMode || effective?.permissionMode !== permissionMode)
      throw new SkillRejected('denied');
    const changed = changedSettings(settings, updates);
    if (!changed) return;
    await client.call('session.settings.update', {
      requestId: randomUUID(),
      sessionId,
      patch: changed,
      ifRevision: revision,
    });
  }

  async updateSessionSettings(
    sessionId: string,
    patch: HostSettingsPatch,
    identity?: RuntimeSessionIdentity,
  ): Promise<void> {
    await this.updateSessionSettingsCapturing(sessionId, patch, identity);
  }

  private async updateSessionSettingsCapturing(
    sessionId: string,
    patch: HostSettingsPatch,
    identity?: RuntimeSessionIdentity,
  ): Promise<WikiSessionSettingsSnapshot | undefined> {
    const previous = this.settingsUpdateLocks.get(sessionId) ?? Promise.resolve();
    let snapshot: WikiSessionSettingsSnapshot | undefined;
    const current = previous
      .catch(() => undefined)
      .then(async () => {
        snapshot = await this.updateSessionSettingsUnlocked(sessionId, patch, identity);
      });
    this.settingsUpdateLocks.set(sessionId, current);
    try {
      await current;
      return snapshot;
    } finally {
      if (this.settingsUpdateLocks.get(sessionId) === current) {
        this.settingsUpdateLocks.delete(sessionId);
      }
    }
  }

  private async updateSessionSettingsUnlocked(
    sessionId: string,
    patch: HostSettingsPatch,
    identity?: RuntimeSessionIdentity,
  ): Promise<WikiSessionSettingsSnapshot | undefined> {
    const client = await this.requireClient();
    const observed = this.observations.get(sessionId);
    const hasCurrentObservation =
      observed !== undefined && observed.client === client && this.state === 'ready';
    if (identity) {
      if (identity.sessionId !== sessionId) {
        throw new Error('Runtime session identity does not match the settings target.');
      }
      this.sessionProjectRoots.set(sessionId, identity.projectRoot);
      await this.ensureSession(identity);
    } else if (!hasCurrentObservation) {
      await this.assertPersistedSessionIdentity(sessionId);
    }
    this.assertPartnerWorkMode(sessionId, patch.workMode);
    const known = hasCurrentObservation ? observed.viewSettings : undefined;
    const providerSpecified = patch.provider !== undefined;
    const effectiveProvider = patch.provider === null ? undefined : patch.provider;
    // A rapid switch back to Plan can match the old view while the Host still grants Full access.
    if (known && patch.permissionMode === undefined && !changedSettings(known, patch)) {
      return undefined;
    }
    for (let attempt = 0; ; attempt += 1) {
      const current = await client.call('session.settings.get', { sessionId });
      const changed = changedSettings(current.settings, patch);
      if (!changed) {
        return extractSettingsSnapshot(current);
      }
      try {
        const updated = await client.call('session.settings.update', {
          requestId: randomUUID(),
          sessionId,
          patch: changed,
          ifRevision: current.revision,
        });
        if (providerSpecified && 'provider' in changed) {
          await this.syncWikiMountsAfterProviderUpdate(client, sessionId, effectiveProvider);
          return undefined;
        }
        return extractSettingsSnapshot(updated);
      } catch (error) {
        if (attempt === 2 || !isHostError(error, 'conflict', 'revision_mismatch')) throw error;
      }
    }
  }

  async ensureObserved(sessionId: string): Promise<void> {
    const current = this.observations.get(sessionId);
    const opening = this.observationPromises.get(sessionId);
    if (!opening && current?.client === this.client && this.state === 'ready') {
      this.desiredObservations.add(sessionId);
      return;
    }
    if (!this.hasActiveRuntimeOwnershipEvidence(sessionId)) {
      await this.assertPersistedSessionIdentity(sessionId);
    }
    this.desiredObservations.add(sessionId);
    const existing = this.observationPromises.get(sessionId);
    if (existing) return existing;
    if (this.observations.has(sessionId)) return;
    return this.startObservation(sessionId);
  }

  /** Opens the Session's observation once; concurrent callers share the opening. */
  private startObservation(sessionId: string): Promise<void> {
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
    const projection = this.projectionController.sessionLiveSnapshot(sessionId);
    if (this.client?.handshake.host.id !== projection.cursor.runtimeId) {
      throw new Error('Runtime changed while restoring the live transcript.');
    }
    return projection;
  }

  async readSessionProductView(sessionId: string): Promise<SessionProductView> {
    await this.ensureObserved(sessionId);
    await this.actorObservations.get(sessionId)?.ready.catch(() => undefined);
    const state = this.observations.get(sessionId);
    if (state?.productView) {
      const reproject = async (): Promise<void> => {
        const current = state.productView!;
        await this.replaceProductView(state, current.view, current.epoch);
      };
      const read = state.productViewQueue.then(reproject, reproject);
      state.productViewQueue = read;
      await read;
      await state.productViewQueue;
      if (state.client !== this.client)
        throw new Error('Runtime changed while reading Session view.');
    }
    const view = this.productViews.get(sessionId);
    if (!view || view.runtimeId !== this.client?.handshake.host.id) {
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
        page: (Omit<HostHistoryPage, 'items'> & { readonly items: SessionProductItem[] }) | null;
      }
    | { outcome: 'data_changed' }
  > {
    const client = await this.requireClient();
    await this.assertPersistedSessionIdentityIfChanged(sessionId);
    if (
      this.unsentDrafts.get(sessionId)?.runtimeId === client.handshake.host.id &&
      !this.submittedDrafts.has(sessionId)
    )
      return { outcome: 'ready', page: null };
    const startedAt = performance.now();
    let page: HostHistoryPage;
    try {
      page = await client.call('history.read', {
        sessionId,
        ...(around ? { around, limit: 30 } : { limit: 150, ...(cursor ? { cursor } : {}) }),
      });
    } catch (error) {
      if (this.client !== client) throw new Error('Runtime changed while reading Session history.');
      if (isHostError(error, 'resync_required')) {
        getDiagnosticsLogger()?.warn('session-history', 'read_data_changed', undefined, {
          continuation: cursor !== undefined,
          located: around !== undefined,
        });
        return { outcome: 'data_changed' };
      }
      if (isHostError(error, 'not_found')) return { outcome: 'ready', page: null };
      throw error;
    }
    if (this.client !== client) throw new Error('Runtime changed while reading Session history.');
    const readAt = performance.now();
    const items = await projectProductItems(
      sessionId,
      page.items,
      [],
      this.productBlobReader(client, sessionId),
    );
    getDiagnosticsLogger()?.debug('session-history', 'page_read', undefined, {
      items: items.length,
      sdkReadMs: Math.round(readAt - startedAt),
      projectMs: Math.round(performance.now() - readAt),
    });
    return { outcome: 'ready', page: { ...page, items } };
  }

  async sessionGoal(sessionId: string, command: SessionGoalCommand) {
    const { kodaxHost } = await import('./host.js');
    const local = kodaxHost.get(sessionId);
    if (local)
      await this.ensureSession({
        sessionId,
        projectRoot: local.projectRoot,
        surface: local.surface,
        ephemeral: local.ephemeral ?? false,
      });
    const client = await this.requireClient();
    await this.assertHostSession(client, sessionId);
    const requestId = randomUUID();
    switch (command.action) {
      case 'read':
        return (await client.call('session.goal.get', { sessionId })).goal ?? null;
      case 'clear':
        await client.call('session.goal.clear', { requestId, sessionId });
        return null;
      case 'create':
        return (
          await client.call('session.goal.create', {
            requestId,
            sessionId,
            objective: command.objective,
            ...(command.tokenBudget !== undefined ? { tokenBudget: command.tokenBudget } : {}),
          })
        ).goal;
      case 'update':
        return (
          await client.call('session.goal.update', {
            requestId,
            sessionId,
            ...(command.objective !== undefined ? { objective: command.objective } : {}),
            ...(command.tokenBudget !== undefined ? { tokenBudget: command.tokenBudget } : {}),
          })
        ).goal;
      case 'resume':
        return (
          await client.call('session.goal.resume', {
            requestId,
            sessionId,
            ...(command.tokenBudget !== undefined ? { tokenBudget: command.tokenBudget } : {}),
          })
        ).goal;
      case 'pause':
        return (await client.call('session.goal.pause', { requestId, sessionId })).goal;
    }
  }

  async readWorkMode(sessionId: string) {
    const client = await this.requireClient();
    await this.assertHostSession(client, sessionId);
    return readSessionWorkMode(client, sessionId);
  }

  async updateWorkMode(input: ChannelInput<'session.setWorkMode'>) {
    const client = await this.requireClient();
    await this.assertHostSession(client, input.sessionId);
    this.assertPartnerWorkMode(input.sessionId, input.workMode);
    const result = await setSessionWorkMode(
      client,
      input.sessionId,
      input.workMode,
      input.expectedRevision,
    );
    if (this.client !== client)
      throw new Error('Host changed while setting work mode; refresh the Session.');
    const draft = this.unsentDrafts.get(input.sessionId);
    if (draft) this.unsentDrafts.set(input.sessionId, { ...draft, workMode: input.workMode });
    if (!this.observations.has(input.sessionId))
      this.projectionController.removeSessionLive(input.sessionId);
    this.push('session.liveInvalidated', {
      sessionId: input.sessionId,
      runtimeId: client.handshake.host.id,
      reason: 'settings_changed',
      message: 'Session work mode changed; refresh the Host settings.',
    });
    return result;
  }

  async updateToolMode(input: ChannelInput<'session.setToolMode'>) {
    const client = await this.requireClient();
    await this.assertHostSession(client, input.sessionId);
    const result = await setSessionToolMode(
      client,
      input.sessionId,
      input.toolMode,
      input.expectedRevision,
    );
    if (this.client !== client)
      throw new Error('Host changed while setting tool mode; refresh the Session.');
    const draft = this.unsentDrafts.get(input.sessionId);
    if (draft) this.unsentDrafts.set(input.sessionId, { ...draft, toolMode: input.toolMode });
    if (!this.observations.has(input.sessionId))
      this.projectionController.removeSessionLive(input.sessionId);
    this.push('session.liveInvalidated', {
      sessionId: input.sessionId,
      runtimeId: client.handshake.host.id,
      reason: 'settings_changed',
      message: 'Session tool mode changed; refresh the Host settings.',
    });
    return result;
  }

  private assertPartnerWorkMode(sessionId: string, workMode: HostSettingsPatch['workMode']): void {
    if (
      this.sessionSurfaces.get(sessionId) === 'partner' &&
      workMode !== undefined &&
      workMode !== 'agent'
    )
      throw Object.assign(new Error('Partner Sessions use Agent work mode.'), {
        code: 'invalid_input',
      });
  }

  /** One chunk of an item's full text, input or saved output (`item.read`). */
  async readProductItem(
    input: ChannelInput<'session.productItem'>,
  ): Promise<ChannelOutput<'session.productItem'>> {
    const client = await this.requireClient();
    await this.assertPersistedSessionIdentityIfChanged(input.sessionId);
    try {
      const chunk = await client.call('item.read', {
        sessionId: input.sessionId,
        itemId: input.itemId,
        part: input.part,
        ...(input.cursor !== undefined ? { cursor: input.cursor } : {}),
      });
      if (this.client !== client) throw new Error('Runtime changed while reading Session item.');
      return {
        text: chunk.text,
        total: chunk.total,
        ...(chunk.nextCursor !== undefined ? { nextCursor: chunk.nextCursor } : {}),
      };
    } catch (error) {
      if (isHostError(error, 'resync_required')) return { changed: true };
      if (isHostError(error, 'not_found')) return null;
      throw error;
    }
  }

  async searchProductHistory(
    sessionId: string,
    query: string,
  ): Promise<ChannelOutput<'session.productSearch'>> {
    const client = await this.requireClient();
    await this.assertPersistedSessionIdentityIfChanged(sessionId);
    const { items } = await client.call('history.search', { sessionId, query });
    if (this.client !== client) throw new Error('Runtime changed while searching Session history.');
    return {
      hits: items.map(({ itemId, role, at, snippet }) => ({
        itemId,
        role: role === 'user' ? ('user' as const) : ('assistant' as const),
        ...(at !== undefined ? { at } : {}),
        snippet,
      })),
    };
  }

  private async replaceProductView(
    state: RuntimeSessionObservationState,
    view: HostView,
    epoch: string,
  ): Promise<void> {
    if (view.session.id !== state.sessionId)
      throw new Error('SDK view belongs to another Session.');
    const previous = this.productViews.get(state.sessionId);
    const hostId = state.client.handshake.host.id;
    const activity = toProductActivity(view.activity);
    const items = await projectProductItems(
      state.sessionId,
      view.items,
      previous?.runtimeId === hostId ? previous.items : [],
      this.productBlobReader(state.client, state.sessionId),
    );
    if (this.client !== state.client || this.observations.get(state.sessionId) !== state) return;
    if (
      (view.session.messageCount ?? 0) > 0 ||
      view.items.some((item) => item.type === 'user' && item.state === 'settled')
    ) {
      this.unsentDrafts.delete(state.sessionId);
      this.submittedDrafts.delete(state.sessionId);
    }
    if (
      previous?.runtimeId !== hostId ||
      previous.epoch !== epoch ||
      !isDeepStrictEqual(previous.items, items) ||
      !isDeepStrictEqual(previous.activity, activity)
    ) {
      const next = {
        sessionId: state.sessionId,
        runtimeId: hostId,
        epoch,
        revision: (previous?.revision ?? 0) + 1,
        ...(activity ? { activity } : {}),
        items,
      };
      this.productViews.set(state.sessionId, next);
      this.push('session.productChanged', next);
    }
    await this.reconcileInputObservationDemands(state, view);
  }

  /** Image bytes come only from a blob the Host named on an item, never from a renderer path. */
  private productBlobReader(client: KodaXHostClient<'local'>, sessionId: string): HostBlobReader {
    return async (blobId, cursor) => {
      if (this.client !== client || this.state !== 'ready')
        throw new Error('Image belongs to a previous Host.');
      await this.assertPersistedSessionIdentityIfChanged(sessionId);
      const chunk = await client.call('blob.read', {
        sessionId,
        blobId,
        ...(cursor !== undefined ? { cursor } : {}),
      });
      if (this.client !== client || this.state !== 'ready')
        throw new Error('Host changed while reading an image.');
      return chunk;
    };
  }

  private async readObservedSessionLiveSnapshot(
    sessionId: string,
  ): Promise<SpaceSessionLiveProjectionT> {
    await this.assertPersistedSessionIdentityIfChanged(sessionId);
    const opening = this.observationPromises.get(sessionId);
    const current = this.observations.get(sessionId);
    if (opening) {
      await opening;
    } else if (current?.client !== this.client || this.state !== 'ready') {
      const cached = this.cachedSessionLiveSnapshot(sessionId);
      if (cached !== undefined) return cached;
      this.desiredObservations.add(sessionId);
      await this.startObservation(sessionId);
    }
    const installed = this.observations.get(sessionId);
    const pending = installed?.productViewQueue;
    if (pending !== undefined) await pending;
    const snapshot = this.projectionController.sessionLiveSnapshot(sessionId);
    if (installed !== undefined && installed.productViewQueue === pending) {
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
    if (
      this.hostDocumentAuthoritative &&
      this.hostDocument !== undefined &&
      this.state === 'ready'
    ) {
      this.scheduleProfileRefresh(this.currentProfileCursor(), { reuseHostDocument: true });
      return;
    }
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
    if (this.state !== 'ready' || this.client?.handshake.host.id !== cached.cursor.runtimeId) {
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

  /**
   * Retire long-lived Session and Actor observers once the authoritative projection is quiescent.
   * Keeping terminal Sessions in desiredObservations makes every reconnect rebuild their reducers
   * serially and leaves one Actor long-poll per historical Session running forever.
   */
  private retireObservationIfQuiescent(sessionId: string): boolean {
    const state = this.observations.get(sessionId);
    const frame = state?.frame;
    if (
      !state ||
      !frame ||
      this.foregroundObservationSessionId === sessionId ||
      this.activeRuns.has(sessionId) ||
      this.pendingRunAdmissionsBySession.has(sessionId) ||
      this.acceptedInputObservationDemands.has(sessionId)
    )
      return false;
    const { live, view } = frame;
    if (
      live.activeRun !== undefined ||
      live.queuedRuns.length > 0 ||
      live.queuedInputs.some((input) => input.state === 'queued' || input.state === 'delivering') ||
      live.interactions.some((interaction) => interaction.state === 'pending') ||
      view.activity?.compacting === true ||
      view.workflows.some((workflow) => !isTerminalWorkflowStatus(workflow.status)) ||
      (this.localCompactionCallsBySession.get(sessionId) ?? 0) > 0
    ) {
      return false;
    }
    this.desiredObservations.delete(sessionId);
    this.closeObservationState(state);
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
      const pending = state.productViewQueue;
      await pending;
      if (this.observations.get(sessionId) !== state) return false;
      if (state.productViewQueue !== pending) continue;
      return this.retireObservationIfQuiescent(sessionId);
    }
  }

  async actorTreeSnapshot(sessionId: string): Promise<AgentActorTreeSnapshotT> {
    const client = await this.requireClient();
    const existing = this.actorSnapshotPromises.get(sessionId);
    if (existing?.client === client) return existing.promise;
    const token = Symbol(sessionId);
    const pending = this.readActorTreeSnapshot(client, sessionId).finally(() => {
      if (this.actorSnapshotPromises.get(sessionId)?.token === token) {
        this.actorSnapshotPromises.delete(sessionId);
      }
    });
    this.actorSnapshotPromises.set(sessionId, { client, token, promise: pending });
    return pending;
  }

  private async readActorTreeSnapshot(
    initialClient: KodaXHostClient<'local'>,
    sessionId: string,
  ): Promise<AgentActorTreeSnapshotT> {
    let client = initialClient;
    await this.assertHostSession(client, sessionId, {
      signal: AbortSignal.timeout(RUNTIME_READ_TIMEOUT_MS),
    });
    await this.ensureObserved(sessionId);
    client = await this.requireClient();
    await this.assertHostSession(client, sessionId, {
      signal: AbortSignal.timeout(RUNTIME_READ_TIMEOUT_MS),
    });
    try {
      const state = await this.ensureActorObserved(client, sessionId);
      const snapshot = state.observer.current() ?? (await state.observer.refreshNow());
      if (!snapshot) {
        throw new Error(`Coder daemon did not return an Agent Actor snapshot for ${sessionId}.`);
      }
      if (
        this.client !== client ||
        this.state !== 'ready' ||
        this.actorObservations.get(sessionId) !== state
      ) {
        throw new Error('Coder daemon connection changed while reading Agent Actor snapshot.');
      }
      return snapshot;
    } finally {
      await this.retireObservationWhenSettled(sessionId);
    }
  }

  private async openObservation(
    sessionId: string,
    options: {
      readonly attachedClient?: KodaXHostClient<'local'>;
      readonly trustPersistedOwnership?: boolean;
    } = {},
  ): Promise<void> {
    if (!options.trustPersistedOwnership) {
      await this.assertPersistedSessionIdentity(sessionId);
    }
    const client = options.attachedClient ?? (await this.requireClient());
    if (this.client !== client || this.state !== 'ready') {
      throw new Error('Coder daemon connection changed before session observation.');
    }
    if (!this.desiredObservations.has(sessionId)) return;
    const state: RuntimeSessionObservationState = {
      sessionId,
      client,
      closed: false,
      activeRunId: undefined,
      runFacts: new Map(),
      runFactKeys: new Map(),
      settingsRevision: 0,
      productViewQueue: Promise.resolve(),
      settingsSync: Promise.resolve(),
      workflowKeys: new Map(),
      workflowsInitialized: false,
      workflowSyncQueue: Promise.resolve(),
    };
    this.observations.set(sessionId, state);
    const installed = (): boolean => {
      if (this.client !== client)
        throw new Error('Coder daemon connection changed during session observation.');
      return this.observations.get(sessionId) === state;
    };
    try {
      state.observation = await this.openSerially(client, async () =>
        client.observeSession(sessionId, {
          onView: (view, change) => this.receiveView(state, view, change),
          onClosed: (reason) => {
            if (this.client !== client || this.observations.get(sessionId) !== state) return;
            if (this.rollbackInProgress) return;
            void this.handleObservationInvalidation(state, {
              code: 'observation_invalidated',
              reason: 'delivery_failed',
              runtimeId: client.handshake.host.id,
              message: reason || 'Session view is unavailable.',
            }).catch((error: unknown) =>
              getDiagnosticsLogger()?.warn(
                'runtime-host',
                'observation_recovery_failed',
                undefined,
                {
                  sessionId,
                  error: sanitizeDiagnosticError(error),
                },
              ),
            );
          },
        }),
      );
      if (state.closed) state.observation.close();
      if (!installed()) return;
      if (!options.trustPersistedOwnership) await this.assertPersistedSessionIdentity(sessionId);
      await state.productViewQueue;
      if (!installed()) return;
      if (!state.frame) throw new Error(`The Host gave no view of Session ${sessionId}.`);
    } catch (error) {
      if (this.observations.get(sessionId) === state) this.observations.delete(sessionId);
      this.closeObservationState(state);
      throw error;
    }
    this.publishSessionStatistics(sessionId);
    void this.resumeSessionLeases(state, state.frame.view).catch((error: unknown) => {
      if (this.client !== client || this.state !== 'ready') return;
      getDiagnosticsLogger()?.warn('runtime-host', 'session_lease_resume_failed', undefined, {
        sessionId,
        error: sanitizeDiagnosticError(error),
      });
    });
    void this.ensureActorObserved(client, sessionId).catch((error: unknown) => {
      getDiagnosticsLogger()?.warn('runtime-host', 'actor_observation_failed', undefined, {
        sessionId,
        error: sanitizeDiagnosticError(error),
      });
    });
  }

  /** Each caller gets its own outcome; one failed open does not block the next Session. */
  private openSerially<T>(client: KodaXHostClient<'local'>, open: () => Promise<T>): Promise<T> {
    const previous = this.observationOpenQueues.get(client) ?? Promise.resolve();
    const pending = previous.then(() => {
      if (this.client !== client || this.state !== 'ready')
        throw new Error('Coder daemon connection changed before session observation.');
      return open();
    });
    this.observationOpenQueues.set(
      client,
      pending.then(
        () => undefined,
        () => undefined,
      ),
    );
    return pending;
  }

  private closeObservationState(state: RuntimeSessionObservationState): void {
    state.closed = true;
    state.observation?.close();
  }

  private isObserving(state: RuntimeSessionObservationState): boolean {
    return (
      !state.closed &&
      this.client === state.client &&
      this.state === 'ready' &&
      this.observations.get(state.sessionId) === state
    );
  }

  private receiveView(
    state: RuntimeSessionObservationState,
    view: HostView,
    change: { readonly epoch: string; readonly reset: boolean },
  ): void {
    if (!this.isObserving(state)) return;
    state.productView = { view, epoch: change.epoch };
    state.activeRunId = activeViewRunId(view.runs);
    const trackedRunId = this.activeRuns.get(state.sessionId);
    if (
      trackedRunId !== undefined &&
      view.runs.some((run) => run.id === trackedRunId && ENDED_RUN_PHASES.has(run.phase))
    ) {
      this.activeRuns.delete(state.sessionId);
    }
    if (!isDeepStrictEqual(view.settings, state.viewSettings)) {
      state.viewSettings = view.settings;
      state.settingsRevision += 1;
      this.syncSpaceSessionSettings(state);
    }
    this.queueViewCommit(state, () => this.commitView(state, view, change.epoch, change.reset));
  }

  private queueViewCommit(
    state: RuntimeSessionObservationState,
    commit: () => Promise<void>,
  ): void {
    const tail = state.productViewQueue.then(commit, commit);
    state.productViewQueue = tail;
    tail.catch((error: unknown) => {
      if (!this.isObserving(state)) return;
      this.lastError = sanitizeDiagnosticError(error);
      void this.handleObservationInvalidation(state, {
        code: 'observation_invalidated',
        reason: 'delivery_failed',
        runtimeId: state.client.handshake.host.id,
        message: this.lastError,
      }).catch((recoveryError: unknown) =>
        getDiagnosticsLogger()?.warn('runtime-host', 'observation_recovery_failed', undefined, {
          sessionId: state.sessionId,
          error: sanitizeDiagnosticError(recoveryError),
        }),
      );
    });
  }

  /** Commits the last committed view again, after a fact the view does not carry changed. */
  private recommitView(state: RuntimeSessionObservationState): void {
    this.queueViewCommit(state, async () => {
      const frame = state.frame;
      if (frame) await this.commitView(state, frame.view, frame.epoch, false);
    });
  }

  /** Reads a Run again on the next commit: a Stop changes what only `run.get` shows. */
  private refreshObservedRun(sessionId: string, runId: string): void {
    const state = this.observations.get(sessionId);
    if (!state || !this.isObserving(state)) return;
    state.runFactKeys.delete(runId);
    this.recommitView(state);
  }

  private async commitView(
    state: RuntimeSessionObservationState,
    view: HostView,
    epoch: string,
    reset: boolean,
  ): Promise<void> {
    if (!this.isObserving(state)) return;
    await this.readRunFacts(state, view);
    if (!this.isObserving(state)) return;
    await this.reconcileQueuedWikiSnapshots(state, view);
    if (!this.isObserving(state)) return;
    state.productQueue = toProductQueue(view.queue, (code) =>
      getDiagnosticsLogger()?.warn('runtime-host', 'queued_input_unknown_admission', undefined, {
        sessionId: state.sessionId,
        code,
      }),
    );
    const previous = state.frame;
    const changes = this.commitLive(state, view, epoch, reset);
    await this.replaceProductView(state, view, epoch);
    if (!this.isObserving(state)) return;
    this.syncObservedWorkflows(state, view, reset);
    this.scheduleQueuedInputRecovery(state);
    const workChanged =
      changes.some((change) => PROFILE_DOMAINS.has(change.domain)) ||
      (previous?.view.activity?.compacting === true && view.activity?.compacting !== true) ||
      (previous?.view.workflows.some((workflow) => !isTerminalWorkflowStatus(workflow.status)) ===
        true &&
        !view.workflows.some((workflow) => !isTerminalWorkflowStatus(workflow.status)));
    if (previous && workChanged) this.retireObservationIfQuiescent(state.sessionId);
  }

  /** `run.get` for the working Run and the last one, read again only when the view shows a change. */
  private async readRunFacts(state: RuntimeSessionObservationState, view: HostView): Promise<void> {
    const wanted = new Map<string, string>();
    const working = view.runs.find((run) => run.id === activeViewRunId(view.runs));
    if (working) wanted.set(working.id, JSON.stringify(working));
    const last = view.session.lastRun;
    if (last) wanted.set(last.id, JSON.stringify(last));
    for (const runId of [...state.runFacts.keys()])
      if (!wanted.has(runId)) state.runFacts.delete(runId);
    for (const runId of [...state.runFactKeys.keys()])
      if (!wanted.has(runId)) state.runFactKeys.delete(runId);
    const stale = [...wanted].filter(([runId, key]) => state.runFactKeys.get(runId) !== key);
    if (stale.length === 0) return;
    const answers = await Promise.all(
      stale.map(async ([runId]) => {
        try {
          return (await state.client.call('run.get', { runId })).run;
        } catch (error) {
          if (isHostError(error, 'not_found')) return undefined;
          throw error;
        }
      }),
    );
    stale.forEach(([runId, key], index) => {
      const run = answers[index];
      if (run && run.sessionId !== state.sessionId)
        throw new Error('The Host returned a Run of a different Session.');
      if (run) state.runFacts.set(runId, run);
      state.runFactKeys.set(runId, key);
    });
  }

  /** Projects the view, sends the live changes, refreshes Session facts and keeps the frame. */
  private commitLive(
    state: RuntimeSessionObservationState,
    view: HostView,
    epoch: string,
    reset: boolean,
  ): readonly LiveChange[] {
    const { sessionId } = state;
    const runtimeId = state.client.handshake.host.id;
    const live: LiveBody = projectLiveView({
      sessionId,
      view,
      runs: state.runFacts,
      queue: state.productQueue ?? [],
      inputRecovery: state.inputRecovery,
      settingsRevision: state.settingsRevision,
    });
    const previous = state.frame;
    const changes = previous ? liveViewChanges(previous.live, live) : [];
    const base = previous?.revision ?? this.previousLiveProjectionRevision(sessionId, runtimeId);
    const revision = base + (previous ? changes.length : 1);
    const cursor = { runtimeId, seq: revision, sessionId };
    if (revision !== base) {
      const projection = {
        sessionId,
        projectionRevision: revision,
        cursor,
        transcriptRevision: epoch,
        ...live,
      };
      if (!this.projectionController.replaceSessionLive(projection)) {
        if (!previous) throw new Error(`Runtime rejected the live projection of ${sessionId}.`);
        return [];
      }
      this.recordLiveProjectionRevision(projection);
    }
    changes.forEach((change, index) =>
      this.push('session.liveChanged', {
        sessionId,
        baseProjectionRevision: base + index,
        projectionRevision: base + index + 1,
        cursor: { ...cursor, seq: base + index + 1 },
        change,
      }),
    );
    state.frame = { view, live, epoch, revision };
    if (previous && !reset) this.refreshSessionFacts(sessionId, previous, state.frame);
    if (
      !this.hostDocumentAuthoritative &&
      changes.some((change) => PROFILE_DOMAINS.has(change.domain))
    )
      this.scheduleProfileRefresh(this.currentProfileCursor());
    this.updateChildLive(sessionId, view);
    return changes;
  }

  /** Keeps cached Session metadata and statistics in step with the Product view. */
  private refreshSessionFacts(
    sessionId: string,
    previous: CommittedFrame,
    next: CommittedFrame,
  ): void {
    // The SDK view carries the compaction boundary as an item; only cached metadata is stale.
    const seen = new Set(previous.view.items.map((item) => item.id));
    if (next.view.items.some((item) => item.notice?.kind === 'compaction' && !seen.has(item.id)))
      invalidatePersistedSessionCache(sessionId);
    const ended = next.live.lastTerminalRun;
    const runEnded = ended !== undefined && ended.runId !== previous.live.lastTerminalRun?.runId;
    const [before, after] = [previous.view.activity, next.view.activity];
    const compacted = before?.compacting && !after?.compacting;
    const counted = !isDeepStrictEqual(
      [before?.context, before?.usage],
      [after?.context, after?.usage],
    );
    if (runEnded || compacted || counted) this.publishSessionStatistics(sessionId);
  }

  private updateChildLive(sessionId: string, view: HostView): void {
    const children = viewChildLive(view);
    if (isDeepStrictEqual(children, this.childAgentLive.get(sessionId) ?? [])) return;
    this.childAgentLive.set(sessionId, children);
    this.push('agent.childLive.changed', { sessionId, children });
  }

  private async handleObservationInvalidation(
    state: RuntimeSessionObservationState,
    invalidation: HostObservationInvalidation,
  ): Promise<void> {
    if (this.observations.get(state.sessionId) !== state) return;
    const invalidationMessage =
      sanitizeDiagnosticError(invalidation.message) ||
      'The Runtime observation must be rebuilt from a fresh snapshot.';
    console.warn(
      `[runtime] observation invalidated for ${state.sessionId} (${invalidation.reason}): ${invalidationMessage}`,
    );
    this.observations.delete(state.sessionId);
    this.closeObservationState(state);
    this.stopActorObservation(state.sessionId);
    this.projectionController.removeSessionLive(state.sessionId);
    if (state.workflowKeys.size > 0) this.push('workflow.observation', { status: 'recovering' });

    this.push('session.liveInvalidated', {
      sessionId: state.sessionId,
      runtimeId: invalidation.runtimeId,
      reason: invalidation.reason,
      message: invalidationMessage,
    });

    let resyncError: unknown;
    if (
      this.desiredObservations.has(state.sessionId) &&
      this.client === state.client &&
      this.state === 'ready'
    ) {
      try {
        const existing = this.observationPromises.get(state.sessionId);
        if (existing) {
          await existing;
        }
        if (!this.observations.has(state.sessionId)) {
          const pending = this.openObservation(state.sessionId, {
            attachedClient: state.client,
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
    client: KodaXHostClient<'local'>,
    sessionId: string,
  ): Promise<RuntimeActorObservationState> {
    const existing = this.actorObservations.get(sessionId);
    if (existing?.client === client) {
      await existing.ready;
      return existing;
    }
    this.stopActorObservation(sessionId);

    let state: RuntimeActorObservationState;
    const observer = new RuntimeAgentTreeObserver({
      runtimeId: client.handshake.host.id,
      sessionId,
      source: {
        tree: async (id) => client.call('actor.tree', { sessionId: id }),
        wait: async (id, afterSequence, timeoutMs, options) => {
          const result = await client.call(
            'actor.wait',
            {
              sessionId: id,
              ...(afterSequence !== undefined ? { afterSequence } : {}),
              ...(timeoutMs !== undefined ? { timeoutMs } : {}),
            },
            options?.signal ? { signal: options.signal } : undefined,
          );
          return result.event;
        },
      },
      onSnapshot: (snapshot) => {
        if (
          this.actorObservations.get(sessionId) !== state ||
          this.client !== client ||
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
      shouldRetry: (error) =>
        !isSessionMissing(error) &&
        !isHostError(error, 'method_not_found') &&
        this.state !== 'closed',
      onError: (error, consecutiveFailures, retryDelayMs) => {
        if (consecutiveFailures !== 1 && consecutiveFailures % 10 !== 0) return;
        console.warn(
          `[runtime] Agent Actor observation for ${sessionId} failed ` +
            `(attempt ${consecutiveFailures}, retry ${retryDelayMs}ms): ` +
            sanitizeDiagnosticError(error),
        );
      },
    });
    const ready = Promise.resolve()
      .then(() => observer.start())
      .then(() => undefined);
    state = { client, observer, ready };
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

  private async resumeSessionLeases(
    state: RuntimeSessionObservationState,
    view: HostView,
  ): Promise<void> {
    const { client, sessionId } = state;
    const current = () => this.client === client && this.observations.get(sessionId) === state;
    const inputIds = new Set(view.queue.map((input) => input.id));
    for (const { id } of view.runs.filter((run) => !ENDED_RUN_PHASES.has(run.phase))) {
      const { run } = await client.call('run.get', { runId: id });
      if (run.inputId !== undefined && run.outcome === undefined) inputIds.add(run.inputId);
    }
    for (const inputId of inputIds) {
      if (!current()) return;
      try {
        const recorded = await this.recordedHostInputLeases(client, sessionId, inputId);
        if (recorded && current()) await this.adoptHostInputLeases(client, sessionId, recorded);
      } catch (error) {
        if (!current()) return;
        getDiagnosticsLogger()?.warn('runtime-host', 'input_lease_resume_failed', undefined, {
          sessionId,
          inputId,
          error: sanitizeDiagnosticError(error),
        });
      }
    }
  }

  /** Copies the Session's own v2 settings into Space's Session, one copy at a time. */
  private syncSpaceSessionSettings(state: RuntimeSessionObservationState): void {
    const sync = () => this.copyHostSessionSettings(state);
    state.settingsSync = state.settingsSync.then(sync, sync);
    void state.settingsSync.catch((error: unknown) => {
      if (this.client !== state.client || this.state !== 'ready') return;
      getDiagnosticsLogger()?.warn('runtime-host', 'session_settings_sync_failed', undefined, {
        sessionId: state.sessionId,
        error: sanitizeDiagnosticError(error),
      });
    });
  }

  /** Each Host revision is copied once; an older read never lands after a newer one. */
  private async copyHostSessionSettings(state: RuntimeSessionObservationState): Promise<void> {
    const { client, sessionId } = state;
    const isCurrent = (): boolean =>
      this.client === client &&
      this.state === 'ready' &&
      this.observations.get(sessionId) === state;
    if (!isCurrent()) return;
    const { settings, revision } = await client.call('session.settings.get', { sessionId });
    if (!isCurrent() || revision === state.syncedSettingsRevision) return;
    const { kodaxHost, resolveEffectiveProviderModel } = await import('./host.js');
    const session = kodaxHost.get(sessionId);
    if (!session || !isCurrent()) return;
    const previousProvider = session.provider;
    if (settings.provider) session.provider = settings.provider;
    if (settings.model?.trim()) {
      session.model = resolveEffectiveProviderModel(session.provider, settings.model);
    } else if (session.provider !== previousProvider) {
      session.model = resolveEffectiveProviderModel(session.provider, undefined);
    }
    const effortMode = effortToReasoningMode(settings.effort);
    if (effortMode !== undefined) session.reasoningMode = effortMode;
    if (settings.permissionMode) session.permissionMode = settings.permissionMode;
    state.syncedSettingsRevision = revision;
    await kodaxHost.persistRuntime(sessionId);
  }

  private setInputRecovery(
    state: RuntimeSessionObservationState,
    inputId: string,
    status: 'restoring' | 'ready' | 'unavailable' | 'blocked',
  ): void {
    if (this.client !== state.client || this.observations.get(state.sessionId) !== state) return;
    state.inputRecovery ??= new Map();
    state.inputRecovery.set(inputId, status);
    this.recommitView(state);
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
      this.client !== state.client ||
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
    const job = { client: state.client, state, dirty: false, task: Promise.resolve() };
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
    const client = state.client;
    const current = () =>
      this.client === client &&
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
      const fact = await this.hostInputFact(client, state.sessionId, inputId);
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
      const session = await this.assertHostSession(client, state.sessionId);
      const projectRoot = session.workspaceRoot ?? session.gitRoot;
      if (!current() || !projectRoot) return;
      await this.ensureExecutionSession(state.sessionId, projectRoot);
      if (!current()) return;
      await this.acceptProductIntent(client, original, true, current);
      if (current()) this.setInputRecovery(state, inputId, 'ready');
    } catch (error) {
      if (current()) {
        this.setInputRecovery(state, inputId, 'blocked');
        console.warn('[runtime] queued input remains pending:', sanitizeDiagnosticError(error));
      }
    }
  }

  private async readCapturedInputAuthorization(
    client: KodaXHostClient<'local'>,
    sessionId: string,
    inputId: string,
  ) {
    if (!this.productClientInstanceId) throw new Error('Main client identity is unavailable.');
    return this.inputAuthorizationStore.read(
      client.handshake.host.id,
      this.productClientInstanceId,
      sessionId,
      inputId,
    );
  }

  private async captureInputAuthorization(
    client: KodaXHostClient<'local'>,
    sessionId: string,
    inputId: string,
    authorization: NonNullable<Awaited<ReturnType<KodaXClientHostAuthorization>>>,
  ) {
    if (!this.productClientInstanceId) throw new Error('Main client identity is unavailable.');
    await this.inputAuthorizationStore.capture(
      client.handshake.host.id,
      this.productClientInstanceId,
      { sessionId, inputId, authorization },
    );
  }

  async startManagedRun(input: SpaceRuntimeStartRunInput): Promise<SpaceRuntimeRunHandle> {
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

  private async syncRepoIntelligencePolicy(
    sessionId: string,
  ): Promise<WikiSessionSettingsSnapshot | undefined> {
    const fields = await repoIntelSessionFields();
    await this.ensureObserved(sessionId);
    return this.updateSessionSettingsCapturing(sessionId, fields);
  }

  async inspectRepoIntelligence(sessionId: string, prewarm = false) {
    const client = await this.requireClient();
    await this.assertHostSession(client, sessionId);
    if (prewarm) await this.syncRepoIntelligencePolicy(sessionId);
    const status = prewarm
      ? await client.call('repo.intelligence.prewarm', { requestId: randomUUID(), sessionId })
      : await client.call('repo.intelligence.inspect', { sessionId });
    if (this.client !== client)
      throw new Error('Repository diagnostics belong to another Host or Session.');
    return projectHostRepoIntelligence(status, {
      runtimeId: client.handshake.host.id,
      sessionId,
    });
  }

  private async admitManagedRun(input: SpaceRuntimeStartRunInput): Promise<SpaceRuntimeRunHandle> {
    const client = await this.requireClient();
    this.assertCanStartWork(client);
    await this.ensureObserved(input.sessionId);
    const items =
      input.input === undefined ? [] : Array.isArray(input.input) ? input.input : [input.input];
    const initialSettings = await this.syncRepoIntelligencePolicy(input.sessionId);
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
    const request = input.handoff
      ? {
          kind: 'skill' as const,
          handoff: input.handoff,
          input: { sessionId: input.sessionId, inputId, text },
        }
      : tool
        ? {
            kind: 'tool' as const,
            input: {
              sessionId: input.sessionId,
              inputId,
              name: tool.name,
              input: (tool.input ?? {}) as Record<string, unknown>,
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
    return this.trackManagedRun(
      client,
      input.sessionId,
      await this.startHostRun(client, request, initialSettings),
    );
  }

  /** Starts a Run on the v2 Host and answers its id; a Partner Session's under its preset. */
  private async startHostRun(
    client: KodaXHostClient<'local'>,
    request:
      | {
          readonly kind: 'tool';
          readonly input: {
            sessionId: string;
            inputId: string;
            name: string;
            input: Record<string, unknown>;
            rawInput: string;
          };
        }
      | { readonly kind: 'input'; readonly input: ClientSubmitInput }
      | {
          readonly kind: 'skill';
          readonly handoff: SkillHandoff;
          readonly input: { sessionId: string; inputId: string; text: string };
        },
    initialSettings?: WikiSessionSettingsSnapshot,
  ): Promise<string> {
    const { sessionId, inputId } = request.input;
    if (request.kind !== 'skill') await ensureSpaceBuiltinSkillsOnHost(client, this.profileRoot);
    const {
      leases: inputLeases,
      settingsSnapshot,
      partner: resolvedPartner,
    } = await this.hostInputLeasesWithContext(
      client,
      sessionId,
      inputId,
      undefined,
      initialSettings,
    );
    const leases = runLeases(inputLeases);
    if (request.kind === 'skill') {
      // A policy replacement here could erase restrictions set after confirmation.
      if (this.client !== client || this.state !== 'ready')
        throw new Error('Skill connection changed');
      return submitExactSkill(request.handoff, client, {
        sessionId,
        requestId: inputId,
        text: request.input.text,
        delivery: 'immediate',
        leases,
      });
    }
    const { partner, prepared, projectRoot } = await this.applySessionPolicyAndWikis(
      client,
      sessionId,
      settingsSnapshot?.settings.provider,
      undefined,
      {
        ...(resolvedPartner !== undefined ? { partner: resolvedPartner } : {}),
        ...(settingsSnapshot !== undefined ? { initialSettings: settingsSnapshot } : {}),
      },
    );
    const promptSummary = request.kind === 'tool' ? request.input.rawInput : request.input.text;
    let pendingSnapshot: PendingWikiRunSnapshot | null = null;
    if (projectRoot && prepared) {
      pendingSnapshot = await this.wikiSync.beginRunSnapshots({
        sessionId,
        projectRoot,
        prepared,
        inputId,
        promptSummary,
      });
    }
    let runId: string | undefined;
    if (request.kind === 'tool') {
      this.assertCanStartWork(client);
      const { run } = await client.call('run.startTool', {
        requestId: inputId,
        sessionId,
        tool: request.input.name,
        input: request.input.input,
        text: request.input.rawInput,
        leases,
      });
      runId = run.id;
    } else {
      const attachments = localAttachments(request.input.inputArtifacts);
      const prompt = partner
        ? await this.partnerInputPrompt(client, sessionId, request.input.text)
        : undefined;
      this.assertCanStartWork(client);
      const { input: accepted } = await client.call('input.submit', {
        requestId: inputId,
        sessionId,
        text: request.input.text,
        delivery: 'immediate',
        ...(attachments.length ? { localAttachments: attachments } : {}),
        ...(prompt ? { prompt } : {}),
        leases,
      });
      runId = accepted.runId;
    }
    if (!runId) throw new Error('Immediate product input did not return an admitted Run.');
    if (request.kind === 'input') this.submittedDrafts.add(sessionId);
    if (pendingSnapshot) {
      this.wikiSync.attachRunSnapshot(runId, pendingSnapshot);
    }
    return runId;
  }

  private trackManagedRun(
    client: KodaXHostClient<'local'>,
    sessionId: string,
    runId: string,
  ): SpaceRuntimeRunHandle {
    this.spaceOwnedRunIds.add(runId);
    this.activeRuns.set(sessionId, runId);
    this.trackedWikiRunWaits.add(runId);
    const result = this.waitForRunOutcome(client, sessionId, runId).finally(() => {
      this.trackedWikiRunWaits.delete(runId);
      this.wikiSync.discardRunSnapshot(runId);
      if (this.activeRuns.get(sessionId) === runId) this.activeRuns.delete(sessionId);
      this.retireObservationIfQuiescent(sessionId);
    });
    void result.catch(() => undefined);
    return { runId, sessionId, result };
  }

  private startWikiRunOutcomeWait(
    client: KodaXHostClient<'local'>,
    sessionId: string,
    runId: string,
  ): void {
    if (this.trackedWikiRunWaits.has(runId)) return;
    this.trackedWikiRunWaits.add(runId);
    void this.waitForRunOutcome(client, sessionId, runId)
      .catch(() => undefined)
      .finally(() => {
        this.trackedWikiRunWaits.delete(runId);
        this.wikiSync.discardRunSnapshot(runId);
      });
  }

  private async finalizeWikiRunSnapshots(
    sessionId: string,
    runId: string,
    outcome?: {
      readonly status?: string;
      readonly usage?: {
        readonly inputTokens?: number;
        readonly outputTokens?: number;
        readonly totalTokens?: number;
      };
    },
  ): Promise<void> {
    try {
      const runUsage = outcome?.usage;
      const committed = await this.wikiSync.finishRunSnapshots(runId, {
        ...(runUsage
          ? {
              usage: {
                ...(runUsage.inputTokens !== undefined
                  ? { inputTokens: runUsage.inputTokens }
                  : {}),
                ...(runUsage.outputTokens !== undefined
                  ? { outputTokens: runUsage.outputTokens }
                  : {}),
                ...(runUsage.totalTokens !== undefined
                  ? { totalTokens: runUsage.totalTokens }
                  : {}),
              },
            }
          : {}),
        ...(outcome?.status ? { phase: outcome.status } : {}),
      });
      if (committed.length > 0) {
        const payload: WikiChangesRecordedT = {
          sessionId,
          runId,
          changes: committed.map(({ wikiId, wikiName, result }) => ({
            wikiId,
            wikiName,
            changeId: result.snapshotId,
            operation: result.kind,
            summary: result.summary,
            filesChanged: result.changes.length,
            addedLines: result.changes.reduce((sum, item) => sum + item.addedLines, 0),
            removedLines: result.changes.reduce((sum, item) => sum + item.removedLines, 0),
            ...(result.rawModified ? { rawModified: true } : {}),
            ...(result.schemaModified ? { schemaModified: true } : {}),
            ...(result.usage ? { tokenUsage: result.usage } : {}),
            createdAt: result.createdAt,
          })),
        };
        this.push('wiki.changes.recorded', payload);
      }
      if (this.wikiSync.hasQueuedRunIntents(sessionId)) {
        await this.wikiSync.refreshNextQueuedBaseline(sessionId);
      }
    } catch (error: unknown) {
      console.warn(
        `[wiki] failed to finalize run snapshot for ${runId}:`,
        sanitizeDiagnosticError(error),
      );
    }
  }

  private async reconcileQueuedWikiSnapshots(
    state: RuntimeSessionObservationState,
    view: HostView,
  ): Promise<void> {
    if (!this.wikiSync.hasQueuedRunIntents(state.sessionId)) return;

    const candidateRuns = [...state.runFacts.values()];
    const knownRunIds = new Set(candidateRuns.map((run) => run.id));
    for (const viewRun of view.runs) {
      if (knownRunIds.has(viewRun.id) || this.trackedWikiRunWaits.has(viewRun.id)) continue;
      try {
        const fetched = (await state.client.call('run.get', { runId: viewRun.id })).run;
        if (fetched.sessionId === state.sessionId) {
          candidateRuns.push(fetched);
          knownRunIds.add(fetched.id);
        }
      } catch (error) {
        if (!isHostError(error, 'not_found')) {
          console.warn(
            `[wiki] failed to inspect queued run ${viewRun.id}:`,
            sanitizeDiagnosticError(error),
          );
        }
      }
    }

    for (const run of candidateRuns) {
      if (!this.wikiSync.hasQueuedRunIntents(state.sessionId)) break;
      if (this.wikiSync.hasActiveRunSnapshot(run.id) || this.trackedWikiRunWaits.has(run.id)) {
        continue;
      }
      const ended = ENDED_RUN_PHASES.has(run.phase) || run.outcome !== undefined;
      const activated = await this.wikiSync.activateQueuedRunSnapshot({
        sessionId: state.sessionId,
        runId: run.id,
        ...(run.inputId !== undefined ? { inputId: run.inputId } : {}),
        refreshBaseline: !ended,
      });
      if (!activated) continue;
      this.spaceOwnedRunIds.add(run.id);
      if (ended) {
        await this.finalizeWikiRunSnapshots(state.sessionId, run.id, run.outcome);
      } else {
        this.startWikiRunOutcomeWait(state.client, state.sessionId, run.id);
      }
    }
  }

  private async waitForRunOutcome(
    initialClient: KodaXHostClient<'local'>,
    sessionId: string,
    runId: string,
  ): Promise<HostRunResult> {
    const closed = this.runWaits.signal;
    let client = initialClient;
    let hostId = client.handshake.host.id;
    for (;;) {
      if (client.handshake.host.id !== hostId) {
        hostId = client.handshake.host.id;
        await this.continueReplacedRun(client, sessionId, runId);
      }
      const replaced = new AbortController();
      const stopFollowing = client.onConnectionChange((state) => {
        if (state.state === 'connected' && state.handshake.host.id !== hostId) replaced.abort();
      });
      try {
        const { run } = await client.call(
          'run.wait',
          { runId, timeoutMs: RUN_WAIT_MS },
          { signal: AbortSignal.any([closed, replaced.signal]) },
        );
        if (run.sessionId !== sessionId)
          throw new Error('The Host answered with a Run of a different Session.');
        await this.finalizeWikiRunSnapshots(sessionId, runId, run.outcome);
        return hostRunResult(run);
      } catch (error: unknown) {
        if (closed.aborted) throw closed.reason;
        if (isHostError(error, 'unavailable', 'client_closed')) {
          const wasPaused = this.startupPausedForExit;
          const reopened = await this.reopenedHostClient(closed);
          if (!wasPaused && reopened === client) throw error;
          client = reopened;
        } else if (
          !replaced.signal.aborted &&
          !isHostError(error, 'timeout', 'run_in_progress') &&
          !isHostError(error, 'timeout', 'run_waiting')
        ) {
          throw error;
        }
      } finally {
        stopFollowing();
      }
    }
  }

  private async reopenedHostClient(closed: AbortSignal): Promise<KodaXHostClient<'local'>> {
    await new Promise<void>((resolve, reject) => {
      if (closed.aborted) reject(closed.reason);
      closed.addEventListener('abort', () => reject(closed.reason), { once: true });
      void this.exitPauseEnded.then(resolve);
    });
    return this.requireClient();
  }

  private async continueReplacedRun(
    client: KodaXHostClient<'local'>,
    sessionId: string,
    runId: string,
  ): Promise<void> {
    const { run } = await client.call('run.get', { runId });
    if (run.sessionId !== sessionId)
      throw new Error('The Host answered with a Run of a different Session.');
    if (
      run.phase !== 'recovering' ||
      run.stop !== undefined ||
      run.outcome !== undefined ||
      (run.waiting !== undefined && run.waiting.kind !== 'context')
    )
      return;
    await client.call('run.recover', {
      requestId: randomUUID(),
      runId,
      leases: await this.hostRecoveryLeases(runId),
    });
  }

  private enterClosedState(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.state = 'closed';
    if (this.projectionController.profileSnapshot().connection.startupProgress) {
      this.publishUnavailable('disconnected', 'Runtime startup stopped.');
    }
    this.runWaits.abort(new Error('Runtime host closed while waiting for a Run.'));
    this.runWaits = new AbortController();
  }

  private async registerCompactionCredentialLease(
    book: HostLeaseBook,
    provider: string,
    sessionId: string,
    requestId: string,
  ): Promise<string> {
    const providers = await resolveCredentialProviderIds(
      provider,
      this.credentialProvidersResolver,
    );
    let boundOperationId: string | undefined;
    return this.hostCredentialLease(book, sessionId, providers, requestId, false, (request) => {
      if (
        request.purpose !== 'compaction' ||
        request.target.kind !== 'operation' ||
        request.target.operation !== 'session.compact'
      )
        return false;
      boundOperationId ??= request.target.operationId;
      return request.target.operationId === boundOperationId;
    });
  }

  private async invalidateProviderLeases(provider: string): Promise<void> {
    const client = this.client;
    const fenced = [...this.hostCredentialLeases].filter(([, providers]) =>
      providers.includes(provider),
    );
    for (const [requestId] of fenced) this.hostCredentialLeases.delete(requestId);
    const book = client ? this.hostLeaseBooks.get(client) : undefined;
    if (book && fenced.length > 0) {
      const results = await Promise.allSettled(
        fenced.map(([requestId]) => book.release(requestId)),
      );
      if (results.some((result) => result.status === 'rejected'))
        throw new Error('Credential was fenced locally but Host cleanup failed.');
    }
  }
  activeRunId(sessionId: string): string | undefined {
    const observed = this.observations.get(sessionId)?.activeRunId;
    return observed ?? this.activeRuns.get(sessionId);
  }

  async findActiveRunId(sessionId: string): Promise<string | undefined> {
    const client = await this.requireClient();
    const observed = this.observations.get(sessionId);
    if (observed?.client === client && this.state === 'ready' && observed.activeRunId)
      return observed.activeRunId;
    const { items } = await client.call('run.list', { sessionId });
    if (this.client !== client || this.state !== 'ready')
      throw new Error('Coder Runtime changed while resolving the active Run.');
    return activeHostRunId(sessionId, items);
  }

  /** Stops one Run, or the Session's active one, without the Session-wide Stop. */
  async abortSessionRun(sessionId: string, expectedRunId?: string): Promise<boolean> {
    const client = await this.requireClient();
    const runId =
      expectedRunId ?? (await this.findActiveRunId(sessionId)) ?? this.activeRunId(sessionId);
    if (!runId) return false;
    const { run } = await client.call('run.get', { runId });
    if (run.sessionId !== sessionId)
      throw new Error('The Host returned a Run of a different Session identity.');
    if (run.outcome !== undefined || run.phase === 'queued') return false;
    await client.call('run.stop', { requestId: randomUUID(), runId });
    this.refreshObservedRun(sessionId, runId);
    this.scheduleProfileRefresh(this.currentProfileCursor());
    return true;
  }

  async cancelSessionRuns(
    sessionId: string,
    expectedRunId?: string,
    requestId?: string,
    _retry?: 'accepted' | 'unconfirmed',
  ): Promise<SpaceRuntimeRunStopReceiptT | undefined> {
    const client = await this.requireClient();
    const runId = expectedRunId ?? (await this.findActiveRunId(sessionId));
    if (!runId) return undefined;
    const stableId = createHash('sha256').update(`${sessionId}:${runId}`).digest('hex');
    const stopId = requestId ?? `space-stop-${stableId}`;
    const readRun = async () => {
      const { run } = await client.call('run.get', { runId });
      if (run.sessionId !== sessionId)
        throw new Error('The Host returned a Run of a different Session identity.');
      return run;
    };
    try {
      await client.call('session.cancel', { requestId: stopId, sessionId, ifRunId: runId });
    } catch (error: unknown) {
      if (!isHostError(error, 'conflict', 'stale_run')) throw error;
      this.scheduleProfileRefresh(this.currentProfileCursor());
      return undefined;
    }
    const stop = projectHostStopReceipt(stopId, await readRun());
    this.refreshObservedRun(sessionId, runId);
    if (this.client === client && this.state === 'ready' && stop.state === 'confirmed') {
      if (this.activeRuns.get(sessionId) === stop.runId) this.activeRuns.delete(sessionId);
      const observed = this.observations.get(sessionId);
      if (observed?.client === client && observed.activeRunId === stop.runId) {
        observed.activeRunId = undefined;
      }
    }
    this.scheduleProfileRefresh(this.currentProfileCursor());
    return stop;
  }

  /** G01: Request an atomic-boundary pause on a running Run (`run.pause`). */
  async pauseRun(
    sessionId: string,
    runId: string,
    reason?: string,
  ): Promise<{ readonly ok: boolean; readonly phase?: string }> {
    const client = await this.requireClient();
    const { run } = await client.call('run.pause', {
      requestId: randomUUID(),
      runId,
      ...(reason ? { reason } : {}),
    });
    if (run.sessionId !== sessionId) {
      throw new Error('The Host returned a Run of a different Session identity.');
    }
    this.refreshObservedRun(sessionId, runId);
    return { ok: true, phase: run.phase };
  }

  /** G01: Resume a paused Run (`run.resume`). */
  async resumeRun(
    sessionId: string,
    runId: string,
  ): Promise<{ readonly ok: boolean; readonly phase?: string }> {
    const client = await this.requireClient();
    this.assertCanStartWork(client);
    const { run } = await client.call('run.resume', {
      requestId: randomUUID(),
      runId,
    });
    if (run.sessionId !== sessionId) {
      throw new Error('The Host returned a Run of a different Session identity.');
    }
    this.refreshObservedRun(sessionId, runId);
    return { ok: true, phase: run.phase };
  }

  /** G02: Stop one background shell or all background shells for a Session. */
  async stopBackground(sessionId: string, shellId?: string): Promise<{ readonly stopped: number }> {
    const client = await this.requireClient();
    const result = await client.call('session.background.stop', {
      requestId: randomUUID(),
      sessionId,
      ...(shellId !== undefined ? { shellId } : {}),
    });
    return { stopped: result.stopped };
  }

  async readBackgroundLog(
    sessionId: string,
    shellId: string,
  ): Promise<{
    text: string;
    truncated: boolean;
  }> {
    const observation = this.observations.get(sessionId);
    const shell =
      observation && this.isObserving(observation)
        ? observation.productView?.view.backgroundShells?.find(({ id }) => id === shellId)
        : undefined;
    if (!shell?.outputFile || !path.isAbsolute(shell.outputFile)) {
      throw new Error('Background command log is unavailable for this session.');
    }
    const relativePath = path.basename(shell.outputFile);
    const logDirectory = path.dirname(shell.outputFile);
    const allowedDirectories =
      process.platform === 'darwin' ? [tmpdir(), DARWIN_RUNTIME_DAEMON_TMPDIR] : [tmpdir()];
    const root = allowedDirectories.find(
      (directory) => path.relative(directory, logDirectory) === '',
    );
    if (!root || !/^kodax-bg-\d+-[a-z0-9]{0,6}\.log$/.test(relativePath)) {
      throw new Error('Background command log is outside the local SDK log location.');
    }
    const tail = await readLogTail({ root, relativePath }, 65_536);
    if (!observation || !this.isObserving(observation)) {
      throw new Error('Background command log is unavailable for this session.');
    }
    return tail;
  }

  /** G02: List Host-owned schedules for a Session. */
  async listSchedules(sessionId: string): Promise<{
    readonly items: {
      readonly id: string;
      readonly prompt: string;
      readonly cron?: string;
      readonly next: number;
    }[];
  }> {
    const client = await this.requireClient();
    const result = await client.call('schedule.list', { sessionId });
    return {
      items: result.items.slice(0, 256).map((item) => ({
        id: item.id,
        prompt: item.prompt,
        ...(item.cron !== undefined ? { cron: item.cron } : {}),
        next: item.next,
      })),
    };
  }

  /** G02: Delete a Host-owned schedule for a Session. */
  async deleteSchedule(
    sessionId: string,
    scheduleId: string,
  ): Promise<{ readonly deleted: boolean }> {
    const client = await this.requireClient();
    const result = await client.call('schedule.delete', {
      requestId: randomUUID(),
      sessionId,
      scheduleId,
    });
    return { deleted: result.deleted };
  }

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
      await this.requireClient(),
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
    client?: KodaXHostClient<'local'>,
    shutdownHost = true,
  ): Promise<RuntimeExitSettlement> {
    if (!this.clientExitSettlement) {
      this.clientExitSettlement = (
        this.runtimeExitSettler ?? ((input) => this.settlePublishedRuntimeExit(input))
      )({
        configHome: this.runtimeConfigHome(),
        ...(client ? { client } : {}),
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
    view: HostView,
  ): Promise<void> {
    if (this.client !== state.client || this.observations.get(state.sessionId) !== state) return;
    const pending = this.acceptedInputObservationDemands.get(state.sessionId);
    if (!pending) return;
    const visible = new Set(view.queue.map((input) => input.id));
    for (const item of view.items)
      if (item.type === 'user') for (const inputId of item.inputIds ?? []) visible.add(inputId);
    const hostId = state.client.handshake.host.id;
    for (const [inputId, runtimeId] of pending) {
      if (runtimeId !== hostId || visible.has(inputId)) {
        this.releaseInputObservationDemand(state.sessionId, inputId);
        continue;
      }
      if (this.activeRuns.has(state.sessionId) || state.frame?.live.activeRun) continue;
      try {
        const fact = await this.hostInputFact(state.client, state.sessionId, inputId);
        if (this.client !== state.client || this.observations.get(state.sessionId) !== state)
          return;
        const runId = fact?.state === 'submitted' ? fact.runId : undefined;
        const viewRun = runId ? view.runs.find((run) => run.id === runId) : undefined;
        const ended = viewRun
          ? ENDED_RUN_PHASES.has(viewRun.phase)
          : runId
            ? (await state.client.call('run.get', { runId })).run.outcome !== undefined
            : false;
        if (this.client !== state.client || this.observations.get(state.sessionId) !== state)
          return;
        if (fact && (fact.state === 'dropped' || fact.state === 'withdrawn' || ended)) {
          if (fact.state === 'dropped' || fact.state === 'withdrawn') {
            this.wikiSync.cancelQueuedRunIntent(state.sessionId, inputId);
          }
          this.releaseInputObservationDemand(state.sessionId, inputId);
        }
      } catch (error) {
        if (this.client !== state.client || this.observations.get(state.sessionId) !== state)
          return;
        console.warn(
          '[runtime] input acceptance remains unconfirmed:',
          sanitizeDiagnosticError(error),
        );
      }
    }
  }

  async recoverSkillRun(sessionId: string, inputId: string) {
    const client = this.readyClient();
    if (!client || this.rollbackInProgress) return undefined;
    const { handshake } = client;
    const input = await this.hostInputFact(client, sessionId, inputId);
    if (client !== this.readyClient() || handshake !== client.handshake) return undefined;
    return confirmedSkillRun({ input }, sessionId, inputId);
  }

  /** What the Host knows of an accepted input; undefined when it knows none by that id. */
  private async hostInputFact(
    client: KodaXHostClient<'local'>,
    sessionId: string,
    inputId: string,
  ) {
    return client
      .call('input.get', { sessionId, inputId })
      .then(({ input }) => input)
      .catch((error: unknown) => {
        if (isHostError(error, 'not_found')) return undefined;
        throw error;
      });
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
    const client = await this.requireClient();
    this.assertCanStartWork(client);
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
    const steer = input.delivery === 'interrupt';
    const prompt =
      !steer && (await this.isPartnerSession(client, input.sessionId))
        ? await this.partnerInputPrompt(client, input.sessionId, text)
        : undefined;
    const intent: ProductInputIntent = {
      sessionId: input.sessionId,
      inputId,
      text,
      delivery: steer ? 'steer' : 'after_turn',
      ...(steer ? { targetRunId: input.afterRunId } : {}),
      inputArtifacts: items.flatMap((item) => {
        if (item.type !== 'image' && item.type !== 'file' && item.type !== 'video') return [];
        const { type, ...artifact } = item;
        return [{ ...artifact, kind: type }];
      }),
      ...(prompt ? { prompt } : {}),
    };
    if (!this.productClientInstanceId) throw new Error('Main client identity is unavailable.');
    await captureProductInput(this.productClientInstanceId, intent);
    let accepted: Awaited<ReturnType<RuntimeHostAdapter['acceptProductIntent']>>;
    try {
      accepted = await this.acceptProductIntent(client, intent);
    } catch (error: unknown) {
      const steerRejection = steer ? classifySteerConflictRejection(error) : undefined;
      if (steerRejection !== undefined) {
        this.releaseInputObservationDemand(input.sessionId, inputId);
        if (steerRejection === 'stale_run') {
          this.clearStaleActiveRun(client, input.sessionId, input.afterRunId);
        }
        return {
          accepted: false,
          delivery: input.delivery,
          sessionId: input.sessionId,
          afterRunId: input.afterRunId,
          reason: steerRejection,
        };
      }
      if (isDefinitePreAdmissionInputConflict(error)) {
        this.releaseInputObservationDemand(input.sessionId, inputId);
        this.wikiSync.cancelQueuedRunIntent(input.sessionId, inputId);
        throw notAdmitted(error);
      }
      throw error;
    }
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

  private clearStaleActiveRun(
    client: KodaXHostClient<'local'>,
    sessionId: string,
    runId: string,
  ): void {
    if (this.activeRuns.get(sessionId) === runId) this.activeRuns.delete(sessionId);
    const observed = this.observations.get(sessionId);
    if (observed?.client === client && observed.activeRunId === runId) {
      observed.activeRunId = undefined;
    }
  }

  private async acceptProductIntent(
    client: KodaXHostClient<'local'>,
    input: ProductInputIntent,
    rebinding = false,
    observationCurrent: () => boolean = () => true,
  ) {
    const current = () => this.client === client && this.state === 'ready' && observationCurrent();
    if (!current()) throw new Error('The input belongs to a retired Host attachment.');
    const initialSettings = await this.syncRepoIntelligencePolicy(input.sessionId);
    return this.submitHostInput(client, input, rebinding, current, initialSettings);
  }

  private async submitHostInput(
    client: KodaXHostClient<'local'>,
    input: ProductInputIntent,
    rebinding: boolean,
    current: () => boolean,
    initialSettings?: WikiSessionSettingsSnapshot,
  ) {
    await ensureSpaceBuiltinSkillsOnHost(client, this.profileRoot);
    const joins = input.delivery === 'steer' || input.delivery === 'redirect';
    const {
      leases: inputLeases,
      settingsSnapshot,
      partner: resolvedPartner,
    } = await this.hostInputLeasesWithContext(
      client,
      input.sessionId,
      input.inputId,
      joins ? input.targetRunId : undefined,
      initialSettings,
    );
    const leases = runLeases(inputLeases);
    if (!current()) throw new Error('Host changed while authorizing the input.');
    const { sessionId, inputId } = input;
    if (rebinding) {
      const fact = await this.hostInputFact(client, sessionId, inputId);
      if (!current()) throw new Error('Host changed while checking the queued input.');
      if (!fact) throw new Error('The Host no longer confirms this queued input.');
      if (fact.state !== 'queued' || fact.runId)
        return { state: fact.state, inputId, ...(fact.runId ? { runId: fact.runId } : {}) };
    }
    let pendingSnapshot: PendingWikiRunSnapshot | null = null;
    let syncedProjectRoot: string | undefined;
    let syncedActiveProvider: string | undefined;
    if (!joins) {
      const synced = await this.applySessionPolicyAndWikis(
        client,
        sessionId,
        settingsSnapshot?.settings.provider,
        undefined,
        {
          ...(resolvedPartner !== undefined ? { partner: resolvedPartner } : {}),
          ...(settingsSnapshot !== undefined ? { initialSettings: settingsSnapshot } : {}),
        },
      );
      syncedProjectRoot = synced.projectRoot;
      syncedActiveProvider = synced.activeProvider;
      if (synced.projectRoot && synced.prepared) {
        pendingSnapshot = await this.wikiSync.beginRunSnapshots({
          sessionId,
          projectRoot: synced.projectRoot,
          ...(synced.activeProvider !== undefined ? { activeProvider: synced.activeProvider } : {}),
          prepared: synced.prepared,
          inputId,
          promptSummary: input.text,
        });
      }
    }
    const attachments = localAttachments(input.inputArtifacts);
    this.assertCanStartWork(client);
    const pending =
      this.acceptedInputObservationDemands.get(sessionId) ?? new Map<string, string>();
    pending.set(inputId, client.handshake.host.id);
    this.acceptedInputObservationDemands.set(sessionId, pending);
    const observed = this.observations.get(sessionId);
    if (observed?.client === client)
      this.markQueueRebindAttempt(observed, this.queueRebindKey(sessionId, inputId));
    const { input: accepted } = await client.call('input.submit', {
      requestId: inputId,
      sessionId,
      text: input.text,
      ...(input.delivery ? { delivery: input.delivery } : {}),
      ...(input.targetRunId ? { targetRunId: input.targetRunId } : {}),
      ...(attachments.length ? { localAttachments: attachments } : {}),
      ...(input.prompt ? { prompt: input.prompt } : {}),
      leases,
    });
    if (accepted.runId) {
      this.spaceOwnedRunIds.add(accepted.runId);
      if (pendingSnapshot) {
        this.wikiSync.attachRunSnapshot(accepted.runId, pendingSnapshot);
        this.startWikiRunOutcomeWait(client, sessionId, accepted.runId);
      }
    } else if (accepted.state === 'queued' && pendingSnapshot && syncedProjectRoot) {
      this.wikiSync.enqueueQueuedRunIntent({
        sessionId,
        inputId: accepted.id,
        requestId: inputId,
        projectRoot: syncedProjectRoot,
        ...(syncedActiveProvider !== undefined ? { activeProvider: syncedActiveProvider } : {}),
        pending: pendingSnapshot,
      });
    }
    if (accepted.state === 'dropped' || accepted.state === 'withdrawn') {
      this.wikiSync.cancelQueuedRunIntent(sessionId, inputId);
      if (accepted.id !== inputId) {
        this.wikiSync.cancelQueuedRunIntent(sessionId, accepted.id);
      }
      this.releaseInputObservationDemand(sessionId, inputId);
    }
    return {
      state: accepted.state,
      inputId: accepted.id,
      ...(accepted.runId ? { runId: accepted.runId } : {}),
    };
  }

  hasPendingPermission(requestId: string): boolean {
    return this.projectionController.hasPendingInteraction('permission', requestId);
  }

  hasPendingUserInput(requestId: string): boolean {
    return this.projectionController.hasPendingInteraction('ask-user', requestId);
  }

  async respondPermission(requestId: string, decision: SpacePermissionDecision): Promise<boolean> {
    const client = await this.requireClient();
    const pending = await this.pendingInteraction(client, requestId);
    const response = pending && permissionResponse(pending, decision);
    return response ? this.respondInteraction(client, requestId, response) : false;
  }

  async respondUserInput(requestId: string, reply: SpaceQuestionReply): Promise<boolean> {
    const client = await this.requireClient();
    const pending = await this.pendingInteraction(client, requestId);
    const response = pending && questionResponse(pending, reply);
    return response ? this.respondInteraction(client, requestId, response) : false;
  }

  /** A v1 permission or question id is its v2 interaction id. */
  private async pendingInteraction(client: KodaXHostClient<'local'>, interactionId: string) {
    const { items } = await client.call('interaction.list', {});
    return items.find((item) => item.id === interactionId);
  }

  private async respondInteraction(
    client: KodaXHostClient<'local'>,
    interactionId: string,
    response: HostCallParams<'interaction.respond'>['response'],
  ): Promise<boolean> {
    const { status } = await client.call('interaction.respond', {
      requestId: randomUUID(),
      interactionId,
      response,
    });
    return answeredInteraction(status);
  }

  async listPermissionGrants() {
    return (await this.requireClient()).call('permission.grant.list');
  }

  /** True once the grant is gone; false when the grants changed since `revision` was read. */
  async revokePermissionGrant(grantId: string, revision: string): Promise<boolean> {
    const client = await this.requireClient();
    try {
      await client.call('permission.grant.revoke', {
        requestId: randomUUID(),
        grantId,
        ifRevision: revision,
      });
      return true;
    } catch (error: unknown) {
      if (isHostError(error, 'conflict')) return false;
      throw error;
    }
  }

  /** v1 `prepareCommand` prepared exactly the prompt commands, which v2 names by `source`. */
  async resolveRuntimeCommandInfo(name: string, projectRoot: string) {
    const client = await this.requireClient();
    return findHostCommand(await this.hostCommands(client, projectRoot), name) ?? null;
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
          await this.requireClient(),
          sessionId,
          undefined,
          projectRoot,
        );
        surface = isPartnerRuntimeSessionIdentity(session) ? 'partner' : 'code';
      } catch (error) {
        if (!isSessionMissing(error)) throw error;
        surface = 'code';
      }
    }
    await this.ensureSession({ sessionId, projectRoot, surface, ephemeral: false });
    await this.syncRepoIntelligencePolicy(sessionId);
    if (surface === 'partner') {
      const client = await this.requireClient();
      const { settings, revision } = await client.call('session.settings.get', { sessionId });
      if (settings.workMode !== 'agent')
        await client.call('session.settings.update', {
          requestId: randomUUID(),
          sessionId,
          patch: { workMode: 'agent' },
          ifRevision: revision,
        });
      if (client !== this.client)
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
    const client = await this.requireClient();
    this.assertCanStartWork(client);
    await this.ensureExecutionSession(input.sessionId, input.projectRoot);
    await this.ensureObserved(input.sessionId);
    const command = {
      sessionId: input.sessionId,
      name: input.name,
      args: input.args,
      inputId: input.inputId,
    };
    const result = await this.executeHostCommand(client, command);
    if (result.kind === 'started')
      void this.trackManagedRun(client, input.sessionId, result.runId).result.catch(
        (error: unknown) =>
          getDiagnosticsLogger()?.warn('runtime-host', 'command_run_wait_failed', undefined, {
            error: sanitizeDiagnosticError(error),
          }),
      );
    return result;
  }

  /** A Coder command on the v2 Host; like an input, its id is the request id. */
  private async executeHostCommand(
    client: KodaXHostClient<'local'>,
    {
      sessionId,
      name,
      args,
      inputId,
    }: { sessionId: string; name: string; args: readonly string[]; inputId: string },
  ): Promise<ClientCommandResult> {
    const {
      leases: inputLeases,
      settingsSnapshot,
      partner: resolvedPartner,
    } = await this.hostInputLeasesWithContext(client, sessionId, inputId);
    const leases = runLeases(inputLeases);
    await this.applySessionPolicyAndWikis(
      client,
      sessionId,
      settingsSnapshot?.settings.provider,
      undefined,
      {
        ...(resolvedPartner !== undefined ? { partner: resolvedPartner } : {}),
        ...(settingsSnapshot !== undefined ? { initialSettings: settingsSnapshot } : {}),
      },
    );
    const common = { requestId: inputId, sessionId, args: [...args], leases };
    this.assertCanStartWork(client);
    const answer =
      name === 'review'
        ? await client.call('review.start', common)
        : await client.call('command.execute', { ...common, name });
    const message = answer.message === undefined ? {} : { message: answer.message };
    return answer.run
      ? { kind: 'started', runId: answer.run.id, ...message }
      : { kind: 'completed', success: answer.success ?? false, ...message };
  }

  async readWorkflowPolicy(): Promise<WorkflowPolicy> {
    const client = await this.requireClient();
    const { config } = await client.call('config.get');
    return normalizeWorkflowPolicy(config.workflow);
  }

  async updateWorkflowPolicy(patch: Partial<WorkflowPolicy>): Promise<WorkflowPolicy> {
    const client = await this.requireClient();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const { config, revision } = await client.call('config.get');
      const current = normalizeWorkflowPolicy(config.workflow);
      const next = normalizeWorkflowPolicy({ ...current, ...patch });
      try {
        const updated = await client.call('config.update', {
          requestId: await createHostRequestId(),
          ifRevision: revision,
          patch: { workflow: next },
        });
        return normalizeWorkflowPolicy(updated.config.workflow);
      } catch (error: unknown) {
        if (attempt < 2 && isHostError(error, 'conflict', 'revision_mismatch')) continue;
        throw error;
      }
    }
    throw new Error(
      'Workflow policy update conflicted with concurrent Host configuration changes.',
    );
  }

  async startWorkflow(
    input: ClientWorkflowStartInput,
  ): Promise<{ runId: string } | { error: string }> {
    if (!input.sessionId) throw new Error('A Coder Session is required for workflow execution.');
    const client = await this.requireClient();
    this.assertCanStartWork(client);
    await this.ensureExecutionSession(input.sessionId, input.projectRoot);
    await ensureSpaceBuiltinSkillsOnHost(client, this.profileRoot);
    await this.ensureObserved(input.sessionId);
    const {
      leases: workflowLeases,
      settingsSnapshot,
      partner: resolvedPartner,
    } = await this.hostRunLeasesWithContext(client, input.sessionId, input.provider);
    const leases = runLeases(workflowLeases);
    await this.applySessionPolicyAndWikis(
      client,
      input.sessionId,
      input.provider ?? settingsSnapshot?.settings.provider,
      input.projectRoot,
      {
        partner: resolvedPartner,
        ...(settingsSnapshot !== undefined ? { initialSettings: settingsSnapshot } : {}),
      },
    );
    const requestId = await createHostRequestId();
    this.assertCanStartWork(client);
    try {
      const started = await client.call(
        'workflow.start',
        buildHostWorkflowStartParams(input, {
          requestId,
          sessionId: input.sessionId,
          leases,
        }),
      );
      this.workflowSessionIds.set(started.workflowId, input.sessionId);
      return { runId: started.workflowId };
    } catch (error: unknown) {
      if (isHostError(error, 'invalid_params', 'workflow_declined')) {
        return { error: error instanceof Error ? error.message : 'Workflow was declined.' };
      }
      throw error;
    }
  }

  async workflowRunDirectory(runId: string, sessionId?: string): Promise<string> {
    const client = await this.requireClient();
    const ownerSessionId = await this.resolveWorkflowSessionId(client, runId, sessionId);
    if (!ownerSessionId) throw new Error('Workflow is not owned by the current Host.');
    try {
      const { workflow } = await client.call('workflow.get', {
        sessionId: ownerSessionId,
        workflowId: runId,
      });
      if (!workflow.runDir) throw new Error('Workflow is not owned by the current Host.');
      return workflow.runDir;
    } catch (error: unknown) {
      if (isHostError(error, 'not_found'))
        throw new Error('Workflow is not owned by the current Host.');
      throw error;
    }
  }

  async readWorkflowResult(runId: string, sessionId?: string): Promise<string | undefined> {
    const client = await this.requireClient();
    const ownerSessionId = await this.resolveWorkflowSessionId(client, runId, sessionId);
    if (!ownerSessionId) return undefined;
    try {
      const { workflow } = await client.call('workflow.get', {
        sessionId: ownerSessionId,
        workflowId: runId,
      });
      if (this.client !== client) throw new Error('Host changed while reading Workflow result.');
      return workflow.result;
    } catch (error: unknown) {
      if (isHostError(error, 'not_found')) return undefined;
      throw error;
    }
  }

  private recordSessionOwnership(
    sessionId: string,
    session: {
      readonly surface?: string;
      readonly tag?: string;
      readonly profileId?: string;
      readonly workspaceRoot?: string;
      readonly gitRoot?: string;
    },
  ): HostWorkflowOwnership {
    const projectRoot = session.workspaceRoot ?? session.gitRoot;
    const surface = isPartnerRuntimeSessionIdentity(session)
      ? ('partner' as const)
      : ('code' as const);
    const ownership: HostWorkflowOwnership = {
      sessionId,
      surface,
      ...(projectRoot !== undefined ? { projectRoot } : {}),
    };
    this.workflowSessionOwnership.set(sessionId, ownership);
    return ownership;
  }

  private async resolveWorkflowOwnership(
    client: KodaXHostClient<'local'>,
    sessionId: string,
  ): Promise<HostWorkflowOwnership> {
    const observedSession = this.observations.get(sessionId)?.frame?.view.session;
    if (observedSession) return this.recordSessionOwnership(sessionId, observedSession);
    const cached = this.workflowSessionOwnership.get(sessionId);
    if (cached) return cached;
    try {
      const { session } = await client.call('session.get', { sessionId });
      return this.recordSessionOwnership(sessionId, session);
    } catch (error: unknown) {
      if (isHostError(error, 'not_found')) {
        const knownSurface = this.sessionSurfaces.get(sessionId);
        return {
          sessionId,
          ...(knownSurface !== undefined ? { surface: knownSurface } : {}),
        };
      }
      throw error;
    }
  }

  private syncObservedWorkflows(
    state: RuntimeSessionObservationState,
    view: HostView,
    reset: boolean,
  ): void {
    const { sessionId } = state;
    for (const summary of view.workflows) {
      this.workflowSessionIds.set(summary.id, sessionId);
    }
    const ownership = this.recordSessionOwnership(sessionId, view.session);
    const isInitial = !state.workflowsInitialized || reset;
    const { nextKeys, changed } = diffViewWorkflows(
      isInitial ? new Map() : state.workflowKeys,
      view.workflows,
    );
    state.workflowKeys = nextKeys;
    state.workflowsInitialized = true;
    if (isInitial) {
      if (view.workflows.length === 0) return;
      const ids = view.workflows.map((summary) => summary.id);
      state.workflowSyncQueue = state.workflowSyncQueue
        .then(() => this.publishObservedWorkflowSnapshot(state, ids, ownership))
        .catch((error: unknown) => {
          if (!this.isObserving(state)) return;
          getDiagnosticsLogger()?.warn(
            'runtime-host',
            'workflow_observation_sync_failed',
            undefined,
            {
              sessionId,
              error: sanitizeDiagnosticError(error),
            },
          );
        });
      return;
    }
    if (changed.length === 0) return;
    state.workflowSyncQueue = state.workflowSyncQueue
      .then(() => this.publishObservedWorkflowEvents(state, changed, ownership))
      .catch((error: unknown) => {
        if (!this.isObserving(state)) return;
        getDiagnosticsLogger()?.warn('runtime-host', 'workflow_event_sync_failed', undefined, {
          sessionId,
          error: sanitizeDiagnosticError(error),
        });
      });
  }

  private async publishObservedWorkflowSnapshot(
    state: RuntimeSessionObservationState,
    workflowIds: readonly string[],
    ownership: HostWorkflowOwnership,
  ): Promise<void> {
    if (!this.isObserving(state)) return;
    const client = state.client;
    const runs = (
      await Promise.all(
        workflowIds.map((workflowId) =>
          this.fetchProjectedWorkflow(client, state.sessionId, workflowId, ownership),
        ),
      )
    ).filter((item): item is WorkflowRunT => item !== undefined);
    if (!this.isObserving(state)) return;
    this.push('workflow.observation', { status: 'ready', runs });
  }

  private async publishObservedWorkflowEvents(
    state: RuntimeSessionObservationState,
    changes: readonly {
      readonly id: string;
      readonly isNew: boolean;
      readonly isTerminal: boolean;
    }[],
    ownership: HostWorkflowOwnership,
  ): Promise<void> {
    if (!this.isObserving(state)) return;
    const client = state.client;
    for (const change of changes) {
      if (!this.isObserving(state)) return;
      const projected = await this.fetchProjectedWorkflow(
        client,
        state.sessionId,
        change.id,
        ownership,
      );
      if (!projected || !this.isObserving(state)) continue;
      const { sessionId, surface, projectRoot, ...processSnapshot } = projected;
      const type = change.isTerminal
        ? ('workflow_finished' as const)
        : change.isNew
          ? ('workflow_started' as const)
          : ('workflow_updated' as const);
      this.push('workflow.event', {
        type,
        snapshot: processSnapshot,
        ...(projected.latestMessage !== undefined ? { message: projected.latestMessage } : {}),
        ...(sessionId !== undefined ? { sessionId } : {}),
        ...(surface !== undefined ? { surface } : {}),
        ...(projectRoot !== undefined ? { projectRoot } : {}),
      });
    }
  }

  private async fetchProjectedWorkflow(
    client: KodaXHostClient<'local'>,
    sessionId: string,
    workflowId: string,
    ownership: HostWorkflowOwnership,
  ): Promise<WorkflowRunT | undefined> {
    try {
      const { workflow } = await client.call('workflow.get', { sessionId, workflowId });
      this.workflowSessionIds.set(workflow.id, sessionId);
      return projectHostWorkflow(workflow, ownership);
    } catch (error: unknown) {
      if (isHostError(error, 'not_found')) return undefined;
      throw error;
    }
  }

  private async listSessionWorkflowIds(
    client: KodaXHostClient<'local'>,
    sessionId: string,
    targetRunId?: string,
  ): Promise<string[]> {
    const ids = new Set<string>();
    const cursors = new Set<string>();
    let cursor: string | undefined;
    try {
      do {
        const page = await client.call('workflow.list', {
          sessionId,
          limit: 200,
          ...(cursor !== undefined ? { cursor } : {}),
        });
        for (const item of page.items) {
          this.workflowSessionIds.set(item.id, sessionId);
          ids.add(item.id);
        }
        cursor = page.nextCursor;
        if (cursor === undefined || cursors.has(cursor)) break;
        cursors.add(cursor);
      } while (
        targetRunId === undefined ? ids.size < 500 : !this.workflowSessionIds.has(targetRunId)
      );
    } catch (error: unknown) {
      if (isHostError(error, 'not_found')) return [];
      throw error;
    }
    return [...ids].slice(0, 500);
  }

  private async *workflowSessionBatches(
    client: KodaXHostClient<'local'>,
  ): AsyncGenerator<string[]> {
    const seen = new Set<string>([
      ...this.observations.keys(),
      ...this.runtimeSessionIds,
      ...this.workflowSessionIds.values(),
    ]);
    const cursors = new Set<string>();
    const known = [...seen];
    for (let i = 0; i < known.length; i += 8) yield known.slice(i, i + 8);
    let cursor: string | undefined;
    for (;;) {
      const listed = await client.call('session.list', {
        limit: 50,
        ...(cursor !== undefined ? { cursor } : {}),
      });
      const candidates: string[] = [];
      for (const session of listed.items) {
        this.recordSessionOwnership(session.id, session);
        if (seen.has(session.id)) continue;
        candidates.push(session.id);
        seen.add(session.id);
      }
      for (let i = 0; i < candidates.length; i += 8) yield candidates.slice(i, i + 8);
      cursor = listed.nextCursor;
      if (cursor === undefined || cursors.has(cursor)) return;
      cursors.add(cursor);
    }
  }

  private async resolveWorkflowSessionId(
    client: KodaXHostClient<'local'>,
    runId: string,
    explicitSessionId?: string,
  ): Promise<string | undefined> {
    if (explicitSessionId !== undefined) {
      this.workflowSessionIds.set(runId, explicitSessionId);
      return explicitSessionId;
    }
    const known = this.workflowSessionIds.get(runId);
    if (known !== undefined) return known;
    for (const [sessionId, state] of this.observations) {
      if (state.productView?.view.workflows.some((workflow) => workflow.id === runId)) {
        this.workflowSessionIds.set(runId, sessionId);
        return sessionId;
      }
    }
    for await (const batch of this.workflowSessionBatches(client)) {
      await Promise.all(batch.map((id) => this.listSessionWorkflowIds(client, id, runId)));
      const found = this.workflowSessionIds.get(runId);
      if (found !== undefined) return found;
    }
    return undefined;
  }

  async extensionHealth() {
    const client = await this.requireClient();
    const catalog = await client.call('extension.list');
    const tools = await this.extensionExecutionTools(client);
    if (this.client !== client || this.state !== 'ready')
      throw new Error('Extension catalog Host changed.');
    return projectExtensionHealth(catalog, tools ? [...tools] : undefined);
  }

  async listWorkflows(input?: { readonly sessionId?: string }): Promise<WorkflowRunT[]> {
    const client = await this.requireClient();
    const batches =
      input?.sessionId !== undefined ? [[input.sessionId]] : this.workflowSessionBatches(client);
    const byRunId = new Map<string, WorkflowRunT>();
    for await (const batch of batches) {
      const batchResults = await Promise.all(
        batch.map(async (sessionId) => {
          const workflowIds = await this.listSessionWorkflowIds(client, sessionId);
          if (workflowIds.length === 0) return [];
          const ownership = await this.resolveWorkflowOwnership(client, sessionId);
          return (
            await Promise.all(
              workflowIds.map((workflowId) =>
                this.fetchProjectedWorkflow(client, sessionId, workflowId, ownership),
              ),
            )
          ).filter((item): item is WorkflowRunT => item !== undefined);
        }),
      );
      for (const runs of batchResults) {
        for (const run of runs) byRunId.set(run.runId, run);
      }
      if (byRunId.size >= 500) break;
    }
    return [...byRunId.values()]
      .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
      .slice(0, 500);
  }

  async getWorkflow(runId: string, sessionId?: string): Promise<WorkflowRunT | undefined> {
    const client = await this.requireClient();
    const ownerSessionId = await this.resolveWorkflowSessionId(client, runId, sessionId);
    if (!ownerSessionId) return undefined;
    const ownership = await this.resolveWorkflowOwnership(client, ownerSessionId);
    return this.fetchProjectedWorkflow(client, ownerSessionId, runId, ownership);
  }

  async controlWorkflow(
    action: 'pause' | 'resume' | 'stop',
    runId: string,
    sessionId?: string,
  ): Promise<boolean> {
    const client = await this.requireClient();
    const ownerSessionId = await this.resolveWorkflowSessionId(client, runId, sessionId);
    if (!ownerSessionId) return false;
    if (action === 'stop') {
      try {
        const { workflow } = await client.call('workflow.get', {
          sessionId: ownerSessionId,
          workflowId: runId,
        });
        if (isTerminalWorkflowStatus(workflow.status)) return false;
      } catch (error: unknown) {
        if (isHostError(error, 'not_found')) return false;
        throw error;
      }
    }
    try {
      const method =
        action === 'pause'
          ? ('workflow.pause' as const)
          : action === 'resume'
            ? ('workflow.resume' as const)
            : ('workflow.stop' as const);
      const requestId = await createHostRequestId();
      if (action === 'resume') this.assertCanStartWork(client);
      await client.call(method, {
        requestId,
        sessionId: ownerSessionId,
        workflowId: runId,
      });
      return true;
    } catch (error: unknown) {
      if (isHostError(error, 'not_found') || isHostError(error, 'invalid_state')) return false;
      throw error;
    }
  }

  async reloadRuntimeConfig(): Promise<void> {
    const client = await this.requireClient();
    await client.call('config.reload', { requestId: randomUUID() });
    await this.refreshProfile(this.currentProfileCursor());
  }

  async readEffectiveRuntimeConfig() {
    const client = await this.requireClient();
    const { effective } = await client.call('config.get');
    return projectHostEffectiveConfig(effective);
  }

  async patchRuntimeConfig(patch: HostCallParams<'config.update'>['patch']): Promise<unknown> {
    const client = await this.requireClient();
    const { config } = await client.call('config.update', { requestId: randomUUID(), patch });
    return config;
  }

  async listRuntimeCustomProviders(): Promise<readonly SdkCustomProviderConfig[]> {
    const client = await this.requireClient();
    const { items } = await client.call('provider.custom.list');
    return items.map(asCustomProvider);
  }

  async upsertRuntimeCustomProvider(
    config: SdkCustomProviderConfig,
  ): Promise<SdkCustomProviderConfig> {
    const client = await this.requireClient();
    const { provider } = await client.call('provider.custom.upsert', {
      requestId: randomUUID(),
      provider: config as unknown as Readonly<Record<string, unknown>>,
    });
    return asCustomProvider(provider);
  }

  /** v2 removes without saying whether the provider existed, so the list is read first. */
  async deleteRuntimeCustomProvider(name: string): Promise<boolean> {
    const existed = (await this.listRuntimeCustomProviders()).some(
      (provider) => provider.name === name,
    );
    const client = await this.requireClient();
    await client.call('provider.custom.remove', { requestId: randomUUID(), name });
    return existed;
  }

  /** The unified v2 Host client shared by all Space control-plane operations. */
  async hostClient(): Promise<KodaXHostClient<'local'>> {
    if (this.startupPausedForExit) throw new Error('Space is exiting; the v2 Host link is closed.');
    return this.requireClient();
  }

  /** Issues v2 scoped credential and host-tool leases for a temporary maintenance session. */
  async issueRunLeasesForSession(
    sessionClient: WikiMaintenanceHostClient,
    sessionId: string,
    provider?: string,
  ) {
    const client = await this.hostClient();
    if (client !== sessionClient) throw notAdmitted('Host changed before issuing leases.');
    const hostId = this.productRuntimeId;
    const assertCanSubmit = () => {
      this.assertCanStartWork(client);
      if (this.productRuntimeId !== hostId) throw notAdmitted('Host changed during maintenance.');
    };
    assertCanSubmit();
    const leases = await this.hostRunLeases(client, sessionId, provider);
    assertCanSubmit();
    return { ...runLeases(leases), assertCanSubmit };
  }

  private hostLeases(client: KodaXHostClient<'local'>): HostLeaseBook {
    let book = this.hostLeaseBooks.get(client);
    if (book === undefined) {
      book = new HostLeaseBook(client, (error) =>
        getDiagnosticsLogger()?.warn('runtime-host', 'host_lease_resume_failed', undefined, {
          error: String(error),
        }),
      );
      this.hostLeaseBooks.set(client, book);
    }
    return book;
  }

  /** The v2 leases a Run of a Coder Session borrows: keys for its providers, and the Space tools. */
  private async hostRunLeases(
    client: KodaXHostClient<'local'>,
    sessionId: string,
    provider?: string,
  ): Promise<HostInputLeases> {
    const { leases } = await this.hostRunLeasesWithContext(client, sessionId, provider);
    return leases;
  }

  private async hostRunLeasesWithContext(
    client: KodaXHostClient<'local'>,
    sessionId: string,
    provider?: string,
    initialSettings?: WikiSessionSettingsSnapshot,
  ): Promise<{
    readonly leases: HostInputLeases;
    readonly settingsSnapshot?: WikiSessionSettingsSnapshot;
    readonly partner: boolean;
  }> {
    let settingsSnapshot = initialSettings;
    let selected = provider ?? settingsSnapshot?.settings.provider;
    if (!selected) {
      const fetched = await client.call('session.settings.get', { sessionId });
      settingsSnapshot = extractSettingsSnapshot(fetched);
      selected = fetched.settings.provider;
    }
    if (!selected) throw new Error('Host did not supply an effective Provider for execution.');
    const providers = await resolveCredentialProviderIds(
      selected,
      this.credentialProvidersResolver,
    );
    const book = this.hostLeases(client);
    const credential = await this.hostCredentialLease(book, sessionId, providers);
    const partner = await this.isPartnerSession(client, sessionId);
    const lent = await this.sessionToolLease(client, sessionId, partner);
    const hostTools = await book.hostTools(lent.id, lent.tools, lent.answer);
    return {
      leases: {
        credential: { leaseId: credential, mode: 'scoped', providers },
        hostTools: { leaseId: hostTools },
      },
      ...(settingsSnapshot !== undefined ? { settingsSnapshot } : {}),
      partner,
    };
  }

  /**
   * The tools a Session's Runs borrow: the Space tools, and for a Partner Session its own and
   * those of its selected connectors besides. Its id follows what it lends.
   */
  private async sessionToolLease(
    client: KodaXHostClient<'local'>,
    sessionId: string,
    partner?: boolean,
  ) {
    const { spaceHostToolLease } = await import('./runtime/space-host-tools.js');
    const host = async () => this.requireClient();
    const isPartner = partner ?? (await this.isPartnerSession(client, sessionId));
    if (!isPartner) {
      const lent = spaceHostToolLease(host);
      return { id: `space-host-tools-${leaseDigest(lent.tools)}`, ...lent };
    }
    const { partnerHostTools } = await import('./runtime/partner-host-tools.js');
    const lent = spaceHostToolLease(host, await partnerHostTools(host, sessionId));
    return { id: `partner-host-tools-${leaseDigest([sessionId, lent.tools])}`, ...lent };
  }

  private async isPartnerSession(
    client: KodaXHostClient<'local'>,
    sessionId: string,
  ): Promise<boolean> {
    const known = this.sessionSurfaces.get(sessionId);
    if (known !== undefined) return known === 'partner';
    const { session } = await client.call('session.get', { sessionId });
    return isPartnerRuntimeSessionIdentity(session);
  }

  async syncWikiMountsForSession(
    sessionId: string,
    options?: { readonly projectRoot?: string; readonly activeProvider?: string },
  ): Promise<void> {
    if (!this.hasReadyRuntime() || !this.client) return;
    if (options?.projectRoot) {
      this.sessionProjectRoots.set(sessionId, options.projectRoot);
    }
    try {
      await this.applySessionPolicyAndWikis(
        this.client,
        sessionId,
        options?.activeProvider,
        options?.projectRoot,
      );
    } catch (error) {
      if (isSessionMissing(error)) return;
      throw error;
    }
  }

  async syncWikiMountsForProject(projectRoot: string): Promise<void> {
    if (!this.hasReadyRuntime() || !this.client) return;
    const client = this.client;
    const isWin = process.platform === 'win32';
    const targetKey = canonProjectRoot(path.resolve(projectRoot), isWin);
    const sessionIds = new Set<string>();

    for (const [sid, root] of this.sessionProjectRoots) {
      if (canonProjectRoot(path.resolve(root), isWin) === targetKey) sessionIds.add(sid);
    }
    for (const [sid, obs] of this.observations) {
      const root =
        obs.productView?.view.session.workspaceRoot ?? obs.productView?.view.session.gitRoot;
      if (root && canonProjectRoot(path.resolve(root), isWin) === targetKey) sessionIds.add(sid);
    }
    try {
      const { kodaxHost } = await import('./host.js');
      for (const session of kodaxHost.listInFlight()) {
        if (canonProjectRoot(path.resolve(session.projectRoot), isWin) === targetKey) {
          sessionIds.add(session.sessionId);
        }
      }
    } catch {
      // Ignore host import failures in isolated unit tests.
    }

    for (const sessionId of sessionIds) {
      if (this.client !== client || this.state !== 'ready') return;
      try {
        await this.applySessionPolicyAndWikis(client, sessionId, undefined, projectRoot, {
          forcePolicyUpdate: true,
        });
      } catch (error) {
        if (!isSessionMissing(error)) {
          console.warn(
            `[wiki] failed to sync mounted wikis for session ${sessionId}:`,
            sanitizeDiagnosticError(error),
          );
        }
      }
    }
  }

  private async resolveSessionWikiContext(
    sessionId: string,
    providerOverride?: string,
    projectRootOverride?: string,
  ): Promise<{ readonly projectRoot?: string; readonly activeProvider?: string }> {
    let projectRoot = projectRootOverride ?? this.sessionProjectRoots.get(sessionId);
    let activeProvider = providerOverride;

    const observed = this.observations.get(sessionId);
    if (!projectRoot) {
      projectRoot =
        observed?.productView?.view.session.workspaceRoot ??
        observed?.productView?.view.session.gitRoot;
    }
    if (activeProvider === undefined) {
      activeProvider = observed?.viewSettings?.provider;
    }

    if (!projectRoot || activeProvider === undefined) {
      try {
        const { kodaxHost } = await import('./host.js');
        const local = kodaxHost.get(sessionId);
        if (local) {
          projectRoot ??= local.projectRoot;
          activeProvider ??= local.provider;
        }
      } catch {
        // Ignore in isolated adapter tests.
      }
    }

    if (projectRoot) {
      this.sessionProjectRoots.set(sessionId, projectRoot);
    }
    return {
      ...(projectRoot !== undefined ? { projectRoot } : {}),
      ...(activeProvider !== undefined ? { activeProvider } : {}),
    };
  }

  private async syncWikiMountsAfterProviderUpdate(
    client: KodaXHostClient<'local'>,
    sessionId: string,
    activeProvider: string | undefined,
  ): Promise<void> {
    const context = await this.resolveSessionWikiContext(sessionId, activeProvider);
    if (!context.projectRoot) return;
    await this.applySessionPolicyAndWikis(
      client,
      sessionId,
      context.activeProvider,
      context.projectRoot,
    );
  }

  /**
   * Synchronizes mounted wikis (writableRoots, readOnlyRoots, PromptSpec.context) and,
   * for Partner sessions, the Partner preset policy (ADR-012) before a Run starts or when
   * mounts/provider change.
   */
  private async applySessionPolicyAndWikis(
    client: KodaXHostClient<'local'>,
    sessionId: string,
    providerOverride?: string,
    projectRootOverride?: string,
    options?: {
      readonly partner?: boolean;
      readonly initialSettings?: WikiSessionSettingsSnapshot;
      readonly forcePolicyUpdate?: boolean;
    },
  ): Promise<{
    readonly partner: boolean;
    readonly prepared?: PreparedWikiSessionMounts;
    readonly projectRoot?: string;
    readonly activeProvider?: string;
  }> {
    const partner = options?.partner ?? (await this.isPartnerSession(client, sessionId));
    const basePolicy = partner
      ? await (
          await import('./runtime/partner-host-tools.js')
        ).partnerSessionPolicy(async () => client, sessionId)
      : undefined;

    const context = await this.resolveSessionWikiContext(
      sessionId,
      providerOverride,
      projectRootOverride,
    );
    if (!context.projectRoot) {
      if (basePolicy !== undefined) {
        await client.call('session.policy.update', {
          requestId: randomUUID(),
          sessionId,
          policy: basePolicy,
        });
      }
      return { partner };
    }

    const prepared = await this.wikiSync.syncSession({
      client,
      sessionId,
      projectRoot: context.projectRoot,
      ...(context.activeProvider !== undefined ? { activeProvider: context.activeProvider } : {}),
      ...(basePolicy !== undefined ? { basePolicy } : {}),
      ...(options?.forcePolicyUpdate ? { forcePolicyUpdate: true } : {}),
      ...(options?.initialSettings !== undefined
        ? { initialSettings: options.initialSettings }
        : {}),
      kodaxHome: this.profileRoot,
    });
    return {
      partner,
      prepared,
      projectRoot: context.projectRoot,
      ...(context.activeProvider !== undefined ? { activeProvider: context.activeProvider } : {}),
    };
  }

  private async partnerInputPrompt(
    client: KodaXHostClient<'local'>,
    sessionId: string,
    text: string,
  ) {
    const { partnerInputPrompt } = await import('./runtime/partner-host-tools.js');
    return partnerInputPrompt(async () => client, sessionId, text);
  }

  /**
   * The v2 leases an input goes with, recorded before it is sent. One sent again (a queue
   * recovery, a retry after a restart) keeps those it was accepted with, and a steer those
   * of the Run it joins: the Host takes neither under other leases.
   */
  private async hostInputLeasesWithContext(
    client: KodaXHostClient<'local'>,
    sessionId: string,
    inputId: string,
    joinsRunId?: string,
    initialSettings?: WikiSessionSettingsSnapshot,
  ): Promise<{
    readonly leases: HostInputLeases;
    readonly settingsSnapshot?: WikiSessionSettingsSnapshot;
    readonly partner?: boolean;
  }> {
    const owner =
      joinsRunId === undefined
        ? inputId
        : (await client.call('run.get', { runId: joinsRunId })).run.inputId;
    const recorded =
      owner === undefined
        ? undefined
        : await this.recordedHostInputLeases(client, sessionId, owner);
    let leases: HostInputLeases;
    let settingsSnapshot = initialSettings;
    let partner: boolean | undefined;
    if (recorded) {
      partner = await this.isPartnerSession(client, sessionId);
      leases = await this.adoptHostInputLeases(client, sessionId, recorded, partner);
    } else {
      const resolved = await this.hostRunLeasesWithContext(
        client,
        sessionId,
        undefined,
        initialSettings,
      );
      leases = resolved.leases;
      settingsSnapshot = resolved.settingsSnapshot;
      partner = resolved.partner;
    }
    await this.captureInputAuthorization(client, sessionId, inputId, leases);
    return {
      leases,
      ...(settingsSnapshot !== undefined ? { settingsSnapshot } : {}),
      ...(partner !== undefined ? { partner } : {}),
    };
  }

  private async recordedHostInputLeases(
    client: KodaXHostClient<'local'>,
    sessionId: string,
    inputId: string,
  ): Promise<HostInputLeases | undefined> {
    const recorded = await this.readCapturedInputAuthorization(client, sessionId, inputId);
    return recorded && hostInputLeasesOf(recorded);
  }

  /** Takes back recorded leases after a restart; one the Host no longer holds stays gone. */
  private async adoptHostInputLeases(
    client: KodaXHostClient<'local'>,
    sessionId: string,
    leases: HostInputLeases,
    partner?: boolean,
  ): Promise<HostInputLeases> {
    const book = this.hostLeases(client);
    const { leaseId, providers } = leases.credential;
    await this.hostCredentialLease(book, sessionId, providers, leaseId, true);
    const lent = await this.sessionToolLease(client, sessionId, partner);
    await book.hostTools(leases.hostTools.leaseId, lent.tools, lent.answer, true);
    return leases;
  }

  /** One lease per Session, providers and key epoch: sent again it finds the lease it made. */
  private hostCredentialLease(
    book: HostLeaseBook,
    sessionId: string,
    providers: readonly string[],
    requestId?: string,
    adopt = false,
    authorize = (request: RuntimeScopedCredentialRequest) =>
      isAuthorizedRunCredentialPurpose(request.target, request.purpose),
  ): Promise<string> {
    const fenced = this.credentialResolver === readProviderCredential;
    const id =
      requestId ??
      `${HOST_CREDENTIAL_LEASE}${leaseDigest([sessionId, providers, fenced ? providers.map(providerCredentialEpoch) : []])}`;
    const broker = createScopedRuntimeCredentialBroker({
      providers,
      sessionId,
      authorize,
      credentialEpoch: fenced ? providerCredentialEpoch : undefined,
      requireConnectionProof: fenced,
      readCredential: this.credentialResolver,
    });
    this.hostCredentialLeases.set(id, providers);
    return book.credential(
      id,
      providers,
      (request) => broker(scopedCredentialRequest(request)),
      adopt,
    );
  }

  /** What a Run left part-way by a replaced Host borrows when this client continues it. */
  private async hostRecoveryLeases(runId: string) {
    const client = await this.requireClient();
    const { run } = await client.call('run.get', { runId });
    const recorded =
      run.inputId === undefined
        ? undefined
        : await this.recordedHostInputLeases(client, run.sessionId, run.inputId);
    return runLeases(
      recorded
        ? await this.adoptHostInputLeases(client, run.sessionId, recorded)
        : await this.hostRunLeases(client, run.sessionId, run.provider),
    );
  }

  private async hostMcpServers() {
    const client = await this.requireClient();
    const { items } = await client.call('mcp.server.list');
    return items;
  }

  async listRuntimeMcpConfig(): Promise<Readonly<Record<string, McpServerConfig>>> {
    return Object.fromEntries(
      (await this.hostMcpServers()).map((server) => [
        server.name,
        projectHostMcpServer(server).config,
      ]),
    );
  }

  async listRuntimeMcpStatus(): Promise<McpServerStatus[]> {
    return (await this.hostMcpServers()).map(projectHostMcpServer);
  }

  async reloadRuntimeMcp(): Promise<{ readonly servers: McpServerStatus[] }> {
    const client = await this.requireClient();
    const { items } = await client.call('mcp.server.reload', { requestId: randomUUID() });
    return { servers: items.map(projectHostMcpServer) };
  }

  async listRuntimeMcpTools(server: string, forceRefresh?: boolean) {
    const host = await this.requireClient();
    const { items } = forceRefresh
      ? await host.call('mcp.tool.refresh', { requestId: randomUUID(), server })
      : await host.call('mcp.tool.list', { server });
    return projectHostMcpTools(items, server);
  }

  async listRuntimeSkills(projectRoot: string) {
    const client = await this.requireClient();
    await ensureSpaceBuiltinSkillsOnHost(client, this.profileRoot);
    const { items } = await client.call('skill.list', { projectRoot });
    // skill.discover drops a source the IPC schema does not know.
    return items.map((skill) => ({ ...skill, source: skill.source as SkillSource }));
  }

  /** v2 lists exactly the commands a person may start through `command.execute`. */
  async listRuntimeCommands(projectRoot?: string) {
    return this.hostCommands(await this.requireClient(), projectRoot);
  }

  /** v2 exposes active execution tools per Session via `tool.list`. */
  private async extensionExecutionTools(
    client: KodaXHostClient<'local'>,
    sessionId?: string,
  ): Promise<Set<string> | undefined> {
    const targetSessionId =
      sessionId ?? this.foregroundObservationSessionId ?? this.observations.keys().next().value;
    if (!targetSessionId) return undefined;
    try {
      const { items } = await client.call('tool.list', { sessionId: targetSessionId });
      return new Set(items.map((tool) => tool.name));
    } catch (error: unknown) {
      if (isHostError(error, 'not_found')) return undefined;
      throw error;
    }
  }

  private async hostCommands(client: KodaXHostClient<'local'>, projectRoot?: string) {
    const { items } = await client.call(
      'command.list',
      projectRoot === undefined ? {} : { projectRoot },
    );
    return items;
  }

  async resolveToolInvocation(prompt: string, projectRoot: string, sessionId?: string) {
    return resolveRuntimeToolInvocation(prompt, async (name) => {
      const client = await this.requireClient();
      // v2 dropped `catalog.resolveCommand`; the name is matched against `command.list`.
      const command = findHostCommand(await this.hostCommands(client, projectRoot), name);
      if (command?.source === 'extension') {
        const tools = await this.extensionExecutionTools(client, sessionId);
        if (tools !== undefined && !tools.has(`extension_command__${command.name}`)) {
          throw new Error(
            'This extension command has no managed execution tool. Configuration-only commands must run in the KodaX CLI owner.',
          );
        }
      }
      return command ?? null;
    });
  }

  async listRuntimeAgentRegistrations(input?: {
    readonly sessionId?: string;
    readonly projectRoot?: string;
  }): Promise<ExternalAgentRegistrationSummaryT[]> {
    const client = await this.requireClient();
    const { items: registrations } = await client.call('agent.registration.list');
    let actorAgentsById: ReadonlyMap<
      string,
      HostCallResult<'actor.agents', 'local'>['items'][number]
    > = new Map();
    if (input?.sessionId) {
      try {
        const { items } = await client.call('actor.agents', {
          sessionId: input.sessionId,
          readOnly: true,
        });
        actorAgentsById = new Map(items.map((item) => [item.id, item]));
      } catch (error) {
        if (!isHostError(error, 'not_found')) throw error;
      }
    }
    return registrations.map((registration) =>
      projectHostRegistration(registration, actorAgentsById.get(registration.agentId)),
    );
  }

  async listRuntimeDispatchableAgents(input: {
    readonly sessionId?: string;
    readonly projectRoot?: string;
    readonly readOnly: boolean;
  }): Promise<DispatchableAgentListingT[]> {
    const client = await this.requireClient();
    const checkedAt = new Date().toISOString();
    if (input.sessionId) {
      try {
        const { items } = await client.call('actor.agents', {
          sessionId: input.sessionId,
          readOnly: input.readOnly,
        });
        return items.map((item) => projectHostDispatchableAgent(item, checkedAt));
      } catch (error) {
        if (!isHostError(error, 'not_found')) throw error;
      }
    }
    const { items } = await client.call('agent.registration.list');
    return items.map((registration) =>
      projectHostRegistrationAsDispatchable(registration, input.readOnly, checkedAt),
    );
  }

  async preflightRuntimeAgent(input: {
    readonly agentId: string;
    readonly sessionId?: string;
    readonly projectRoot?: string;
    readonly readOnly: boolean;
    readonly expectedConfigurationRevision?: string;
  }) {
    const listings = await this.listRuntimeDispatchableAgents({
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
      ...(input.projectRoot ? { projectRoot: input.projectRoot } : {}),
      readOnly: input.readOnly,
    });
    const entry = listings.find((item) => item.descriptor.agentId === input.agentId);
    return preflightHostAgent(entry, input.expectedConfigurationRevision);
  }

  async listRuntimeActorTasks(sessionId: string, agentId?: string): Promise<ExternalAgentTaskT[]> {
    const client = await this.requireClient();
    await this.assertHostSession(client, sessionId);
    const tree = await client.call('actor.tree', { sessionId });
    const details = await Promise.all(
      tree.items
        .filter((actor) => actor.kind === 'external')
        .map((actor) => client.call('actor.get', { sessionId, actorPath: actor.path })),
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
    const client = await this.requireClient();
    this.assertCanStartWork(client);
    await this.assertHostSession(client, input.sessionId);
    const taskName = `external-${input.agentId.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 48)}`;
    let started: HostCallResult<'actor.spawn', 'local'>;
    const requestId = await createHostRequestId();
    this.assertCanStartWork(client);
    try {
      started = await client.call('actor.spawn', {
        requestId,
        sessionId: input.sessionId,
        taskName,
        objective: input.objective,
        agent: {
          id: input.agentId,
          readOnly: input.readOnly,
          ...(input.expectedConfigurationRevision
            ? { ifRevision: input.expectedConfigurationRevision }
            : {}),
        },
      });
    } catch (error) {
      const translated = translateExternalAgentSpawnError(input.agentId, error);
      if (translated) throw translated;
      throw error;
    }
    this.spaceOwnedAgentTurns.add(
      `${input.sessionId}\u0000${started.actorPath}\u0000${started.turnId}`,
    );
    const detail = await client.call('actor.get', {
      sessionId: input.sessionId,
      actorPath: started.actorPath,
    });
    const turn = detail.turns.find((item) => item.turnId === started.turnId);
    if (!turn) throw new Error('Coder daemon did not retain the accepted external Agent turn.');
    return projectRuntimeActorTask(input.sessionId, detail, turn);
  }

  async runtimeActorTaskEvents(
    sessionId: string,
    taskId: string,
    cursor: number,
  ): Promise<{ events: ExternalAgentTaskEventT[]; nextCursor: number }> {
    const { client, identity, detail, turn } = await this.runtimeActorTaskContext(
      sessionId,
      taskId,
    );
    const output = await client.call('actor.output', {
      sessionId,
      actorPath: identity.actorPath,
      turnId: identity.turnId,
    });
    return projectRuntimeActorTaskEvents(taskId, detail, turn, output, cursor);
  }

  private async runtimeActorTask(sessionId: string, taskId: string): Promise<ExternalAgentTaskT> {
    const { client, identity, detail, turn } = await this.runtimeActorTaskContext(
      sessionId,
      taskId,
    );
    const output = await client.call('actor.output', {
      sessionId,
      actorPath: identity.actorPath,
      turnId: identity.turnId,
    });
    return projectRuntimeActorTask(sessionId, detail, turn, output);
  }

  private async runtimeActorTaskContext(sessionId: string, taskId: string) {
    const client = await this.requireClient();
    await this.assertHostSession(client, sessionId);
    const identity = decodeRuntimeActorTaskId(taskId);
    let detail: HostCallResult<'actor.get', 'local'>;
    try {
      detail = await client.call('actor.get', {
        sessionId,
        actorPath: identity.actorPath,
      });
    } catch (error) {
      if (isHostError(error, 'not_found', 'actor_not_found')) {
        throw new Error('external Agent turn does not belong to the selected session', {
          cause: error,
        });
      }
      throw error;
    }
    const turn = detail.turns.find((item) => item.turnId === identity.turnId);
    if (!turn || detail.actor.kind !== 'external') {
      throw new Error('external Agent turn does not belong to the selected session');
    }
    return { client, identity, detail, turn };
  }

  async sendRuntimeActorTaskInput(
    sessionId: string,
    taskId: string,
    content: string,
  ): Promise<ExternalAgentTaskT> {
    const { client, identity } = await this.runtimeActorTaskContext(sessionId, taskId);
    const requestId = await createHostRequestId();
    this.assertCanStartWork(client);
    await client.call('actor.send', {
      requestId,
      sessionId,
      actorPath: identity.actorPath,
      text: content,
      classification: 'internal',
    });
    return this.runtimeActorTask(sessionId, taskId);
  }

  async cancelRuntimeActorTask(
    sessionId: string,
    taskId: string,
    reason?: string,
  ): Promise<ExternalAgentTaskT> {
    const { client, identity } = await this.runtimeActorTaskContext(sessionId, taskId);
    await client.call('actor.interrupt', {
      requestId: await createHostRequestId(),
      sessionId,
      actorPath: identity.actorPath,
      turnId: identity.turnId,
      ...(reason !== undefined ? { reason } : {}),
    });
    return this.runtimeActorTask(sessionId, taskId);
  }

  async reconcileRuntimeActorTask(sessionId: string, taskId: string): Promise<ExternalAgentTaskT> {
    return this.runtimeActorTask(sessionId, taskId);
  }

  ownsRuntimeActorTask(taskId: string): boolean {
    return isRuntimeActorTaskId(taskId);
  }

  async preflightDaemonStop(): Promise<HostStopPreflight> {
    return (await this.inspectDaemonStop()).preflight;
  }

  async readIntegrationHealth(): Promise<HostIntegrationHealth | undefined> {
    const client = await this.requireClient();
    const { integrations } = await client.call('host.get');
    return projectHostIntegrationHealth(integrations);
  }

  private async readRuntimeIntegrationHealth(
    client: KodaXHostClient<'local'>,
  ): Promise<HostIntegrationHealth | undefined> {
    const { host, integrations } = await client.call('host.get');
    if (host.id !== client.handshake.host.id) {
      throw new Error(
        'Coder daemon management runtimeId does not match the attached Host identity.',
      );
    }
    return projectHostIntegrationHealth(integrations);
  }

  async inspectDaemonStop(): Promise<HostStopInspection> {
    const client = await this.requireClient();
    const [{ host, integrations }, preflight] = await Promise.all([
      client.call('host.get'),
      client.call('host.preflight'),
    ]);
    if (host.id !== client.handshake.host.id) {
      throw new Error('Coder daemon management Runtime identity changed during inspection.');
    }
    if (!Number.isSafeInteger(preflight.owner.pid) || preflight.owner.pid <= 0) {
      throw new Error('Coder daemon management returned an invalid owner identity.');
    }
    return {
      runtimeId: host.id,
      preflight,
      integrations: projectHostIntegrationHealth(integrations),
    };
  }

  /**
   * Stop the Space-selected Coder daemon while this process still owns a live
   * Host control plane.
   */
  async stopDaemonForCompleteExit(_operationId?: string): Promise<boolean> {
    return this.stopDaemonWithRuntimeExitSettlement();
  }

  /** Cancel local startup waits before draining admitted requests; keep SDK exit verification. */
  pauseStartupForCompleteExit(): () => void {
    this.startupPausedForExit = true;
    let endPause!: () => void;
    this.exitPauseEnded = new Promise<void>((resolve) => {
      endPause = resolve;
    });
    if (this.reconnectTimer !== undefined) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.startupAbort?.abort(
      new DOMException('Runtime startup paused for complete exit.', 'AbortError'),
    );
    return () => {
      if (!this.startupPausedForExit) return;
      this.startupPausedForExit = false;
      endPause();
      if (!this.hasReadyRuntime()) this.scheduleReconnect(true);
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
      !input.client && recovery ? recovery : await this.identityStore.openInstance(metadata);
    let passive: KodaXHostClient<'local'> | undefined;
    if (!input.client && !input.recoverOnly && !recovery) {
      try {
        passive = await this.hostClientFactory(
          this.createHostClientConnectOptions(identity, false),
        );
      } catch (error: unknown) {
        const owner = await this.ownerControl.getState(this.runtimeOwnerTarget());
        if (owner.ownerStatus !== 'unowned') throw error;
      }
    }
    try {
      const result = await settleRuntimeClientExit({
        ...input,
        client: input.client ?? passive,
        homeDir: this.runtimeHomeDir,
        clientInfo: identity,
        onAccepted: async (receipt) => {
          await this.identityStore.retireInstance?.(identity.instanceId, {
            requestId: receipt.id,
            runtimeId: receipt.runtimeId,
          });
        },
      });
      if (result.status !== 'blocked' && !input.client) {
        const confirmed = await this.identityStore.openExitRecovery?.(metadata);
        if (confirmed) await this.identityStore.clearExitRecovery?.(confirmed.instanceId);
      }
      return result;
    } finally {
      if (passive)
        void closeHostClientInstance(passive).catch((error) =>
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
    const client = this.hasReadyRuntime() ? await this.requireClient() : undefined;
    const previousRollbackState = this.rollbackInProgress;
    this.rollbackInProgress = true;
    if (this.reconnectTimer !== undefined) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    let settlement: RuntimeExitSettlement;
    try {
      settlement = await this.requestClientExitSettlement(client);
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
    if (client)
      void closeHostClientInstance(client).catch((error) =>
        console.warn('[runtime] exit transport close failed:', sanitizeDiagnosticError(error)),
      );
    this.client = null;
    this.closingClient = null;
    await this.close();
    this.rollbackInProgress = previousRollbackState;
    return runtimeExitConfirmsHostStopped(settlement);
  }

  async close(): Promise<void> {
    if (this.closePromise !== null) return this.closePromise;
    const client = this.closingClient ?? this.client;
    if (client !== null) this.closingClient = client;
    const initializing = this.initializePromise;
    this.unsubscribeCredentialInvalidation();
    this.stopConnectionListener?.();
    this.stopConnectionListener = undefined;
    this.hostObservation?.close();
    this.hostObservation = undefined;
    this.hostDocument = undefined;
    this.hostDocumentAuthoritative = false;
    this.hostIdentity = undefined;
    this.stopIntegrationHealthPolling();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.client = null;
    this.workflowSessionIds.clear();
    this.workflowSessionOwnership.clear();
    this.spaceOwnedRunIds.clear();
    this.spaceOwnedAgentTurns.clear();
    this.activeRuns.clear();
    this.localCompactionCallsBySession.clear();
    this.profileCursors.clear();
    this.persistedIdentityTokens.clear();
    this.runtimeSessionIds.clear();
    this.verifiedOutOfPageSessionRuns.clear();
    this.rejectedOutOfPageSessionRuns.clear();
    this.outOfPageVerificationWarnings.clear();
    this.liveProjectionRevisions.clear();
    this.productViews.clear();
    this.unsentDrafts.clear();
    this.submittedDrafts.clear();
    this.acceptedInputObservationDemands.clear();
    this.runtimeProfileSnapshotPromise = null;
    this.integrationHealth = undefined;
    this.integrationHealthFingerprint = '';
    this.stopAllActorObservations();
    this.actorSnapshotPromises.clear();
    for (const state of this.observations.values()) this.closeObservationState(state);
    this.observations.clear();
    this.observationPromises.clear();
    this.desiredObservations.clear();
    this.runtimeReadyObservers.clear();
    this.enterClosedState();
    this.startupAbort?.abort(new Error('Runtime host closed during startup'));
    const closing = (async () => {
      const errors: unknown[] = [];
      try {
        if (client) {
          await closeHostClientInstance(client);
          if (this.closingClient === client) this.closingClient = null;
        } else await (initializing?.catch(() => undefined) ?? Promise.resolve());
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
