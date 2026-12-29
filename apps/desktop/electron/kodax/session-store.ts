// Session store — FEATURE_038 (v0.1.6).
//
// 包装 KodaX SDK 的 @kodax-ai/kodax/session subpath，把 Space 的 main 端
// list/load/delete 接到磁盘持久化。F033 in-memory 实现保留为 in-flight session 的
// runtime layer——这层只管已写盘的 historical sessions + 改盘操作。
//
// 设计：
//   - 所有 SDK 函数 NEVER throw（按 sdk-session.d.ts 注释保证）；本层不再包 try/catch
//     里多余的 envelope——直接把 null / error 转译成 host.ts 期望的形态
//   - watchSessions 通过 push channel 派发到 renderer，让 sidebar 自动刷新
//
// 与 F033 in-memory 的关系（host.ts 合并）：
//   list  → SDK listSessions + in-memory in-flight（in-flight 同名优先；运行时设置 full-detail）

// FEATURE_038 测试 DI：
//
// SDK session 函数是模块级单例（FileSessionStorage 读 KODAX_SESSIONS_DIR 模块加载
// 时定型，旧版 SDK 不能运行时改）——单元测试既不能注入自定义 sessionsDir，又不该
// 真去写 ~/.kodax/sessions/。所以本模块暴露一个可替换的 impl 引用：
//   - 生产代码不调 setSessionStoreImpl → 走真 SDK（首次调用时 dynamic import 拉起）
//   - 测试 beforeEach 调 setSessionStoreImpl(mock) → 注入 in-memory mock
//                                                  （避免触碰真实用户 session 持久化状态）
//
// 重置：setSessionStoreImpl(null) 恢复默认。
import {
  canonProjectRoot,
  DEFAULT_VISIBLE_SESSION_LIMIT,
  type Surface,
} from '@kodax-space/space-ipc-schema';
import path from 'node:path';
import { getKodaxDir } from './data-paths.js';
import { getSessionTitleStore } from './session-title-store.js';
import { watchPersistedSessionContents } from './session-content-watcher.js';

type SdkSessionModule = typeof import('@kodax-ai/kodax/session');
type SessionManager = ReturnType<SdkSessionModule['createSessionManager']>;

export const SPACE_EPHEMERAL_SESSION_TAG = 'space-ephemeral';

export function isEphemeralSessionTag(tag: string | undefined): boolean {
  return tag === SPACE_EPHEMERAL_SESSION_TAG || tag === 'quick-ask';
}

export const MAX_PERSISTED_SESSION_SUMMARIES_TO_SCAN = 50_000;
const PERSISTED_SESSION_SUMMARY_PAGE_SIZE = 500;
const SESSION_LIST_CACHE_TTL_MS = 30_000;
const SESSION_LIST_CACHE_MAX = 64;
const SUMMARY_READ_BATCH = 12;
const IS_WIN_MAIN = process.platform === 'win32';

type SdkSessionSummary = Awaited<ReturnType<SdkSessionModule['listSessions']>>[number];
type CursorSessionSummary = SdkSessionSummary & { readonly cursor?: string };
type CursorListSessionsOptions = NonNullable<Parameters<SdkSessionModule['listSessions']>[0]> & {
  readonly cursor?: string;
};

function isVisibleInteractiveSession(summary: {
  readonly tag?: string;
  readonly runtimeInfo?: { readonly surface?: string };
}): boolean {
  return !isEphemeralSessionTag(summary.tag) && summary.runtimeInfo?.surface !== 'acp';
}

/**
 * F045: 把 SDK SessionSummary.tag（consumer 私有自由字符串）反推回 Space 的 surface。
 * 只有 tag==='partner' 归 Partner；其余（'code' / 未知值 / 历史无 tag）一律保守归 Coder。
 * 与写入侧 real-session.ts 的 `session.tag = this.surface` 对称。
 */
export function sdkTagToSurface(tag: string | undefined): Surface {
  return tag === 'partner' ? 'partner' : 'code';
}

export interface SessionStoreImpl {
  readonly readSessionSummary?: SessionManager['readSessionSummary'];
  readonly listSessions: SdkSessionModule['listSessions'];
  readonly deleteSession: SdkSessionModule['deleteSession'];
  readonly loadSession: SdkSessionModule['loadSession'];
  /**
   * FEATURE_246/0.7.51 — append-order full transcript across compaction islands
   * (for UI scrollback). Optional so older SDKs / test mocks that omit it fall
   * back to `loadSession` (active branch only). See {@link loadPersistedTranscript}.
   */
  readonly loadFullTranscript?: SdkSessionModule['loadFullTranscript'];
  /** SDK-owned ordinary-conversation projection; raw transcript remains the audit surface. */
  readonly readConversationHistory?: SdkSessionModule['readConversationHistory'];
  readonly appendClientNotice?: SdkSessionModule['appendClientNotice'];
  readonly watchSessions: SdkSessionModule['watchSessions'];
  /** Space-owned compatibility watcher for existing-file content changes. */
  readonly watchSessionContents?: (callback: Parameters<SdkSessionModule['watchSessions']>[0]) => {
    close: () => void;
    ready?: Promise<void>;
    snapshot?: () => ReadonlyMap<string, string> | null;
  };
  /** optional — mock impls can omit; default impl wires via createSessionManager when present. */
  readonly createSessionManager?: SdkSessionModule['createSessionManager'];
}

// 生产路径：lazy 加载 SDK 模块。第一次某个 default 包装被调时才拉 SDK；
// 测试注入 mock 后永远不会触发这里。
let sdkModuleCache: SdkSessionModule | null = null;
async function loadSdkModule(): Promise<SdkSessionModule> {
  if (sdkModuleCache === null) {
    sdkModuleCache = await import('@kodax-ai/kodax/session');
  }
  return sdkModuleCache;
}

/**
 * SDK createSessionManager() 返回的 manager 含 `storage` 字段 (FileSessionStorage 实例)。
 * Space 在 runKodaX 时把这个 storage 传给 session.storage —— 否则 SDK 的
 * saveSessionSnapshot 静默 no-op，jsonl 不会落盘。Manager 是 singleton（共享底层 fs
 * 写队列），整个 Space 进程共用一个。
 *
 * 如果当前安装的 SDK 还没暴露 createSessionManager / storage handle（旧版），
 * getSessionStorageHandle() 返回 undefined，real-session 透传给 SDK 仍安全（行为
 * 退回为"不落盘"）。新版 SDK 一就位自动生效。
 */
let managerCache: SessionManager | null = null;
async function getManager(): Promise<SessionManager> {
  if (managerCache === null) {
    const sdk = await loadSdkModule();
    managerCache = sdk.createSessionManager();
  }
  return managerCache;
}

/**
 * real-session 调这个拿 storage handle 喂给 runKodaX。SDK 未暴露 createSessionManager
 * 时（旧版本）throw —— caller fallback 为 undefined，行为退回"不落盘"。
 */
export async function getSessionStorageHandle(): Promise<unknown> {
  try {
    const m = await getManager();
    // `storage` 字段在新版 SDK 才暴露；旧版没有该属性，cast 成 unknown 后访问让
    // typecheck 在两边都过。运行时安全——没有 storage 时返回 undefined，
    // real-session 透传给 SDK 走 no-storage 路径。
    return (m as unknown as { storage?: unknown }).storage;
  } catch (err) {
    console.warn(
      `[session-store] getSessionStorageHandle failed (SDK lacks createSessionManager?): ${err instanceof Error ? err.message : String(err)}`,
    );
    return undefined;
  }
}

/** The SDK signals a Session id that has no persisted record by throwing an
 * Error whose message carries this marker; intermediate layers may wrap the
 * message but the marker survives. Non-Error throws are never tolerated. */
export function isSessionNotFoundError(err: unknown): boolean {
  return err instanceof Error && err.message.includes('Session not found');
}

/** `loadSession` with the never-persisted contract applied: resolves null
 * instead of throwing. Unrelated storage failures still propagate. */
async function loadSessionToleratingMissing(sessionId: string): Promise<LoadedSessionData | null> {
  try {
    return await activeImpl.loadSession(sessionId);
  } catch (err) {
    if (!isSessionNotFoundError(err)) throw err;
    return null;
  }
}

type SessionConversationHistoryData = Awaited<
  ReturnType<NonNullable<SessionStoreImpl['readConversationHistory']>>
>;

/** `readConversationHistory` with the same never-persisted contract: a known
 * Session whose Run failed before any entry landed reads as legitimately empty.
 * Callers gate on `readConversationHistory` support before reaching this. */
async function readConversationHistoryToleratingMissing(
  sessionId: string,
): Promise<SessionConversationHistoryData | null> {
  const read = activeImpl.readConversationHistory;
  if (read === undefined) return null;
  try {
    return await read(sessionId);
  } catch (err) {
    if (!isSessionNotFoundError(err)) throw err;
    return null;
  }
}

const DEFAULT_IMPL: SessionStoreImpl = {
  // Route reads through the singleton SessionManager so Space shares one
  // FileSessionStorage instance (reusing SDK directory/summary/location caches
  // instead of constructing a cold storage instance on every list/load call).
  readSessionSummary: async (id) => {
    const manager = await getManager();
    return manager.readSessionSummary
      ? manager.readSessionSummary(id)
      : ((await loadGlobalSummarySnapshot()).find((s) => s.id === id) ?? null);
  },
  listSessions: async (opts) => (await getManager()).listSessions(opts),
  deleteSession: async (id) => (await getManager()).deleteSession(id),
  loadSession: async (id) => (await getManager()).loadSession(id),
  loadFullTranscript: async (id) => {
    const manager = await getManager();
    // Guard against a spuriously-old SDK build without the method (never-throw contract).
    return typeof manager.loadFullTranscript === 'function' ? manager.loadFullTranscript(id) : null;
  },
  readConversationHistory: async (id, opts) => {
    const manager = await getManager();
    return typeof manager.readConversationHistory === 'function'
      ? manager.readConversationHistory(id, opts)
      : null;
  },
  appendClientNotice: async (id, opts) => {
    const manager = await getManager();
    return typeof manager.appendClientNotice === 'function'
      ? manager.appendClientNotice(id, opts)
      : null;
  },
  createSessionManager: (opts?: { sessionsDir?: string }) => {
    // 默认 impl 路径返回 lazily — 但 caller (real-session) 通过 getSessionStorageHandle()
    // 拿 cached manager，不直接走这里。这条 entry 主要给测试 inject mock 用。
    if (!sdkModuleCache) throw new Error('SDK not loaded yet — call loadSdkModule first');
    return sdkModuleCache.createSessionManager(opts);
  },
  // watchSessions 不能 async（返回 { close }），需要立即同步拿到 close handle
  watchSessions: (cb) => {
    // lazy 加载下的妥协：用 stub close handle 占位；await 完成后真 close 路由到真实 watcher
    let realClose: (() => void) | null = null;
    let cancelled = false;
    void loadSdkModule().then((sdk) => {
      if (cancelled) return;
      const w = sdk.watchSessions(cb);
      realClose = w.close;
    });
    return {
      close: () => {
        cancelled = true;
        realClose?.();
      },
    };
  },
  watchSessionContents: (cb) =>
    process.platform === 'win32' || process.platform === 'linux'
      ? watchPersistedSessionContents(path.join(getKodaxDir(), 'sessions'), cb, {
          onBaselineRecovered: clearPersistedSessionCache,
        })
      : { close: () => undefined },
};

let activeImpl: SessionStoreImpl = DEFAULT_IMPL;

interface SessionPage {
  readonly limited: boolean;
  readonly sessions: PersistedSessionMeta[];
}

let sessionListCacheGeneration = 0;
let sessionListWatcher: { close: () => void } | null = null;
let sessionContentWatcher: ReturnType<
  NonNullable<SessionStoreImpl['watchSessionContents']>
> | null = null;
export function sessionContentSnapshot(): ReadonlyMap<string, string> | null {
  return sessionContentWatcher?.snapshot?.() ?? null;
}
export function sessionListGeneration(): number {
  return sessionListCacheGeneration;
}

let sessionContentWatcherReady: Promise<void> = Promise.resolve();
const sessionContentSubscribers = new Set<
  (event: { kind: 'add' | 'remove' | 'change'; sessionId: string }) => void
>();
let globalSummaryCache: {
  readonly expiresAt: number;
  readonly summaries: CursorSessionSummary[];
  readonly changed: Set<string>;
} | null = null;
let globalSummaryRequest: Promise<CursorSessionSummary[]> | null = null;
const persistedSessionListCache = new Map<string, SessionPage & { expiresAt: number }>();
const persistedSessionListRequests = new Map<string, Promise<SessionPage>>();

let notifySearchChange: (() => void) | undefined;
export function onSearchContentChanged(notify: () => void): void {
  notifySearchChange = notify;
}

/** Clear list/summary caches without evicting recently opened transcripts. */
export function invalidatePersistedSessionListCache(sessionId?: string): void {
  sessionListCacheGeneration += 1;
  notifySearchChange?.();
  // A capped snapshot cannot backfill a removal. Bulk changes and legacy SDKs
  // use the normal full refresh instead of issuing unbounded single-ID reads.
  if (
    sessionId &&
    globalSummaryCache &&
    globalSummaryCache.summaries.length < MAX_PERSISTED_SESSION_SUMMARIES_TO_SCAN &&
    activeImpl.readSessionSummary &&
    (activeImpl !== DEFAULT_IMPL || managerCache?.readSessionSummary)
  ) {
    globalSummaryCache.changed.add(sessionId);
    if (globalSummaryCache.changed.size > SUMMARY_READ_BATCH) globalSummaryCache = null;
  } else globalSummaryCache = null;
  globalSummaryRequest = null;
  persistedSessionListCache.clear();
  persistedSessionListRequests.clear();
}

function ensureSessionListWatcher(): void {
  if (sessionListWatcher !== null) return;
  sessionListWatcher = activeImpl.watchSessions((event) => {
    // SDK storage is shared with the CLI and other Space processes. A per-Session file event must
    // invalidate every item projection, not only the sidebar list; otherwise the next history read
    // can reuse an indefinitely stale transcript/conversation snapshot from before the external
    // write. The global epoch also fences asynchronous reads already in flight.
    invalidatePersistedSessionCache(event.sessionId);
  });
  sessionContentWatcher =
    activeImpl.watchSessionContents?.((event) => {
      invalidatePersistedSessionCache(event.sessionId);
      for (const subscriber of sessionContentSubscribers) subscriber(event);
    }) ?? null;
  sessionContentWatcherReady = sessionContentWatcher?.ready ?? Promise.resolve();
}

async function ensureSessionContentBaseline(): Promise<void> {
  ensureSessionListWatcher();
  await sessionContentWatcherReady;
}

/** 测试用：注入 mock SDK 实现。生产代码不调。 */
export function setSessionStoreImpl(impl: SessionStoreImpl | null): void {
  sessionListWatcher?.close();
  sessionListWatcher = null;
  sessionContentWatcher?.close();
  sessionContentWatcher = null;
  sessionContentWatcherReady = Promise.resolve();
  activeImpl = impl ?? DEFAULT_IMPL;
  clearPersistedSessionCache(); // 切 impl 必清缓存，避免 test 之间读到生产值
}

export interface PersistedSessionMeta {
  /** SDK session id */
  readonly sessionId: string;
  /** SDK title (always present; default 'Untitled' or first prompt) */
  readonly title: string;
  /** SDK message count */
  readonly msgCount: number;
  /** ISO date string when available */
  readonly createdAt?: string;
  /** SDK-owned time of the latest genuine conversation message. */
  readonly lastMessageAt?: string;
  /** workspaceRoot (= projectRoot) 若 SDK runtimeInfo 提供 */
  readonly projectRoot?: string;
  /** F045: 从 SDK summary.tag 反推的工作面归属（无 tag 归 'code'）。决定列表归属。 */
  readonly surface: Surface;
}

function summaryMatchesVisibleScope(
  summary: CursorSessionSummary,
  surface: 'code' | 'partner' | undefined,
): boolean {
  return (
    isVisibleInteractiveSession(summary) &&
    (surface === undefined || sdkTagToSurface(summary.tag) === surface)
  );
}

async function isConfirmedEmptySession(summary: CursorSessionSummary): Promise<boolean> {
  if (summary.msgCount !== 0 || summary.title.trim() || !activeImpl.loadFullTranscript)
    return false;
  if ((await getSessionTitleStore().read(summary.id))?.trim()) return false;
  const data = await activeImpl.loadFullTranscript(summary.id);
  // Zero active messages can still have inactive branches, notices, artifacts or recovery state.
  return (
    data !== null &&
    !data.title.trim() &&
    Array.isArray(data.transcriptEntries) &&
    data.transcriptEntries.length === 0 &&
    data.messages.length === 0 &&
    (data.lineage?.entries.length ?? 0) === 0 &&
    (data.uiHistory?.length ?? 0) === 0 &&
    (data.artifactLedger?.length ?? 0) === 0 &&
    (data.extensionRecords?.length ?? 0) === 0 &&
    Object.keys(data.extensionState ?? {}).length === 0 &&
    data.actorSnapshot === undefined &&
    data.errorMetadata === undefined
  );
}

async function visibleSummaryPage(
  page: readonly CursorSessionSummary[],
  surface: 'code' | 'partner' | undefined,
): Promise<CursorSessionSummary[]> {
  const candidates = page.filter((summary) => summaryMatchesVisibleScope(summary, surface));
  const visible: CursorSessionSummary[] = [];
  for (const summary of candidates) {
    if (!(await isConfirmedEmptySession(summary))) visible.push(summary);
  }
  return visible;
}

async function listSummaryPage(opts: CursorListSessionsOptions): Promise<CursorSessionSummary[]> {
  return (await activeImpl.listSessions(opts)) as CursorSessionSummary[];
}

async function listVisibleSummaryCandidates(opts: {
  readonly projectRoot?: string;
  readonly requestedLimit: number;
  readonly surface?: 'code' | 'partner';
}): Promise<{ summaries: CursorSessionSummary[]; limited: boolean }> {
  const visiblePage = async (page: CursorSessionSummary[]) => ({
    summaries: await visibleSummaryPage(page, opts.surface),
    limited: page.length >= MAX_PERSISTED_SESSION_SUMMARIES_TO_SCAN,
  });
  // Cursor pages can re-enumerate every file. Share the sidebar snapshot with
  // global search and only widen a scoped read if other projects filled the cap.
  const full = opts.requestedLimit === MAX_PERSISTED_SESSION_SUMMARIES_TO_SCAN;
  if (full || (opts.projectRoot && opts.requestedLimit <= DEFAULT_VISIBLE_SESSION_LIMIT)) {
    const snapshot = await loadGlobalSummarySnapshot();
    if (!opts.projectRoot) return visiblePage(snapshot);
    const root = canonProjectRoot(opts.projectRoot, IS_WIN_MAIN);
    const scoped = snapshot.filter((s) => {
      const path = s.runtimeInfo?.workspaceRoot ?? s.runtimeInfo?.gitRoot;
      return path && canonProjectRoot(path, IS_WIN_MAIN) === root;
    });
    const visible = await visibleSummaryPage(scoped, opts.surface);
    if (
      snapshot.length < MAX_PERSISTED_SESSION_SUMMARIES_TO_SCAN ||
      visible.length >= opts.requestedLimit
    )
      return {
        summaries: visible,
        limited: visible.length >= MAX_PERSISTED_SESSION_SUMMARIES_TO_SCAN,
      };
  }

  const baseOptions = {
    projectRoot: opts.projectRoot,
    scope: 'user' as const,
    // Partner is an exact persisted tag. Filter before cursor pagination so an
    // empty Partner project does not page through all Coder sessions merely to
    // establish that the result is empty. Untagged legacy sessions prevent the
    // same optimization for Coder.
    ...(opts.surface === 'partner' ? { tag: 'partner' } : {}),
  };
  const loadCompatibilityWindow = () =>
    listSummaryPage({
      ...baseOptions,
      limit: MAX_PERSISTED_SESSION_SUMMARIES_TO_SCAN,
    }).then(visiblePage);

  if (full) return loadCompatibilityWindow();
  let page = await listSummaryPage({
    ...baseOptions,
    limit: PERSISTED_SESSION_SUMMARY_PAGE_SIZE,
  });
  if (page.length === 0) return { summaries: [], limited: false };

  // KodaX <= 0.7.66 ignores cursor and does not return one. Preserve support
  // for the published dependency until the cursor-capable SDK is released.
  if (page.at(-1)?.cursor === undefined) {
    return page.length < PERSISTED_SESSION_SUMMARY_PAGE_SIZE
      ? visiblePage(page)
      : loadCompatibilityWindow();
  }

  const summaries: CursorSessionSummary[] = [];
  const seenCursors = new Set<string>();
  let scanned = 0;
  while (page.length > 0 && scanned < MAX_PERSISTED_SESSION_SUMMARIES_TO_SCAN) {
    const cursor = page.at(-1)?.cursor;
    if (!cursor || seenCursors.has(cursor)) {
      return loadCompatibilityWindow();
    }
    seenCursors.add(cursor);

    const remaining = MAX_PERSISTED_SESSION_SUMMARIES_TO_SCAN - scanned;
    const pageSlice = page.slice(0, remaining);
    scanned += pageSlice.length;
    summaries.push(...(await visibleSummaryPage(pageSlice, opts.surface)));
    if (
      summaries.length >= opts.requestedLimit ||
      page.length < PERSISTED_SESSION_SUMMARY_PAGE_SIZE
    ) {
      break;
    }
    if (scanned >= MAX_PERSISTED_SESSION_SUMMARIES_TO_SCAN) break;

    page = await listSummaryPage({
      ...baseOptions,
      cursor,
      limit: Math.min(PERSISTED_SESSION_SUMMARY_PAGE_SIZE, remaining),
    });
    // A cursor can disappear if another process deletes its session between
    // pages. Re-read one bounded compatibility window instead of hiding all
    // older sessions behind that race.
    if (page.length === 0 && remaining >= PERSISTED_SESSION_SUMMARY_PAGE_SIZE) {
      return loadCompatibilityWindow();
    }
  }
  return { summaries, limited: scanned >= MAX_PERSISTED_SESSION_SUMMARIES_TO_SCAN };
}

// Match the SDK list order before applying the sidebar's per-project limit.
function compareRecency(a: SdkSessionSummary, b: SdkSessionSummary): number {
  const time = (iso?: string) => Date.parse(iso ?? '') || 0;
  return (
    time(b.lastMessageAt ?? b.createdAt) - time(a.lastMessageAt ?? a.createdAt) ||
    time(b.createdAt) - time(a.createdAt) ||
    b.id.localeCompare(a.id)
  );
}

async function refreshSummaries(cache: NonNullable<typeof globalSummaryCache>) {
  const changed = new Set(cache.changed);
  const read = activeImpl.readSessionSummary!;
  const rows = await Promise.all(
    [...changed].map(async (id) => {
      const row = await read(id);
      return row?.id === id ? row : null;
    }),
  );
  const next = cache.summaries.filter((s) => !changed.has(s.id));
  // The SDK snapshot is already ordered. Insert only the bounded changes.
  for (const row of rows) {
    if (!row) continue;
    let lo = 0,
      hi = next.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (compareRecency(next[mid]!, row) < 0) lo = mid + 1;
      else hi = mid;
    }
    next.splice(lo, 0, row);
  }
  return next.slice(0, MAX_PERSISTED_SESSION_SUMMARIES_TO_SCAN);
}

async function loadGlobalSummarySnapshot(): Promise<CursorSessionSummary[]> {
  await ensureSessionContentBaseline();
  const cached =
    globalSummaryCache && globalSummaryCache.expiresAt > Date.now() ? globalSummaryCache : null;
  if (cached && cached.changed.size === 0) return cached.summaries;
  if (globalSummaryRequest !== null) return globalSummaryRequest;

  const generation = sessionListCacheGeneration;
  const refresh = cached
    ? refreshSummaries(cached)
    : listSummaryPage({
        scope: 'user',
        limit: MAX_PERSISTED_SESSION_SUMMARIES_TO_SCAN,
      });
  const request = refresh.then((summaries) => {
    if (generation === sessionListCacheGeneration) {
      globalSummaryCache = {
        expiresAt: cached?.expiresAt ?? Date.now() + SESSION_LIST_CACHE_TTL_MS,
        summaries,
        changed: new Set(),
      };
    }
    return summaries;
  });
  globalSummaryRequest = request;
  try {
    return await request;
  } finally {
    if (globalSummaryRequest === request) globalSummaryRequest = null;
  }
}

/**
 * 拉指定 projectRoot 下的 historical sessions（写盘的）。
 *
 * - opts.projectRoot 透传给 SDK 做 git-root scoping（SDK 自己负责正规化）
 * - scope 限制为 'user'——managed-task-worker 是子 agent 内部 session，不该在
 *   sidebar 当主对话显示
 * - limit 缺省 200——大于 F033 in-memory 的常见 100 量级，UI 翻滚也撑得住
 */
export async function listPersistedSessions(
  opts: Parameters<typeof listPersistedSessionPage>[0],
): Promise<PersistedSessionMeta[]> {
  return (await listPersistedSessionPage(opts)).sessions;
}
export async function listPersistedSessionPage(opts: {
  readonly projectRoot?: string;
  readonly limit?: number;
  readonly surface?: 'code' | 'partner';
}): Promise<SessionPage> {
  await ensureSessionContentBaseline();
  const key = JSON.stringify([
    opts.projectRoot === undefined ? null : canonProjectRoot(opts.projectRoot, IS_WIN_MAIN),
    opts.limit ?? DEFAULT_VISIBLE_SESSION_LIMIT,
    opts.surface ?? null,
  ]);
  const cached = persistedSessionListCache.get(key);
  if (cached !== undefined && cached.expiresAt > Date.now()) {
    persistedSessionListCache.delete(key);
    persistedSessionListCache.set(key, cached);
    return cached;
  }
  if (cached !== undefined) persistedSessionListCache.delete(key);

  const inFlight = persistedSessionListRequests.get(key);
  if (inFlight !== undefined) return inFlight;

  const generation = sessionListCacheGeneration;
  const request = listPersistedSessionsUncached(opts).then((page) => {
    if (generation === sessionListCacheGeneration) {
      persistedSessionListCache.set(key, {
        expiresAt: Date.now() + SESSION_LIST_CACHE_TTL_MS,
        ...page,
      });
      while (persistedSessionListCache.size > SESSION_LIST_CACHE_MAX) {
        const oldestKey = persistedSessionListCache.keys().next().value;
        if (oldestKey === undefined) break;
        persistedSessionListCache.delete(oldestKey);
      }
    }
    return page;
  });
  persistedSessionListRequests.set(key, request);
  try {
    return await request;
  } finally {
    if (persistedSessionListRequests.get(key) === request) {
      persistedSessionListRequests.delete(key);
    }
  }
}

async function listPersistedSessionsUncached(opts: {
  readonly projectRoot?: string;
  readonly limit?: number;
  readonly surface?: 'code' | 'partner';
}): Promise<SessionPage> {
  // SDK 0.7.46 (FEATURE_219) 真修了 cross-project filter bug —— storage.ts:1259
  // 现在 `currentGitRoot = gitRoot ?? (hostCwd ? getGitRoot(hostCwd) : null)`,
  // **不再** fallback `getGitRoot(undefined)` → `process.cwd()`。Space 不传 hostCwd
  // 构造 storage,所以 caller 不传 projectRoot 时 currentGitRoot=null → SDK 自动
  // 走"扫所有 projectKey 目录"分支返回全量 (storage.ts:1281)。
  //
  // 配合 listSessions fast-path guard (scope=user && !gitRoot && !before &&
  // !includeArchived → storage.list(undefined,{limit})),Space 端不再需要塞
  // sentinel `before` date 强制 slow path —— SDK fast path 也对了。
  //
  // 历史:
  //   v0.1.9 早期: 加 includeArchived:true 绕 0.7.45 bug (Space 进程 cwd =
  //                KodaX-Space → fallback gitRoot → 只看到自家 session)
  //   d410032: 改用 `before: '2999-...'` 触发 slow path (0.7.46 fast-path 内
  //            仍 fallback hostCwd,只是从 process.cwd 改成 hostCwd ≈ undefined
  //            → 行为没变)
  //   本次: SDK 0.7.46 storage.list 加 `this.hostCwd ?` 守门,不传 hostCwd
  //         就 currentGitRoot=null 走全量 → workaround 彻底不需要,恢复纯净调用
  const requestedLimit = Math.max(
    1,
    Math.min(opts.limit ?? DEFAULT_VISIBLE_SESSION_LIMIT, MAX_PERSISTED_SESSION_SUMMARIES_TO_SCAN),
  );
  // Space persists Coder/Partner ownership in SessionSummary.tag, including for
  // legacy records that have no runtimeInfo.surface. Keep that compatibility
  // mapping while using the newer SDK cursor when available. ACP and ephemeral
  // records are filtered before the caller's visible limit is applied.
  const { summaries, limited } = await listVisibleSummaryCandidates({
    projectRoot: opts.projectRoot,
    requestedLimit,
    surface: opts.surface,
  });
  const visibleSummaries = summaries.slice(0, requestedLimit);
  return { sessions: await withTitles(visibleSummaries), limited };
}

export async function readSessionsById(
  ids: readonly string[],
  surface?: Surface,
): Promise<PersistedSessionMeta[]> {
  await ensureSessionContentBaseline();
  const read = activeImpl.readSessionSummary;
  if (!read) {
    const wanted = new Set(ids);
    return (
      await listPersistedSessions({ surface, limit: MAX_PERSISTED_SESSION_SUMMARIES_TO_SCAN })
    ).filter((s) => wanted.has(s.sessionId));
  }
  const rows: SdkSessionSummary[] = [];
  for (let i = 0; i < ids.length; i += SUMMARY_READ_BATCH) {
    const batch = ids.slice(i, i + SUMMARY_READ_BATCH);
    const found = await Promise.all(batch.map((id) => read(id)));
    found.forEach((item, index) => {
      if (item && item.id === batch[index]) rows.push(item);
    });
  }
  return withTitles(await visibleSummaryPage(rows, surface));
}

async function withTitles(
  visibleSummaries: readonly SdkSessionSummary[],
): Promise<PersistedSessionMeta[]> {
  const store = getSessionTitleStore();
  const titles =
    visibleSummaries.length > 1 && store.readMany
      ? await store.readMany(visibleSummaries.map((s) => s.id))
      : undefined;
  const convert = (s: SdkSessionSummary, titleOverride?: string | null): PersistedSessionMeta => {
    return {
      sessionId: s.id,
      title: titleOverride ?? s.title,
      msgCount: s.msgCount,
      createdAt: s.createdAt,
      ...(s.lastMessageAt !== undefined ? { lastMessageAt: s.lastMessageAt } : {}),
      projectRoot: s.runtimeInfo?.workspaceRoot ?? s.runtimeInfo?.gitRoot,
      // F045: summary.tag remains the compatibility source of truth for Space
      // surfaces. Partner fallback scans can now push the exact tag into the
      // SDK; Coder still derives here so untagged legacy sessions remain visible.
      surface: sdkTagToSurface(s.tag),
    };
  };
  return titles
    ? visibleSummaries.map((s) => convert(s, titles.get(s.id)))
    : Promise.all(visibleSummaries.map(async (s) => convert(s, await store.read(s.id))));
}

/**
 * 持久化删除。仅 SDK 确认其他进程正在运行时返回 'busy'；其他删除失败向调用方抛出。
 *
 * 与 host.delete 区别：host.delete 是 dispose in-memory in-flight；这里是擦盘。
 * 通常调用顺序：host.delete (cancel + dispose) → deletePersistedSession (擦盘)。
 */
export async function deletePersistedSession(opts: {
  readonly sessionId: string;
}): Promise<'ok' | 'busy'> {
  const result = await activeImpl.deleteSession(opts.sessionId);
  if ('ok' in result) {
    invalidatePersistedSessionCache(opts.sessionId);
    return 'ok';
  }
  if (result.error.code === 'session_running') return 'busy';
  throw Object.assign(new Error(`Session could not be deleted: ${opts.sessionId}`), {
    code: 'session_delete_failed' as const,
  });
}

/**
 * 读单 session 完整数据（messages + title + lineage 等）。
 *
 * **LRU 缓存** (alpha.2)：session.history IPC 在用户点回旧 session 时调，无缓存时每次
 * 重读完整 jsonl (几 MB)。LRU 5 个 session 上限——刚好覆盖"最近用过的几个 session 切来
 * 切去"场景。缓存条目在 deletePersistedSession 时清掉，避免读到过期数据。
 *
 * 失效语义：进程内 mutation 与 SDK watchSessions 上报的跨进程文件变化都会按 Session ID
 * 清理 load/transcript/conversation 三类缓存，并通过 per-Session generation 拒绝正在返回的旧异步读取。
 *
 * 返回 null 当 sessionId 不存在。
 */
type LoadedSessionData = Awaited<ReturnType<SessionStoreImpl['loadSession']>>;
type AppendClientNoticeOptions = Parameters<SdkSessionModule['appendClientNotice']>[1];
type PersistedClientNoticeEntry = Awaited<ReturnType<SdkSessionModule['appendClientNotice']>>;

const LOAD_CACHE_MAX = 5;
const MAX_FRESH_READ_ATTEMPTS = 2;
const loadCache = new Map<string, LoadedSessionData>();
let persistedSessionCacheGeneration = 0;
const persistedSessionGenerationById = new Map<string, number>();

export function persistedSessionFreshnessToken(sessionId: string): string {
  return `${persistedSessionCacheGeneration}:${persistedSessionGenerationById.get(sessionId) ?? 0}`;
}

export async function loadPersistedSession(sessionId: string): Promise<LoadedSessionData | null> {
  await ensureSessionContentBaseline();
  for (let attempt = 0; attempt < MAX_FRESH_READ_ATTEMPTS; attempt += 1) {
    const cached = loadCache.get(sessionId);
    if (cached !== undefined) {
      // LRU recency bump: 删后重 set 让 Map iteration 顺序刷新（Map insertion order = 最近使用）
      loadCache.delete(sessionId);
      loadCache.set(sessionId, cached);
      return cached;
    }
    const loadToken = persistedSessionFreshnessToken(sessionId);
    // A known in-memory Session with no persisted record yet (fresh daemon or
    // mock session) reads as "no persisted data", not a storage failure.
    const data = await loadSessionToleratingMissing(sessionId);
    // A mutation may have invalidated this Session while the asynchronous read
    // was in flight. Re-read instead of repopulating the cache with a stale
    // pre-mutation snapshot.
    const stable = loadToken === persistedSessionFreshnessToken(sessionId);
    if (!stable && attempt + 1 < MAX_FRESH_READ_ATTEMPTS) continue;
    if (data === null) return null;
    if (!stable) return data;
    loadCache.set(sessionId, data);
    // Evict oldest 一直保持 <= MAX
    while (loadCache.size > LOAD_CACHE_MAX) {
      const oldestKey = loadCache.keys().next().value;
      if (oldestKey === undefined) break;
      loadCache.delete(oldestKey);
    }
    return data;
  }
  throw new Error(`Persisted Session read exhausted its bounded attempts for ${sessionId}.`);
}

/**
 * Read the exact persisted Session without consulting the UI-oriented LRU.
 * Ownership fences must observe cross-process retags immediately; a cached
 * Coder record could otherwise hide that the same ID is now Partner-owned.
 */
export async function loadPersistedSessionFresh(
  sessionId: string,
): Promise<LoadedSessionData | null> {
  for (let attempt = 0; attempt < MAX_FRESH_READ_ATTEMPTS; attempt += 1) {
    const loadToken = persistedSessionFreshnessToken(sessionId);
    // Ownership fences treat null as "no persisted authority to verify"; a
    // never-persisted Session has none.
    const data = await loadSessionToleratingMissing(sessionId);
    if (loadToken === persistedSessionFreshnessToken(sessionId)) return data;
  }
  throw Object.assign(
    new Error(`Persisted Session changed while verifying ${sessionId}; retry the operation.`),
    { code: 'data_changed' },
  );
}

/** Start the cross-process content watcher before a caller relies on a freshness token. */
export async function preparePersistedSessionFreshnessTracking(): Promise<void> {
  await ensureSessionContentBaseline();
}

export async function appendPersistedClientNotice(
  sessionId: string,
  options: AppendClientNoticeOptions,
): Promise<PersistedClientNoticeEntry | null> {
  if (!activeImpl.appendClientNotice) return null;
  try {
    const entry = await activeImpl.appendClientNotice(sessionId, options);
    if (entry !== null) invalidatePersistedSessionCache(sessionId);
    return entry;
  } catch (err) {
    console.warn(
      `[session-store] appendClientNotice failed: ${err instanceof Error ? err.message : String(err)}`,
    );
    return null;
  }
}

/**
 * 读单 session 的**完整 append-order transcript**（跨压缩边界），供 UI 滚动区回放。
 *
 * 背景（修 "压缩后历史消失"）：`loadSession` 只返回 active 分支——SDK 压缩会把压缩点
 * 之前的 turn 切成 inactive lineage，active 分支只剩"摘要 + 压缩后"，于是用户切回旧
 * session 时压缩前的对话在滚动区里凭空消失。SDK 0.7.51 起暴露 `loadFullTranscript`
 * 专门给 UI 回放用：按 append 顺序返回每个 transcript 条目（含 inactive），active
 * 分支另放 `activeMessages`。这里优先用它，`messages` 即完整历史。
 *
 * 向后兼容：injected mock / 老 SDK 无 loadFullTranscript 时回退到 `loadSession`
 * （active-only，即旧行为，不会更差）。返回 null 当 session 不存在。
 */
type TranscriptData =
  | NonNullable<Awaited<ReturnType<NonNullable<SessionStoreImpl['loadFullTranscript']>>>>
  | NonNullable<LoadedSessionData>;

const transcriptCache = new Map<string, TranscriptData>();

export type PersistedConversationHistoryData = NonNullable<
  Awaited<ReturnType<SdkSessionModule['readConversationHistory']>>
>;

export type PersistedConversationHistoryRead =
  | { readonly supported: false; readonly data: null }
  | { readonly supported: true; readonly data: PersistedConversationHistoryData | null };

const conversationHistoryCache = new Map<string, PersistedConversationHistoryData>();

/**
 * Read the SDK-owned ordinary-conversation projection. `supported:false` is reserved for old
 * injected test/legacy implementations; a supported `null` means the Session itself is missing.
 */
export async function loadPersistedConversationHistory(
  sessionId: string,
): Promise<PersistedConversationHistoryRead> {
  if (!activeImpl.readConversationHistory) return { supported: false, data: null };
  await ensureSessionContentBaseline();
  for (let attempt = 0; attempt < MAX_FRESH_READ_ATTEMPTS; attempt += 1) {
    const cached = conversationHistoryCache.get(sessionId);
    if (cached !== undefined) {
      conversationHistoryCache.delete(sessionId);
      conversationHistoryCache.set(sessionId, cached);
      return { supported: true, data: cached };
    }
    const loadToken = persistedSessionFreshnessToken(sessionId);
    // A history read of a known-but-never-persisted Session is legitimately
    // empty (a fresh daemon Session whose first Run failed before any entry
    // landed), not a storage failure; unrelated errors still propagate.
    const data = await readConversationHistoryToleratingMissing(sessionId);
    const stable = loadToken === persistedSessionFreshnessToken(sessionId);
    if (!stable && attempt + 1 < MAX_FRESH_READ_ATTEMPTS) continue;
    if (data === null) return { supported: true, data: null };
    if (!stable) return { supported: true, data };
    conversationHistoryCache.set(sessionId, data);
    while (conversationHistoryCache.size > LOAD_CACHE_MAX) {
      const oldestKey = conversationHistoryCache.keys().next().value;
      if (oldestKey === undefined) break;
      conversationHistoryCache.delete(oldestKey);
    }
    return { supported: true, data };
  }
  throw new Error(`Persisted conversation read exhausted its bounded attempts for ${sessionId}.`);
}

export async function loadPersistedTranscript(sessionId: string): Promise<TranscriptData | null> {
  await ensureSessionContentBaseline();
  for (let attempt = 0; attempt < MAX_FRESH_READ_ATTEMPTS; attempt += 1) {
    const cached = transcriptCache.get(sessionId);
    if (cached !== undefined) {
      transcriptCache.delete(sessionId);
      transcriptCache.set(sessionId, cached);
      return cached;
    }
    const loadToken = persistedSessionFreshnessToken(sessionId);
    let data: TranscriptData | null = null;
    if (activeImpl.loadFullTranscript) {
      try {
        data = await activeImpl.loadFullTranscript(sessionId);
      } catch (err) {
        console.warn(
          `[session-store] loadFullTranscript failed, falling back to active branch: ${err instanceof Error ? err.message : String(err)}`,
        );
        data = null;
      }
    }
    // Fallback: full transcript unavailable (old SDK / mock) → active branch only.
    // Same never-persisted contract: a Session with no persisted record has an
    // empty transcript. Unrelated storage errors propagate.
    if (data === null) {
      data = await loadSessionToleratingMissing(sessionId);
    }
    const stable = loadToken === persistedSessionFreshnessToken(sessionId);
    if (!stable && attempt + 1 < MAX_FRESH_READ_ATTEMPTS) continue;
    if (data === null) return null;
    if (!stable) return data;
    transcriptCache.set(sessionId, data);
    while (transcriptCache.size > LOAD_CACHE_MAX) {
      const oldestKey = transcriptCache.keys().next().value;
      if (oldestKey === undefined) break;
      transcriptCache.delete(oldestKey);
    }
    return data;
  }
  throw new Error(`Persisted transcript read exhausted its bounded attempts for ${sessionId}.`);
}

/** Mutator 调用——deletePersistedSession 后清对应缓存项。*/
export function invalidatePersistedSessionCache(sessionId: string): void {
  persistedSessionGenerationById.set(
    sessionId,
    (persistedSessionGenerationById.get(sessionId) ?? 0) + 1,
  );
  loadCache.delete(sessionId);
  transcriptCache.delete(sessionId);
  conversationHistoryCache.delete(sessionId);
  invalidatePersistedSessionListCache(sessionId);
}

/** 测试 / setStorageImpl 注入 mock 后清整张缓存。*/
export function clearPersistedSessionCache(): void {
  persistedSessionCacheGeneration += 1;
  persistedSessionGenerationById.clear();
  loadCache.clear();
  transcriptCache.clear();
  conversationHistoryCache.clear();
  invalidatePersistedSessionListCache();
}

/**
 * 监听 sessions 目录变更——文件 add / remove / change。回调里通常调
 * pushToRenderer('session.list-changed') 让 renderer 重拉 list。
 *
 * NEVER throws；返回的 close() 可幂等调用。
 */
export function watchPersistedSessions(
  callback: (event: { kind: 'add' | 'remove' | 'change'; sessionId: string }) => void,
): { close: () => void } {
  ensureSessionListWatcher();
  const sdkWatcher = activeImpl.watchSessions(callback);
  sessionContentSubscribers.add(callback);
  return {
    close: () => {
      sdkWatcher.close();
      sessionContentSubscribers.delete(callback);
    },
  };
}
