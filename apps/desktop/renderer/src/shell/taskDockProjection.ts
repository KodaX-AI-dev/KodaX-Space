import type {
  AgentActorTreeSnapshotT,
  SpaceRuntimeBackgroundShellT,
  SpaceRuntimeRunPhaseT,
  SpaceCoderConnectionStateT,
  SpaceRuntimeManagedTaskT,
  SpaceRuntimeWakeStateT,
  WorkflowRunT,
} from '@kodax-space/space-ipc-schema';
import { summarizeTodoProgress } from '../lib/liveTaskProgress.js';
import type { ProductToolCall } from '../features/session/productTools.js';
import {
  buildAgentStatuses,
  scopeAgentActorSnapshotToCurrentTurn,
  type AgentStatusViewModel,
} from './agentStatusProjection.js';
import { messages, type MessageKey } from '../i18n/messages.js';

type TodoItem = {
  readonly id: string;
  readonly content: string;
  readonly status: 'pending' | 'in_progress' | 'completed' | 'failed' | 'skipped' | 'cancelled';
  readonly activeForm?: string;
};

export interface TaskDockMetric {
  readonly key: 'plan' | 'agents' | 'workflow' | 'background';
  readonly label: string;
  readonly value: string;
}

export interface TaskDockRunViewModel {
  readonly mode: 'no_project' | 'idle' | 'running' | 'attention' | 'error' | 'completed';
  readonly severity: 'neutral' | 'info' | 'running' | 'warning' | 'danger' | 'success';
  readonly headline: string;
  readonly detail?: string;
  readonly metrics: readonly TaskDockMetric[];
  readonly primaryTarget?:
    | 'run'
    | 'background'
    | 'plan'
    | 'workflow'
    | 'agents'
    | 'changes'
    | 'sources'
    | 'artifacts'
    | 'context';
  readonly attentionKind?: 'permission' | 'ask_user' | 'budget' | 'error' | 'blocked';
}

export interface BuildTaskDockRunInput {
  readonly connectionState?: SpaceCoderConnectionStateT;
  readonly hasProject: boolean;
  readonly hasSession: boolean;
  readonly pendingSend: boolean;
  readonly isStreaming: boolean;
  readonly runtimePhase?: SpaceRuntimeRunPhaseT;
  readonly todos?: readonly TodoItem[];
  readonly managedStatus?: SpaceRuntimeManagedTaskT;
  readonly actorSnapshot?: AgentActorTreeSnapshotT;
  readonly rootIteration?: AgentStatusViewModel['iteration'];
  readonly workflowRuns?: readonly WorkflowRunT[];
  readonly backgroundShells?: readonly SpaceRuntimeBackgroundShellT[];
  readonly wake?: SpaceRuntimeWakeStateT;
  /** The current turn's Agent tool calls, which name the Actors this turn started. */
  readonly turnToolCalls?: readonly ProductToolCall[];
  readonly hasPermissionRequest?: boolean;
  readonly hasAskUserRequest?: boolean;
  readonly t?: (key: MessageKey, vars?: Record<string, string | number>) => string;
}

export function buildTaskDockRunView(input: BuildTaskDockRunInput): TaskDockRunViewModel {
  const t = input.t ?? defaultTranslate;
  if (input.connectionState !== undefined && input.connectionState !== 'ready') {
    const pending =
      input.connectionState === 'connecting' || input.connectionState === 'reconnecting';
    return attention(
      t(pending ? 'runtime.startup.starting' : 'runtime.startup.unavailable'),
      t('runtime.startup.serviceDescription'),
      'blocked',
    );
  }
  let agentStatuses: readonly AgentStatusViewModel[] | null = null;
  const getAgents = (): readonly AgentStatusViewModel[] => {
    if (agentStatuses === null) {
      agentStatuses = buildAgentStatuses(
        input.managedStatus,
        t,
        scopeAgentActorSnapshotToCurrentTurn(input.actorSnapshot, input.turnToolCalls ?? []),
        input.rootIteration,
        input.runtimePhase,
      );
    }
    return agentStatuses;
  };

  if (!input.hasProject) {
    return {
      mode: 'no_project',
      severity: 'neutral',
      headline: t('taskDock.openProjectHeadline'),
      detail: t('taskDock.openProjectDetail'),
      metrics: [],
      primaryTarget: 'run',
    };
  }

  if (input.runtimePhase === 'unknown') {
    return attention(t('taskDock.runUnconfirmed'), t('bottom.runUnconfirmed'), 'blocked');
  }
  const runningShells = (input.backgroundShells ?? []).filter(
    (shell) => shell.status === 'running',
  );
  if (
    !input.isStreaming &&
    !input.pendingSend &&
    ['interrupted', 'cancelled', 'completed', 'failed'].includes(input.runtimePhase ?? '')
  ) {
    const failed = input.runtimePhase === 'failed';
    const completed = input.runtimePhase === 'completed';
    if (!failed) {
      const backgroundView = buildBackgroundActivityView(
        runningShells,
        input.wake,
        input,
        getAgents(),
        t,
      );
      if (backgroundView) return backgroundView;
    }
    return {
      mode: failed ? 'error' : completed ? 'completed' : 'idle',
      severity: failed ? 'danger' : completed ? 'success' : 'neutral',
      headline: t(
        failed ? 'taskDock.runError' : completed ? 'taskDock.runComplete' : 'taskDock.runStopped',
      ),
      detail: t(
        failed
          ? 'taskDock.runErrorDetail'
          : completed
            ? 'taskDock.runCompleteDetail'
            : 'taskDock.readyNext',
      ),
      metrics: buildMetrics(input, getAgents(), t),
      primaryTarget: 'run',
    };
  }
  if (input.hasPermissionRequest) {
    return attention(t('taskDock.permissionNeeded'), t('taskDock.permissionDetail'), 'permission');
  }
  if (input.hasAskUserRequest) {
    return attention(t('taskDock.answerNeeded'), t('taskDock.answerDetail'), 'ask_user');
  }
  if (input.managedStatus?.budgetApprovalRequired) {
    return attention(
      t('taskDock.budgetApprovalNeeded'),
      t('taskDock.budgetApprovalDetail'),
      'budget',
    );
  }

  const activeWorkflow = input.workflowRuns?.find(
    (run) => run.status === 'running' || run.status === 'paused',
  );
  if (activeWorkflow) {
    return {
      mode: 'running',
      severity: 'running',
      headline:
        activeWorkflow.displayName || activeWorkflow.workflowName || t('taskDock.workflowRunning'),
      detail: activeWorkflow.latestMessage ?? t('taskDock.workflowActive'),
      metrics: buildMetrics(input, getAgents(), t),
      primaryTarget: 'workflow',
    };
  }

  const agents = getAgents();
  const activeAgent =
    agents.find((agent) => agent.state === 'active' && agent.id !== '/root') ??
    agents.find((agent) => agent.state === 'active');
  if (activeAgent) {
    return {
      mode: 'running',
      severity: 'running',
      headline: t('taskDock.agentWorking', { title: activeAgent.title }),
      detail: activeAgent.latest ?? activeAgent.responsibility ?? t('taskDock.agentActive'),
      metrics: buildMetrics(input, agents, t),
      primaryTarget: 'agents',
    };
  }

  const activeTodo = input.todos?.find((todo) => todo.status === 'in_progress');
  if (activeTodo) {
    return {
      mode: 'running',
      severity: 'running',
      headline: t('taskDock.planInProgress'),
      detail: activeTodo.activeForm ?? activeTodo.content,
      metrics: buildMetrics(input, agents, t),
      primaryTarget: 'plan',
    };
  }

  if (input.pendingSend) {
    return {
      mode: 'running',
      severity: 'running',
      headline: t('taskDock.sendingMessage'),
      detail: t('taskDock.turnStarting'),
      metrics: buildMetrics(input, agents, t),
      primaryTarget: 'run',
    };
  }

  if (input.isStreaming) {
    return {
      mode: 'running',
      severity: 'running',
      headline: t('taskDock.runInProgress'),
      detail: t('taskDock.runInProgressDetail'),
      metrics: buildMetrics(input, agents, t),
      primaryTarget: 'run',
    };
  }

  const backgroundView = buildBackgroundActivityView(runningShells, input.wake, input, agents, t);
  if (backgroundView) return backgroundView;

  return {
    mode: 'idle',
    severity: input.hasSession ? 'info' : 'neutral',
    headline: input.hasSession ? t('taskDock.readyNext') : t('taskDock.ready'),
    detail: input.hasSession ? t('taskDock.contextUpdates') : t('taskDock.startSession'),
    metrics: buildMetrics(input, agents, t),
    primaryTarget: 'run',
  };
}

const WAKE_REASON_KEYS: Readonly<Record<string, MessageKey>> = {
  awaiting_user: 'right.backgroundWakeReason.awaiting_user',
  awaiting_handoff: 'right.backgroundWakeReason.awaiting_handoff',
  run_paused: 'right.backgroundWakeReason.run_paused',
  budget_limit: 'right.backgroundWakeReason.budget_limit',
  no_client: 'right.backgroundWakeReason.no_client',
};

function buildBackgroundActivityView(
  runningShells: readonly SpaceRuntimeBackgroundShellT[],
  wake: SpaceRuntimeWakeStateT | undefined,
  input: BuildTaskDockRunInput,
  agents: readonly AgentStatusViewModel[],
  t: (key: MessageKey, vars?: Record<string, string | number>) => string,
): TaskDockRunViewModel | null {
  if (runningShells.length > 0) {
    return {
      mode: 'running',
      severity: 'running',
      headline:
        runningShells.length === 1
          ? t('taskDock.backgroundRunning')
          : t('taskDock.backgroundRunningCount', { count: runningShells.length }),
      detail: runningShells[0]!.command,
      metrics: buildMetrics(input, agents, t),
      primaryTarget: 'background',
    };
  }
  if (wake?.held) {
    const reasonKey = WAKE_REASON_KEYS[wake.held.reason];
    return {
      mode: 'idle',
      severity: 'warning',
      headline: t('taskDock.backgroundWakeHeld'),
      detail: t('right.backgroundWakeReason', {
        reason: reasonKey ? t(reasonKey) : wake.held.reason,
      }),
      metrics: buildMetrics(input, agents, t),
      primaryTarget: 'background',
    };
  }
  if (wake && wake.pending > 0) {
    return {
      mode: 'running',
      severity: 'running',
      headline: t('taskDock.backgroundWaking', { count: wake.pending }),
      detail: t('taskDock.backgroundWakingDetail'),
      metrics: buildMetrics(input, agents, t),
      primaryTarget: 'background',
    };
  }
  return null;
}

function defaultTranslate(key: MessageKey, vars?: Record<string, string | number>): string {
  const message = messages['en-US'][key];
  if (!vars) return message;
  return message.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name) => {
    const value = vars[name];
    return value === undefined ? match : String(value);
  });
}

function attention(
  headline: string,
  detail: string,
  kind: NonNullable<TaskDockRunViewModel['attentionKind']>,
): TaskDockRunViewModel {
  return {
    mode: 'attention',
    severity: 'warning',
    headline,
    detail,
    metrics: [],
    primaryTarget: 'run',
    attentionKind: kind,
  };
}

function buildMetrics(
  input: BuildTaskDockRunInput,
  agents: readonly AgentStatusViewModel[],
  t: (key: MessageKey, vars?: Record<string, string | number>) => string,
): readonly TaskDockMetric[] {
  const metrics: TaskDockMetric[] = [];
  const todos = input.todos ?? [];
  if (todos.length > 0) {
    const progress = summarizeTodoProgress(todos);
    metrics.push({
      key: 'plan',
      label: t('taskDock.metric.plan'),
      value: `${progress.completed}/${progress.total}`,
    });
  }
  if (agents.length > 0) {
    metrics.push({
      key: 'agents',
      label: t('taskDock.metric.agents'),
      value: formatAgentMetricValue(agents, t),
    });
  }
  const activeWorkflowCount =
    input.workflowRuns?.filter((run) => run.status === 'running' || run.status === 'paused')
      .length ?? 0;
  if (activeWorkflowCount > 0) {
    metrics.push({
      key: 'workflow',
      label: t('taskDock.metric.workflow'),
      value: String(activeWorkflowCount),
    });
  }
  const runningBackgroundCount =
    input.backgroundShells?.filter((shell) => shell.status === 'running').length ?? 0;
  if (runningBackgroundCount > 0) {
    metrics.push({
      key: 'background',
      label: t('taskDock.metric.background'),
      value: String(runningBackgroundCount),
    });
  }
  return metrics;
}

function formatAgentMetricValue(
  agents: readonly AgentStatusViewModel[],
  t: (key: MessageKey, vars?: Record<string, string | number>) => string,
): string {
  const total = agents.length;
  const active = agents.filter((agent) => agent.state === 'active').length;
  const completed = agents.filter((agent) => agent.state === 'completed').length;
  if (active > 0 && completed > 0) {
    return t('taskDock.metric.agentsActiveDone', { total, active, completed });
  }
  if (active > 0) return t('taskDock.metric.agentsActive', { total, active });
  if (completed > 0) return t('taskDock.metric.agentsDone', { total, completed });
  return String(total);
}
