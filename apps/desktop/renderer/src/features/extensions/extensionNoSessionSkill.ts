import {
  canonProjectRoot,
  isApplicationMenuCommandVisible,
  type ChannelInput,
  type ChannelOutput,
  type Project,
  type SessionMeta,
  type SpaceCoderConnectionProjectionT,
  type SpaceExtensionSurfaceHomePrefsT,
  type SpaceExtensionUiCatalogEntryT,
  type Surface,
} from '@kodax-space/space-ipc-schema';
import { runtimeConnectionHasFreshLiveAuthority } from '../../store/runtimeProjectionState.js';
import {
  isValidPrepareSkillAction,
  matchesExtensionSurface,
  resolveActiveExtensionCommand,
  type ExtensionCommandCatalogSource,
  type ExtensionCommandPlacement,
  type PrepareSkillAction,
  type ResolvedExtensionCommand,
} from './extensionCommands.js';

export type NoSessionSkillPrecheckFailure =
  | 'host-unavailable'
  | 'host-draining'
  | 'empty-session-unsupported'
  | 'skill-unsupported'
  | 'no-projects'
  | 'no-provider'
  | 'composer-occupied'
  | 'command-unavailable';

export type NoSessionSkillAbortReason =
  | 'cancelled'
  | 'new-conversation'
  | 'surface-changed'
  | 'project-changed'
  | 'session-changed'
  | 'window-blurred'
  | 'composer-changed'
  | 'catalog-changed'
  | 'runtime-changed'
  | 'permission-changed';

export type NoSessionSkillPrepareFailureState = Exclude<
  ChannelOutput<'space.extensions.prepareSkill'>['state'],
  'ready'
>;

export type PreparedSkillDraftPayload = Extract<
  ChannelOutput<'space.extensions.prepareSkill'>,
  { readonly state: 'ready' }
> & {
  readonly input: ChannelInput<'space.extensions.prepareSkill'>;
};

export interface NoSessionSkillRuntimeStatus {
  readonly connection: SpaceCoderConnectionProjectionT;
  readonly projects: readonly Pick<Project, 'path' | 'name'>[];
  readonly hasConfiguredProvider: boolean;
}

export interface NoSessionSkillComposerDraftState {
  readonly occupied: boolean;
  readonly hasText: boolean;
  readonly hasSelection: boolean;
  readonly hasAttachments: boolean;
  readonly hasSlashDraft: boolean;
  readonly hasSkillDraft: boolean;
  readonly hasPendingReceipt: boolean;
  readonly draftRevision: number;
}

export interface NoSessionSkillLiveEnvironment {
  readonly surface: Surface;
  readonly currentSessionId: string | null;
  readonly currentProjectPath: string | null;
  readonly newConversationGeneration: number;
  readonly blurGeneration: number;
  readonly catalog: ExtensionCommandCatalogSource;
  readonly surfacePrefs: SpaceExtensionSurfaceHomePrefsT | null | undefined;
  readonly runtime: NoSessionSkillRuntimeStatus;
  readonly composerDraft: NoSessionSkillComposerDraftState;
  readonly windowsPlatform: boolean;
  readonly currentSessionPermissionMode?: SessionMeta['permissionMode'];
}

export interface NoSessionSkillIntentFence {
  readonly attemptId: string;
  readonly surface: Surface;
  readonly initialProjectRoot: string | null;
  readonly selectedProjectRoot: string;
  readonly newConversationGeneration: number;
  readonly catalogGeneration: number | undefined;
  readonly blurGeneration: number;
  readonly installationId: string;
  readonly installedAt: number;
  readonly commandId: string;
  readonly placement: ExtensionCommandPlacement;
  readonly runtimeId: string | undefined;
  readonly composerDraftRevision: number;
}

export type NoSessionSkillDialogState =
  | { readonly phase: 'idle' }
  | {
      readonly phase: 'confirming' | 'creating' | 'verifying';
      readonly command: ResolvedExtensionCommand;
      readonly target: PrepareSkillAction['target'];
      readonly placement: ExtensionCommandPlacement;
      readonly surface: Surface;
      readonly selectedProjectRoot: string;
      readonly attemptId: string | null;
    };

export interface CreatedEmptySkillSession {
  readonly sessionId: string;
  readonly projectRoot: string;
  readonly surface: Surface;
  readonly permissionMode: NonNullable<SessionMeta['permissionMode']>;
}

export type CreateEmptySkillSessionResult =
  | ({ readonly ok: true } & CreatedEmptySkillSession)
  | { readonly ok: false; readonly message: string };

export type NoSessionSkillOutcome =
  | { readonly kind: 'ignored-in-flight' }
  | { readonly kind: 'precheck-failed'; readonly reason: NoSessionSkillPrecheckFailure }
  | { readonly kind: 'create-failed'; readonly message: string }
  | { readonly kind: 'aborted'; readonly reason: NoSessionSkillAbortReason }
  | { readonly kind: 'prepare-failed'; readonly state: NoSessionSkillPrepareFailureState }
  | { readonly kind: 'prepared'; readonly sessionId: string; readonly draftId: string };

export function createEmptyComposerDraftState(draftRevision = 0): NoSessionSkillComposerDraftState {
  return {
    occupied: false,
    hasText: false,
    hasSelection: false,
    hasAttachments: false,
    hasSlashDraft: false,
    hasSkillDraft: false,
    hasPendingReceipt: false,
    draftRevision,
  };
}

function sameProjectPath(a: string | null, b: string | null, windowsPlatform: boolean): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return canonProjectRoot(a, windowsPlatform) === canonProjectRoot(b, windowsPlatform);
}

function findRegisteredProject(
  projects: readonly Pick<Project, 'path' | 'name'>[],
  candidatePath: string | null,
  windowsPlatform: boolean,
): Pick<Project, 'path' | 'name'> | undefined {
  if (!candidatePath) return undefined;
  return projects.find((project) => sameProjectPath(project.path, candidatePath, windowsPlatform));
}

function isHomePlacementVisible(
  uiCatalog: readonly SpaceExtensionUiCatalogEntryT[],
  installationId: string,
  installedAt: number,
  commandId: string,
  surface: Surface,
  surfacePrefs: SpaceExtensionSurfaceHomePrefsT | null | undefined,
): boolean {
  if (surfacePrefs?.minimalMode) return false;
  const entry = uiCatalog.find(
    (item) => item.installationId === installationId && item.installedAt === installedAt,
  );
  if (!entry) return false;
  const hidden = surfacePrefs?.hiddenEntries;
  return (entry.contributes.homeSections ?? []).some((section) => {
    if (!matchesExtensionSurface(section.surfaces, surface)) return false;
    if (!section.commands.includes(commandId)) return false;
    const sectionHidden = hidden?.some(
      (h) =>
        h.placement === 'homeSections' &&
        h.installationId === installationId &&
        h.contributionKind === 'section' &&
        h.localId === section.id,
    );
    if (sectionHidden) return false;
    const cardHidden = hidden?.some(
      (h) =>
        h.placement === 'homeSections' &&
        h.installationId === installationId &&
        h.contributionKind === 'card' &&
        h.localId === section.id &&
        h.commandId === commandId,
    );
    return !cardHidden;
  });
}

function isSkillCommandActiveAndVisible(input: {
  readonly catalog: ExtensionCommandCatalogSource;
  readonly surfacePrefs: SpaceExtensionSurfaceHomePrefsT | null | undefined;
  readonly installationId: string;
  readonly installedAt: number;
  readonly commandId: string;
  readonly surface: Surface;
  readonly placement: ExtensionCommandPlacement;
}): { readonly ok: true; readonly command: ResolvedExtensionCommand; readonly target: PrepareSkillAction['target'] } | { readonly ok: false } {
  if (input.surfacePrefs?.minimalMode) return { ok: false };
  const resolved = resolveActiveExtensionCommand(input.catalog, {
    installationId: input.installationId,
    installedAt: input.installedAt,
    commandId: input.commandId,
    surface: input.surface,
    placement: input.placement,
  });
  if (!resolved.ok || !isValidPrepareSkillAction(resolved.command.action)) {
    return { ok: false };
  }
  if (input.placement === 'applicationMenus') {
    const visible = isApplicationMenuCommandVisible(
      input.catalog.uiCatalog,
      input.installationId,
      input.installedAt,
      input.commandId,
      input.surface,
      input.surfacePrefs,
    );
    if (!visible) return { ok: false };
  } else if (input.placement === 'homeSections') {
    const visible = isHomePlacementVisible(
      input.catalog.uiCatalog,
      input.installationId,
      input.installedAt,
      input.commandId,
      input.surface,
      input.surfacePrefs,
    );
    if (!visible) return { ok: false };
  }
  return { ok: true, command: resolved.command, target: resolved.command.action.target };
}

/**
 * Checks whether the current runtime connection and workspace support creating an empty session
 * specifically to verify an exact F156 Skill (never borrowing a recent session).
 */
export function checkEmptySessionSkillSupport(
  status: NoSessionSkillRuntimeStatus,
): { readonly ok: true } | { readonly ok: false; readonly reason: Exclude<NoSessionSkillPrecheckFailure, 'composer-occupied' | 'command-unavailable'> } {
  if (!runtimeConnectionHasFreshLiveAuthority(status.connection)) {
    return { ok: false, reason: 'host-unavailable' };
  }
  const sessionCap = status.connection.capabilities.find(
    (cap) => cap.id === 'runtime.session.admission',
  );
  const skillCap = status.connection.capabilities.find((cap) => cap.id === 'runtime.skill.exact');
  if (sessionCap?.reason === 'draining' || skillCap?.reason === 'draining') {
    return { ok: false, reason: 'host-draining' };
  }
  if (!sessionCap?.available) {
    return { ok: false, reason: 'empty-session-unsupported' };
  }
  if (!skillCap?.available) {
    return { ok: false, reason: 'skill-unsupported' };
  }
  if (status.projects.length === 0) {
    return { ok: false, reason: 'no-projects' };
  }
  if (!status.hasConfiguredProvider) {
    return { ok: false, reason: 'no-provider' };
  }
  return { ok: true };
}

export type NoSessionSkillPrecheckResult =
  | {
      readonly ok: true;
      readonly command: ResolvedExtensionCommand;
      readonly target: PrepareSkillAction['target'];
      readonly defaultProjectRoot: string;
    }
  | { readonly ok: false; readonly reason: NoSessionSkillPrecheckFailure };

export function evaluateNoSessionSkillPrecheck(input: {
  readonly env: NoSessionSkillLiveEnvironment;
  readonly command: Pick<ResolvedExtensionCommand, 'installationId' | 'installedAt' | 'commandId'>;
  readonly placement: ExtensionCommandPlacement;
}): NoSessionSkillPrecheckResult {
  const { env, command, placement } = input;
  const active = isSkillCommandActiveAndVisible({
    catalog: env.catalog,
    surfacePrefs: env.surfacePrefs,
    installationId: command.installationId,
    installedAt: command.installedAt,
    commandId: command.commandId,
    surface: env.surface,
    placement,
  });
  if (!active.ok) return { ok: false, reason: 'command-unavailable' };

  const support = checkEmptySessionSkillSupport(env.runtime);
  if (!support.ok) return support;

  if (env.composerDraft.occupied) {
    return { ok: false, reason: 'composer-occupied' };
  }

  const matched = findRegisteredProject(
    env.runtime.projects,
    env.currentProjectPath,
    env.windowsPlatform,
  );
  const defaultProjectRoot = matched?.path ?? env.runtime.projects[0]!.path;
  return {
    ok: true,
    command: active.command,
    target: active.target,
    defaultProjectRoot,
  };
}

export type NoSessionSkillFenceStage =
  | { readonly kind: 'after-create' }
  | {
      readonly kind: 'after-prepare';
      readonly createdSessionId: string;
      readonly createdPermissionMode?: SessionMeta['permissionMode'];
    };

export function validateNoSessionSkillFence(
  fence: NoSessionSkillIntentFence,
  env: NoSessionSkillLiveEnvironment,
  stage: NoSessionSkillFenceStage,
): { readonly ok: true } | { readonly ok: false; readonly reason: NoSessionSkillAbortReason } {
  if (env.newConversationGeneration !== fence.newConversationGeneration) {
    return { ok: false, reason: 'new-conversation' };
  }
  if (env.surface !== fence.surface) {
    return { ok: false, reason: 'surface-changed' };
  }
  if (stage.kind === 'after-create') {
    if (env.currentSessionId !== null) {
      return { ok: false, reason: 'session-changed' };
    }
    if (!sameProjectPath(env.currentProjectPath, fence.initialProjectRoot, env.windowsPlatform)) {
      return { ok: false, reason: 'project-changed' };
    }
  } else {
    if (env.currentSessionId !== stage.createdSessionId) {
      return { ok: false, reason: 'session-changed' };
    }
    if (!sameProjectPath(env.currentProjectPath, fence.selectedProjectRoot, env.windowsPlatform)) {
      return { ok: false, reason: 'project-changed' };
    }
    if (
      stage.createdPermissionMode !== undefined &&
      env.currentSessionPermissionMode !== stage.createdPermissionMode
    ) {
      return { ok: false, reason: 'permission-changed' };
    }
  }
  if (env.blurGeneration !== fence.blurGeneration) {
    return { ok: false, reason: 'window-blurred' };
  }
  if (
    env.composerDraft.occupied ||
    env.composerDraft.draftRevision !== fence.composerDraftRevision
  ) {
    return { ok: false, reason: 'composer-changed' };
  }
  if (
    env.catalog.generation !== fence.catalogGeneration ||
    !isSkillCommandActiveAndVisible({
      catalog: env.catalog,
      surfacePrefs: env.surfacePrefs,
      installationId: fence.installationId,
      installedAt: fence.installedAt,
      commandId: fence.commandId,
      surface: fence.surface,
      placement: fence.placement,
    }).ok
  ) {
    return { ok: false, reason: 'catalog-changed' };
  }
  if (
    env.runtime.connection.runtimeId !== fence.runtimeId ||
    !checkEmptySessionSkillSupport(env.runtime).ok
  ) {
    return { ok: false, reason: 'runtime-changed' };
  }
  return { ok: true };
}

export interface NoSessionSkillCoordinatorDeps {
  readonly getEnvironment: () => NoSessionSkillLiveEnvironment;
  readonly createEmptySession: (input: {
    readonly projectRoot: string;
    readonly surface: Surface;
  }) => Promise<CreateEmptySkillSessionResult>;
  readonly activateEmptySession: (session: CreatedEmptySkillSession) => void;
  readonly prepareSkill: (
    input: ChannelInput<'space.extensions.prepareSkill'>,
  ) => Promise<ChannelOutput<'space.extensions.prepareSkill'>>;
  readonly discardSkill: (input: ChannelInput<'space.extensions.discardSkill'>) => void;
  readonly deliverPreparedSkill: (payload: PreparedSkillDraftPayload) => void;
  readonly onPrecheckFailed?: (reason: NoSessionSkillPrecheckFailure) => void;
  readonly onCreateFailed?: (message: string) => void;
  readonly onPrepareFailed?: (state: NoSessionSkillPrepareFailureState) => void;
  readonly onAborted?: (reason: NoSessionSkillAbortReason) => void;
  readonly now?: () => number;
}

export interface NoSessionSkillCoordinator {
  readonly getState: () => NoSessionSkillDialogState;
  readonly subscribe: (listener: () => void) => () => void;
  readonly open: (command: ResolvedExtensionCommand, placement: ExtensionCommandPlacement) => boolean;
  readonly selectProject: (projectRoot: string) => void;
  readonly cancel: () => void;
  readonly invalidateIfStale: () => void;
  readonly confirm: () => Promise<NoSessionSkillOutcome>;
}

const IDLE_STATE: NoSessionSkillDialogState = { phase: 'idle' };

export function createNoSessionSkillCoordinator(
  deps: NoSessionSkillCoordinatorDeps,
): NoSessionSkillCoordinator {
  let state: NoSessionSkillDialogState = IDLE_STATE;
  let attemptCounter = 0;
  let activeAttemptId: string | null = null;
  let activeFence: NoSessionSkillIntentFence | null = null;
  let activeCreatedSession: CreatedEmptySkillSession | null = null;
  const listeners = new Set<() => void>();
  const now = deps.now ?? (() => Date.now());

  const setState = (next: NoSessionSkillDialogState): void => {
    state = next;
    for (const listener of listeners) listener();
  };

  const resetToIdle = (): void => {
    activeAttemptId = null;
    activeFence = null;
    activeCreatedSession = null;
    if (state.phase !== 'idle') setState(IDLE_STATE);
  };

  const abortAttempt = (reason: NoSessionSkillAbortReason): NoSessionSkillOutcome => {
    resetToIdle();
    deps.onAborted?.(reason);
    return { kind: 'aborted', reason };
  };

  const open = (
    command: ResolvedExtensionCommand,
    placement: ExtensionCommandPlacement,
  ): boolean => {
    if (state.phase === 'creating' || state.phase === 'verifying') return false;
    const env = deps.getEnvironment();
    const precheck = evaluateNoSessionSkillPrecheck({ env, command, placement });
    if (!precheck.ok) {
      deps.onPrecheckFailed?.(precheck.reason);
      return false;
    }
    setState({
      phase: 'confirming',
      command: precheck.command,
      target: precheck.target,
      placement,
      surface: env.surface,
      selectedProjectRoot: precheck.defaultProjectRoot,
      attemptId: null,
    });
    return true;
  };

  const selectProject = (projectRoot: string): void => {
    if (state.phase !== 'confirming') return;
    const env = deps.getEnvironment();
    const valid = findRegisteredProject(env.runtime.projects, projectRoot, env.windowsPlatform);
    if (!valid) return;
    setState({ ...state, selectedProjectRoot: valid.path });
  };

  const cancel = (): void => {
    if (state.phase === 'idle') return;
    resetToIdle();
  };

  const invalidateIfStale = (): void => {
    if (state.phase === 'idle') return;
    const env = deps.getEnvironment();
    if (state.phase === 'confirming') {
      const active = isSkillCommandActiveAndVisible({
        catalog: env.catalog,
        surfacePrefs: env.surfacePrefs,
        installationId: state.command.installationId,
        installedAt: state.command.installedAt,
        commandId: state.command.commandId,
        surface: state.surface,
        placement: state.placement,
      });
      if (env.currentSessionId !== null || env.surface !== state.surface || !active.ok) {
        resetToIdle();
      }
      return;
    }
    if (!activeFence) return;
    const stage: NoSessionSkillFenceStage =
      state.phase === 'creating' || !activeCreatedSession
        ? { kind: 'after-create' }
        : {
            kind: 'after-prepare',
            createdSessionId: activeCreatedSession.sessionId,
            createdPermissionMode: activeCreatedSession.permissionMode,
          };
    const check = validateNoSessionSkillFence(activeFence, env, stage);
    if (!check.ok) {
      resetToIdle();
    }
  };

  const confirm = async (): Promise<NoSessionSkillOutcome> => {
    if (state.phase !== 'confirming') {
      return { kind: 'ignored-in-flight' };
    }
    const envBefore = deps.getEnvironment();
    const precheck = evaluateNoSessionSkillPrecheck({
      env: envBefore,
      command: state.command,
      placement: state.placement,
    });
    if (!precheck.ok) {
      resetToIdle();
      deps.onPrecheckFailed?.(precheck.reason);
      return { kind: 'precheck-failed', reason: precheck.reason };
    }
    const selected = findRegisteredProject(
      envBefore.runtime.projects,
      state.selectedProjectRoot,
      envBefore.windowsPlatform,
    );
    if (!selected) {
      resetToIdle();
      deps.onPrecheckFailed?.('no-projects');
      return { kind: 'precheck-failed', reason: 'no-projects' };
    }

    attemptCounter += 1;
    const attemptId = `no-session-skill-${attemptCounter}`;
    const fence: NoSessionSkillIntentFence = {
      attemptId,
      surface: envBefore.surface,
      initialProjectRoot: envBefore.currentProjectPath,
      selectedProjectRoot: selected.path,
      newConversationGeneration: envBefore.newConversationGeneration,
      catalogGeneration: envBefore.catalog.generation,
      blurGeneration: envBefore.blurGeneration,
      installationId: precheck.command.installationId,
      installedAt: precheck.command.installedAt,
      commandId: precheck.command.commandId,
      placement: state.placement,
      runtimeId: envBefore.runtime.connection.runtimeId,
      composerDraftRevision: envBefore.composerDraft.draftRevision,
    };

    activeAttemptId = attemptId;
    activeFence = fence;
    activeCreatedSession = null;
    setState({
      ...state,
      phase: 'creating',
      selectedProjectRoot: selected.path,
      attemptId,
    });

    let created: CreateEmptySkillSessionResult;
    try {
      created = await deps.createEmptySession({
        projectRoot: fence.selectedProjectRoot,
        surface: fence.surface,
      });
    } catch (error) {
      if (activeAttemptId !== attemptId) return { kind: 'aborted', reason: 'cancelled' };
      const message = error instanceof Error ? error.message : String(error);
      resetToIdle();
      deps.onCreateFailed?.(message);
      return { kind: 'create-failed', message };
    }

    if (activeAttemptId !== attemptId) {
      return { kind: 'aborted', reason: 'cancelled' };
    }
    if (!created.ok) {
      resetToIdle();
      deps.onCreateFailed?.(created.message);
      return { kind: 'create-failed', message: created.message };
    }

    const afterCreateCheck = validateNoSessionSkillFence(fence, deps.getEnvironment(), {
      kind: 'after-create',
    });
    if (!afterCreateCheck.ok) {
      return abortAttempt(afterCreateCheck.reason);
    }

    activeCreatedSession = created;
    deps.activateEmptySession(created);
    setState({
      phase: 'verifying',
      command: precheck.command,
      target: precheck.target,
      placement: fence.placement,
      surface: fence.surface,
      selectedProjectRoot: fence.selectedProjectRoot,
      attemptId,
    });

    const prepareInput: ChannelInput<'space.extensions.prepareSkill'> = {
      sessionId: created.sessionId,
      projectRoot: fence.selectedProjectRoot,
      surface: fence.surface,
      installationId: fence.installationId,
      commandId: fence.commandId,
    };

    let prepared: ChannelOutput<'space.extensions.prepareSkill'>;
    try {
      prepared = await deps.prepareSkill(prepareInput);
    } catch {
      if (activeAttemptId !== attemptId) return { kind: 'aborted', reason: 'cancelled' };
      resetToIdle();
      deps.onPrepareFailed?.('unavailable');
      return { kind: 'prepare-failed', state: 'unavailable' };
    }

    if (activeAttemptId !== attemptId) {
      if (prepared.state === 'ready') {
        deps.discardSkill({
          sessionId: created.sessionId,
          projectRoot: fence.selectedProjectRoot,
          surface: fence.surface,
          draftId: prepared.draftId,
        });
      }
      return { kind: 'aborted', reason: 'cancelled' };
    }

    const afterPrepareCheck = validateNoSessionSkillFence(fence, deps.getEnvironment(), {
      kind: 'after-prepare',
      createdSessionId: created.sessionId,
      createdPermissionMode: created.permissionMode,
    });
    if (!afterPrepareCheck.ok) {
      if (prepared.state === 'ready') {
        deps.discardSkill({
          sessionId: created.sessionId,
          projectRoot: fence.selectedProjectRoot,
          surface: fence.surface,
          draftId: prepared.draftId,
        });
      }
      return abortAttempt(afterPrepareCheck.reason);
    }

    if (prepared.state !== 'ready') {
      resetToIdle();
      deps.onPrepareFailed?.(prepared.state);
      return { kind: 'prepare-failed', state: prepared.state };
    }

    if (prepared.expiresAt <= now()) {
      deps.discardSkill({
        sessionId: created.sessionId,
        projectRoot: fence.selectedProjectRoot,
        surface: fence.surface,
        draftId: prepared.draftId,
      });
      resetToIdle();
      deps.onPrepareFailed?.('unavailable');
      return { kind: 'prepare-failed', state: 'unavailable' };
    }

    resetToIdle();
    deps.deliverPreparedSkill({ ...prepared, input: prepareInput });
    return { kind: 'prepared', sessionId: created.sessionId, draftId: prepared.draftId };
  };

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    open,
    selectProject,
    cancel,
    invalidateIfStale,
    confirm,
  };
}
