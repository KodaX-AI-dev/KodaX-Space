// PopoutOverlay — F011-revised
//
// 右上 toolbar 5 个 popout 的容器。当 active popout 切换时渲染对应面板。
//
// 形态：右侧 panel slide-in，覆盖主区右侧；半透明遮罩可关闭。
// 不全屏覆盖——保留主对话流可见，让用户能在 popout 操作时仍看到对话上下文。
//
// **v0.1.10 fix**: 按 kind 决定宽度。Viewer 类 (preview / terminal) 走宽容器
// (880px) 让 Preview render / Terminal 80 列都够看;
// List 类 (tasks / plan / agents / mcp) 保持 480px 紧凑列表风。
//
// **v0.1.11**: diff 升级为"完整覆盖层"——铺满整个对话区 (left-0)，side-by-side diff
// 不再挤在一半屏。用户反馈 880px 看代码 diff 还是太窄 (2026-06-08)。其它 popout 维持
// 右侧 slide-in 窄 panel。FULL_COVER_KINDS 控制谁走全宽。
// **F059c**: artifact 加入 full-cover —— HTML/图表/报告在 760px 窄条里被截、读不全
// (用户反馈 2026-06-15)。⤢ 后铺满整个中间对话区 (像 diff)；再"单独打开"走 L3 独立窗口。
// **F154**: wiki 加入 full-cover —— 铺满整个中间工作区，避免右侧窄抽屉把欢迎页热力图劈成两半，
// 同时让 [[wikilink]] 长文阅读、Diff 快照与 Lint 视图有完整空间。
const FULL_COVER_KINDS = new Set<string>(['files', 'diff', 'artifact', 'workflow', 'wiki']);
const POPOUT_WIDTH: Record<string, string> = {
  preview: 'w-[880px]',
  terminal: 'w-[800px]',
  memory: 'w-[760px]',
  wiki: 'w-[760px]',
  workflow: 'w-[900px]',
};
const DEFAULT_POPOUT_WIDTH = 'w-[480px]';

import { Component, Suspense, lazy, type ErrorInfo, type ReactNode, type RefObject } from 'react';
import { Maximize2, Minimize2, X } from 'lucide-react';
import type { PopoutKind } from '../CommandToolbar.js';
import { PreviewPanel } from './PreviewPanel.js';
import { FilesPanel } from './FilesPanel.js';
import { DiffPanel } from './DiffPanel.js';
// F011 v0.1.6 + F023 v0.1.7: Terminal popout 改成真 PTY (xterm.js + node-pty)；
// F023 引入多 tab 通过 TerminalManager 包装层（每个 tab 自己的 PTY）。
// Lazy 加载：xterm + 2 个 addon + CSS 只在用户首次开 Terminal popout 时拉，
// 避免 startup bundle 体积膨胀 + 把任何 xterm 模块加载错误隔离到 popout 内（不白屏整 app）。
const TerminalPanel = lazy(() =>
  import('../../features/terminal/TerminalManager.js').then((m) => ({
    default: m.TerminalManager,
  })),
);
import { TasksPanel } from './TasksPanel.js';
import { PlanPanel } from './PlanPanel.js';
import { AgentsMdPanel } from './AgentsMdPanel.js';
import { McpPanel } from './McpPanel.js';
import { MemoryPanel } from './MemoryPanel.js';
import { WikiPanel } from '../../features/wiki/WikiPanel.js';
import { ArtifactsView } from '../../features/artifact/ArtifactsView.js';
import { WorkflowManagementPanel } from '../../features/workflow/WorkflowManagementPanel.js';
import { FloatingSurfaceHost } from '../FloatingSurfaceHost.js';
import { floatingSurfaceForPopout } from '../floatingSurfacePolicy.js';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';

interface PopoutOverlayProps {
  readonly suspended?: boolean;
  kind: PopoutKind;
  onClose: () => void;
  boundsRef: RefObject<HTMLElement | null>;
  readonly focused?: boolean;
  readonly onToggleFocus?: () => void;
}

interface PopoutPanelErrorBoundaryProps {
  readonly kind: PopoutKind;
  readonly onClose: () => void;
  readonly panelFailedText: string;
  readonly closeText: string;
  readonly children: ReactNode;
}

interface PopoutPanelErrorBoundaryState {
  readonly hasError: boolean;
  readonly message: string | null;
}

class PopoutPanelErrorBoundary extends Component<
  PopoutPanelErrorBoundaryProps,
  PopoutPanelErrorBoundaryState
> {
  override state: PopoutPanelErrorBoundaryState = { hasError: false, message: null };

  static getDerivedStateFromError(error: unknown): PopoutPanelErrorBoundaryState {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : String(error),
    };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error('[kodax-space] popout panel render failed', {
      kind: this.props.kind,
      error,
      componentStack: info.componentStack,
    });
  }

  override componentDidUpdate(prevProps: PopoutPanelErrorBoundaryProps): void {
    if (prevProps.kind !== this.props.kind && this.state.hasError) {
      this.setState({ hasError: false, message: null });
    }
  }

  override render(): ReactNode {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <div className="text-sm font-medium text-fg-primary">{this.props.panelFailedText}</div>
        {this.state.message && (
          <div className="max-w-[420px] break-words text-xs leading-relaxed text-fg-muted">
            {this.state.message}
          </div>
        )}
        <button
          type="button"
          onClick={this.props.onClose}
          className="rounded-md border border-border-default px-3 py-1.5 text-xs text-fg-secondary hover:bg-surface-3 hover:text-fg-primary"
        >
          {this.props.closeText}
        </button>
      </div>
    );
  }
}

const POPOUT_TITLE_KEYS: Record<PopoutKind, MessageKey> = {
  files: 'popout.title.files',
  preview: 'popout.title.preview',
  diff: 'popout.title.review',
  terminal: 'popout.title.terminal',
  tasks: 'popout.title.agents',
  plan: 'popout.title.plan',
  agents: 'popout.title.agents',
  mcp: 'popout.title.mcp',
  memory: 'popout.title.memory',
  wiki: 'popout.title.wiki',
  artifact: 'popout.title.artifact',
  workflow: 'popout.title.workflow',
};

export function PopoutOverlay({
  suspended = false,
  kind,
  onClose,
  boundsRef,
  focused = false,
  onToggleFocus,
}: PopoutOverlayProps): JSX.Element {
  const { t } = useI18n();
  const surface = floatingSurfaceForPopout(kind);
  const fullCover = FULL_COVER_KINDS.has(kind);
  const title = t(POPOUT_TITLE_KEYS[kind]);
  // full-cover：left-0 铺满整个对话区；窄 panel：固定宽度从右侧贴边 slide-in。
  const widthCls = fullCover
    ? 'left-0'
    : `${POPOUT_WIDTH[kind] ?? DEFAULT_POPOUT_WIDTH} max-w-[95vw]`;
  return (
    <FloatingSurfaceHost
      suspended={suspended}
      surface={surface}
      boundsRef={boundsRef}
      onClose={onClose}
      backdropTestId="popout-backdrop"
    >
      <aside
        data-testid={`popout-${kind}`}
        data-popout-kind={kind}
        data-surface-kind={surface.kind}
        data-surface-placement={surface.placement}
        className={`${fullCover ? 'full-work-surface' : 'glass'} ix-zone pointer-events-auto !absolute right-0 top-0 bottom-0 ${widthCls} border-l border-border-default flex flex-col`}
      >
        <div className="px-3 py-2 border-b border-border-default flex items-center text-xs text-fg-muted flex-shrink-0">
          <span>{title}</span>
          <div className="flex-1" />
          {fullCover && onToggleFocus && (
            <button
              type="button"
              onClick={onToggleFocus}
              aria-pressed={focused}
              aria-label={t(focused ? 'workspace.exitFocus' : 'menu.view.focusMode')}
              title={t(focused ? 'workspace.exitFocus' : 'menu.view.focusMode')}
              className="mr-2 inline-flex h-6 w-6 items-center justify-center rounded hover:bg-surface-3 hover:text-fg-primary"
            >
              {focused ? <Minimize2 size={13} aria-hidden /> : <Maximize2 size={13} aria-hidden />}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="ml-auto inline-flex h-6 w-6 items-center justify-center rounded hover:bg-surface-3 hover:text-fg-primary"
            aria-label={t('popout.closeAria')}
          >
            <X className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
          </button>
        </div>
        <div className="flex-1 min-h-0 overflow-hidden">
          <PopoutPanelErrorBoundary
            kind={kind}
            onClose={onClose}
            panelFailedText={t('popout.panelFailed')}
            closeText={t('popout.close')}
          >
            {kind === 'files' && <FilesPanel />}
            {kind === 'preview' && <PreviewPanel />}
            {kind === 'diff' && <DiffPanel />}
            {kind === 'terminal' && (
              <Suspense
                fallback={
                  <div className="p-3 text-xs text-fg-muted">{t('popout.loadingTerminal')}</div>
                }
              >
                <TerminalPanel />
              </Suspense>
            )}
            {kind === 'tasks' && <TasksPanel />}
            {kind === 'plan' && <PlanPanel />}
            {kind === 'agents' && <AgentsMdPanel />}
            {kind === 'mcp' && <McpPanel />}
            {kind === 'memory' && <MemoryPanel />}
            {kind === 'wiki' && <WikiPanel />}
            {kind === 'artifact' && <ArtifactsView />}
            {kind === 'workflow' && (
              <div className="h-full min-h-0 overflow-hidden">
                <WorkflowManagementPanel />
              </div>
            )}
          </PopoutPanelErrorBoundary>
        </div>
      </aside>
    </FloatingSurfaceHost>
  );
}
