// Shell — F011-revised (alpha.1)
//
// F147 continuous workspace shell; business surfaces keep their existing owners.
//
//   ┌───────────────────────────────────────────────────────────┐
//   │                    顶部空白 (drag region)                  │
//   ├──────┬────────────────────────────────────────────────────┤
//   │ Left │ Breadcrumb (project / session ▾)        CommandBar │
//   │ Side │ ─────────────────────────────────────────────────  │
//   │ bar  │                                                    │
//   │      │           ConversationStream (主区)                 │
//   │      │                                                    │
//   │      │ ─────────────────────────────────────────────────  │
//   │      │ ChipBar (Local · proj · branch)                    │
//   │      │ InputBox                                           │
//   │      │ Footer-row (mode · gateway · model+effort)         │
//   └──────┴────────────────────────────────────────────────────┘
//   ＋ 右上 popout overlay（按需呼出 Preview / Diff / Terminal / Tasks / Plan）
//
// 不在这里做的：
//   - IPC 连接 / store 订阅 → 留在各子组件
//   - popout 业务实现 → 留 popouts/ 子目录
//   - Permission modal / Settings workspace → Shell 统一托管其挂载点

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { ArrowLeft, ArrowRight, Check, ChevronDown, Info, PanelLeft, PawPrint } from 'lucide-react';
import type {
  AutomationSurfaceT,
  LanguageModeT,
  LicenseStatusT,
  SpaceVersionOutput,
  SpaceExtensionT,
} from '@kodax-space/space-ipc-schema';
import { LeftSidebar } from './LeftSidebar.js';
import { SessionSearchController } from './SessionSearch.js';
import { ResizeHandle } from './ResizeHandle.js';
import { useSmartPopoutDirector } from '../features/popout-director/useSmartPopoutDirector.js';
import type {
  ArtifactFocusRequest,
  FocusArtifactEventDetail,
  OpenFileViewerEventDetail,
} from '../features/artifact/transientArtifact.js';
import { Breadcrumb } from './Breadcrumb.js';
import { CommandToolbar, type PopoutKind } from './CommandToolbar.js';
import { BottomBar } from './BottomBar.js';
import { WindowControls } from './WindowControls.js';
import { ConversationStreamV2 } from './ConversationStreamV2.js';
import { WelcomeDashboard } from './WelcomeDashboard.js';
import { ExtensionHomeSections } from '../features/extensions/ExtensionHomeSections.js';
import {
  ExtensionHomeAfterComposer,
  ExtensionHomeBeforeComposer,
  useLiveHomeComposition,
} from '../features/extensions/ExtensionHomeLayout.js';
import { isNewConversationHomeState } from '../features/extensions/extensionHome.js';
import { useProductSessionTranscript } from '../store/productSessionView.js';
import { sessionLiveProjectionHasActivity } from '../store/runtimeProjectionState.js';
import { AskUserDockBar, FOCUS_ASK_USER_EVENT } from '../features/ask-user/AskUserInline.js';
import { PopoutOverlay } from './popouts/PopoutOverlay.js';
import { FilesPanel } from './popouts/FilesPanel.js';
import { PermissionModal } from '../features/permission/PermissionModal.js';
import { ConfirmDialog } from './ConfirmDialog.js';
import {
  CLOSE_WORKSPACE_OVERLAYS_EVENT,
  OPEN_ARCHIVED_SETTINGS_EVENT,
} from '../lib/archivedNavigation.js';
import { SandboxSetupCard } from '../features/settings/SandboxSetupCard.js';
import { ThemeToggle } from './ThemeToggle.js';
import { VisualQualityToggle } from './VisualQualityToggle.js';
import { GlassAurora } from './GlassAurora.js';
import { useSpotlight } from '../lib/useSpotlight.js';
import { RightSidebar } from './RightSidebar.js';
import { EnvironmentHub } from './EnvironmentHub.js';
import { PinnedTaskSummary } from './PinnedTaskSummary.js';
import { RuntimeStartupStatus } from './RuntimeStartupStatus.js';
import { RuntimeDiagnostics } from './RuntimeDiagnostics.js';
import { HelpOverlayController } from './HelpOverlay.js';
import { CommandPaletteController } from './CommandPalette.js';
import { ToastContainer } from './ToastContainer.js';
import { ZoomController } from './ZoomController.js';
import { useAppStore, clampSidebarWidthPx } from '../store/appStore.js';
import { pushToast } from '../store/toastStore.js';
import { useSurfaceStore } from '../store/surface.js';
import { PartnerWorkspace } from '../features/partner/PartnerWorkspace.js';
import { PartnerRightSidebar } from '../features/partner/PartnerRightSidebar.js';
import { usePartnerLinkDetails } from '../features/partner/partnerLinkDetails.js';
import { OPEN_WIKI_PANEL_EVENT } from '../features/wiki/wikiNavigation.js';
import { AutomationsWorkspace } from '../features/automations/AutomationsWorkspace.js';
import { setSpaceSurface } from '../space-control/semanticActions.js';
import {
  SpaceExtensionsProvider,
  useOptionalSpaceExtensions,
  useSpaceExtensions,
} from '../features/extensions/SpaceExtensionsProvider.js';
import { ExtensionTitlebarMenu } from '../features/extensions/ExtensionTitlebarMenu.js';
import { useSkillStatus } from '../features/extensions/SkillStatusProvider.js';
import { useExtensionMenuBridge } from '../features/extensions/useExtensionMenuBridge.js';
import type {
  ExtensionMenuCommandItem,
  ExtensionMenuOpenSnapshot,
} from '../features/extensions/extensionMenus.js';
import { interactionsForSession } from '../features/session/sessionInteractionRouting.js';
import { useConfirmStore } from '../store/confirmStore.js';
import { PartnerExtensionView } from '../features/extensions/PartnerExtensionView.js';
import { PartnerConnectorDialog } from '../features/extensions/PartnerConnectorDialog.js';
import {
  PartnerConnectorProvider,
  PARTNER_CONNECTOR_DETAIL_EVENT,
  PARTNER_CONNECTOR_DIALOG_EVENT,
  PARTNER_CONNECTOR_MANAGE_EVENT,
  usePartnerConnectors,
  type PartnerConnectorDetailRequest,
} from '../features/extensions/PartnerConnectorProvider.js';
import { PartnerRemoteRecordsProvider } from '../features/extensions/usePartnerRemoteRecords.js';
import {
  PartnerExpertProvider,
  PARTNER_EXPERT_DETAIL_EVENT,
  PARTNER_EXPERT_MANAGE_EVENT,
  usePartnerExpert,
  type PartnerExpertDetailRequest,
} from '../features/extensions/PartnerExpertProvider.js';
import { createPartnerSessionDraftBridge } from '../features/extensions/partnerDraftCreation.js';
import { registerPartnerSessionDraftBridge } from './inputBridge.js';
import { NEW_CONVERSATION_EVENT, startNewConversation } from '../store/newConversation.js';
import {
  createExtensionViewSelection,
  enabledPartnerExtensions,
  resolveExtensionView,
  type ExtensionViewSelection,
  type ExtensionViewContext,
} from '../features/extensions/extensionViewPolicy.js';
import {
  consumePartnerDetailOpenRequest,
  partnerDetailRequestForContext,
  partnerDetailWorkspaceContextKey,
  type PartnerDetailOpenRequest,
  type PartnerDetailOpenTarget,
  type PartnerDetailWorkspaceContext,
} from '../features/partner/partnerDetailWorkspace.js';
import { HandoffInbox } from './HandoffInbox.js';
import { SettingsModal } from '../features/settings/SettingsModal.js';
import {
  legacySettingsTab,
  type SettingsPageInput,
} from '../features/settings/settingsNavigation.js';
import {
  SpaceControlBroker,
  type TaskDockWidthPreset,
} from '../space-control/SpaceControlBroker.js';
import { SpaceExtensionProposalDialog } from '../features/extensions/SpaceExtensionProposalDialog.js';
import { AutomationProposalCard } from '../features/automations/AutomationProposalCard.js';
import { setSpaceLanguage, setSpaceTheme } from '../space-control/semanticActions.js';
import { useI18n } from '../i18n/I18nProvider.js';
import { SPACE_VERSION_REFRESH_EVENT } from '../lib/versionEvents.js';
import type { MessageKey } from '../i18n/messages.js';
import { isPopoutKind, SHELL_POPOUT_EVENT, type ShellPopoutRequest } from './popoutControl.js';
import {
  isTaskDockSectionId,
  TASK_DOCK_FOCUS_EVENT,
  type TaskDockFocusRequest,
  type TaskDockFocusState,
} from './taskDockControl.js';
import type { RightSidebarWidthMode } from './RightSidebarFrame.js';
import { resolveRightSidebarToggleAction } from './sidebarToggle.js';
import { SidebarToggleButton } from './SidebarToggleButton.js';
import { PARTNER_MIN_CENTER_PX, resolvePartnerShellLayout } from './partnerShellLayout.js';
import {
  activateSessionHistoryPaging,
  deactivateSessionHistoryPaging,
  hasReadySessionHistory,
  revalidateNewestSessionHistory,
  restoreNewestSessionHistory,
  useSessionHistoryPaging,
} from './sessionHistoryPaging.js';

interface ShellProps {
  readonly version?: SpaceVersionOutput | null;
}

const HISTORY_RESTORE_VISUAL_CLASS = 'visual-history-restore-active';

const RIGHT_SIDEBAR_DEFAULT_MIN_WIDTH = 320;
const RIGHT_SIDEBAR_DEFAULT_MAX_WIDTH = 520;
const RIGHT_SIDEBAR_DEFAULT_RATIO = 0.3;
const RIGHT_SIDEBAR_MIN_WIDTH = 180;
const PARTNER_DETAIL_DEFAULT_WIDTH = 440;
const SHELL_PANEL_HORIZONTAL_PADDING_PX = 0;
const SHELL_PANEL_GAP_PX = 0;
const RESIZE_HANDLE_WIDTH_PX = 4;
const CODER_MIN_CENTER_PX = 520;
const PARTNER_RIGHT_SIDEBAR_MAX_RATIO = 0.75;
const PARTNER_RIGHT_SIDEBAR_OPEN_KEY = 'kodax-space.partnerDetailOpen.v1';
type LeftSidebarMode = 'navigation' | 'files';

function readPartnerRightSidebarOpen(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(PARTNER_RIGHT_SIDEBAR_OPEN_KEY) === '1';
  } catch {
    return false;
  }
}

function persistPartnerRightSidebarOpen(open: boolean): void {
  try {
    window.localStorage.setItem(PARTNER_RIGHT_SIDEBAR_OPEN_KEY, open ? '1' : '0');
  } catch {
    // Non-critical: the panel remains usable for the current window.
  }
}

function getViewportWidth(): number {
  return typeof window !== 'undefined' && window.innerWidth ? window.innerWidth : 1440;
}

function getRendererPlatformClass(): string {
  const bridgePlatform = typeof window !== 'undefined' ? window.kodaxSpace?.platform : undefined;
  if (bridgePlatform === 'darwin') return 'platform-darwin';
  if (bridgePlatform === 'win32') return 'platform-win32';
  if (bridgePlatform === 'linux') return 'platform-linux';

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (/Mac OS X/i.test(ua)) return 'platform-darwin';
  if (/Windows/i.test(ua)) return 'platform-win32';
  if (/Linux/i.test(ua)) return 'platform-linux';
  return 'platform-other';
}

function rightSidebarOpenWidth(
  leftSidebarVisible: boolean,
  leftWidth: number,
  viewportWidth = getViewportWidth(),
): number {
  const rightSideChrome = RESIZE_HANDLE_WIDTH_PX + SHELL_PANEL_GAP_PX * 2;
  const leftSideChrome = leftSidebarVisible
    ? leftWidth + RESIZE_HANDLE_WIDTH_PX + SHELL_PANEL_GAP_PX * 2
    : 0;
  const pairedWidth =
    viewportWidth - SHELL_PANEL_HORIZONTAL_PADDING_PX - leftSideChrome - rightSideChrome;
  return clampSidebarWidthPx(Math.round(pairedWidth / 2));
}

function surfaceRightSidebarCustomMaxWidth(
  surface: 'code' | 'partner',
  leftSidebarVisible: boolean,
  leftWidth: number,
  viewportWidth = getViewportWidth(),
): number {
  const balancedWidth = rightSidebarOpenWidth(leftSidebarVisible, leftWidth, viewportWidth);
  if (surface === 'code') return balancedWidth;
  return Math.max(
    RIGHT_SIDEBAR_MIN_WIDTH,
    Math.round(balancedWidth * 2 * PARTNER_RIGHT_SIDEBAR_MAX_RATIO),
  );
}

function clampSurfaceRightSidebarWidth(
  surface: 'code' | 'partner',
  px: number,
  leftSidebarVisible: boolean,
  leftWidth: number,
  viewportWidth = getViewportWidth(),
): number {
  const finite = Number.isFinite(px) ? px : RIGHT_SIDEBAR_DEFAULT_MIN_WIDTH;
  return Math.round(
    Math.min(
      surfaceRightSidebarCustomMaxWidth(surface, leftSidebarVisible, leftWidth, viewportWidth),
      Math.max(RIGHT_SIDEBAR_MIN_WIDTH, finite),
    ),
  );
}

function rightSidebarDefaultWidth(
  leftSidebarVisible: boolean,
  leftWidth: number,
  viewportWidth = getViewportWidth(),
): number {
  const halfWidth = rightSidebarOpenWidth(leftSidebarVisible, leftWidth, viewportWidth);
  const proportionalWidth = Math.round(halfWidth * 2 * RIGHT_SIDEBAR_DEFAULT_RATIO);
  return Math.min(
    halfWidth,
    RIGHT_SIDEBAR_DEFAULT_MAX_WIDTH,
    Math.max(RIGHT_SIDEBAR_DEFAULT_MIN_WIDTH, proportionalWidth),
  );
}

function surfaceRightSidebarDefaultWidth(
  surface: 'code' | 'partner',
  leftSidebarVisible: boolean,
  leftWidth: number,
  viewportWidth = getViewportWidth(),
): number {
  if (surface === 'partner') {
    return Math.min(
      PARTNER_DETAIL_DEFAULT_WIDTH,
      rightSidebarOpenWidth(leftSidebarVisible, leftWidth, viewportWidth),
    );
  }
  return rightSidebarDefaultWidth(leftSidebarVisible, leftWidth, viewportWidth);
}

function rightSidebarMaxWidth(
  leftSidebarVisible: boolean,
  leftWidth: number,
  viewportWidth = getViewportWidth(),
): number {
  // Max mode deliberately turns the Task Dock into the primary workspace. Unlike
  // half/custom modes, it must not reserve CODER_MIN_CENTER_PX for the transcript.
  // In max mode the center pane and right resize handle are removed from flex layout.
  // The remaining children are [left, left resize, Task Dock], or only [Task Dock].
  const leftSideChrome = leftSidebarVisible
    ? leftWidth + RESIZE_HANDLE_WIDTH_PX + SHELL_PANEL_GAP_PX * 2
    : 0;
  const width = viewportWidth - SHELL_PANEL_HORIZONTAL_PADDING_PX - leftSideChrome;
  return Math.max(RIGHT_SIDEBAR_MIN_WIDTH, Math.round(width));
}

function coderCenterWidthPx(
  leftSidebarVisible: boolean,
  leftWidth: number,
  rightSidebarVisible: boolean,
  rightWidth: number,
  viewportWidth = getViewportWidth(),
): number {
  let fixedWidth = 0;
  let childCount = 1;
  if (leftSidebarVisible) {
    fixedWidth += leftWidth + RESIZE_HANDLE_WIDTH_PX;
    childCount += 2;
  }
  if (rightSidebarVisible) {
    fixedWidth += rightWidth + RESIZE_HANDLE_WIDTH_PX;
    childCount += 2;
  }
  const gapWidth = Math.max(0, childCount - 1) * SHELL_PANEL_GAP_PX;
  return viewportWidth - SHELL_PANEL_HORIZONTAL_PADDING_PX - fixedWidth - gapWidth;
}
export function Shell(props: ShellProps): JSX.Element {
  return (
    <SpaceExtensionsProvider>
      <PartnerExpertProvider>
        <PartnerConnectorProvider>
          <PartnerRemoteRecordsProvider>
            <ShellContent {...props} />
          </PartnerRemoteRecordsProvider>
        </PartnerConnectorProvider>
      </PartnerExpertProvider>
    </SpaceExtensionsProvider>
  );
}

function ShellContent({ version = null }: ShellProps): JSX.Element {
  const { t } = useI18n();
  const shellRootRef = useRef<HTMLDivElement | null>(null);
  // F045: surface 一等状态（替代旧 local mode）。Partner 自本版起有真实空壳。
  const currentSurface = useSurfaceStore((s) => s.currentSurface);
  const partnerExpert = usePartnerExpert();
  const partnerConnectors = usePartnerConnectors();
  const partnerExpertBinding = partnerExpert?.binding ?? null;
  const partnerConnectorBinding = partnerConnectors?.binding ?? null;
  useEffect(() => {
    if (!partnerExpertBinding) return;
    return registerPartnerSessionDraftBridge(
      createPartnerSessionDraftBridge(partnerExpertBinding, partnerConnectorBinding),
    );
  }, [partnerExpertBinding, partnerConnectorBinding]);

  // F060: Liquid Glass 光标 specular 高光（balanced/full 档；纯 CSS 变量，pointer-events:none 不挡点击）。
  useSpotlight();

  useEffect(() => {
    let cancelled = false;
    let firstFrame = 0;
    let secondFrame = 0;

    const notifyAfterPaint = (): void => {
      firstFrame = window.requestAnimationFrame(() => {
        secondFrame = window.requestAnimationFrame(() => {
          if (cancelled) return;
          const shellRoot = shellRootRef.current;
          if (
            shellRoot === null ||
            !shellRoot.isConnected ||
            shellRoot.getBoundingClientRect().width <= 0 ||
            shellRoot.getBoundingClientRect().height <= 0
          ) {
            notifyAfterPaint();
            return;
          }
          try {
            window.kodaxSpace?.rendererReady();
          } catch {
            // Main retains the boot overlay and its recovery controls.
          }
        });
      });
    };

    notifyAfterPaint();
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(firstFrame);
      window.cancelAnimationFrame(secondFrame);
    };
  }, []);

  // 侧栏开/关：button 放在 breadcrumb 行最左 / 最右；侧栏关掉时 0 占位（不再 28px 竖条）
  const leftSidebarOpen = useAppStore((s) => s.leftSidebarOpen);
  const rightSidebarOpen = useAppStore((s) => s.rightSidebarOpen);
  const currentSessionIdForPlan = useAppStore((s) => s.currentSessionId);
  const welcomeDraftSessionId = useAppStore((s) => s.welcomeDraftSessionId);
  const isCoderDraftMatch =
    currentSurface === 'code' &&
    currentSessionIdForPlan !== null &&
    currentSessionIdForPlan === welcomeDraftSessionId;
  const coderDraftTranscript = useProductSessionTranscript(
    isCoderDraftMatch ? currentSessionIdForPlan : null,
  );
  const coderDraftHasLocalItems = useAppStore((s) => {
    if (!isCoderDraftMatch || !s.currentSessionId) return false;
    const sid = s.currentSessionId;
    return (
      (s.userMessagesBySession[sid]?.length ?? 0) > 0 ||
      (s.queuedUserMessagesBySession[sid]?.length ?? 0) > 0 ||
      (s.localNoticesBySession[sid]?.length ?? 0) > 0 ||
      (s.workflowNoticesBySession[sid]?.length ?? 0) > 0 ||
      (s.sessions.find((item) => item.sessionId === sid)?.msgCount ?? 0) > 0
    );
  });
  const coderDraftStreaming = useAppStore((s) =>
    isCoderDraftMatch && s.currentSessionId
      ? sessionLiveProjectionHasActivity(s.liveProjectionBySession[s.currentSessionId])
      : false,
  );
  const coderHomeVisible =
    currentSurface === 'code' &&
    isNewConversationHomeState({
      surface: 'code',
      currentSessionId: currentSessionIdForPlan,
      welcomeDraftSessionId,
      hasMessages: coderDraftHasLocalItems || (coderDraftTranscript?.items.length ?? 0) > 0,
      isStreaming: coderDraftStreaming,
    });
  const [coderComposerComposing, setCoderComposerComposing] = useState(false);
  const [coderShowBuiltInOverride, setCoderShowBuiltInOverride] = useState(false);
  const { composition: coderHomeComposition, resetDefault: resetCoderHomeDefault } =
    useLiveHomeComposition('code', coderComposerComposing);
  useEffect(() => {
    setCoderShowBuiltInOverride(false);
  }, [
    coderHomeComposition.activeLayout?.installationId,
    coderHomeComposition.activeLayout?.layoutId,
    coderHomeVisible,
  ]);
  const currentProjectPathForPartnerDetail = useAppStore((s) => s.currentProjectPath);
  const permissionQueue = useAppStore((s) => s.permissionQueue);
  const confirmDialogOpen = useConfirmStore((s) => s.current !== null);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [helpOverlayOpen, setHelpOverlayOpen] = useState(false);
  const [proposalDialogOpen, setProposalDialogOpen] = useState(false);
  const [automationProposalDialogOpen, setAutomationProposalDialogOpen] = useState(false);
  const {
    catalog: extensionCatalogStore,
    snapshot: extensionCatalog,
    homePrefs: homePrefsStore,
  } = useSpaceExtensions();
  const [extensionSelection, setExtensionSelection] = useState<ExtensionViewSelection | null>(null);
  const [extensionTab, setExtensionTab] = useState<'experts' | 'connectors'>('experts');
  const [extensionNavigationRevision, setExtensionNavigationRevision] = useState(0);
  const [connectorDialog, setConnectorDialog] = useState<{
    selection: ExtensionViewSelection;
    request: PartnerConnectorDetailRequest;
  } | null>(null);
  const extensionContext = {
    surface: currentSurface,
    projectRoot: currentProjectPathForPartnerDetail,
    sessionId: currentSessionIdForPlan,
  };
  const enabledExtensions = enabledPartnerExtensions(currentSurface, extensionCatalog.extensions);
  const visibleExtension = resolveExtensionView(
    extensionSelection,
    extensionContext,
    extensionCatalog.extensions,
  );
  const connectorDialogExtension = resolveExtensionView(
    connectorDialog?.selection ?? null,
    extensionContext,
    extensionCatalog.extensions,
  );
  useEffect(() => {
    if (connectorDialog && !connectorDialogExtension) setConnectorDialog(null);
  }, [connectorDialog, connectorDialogExtension]);
  const closeExtensionView = useCallback((): void => setExtensionSelection(null), []);
  useEffect(() => {
    window.addEventListener(NEW_CONVERSATION_EVENT, closeExtensionView);
    return () => window.removeEventListener(NEW_CONVERSATION_EVENT, closeExtensionView);
  }, [closeExtensionView]);
  const openExtensionView = (extension: SpaceExtensionT): void => {
    setExtensionTab('experts');
    setExtensionSelection(createExtensionViewSelection(extension, extensionContext));
  };
  // Derive visibility synchronously; never leave an old frame visible for an effect tick.
  useEffect(() => {
    if (extensionSelection && !visibleExtension) setExtensionSelection(null);
  }, [extensionSelection, visibleExtension]);
  const mascotMode = useAppStore((s) => s.mascotMode);
  const setLeftSidebarOpen = useAppStore((s) => s.setLeftSidebarOpen);
  const setRightSidebarOpen = useAppStore((s) => s.setRightSidebarOpen);
  const cycleMascotMode = useAppStore((s) => s.cycleMascotMode);
  const mascotButtonLabel =
    mascotMode === 'legacy'
      ? t('menu.view.mascotModeLegacy')
      : mascotMode === 'sprite'
        ? t('menu.view.mascotModeSprite')
        : t('menu.view.mascotModeOff');

  // 2026-06: 侧栏宽度。store 是 commit-only (release 时一次性写),drag 中间用本地 state
  // 实时驱动 inline width style 避免 store 抖动 / localStorage 频繁写。
  const persistedLeftWidth = useAppStore((s) => s.leftSidebarWidth);
  const persistedRightWidth = useAppStore((s) => s.rightSidebarWidth);
  const setLeftSidebarWidth = useAppStore((s) => s.setLeftSidebarWidth);
  const setRightSidebarWidth = useAppStore((s) => s.setRightSidebarWidth);
  const [leftWidthDraft, setLeftWidthDraft] = useState<number | null>(null);
  const [partnerRightSidebarWidth, setPartnerRightSidebarWidth] = useState(
    PARTNER_DETAIL_DEFAULT_WIDTH,
  );
  const [rightWidthDraftBySurface, setRightWidthDraftBySurface] = useState<
    Record<'code' | 'partner', number | null>
  >({ code: null, partner: null });
  const rightWidthDraft = rightWidthDraftBySurface[currentSurface];
  const setRightWidthDraft = useCallback(
    (width: number | null): void => {
      setRightWidthDraftBySurface((current) =>
        current[currentSurface] === width ? current : { ...current, [currentSurface]: width },
      );
    },
    [currentSurface],
  );
  const storedRightWidth =
    currentSurface === 'partner' ? partnerRightSidebarWidth : persistedRightWidth;
  const [leftSidebarMode, setLeftSidebarMode] = useState<LeftSidebarMode>('navigation');
  const [rightSidebarWidthModeBySurface, setRightSidebarWidthModeBySurface] = useState<
    Record<'code' | 'partner', RightSidebarWidthMode>
  >({ code: 'custom', partner: 'default' });
  const rightSidebarWidthMode = rightSidebarWidthModeBySurface[currentSurface];
  const setRightSidebarWidthMode = useCallback(
    (mode: RightSidebarWidthMode): void => {
      setRightSidebarWidthModeBySurface((current) =>
        current[currentSurface] === mode ? current : { ...current, [currentSurface]: mode },
      );
    },
    [currentSurface],
  );
  const [rightSidebarWidthSettling, setRightSidebarWidthSettling] = useState(false);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [automationsOpen, setAutomationsOpen] = useState(false);
  const settingsNavigationMountedRef = useRef(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsPageInput>('preferences');
  const [licenseStatus, setLicenseStatus] = useState<LicenseStatusT | null>(null);
  const licenseRefreshRequestRef = useRef(0);
  const popoutBoundsRef = useRef<HTMLDivElement | null>(null);
  const rightSidebarWidthSettlingTimerRef = useRef<number | null>(null);
  const rightSidebarWidthPersistTimerRef = useRef<Record<'code' | 'partner', number | null>>({
    code: null,
    partner: null,
  });
  const [taskDockFocusRequest, setTaskDockFocusRequest] = useState<TaskDockFocusState>({
    section: null,
    nonce: 0,
  });
  const [artifactFocusRequest, setArtifactFocusRequest] = useState<ArtifactFocusRequest | null>(
    null,
  );
  const consumeArtifactFocusRequest = useCallback((request: ArtifactFocusRequest): void => {
    setArtifactFocusRequest((current) => (current === request ? null : current));
  }, []);
  useEffect(() => {
    setArtifactFocusRequest(null);
  }, [currentSessionIdForPlan, currentProjectPathForPartnerDetail, currentSurface]);
  const visibleArtifactFocusRequest =
    artifactFocusRequest?.sessionId === currentSessionIdForPlan &&
    artifactFocusRequest.projectRoot === currentProjectPathForPartnerDetail
      ? artifactFocusRequest
      : null;
  const [partnerDetailOpenRequest, setPartnerDetailOpenRequest] =
    useState<PartnerDetailOpenRequest | null>(null);
  const partnerDetailOpenRevisionRef = useRef(0);
  const livePartnerDetailContext: PartnerDetailWorkspaceContext = {
    projectRoot: currentProjectPathForPartnerDetail,
    sessionId: currentSessionIdForPlan,
  };
  const [retainedPartnerDetailContext, setRetainedPartnerDetailContext] =
    useState<PartnerDetailWorkspaceContext | null>(() =>
      currentSurface === 'partner' ? livePartnerDetailContext : null,
    );
  const mountedPartnerDetailContext =
    currentSurface === 'partner' ? livePartnerDetailContext : retainedPartnerDetailContext;
  const partnerDetailContextKey = mountedPartnerDetailContext
    ? partnerDetailWorkspaceContextKey(mountedPartnerDetailContext)
    : null;
  const scopedPartnerDetailOpenRequest = mountedPartnerDetailContext
    ? partnerDetailRequestForContext(partnerDetailOpenRequest, mountedPartnerDetailContext)
    : null;
  useEffect(() => {
    if (currentSurface !== 'partner') return;
    setRetainedPartnerDetailContext({
      projectRoot: currentProjectPathForPartnerDetail,
      sessionId: currentSessionIdForPlan,
    });
  }, [currentProjectPathForPartnerDetail, currentSessionIdForPlan, currentSurface]);
  const visiblePartnerDetailOpenRequest =
    currentSurface === 'partner' ? scopedPartnerDetailOpenRequest : null;
  const [viewportWidth, setViewportWidth] = useState(() => getViewportWidth());
  const leftWidth = clampSidebarWidthPx(leftWidthDraft ?? persistedLeftWidth);
  const partnerRightSidebarPreferredOpenRef = useRef(readPartnerRightSidebarOpen());
  const rightSidebarOpenBySurfaceRef = useRef<Record<'code' | 'partner', boolean>>({
    code: rightSidebarOpen,
    partner: partnerRightSidebarPreferredOpenRef.current,
  });
  const activeRightSidebarSurfaceRef = useRef<'code' | 'partner' | null>(null);
  const setRightSidebarOpenForCurrentSurface = useCallback(
    (open: boolean): void => {
      rightSidebarOpenBySurfaceRef.current[currentSurface] = open;
      if (currentSurface === 'partner') {
        partnerRightSidebarPreferredOpenRef.current = open;
        persistPartnerRightSidebarOpen(open);
      }
      setRightSidebarOpen(open);
    },
    [currentSurface, setRightSidebarOpen],
  );
  const closeDiagnostics = useCallback((): void => {
    setDiagnosticsOpen(false);
  }, []);

  const pulseRightSidebarWidthSettling = useCallback((): void => {
    setRightSidebarWidthSettling(true);
    if (rightSidebarWidthSettlingTimerRef.current !== null) {
      window.clearTimeout(rightSidebarWidthSettlingTimerRef.current);
    }
    rightSidebarWidthSettlingTimerRef.current = window.setTimeout(() => {
      rightSidebarWidthSettlingTimerRef.current = null;
      setRightSidebarWidthSettling(false);
    }, 240);
  }, []);

  const commitRightSidebarWidth = useCallback(
    (surface: 'code' | 'partner', px: number): void => {
      const pendingTimer = rightSidebarWidthPersistTimerRef.current[surface];
      if (pendingTimer !== null) {
        window.clearTimeout(pendingTimer);
        rightSidebarWidthPersistTimerRef.current[surface] = null;
      }
      if (surface === 'partner') {
        setPartnerRightSidebarWidth(px);
        return;
      }
      setRightSidebarWidth(px);
    },
    [setRightSidebarWidth],
  );

  const persistRightSidebarWidthAfterPaint = useCallback(
    (surface: 'code' | 'partner', px: number): void => {
      const pendingTimer = rightSidebarWidthPersistTimerRef.current[surface];
      if (pendingTimer !== null) {
        window.clearTimeout(pendingTimer);
      }
      rightSidebarWidthPersistTimerRef.current[surface] = window.setTimeout(() => {
        rightSidebarWidthPersistTimerRef.current[surface] = null;
        commitRightSidebarWidth(surface, px);
      }, 240);
    },
    [commitRightSidebarWidth],
  );

  useEffect(() => {
    const persistTimers = rightSidebarWidthPersistTimerRef.current;
    return () => {
      if (rightSidebarWidthSettlingTimerRef.current !== null) {
        window.clearTimeout(rightSidebarWidthSettlingTimerRef.current);
      }
      for (const pendingTimer of Object.values(persistTimers)) {
        if (pendingTimer !== null) window.clearTimeout(pendingTimer);
      }
    };
  }, []);

  const consumePartnerDetailRequest = useCallback((revision: number): void => {
    setPartnerDetailOpenRequest((current) => consumePartnerDetailOpenRequest(current, revision));
  }, []);

  useEffect(() => {
    const previousSurface = activeRightSidebarSurfaceRef.current;
    if (previousSurface === currentSurface) return;
    if (previousSurface !== null) {
      rightSidebarOpenBySurfaceRef.current[previousSurface] =
        useAppStore.getState().rightSidebarOpen;
    }
    activeRightSidebarSurfaceRef.current = currentSurface;
    setRightSidebarOpen(rightSidebarOpenBySurfaceRef.current[currentSurface]);
  }, [currentSurface, setRightSidebarOpen]);

  useEffect(() => {
    if (currentSurface !== 'code') setLeftSidebarMode('navigation');
  }, [currentSurface]);

  useEffect(() => {
    let raf = 0;
    const onResize = (): void => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setViewportWidth(getViewportWidth()));
    };
    window.addEventListener('resize', onResize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  const refreshLicenseStatus = useCallback((): void => {
    if (!window.kodaxSpace) return;
    const request = ++licenseRefreshRequestRef.current;
    void window.kodaxSpace.invoke('license.getStatus', {}).then((result) => {
      if (request !== licenseRefreshRequestRef.current) return;
      if (result.ok) {
        setLicenseStatus(result.data);
        // Mirror into the store so entitlement-gated surfaces (e.g. the Repointel
        // chip) react to boot + activation without their own IPC round-trip. Shell
        // is always mounted with the composer, and already refetches on mount +
        // 'kodax-space.license-changed', so this is the single license-fetch owner.
        useAppStore.getState().setLicenseStatus(result.data);
      }
    });
  }, []);

  useEffect(() => {
    refreshLicenseStatus();
    window.addEventListener('kodax-space.license-changed', refreshLicenseStatus);
    window.addEventListener(SPACE_VERSION_REFRESH_EVENT, refreshLicenseStatus);
    return () => {
      window.removeEventListener('kodax-space.license-changed', refreshLicenseStatus);
      window.removeEventListener(SPACE_VERSION_REFRESH_EVENT, refreshLicenseStatus);
    };
  }, [refreshLicenseStatus]);

  // P4a: Ctrl+\ toggles focus mode in Coder. Partner avoids this global shortcut
  // because it has a different header/side-panel structure.
  const [fullscreenRead, setFullscreenRead] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (currentSurface === 'partner' || settingsOpen) return;
      if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key === '\\') {
        e.preventDefault();
        setFullscreenRead((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [currentSurface, settingsOpen]);

  const preferredLeftSidebarVisible = leftSidebarOpen && !fullscreenRead;
  const preferredRightSidebarVisible = rightSidebarOpen && !fullscreenRead;
  const surfaceMinCenterWidth =
    currentSurface === 'partner' ? PARTNER_MIN_CENTER_PX : CODER_MIN_CENTER_PX;
  const preliminaryRightSidebarHalfWidth = rightSidebarOpenWidth(
    preferredLeftSidebarVisible,
    leftWidth,
    viewportWidth,
  );
  const preliminaryRightWidth =
    rightWidthDraft !== null
      ? clampSurfaceRightSidebarWidth(
          currentSurface,
          rightWidthDraft,
          preferredLeftSidebarVisible,
          leftWidth,
          viewportWidth,
        )
      : rightSidebarWidthMode === 'max'
        ? rightSidebarMaxWidth(preferredLeftSidebarVisible, leftWidth, viewportWidth)
        : rightSidebarWidthMode === 'half'
          ? preliminaryRightSidebarHalfWidth
          : rightSidebarWidthMode === 'default'
            ? surfaceRightSidebarDefaultWidth(
                currentSurface,
                preferredLeftSidebarVisible,
                leftWidth,
                viewportWidth,
              )
            : clampSurfaceRightSidebarWidth(
                currentSurface,
                storedRightWidth,
                preferredLeftSidebarVisible,
                leftWidth,
                viewportWidth,
              );
  const rightSidebarDefaultWidthFits =
    coderCenterWidthPx(
      preferredLeftSidebarVisible,
      leftWidth,
      true,
      surfaceRightSidebarDefaultWidth(
        currentSurface,
        preferredLeftSidebarVisible,
        leftWidth,
        viewportWidth,
      ),
      viewportWidth,
    ) >= surfaceMinCenterWidth;
  const partnerPreliminaryLayout =
    currentSurface === 'partner'
      ? resolvePartnerShellLayout({
          viewportWidth,
          preferredLeftSidebarVisible,
          leftWidth,
          rightSidebarVisible: preferredRightSidebarVisible,
          requestedRightWidth: preliminaryRightWidth,
          widthMode: rightSidebarWidthMode === 'max' ? 'custom' : rightSidebarWidthMode,
        })
      : null;
  const responsiveHideRightSidebar =
    currentSurface !== 'partner' &&
    preferredRightSidebarVisible &&
    rightSidebarWidthMode !== 'half' &&
    rightSidebarWidthMode !== 'max' &&
    coderCenterWidthPx(
      preferredLeftSidebarVisible,
      leftWidth,
      true,
      preliminaryRightWidth,
      viewportWidth,
    ) < surfaceMinCenterWidth;
  const rightSidebarVisibleBeforeLeft = preferredRightSidebarVisible && !responsiveHideRightSidebar;
  const responsiveHideLeftSidebar =
    currentSurface === 'partner'
      ? preferredLeftSidebarVisible && !partnerPreliminaryLayout?.leftSidebarVisible
      : preferredLeftSidebarVisible &&
        rightSidebarWidthMode !== 'max' &&
        coderCenterWidthPx(
          true,
          leftWidth,
          rightSidebarVisibleBeforeLeft,
          preliminaryRightWidth,
          viewportWidth,
        ) < surfaceMinCenterWidth;
  const leftSidebarVisible = preferredLeftSidebarVisible && !responsiveHideLeftSidebar;

  const openRightSidebarAtBalancedWidth = useCallback((): void => {
    const targetWidth = rightSidebarOpenWidth(leftSidebarVisible, leftWidth, viewportWidth);
    pulseRightSidebarWidthSettling();
    setRightWidthDraft(null);
    setRightSidebarWidthMode('half');
    persistRightSidebarWidthAfterPaint(currentSurface, targetWidth);
    setRightSidebarOpenForCurrentSurface(true);
  }, [
    currentSurface,
    leftSidebarVisible,
    leftWidth,
    persistRightSidebarWidthAfterPaint,
    pulseRightSidebarWidthSettling,
    setRightSidebarOpenForCurrentSurface,
    setRightSidebarWidthMode,
    setRightWidthDraft,
    viewportWidth,
  ]);

  const openRightSidebarAtDefaultWidth = useCallback((): void => {
    const targetWidth = surfaceRightSidebarDefaultWidth(
      currentSurface,
      leftSidebarVisible,
      leftWidth,
      viewportWidth,
    );
    pulseRightSidebarWidthSettling();
    setRightWidthDraft(null);
    setRightSidebarWidthMode('default');
    persistRightSidebarWidthAfterPaint(currentSurface, targetWidth);
    setRightSidebarOpenForCurrentSurface(true);
  }, [
    currentSurface,
    leftSidebarVisible,
    leftWidth,
    persistRightSidebarWidthAfterPaint,
    pulseRightSidebarWidthSettling,
    setRightSidebarOpenForCurrentSurface,
    setRightSidebarWidthMode,
    setRightWidthDraft,
    viewportWidth,
  ]);

  const openPartnerDetail = useCallback(
    (target: PartnerDetailOpenTarget): void => {
      setPartnerDetailOpenRequest({
        revision: ++partnerDetailOpenRevisionRef.current,
        context: {
          projectRoot: currentProjectPathForPartnerDetail,
          sessionId: currentSessionIdForPlan,
        },
        target,
      });
      if (rightSidebarDefaultWidthFits) openRightSidebarAtDefaultWidth();
      else openRightSidebarAtBalancedWidth();
    },
    [
      currentProjectPathForPartnerDetail,
      currentSessionIdForPlan,
      openRightSidebarAtBalancedWidth,
      openRightSidebarAtDefaultWidth,
      rightSidebarDefaultWidthFits,
    ],
  );

  usePartnerLinkDetails(openPartnerDetail);

  useEffect(() => {
    const onConnectorDetails = (event: Event): void => {
      const detail = (event as CustomEvent<PartnerConnectorDetailRequest>).detail;
      if (
        !detail ||
        currentSurface !== 'partner' ||
        detail.context.surface !== currentSurface ||
        detail.context.projectRoot !== currentProjectPathForPartnerDetail ||
        detail.context.sessionId !== currentSessionIdForPlan
      )
        return;
      closeExtensionView();
      openPartnerDetail({
        kind: 'connector',
        extensionId: detail.extensionId,
        connector: detail.connector,
        connectionId: detail.connectionId,
      });
    };
    window.addEventListener(PARTNER_CONNECTOR_DETAIL_EVENT, onConnectorDetails);
    return () => window.removeEventListener(PARTNER_CONNECTOR_DETAIL_EVENT, onConnectorDetails);
  }, [
    currentSurface,
    currentProjectPathForPartnerDetail,
    currentSessionIdForPlan,
    closeExtensionView,
    openPartnerDetail,
  ]);

  useEffect(() => {
    const matches = (context: ExtensionViewContext): boolean =>
      context.surface === 'partner' &&
      currentSurface === 'partner' &&
      context.projectRoot === currentProjectPathForPartnerDetail &&
      context.sessionId === currentSessionIdForPlan;
    const openDialog = (event: Event): void => {
      const request = (event as CustomEvent<PartnerConnectorDetailRequest>).detail;
      if (!request || !matches(request.context)) return;
      const extension = extensionCatalog.extensions.find(
        (item) => item.id === request.extensionId && item.enabled,
      );
      if (extension)
        setConnectorDialog({
          selection: createExtensionViewSelection(extension, request.context),
          request,
        });
    };
    const manage = (event: Event): void => {
      const request = (
        event as CustomEvent<{ context: ExtensionViewContext; extensionId?: string }>
      ).detail;
      if (!request || !matches(request.context)) return;
      const enabled = extensionCatalog.extensions.filter(
        (item) => item.enabled && item.connectorCount > 0,
      );
      const extension = enabled.find((item) => item.id === request.extensionId) ?? enabled[0];
      if (!extension) {
        setSettingsInitialTab('extensions');
        setSettingsOpen(true);
        return;
      }
      setExtensionTab('connectors');
      setExtensionNavigationRevision((value) => value + 1);
      setExtensionSelection(createExtensionViewSelection(extension, request.context));
    };
    const manageExperts = (event: Event): void => {
      const request = (event as CustomEvent<{ context: ExtensionViewContext }>).detail;
      if (!request || !matches(request.context)) return;
      const extension = extensionCatalog.extensions.find(
        (item) => item.enabled && item.expertCount > 0,
      );
      if (!extension) {
        setSettingsInitialTab('extensions');
        setSettingsOpen(true);
        return;
      }
      setExtensionTab('experts');
      setExtensionNavigationRevision((value) => value + 1);
      setExtensionSelection(createExtensionViewSelection(extension, request.context));
    };
    const close = (): void => setConnectorDialog(null);
    window.addEventListener(PARTNER_CONNECTOR_DIALOG_EVENT, openDialog);
    window.addEventListener(PARTNER_CONNECTOR_MANAGE_EVENT, manage);
    window.addEventListener(PARTNER_EXPERT_MANAGE_EVENT, manageExperts);
    window.addEventListener(NEW_CONVERSATION_EVENT, close);
    return () => {
      window.removeEventListener(PARTNER_CONNECTOR_DIALOG_EVENT, openDialog);
      window.removeEventListener(PARTNER_CONNECTOR_MANAGE_EVENT, manage);
      window.removeEventListener(PARTNER_EXPERT_MANAGE_EVENT, manageExperts);
      window.removeEventListener(NEW_CONVERSATION_EVENT, close);
    };
  }, [
    currentSurface,
    currentProjectPathForPartnerDetail,
    currentSessionIdForPlan,
    extensionCatalog.extensions,
  ]);

  useEffect(() => {
    const onExpertDetails = (event: Event): void => {
      const detail = (event as CustomEvent<PartnerExpertDetailRequest>).detail;
      if (
        !detail ||
        currentSurface !== 'partner' ||
        detail.context.surface !== currentSurface ||
        detail.context.projectRoot !== currentProjectPathForPartnerDetail ||
        detail.context.sessionId !== currentSessionIdForPlan
      )
        return;
      closeExtensionView();
      openPartnerDetail({ kind: 'expert', expert: detail.expert });
    };
    window.addEventListener(PARTNER_EXPERT_DETAIL_EVENT, onExpertDetails);
    return () => window.removeEventListener(PARTNER_EXPERT_DETAIL_EVENT, onExpertDetails);
  }, [
    closeExtensionView,
    currentProjectPathForPartnerDetail,
    currentSessionIdForPlan,
    currentSurface,
    openPartnerDetail,
  ]);

  const openRightSidebarAtMaxWidth = useCallback((): void => {
    if (currentSurface === 'partner') {
      openRightSidebarAtDefaultWidth();
      return;
    }
    pulseRightSidebarWidthSettling();
    setRightWidthDraft(null);
    setRightSidebarWidthMode('max');
    setRightSidebarOpenForCurrentSurface(true);
  }, [
    currentSurface,
    openRightSidebarAtDefaultWidth,
    pulseRightSidebarWidthSettling,
    setRightSidebarOpenForCurrentSurface,
    setRightSidebarWidthMode,
    setRightWidthDraft,
  ]);

  const setTaskDockWidthPreset = useCallback(
    (mode: TaskDockWidthPreset): void => {
      if (mode === 'default') openRightSidebarAtDefaultWidth();
      else if (mode === 'half') openRightSidebarAtBalancedWidth();
      else openRightSidebarAtMaxWidth();
    },
    [openRightSidebarAtBalancedWidth, openRightSidebarAtDefaultWidth, openRightSidebarAtMaxWidth],
  );

  const openSettingsAt = useCallback(
    (tab: SettingsPageInput): void => {
      if (!settingsOpen) settingsNavigationMountedRef.current = leftSidebarVisible;
      setAutomationsOpen(false);
      setSettingsInitialTab(tab);
      setSettingsOpen(true);
    },
    [leftSidebarVisible, settingsOpen],
  );
  const openPreferencesSettings = useCallback((): void => {
    openSettingsAt('preferences');
  }, [openSettingsAt]);
  const openSandboxSettings = useCallback((): void => {
    openSettingsAt('sandbox');
  }, [openSettingsAt]);
  const closeSettings = useCallback((): void => setSettingsOpen(false), []);
  const closeAutomations = useCallback((): void => setAutomationsOpen(false), []);
  const openAutomationsWorkspace = useCallback((): void => {
    closeSettings();
    closeExtensionView();
    setAutomationsOpen(true);
  }, [closeExtensionView, closeSettings]);
  const handleOpenAutomationSession = useCallback(
    (sessionId: string, targetSurface: AutomationSurfaceT, projectRoot: string): void => {
      setAutomationsOpen(false);
      closeSettings();
      closeExtensionView();
      if (targetSurface !== currentSurface) {
        setSpaceSurface(targetSurface);
      }
      const app = useAppStore.getState();
      if (projectRoot && projectRoot !== app.currentProjectPath) {
        app.setCurrentProject(projectRoot);
      }
      app.setCurrentSession(sessionId);
    },
    [closeExtensionView, closeSettings, currentSurface],
  );
  const navigateWorkspace = useCallback((): void => {
    closeSettings();
    closeAutomations();
    closeExtensionView();
  }, [closeAutomations, closeExtensionView, closeSettings]);

  useEffect(() => {
    closeSettings();
  }, [currentSessionIdForPlan, currentSurface, closeSettings]);

  useEffect(() => {
    const openProviders = (): void => openSettingsAt('providers');
    const openArchived = (): void => openSettingsAt('archived');
    window.addEventListener('kodax-space.open-provider-settings', openProviders);
    window.addEventListener(OPEN_ARCHIVED_SETTINGS_EVENT, openArchived);
    window.addEventListener(CLOSE_WORKSPACE_OVERLAYS_EVENT, navigateWorkspace);
    window.addEventListener(NEW_CONVERSATION_EVENT, closeSettings);
    window.addEventListener(NEW_CONVERSATION_EVENT, closeAutomations);
    return () => {
      window.removeEventListener('kodax-space.open-provider-settings', openProviders);
      window.removeEventListener(OPEN_ARCHIVED_SETTINGS_EVENT, openArchived);
      window.removeEventListener(CLOSE_WORKSPACE_OVERLAYS_EVENT, navigateWorkspace);
      window.removeEventListener(NEW_CONVERSATION_EVENT, closeSettings);
      window.removeEventListener(NEW_CONVERSATION_EVENT, closeAutomations);
    };
  }, [closeAutomations, closeSettings, navigateWorkspace, openSettingsAt]);

  const showLeftSidebar = useCallback((): void => {
    if (fullscreenRead) setFullscreenRead(false);

    if (currentSurface === 'code' && rightSidebarOpen && rightSidebarWidthMode !== 'max') {
      const halfWithLeft = rightSidebarOpenWidth(true, leftWidth, viewportWidth);
      const currentWidthWithLeft =
        rightSidebarWidthMode === 'half'
          ? halfWithLeft
          : rightSidebarWidthMode === 'default'
            ? surfaceRightSidebarDefaultWidth(currentSurface, true, leftWidth, viewportWidth)
            : Math.min(clampSidebarWidthPx(persistedRightWidth), halfWithLeft);
      const currentCenterWithLeft = coderCenterWidthPx(
        true,
        leftWidth,
        true,
        currentWidthWithLeft,
        viewportWidth,
      );

      if (currentCenterWithLeft < CODER_MIN_CENTER_PX) {
        const defaultWithLeft = surfaceRightSidebarDefaultWidth(
          currentSurface,
          true,
          leftWidth,
          viewportWidth,
        );
        const defaultCenterWithLeft = coderCenterWidthPx(
          true,
          leftWidth,
          true,
          defaultWithLeft,
          viewportWidth,
        );
        if (defaultCenterWithLeft >= CODER_MIN_CENTER_PX) {
          openRightSidebarAtDefaultWidth();
        } else {
          setRightSidebarOpenForCurrentSurface(false);
        }
      }
    }

    setLeftSidebarOpen(true);
  }, [
    currentSurface,
    fullscreenRead,
    leftWidth,
    openRightSidebarAtDefaultWidth,
    persistedRightWidth,
    rightSidebarOpen,
    rightSidebarWidthMode,
    setLeftSidebarOpen,
    setRightSidebarOpenForCurrentSurface,
    viewportWidth,
  ]);

  const toggleLeftSidebar = useCallback((): void => {
    if (leftSidebarVisible && !fullscreenRead) {
      setLeftSidebarOpen(false);
      return;
    }
    showLeftSidebar();
  }, [fullscreenRead, leftSidebarVisible, setLeftSidebarOpen, showLeftSidebar]);

  useEffect(() => {
    const onTaskDockFocus = (event: Event): void => {
      setArtifactFocusRequest(null);
      const section = (event as CustomEvent<TaskDockFocusRequest>).detail?.section;
      if (isTaskDockSectionId(section)) {
        setTaskDockFocusRequest((current) => ({ section, nonce: current.nonce + 1 }));
      }
      if (fullscreenRead) setFullscreenRead(false);
      if (!rightSidebarOpen) openRightSidebarAtDefaultWidth();
      else setRightSidebarOpenForCurrentSurface(true);
    };
    window.addEventListener(TASK_DOCK_FOCUS_EVENT, onTaskDockFocus);
    return () => window.removeEventListener(TASK_DOCK_FOCUS_EVENT, onTaskDockFocus);
  }, [
    fullscreenRead,
    openRightSidebarAtDefaultWidth,
    rightSidebarOpen,
    setRightSidebarOpenForCurrentSurface,
  ]);

  // 右侧栏跟 KodaX 计划列表（live projection todos）联动：plan 出现 → 自动打开；
  // plan 清空 → 自动折叠。只在 hasPlan 状态切换的瞬间动一次，中间段用户的手动 toggle 不会被打扰。
  // 首次挂载只记录状态、不覆盖 localStorage 持久化值——避免用户上次手动设置被开屏一瞬间冲掉。
  const currentHistoryPaging = useSessionHistoryPaging(currentSessionIdForPlan);
  const currentHistoryWarning =
    currentHistoryPaging.conversationStatus === 'partial' ||
    currentHistoryPaging.conversationStatus === 'ambiguous'
      ? currentHistoryPaging.conversationStatus
      : undefined;
  const planLength = useAppStore((s) => {
    const sid = s.currentSessionId;
    return sid ? (s.liveProjectionBySession[sid]?.todos.length ?? 0) : 0;
  });
  const smartPopoutEnabled = useAppStore((s) => s.smartPopoutEnabled);
  const lastAutoPlanRef = useRef<{ sessionId: string | null; hasPlan: boolean } | null>(null);
  useEffect(() => {
    const hasPlan = planLength > 0;
    if (currentSurface !== 'code') {
      lastAutoPlanRef.current = { sessionId: currentSessionIdForPlan, hasPlan };
      return;
    }
    const previous = lastAutoPlanRef.current;
    if (previous === null) {
      // 初次：记录但不触发 — 尊重 localStorage 已持久的偏好
      lastAutoPlanRef.current = { sessionId: currentSessionIdForPlan, hasPlan };
      return;
    }
    const sessionChanged = previous.sessionId !== currentSessionIdForPlan;
    const planPresenceChanged = previous.hasPlan !== hasPlan;
    if (!sessionChanged && !planPresenceChanged) return;
    if (!planPresenceChanged || !smartPopoutEnabled) {
      lastAutoPlanRef.current = { sessionId: currentSessionIdForPlan, hasPlan };
      return;
    }
    if (hasPlan) {
      if (!rightSidebarOpen) openRightSidebarAtDefaultWidth();
      else setRightSidebarOpenForCurrentSurface(true);
    } else {
      setRightSidebarOpenForCurrentSurface(false);
    }
    lastAutoPlanRef.current = { sessionId: currentSessionIdForPlan, hasPlan };
  }, [
    planLength,
    currentSessionIdForPlan,
    openRightSidebarAtDefaultWidth,
    rightSidebarOpen,
    smartPopoutEnabled,
    currentSurface,
    setRightSidebarOpenForCurrentSurface,
  ]);

  // Retain the target until RightSidebar mounts; a synchronous event cannot reach a closed panel.
  useEffect(() => {
    const openCoderDetail = (): void => {
      openRightSidebarAtBalancedWidth();
    };
    const onFocusArtifact = (event: Event): void => {
      if (currentSurface === 'partner') {
        const detail = (event as CustomEvent<FocusArtifactEventDetail>).detail;
        const artifactId = detail?.id ?? detail?.snapshot?.id;
        if (!artifactId) return;
        openPartnerDetail({
          kind: 'artifact',
          artifactId,
          title: detail?.snapshot?.title,
          snapshot: detail?.snapshot,
        });
        return;
      }
      setArtifactFocusRequest({
        sessionId: currentSessionIdForPlan,
        projectRoot: currentProjectPathForPartnerDetail,
        detail: (event as CustomEvent<FocusArtifactEventDetail>).detail ?? {},
      });
      openCoderDetail();
    };
    const onOpenFileViewer = (event: Event): void => {
      if (currentSurface === 'partner') {
        const detail = (event as CustomEvent<OpenFileViewerEventDetail>).detail;
        if (detail?.snapshot) {
          openPartnerDetail({ kind: 'file', snapshot: detail.snapshot });
        }
        return;
      }
      setArtifactFocusRequest(null);
      openCoderDetail();
    };
    window.addEventListener('kodax-space.focus-artifact', onFocusArtifact);
    window.addEventListener('kodax-space.open-file-viewer', onOpenFileViewer);
    return () => {
      window.removeEventListener('kodax-space.focus-artifact', onFocusArtifact);
      window.removeEventListener('kodax-space.open-file-viewer', onOpenFileViewer);
    };
  }, [
    currentSessionIdForPlan,
    currentProjectPathForPartnerDetail,
    currentSurface,
    openPartnerDetail,
    openRightSidebarAtBalancedWidth,
  ]);

  useEffect(() => {
    const onOpenFilesWorkspace = (): void => {
      showLeftSidebar();
      setLeftSidebarMode('files');
    };
    window.addEventListener('kodax-space.open-files-workspace', onOpenFilesWorkspace);
    return () =>
      window.removeEventListener('kodax-space.open-files-workspace', onOpenFilesWorkspace);
  }, [showLeftSidebar]);

  // 历史 session 切换时按需读 Runtime Host 的 Product view 历史页（session.history）。
  // 分页缓存是唯一的“已恢复”权威；淘汰时同步淘汰该 Session 的 Product view。
  useEffect(() => {
    const sid = currentSessionIdForPlan;
    if (!sid || !window.kodaxSpace) return;
    activateSessionHistoryPaging(sid);
    if (hasReadySessionHistory(sid)) {
      // A cross-process mutation has no renderer event. Keep the ready projection painted, but
      // revalidate newest canonical history on every selection under this activation generation.
      void revalidateNewestSessionHistory(sid, currentSurface).catch(() => {});
      return () => deactivateSessionHistoryPaging(sid);
    }
    let cancelled = false;
    let settleFrame = 0;
    let releaseFrame = 0;
    const root = document.documentElement;
    root.classList.add(HISTORY_RESTORE_VISUAL_CLASS);
    const releaseVisualPressure = (): void => {
      if (settleFrame !== 0) window.cancelAnimationFrame(settleFrame);
      if (releaseFrame !== 0) window.cancelAnimationFrame(releaseFrame);
      settleFrame = 0;
      releaseFrame = 0;
      root.classList.remove(HISTORY_RESTORE_VISUAL_CLASS);
    };
    const releaseAfterCommittedPaint = (): void => {
      settleFrame = window.requestAnimationFrame(() => {
        settleFrame = 0;
        releaseFrame = window.requestAnimationFrame(() => {
          releaseFrame = 0;
          root.classList.remove(HISTORY_RESTORE_VISUAL_CLASS);
        });
      });
    };
    void restoreNewestSessionHistory(sid, currentSurface)
      .catch(() => {})
      .finally(() => {
        if (!cancelled) releaseAfterCommittedPaint();
      });
    return () => {
      cancelled = true;
      deactivateSessionHistoryPaging(sid);
      releaseVisualPressure();
    };
  }, [currentSessionIdForPlan, currentSurface]);

  // 给 body 加 platform class，让 styles.css 里 .platform-darwin 的 traffic-lights
  // 让位规则生效。navigator.userAgent 在 Electron renderer 中 reliable。
  useEffect(() => {
    const cls = getRendererPlatformClass();
    document.body.classList.add(cls);
    return () => document.body.classList.remove(cls);
  }, []);
  // popout：null 表示无 popout，按右上按钮切换。
  // v0.1.9 fix: 同步到 store activePopoutKind,让 RightSidebar Section 的 ⤢ 按钮能判断
  // 当前是否已激活 → 实现 "再点关闭" toggle 行为 (用户反馈 ⤢ 应当 toggle 不是 one-way)。
  const [activePopout, setActivePopoutRaw] = useState<PopoutKind | null>(null);
  const isCustomCoderHome =
    coderHomeVisible && activePopout === null && coderHomeComposition.mode !== 'default';
  const setActivePopoutKindInStore = useAppStore((s) => s.setActivePopoutKind);
  const activePopoutKindFromStore = useAppStore((s) => s.activePopoutKind);
  const openFilesInLeftSidebar = useCallback((): void => {
    closeSettings();
    showLeftSidebar();
    setLeftSidebarMode('files');
    setActivePopoutRaw(null);
  }, [closeSettings, showLeftSidebar]);
  useEffect(() => {
    setActivePopoutKindInStore(activePopout);
  }, [activePopout, setActivePopoutKindInStore]);
  // 双向同步: 其它组件 (RightSidebar Section ⤢) setActivePopoutKind(null) → 关 popout。
  // 守门: 仅当 store 跟本地 state 不一致时切,避免上面那个 effect 写 store 后立刻被读回触发再 set。
  useEffect(() => {
    if (activePopoutKindFromStore === activePopout) return;
    if (activePopoutKindFromStore === null) {
      setActivePopoutRaw(null);
      return;
    }
    if (activePopoutKindFromStore === 'files') {
      openFilesInLeftSidebar();
      setActivePopoutKindInStore(null);
      return;
    }
    if (isPopoutKind(activePopoutKindFromStore)) {
      setActivePopoutRaw(activePopoutKindFromStore);
      return;
    }
    console.warn('[kodax-space] ignored invalid active popout kind', activePopoutKindFromStore);
    setActivePopoutKindInStore(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePopoutKindFromStore, openFilesInLeftSidebar, setActivePopoutKindInStore]);

  // KX-I-02: 用户手动切 popout (CommandToolbar / RightSidebar ⤢ / slash command) 时,
  // **顺手**把该 (session, kind) 标 promoted —— 让 director 不会下一秒再"自动"打开同一个
  // 把用户刚关掉的 popout (尤其当用户 close 了 director 自动开的那个时,promoted 已经在
  // 了;但用户在 director 之前手动开 plan 时,我们也需要 mark 防止再自动 emit。)
  const currentSessionIdForPopout = useAppStore((s) => s.currentSessionId);
  const markPopoutPromoted = useAppStore((s) => s.markPopoutPromoted);
  const setActivePopout = useCallback(
    (next: PopoutKind | null) => {
      if (next === 'files') {
        openFilesInLeftSidebar();
        return;
      }
      if (currentSessionIdForPopout !== null && next !== null) {
        markPopoutPromoted(currentSessionIdForPopout, next);
      }
      setActivePopoutRaw(next);
    },
    [currentSessionIdForPopout, markPopoutPromoted, openFilesInLeftSidebar],
  );

  useEffect(() => {
    const onShellPopout = (event: Event): void => {
      const detail = (event as CustomEvent<Partial<ShellPopoutRequest>>).detail;
      if (!detail || !('kind' in detail)) return;
      const kind = detail.kind ?? null;
      if (kind !== null && !isPopoutKind(kind)) return;
      if (kind !== null && currentSurface !== 'code') return;
      setActivePopout(kind);
    };
    window.addEventListener(SHELL_POPOUT_EVENT, onShellPopout);
    return () => window.removeEventListener(SHELL_POPOUT_EVENT, onShellPopout);
  }, [currentSurface, setActivePopout]);

  useEffect(() => {
    const onOpenWikiPanel = (): void => {
      closeSettings();
      if (currentSurface === 'partner') {
        closeExtensionView();
        openPartnerDetail({ kind: 'wiki' });
      } else {
        setActivePopout('wiki');
      }
    };
    window.addEventListener(OPEN_WIKI_PANEL_EVENT, onOpenWikiPanel);
    return () => window.removeEventListener(OPEN_WIKI_PANEL_EVENT, onOpenWikiPanel);
  }, [closeSettings, closeExtensionView, currentSurface, openPartnerDetail, setActivePopout]);

  // KX-I-02: director — 监听 events,首次出现 plan/diff/tasks 信号时 auto setActivePopout
  // (前提:activePopout === null 且该 kind 在本 session 未 promoted 过)。
  useSmartPopoutDirector({ activePopout });

  // BottomBar 发出的"打开 popout"请求消费 — /memory → 'agents' 等。
  // 拿到 non-null 后立即 setActivePopout + 清回 null,避免被反复消费。
  //
  // **load-bearing**: 同步把 store 的 requestedPopout 重置成 null 会触发本 useEffect 再跑一次,
  // 但 if(requestedPopout === null) return 守门 + zustand "set same value 不通知 subscriber"
  // 双重短路,不会进 setActivePopout 的反复循环。如果未来 zustand 升级 / 添加 immer 等中间件
  // 改变 set 比较语义,这条 guard 必须保留。
  const requestedPopout = useAppStore((s) => s.requestedPopout);
  const setRequestedPopout = useAppStore((s) => s.requestPopout);
  useEffect(() => {
    if (requestedPopout === null) return;
    // F046 review HIGH-3: Partner 面不挂 PopoutOverlay。若在 Partner 触发 requestPopout
    // （如某条 slash command），这里仍会 setActivePopout 但无 overlay 渲染 → 请求被静默吞掉、
    // 切回 Coder 也不会重放。Partner 下直接丢弃请求（清 null），不污染 activePopout。
    if (currentSurface !== 'code') {
      setRequestedPopout(null);
      return;
    }
    if (isPopoutKind(requestedPopout)) {
      setActivePopout(requestedPopout);
    }
    setRequestedPopout(null); // 消费完清回 null,允许下次 slash command 再次触发
  }, [requestedPopout, setRequestedPopout, setActivePopout, currentSurface]);
  const rightSidebarHalfWidth = rightSidebarOpenWidth(leftSidebarVisible, leftWidth, viewportWidth);
  const rightSidebarCustomMaxWidth = surfaceRightSidebarCustomMaxWidth(
    currentSurface,
    leftSidebarVisible,
    leftWidth,
    viewportWidth,
  );
  const rightSidebarMaxAvailableWidth = rightSidebarMaxWidth(
    leftSidebarVisible,
    leftWidth,
    viewportWidth,
  );
  const clampRightSidebarNonMaxWidth = useCallback(
    (px: number): number =>
      Math.round(
        Math.min(
          rightSidebarCustomMaxWidth,
          Math.max(
            RIGHT_SIDEBAR_MIN_WIDTH,
            Number.isFinite(px) ? px : RIGHT_SIDEBAR_DEFAULT_MIN_WIDTH,
          ),
        ),
      ),
    [rightSidebarCustomMaxWidth],
  );
  const clampRightSidebarWidth = useCallback(
    (px: number): number => {
      const finite = Number.isFinite(px) ? px : RIGHT_SIDEBAR_DEFAULT_MIN_WIDTH;
      const max =
        rightSidebarWidthMode === 'max'
          ? rightSidebarMaxAvailableWidth
          : rightSidebarCustomMaxWidth;
      return Math.round(Math.min(max, Math.max(RIGHT_SIDEBAR_MIN_WIDTH, finite)));
    },
    [rightSidebarCustomMaxWidth, rightSidebarMaxAvailableWidth, rightSidebarWidthMode],
  );
  const requestedRightWidth =
    rightWidthDraft !== null
      ? clampRightSidebarWidth(rightWidthDraft)
      : rightSidebarWidthMode === 'max'
        ? rightSidebarMaxAvailableWidth
        : rightSidebarWidthMode === 'half'
          ? rightSidebarHalfWidth
          : rightSidebarWidthMode === 'default'
            ? surfaceRightSidebarDefaultWidth(
                currentSurface,
                leftSidebarVisible,
                leftWidth,
                viewportWidth,
              )
            : clampRightSidebarNonMaxWidth(storedRightWidth);
  const partnerLayout =
    currentSurface === 'partner' && rightSidebarVisibleBeforeLeft
      ? resolvePartnerShellLayout({
          viewportWidth,
          preferredLeftSidebarVisible: leftSidebarVisible,
          leftWidth,
          rightSidebarVisible: true,
          requestedRightWidth,
          widthMode: rightSidebarWidthMode === 'max' ? 'custom' : rightSidebarWidthMode,
        })
      : null;
  const rightWidth = partnerLayout?.rightSidebarWidth ?? requestedRightWidth;
  const rightSidebarVisible =
    currentSurface === 'partner'
      ? rightSidebarVisibleBeforeLeft
      : rightSidebarVisibleBeforeLeft &&
        (rightSidebarWidthMode === 'half' ||
          rightSidebarWidthMode === 'max' ||
          coderCenterWidthPx(leftSidebarVisible, leftWidth, true, rightWidth, viewportWidth) >=
            surfaceMinCenterWidth);
  const toggleRightSidebar = useCallback((): void => {
    if (fullscreenRead) setFullscreenRead(false);
    const action = resolveRightSidebarToggleAction(
      rightSidebarVisible,
      rightSidebarOpen,
      rightSidebarDefaultWidthFits,
    );
    if (action === 'close') setRightSidebarOpenForCurrentSurface(false);
    else if (action === 'open-balanced') openRightSidebarAtBalancedWidth();
    else openRightSidebarAtDefaultWidth();
  }, [
    fullscreenRead,
    openRightSidebarAtBalancedWidth,
    openRightSidebarAtDefaultWidth,
    rightSidebarDefaultWidthFits,
    rightSidebarOpen,
    rightSidebarVisible,
    setRightSidebarOpenForCurrentSurface,
  ]);
  const rightSidebarWorkspaceMode =
    currentSurface === 'code' && rightSidebarVisible && rightSidebarWidthMode === 'max';

  const permissionModalOpen =
    interactionsForSession(permissionQueue, currentSessionIdForPlan).length > 0;
  const { noSessionDialogOpen } = useSkillStatus();
  const {
    eligible: extensionMenuEligible,
    contextSnapshot: extensionMenuContextSnapshot,
    dispatchTitlebarCommand: handleSelectExtensionMenuCommand,
  } = useExtensionMenuBridge({
    catalog: extensionCatalogStore,
    getSurfacePrefs: (targetSurface) => homePrefsStore.getSnapshot().prefs[targetSurface],
    surface: currentSurface,
    sessionId: currentSessionIdForPlan,
    projectRoot: currentProjectPathForPartnerDetail,
    eligibility: {
      settingsOpen,
      automationsOpen,
      visibleExtensionOpen: visibleExtension !== null,
      connectorDialogOpen: connectorDialog !== null,
      wikiPopoutOpen: currentSurface === 'code' && activePopout === 'wiki',
      rightSidebarWorkspaceMode,
      commandPaletteOpen,
      helpOverlayOpen,
      permissionModalOpen,
      confirmDialogOpen,
      proposalDialogOpen,
      automationProposalDialogOpen,
      noSessionSkillDialogOpen: noSessionDialogOpen,
    },
  });

  // FEATURE_032 v2：内联提问卡与停靠条都在 center-pane 内，右侧栏 max 模式（display:none）
  // 下不可见（旧 modal 挂 Shell 根不受影响）。「查看」召回时退出 max 模式，让问题卡回到可视区。
  useEffect(() => {
    if (!rightSidebarWorkspaceMode) return;
    const onFocusAskUser = (): void => {
      setRightSidebarWidthMode('default');
    };
    window.addEventListener(FOCUS_ASK_USER_EVENT, onFocusAskUser);
    return () => window.removeEventListener(FOCUS_ASK_USER_EVENT, onFocusAskUser);
  }, [rightSidebarWorkspaceMode, setRightSidebarWidthMode]);
  const platformClass = getRendererPlatformClass();

  return (
    <div
      ref={shellRootRef}
      data-space-shell-ready
      data-workspace-mode={settingsOpen ? 'settings' : 'conversation'}
      style={{ '--settings-navigation-width': `${leftWidth}px` } as CSSProperties}
      className={`space-shell h-screen flex flex-col bg-surface text-fg-primary overflow-hidden relative isolate ${platformClass} ${
        rightSidebarWidthSettling ? 'right-sidebar-width-settling' : ''
      }`}
    >
      {/* F060: 背景极光层（玻璃 chrome 通过 backdrop-filter 透出它）。minimal 档不渲染。
          铺在最底层 z-0；下面的 titlebar / body 用 relative z-10 浮在其上。 */}
      <GlassAurora />

      {/* 顶部自定义 titlebar — 自身做窗口拖动 + 留出 Windows overlay 控件 (close/min/max) 空间。
          Mac 上 traffic lights 占 ~78px (hiddenInset)；Windows 上 OS 把 close/min/max 画在右侧 ~138px (titleBarOverlay)。 */}
      <div className="app-titlebar glass ix-zone h-9 flex items-center px-3 flex-shrink-0 select-none relative z-20">
        <AppTopMenu
          leftSidebarOpen={leftSidebarVisible}
          rightSidebarOpen={rightSidebarVisible}
          rightSidebarAvailable
          showHistoryNavigation={currentSurface === 'code'}
          focusMode={fullscreenRead}
          diagnosticsOpen={diagnosticsOpen}
          extensionMenuEligible={extensionMenuEligible}
          extensionMenuContextSnapshot={extensionMenuContextSnapshot}
          onSelectExtensionMenuCommand={handleSelectExtensionMenuCommand}
          onToggleLeftSidebar={toggleLeftSidebar}
          onToggleRightSidebar={() => {
            closeSettings();
            toggleRightSidebar();
          }}
          onToggleFocusMode={() => {
            closeSettings();
            setFullscreenRead((v) => !v);
          }}
          onToggleDiagnostics={() => setDiagnosticsOpen((v) => !v)}
          onOpenSettings={() => openSettingsAt('preferences')}
        />
        <div className="flex-1" />
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setDiagnosticsOpen((v) => !v)}
            className="app-no-drag inline-flex h-7 items-center gap-1.5 rounded-md border border-border-default bg-surface-2 px-2 text-[11px] font-mono text-fg-muted hover:bg-hover-bg hover:text-fg-primary"
            title={t('shell.runtimeDiagnostics')}
            aria-label={t('shell.runtimeDiagnostics')}
          >
            <Info className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
            <span>v{version?.spaceVersion ?? '?.?.?'}</span>
            {licenseStatus && (
              <span
                className={`rounded border px-1.5 py-0.5 font-sans text-[10px] ${licenseBadgeClass(
                  licenseStatus.status,
                )}`}
              >
                {licenseBadgeText(licenseStatus, t)}
              </span>
            )}
          </button>
          <HandoffInbox />
          <TitlebarIconButton
            label={mascotButtonLabel}
            active={mascotMode !== 'off'}
            onClick={cycleMascotMode}
          >
            <PawPrint className="h-4 w-4" strokeWidth={1.75} aria-hidden />
          </TitlebarIconButton>
          <VisualQualityToggle />
          <ThemeToggle />
        </div>
        <WindowControls platformClass={platformClass} />
        {diagnosticsOpen && (
          <RuntimeDiagnostics
            version={version}
            licenseText={
              licenseStatus ? licenseDiagnosticsText(licenseStatus, t) : t('shell.loading')
            }
            onClose={closeDiagnostics}
          />
        )}
      </div>

      {/* F060: 面板区。Liquid Glass —— 立体感来自光影材质（光向描边 + 光标 specular + 分层柔影），
          不靠运动；模态/命令面板放在面板区之外保持 position:fixed 正常。 */}
      <div className="workspace-layout relative z-10 flex flex-1 min-h-0">
        {(leftSidebarMode === 'files' ||
          (settingsOpen ? settingsNavigationMountedRef.current : leftSidebarVisible)) && (
          <div
            className="workspace-project-navigation contents"
            style={settingsOpen || !leftSidebarVisible ? { display: 'none' } : undefined}
            inert={settingsOpen || !leftSidebarVisible || undefined}
            aria-hidden={settingsOpen || !leftSidebarVisible || undefined}
          >
            {leftSidebarMode === 'files' ? (
              <FilesPanel
                active={!settingsOpen && leftSidebarVisible}
                width={leftWidth}
                asSidebar
                onBack={() => setLeftSidebarMode('navigation')}
                onOpenSettings={openPreferencesSettings}
              />
            ) : (
              <LeftSidebar
                width={leftWidth}
                filesActive={false}
                onOpenFiles={openFilesInLeftSidebar}
                wikiActive={currentSurface === 'code' && activePopout === 'wiki' && !automationsOpen}
                onOpenWiki={() => {
                  closeSettings();
                  closeAutomations();
                  if (currentSurface === 'partner') {
                    closeExtensionView();
                    openPartnerDetail({ kind: 'wiki' });
                  } else {
                    setActivePopout(activePopout === 'wiki' ? null : 'wiki');
                  }
                }}
                automationsActive={automationsOpen && !settingsOpen}
                onOpenAutomations={openAutomationsWorkspace}
                onOpenSettings={openPreferencesSettings}
                pluginsAvailable={enabledExtensions.length > 0}
                pluginsActive={visibleExtension !== null && !automationsOpen}
                onOpenPlugins={() => {
                  closeSettings();
                  closeAutomations();
                  if (enabledExtensions[0]) openExtensionView(enabledExtensions[0]);
                }}
                onNavigate={navigateWorkspace}
              />
            )}
            <ResizeHandle
              side="left"
              width={leftWidth}
              defaultWidth={260}
              onPreview={(px) => setLeftWidthDraft(clampSidebarWidthPx(px))}
              onCommit={(px) => {
                setLeftWidthDraft(null);
                setLeftSidebarWidth(clampSidebarWidthPx(px));
              }}
            />
          </div>
        )}

        <div className="workspace-host flex min-h-0 min-w-0 flex-1">
          <div
            className="workspace-body contents"
            style={settingsOpen || automationsOpen ? { display: 'none' } : undefined}
            inert={settingsOpen || automationsOpen || undefined}
            aria-hidden={settingsOpen || automationsOpen || undefined}
          >
            {currentSurface === 'partner' ? (
              // F045: Partner surface 只替换主区（对话区）。LeftSidebar 是全局导航
              // （项目 / session / SurfaceTabs），两 surface 共用；右侧栏外壳也由 Shell 统一托管。
              <>
                {/* Keep the conversation mounted so opening a library never resets its draft. */}
                <div
                  style={{ display: visibleExtension ? 'none' : 'contents' }}
                  aria-hidden={visibleExtension ? true : undefined}
                >
                  <PartnerWorkspace
                    leftSidebarOpen={leftSidebarVisible}
                    rightSidebarOpen={rightSidebarVisible}
                    workspaceMode={rightSidebarWorkspaceMode}
                    onToggleLeftSidebar={toggleLeftSidebar}
                    onToggleRightSidebar={toggleRightSidebar}
                    onOpenDetail={openPartnerDetail}
                  />
                </div>
                {visibleExtension && (
                  <PartnerExtensionView
                    key={`${visibleExtension.id}:${visibleExtension.version}:${visibleExtension.installedAt}`}
                    extension={visibleExtension}
                    extensions={enabledExtensions}
                    onSelect={openExtensionView}
                    onClose={closeExtensionView}
                    onManage={() => openSettingsAt('extensions')}
                    initialTab={extensionTab}
                    navigationRevision={extensionNavigationRevision}
                    onExpertSelected={() => {
                      closeExtensionView();
                      window.dispatchEvent(new Event('kodax-space.focus-textarea'));
                    }}
                    onExpertDetails={(expert) => {
                      closeExtensionView();
                      openPartnerDetail({ kind: 'expert', expert });
                    }}
                    onConnectorDetails={(connector) => {
                      setConnectorDialog({
                        selection: createExtensionViewSelection(visibleExtension, extensionContext),
                        request: {
                          context: extensionContext,
                          extensionId: visibleExtension.id,
                          connector,
                        },
                      });
                    }}
                  />
                )}
              </>
            ) : (
              /* 连续正文画布在所有档位保持实色；玻璃留在静态 chrome，避免长文滚动重复采样。 */
              <div
                className="center-pane flex-1 flex flex-col min-w-0 relative bg-surface overflow-hidden"
                data-testid="coder-workspace"
                style={rightSidebarWorkspaceMode ? { display: 'none' } : undefined}
              >
                <div className="workspace-header ix-zone flex items-center px-4 h-14 border-b border-border-default flex-shrink-0 gap-1">
                  {/* 左侧栏切换按钮 — 始终常驻，让收起后仍能一键展开 */}
                  <SidebarToggleButton
                    side="left"
                    open={leftSidebarVisible}
                    onClick={toggleLeftSidebar}
                  />
                  <Breadcrumb />
                  <CommandToolbar active={activePopout} onToggle={setActivePopout} />
                  <EnvironmentHub />
                  {fullscreenRead && (
                    <button
                      type="button"
                      onClick={() => setFullscreenRead(false)}
                      className="ml-1 text-[11px] px-2 py-0.5 rounded border border-border-default text-fg-muted hover:text-fg-primary"
                      title={t('shell.exitFocusModeTitle')}
                    >
                      ↗ {t('workspace.exitFocus')}
                    </button>
                  )}
                  {/* 右侧栏切换按钮 */}
                  <SidebarToggleButton
                    side="right"
                    open={rightSidebarVisible}
                    onClick={toggleRightSidebar}
                  />
                </div>

                <div
                  data-testid="coder-home-container"
                  data-home-mode={coderHomeVisible ? coderHomeComposition.mode : 'session'}
                  className={`flex flex-1 min-h-0 flex-col ${
                    isCustomCoderHome
                      ? coderHomeComposition.mode === 'compact'
                        ? 'overflow-y-auto py-2'
                        : 'overflow-y-auto py-4'
                      : 'overflow-hidden'
                  }`}
                >
                  {/* Slot 0: Always before composer */}
                  <div
                    ref={popoutBoundsRef}
                    className={
                      isCustomCoderHome
                        ? 'relative flex shrink-0 flex-col'
                        : 'relative flex flex-1 min-h-0 flex-col'
                    }
                  >
                    <PinnedTaskSummary />
                    <RuntimeStartupStatus />
                    {currentHistoryWarning !== undefined && (
                      <div
                        role="status"
                        aria-live="polite"
                        data-testid="conversation-history-warning"
                        className="flex flex-shrink-0 items-start gap-2 border-b border-warning/25 bg-warning/10 px-3 py-2 text-[11px] text-fg-secondary"
                      >
                        <Info className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-warning" />
                        <span>
                          {t(
                            currentHistoryWarning === 'ambiguous'
                              ? 'session.historyAmbiguousWarning'
                              : 'session.historyPartialWarning',
                          )}
                        </span>
                      </div>
                    )}
                    {isCustomCoderHome ? (
                      <ExtensionHomeBeforeComposer
                        surface="code"
                        composition={coderHomeComposition}
                      />
                    ) : (
                      <ConversationStreamV2
                        key={
                          currentSessionIdForPlan === welcomeDraftSessionId
                            ? 'no-session'
                            : (currentSessionIdForPlan ?? 'no-session')
                        }
                      />
                    )}

                    {activePopout !== null && (
                      <PopoutOverlay
                        suspended={settingsOpen || automationsOpen}
                        kind={activePopout}
                        boundsRef={popoutBoundsRef}
                        onClose={() => setActivePopout(null)}
                        focused={fullscreenRead}
                        onToggleFocus={() => setFullscreenRead((value) => !value)}
                      />
                    )}
                  </div>

                  {/* Slot 1: Persistent single <BottomBar /> instance (never unmounted on layout change or wiki popout) */}
                  <div
                    className={
                      activePopout === 'wiki'
                        ? 'hidden'
                        : isCustomCoderHome
                          ? 'mx-auto w-full max-w-[784px] shrink-0'
                          : 'shrink-0'
                    }
                    onCompositionStartCapture={() => setCoderComposerComposing(true)}
                    onCompositionEndCapture={() => setCoderComposerComposing(false)}
                  >
                    <BottomBar />
                  </div>

                  {/* Slot 2: Always after composer */}
                  {coderHomeVisible && activePopout !== 'wiki' && (
                    <div className="shrink-0">
                      {isCustomCoderHome ? (
                        <ExtensionHomeAfterComposer
                          surface="code"
                          composition={coderHomeComposition}
                          builtInContent={<WelcomeDashboard />}
                          showBuiltInOverride={coderShowBuiltInOverride}
                          onToggleBuiltInOverride={() =>
                            setCoderShowBuiltInOverride((prev) => !prev)
                          }
                          onResetDefault={resetCoderHomeDefault}
                        />
                      ) : (
                        <ExtensionHomeSections
                          surface="code"
                          sections={coderHomeComposition.sharedSections}
                          className="shrink-0 max-h-[38vh] overflow-y-auto border-t border-border-default/60 px-5 pb-4 pt-3"
                        />
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {rightSidebarVisible && !rightSidebarWorkspaceMode && !visibleExtension && (
              <ResizeHandle
                side="right"
                width={rightWidth}
                defaultWidth={surfaceRightSidebarDefaultWidth(
                  currentSurface,
                  leftSidebarVisible,
                  leftWidth,
                  viewportWidth,
                )}
                onPreview={(px) => setRightWidthDraft(clampRightSidebarWidth(px))}
                onCommit={(px) => {
                  setRightWidthDraft(null);
                  setRightSidebarWidthMode('custom');
                  commitRightSidebarWidth(currentSurface, clampRightSidebarNonMaxWidth(px));
                }}
              />
            )}
            {currentSurface === 'code' && rightSidebarVisible && (
              <RightSidebar
                width={rightWidth}
                widthMode={rightSidebarWidthMode}
                onDefaultWidth={openRightSidebarAtDefaultWidth}
                onHalfWidth={openRightSidebarAtBalancedWidth}
                onMaxWidth={openRightSidebarAtMaxWidth}
                onClose={() => setRightSidebarOpenForCurrentSurface(false)}
                shellFocusRequest={taskDockFocusRequest}
                artifactFocusRequest={visibleArtifactFocusRequest}
                onArtifactFocusConsumed={consumeArtifactFocusRequest}
              />
            )}
            {mountedPartnerDetailContext && (
              <PartnerRightSidebar
                key={partnerDetailContextKey ?? 'partner-detail'}
                open={currentSurface === 'partner' && rightSidebarVisible && !visibleExtension}
                width={currentSurface === 'partner' ? rightWidth : partnerRightSidebarWidth}
                openRequest={visiblePartnerDetailOpenRequest}
                onConsumeOpenRequest={consumePartnerDetailRequest}
              />
            )}
          </div>
          {automationsOpen && !settingsOpen && (
            <AutomationsWorkspace
              onClose={closeAutomations}
              onOpenSession={handleOpenAutomationSession}
            />
          )}
          {settingsOpen && (
            <SettingsModal
              initialTab={settingsInitialTab}
              onTabChange={setSettingsInitialTab}
              onClose={closeSettings}
            />
          )}
        </div>
      </div>

      {/* 模态/命令面板：在面板区之外，保证 position:fixed 相对视口正常铺满 */}
      <PermissionModal />
      {connectorDialog && connectorDialogExtension && (
        <PartnerConnectorDialog
          key={`${connectorDialogExtension.id}:${connectorDialogExtension.version}:${connectorDialogExtension.installedAt}:${JSON.stringify(connectorDialog.request.context)}:${connectorDialog.request.connector.id}:${connectorDialog.request.connectionId ?? ''}`}
          extension={connectorDialogExtension}
          connector={connectorDialog.request.connector}
          connectionId={connectorDialog.request.connectionId}
          onClose={() => setConnectorDialog(null)}
          onTry={() => {
            setConnectorDialog(null);
            closeExtensionView();
            window.dispatchEvent(new Event('kodax-space.focus-textarea'));
          }}
          onScope={(connectionId) => {
            setConnectorDialog(null);
            closeExtensionView();
            openPartnerDetail({
              kind: 'connector',
              extensionId: connectorDialogExtension.id,
              connector: connectorDialog.request.connector,
              connectionId,
            });
          }}
        />
      )}
      <SandboxSetupCard onOpenSettings={openSandboxSettings} />
      <ConfirmDialog />
      {/* FEATURE_032 v2：max 模式下 center-pane 隐藏，停靠条在此兜底常驻
          （点击「查看」会退出 max 模式并定位到队首卡，见上方 FOCUS_ASK_USER_EVENT 监听） */}
      {rightSidebarWorkspaceMode && !settingsOpen && (
        <div className="pointer-events-none fixed bottom-6 left-1/2 z-40 -translate-x-1/2">
          <div className="pointer-events-auto">
            <AskUserDockBar />
          </div>
        </div>
      )}
      <SpaceControlBroker
        settingsOpen={settingsOpen}
        settingsTab={legacySettingsTab(settingsInitialTab)}
        taskDockWidthMode={rightSidebarWidthMode}
        onOpenSettings={openSettingsAt}
        onSetTaskDockWidthMode={setTaskDockWidthPreset}
      />
      <SpaceExtensionProposalDialog onOpenChange={setProposalDialogOpen} />
      <AutomationProposalCard onOpenChange={setAutomationProposalDialogOpen} />
      <HelpOverlayController onOpenChange={setHelpOverlayOpen} />
      <CommandPaletteController onOpenChange={setCommandPaletteOpen} />
      {!settingsOpen && (
        <SessionSearchController
          onNavigate={() => {
            navigateWorkspace();
            setLeftSidebarMode('navigation');
          }}
        />
      )}

      <ToastContainer />
      <ZoomController />
    </div>
  );
}

type AppMenuId = 'file' | 'edit' | 'view' | 'help' | 'extensions';

interface AppTopMenuProps {
  readonly leftSidebarOpen: boolean;
  readonly rightSidebarOpen: boolean;
  readonly rightSidebarAvailable: boolean;
  readonly showHistoryNavigation: boolean;
  readonly focusMode: boolean;
  readonly diagnosticsOpen: boolean;
  readonly extensionMenuEligible?: boolean;
  readonly extensionMenuContextSnapshot?: ExtensionMenuOpenSnapshot;
  readonly onSelectExtensionMenuCommand?: (
    item: ExtensionMenuCommandItem,
    openSnapshot?: ExtensionMenuOpenSnapshot,
  ) => void;
  readonly onToggleLeftSidebar: () => void;
  readonly onToggleRightSidebar: () => void;
  readonly onToggleFocusMode: () => void;
  readonly onToggleDiagnostics: () => void;
  readonly onOpenSettings: () => void;
}

interface AppMenuItem {
  readonly id: string;
  readonly label?: string;
  readonly shortcut?: string;
  readonly disabled?: boolean;
  readonly checked?: boolean;
  readonly separator?: boolean;
  readonly onSelect?: () => void | Promise<void>;
}

function isMacPlatform(): boolean {
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform) || /Mac OS X/i.test(navigator.userAgent);
}

function isNativeMacMenuPlatform(): boolean {
  const bridgePlatform = typeof window !== 'undefined' ? window.kodaxSpace?.platform : undefined;
  if (bridgePlatform !== undefined) return bridgePlatform === 'darwin';
  return isMacPlatform();
}

function isPrimaryShortcut(e: KeyboardEvent): boolean {
  return isMacPlatform() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
}

function isEditableTarget(target: EventTarget | null): target is HTMLElement {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLTextAreaElement) return !target.disabled;
  if (!(target instanceof HTMLInputElement)) return false;
  if (target.disabled || target.readOnly) return false;
  const editableTypes = new Set([
    '',
    'email',
    'number',
    'password',
    'search',
    'tel',
    'text',
    'url',
  ]);
  return editableTypes.has(target.type);
}

export function AppTopMenu({
  leftSidebarOpen,
  rightSidebarOpen,
  rightSidebarAvailable,
  showHistoryNavigation,
  focusMode,
  diagnosticsOpen,
  extensionMenuEligible = true,
  extensionMenuContextSnapshot,
  onSelectExtensionMenuCommand,
  onToggleLeftSidebar,
  onToggleRightSidebar,
  onToggleFocusMode,
  onToggleDiagnostics,
  onOpenSettings,
}: AppTopMenuProps): JSX.Element {
  const { languageMode, setLanguageMode, t } = useI18n();
  const theme = useAppStore((s) => s.theme);
  const visualQuality = useAppStore((s) => s.visualQuality);
  const setVisualQuality = useAppStore((s) => s.setVisualQuality);
  const currentSurface = useSurfaceStore((s) => s.currentSurface);
  const optionalExtensions = useOptionalSpaceExtensions();
  const isMacNativeMenu = isNativeMacMenuPlatform();
  const [openMenu, setOpenMenu] = useState<AppMenuId | null>(null);
  const ref = useRef<HTMLDivElement | null>(null);
  const lastEditableTargetRef = useRef<HTMLElement | null>(null);
  const shortcutModifier = isMacPlatform() ? 'Cmd' : 'Ctrl';

  useEffect(() => {
    if (openMenu === null) return;
    const onDocDown = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpenMenu(null);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    document.addEventListener('mousedown', onDocDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [openMenu]);

  useEffect(() => {
    const rememberEditableFocus = (e: FocusEvent): void => {
      const target = e.target;
      if (isEditableTarget(target)) lastEditableTargetRef.current = target;
    };
    document.addEventListener('focusin', rememberEditableFocus);
    return () => document.removeEventListener('focusin', rememberEditableFocus);
  }, []);

  const startNewSession = useCallback((): void => {
    startNewConversation();
    window.dispatchEvent(new Event('kodax-space.focus-textarea'));
  }, []);

  const openProject = useCallback(async (): Promise<void> => {
    const bridge = window.kodaxSpace;
    if (!bridge) return;
    try {
      const result = await bridge.invoke('project.openDialog', undefined);
      if (!result.ok || result.data.path === null) return;
      const { path } = result.data;
      useAppStore.getState().setCurrentProject(path);
      await bridge.invoke('project.recent.add', { path });
      const listResult = await bridge.invoke('project.list', undefined);
      if (listResult.ok) useAppStore.getState().setProjects(listResult.data.projects);
    } catch {
      pushToast(t('toast.openFolderFailed'), 'error');
    }
  }, [t]);

  const runEditCommand = (command: string): void => {
    const target = lastEditableTargetRef.current;
    if (target && document.contains(target)) {
      target.focus({ preventScroll: true });
    }
    const ok = document.execCommand(command);
    if (!ok && command === 'paste') pushToast(t('toast.pasteUnavailable'), 'warning');
  };

  const openCommandPalette = (): void => {
    window.dispatchEvent(new Event('kodax-space.open-command-palette'));
  };

  const openHelp = (): void => {
    window.dispatchEvent(new Event('kodax-space.open-help'));
  };

  useEffect(() => {
    const onShortcut = (e: KeyboardEvent): void => {
      if (isEditableTarget(e.target)) return;
      if (!isPrimaryShortcut(e) || e.shiftKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 'n') {
        e.preventDefault();
        startNewSession();
      } else if (key === 'o') {
        e.preventDefault();
        void openProject();
      } else if (e.key === ',') {
        e.preventDefault();
        onOpenSettings();
      }
    };
    window.addEventListener('keydown', onShortcut);
    return () => window.removeEventListener('keydown', onShortcut);
  }, [onOpenSettings, openProject, startNewSession]);

  const chooseLanguage = async (mode: LanguageModeT): Promise<void> => {
    const ok = await setSpaceLanguage(mode, setLanguageMode);
    if (ok) pushToast(t('toast.languageSaved'), 'success', 1800);
  };

  const menus: ReadonlyArray<{
    readonly id: AppMenuId;
    readonly label: string;
    readonly items: readonly AppMenuItem[];
  }> = [
    {
      id: 'file',
      label: t('menu.file'),
      items: [
        {
          id: 'new-session',
          label: t('menu.file.newSession'),
          shortcut: `${shortcutModifier}+N`,
          onSelect: startNewSession,
        },
        {
          id: 'open-folder',
          label: t('menu.file.openFolder'),
          shortcut: `${shortcutModifier}+O`,
          onSelect: openProject,
        },
        { id: 'file-separator-1', separator: true },
        {
          id: 'settings',
          label: t('menu.file.settings'),
          shortcut: `${shortcutModifier}+,`,
          onSelect: onOpenSettings,
        },
      ],
    },
    {
      id: 'edit',
      label: t('menu.edit'),
      items: [
        {
          id: 'undo',
          label: t('menu.edit.undo'),
          shortcut: `${shortcutModifier}+Z`,
          onSelect: () => runEditCommand('undo'),
        },
        {
          id: 'redo',
          label: t('menu.edit.redo'),
          shortcut: `${shortcutModifier}+Y`,
          onSelect: () => runEditCommand('redo'),
        },
        { id: 'edit-separator-1', separator: true },
        {
          id: 'cut',
          label: t('menu.edit.cut'),
          shortcut: `${shortcutModifier}+X`,
          onSelect: () => runEditCommand('cut'),
        },
        {
          id: 'copy',
          label: t('menu.edit.copy'),
          shortcut: `${shortcutModifier}+C`,
          onSelect: () => runEditCommand('copy'),
        },
        {
          id: 'paste',
          label: t('menu.edit.paste'),
          shortcut: `${shortcutModifier}+V`,
          onSelect: () => runEditCommand('paste'),
        },
        {
          id: 'select-all',
          label: t('menu.edit.selectAll'),
          shortcut: `${shortcutModifier}+A`,
          onSelect: () => runEditCommand('selectAll'),
        },
      ],
    },
    {
      id: 'view',
      label: t('menu.view'),
      items: [
        {
          id: 'command-palette',
          label: t('menu.view.commandPalette'),
          shortcut: `${shortcutModifier}+Shift+P`,
          onSelect: openCommandPalette,
        },
        { id: 'view-separator-1', separator: true },
        {
          id: 'left-sidebar',
          label: t('menu.view.leftSidebar'),
          checked: leftSidebarOpen,
          onSelect: onToggleLeftSidebar,
        },
        {
          id: 'right-sidebar',
          label: t('menu.view.rightSidebar'),
          checked: rightSidebarOpen,
          disabled: !rightSidebarAvailable,
          onSelect: onToggleRightSidebar,
        },
        {
          id: 'focus-mode',
          label: t('menu.view.focusMode'),
          shortcut: 'Ctrl+\\',
          checked: focusMode,
          onSelect: onToggleFocusMode,
        },
        { id: 'view-separator-2', separator: true },
        {
          id: 'theme-label',
          label: t('menu.view.theme'),
          disabled: true,
        },
        {
          id: 'theme-light',
          label: t('theme.light'),
          checked: theme === 'light',
          onSelect: () => setSpaceTheme('light'),
        },
        {
          id: 'theme-dark',
          label: t('theme.dark'),
          checked: theme === 'dark',
          onSelect: () => setSpaceTheme('dark'),
        },
        {
          id: 'theme-system',
          label: t('theme.system'),
          checked: theme === 'system',
          onSelect: () => setSpaceTheme('system'),
        },
        { id: 'view-separator-3', separator: true },
        {
          id: 'visual-quality-label',
          label: t('menu.view.visualQuality'),
          disabled: true,
        },
        {
          id: 'visual-quality-minimal',
          label: t('visualQuality.minimal'),
          checked: visualQuality === 'minimal',
          onSelect: () => setVisualQuality('minimal'),
        },
        {
          id: 'visual-quality-balanced',
          label: t('visualQuality.balanced'),
          checked: visualQuality === 'balanced',
          onSelect: () => setVisualQuality('balanced'),
        },
        {
          id: 'visual-quality-full',
          label: t('visualQuality.full'),
          checked: visualQuality === 'full',
          onSelect: () => setVisualQuality('full'),
        },
        { id: 'view-separator-4', separator: true },
        {
          id: 'language-label',
          label: t('menu.view.language'),
          disabled: true,
        },
        {
          id: 'language-system',
          label: t('language.followSystem'),
          checked: languageMode === 'system',
          onSelect: () => chooseLanguage('system'),
        },
        {
          id: 'language-zh-cn',
          label: t('language.zhCN'),
          checked: languageMode === 'zh-CN',
          onSelect: () => chooseLanguage('zh-CN'),
        },
        {
          id: 'language-en-us',
          label: t('language.enUS'),
          checked: languageMode === 'en-US',
          onSelect: () => chooseLanguage('en-US'),
        },
        { id: 'view-separator-5', separator: true },
        {
          id: 'diagnostics',
          label: t('menu.view.diagnostics'),
          checked: diagnosticsOpen,
          onSelect: onToggleDiagnostics,
        },
      ],
    },
    {
      id: 'help',
      label: t('menu.help'),
      items: [
        { id: 'shortcuts', label: t('menu.help.shortcuts'), shortcut: '?', onSelect: openHelp },
      ],
    },
  ];

  return (
    <div
      ref={ref}
      className="titlebar-brand app-no-drag flex h-7 min-w-0 items-center gap-0.5 text-[12px] text-fg-secondary"
    >
      <TitlebarIconButton
        label={leftSidebarOpen ? t('menu.view.hideLeftSidebar') : t('menu.view.showLeftSidebar')}
        active={leftSidebarOpen}
        onClick={onToggleLeftSidebar}
      >
        <PanelLeft className="h-4 w-4" strokeWidth={1.75} aria-hidden />
      </TitlebarIconButton>
      {showHistoryNavigation && (
        <>
          <TitlebarIconButton label={t('menu.nav.back')} disabled onClick={() => undefined}>
            <ArrowLeft className="h-4 w-4" strokeWidth={1.75} aria-hidden />
          </TitlebarIconButton>
          <TitlebarIconButton label={t('menu.nav.forward')} disabled onClick={() => undefined}>
            <ArrowRight className="h-4 w-4" strokeWidth={1.75} aria-hidden />
          </TitlebarIconButton>
        </>
      )}
      <div className="mx-1 h-4 w-px bg-border-default/70" aria-hidden />

      {menus.map((menu) => (
        <div key={menu.id} className="relative">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setOpenMenu((current) => (current === menu.id ? null : menu.id))}
            onMouseEnter={() => {
              if (openMenu !== null) setOpenMenu(menu.id);
            }}
            className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12px] hover:bg-hover-bg hover:text-fg-primary ${
              openMenu === menu.id ? 'bg-surface-3 text-fg-primary' : 'text-fg-secondary'
            }`}
            aria-haspopup="menu"
            aria-expanded={openMenu === menu.id}
          >
            <span>{menu.label}</span>
            <ChevronDown className="h-3 w-3 text-fg-faint" strokeWidth={1.75} aria-hidden />
          </button>
          {openMenu === menu.id && (
            <AppMenuDropdown items={menu.items} onClose={() => setOpenMenu(null)} />
          )}
        </div>
      ))}

      {optionalExtensions && onSelectExtensionMenuCommand && (
        <ExtensionTitlebarMenu
          isMac={isMacNativeMenu}
          uiCatalog={optionalExtensions.snapshot.uiCatalog}
          surface={currentSurface}
          eligible={extensionMenuEligible}
          contextSnapshot={extensionMenuContextSnapshot}
          surfacePrefs={optionalExtensions.homePrefsSnapshot.prefs[currentSurface]}
          open={openMenu === 'extensions'}
          onOpenChange={(nextOpen) => setOpenMenu(nextOpen ? 'extensions' : null)}
          onMouseEnterTrigger={() => {
            if (openMenu !== null) setOpenMenu('extensions');
          }}
          onSelectCommand={onSelectExtensionMenuCommand}
        />
      )}

      <span className="ml-2 hidden max-w-[180px] truncate text-[13px] font-semibold tracking-tight text-fg-primary sm:inline">
        KodaX <span className="text-accent-ink">Space</span>
      </span>
    </div>
  );
}

interface TitlebarIconButtonProps {
  readonly label: string;
  readonly active?: boolean;
  readonly disabled?: boolean;
  readonly onClick: () => void;
  readonly children: JSX.Element;
}

function TitlebarIconButton({
  label,
  active = false,
  disabled = false,
  onClick,
  children,
}: TitlebarIconButtonProps): JSX.Element {
  return (
    <button
      type="button"
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      disabled={disabled}
      className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors ${
        active ? 'text-fg-primary' : 'text-fg-muted'
      } ${
        disabled
          ? 'cursor-default opacity-35'
          : 'hover:bg-hover-bg hover:text-fg-primary active:bg-surface-3'
      }`}
      title={label}
      aria-label={label}
      aria-pressed={active}
    >
      {children}
    </button>
  );
}

interface AppMenuDropdownProps {
  readonly items: readonly AppMenuItem[];
  readonly onClose: () => void;
}

function AppMenuDropdown({ items, onClose }: AppMenuDropdownProps): JSX.Element {
  return (
    <div
      className="absolute left-0 top-full z-[70] mt-1 w-56 overflow-hidden rounded-lg border border-border-default bg-surface-4 py-1 shadow-2xl"
      role="menu"
    >
      {items.map((item) =>
        item.separator ? (
          <div key={item.id} className="my-1 h-px bg-border-default" role="separator" />
        ) : (
          <button
            key={item.id}
            type="button"
            disabled={item.disabled}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              onClose();
              void item.onSelect?.();
            }}
            className="grid w-full grid-cols-[18px_minmax(0,1fr)_auto] items-center gap-2 px-2.5 py-1.5 text-left text-[12px] text-fg-secondary hover:bg-hover-bg hover:text-fg-primary disabled:pointer-events-none disabled:opacity-45"
            role="menuitem"
          >
            <span className="flex h-4 w-4 items-center justify-center">
              {item.checked && <Check className="h-3.5 w-3.5 text-accent-ink" strokeWidth={2} />}
            </span>
            <span className="truncate">{item.label}</span>
            {item.shortcut && (
              <span className="pl-4 text-[11px] text-fg-faint">{item.shortcut}</span>
            )}
          </button>
        ),
      )}
    </div>
  );
}

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

const LICENSE_EDITION_KEY: Record<LicenseStatusT['edition'], MessageKey> = {
  community: 'license.edition.community',
  professional: 'license.edition.professional',
  enterprise: 'license.edition.enterprise',
};

const LICENSE_STATUS_KEY: Record<
  Exclude<LicenseStatusT['status'], 'licensed' | 'community'>,
  MessageKey
> = {
  required: 'license.status.required',
  expired: 'license.status.expired',
  invalid: 'license.status.invalid',
  degraded: 'license.status.degraded',
};

function licenseBadgeText(status: LicenseStatusT, t: Translate): string {
  if (status.status === 'licensed') {
    return t(LICENSE_EDITION_KEY[status.edition]);
  }
  if (status.status === 'community') return t('license.edition.community');
  return t(LICENSE_STATUS_KEY[status.status]);
}

function licenseBadgeClass(status: LicenseStatusT['status']): string {
  if (status === 'licensed' || status === 'community') return 'border-ok/40 bg-ok/10 text-ok';
  if (status === 'expired' || status === 'required' || status === 'degraded') {
    return 'border-warn/40 bg-warn/10 text-warn';
  }
  return 'border-danger/40 bg-danger/10 text-danger';
}

function licenseDiagnosticsText(status: LicenseStatusT, t: Translate): string {
  const parts = [licenseBadgeText(status, t)];
  if (status.customer) parts.push(t('license.customer', { customer: status.customer }));
  if (status.expiresAt) parts.push(t('license.expiresOn', { date: shortDate(status.expiresAt) }));
  return parts.join(' / ');
}

function shortDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toISOString().slice(0, 10);
}
