// Zustand 全局 store — F005 起。
//
// 设计：
//   - projects（recent list）/ sessions（当前项目下）/ 本地 provisional 气泡与 notices
//   - actions 只做"应用 main 端响应"，**不**直接修改持久数据；persistence 在 main 侧
//   - 对话正文只来自 Runtime Host 的 Product view（productSessionView），store 不缓存事件
//
// 不放进 store 的：
//   - 临时表单状态（promptDraft 等）—— 留在组件 local state
//   - 异步进行中标志（busy）—— 同上

import { create } from 'zustand';
import { productTranscriptSnapshot, resetProductSessionViews } from './productSessionView.js';
import {
  forgetAnsweredInteractions,
  rememberAnsweredInteraction,
  unansweredInteractions,
} from './answeredInteractions.js';
import type {
  LocalNoticeMarker,
  Project,
  ProviderInfo,
  SessionMeta,
  PermissionRequestPayload,
  AskUserRequestPayload,
  KodaxUserDefaults,
  WorkflowRunT,
  WorkflowEventPayload,
  WorkflowActivityPayload,
  SpaceRuntimeDefaultsT,
  LicenseStatusT,
  SpaceCoderConnectionProjectionT,
  SpaceRuntimeProfileProjectionT,
  SpaceSessionLiveChangedT,
  SpaceSessionLiveInvalidatedT,
  SpaceSessionLiveProjectionT,
  SpaceSessionStatisticsT,
  AgentActorTreeSnapshotT,
  SessionProductItem,
  SessionProductView,
  SessionFlagEntry,
} from '@kodax-space/space-ipc-schema';
import {
  bufferIndexForSelectorTurn,
  localNoticeCutoffSentAtForSelectorTurn,
} from '../features/session/turnIndex.js';
import { selectReachableSessions } from '../features/session/sessionAttention.js';
import { projectProductConversation } from '../features/session/productConversation.js';
import {
  canonProjectRoot as canonProjectRootShared,
  DEFAULT_VISIBLE_SESSION_LIMIT,
  reasoningModeSchema,
} from '@kodax-space/space-ipc-schema';
import {
  type VisualQuality,
  VISUAL_QUALITY_KEY,
  readVisualQuality,
  applyVisualQualityToDocument,
} from '../lib/visualQuality.js';
import {
  replaceSessionsInScope,
  sessionMatchesScope,
  type SessionScope,
} from '../lib/sessionScope.js';
import { clearLastOpenedFileViewerSnapshotForSession } from '../features/artifact/transientArtifact.js';
import {
  applySessionLiveChange,
  createRuntimeProjectionState,
  replaceRuntimeConnection,
  replaceRuntimeProfile,
  replaceSessionLiveProjection as replaceSessionLiveProjectionState,
  runtimeConnectionHasFreshLiveAuthority,
  runtimeTerminalEvidenceCandidates,
  newlyEndedRuns,
  type ApplySessionLiveChangeStatus,
} from './runtimeProjectionState.js';
import {
  mergeRuntimeActivityIntoSessions,
  mergeRuntimeSettingsIntoSessions,
} from './runtimeSessionSettings.js';
import type {
  UserImageAttachment,
  UserMessage,
  QueuedUserMessage,
  SendOperationReservation,
} from './transcriptTypes.js';
export type { UserImageAttachment, UserMessage, QueuedUserMessage } from './transcriptTypes.js';
import { pushToast, useToastStore } from './toastStore.js';
import { mergeRestoredDraft } from './composerRestore.js';
import { translateMessage } from '../i18n/I18nProvider.js';

export type MascotMode = 'legacy' | 'sprite' | 'off';

export interface SessionCompactionOutcome {
  readonly committed: boolean;
  readonly tokensBefore: number;
  readonly tokensAfter: number;
  readonly source?: 'manual' | 'automatic_threshold' | 'physical_capacity';
  readonly elapsedMs?: number;
  readonly strategy?: 'full_prefix' | 'map_reduce';
  readonly effectiveTriggerTokens?: number;
  readonly reason?: string;
  /** KodaX 0.7.96-beta.4: physical summary call count and durable commit duration. */
  readonly summaryRequestCount?: number;
  readonly commitMs?: number;
}

export interface SessionTokenInfo {
  readonly tokens: number;
  /** `run`: the root Agent's reading in the active Run's product activity. */
  readonly source: 'run' | 'compact_stats' | 'estimate';
  readonly tokenSource?: 'api' | 'estimate';
  /** Renderer-local ordering for root context identity handoffs. */
  readonly observedOrder?: number;
  readonly compactedFrom?: number;
  readonly contextId?: string;
  readonly contextRevision?: number;
  readonly lastCompaction?: SessionCompactionOutcome;
}

export interface SessionTokenUsageInfo {
  /** Provider-reported total input tokens. Cache reads and cache creation are subsets when known. */
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** Undefined means that no provider in this session has reported this dimension yet. */
  readonly cacheReadInputTokens?: number;
  readonly cacheWriteInputTokens?: number;
  /** All Provider calls attributed to this session, including child Agents. */
  readonly sampleCount: number;
  /** Calls explicitly attributed to a child Agent by the SDK. */
  readonly childSampleCount: number;
  readonly statistics?: SpaceSessionStatisticsT;
}

/** The root context reading from Host statistics that the context gauge shows. */
export type SessionContextBudgetSnapshot = SpaceSessionStatisticsT['contexts'][number] & {
  readonly sessionId: string;
  /** Renderer-local ordering for root context identity handoffs. */
  readonly observedOrder?: number;
};

/**
 * Persistent inline notification (NotificationsSurface 渲染源)。
 *   - id: dedupe key (eg `ctx-warn:${sessionId}` / `auto-fallback:${sessionId}:${reason}`)
 *   - severity: 视觉色调 + icon
 *   - text: 用户可读单行 (UI 1-2 行可折行)
 *   - sessionId?: 仅适用于特定 session 的通知;切走 session 后不显示但保留在 store 里
 *     (回切回来时再显示);全局通知 sessionId 留空
 *   - createdAt: 排序用 (新的在前)
 */
export interface Notification {
  readonly id: string;
  readonly severity: 'success' | 'info' | 'warning' | 'error';
  readonly text: string;
  readonly sessionId?: string;
  readonly createdAt: number;
  readonly dismissOnOutsideInteraction?: boolean;
}

/** 只在 renderer 内的标记；置顶 / 归档由主进程持久化（sessionFlagSync.ts）。 */
type SessionFlagName = 'unread';
type SessionFlagsById = Readonly<
  Record<string, { pinnedAt?: number; archivedAt?: number; unread?: boolean } | undefined>
>;

const sessionViewLifecycleResetHandlers = new Set<() => void>();

/**
 * Renderer subsystems with module-local Session caches register here so resetSessionView can
 * invalidate them synchronously, before a project switch can reselect the same Session id.
 * Keeping the registry in the store avoids an appStore -> Shell import cycle.
 */
export function registerSessionViewLifecycleReset(handler: () => void): () => void {
  sessionViewLifecycleResetHandlers.add(handler);
  return () => sessionViewLifecycleResetHandlers.delete(handler);
}

function resetSessionViewLifecycles(): void {
  for (const reset of sessionViewLifecycleResetHandlers) {
    try {
      reset();
    } catch (error) {
      // One auxiliary cache must never prevent the authoritative store reset/project switch.
      console.warn('[appStore] Session view lifecycle reset failed:', error);
    }
  }
}

export interface LocalNoticeMessage {
  readonly id: string;
  readonly content: string;
  readonly sentAt: number;
  readonly variant?: 'echo' | 'output';
  /** Draws the notice as a timeline marker; `content` stays its plain-text form. */
  readonly marker?: LocalNoticeMarker;
}

export interface LocalNoticeOptions {
  readonly sentAt?: number;
  readonly variant?: 'echo' | 'output';
  readonly marker?: LocalNoticeMarker;
}

export interface WorkflowNoticeMessage {
  readonly id: string;
  readonly content: string;
  readonly sentAt: number;
  /**
   * Stable dedup key (see workflowNotices.ts). Stored ON the notice so dedup state
   * lives in the persisted store alongside the notices it guards — it cannot desync
   * from them on hot-reload / remount / workflow re-seed the way a module-level Set
   * did (that desync re-appended every summary as a duplicate; user report).
   */
  readonly key?: string;
}

export type LocalSendOperationMessage =
  | { readonly kind: 'user'; readonly id: string }
  | { readonly kind: 'queued'; readonly id: string }
  | { readonly kind: 'settled'; readonly id: string };

export type SendOperationRollbackResult = 'retained' | 'rolled-back' | 'settled' | 'stale';
export type SendOperationFailureDisposition = 'ambiguous' | 'definitive';

interface ReserveSendOperationInput {
  readonly content: string;
  readonly matchContent?: string;
  readonly queueMode: 'interrupt' | 'after-turn';
  readonly operationId: string;
  readonly requestGeneration: number;
  readonly queued: boolean;
  readonly sentAt?: number;
  readonly attachments?: readonly UserImageAttachment[];
}

interface PendingSendRuntimeBaseline {
  readonly requestGeneration: number;
  readonly startedAt: number;
  readonly runtimeId?: string;
  /** Per-Session observation sequence; never compare it with the aggregate profile cursor. */
  readonly liveCursorSeq: number;
  readonly liveCursorSessionId?: string;
  readonly liveCursorJournalEpoch?: string;
  /** Aggregate profile sequence; causal only within the profile projection stream. */
  readonly profileCursorSeq: number;
  readonly acceptedRunId?: string;
}

interface AppState {
  // ----- 数据 -----
  projects: readonly Project[];
  /** License entitlement snapshot (boot-fetched + refreshed after import). null =
   *  not yet loaded. Gated capabilities (e.g. Repointel) read this via isLicenseActive. */
  licenseStatus: LicenseStatusT | null;
  currentProjectPath: string | null;
  /** F040: 每个项目在 LeftSidebar.ProjectTree 中的展开状态。
   *  localStorage 持久化（key 'kodax-space.expandedProjects'）。
   *  键 = project path；值 = true=用户希望展开 / false=用户希望折叠。
   *  缺省（map 里没有该键）= 走默认（当前项目展开、其它折叠）。
   *  存在显式值时**覆盖**默认 — 避免用户点 chevron 视觉无反应（review LOW-6）。*/
  expandedProjects: Readonly<Record<string, boolean>>;
  sessions: readonly SessionMeta[];
  /** session.delete IPC 在途的 sessionId 集合——侧栏行据此显示"删除中"（dim + spinner + 禁交互）。*/
  deletingSessionIds: ReadonlySet<string>;
  /** session.delete 已成功、行收起动画播放中；动画结束后由流程 helper 调 removeSession 收尾。*/
  removingSessionIds: ReadonlySet<string>;
  currentSessionId: string | null;
  /** Keep the landing page for a composer-created Session until its first send. */
  welcomeDraftSessionId: string | null;
  /**
   * 每个 sessionId「已查看过的 terminal runId」——用户切进该 session 时记下当时
   * lastTerminalRun.runId。useSessionStatus 据此熄灭 runtime 投影路径的 error 红点：
   * runId 相同视为已看过；新一轮 failed/interrupted 的 runId 不同，红点重新亮起。
   */
  errorSeenRunIdBySession: Readonly<Record<string, string>>;
  /** All terminal Runtime Runs acknowledged while visiting a Session; bounded per Session. */
  errorSeenRunIdsBySession: Readonly<Record<string, readonly string[]>>;
  /** 每个 sessionId 一桶用户消息（renderer 本地跟踪）。*/
  userMessagesBySession: Readonly<Record<string, readonly UserMessage[]>>;
  queuedUserMessagesBySession: Readonly<Record<string, readonly QueuedUserMessage[]>>;
  /** Text taken back from the queue, waiting for that session's composer to pick it up. */
  composerRestoreBySession: Readonly<Record<string, string>>;
  /** Renderer-local slash/info/status notices. These are not user turns and should not affect history/fork indices. */
  localNoticesBySession: Readonly<Record<string, readonly LocalNoticeMessage[]>>;
  /** Renderer-local workflow notices. These are not user turns and should not affect history/fork indices. */
  workflowNoticesBySession: Readonly<Record<string, readonly WorkflowNoticeMessage[]>>;
  /**
   * 待用户决策的 permission 请求队列（FIFO）。
   * 一次只显示一个弹窗——多 session 并发时按到达顺序处理，已决策的弹下一个。
   * 不按 sessionId 桶分——弹窗永远是 modal 全屏，按全局队列处理更简单也防止用户同时
   * 看到多个弹窗时手抖点错。
   */
  permissionQueue: readonly PermissionRequestPayload[];

  /**
   * FEATURE_032: 待用户决策的 askUser 请求队列。与 permissionQueue 并行——前者是
   * "tool 调用 gate"，后者是 "agent / guardrail 主动问问题"，UI 不同 modal、不互相阻塞。
   */
  askUserQueue: readonly AskUserRequestPayload[];

  /** Provider catalog（built-in + custom）+ configured 状态。FEATURE_004。*/
  providers: readonly ProviderInfo[];
  defaultProviderId: string | null;
  /**
   * v0.1.6 cleanup：~/.kodax/config.json 的默认值（main 启动期一次性拉过来）。
   * Space defaultProviderId === null 时这里 fallback；用户改 Space 设置 / 切 picker 后用 Space 值。
   * null = 还没拉到或 SDK loadConfig 失败；undefined 字段 = config 没设那项。
   */
  kodaxDefaults: KodaxUserDefaults | null;
  runtimeDefaults: SpaceRuntimeDefaultsT;
  /** F121 daemon-derived Coder connection/profile/live truth. Not populated until main publishes it. */
  runtimeConnection: SpaceCoderConnectionProjectionT;
  runtimeProfile: SpaceRuntimeProfileProjectionT | null;
  liveProjectionBySession: Readonly<Record<string, SpaceSessionLiveProjectionT | undefined>>;
  runtimeSnapshotRequiredBySession: Readonly<Record<string, true | undefined>>;
  /**
   * Keychain backend 状态。'memory' 表示 key 仅在本进程内有效；
   * UI 应显著告警，否则用户以为配了 key 但重启就丢（review M1-sec）。
   */
  keychainBackend: 'keychain' | 'memory' | 'file' | 'unknown';

  /**
   * Derived: 每个 session 的"权威"token 计数，来自 Product view 的 root context 读数
   * (source = 'run')。只在读数变化时更新，WelcomeDashboard 订阅它不会随流式输出重算。
   *
   * 未出现在表里的 session：从未点开 → 走 dashboard 那边 msgCount × 1500 估算路径。
   */
  tokensBySession: Readonly<Record<string, SessionTokenInfo | undefined>>;
  /**
   * Provider-reported cumulative usage for the whole session. KodaX 0.7.77 uses deduplicated
   * completed physical-request diagnostics; legacy/mock paths use iteration summaries.
   */
  sessionTokenUsageBySession: Readonly<Record<string, SessionTokenUsageInfo | undefined>>;
  /** Latest privacy-safe SDK context composition snapshot for each root session. */
  contextBudgetBySession: Readonly<Record<string, SessionContextBudgetSnapshot | undefined>>;
  /**
   * Canonical KodaX Actor/Turn tree. Unlike the live managed task this
   * contains native, recursive, Workflow-owned, constructed, and external
   * Actor lifecycle state and survives root-run terminal events.
   */
  agentActorSnapshotBySession: Readonly<Record<string, AgentActorTreeSnapshotT | undefined>>;
  /**
   * Workflow Harness（F060）：已知 / 进行中的工作流 run，按 runId 扁平存（带 host 归属的 snapshot）。
   * push `workflow.event` 覆盖式 upsert（每事件带全量 snapshot，无需折叠）；切 session 时 workflow.list 播种。
   * 扁平按 runId（非按 session 嵌套）——归属在 run.sessionId 上，外部发起（REPL/CLI）的 run 也能存；
   * 视图（F061）按 currentSession 过滤。
   */
  workflowRuns: Readonly<Record<string, WorkflowRunT>>;
  repoIntelStatusRevision: number;
  invalidateRepoIntelStatus(sessionId: string, runtimeId: string | undefined): void;
  workflowObservationStatus: 'ready' | 'recovering';
  workflowListStale: boolean;
  workflowObservationRevision: number;
  workflowLastSuccessfulReadRevision: number;
  workflowDeletedRunIds: readonly string[];
  workflowRunRevisions: Readonly<Record<string, number>>;
  /** F060：消费 push workflow.event，按 runId 覆盖式 upsert。*/
  upsertWorkflowRun: (payload: WorkflowEventPayload) => void;
  /** F060：workflow.list 播种已知 run（覆盖式合并进 workflowRuns）。*/
  seedWorkflowRuns: (
    runs: readonly WorkflowRunT[],
    options?: {
      stale?: boolean;
      expectedRevision?: number;
      observationStatus?: 'ready' | 'recovering';
    },
  ) => void;
  /**
   * F062：workflow.delete 成功后从渲染层移除 run（连带其活动流）。
   * 必须显式移除——seed 是"只增不删"的覆盖合并，且删除无 push 事件，
   * 否则已删的 run 会一直留在侧栏/面板里直到重启。
   */
  removeWorkflowRun: (runId: string) => void;
  /**
   * F065：子 agent 活动遥测，按 runId 存有界活动流（每 run 最近 N 条 discrete 事件）。
   * 来自 push workflow.activity；右侧栏按 runId 显示，App 顶层另把关键活动写入中间历史流。
   */
  workflowActivityByRun: Readonly<Record<string, readonly WorkflowActivityPayload[]>>;
  /** F065：追加一条子 agent 活动（按 runId 有界）。*/
  appendWorkflowActivity: (activity: WorkflowActivityPayload) => void;
  /**
   * 当前无 session 时由 ModelEffortSelector 写入的"下一次新 session 用这些"。
   * 用户点 picker 选 glm/zai-glm-coding/effort 等 → 存这里 → 下次 BottomBar 自动建 session
   * 或 LeftSidebar 显式 + New session 时优先用这俩值。
   * null/undefined 表示"沿用 Space defaultProviderId / kodaxDefaults"。
   */
  pendingProviderId: string | null;
  pendingReasoningMode: SessionMeta['reasoningMode'] | null;
  pendingPermissionMode: SessionMeta['permissionMode'] | null;
  /** Pending model — 用户在右下角 picker 选的 model 名 (provider.models 之一)。
   *  无 session 时存这里；session 创建后通过 /model slash 命令应用到 KodaX 运行时。
   *  持久化到 localStorage，让用户偏好跨重启保留 (SDK 暂无 SessionMeta.model 字段，
   *  暂在 Space 这层托管)。 */
  pendingModel: string | null;
  /**
   * Session UX flags。
   *   - pinnedAt / archivedAt：F149 由主进程 session-flags.json 持久化（毫秒时间戳，缺省即否）
   *   - unread：sidebar 标题旁加 ● 圆点，仅 renderer 内存（重启清空）
   */
  sessionFlags: SessionFlagsById;
  /** UI 主题。dark = 当前默认；light = zinc-100 系；'system' = 跟 OS prefers-color-scheme。
   *  持久化到 localStorage 让重启后保持。*/
  theme: 'dark' | 'light' | 'system';
  /** F060 视觉质量档（Liquid Glass 总开关）。持久化到 localStorage。
   *  minimal=实色无模糊 / balanced=玻璃+光标高光（默认）/ full=半透明中央区+更厚玻璃。 */
  visualQuality: VisualQuality;
  /**
   * Transcript view — Claude Desktop 截图 7 同款。
   *   - normal: 默认 (assistant 消息 + tool calls)
   *   - thinking: 展开 thinking_chunk blocks
   *   - verbose: 显示所有事件 (含 system_notice / iteration_*）
   *   - summary: 每 turn 折叠成单行 (高密度浏览)
   * fontSize: 'sm' | 'base' | 'lg' — 对应 Aa Aa Aa 三档
   */
  transcriptView: 'normal' | 'thinking' | 'verbose' | 'summary';
  transcriptFontSize: 'sm' | 'base' | 'lg';
  /** P2: 右侧栏开/关。Cowork / Claude Desktop 风的"Progress / Working folder / Context"列。
   *  持久化到 localStorage，让用户偏好跨重启保留。*/
  rightSidebarOpen: boolean;
  /** 左侧栏开/关。与 rightSidebarOpen 对称，独立持久化 — 用户可单独收起任一侧。*/
  leftSidebarOpen: boolean;
  /** 2026-06: 左/右侧栏宽度（px）。用户拖动 ResizeHandle 时写入，独立持久化。
   *  默认值对齐 Codex 桌面端视觉(左 260 / 右 320)。
   *  Min/Max 在 Shell 里 clamp(180-480)，store 这层只存最新值。 */
  leftSidebarWidth: number;
  rightSidebarWidth: number;
  /**
   * v0.1.9 fix — Shell.tsx activePopout state 的 mirror (string | null)。
   * RightSidebar Section 的 ⤢ 按钮读它,当前 kind 跟 active 一致就显 "Close popout" 否则
   * "Open in full panel" — 实现 toggle 行为。不持久化(临时 UI state)。
   */
  activePopoutKind: string | null;
  /**
   * KX-I-02 Smart Popout Director — 是否启用"根据 session event 自动聚焦右侧任务栏/变更区"。
   * 默认关;用户在 Preferences 里可开。持久化 localStorage。
   */
  smartPopoutEnabled: boolean;
  /** Composer mascot mode. Default is the original mascot; persisted for quick switching. */
  mascotMode: MascotMode;
  /** Backward-compatible boolean view of mascotMode. */
  mascotEnabled: boolean;
  nativeCompletionNotificationsEnabled: boolean;
  /**
   * 该 session 已经被 director auto-promote 过的 popout kind 集合,**或**用户主动开/关
   * 过的 kind (两条路径都 mark promoted,避免再被自动抢)。
   * Map<sessionId, Set<SmartPopoutKind>>;不持久化(重启清),会话级临时记忆。
   */
  promotedPopoutsBySession: Readonly<Record<string, ReadonlySet<string>>>;
  /**
   * F009: 最后一次被 tool_call (write/edit) 触及的相对路径——FilePanel 监听这个值切到 diff 视图。
   * 用 "可读完一次就置 null" 的单值 + clearLastDiffPath 模式，避免 useEffect 反复触发。
   */
  lastDiffPath: string | null;
  /**
   * P0: 已 invoke session.send 但还没收到第一个事件的 session 集合。spinner / Send-button
   * 据此提前显示 "Sending…"，消除 user 按 Enter 到第一个事件到达之间几秒的"卡死感"。
   * live projection / runtime profile 观察到该 send 的 Run 时清掉；handleSend 错误路径也手动清。
   */
  pendingSendBySession: Readonly<Record<string, true | undefined>>;
  pendingSendRuntimeBaselineBySession: Readonly<
    Record<string, PendingSendRuntimeBaseline | undefined>
  >;
  /**
   * P0: 每个 session 用户已发送的 prompt 历史。↑/↓ 在 BottomBar 翻阅。
   * v0.1.x 不持久化（重启清空）；上限 200 条做 DoS guard。
   */
  inputHistoryBySession: Readonly<Record<string, readonly string[]>>;
  /**
   * Persistent inline notifications (REPL NotificationsSurface 等价)。区别于 ToastContainer
   * 的"几秒自动消失"语义 — 这些 notice 一直挂着直到用户主动 dismiss 或来源条件消失。
   * 典型用例: context 已达 80% 提示压缩、auto engine 因 denial threshold 降到 rules、
   * provider 反复 retry 的告警等。 id 用来 dedupe (同一来源不重弹)。
   */
  notifications: readonly Notification[];
  /**
   * Slash-action 等场景下请求 Shell 打开特定 popout (eg /memory → agents 面板)。
   * 类型字符串与 Shell.PopoutKind 对齐;Shell 用 useEffect 监听这里,见到非空就 setActivePopout
   * 同时清空回 null,形成"事件式" UI 指令。null = 没人请求,Shell 不动 currentPopout。
   */
  requestedPopout: string | null;

  // ----- actions -----
  setProjects(projects: readonly Project[]): void;
  setLicenseStatus(status: LicenseStatusT | null): void;
  /**
   * F040: 切某项目展开状态 — 同步写 localStorage 持久化。
   * `currentDefault` 是当前计算出的"如无显式覆盖时应该展开吗"（current project=true、others=false），
   * caller (ProjectTree) 传进来让 reducer 知道下一次"显式选择"应当指向相反方向。
   */
  toggleProjectExpanded(projectPath: string, currentDefault: boolean): void;
  setCurrentProject(path: string | null): void;
  setSessions(sessions: readonly SessionMeta[]): void;
  replaceSessionsForScope(sessions: readonly SessionMeta[], scope: SessionScope): void;
  setCurrentSession(sessionId: string | null): void;
  /** BottomBar slash action 调,Shell 用 useEffect 消费 (置回 null + 打开 popout)。 */
  requestPopout(kind: string | null): void;
  /** 推入一条持久通知;id 重复时静默 dedupe (避免每个 event 都重弹同一条)。 */
  pushNotification(notice: Notification): void;
  /** 用户点 × 关掉一条;主动消化后不应再因同样事件重新弹出 (id 持续 dedupe)。 */
  dismissNotification(id: string): void;
  /** sentAt 可选——缺省 Date.now()；history restore 时传 session.createdAt 让旧消息显示真实时间。 */
  appendUserMessage(
    sessionId: string,
    content: string,
    sentAt?: number,
    attachments?: readonly UserImageAttachment[],
    operationId?: string,
  ): string | null;
  reserveSendOperationMessage(
    sessionId: string,
    input: ReserveSendOperationInput,
  ): LocalSendOperationMessage | null;
  rollbackSendOperationMessage(
    sessionId: string,
    operationId: string,
    expectedGeneration: number | undefined,
    failureDisposition: SendOperationFailureDisposition,
  ): SendOperationRollbackResult;
  settleSendOperationMessage(sessionId: string, operationId: string): void;
  /** Settle and hand display to the SDK view for every input the product view now carries. */
  observeProductInputs(sessionId: string, items: readonly SessionProductItem[]): void;
  /** Keep the root Agent's latest context reading; it outlives the Run that reported it. */
  observeProductContext(sessionId: string, activity: SessionProductView['activity']): void;
  /** Record the exact Runtime Run admitted by session.send, independent of transcript rows. */
  acknowledgePendingSendRun(sessionId: string, runId: string, expectedGeneration?: number): void;
  /** Bind the exact optimistic row to the fresh Runtime Run acknowledged by session.send. */
  bindUserMessageRuntimeRun(sessionId: string, messageId: string, runId: string): void;
  updateUserMessageAttachments(
    sessionId: string,
    messageId: string,
    attachments: readonly UserImageAttachment[],
  ): void;
  updateSendOperationAttachments(
    sessionId: string,
    operationId: string,
    attachments: readonly UserImageAttachment[],
  ): void;
  /** 追加一条**本地提示条**(slash echo / 本地命令输出):参与时间排序,但不消费 SDK 事件段。
   *  用于所有不触发 SDK 回合的 slash 输出(见 localNoticesBySession + projectProductConversation)。 */
  appendLocalNotice(
    sessionId: string,
    content: string,
    options?: number | LocalNoticeOptions,
  ): Promise<void>;
  restoreLocalNotices(sessionId: string, notices: readonly LocalNoticeMessage[]): void;
  /**
   * The Host returned a queued input: its text goes back to the composer. Images cannot be
   * re-attached from display capabilities, so an input with images stays as a withdrawn bubble.
   */
  takeBackQueuedInput(
    sessionId: string,
    localId: string,
    original: { readonly text: string; readonly attachments: readonly UserImageAttachment[] },
  ): void;
  /** Returns and clears the text waiting for this session's composer. */
  consumeComposerRestore(sessionId: string): string | undefined;
  appendQueuedUserMessage(
    sessionId: string,
    input: {
      readonly content: string;
      readonly matchContent?: string;
      readonly queueMode: 'interrupt' | 'after-turn';
      readonly operationId?: string;
      readonly sentAt?: number;
      readonly attachments?: readonly UserImageAttachment[];
    },
  ): string | null;
  updateQueuedUserMessageAttachments(
    sessionId: string,
    localId: string,
    attachments: readonly UserImageAttachment[],
  ): void;
  markQueuedUserMessageAccepted(
    sessionId: string,
    localId: string,
    queueId?: string,
    queueMode?: 'interrupt' | 'after-turn',
  ): void;
  removeQueuedUserMessage(sessionId: string, localId: string): void;
  promoteQueuedUserMessage(sessionId: string, localId: string, sentAt?: number): string | null;
  convertUserMessageToQueued(
    sessionId: string,
    messageId: string,
    input: {
      readonly content: string;
      readonly matchContent?: string;
      readonly queueMode: 'interrupt' | 'after-turn';
      readonly sentAt?: number;
    },
  ): string | null;
  appendWorkflowNotice(sessionId: string, content: string, sentAt?: number, key?: string): void;
  /**
   * Remove the exact optimistic row owned by a failed send. A timed-out send may settle after a
   * newer request has appended another row, so content/last-row matching is not a safe fence.
   */
  rollbackUserMessage(sessionId: string, messageId: string): void;
  upsertSession(meta: SessionMeta): void;
  removeSession(sessionId: string): void;
  markSessionDeleting(sessionId: string): void;
  unmarkSessionDeleting(sessionId: string): void;
  markSessionRemoving(sessionId: string): void;
  enqueuePermission(req: PermissionRequestPayload): void;
  /** 用户决策完 / main 端 cancel 推过来 / session 删除 — 都从队列里挪走。*/
  dequeuePermission(reqId: string): void;
  /** FEATURE_032: askUser 队列管理 (与 permissionQueue 同模式)。*/
  enqueueAskUser(req: AskUserRequestPayload): void;
  dequeueAskUser(reqId: string): void;
  setProviders(
    providers: readonly ProviderInfo[],
    defaultProviderId: string | null,
    keychainBackend: 'keychain' | 'memory' | 'file' | 'unknown',
  ): void;
  /** Keep the renderer's provider catalog aligned after provider.setDefault succeeds. */
  setDefaultProviderId(id: string | null): void;
  /** v0.1.6 cleanup: 启动期 main 推 kodax.getDefaults 结果进来。 */
  setKodaxDefaults(defaults: KodaxUserDefaults): void;
  setRuntimeDefaults(defaults: SpaceRuntimeDefaultsT): void;
  setCoderRuntimeConnection(connection: SpaceCoderConnectionProjectionT): void;
  replaceAgentActorSnapshot(snapshot: AgentActorTreeSnapshotT): void;
  replaceRuntimeProfileProjection(profile: SpaceRuntimeProfileProjectionT): void;
  replaceSessionLiveProjection(
    projection: SpaceSessionLiveProjectionT,
    options?: { readonly allowEqualHydration?: boolean },
  ): boolean;
  applySessionLiveProjectionChange(change: SpaceSessionLiveChangedT): ApplySessionLiveChangeStatus;
  replaceSessionStatistics(statistics: SpaceSessionStatisticsT): void;
  invalidateSessionLiveProjection(invalidation: SpaceSessionLiveInvalidatedT): void;
  /** 用户在无 session 时点 picker → 暂存到 pending；下次 session.create 优先用。*/
  setPendingProviderId(id: string | null): void;
  setPendingReasoningMode(mode: SessionMeta['reasoningMode'] | null): void;
  setPendingPermissionMode(mode: SessionMeta['permissionMode'] | null): void;
  setPendingModel(model: string | null): void;
  /** unread 标记 — 仅 renderer 内存。toggle 形 + 合并形 set 函数。*/
  toggleSessionFlag(sessionId: string, flag: SessionFlagName): void;
  setSessionFlag(sessionId: string, flag: SessionFlagName, value: boolean): void;
  /** 确认指定会话的未读结果与已到达的失败/中断态，不触碰待确认交互。 */
  acknowledgeSessionAttention(sessionIds: readonly string[]): void;
  /** F149: 用主进程的置顶 / 归档标记整体替换本地副本，保留 renderer 内的 unread。*/
  replacePersistedSessionFlags(
    flags: Readonly<Record<string, SessionFlagEntry>>,
    clearUnreadSessionIds?: readonly string[],
  ): void;
  setTheme(theme: 'dark' | 'light' | 'system'): void;
  /** F060：切视觉质量档。立即应用 <html> class + 写 localStorage。*/
  setVisualQuality(q: VisualQuality): void;
  setTranscriptView(v: AppState['transcriptView']): void;
  setTranscriptFontSize(s: AppState['transcriptFontSize']): void;
  /** 切项目时清空当前 session 选择和 renderer 本地 buffer。*/
  resetSessionView(): void;
  /**
   * FEATURE_033 fork：把 source 在 Product view 第 forkPointTurnIdx 个 user turn 之前的本地
   * notices 复制到 newSessionId。对话正文由 child 的 Product view 读出；caller 负责 upsertSession。
   */
  forkSessionBuffers(srcSessionId: string, newSessionId: string, forkPointTurnIdx: number): void;
  /**
   * FEATURE_033 rewind：丢掉 Product view 第 rewindPastTurnIdx 个 user turn 之后的本地
   * 消息与 notices。越界 idx 静默 no-op。
   */
  rewindSessionBuffers(sessionId: string, rewindPastTurnIdx: number): void;
  /** F009: FilePanel 读完 lastDiffPath 后清掉，避免反复 jump。*/
  clearLastDiffPath(): void;
  /** F041: RightSidebar Changes 节点击文件行 → 设此 path 让 DiffPanel popout 接住。 */
  setLastDiffPath(path: string): void;
  /** P0: 标记某 session 已 invoke session.send 但 Runtime 还没投影出该 Run；spinner 据此显示 "Sending…"。*/
  setPendingSend(
    sessionId: string,
    pending: boolean,
    expectedGeneration?: number,
  ): number | undefined;
  /** P0: 推一条 prompt 进 input history（用户提交时调），上限 200 条。 */
  appendInputHistory(sessionId: string, prompt: string): void;
  /** P2: Toggle the Task Dock. Open state is runtime-only; width remains persisted separately. */
  setRightSidebarOpen(open: boolean): void;
  /** 切左侧栏开/关。立即写 localStorage。*/
  setLeftSidebarOpen(open: boolean): void;
  /** 2026-06: 设左/右侧栏宽度（px），调用方自己 clamp，store 直接 set + 写 localStorage。*/
  setLeftSidebarWidth(px: number): void;
  setRightSidebarWidth(px: number): void;

  /** v0.1.9: Shell 同步 active popout 字符串到 store, 给 RightSidebar Section 用。 */
  setActivePopoutKind(kind: string | null): void;
  /** KX-I-02: 切 smart popout director 总开关。立即写 localStorage。 */
  setSmartPopoutEnabled(enabled: boolean): void;
  setMascotMode(mode: MascotMode): void;
  cycleMascotMode(): void;
  setMascotEnabled(enabled: boolean): void;
  setNativeCompletionNotificationsEnabled(enabled: boolean): void;
  /** KX-I-02: 标记某 (session, kind) 已被 promote 过(或用户主动开/关过),不再 auto。 */
  markPopoutPromoted(sessionId: string, kind: string): void;
}

// 单调 counter 用于生成 stable id——sessionId 内多条 user message 顺序唯一。
let userMessageCounter = 0;
let localNoticeCounter = 0;
let workflowNoticeCounter = 0;
let queuedUserMessageCounter = 0;
let pendingSendGenerationCounter = 0;
let lastLocalTranscriptSentAt = 0;
const MAX_LOCAL_NOTICES_PER_SESSION = 32;
/**
 * 持久化 currentProjectPath 到 localStorage —— Vite HMR full reload / Electron renderer
 * 重载时，避免 zustand store 重置为 null 让 App.tsx 启动 effect 误把 currentProjectPath
 * 重置回 defaultWorkspace。
 *
 * **只持久化 projectPath，不持久化 sessionId**：sessionId 跨 Electron 主进程重启时，
 * main 端 host.sessions (in-flight Map) 是空的 — 把 stale sessionId 恢复进 store 后
 * session.send 立刻报 "session not found"。要正确处理需要 main 端 lazy resume（见
 * host.tryResume），让"点 Recents 里的 session 继续打字"能跑通；那是另一条单独路径。
 * 这里 keep simple：只保 projectPath，sessionId 重启清掉，user 走 Recents 重新点。
 */
const LS_KEY_PROJECT = 'kodax-space.currentProjectPath';
/** F040: ProjectTree 展开状态。值是 JSON.stringify(Record<projectPath, true>) */
const LS_KEY_EXPANDED_PROJECTS = 'kodax-space.expandedProjects';
const LS_KEY_PENDING_PERMISSION = 'kodax-space.pendingPermissionMode';
const LS_KEY_PENDING_REASONING = 'kodax-space.pendingReasoningMode';
// pendingModel 是 provider-specific 字符串 (eg "anthropic/claude-opus-4-8")，
// 不像 mode 是封闭 enum——用宽校验：非空 + 长度上限避免 LS 被改成异常长字符串。
const LS_KEY_PENDING_MODEL = 'kodax-space.pendingModel';
const LS_KEY_MASCOT_MODE = 'kodax-space.mascotMode';
const LS_KEY_MASCOT_ENABLED = 'kodax-space.mascotEnabled';
const LS_KEY_SMART_POPOUT = 'kodax-space.smartPopoutEnabled';
const LS_KEY_NATIVE_COMPLETION_NOTIFICATIONS = 'kodax-space.nativeCompletionNotificationsEnabled';
const LS_KEY_TRANSCRIPT_FONT_SIZE = 'kodax-space.transcriptFontSize';
const LS_KEY_ERROR_SEEN_RUN_IDS = 'kodax-space.errorSeenRunIds.v1';
const MAX_PERSISTED_ERROR_SEEN_SESSIONS = 512;
const PENDING_MODEL_MAX_LEN = 256;
const MASCOT_MODE_VALUES = ['legacy', 'sprite', 'off'] as const;

// 持久化 pending* 模式时校验合法 enum 值，避免 LS 被改成非法值后崩 (typescript 编译期没法知道)
const PERMISSION_MODE_VALUES = ['plan', 'accept-edits', 'auto', 'full-access'] as const;

function readPersistedTranscriptFontSize(): AppState['transcriptFontSize'] {
  const value = lsGet(LS_KEY_TRANSCRIPT_FONT_SIZE);
  return value === 'sm' || value === 'lg' ? value : 'base';
}

function readPersistedPermissionMode(): SessionMeta['permissionMode'] | null {
  const v = lsGet(LS_KEY_PENDING_PERMISSION);
  return v !== null && (PERMISSION_MODE_VALUES as readonly string[]).includes(v)
    ? (v as SessionMeta['permissionMode'])
    : null;
}
function readPersistedReasoningMode(): SessionMeta['reasoningMode'] | null {
  const v = lsGet(LS_KEY_PENDING_REASONING);
  const parsed = reasoningModeSchema.safeParse(v);
  return parsed.success ? parsed.data : null;
}
function readPersistedModel(): string | null {
  const v = lsGet(LS_KEY_PENDING_MODEL);
  if (v === null) return null;
  if (v.length === 0 || v.length > PENDING_MODEL_MAX_LEN) return null;
  return v;
}

function readPersistedMascotMode(): MascotMode {
  const mode = lsGet(LS_KEY_MASCOT_MODE);
  if (mode !== null && (MASCOT_MODE_VALUES as readonly string[]).includes(mode)) {
    return mode as MascotMode;
  }
  return lsGet(LS_KEY_MASCOT_ENABLED) === '0' ? 'off' : 'legacy';
}

function persistMascotMode(mode: MascotMode): void {
  lsSet(LS_KEY_MASCOT_MODE, mode);
  lsSet(LS_KEY_MASCOT_ENABLED, mode === 'off' ? '0' : '1');
}

function nextMascotMode(mode: MascotMode): MascotMode {
  if (mode === 'legacy') return 'sprite';
  if (mode === 'sprite') return 'off';
  return 'legacy';
}

/**
 * 旧版本存在 localStorage 的项目拖排顺序 (canonProjectRoot 路径数组)。现在顺序存于
 * projects.json，这里只作一次性迁移来源（见 projectOrderSync.ts）。
 * 坏值 (非 JSON / 非数组 / 元素非 string / 超 256 项) 一律返空。
 */
export function readLegacyProjectOrder(): readonly string[] {
  const raw = lsGet('kodax-space.projectOrder');
  if (raw === null) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.length > 256) return [];
    const out: string[] = [];
    for (const p of parsed) {
      if (typeof p !== 'string' || p.length === 0 || p.length > 4096) continue;
      out.push(p);
    }
    return out;
  } catch {
    return [];
  }
}

export function clearLegacyProjectOrder(): void {
  lsSet('kodax-space.projectOrder', null);
}

/** F040: 从 localStorage 读 expanded projects map。坏值（非 object / 非 boolean） 一律返空。
 *  v0.1.5：接受 true/false 两种用户显式选择；缺省值（map 里没有）= 走默认。
 *  v0.1.4 旧 LS 数据只有 true 值仍然 forward-compatible（true=展开，跟原语义一致）。 */
function readPersistedExpandedProjects(): Record<string, boolean> {
  const raw = lsGet(LS_KEY_EXPANDED_PROJECTS);
  if (raw === null) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(parsed)) {
      // 接 true / false；防 LS 被改成奇怪 shape
      if (typeof v !== 'boolean') continue;
      if (typeof k !== 'string' || k.length === 0 || k.length >= 4096) continue;
      out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function setSessionFlagValue(
  flags: SessionFlagsById,
  sessionId: string,
  flag: SessionFlagName,
  value: boolean,
): SessionFlagsById {
  const cur = flags[sessionId] ?? {};
  if (Boolean(cur[flag]) === value) return flags;
  const next = { ...cur, [flag]: value };
  if (next.pinnedAt === undefined && next.archivedAt === undefined && !next.unread) {
    const { [sessionId]: _drop, ...rest } = flags;
    return rest;
  }
  return { ...flags, [sessionId]: next };
}

function readPersistedErrorSeenRunIds(): Readonly<Record<string, readonly string[]>> {
  const raw = lsGet(LS_KEY_ERROR_SEEN_RUN_IDS);
  if (raw === null) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const entries: Array<[string, readonly string[]]> = [];
    for (const [sessionId, value] of Object.entries(parsed)) {
      if (sessionId.length === 0 || sessionId.length > 256 || !Array.isArray(value)) continue;
      const runIds = value
        .filter((runId): runId is string => typeof runId === 'string' && runId.length <= 256)
        .slice(-16);
      if (runIds.length > 0) entries.push([sessionId, [...new Set(runIds)]]);
    }
    return Object.fromEntries(entries.slice(-MAX_PERSISTED_ERROR_SEEN_SESSIONS));
  } catch {
    return {};
  }
}

function persistErrorSeenRunIds(seenBySession: Readonly<Record<string, readonly string[]>>): void {
  const entries = Object.entries(seenBySession)
    .filter((entry) => entry[1].length > 0)
    .slice(-MAX_PERSISTED_ERROR_SEEN_SESSIONS);
  lsSet(
    LS_KEY_ERROR_SEEN_RUN_IDS,
    entries.length > 0 ? JSON.stringify(Object.fromEntries(entries)) : null,
  );
}

interface SeenTerminalErrorPatch {
  readonly errorSeenRunIdBySession?: Readonly<Record<string, string>>;
  readonly errorSeenRunIdsBySession?: Readonly<Record<string, readonly string[]>>;
  readonly persist: Readonly<Record<string, readonly string[]>> | null;
}

function acknowledgeSeenTerminalErrors(
  state: AppState,
  sessionIds: readonly string[],
  projection?: {
    readonly connection: SpaceCoderConnectionProjectionT;
    readonly profile: SpaceRuntimeProfileProjectionT | null;
    readonly liveBySession: Readonly<Record<string, SpaceSessionLiveProjectionT | undefined>>;
  },
): SeenTerminalErrorPatch {
  const runtime = projection ?? {
    connection: state.runtimeConnection,
    profile: state.runtimeProfile,
    liveBySession: state.liveProjectionBySession,
  };
  let nextSeenId = state.errorSeenRunIdBySession;
  let nextSeenIds = state.errorSeenRunIdsBySession;
  for (const sessionId of sessionIds) {
    const liveRunId = runtime.liveBySession[sessionId]?.lastTerminalRun?.runId;
    const terminalRunIds = runtimeTerminalEvidenceCandidates(runtime, sessionId).map(
      (terminal) => terminal.runId,
    );
    if (liveRunId !== undefined) terminalRunIds.push(liveRunId);
    if (liveRunId !== undefined && nextSeenId[sessionId] !== liveRunId) {
      nextSeenId = { ...nextSeenId, [sessionId]: liveRunId };
    }
    if (terminalRunIds.length === 0) continue;
    const existing = nextSeenIds[sessionId] ?? [];
    const merged = [...existing, ...terminalRunIds]
      .filter((runId, index, all) => all.indexOf(runId) === index)
      .slice(-16);
    if (
      merged.length !== existing.length ||
      merged.some((runId, index) => runId !== existing[index])
    ) {
      nextSeenIds = { ...nextSeenIds, [sessionId]: merged };
    }
  }
  return {
    ...(nextSeenId !== state.errorSeenRunIdBySession
      ? { errorSeenRunIdBySession: nextSeenId }
      : {}),
    ...(nextSeenIds !== state.errorSeenRunIdsBySession
      ? { errorSeenRunIdsBySession: nextSeenIds }
      : {}),
    persist: nextSeenIds !== state.errorSeenRunIdsBySession ? nextSeenIds : null,
  };
}

function isSessionVisiblyOpen(state: AppState, sessionId: string): boolean {
  if (state.currentSessionId !== sessionId) return false;
  if (typeof document === 'undefined') return true;
  return !document.hidden && document.hasFocus();
}

/** A Run that newly ended leaves its reachable Session unread unless the Session is on screen. */
function markEndedRunsUnread(
  state: AppState,
  nextProfile: SpaceRuntimeProfileProjectionT | null,
): SessionFlagsById {
  const ended = newlyEndedRuns(state.runtimeProfile, nextProfile);
  if (ended.length === 0) return state.sessionFlags;
  const reachableIds = new Set(
    selectReachableSessions({
      sessions: state.sessions,
      projects: state.projects,
      sessionFlags: state.sessionFlags,
      welcomeDraftSessionId: state.welcomeDraftSessionId,
      currentSessionId: state.currentSessionId,
    }).map((session) => session.sessionId),
  );
  let flags = state.sessionFlags;
  for (const { sessionId } of ended) {
    if (
      reachableIds.has(sessionId) &&
      !isSessionVisiblyOpen(state, sessionId) &&
      state.sessionFlags[sessionId]?.archivedAt === undefined
    ) {
      flags = setSessionFlagValue(flags, sessionId, 'unread', true);
    }
  }
  return flags;
}

let rootContextReadingOrder = 0;

function nextRootContextReadingOrder(): number {
  rootContextReadingOrder += 1;
  return rootContextReadingOrder;
}

function lsGet(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function readOptInBoolean(raw: string | null): boolean {
  return raw === '1';
}

function lsSet(key: string, value: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // localStorage 不可用（隐私模式 / 配额满）—— 静默；store 仍能跑，只是不持久化
  }
}

// 模块加载时一次性算 IS_WIN, 跟 LeftSidebar `IS_WIN` 同源 (review MEDIUM-2)。
const IS_WIN_RENDERER = typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent);

// 2026-06: sidebar 宽度下限——拖到很窄时还能识别 icon + 一两个字符。
const SIDEBAR_WIDTH_MIN = 180;

/** 动态上限 = 窗口宽度的一半（用户 2026-06-15 指定）。窗口越宽，侧栏越能拉宽，但最多占一半。 */
export function sidebarWidthMax(): number {
  const w = typeof window !== 'undefined' && window.innerWidth ? window.innerWidth : 1440;
  return Math.max(SIDEBAR_WIDTH_MIN + 120, Math.round(w * 0.5));
}

/** Clamp a (finite) drag px to [MIN, dynamicMax]。拖动预览 + commit 共用，避免越界后回弹。 */
export function clampSidebarWidthPx(px: number): number {
  return Math.round(Math.min(sidebarWidthMax(), Math.max(SIDEBAR_WIDTH_MIN, px)));
}

// 只有非有限值(NaN — 如 localStorage 缺值)才退回 fallback；有限值一律 clamp 到边界
// 而不是弹回 default —— 否则用户拖过界一松手就跳回默认宽，看着像"拖不动"(用户复报 2026-06-15)。
function clampSidebarWidth(raw: number, fallback: number): number {
  if (!Number.isFinite(raw)) return fallback;
  return clampSidebarWidthPx(raw);
}

// F060：renderer 侧 workflowRuns 上限——长跑桌面 session 可能处理大量 run，无界增长会拖慢
// 每次涉及 workflowRuns 的 store 更新。与 main 侧 WorkflowController 的 MAX_ORIGINS 对齐。
// 超限时按插入序（JS 对象 string key 保序）淘汰最旧的；更新已存在 run 不改其插入位（不 churn）。
const MAX_WORKFLOW_RUNS = 500;
// F065：每个 run 保留的子 agent 活动条数上限（有界，防长跑无界增长）。
const MAX_ACTIVITY_PER_RUN = 40;
function capWorkflowRuns(runs: Record<string, WorkflowRunT>): Record<string, WorkflowRunT> {
  const keys = Object.keys(runs);
  if (keys.length <= MAX_WORKFLOW_RUNS) return runs;
  const trimmed: Record<string, WorkflowRunT> = {};
  for (const k of keys.slice(keys.length - MAX_WORKFLOW_RUNS)) trimmed[k] = runs[k]!;
  return trimmed;
}

function workflowRevisionsForRuns(
  runs: Readonly<Record<string, WorkflowRunT>>,
  previous: Readonly<Record<string, number>>,
  updatedIds: readonly string[],
  revision: number,
): Record<string, number> {
  const updated = new Set(updatedIds);
  return Object.fromEntries(
    Object.keys(runs).map((id) => [id, updated.has(id) ? revision : (previous[id] ?? 0)]),
  );
}

function nextLocalTranscriptSentAt(): number {
  const now = Date.now();
  const next = now > lastLocalTranscriptSentAt ? now : lastLocalTranscriptSentAt + 1;
  lastLocalTranscriptSentAt = next;
  return next;
}

/**
 * User/reply ownership is transcript-order based, not wall-clock based. A resumed in-flight
 * Session can expose a process-local `createdAt` later than a query that was submitted while its
 * history request was still settling. History reconstruction may therefore carry a later sort
 * timestamp than the newly appended query even though the query is logically last.
 *
 * Keep an explicitly supplied display time when it already preserves append order; otherwise
 * advance it just beyond the existing user stream. This is deliberately limited to user rows:
 * workflow/local notices still use their real timestamps for interleaving.
 */
function appendedUserMessageSentAt(
  userMessages: readonly UserMessage[],
  candidateSentAt?: number,
): number {
  let latestMessageSentAt = Number.NEGATIVE_INFINITY;
  for (const message of userMessages) {
    if (Number.isFinite(message.sentAt) && message.sentAt > latestMessageSentAt) {
      latestMessageSentAt = message.sentAt;
    }
  }
  const candidate =
    typeof candidateSentAt === 'number' && Number.isFinite(candidateSentAt)
      ? candidateSentAt
      : nextLocalTranscriptSentAt();
  const sentAt = Math.max(candidate, latestMessageSentAt + 1);
  lastLocalTranscriptSentAt = Math.max(lastLocalTranscriptSentAt, sentAt);
  return sentAt;
}

interface StrongUserTurnIdentity {
  readonly turnId: string;
  readonly turnUserOrdinal: number;
}

function createUserMessage(
  sessionId: string,
  content: string,
  sentAt?: number,
  identity?: StrongUserTurnIdentity,
  attachments?: readonly UserImageAttachment[],
  operationId?: string,
): UserMessage {
  return {
    id: `u_${sessionId}_${++userMessageCounter}`,
    content,
    sentAt: sentAt ?? nextLocalTranscriptSentAt(),
    ...(attachments && attachments.length > 0 ? { attachments } : {}),
    ...(identity ?? {}),
    ...(operationId !== undefined ? { operationId } : {}),
  };
}

function userMessageHasSettledSendAdmission(message: UserMessage): boolean {
  return (
    message.sendAdmissionSettled === true ||
    message.restoredFromHistory === true ||
    message.runtimeRunId !== undefined ||
    message.turnId !== undefined ||
    message.entryId !== undefined ||
    message.authoritativeEntryId !== undefined ||
    message.deliveryQueueId !== undefined ||
    message.sourceQueuedLocalId !== undefined
  );
}

function queuedMessageHasSettledSendAdmission(message: QueuedUserMessage): boolean {
  return (
    message.sendAdmissionSettled === true ||
    message.status !== 'pending-ack' ||
    message.queueId !== undefined
  );
}

interface SendOperationMessages {
  readonly users: readonly UserMessage[];
  readonly queued: readonly QueuedUserMessage[];
  readonly settledUser?: UserMessage;
  readonly settledQueued?: QueuedUserMessage;
  readonly provisionalUser?: UserMessage;
  readonly provisionalQueued?: QueuedUserMessage;
}

interface ExistingSendOperationOwner {
  readonly owner: LocalSendOperationMessage;
  readonly updatedUser?: UserMessage;
  readonly updatedQueued?: QueuedUserMessage;
}

function resolveSendOperationMessages(
  users: readonly UserMessage[],
  queued: readonly QueuedUserMessage[],
  operationId: string,
): SendOperationMessages {
  const matchingUsers = users.filter((message) => message.operationId === operationId);
  const matchingQueued = queued.filter((message) => message.operationId === operationId);
  return {
    users: matchingUsers,
    queued: matchingQueued,
    settledUser: matchingUsers.find(userMessageHasSettledSendAdmission),
    settledQueued: matchingQueued.find(queuedMessageHasSettledSendAdmission),
    provisionalUser: matchingUsers.find((message) => !userMessageHasSettledSendAdmission(message)),
    provisionalQueued: matchingQueued.find(
      (message) => !queuedMessageHasSettledSendAdmission(message),
    ),
  };
}

function refreshedSendOperationReservation(requestGeneration: number): SendOperationReservation {
  return { requestGeneration };
}

function existingSendOperationOwner(
  messages: SendOperationMessages,
  requestGeneration: number,
): ExistingSendOperationOwner | undefined {
  const settled = messages.settledUser ?? messages.settledQueued;
  if (settled !== undefined) return { owner: { kind: 'settled', id: settled.id } };
  if (messages.provisionalUser !== undefined) {
    const { sendFailedAmbiguously: _failed, ...user } = messages.provisionalUser;
    const updatedUser = {
      ...user,
      operationReservation: refreshedSendOperationReservation(requestGeneration),
    };
    return { owner: { kind: 'user', id: updatedUser.id }, updatedUser };
  }
  if (messages.provisionalQueued !== undefined) {
    const { sendFailedAmbiguously: _failed, ...queued } = messages.provisionalQueued;
    const updatedQueued = {
      ...queued,
      operationReservation: refreshedSendOperationReservation(requestGeneration),
    };
    return { owner: { kind: 'queued', id: updatedQueued.id }, updatedQueued };
  }
  return undefined;
}

/** Settles send operations; `observed` also records that the SDK product view now shows them. */
function settleSendOperationsPatch(
  state: Pick<AppState, 'userMessagesBySession' | 'queuedUserMessagesBySession'>,
  sessionId: string,
  operationIds: ReadonlySet<string>,
  observed: boolean,
): Pick<AppState, 'userMessagesBySession' | 'queuedUserMessagesBySession'> | null {
  const owns = (message: { readonly operationId?: string }): boolean =>
    message.operationId !== undefined && operationIds.has(message.operationId);
  const userPatch = {
    sendAdmissionSettled: true as const,
    ...(observed ? { productInputObserved: true as const } : {}),
  };
  let changed = false;
  const nextUsers = (state.userMessagesBySession[sessionId] ?? []).map((message) => {
    if (
      !owns(message) ||
      (message.sendAdmissionSettled && (!observed || message.productInputObserved))
    )
      return message;
    changed = true;
    return { ...message, ...userPatch };
  });
  const nextQueued = (state.queuedUserMessagesBySession[sessionId] ?? []).flatMap((message) => {
    if (!owns(message)) return [message];
    // The product view now shows this input as a turn; a queued row would only come back once
    // the input scrolls out of the bounded view.
    if (observed) {
      changed = true;
      return [];
    }
    if (message.sendAdmissionSettled) return [message];
    changed = true;
    return [{ ...message, sendAdmissionSettled: true as const }];
  });
  if (!changed) return null;
  return {
    userMessagesBySession: { ...state.userMessagesBySession, [sessionId]: nextUsers },
    queuedUserMessagesBySession: { ...state.queuedUserMessagesBySession, [sessionId]: nextQueued },
  };
}

function pendingSendCleanupPatch(
  state: Pick<AppState, 'pendingSendBySession' | 'pendingSendRuntimeBaselineBySession'>,
  sessionId: string,
  expectedGeneration: number,
): Partial<Pick<AppState, 'pendingSendBySession' | 'pendingSendRuntimeBaselineBySession'>> {
  if (
    !state.pendingSendBySession[sessionId] ||
    state.pendingSendRuntimeBaselineBySession[sessionId]?.requestGeneration !== expectedGeneration
  ) {
    return {};
  }
  const { [sessionId]: _pending, ...remainingPending } = state.pendingSendBySession;
  const { [sessionId]: _baseline, ...remainingBaselines } =
    state.pendingSendRuntimeBaselineBySession;
  return {
    pendingSendBySession: remainingPending,
    pendingSendRuntimeBaselineBySession: remainingBaselines,
  };
}

function existingSendOperationPatch(
  state: AppState,
  sessionId: string,
  existing: ExistingSendOperationOwner,
): Partial<AppState> {
  if (existing.updatedUser !== undefined) {
    return {
      userMessagesBySession: {
        ...state.userMessagesBySession,
        [sessionId]: (state.userMessagesBySession[sessionId] ?? []).map((message) =>
          message.id === existing.updatedUser?.id ? existing.updatedUser : message,
        ),
      },
    };
  }
  if (existing.updatedQueued !== undefined) {
    return {
      queuedUserMessagesBySession: {
        ...state.queuedUserMessagesBySession,
        [sessionId]: (state.queuedUserMessagesBySession[sessionId] ?? []).map((message) =>
          message.id === existing.updatedQueued?.id ? existing.updatedQueued : message,
        ),
      },
    };
  }
  return {};
}

function createReservedQueuedMessage(
  sessionId: string,
  input: ReserveSendOperationInput,
): QueuedUserMessage {
  return {
    id: `qu_${sessionId}_${++queuedUserMessageCounter}`,
    content: input.content,
    matchContent: input.matchContent ?? input.content,
    ...(input.attachments && input.attachments.length > 0
      ? { attachments: input.attachments }
      : {}),
    queueMode: input.queueMode,
    operationId: input.operationId,
    operationReservation: {
      requestGeneration: input.requestGeneration,
    },
    status: 'pending-ack',
    sentAt: input.sentAt ?? Date.now(),
  };
}

function createReservedUserMessage(
  sessionId: string,
  input: ReserveSendOperationInput,
  users: readonly UserMessage[],
): UserMessage {
  return {
    ...createUserMessage(
      sessionId,
      input.content,
      appendedUserMessageSentAt(users, input.sentAt),
      undefined,
      input.attachments,
      input.operationId,
    ),
    operationReservation: {
      requestGeneration: input.requestGeneration,
    },
  };
}

function settledSendOperationPatch(
  state: AppState,
  sessionId: string,
  operationId: string,
  messages: SendOperationMessages,
  pendingPatch: Partial<AppState>,
): Partial<AppState> {
  const removedUserIds = messages.users
    .filter((message) => !userMessageHasSettledSendAdmission(message))
    .map((message) => message.id);
  const removedUserIdSet = new Set(removedUserIds);
  return {
    ...pendingPatch,
    userMessagesBySession: {
      ...state.userMessagesBySession,
      [sessionId]: (state.userMessagesBySession[sessionId] ?? []).filter(
        (message) => !removedUserIdSet.has(message.id),
      ),
    },
    queuedUserMessagesBySession: {
      ...state.queuedUserMessagesBySession,
      [sessionId]: (state.queuedUserMessagesBySession[sessionId] ?? []).filter(
        (message) =>
          message.operationId !== operationId || queuedMessageHasSettledSendAdmission(message),
      ),
    },
  };
}

/**
 * Keeps the owner, so an exact retry or a late Runtime projection reuses its identity, but hides
 * it: the draft is back in the composer and the Runtime may never have taken it.
 */
function ambiguousSendFailurePatch(
  state: AppState,
  sessionId: string,
  provisional: UserMessage | QueuedUserMessage,
  isUser: boolean,
  pendingPatch: Partial<AppState>,
): Partial<AppState> {
  const mark = <T extends { readonly id: string }>(messages: readonly T[]): T[] =>
    messages.map((message) =>
      message.id === provisional.id
        ? { ...message, sendFailedAmbiguously: true as const }
        : message,
    );
  return isUser
    ? {
        ...pendingPatch,
        userMessagesBySession: {
          ...state.userMessagesBySession,
          [sessionId]: mark(state.userMessagesBySession[sessionId] ?? []),
        },
      }
    : {
        ...pendingPatch,
        queuedUserMessagesBySession: {
          ...state.queuedUserMessagesBySession,
          [sessionId]: mark(state.queuedUserMessagesBySession[sessionId] ?? []),
        },
      };
}

function removeProvisionalSendOperationPatch(
  state: AppState,
  sessionId: string,
  provisional: UserMessage | QueuedUserMessage,
  removesUser: boolean,
  pendingPatch: Partial<AppState>,
): Partial<AppState> {
  return {
    ...pendingPatch,
    userMessagesBySession: {
      ...state.userMessagesBySession,
      [sessionId]: removesUser
        ? (state.userMessagesBySession[sessionId] ?? []).filter(
            (message) => message.id !== provisional.id,
          )
        : (state.userMessagesBySession[sessionId] ?? []),
    },
    queuedUserMessagesBySession: {
      ...state.queuedUserMessagesBySession,
      [sessionId]: removesUser
        ? (state.queuedUserMessagesBySession[sessionId] ?? [])
        : (state.queuedUserMessagesBySession[sessionId] ?? []).filter(
            (message) => message.id !== provisional.id,
          ),
    },
  };
}

function pendingSendRuntimeBaseline(
  state: Pick<AppState, 'runtimeConnection' | 'runtimeProfile' | 'liveProjectionBySession'>,
  sessionId: string,
  requestGeneration: number,
): PendingSendRuntimeBaseline {
  if (
    !runtimeConnectionHasFreshLiveAuthority(state.runtimeConnection) ||
    state.runtimeConnection.runtimeId === undefined
  ) {
    return { requestGeneration, startedAt: Date.now(), liveCursorSeq: -1, profileCursorSeq: -1 };
  }
  const runtimeId = state.runtimeConnection.runtimeId;
  const live = state.liveProjectionBySession[sessionId];
  const currentLive =
    live?.cursor.runtimeId === runtimeId &&
    (live.cursor.sessionId === undefined || live.cursor.sessionId === sessionId)
      ? live
      : undefined;
  const liveSeq = currentLive?.cursor.seq ?? -1;
  const profile =
    state.runtimeProfile?.connection.runtimeId === runtimeId ? state.runtimeProfile : null;
  const profileSeq = profile?.cursor?.runtimeId === runtimeId ? profile.cursor.seq : -1;
  return {
    requestGeneration,
    startedAt: Date.now(),
    runtimeId,
    liveCursorSeq: liveSeq,
    profileCursorSeq: profileSeq,
    ...(currentLive?.cursor.sessionId !== undefined
      ? { liveCursorSessionId: currentLive.cursor.sessionId }
      : {}),
    ...(currentLive?.cursor.journalEpoch !== undefined
      ? { liveCursorJournalEpoch: currentLive.cursor.journalEpoch }
      : {}),
  };
}

function liveProjectionClearsPendingSend(
  projection: SpaceSessionLiveProjectionT,
  baseline: PendingSendRuntimeBaseline | undefined,
): boolean {
  const sameKnownLiveLineage =
    baseline?.liveCursorSessionId === undefined ||
    baseline.liveCursorJournalEpoch === undefined ||
    projection.cursor.sessionId === undefined ||
    projection.cursor.journalEpoch === undefined ||
    (projection.cursor.sessionId === baseline.liveCursorSessionId &&
      projection.cursor.journalEpoch === baseline.liveCursorJournalEpoch);
  if (
    baseline?.acceptedRunId === undefined ||
    (baseline.runtimeId !== undefined && projection.cursor.runtimeId !== baseline.runtimeId) ||
    (projection.cursor.sessionId !== undefined &&
      projection.cursor.sessionId !== projection.sessionId) ||
    (sameKnownLiveLineage && projection.cursor.seq <= baseline.liveCursorSeq)
  ) {
    return false;
  }
  if (projection.activeRun?.runId === baseline.acceptedRunId) return true;
  if (projection.queuedRuns.some((run) => run.runId === baseline.acceptedRunId)) return true;
  const terminal = projection.lastTerminalRun;
  return terminal?.runId === baseline.acceptedRunId;
}

function runtimeProfileClearsPendingSend(
  profile: SpaceRuntimeProfileProjectionT | null,
  sessionId: string,
  baseline: PendingSendRuntimeBaseline | undefined,
): boolean {
  if (
    baseline?.acceptedRunId === undefined ||
    profile?.cursor === undefined ||
    (baseline.runtimeId !== undefined && profile.cursor.runtimeId !== baseline.runtimeId) ||
    profile.cursor.seq <= baseline.profileCursorSeq
  ) {
    return false;
  }
  const session = profile.sessions.find((candidate) => candidate.sessionId === sessionId);
  return (
    session?.activeRun?.runId === baseline.acceptedRunId ||
    session?.queuedRuns.some((run) => run.runId === baseline.acceptedRunId) === true ||
    session?.lastTerminalRun?.runId === baseline.acceptedRunId
  );
}

function acknowledgedPendingSendAlreadyObserved(
  state: Pick<AppState, 'runtimeProfile' | 'liveProjectionBySession'>,
  sessionId: string,
  baseline: PendingSendRuntimeBaseline,
): boolean {
  const live = state.liveProjectionBySession[sessionId];
  return (
    (live !== undefined && liveProjectionClearsPendingSend(live, baseline)) ||
    runtimeProfileClearsPendingSend(state.runtimeProfile, sessionId, baseline)
  );
}

function knownProjectionRunTurnId(
  projection: SpaceSessionLiveProjectionT,
  runId: string,
): string | undefined {
  if (projection.activeRun?.runId === runId && projection.activeRun.turnId !== undefined) {
    return projection.activeRun.turnId;
  }
  const queued = projection.queuedRuns.find(
    (run) => run.runId === runId && run.turnId !== undefined,
  );
  if (queued?.turnId !== undefined) return queued.turnId;
  if (
    projection.lastTerminalRun?.runId === runId &&
    projection.lastTerminalRun.turnId !== undefined
  ) {
    return projection.lastTerminalRun.turnId;
  }
  return undefined;
}

function preserveKnownProjectionRunTurnIdentity(
  current: SpaceSessionLiveProjectionT | undefined,
  incoming: SpaceSessionLiveProjectionT,
): SpaceSessionLiveProjectionT {
  if (current === undefined || current.cursor.runtimeId !== incoming.cursor.runtimeId)
    return incoming;
  const activeTurnId =
    incoming.activeRun === undefined || incoming.activeRun.turnId !== undefined
      ? undefined
      : knownProjectionRunTurnId(current, incoming.activeRun.runId);
  const terminalTurnId =
    incoming.lastTerminalRun === undefined || incoming.lastTerminalRun.turnId !== undefined
      ? undefined
      : knownProjectionRunTurnId(current, incoming.lastTerminalRun.runId);
  let queuedRunsChanged = false;
  const queuedRuns = incoming.queuedRuns.map((run) => {
    const knownTurnId = knownProjectionRunTurnId(current, run.runId);
    if (run.turnId !== undefined || knownTurnId === undefined) return run;
    queuedRunsChanged = true;
    return { ...run, turnId: knownTurnId };
  });
  const activeRun =
    incoming.activeRun !== undefined &&
    activeTurnId !== undefined &&
    activeTurnId !== incoming.activeRun.turnId
      ? { ...incoming.activeRun, turnId: activeTurnId }
      : incoming.activeRun;
  const lastTerminalRun =
    incoming.lastTerminalRun !== undefined &&
    terminalTurnId !== undefined &&
    terminalTurnId !== incoming.lastTerminalRun.turnId
      ? { ...incoming.lastTerminalRun, turnId: terminalTurnId }
      : incoming.lastTerminalRun;
  if (
    activeRun === incoming.activeRun &&
    lastTerminalRun === incoming.lastTerminalRun &&
    !queuedRunsChanged
  ) {
    return incoming;
  }
  return { ...incoming, activeRun, queuedRuns, lastTerminalRun };
}

/** Deterministically claim a lost-ACK optimistic user message when a live run
 *  projection carries the same send operationId in its origin. This replaces
 *  positional matching for the exact-send recovery shape. */
function claimUserMessagesByOriginOperation(
  users: readonly UserMessage[],
  projection: SpaceSessionLiveProjectionT,
): readonly UserMessage[] {
  const runs = [projection.activeRun, projection.lastTerminalRun, ...projection.queuedRuns];
  let next: UserMessage[] | undefined;
  for (const run of runs) {
    if (run?.originOperationId === undefined) continue;
    for (let index = 0; index < users.length; index += 1) {
      // Read through the accumulated result so two runs sharing one operationId
      // cannot overwrite each other's claim within a single projection pass.
      const message = (next ?? users)[index]!;
      if (
        message.operationId !== run.originOperationId ||
        message.restoredFromHistory === true ||
        message.runtimeRunId !== undefined ||
        message.turnId !== undefined
      ) {
        continue;
      }
      (next ??= users.slice())[index] = { ...message, runtimeRunId: run.runId };
    }
  }
  return next ?? users;
}

function normalizeLocalNoticeOptions(options?: number | LocalNoticeOptions): LocalNoticeOptions {
  if (typeof options === 'number') return { sentAt: options };
  return options ?? {};
}

function defaultLocalNoticeVariant(content: string): 'echo' | 'output' {
  return content.trimStart().startsWith('/') ? 'echo' : 'output';
}

function randomLocalNoticeSuffix(): string {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    return cryptoObj.randomUUID();
  }
  return Math.random().toString(36).slice(2, 10);
}

function createLocalNotice(
  content: string,
  options?: number | LocalNoticeOptions,
): LocalNoticeMessage {
  const normalized = normalizeLocalNoticeOptions(options);
  const sentAt = normalized.sentAt ?? nextLocalTranscriptSentAt();
  lastLocalTranscriptSentAt = Math.max(lastLocalTranscriptSentAt, sentAt);
  return {
    id: `ln_${sentAt}_${++localNoticeCounter}_${randomLocalNoticeSuffix()}`,
    content,
    sentAt,
    variant: normalized.variant ?? defaultLocalNoticeVariant(content),
    ...(normalized.marker !== undefined ? { marker: normalized.marker } : {}),
  };
}

function mergeLocalNotices(
  buckets: readonly (readonly LocalNoticeMessage[])[],
  requiredNoticeId?: string,
): readonly LocalNoticeMessage[] {
  const byId = new Map<string, LocalNoticeMessage>();
  for (const bucket of buckets) {
    for (const notice of bucket) byId.set(notice.id, notice);
  }
  const sorted = [...byId.values()].sort((a, b) => a.sentAt - b.sentAt || a.id.localeCompare(b.id));
  if (sorted.length <= MAX_LOCAL_NOTICES_PER_SESSION) return sorted;
  const newest = sorted.slice(-MAX_LOCAL_NOTICES_PER_SESSION);
  if (requiredNoticeId === undefined || newest.some((notice) => notice.id === requiredNoticeId)) {
    return newest;
  }
  const required = byId.get(requiredNoticeId);
  if (required === undefined) return newest;
  return [required, ...sorted.slice(sorted.length - (MAX_LOCAL_NOTICES_PER_SESSION - 1))].sort(
    (a, b) => a.sentAt - b.sentAt || a.id.localeCompare(b.id),
  );
}

interface LocalNoticeIpcBridge {
  invoke(
    channel: 'session.localNotice.append',
    payload: { readonly sessionId: string; readonly notice: LocalNoticeMessage },
  ): Promise<{ readonly ok: boolean }>;
  invoke(
    channel: 'session.localNotice.replace',
    payload: { readonly sessionId: string; readonly notices: readonly LocalNoticeMessage[] },
  ): Promise<{ readonly ok: boolean }>;
}

function getLocalNoticeBridge(): LocalNoticeIpcBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as Window & { readonly kodaxSpace?: LocalNoticeIpcBridge }).kodaxSpace;
}

const localNoticePersistenceFailures = new Set<string>();
const failedLocalNoticeAppends = new Map<string, Map<string, LocalNoticeMessage>>();
const failedLocalNoticeAppendNeedsReconcile = new Set<string>();
const failedLocalNoticeReplaces = new Set<string>();
const localNoticeRetryInFlight = new Map<string, Promise<void>>();
let localNoticePersistenceFailureToastId: string | null = null;
const MAX_FAILED_LOCAL_NOTICE_BYTES = 8 * 1024 * 1024;

function reportLocalNoticePersistenceFailure(sessionId: string): void {
  console.error('[local-notice] durable persistence failed');
  localNoticePersistenceFailures.add(sessionId);
  const currentToastExists = useToastStore
    .getState()
    .toasts.some((toast) => toast.id === localNoticePersistenceFailureToastId);
  if (currentToastExists) return;
  pushToast(translateMessage('session.localNoticePersistenceFailed'), 'error', 0);
  localNoticePersistenceFailureToastId = useToastStore.getState().toasts.at(-1)?.id ?? null;
}

function clearLocalNoticePersistenceFailure(sessionId: string): void {
  localNoticePersistenceFailures.delete(sessionId);
  if (localNoticePersistenceFailures.size > 0) return;
  if (localNoticePersistenceFailureToastId !== null) {
    useToastStore.getState().dismiss(localNoticePersistenceFailureToastId);
  }
  localNoticePersistenceFailureToastId = null;
}

function recordLocalNoticeAppendFailure(sessionId: string, notice: LocalNoticeMessage): void {
  const current = failedLocalNoticeAppends.get(sessionId);
  const countBounded = mergeLocalNotices(
    [current ? [...current.values()] : [], [notice]],
    notice.id,
  );
  const encoded = new Map(
    countBounded.map((candidate) => [
      candidate.id,
      new TextEncoder().encode(JSON.stringify(candidate)).byteLength,
    ]),
  );
  const requiredBytes = encoded.get(notice.id);
  if (requiredBytes === undefined || requiredBytes > MAX_FAILED_LOCAL_NOTICE_BYTES) {
    // No bounded exact payload can be retried. Keep the warning latched until an explicit full
    // replace/reconcile succeeds; never retain an unbounded body merely to clear a toast.
    failedLocalNoticeAppendNeedsReconcile.add(sessionId);
  } else {
    const retainedIds = new Set<string>([notice.id]);
    let retainedBytes = requiredBytes;
    for (let index = countBounded.length - 1; index >= 0; index -= 1) {
      const candidate = countBounded[index]!;
      if (retainedIds.has(candidate.id)) continue;
      const candidateBytes = encoded.get(candidate.id)! + 1;
      if (retainedBytes + candidateBytes > MAX_FAILED_LOCAL_NOTICE_BYTES) break;
      retainedIds.add(candidate.id);
      retainedBytes += candidateBytes;
    }
    failedLocalNoticeAppends.set(
      sessionId,
      new Map(
        countBounded
          .filter((candidate) => retainedIds.has(candidate.id))
          .map((candidate) => [candidate.id, candidate]),
      ),
    );
  }
  reportLocalNoticePersistenceFailure(sessionId);
}

async function retryFailedLocalNoticeAppends(
  sessionId: string,
  bridge: LocalNoticeIpcBridge,
): Promise<void> {
  const inFlight = localNoticeRetryInFlight.get(sessionId);
  if (inFlight) return inFlight;
  const pending = failedLocalNoticeAppends.get(sessionId);
  if (!pending || pending.size === 0) {
    if (
      !failedLocalNoticeReplaces.has(sessionId) &&
      !failedLocalNoticeAppendNeedsReconcile.has(sessionId)
    ) {
      clearLocalNoticePersistenceFailure(sessionId);
    }
    return;
  }

  const retry = (async () => {
    // The main-side store dedupes by notice id, so replaying the exact failed payload is
    // idempotent even if an IPC acknowledgement was lost after the durable write.
    for (const [noticeId, notice] of [...pending.entries()]) {
      try {
        const result = await bridge.invoke('session.localNotice.append', { sessionId, notice });
        if (!result.ok) {
          reportLocalNoticePersistenceFailure(sessionId);
          continue;
        }
        pending.delete(noticeId);
      } catch {
        reportLocalNoticePersistenceFailure(sessionId);
      }
    }
    if (pending.size === 0 && failedLocalNoticeAppends.get(sessionId) === pending) {
      failedLocalNoticeAppends.delete(sessionId);
    }
    const remaining = failedLocalNoticeAppends.get(sessionId);
    if (
      (!remaining || remaining.size === 0) &&
      !failedLocalNoticeReplaces.has(sessionId) &&
      !failedLocalNoticeAppendNeedsReconcile.has(sessionId)
    ) {
      clearLocalNoticePersistenceFailure(sessionId);
    }
  })();
  localNoticeRetryInFlight.set(sessionId, retry);
  try {
    await retry;
  } finally {
    localNoticeRetryInFlight.delete(sessionId);
  }
}

async function persistLocalNoticeAppend(
  sessionId: string,
  notice: LocalNoticeMessage,
): Promise<void> {
  const bridge = getLocalNoticeBridge();
  if (!bridge) return;
  await bridge
    .invoke('session.localNotice.append', { sessionId, notice })
    .then(async (result) => {
      if (!result.ok) recordLocalNoticeAppendFailure(sessionId, notice);
      else await retryFailedLocalNoticeAppends(sessionId, bridge);
    })
    .catch(() => recordLocalNoticeAppendFailure(sessionId, notice));
  // A rejected echo can itself have raced the older retry's writer.
  await localNoticeRetryInFlight.get(sessionId);
}

function persistLocalNoticeReplace(
  sessionId: string,
  notices: readonly LocalNoticeMessage[],
): void {
  const bridge = getLocalNoticeBridge();
  if (!bridge) return;
  void bridge
    .invoke('session.localNotice.replace', { sessionId, notices })
    .then((result) => {
      if (!result.ok) {
        failedLocalNoticeReplaces.add(sessionId);
        reportLocalNoticePersistenceFailure(sessionId);
        return;
      }
      failedLocalNoticeReplaces.delete(sessionId);
      failedLocalNoticeAppends.delete(sessionId);
      failedLocalNoticeAppendNeedsReconcile.delete(sessionId);
      clearLocalNoticePersistenceFailure(sessionId);
    })
    .catch(() => {
      failedLocalNoticeReplaces.add(sessionId);
      reportLocalNoticePersistenceFailure(sessionId);
    });
}

interface RuntimeQueuedInputReconciliation {
  readonly userMessages: UserMessage[];
  readonly queuedMessages: QueuedUserMessage[];
}

function queuedMessageFromUserOwner(
  owner: UserMessage,
  input: RuntimeQueuedInputProjection,
  queueMode: QueuedUserMessage['queueMode'],
): QueuedUserMessage {
  return {
    id: owner.id,
    content: owner.content,
    matchContent: input.contentPreview ?? owner.content,
    ...(owner.attachments !== undefined ? { attachments: owner.attachments } : {}),
    queueId: input.inputId,
    queueMode,
    operationId: input.originOperationId,
    ...(owner.operationReservation !== undefined
      ? { operationReservation: owner.operationReservation }
      : {}),
    status: 'queued',
    sentAt: owner.sentAt,
  };
}

function reconcileRuntimeQueuedMessages(
  currentUsers: readonly UserMessage[],
  currentQueued: readonly QueuedUserMessage[],
  projection: SpaceSessionLiveProjectionT,
): RuntimeQueuedInputReconciliation {
  let nextUsers = [...currentUsers];
  let nextQueued = [...currentQueued];
  for (const input of projection.queuedInputs) {
    if (input.state !== 'queued' && input.state !== 'delivering') continue;
    const queueMode = input.delivery === 'after-turn' ? 'after-turn' : 'interrupt';
    const operationOwnerIndex =
      input.originOperationId === undefined
        ? -1
        : nextUsers.findIndex((message) => message.operationId === input.originOperationId);
    const operationOwner = operationOwnerIndex === -1 ? undefined : nextUsers[operationOwnerIndex];
    const matchingIndexes = nextQueued.flatMap((entry, index) =>
      (entry.queueMode === queueMode && entry.queueId === input.inputId) ||
      (input.originOperationId !== undefined && entry.operationId === input.originOperationId)
        ? [index]
        : [],
    );
    if (operationOwner !== undefined && userMessageHasSettledSendAdmission(operationOwner)) {
      const matched = new Set(matchingIndexes);
      nextQueued = nextQueued.filter((_entry, index) => !matched.has(index));
      continue;
    }
    const migratedOwner =
      operationOwner === undefined
        ? undefined
        : queuedMessageFromUserOwner(operationOwner, input, queueMode);
    if (operationOwnerIndex !== -1) nextUsers.splice(operationOwnerIndex, 1);
    if (matchingIndexes.length > 0 || migratedOwner !== undefined) {
      const preferredIndex =
        matchingIndexes.find((index) => !nextQueued[index]!.id.startsWith('runtime-queue:')) ??
        matchingIndexes[0]!;
      const existing = migratedOwner ?? nextQueued[preferredIndex]!;
      const failed = matchingIndexes
        .map((index) => nextQueued[index]!)
        .find((entry) => entry.status === 'failed');
      const merged: QueuedUserMessage = {
        ...existing,
        queueId: input.inputId,
        queueMode,
        ...(existing.operationId !== undefined
          ? { operationId: existing.operationId }
          : input.originOperationId !== undefined
            ? { operationId: input.originOperationId }
            : {}),
        admissionError: input.admissionError,
        ...('recovery' in existing || input.recovery !== undefined
          ? { recovery: input.recovery }
          : {}),
        status: failed ? 'failed' : 'queued',
      };
      const insertionIndex =
        matchingIndexes.length === 0 ? nextQueued.length : Math.min(...matchingIndexes);
      const matched = new Set(matchingIndexes);
      nextQueued = nextQueued.filter((_entry, index) => !matched.has(index));
      nextQueued.splice(insertionIndex, 0, merged);
      continue;
    }
    const content = input.contentPreview ?? '';
    nextQueued.push({
      id: `runtime-queue:${input.delivery}:${input.inputId}`,
      queueId: input.inputId,
      ...(input.originOperationId !== undefined ? { operationId: input.originOperationId } : {}),
      content,
      matchContent: content,
      ...(input.admissionError ? { admissionError: input.admissionError } : {}),
      ...(input.recovery !== undefined ? { recovery: input.recovery } : {}),
      queueMode,
      status: 'queued',
      sentAt: input.createdAt,
    });
  }
  return { userMessages: nextUsers, queuedMessages: nextQueued };
}

interface StartedQueueTarget {
  readonly queueId: string;
  readonly queueMode: QueuedUserMessage['queueMode'];
  readonly operationId: string | undefined;
  readonly runId: string | undefined;
}

/** A delivered interrupt proves the Runtime took an owner whose send ACK was lost. */
function stampDeliveredOwners(
  users: readonly UserMessage[],
  delivered: readonly StartedQueueTarget[],
): UserMessage[] {
  const next = [...users];
  for (const target of delivered) {
    const index = next.findIndex(
      (user) =>
        target.operationId !== undefined &&
        user.operationId === target.operationId &&
        user.deliveryQueueId === undefined,
    );
    if (index < 0) continue;
    next[index] = {
      ...next[index]!,
      deliveryQueueId: target.queueId,
      deliveryQueueMode: target.queueMode,
      ...(target.runId !== undefined ? { runtimeRunId: target.runId } : {}),
    };
  }
  return next;
}

/**
 * Started after-turn Runs and delivered interrupts leave the queue. Their bubble stays as a
 * provisional user row until the Product view carries the input under the same operationId.
 */
function retireStartedQueuedInputs(
  users: readonly UserMessage[],
  queued: readonly QueuedUserMessage[],
  projection: SpaceSessionLiveProjectionT,
): RuntimeQueuedInputReconciliation {
  const started = [projection.activeRun, projection.lastTerminalRun].flatMap((run) =>
    run === undefined
      ? []
      : [
          {
            queueId: run.runId,
            queueMode: 'after-turn' as const,
            operationId: run.originOperationId,
            runId: run.runId,
          },
        ],
  );
  const delivered = projection.queuedInputs.flatMap((input) =>
    input.delivery === 'interrupt' && input.state === 'delivered'
      ? [
          {
            queueId: input.inputId,
            queueMode: 'interrupt' as const,
            operationId: input.originOperationId,
            runId: input.runId,
          },
        ]
      : [],
  );
  let nextUsers = stampDeliveredOwners(users, delivered);
  let nextQueued = [...queued];
  for (const target of [...started, ...delivered]) {
    const matches = nextQueued.filter(
      (entry) =>
        entry.queueMode === target.queueMode &&
        (entry.queueId === target.queueId ||
          (target.operationId !== undefined && entry.operationId === target.operationId)),
    );
    if (matches.length === 0) continue;
    const matchedIds = new Set(matches.map((entry) => entry.id));
    nextQueued = nextQueued.filter((entry) => !matchedIds.has(entry.id));
    const entry = matches.find((candidate) => !candidate.id.startsWith('runtime-queue:'))!;
    const operationId = entry?.operationId ?? target.operationId;
    if (entry === undefined || operationId === undefined) continue;
    if (nextUsers.some((user) => user.operationId === operationId)) continue;
    nextUsers = [
      ...nextUsers,
      {
        id: entry.id,
        content: entry.content,
        sentAt: entry.sentAt,
        ...(entry.attachments !== undefined ? { attachments: entry.attachments } : {}),
        operationId,
        ...(entry.operationReservation !== undefined
          ? { operationReservation: entry.operationReservation }
          : {}),
        ...(target.runId !== undefined ? { runtimeRunId: target.runId } : {}),
        deliveryQueueId: target.queueId,
        deliveryQueueMode: target.queueMode,
        sourceQueuedLocalId: entry.id,
      },
    ];
  }
  const usersUnchanged =
    nextUsers.length === users.length && nextUsers.every((user, index) => user === users[index]);
  return usersUnchanged && nextQueued.length === queued.length
    ? { userMessages: users as UserMessage[], queuedMessages: nextQueued }
    : { userMessages: nextUsers, queuedMessages: nextQueued };
}

/** Queue bubbles follow the live projection; a Run identity also claims its own send. */
function reconcileLiveInputs(
  users: readonly UserMessage[],
  queued: readonly QueuedUserMessage[],
  projection: SpaceSessionLiveProjectionT,
  appliesRunIdentity: boolean,
): { readonly userMessages: readonly UserMessage[]; readonly queuedMessages: QueuedUserMessage[] } {
  const pending = reconcileRuntimeQueuedMessages(users, queued, projection);
  const started = retireStartedQueuedInputs(
    pending.userMessages,
    pending.queuedMessages,
    projection,
  );
  const userMessages = appliesRunIdentity
    ? claimUserMessagesByOriginOperation(started.userMessages, projection)
    : started.userMessages;
  const unchanged =
    userMessages.length === users.length &&
    userMessages.every((user, index) => user === users[index]);
  return { userMessages: unchanged ? users : userMessages, queuedMessages: started.queuedMessages };
}

interface AcceptedQueuedMessageResolution {
  readonly target: QueuedUserMessage;
  readonly acceptedMode: QueuedUserMessage['queueMode'];
  readonly accepted: QueuedUserMessage;
  readonly remaining: QueuedUserMessage[];
  readonly insertionIndex: number;
}

function resolveAcceptedQueuedMessage(
  bucket: readonly QueuedUserMessage[],
  localId: string,
  queueId: string | undefined,
  queueMode: QueuedUserMessage['queueMode'] | undefined,
): AcceptedQueuedMessageResolution | undefined {
  const target = bucket.find((entry) => entry.id === localId);
  if (!target) return undefined;
  const acceptedMode = queueMode ?? target.queueMode;
  const matchingIndexes = bucket.flatMap((entry, index) =>
    entry.id === localId ||
    (entry.queueMode === acceptedMode && queueId !== undefined && entry.queueId === queueId) ||
    (target.operationId !== undefined && entry.operationId === target.operationId)
      ? [index]
      : [],
  );
  const failed = matchingIndexes
    .map((index) => bucket[index]!)
    .find((entry) => entry.status === 'failed');
  const matched = new Set(matchingIndexes);
  return {
    target,
    acceptedMode,
    accepted: {
      ...target,
      ...(queueId !== undefined ? { queueId } : {}),
      queueMode: acceptedMode,
      status: failed ? 'failed' : 'queued',
    },
    remaining: bucket.filter((_entry, index) => !matched.has(index)),
    insertionIndex: Math.min(...matchingIndexes),
  };
}

type RuntimeQueuedInputProjection = SpaceSessionLiveProjectionT['queuedInputs'][number];

const initialMascotMode = readPersistedMascotMode();
const initialRuntimeProjectionState = createRuntimeProjectionState();

export const useAppStore = create<AppState>((set) => {
  return {
    projects: [],
    licenseStatus: null,
    currentProjectPath: lsGet(LS_KEY_PROJECT),
    expandedProjects: readPersistedExpandedProjects(),
    sessions: [],
    deletingSessionIds: new Set<string>(),
    removingSessionIds: new Set<string>(),
    currentSessionId: null,
    welcomeDraftSessionId: null,
    errorSeenRunIdBySession: {},
    errorSeenRunIdsBySession: readPersistedErrorSeenRunIds(),
    userMessagesBySession: {},
    queuedUserMessagesBySession: {},
    composerRestoreBySession: {},
    localNoticesBySession: {},
    workflowNoticesBySession: {},
    permissionQueue: [],
    askUserQueue: [],
    providers: [],
    defaultProviderId: null,
    keychainBackend: 'unknown',
    kodaxDefaults: null,
    runtimeDefaults: {},
    runtimeConnection: initialRuntimeProjectionState.connection,
    runtimeProfile: initialRuntimeProjectionState.profile,
    liveProjectionBySession: initialRuntimeProjectionState.liveBySession,
    runtimeSnapshotRequiredBySession: initialRuntimeProjectionState.snapshotRequiredBySession,
    tokensBySession: {},
    sessionTokenUsageBySession: {},
    contextBudgetBySession: {},
    agentActorSnapshotBySession: {},
    workflowRuns: {},
    repoIntelStatusRevision: 0,
    invalidateRepoIntelStatus: (sessionId, runtimeId) =>
      set((state) =>
        state.currentSessionId === sessionId && state.runtimeConnection.runtimeId === runtimeId
          ? { repoIntelStatusRevision: state.repoIntelStatusRevision + 1 }
          : state,
      ),
    workflowObservationStatus: 'ready',
    workflowListStale: false,
    workflowObservationRevision: 0,
    workflowLastSuccessfulReadRevision: 0,
    workflowDeletedRunIds: [],
    workflowRunRevisions: {},
    workflowActivityByRun: {},
    lastDiffPath: null,
    pendingSendBySession: {},
    pendingSendRuntimeBaselineBySession: {},
    inputHistoryBySession: {},
    notifications: [],
    requestedPopout: null,
    pendingProviderId: null,
    // 持久化用户上次手动选择的 mode — 不再"用一次就消费"，而是变成"下次开 session 的默认偏好"。
    // 用户在 Settings / picker 切的值落 localStorage；新 session 创建时如不显式给值就用这个。
    pendingReasoningMode: readPersistedReasoningMode(),
    pendingPermissionMode: readPersistedPermissionMode(),
    pendingModel: readPersistedModel(),
    sessionFlags: {},
    theme:
      (typeof window !== 'undefined' &&
        (localStorage.getItem('kodax-space.theme') as 'dark' | 'light' | 'system' | null)) ||
      'dark',
    visualQuality: typeof window !== 'undefined' ? readVisualQuality() : 'balanced',
    transcriptView: 'normal',
    transcriptFontSize: readPersistedTranscriptFontSize(),
    // 默认关：右侧栏存在意义=KodaX 计划列表，没 plan 时空着没价值；plan 来时由 Shell
    // 的 useEffect (planLength transition) 自动开。'1' 才视作"用户主动开过"。
    // Task Dock starts closed; Shell opens it for explicit focus requests and task-relevant events.
    rightSidebarOpen: false,
    leftSidebarOpen: lsGet('kodax-space.leftSidebarOpen') !== '0', // 默认开，"0" 表示用户主动关过
    // 2026-06: 默认对齐 Codex 桌面端 — 左 260, 右 320。坏值（NaN / <100 / >800）退回默认。
    leftSidebarWidth: clampSidebarWidth(
      parseInt(lsGet('kodax-space.leftSidebarWidth') ?? '', 10),
      260,
    ),
    rightSidebarWidth: clampSidebarWidth(
      parseInt(lsGet('kodax-space.rightSidebarWidth') ?? '', 10),
      320,
    ),
    // v0.1.9 fix: Shell activePopout 镜像 (临时 UI state,不持久化)
    activePopoutKind: null,
    // KX-I-02: smart director 默认 off。"1" 表示用户主动开过。
    smartPopoutEnabled: readOptInBoolean(lsGet(LS_KEY_SMART_POPOUT)),
    mascotMode: initialMascotMode,
    mascotEnabled: initialMascotMode !== 'off',
    nativeCompletionNotificationsEnabled: readOptInBoolean(
      lsGet(LS_KEY_NATIVE_COMPLETION_NOTIFICATIONS),
    ),
    promotedPopoutsBySession: {},

    setProjects: (projects) => set({ projects }),

    setLicenseStatus: (licenseStatus) => set({ licenseStatus }),

    toggleProjectExpanded: (projectPath, currentDefault) =>
      set((state) => {
        const next = { ...state.expandedProjects };
        // 当前生效值 = 显式值（若有） else default。新值 = 反过来。
        const effective = projectPath in next ? next[projectPath] : currentDefault;
        const desired = !effective;
        // 优化：新值等于 default → 清掉显式记录，map 占地少 + 后续 default 变化时跟着走
        if (desired === currentDefault) {
          delete next[projectPath];
        } else {
          next[projectPath] = desired;
        }
        // 持久化 —— map 长度上限 256 防 LS 涨太大（不应到这种规模，纯防御）
        const keys = Object.keys(next);
        if (keys.length > 256) {
          const drop = keys.slice(0, keys.length - 256);
          for (const k of drop) delete next[k];
        }
        lsSet(LS_KEY_EXPANDED_PROJECTS, JSON.stringify(next));
        return { expandedProjects: next };
      }),
    setCurrentProject: (path) => {
      lsSet(LS_KEY_PROJECT, path);
      set((state) => {
        const sessions = state.welcomeDraftSessionId
          ? state.sessions.filter((session) => session.sessionId !== state.welcomeDraftSessionId)
          : state.sessions;
        if (path === null) {
          return {
            currentProjectPath: null,
            currentSessionId: null,
            welcomeDraftSessionId: null,
            sessions,
          };
        }
        const nextCanon = canonProjectRootShared(path, IS_WIN_RENDERER);
        const currentCanon = state.currentProjectPath
          ? canonProjectRootShared(state.currentProjectPath, IS_WIN_RENDERER)
          : null;
        if (currentCanon === nextCanon) return { currentProjectPath: path };

        return {
          currentProjectPath: path,
          currentSessionId: null,
          welcomeDraftSessionId: null,
          sessions,
          lastDiffPath: null,
        };
      });
    },
    setSessions: (sessions) =>
      set((state) => ({
        sessions: mergeRuntimeActivityIntoSessions(sessions, state.runtimeProfile, state.sessions),
      })),
    replaceSessionsForScope: (sessions, scope) =>
      set((state) => {
        // A bounded refresh can omit the older session just opened via search.
        // Local drafts are always absent from persisted history.
        const retained = state.sessions.filter(
          (row) =>
            (row.sessionId === state.welcomeDraftSessionId ||
              (sessions.length >= DEFAULT_VISIBLE_SESSION_LIMIT &&
                row.sessionId === state.currentSessionId)) &&
            sessionMatchesScope(row, scope, IS_WIN_RENDERER) &&
            !sessions.some((s) => s.sessionId === row.sessionId),
        );
        const incoming = retained.length ? [...sessions, ...retained] : sessions;
        const replaced = replaceSessionsInScope(state.sessions, incoming, scope, IS_WIN_RENDERER);
        return {
          sessions: mergeRuntimeActivityIntoSessions(
            replaced,
            state.runtimeProfile,
            state.sessions,
          ),
        };
      }),
    setCurrentSession: (sessionId) => {
      let seenBySessionToPersist: Readonly<Record<string, readonly string[]>> | null = null;
      set((state) => {
        // v0.1.9 fix: 切 session 时同步把 currentProjectPath 调到该 session 的 projectRoot。
        // 否则 ChangesSection / WorkingFolderSection / ChipBar / BottomBar 在多项目 sidebar
        // 下"用户从 KodaX 项目点 KodaX-Space 的 session" 时仍指着 KodaX,显示错的 git changes /
        // 错的发送目录。
        // sessionId=null → 回 dashboard,不动 currentProjectPath (用户还能继续看当前项目)。
        const leavingDraft = state.welcomeDraftSessionId !== sessionId;
        const draftPatch = {
          welcomeDraftSessionId: leavingDraft ? null : state.welcomeDraftSessionId,
          ...(leavingDraft && state.welcomeDraftSessionId
            ? {
                sessions: state.sessions.filter(
                  (session) => session.sessionId !== state.welcomeDraftSessionId,
                ),
              }
            : {}),
        };
        if (sessionId === null) return { currentSessionId: null, ...draftPatch };
        const readFlags = setSessionFlagValue(state.sessionFlags, sessionId, 'unread', false);
        const found = state.sessions.find((s) => s.sessionId === sessionId);
        // 查看即确认：记下当前 terminal runId，让已看过的 error 红点熄灭（新一轮失败会再亮）。
        const seenPatch = acknowledgeSeenTerminalErrors(state, [sessionId]);
        seenBySessionToPersist = seenPatch.persist;
        const patch = {
          ...draftPatch,
          ...(readFlags === state.sessionFlags ? {} : { sessionFlags: readFlags }),
          ...(seenPatch.errorSeenRunIdBySession
            ? { errorSeenRunIdBySession: seenPatch.errorSeenRunIdBySession }
            : {}),
          ...(seenPatch.errorSeenRunIdsBySession
            ? { errorSeenRunIdsBySession: seenPatch.errorSeenRunIdsBySession }
            : {}),
        };
        if (!found || !found.projectRoot) return { currentSessionId: sessionId, ...patch };
        const targetCanon = canonProjectRootShared(found.projectRoot, IS_WIN_RENDERER);
        const currentCanon = state.currentProjectPath
          ? canonProjectRootShared(state.currentProjectPath, IS_WIN_RENDERER)
          : null;
        if (targetCanon === currentCanon) return { currentSessionId: sessionId, ...patch };
        // Opening another project's Session switches the whole working context
        // (terminal, changes, sends). Persist it so reload/boot restores the
        // project the user actually ended up in.
        lsSet(LS_KEY_PROJECT, found.projectRoot);
        return {
          currentSessionId: sessionId,
          currentProjectPath: found.projectRoot,
          ...patch,
        };
      });
      if (seenBySessionToPersist !== null) persistErrorSeenRunIds(seenBySessionToPersist);
    },

    appendUserMessage: (sessionId, content, sentAt, attachments, operationId) => {
      let messageId: string | null = null;
      set((state) => {
        if (!state.sessions.some((s) => s.sessionId === sessionId)) return state;
        const bucket = state.userMessagesBySession[sessionId] ?? [];
        const msg = createUserMessage(
          sessionId,
          content,
          appendedUserMessageSentAt(bucket, sentAt),
          undefined,
          attachments,
          operationId,
        );
        messageId = msg.id;
        return {
          sessions: state.sessions.map((session) =>
            session.sessionId === sessionId
              ? {
                  ...session,
                  lastActivityAt: Math.max(session.lastActivityAt, msg.sentAt),
                  lastLocalInputAt: Math.max(session.lastLocalInputAt ?? 0, msg.sentAt),
                }
              : session,
          ),
          userMessagesBySession: {
            ...state.userMessagesBySession,
            [sessionId]: [...bucket, msg],
          },
        };
      });
      return messageId;
    },

    reserveSendOperationMessage: (sessionId, input) => {
      let owner: LocalSendOperationMessage | null = null;
      set((state) => {
        if (!state.sessions.some((session) => session.sessionId === sessionId)) return state;
        const users = state.userMessagesBySession[sessionId] ?? [];
        const queued = state.queuedUserMessagesBySession[sessionId] ?? [];
        const existing = existingSendOperationOwner(
          resolveSendOperationMessages(users, queued, input.operationId),
          input.requestGeneration,
        );
        if (existing !== undefined) {
          owner = existing.owner;
          const patch = existingSendOperationPatch(state, sessionId, existing);
          return Object.keys(patch).length === 0 ? state : patch;
        }

        if (input.queued) {
          const message = createReservedQueuedMessage(sessionId, input);
          owner = { kind: 'queued', id: message.id };
          return {
            queuedUserMessagesBySession: {
              ...state.queuedUserMessagesBySession,
              [sessionId]: [...queued, message],
            },
          };
        }

        const message = createReservedUserMessage(sessionId, input, users);
        owner = { kind: 'user', id: message.id };
        return {
          sessions: state.sessions.map((session) =>
            session.sessionId === sessionId
              ? {
                  ...session,
                  lastActivityAt: Math.max(session.lastActivityAt, message.sentAt),
                  lastLocalInputAt: Math.max(session.lastLocalInputAt ?? 0, message.sentAt),
                }
              : session,
          ),
          userMessagesBySession: {
            ...state.userMessagesBySession,
            [sessionId]: [...users, message],
          },
        };
      });
      return owner;
    },

    rollbackSendOperationMessage: (
      sessionId,
      operationId,
      expectedGeneration,
      failureDisposition,
    ) => {
      let result: SendOperationRollbackResult = 'stale';
      set((state) => {
        if (expectedGeneration === undefined) return state;
        const users = state.userMessagesBySession[sessionId] ?? [];
        const queued = state.queuedUserMessagesBySession[sessionId] ?? [];
        const messages = resolveSendOperationMessages(users, queued, operationId);
        const settled = messages.settledUser ?? messages.settledQueued;
        const pendingPatch = pendingSendCleanupPatch(state, sessionId, expectedGeneration);
        if (settled !== undefined) {
          result = 'settled';
          return settledSendOperationPatch(state, sessionId, operationId, messages, pendingPatch);
        }

        const provisional = messages.provisionalUser ?? messages.provisionalQueued;
        if (provisional === undefined) {
          result = failureDisposition === 'ambiguous' ? 'retained' : 'rolled-back';
          return Object.keys(pendingPatch).length === 0 ? state : pendingPatch;
        }
        if (provisional.operationReservation?.requestGeneration !== expectedGeneration)
          return state;
        const removesUser = messages.provisionalUser?.id === provisional.id;
        if (failureDisposition === 'ambiguous') {
          result = 'retained';
          return ambiguousSendFailurePatch(
            state,
            sessionId,
            provisional,
            removesUser,
            pendingPatch,
          );
        }
        result = 'rolled-back';
        return removeProvisionalSendOperationPatch(
          state,
          sessionId,
          provisional,
          removesUser,
          pendingPatch,
        );
      });
      return result;
    },

    settleSendOperationMessage: (sessionId, operationId) =>
      set(
        (state) =>
          settleSendOperationsPatch(state, sessionId, new Set([operationId]), false) ?? state,
      ),

    observeProductInputs: (sessionId, items) => {
      const inputIds = new Set(
        items.flatMap((item) => (item.inputId ? [item.inputId, ...(item.inputIds ?? [])] : [])),
      );
      if (inputIds.size > 0)
        set((state) => settleSendOperationsPatch(state, sessionId, inputIds, true) ?? state);
    },

    observeProductContext: (sessionId, activity) => {
      const context = activity?.context;
      if (!context) return;
      set((state) => {
        const current = state.tokensBySession[sessionId];
        if (
          current?.source === 'run' &&
          current.tokens === context.tokenCount &&
          current.tokenSource === context.tokenSource
        )
          return state;
        return {
          tokensBySession: {
            ...state.tokensBySession,
            [sessionId]: {
              tokens: context.tokenCount,
              source: 'run',
              tokenSource: context.tokenSource,
              ...(current?.lastCompaction ? { lastCompaction: current.lastCompaction } : {}),
            },
          },
        };
      });
    },

    acknowledgePendingSendRun: (sessionId, runId, expectedGeneration) =>
      set((state) => {
        if (!state.pendingSendBySession[sessionId]) return state;
        const currentBaseline = state.pendingSendRuntimeBaselineBySession[sessionId] ?? {
          requestGeneration: 0,
          startedAt: Date.now(),
          liveCursorSeq: -1,
          profileCursorSeq: -1,
        };
        if (
          (expectedGeneration !== undefined &&
            currentBaseline.requestGeneration !== expectedGeneration) ||
          (currentBaseline.acceptedRunId !== undefined && currentBaseline.acceptedRunId !== runId)
        ) {
          return state;
        }
        const currentAuthority = pendingSendRuntimeBaseline(
          state,
          sessionId,
          currentBaseline.requestGeneration,
        );
        const acknowledgedBaseline = {
          ...currentBaseline,
          ...(currentBaseline.runtimeId === undefined && currentAuthority.runtimeId !== undefined
            ? { runtimeId: currentAuthority.runtimeId }
            : {}),
          acceptedRunId: runId,
        };
        if (acknowledgedPendingSendAlreadyObserved(state, sessionId, acknowledgedBaseline)) {
          const { [sessionId]: _dropPending, ...restPending } = state.pendingSendBySession;
          const { [sessionId]: _dropBaseline, ...restBaselines } =
            state.pendingSendRuntimeBaselineBySession;
          return {
            pendingSendBySession: restPending,
            pendingSendRuntimeBaselineBySession: restBaselines,
          };
        }
        return {
          pendingSendRuntimeBaselineBySession: {
            ...state.pendingSendRuntimeBaselineBySession,
            [sessionId]: acknowledgedBaseline,
          },
        };
      }),

    bindUserMessageRuntimeRun: (sessionId, messageId, runId) =>
      set((state) => {
        const users = state.userMessagesBySession[sessionId];
        if (!users) return state;
        const targetIndex = users.findIndex((message) => message.id === messageId);
        const target = users[targetIndex];
        if (
          !target ||
          target.restoredFromHistory ||
          (target.runtimeRunId !== undefined && target.runtimeRunId !== runId)
        ) {
          return state;
        }
        const boundUsers = users.slice();
        boundUsers[targetIndex] = { ...target, runtimeRunId: runId };
        return {
          userMessagesBySession: { ...state.userMessagesBySession, [sessionId]: boundUsers },
        };
      }),

    updateUserMessageAttachments: (sessionId, messageId, attachments) =>
      set((state) => {
        const bucket = state.userMessagesBySession[sessionId];
        if (!bucket) return state;
        const messageIndex = bucket.findIndex((message) => message.id === messageId);
        if (messageIndex === -1) return state;
        const current = bucket[messageIndex]!;
        const previousAttachments = current.attachments ?? [];
        const nextAttachments = attachments.map((attachment, index) => {
          const previousLabel = previousAttachments[index]?.label;
          return attachment.label === undefined && previousLabel !== undefined
            ? { ...attachment, label: previousLabel }
            : attachment;
        });
        const nextBucket = bucket.slice();
        nextBucket[messageIndex] = {
          ...current,
          attachments: nextAttachments,
        };
        return {
          userMessagesBySession: {
            ...state.userMessagesBySession,
            [sessionId]: nextBucket,
          },
        };
      }),

    updateSendOperationAttachments: (sessionId, operationId, attachments) =>
      set((state) => {
        let changed = false;
        const mergeAttachments = (
          previousAttachments: readonly UserImageAttachment[] | undefined,
        ): readonly UserImageAttachment[] =>
          attachments.map((attachment, index) => {
            const previousLabel = previousAttachments?.[index]?.label;
            return attachment.label === undefined && previousLabel !== undefined
              ? { ...attachment, label: previousLabel }
              : attachment;
          });
        const userBucket = state.userMessagesBySession[sessionId] ?? [];
        const nextUserBucket = userBucket.map((message) => {
          if (message.operationId !== operationId) return message;
          changed = true;
          return { ...message, attachments: mergeAttachments(message.attachments) };
        });
        const queuedBucket = state.queuedUserMessagesBySession[sessionId] ?? [];
        const nextQueuedBucket = queuedBucket.map((message) => {
          if (message.operationId !== operationId) return message;
          changed = true;
          return { ...message, attachments: mergeAttachments(message.attachments) };
        });
        if (!changed) return state;
        return {
          userMessagesBySession: {
            ...state.userMessagesBySession,
            [sessionId]: nextUserBucket,
          },
          queuedUserMessagesBySession: {
            ...state.queuedUserMessagesBySession,
            [sessionId]: nextQueuedBucket,
          },
        };
      }),

    takeBackQueuedInput: (sessionId, localId, original) => {
      const hasImages = original.attachments.length > 0;
      // '(image)' is the prompt the composer sends for an image-only input; it is not user text.
      const text = hasImages && original.text === '(image)' ? '' : original.text;
      set((state) => {
        const queued = state.queuedUserMessagesBySession[sessionId] ?? [];
        const nextQueued = hasImages
          ? queued.map((item) =>
              item.id === localId
                ? {
                    ...item,
                    content: original.text,
                    matchContent: original.text,
                    attachments: original.attachments,
                    admissionError: undefined,
                    status: 'failed' as const,
                    withdrawn: true as const,
                  }
                : item,
            )
          : queued.filter((item) => item.id !== localId);
        const waiting = state.composerRestoreBySession[sessionId];
        return {
          queuedUserMessagesBySession: {
            ...state.queuedUserMessagesBySession,
            [sessionId]: nextQueued,
          },
          ...(text === ''
            ? {}
            : {
                composerRestoreBySession: {
                  ...state.composerRestoreBySession,
                  [sessionId]: waiting === undefined ? text : mergeRestoredDraft(waiting, text),
                },
              }),
        };
      });
    },
    consumeComposerRestore: (sessionId) => {
      let text: string | undefined;
      set((state) => {
        text = state.composerRestoreBySession[sessionId];
        if (text === undefined) return {};
        const { [sessionId]: _taken, ...rest } = state.composerRestoreBySession;
        return { composerRestoreBySession: rest };
      });
      return text;
    },
    restoreLocalNotices: (sessionId, notices) => {
      if (notices.length === 0) return;
      set((state) => ({
        localNoticesBySession: {
          ...state.localNoticesBySession,
          [sessionId]: mergeLocalNotices([notices, state.localNoticesBySession[sessionId] ?? []]),
        },
      }));
    },
    appendLocalNotice: (sessionId, content, options) => {
      let persistedNotice: LocalNoticeMessage | null = null;
      set((state) => {
        if (!state.sessions.some((s) => s.sessionId === sessionId)) return state;
        const bucket = state.localNoticesBySession[sessionId] ?? [];
        const msg = createLocalNotice(content, options);
        persistedNotice = msg;
        return {
          localNoticesBySession: {
            ...state.localNoticesBySession,
            [sessionId]: mergeLocalNotices([bucket, [msg]], msg.id),
          },
        };
      });
      return persistedNotice !== null
        ? persistLocalNoticeAppend(sessionId, persistedNotice)
        : Promise.resolve();
    },

    appendQueuedUserMessage: (sessionId, input) => {
      const localId = `qu_${sessionId}_${++queuedUserMessageCounter}`;
      let appended = false;
      set((state) => {
        if (!state.sessions.some((s) => s.sessionId === sessionId)) return state;
        appended = true;
        const bucket = state.queuedUserMessagesBySession[sessionId] ?? [];
        const msg: QueuedUserMessage = {
          id: localId,
          content: input.content,
          matchContent: input.matchContent ?? input.content,
          ...(input.attachments && input.attachments.length > 0
            ? { attachments: input.attachments }
            : {}),
          queueMode: input.queueMode,
          ...(input.operationId !== undefined ? { operationId: input.operationId } : {}),
          status: 'pending-ack',
          sentAt: input.sentAt ?? Date.now(),
        };
        return {
          queuedUserMessagesBySession: {
            ...state.queuedUserMessagesBySession,
            [sessionId]: [...bucket, msg],
          },
        };
      });
      return appended ? localId : null;
    },

    updateQueuedUserMessageAttachments: (sessionId, localId, attachments) =>
      set((state) => {
        const bucket = state.queuedUserMessagesBySession[sessionId];
        let changed = false;
        const mergeAttachments = (
          previousAttachments: readonly UserImageAttachment[] | undefined,
        ): readonly UserImageAttachment[] =>
          attachments.map((attachment, index) => {
            const previousLabel = previousAttachments?.[index]?.label;
            return attachment.label === undefined && previousLabel !== undefined
              ? { ...attachment, label: previousLabel }
              : attachment;
          });
        const nextBucket = (bucket ?? []).map((entry) => {
          if (entry.id !== localId) return entry;
          changed = true;
          return {
            ...entry,
            attachments: mergeAttachments(entry.attachments),
          };
        });
        const userBucket = state.userMessagesBySession[sessionId] ?? [];
        const nextUserBucket = userBucket.map((message) => {
          if (message.sourceQueuedLocalId !== localId) return message;
          changed = true;
          return {
            ...message,
            attachments: mergeAttachments(message.attachments),
          };
        });
        if (!changed) return state;
        return {
          queuedUserMessagesBySession: {
            ...state.queuedUserMessagesBySession,
            [sessionId]: nextBucket,
          },
          userMessagesBySession: {
            ...state.userMessagesBySession,
            [sessionId]: nextUserBucket,
          },
        };
      }),

    markQueuedUserMessageAccepted: (sessionId, localId, queueId, queueMode) =>
      set((state) => {
        const bucket = state.queuedUserMessagesBySession[sessionId];
        if (!bucket) return state;
        const resolution = resolveAcceptedQueuedMessage(bucket, localId, queueId, queueMode);
        if (!resolution) return state;
        const formalIndex =
          queueId === undefined
            ? -1
            : (state.userMessagesBySession[sessionId] ?? []).findIndex(
                (message) =>
                  message.deliveryQueueId === queueId &&
                  message.deliveryQueueMode === resolution.acceptedMode,
              );
        if (formalIndex !== -1) {
          const userBucket = state.userMessagesBySession[sessionId] ?? [];
          const formal = userBucket[formalIndex]!;
          const nextUsers = userBucket.slice();
          nextUsers[formalIndex] = {
            ...formal,
            content: resolution.target.content,
            ...(resolution.target.attachments !== undefined
              ? { attachments: resolution.target.attachments }
              : {}),
            sourceQueuedLocalId: localId,
            ...(resolution.target.operationId !== undefined
              ? { operationId: resolution.target.operationId }
              : {}),
          };
          return {
            queuedUserMessagesBySession: {
              ...state.queuedUserMessagesBySession,
              [sessionId]: resolution.remaining,
            },
            userMessagesBySession: {
              ...state.userMessagesBySession,
              [sessionId]: nextUsers,
            },
          };
        }
        resolution.remaining.splice(resolution.insertionIndex, 0, resolution.accepted);
        return {
          queuedUserMessagesBySession: {
            ...state.queuedUserMessagesBySession,
            [sessionId]: resolution.remaining,
          },
        };
      }),

    removeQueuedUserMessage: (sessionId, localId) =>
      set((state) => {
        const bucket = state.queuedUserMessagesBySession[sessionId];
        if (!bucket) return state;
        const nextBucket = bucket.filter((entry) => entry.id !== localId);
        if (nextBucket.length === bucket.length) return state;
        return {
          queuedUserMessagesBySession: {
            ...state.queuedUserMessagesBySession,
            [sessionId]: nextBucket,
          },
        };
      }),

    promoteQueuedUserMessage: (sessionId, localId, sentAt) => {
      let promotedMessageId: string | null = null;
      set((state) => {
        const bucket = state.queuedUserMessagesBySession[sessionId];
        if (!bucket) return state;
        const idx = bucket.findIndex((entry) => entry.id === localId);
        if (idx === -1) return state;
        const entry = bucket[idx]!;
        const userBucket = state.userMessagesBySession[sessionId] ?? [];
        const promotedMessage = {
          ...createUserMessage(
            sessionId,
            entry.content,
            sentAt,
            undefined,
            entry.attachments,
            entry.operationId,
          ),
          sourceQueuedLocalId: localId,
        };
        promotedMessageId = promotedMessage.id;
        return {
          queuedUserMessagesBySession: {
            ...state.queuedUserMessagesBySession,
            [sessionId]: [...bucket.slice(0, idx), ...bucket.slice(idx + 1)],
          },
          userMessagesBySession: {
            ...state.userMessagesBySession,
            [sessionId]: [...userBucket, promotedMessage],
          },
        };
      });
      return promotedMessageId;
    },

    convertUserMessageToQueued: (sessionId, messageId, input) => {
      let localId: string | null = null;
      set((state) => {
        if (!state.sessions.some((s) => s.sessionId === sessionId)) return state;
        const userBucket = state.userMessagesBySession[sessionId];
        if (!userBucket || userBucket.length === 0) return state;
        const messageIndex = userBucket.findIndex((message) => message.id === messageId);
        if (messageIndex === -1) return state;
        const message = userBucket[messageIndex];
        if (!message) return state;
        // The acknowledgement belongs to the original provisional phase. Runtime delivery or
        // canonical reconciliation may have settled that same owner while IPC was in flight; a
        // late/cached queued result must never move the admitted user turn back into the queue.
        if (userMessageHasSettledSendAdmission(message)) return state;

        localId = `qu_${sessionId}_${++queuedUserMessageCounter}`;
        const queuedBucket = state.queuedUserMessagesBySession[sessionId] ?? [];
        const queued: QueuedUserMessage = {
          id: localId,
          content: input.content,
          matchContent: input.matchContent ?? input.content,
          ...(message.attachments !== undefined ? { attachments: message.attachments } : {}),
          ...(message.operationId !== undefined ? { operationId: message.operationId } : {}),
          queueMode: input.queueMode,
          status: 'queued',
          sentAt: input.sentAt ?? message.sentAt,
        };
        return {
          userMessagesBySession: {
            ...state.userMessagesBySession,
            [sessionId]: [
              ...userBucket.slice(0, messageIndex),
              ...userBucket.slice(messageIndex + 1),
            ],
          },
          queuedUserMessagesBySession: {
            ...state.queuedUserMessagesBySession,
            [sessionId]: [...queuedBucket, queued],
          },
        };
      });
      return localId;
    },

    appendWorkflowNotice: (sessionId, content, sentAt, key) =>
      set((state) => {
        const knownSession = state.sessions.some((s) => s.sessionId === sessionId);
        const knownWorkflowSession = Object.values(state.workflowRuns).some(
          (run) => run.sessionId === sessionId,
        );
        if (!knownSession && state.currentSessionId !== sessionId && !knownWorkflowSession)
          return state;
        const bucket = state.workflowNoticesBySession[sessionId] ?? [];
        // Keyed notices are unique per logical workflow event (agent summary / run
        // finished). If one with the same key already exists, REPLACE its content in
        // place — keeping the original id + sentAt so it stays at its chronological
        // position — instead of appending a near-duplicate. This collapses an agent's
        // evolving summary (excerpt → result) to a single bubble and is idempotent under
        // event replay / restore / hot-reload. Keyless callers (activity digests,
        // optimistic slash notices) keep append-always semantics.
        if (key !== undefined) {
          const idx = bucket.findIndex((n) => n.key === key);
          if (idx !== -1) {
            if (bucket[idx]!.content === content) return state;
            const nextBucket = bucket.slice();
            nextBucket[idx] = { ...bucket[idx]!, content };
            return {
              workflowNoticesBySession: {
                ...state.workflowNoticesBySession,
                [sessionId]: nextBucket,
              },
            };
          }
        }
        const id = `wf_${sessionId}_${++workflowNoticeCounter}`;
        const msg: WorkflowNoticeMessage = {
          id,
          content,
          sentAt: sentAt ?? Date.now(),
          ...(key !== undefined ? { key } : {}),
        };
        return {
          workflowNoticesBySession: {
            ...state.workflowNoticesBySession,
            [sessionId]: [...bucket, msg],
          },
        };
      }),

    rollbackUserMessage: (sessionId, messageId) =>
      set((state) => {
        const bucket = state.userMessagesBySession[sessionId];
        if (!bucket || bucket.length === 0) return state;
        const messageIndex = bucket.findIndex((message) => message.id === messageId);
        if (messageIndex === -1) return state;
        return {
          userMessagesBySession: {
            ...state.userMessagesBySession,
            [sessionId]: [...bucket.slice(0, messageIndex), ...bucket.slice(messageIndex + 1)],
          },
        };
      }),

    requestPopout: (kind) => set({ requestedPopout: kind }),

    pushNotification: (notice) =>
      set((state) => {
        // dedupe: 同 id 已存在 → 不重弹 (避免每次 iteration_end 都重新插入 ctx-warn)
        if (state.notifications.some((n) => n.id === notice.id)) return state;
        // 上限 50 条防内存涨;新通知插前面,旧的挤出去
        const next = [notice, ...state.notifications].slice(0, 50);
        return { notifications: next };
      }),

    dismissNotification: (id) =>
      set((state) => ({ notifications: state.notifications.filter((n) => n.id !== id) })),

    // F060 Workflow Harness：push workflow.event → 覆盖式 upsert（每事件带全量 snapshot）。
    upsertWorkflowRun: (payload) =>
      set((state) => {
        const { snapshot, sessionId, surface, projectRoot } = payload;
        if (state.workflowDeletedRunIds.includes(snapshot.runId)) return state;
        const eventMessage = payload.message?.trim();
        const run: WorkflowRunT = {
          ...snapshot,
          ...(eventMessage ? { latestMessage: eventMessage } : {}),
          ...(sessionId !== undefined ? { sessionId } : {}),
          ...(surface !== undefined ? { surface } : {}),
          ...(projectRoot !== undefined ? { projectRoot } : {}),
        };
        const revision = state.workflowObservationRevision + 1;
        const workflowRuns = capWorkflowRuns({ ...state.workflowRuns, [run.runId]: run });
        return {
          workflowObservationRevision: revision,
          workflowRuns,
          workflowRunRevisions: workflowRevisionsForRuns(
            workflowRuns,
            state.workflowRunRevisions,
            [run.runId],
            revision,
          ),
        };
      }),

    // F060：workflow.list 播种——覆盖式合并（已存在的 runId 用新值覆盖，保留其它）。
    seedWorkflowRuns: (runs, options) =>
      set((state) => {
        const expectedRevision = options?.expectedRevision ?? state.workflowObservationRevision;
        const healthIsCurrent = expectedRevision >= state.workflowLastSuccessfulReadRevision;
        // immutable：用 Object.fromEntries 构造增量，再一次性 spread（不原地 mutate 中间对象）。
        const deleted = new Set(state.workflowDeletedRunIds);
        const additions = Object.fromEntries(
          runs
            .filter(
              (run) =>
                !deleted.has(run.runId) &&
                (options?.stale ||
                  (state.workflowRunRevisions[run.runId] ?? 0) <= expectedRevision),
            )
            .map((run) => [run.runId, run]),
        );
        const workflowRuns = capWorkflowRuns(
          options?.stale
            ? { ...additions, ...state.workflowRuns }
            : { ...state.workflowRuns, ...additions },
        );
        const revision = state.workflowObservationRevision + 1;
        return {
          workflowObservationRevision: revision,
          workflowLastSuccessfulReadRevision:
            healthIsCurrent && !options?.stale && options?.observationStatus !== 'recovering'
              ? revision
              : state.workflowLastSuccessfulReadRevision,
          workflowObservationStatus: options?.observationStatus ?? state.workflowObservationStatus,
          workflowListStale:
            !healthIsCurrent || options?.observationStatus === 'recovering'
              ? state.workflowListStale
              : options?.stale === true,
          workflowRuns,
          workflowRunRevisions: workflowRevisionsForRuns(
            workflowRuns,
            state.workflowRunRevisions,
            options?.stale ? [] : Object.keys(additions),
            revision,
          ),
        };
      }),

    // F062：删除成功后从渲染层移除该 run（immutable：重建不含该 key 的对象），并清其活动流。
    removeWorkflowRun: (runId) =>
      set((state) => {
        if (!(runId in state.workflowRuns) && !(runId in state.workflowActivityByRun)) {
          return state;
        }
        const { [runId]: _removedRun, ...workflowRuns } = state.workflowRuns;
        const { [runId]: _removedActivity, ...workflowActivityByRun } = state.workflowActivityByRun;
        return {
          workflowRuns,
          workflowActivityByRun,
          workflowObservationRevision: state.workflowObservationRevision + 1,
          workflowDeletedRunIds: [...state.workflowDeletedRunIds, runId].slice(-MAX_WORKFLOW_RUNS),
          workflowRunRevisions: workflowRevisionsForRuns(
            workflowRuns,
            state.workflowRunRevisions,
            [],
            state.workflowObservationRevision + 1,
          ),
        };
      }),

    // F065：子 agent 活动——按 runId 有界追加（每 run 最近 MAX_ACTIVITY_PER_RUN 条）。
    appendWorkflowActivity: (activity) =>
      set((state) => {
        const bucket = state.workflowActivityByRun[activity.runId] ?? [];
        const nextBucket = [...bucket, activity].slice(-MAX_ACTIVITY_PER_RUN);
        const next: Record<string, readonly WorkflowActivityPayload[]> = {
          ...state.workflowActivityByRun,
          [activity.runId]: nextBucket,
        };
        // 上限 run 数（与 workflowRuns 对齐），按插入序淘汰最旧的（immutable 构造）。
        const keys = Object.keys(next);
        if (keys.length > MAX_WORKFLOW_RUNS) {
          return {
            workflowActivityByRun: Object.fromEntries(
              keys.slice(keys.length - MAX_WORKFLOW_RUNS).map((k) => [k, next[k]!]),
            ),
          };
        }
        return { workflowActivityByRun: next };
      }),

    upsertSession: (meta) =>
      set((state) => {
        const [withActivity] = mergeRuntimeActivityIntoSessions(
          [meta],
          state.runtimeProfile,
          state.sessions,
        );
        const existingIdx = state.sessions.findIndex((s) => s.sessionId === meta.sessionId);
        if (existingIdx < 0) {
          return { sessions: [withActivity!, ...state.sessions] };
        }
        const next = state.sessions.slice();
        next[existingIdx] = withActivity!;
        return { sessions: next };
      }),

    removeSession: (sessionId) => {
      resetProductSessionViews(sessionId);
      clearLastOpenedFileViewerSnapshotForSession(sessionId);
      failedLocalNoticeAppends.delete(sessionId);
      failedLocalNoticeAppendNeedsReconcile.delete(sessionId);
      failedLocalNoticeReplaces.delete(sessionId);
      clearLocalNoticePersistenceFailure(sessionId);
      set((state) => {
        // 同时清掉 session-keyed buffer——session 不在了，留着就是泄漏
        const { [sessionId]: _esr, ...restErrorSeenRun } = state.errorSeenRunIdBySession;
        const { [sessionId]: _esrs, ...restErrorSeenRuns } = state.errorSeenRunIdsBySession;
        persistErrorSeenRunIds(restErrorSeenRuns);
        const { [sessionId]: _msg, ...restMsgs } = state.userMessagesBySession;
        const { [sessionId]: _queuedMsg, ...restQueuedMsgs } = state.queuedUserMessagesBySession;
        const { [sessionId]: _localNotice, ...restLocalNotices } = state.localNoticesBySession;
        const { [sessionId]: _wfn, ...restWorkflowNotices } = state.workflowNoticesBySession;
        const { [sessionId]: _actors, ...restActorSnapshots } = state.agentActorSnapshotBySession;
        const { [sessionId]: _tok, ...restTokens } = state.tokensBySession;
        const { [sessionId]: _usage, ...restUsage } = state.sessionTokenUsageBySession;
        const { [sessionId]: _contextBudget, ...restContextBudgets } = state.contextBudgetBySession;
        // KX-I-02 review HIGH-3 — director 的 per-session promoted set 同样跟着 session
        // 走,session 删了就清掉,避免 long-lived 进程下泄漏。
        const { [sessionId]: _prom, ...restPromoted } = state.promotedPopoutsBySession;
        // v0.1.9 release review HIGH-1 — 漏清 3 个 session-keyed map:
        //   - inputHistoryBySession (200 string * N session 累积)
        //   - pendingSendBySession (失败路径删 session 时 true 永留 spinner)
        //   - sessionFlags (pinned/archived/unread 残留)
        const { [sessionId]: _ih, ...restHistory } = state.inputHistoryBySession;
        const { [sessionId]: _ps, ...restPending } = state.pendingSendBySession;
        const { [sessionId]: _pendingBaseline, ...restPendingBaselines } =
          state.pendingSendRuntimeBaselineBySession;
        const { [sessionId]: _sf, ...restFlags } = state.sessionFlags;
        return {
          sessions: state.sessions.filter((s) => s.sessionId !== sessionId),
          errorSeenRunIdBySession: restErrorSeenRun,
          errorSeenRunIdsBySession: restErrorSeenRuns,
          userMessagesBySession: restMsgs,
          queuedUserMessagesBySession: restQueuedMsgs,
          localNoticesBySession: restLocalNotices,
          workflowNoticesBySession: restWorkflowNotices,
          agentActorSnapshotBySession: restActorSnapshots,
          tokensBySession: restTokens,
          sessionTokenUsageBySession: restUsage,
          contextBudgetBySession: restContextBudgets,
          promotedPopoutsBySession: restPromoted,
          inputHistoryBySession: restHistory,
          pendingSendBySession: restPending,
          pendingSendRuntimeBaselineBySession: restPendingBaselines,
          sessionFlags: restFlags,
          deletingSessionIds: new Set(
            [...state.deletingSessionIds].filter((id) => id !== sessionId),
          ),
          removingSessionIds: new Set(
            [...state.removingSessionIds].filter((id) => id !== sessionId),
          ),
          permissionQueue: state.permissionQueue.filter((p) => p.sessionId !== sessionId),
          askUserQueue: state.askUserQueue.filter((p) => p.sessionId !== sessionId),
          currentSessionId: state.currentSessionId === sessionId ? null : state.currentSessionId,
          // F009: 删 session 不能让 lastDiffPath 留指着已删 session
          lastDiffPath: state.currentSessionId === sessionId ? null : state.lastDiffPath,
        };
      });
      persistLocalNoticeReplace(sessionId, []);
    },

    // 删除 pending 状态：三个删除入口（SessionMenu ▾菜单/快捷键D、SessionContextMenu
    // 右键、SessionList 行内 ×）与视觉渲染（SessionList）分属不同组件，故放 store 而非组件 state。
    markSessionDeleting: (sessionId) =>
      set((state) => {
        if (state.deletingSessionIds.has(sessionId)) return state;
        return { deletingSessionIds: new Set(state.deletingSessionIds).add(sessionId) };
      }),

    unmarkSessionDeleting: (sessionId) =>
      set((state) => {
        if (!state.deletingSessionIds.has(sessionId)) return state;
        const next = new Set(state.deletingSessionIds);
        next.delete(sessionId);
        return { deletingSessionIds: next };
      }),

    markSessionRemoving: (sessionId) =>
      set((state) => {
        if (state.removingSessionIds.has(sessionId)) return state;
        return { removingSessionIds: new Set(state.removingSessionIds).add(sessionId) };
      }),

    enqueuePermission: (req) =>
      set((state) => {
        // 防 main 端重发同 reqId（push 不应当重发，但兜底）
        if (state.permissionQueue.some((p) => p.reqId === req.reqId)) return state;
        return { permissionQueue: [...state.permissionQueue, req] };
      }),

    dequeuePermission: (reqId) => {
      rememberAnsweredInteraction(reqId);
      set((state) => ({
        permissionQueue: state.permissionQueue.filter((p) => p.reqId !== reqId),
      }));
    },

    enqueueAskUser: (req) =>
      set((state) => {
        if (state.askUserQueue.some((p) => p.reqId === req.reqId)) return state;
        return { askUserQueue: [...state.askUserQueue, req] };
      }),

    dequeueAskUser: (reqId) => {
      rememberAnsweredInteraction(reqId);
      set((state) => ({
        askUserQueue: state.askUserQueue.filter((p) => p.reqId !== reqId),
      }));
    },

    setProviders: (providers, defaultProviderId, keychainBackend) =>
      set({ providers, defaultProviderId, keychainBackend }),
    setDefaultProviderId: (id) =>
      set((state) => ({
        defaultProviderId: id,
        providers: state.providers.map((provider) => {
          const isDefault = provider.id === id;
          return provider.isDefault === isDefault ? provider : { ...provider, isDefault };
        }),
      })),

    setKodaxDefaults: (defaults) => set({ kodaxDefaults: defaults }),
    setRuntimeDefaults: (defaults) => set({ runtimeDefaults: { ...defaults } }),
    setCoderRuntimeConnection: (connection) =>
      set((state) => {
        const next = replaceRuntimeConnection(
          {
            connection: state.runtimeConnection,
            profile: state.runtimeProfile,
            liveBySession: state.liveProjectionBySession,
            snapshotRequiredBySession: state.runtimeSnapshotRequiredBySession,
          },
          connection,
        );
        if (next.connection === state.runtimeConnection) return state;
        const keepActorSnapshots =
          runtimeConnectionHasFreshLiveAuthority(next.connection) &&
          next.connection.runtimeId !== undefined &&
          next.connection.runtimeId === state.runtimeConnection.runtimeId;
        const replacesKnownRuntime =
          state.runtimeConnection.runtimeId !== undefined &&
          state.runtimeConnection.runtimeId !== next.connection.runtimeId;
        const retiredRuntimeSessionIds = new Set<string>();
        if (replacesKnownRuntime) {
          forgetAnsweredInteractions();
          for (const session of state.sessions) retiredRuntimeSessionIds.add(session.sessionId);
          for (const session of state.runtimeProfile?.sessions ?? []) {
            retiredRuntimeSessionIds.add(session.sessionId);
          }
          for (const interaction of state.runtimeProfile?.interactions ?? []) {
            retiredRuntimeSessionIds.add(interaction.request.sessionId);
          }
          for (const sessionId of Object.keys(state.liveProjectionBySession)) {
            retiredRuntimeSessionIds.add(sessionId);
          }
        }
        const pendingSendRuntimeBaselineBySession = Object.fromEntries(
          Object.keys(state.pendingSendBySession).map((sessionId) => {
            const baseline = state.pendingSendRuntimeBaselineBySession[sessionId] ?? {
              requestGeneration: 0,
              startedAt: Date.now(),
              liveCursorSeq: -1,
              profileCursorSeq: -1,
            };
            return [
              sessionId,
              baseline.runtimeId === undefined && next.connection.runtimeId !== undefined
                ? { ...baseline, runtimeId: next.connection.runtimeId }
                : baseline,
            ];
          }),
        );
        return {
          runtimeConnection: next.connection,
          liveProjectionBySession: next.liveBySession,
          runtimeSnapshotRequiredBySession: next.snapshotRequiredBySession,
          ...(keepActorSnapshots
            ? {}
            : {
                agentActorSnapshotBySession: {},
                ...(replacesKnownRuntime
                  ? {
                      pendingSendBySession: {},
                      pendingSendRuntimeBaselineBySession: {},
                      permissionQueue: state.permissionQueue.filter(
                        (request) => !retiredRuntimeSessionIds.has(request.sessionId),
                      ),
                      askUserQueue: state.askUserQueue.filter(
                        (request) => !retiredRuntimeSessionIds.has(request.sessionId),
                      ),
                    }
                  : { pendingSendRuntimeBaselineBySession }),
              }),
        };
      }),
    replaceAgentActorSnapshot: (snapshot) =>
      set((state) => {
        if (
          !runtimeConnectionHasFreshLiveAuthority(state.runtimeConnection) ||
          state.runtimeConnection.runtimeId !== snapshot.runtimeId
        ) {
          return state;
        }
        const current = state.agentActorSnapshotBySession[snapshot.sessionId];
        if (
          current?.runtimeId === snapshot.runtimeId &&
          (current.revision > snapshot.revision ||
            (current.revision === snapshot.revision && current.eventCursor >= snapshot.eventCursor))
        ) {
          return state;
        }
        return {
          agentActorSnapshotBySession: {
            ...state.agentActorSnapshotBySession,
            [snapshot.sessionId]: snapshot,
          },
        };
      }),
    replaceRuntimeProfileProjection: (profile) => {
      let seenBySessionToPersist: Readonly<Record<string, readonly string[]>> | null = null;
      set((state) => {
        const next = replaceRuntimeProfile(
          {
            connection: state.runtimeConnection,
            profile: state.runtimeProfile,
            liveBySession: state.liveProjectionBySession,
            snapshotRequiredBySession: state.runtimeSnapshotRequiredBySession,
          },
          profile,
        );
        const replacesKnownRuntime =
          state.runtimeConnection.runtimeId !== undefined &&
          state.runtimeConnection.runtimeId !== next.connection.runtimeId;
        if (replacesKnownRuntime) forgetAnsweredInteractions();
        const codeSessionIds = new Set(next.profile?.sessions.map((session) => session.sessionId));
        for (const interaction of next.profile?.interactions ?? []) {
          codeSessionIds.add(interaction.request.sessionId);
        }
        const pendingInteractions = unansweredInteractions(next.profile?.interactions ?? []);
        const runtimePermissions = pendingInteractions
          .filter(
            (interaction): interaction is Extract<typeof interaction, { kind: 'permission' }> =>
              interaction.kind === 'permission',
          )
          .map((interaction) => interaction.request);
        const runtimeAskUser = pendingInteractions
          .filter(
            (interaction): interaction is Extract<typeof interaction, { kind: 'ask-user' }> =>
              interaction.kind === 'ask-user',
          )
          .map((interaction) => interaction.request);
        let pendingSendBySession = state.pendingSendBySession;
        let pendingSendRuntimeBaselineBySession = state.pendingSendRuntimeBaselineBySession;
        for (const session of next.profile?.sessions ?? []) {
          const baseline = pendingSendRuntimeBaselineBySession[session.sessionId];
          if (
            runtimeProfileClearsPendingSend(next.profile, session.sessionId, baseline) &&
            pendingSendBySession[session.sessionId]
          ) {
            const { [session.sessionId]: _drop, ...rest } = pendingSendBySession;
            const { [session.sessionId]: _dropBaseline, ...restBaselines } =
              pendingSendRuntimeBaselineBySession;
            pendingSendBySession = rest;
            pendingSendRuntimeBaselineBySession = restBaselines;
          }
        }
        const sessionFlags = markEndedRunsUnread(state, next.profile);
        const seenPatch =
          state.currentSessionId !== null && isSessionVisiblyOpen(state, state.currentSessionId)
            ? acknowledgeSeenTerminalErrors(state, [state.currentSessionId], {
                connection: next.connection,
                profile: next.profile,
                liveBySession: next.liveBySession,
              })
            : null;
        seenBySessionToPersist = seenPatch?.persist ?? null;
        return {
          sessions: mergeRuntimeActivityIntoSessions(state.sessions, next.profile),
          ...(sessionFlags === state.sessionFlags ? {} : { sessionFlags }),
          ...(seenPatch?.errorSeenRunIdBySession
            ? { errorSeenRunIdBySession: seenPatch.errorSeenRunIdBySession }
            : {}),
          ...(seenPatch?.errorSeenRunIdsBySession
            ? { errorSeenRunIdsBySession: seenPatch.errorSeenRunIdsBySession }
            : {}),
          runtimeConnection: next.connection,
          runtimeProfile: next.profile,
          liveProjectionBySession: next.liveBySession,
          runtimeSnapshotRequiredBySession: next.snapshotRequiredBySession,
          agentActorSnapshotBySession:
            next.connection.runtimeId !== undefined &&
            next.connection.runtimeId === state.runtimeConnection.runtimeId &&
            runtimeConnectionHasFreshLiveAuthority(next.connection)
              ? state.agentActorSnapshotBySession
              : {},
          permissionQueue: [
            ...state.permissionQueue.filter((request) => !codeSessionIds.has(request.sessionId)),
            ...runtimePermissions,
          ],
          askUserQueue: [
            ...state.askUserQueue.filter((request) => !codeSessionIds.has(request.sessionId)),
            ...runtimeAskUser,
          ],
          pendingSendBySession,
          pendingSendRuntimeBaselineBySession,
        };
      });
      if (seenBySessionToPersist !== null) persistErrorSeenRunIds(seenBySessionToPersist);
    },
    replaceSessionStatistics: (statistics) =>
      set((state) => {
        if (
          !runtimeConnectionHasFreshLiveAuthority(state.runtimeConnection) ||
          state.runtimeConnection.runtimeId !== statistics.runtimeId
        )
          return state;
        const previous = state.sessionTokenUsageBySession[statistics.sessionId]?.statistics;
        if (previous?.runtimeId === statistics.runtimeId && previous.revision > statistics.revision)
          return state;
        const usage = statistics.usage;
        const updated: SessionTokenUsageInfo = {
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          cacheReadInputTokens: usage.cacheReadTokens,
          cacheWriteInputTokens: usage.cacheWriteTokens,
          sampleCount: statistics.requestCount,
          childSampleCount: 0,
          statistics,
        };
        // The newest root reading, from a Run or a compaction, is what the context gauge shows.
        const root = statistics.contexts
          .filter(
            (context) => context.target.kind !== 'actor_turn' && context.contextKind !== 'child',
          )
          .sort((left, right) => right.revision - left.revision)[0];
        const shown = state.contextBudgetBySession[statistics.sessionId];
        const newReading =
          root !== undefined &&
          (shown?.contextId !== root.contextId ||
            shown?.contextRevision !== root.contextRevision ||
            shown?.usedTokens !== root.usedTokens);
        return {
          sessionTokenUsageBySession: {
            ...state.sessionTokenUsageBySession,
            [statistics.sessionId]: updated,
          },
          ...(newReading
            ? {
                contextBudgetBySession: {
                  ...state.contextBudgetBySession,
                  [statistics.sessionId]: {
                    ...root,
                    sessionId: statistics.sessionId,
                    observedOrder: nextRootContextReadingOrder(),
                  },
                },
              }
            : {}),
        };
      }),
    replaceSessionLiveProjection: (projection, options) => {
      let accepted = false;
      let seenBySessionToPersist: Readonly<Record<string, readonly string[]>> | null = null;
      set((state) => {
        const currentProjection = state.liveProjectionBySession[projection.sessionId];
        const next = replaceSessionLiveProjectionState(
          {
            connection: state.runtimeConnection,
            profile: state.runtimeProfile,
            liveBySession: state.liveProjectionBySession,
            snapshotRequiredBySession: state.runtimeSnapshotRequiredBySession,
          },
          projection,
        );
        const acceptedNewProjection = next.liveBySession[projection.sessionId] === projection;
        const acceptedEqualProjection =
          (options?.allowEqualHydration === true ||
            state.runtimeSnapshotRequiredBySession[projection.sessionId] === true) &&
          currentProjection !== undefined &&
          next.liveBySession[projection.sessionId] === currentProjection &&
          runtimeConnectionHasFreshLiveAuthority(state.runtimeConnection) &&
          state.runtimeConnection.runtimeId === projection.cursor.runtimeId &&
          currentProjection.cursor.runtimeId === projection.cursor.runtimeId &&
          currentProjection.projectionRevision === projection.projectionRevision &&
          projection.cursor.seq >= currentProjection.cursor.seq &&
          next.snapshotRequiredBySession[projection.sessionId] !== true;
        // Only an explicit activation/recovery snapshot may repeat the live revision after
        // history/LRU/window reconstruction removed renderer-only transcript rows. Periodic reads
        // remain no-ops at equal revision and cannot replay cumulative drafts into a healthy view.
        const acceptedProjection = acceptedNewProjection || acceptedEqualProjection;
        accepted = acceptedProjection;
        if (!acceptedProjection) {
          if (
            next.liveBySession === state.liveProjectionBySession &&
            next.snapshotRequiredBySession === state.runtimeSnapshotRequiredBySession
          ) {
            return state;
          }
          // Rejected full snapshots may be stale, belong to another Runtime, or arrive while live
          // authority is unavailable. Preserve only the pure reducer's reconciliation marker; none
          // of the rejected payload may update settings, interactions, hydration, or cursor planes.
          return {
            liveProjectionBySession: next.liveBySession,
            runtimeSnapshotRequiredBySession: next.snapshotRequiredBySession,
          };
        }
        const identityProjection = preserveKnownProjectionRunTurnIdentity(
          currentProjection,
          projection,
        );
        const storedProjection =
          acceptedEqualProjection && currentProjection !== undefined
            ? preserveKnownProjectionRunTurnIdentity(identityProjection, currentProjection)
            : identityProjection;
        const liveProjectionBySession =
          storedProjection !== next.liveBySession[projection.sessionId]
            ? {
                ...next.liveBySession,
                [projection.sessionId]: storedProjection,
              }
            : next.liveBySession;
        const currentUsers = state.userMessagesBySession[projection.sessionId] ?? [];
        const currentQueued = state.queuedUserMessagesBySession[projection.sessionId] ?? [];
        const inputs = reconcileLiveInputs(currentUsers, currentQueued, identityProjection, true);
        const clearsPendingSend =
          Boolean(state.pendingSendBySession[projection.sessionId]) &&
          liveProjectionClearsPendingSend(
            projection,
            state.pendingSendRuntimeBaselineBySession[projection.sessionId],
          );
        const pendingSendPatch = clearsPendingSend
          ? (() => {
              const { [projection.sessionId]: _drop, ...rest } = state.pendingSendBySession;
              const { [projection.sessionId]: _dropBaseline, ...restBaselines } =
                state.pendingSendRuntimeBaselineBySession;
              return {
                pendingSendBySession: rest,
                pendingSendRuntimeBaselineBySession: restBaselines,
              };
            })()
          : {};
        const pendingInteractions = unansweredInteractions(projection.interactions);
        const runtimePermissions = pendingInteractions
          .filter(
            (interaction): interaction is Extract<typeof interaction, { kind: 'permission' }> =>
              interaction.kind === 'permission',
          )
          .map((interaction) => interaction.request);
        const runtimeAskUser = pendingInteractions
          .filter(
            (interaction): interaction is Extract<typeof interaction, { kind: 'ask-user' }> =>
              interaction.kind === 'ask-user',
          )
          .map((interaction) => interaction.request);
        const seenPatch =
          storedProjection.lastTerminalRun !== undefined &&
          isSessionVisiblyOpen(state, projection.sessionId)
            ? acknowledgeSeenTerminalErrors(state, [projection.sessionId], {
                connection: state.runtimeConnection,
                profile: state.runtimeProfile,
                liveBySession: liveProjectionBySession,
              })
            : null;
        seenBySessionToPersist = seenPatch?.persist ?? null;
        return {
          sessions: mergeRuntimeSettingsIntoSessions(state.sessions, projection, currentProjection),
          liveProjectionBySession,
          runtimeSnapshotRequiredBySession: next.snapshotRequiredBySession,
          ...(seenPatch?.errorSeenRunIdBySession
            ? { errorSeenRunIdBySession: seenPatch.errorSeenRunIdBySession }
            : {}),
          ...(seenPatch?.errorSeenRunIdsBySession
            ? { errorSeenRunIdsBySession: seenPatch.errorSeenRunIdsBySession }
            : {}),
          ...(inputs.userMessages !== currentUsers
            ? {
                userMessagesBySession: {
                  ...state.userMessagesBySession,
                  [projection.sessionId]: inputs.userMessages,
                },
              }
            : {}),
          permissionQueue: [
            ...state.permissionQueue.filter(
              (request) => request.sessionId !== projection.sessionId,
            ),
            ...runtimePermissions,
          ],
          askUserQueue: [
            ...state.askUserQueue.filter((request) => request.sessionId !== projection.sessionId),
            ...runtimeAskUser,
          ],
          queuedUserMessagesBySession: {
            ...state.queuedUserMessagesBySession,
            [projection.sessionId]: inputs.queuedMessages,
          },
          ...pendingSendPatch,
        };
      });
      if (seenBySessionToPersist !== null) persistErrorSeenRunIds(seenBySessionToPersist);
      return accepted;
    },
    applySessionLiveProjectionChange: (change) => {
      let status: ApplySessionLiveChangeStatus = 'ignored';
      let seenBySessionToPersist: Readonly<Record<string, readonly string[]>> | null = null;
      set((state) => {
        const currentProjection = state.liveProjectionBySession[change.sessionId];
        const result = applySessionLiveChange(
          {
            connection: state.runtimeConnection,
            profile: state.runtimeProfile,
            liveBySession: state.liveProjectionBySession,
            snapshotRequiredBySession: state.runtimeSnapshotRequiredBySession,
          },
          change,
        );
        status = result.status;
        if (
          result.state.liveBySession === state.liveProjectionBySession &&
          result.state.snapshotRequiredBySession === state.runtimeSnapshotRequiredBySession
        ) {
          return state;
        }
        const rawProjection = result.state.liveBySession[change.sessionId];
        const projection =
          result.status === 'applied' && rawProjection !== undefined
            ? preserveKnownProjectionRunTurnIdentity(currentProjection, rawProjection)
            : rawProjection;
        const liveProjectionBySession =
          projection !== undefined && projection !== rawProjection
            ? {
                ...result.state.liveBySession,
                [change.sessionId]: projection,
              }
            : result.state.liveBySession;
        const appliesRunIdentity =
          result.status === 'applied' &&
          projection !== undefined &&
          (change.change.domain === 'run' || change.change.domain === 'terminal');
        const appliesInputs =
          result.status === 'applied' &&
          projection !== undefined &&
          (appliesRunIdentity || change.change.domain === 'queue');
        const currentUsers = state.userMessagesBySession[change.sessionId] ?? [];
        const currentQueued = state.queuedUserMessagesBySession[change.sessionId] ?? [];
        const inputs =
          appliesInputs && projection !== undefined
            ? reconcileLiveInputs(currentUsers, currentQueued, projection, appliesRunIdentity)
            : { userMessages: currentUsers, queuedMessages: currentQueued };
        const clearsPendingSend =
          result.status === 'applied' &&
          projection !== undefined &&
          Boolean(state.pendingSendBySession[change.sessionId]) &&
          liveProjectionClearsPendingSend(
            projection,
            state.pendingSendRuntimeBaselineBySession[change.sessionId],
          );
        const pendingSendPatch = clearsPendingSend
          ? (() => {
              const { [change.sessionId]: _drop, ...rest } = state.pendingSendBySession;
              const { [change.sessionId]: _dropBaseline, ...restBaselines } =
                state.pendingSendRuntimeBaselineBySession;
              return {
                pendingSendBySession: rest,
                pendingSendRuntimeBaselineBySession: restBaselines,
              };
            })()
          : {};
        const interactionPatch =
          (change.change.domain === 'interaction' ||
            (change.change.domain === 'run' && change.change.resetRunScopedState === true)) &&
          projection
            ? (() => {
                const pending = unansweredInteractions(projection.interactions);
                return {
                  permissionQueue: [
                    ...state.permissionQueue.filter(
                      (request) => request.sessionId !== change.sessionId,
                    ),
                    ...pending
                      .filter(
                        (
                          interaction,
                        ): interaction is Extract<typeof interaction, { kind: 'permission' }> =>
                          interaction.kind === 'permission',
                      )
                      .map((interaction) => interaction.request),
                  ],
                  askUserQueue: [
                    ...state.askUserQueue.filter(
                      (request) => request.sessionId !== change.sessionId,
                    ),
                    ...pending
                      .filter(
                        (
                          interaction,
                        ): interaction is Extract<typeof interaction, { kind: 'ask-user' }> =>
                          interaction.kind === 'ask-user',
                      )
                      .map((interaction) => interaction.request),
                  ],
                };
              })()
            : {};
        const settingsPatch =
          change.change.domain === 'settings' && projection
            ? {
                sessions: mergeRuntimeSettingsIntoSessions(
                  state.sessions,
                  projection,
                  currentProjection,
                ),
              }
            : {};
        const queuePatch =
          result.status === 'applied' &&
          projection !== undefined &&
          (change.change.domain === 'run' || change.change.domain === 'queue')
            ? {
                queuedUserMessagesBySession: {
                  ...state.queuedUserMessagesBySession,
                  [change.sessionId]: inputs.queuedMessages,
                },
              }
            : {};
        const seenPatch =
          result.status === 'applied' &&
          projection?.lastTerminalRun !== undefined &&
          isSessionVisiblyOpen(state, change.sessionId)
            ? acknowledgeSeenTerminalErrors(state, [change.sessionId], {
                connection: state.runtimeConnection,
                profile: state.runtimeProfile,
                liveBySession: liveProjectionBySession,
              })
            : null;
        seenBySessionToPersist = seenPatch?.persist ?? null;
        return {
          liveProjectionBySession,
          runtimeSnapshotRequiredBySession: result.state.snapshotRequiredBySession,
          ...(seenPatch?.errorSeenRunIdBySession
            ? { errorSeenRunIdBySession: seenPatch.errorSeenRunIdBySession }
            : {}),
          ...(seenPatch?.errorSeenRunIdsBySession
            ? { errorSeenRunIdsBySession: seenPatch.errorSeenRunIdsBySession }
            : {}),
          ...(inputs.userMessages !== currentUsers
            ? {
                userMessagesBySession: {
                  ...state.userMessagesBySession,
                  [change.sessionId]: inputs.userMessages,
                },
              }
            : {}),
          ...interactionPatch,
          ...settingsPatch,
          ...queuePatch,
          ...pendingSendPatch,
        };
      });
      if (seenBySessionToPersist !== null) persistErrorSeenRunIds(seenBySessionToPersist);
      return status;
    },
    invalidateSessionLiveProjection: (invalidation) =>
      set((state) => {
        if (
          state.runtimeConnection.runtimeId !== invalidation.runtimeId &&
          state.liveProjectionBySession[invalidation.sessionId]?.cursor.runtimeId !==
            invalidation.runtimeId
        ) {
          return state;
        }
        const { [invalidation.sessionId]: _live, ...remainingLive } = state.liveProjectionBySession;
        return {
          liveProjectionBySession: remainingLive,
          runtimeSnapshotRequiredBySession: {
            ...state.runtimeSnapshotRequiredBySession,
            [invalidation.sessionId]: true,
          },
          permissionQueue: state.permissionQueue.filter(
            (request) => request.sessionId !== invalidation.sessionId,
          ),
          askUserQueue: state.askUserQueue.filter(
            (request) => request.sessionId !== invalidation.sessionId,
          ),
        };
      }),

    setPendingProviderId: (id) => set({ pendingProviderId: id }),
    setPendingReasoningMode: (mode) => {
      lsSet(LS_KEY_PENDING_REASONING, mode);
      set({ pendingReasoningMode: mode });
    },
    setPendingPermissionMode: (mode) => {
      lsSet(LS_KEY_PENDING_PERMISSION, mode);
      set({ pendingPermissionMode: mode });
    },
    setPendingModel: (model) => {
      set({ pendingModel: model });
    },

    setPendingSend: (sessionId, pending, expectedGeneration) => {
      let requestGeneration: number | undefined;
      set((state) => {
        if (pending) {
          requestGeneration = ++pendingSendGenerationCounter;
          const baseline = pendingSendRuntimeBaseline(state, sessionId, requestGeneration);
          return {
            welcomeDraftSessionId:
              state.welcomeDraftSessionId === sessionId ? null : state.welcomeDraftSessionId,
            pendingSendBySession: { ...state.pendingSendBySession, [sessionId]: true as const },
            pendingSendRuntimeBaselineBySession: {
              ...state.pendingSendRuntimeBaselineBySession,
              [sessionId]: baseline,
            },
          };
        }
        if (!state.pendingSendBySession[sessionId]) return state;
        if (
          expectedGeneration !== undefined &&
          state.pendingSendRuntimeBaselineBySession[sessionId]?.requestGeneration !==
            expectedGeneration
        ) {
          return state;
        }
        const { [sessionId]: _drop, ...rest } = state.pendingSendBySession;
        const { [sessionId]: _dropBaseline, ...restBaselines } =
          state.pendingSendRuntimeBaselineBySession;
        return {
          pendingSendBySession: rest,
          pendingSendRuntimeBaselineBySession: restBaselines,
        };
      });
      return requestGeneration;
    },

    setRightSidebarOpen: (open) => {
      set({ rightSidebarOpen: open });
    },

    setLeftSidebarOpen: (open) => {
      lsSet('kodax-space.leftSidebarOpen', open ? '1' : '0');
      set({ leftSidebarOpen: open });
    },

    setLeftSidebarWidth: (px) => {
      const clamped = clampSidebarWidth(px, 260);
      lsSet('kodax-space.leftSidebarWidth', String(clamped));
      set({ leftSidebarWidth: clamped });
    },

    setRightSidebarWidth: (px) => {
      const clamped = clampSidebarWidth(px, 320);
      lsSet('kodax-space.rightSidebarWidth', String(clamped));
      set({ rightSidebarWidth: clamped });
    },

    setActivePopoutKind: (kind) => set({ activePopoutKind: kind }),

    setSmartPopoutEnabled: (enabled) => {
      lsSet(LS_KEY_SMART_POPOUT, enabled ? '1' : '0');
      set({ smartPopoutEnabled: enabled });
    },

    setMascotMode: (mode) => {
      persistMascotMode(mode);
      set({ mascotMode: mode, mascotEnabled: mode !== 'off' });
    },

    cycleMascotMode: () =>
      set((state) => {
        const mode = nextMascotMode(state.mascotMode);
        persistMascotMode(mode);
        return { mascotMode: mode, mascotEnabled: mode !== 'off' };
      }),

    setMascotEnabled: (enabled) => {
      const mode: MascotMode = enabled ? 'legacy' : 'off';
      persistMascotMode(mode);
      set({ mascotMode: mode, mascotEnabled: enabled });
    },

    setNativeCompletionNotificationsEnabled: (enabled) => {
      lsSet(LS_KEY_NATIVE_COMPLETION_NOTIFICATIONS, enabled ? '1' : '0');
      set({ nativeCompletionNotificationsEnabled: enabled });
    },

    markPopoutPromoted: (sessionId, kind) =>
      set((state) => {
        const prev = state.promotedPopoutsBySession[sessionId];
        // 已有同 kind 就 short-circuit,避免无谓 setState 触发 selector re-fire
        if (prev && prev.has(kind)) return state;
        const next = new Set(prev ?? []);
        next.add(kind);
        return {
          promotedPopoutsBySession: {
            ...state.promotedPopoutsBySession,
            [sessionId]: next,
          },
        };
      }),

    appendInputHistory: (sessionId, prompt) =>
      set((state) => {
        const trimmed = prompt.trim();
        if (trimmed === '') return state;
        const bucket = state.inputHistoryBySession[sessionId] ?? [];
        // 去重：连续两次同 prompt 只留一条，跟 shell history 行为对齐
        if (bucket.length > 0 && bucket[bucket.length - 1] === trimmed) return state;
        const next = [...bucket, trimmed].slice(-200); // 上限 200 条
        return {
          inputHistoryBySession: { ...state.inputHistoryBySession, [sessionId]: next },
        };
      }),

    setTheme: (theme) => {
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem('kodax-space.theme', theme);
        } catch {
          /* SSR / private mode */
        }
      }
      set({ theme });
    },
    setVisualQuality: (q) => {
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(VISUAL_QUALITY_KEY, q);
        } catch {
          /* private mode */
        }
        applyVisualQualityToDocument(q);
      }
      set({ visualQuality: q });
    },
    setTranscriptView: (v) => set({ transcriptView: v }),
    setTranscriptFontSize: (s) => {
      lsSet(LS_KEY_TRANSCRIPT_FONT_SIZE, s);
      set({ transcriptFontSize: s });
    },

    toggleSessionFlag: (sessionId, flag) =>
      set((state) => {
        const cur = state.sessionFlags[sessionId] ?? {};
        return {
          sessionFlags: setSessionFlagValue(state.sessionFlags, sessionId, flag, !cur[flag]),
        };
      }),
    setSessionFlag: (sessionId, flag, value) =>
      set((state) => {
        const sessionFlags = setSessionFlagValue(state.sessionFlags, sessionId, flag, value);
        if (sessionFlags === state.sessionFlags) return state;
        return { sessionFlags };
      }),
    acknowledgeSessionAttention: (sessionIds) => {
      if (sessionIds.length === 0) return;
      let seenBySessionToPersist: Readonly<Record<string, readonly string[]>> | null = null;
      set((state) => {
        let sessionFlags = state.sessionFlags;
        for (const sessionId of sessionIds) {
          sessionFlags = setSessionFlagValue(sessionFlags, sessionId, 'unread', false);
        }
        const seenPatch = acknowledgeSeenTerminalErrors(state, sessionIds);
        seenBySessionToPersist = seenPatch.persist;
        if (
          sessionFlags === state.sessionFlags &&
          seenPatch.errorSeenRunIdBySession === undefined &&
          seenPatch.errorSeenRunIdsBySession === undefined
        ) {
          return state;
        }
        return {
          ...(sessionFlags !== state.sessionFlags ? { sessionFlags } : {}),
          ...(seenPatch.errorSeenRunIdBySession
            ? { errorSeenRunIdBySession: seenPatch.errorSeenRunIdBySession }
            : {}),
          ...(seenPatch.errorSeenRunIdsBySession
            ? { errorSeenRunIdsBySession: seenPatch.errorSeenRunIdsBySession }
            : {}),
        };
      });
      if (seenBySessionToPersist !== null) persistErrorSeenRunIds(seenBySessionToPersist);
    },
    replacePersistedSessionFlags: (flags, clearUnreadSessionIds) =>
      set((state) => {
        const clearSet =
          clearUnreadSessionIds && clearUnreadSessionIds.length > 0
            ? new Set(clearUnreadSessionIds)
            : null;
        const sessionFlags: Record<
          string,
          { pinnedAt?: number; archivedAt?: number; unread?: boolean }
        > = {};
        for (const [id, entry] of Object.entries(flags)) sessionFlags[id] = { ...entry };
        for (const [id, entry] of Object.entries(state.sessionFlags)) {
          if (entry?.unread && !clearSet?.has(id)) {
            sessionFlags[id] = { ...sessionFlags[id], unread: true };
          }
        }
        return { sessionFlags };
      }),

    clearLastDiffPath: () => set({ lastDiffPath: null }),
    setLastDiffPath: (path) => set({ lastDiffPath: path }),

    resetSessionView: () => {
      resetSessionViewLifecycles();
      set({
        currentSessionId: null,
        welcomeDraftSessionId: null,
        userMessagesBySession: {},
        queuedUserMessagesBySession: {},
        localNoticesBySession: {},
        workflowNoticesBySession: {},
        permissionQueue: [],
        askUserQueue: [],
        tokensBySession: {},
        contextBudgetBySession: {},
        agentActorSnapshotBySession: {},
        sessions: [],
        lastDiffPath: null,
      });
    },

    // FEATURE_033: the child's transcript is read from its own Product view; only the source's
    // local notices before the cut are Space's to copy.
    forkSessionBuffers: (srcSessionId, newSessionId, forkPointTurnIdx) => {
      const cutoff = productTurnCutoff(srcSessionId, forkPointTurnIdx);
      if (cutoff === undefined) return;
      const before = <T extends { readonly sentAt: number }>(rows: readonly T[] | undefined) =>
        (rows ?? []).filter((row) => row.sentAt < cutoff);
      let copiedNotices: readonly LocalNoticeMessage[] = [];
      set((state) => {
        copiedNotices = before(state.localNoticesBySession[srcSessionId]);
        return {
          userMessagesBySession: { ...state.userMessagesBySession, [newSessionId]: [] },
          queuedUserMessagesBySession: { ...state.queuedUserMessagesBySession, [newSessionId]: [] },
          localNoticesBySession: { ...state.localNoticesBySession, [newSessionId]: copiedNotices },
          workflowNoticesBySession: {
            ...state.workflowNoticesBySession,
            [newSessionId]: before(state.workflowNoticesBySession[srcSessionId]),
          },
        };
      });
      persistLocalNoticeReplace(newSessionId, copiedNotices);
    },

    // FEATURE_033 rewind: drop local rows after the selected Product view turn. Per-session derived
    // readings no longer describe the remaining conversation, so they reset until the Host reports.
    rewindSessionBuffers: (sessionId, rewindPastTurnIdx) => {
      const cutoff = productTurnCutoff(sessionId, rewindPastTurnIdx);
      if (cutoff === undefined) return;
      const before = <T extends { readonly sentAt: number }>(rows: readonly T[] | undefined) =>
        (rows ?? []).filter((row) => row.sentAt < cutoff);
      set((state) => {
        const { [sessionId]: _actors, ...restActorSnapshots } = state.agentActorSnapshotBySession;
        const { [sessionId]: _tok, ...restTokens } = state.tokensBySession;
        const { [sessionId]: _contextBudget, ...restContextBudgets } = state.contextBudgetBySession;
        return {
          userMessagesBySession: {
            ...state.userMessagesBySession,
            [sessionId]: before(state.userMessagesBySession[sessionId]),
          },
          queuedUserMessagesBySession: { ...state.queuedUserMessagesBySession, [sessionId]: [] },
          localNoticesBySession: {
            ...state.localNoticesBySession,
            [sessionId]: before(state.localNoticesBySession[sessionId]),
          },
          workflowNoticesBySession: {
            ...state.workflowNoticesBySession,
            [sessionId]: before(state.workflowNoticesBySession[sessionId]),
          },
          agentActorSnapshotBySession: restActorSnapshots,
          tokensBySession: restTokens,
          contextBudgetBySession: restContextBudgets,
        };
      });
    },
  };
});

/**
 * The first removed timestamp after a Product view user turn, or undefined when that turn is not
 * in the loaded view. Notices are ordered by time, independently of the transcript.
 */
function productTurnCutoff(sessionId: string, selectorTurnIndex: number): number | undefined {
  const turns = projectProductConversation(
    productTranscriptSnapshot(sessionId)?.items ?? [],
  ).userMessages;
  if (bufferIndexForSelectorTurn(turns, selectorTurnIndex) < 0) return undefined;
  return (
    localNoticeCutoffSentAtForSelectorTurn(turns, selectorTurnIndex) ?? Number.POSITIVE_INFINITY
  );
}
