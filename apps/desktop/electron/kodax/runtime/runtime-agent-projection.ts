import type { HostCallResult } from '@kodax-ai/kodax/client';
import type {
  AgentActorLatestTurnT,
  AgentActorProgressItemT,
  AgentActorSummaryT,
  AgentActorTreeSnapshotT,
  DispatchableAgentListingT,
  ExternalAgentRegistrationSummaryT,
  ExternalAgentTaskEventT,
  ExternalAgentTaskT,
} from '@kodax-space/space-ipc-schema';

import { agentIterationProgressSchema } from '@kodax-space/space-ipc-schema';

export type HostActorTree = HostCallResult<'actor.tree', 'local'>;
export type HostActorDetail = HostCallResult<'actor.get', 'local'>;
export type HostActorTurn = HostActorDetail['turns'][number];
export type HostActorOutput = HostCallResult<'actor.output', 'local'>;
export type HostActorEvent = NonNullable<HostCallResult<'actor.wait', 'local'>['event']>;
export type HostActorAgent = HostCallResult<'actor.agents', 'local'>['items'][number];
export type HostAgentRegistration = HostCallResult<
  'agent.registration.list',
  'local'
>['items'][number];

const TASK_ID_PREFIX = 'runtime-actor:';
const MAX_ACTOR_PATH = 2_048;
const MAX_ACTOR_TASK_NAME = 256;
const MAX_ACTOR_TURN_ID = 256;
const MAX_ACTOR_ACTIVITY = 32;
const MAX_ACTOR_SUMMARY = 4_096;

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function boundedText(value: string, max: number): string {
  return value.length <= max ? value : value.slice(0, max);
}

// Accept telemetry additively so an older host can still omit it.
function iterationFields(value: { readonly iteration?: unknown }) {
  const parsed = agentIterationProgressSchema.safeParse(value.iteration);
  return parsed.success ? { iteration: parsed.data } : {};
}

function normalizeActorKind(value: string): AgentActorSummaryT['kind'] {
  switch (value) {
    case 'native':
    case 'constructed':
    case 'workflow':
    case 'external':
      return value;
    default:
      return 'native';
  }
}

function normalizeActorState(value: string): AgentActorSummaryT['state'] {
  switch (value) {
    case 'running':
    case 'idle':
    case 'closed':
      return value;
    default:
      return 'idle';
  }
}

function normalizeTurnState(value: string): AgentActorLatestTurnT['state'] {
  switch (value) {
    case 'accepted':
    case 'running':
    case 'completed':
    case 'failed':
    case 'interrupted':
      return value;
    default:
      return 'failed';
  }
}

function normalizeProgressKind(value: string): AgentActorProgressItemT['kind'] {
  switch (value) {
    case 'status':
    case 'tool':
    case 'assistant':
      return value;
    default:
      return 'status';
  }
}

function normalizeCapabilitySupport(
  value: unknown,
): 'supported' | 'unsupported' | 'conditional' {
  return value === 'supported' || value === 'conditional' || value === 'unsupported'
    ? value
    : 'unsupported';
}

function normalizeCapabilities(
  record: Record<string, unknown>,
): ExternalAgentRegistrationSummaryT['capabilities'] {
  return {
    streaming: normalizeCapabilitySupport(record.streaming),
    durableTasks: normalizeCapabilitySupport(record.durableTasks),
    inputRequired: normalizeCapabilitySupport(record.inputRequired),
    cancellation: normalizeCapabilitySupport(record.cancellation),
    artifacts: normalizeCapabilitySupport(record.artifacts),
  };
}

function normalizeRemoteEffect(value: unknown): 'none' | 'read' | 'write' | 'unknown' {
  return value === 'none' || value === 'read' || value === 'write' || value === 'unknown'
    ? value
    : 'unknown';
}

function normalizeWorkspaceEffect(value: unknown): 'none' | 'proposal' {
  return value === 'proposal' ? 'proposal' : 'none';
}

function normalizeDispatchableWorkspaceEffect(
  value: unknown,
): 'none' | 'proposal' | 'direct' {
  return value === 'proposal' || value === 'direct' ? value : 'none';
}

function normalizeExternalProtocol(value: string): 'native' | 'a2a' | 'mcp' | 'http' {
  return value === 'a2a' || value === 'mcp' || value === 'http' ? value : 'a2a';
}

function normalizeHealth(
  record: Record<string, unknown> | undefined,
): ExternalAgentRegistrationSummaryT['health'] {
  if (!record) return undefined;
  const status = record.status;
  if (status !== 'healthy' && status !== 'degraded' && status !== 'unhealthy') {
    return undefined;
  }
  const rawCheckedAt = record.checkedAt;
  const checkedAt =
    typeof rawCheckedAt === 'number' && Number.isFinite(rawCheckedAt)
      ? iso(rawCheckedAt)
      : typeof rawCheckedAt === 'string' && rawCheckedAt.length > 0
        ? boundedText(rawCheckedAt, 128)
        : iso(Date.now());
  const rawRetryAfterMs = record.retryAfterMs;
  const retryAfterMs =
    typeof rawRetryAfterMs === 'number' &&
    Number.isFinite(rawRetryAfterMs) &&
    rawRetryAfterMs >= 0
      ? Math.trunc(rawRetryAfterMs)
      : undefined;
  const rawDiagnostic = record.diagnostic;
  const diagnostic =
    typeof rawDiagnostic === 'string' && rawDiagnostic.length > 0
      ? boundedText(rawDiagnostic, 1_024)
      : undefined;
  return {
    status,
    checkedAt,
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
    ...(diagnostic !== undefined ? { diagnostic } : {}),
  };
}

export function projectRuntimeActorTreeSnapshot(
  runtimeId: string,
  sessionId: string,
  tree: HostActorTree,
  eventCursor: number,
): AgentActorTreeSnapshotT {
  const visibleActors = tree.items.filter(
    (actor) =>
      actor.path.length > 0 &&
      actor.path.length <= MAX_ACTOR_PATH &&
      (actor.parentPath === undefined || actor.parentPath.length <= MAX_ACTOR_PATH),
  );
  const root = visibleActors.find((actor) => actor.path === '/root');
  const prioritizedActors = visibleActors
    .filter((actor) => actor !== root)
    .sort((left, right) => {
      const leftActive =
        left.currentTurnId !== undefined ||
        left.latestTurn?.state === 'accepted' ||
        left.latestTurn?.state === 'running';
      const rightActive =
        right.currentTurnId !== undefined ||
        right.latestTurn?.state === 'accepted' ||
        right.latestTurn?.state === 'running';
      if (leftActive !== rightActive) return leftActive ? -1 : 1;
      if (left.updatedAt !== right.updatedAt) return right.updatedAt - left.updatedAt;
      if (left.revision !== right.revision) return right.revision - left.revision;
      return left.path.localeCompare(right.path);
    });
  const selectedActors = root
    ? [root, ...prioritizedActors.slice(0, 255)]
    : prioritizedActors.slice(0, 256);

  return {
    runtimeId: boundedText(runtimeId, 256),
    sessionId: boundedText(sessionId, 256),
    rootPath: '/root',
    revision: tree.revision,
    eventCursor,
    activeNonRootTurns: tree.activeNonRootTurns,
    maxConcurrentThreads: Math.max(1, tree.maxConcurrentThreads),
    actors: selectedActors.map((actor) => ({
      path: actor.path,
      taskName: boundedText(
        actor.taskName || actor.path.split('/').at(-1) || 'Agent',
        MAX_ACTOR_TASK_NAME,
      ),
      ...(actor.parentPath ? { parentPath: actor.parentPath } : {}),
      kind: normalizeActorKind(actor.kind),
      state: normalizeActorState(actor.state),
      ...(actor.currentTurnId
        ? { currentTurnId: boundedText(actor.currentTurnId, MAX_ACTOR_TURN_ID) }
        : {}),
      createdAt: boundedText(iso(actor.createdAt), 128),
      updatedAt: boundedText(iso(actor.updatedAt), 128),
      revision: actor.revision,
      ...(actor.latestTurn
        ? {
            latestTurn: {
              turnId: boundedText(actor.latestTurn.turnId, MAX_ACTOR_TURN_ID),
              state: normalizeTurnState(actor.latestTurn.state),
              ...iterationFields(actor.latestTurn),
              ...(actor.latestTurn.terminationReason === 'iteration_limit'
                ? { terminationReason: 'iteration_limit' as const }
                : {}),
              summary: boundedText(actor.latestTurn.summary, MAX_ACTOR_SUMMARY),
              summaryTruncated:
                actor.latestTurn.summaryTruncated ||
                actor.latestTurn.summary.length > MAX_ACTOR_SUMMARY,
              recentActivity: actor.latestTurn.recentActivity
                .slice(-MAX_ACTOR_ACTIVITY)
                .map((activity) => ({
                  ...iterationFields(activity),
                  sequence: activity.sequence,
                  kind: normalizeProgressKind(activity.kind),
                  summary: boundedText(activity.summary, MAX_ACTOR_SUMMARY),
                  createdAt: boundedText(iso(activity.createdAt), 128),
                })),
            },
          }
        : {}),
    })),
  };
}

export function isRuntimeActorTaskId(taskId: string): boolean {
  return taskId.startsWith(TASK_ID_PREFIX);
}

export interface RuntimeActorTaskIdentity {
  readonly actorPath: string;
  readonly turnId: string;
}

export function encodeRuntimeActorTaskId(identity: RuntimeActorTaskIdentity): string {
  const encoded = `${TASK_ID_PREFIX}${Buffer.from(identity.actorPath).toString('base64url')}.${Buffer.from(identity.turnId).toString('base64url')}`;
  if (encoded.length > 256) throw new Error('Runtime Actor task identity exceeds the IPC limit.');
  return encoded;
}

export function decodeRuntimeActorTaskId(taskId: string): RuntimeActorTaskIdentity {
  if (!taskId.startsWith(TASK_ID_PREFIX)) throw new Error('task is not owned by the Coder daemon');
  const separator = taskId.indexOf('.', TASK_ID_PREFIX.length);
  if (separator < 0) throw new Error('invalid Runtime Actor task identity');
  const actorPath = Buffer.from(
    taskId.slice(TASK_ID_PREFIX.length, separator),
    'base64url',
  ).toString('utf8');
  const turnId = Buffer.from(taskId.slice(separator + 1), 'base64url').toString('utf8');
  if (!actorPath.startsWith('/') || !turnId) throw new Error('invalid Runtime Actor task identity');
  return { actorPath, turnId };
}

export function projectHostDispatchableAgent(
  item: HostActorAgent,
  checkedAt = iso(Date.now()),
): DispatchableAgentListingT {
  return {
    descriptor: {
      agentId: boundedText(item.id, 256),
      displayName: boundedText(item.name, 128),
      ...(item.description ? { description: boundedText(item.description, 2_048) } : {}),
      origin: 'external',
      protocol: item.protocol,
      configurationRevision: boundedText(item.configurationRevision, 256),
      skills: [],
      inputModalities: [],
      outputModalities: [],
      capabilities: {
        streaming: item.control.streaming ? 'supported' : 'unsupported',
        durableTasks: 'conditional',
        inputRequired: item.control.followup ? 'supported' : 'unsupported',
        cancellation: item.control.interrupt ? 'supported' : 'unsupported',
        artifacts: item.control.artifacts ? 'supported' : 'unsupported',
      },
      effects: {
        remote: item.effects.remote,
        workspace: item.effects.workspace,
      },
    },
    dispatchability: {
      status: item.dispatch.status,
      checkedAt: boundedText(checkedAt, 128),
      reasons: item.dispatch.reasons.slice(0, 32).map((reason) => boundedText(reason, 1_024)),
      ...(item.dispatch.retryAfterMs !== undefined
        ? { retryAfterMs: Math.max(0, Math.trunc(item.dispatch.retryAfterMs)) }
        : {}),
    },
  };
}

export function projectHostRegistrationAsDispatchable(
  registration: HostAgentRegistration,
  readOnly: boolean,
  checkedAt = iso(Date.now()),
): DispatchableAgentListingT {
  const capabilities = normalizeCapabilities(registration.capabilities);
  const remote = normalizeRemoteEffect(registration.effects.remote);
  const workspace = normalizeDispatchableWorkspaceEffect(registration.effects.workspace);
  const health = normalizeHealth(registration.health);
  const reasons: string[] = [];
  let status: DispatchableAgentListingT['dispatchability']['status'] = 'dispatchable';

  if (!registration.enabled) {
    status = 'unavailable';
    reasons.push('external agent registration is disabled');
  }
  if (readOnly && (remote === 'write' || workspace === 'direct')) {
    status = 'unavailable';
    reasons.push('read-only dispatch forbids remote or workspace writes');
  }
  if (health?.status === 'unhealthy') {
    status = 'unavailable';
    reasons.push(health.diagnostic ?? 'external agent is unhealthy');
  } else if (health?.status === 'degraded' && status === 'dispatchable') {
    status = 'degraded';
    if (health.diagnostic) reasons.push(health.diagnostic);
  }
  for (const diagnostic of registration.diagnostics) {
    if (diagnostic && !reasons.includes(diagnostic)) reasons.push(diagnostic);
  }

  return {
    descriptor: {
      agentId: boundedText(registration.agentId, 256),
      displayName: boundedText(registration.displayName, 128),
      ...(registration.description
        ? { description: boundedText(registration.description, 2_048) }
        : {}),
      origin: 'external',
      protocol: normalizeExternalProtocol(registration.protocol),
      configurationRevision: boundedText(registration.configurationRevision, 256),
      skills: [],
      inputModalities: [],
      outputModalities: [],
      capabilities,
      effects: { remote, workspace },
    },
    dispatchability: {
      status,
      checkedAt: boundedText(health?.checkedAt ?? checkedAt, 128),
      reasons: reasons.slice(0, 32).map((reason) => boundedText(reason, 1_024)),
      ...(health?.retryAfterMs !== undefined ? { retryAfterMs: health.retryAfterMs } : {}),
    },
  };
}

export function projectHostRegistration(
  summary: HostAgentRegistration,
  actorAgent?: HostActorAgent,
): ExternalAgentRegistrationSummaryT {
  const capabilities = normalizeCapabilities(summary.capabilities);
  const health = normalizeHealth(summary.health);
  return {
    agentId: boundedText(summary.agentId, 256),
    displayName: boundedText(summary.displayName, 128),
    ...(summary.description ? { description: boundedText(summary.description, 2_048) } : {}),
    enabled: summary.enabled,
    adapterKind: 'runtime',
    configurationRevision: boundedText(summary.configurationRevision, 256),
    credentialConfigured: summary.credentialConfigured,
    skills: [],
    inputRequired: actorAgent
      ? actorAgent.control.followup
      : capabilities.inputRequired === 'supported',
    capabilities,
    effects: {
      remote: normalizeRemoteEffect(summary.effects.remote),
      workspace: normalizeWorkspaceEffect(summary.effects.workspace),
    },
    ...(health ? { health } : {}),
    diagnostics: summary.diagnostics
      .slice(0, 32)
      .map((diagnostic) => boundedText(diagnostic, 1_024)),
  };
}

export function preflightHostAgent(
  entry: DispatchableAgentListingT | undefined,
  expectedConfigurationRevision?: string,
  checkedAt = iso(Date.now()),
): {
  readonly ok: boolean;
  readonly descriptor?: DispatchableAgentListingT['descriptor'];
  readonly dispatchability: DispatchableAgentListingT['dispatchability'];
  readonly reasons: string[];
} {
  if (!entry) {
    const reasons = ['agent is not registered'];
    return {
      ok: false,
      dispatchability: {
        status: 'unavailable',
        checkedAt: boundedText(checkedAt, 128),
        reasons,
      },
      reasons,
    };
  }
  const reasons = [...entry.dispatchability.reasons];
  if (
    expectedConfigurationRevision !== undefined &&
    entry.descriptor.configurationRevision !== expectedConfigurationRevision
  ) {
    reasons.push('configuration revision changed');
  }
  if (entry.dispatchability.status !== 'dispatchable' && reasons.length === 0) {
    reasons.push(`agent is ${entry.dispatchability.status}`);
  }
  const boundedReasons = reasons.slice(0, 32).map((reason) => boundedText(reason, 1_024));
  return {
    ok: entry.dispatchability.status === 'dispatchable' && boundedReasons.length === 0,
    descriptor: entry.descriptor,
    dispatchability: entry.dispatchability,
    reasons: boundedReasons,
  };
}

function stringMetadata(turn: HostActorTurn, key: string): string | undefined {
  const value = turn.metadata?.[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function taskState(state: string): ExternalAgentTaskT['state'] {
  switch (state) {
    case 'accepted':
      return 'submitted';
    case 'running':
      return 'working';
    case 'completed':
      return 'completed';
    case 'failed':
      return 'failed';
    case 'interrupted':
      return 'canceled';
    default:
      return 'unknown';
  }
}

export function projectRuntimeActorTask(
  sessionId: string,
  detail: HostActorDetail,
  turn: HostActorTurn,
  output?: HostActorOutput,
): ExternalAgentTaskT {
  const protocol = stringMetadata(turn, 'protocol');
  const normalizedProtocol =
    protocol === 'a2a' || protocol === 'mcp' || protocol === 'http' ? protocol : 'native';
  const state = taskState(output?.state ?? turn.state);
  const progress = output?.progress ?? turn.progress ?? [];
  const latestProgress = progress.at(-1)?.summary;
  const outputText = output?.output ?? turn.output;
  const errorText = output?.error ?? turn.error;
  const artifactDetails = output?.artifactDetails ?? turn.artifactDetails;
  return {
    taskId: encodeRuntimeActorTaskId({ actorPath: detail.actor.path, turnId: turn.turnId }),
    agentId: stringMetadata(turn, 'agentId') ?? detail.actor.taskName,
    objective: turn.objective.slice(0, 4_096),
    state,
    cancellation: state === 'canceled' ? 'confirmed' : 'none',
    route: 'external',
    protocol: normalizedProtocol,
    configurationRevision:
      stringMetadata(turn, 'configurationRevision') ??
      stringMetadata(turn, 'expectedConfigurationRevision') ??
      'runtime-managed',
    parentTaskId: sessionId,
    createdAt: iso(turn.createdAt),
    updatedAt: iso(turn.completedAt ?? turn.startedAt ?? detail.actor.updatedAt),
    ...(latestProgress ? { progress: { message: latestProgress.slice(0, 4_096) } } : {}),
    ...(outputText ? { output: outputText.slice(0, 16_384) } : {}),
    ...(errorText ? { error: errorText.slice(0, 4_096) } : {}),
    ...(artifactDetails
      ? {
          artifacts: artifactDetails.slice(0, 64).map((artifact) => ({
            name: artifact.name.slice(0, 512),
            ...(artifact.mimeType ? { mimeType: artifact.mimeType.slice(0, 256) } : {}),
            ...(artifact.size !== undefined ? { size: Math.max(0, Math.trunc(artifact.size)) } : {}),
            ...(artifact.hash ? { hash: artifact.hash.slice(0, 256) } : {}),
            ...(artifact.provenance ? { provenance: artifact.provenance.slice(0, 1_024) } : {}),
            ...(artifact.producingAgentId
              ? { producingAgentId: artifact.producingAgentId.slice(0, 256) }
              : {}),
            ...(artifact.remoteTaskId
              ? { remoteTaskId: artifact.remoteTaskId.slice(0, 256) }
              : {}),
          })),
        }
      : {}),
  };
}

/**
 * Synthesizes deterministic lifecycle audit events from v2 `actor.get` + `actor.output`
 * because the v2 Host protocol intentionally omits an `actor.events` replay RPC.
 */
export function projectRuntimeActorTaskEvents(
  taskId: string,
  detail: HostActorDetail,
  turn: HostActorTurn,
  output: HostActorOutput | undefined,
  cursor: number,
): { events: ExternalAgentTaskEventT[]; nextCursor: number } {
  const timeline: ExternalAgentTaskEventT[] = [];
  let seq = 0;
  const push = (event: Omit<ExternalAgentTaskEventT, 'taskId' | 'seq'>) => {
    seq += 1;
    timeline.push({ taskId, seq, ...event });
  };

  push({
    timestamp: iso(turn.createdAt),
    type: 'submitted',
    state: 'submitted',
  });

  const currentState = taskState(output?.state ?? turn.state);
  if (turn.startedAt !== undefined || currentState === 'working') {
    push({
      timestamp: iso(turn.startedAt ?? turn.createdAt),
      type: 'state',
      state: 'working',
    });
  }

  for (const item of output?.progress ?? turn.progress ?? []) {
    push({
      timestamp: iso(item.createdAt),
      type: 'progress',
      progress: { message: boundedText(item.summary, 4_096) },
    });
  }

  const terminalAt = iso(turn.completedAt ?? detail.actor.updatedAt);
  const outputText = output?.output ?? turn.output;
  const errorText = output?.error ?? turn.error;
  if (currentState === 'completed') {
    push({
      timestamp: terminalAt,
      type: 'state',
      state: 'completed',
      ...(outputText ? { output: boundedText(outputText, 16_384) } : {}),
    });
  } else if (currentState === 'failed') {
    push({
      timestamp: terminalAt,
      type: 'state',
      state: 'failed',
      ...(errorText ? { error: boundedText(errorText, 4_096) } : {}),
    });
  } else if (currentState === 'canceled') {
    push({
      timestamp: terminalAt,
      type: 'cancellation',
      state: 'canceled',
      cancellation: 'confirmed',
    });
  }

  const events = timeline.filter((event) => event.seq > cursor).slice(0, 512);
  const nextCursor = events.reduce((next, event) => Math.max(next, event.seq), cursor);
  return { events, nextCursor };
}

export function projectRuntimeActorEvent(
  event: HostActorEvent,
): ExternalAgentTaskEventT | undefined {
  if (!event.turnId) return undefined;
  const taskId = encodeRuntimeActorTaskId({ actorPath: event.actorPath, turnId: event.turnId });
  const base = { taskId, seq: event.sequence, timestamp: iso(event.createdAt) };
  switch (event.kind) {
    case 'actor_spawned':
      return { ...base, type: 'submitted', state: 'submitted' };
    case 'turn_started':
      return { ...base, type: 'state', state: 'working' };
    case 'message_delivered':
    case 'turn_progress':
      return {
        ...base,
        type: 'progress',
        ...(event.progress
          ? { progress: { message: event.progress.summary.slice(0, 4_096) } }
          : {}),
      };
    case 'turn_completed':
      return { ...base, type: 'state', state: 'completed' };
    case 'turn_failed':
      return { ...base, type: 'state', state: 'failed' };
    case 'turn_interrupted':
      return { ...base, type: 'cancellation', state: 'canceled', cancellation: 'confirmed' };
    case 'actor_closed':
      return { ...base, type: 'state', state: 'unknown' };
    default:
      return undefined;
  }
}
