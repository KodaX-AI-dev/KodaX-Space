// Shared Coder / Partner navigation. Filtering never changes saved project order or expansion.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Archive,
  ArchiveRestore,
  BookOpen,
  Search,
  ListFilter,
  Folder,
  FolderOpen,
  ChevronsDownUp,
  ArrowRight,
  X,
  ChevronDown,
  Ellipsis,
  FolderTree,
  Monitor,
  Pin,
  PinOff,
  Blocks,
  SquarePen,
  Trash2,
  Zap,
} from 'lucide-react';
import { highlightMatch, revealSession } from './SessionSearch.js';
import { filterProjectSessions, visibleProjects } from './sessionSearchModel.js';
import { getPlatform } from '../lib/shortcut-format.js';
import { isImeComposing } from '../lib/uiInteraction.js';
import { SurfaceTabs } from './SurfaceTabs.js';
import { moveWithinVisible } from './sortPreview.js';
import { useDragSort, type DragSort } from './useDragSort.js';
import { useAppStore } from '../store/appStore.js';
import { startNewConversation } from '../store/newConversation.js';
import { useSurfaceStore } from '../store/surface.js';
import { Caret } from '../components/Caret.js';
import {
  type SessionMeta,
  type RunningSessionInfoT,
  type SupportedLocaleT,
} from '@kodax-space/space-ipc-schema';
import { SessionContextMenu } from './SessionContextMenu.js';
import { ProjectContextMenu } from './ProjectContextMenu.js';
import { openSessionSearch, useSearchNavigation } from './sessionSearchNavigation.js';
import { words } from './sessionSearchModel.js';
import { sortPinnedSessions, sortProjectSessions } from './sessionOrder.js';
import { useSessionsOutsideWindow } from './useSessionsOutsideWindow.js';
import { SidebarFooter } from './SidebarFooter.js';
import { useSessionStatusMap, type SessionStatus } from '../features/session/useSessionStatus.js';
import { SessionAwaitingIndicator } from '../features/session/SessionAwaitingIndicator.js';
import { prioritizeAttentionItems } from '../features/session/sessionInteractionRouting.js';
import {
  collectAttentionSessions,
  sessionAttentionKind,
  summarizeAttention,
  summarizeSessionAttention,
  type SessionAttentionContext,
} from '../features/session/sessionAttention.js';
import { ProjectAttentionBadge } from './ProjectAttentionBadge.js';
import { SidebarAttentionBar } from './SidebarAttentionBar.js';
import { setSpaceSurface } from '../space-control/semanticActions.js';
import { pushToast } from '../store/toastStore.js';
import { toggleSessionFlagPersisted } from '../store/sessionFlagSync.js';
import { savePinnedProjects, saveProjectOrder } from '../store/projectOrderSync.js';
import type { Project } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../i18n/I18nProvider.js';
import { invokeWithTimeout } from '../lib/ipcInvokeWithTimeout.js';
import { confirmDeleteSession, ROW_COLLAPSE_CLASS } from '../lib/deleteSession.js';
import { canonProjectRootBrowser } from '../lib/projectPath.js';
import { runningPeerAction } from './runningPeerAction.js';
import {
  sessionLoadScopeKey,
  unloadedProjectSessionRoots,
  type SessionLoadPhase,
  type SessionLoadStateByScope,
} from './sidebarSessionLoading.js';
import { projectShellChrome } from './shellChromeProjection.js';

interface LeftSidebarProps {
  /** 2026-06: 动态宽度（px）。Shell 拖 ResizeHandle 实时改这个值。 */
  width?: number;
  readonly filesActive?: boolean;
  readonly onOpenFiles?: () => void;
  readonly wikiActive?: boolean;
  readonly onOpenWiki?: () => void;
  readonly automationsActive?: boolean;
  readonly onOpenAutomations?: () => void;
  readonly pluginsAvailable?: boolean;
  readonly pluginsActive?: boolean;
  readonly onOpenPlugins?: () => void;
  readonly onNavigate?: () => void;
  readonly onOpenSettings: () => void;
}

export function LeftSidebar({
  width,
  filesActive = false,
  onOpenFiles,
  wikiActive = false,
  onOpenWiki,
  automationsActive = false,
  onOpenAutomations,
  pluginsAvailable = false,
  pluginsActive = false,
  onOpenPlugins,
  onNavigate,
  onOpenSettings,
}: LeftSidebarProps): JSX.Element {
  const { t } = useI18n();
  const sessions = useAppStore((s) => s.sessions);
  const projects = useAppStore((s) => s.projects);
  const currentSessionId = useAppStore((s) => s.currentSessionId);
  const welcomeDraftSessionId = useAppStore((s) => s.welcomeDraftSessionId);
  const setCurrentSession = useAppStore((s) => s.setCurrentSession);
  const query = useSearchNavigation((s) => s.filter);
  const recent = useSearchNavigation((s) => s.recent);
  const setQuery = (filter: string) => useSearchNavigation.setState({ filter });
  const setRecent = (recent: boolean) => useSearchNavigation.setState({ recent });
  const resetNavigation = (): void => {
    setQuery('');
    onNavigate?.();
  };
  const openSearch = () => openSessionSearch();
  const acknowledgeSessionAttention = useAppStore((s) => s.acknowledgeSessionAttention);
  const currentProjectPath = useAppStore((s) => s.currentProjectPath);
  // F045: 当前工作面（Coder / Partner）。session 列表按 surface 分面——切 surface 重新拉。
  const currentSurface = useSurfaceStore((s) => s.currentSurface);
  useEffect(() => {
    setQuery('');
    setRecent(false);
  }, [currentSurface]);
  const shellChrome = projectShellChrome(currentSurface);
  const visibleSessions = useMemo(
    () =>
      sessions.filter(
        (s) => (s.surface ?? 'code') === currentSurface && s.sessionId !== welcomeDraftSessionId,
      ),
    [sessions, currentSurface, welcomeDraftSessionId],
  );
  // One status subscription for both surfaces: the current list and the other surface's tab.
  const listedSessionIds = useMemo(
    () => sessions.filter((s) => s.sessionId !== welcomeDraftSessionId).map((s) => s.sessionId),
    [sessions, welcomeDraftSessionId],
  );
  const statusMap = useSessionStatusMap(listedSessionIds);
  const sessionFlags = useAppStore((s) => s.sessionFlags);
  const attentionItems = useMemo(
    () =>
      collectAttentionSessions({
        sessions,
        projects,
        sessionFlags,
        welcomeDraftSessionId,
        currentSessionId,
        statusFor: (id) => statusMap[id] ?? 'idle',
      }),
    [sessions, projects, sessionFlags, welcomeDraftSessionId, currentSessionId, statusMap],
  );
  const otherSurfaceAttention = useMemo(
    () =>
      summarizeAttention(
        attentionItems
          .filter((item) => (item.session.surface ?? 'code') !== currentSurface)
          .map((item) => item.kind),
      ),
    [attentionItems, currentSurface],
  );

  const [sessionLoadStateByScope, setSessionLoadStateByScope] = useState<
    Record<string, SessionLoadPhase | undefined>
  >({});
  const sessionListRequestIds = useRef(new Map<string, number>());

  const loadProjectSessions = useCallback(
    async (projectRoot: string): Promise<void> => {
      const bridge = window.kodaxSpace;
      if (!bridge) return;

      const scopeKey = sessionLoadScopeKey(projectRoot, currentSurface);
      const requestId = (sessionListRequestIds.current.get(scopeKey) ?? 0) + 1;
      sessionListRequestIds.current.set(scopeKey, requestId);
      setSessionLoadStateByScope((current) => ({ ...current, [scopeKey]: 'loading' }));

      try {
        const result = await bridge.invoke('session.list', {
          projectRoot,
          surface: currentSurface,
        });
        if (sessionListRequestIds.current.get(scopeKey) !== requestId) return;

        if (!result.ok) {
          setSessionLoadStateByScope((current) => ({ ...current, [scopeKey]: 'error' }));
          return;
        }

        useAppStore.getState().replaceSessionsForScope(result.data.sessions, {
          projectRoot,
          surface: currentSurface,
        });
        setSessionLoadStateByScope((current) => ({ ...current, [scopeKey]: 'loaded' }));
      } catch {
        if (sessionListRequestIds.current.get(scopeKey) !== requestId) return;
        setSessionLoadStateByScope((current) => ({ ...current, [scopeKey]: 'error' }));
      }
    },
    [currentSurface],
  );

  // 多项目 sidebar 的 recent 上限必须按项目计算。一次无 projectRoot 的全局 200 条查询会被
  // 单个活跃项目吃满，随后让其它项目错误显示“暂无会话”。逐项目拉取后，每个项目都拥有
  // 自己的 200 条最近窗口；显式“展示全部”再由 全局搜索 按需扩大到 50,000。
  useEffect(() => {
    const bridge = window.kodaxSpace;
    if (!bridge) return;
    const candidates = [currentProjectPath, ...projects.map((project) => project.path)].filter(
      (projectPath): projectPath is string => projectPath !== null,
    );
    const roots = unloadedProjectSessionRoots(candidates, currentSurface, sessionLoadStateByScope);
    if (roots.length === 0) return;

    // Each project lands independently. A slow project must not keep every other
    // project looking empty while an aggregate Promise waits for the tail.
    for (const projectRoot of roots) void loadProjectSessions(projectRoot);
  }, [currentProjectPath, currentSurface, loadProjectSessions, projects, sessionLoadStateByScope]);

  /**
   * + New session：统一首页与新建。不再急建空 session（那会跳进零消息空白对话页，
   * 还往 RECENTS 塞一条 Untitled 空壳）；改为回到"无 session"落地态 —— WelcomeDashboard
   * + composer。真正的 session 由 BottomBar.ensureSession 在首次发送时懒建，用同一个
   * resolveSessionCreateInputs（pending → Space default → KodaX default）解析 provider/mode，
   * 所以 provider / 模式选择一点不丢（见 createSession.ts 头注释：两处调用已统一到该 helper）。
   */
  function handleNewSession(): void {
    resetNavigation();
    startNewConversation();
  }

  function handleOpenFiles(): void {
    onNavigate?.();
    onOpenFiles?.();
  }

  // open/setOpen 由 Shell 顶层 breadcrumb 行的 SidebarToggleButton 直接管理；
  // open=false 时 Shell 不会渲染本组件（不再保留竖条占位 — 避免无信息密度的 dead zone）

  return (
    <aside
      data-testid="left-sidebar"
      style={width !== undefined ? { width: `${width}px` } : undefined}
      className="workspace-navigation glass ix-zone flex min-h-0 flex-col overflow-hidden bg-surface flex-shrink-0 text-[13px]"
    >
      {/* Surface tab — F045: [Coder][Partner] 切换（Partner 自本版起可点） */}
      <SurfaceTabs otherSurfaceAttention={otherSurfaceAttention} />

      {/* New session + menus */}
      <div className="px-3 pt-1 pb-2">
        <button
          type="button"
          onClick={handleNewSession}
          disabled={!currentProjectPath}
          className="sidebar-nav-action w-full text-left text-sm px-2 py-1.5 rounded-lg hover:bg-hover-bg text-fg-primary flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-transparent"
          title={!currentProjectPath ? t('sidebar.openFolderFirst') : t('sidebar.newSession')}
        >
          <SquarePen className="w-4 h-4 flex-shrink-0" strokeWidth={1.75} aria-hidden />
          {t('sidebar.newSession')}
        </button>
        <button
          type="button"
          onClick={openSearch}
          aria-haspopup="dialog"
          aria-label={t('sidebar.globalSearch')}
          className="sidebar-nav-action w-full flex items-center gap-2 px-2 rounded-lg hover:bg-hover-bg text-sm"
        >
          <Search size={16} aria-hidden />
          {t('sidebar.globalSearch')}
          <kbd
            aria-hidden
            className="ml-auto rounded border border-border-strong px-1 text-xs text-fg-secondary"
          >
            {getPlatform() === 'darwin' ? '⌘P' : 'Ctrl+P'}
          </kbd>
        </button>
        <div className="sidebar-tools">
          <button
            type="button"
            onClick={handleOpenFiles}
            disabled={!currentProjectPath}
            className={`sidebar-nav-action w-full text-left text-sm px-2 py-1.5 rounded-lg hover:bg-hover-bg flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-transparent ${
              filesActive ? 'bg-surface-3 text-fg-primary' : 'text-fg-primary'
            }`}
            title={!currentProjectPath ? t('sidebar.openFolderFirst') : t('files.openProjectFiles')}
            aria-pressed={filesActive}
          >
            <FolderTree className="w-4 h-4 flex-shrink-0" strokeWidth={1.75} aria-hidden />
            {t('files.openProjectFiles')}
          </button>
          {onOpenWiki && (
            <button
              type="button"
              data-testid="sidebar-wiki-nav"
              onClick={() => {
                onNavigate?.();
                onOpenWiki();
              }}
              aria-pressed={wikiActive}
              className={`sidebar-nav-action w-full text-left text-sm px-2 py-1.5 rounded-lg hover:bg-hover-bg flex items-center gap-2 text-fg-primary ${
                wikiActive ? 'bg-surface-3' : ''
              }`}
              title={t('wiki.title')}
            >
              <BookOpen className="w-4 h-4 flex-shrink-0" strokeWidth={1.75} aria-hidden />
              {t('wiki.title')}
            </button>
          )}
          {onOpenAutomations && (
            <button
              type="button"
              data-testid="sidebar-automations-nav"
              onClick={onOpenAutomations}
              aria-pressed={automationsActive}
              className={`sidebar-nav-action w-full text-left text-sm px-2 py-1.5 rounded-lg hover:bg-hover-bg flex items-center gap-2 text-fg-primary ${
                automationsActive ? 'bg-surface-3' : ''
              }`}
              title={t('automations.navTitle')}
            >
              <Zap className="w-4 h-4 flex-shrink-0" strokeWidth={1.75} aria-hidden />
              {t('automations.navTitle')}
            </button>
          )}
          {currentSurface === 'partner' && pluginsAvailable && (
            <button
              type="button"
              data-testid="partner-plugins-nav"
              onClick={onOpenPlugins}
              aria-pressed={pluginsActive}
              className={`sidebar-nav-action w-full text-left text-sm px-2 py-1.5 rounded-lg hover:bg-hover-bg flex items-center gap-2 text-fg-primary ${pluginsActive ? 'bg-surface-3' : ''}`}
            >
              <Blocks className="w-4 h-4 flex-shrink-0" strokeWidth={1.75} aria-hidden />
              {t('extensions.plugins')}
            </button>
          )}
        </div>
      </div>

      <SidebarAttentionBar
        items={attentionItems}
        projects={projects}
        currentSurface={currentSurface}
        onOpenSession={(session) => {
          const targetSurface = session.surface ?? 'code';
          if (targetSurface !== currentSurface) setSpaceSurface(targetSurface);
          resetNavigation();
          setCurrentSession(session.sessionId);
        }}
        onClearRead={acknowledgeSessionAttention}
      />

      {/* F017 Running peers — 其他 KodaX 进程（CLI / 别的 Space 窗口）当前活动的 session。
          peers.length === 0 时整段隐藏不占空间。 */}
      <RunningPeersPanel />

      <ProjectTree
        query={query}
        setQuery={setQuery}
        recent={recent}
        setRecent={setRecent}
        openSearch={openSearch}
        showFutureFeatures={shellChrome.showFutureFeatures}
        sessions={visibleSessions}
        loadedIds={listedSessionIds}
        statusMap={statusMap}
        currentSessionId={currentSessionId}
        onSelect={(sessionId) => {
          resetNavigation();
          revealSession(sessionId);
        }}
        sessionLoadStateByScope={sessionLoadStateByScope}
        onRefreshProjectSessions={loadProjectSessions}
      />
      <SidebarFooter onOpenSettings={onOpenSettings} />
    </aside>
  );
}

/**
 * F040: 多项目可折叠树外层。
 *
 * 顶层 = 已打开过的所有项目（store.projects），新加的（不在拖排顺序里）在最上、新→旧，其后按用户拖排顺序。
 * 当前项目默认展开且高亮；其它项目折叠态。展开状态持久化到 localStorage（store.expandedProjects）。
 *
 * 每项目内复用 SessionTree（传 projectRoot 只渲染本项目 session）。状态点：
 * useSessionStatusMap 一次拍全部 session 状态，按需传给每个 SessionTree。
 *
 * 折叠项目节点显示运行数计数（🟢N），让用户一眼看到哪个项目里有 agent 在跑。
 *
 * 边界：
 *   - store.projects 为空 → 不渲染（fallback 到上方"Open a folder"提示）
 *   - 某项目在 store.projects 但没 sessions → 仍渲染节点但展开后空（提示用户）
 *   - 某 session 的 projectRoot 不在 store.projects → 漏出来不渲染（orphan）；
 *     这不应发生（projectStore 用 SDK listSessions 来源 + project.recent.add），
 *     如果真发生说明 SDK 给了脏数据，安全做法是隐藏不暴露
 */
// 拖动中的项目行抬起显示。按住鼠标期间 button 一直 :active,全局按钮光泽会停在行上,拖动时关掉。
const DRAG_SOURCE_ROW_CLASS =
  'bg-surface-3 shadow-lg ring-1 ring-border-default/60 [&_button]:before:hidden';

function ProjectTree({
  query,
  setQuery,
  recent,
  setRecent,
  openSearch,
  showFutureFeatures,
  sessions,
  loadedIds,
  statusMap,
  currentSessionId,
  onSelect,
  sessionLoadStateByScope,
  onRefreshProjectSessions,
}: {
  readonly query: string;
  readonly setQuery: (value: string) => void;
  readonly recent: boolean;
  readonly setRecent: (value: boolean) => void;
  readonly openSearch: () => void;
  readonly showFutureFeatures: boolean;
  readonly sessions: readonly SessionMeta[];
  readonly loadedIds: readonly string[];
  readonly statusMap: Readonly<Record<string, SessionStatus>>;
  readonly currentSessionId: string | null;
  readonly onSelect: (sessionId: string) => void;
  readonly sessionLoadStateByScope: SessionLoadStateByScope;
  readonly onRefreshProjectSessions: (projectRoot: string) => Promise<void>;
}): JSX.Element | null {
  const { t } = useI18n();
  const currentSurface = useSurfaceStore((s) => s.currentSurface);
  const projects = useAppStore((s) => s.projects);
  const setProjects = useAppStore((s) => s.setProjects);
  const currentProjectPath = useAppStore((s) => s.currentProjectPath);
  const expandedProjects = useAppStore((s) => s.expandedProjects);
  const toggleProjectExpanded = useAppStore((s) => s.toggleProjectExpanded);

  // F043: 项目级 contextmenu 状态 + inline rename
  const [projCtxMenu, setProjCtxMenu] = useState<{ project: Project; x: number; y: number } | null>(
    null,
  );
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [projectSessionLimits, setProjectSessionLimits] = useState<Record<string, number>>({});

  const expandProjectSessionList = useCallback((projectPath: string): void => {
    setProjectSessionLimits((prev) => {
      const current = prev[projectPath] ?? SESSIONS_PER_PROJECT_INITIAL_VISIBLE;
      const next = Math.min(SESSIONS_PER_PROJECT_INLINE_MAX, current + SESSIONS_PER_PROJECT_STEP);
      if (next === current) return prev;
      return { ...prev, [projectPath]: next };
    });
  }, []);

  const collapseProjectSessionList = useCallback((projectPath: string): void => {
    setProjectSessionLimits((prev) => {
      const current = prev[projectPath] ?? SESSIONS_PER_PROJECT_INITIAL_VISIBLE;
      if (current === SESSIONS_PER_PROJECT_INITIAL_VISIBLE) return prev;
      const next = { ...prev };
      delete next[projectPath];
      return next;
    });
  }, []);

  const term = query.trim();
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const listRef = useRef<HTMLDivElement>(null);
  const savedTop = useRef(0);
  const [activeId, setActiveId] = useState<string>();
  const filterRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    setActiveId(undefined);
    if (filterRef.current && filterRef.current.value !== query) filterRef.current.value = query;
  }, [query]);
  useLayoutEffect(() => {
    if (listRef.current) listRef.current.scrollTop = term || recent ? 0 : savedTop.current;
  }, [term, recent]);
  function changeFilter(value: string): void {
    if (!term && !recent) savedTop.current = listRef.current?.scrollTop ?? 0;
    setCollapsed(new Set());
    setQuery(value);
  }

  const toggleProjectAndRefresh = useCallback(
    (projectPath: string, defaultExpanded: boolean, isExpanded: boolean): void => {
      if (term) {
        setCollapsed((old) => {
          const next = new Set(old);
          if (isExpanded) next.add(projectPath);
          else next.delete(projectPath);
          return next;
        });
        return;
      }
      toggleProjectExpanded(projectPath, defaultExpanded);
      if (isExpanded) return;
      void onRefreshProjectSessions(projectPath);
    },
    [onRefreshProjectSessions, toggleProjectExpanded, term],
  );

  // refresh local projects from main after IPC mutation
  const refreshProjects = useCallback(async (): Promise<void> => {
    if (!window.kodaxSpace) return;
    const r = await window.kodaxSpace.invoke('project.list', undefined);
    if (r.ok) {
      setProjects(r.data.projects);
    } else {
      // MED-4 fix：原静默 drop → sidebar 跟 main 端不一致；surface error 让用户重试
      pushToast(t('sidebar.refreshFailed'), 'error');
    }
  }, [setProjects, t]);

  // F149: project.list 已按 projects.json 的手动顺序返回（新项目在最上），这里不再重排。
  // 置顶项目进置顶区（按 pinnedIndex），不改主列表 order——取消置顶即回原位。
  // F152: 已归档项目不在侧栏，统一在设置的「已归档」页。
  const ordered = useMemo(() => projects.filter(isMainListProject), [projects]);
  const pinnedProjects = useMemo(() => pinnedProjectList(projects), [projects]);

  // 拖排只移动可见行，隐藏项目留在原槽位；完整顺序写进 projects.json (dev 与打包版共享)。
  const moveProject = useCallback(
    (from: number, to: number): void => {
      const next = moveWithinVisible(projects, isMainListProject, from, to);
      setProjects(next);
      if (!window.kodaxSpace) return;
      const order = next.map((p) => canonProjectRootBrowser(p.path));
      void saveProjectOrder(window.kodaxSpace, order).then((saved) => {
        if (saved) return;
        pushToast(t('sidebar.projectOrderSaveFailed'), 'error');
        void refreshProjects();
      });
    },
    [projects, setProjects, refreshProjects, t],
  );
  const dragSort = useDragSort(ordered.length, moveProject);

  // F149: 置顶 / 取消置顶 / 置顶区拖排都写完整置顶列表 (projects.json 的 pinned)。
  const setPinned = useCallback(
    (pinned: readonly string[]): void => {
      setProjects(withPinnedIndex(projects, pinned));
      if (!window.kodaxSpace) return;
      void savePinnedProjects(window.kodaxSpace, pinned).then((saved) => {
        if (saved) return;
        pushToast(t('sidebar.projectPinSaveFailed'), 'error');
        void refreshProjects();
      });
    },
    [projects, setProjects, refreshProjects, t],
  );
  const pinnedPaths = useMemo(
    () => pinnedProjects.map((p) => canonProjectRootBrowser(p.path)),
    [pinnedProjects],
  );
  const movePinnedProject = useCallback(
    (from: number, to: number): void => {
      const next = [...pinnedPaths];
      const [moved] = next.splice(from, 1);
      if (moved === undefined) return;
      next.splice(to, 0, moved);
      setPinned(next);
    },
    [pinnedPaths, setPinned],
  );
  const pinnedDragSort = useDragSort(pinnedProjects.length, movePinnedProject);

  const sessionFlags = useAppStore((s) => s.sessionFlags);
  const pinnedIds = useMemo(
    () => Object.keys(sessionFlags).filter((id) => sessionFlags[id]?.pinnedAt !== undefined),
    [sessionFlags],
  );
  const loaded = useMemo(() => new Set(loadedIds), [loadedIds]);
  const fetched = useSessionsOutsideWindow(pinnedIds, loaded, currentSurface);
  const outside = useMemo(
    () =>
      fetched.filter(
        (s) => !loaded.has(s.sessionId) && sessionFlags[s.sessionId]?.pinnedAt !== undefined,
      ),
    [fetched, loaded, sessionFlags],
  );
  const outsideIds = useMemo(() => outside.map((s) => s.sessionId), [outside]);
  const outsideStatus = useSessionStatusMap(outsideIds);
  const candidates = useMemo(() => [...sessions, ...outside], [sessions, outside]);
  const roots = useMemo(() => visibleProjects(projects), [projects]);
  const matches = useMemo(
    () =>
      term || recent
        ? filterProjectSessions(candidates, roots, term).filter(
            (s) => sessionFlags[s.sessionId]?.archivedAt === undefined,
          )
        : candidates,
    [term, recent, candidates, roots, sessionFlags],
  );
  const sessionsByProject = useMemo(() => {
    const map = new Map<string, SessionMeta[]>();
    for (const session of matches) {
      const key = canonProjectRootBrowser(session.projectRoot);
      const group = map.get(key);
      if (group) group.push(session);
      else map.set(key, [session]);
    }
    return map;
  }, [matches]);
  const filteredProjects = useMemo(
    () =>
      term
        ? [...pinnedProjects, ...ordered].filter(
            (p) =>
              words(term).every((t) => p.name.toLowerCase().includes(t)) ||
              sessionsByProject.has(canonProjectRootBrowser(p.path)),
          )
        : [],
    [term, ordered, pinnedProjects, sessionsByProject],
  );
  const selectSession = (id: string): void => {
    const target = outside.find((s) => s.sessionId === id);
    if (target) useAppStore.getState().upsertSession(target);
    onSelect(id);
  };
  const projectSessions = useCallback(
    (proj: Project): readonly SessionMeta[] =>
      (sessionsByProject.get(canonProjectRootBrowser(proj.path)) ?? []).filter(
        (s) => sessionFlags[s.sessionId]?.archivedAt === undefined,
      ),
    [sessionsByProject, sessionFlags],
  );

  // statusFor 闭包：从 statusMap 取，O(1)。给每个 SessionTree 共享同一个 closure。
  // reviewer MED-1: useCallback 让 reference 稳定跟 statusMap 走，避免 statusMap 没变时
  // 每次 ProjectTree 渲染都新建函数让下游 SessionTree 误重渲染。
  const statusFor = useCallback(
    (sid: string): SessionStatus => statusMap[sid] ?? outsideStatus[sid] ?? 'idle',
    [statusMap, outsideStatus],
  );
  const attentionContext = useMemo<SessionAttentionContext>(
    () => ({
      statusFor,
      isUnread: (sid) => sessionFlags[sid]?.unread === true,
      currentSessionId,
    }),
    [statusFor, sessionFlags, currentSessionId],
  );

  // RenameInput fences Enter + blur so a rename sends exactly one mutation.
  const onRenameCommit = useCallback(
    async (proj: Project, newName: string): Promise<void> => {
      setRenamingPath(null);
      const trimmed = newName.trim();
      if (trimmed.length === 0 || trimmed === proj.name) return; // no-op / unchanged
      if (!window.kodaxSpace) return;
      const r = await invokeWithTimeout(window.kodaxSpace, 'project.recent.rename', {
        path: proj.path,
        name: trimmed,
      });
      if (!r.ok || !r.data.renamed) {
        pushToast(t('sidebar.renameFailed'), 'error');
        return;
      }
      await refreshProjects();
    },
    [refreshProjects, t],
  );

  const renderProject = (
    proj: Project,
    treatAsCurrent: boolean,
    sort?: { readonly index: number; readonly drag: DragSort },
  ): JSX.Element => {
    const defaultExpanded = treatAsCurrent;
    const explicit = proj.path in expandedProjects ? expandedProjects[proj.path] : undefined;
    const isExpanded = term ? !collapsed.has(proj.path) : (explicit ?? defaultExpanded);
    const projSessions = projectSessions(proj);
    const sessionLoadState =
      sessionLoadStateByScope[sessionLoadScopeKey(proj.path, currentSurface)] ??
      (window.kodaxSpace ? 'loading' : 'loaded');
    const isInitialSessionLoad = sessionLoadState === 'loading' && projSessions.length === 0;
    const visibleLimit = projectSessionLimits[proj.path] ?? SESSIONS_PER_PROJECT_INITIAL_VISIBLE;
    // 项目行的汇总只算项目下列出的任务；置顶任务显示在置顶区，不重复算进项目。
    const listedSessions = term
      ? projSessions
      : projSessions.filter((s) => sessionFlags[s.sessionId]?.pinnedAt === undefined);
    const runningCount = listedSessions.reduce(
      (acc, s) => (statusMap[s.sessionId] === 'running' ? acc + 1 : acc),
      0,
    );
    // 折叠时项目行汇总"需要你"的 session（待确认 > 出错 > 完成未读），打开后随状态自然消减。
    const attention = isExpanded
      ? null
      : summarizeSessionAttention(
          listedSessions.map((s) => s.sessionId),
          attentionContext,
        );
    const isRenaming = renamingPath === proj.path;

    // 项目 row 整行可拖排 (指针拖动,见 useDragSort)。重命名中 /
    // 上下文菜单开着时禁拖,避免和输入框选字、菜单交互打架。
    const isCtxMenuOnRow = projCtxMenu?.project.path === proj.path;
    const canDrag = sort !== undefined && !isRenaming && !isCtxMenuOnRow;
    const isDragSource = sort !== undefined && sort.drag.draggingIndex === sort.index;
    return (
      <div
        key={proj.path}
        ref={sort?.drag.itemRef(sort.index)}
        style={sort?.drag.itemStyle(sort.index)}
        className="mb-1"
      >
        <div
          onPointerDown={(e) => {
            if (sort === undefined || !canDrag) return;
            if ((e.target as HTMLElement).closest('[data-drag-ignore]')) return;
            sort.drag.onHandlePointerDown(sort.index, e);
          }}
          className={`group/projectrow w-full text-xs px-2 py-1 rounded flex items-center gap-1.5 ${
            treatAsCurrent
              ? 'text-fg-primary font-semibold'
              : 'text-fg-secondary hover:bg-hover-bg hover:text-fg-primary'
          } ${isDragSource ? DRAG_SOURCE_ROW_CLASS : ''}`}
          onContextMenu={(e) => {
            e.preventDefault();
            (e.target as HTMLElement).closest('button')?.focus();
            setProjCtxMenu({ project: proj, x: e.clientX, y: e.clientY });
          }}
          title={proj.path}
        >
          <button
            type="button"
            onClick={() => toggleProjectAndRefresh(proj.path, defaultExpanded, isExpanded)}
            className="text-fg-muted flex-shrink-0"
            aria-label={isExpanded ? t('sidebar.collapseProject') : t('sidebar.expandProject')}
            aria-expanded={isExpanded}
          >
            <Caret open={isExpanded} />
          </button>
          {isRenaming ? (
            <RenameInput
              initial={proj.name}
              ariaLabel={t('menu.project.rename')}
              onCommit={(value) => void onRenameCommit(proj, value)}
              onCancel={() => setRenamingPath(null)}
            />
          ) : (
            <button
              type="button"
              onClick={() => toggleProjectAndRefresh(proj.path, defaultExpanded, isExpanded)}
              className="min-w-0 flex-1 flex items-center gap-2 text-left"
              aria-expanded={isExpanded}
              aria-label={proj.name}
            >
              {isExpanded ? (
                <FolderOpen size={16} className="shrink-0 text-accent-ink" aria-hidden />
              ) : (
                <Folder size={16} className="shrink-0" aria-hidden />
              )}
              <span className="truncate">{highlightMatch(proj.name, term)}</span>
            </button>
          )}
          {term && <span className="text-xs text-fg-secondary">{projSessions.length}</span>}
          {attention && !isRenaming && <ProjectAttentionBadge summary={attention} />}
          {runningCount > 0 && !isRenaming && (
            <span
              className="text-run text-[11px] flex-shrink-0 font-mono inline-flex items-center gap-1"
              aria-label={t('sidebar.runningCountAria', { count: runningCount })}
              title={t('sidebar.runningCountTitle', { count: runningCount })}
            >
              <span className="sidebar-status-spinner sidebar-status-spinner--mini" aria-hidden />
              {runningCount}
            </span>
          )}
          {isInitialSessionLoad && runningCount === 0 && !attention?.top && !isRenaming && (
            <span
              className="sidebar-session-load-spinner"
              aria-hidden
              title={t('sidebar.loadingSessions')}
            />
          )}
          {/* F132: Codex-aligned project actions — menu first, then new task. */}
          {!isRenaming && !term && (
            <span
              data-drag-ignore
              className={`flex shrink-0 items-center gap-0.5 transition-opacity ${
                treatAsCurrent
                  ? 'opacity-100'
                  : 'opacity-0 group-hover/projectrow:opacity-100 group-focus-within/projectrow:opacity-100'
              }`}
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  const rect = (e.currentTarget as HTMLButtonElement).getBoundingClientRect();
                  setProjCtxMenu({ project: proj, x: rect.left - 16, y: rect.bottom + 4 });
                }}
                className="inline-flex h-6 w-6 items-center justify-center rounded-md text-fg-muted hover:bg-hover-bg hover:text-fg-primary"
                aria-label={t('sidebar.projectActions', { name: proj.name })}
                title={t('sidebar.moreActions')}
              >
                <Ellipsis className="h-4 w-4" strokeWidth={1.75} aria-hidden />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  // 切到此项目 + 清 current session → BottomBar.ensureSession 在首发时
                  // 懒建一个新 session（跟顶部 New session 按钮同一路径）。
                  startNewConversation(proj.path);
                }}
                className="inline-flex h-6 w-6 items-center justify-center rounded-md text-fg-muted hover:bg-hover-bg hover:text-fg-primary"
                aria-label={`${t('sidebar.newSessionInProject')}: ${proj.name}`}
                title={t('sidebar.newSessionInProject')}
              >
                <SquarePen className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
              </button>
            </span>
          )}
        </div>
        {isExpanded && (
          <div className="sidebar-children">
            {isInitialSessionLoad ? (
              <SessionListSkeleton label={t('sidebar.loadingSessions')} />
            ) : sessionLoadState === 'error' && projSessions.length === 0 ? (
              <div
                className="flex items-center gap-1.5 px-3 py-1 text-[11px] text-fg-muted"
                role="alert"
              >
                <span>{t('sidebar.sessionsLoadFailed')}</span>
                <button
                  type="button"
                  className="rounded px-1 py-0.5 text-fg-secondary hover:bg-hover-bg hover:text-fg-primary"
                  onClick={() => void onRefreshProjectSessions(proj.path)}
                >
                  {t('sidebar.retrySessions')}
                </button>
              </div>
            ) : projSessions.length === 0 ? (
              <div className="text-[11px] text-fg-muted italic px-3 py-1">
                {t('sidebar.noProjectSessions')}
              </div>
            ) : (
              <SessionTree
                sessions={projSessions}
                currentSessionId={currentSessionId}
                onSelect={selectSession}
                query={term}
                activeId={activeId}
                scope="project"
                statusFor={statusFor}
                maxVisible={term ? undefined : visibleLimit}
                initialVisible={SESSIONS_PER_PROJECT_INITIAL_VISIBLE}
                maxInlineVisible={SESSIONS_PER_PROJECT_INLINE_MAX}
                onExpandMore={() => expandProjectSessionList(proj.path)}
                onShowAll={() => openSessionSearch(proj.path)}
                onCollapseVisible={() => collapseProjectSessionList(proj.path)}
              />
            )}
          </div>
        )}
      </div>
    );
  };

  const isCurrentProject = (proj: Project): boolean =>
    currentProjectPath !== null &&
    canonProjectRootBrowser(proj.path) === canonProjectRootBrowser(currentProjectPath);

  function collapseAll(): void {
    if (term) {
      setCollapsed(new Set(filteredProjects.map((p) => p.path)));
      return;
    }
    for (const p of roots.values()) {
      const current = isCurrentProject(p);
      if (expandedProjects[p.path] ?? current) toggleProjectExpanded(p.path, current);
    }
  }
  function handleFilterKey(e: React.KeyboardEvent): void {
    if (!term || isImeComposing(e) || e.defaultPrevented) return;
    const inInput = e.target === filterRef.current;
    if (!inInput && !(e.target instanceof HTMLElement && e.target.matches('[data-session-id]')))
      return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      changeFilter('');
      filterRef.current?.focus();
      return;
    }
    if (!['Enter', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    const rows = Array.from(
      listRef.current?.querySelectorAll<HTMLButtonElement>('[data-testid="sidebar-session-row"]') ??
        [],
    );
    if (inInput && e.key === 'Enter') {
      e.preventDefault();
      const selected = rows.find((r) => r.dataset.sessionId === activeId) ?? rows[0];
      if (selected) selected.click();
      else openSearch();
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const current = inInput
        ? rows.findIndex((r) => r.dataset.sessionId === activeId)
        : rows.indexOf(e.target as HTMLButtonElement);
      const row =
        rows[Math.max(0, Math.min(rows.length - 1, current + (e.key === 'ArrowDown' ? 1 : -1)))];
      setActiveId(row?.dataset.sessionId);
      filterRef.current?.focus();
      row?.scrollIntoView({ block: 'nearest' });
    }
  }

  return (
    <div className="min-h-0 flex flex-1 flex-col" onKeyDown={handleFilterKey}>
      <div className="mx-3 border-t border-border-default">
        <div className="flex items-center gap-5 h-10 px-1 text-sm">
          {[false, true].map((mode) => (
            <button
              type="button"
              key={String(mode)}
              aria-pressed={recent === mode}
              onClick={() => {
                if (mode !== recent) {
                  changeFilter('');
                  setRecent(mode);
                }
              }}
              className="h-full border-b-2 border-transparent text-fg-secondary hover:text-fg-primary aria-pressed:text-fg-primary aria-pressed:font-semibold aria-pressed:border-accent"
            >
              {t(mode ? 'sidebar.recents' : 'sidebar.projects')}
            </button>
          ))}
          {!recent && (
            <button
              type="button"
              className="ml-auto p-1 rounded hover:bg-hover-bg text-fg-secondary"
              title={t('sidebar.collapseAll')}
              aria-label={t('sidebar.collapseAll')}
              onClick={collapseAll}
            >
              <ChevronsDownUp size={16} aria-hidden />
            </button>
          )}
        </div>
        {!recent && (
          <div className="sidebar-filter my-2 grid grid-cols-1 items-center text-fg-secondary">
            <input
              ref={filterRef}
              aria-controls="filtered-sessions"
              aria-activedescendant={term && activeId ? 'filter-' + activeId : undefined}
              className="col-start-1 row-start-1 h-9 w-full rounded-lg border bg-surface-4 pl-8 pr-2 text-sm text-fg-primary placeholder:text-fg-secondary [&:not(:placeholder-shown)]:pr-8"
              aria-label={t('sidebar.quickFilter')}
              placeholder={t('sidebar.quickFilter')}
              defaultValue={query}
              onCompositionEnd={(e) => changeFilter(e.currentTarget.value)}
              onChange={(e) => {
                if (!(e.nativeEvent as InputEvent).isComposing) changeFilter(e.target.value);
              }}
            />
            <ListFilter
              size={16}
              aria-hidden
              className="pointer-events-none col-start-1 row-start-1 ml-2"
            />
            {query && (
              <button
                type="button"
                className="col-start-1 row-start-1 justify-self-end mr-1 p-1 rounded hover:bg-hover-bg"
                aria-label={t('sidebar.clearFilter')}
                onClick={() => {
                  changeFilter('');
                  filterRef.current?.focus();
                }}
              >
                <X size={16} />
              </button>
            )}
          </div>
        )}
      </div>
      <div
        id="filtered-sessions"
        ref={listRef}
        data-testid="sidebar-list"
        className="flex-1 overflow-y-auto px-1.5 pb-2"
      >
        {recent ? (
          <RecentSessions
            sessions={matches}
            currentSessionId={currentSessionId}
            statusFor={statusFor}
            projectNames={roots}
            onSelect={selectSession}
          />
        ) : term ? (
          <div>
            <div role="status" className="text-xs text-fg-secondary px-2.5 py-2">
              {filteredProjects.length
                ? t('sidebar.filterCount', {
                    projects: filteredProjects.length,
                    count: matches.length,
                  })
                : t('sidebar.filterEmpty')}
            </div>
            {filteredProjects.map((p) => renderProject(p, isCurrentProject(p)))}
            <button
              type="button"
              data-testid="sidebar-search-more"
              className="flex items-center gap-2 px-2 py-3 text-sm text-accent-ink w-full border-t border-border-strong hover:bg-hover-bg"
              onClick={openSearch}
            >
              <Search size={15} aria-hidden />
              {t('sidebar.searchMore')}
              <ArrowRight size={15} className="ml-auto" aria-hidden />
            </button>
          </div>
        ) : (
          <>
            <PinnedArea
              key={currentSurface}
              sessions={candidates}
              statusFor={statusFor}
              currentSessionId={currentSessionId}
              onSelect={selectSession}
              projects={
                pinnedProjects.length === 0 ? null : (
                  <div
                    data-testid="sidebar-pinned-projects"
                    onClickCapture={pinnedDragSort.onClickCapture}
                  >
                    {pinnedProjects.map((proj, index) =>
                      renderProject(proj, isCurrentProject(proj), { index, drag: pinnedDragSort }),
                    )}
                  </div>
                )
              }
            />
            <RecentsHeader />
            <div onClickCapture={dragSort.onClickCapture}>
              {ordered.map((proj, index) =>
                renderProject(proj, isCurrentProject(proj), { index, drag: dragSort }),
              )}
            </div>

            {projects.length === 0 && (
              <div className="text-xs text-fg-muted px-3 py-2">
                {currentProjectPath ? t('sidebar.noSessionsYet') : t('sidebar.openFolderToStart')}
              </div>
            )}
            {showFutureFeatures && <FutureFeaturesDisclosure />}
          </>
        )}
      </div>

      {projCtxMenu && (
        <ProjectContextMenu
          project={projCtxMenu.project}
          x={projCtxMenu.x}
          y={projCtxMenu.y}
          onClose={() => setProjCtxMenu(null)}
          onTogglePin={() => {
            const target = canonProjectRootBrowser(projCtxMenu.project.path);
            // 新置顶的放在置顶区最上；取消置顶回到主列表原位（order 未动）。
            setPinned(
              pinnedPaths.includes(target)
                ? pinnedPaths.filter((p) => p !== target)
                : [target, ...pinnedPaths],
            );
          }}
          onStartRename={() => {
            setRenamingPath(projCtxMenu.project.path);
            setProjCtxMenu(null);
          }}
          onProjectsChanged={refreshProjects}
        />
      )}
    </div>
  );
}

function SessionListSkeleton({ label }: { readonly label: string }): JSX.Element {
  const widths = ['72%', '54%', '64%'] as const;
  return (
    <div className="space-y-0.5 px-2 py-1" role="status" aria-live="polite">
      <span className="sr-only">{label}</span>
      {widths.map((width, index) => (
        <div key={width} className="flex h-6 items-center gap-2 rounded px-1.5" aria-hidden="true">
          <span
            className="sidebar-session-skeleton sidebar-session-skeleton--dot"
            style={{ animationDelay: `${index * 90}ms` }}
          />
          <span
            className="sidebar-session-skeleton h-2 rounded-full"
            style={{ width, animationDelay: `${index * 90}ms` }}
          />
        </div>
      ))}
    </div>
  );
}

/**
 * FEATURE_033: 按 parentSessionId 把 sessions 排成 root → children 树。
 * 渲染顺序：每个 root 紧跟其 descendants（DFS pre-order）；fork child 缩进 + 用 ⑂ 图标。
 *
 * 边界处理：
 *   - parent 已被 delete 了 → orphan：当 root 渲染（仍能选中、不丢）
 *   - cycle 防御：DFS 走过的 id 不再重复进入
 */
interface SessionTreeProps {
  readonly activeId?: string;
  readonly sessions: readonly SessionMeta[];
  readonly currentSessionId: string | null;
  readonly onSelect: (sessionId: string) => void;
  /**
   * F040: 项目树只渲染该项目未置顶的 session；F149 'pinned' = 置顶区，只渲染置顶的。
   * 归档与否由调用方先筛好（已归档的在设置「已归档」页，不进侧栏）。
   */
  readonly scope: 'project' | 'pinned' | 'recent';
  readonly query?: string;
  readonly projectNames?: ReadonlyMap<string, Project>;
  /** F040: 每行末尾的状态点。idle 不渲染（避免噪音）；缺省整个 sidebar 都不显示状态。 */
  readonly statusFor?: (sessionId: string) => SessionStatus;
  /** 默认显示上限。超过 cap 时下方渲染展开/全部/折叠动作；undefined = 不 cap (legacy). */
  readonly maxVisible?: number;
  readonly initialVisible?: number;
  readonly maxInlineVisible?: number;
  readonly onExpandMore?: () => void;
  readonly onShowAll?: () => void;
  readonly onCollapseVisible?: () => void;
}

/** 项目主列表显示的项目（已归档的在设置「已归档」页，置顶的进置顶区）。 */
function isMainListProject(p: Project): boolean {
  return p.archived !== true && p.pinnedIndex === undefined;
}

/** F149: 置顶区的项目，按置顶区顺序。 */
function pinnedProjectList(projects: readonly Project[]): Project[] {
  return projects
    .filter((p) => p.archived !== true && p.pinnedIndex !== undefined)
    .sort((a, b) => (a.pinnedIndex ?? 0) - (b.pinnedIndex ?? 0));
}

/** F149: 按新的置顶列表 (canon 路径) 重写每个项目的 pinnedIndex（乐观更新用）。 */
function withPinnedIndex(projects: readonly Project[], pinned: readonly string[]): Project[] {
  return projects.map(({ pinnedIndex: _old, ...p }) => {
    const index = pinned.indexOf(canonProjectRootBrowser(p.path));
    return index < 0 ? p : { ...p, pinnedIndex: index };
  });
}

// 项目下默认显示 5 个最近 session；每次轻量展开 5 个，最多内联 20 个。
// 再多时走中央 picker 模糊搜 + 选，避免长列表把其它项目挤出视野。
const SESSIONS_PER_PROJECT_INITIAL_VISIBLE = 5;
const SESSIONS_PER_PROJECT_STEP = 5;
const SESSIONS_PER_PROJECT_INLINE_MAX = 20;

/**
 * F149: 置顶区——"置顶"标题下，先是当前工作面的置顶任务（最近置顶的在最上，不受项目加载窗口
 * 与项目展开状态影响），再是置顶项目。两者都没有时整段不渲染。
 * 窗口外的置顶任务按 id 补齐；点开时先切到它的项目（同 "+N more"）。
 */
function PinnedArea({
  sessions: candidates,
  statusFor,
  currentSessionId,
  onSelect,
  projects,
}: {
  readonly sessions: readonly SessionMeta[];
  readonly statusFor: (id: string) => SessionStatus;
  readonly currentSessionId: string | null;
  readonly onSelect: (id: string) => void;
  readonly projects: ReactNode;
}): JSX.Element | null {
  const { t } = useI18n();
  const sessionFlags = useAppStore((s) => s.sessionFlags);
  const hasTasks = candidates.some((s) => sessionFlags[s.sessionId]?.pinnedAt !== undefined);
  if (!hasTasks && projects === null) return null;
  return (
    <section data-testid="sidebar-pinned-area" aria-label={t('sidebar.pinned')}>
      <div className={SIDEBAR_SECTION_HEADING_CLASS}>
        <span>{t('sidebar.pinned')}</span>
      </div>
      {hasTasks && (
        <div data-testid="sidebar-pinned-tasks">
          <SessionTree
            sessions={candidates}
            currentSessionId={currentSessionId}
            onSelect={onSelect}
            scope="pinned"
            statusFor={statusFor}
          />
        </div>
      )}
      {projects}
    </section>
  );
}

function RecentSessions(props: Omit<SessionTreeProps, 'scope'>): JSX.Element {
  const { t } = useI18n();
  const [limit, setLimit] = useState(50);
  const [midnight, setMidnight] = useState(() => new Date().setHours(0, 0, 0, 0));
  useEffect(() => {
    const next = new Date(midnight);
    next.setDate(next.getDate() + 1);
    const timer = setTimeout(
      () => setMidnight(new Date().setHours(0, 0, 0, 0)),
      Math.max(1, next.getTime() - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [midnight]);
  const groups = useMemo(() => {
    const day = new Date(midnight);
    const today = day.setHours(0, 0, 0, 0);
    const yesterday = day.setDate(day.getDate() - 1);
    const sorted = [...props.sessions]
      .sort((a, b) => b.lastActivityAt - a.lastActivityAt)
      .slice(0, limit);
    return [
      ['sidebar.today', sorted.filter((s) => s.lastActivityAt >= today)],
      [
        'sidebar.yesterday',
        sorted.filter((s) => s.lastActivityAt >= yesterday && s.lastActivityAt < today),
      ],
      ['sidebar.earlier', sorted.filter((s) => s.lastActivityAt < yesterday)],
    ] as const;
  }, [props.sessions, limit, midnight]);
  if (!props.sessions.length)
    return <div className={SIDEBAR_SECTION_HEADING_CLASS}>{t('sidebar.noSessionsYet')}</div>;
  return (
    <>
      {groups.map(
        ([label, rows]) =>
          rows.length > 0 && (
            <section key={label}>
              <div className={SIDEBAR_SECTION_HEADING_CLASS}>{t(label)}</div>
              <SessionTree {...props} sessions={rows} scope="recent" />
            </section>
          ),
      )}
      {props.sessions.length > limit && (
        <button
          type="button"
          className="w-full py-2 text-sm text-fg-secondary hover:bg-hover-bg"
          onClick={() => setLimit(limit + 50)}
        >
          {t('sidebar.showMore')}
        </button>
      )}
    </>
  );
}

function SessionTree({
  activeId,
  sessions,
  currentSessionId,
  onSelect,
  scope,
  query,
  projectNames,
  statusFor,
  maxVisible,
  initialVisible,
  maxInlineVisible,
  onExpandMore,
  onShowAll,
  onCollapseVisible,
}: SessionTreeProps): JSX.Element {
  const { t } = useI18n();
  const sessionFlags = useAppStore((s) => s.sessionFlags);

  // ProjectTree has grouped the rows already. Show pinned matches in their own project during filtering.
  const rendered = useMemo(() => {
    if (scope === 'recent') return sessions;
    if (scope === 'pinned')
      return sortPinnedSessions(
        sessions.filter((s) => sessionFlags[s.sessionId]?.pinnedAt !== undefined),
        (id) => sessionFlags[id]?.pinnedAt,
      );
    return sortProjectSessions(
      query ? sessions : sessions.filter((s) => sessionFlags[s.sessionId]?.pinnedAt === undefined),
      statusFor,
    );
  }, [scope, sessionFlags, sessions, query, statusFor]);
  // 右键菜单状态：哪个 session + 屏幕坐标
  const [ctxMenu, setCtxMenu] = useState<{ session: SessionMeta; x: number; y: number } | null>(
    null,
  );
  // 内联 rename：哪个 session 正在编辑（点 Rename / 双击触发）
  const [renamingSessionId, setRenamingSessionId] = useState<string | null>(null);

  const attentionOf = useCallback(
    (session: SessionMeta) =>
      statusFor === undefined
        ? null
        : sessionAttentionKind({
            status: statusFor(session.sessionId),
            unread: sessionFlags[session.sessionId]?.unread === true,
            isCurrent: session.sessionId === currentSessionId,
          }),
    [statusFor, sessionFlags, currentSessionId],
  );

  // cap visible 行数。当前 Session 优先，其次是正在等待用户处理的 Session，避免关键交互
  // 被默认展示上限藏住；其余行仍保持原有顺序。
  const cappedRendered = useMemo(() => {
    if (maxVisible === undefined || rendered.length <= maxVisible) return rendered;
    return prioritizeAttentionItems(rendered, {
      maxVisible,
      currentId: currentSessionId,
      getId: (session) => session.sessionId,
      needsAttention: (session) => attentionOf(session) !== null,
    });
  }, [rendered, maxVisible, currentSessionId, attentionOf]);
  const overflowCount = maxVisible !== undefined ? rendered.length - cappedRendered.length : 0;
  // 需要你的任务多过首屏行数时，收起的那部分汇总在「展开显示 / 显示全部」旁边。
  const hiddenAttention = useMemo(() => {
    if (overflowCount === 0) return null;
    const shown = new Set(cappedRendered.map((s) => s.sessionId));
    return summarizeAttention(
      rendered.filter((s) => !shown.has(s.sessionId)).map((s) => attentionOf(s)),
    );
  }, [overflowCount, cappedRendered, rendered, attentionOf]);
  const effectiveInitialVisible = initialVisible ?? maxVisible ?? rendered.length;
  const effectiveMaxInlineVisible = maxInlineVisible ?? maxVisible ?? rendered.length;
  const canExpandInline =
    maxVisible !== undefined &&
    overflowCount > 0 &&
    maxVisible < effectiveMaxInlineVisible &&
    onExpandMore !== undefined;
  const canShowAll = maxVisible !== undefined && overflowCount > 0 && onShowAll !== undefined;
  const canCollapse =
    maxVisible !== undefined &&
    maxVisible > effectiveInitialVisible &&
    rendered.length > effectiveInitialVisible &&
    onCollapseVisible !== undefined;
  const showOverflowControls = canExpandInline || canShowAll || canCollapse;

  return (
    <>
      {cappedRendered.map((session) => (
        <SessionRow
          key={session.sessionId}
          session={session}
          query={query}
          highlighted={activeId === session.sessionId}
          projectName={projectNames?.get(canonProjectRootBrowser(session.projectRoot))?.name}
          isSelected={session.sessionId === currentSessionId}
          flags={sessionFlags[session.sessionId]}
          isRenaming={renamingSessionId === session.sessionId}
          status={statusFor?.(session.sessionId)}
          onSelect={onSelect}
          onContextMenu={(x, y) => setCtxMenu({ session, x, y })}
          onStartRename={() => setRenamingSessionId(session.sessionId)}
          onCancelRename={() => setRenamingSessionId(null)}
        />
      ))}
      {showOverflowControls && (
        <div className="flex items-center gap-3 px-3 py-1 text-xs text-fg-muted">
          {canExpandInline && (
            <button
              type="button"
              onClick={onExpandMore}
              className="hover:text-fg-primary"
              title={t('sidebar.showMore')}
            >
              {t('sidebar.showMore')}
            </button>
          )}
          {canShowAll && (
            <button
              type="button"
              onClick={onShowAll}
              className="hover:text-fg-primary"
              aria-label={t('sidebar.moreSessions.aria', { count: rendered.length })}
              title={t('sidebar.moreSessions.aria', { count: rendered.length })}
            >
              {t('sidebar.showAll')}
            </button>
          )}
          {hiddenAttention && <ProjectAttentionBadge summary={hiddenAttention} />}
          {canCollapse && (
            <button
              type="button"
              onClick={onCollapseVisible}
              className="hover:text-fg-primary"
              title={t('sidebar.showLess')}
            >
              {t('sidebar.showLess')}
            </button>
          )}
        </div>
      )}
      {ctxMenu && (
        <SessionContextMenu
          session={ctxMenu.session}
          x={ctxMenu.x}
          y={ctxMenu.y}
          onClose={() => setCtxMenu(null)}
          onStartRename={() => {
            setRenamingSessionId(ctxMenu.session.sessionId);
            setCtxMenu(null);
          }}
        />
      )}
    </>
  );
}

function SessionRow({
  highlighted,
  session,
  query,
  projectName,
  isSelected,
  flags,
  isRenaming,
  status,
  onSelect,
  onContextMenu,
  onStartRename,
  onCancelRename,
}: {
  session: SessionMeta;
  highlighted?: boolean;
  query?: string;
  projectName?: string;
  isSelected: boolean;
  flags: { pinnedAt?: number; archivedAt?: number; unread?: boolean } | undefined;
  isRenaming: boolean;
  /** F040: per-session 状态点。'idle' 不渲染。 */
  status?: SessionStatus;
  onSelect: (id: string) => void;
  onContextMenu: (x: number, y: number) => void;
  onStartRename: () => void;
  onCancelRename: () => void;
}): JSX.Element {
  const { effectiveLocale, t } = useI18n();
  const upsertSession = useAppStore((s) => s.upsertSession);
  // 删除反馈：deleting（IPC 在途）→ dim + spinner + 禁交互；removing（已成功）→ 收起动画。
  // 两者由 lib/deleteSession.ts 流程驱动。
  const deleting = useAppStore((s) => s.deletingSessionIds.has(session.sessionId));
  const removing = useAppStore((s) => s.removingSessionIds.has(session.sessionId));
  const padLeft = '0.75rem';
  const timeLabel = formatSidebarTime(session.lastActivityAt, effectiveLocale);
  const runtimeFallbackLabel =
    session.runtimeMetadataSource === 'current-default-fallback'
      ? t('session.runtimeFallback')
      : null;
  const statusLabel =
    status === 'awaiting'
      ? t('sidebar.status.awaiting')
      : status === 'error'
        ? t('sidebar.status.error')
        : status === 'running'
          ? t('sidebar.status.running')
          : null;

  async function commitRename(value: string): Promise<void> {
    const trimmed = value.trim().slice(0, 256);
    onCancelRename();
    if (trimmed === '' || trimmed === (session.title ?? '')) return;
    if (!window.kodaxSpace) return;
    const r = await invokeWithTimeout(window.kodaxSpace, 'session.setTitle', {
      sessionId: session.sessionId,
      title: trimmed,
    });
    if (r.ok && r.data.ok) upsertSession({ ...session, title: trimmed });
    else pushToast(t('sidebar.renameFailed'), 'error');
  }

  if (isRenaming) {
    return (
      <div
        className="group/sessionrow grid min-h-[1.625rem] grid-cols-[minmax(0,1fr)] items-center rounded px-2 py-1 text-xs bg-surface-3 text-fg-primary"
        style={{ paddingLeft: padLeft }}
      >
        <RenameInput
          initial={session.title ?? ''}
          onCommit={(v) => void commitRename(v)}
          onCancel={onCancelRename}
        />
      </div>
    );
  }

  return (
    // 外层：收起动画容器（removingSessionIds 驱动 grid-rows 1fr→0fr）；
    // 内层 overflow-hidden 配合 0fr 裁切。见 lib/deleteSession.ts。
    <div
      className={`grid ${ROW_COLLAPSE_CLASS} ${
        removing ? 'grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr]'
      }`}
    >
      <div className="group/sessionitem relative min-h-0 overflow-hidden">
        <button
          type="button"
          data-testid="sidebar-session-row"
          id={query ? 'filter-' + session.sessionId : undefined}
          data-highlighted={highlighted || undefined}
          data-session-id={session.sessionId}
          data-recent={projectName ? true : undefined}
          onClick={() => {
            if (!deleting) onSelect(session.sessionId);
          }}
          onDoubleClick={onStartRename}
          onContextMenu={(e) => {
            e.preventDefault();
            e.currentTarget.focus();
            onContextMenu(e.clientX, e.clientY);
          }}
          aria-busy={deleting}
          aria-current={isSelected ? 'page' : undefined}
          className={`group/sessionrow w-full min-w-0 text-left text-xs px-2 py-1 rounded grid grid-cols-[minmax(0,1fr)_4.25rem] items-center gap-2 min-h-[1.625rem] transition-opacity duration-150 ${
            deleting
              ? 'opacity-40 pointer-events-none'
              : flags?.archivedAt !== undefined
                ? 'opacity-60'
                : ''
          } ${
            isSelected
              ? 'bg-surface-3 text-fg-primary'
              : 'text-fg-secondary hover:bg-hover-bg hover:text-fg-primary'
          }`}
          style={{ paddingLeft: padLeft }}
          title={`${session.title?.trim() || t('sidebar.session.untitled')} - ${timeLabel}${statusLabel ? ` - ${statusLabel}` : ''}${runtimeFallbackLabel ? ` - ${runtimeFallbackLabel}` : ''} (${t('sidebar.session.renameHint')})`}
        >
          <span className="min-w-0 truncate">
            {highlightMatch(session.title?.trim() || t('sidebar.session.untitled'), query ?? '')}
            {projectName && (
              <span className="flex items-center gap-1 text-xs text-fg-secondary">
                <Folder size={13} aria-hidden />
                <span className="truncate">{projectName}</span>
              </span>
            )}
          </span>
          <span
            className={`sidebar-session-meta flex min-w-0 items-center justify-end gap-1.5 text-xs text-fg-muted ${
              deleting
                ? ''
                : 'group-hover/sessionitem:invisible group-focus-within/sessionitem:invisible'
            }`}
          >
            {deleting ? (
              <span
                className="sidebar-status-spinner sidebar-status-spinner--mini"
                aria-hidden
                title={t('session.deleting')}
              />
            ) : status === 'running' ? (
              <span
                className="sidebar-status-spinner"
                aria-hidden
                title={statusLabel ?? undefined}
              />
            ) : (
              <>
                {flags?.unread && (
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-ok shadow-[0_0_0_2px_rgb(var(--ok)/0.12)]"
                    aria-label={t('sidebar.status.unread')}
                    title={t('sidebar.status.unread')}
                  />
                )}
                {status === 'awaiting' && statusLabel && (
                  <SessionAwaitingIndicator label={statusLabel} />
                )}
                {status === 'error' && (
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-danger"
                    aria-label={statusLabel ?? undefined}
                    title={statusLabel ?? undefined}
                  />
                )}
                {flags?.pinnedAt !== undefined && (
                  <span aria-label={t('sidebar.status.pinned')} title={t('sidebar.status.pinned')}>
                    <Pin className="h-3 w-3 text-fg-muted" strokeWidth={1.9} aria-hidden />
                  </span>
                )}
                <span className="tnum min-w-[2.15rem] text-right leading-none">{timeLabel}</span>
              </>
            )}
          </span>
        </button>
        {!deleting && <SessionRowActions session={session} flags={flags} />}
      </div>
    </div>
  );
}

/** F149: 任务行悬停按钮——置顶 / 归档；已归档的是取消归档 / 删除（先确认）。不切换当前任务。 */
function SessionRowActions({
  session,
  flags,
}: {
  session: SessionMeta;
  flags: { pinnedAt?: number; archivedAt?: number } | undefined;
}): JSX.Element {
  const { t } = useI18n();
  const title = session.title?.trim() || t('sidebar.session.untitled');
  const archived = flags?.archivedAt !== undefined;
  const pinned = flags?.pinnedAt !== undefined;
  const toggle = (flag: 'pinned' | 'archived'): void => {
    void toggleSessionFlagPersisted(session.sessionId, flag, t('sidebar.sessionFlagSaveFailed'));
  };
  const hoverClass =
    'absolute inset-y-0 right-1 opacity-0 group-hover/sessionitem:opacity-100 group-focus-within/sessionitem:opacity-100';
  if (archived) {
    return (
      <ArchivedItemActions
        name={title}
        unarchiveLabel={t('menu.session.unarchive')}
        deleteLabel={t('menu.session.delete')}
        onUnarchive={() => toggle('archived')}
        onDelete={() => void confirmDeleteSession(session.sessionId, title, t)}
        className={hoverClass}
      />
    );
  }
  const archiveLabel = t('menu.session.archive');
  const pinLabel = pinned ? t('menu.session.unpin') : t('menu.session.pin');
  return (
    <div className={`${hoverClass} flex items-center gap-0.5`}>
      <button
        type="button"
        className={ROW_ACTION_BUTTON_CLASS}
        aria-label={`${pinLabel}: ${title}`}
        title={pinLabel}
        onClick={() => toggle('pinned')}
      >
        {pinned ? (
          <PinOff className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
        ) : (
          <Pin className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
        )}
      </button>
      <button
        type="button"
        className={ROW_ACTION_BUTTON_CLASS}
        aria-label={`${archiveLabel}: ${title}`}
        title={archiveLabel}
        onClick={() => toggle('archived')}
      >
        <Archive className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
      </button>
    </div>
  );
}

const ROW_ACTION_BUTTON_CLASS =
  'inline-flex h-6 w-6 items-center justify-center rounded-md text-fg-muted hover:bg-hover-bg hover:text-fg-primary';

/**
 * F149: 已归档任务的悬停按钮——取消归档 + 删除（只剩旧数据里"置顶且已归档"的任务会出现在侧栏）。
 * 删除常驻红色垃圾桶，点击后先弹确认，避免误删。
 */
function ArchivedItemActions({
  name,
  unarchiveLabel,
  deleteLabel,
  onUnarchive,
  onDelete,
  className,
}: {
  readonly name: string;
  readonly unarchiveLabel: string;
  readonly deleteLabel: string;
  readonly onUnarchive: () => void;
  readonly onDelete: () => void;
  readonly className: string;
}): JSX.Element {
  return (
    <span data-drag-ignore className={`flex shrink-0 items-center gap-0.5 ${className}`}>
      <button
        type="button"
        className={ROW_ACTION_BUTTON_CLASS}
        aria-label={`${unarchiveLabel}: ${name}`}
        title={unarchiveLabel}
        onClick={(e) => {
          e.stopPropagation();
          onUnarchive();
        }}
      >
        <ArchiveRestore className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
      </button>
      <button
        type="button"
        className="inline-flex h-6 w-6 items-center justify-center rounded-md text-danger hover:bg-danger/10"
        aria-label={`${deleteLabel}: ${name}`}
        title={deleteLabel}
        onClick={(e) => {
          e.stopPropagation();
          onDelete();
        }}
      >
        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
      </button>
    </span>
  );
}

function formatSidebarTime(timestamp: number, locale: SupportedLocaleT): string {
  const diff = Math.max(0, Date.now() - timestamp);
  const isZh = locale === 'zh-CN';
  const min = Math.max(1, Math.floor(diff / 60_000));
  if (diff < 60_000) return isZh ? '刚刚' : 'now';
  if (min < 60) return isZh ? `${min} 分` : `${min}m`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return isZh ? `${hr} 小时` : `${hr}h`;
  const day = Math.floor(hr / 24);
  if (day < 7) return isZh ? `${day} 天` : `${day}d`;
  const wk = Math.floor(day / 7);
  if (wk < 5) return isZh ? `${wk} 周` : `${wk}w`;
  const mo = Math.floor(day / 30);
  if (mo < 12) return isZh ? `${mo} 个月` : `${mo}mo`;
  const yr = Math.floor(day / 365);
  return isZh ? `${yr} 年` : `${yr}y`;
}

/** Inline rename input — Enter / blur save; Escape cancels. */
function RenameInput({
  initial,
  ariaLabel,
  onCommit,
  onCancel,
}: {
  initial: string;
  ariaLabel?: string;
  onCommit: (value: string) => void;
  onCancel: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const [value, setValue] = useState(initial);
  const finished = useRef(false);
  const commit = (): void => {
    if (finished.current) return;
    finished.current = true;
    onCommit(value);
  };
  return (
    <input
      type="text"
      value={value}
      autoFocus
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          finished.current = true;
          onCancel();
        }
      }}
      onBlur={commit}
      onFocus={(e) => e.currentTarget.select()}
      className="flex-1 bg-transparent text-fg-primary text-xs outline-none border-b border-border-strong focus:border-warn px-0.5 -mx-0.5"
      placeholder={t('sidebar.session.renamePlaceholder')}
      maxLength={256}
      aria-label={ariaLabel ?? t('sidebar.session.renameAria')}
    />
  );
}

// F017 Running peers panel — 列其他 KodaX 进程当前活动的 session。
//   - 数据源：SDK listRunningSessions() 通过 session.listRunning IPC
//   - 轮询：10s 一次（cheap — 走 instance-state 文件读，不开 socket）
//   - 只允许打开 renderer 权威 session 列表中已经存在的 session；未知 peer 只给解释提示，
//     避免把孤立 id 写入 currentSessionId 后进入空白会话
//   - peers 为空时 panel 不渲染（不占侧栏空间）
function RunningPeersPanel(): JSX.Element | null {
  const { t } = useI18n();
  const [peers, setPeers] = useState<readonly RunningSessionInfoT[]>(EMPTY_PEERS);
  const sessions = useAppStore((s) => s.sessions);
  const setCurrentSession = useAppStore((s) => s.setCurrentSession);
  const currentSessionId = useAppStore((s) => s.currentSessionId);
  const knownSessionIds = useMemo(
    () => new Set(sessions.map((session) => session.sessionId)),
    [sessions],
  );

  useEffect(() => {
    let cancelled = false;
    async function refresh(force = false): Promise<void> {
      if (!force && (document.hidden || !document.hasFocus())) return;
      if (!window.kodaxSpace) return;
      const r = await window.kodaxSpace.invoke('session.listRunning', undefined);
      if (cancelled) return;
      if (r.ok) setPeers(r.data.peers);
    }
    void refresh(true);
    const interval = window.setInterval(() => void refresh(), 10_000);
    // window focus 也触发一次刷新——切回 Space 立刻看到新 peer 状态
    function onFocus(): void {
      void refresh(true);
    }
    function onVisibility(): void {
      if (document.visibilityState === 'visible') void refresh(true);
    }
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  if (peers.length === 0) return null;

  return (
    <div className="border-b border-border-default px-2 py-1.5">
      <div className="text-[11px] uppercase tracking-wider text-fg-muted mb-1 px-1 flex items-center gap-1.5">
        <span aria-hidden className="w-1.5 h-1.5 rounded-full bg-ok" />
        <span>{t('sidebar.runningPeers.count', { count: peers.length })}</span>
      </div>
      <div className="mb-1 px-1 text-[10px] leading-4 text-fg-faint">
        {t('sidebar.runningPeers.hint')}
      </div>
      {peers.map((p) => {
        const cwdName = (p.cwd.split(/[\\/]/).filter(Boolean).pop() ?? p.cwd).slice(0, 32);
        const ageSec = Math.max(0, Math.floor((Date.now() - p.startedAt) / 1000));
        const ageLabel =
          ageSec < 60
            ? `${ageSec}s`
            : ageSec < 3600
              ? `${Math.floor(ageSec / 60)}m`
              : `${Math.floor(ageSec / 3600)}h`;
        const action = runningPeerAction(p.sessionId, currentSessionId, knownSessionIds);
        return (
          <button
            key={`${p.pid}-${p.sessionId ?? 'bootstrapping'}`}
            type="button"
            onClick={() => {
              if (action === 'open' && p.sessionId) {
                setCurrentSession(p.sessionId);
                return;
              }
              if (action === 'explain') {
                pushToast(t('sidebar.runningPeers.continueInPeer'), 'info', 5000);
              }
            }}
            disabled={action === 'none'}
            className={[
              'w-full text-left text-xs px-1.5 py-1 rounded flex items-center gap-1.5',
              action !== 'none'
                ? 'hover:bg-hover-bg text-fg-secondary cursor-pointer'
                : 'text-fg-muted cursor-default',
            ].join(' ')}
            title={
              action === 'open' && p.sessionId
                ? t('sidebar.runningPeers.openTitle', {
                    pid: p.pid,
                    sessionId: p.sessionId,
                    cwd: p.cwd,
                  })
                : t('sidebar.runningPeers.instanceTitle', {
                    pid: p.pid,
                    cwd: p.cwd,
                  })
            }
          >
            <Monitor size={12} aria-hidden className="flex-shrink-0 text-fg-faint" />
            <span className="truncate flex-1">{cwdName}</span>
            <span className="text-[11px] text-fg-muted font-mono flex-shrink-0">{ageLabel}</span>
          </button>
        );
      })}
    </div>
  );
}

const EMPTY_PEERS: readonly RunningSessionInfoT[] = [];

// 置顶区与 Projects 的标题行。在滚动区内（px-1.5），px-2.5 与原来区外的 px-4 对齐。
const SIDEBAR_SECTION_HEADING_CLASS =
  'px-2.5 py-2 text-xs text-fg-secondary flex justify-between items-center';

function RecentsHeader(): JSX.Element {
  const { t } = useI18n();
  return <span className="sr-only">{t('sidebar.projects')}</span>;
}

function FutureFeaturesDisclosure(): JSX.Element {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const futureLabels = [t('sidebar.scheduled'), t('sidebar.customize'), t('sidebar.more')].join(
    ' · ',
  );

  return (
    <div className="w-full">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full min-w-0 rounded px-2 py-1.5 text-left text-xs text-fg-muted hover:bg-hover-bg hover:text-fg-primary flex items-center gap-2"
        title={`${t('sidebar.moreFeatures')} — ${t('sidebar.comingSoon')}`}
      >
        <ChevronDown
          className={`h-3.5 w-3.5 flex-shrink-0 transition-transform ${open ? '' : '-rotate-90'}`}
          strokeWidth={1.75}
          aria-hidden
        />
        <span className="min-w-0 truncate">{t('sidebar.moreFeatures')}</span>
        <span className="ml-auto shrink-0 rounded border border-border-default px-1.5 py-0.5 text-[11px] leading-none text-fg-muted">
          {t('sidebar.comingSoon')}
        </span>
      </button>
      {open && (
        <div className="px-7 pb-1.5 pt-0.5 text-[11px] leading-5 text-fg-muted">{futureLabels}</div>
      )}
    </div>
  );
}
