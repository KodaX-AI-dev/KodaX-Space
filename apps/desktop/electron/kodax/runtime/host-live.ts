/**
 * The live projection Space sends over IPC, made from the SDK v2 Session view and the
 * `run.get` facts of the working and the last Run. Pure: the adapter reads the facts,
 * this module shapes them and says which live domains changed.
 */
import { isDeepStrictEqual } from 'node:util';
import {
  type AgentChildLiveT,
  MAX_RUNTIME_REASON,
  spaceRuntimeRunPhaseSchema,
  spaceRuntimeRunProjectionSchema,
  spaceRuntimeSessionSettingsSchema,
  spaceRuntimeToolSandboxSchema,
  type SpaceRuntimeToolSandboxT,
  type SpaceSessionLiveChangedT,
  type SpaceSessionLiveProjectionT,
} from '@kodax-space/space-ipc-schema';
import { getDiagnosticsLogger } from '../../diagnostics/runtime.js';
import { projectHostInteractions } from './coder-daemon-projection.js';
import { activeViewRunId, hostRunReason, type HostRun } from './host-run-control.js';
import { formatToolProgress, type HostView, type ProductQueueItem } from './host-transcript.js';
import {
  parseRuntimeFailureDetail,
  runtimeFailurePresentation,
  runtimeRetryAvailableAt,
} from './runtime-failure.js';

type Live = SpaceSessionLiveProjectionT;
type RunProjection = NonNullable<Live['activeRun']>;
export type LiveChange = SpaceSessionLiveChangedT['change'];
export type LiveBody = Pick<
  Live,
  | 'activeRun'
  | 'iteration'
  | 'queuedRuns'
  | 'lastTerminalRun'
  | 'activeTools'
  | 'todos'
  | 'managedTask'
  | 'compacting'
  | 'settings'
  | 'queuedInputs'
  | 'interactions'
  | 'backgroundShells'
  | 'wake'
>;
export type InputRecovery = 'restoring' | 'ready' | 'unavailable' | 'blocked';

export interface LiveFacts {
  readonly sessionId: string;
  readonly view: HostView;
  /** `run.get` answers by Run id: the working Run and the Session's last Run, once read. */
  readonly runs: ReadonlyMap<string, HostRun>;
  readonly queue: readonly ProductQueueItem[];
  readonly inputRecovery?: ReadonlyMap<string, InputRecovery>;
  /** Bumped by the adapter each time the view's settings change. */
  readonly settingsRevision: number;
}

const RUN_PHASES: ReadonlySet<string> = new Set(spaceRuntimeRunPhaseSchema.options);
const TERMINAL = spaceRuntimeRunProjectionSchema.shape.terminal.unwrap();
const terminalCode = TERMINAL.shape.code.catch('unknown');
const ENDED: ReadonlySet<string> = new Set(TERMINAL.shape.kind.options);
const TODO_STATUSES: ReadonlySet<string> = new Set([
  'pending',
  'in_progress',
  'completed',
  'failed',
  'skipped',
  'cancelled',
]);
const SETTINGS_VALUE = spaceRuntimeSessionSettingsSchema.shape.value.shape;
const SETTING_KEYS = [
  'provider',
  'model',
  'effort',
  'permissionMode',
  'workMode',
  'toolMode',
  'autoModeClassifierModel',
] as const;
const GENERIC_END_REASONS: Readonly<Record<string, string>> = {
  failed: 'Runtime run failed',
  cancelled: 'cancelled',
  interrupted: 'Runtime run interrupted',
};

function defined<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;
}

const WAITING_KINDS: ReadonlySet<string> = new Set(['context', 'paused', 'handoff']);
const BACKGROUND_SHELL_STATUSES: ReadonlySet<string> = new Set([
  'running',
  'done',
  'failed',
  'stopped',
]);
const SANDBOXED_TOOL_NAMES: ReadonlySet<string> = new Set(['bash', 'script_exec']);

function projectToolSandbox(
  sandbox: HostView['sandbox'] | undefined,
): SpaceRuntimeToolSandboxT | undefined {
  if (!sandbox) return undefined;
  const parsed = spaceRuntimeToolSandboxSchema.safeParse({ version: 1, ...sandbox });
  return parsed.success ? parsed.data : undefined;
}

function projectWaiting(
  waiting: HostView['runs'][number]['waiting'] | undefined,
): RunProjection['waiting'] {
  if (!waiting) return undefined;
  const kind = WAITING_KINDS.has(waiting.kind)
    ? (waiting.kind as NonNullable<RunProjection['waiting']>['kind'])
    : ('unknown' as const);
  return defined({
    kind,
    since: waiting.since,
    reason: waiting.reason ? waiting.reason.slice(0, MAX_RUNTIME_REASON) : undefined,
    detail: waiting.detail ? waiting.detail.slice(0, MAX_RUNTIME_REASON) : undefined,
    interactionId: waiting.interactionId,
    requiredTokens: waiting.requiredTokens,
    availableTokens: waiting.availableTokens,
  });
}

function activeRun(facts: LiveFacts): RunProjection | undefined {
  const runId = activeViewRunId(facts.view.runs);
  const viewRun = facts.view.runs.find((item) => item.id === runId);
  if (runId === undefined || viewRun === undefined) return undefined;
  const run = facts.runs.get(runId);
  const waiting = viewRun.waiting ?? run?.waiting;
  const workModeParsed = SETTINGS_VALUE.workMode.safeParse(facts.view.settings.workMode || undefined);
  const toolModeParsed = SETTINGS_VALUE.toolMode.safeParse(facts.view.settings.toolMode || undefined);
  const activeChildren =
    facts.view.activity?.runId === runId ? facts.view.activity.children : undefined;
  return defined({
    runId,
    sessionId: facts.sessionId,
    originOperationId: run?.inputId,
    phase: RUN_PHASES.has(viewRun.phase) ? (viewRun.phase as RunProjection['phase']) : 'running',
    workMode: workModeParsed.success ? workModeParsed.data : undefined,
    toolMode: toolModeParsed.success ? toolModeParsed.data : undefined,
    activeSubtaskCount:
      activeChildren && activeChildren.length > 0 ? activeChildren.length : undefined,
    startedAt: run?.startedAt,
    contextRecovery:
      waiting?.kind === 'context'
        ? defined({
            waitingSince: waiting.since ?? 0,
            requiredTokens: waiting.requiredTokens,
            availableTokens: waiting.availableTokens,
          })
        : undefined,
    waiting: projectWaiting(waiting),
    stop: run?.stop && {
      requestedAt: run.stop.requestedAt ?? 0,
      state: run.stop.confirmed ? ('confirmed' as const) : ('unknown' as const),
      outcome: 'unknown' as const,
      reason: 'Stop requested.',
    },
  });
}

type FailureFields = Pick<
  RunProjection,
  'failureKind' | 'failureDetail' | 'retriable' | 'action' | 'retryAvailableAt'
>;

function failureProjection(run: HostRun, endedAt: number | undefined): FailureFields {
  const failure = run.outcome?.failure;
  if (failure === undefined) return {};
  const parsed = parseRuntimeFailureDetail({
    failureKind: failure.kind,
    stage: failure.stage,
    providerErrorCode: failure.code,
    safeMessage: failure.safeMessage,
    detail: failure.detail,
    skillName: failure.skillName,
    retryAfterMs: failure.retryAfterMs,
    historyRejected: failure.historyRejected,
    requestId: failure.providerRequestId,
    httpStatus: failure.httpStatus,
  });
  if (parsed.issuePaths.length > 0)
    getDiagnosticsLogger()?.warn('runtime-host', 'run_failure_sanitized', undefined, {
      runId: run.id,
      issuePaths: parsed.issuePaths.join(','),
    });
  const detail = parsed.detail && (defined(parsed.detail) as typeof parsed.detail);
  if (detail === undefined) return {};
  const retryAvailableAt = runtimeRetryAvailableAt(endedAt, detail.retryAfterMs);
  const presentation = runtimeFailurePresentation(
    detail.failureKind,
    detail.providerErrorCode,
    retryAvailableAt !== undefined ? detail.retryAfterMs : undefined,
  );
  return defined({
    failureKind: detail.failureKind,
    failureDetail: detail,
    retriable: presentation.retriable,
    action: presentation.action,
    retryAvailableAt,
  });
}

function lastTerminalRun(facts: LiveFacts): RunProjection | undefined {
  const lastRun = facts.view.session.lastRun;
  if (lastRun === undefined) return undefined;
  const run = facts.runs.get(lastRun.id);
  const outcome = run?.outcome;
  const status = outcome?.status ?? lastRun.status;
  if (!ENDED.has(status)) return undefined;
  const kind = status as NonNullable<RunProjection['terminal']>['kind'];
  const completedAt = run?.endedAt ?? lastRun.endedAt;
  const failure = run ? failureProjection(run, completedAt) : {};
  const signalReason = hostRunReason(outcome?.signalReason);
  return defined({
    runId: lastRun.id,
    sessionId: facts.sessionId,
    originOperationId: run?.inputId,
    phase: kind,
    startedAt: run?.startedAt,
    completedAt,
    terminal:
      outcome &&
      defined({
        revision: 0,
        kind,
        code: terminalCode.parse(outcome.code),
        effectOutcome: outcome.effects,
        failureKind: failure.failureKind,
        signal: outcome.signal,
        signalReason,
      }),
    ...failure,
    terminalReason: (
      failure.failureDetail?.safeMessage ??
      hostRunReason(outcome?.message) ??
      signalReason ??
      GENERIC_END_REASONS[kind]
    )?.slice(0, MAX_RUNTIME_REASON),
  });
}

type HostManagedTask = NonNullable<NonNullable<HostView['activity']>['managedTask']>;

/** v2's managed task under the names Space's AMA views read. */
function managedTask(task: HostManagedTask | undefined): Live['managedTask'] {
  if (!task) return undefined;
  return defined({
    harnessProfile: task.harnessProfile?.slice(0, 64),
    phase: task.phase?.slice(0, 64),
    activeWorkerId: task.workerId?.slice(0, 128),
    activeWorkerTitle: task.workerTitle?.slice(0, 256),
    childFanoutClass: task.childFanoutClass?.slice(0, 64),
    childFanoutCount: task.fanoutCount,
    currentRound: task.round,
    maxRounds: task.maximumRounds,
    note: task.breadcrumb?.slice(0, 1024),
    globalWorkBudget: task.globalWorkBudget,
    budgetUsage: task.budgetUsage,
    budgetApprovalRequired: task.budgetApprovalRequired,
    idleWaiting: false,
  });
}

function activityProjection(facts: LiveFacts) {
  const activity = facts.view.activity;
  const iteration = activity?.iteration;
  return {
    iteration:
      activity?.runId !== undefined && iteration
        ? { runId: activity.runId, current: iteration.current, max: iteration.maximum }
        : undefined,
    managedTask: managedTask(activity?.managedTask),
    todos: (activity?.todos ?? [])
      .filter((todo) => TODO_STATUSES.has(todo.status) && todo.subject.length > 0)
      .map((todo) =>
        defined({
          id: todo.id,
          content: todo.subject.slice(0, 2048),
          status: todo.status as Live['todos'][number]['status'],
          activeForm: todo.activeForm?.slice(0, 2048),
        }),
      ),
  };
}

function activeTools(view: HostView): Live['activeTools'] {
  const sandbox = projectToolSandbox(view.sandbox);
  return view.items.flatMap(({ state, at, tool }) =>
    state === 'live' && tool?.status === 'running'
      ? [
          defined({
            toolCallId: tool.callId,
            name: tool.name.slice(0, 128),
            startedAt: tool.startedAt ?? at ?? 0,
            progress: formatToolProgress(tool, 1024),
            sandbox: SANDBOXED_TOOL_NAMES.has(tool.name) ? sandbox : undefined,
          }),
        ]
      : [],
  );
}

/** Settings v2 names the way Space does; a value Space cannot hold is left out. */
function settings(facts: LiveFacts): NonNullable<Live['settings']> {
  const value: Record<string, unknown> = {};
  for (const key of SETTING_KEYS) {
    const parsed = SETTINGS_VALUE[key].safeParse(facts.view.settings[key] || undefined);
    if (parsed.success && parsed.data !== undefined) value[key] = parsed.data;
  }
  return { revision: facts.settingsRevision, value };
}

function queuedInputs(facts: LiveFacts): Live['queuedInputs'] {
  return facts.queue.map((item, index) =>
    defined({
      inputId: item.inputId,
      originOperationId: item.inputId,
      sessionId: facts.sessionId,
      delivery: item.delivery,
      state: 'queued' as const,
      createdAt: item.enqueuedAt,
      contentPreview: item.text.slice(0, 4096),
      recovery: facts.inputRecovery?.get(item.inputId),
      admissionError: item.admissionError,
      position: index + 1,
    }),
  );
}

/** v2 interactions projected directly into Space's interaction DTOs. */
function interactions(view: HostView, sessionId: string): Live['interactions'] {
  return projectHostInteractions(view.interactions, sessionId, view.session.executionCwd);
}

function backgroundShells(view: HostView): Live['backgroundShells'] {
  const list = view.backgroundShells;
  if (!list || list.length === 0) return undefined;
  return list.slice(0, 256).map((shell) => {
    const status =
      shell.status && BACKGROUND_SHELL_STATUSES.has(shell.status)
        ? (shell.status as NonNullable<Live['backgroundShells']>[number]['status'])
        : ('running' as const);
    return defined({
      id: shell.id.slice(0, 128),
      command: shell.command.slice(0, 4096),
      startedAt: shell.startedAt,
      status,
      exitCode: shell.exitCode,
      endedAt: shell.endedAt,
      monitor: shell.monitor === true ? (true as const) : undefined,
      outputFile: shell.outputFile ? shell.outputFile.slice(0, 4096) : undefined,
    });
  });
}

function wakeState(view: HostView): Live['wake'] {
  const wake = view.wake;
  if (!wake || (wake.pending === 0 && !wake.held)) return undefined;
  return defined({
    pending: Math.max(0, Math.trunc(wake.pending)),
    held: wake.held
      ? defined({
          reason: wake.held.reason.slice(0, 128),
          waitingFor: wake.held.waitingFor ? wake.held.waitingFor.slice(0, 256) : undefined,
        })
      : undefined,
  });
}

export function projectLiveView(facts: LiveFacts): LiveBody {
  const run = activeRun(facts);
  const activity = activityProjection(facts);
  return defined({
    activeRun: run,
    iteration: activity.iteration,
    queuedRuns: [],
    lastTerminalRun: lastTerminalRun(facts),
    activeTools: activeTools(facts.view),
    todos: activity.todos,
    managedTask: activity.managedTask,
    compacting: facts.view.activity?.compacting === true ? (true as const) : undefined,
    settings: settings(facts),
    queuedInputs: queuedInputs(facts),
    interactions: interactions(facts.view, facts.sessionId),
    backgroundShells: backgroundShells(facts.view),
    wake: wakeState(facts.view),
  });
}

const RUN_SCOPED_CLEARED = {
  iteration: undefined,
  activeTools: [],
  managedTask: undefined,
  interactions: [],
} satisfies Partial<LiveBody>;

/**
 * The live domain changes that take `previous` to `next`, in the order the renderer applies
 * them. A Run that starts or ends resets the run-scoped domains first; the ones still set in
 * `next` are then restated.
 */
export function liveViewChanges(previous: LiveBody, next: LiveBody): LiveChange[] {
  const changes: LiveChange[] = [];
  const reset =
    previous.activeRun !== undefined && previous.activeRun.runId !== next.activeRun?.runId;
  const started =
    next.activeRun !== undefined && next.activeRun.runId !== previous.activeRun?.runId;
  const base = reset || started ? { ...previous, ...RUN_SCOPED_CLEARED } : previous;
  const same = <K extends keyof LiveBody>(key: K) => isDeepStrictEqual(base[key], next[key]);
  const terminalChanged = !isDeepStrictEqual(previous.lastTerminalRun, next.lastTerminalRun);
  if (reset || started || !same('activeRun') || !same('iteration')) {
    changes.push(
      defined({
        domain: 'run' as const,
        activeRun: next.activeRun ?? null,
        queuedRuns: next.queuedRuns,
        iteration: next.iteration,
        lastTerminalRun: terminalChanged ? next.lastTerminalRun : undefined,
        resetRunScopedState: reset || started ? (true as const) : undefined,
      }),
    );
  } else if (terminalChanged && next.lastTerminalRun !== undefined) {
    changes.push({ domain: 'terminal', lastTerminalRun: next.lastTerminalRun });
  }
  if (!same('activeTools')) changes.push({ domain: 'tools', activeTools: next.activeTools });
  if (!same('todos')) changes.push({ domain: 'todos', todos: next.todos });
  if (!same('managedTask'))
    changes.push({ domain: 'managedTask', managedTask: next.managedTask ?? null });
  if (previous.compacting !== next.compacting)
    changes.push({ domain: 'compaction', compacting: next.compacting === true });
  if (next.settings !== undefined && !same('settings'))
    changes.push({ domain: 'settings', settings: next.settings });
  if (!same('queuedInputs')) changes.push({ domain: 'queue', queuedInputs: next.queuedInputs });
  if (!same('interactions'))
    changes.push({ domain: 'interaction', interactions: next.interactions });
  if (
    !isDeepStrictEqual(previous.backgroundShells, next.backgroundShells) ||
    !isDeepStrictEqual(previous.wake, next.wake)
  ) {
    changes.push({
      domain: 'background',
      backgroundShells: next.backgroundShells ?? [],
      wake: next.wake ?? null,
    });
  }
  return changes;
}

/** The view's running children as Space's live child rows. */
export function viewChildLive(view: HostView): AgentChildLiveT[] {
  return (view.activity?.children ?? []).map((child) =>
    defined({
      id: child.id.slice(0, 2048),
      label: (child.label || child.id).slice(0, 2048),
      startedAt: child.startedAt,
      tool:
        child.kind === 'tool'
          ? {
              id: child.id.slice(0, 512),
              name: (child.detail || 'tool').slice(0, 256),
              status: 'running' as const,
              startedAt: child.startedAt,
            }
          : undefined,
      thinking: child.kind !== 'tool' && child.detail ? child.detail.slice(-400) : undefined,
    }),
  );
}
