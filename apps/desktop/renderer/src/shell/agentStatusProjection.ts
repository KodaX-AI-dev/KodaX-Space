import type {
  AgentActorTreeSnapshotT,
  AgentIterationProgressT,
  SpaceRuntimeManagedTaskT,
  SpaceRuntimeRunPhaseT,
} from '@kodax-space/space-ipc-schema';
import { messages, type MessageKey } from '../i18n/messages.js';
import type { ProductToolCall } from '../features/session/productTools.js';

/** The tools whose output names the Actor turn they started. */
export const AGENT_TURN_TOOLS: ReadonlySet<string> = new Set(['spawn_agent', 'followup_task']);

type ManagedTaskStatus = SpaceRuntimeManagedTaskT;
/** The root row's id when no Actor tree names the root. */
const MAIN_WORKER_ID = '__kodax-space:main__';

const EMPTY_AGENT_STATUSES: readonly AgentStatusViewModel[] = [];
const TERMINAL_AGENT_STATES: Partial<Record<SpaceRuntimeRunPhaseT, AgentStatusViewModel['state']>> =
  {
    completed: 'completed',
    failed: 'error',
    interrupted: 'interrupted',
    cancelled: 'interrupted',
  };
type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;
const DEFAULT_TRANSLATE: Translate = (key) => messages['en-US'][key];
const AGENT_STATUS_CACHE = new WeakMap<
  NonNullable<ManagedTaskStatus>,
  Map<Translate, readonly AgentStatusViewModel[]>
>();
interface ActorStatusCacheEntry {
  withoutManaged?: readonly AgentStatusViewModel[];
  readonly byManaged: WeakMap<NonNullable<ManagedTaskStatus>, readonly AgentStatusViewModel[]>;
}
const ACTOR_STATUS_CACHE = new WeakMap<
  AgentActorTreeSnapshotT,
  Map<Translate, ActorStatusCacheEntry>
>();
const CURRENT_TURN_ACTOR_SNAPSHOT_CACHE = new WeakMap<
  AgentActorTreeSnapshotT,
  WeakMap<readonly ProductToolCall[], AgentActorTreeSnapshotT>
>();

export interface AgentTraceViewModel {
  readonly id: string;
  readonly kind: 'status' | 'tool' | 'assistant';
  readonly summary: string;
  readonly createdAt: string;
}

export interface AgentStatusViewModel {
  readonly id: string;
  readonly title: string;
  readonly role?: string;
  readonly state: 'active' | 'waiting' | 'idle' | 'completed' | 'interrupted' | 'error';
  readonly responsibility?: string;
  readonly phase?: string;
  readonly latest?: string;
  readonly iteration?: AgentIterationProgressT;
  readonly terminationReason?: 'iteration_limit';
  readonly traceCount?: number;
  readonly trace?: readonly AgentTraceViewModel[];
}

export function partitionTaskDockAgents(agents: readonly AgentStatusViewModel[]): {
  readonly visible: readonly AgentStatusViewModel[];
  readonly overflow: readonly AgentStatusViewModel[];
} {
  const visible: AgentStatusViewModel[] = [];
  const overflow: AgentStatusViewModel[] = [];
  let finished = 0;
  for (const agent of agents) {
    const finishedChild = agent.id.startsWith('/root/') &&
      (agent.state === 'completed' || agent.state === 'interrupted' || agent.state === 'error');
    if (finishedChild && ++finished > 3) overflow.push(agent);
    else visible.push(agent);
  }
  return { visible, overflow };
}

export function buildAgentStatuses(
  status: ManagedTaskStatus | undefined,
  t: Translate = DEFAULT_TRANSLATE,
  actorSnapshot?: AgentActorTreeSnapshotT,
  rootIteration?: AgentIterationProgressT,
  runtimePhase?: SpaceRuntimeRunPhaseT,
): readonly AgentStatusViewModel[] {
  let agents = actorSnapshot
    ? buildActorStatuses(actorSnapshot, t, status)
    : buildManagedAgentStatuses(status, t);
  if (runtimePhase) {
    const rootId = actorSnapshot?.rootPath ?? MAIN_WORKER_ID;
    if (!agents.some((agent) => agent.id === rootId))
      agents = [
        { id: rootId, title: t('agent.rootTitle'), role: t('agent.role.main'), state: 'idle' },
        ...agents,
      ];
    agents = agents.map((agent) => {
      if (agent.id !== rootId) return agent;
      const state =
        TERMINAL_AGENT_STATES[runtimePhase] ??
        (runtimePhase === 'unknown' ||
        runtimePhase === 'recovering' ||
        runtimePhase.startsWith('waiting_') ||
        runtimePhase === 'queued'
          ? 'waiting'
          : runtimePhase === 'running'
            ? 'active'
            : agent.state);
      return {
        ...agent,
        state,
        phase: runtimePhase,
        ...(TERMINAL_AGENT_STATES[runtimePhase]
          ? {
              latest: t(
                runtimePhase === 'failed'
                  ? 'taskDock.runError'
                  : runtimePhase === 'completed'
                    ? 'taskDock.runComplete'
                    : 'taskDock.runStopped',
              ),
              responsibility: undefined,
            }
          : {}),
        ...(runtimePhase === 'unknown'
          ? { latest: t('bottom.runUnconfirmed'), responsibility: t('taskDock.runUnconfirmed') }
          : {}),
      };
    });
  }
  if (!rootIteration) return agents;
  return agents.map((agent, index) =>
    (actorSnapshot ? agent.id === actorSnapshot.rootPath : index === 0)
      ? {
          ...agent,
          iteration: rootIteration,
          latest: iterationActivity(rootIteration, agent.latest, t),
        }
      : agent,
  );
}

/**
 * The Runtime Actor tree is cumulative for the lifetime of a Session. Task UI is
 * turn-scoped, so keep only Actors referenced by the latest root turn plus any
 * currently active Actors (and their ancestry/descendants).
 */
export function scopeAgentActorSnapshotToCurrentTurn(
  snapshot: AgentActorTreeSnapshotT | undefined,
  turnCalls: readonly ProductToolCall[],
): AgentActorTreeSnapshotT | undefined {
  if (!snapshot || snapshot.actors.length <= 1) return snapshot;
  const cached = CURRENT_TURN_ACTOR_SNAPSHOT_CACHE.get(snapshot)?.get(turnCalls);
  if (cached) return cached;

  const actorByPath = new Map(snapshot.actors.map((actor) => [actor.path, actor]));
  const selectedPaths = new Set<string>();
  for (const call of turnCalls) {
    if (!call.ended || !AGENT_TURN_TOOLS.has(call.name)) continue;
    const ref = parseActorTurnRef(call.result ?? '');
    if (!ref) continue;
    const actor = actorByPath.get(ref.actorPath);
    if (actor && (actor.currentTurnId === ref.turnId || actor.latestTurn?.turnId === ref.turnId)) {
      selectedPaths.add(actor.path);
    }
  }

  for (const actor of snapshot.actors) {
    if (actor.path !== snapshot.rootPath && isActorTurnActive(actor)) {
      selectedPaths.add(actor.path);
    }
  }

  const selectedPathList = Array.from(selectedPaths);
  const actors = snapshot.actors.filter(
    (actor) =>
      actor.path === snapshot.rootPath ||
      selectedPathList.some(
        (selectedPath) =>
          actor.path === selectedPath ||
          actor.path.startsWith(`${selectedPath}/`) ||
          selectedPath.startsWith(`${actor.path}/`),
      ),
  );
  const scoped =
    actors.length === snapshot.actors.length
      ? snapshot
      : {
          ...snapshot,
          actors,
          activeNonRootTurns: actors.filter(
            (actor) => actor.path !== snapshot.rootPath && isActorTurnActive(actor),
          ).length,
        };
  const byCalls = CURRENT_TURN_ACTOR_SNAPSHOT_CACHE.get(snapshot) ?? new WeakMap();
  byCalls.set(turnCalls, scoped);
  CURRENT_TURN_ACTOR_SNAPSHOT_CACHE.set(snapshot, byCalls);
  return scoped;
}

function parseActorTurnRef(
  content: string,
): { readonly actorPath: string; readonly turnId: string } | null {
  try {
    const parsed: unknown = JSON.parse(content);
    if (!isRecord(parsed)) return null;
    const value = isRecord(parsed.data) ? parsed.data : parsed;
    if (
      typeof value.actorPath !== 'string' ||
      !value.actorPath.startsWith('/root/') ||
      typeof value.turnId !== 'string' ||
      value.turnId.length === 0
    ) {
      return null;
    }
    return { actorPath: value.actorPath, turnId: value.turnId };
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isActorTurnActive(actor: AgentActorTreeSnapshotT['actors'][number]): boolean {
  return (
    actor.currentTurnId !== undefined ||
    actor.latestTurn?.state === 'accepted' ||
    actor.latestTurn?.state === 'running'
  );
}

/** The managed task names only its active worker; that worker is the one row it yields. */
function buildManagedAgentStatuses(
  status: ManagedTaskStatus | undefined,
  t: Translate,
): readonly AgentStatusViewModel[] {
  if (!status?.activeWorkerId) return EMPTY_AGENT_STATUSES;
  const cached = AGENT_STATUS_CACHE.get(status)?.get(t);
  if (cached) return cached;

  const title = status.activeWorkerTitle || 'Worker';
  const view: readonly AgentStatusViewModel[] = [
    {
      id: status.activeWorkerId,
      title: sanitizeWorkerTitle(title, t),
      role: inferRole(title, status.phase, t),
      state: 'active',
      responsibility: status.phase ? humanizePhase(status.phase) : t('agent.working'),
      phase: status.phase,
      latest: status.note,
    },
  ];
  const byTranslate = AGENT_STATUS_CACHE.get(status) ?? new Map();
  byTranslate.set(t, view);
  AGENT_STATUS_CACHE.set(status, byTranslate);
  return view;
}

function buildActorStatuses(
  snapshot: AgentActorTreeSnapshotT,
  t: Translate,
  managedStatus: ManagedTaskStatus | undefined,
): readonly AgentStatusViewModel[] {
  const byTranslate = ACTOR_STATUS_CACHE.get(snapshot) ?? new Map();
  const cacheEntry = byTranslate.get(t);
  const cached = managedStatus
    ? cacheEntry?.byManaged.get(managedStatus)
    : cacheEntry?.withoutManaged;
  if (cached) return cached;
  const foregroundRootStatus = selectForegroundRootStatus(managedStatus, t);
  const view = snapshot.actors.map((actor) => {
    const latestTurn = actor.latestTurn;
    const trace = latestTurn?.recentActivity.map((activity) => ({
      id: `${actor.path}:${latestTurn.turnId}:${activity.sequence}`,
      kind: activity.kind,
      summary: activity.summary,
      createdAt: activity.createdAt,
    }));
    const latestActivity = trace?.at(-1)?.summary;
    const state: AgentStatusViewModel['state'] =
      actor.currentTurnId !== undefined ||
      latestTurn?.state === 'accepted' ||
      latestTurn?.state === 'running'
        ? 'active'
        : latestTurn?.state === 'failed'
          ? 'error'
          : latestTurn?.state === 'interrupted'
            ? 'interrupted'
            : latestTurn?.state === 'completed'
              ? 'completed'
              : 'idle';
    const isRoot = actor.path === snapshot.rootPath;
    const actorStatus: AgentStatusViewModel = {
      id: actor.path,
      title: isRoot ? t('agent.rootTitle') : sanitizeWorkerTitle(actor.taskName, t),
      role: isRoot ? t('agent.role.main') : inferRole(actor.taskName, actor.kind, t),
      state,
      responsibility:
        state === 'active' && (isRoot || actor.kind === 'native')
          ? t('agent.working')
          : actor.kind === 'native'
            ? undefined
            : humanizePhase(actor.kind),
      phase: latestTurn?.state ?? actor.state,
      iteration: latestTurn?.iteration,
      terminationReason: latestTurn?.terminationReason,
      latest: iterationActivity(
        latestTurn?.iteration,
        latestActivity ??
          (latestTurn?.summary && latestTurn.summary !== latestTurn.state
            ? latestTurn.summary
            : undefined),
        t,
      ),
      traceCount: trace?.length,
      trace,
    };
    if (!isRoot || !foregroundRootStatus) return actorStatus;

    // KodaX's /root Actor is a permanent control Actor: it stays `running` and
    // deliberately owns no Turn. The foreground managed Worker remains the
    // canonical source for the root task's live phase, activity and completion.
    // Only merge it into /root; recursive/non-root lifecycle stays Actor-owned.
    return {
      ...actorStatus,
      state: foregroundRootStatus.state,
      responsibility: foregroundRootStatus.responsibility,
      phase: foregroundRootStatus.phase,
      latest: foregroundRootStatus.latest,
    };
  });
  const nextCacheEntry: ActorStatusCacheEntry = cacheEntry ?? {
    byManaged: new WeakMap(),
  };
  if (managedStatus) nextCacheEntry.byManaged.set(managedStatus, view);
  else nextCacheEntry.withoutManaged = view;
  byTranslate.set(t, nextCacheEntry);
  ACTOR_STATUS_CACHE.set(snapshot, byTranslate);
  return view;
}

function selectForegroundRootStatus(
  status: ManagedTaskStatus | undefined,
  t: Translate,
): AgentStatusViewModel | undefined {
  return buildManagedAgentStatuses(status, t)[0];
}

function sanitizeWorkerTitle(title: string, t: Translate): string {
  const trimmed = title.trim();
  if (trimmed.length === 0) return t('agent.fallbackTitle');
  if (/^[a-f0-9_-]{10,}$/i.test(trimmed)) return t('agent.fallbackTitle');
  return trimmed;
}

function inferRole(title: string, phase: string | undefined, t: Translate): string {
  const source = `${title} ${phase ?? ''}`.toLowerCase();
  if (source.includes('research') || source.includes('source')) return t('agent.role.research');
  if (source.includes('review') || source.includes('verify')) return t('agent.role.review');
  if (source.includes('write') || source.includes('edit')) return t('agent.role.implementation');
  if (source.includes('test')) return t('agent.role.verification');
  return t('agent.role.worker');
}

function humanizePhase(phase: string): string {
  return phase
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^./, (ch) => ch.toUpperCase());
}

/** Latest iteration is independent of tool text and the bounded trace ring. */
function iterationActivity(
  iteration: AgentIterationProgressT | undefined,
  activity: string | undefined,
  t: Translate,
): string | undefined {
  if (!iteration) return activity;
  const count =
    iteration.max > 0 ? iteration.current + '/' + iteration.max : String(iteration.current);
  const detail = activity
    ?.replace(/\[\d+(?:\/\d+)?\]\s*/u, '')
    .replace(/^Iteration \d+(?:\/\d+)?$/u, '');
  return [t('agent.iteration') + ' ' + count, detail].filter(Boolean).join(' · ');
}
