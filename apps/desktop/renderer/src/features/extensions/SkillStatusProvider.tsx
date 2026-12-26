import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useState,
  type ReactNode,
} from 'react';
import type {
  ChannelInput,
  ChannelOutput,
  SpaceCoderConnectionProjectionT,
  SpaceExtensionHiddenEntryT,
  SpaceExtensionSurfaceHomePrefsT,
  SpaceExtensionUiCatalogEntryT,
  Surface,
} from '@kodax-space/space-ipc-schema';
import { useAppStore } from '../../store/appStore.js';
import { useSurfaceStore } from '../../store/surface.js';
import {
  runtimeConnectionHasFreshLiveAuthority,
  sessionLiveProjectionHasActivity,
} from '../../store/runtimeProjectionState.js';
import { useI18n } from '../../i18n/I18nProvider.js';
import { requestSkillDraft } from '../../shell/inputBridge.js';
import { pushToast } from '../../store/toastStore.js';
import type { ExtensionCatalogSnapshot } from './extensionCatalog.js';
import type { HomePrefsStoreSnapshot } from './extensionHomePrefs.js';
import { matchesExtensionSurface } from './extensionCommands.js';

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

const SkillStatus = createContext({
  scope: null as Scope | null,
  status: (_command: Command): SkillBindingStatus => ({ state: 'unsupported' }),
  refresh: (): void => undefined,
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
    <SkillStatus.Provider value={{ status, refresh, scope: scope?.input ?? null }}>
      {children}
    </SkillStatus.Provider>
  );
}

export function useSkillStatus() {
  const { status, refresh, scope } = useContext(SkillStatus);
  const { t } = useI18n();
  const detail = (command: Command): string => {
    const value = status(command);
    if (value.state === 'ready')
      return t('extensions.skill.ready', {
        provider: value.target.provider,
        key: value.target.key,
      });
    if (value.state === 'unsupported') return t('extensions.skillUnsupported');
    return t(`extensions.skill.${value.state}`);
  };
  const prepare = (command: Command) => {
    if (status(command).state !== 'ready') return pushToast(detail(command), 'warning', 3500);
    if (!requestSkillDraft(command.installationId, command.commandId))
      pushToast(t('commandPalette.insertNotReady'), 'warning');
  };
  return { status, detail, refresh, prepare, scope };
}
