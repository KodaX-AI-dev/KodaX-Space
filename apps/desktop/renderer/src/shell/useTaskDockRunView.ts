import { useMemo } from 'react';
import { useSessionWorkflowRuns } from '../features/workflow/WorkflowPanel.js';
import { useI18n } from '../i18n/I18nProvider.js';
import { useAppStore } from '../store/appStore.js';
import { useProductToolCalls } from '../features/session/productTools.js';
import { AGENT_TURN_TOOLS } from './agentStatusProjection.js';
import {
  buildTaskDockRunView,
  type BuildTaskDockRunInput,
  type TaskDockRunViewModel,
} from './taskDockProjection.js';
import { useActivityState } from './ActivitySpinner.js';

interface CachedRunView {
  readonly input: BuildTaskDockRunInput;
  readonly view: TaskDockRunViewModel;
}

let cachedRunView: CachedRunView | null = null;

export interface UseTaskDockRunViewResult {
  readonly view: TaskDockRunViewModel;
  readonly hasProject: boolean;
  readonly hasSession: boolean;
}

export function useTaskDockRunView(): UseTaskDockRunViewResult {
  const { t } = useI18n();
  const currentProjectPath = useAppStore((s) => s.currentProjectPath);
  const currentSessionId = useAppStore((s) => s.currentSessionId);
  const connectionState = useAppStore((s) => s.runtimeConnection.state);
  const pendingSend = useAppStore((s) =>
    currentSessionId ? (s.pendingSendBySession[currentSessionId] ?? false) : false,
  );
  const { isStreaming, iteration: rootIteration, runtimePhase } = useActivityState();
  const todos = useAppStore((s) =>
    currentSessionId ? s.liveProjectionBySession[currentSessionId]?.todos : undefined,
  );
  const managedStatus = useAppStore((s) =>
    currentSessionId ? s.liveProjectionBySession[currentSessionId]?.managedTask : undefined,
  );
  const backgroundShells = useAppStore((s) =>
    currentSessionId ? s.liveProjectionBySession[currentSessionId]?.backgroundShells : undefined,
  );
  const wake = useAppStore((s) =>
    currentSessionId ? s.liveProjectionBySession[currentSessionId]?.wake : undefined,
  );
  const actorSnapshot = useAppStore((s) =>
    currentSessionId ? s.agentActorSnapshotBySession[currentSessionId] : undefined,
  );
  const turnToolCalls = useProductToolCalls(currentSessionId, 'turn', AGENT_TURN_TOOLS);
  const hasPermissionRequest = useAppStore((s) =>
    currentSessionId
      ? s.permissionQueue.some((request) => request.sessionId === currentSessionId)
      : false,
  );
  const hasAskUserRequest = useAppStore((s) =>
    currentSessionId
      ? s.askUserQueue.some((request) => request.sessionId === currentSessionId)
      : false,
  );
  const workflowRuns = useSessionWorkflowRuns();
  const hasProject = currentProjectPath !== null;
  const hasSession = currentSessionId !== null;

  const view = useMemo(
    () =>
      getCachedTaskDockRunView({
        connectionState,
        hasProject,
        hasSession,
        pendingSend,
        isStreaming,
        runtimePhase,
        rootIteration,
        todos,
        managedStatus,
        actorSnapshot,
        workflowRuns,
        backgroundShells,
        wake,
        turnToolCalls,
        hasPermissionRequest,
        hasAskUserRequest,
        t,
      }),
    [
      connectionState,
      hasProject,
      hasSession,
      pendingSend,
      isStreaming,
      runtimePhase,
      rootIteration,
      todos,
      managedStatus,
      actorSnapshot,
      workflowRuns,
      backgroundShells,
      wake,
      turnToolCalls,
      hasPermissionRequest,
      hasAskUserRequest,
      t,
    ],
  );

  return { view, hasProject, hasSession };
}

export function getCachedTaskDockRunView(input: BuildTaskDockRunInput): TaskDockRunViewModel {
  if (cachedRunView && sameRunViewInput(cachedRunView.input, input)) {
    return cachedRunView.view;
  }
  const view = buildTaskDockRunView(input);
  cachedRunView = { input, view };
  return view;
}

function sameRunViewInput(a: BuildTaskDockRunInput, b: BuildTaskDockRunInput): boolean {
  return (
    a.connectionState === b.connectionState &&
    a.hasProject === b.hasProject &&
    a.hasSession === b.hasSession &&
    a.pendingSend === b.pendingSend &&
    a.isStreaming === b.isStreaming &&
    a.runtimePhase === b.runtimePhase &&
    a.rootIteration?.current === b.rootIteration?.current &&
    a.rootIteration?.max === b.rootIteration?.max &&
    a.todos === b.todos &&
    a.managedStatus === b.managedStatus &&
    a.actorSnapshot === b.actorSnapshot &&
    sameArrayItems(a.workflowRuns, b.workflowRuns) &&
    sameArrayItems(a.backgroundShells, b.backgroundShells) &&
    a.wake === b.wake &&
    a.turnToolCalls === b.turnToolCalls &&
    a.hasPermissionRequest === b.hasPermissionRequest &&
    a.hasAskUserRequest === b.hasAskUserRequest &&
    a.t === b.t
  );
}

function sameArrayItems<T>(a: readonly T[] | undefined, b: readonly T[] | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((item, index) => item === b[index]);
}
