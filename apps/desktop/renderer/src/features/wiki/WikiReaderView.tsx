import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import type {
  WikiLogContentT,
  WikiPageContentT,
  WikiPageEntryT,
  WikiSnapshotMetaT,
  WikiSourceUpdateItemT,
  WikiSummaryT,
} from '@kodax-space/space-ipc-schema';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  ChevronLeft,
  FileDiff,
  FileText,
  History,
  Loader2,
  PanelLeft,
  RefreshCw,
  Search,
  Stethoscope,
  Upload,
  X,
} from 'lucide-react';
import { useI18n } from '../../i18n/I18nProvider.js';
import { requestConfirm } from '../../store/confirmStore.js';
import { pushToast } from '../../store/toastStore.js';
import { Markdown } from '../session/messages/Markdown.js';
import { WikiChangesView } from './WikiChangesView.js';
import { extractDroppedFilePaths } from './WikiIngestModal.js';
import { WikiLintView } from './WikiLintView.js';
import {
  canGoBack,
  canGoForward,
  createWikiHistory,
  currentHistoryEntry,
  formatBytesCompact,
  groupWikiPages,
  pickDefaultWikiPage,
  pushWikiHistory,
  stepWikiHistoryBack,
  stepWikiHistoryForward,
  type WikiHistoryEntry,
  type WikiHistoryState,
} from './wikiReaderModel.js';

export type WikiReaderTab = 'pages' | 'changes' | 'lint' | 'log';

export interface WikiExternalNavigationTarget {
  readonly wikiId: string;
  readonly relPath?: string;
  readonly heading?: string;
  readonly tab?: WikiReaderTab;
  readonly requestId: number;
}

export interface WikiReaderViewProps {
  readonly wikis: readonly WikiSummaryT[];
  readonly activeWikiId: string;
  readonly projectRoot: string | null;
  readonly activeProvider?: string;
  readonly externalTarget?: WikiExternalNavigationTarget | null;
  readonly onBackToLibrary: () => void;
  readonly onAddSources?: (wikiId: string) => void;
  readonly onDropFiles?: (wikiId: string, filePaths: readonly string[]) => void;
  readonly onWikiMutated?: () => void;
  readonly sourceUpdates?: readonly WikiSourceUpdateItemT[];
  readonly onReingestUpdates?: (wikiId: string) => void;
  readonly maintenanceBanner?: JSX.Element | null;
  /** Optional initial state for SSR/unit tests without Electron IPC. */
  readonly initialTab?: WikiReaderTab;
  readonly initialPages?: readonly WikiPageEntryT[];
  readonly initialPage?: WikiPageContentT | null;
  readonly initialHeading?: string;
  readonly initialLog?: WikiLogContentT | null;
  readonly initialSnapshots?: readonly WikiSnapshotMetaT[];
  readonly initialRedlink?: string | null;
}

function normalizeHeadingMatch(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function WikiReaderView({
  wikis,
  activeWikiId,
  projectRoot,
  activeProvider,
  externalTarget = null,
  onBackToLibrary,
  onAddSources,
  onDropFiles,
  onWikiMutated,
  sourceUpdates = [],
  onReingestUpdates,
  maintenanceBanner = null,
  initialTab = 'pages',
  initialPages,
  initialPage = null,
  initialHeading,
  initialLog = null,
  initialSnapshots,
  initialRedlink = null,
}: WikiReaderViewProps): JSX.Element {
  const { t } = useI18n();
  const contentScrollRef = useRef<HTMLDivElement | null>(null);
  const lastHandledRequestIdRef = useRef<number | null>(externalTarget?.requestId ?? null);
  const [dragOver, setDragOver] = useState(false);

  const [currentWikiId, setCurrentWikiId] = useState(
    externalTarget?.wikiId ?? initialPage?.wikiId ?? activeWikiId,
  );
  const [activeTab, setActiveTab] = useState<WikiReaderTab>(externalTarget?.tab ?? initialTab);
  const [pageListOpen, setPageListOpen] = useState(true);
  const [query, setQuery] = useState('');
  const [pages, setPages] = useState<readonly WikiPageEntryT[]>(initialPages ?? []);
  const [pagesLoading, setPagesLoading] = useState(false);
  const [pageContent, setPageContent] = useState<WikiPageContentT | null>(initialPage);
  const [pageLoading, setPageLoading] = useState(false);
  const [logContent, setLogContent] = useState<WikiLogContentT | null>(initialLog);
  const [logLoading, setLogLoading] = useState(false);
  const [snapshots, setSnapshots] = useState<readonly WikiSnapshotMetaT[]>(initialSnapshots ?? []);
  const [snapshotsLoading, setSnapshotsLoading] = useState(false);
  const [undoingSnapshotId, setUndoingSnapshotId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [redlinkNotice, setRedlinkNotice] = useState<string | null>(initialRedlink);
  const [history, setHistory] = useState<WikiHistoryState>(() => {
    if (externalTarget?.relPath) {
      return createWikiHistory({
        wikiId: externalTarget.wikiId,
        relPath: externalTarget.relPath,
        ...(externalTarget.heading ? { heading: externalTarget.heading } : {}),
      });
    }
    if (initialPage) {
      return createWikiHistory({
        wikiId: initialPage.wikiId,
        relPath: initialPage.relPath,
        ...(initialHeading ? { heading: initialHeading } : {}),
      });
    }
    return createWikiHistory();
  });

  const activeEntry = currentHistoryEntry(history);
  const historyRef = useRef(history);
  historyRef.current = history;
  const activeHeading = activeEntry?.heading ?? initialHeading;
  const currentWiki = useMemo(
    () => wikis.find((item) => item.id === currentWikiId) ?? null,
    [wikis, currentWikiId],
  );
  const groupedPages = useMemo(() => groupWikiPages(pages, query), [pages, query]);

  const loadPages = useCallback(async (wikiId: string): Promise<WikiPageEntryT[]> => {
    const bridge = window.kodaxSpace;
    if (!bridge) return [];
    setPagesLoading(true);
    setError(null);
    try {
      const res = await bridge.invoke('wiki.pages.list', { wikiId });
      if (!res.ok) {
        setError(res.error.message);
        setPages([]);
        return [];
      }
      setPages(res.data.pages);
      return res.data.pages;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setPages([]);
      return [];
    } finally {
      setPagesLoading(false);
    }
  }, []);

  const loadPage = useCallback(
    async (wikiId: string, relPath: string, isCancelled?: () => boolean): Promise<void> => {
      const bridge = window.kodaxSpace;
      if (!bridge) return;
      setPageLoading(true);
      setError(null);
      try {
        const res = await bridge.invoke('wiki.page.read', { wikiId, relPath });
        if (isCancelled?.()) return;
        if (!res.ok) {
          setError(res.error.message);
          return;
        }
        setPageContent(res.data);
      } catch (err) {
        if (isCancelled?.()) return;
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!isCancelled?.()) setPageLoading(false);
      }
    },
    [],
  );

  const loadLog = useCallback(async (wikiId: string): Promise<void> => {
    const bridge = window.kodaxSpace;
    if (!bridge) return;
    setLogLoading(true);
    setError(null);
    try {
      const res = await bridge.invoke('wiki.log.read', { wikiId, limit: 100 });
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      setLogContent(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLogLoading(false);
    }
  }, []);

  const loadSnapshots = useCallback(async (wikiId: string): Promise<void> => {
    const bridge = window.kodaxSpace;
    if (!bridge) return;
    setSnapshotsLoading(true);
    setError(null);
    try {
      const res = await bridge.invoke('wiki.snapshots.list', { wikiId });
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      setSnapshots(res.data.snapshots);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSnapshotsLoading(false);
    }
  }, []);

  const handleUndoSnapshot = useCallback(
    async (snapshot: WikiSnapshotMetaT): Promise<void> => {
      const bridge = window.kodaxSpace;
      if (!bridge) return;
      const confirmed = await requestConfirm({
        title: t('wiki.undoConfirmTitle'),
        message: t('wiki.undoConfirmBody', { summary: snapshot.summary }),
        confirmLabel: t('wiki.undoConfirmAction'),
        danger: true,
      });
      if (!confirmed) return;

      setUndoingSnapshotId(snapshot.snapshotId);
      setError(null);
      try {
        const res = await bridge.invoke('wiki.snapshot.undo', {
          wikiId: currentWikiId,
          snapshotId: snapshot.snapshotId,
        });
        if (!res.ok) {
          setError(res.error.message);
          return;
        }
        pushToast(
          t('wiki.undoSuccessToast', {
            restored: res.data.restoredFiles.length,
            deleted: res.data.deletedFiles.length,
          }),
          'success',
        );
        await Promise.all([loadSnapshots(currentWikiId), loadPages(currentWikiId)]);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setUndoingSnapshotId(null);
      }
    },
    [currentWikiId, loadPages, loadSnapshots, t],
  );

  const openEntry = useCallback((entry: WikiHistoryEntry, recordHistory: boolean): void => {
    setActiveTab('pages');
    setRedlinkNotice(null);
    setCurrentWikiId(entry.wikiId);
    if (recordHistory) {
      setHistory((prev) => pushWikiHistory(prev, entry));
    }
  }, []);

  // Load page list whenever active wiki changes; auto-pick index.md if no page is active for this wiki.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const listed = await loadPages(currentWikiId);
      if (cancelled || listed.length === 0) return;
      const current = currentHistoryEntry(historyRef.current);
      if (current && current.wikiId === currentWikiId) return;
      const fallback = pickDefaultWikiPage(listed);
      if (fallback) {
        openEntry({ wikiId: currentWikiId, relPath: fallback.relPath }, true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [currentWikiId, loadPages, openEntry]);

  // Load active page content whenever the active history entry changes.
  const activeEntryWikiId = activeEntry?.wikiId;
  const activeEntryRelPath = activeEntry?.relPath;
  useEffect(() => {
    if (!activeEntryWikiId || !activeEntryRelPath) return;
    let cancelled = false;
    void loadPage(activeEntryWikiId, activeEntryRelPath, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [activeEntryWikiId, activeEntryRelPath, loadPage]);

  // Respond to external navigation requests (e.g. clicking [[wikilink]] in chat).
  useEffect(() => {
    if (!externalTarget || lastHandledRequestIdRef.current === externalTarget.requestId) return;
    lastHandledRequestIdRef.current = externalTarget.requestId;
    if (externalTarget.relPath) {
      openEntry(
        {
          wikiId: externalTarget.wikiId,
          relPath: externalTarget.relPath,
          ...(externalTarget.heading ? { heading: externalTarget.heading } : {}),
        },
        true,
      );
    } else {
      setActiveTab(externalTarget.tab ?? 'pages');
      setRedlinkNotice(null);
      setCurrentWikiId(externalTarget.wikiId);
    }
  }, [externalTarget, openEntry]);

  // Load log.md when switching to Log tab or changing wiki while on Log tab.
  useEffect(() => {
    if (activeTab !== 'log') return;
    void loadLog(currentWikiId);
  }, [activeTab, currentWikiId, loadLog]);

  // Load snapshots when switching to Changes tab or changing wiki while on Changes tab.
  useEffect(() => {
    if (activeTab !== 'changes') return;
    void loadSnapshots(currentWikiId);
  }, [activeTab, currentWikiId, loadSnapshots]);

  // Auto-refresh pages, snapshots, and log when a Q8/Q27 chat run records changes for this wiki.
  useEffect(() => {
    const bridge = window.kodaxSpace;
    if (!bridge) return;
    return bridge.on('wiki.changes.recorded', (payload) => {
      if (!payload.changes.some((item) => item.wikiId === currentWikiId)) return;
      void loadPages(currentWikiId);
      if (activeTab === 'changes') void loadSnapshots(currentWikiId);
      if (activeTab === 'log') void loadLog(currentWikiId);
    });
  }, [activeTab, currentWikiId, loadLog, loadPages, loadSnapshots]);

  // Scroll to target heading when page content matches an active #heading anchor.
  useEffect(() => {
    if (!activeHeading || !pageContent || !contentScrollRef.current) return;
    const expected = normalizeHeadingMatch(activeHeading);
    const headings = contentScrollRef.current.querySelectorAll<HTMLElement>('[data-heading-text]');
    for (const element of headings) {
      const text = element.dataset.headingText ?? '';
      if (normalizeHeadingMatch(text) === expected) {
        element.scrollIntoView({ behavior: 'smooth', block: 'start' });
        break;
      }
    }
  }, [activeHeading, pageContent]);

  const handleWikiLinkClick = useCallback(
    (target: string): void => {
      const bridge = window.kodaxSpace;
      if (!bridge) return;
      void (async () => {
        try {
          const res = await bridge.invoke('wiki.resolveLink', {
            target,
            wikiId: currentWikiId,
            ...(projectRoot ? { projectRoot } : {}),
          });
          if (!res.ok) {
            setError(res.error.message);
            return;
          }
          if (res.data.resolved) {
            openEntry(
              {
                wikiId: res.data.wikiId,
                relPath: res.data.relPath,
                ...(res.data.heading ? { heading: res.data.heading } : {}),
              },
              true,
            );
          } else {
            setRedlinkNotice(res.data.target);
          }
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err));
        }
      })();
    },
    [currentWikiId, openEntry, projectRoot],
  );

  function handleBack(): void {
    const next = stepWikiHistoryBack(history);
    if (next === history) return;
    setHistory(next);
    const entry = currentHistoryEntry(next);
    if (entry) openEntry(entry, false);
  }

  function handleForward(): void {
    const next = stepWikiHistoryForward(history);
    if (next === history) return;
    setHistory(next);
    const entry = currentHistoryEntry(next);
    if (entry) openEntry(entry, false);
  }

  function handleRefresh(): void {
    if (activeTab === 'log') {
      void loadLog(currentWikiId);
      return;
    }
    if (activeTab === 'changes') {
      void loadSnapshots(currentWikiId);
      return;
    }
    void loadPages(currentWikiId);
    if (activeEntry && activeEntry.wikiId === currentWikiId) {
      void loadPage(activeEntry.wikiId, activeEntry.relPath);
    }
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>): void {
    if (!onDropFiles || !currentWiki?.exists) return;
    if (event.dataTransfer.types.includes('Files')) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      if (!dragOver) setDragOver(true);
    }
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>): void {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDragOver(false);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>): void {
    if (!onDropFiles || !currentWiki?.exists) return;
    event.preventDefault();
    setDragOver(false);
    const paths = extractDroppedFilePaths(event.dataTransfer);
    if (paths.length > 0) {
      onDropFiles(currentWikiId, paths);
    }
  }

  return (
    <div
      data-testid="wiki-reader"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`flex h-full min-h-0 flex-col bg-surface text-xs text-fg-primary ${
        dragOver ? 'ring-2 ring-inset ring-accent-border' : ''
      }`}
    >
      <header className="flex flex-shrink-0 flex-wrap items-center gap-1.5 border-b border-border-default px-3 py-2">
        <button
          type="button"
          data-testid="wiki-back-to-library"
          onClick={onBackToLibrary}
          className="inline-flex h-7 items-center gap-1 rounded-md border border-border-default bg-surface-2 px-2 text-[11px] text-fg-secondary hover:bg-hover-bg hover:text-fg-primary"
        >
          <ChevronLeft className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden />
          {t('wiki.backToLibrary')}
        </button>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <BookOpen className="h-3.5 w-3.5 flex-shrink-0 text-accent-ink" strokeWidth={1.75} aria-hidden />
            <span className="truncate font-medium text-fg-primary">
              {currentWiki?.name ?? currentWikiId}
            </span>
          </div>
        </div>

        <div className="inline-flex items-center overflow-hidden rounded-md border border-border-default bg-surface-2">
          <button
            type="button"
            data-testid="wiki-history-back"
            disabled={!canGoBack(history)}
            onClick={handleBack}
            title={t('wiki.historyBack')}
            aria-label={t('wiki.historyBack')}
            className="inline-flex h-7 w-7 items-center justify-center text-fg-secondary hover:bg-hover-bg hover:text-fg-primary disabled:opacity-35"
          >
            <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
          </button>
          <button
            type="button"
            data-testid="wiki-history-forward"
            disabled={!canGoForward(history)}
            onClick={handleForward}
            title={t('wiki.historyForward')}
            aria-label={t('wiki.historyForward')}
            className="inline-flex h-7 w-7 items-center justify-center border-l border-border-default text-fg-secondary hover:bg-hover-bg hover:text-fg-primary disabled:opacity-35"
          >
            <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
          </button>
        </div>

        <div
          role="tablist"
          className="inline-flex overflow-hidden rounded-md border border-border-default bg-surface-2 text-[11px]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'pages'}
            data-testid="wiki-tab-pages"
            onClick={() => setActiveTab('pages')}
            className={`inline-flex h-7 items-center gap-1 px-2.5 ${
              activeTab === 'pages'
                ? 'bg-accent-soft font-medium text-accent-ink'
                : 'text-fg-secondary hover:bg-hover-bg hover:text-fg-primary'
            }`}
          >
            <FileText className="h-3 w-3" strokeWidth={1.75} aria-hidden />
            {t('wiki.tabPages')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'changes'}
            data-testid="wiki-tab-changes"
            onClick={() => setActiveTab('changes')}
            className={`inline-flex h-7 items-center gap-1 border-l border-border-default px-2.5 ${
              activeTab === 'changes'
                ? 'bg-accent-soft font-medium text-accent-ink'
                : 'text-fg-secondary hover:bg-hover-bg hover:text-fg-primary'
            }`}
          >
            <FileDiff className="h-3 w-3" strokeWidth={1.75} aria-hidden />
            {t('wiki.tabChanges')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'lint'}
            data-testid="wiki-tab-lint"
            onClick={() => setActiveTab('lint')}
            className={`inline-flex h-7 items-center gap-1 border-l border-border-default px-2.5 ${
              activeTab === 'lint'
                ? 'bg-accent-soft font-medium text-accent-ink'
                : 'text-fg-secondary hover:bg-hover-bg hover:text-fg-primary'
            }`}
          >
            <Stethoscope className="h-3 w-3" strokeWidth={1.75} aria-hidden />
            <span>{t('wiki.tabLint')}</span>
            {currentWiki?.lintNudgeRecommended && (
              <span
                data-testid="wiki-reader-lint-nudge"
                title={t('wiki.lint.nudgeBadge')}
                className="h-1.5 w-1.5 rounded-full bg-warn"
              />
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'log'}
            data-testid="wiki-tab-log"
            onClick={() => setActiveTab('log')}
            className={`inline-flex h-7 items-center gap-1 border-l border-border-default px-2.5 ${
              activeTab === 'log'
                ? 'bg-accent-soft font-medium text-accent-ink'
                : 'text-fg-secondary hover:bg-hover-bg hover:text-fg-primary'
            }`}
          >
            <History className="h-3 w-3" strokeWidth={1.75} aria-hidden />
            {t('wiki.tabLog')}
          </button>
        </div>

        {activeTab === 'pages' && (
          <button
            type="button"
            onClick={() => setPageListOpen((open) => !open)}
            title={t('wiki.togglePageList')}
            aria-label={t('wiki.togglePageList')}
            aria-pressed={pageListOpen}
            className={`inline-flex h-7 w-7 items-center justify-center rounded-md border border-border-default ${
              pageListOpen
                ? 'bg-surface-2 text-fg-primary'
                : 'text-fg-secondary hover:bg-hover-bg hover:text-fg-primary'
            }`}
          >
            <PanelLeft className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
          </button>
        )}

        {onAddSources && (
          <button
            type="button"
            data-testid="wiki-reader-add-sources"
            disabled={!currentWiki?.exists}
            onClick={() => onAddSources(currentWikiId)}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-accent-border bg-accent-soft/70 px-2 text-[11px] font-medium text-accent-ink hover:bg-accent-soft disabled:opacity-40"
            title={t('wiki.ingest.addSources')}
            aria-label={t('wiki.ingest.addSources')}
          >
            <Upload className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
            <span>{t('wiki.ingest.addSources')}</span>
          </button>
        )}

        <button
          type="button"
          onClick={handleRefresh}
          title={t('wiki.refresh')}
          aria-label={t('wiki.refresh')}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border-default text-fg-secondary hover:bg-hover-bg hover:text-fg-primary"
        >
          {pagesLoading || pageLoading || logLoading || snapshotsLoading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} aria-hidden />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
          )}
        </button>
      </header>

      {maintenanceBanner}

      {sourceUpdates.length > 0 && onReingestUpdates && (
        <div
          data-testid="wiki-reader-source-updates"
          className="flex flex-shrink-0 items-center justify-between gap-2 border-b border-warn/30 bg-warn/10 px-3 py-1.5 text-[11px] text-warn"
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0" strokeWidth={1.75} aria-hidden />
            <span className="truncate">
              {t('wiki.sourceUpdates.banner', { count: sourceUpdates.length })}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onReingestUpdates(currentWikiId)}
            className="flex-shrink-0 rounded border border-warn/40 bg-surface px-2 py-0.5 text-[10px] font-medium text-fg-primary hover:bg-hover-bg"
          >
            {t('wiki.sourceUpdates.reingestAction')}
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex flex-shrink-0 items-start gap-2 border-b border-border-default bg-danger/10 px-3 py-2 text-[11px] text-danger"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" strokeWidth={1.75} aria-hidden />
          <span className="break-words">{error}</span>
        </div>
      )}

      {redlinkNotice && (
        <div
          role="status"
          data-testid="wiki-redlink-notice"
          className="flex flex-shrink-0 items-center justify-between gap-2 border-b border-warn/30 bg-warn/10 px-3 py-1.5 text-[11px] text-warn"
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0" strokeWidth={1.75} aria-hidden />
            <span className="break-words">{t('wiki.redlinkNotice', { target: redlinkNotice })}</span>
          </div>
          <button
            type="button"
            onClick={() => setRedlinkNotice(null)}
            aria-label={t('wiki.dismissNotice')}
            className="inline-flex h-5 w-5 flex-shrink-0 items-center justify-center rounded hover:bg-warn/20"
          >
            <X className="h-3 w-3" strokeWidth={1.8} aria-hidden />
          </button>
        </div>
      )}

      {activeTab === 'changes' ? (
        <WikiChangesView
          snapshots={snapshots}
          loading={snapshotsLoading}
          undoingId={undoingSnapshotId}
          onUndo={(snapshot) => void handleUndoSnapshot(snapshot)}
        />
      ) : activeTab === 'lint' ? (
        <WikiLintView
          wikiId={currentWikiId}
          {...(activeProvider ? { activeProvider } : {})}
          onOpenPage={(relPath) => openEntry({ wikiId: currentWikiId, relPath }, true)}
          onOpenChanges={() => setActiveTab('changes')}
          onWikiMutated={() => {
            void loadPages(currentWikiId);
            onWikiMutated?.();
          }}
        />
      ) : activeTab === 'log' ? (
        <div data-testid="wiki-log-view" className="min-h-0 flex-1 overflow-y-auto p-4">
          {logContent?.truncated && (
            <div
              data-testid="wiki-log-truncated"
              className="mb-3 rounded-md border border-border-default bg-surface-2 px-3 py-1.5 text-[11px] text-fg-muted"
            >
              {t('wiki.logTruncatedNotice')}
            </div>
          )}
          {!logContent || !logContent.exists || !logContent.content.trim() ? (
            <div className="flex min-h-[200px] flex-col items-center justify-center rounded-xl border border-dashed border-border-default p-6 text-center">
              <History className="mb-2 h-6 w-6 text-fg-faint" strokeWidth={1.6} aria-hidden />
              <div className="font-medium text-fg-secondary">{t('wiki.logEmptyTitle')}</div>
              <p className="mt-1 max-w-sm text-[11px] text-fg-muted">{t('wiki.logEmptyBody')}</p>
            </div>
          ) : (
            <Markdown content={logContent.content} onWikiLinkClick={handleWikiLinkClick} />
          )}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          {pageListOpen && (
            <aside
              data-testid="wiki-page-list"
              className="flex w-48 flex-shrink-0 flex-col border-r border-border-default bg-surface-2/40 sm:w-56"
            >
              <div className="border-b border-border-default p-2">
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-fg-muted"
                    strokeWidth={1.75}
                    aria-hidden
                  />
                  <input
                    type="text"
                    value={query}
                    onChange={(event) => setQuery(event.currentTarget.value)}
                    placeholder={t('wiki.searchPagesPlaceholder')}
                    className="w-full rounded-md border border-border-default bg-surface py-1 pl-7 pr-2 text-[11px] text-fg-primary outline-none focus:border-accent-border"
                  />
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-1.5 space-y-2.5">
                {pages.length === 0 ? (
                  <div className="px-2 py-4 text-center text-[11px] text-fg-muted">
                    {t('wiki.noPagesTitle')}
                  </div>
                ) : groupedPages.length === 0 ? (
                  <div className="px-2 py-4 text-center text-[11px] text-fg-muted">
                    {t('wiki.noMatchingPages')}
                  </div>
                ) : (
                  groupedPages.map((section) => (
                    <div key={section.group} className="space-y-0.5">
                      <div className="px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-fg-muted">
                        {section.group === 'root' ? t('wiki.groupRoot') : section.group}
                      </div>
                      {section.pages.map((page) => {
                        const selected =
                          pageContent?.wikiId === currentWikiId &&
                          pageContent.relPath === page.relPath;
                        return (
                          <button
                            key={page.relPath}
                            type="button"
                            onClick={() =>
                              openEntry({ wikiId: currentWikiId, relPath: page.relPath }, true)
                            }
                            title={page.relPath}
                            className={`flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-[11px] transition-colors ${
                              selected
                                ? 'bg-accent-soft font-medium text-accent-ink'
                                : 'text-fg-secondary hover:bg-hover-bg hover:text-fg-primary'
                            }`}
                          >
                            <FileText className="h-3 w-3 flex-shrink-0 opacity-70" strokeWidth={1.75} aria-hidden />
                            <span className="truncate">{page.title}</span>
                          </button>
                        );
                      })}
                    </div>
                  ))
                )}
              </div>
            </aside>
          )}

          <div ref={contentScrollRef} className="min-h-0 min-w-0 flex-1 overflow-y-auto p-4">
            {pageContent ? (
              <article className="space-y-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border-default pb-2">
                  <div className="min-w-0">
                    <div className="font-mono text-[10px] text-fg-muted">{pageContent.relPath}</div>
                    {activeHeading && (
                      <div className="mt-0.5 inline-flex rounded bg-accent-soft/70 px-1.5 py-0.5 text-[10px] text-accent-ink">
                        {t('wiki.headingTarget', { heading: activeHeading })}
                      </div>
                    )}
                  </div>
                  <span className="text-[10px] text-fg-muted">
                    {formatBytesCompact(pageContent.sizeBytes)}
                  </span>
                </div>
                <Markdown content={pageContent.content} onWikiLinkClick={handleWikiLinkClick} />
              </article>
            ) : (
              <div className="flex min-h-[200px] flex-col items-center justify-center rounded-xl border border-dashed border-border-default p-6 text-center">
                <BookOpen className="mb-2 h-6 w-6 text-fg-faint" strokeWidth={1.6} aria-hidden />
                <div className="font-medium text-fg-secondary">
                  {pages.length === 0 ? t('wiki.noPagesTitle') : t('wiki.selectPagePrompt')}
                </div>
                {pages.length === 0 && (
                  <p className="mt-1 max-w-sm text-[11px] text-fg-muted">{t('wiki.noPagesBody')}</p>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
