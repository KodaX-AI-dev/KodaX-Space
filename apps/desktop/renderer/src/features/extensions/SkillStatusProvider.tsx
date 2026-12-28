import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type {
  ChannelInput,
  ChannelOutput,
  PartnerConnectorSnapshotT,
  PartnerExpertSnapshotT,
  SessionMeta,
  SpaceCoderConnectionProjectionT,
  SpaceExtensionHiddenEntryT,
  SpaceExtensionSurfaceHomePrefsT,
  SpaceExtensionUiCatalogEntryT,
  Surface,
} from '@kodax-space/space-ipc-schema';
import { useAppStore } from '../../store/appStore.js';
import { useSurfaceStore } from '../../store/surface.js';
import { NEW_CONVERSATION_EVENT } from '../../store/newConversation.js';
import {
  runtimeConnectionHasFreshLiveAuthority,
  sessionLiveProjectionHasActivity,
} from '../../store/runtimeProjectionState.js';
import { useI18n, translateMessage } from '../../i18n/I18nProvider.js';
import {
  acceptPartnerCreatedSessionDraft,
  capturePartnerSessionDraft,
  deliverPreparedSkillDraft,
  inspectComposerDraft,
  requestSkillDraft,
  subscribeComposerDraftChanged,
} from '../../shell/inputBridge.js';
import { resolveSessionCreateInputs } from '../../shell/createSession.js';
import { invokeWithTimeout } from '../../lib/ipcInvokeWithTimeout.js';
import { pushToast } from '../../store/toastStore.js';
import type { ExtensionCatalogSnapshot } from './extensionCatalog.js';
import type { HomePrefsStoreSnapshot } from './extensionHomePrefs.js';
import {
  matchesExtensionSurface,
  type ExtensionCommandPlacement,
  type ResolvedExtensionCommand,
} from './extensionCommands.js';
import {
  checkEmptySessionSkillSupport,
  createEmptyComposerDraftState,
  createNoSessionSkillCoordinator,
  sameProjectPath,
  type CreatedEmptySkillSession,
  type CreateEmptySkillSessionResult,
  type NoSessionSkillCoordinator,
  type NoSessionSkillCoordinatorDeps,
  type NoSessionSkillLiveEnvironment,
  type NoSessionSkillPrecheckFailure,
  type NoSessionSkillPrepareFailureState,
  type PreparedSkillDraftPayload,
} from './extensionNoSessionSkill.js';
import type { PartnerSessionDraftCapture } from './partnerDraftCreation.js';
import { ExtensionCreateSkillSessionDialog } from './ExtensionCreateSkillSessionDialog.js';

type Scope = ChannelInput<'space.extensions.skillStatus'>;
type Response = ChannelOutput<'space.extensions.skillStatus'>;
export type SkillBindingStatus = Response['bindings'][number]['status'] | { state: 'checking' };
type Command = { installationId: string; commandId: string };
type Check = (scope: Scope) => Promise<Response>;

export interface SkillScopeContext {
  readonly sessionId: string;
  readonly projectRoot: string;
  readonly surface: Scope['surface'];
  readonly permission: string | undefined;
  readonly busy: boolean;
  readonly runtimeId: SpaceCoderConnectionProjectionT['runtimeId'];
  readonly state: SpaceCoderConnectionProjectionT['state'];
  readonly stale: SpaceCoderConnectionProjectionT['stale'];
}

export interface SkillScopeToken {
  readonly input: Scope;
  readonly needed: boolean;
  readonly busy: boolean;
  readonly refreshId: number;
  readonly catalogGeneration?: number;
  readonly visibleCommandKeys?: ReadonlySet<string>;
}

function isHiddenEntry(
  hiddenEntries: readonly SpaceExtensionHiddenEntryT[] | undefined,
  predicate: (entry: SpaceExtensionHiddenEntryT) => boolean,
): boolean {
  return hiddenEntries !== undefined && hiddenEntries.some(predicate);
}

function collectEntryVisibleCommandIds(
  entry: SpaceExtensionUiCatalogEntryT,
  surface: Surface,
  hiddenEntries: readonly SpaceExtensionHiddenEntryT[] | undefined,
): ReadonlySet<string> {
  const { installationId } = entry;
  const {
    composerQuickActions,
    composerMenus,
    commandPalette,
    homeSections = [],
    applicationMenus = [],
  } = entry.contributes;
  const visible = new Set<string>();

  for (const item of composerQuickActions) {
    if (
      matchesExtensionSurface(item.surfaces, surface) &&
      !isHiddenEntry(
        hiddenEntries,
        (h) =>
          h.placement === 'composerQuickActions' &&
          h.installationId === installationId &&
          h.commandId === item.command,
      )
    ) {
      visible.add(item.command);
    }
  }
  for (const item of commandPalette) {
    if (
      matchesExtensionSurface(item.surfaces, surface) &&
      !isHiddenEntry(
        hiddenEntries,
        (h) =>
          h.placement === 'commandPalette' &&
          h.installationId === installationId &&
          h.commandId === item.command,
      )
    ) {
      visible.add(item.command);
    }
  }
  const addGrouped = (
    groups: readonly { readonly id: string; readonly surfaces?: Surface[]; readonly commands: readonly string[] }[],
    placement: 'composerMenus' | 'homeSections' | 'applicationMenus',
    groupKind: 'menuGroup' | 'section',
    itemKind: 'menuItem' | 'card',
  ): void => {
    for (const group of groups) {
      if (!matchesExtensionSurface(group.surfaces, surface)) continue;
      if (
        isHiddenEntry(
          hiddenEntries,
          (h) =>
            h.placement === placement &&
            h.installationId === installationId &&
            h.contributionKind === groupKind &&
            h.localId === group.id,
        )
      ) {
        continue;
      }
      for (const cmdId of group.commands) {
        if (
          !isHiddenEntry(
            hiddenEntries,
            (h) =>
              h.placement === placement &&
              h.installationId === installationId &&
              h.contributionKind === itemKind &&
              h.localId === group.id &&
              h.commandId === cmdId,
          )
        ) {
          visible.add(cmdId);
        }
      }
    }
  };
  addGrouped(composerMenus, 'composerMenus', 'menuGroup', 'menuItem');
  addGrouped(homeSections, 'homeSections', 'section', 'card');
  addGrouped(applicationMenus, 'applicationMenus', 'menuGroup', 'menuItem');
  return visible;
}

/**
 * Returns `${installationId}:${commandId}` keys for all `composer.prepareSkill` commands visible
 * on `surface` across v5/v6/v7 placements (quick actions, menus, palette, homeSections, applicationMenus),
 * respecting `minimalMode` and per-placement `hiddenEntries`.
 */
export function collectVisibleSkillCommandKeys(
  uiCatalog: readonly SpaceExtensionUiCatalogEntryT[],
  surface: Surface,
  surfacePrefs?: SpaceExtensionSurfaceHomePrefsT | null,
): ReadonlySet<string> {
  const keys = new Set<string>();
  if (surfacePrefs?.minimalMode) return keys;
  const hiddenEntries = surfacePrefs?.hiddenEntries;
  for (const entry of uiCatalog) {
    const visibleIds = collectEntryVisibleCommandIds(entry, surface, hiddenEntries);
    if (visibleIds.size === 0) continue;
    for (const command of entry.commands) {
      if (
        command.action.type === 'composer.prepareSkill' &&
        matchesExtensionSurface(command.surfaces, surface) &&
        visibleIds.has(command.id)
      ) {
        keys.add(`${entry.installationId}:${command.id}`);
      }
    }
  }
  return keys;
}

export function skillScopeContextChanged(
  previous: SkillScopeContext,
  next: SkillScopeContext,
): boolean {
  return (
    previous.sessionId !== next.sessionId ||
    previous.projectRoot !== next.projectRoot ||
    previous.surface !== next.surface ||
    previous.permission !== next.permission ||
    previous.busy !== next.busy ||
    previous.runtimeId !== next.runtimeId ||
    previous.state !== next.state ||
    previous.stale !== next.stale
  );
}

export function resolveSkillBindingStatus(input: {
  readonly scope: SkillScopeToken | null;
  readonly connection: SpaceCoderConnectionProjectionT;
  readonly snapshotError: string | null;
  readonly result: { readonly scope: SkillScopeToken | null; readonly bindings: Response['bindings'] } | undefined;
  readonly command: Command;
  readonly now?: number;
}): SkillBindingStatus {
  const { scope, connection, snapshotError, result, command } = input;
  const now = input.now ?? Date.now();
  if (!scope) return { state: 'needs-context' };
  if (
    !scope.needed ||
    snapshotError ||
    !runtimeConnectionHasFreshLiveAuthority(connection) ||
    (scope.visibleCommandKeys !== undefined &&
      !scope.visibleCommandKeys.has(`${command.installationId}:${command.commandId}`))
  ) {
    return { state: 'unavailable' };
  }
  if (scope !== result?.scope) return { state: 'checking' };
  const found = result.bindings.find(
    (binding) =>
      binding.installationId === command.installationId && binding.commandId === command.commandId,
  )?.status;
  if (found?.state === 'ready' && found.expiresAt <= now) return { state: 'unavailable' };
  if (found?.state === 'ready' && scope.busy) return { state: 'blocked' };
  return found ?? { state: 'unavailable' };
}

function toastForPrecheckFailure(reason: NoSessionSkillPrecheckFailure): void {
  switch (reason) {
    case 'create-in-flight':
      pushToast(translateMessage('extensions.skill.noSessionCreateInFlight'), 'warning', 3500);
      return;
    case 'host-unavailable':
      pushToast(translateMessage('extensions.skill.noSessionHostUnavailable'), 'warning', 3500);
      return;
    case 'host-draining':
      pushToast(translateMessage('extensions.skill.noSessionDraining'), 'warning', 3500);
      return;
    case 'empty-session-unsupported':
      pushToast(translateMessage('extensions.skill.noSessionCreateUnsupported'), 'warning', 3500);
      return;
    case 'skill-unsupported':
      pushToast(translateMessage('extensions.skillUnsupported'), 'warning', 3500);
      return;
    case 'no-projects':
      pushToast(translateMessage('extensions.skill.noSessionNoProject'), 'warning', 3500);
      return;
    case 'no-provider':
      pushToast(translateMessage('modelPicker.noConfiguredProviders'), 'warning', 3500);
      return;
    case 'composer-occupied':
      pushToast(translateMessage('extensions.skill.occupied'), 'warning', 3500);
      return;
    case 'command-unavailable':
      pushToast(translateMessage('extensions.quickActionUnavailable'), 'warning', 3500);
      return;
  }
}

function toastForPrepareFailure(state: NoSessionSkillPrepareFailureState): void {
  pushToast(
    translateMessage(
      state === 'unsupported' ? 'extensions.skillUnsupported' : `extensions.skill.${state}`,
    ),
    'warning',
    3500,
  );
}

const SkillStatus = createContext({
  scope: null as Scope | null,
  status: (_command: Command): SkillBindingStatus => ({ state: 'unsupported' }),
  refresh: (): void => undefined,
  canCreateSessionForSkill: false,
  noSessionDialogOpen: false,
  requestNoSessionPrepare: (
    _command: ResolvedExtensionCommand,
    _placement: ExtensionCommandPlacement,
  ): boolean => false,
});

function useSkillScope(
  snapshot: ExtensionCatalogSnapshot,
  homePrefsSnapshot: HomePrefsStoreSnapshot | null | undefined,
  refreshId: number,
) {
  const sessionId = useAppStore((s) => s.currentSessionId);
  const projectRoot = useAppStore((s) => s.currentProjectPath);
  const surface = useSurfaceStore((s) => s.currentSurface);
  const connection = useAppStore((s) => s.runtimeConnection);
  const permission = useAppStore(
    (s) => s.sessions.find((session) => session.sessionId === sessionId)?.permissionMode,
  );
  const busy = useAppStore((s) =>
    sessionId ? sessionLiveProjectionHasActivity(s.liveProjectionBySession[sessionId]) : false,
  );
  const surfacePrefs = homePrefsSnapshot?.prefs[surface] ?? null;
  // Stabilize visible Skill command membership so unrelated homePrefs edits never flicker Checking.
  const visibleSkillSignature = useMemo(
    () => [...collectVisibleSkillCommandKeys(snapshot.uiCatalog, surface, surfacePrefs)].sort().join('\0'),
    [snapshot.uiCatalog, surface, surfacePrefs],
  );
  // Health updates trigger another lookup but don't invalidate an unexpired result
  // mid-click. Draft preparation still resolves the Skill again in the main process.
  const { runtimeId, state, stale } = connection;
  const context = useMemo(
    () =>
      sessionId && projectRoot
        ? {
            input: { sessionId, projectRoot, surface },
            permission,
            busy,
            runtimeId,
            state,
            stale,
          }
        : null,
    [sessionId, projectRoot, surface, runtimeId, state, stale, permission, busy],
  );
  // A fresh object on every transition also distinguishes A → B → A and disable → re-enable.
  const catalogGeneration = snapshot.generation;
  const scope = useMemo(() => {
    if (!context) return null;
    const visibleCommandKeys = new Set(
      visibleSkillSignature ? visibleSkillSignature.split('\0') : [],
    );
    return {
      input: context.input,
      needed: visibleCommandKeys.size > 0,
      busy: context.busy,
      refreshId,
      catalogGeneration,
      visibleCommandKeys,
    };
  }, [context, catalogGeneration, visibleSkillSignature, refreshId]);
  return { scope, connection };
}

function useBindings(
  { scope, connection }: ReturnType<typeof useSkillScope>,
  check: Check,
  loading: boolean,
) {
  const [result, setResult] = useState<{ scope: typeof scope; bindings: Response['bindings'] }>();
  useEffect(() => {
    if (!scope?.needed || !runtimeConnectionHasFreshLiveAuthority(connection) || loading) return;
    let current = true;
    void check(scope.input).then(
      ({ bindings }) => {
        if (!current) return;
        setResult({ scope, bindings });
      },
      () => {
        if (current) setResult({ scope, bindings: [] });
      },
    );
    return () => {
      current = false;
    };
  }, [check, scope, connection, loading]);
  useEffect(() => {
    if (!result || scope !== result.scope) return;
    const deadlines = result.bindings.flatMap(({ status }) =>
      status.state === 'ready' ? [status.expiresAt] : [],
    );
    if (!deadlines.length) return;
    const expiry = setTimeout(
      () => {
        const bindings = result.bindings.filter(
          ({ status }) => status.state !== 'ready' || status.expiresAt > Date.now(),
        );
        setResult((current) => (current === result ? { scope, bindings } : current));
      },
      Math.max(0, Math.min(...deadlines) - Date.now()),
    );
    return () => clearTimeout(expiry);
  }, [result, scope]);
  return result;
}

function readNoSessionSkillEnvironment(refs: {
  readonly snapshotRef: { readonly current: ExtensionCatalogSnapshot };
  readonly homePrefsRef: { readonly current: HomePrefsStoreSnapshot | null | undefined };
  readonly newConversationGenRef: { readonly current: number };
  readonly blurGenRef: { readonly current: number };
}): NoSessionSkillLiveEnvironment {
  const store = useAppStore.getState();
  const surface = useSurfaceStore.getState().currentSurface;
  const resolvedProvider = resolveSessionCreateInputs({
    projectRoot: store.currentProjectPath ?? store.projects[0]?.path ?? '',
    providers: store.providers,
    defaultProviderId: store.defaultProviderId,
    kodaxDefaults: store.kodaxDefaults,
    spaceRuntimeDefaults: store.runtimeDefaults,
    pendingProviderId: store.pendingProviderId,
    pendingReasoningMode: store.pendingReasoningMode,
    pendingPermissionMode: store.pendingPermissionMode,
    pendingModel: store.pendingModel,
  });
  const activeSession = store.currentSessionId
    ? store.sessions.find((s) => s.sessionId === store.currentSessionId)
    : undefined;
  return {
    surface,
    currentSessionId: store.currentSessionId,
    currentProjectPath: store.currentProjectPath,
    newConversationGeneration: refs.newConversationGenRef.current,
    blurGeneration: refs.blurGenRef.current,
    catalog: refs.snapshotRef.current,
    surfacePrefs: refs.homePrefsRef.current?.prefs[surface] ?? null,
    runtime: {
      connection: store.runtimeConnection,
      projects: store.projects,
      hasConfiguredProvider: resolvedProvider.provider !== null,
    },
    composerDraft: inspectComposerDraft() ?? createEmptyComposerDraftState(),
    windowsPlatform: window.kodaxSpace?.platform === 'win32',
    currentSessionPermissionMode: activeSession?.permissionMode,
  };
}

interface CreatedSkillSessionEntry {
  readonly stub: SessionMeta;
  readonly partnerDraft: PartnerSessionDraftCapture | null;
  readonly partnerExpert: PartnerExpertSnapshotT | null | undefined;
  readonly partnerConnectors: readonly PartnerConnectorSnapshotT[];
}

async function createEmptySkillSessionFromStore(
  input: { readonly projectRoot: string; readonly surface: Surface },
  createdStubs: Map<string, CreatedSkillSessionEntry>,
): Promise<CreateEmptySkillSessionResult> {
  const bridge = window.kodaxSpace;
  if (!bridge) return { ok: false, message: translateMessage('extensions.desktopRequired') };
  const store = useAppStore.getState();
  const resolved = resolveSessionCreateInputs({
    projectRoot: input.projectRoot,
    providers: store.providers,
    defaultProviderId: store.defaultProviderId,
    kodaxDefaults: store.kodaxDefaults,
    spaceRuntimeDefaults: store.runtimeDefaults,
    pendingProviderId: store.pendingProviderId,
    pendingReasoningMode: store.pendingReasoningMode,
    pendingPermissionMode: store.pendingPermissionMode,
    pendingModel: store.pendingModel,
  });
  if (resolved.provider === null) {
    return { ok: false, message: translateMessage('modelPicker.noConfiguredProviders') };
  }
  let partnerDraft: PartnerSessionDraftCapture | null = null;
  const windowsPlatform = bridge.platform === 'win32';
  if (
    input.surface === 'partner' &&
    store.currentProjectPath &&
    sameProjectPath(input.projectRoot, store.currentProjectPath, windowsPlatform)
  ) {
    try {
      partnerDraft = capturePartnerSessionDraft(store.currentProjectPath);
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }
  const payload: ChannelInput<'session.create'> = {
    projectRoot: input.projectRoot,
    provider: resolved.provider,
    ...(resolved.model ? { model: resolved.model } : {}),
    ...resolved.runtimeOverrides,
    surface: input.surface,
    ...(partnerDraft?.expertDraft.expert ? { partnerExpert: partnerDraft.expertDraft.expert } : {}),
    ...(partnerDraft?.connectorDraft
      ? { partnerConnectors: partnerDraft.connectorDraft.connectors }
      : {}),
  };
  const result = await invokeWithTimeout(bridge, 'session.create', payload);
  if (!result.ok) return { ok: false, message: result.error.message };
  const stub: SessionMeta = {
    sessionId: result.data.sessionId,
    projectRoot: input.projectRoot,
    provider: resolved.provider,
    ...(resolved.model ? { model: resolved.model } : {}),
    reasoningMode: result.data.reasoningMode,
    permissionMode: result.data.permissionMode,
    agentMode: result.data.agentMode,
    surface: input.surface,
    ...(result.data.partnerExpert !== undefined
      ? { partnerExpert: result.data.partnerExpert }
      : {}),
    ...(result.data.partnerConnectors !== undefined
      ? { partnerConnectors: result.data.partnerConnectors }
      : {}),
    title: undefined,
    createdAt: result.data.createdAt,
    lastActivityAt: result.data.createdAt,
  };
  createdStubs.set(stub.sessionId, {
    stub,
    partnerDraft,
    partnerExpert: result.data.partnerExpert,
    partnerConnectors: result.data.partnerConnectors ?? [],
  });
  return {
    ok: true,
    sessionId: stub.sessionId,
    projectRoot: input.projectRoot,
    surface: input.surface,
    permissionMode: result.data.permissionMode,
  };
}

function activateCreatedSkillSession(
  session: CreatedEmptySkillSession,
  createdStubs: Map<string, CreatedSkillSessionEntry>,
): boolean {
  const store = useAppStore.getState();
  const entry = createdStubs.get(session.sessionId);
  createdStubs.delete(session.sessionId);
  if (entry) store.upsertSession(entry.stub);
  if (entry?.partnerDraft && session.surface === 'partner') {
    const accepted = acceptPartnerCreatedSessionDraft({
      capture: entry.partnerDraft,
      sessionId: session.sessionId,
      expert: entry.partnerExpert,
      connectorSnapshots: entry.partnerConnectors,
    });
    if (!accepted) return false;
  }
  store.setCurrentSession(session.sessionId);
  store.setPendingProviderId(null);
  void window.kodaxSpace
    ?.invoke('session.list', { projectRoot: session.projectRoot, surface: session.surface })
    .then((listResult) => {
      if (
        listResult.ok &&
        listResult.data.sessions.some((item) => item.sessionId === session.sessionId)
      ) {
        useAppStore.getState().replaceSessionsForScope(listResult.data.sessions, {
          projectRoot: session.projectRoot,
          surface: session.surface,
        });
      }
    })
    .catch(() => undefined);
  return true;
}

function handleLateCreatedSkillSession(
  session: CreatedEmptySkillSession,
  createdStubs: Map<string, CreatedSkillSessionEntry>,
): void {
  const entry = createdStubs.get(session.sessionId);
  createdStubs.delete(session.sessionId);
  if (entry) useAppStore.getState().upsertSession(entry.stub);
}

function discardSkillDraftBestEffort(input: ChannelInput<'space.extensions.discardSkill'>): void {
  const bridge = window.kodaxSpace;
  if (!bridge) return;
  void invokeWithTimeout(bridge, 'space.extensions.discardSkill', input).catch(() => undefined);
}

function deliverPreparedSkillOrDiscard(payload: PreparedSkillDraftPayload): void {
  if (deliverPreparedSkillDraft(payload)) return;
  discardSkillDraftBestEffort({
    sessionId: payload.input.sessionId,
    projectRoot: payload.input.projectRoot,
    surface: payload.input.surface,
    draftId: payload.draftId,
  });
  pushToast(translateMessage('commandPalette.insertNotReady'), 'warning', 3500);
}

function buildNoSessionSkillCoordinatorDeps(refs: {
  readonly snapshotRef: { readonly current: ExtensionCatalogSnapshot };
  readonly homePrefsRef: { readonly current: HomePrefsStoreSnapshot | null | undefined };
  readonly newConversationGenRef: { readonly current: number };
  readonly blurGenRef: { readonly current: number };
  readonly createdStubsRef: { readonly current: Map<string, CreatedSkillSessionEntry> };
}): NoSessionSkillCoordinatorDeps {
  return {
    getEnvironment: () => readNoSessionSkillEnvironment(refs),
    createEmptySession: (input) => createEmptySkillSessionFromStore(input, refs.createdStubsRef.current),
    activateEmptySession: (session) => activateCreatedSkillSession(session, refs.createdStubsRef.current),
    onLateCreatedSession: (session) => handleLateCreatedSkillSession(session, refs.createdStubsRef.current),
    prepareSkill: async (input) => {
      const bridge = window.kodaxSpace;
      if (!bridge) return { state: 'unavailable' };
      const result = await invokeWithTimeout(bridge, 'space.extensions.prepareSkill', input);
      return result.ok ? result.data : { state: 'unavailable' };
    },
    discardSkill: discardSkillDraftBestEffort,
    deliverPreparedSkill: deliverPreparedSkillOrDiscard,
    onPrecheckFailed: toastForPrecheckFailure,
    onCreateFailed: (message) =>
      pushToast(translateMessage('extensions.skill.noSessionCreateFailed', { message }), 'warning', 4000),
    onPrepareFailed: toastForPrepareFailure,
    onAborted: (reason) => {
      if (reason !== 'cancelled') {
        pushToast(translateMessage('extensions.skill.noSessionAborted'), 'info', 3000);
      }
    },
  };
}

function useNoSessionSkillController(
  snapshot: ExtensionCatalogSnapshot,
  homePrefsSnapshot: HomePrefsStoreSnapshot | null | undefined,
) {
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const homePrefsRef = useRef(homePrefsSnapshot);
  homePrefsRef.current = homePrefsSnapshot;
  const newConversationGenRef = useRef(0);
  const blurGenRef = useRef(0);
  const createdStubsRef = useRef(new Map<string, CreatedSkillSessionEntry>());

  const coordinatorRef = useRef<NoSessionSkillCoordinator | null>(null);
  if (coordinatorRef.current === null) {
    coordinatorRef.current = createNoSessionSkillCoordinator(
      buildNoSessionSkillCoordinatorDeps({
        snapshotRef,
        homePrefsRef,
        newConversationGenRef,
        blurGenRef,
        createdStubsRef,
      }),
    );
  }

  const coordinator = coordinatorRef.current;
  const dialogState = useSyncExternalStore(
    coordinator.subscribe,
    coordinator.getState,
    coordinator.getState,
  );

  useEffect(() => {
    const onNewConversation = (): void => {
      newConversationGenRef.current += 1;
      coordinator.invalidateIfStale();
    };
    const onBlur = (): void => {
      blurGenRef.current += 1;
      coordinator.invalidateIfStale();
    };
    window.addEventListener(NEW_CONVERSATION_EVENT, onNewConversation);
    window.addEventListener('blur', onBlur);
    const unsubDraft = subscribeComposerDraftChanged(() => coordinator.invalidateIfStale());
    return () => {
      window.removeEventListener(NEW_CONVERSATION_EVENT, onNewConversation);
      window.removeEventListener('blur', onBlur);
      unsubDraft();
    };
  }, [coordinator]);

  const projects = useAppStore((s) => s.projects);
  const connection = useAppStore((s) => s.runtimeConnection);
  const providers = useAppStore((s) => s.providers);
  const defaultProviderId = useAppStore((s) => s.defaultProviderId);
  const kodaxDefaults = useAppStore((s) => s.kodaxDefaults);
  const currentSessionId = useAppStore((s) => s.currentSessionId);
  const currentProjectPath = useAppStore((s) => s.currentProjectPath);
  const surface = useSurfaceStore((s) => s.currentSurface);

  useEffect(() => {
    coordinator.invalidateIfStale();
  }, [coordinator, currentSessionId, currentProjectPath, surface, connection, snapshot, homePrefsSnapshot]);

  const canCreateSessionForSkill = useMemo(() => {
    const resolved = resolveSessionCreateInputs({
      projectRoot: currentProjectPath ?? projects[0]?.path ?? '',
      providers,
      defaultProviderId,
      kodaxDefaults,
      pendingProviderId: null,
      pendingReasoningMode: null,
    });
    return checkEmptySessionSkillSupport({
      connection,
      projects,
      hasConfiguredProvider: resolved.provider !== null,
    }).ok;
  }, [connection, projects, providers, defaultProviderId, kodaxDefaults, currentProjectPath]);

  const requestNoSessionPrepare = useCallback(
    (command: ResolvedExtensionCommand, placement: ExtensionCommandPlacement): boolean =>
      coordinator.open(command, placement),
    [coordinator],
  );

  return {
    coordinator,
    dialogState,
    projects,
    canCreateSessionForSkill,
    requestNoSessionPrepare,
  };
}

export function SkillStatusProvider({
  snapshot,
  homePrefsSnapshot,
  check,
  children,
}: {
  snapshot: ExtensionCatalogSnapshot;
  homePrefsSnapshot?: HomePrefsStoreSnapshot | null;
  check: Check;
  children: ReactNode;
}) {
  const [refreshId, refresh] = useReducer((n) => n + 1, 0);
  const current = useSkillScope(snapshot, homePrefsSnapshot, refreshId);
  const result = useBindings(current, check, snapshot.loading);
  const noSession = useNoSessionSkillController(snapshot, homePrefsSnapshot);
  const { scope, connection } = current;
  const status = (command: Command): SkillBindingStatus =>
    resolveSkillBindingStatus({
      scope,
      connection,
      snapshotError: snapshot.error,
      result,
      command,
    });
  return (
    <SkillStatus.Provider
      value={{
        status,
        refresh,
        scope: scope?.input ?? null,
        canCreateSessionForSkill: noSession.canCreateSessionForSkill,
        noSessionDialogOpen: noSession.dialogState.phase !== 'idle',
        requestNoSessionPrepare: noSession.requestNoSessionPrepare,
      }}
    >
      {children}
      <ExtensionCreateSkillSessionDialog
        state={noSession.dialogState}
        projects={noSession.projects}
        onSelectProject={noSession.coordinator.selectProject}
        onCancel={noSession.coordinator.cancel}
        onConfirm={() => {
          void noSession.coordinator.confirm();
        }}
      />
    </SkillStatus.Provider>
  );
}

export function useSkillStatus() {
  const {
    status,
    refresh,
    scope,
    canCreateSessionForSkill,
    noSessionDialogOpen,
    requestNoSessionPrepare,
  } = useContext(SkillStatus);
  const { t } = useI18n();
  const detail = (command: Command, source?: 'homeSections' | 'applicationMenus'): string => {
    const value = status(command);
    if (value.state === 'ready')
      return t('extensions.skill.ready', {
        provider: value.target.provider,
        key: value.target.key,
      });
    if (source && value.state === 'needs-context' && canCreateSessionForSkill)
      return t('extensions.skill.noSessionReady');
    if (value.state === 'unsupported') return t('extensions.skillUnsupported');
    return t(`extensions.skill.${value.state}`);
  };
  const prepare = (command: Command) => {
    if (status(command).state !== 'ready') return pushToast(detail(command), 'warning', 3500);
    if (!requestSkillDraft(command.installationId, command.commandId))
      pushToast(t('commandPalette.insertNotReady'), 'warning');
  };
  return {
    status,
    detail,
    refresh,
    prepare,
    scope,
    canCreateSessionForSkill,
    noSessionDialogOpen,
    requestNoSessionPrepare,
  };
}
