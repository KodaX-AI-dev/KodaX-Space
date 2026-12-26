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
  if (!scope.needed || snapshotError || !runtimeConnectionHasFreshLiveAuthority(connection)) {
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

function useSkillScope(snapshot: ExtensionCatalogSnapshot, refreshId: number) {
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
  const scope = useMemo(() => {
    if (!context) return null;
    const needed = snapshot.uiCatalog.some((entry) =>
      entry.commands.some((command) => command.action.type === 'composer.prepareSkill'),
    );
    return {
      input: context.input,
      needed,
      busy: context.busy,
      refreshId,
    };
  }, [context, snapshot, refreshId]);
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
  check,
  children,
}: {
  snapshot: ExtensionCatalogSnapshot;
  check: Check;
  children: ReactNode;
}) {
  const [refreshId, refresh] = useReducer((n) => n + 1, 0);
  const current = useSkillScope(snapshot, refreshId);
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
