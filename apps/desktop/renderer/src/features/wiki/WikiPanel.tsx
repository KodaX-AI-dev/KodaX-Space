import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react';
import type {
  Project,
  ProviderInfo,
  WikiChangesRecordedT,
  WikiIngestEstimateT,
  WikiMaintenanceProgressT,
  WikiMountEvaluationT,
  WikiOperationKindT,
  WikiProjectMountT,
  WikiRecordedChangeItemT,
  WikiScopeT,
  WikiSourceUpdateItemT,
  WikiSummaryT,
  WikiTemplateIdT,
} from '@kodax-space/space-ipc-schema';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Check,
  FileDiff,
  FileText,
  FlaskConical,
  FolderKanban,
  FolderOpen,
  FolderPlus,
  Loader2,
  Lock,
  NotebookPen,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings2,
  Shield,
  ShieldAlert,
  Stethoscope,
  Trash2,
  Upload,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useAppStore } from '../../store/appStore.js';
import { requestConfirm } from '../../store/confirmStore.js';
import { pushToast } from '../../store/toastStore.js';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';
import { resolveConfiguredFastModel } from '../provider/fastModelSuggestion.js';
import {
  WIKI_TEMPLATE_OPTIONS,
  buildProviderOptions,
  formatAllowedProvidersLabel,
  resolveAllowedProvidersPatch,
  setProjectMountReadOnly,
  toggleProjectMount,
} from './wikiPanelModel.js';
import { useWikiNavigationStore } from './wikiNavigation.js';
import {
  notifyWikiMountsChanged,
  useActiveSessionProvider,
} from './wikiMountsStore.js';
import {
  WikiIngestModal,
  WikiMaintenanceBanner,
  extractDroppedFilePaths,
} from './WikiIngestModal.js';
import {
  WikiReaderView,
  type WikiExternalNavigationTarget,
} from './WikiReaderView.js';

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

const TEMPLATE_LABEL_KEY: Record<WikiTemplateIdT, MessageKey> = {
  general: 'wiki.template.general',
  project: 'wiki.template.project',
  research: 'wiki.template.research',
  dossier: 'wiki.template.dossier',
};

const TEMPLATE_ICON: Record<WikiTemplateIdT, LucideIcon> = {
  general: NotebookPen,
  project: FolderKanban,
  research: FlaskConical,
  dossier: Shield,
};

const SCOPE_LABEL_KEY: Record<WikiScopeT, MessageKey> = {
  user: 'wiki.scope.user',
  project: 'wiki.scope.project',
  external: 'wiki.scope.external',
};

const OPERATION_LABEL_KEY: Record<WikiOperationKindT, MessageKey> = {
  ingest: 'wiki.kind.ingest',
  save: 'wiki.kind.save',
  lint: 'wiki.kind.lint',
  organize: 'wiki.kind.organize',
  undo: 'wiki.kind.undo',
  migrate: 'wiki.kind.migrate',
};

export interface UndoRecordedWikiChangeDeps {
  readonly invokeUndo: (
    wikiId: string,
    snapshotId: string,
  ) => Promise<
    | {
        readonly ok: true;
        readonly data: {
          readonly restoredFiles: readonly string[];
          readonly deletedFiles: readonly string[];
        };
      }
    | { readonly ok: false; readonly error: { readonly message: string } }
  >;
  readonly confirm: (item: WikiRecordedChangeItemT) => Promise<boolean>;
}

export async function undoRecordedWikiChange(
  item: WikiRecordedChangeItemT,
  deps: UndoRecordedWikiChangeDeps,
): Promise<
  | { readonly status: 'cancelled' }
  | { readonly status: 'undone'; readonly restored: number; readonly deleted: number }
  | { readonly status: 'error'; readonly message: string }
> {
  const confirmed = await deps.confirm(item);
  if (!confirmed) return { status: 'cancelled' };
  const res = await deps.invokeUndo(item.wikiId, item.changeId);
  if (!res.ok) return { status: 'error', message: res.error.message };
  return {
    status: 'undone',
    restored: res.data.restoredFiles.length,
    deleted: res.data.deletedFiles.length,
  };
}

export interface WikiPanelProps {
  /** Optional initial state for SSR/unit tests without an Electron IPC bridge. */
  readonly initialWikis?: readonly WikiSummaryT[];
  readonly initialMounts?: readonly WikiProjectMountT[];
  readonly initialEvaluations?: readonly WikiMountEvaluationT[];
  readonly initialSourceUpdatesByWikiId?: Readonly<
    Record<string, readonly WikiSourceUpdateItemT[]>
  >;
  readonly initialMaintenanceProgress?: WikiMaintenanceProgressT | null;
  readonly initialRecordedChanges?: WikiChangesRecordedT | null;
  readonly projectRootOverride?: string | null;
  readonly projectsOverride?: readonly Project[];
  readonly providersOverride?: readonly ProviderInfo[];
  readonly activeProviderOverride?: string | null;
}

function projectDisplayName(projectPath: string, projects: readonly Project[]): string {
  const matched = projects.find((item) => item.path === projectPath);
  if (matched?.name?.trim()) return matched.name.trim();
  const normalized = projectPath.replace(/[\\/]+$/, '');
  const parts = normalized.split(/[\\/]/);
  return parts[parts.length - 1] || projectPath;
}

export function WikiPanel({
  initialWikis,
  initialMounts,
  initialEvaluations,
  initialSourceUpdatesByWikiId,
  initialMaintenanceProgress = null,
  initialRecordedChanges = null,
  projectRootOverride,
  projectsOverride,
  providersOverride,
  activeProviderOverride,
}: WikiPanelProps = {}): JSX.Element {
  const { t } = useI18n();
  const storeProjectPath = useAppStore((s) => s.currentProjectPath);
  const storeProjects = useAppStore((s) => s.projects);
  const storeProviders = useAppStore((s) => s.providers);
  const storeActiveProvider = useActiveSessionProvider();
  const currentProjectPath =
    projectRootOverride !== undefined ? projectRootOverride : storeProjectPath;
  const allProjects = projectsOverride ?? storeProjects;
  const selectableProjects = useMemo(() => {
    const active = allProjects.filter((item) => !item.archived);
    if (currentProjectPath && !active.some((item) => item.path === currentProjectPath)) {
      return [
        {
          path: currentProjectPath,
          name: projectDisplayName(currentProjectPath, allProjects),
          addedAt: 0,
          lastUsedAt: 0,
        },
        ...active,
      ];
    }
    return active;
  }, [allProjects, currentProjectPath]);
  const [selectedProjectPath, setSelectedProjectPath] = useState<string | null>(
    () => currentProjectPath ?? selectableProjects[0]?.path ?? null,
  );
  const prevCurrentProjectRef = useRef<string | null>(currentProjectPath);
  useEffect(() => {
    const currentChanged = prevCurrentProjectRef.current !== currentProjectPath;
    prevCurrentProjectRef.current = currentProjectPath;
    if (currentChanged && currentProjectPath) {
      setSelectedProjectPath(currentProjectPath);
      return;
    }
    if (
      selectedProjectPath === null ||
      !selectableProjects.some((item) => item.path === selectedProjectPath)
    ) {
      setSelectedProjectPath(currentProjectPath ?? selectableProjects[0]?.path ?? null);
    }
  }, [currentProjectPath, selectableProjects, selectedProjectPath]);
  const targetProjectPath = selectedProjectPath ?? currentProjectPath;
  const targetProjectName = targetProjectPath
    ? projectDisplayName(targetProjectPath, selectableProjects)
    : null;
  const providers = providersOverride ?? storeProviders;
  const activeProvider =
    activeProviderOverride !== undefined
      ? (activeProviderOverride ?? undefined)
      : storeActiveProvider;
  const activeFastModel = useMemo(
    () =>
      activeProvider
        ? resolveConfiguredFastModel(providers.find((p) => p.id === activeProvider))
        : null,
    [activeProvider, providers],
  );

  const [wikis, setWikis] = useState<readonly WikiSummaryT[]>(initialWikis ?? []);
  const [mounts, setMounts] = useState<readonly WikiProjectMountT[]>(initialMounts ?? []);
  const [evaluations, setEvaluations] = useState<readonly WikiMountEvaluationT[]>(
    initialEvaluations ?? [],
  );
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [createTemplate, setCreateTemplate] = useState<WikiTemplateIdT>('general');
  const [editingWikiId, setEditingWikiId] = useState<string | null>(null);
  const [readerTarget, setReaderTarget] = useState<WikiExternalNavigationTarget | null>(null);
  const [sourceUpdatesByWikiId, setSourceUpdatesByWikiId] = useState<
    Readonly<Record<string, readonly WikiSourceUpdateItemT[]>>
  >(initialSourceUpdatesByWikiId ?? {});
  const [ingestDraft, setIngestDraft] = useState<{
    readonly estimate: WikiIngestEstimateT;
    readonly runOrganize: boolean;
    readonly reingestAsNewVersion: boolean;
    readonly useFastModel: boolean;
  } | null>(null);
  const [ingestSubmitting, setIngestSubmitting] = useState(false);
  const [maintenanceProgress, setMaintenanceProgress] =
    useState<WikiMaintenanceProgressT | null>(initialMaintenanceProgress);
  const [recordedChanges, setRecordedChanges] =
    useState<WikiChangesRecordedT | null>(initialRecordedChanges);
  const [undoingRecordedId, setUndoingRecordedId] = useState<string | null>(null);
  const pendingNavigation = useWikiNavigationStore((s) => s.pendingRequest);
  const consumePendingNavigation = useWikiNavigationStore((s) => s.consumePendingRequest);

  useEffect(() => {
    if (!pendingNavigation) return;
    setReaderTarget({
      wikiId: pendingNavigation.wikiId,
      relPath: pendingNavigation.relPath,
      ...(pendingNavigation.heading ? { heading: pendingNavigation.heading } : {}),
      requestId: pendingNavigation.requestId,
    });
    consumePendingNavigation(pendingNavigation.requestId);
  }, [pendingNavigation, consumePendingNavigation]);

  const mountById = useMemo(
    () => new Map(mounts.map((mount) => [mount.wikiId, mount])),
    [mounts],
  );
  const evaluationById = useMemo(
    () => new Map(evaluations.map((item) => [item.wikiId, item])),
    [evaluations],
  );

  const checkUpdatesForWikis = useCallback(async (wikiList: readonly WikiSummaryT[]): Promise<void> => {
    const bridge = window.kodaxSpace;
    if (!bridge) return;
    const existing = wikiList.filter((wiki) => wiki.exists);
    if (existing.length === 0) {
      setSourceUpdatesByWikiId({});
      return;
    }
    const entries = await Promise.all(
      existing.map(async (wiki) => {
        try {
          const res = await bridge.invoke('wiki.source.checkUpdates', { wikiId: wiki.id });
          return res.ok ? ([wiki.id, res.data.updates] as const) : ([wiki.id, []] as const);
        } catch {
          return [wiki.id, []] as const;
        }
      }),
    );
    const next: Record<string, readonly WikiSourceUpdateItemT[]> = {};
    for (const [id, updates] of entries) {
      if (updates.length > 0) next[id] = updates;
    }
    setSourceUpdatesByWikiId(next);
  }, []);

  const refresh = useCallback(async (): Promise<void> => {
    const bridge = window.kodaxSpace;
    if (!bridge) return;
    setLoading(true);
    setError(null);
    try {
      const [listRes, mountsRes] = await Promise.all([
        bridge.invoke('wiki.list', undefined),
        targetProjectPath
          ? bridge.invoke('wiki.mounts.list', {
              projectRoot: targetProjectPath,
              ...(activeProvider ? { activeProvider } : {}),
            })
          : Promise.resolve(null),
      ]);
      if (!listRes.ok) {
        setError(listRes.error.message);
      } else {
        setWikis(listRes.data.wikis);
        void checkUpdatesForWikis(listRes.data.wikis);
      }
      if (mountsRes === null) {
        setMounts([]);
        setEvaluations([]);
      } else if (!mountsRes.ok) {
        setError(mountsRes.error.message);
      } else {
        setMounts(mountsRes.data.mounts);
        setEvaluations(mountsRes.data.evaluations ?? []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [targetProjectPath, activeProvider, checkUpdatesForWikis]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const bridge = window.kodaxSpace;
    if (!bridge) return;
    const unsubMaintenance = bridge.on('wiki.maintenance.progress', (payload) => {
      setMaintenanceProgress(payload);
      if (payload.phase === 'done' || payload.phase === 'cancelled' || payload.phase === 'failed') {
        void refresh();
      }
    });
    const unsubRecorded = bridge.on('wiki.changes.recorded', (payload) => {
      setRecordedChanges(payload);
      void refresh();
    });
    return () => {
      unsubMaintenance();
      unsubRecorded();
    };
  }, [refresh]);

  async function saveMounts(nextMounts: readonly WikiProjectMountT[], targetId: string): Promise<void> {
    const bridge = window.kodaxSpace;
    if (!bridge || !targetProjectPath) return;
    const previous = mounts;
    setMounts(nextMounts);
    setBusyId(`mount:${targetId}`);
    setError(null);
    try {
      const res = await bridge.invoke('wiki.mounts.set', {
        projectRoot: targetProjectPath,
        mounts: [...nextMounts],
      });
      if (!res.ok) {
        setMounts(previous);
        setError(res.error.message);
      } else {
        setMounts(res.data.mounts);
        notifyWikiMountsChanged();
        await refresh();
      }
    } catch (err) {
      setMounts(previous);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  }

  async function handleRegisterExternal(): Promise<void> {
    const bridge = window.kodaxSpace;
    if (!bridge) return;
    setBusyId('registerExternal');
    setError(null);
    try {
      const picked = await bridge.invoke('project.openDialog', undefined);
      if (!picked.ok) {
        setError(picked.error.message);
        return;
      }
      if (!picked.data.path) return;

      const res = await bridge.invoke('wiki.registerExternal', { rootDir: picked.data.path });
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      pushToast(
        t(res.data.alreadyRegistered ? 'wiki.alreadyRegisteredToast' : 'wiki.registeredToast', {
          name: res.data.wiki.name,
        }),
        'success',
      );
      notifyWikiMountsChanged();
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  }

  async function handleOpenFolder(wikiId: string): Promise<void> {
    const bridge = window.kodaxSpace;
    if (!bridge) return;
    setBusyId(`open:${wikiId}`);
    setError(null);
    try {
      const res = await bridge.invoke('wiki.openFolder', { wikiId });
      if (!res.ok) {
        setError(res.error.message);
      } else if (!res.data.opened) {
        setError(t('wiki.openFolderFailed'));
      }
    } finally {
      setBusyId(null);
    }
  }

  async function handleUnregister(wiki: WikiSummaryT): Promise<void> {
    const bridge = window.kodaxSpace;
    if (!bridge) return;
    const confirmed = await requestConfirm({
      title: t('wiki.unregisterConfirmTitle'),
      message: t('wiki.unregisterConfirmBody', { name: wiki.name }),
      confirmLabel: t('wiki.unregisterConfirmAction'),
      danger: true,
    });
    if (!confirmed) return;

    setBusyId(`unregister:${wiki.id}`);
    setError(null);
    try {
      const res = await bridge.invoke('wiki.unregister', { wikiId: wiki.id });
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      if (editingWikiId === wiki.id) setEditingWikiId(null);
      if (readerTarget?.wikiId === wiki.id) setReaderTarget(null);
      pushToast(t('wiki.unregisteredToast', { name: wiki.name }), 'success');
      notifyWikiMountsChanged();
      await refresh();
    } finally {
      setBusyId(null);
    }
  }

  const startIngestEstimate = useCallback(
    async (
      wikiId: string,
      filePaths: readonly string[],
      reingestAsNewVersion: boolean,
    ): Promise<void> => {
      const bridge = window.kodaxSpace;
      if (!bridge || filePaths.length === 0) return;
      setBusyId(`ingest:${wikiId}`);
      setError(null);
      try {
        const res = await bridge.invoke('wiki.ingest.estimate', {
          wikiId,
          filePaths: [...filePaths],
        });
        if (!res.ok) {
          setError(res.error.message);
          return;
        }
        setIngestDraft({
          estimate: res.data,
          runOrganize: res.data.organizeRecommended,
          reingestAsNewVersion,
          useFastModel: false,
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusyId(null);
      }
    },
    [],
  );

  const handleAddSources = useCallback(
    async (wikiId: string): Promise<void> => {
      const bridge = window.kodaxSpace;
      if (!bridge) return;
      setBusyId(`pick:${wikiId}`);
      setError(null);
      try {
        const picked = await bridge.invoke('wiki.pickFiles', undefined);
        if (!picked.ok) {
          setError(picked.error.message);
          return;
        }
        if (picked.data.filePaths.length === 0) return;
        await startIngestEstimate(wikiId, picked.data.filePaths, false);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusyId(null);
      }
    },
    [startIngestEstimate],
  );

  const handleReingestUpdates = useCallback(
    (wikiId: string): void => {
      const updates = sourceUpdatesByWikiId[wikiId] ?? [];
      if (updates.length === 0) return;
      void startIngestEstimate(
        wikiId,
        updates.map((item) => item.origin),
        true,
      );
    },
    [sourceUpdatesByWikiId, startIngestEstimate],
  );

  async function handleConfirmIngest(): Promise<void> {
    const bridge = window.kodaxSpace;
    if (!bridge || !ingestDraft) return;
    const validPaths = ingestDraft.estimate.files
      .filter((file) => !file.error && !file.unsupportedBinary && !file.unchanged)
      .map((file) => file.filePath);
    if (validPaths.length === 0) return;

    const draft = ingestDraft;
    setIngestSubmitting(true);
    setIngestDraft(null);
    setError(null);
    try {
      const ingestModel = draft.useFastModel && activeFastModel ? activeFastModel : undefined;
      const res = await bridge.invoke('wiki.ingest.run', {
        wikiId: draft.estimate.wikiId,
        filePaths: validPaths,
        ...(activeProvider ? { provider: activeProvider } : {}),
        ...(ingestModel ? { model: ingestModel } : {}),
        runOrganizeAfterBatch: draft.runOrganize,
        reingestAsNewVersion: draft.reingestAsNewVersion,
      });
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIngestSubmitting(false);
    }
  }

  async function handleCancelIngest(): Promise<void> {
    const bridge = window.kodaxSpace;
    if (!bridge || !maintenanceProgress) return;
    await bridge.invoke('wiki.ingest.cancel', { jobId: maintenanceProgress.jobId });
  }

  async function handleUndoRecordedChange(item: WikiRecordedChangeItemT): Promise<void> {
    const bridge = window.kodaxSpace;
    if (!bridge) return;
    setUndoingRecordedId(item.changeId);
    setError(null);
    try {
      const outcome = await undoRecordedWikiChange(item, {
        confirm: (target) =>
          requestConfirm({
            title: t('wiki.undoConfirmTitle'),
            message: t('wiki.undoConfirmBody', { summary: target.summary }),
            confirmLabel: t('wiki.undoConfirmAction'),
            danger: true,
          }),
        invokeUndo: (wikiId, snapshotId) =>
          bridge.invoke('wiki.snapshot.undo', { wikiId, snapshotId }),
      });
      if (outcome.status === 'error') {
        setError(outcome.message);
        return;
      }
      if (outcome.status === 'undone') {
        pushToast(
          t('wiki.undoSuccessToast', {
            restored: outcome.restored,
            deleted: outcome.deleted,
          }),
          'success',
        );
        setRecordedChanges((current) => {
          if (!current) return null;
          const remaining = current.changes.filter((entry) => entry.changeId !== item.changeId);
          return remaining.length > 0 ? { ...current, changes: remaining } : null;
        });
        await refresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setUndoingRecordedId(null);
    }
  }

  const recordedChangesBanner =
    recordedChanges && recordedChanges.changes.length > 0 ? (
      <WikiRecordedChangesBanner
        t={t}
        event={recordedChanges}
        undoingChangeId={undoingRecordedId}
        onViewChanges={(wikiId) =>
          setReaderTarget({
            wikiId,
            tab: 'changes',
            requestId: Date.now(),
          })
        }
        onUndo={(item) => void handleUndoRecordedChange(item)}
        onDismiss={() => setRecordedChanges(null)}
      />
    ) : null;

  const maintenanceBanner =
    maintenanceProgress || recordedChangesBanner ? (
      <>
        {maintenanceProgress && (
          <WikiMaintenanceBanner
            progress={maintenanceProgress}
            onCancel={() => void handleCancelIngest()}
            onOpenChanges={(wikiId) =>
              setReaderTarget({
                wikiId,
                tab: 'changes',
                requestId: Date.now(),
              })
            }
            onDismiss={() => setMaintenanceProgress(null)}
          />
        )}
        {recordedChangesBanner}
      </>
    ) : null;

  const isMaintenanceRunning =
    maintenanceProgress !== null &&
    (maintenanceProgress.phase === 'extracting' ||
      maintenanceProgress.phase === 'ingesting' ||
      maintenanceProgress.phase === 'organizing');

  const ingestModal = ingestDraft ? (
    <WikiIngestModal
      estimate={ingestDraft.estimate}
      runOrganize={ingestDraft.runOrganize}
      reingestAsNewVersion={ingestDraft.reingestAsNewVersion}
      submitting={ingestSubmitting}
      fastModel={activeFastModel}
      useFastModel={ingestDraft.useFastModel}
      onToggleOrganize={(checked) =>
        setIngestDraft((current) => (current ? { ...current, runOrganize: checked } : null))
      }
      onToggleFastModel={(checked) =>
        setIngestDraft((current) => (current ? { ...current, useFastModel: checked } : null))
      }
      onConfirm={() => void handleConfirmIngest()}
      onCancel={() => setIngestDraft(null)}
    />
  ) : null;

  if (readerTarget) {
    return (
      <>
        <WikiReaderView
          wikis={wikis}
          activeWikiId={readerTarget.wikiId}
          projectRoot={targetProjectPath}
          {...(activeProvider ? { activeProvider } : {})}
          externalTarget={readerTarget}
          onBackToLibrary={() => setReaderTarget(null)}
          onAddSources={(wikiId) => void handleAddSources(wikiId)}
          onDropFiles={(wikiId, paths) => void startIngestEstimate(wikiId, paths, false)}
          onWikiMutated={() => void refresh()}
          sourceUpdates={sourceUpdatesByWikiId[readerTarget.wikiId] ?? []}
          onReingestUpdates={handleReingestUpdates}
          maintenanceBanner={maintenanceBanner}
        />
        {ingestModal}
      </>
    );
  }

  const openCreateWithTemplate = (templateId: WikiTemplateIdT): void => {
    setCreateTemplate(templateId);
    setCreateOpen(true);
  };

  return (
    <div
      data-testid="wiki-panel"
      className="flex h-full min-h-0 flex-col bg-bg text-xs text-fg-primary"
    >
      <header className="flex flex-shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border-default bg-surface px-5 py-3.5">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl border border-accent-border bg-accent-soft text-accent-ink">
            <BookOpen className="h-4.5 w-4.5" strokeWidth={1.75} aria-hidden />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-base font-semibold tracking-tight text-fg-primary">
                {t('wiki.title')}
              </span>
              <span className="rounded-full border border-accent-border bg-accent-soft px-2 py-0.5 text-[10px] font-semibold text-accent-ink">
                {t('wiki.llmWikiBadge')}
              </span>
              {targetProjectPath && targetProjectName && (
                <div className="inline-flex items-center gap-1.5 rounded-full border border-border-default bg-surface-2 px-2 py-0.5 text-[11px] text-fg-secondary">
                  <FolderOpen className="h-3 w-3 flex-shrink-0 text-fg-muted" strokeWidth={1.75} aria-hidden />
                  {selectableProjects.length > 1 ? (
                    <select
                      data-testid="wiki-project-selector"
                      aria-label={t('wiki.targetProjectAria')}
                      value={targetProjectPath}
                      onChange={(event) => setSelectedProjectPath(event.currentTarget.value)}
                      className="max-w-[180px] cursor-pointer truncate bg-transparent pr-1 font-medium text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      {selectableProjects.map((project) => (
                        <option key={project.path} value={project.path}>
                          {project.name}
                          {project.path === currentProjectPath
                            ? ` (${t('wiki.currentProjectSuffix')})`
                            : ''}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span
                      data-testid="wiki-target-project-name"
                      className="max-w-[180px] truncate font-medium text-fg-primary"
                      title={targetProjectPath}
                    >
                      {targetProjectName}
                    </span>
                  )}
                  <span className="text-fg-muted">·</span>
                  <span className="text-[10px] text-fg-muted">
                    {t('wiki.mountedCountShort', { count: mounts.length })}
                  </span>
                </div>
              )}
            </div>
            <div className="mt-0.5 truncate text-[11px] text-fg-muted">{t('wiki.subtitle')}</div>
          </div>
        </div>

        <div className="flex flex-shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void refresh()}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border-strong bg-surface text-fg-secondary hover:bg-hover-bg hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            title={t('wiki.refresh')}
            aria-label={t('wiki.refresh')}
          >
            {loading ? (
              <Loader2
                className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
                strokeWidth={1.75}
                aria-hidden
              />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
            )}
          </button>
          <button
            type="button"
            data-testid="wiki-register-external"
            disabled={busyId === 'registerExternal'}
            onClick={() => void handleRegisterExternal()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-3 text-xs font-medium text-fg-primary hover:bg-hover-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
          >
            {busyId === 'registerExternal' ? (
              <Loader2
                className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
                strokeWidth={1.75}
                aria-hidden
              />
            ) : (
              <FolderPlus className="h-3.5 w-3.5 text-fg-muted" strokeWidth={1.75} aria-hidden />
            )}
            {t('wiki.registerExternalButton')}
          </button>
          <button
            type="button"
            data-testid="wiki-create-open"
            onClick={() => setCreateOpen((open) => !open)}
            className="btn-accent inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
            {t('wiki.createButton')}
          </button>
        </div>
      </header>

      {!targetProjectPath && (
        <div className="flex-shrink-0 border-b border-border-default bg-surface-2/80 px-5 py-2 text-[11px] text-fg-muted">
          {t('wiki.noProjectHint')}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex flex-shrink-0 items-start gap-2 border-b border-border-default bg-danger/10 px-5 py-2.5 text-[11px] text-danger"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" strokeWidth={1.75} aria-hidden />
          <span className="break-words">{error}</span>
        </div>
      )}

      {maintenanceBanner}

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-6">
        <div className="mx-auto max-w-4xl space-y-4">
          {createOpen && (
            <WikiCreateForm
              key={createTemplate}
              t={t}
              initialTemplate={createTemplate}
              currentProjectPath={targetProjectPath}
              onClose={() => setCreateOpen(false)}
              onCreated={async (createdName) => {
                setCreateOpen(false);
                pushToast(t('wiki.createdToast', { name: createdName }), 'success');
                notifyWikiMountsChanged();
                await refresh();
              }}
              onError={setError}
            />
          )}

          {wikis.length === 0 ? (
            <section
              data-testid="wiki-empty-launcher"
              className="space-y-5 rounded-2xl border border-border-default bg-surface p-6 shadow-sm"
            >
              <div className="max-w-2xl space-y-2">
                <h2 className="text-base font-semibold tracking-tight text-fg-primary">
                  {t('wiki.emptyTitle')}
                </h2>
                <p className="text-xs leading-relaxed text-fg-secondary">
                  {t('wiki.launcherLead')}
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  {(
                    [
                      'wiki.launcherFeatureMarkdown',
                      'wiki.launcherFeatureLinks',
                      'wiki.launcherFeatureUndo',
                    ] as const
                  ).map((key) => (
                    <span
                      key={key}
                      className="inline-flex items-center gap-1.5 rounded-md border border-border-default bg-surface-2 px-2.5 py-1 text-[11px] text-fg-secondary"
                    >
                      <Check className="h-3 w-3 text-ok" strokeWidth={2.2} aria-hidden />
                      <span>{t(key)}</span>
                    </span>
                  ))}
                </div>
              </div>

              <div className="space-y-2.5">
                <div className="text-xs font-semibold text-fg-secondary">
                  {t('wiki.launcherTemplatesTitle')}
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {WIKI_TEMPLATE_OPTIONS.map((option) => {
                    const TemplateIcon = TEMPLATE_ICON[option.id];
                    return (
                      <button
                        key={option.id}
                        type="button"
                        data-testid={`wiki-template-card-${option.id}`}
                        onClick={() => openCreateWithTemplate(option.id)}
                        className="group flex items-start gap-3 rounded-xl border border-border-strong/80 bg-surface-2/75 p-3.5 text-left transition-colors motion-reduce:transition-none hover:border-accent-border hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      >
                        <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg border border-border-default bg-surface text-fg-secondary group-hover:text-accent-ink">
                          <TemplateIcon className="h-4 w-4" strokeWidth={1.75} aria-hidden />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center justify-between gap-2">
                            <span className="text-[13px] font-semibold text-fg-primary">
                              {t(option.labelKey)}
                            </span>
                            <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-accent-ink">
                              <span>{t('wiki.launcherUseTemplate')}</span>
                              <ArrowRight className="h-3 w-3" aria-hidden />
                            </span>
                          </span>
                          <span className="mt-1 block text-[11px] leading-relaxed text-fg-muted">
                            {t(option.descKey)}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-border-strong bg-surface-2/60 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-fg-primary">
                    {t('wiki.launcherExistingTitle')}
                  </div>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-fg-muted">
                    {t('wiki.registerHint')}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busyId === 'registerExternal'}
                  onClick={() => void handleRegisterExternal()}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-3 text-xs font-medium text-fg-primary hover:bg-hover-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
                >
                  <FolderPlus className="h-3.5 w-3.5 text-fg-muted" strokeWidth={1.75} aria-hidden />
                  <span>{t('wiki.registerExternalButton')}</span>
                </button>
              </div>
            </section>
          ) : (
            wikis.map((wiki) => (
              <WikiCard
                key={wiki.id}
                t={t}
                wiki={wiki}
                mount={mountById.get(wiki.id) ?? null}
                evaluation={evaluationById.get(wiki.id) ?? null}
                activeProvider={activeProvider}
                canMount={Boolean(targetProjectPath)}
                targetProjectName={targetProjectName}
                providers={providers}
                editing={editingWikiId === wiki.id}
                busyId={busyId}
                ingesting={isMaintenanceRunning && maintenanceProgress?.wikiId === wiki.id}
                sourceUpdates={sourceUpdatesByWikiId[wiki.id] ?? []}
                onToggleMount={() =>
                  void saveMounts(toggleProjectMount(mounts, wiki.id), wiki.id)
                }
                onSetReadOnly={(readOnly) =>
                  void saveMounts(setProjectMountReadOnly(mounts, wiki.id, readOnly), wiki.id)
                }
                onToggleEdit={() =>
                  setEditingWikiId((current) => (current === wiki.id ? null : wiki.id))
                }
                onAddSources={() => void handleAddSources(wiki.id)}
                onDropFiles={(paths) => void startIngestEstimate(wiki.id, paths, false)}
                onReingestUpdates={() => handleReingestUpdates(wiki.id)}
                onBrowse={() =>
                  setReaderTarget({
                    wikiId: wiki.id,
                    tab: 'pages',
                    requestId: Date.now(),
                  })
                }
                onOpenChanges={() =>
                  setReaderTarget({
                    wikiId: wiki.id,
                    tab: 'changes',
                    requestId: Date.now(),
                  })
                }
                onOpenLint={() =>
                  setReaderTarget({
                    wikiId: wiki.id,
                    tab: 'lint',
                    requestId: Date.now(),
                  })
                }
                onOpenFolder={() => void handleOpenFolder(wiki.id)}
                onUnregister={() => void handleUnregister(wiki)}
                onPolicySaved={async () => {
                  setEditingWikiId(null);
                  pushToast(t('wiki.settingsSaved'), 'success');
                  notifyWikiMountsChanged();
                  await refresh();
                }}
                onError={setError}
              />
            ))
          )}
        </div>
      </div>
      {ingestModal}
    </div>
  );
}

function WikiRecordedChangesBanner({
  t,
  event,
  undoingChangeId,
  onViewChanges,
  onUndo,
  onDismiss,
}: {
  readonly t: Translate;
  readonly event: WikiChangesRecordedT;
  readonly undoingChangeId: string | null;
  readonly onViewChanges: (wikiId: string) => void;
  readonly onUndo: (item: WikiRecordedChangeItemT) => void;
  readonly onDismiss: () => void;
}): JSX.Element {
  return (
    <div
      data-testid="wiki-changes-recorded-banner"
      className="flex-shrink-0 border-b border-accent-border/40 bg-accent-soft/40 px-3 py-2 text-[11px] text-fg-primary space-y-1.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-medium text-accent-ink">
          <FileDiff className="h-3.5 w-3.5 flex-shrink-0" strokeWidth={1.75} aria-hidden />
          <span>{t('wiki.recordedBannerTitle')}</span>
        </div>
        <button
          type="button"
          data-testid="wiki-recorded-dismiss"
          onClick={onDismiss}
          title={t('wiki.recordedDismiss')}
          aria-label={t('wiki.recordedDismiss')}
          className="inline-flex h-5 w-5 items-center justify-center rounded text-fg-muted hover:bg-hover-bg hover:text-fg-primary"
        >
          <X className="h-3 w-3" strokeWidth={1.75} aria-hidden />
        </button>
      </div>

      {event.changes.map((item) => {
        const isUndoing = undoingChangeId === item.changeId;
        const usage = item.tokenUsage;
        return (
          <div
            key={`${item.wikiId}:${item.changeId}`}
            data-testid={`wiki-recorded-item-${item.changeId}`}
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-default bg-surface/90 px-2.5 py-1.5"
          >
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded bg-surface-3 px-1.5 py-0.5 text-[10px] font-medium text-fg-secondary">
                  {t(OPERATION_LABEL_KEY[item.operation])}
                </span>
                <span className="font-medium text-fg-primary">{item.wikiName}</span>
                <span className="truncate text-fg-secondary">{item.summary}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[10px] text-fg-muted">
                <span>{t('wiki.changesFilesCount', { count: item.filesChanged })}</span>
                {item.addedLines !== undefined && (
                  <span className="font-mono text-ok">+{item.addedLines}</span>
                )}
                {item.removedLines !== undefined && (
                  <span className="font-mono text-danger">-{item.removedLines}</span>
                )}
                {usage?.totalTokens !== undefined && (
                  <span>
                    {t('wiki.changesUsage', {
                      total: usage.totalTokens,
                      input: usage.inputTokens ?? 0,
                      output: usage.outputTokens ?? 0,
                    })}
                  </span>
                )}
              </div>
            </div>

            <div className="flex flex-shrink-0 items-center gap-1.5">
              <button
                type="button"
                data-testid={`wiki-recorded-view-${item.changeId}`}
                onClick={() => onViewChanges(item.wikiId)}
                className="inline-flex h-6 items-center gap-1 rounded border border-border-default bg-surface-2 px-2 text-[10px] text-fg-secondary hover:bg-hover-bg hover:text-fg-primary"
              >
                {t('wiki.recordedViewChanges')}
              </button>
              <button
                type="button"
                data-testid={`wiki-recorded-undo-${item.changeId}`}
                disabled={isUndoing}
                onClick={() => onUndo(item)}
                className="inline-flex h-6 items-center gap-1 rounded border border-border-default bg-surface px-2 text-[10px] text-fg-secondary hover:bg-hover-bg hover:text-fg-primary disabled:opacity-50"
              >
                {isUndoing ? (
                  <Loader2 className="h-3 w-3 animate-spin motion-reduce:animate-none" aria-hidden />
                ) : (
                  <RotateCcw className="h-3 w-3" strokeWidth={1.75} aria-hidden />
                )}
                <span>{isUndoing ? t('wiki.undoing') : t('wiki.undoButton')}</span>
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function WikiCreateForm({
  t,
  initialTemplate = 'general',
  currentProjectPath,
  onClose,
  onCreated,
  onError,
}: {
  readonly t: Translate;
  readonly initialTemplate?: WikiTemplateIdT;
  readonly currentProjectPath: string | null;
  readonly onClose: () => void;
  readonly onCreated: (name: string) => Promise<void>;
  readonly onError: (message: string | null) => void;
}): JSX.Element {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [template, setTemplate] = useState<WikiTemplateIdT>(initialTemplate);
  const [scope, setScope] = useState<'user' | 'project'>('user');
  const [customDir, setCustomDir] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function pickCustomDir(): Promise<void> {
    const bridge = window.kodaxSpace;
    if (!bridge) return;
    const res = await bridge.invoke('project.openDialog', undefined);
    if (res.ok && res.data.path) {
      setCustomDir(res.data.path);
    }
  }

  async function handleSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    const bridge = window.kodaxSpace;
    if (!bridge || !name.trim()) return;
    setSubmitting(true);
    onError(null);
    try {
      const res = await bridge.invoke('wiki.create', {
        name: name.trim(),
        description: description.trim(),
        template,
        scope,
        ...(scope === 'project' && currentProjectPath ? { projectRoot: currentProjectPath } : {}),
        ...(customDir ? { customDir } : {}),
      });
      if (!res.ok) {
        onError(res.error.message);
        return;
      }
      await onCreated(res.data.wiki.name);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form
      data-testid="wiki-create-form"
      onSubmit={(event) => void handleSubmit(event)}
      className="space-y-3 rounded-xl border border-border-default bg-surface-2 p-3"
    >
      <div className="font-medium text-fg-primary">{t('wiki.createTitle')}</div>

      <div className="space-y-1">
        <label className="block text-[11px] text-fg-secondary" htmlFor="wiki-create-name">
          {t('wiki.nameLabel')}
        </label>
        <input
          id="wiki-create-name"
          data-testid="wiki-create-name"
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
          placeholder={t('wiki.namePlaceholder')}
          required
          maxLength={120}
          className="w-full rounded-md border border-border-default bg-surface px-2.5 py-1.5 text-xs text-fg-primary outline-none focus:border-accent-border"
        />
      </div>

      <div className="space-y-1">
        <label className="block text-[11px] text-fg-secondary" htmlFor="wiki-create-desc">
          {t('wiki.descriptionLabel')}
        </label>
        <input
          id="wiki-create-desc"
          value={description}
          onChange={(event) => setDescription(event.currentTarget.value)}
          placeholder={t('wiki.descriptionPlaceholder')}
          maxLength={1000}
          className="w-full rounded-md border border-border-default bg-surface px-2.5 py-1.5 text-xs text-fg-primary outline-none focus:border-accent-border"
        />
      </div>

      <div className="space-y-1.5">
        <div className="text-[11px] text-fg-secondary">{t('wiki.templateLabel')}</div>
        <div className="grid grid-cols-2 gap-1.5">
          {WIKI_TEMPLATE_OPTIONS.map((option) => (
            <button
              key={option.id}
              type="button"
              data-testid={`wiki-template-${option.id}`}
              onClick={() => setTemplate(option.id)}
              className={`rounded-lg border p-2 text-left transition-colors ${
                template === option.id
                  ? 'border-accent-border bg-accent-soft text-fg-primary'
                  : 'border-border-default bg-surface text-fg-secondary hover:bg-hover-bg'
              }`}
            >
              <div className="font-medium">{t(option.labelKey)}</div>
              <div className="mt-0.5 text-[10px] leading-snug text-fg-muted">
                {t(option.descKey)}
              </div>
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="text-[11px] text-fg-secondary">{t('wiki.scopeLabel')}</div>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => setScope('user')}
            className={`rounded-lg border p-2 text-left ${
              scope === 'user'
                ? 'border-accent-border bg-accent-soft text-fg-primary'
                : 'border-border-default bg-surface text-fg-secondary hover:bg-hover-bg'
            }`}
          >
            <div className="font-medium">{t('wiki.scope.user')}</div>
            <div className="mt-0.5 text-[10px] text-fg-muted">{t('wiki.scope.userDesc')}</div>
          </button>
          <button
            type="button"
            disabled={!currentProjectPath}
            onClick={() => setScope('project')}
            className={`rounded-lg border p-2 text-left disabled:cursor-not-allowed disabled:opacity-50 ${
              scope === 'project'
                ? 'border-accent-border bg-accent-soft text-fg-primary'
                : 'border-border-default bg-surface text-fg-secondary hover:bg-hover-bg'
            }`}
          >
            <div className="font-medium">{t('wiki.scope.project')}</div>
            <div className="mt-0.5 text-[10px] text-fg-muted">{t('wiki.scope.projectDesc')}</div>
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] text-fg-muted">{t('wiki.customDirLabel')}:</span>
        <button
          type="button"
          onClick={() => void pickCustomDir()}
          className="rounded border border-border-default bg-surface px-2 py-1 text-[11px] text-fg-secondary hover:bg-hover-bg"
        >
          {t('wiki.chooseFolder')}
        </button>
        {customDir && (
          <>
            <span className="min-w-0 max-w-xs truncate font-mono text-[10px] text-fg-secondary" title={customDir}>
              {customDir}
            </span>
            <button
              type="button"
              onClick={() => setCustomDir(null)}
              className="text-[10px] text-fg-muted underline hover:text-fg-primary"
            >
              {t('wiki.clearCustomDir')}
            </button>
          </>
        )}
      </div>

      <div className="flex items-center justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={onClose}
          className="h-7 rounded-md border border-border-default px-2.5 text-[11px] text-fg-secondary hover:bg-hover-bg"
        >
          {t('common.cancel')}
        </button>
        <button
          type="submit"
          data-testid="wiki-create-submit"
          disabled={submitting || !name.trim()}
          className="inline-flex h-7 items-center gap-1.5 rounded-md border border-accent-border bg-accent-soft px-3 text-[11px] font-medium text-accent-ink hover:bg-accent-soft/80 disabled:opacity-50"
        >
          {submitting && (
            <Loader2 className="h-3 w-3 animate-spin motion-reduce:animate-none" aria-hidden />
          )}
          {submitting ? t('wiki.creating') : t('wiki.createSubmit')}
        </button>
      </div>
    </form>
  );
}

function WikiCard({
  t,
  wiki,
  mount,
  evaluation,
  activeProvider,
  canMount,
  targetProjectName,
  providers,
  editing,
  busyId,
  ingesting,
  sourceUpdates,
  onToggleMount,
  onSetReadOnly,
  onToggleEdit,
  onAddSources,
  onDropFiles,
  onReingestUpdates,
  onBrowse,
  onOpenChanges,
  onOpenLint,
  onOpenFolder,
  onUnregister,
  onPolicySaved,
  onError,
}: {
  readonly t: Translate;
  readonly wiki: WikiSummaryT;
  readonly mount: WikiProjectMountT | null;
  readonly evaluation: WikiMountEvaluationT | null;
  readonly activeProvider?: string;
  readonly canMount: boolean;
  readonly targetProjectName: string | null;
  readonly providers: readonly ProviderInfo[];
  readonly editing: boolean;
  readonly busyId: string | null;
  readonly ingesting: boolean;
  readonly sourceUpdates: readonly WikiSourceUpdateItemT[];
  readonly onToggleMount: () => void;
  readonly onSetReadOnly: (readOnly: boolean) => void;
  readonly onToggleEdit: () => void;
  readonly onAddSources: () => void;
  readonly onDropFiles: (filePaths: readonly string[]) => void;
  readonly onReingestUpdates: () => void;
  readonly onBrowse: () => void;
  readonly onOpenChanges: () => void;
  readonly onOpenLint: () => void;
  readonly onOpenFolder: () => void;
  readonly onUnregister: () => void;
  readonly onPolicySaved: () => Promise<void>;
  readonly onError: (message: string | null) => void;
}): JSX.Element {
  const [dragOver, setDragOver] = useState(false);
  const mounted = mount !== null;
  const providerSummary = formatAllowedProvidersLabel(
    wiki.allowedProviders,
    providers,
    t('wiki.providersAll'),
  );

  function handleDragOver(event: DragEvent<HTMLElement>): void {
    if (!wiki.exists || ingesting) return;
    if (event.dataTransfer.types.includes('Files')) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      if (!dragOver) setDragOver(true);
    }
  }

  function handleDragLeave(event: DragEvent<HTMLElement>): void {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDragOver(false);
  }

  function handleDrop(event: DragEvent<HTMLElement>): void {
    if (!wiki.exists || ingesting) return;
    event.preventDefault();
    setDragOver(false);
    const paths = extractDroppedFilePaths(event.dataTransfer);
    if (paths.length > 0) {
      onDropFiles(paths);
    }
  }

  return (
    <article
      data-testid={`wiki-card-${wiki.id}`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`rounded-2xl border p-4 space-y-2.5 shadow-sm transition-colors motion-reduce:transition-none ${
        dragOver
          ? 'border-accent-border bg-accent-soft/25 ring-1 ring-accent-border'
          : mounted
            ? 'border-accent-border/50 bg-surface'
            : 'border-border-default bg-surface'
      }`}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-fg-primary">{wiki.name}</span>
            <span className="rounded bg-surface-3 px-1.5 py-0.5 text-[10px] text-fg-secondary">
              {t(TEMPLATE_LABEL_KEY[wiki.template])}
            </span>
            <span className="rounded border border-border-default px-1.5 py-0.5 text-[10px] text-fg-muted">
              {t(SCOPE_LABEL_KEY[wiki.scope])}
            </span>
            {wiki.exists && wiki.lintNudgeRecommended && (
              <button
                type="button"
                data-testid={`wiki-lint-nudge-${wiki.id}`}
                onClick={onOpenLint}
                title={t('wiki.lint.nudgeBanner', { count: wiki.ingestsSinceLastLint ?? 5 })}
                className="inline-flex items-center gap-1 rounded-full border border-warn/40 bg-warn/10 px-1.5 py-0.5 text-[10px] font-medium text-warn hover:bg-warn/20"
              >
                <Stethoscope className="h-2.5 w-2.5" strokeWidth={1.8} aria-hidden />
                <span>{t('wiki.lint.nudgeBadge')}</span>
              </button>
            )}
          </div>
          {wiki.description && (
            <p className="mt-0.5 text-[11px] leading-snug text-fg-secondary">{wiki.description}</p>
          )}
          <div
            className="mt-1 truncate font-mono text-[10px] text-fg-muted"
            title={wiki.rootDir}
          >
            {wiki.rootDir}
          </div>
          <div className="mt-1 flex items-center gap-1 text-[10px] text-fg-muted">
            <Shield className="h-3 w-3 flex-shrink-0" strokeWidth={1.75} aria-hidden />
            <span className="truncate">
              {t('wiki.providersLabel')}: {providerSummary}
            </span>
          </div>
        </div>

        <div className="flex flex-shrink-0 flex-wrap items-center gap-1">
          <button
            type="button"
            data-testid={`wiki-add-sources-${wiki.id}`}
            disabled={!wiki.exists || ingesting || busyId === `pick:${wiki.id}` || busyId === `ingest:${wiki.id}`}
            onClick={onAddSources}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-accent-border bg-accent-soft/70 px-2 text-[11px] font-medium text-accent-ink hover:bg-accent-soft disabled:opacity-40"
            title={t('wiki.ingest.addSources')}
            aria-label={t('wiki.ingest.addSources')}
          >
            {ingesting || busyId === `ingest:${wiki.id}` ? (
              <Loader2
                className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
                strokeWidth={1.75}
                aria-hidden
              />
            ) : (
              <Upload className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
            )}
            <span>{t('wiki.ingest.addSources')}</span>
          </button>
          <button
            type="button"
            data-testid={`wiki-browse-${wiki.id}`}
            disabled={!wiki.exists}
            onClick={onBrowse}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border-default bg-surface px-2 text-[11px] text-fg-secondary hover:bg-hover-bg hover:text-fg-primary disabled:opacity-40"
            title={t('wiki.browsePages')}
            aria-label={t('wiki.browsePages')}
          >
            <FileText className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
            <span>{t('wiki.browsePages')}</span>
          </button>
          <button
            type="button"
            data-testid={`wiki-changes-${wiki.id}`}
            disabled={!wiki.exists}
            onClick={onOpenChanges}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border-default bg-surface px-2 text-[11px] text-fg-secondary hover:bg-hover-bg hover:text-fg-primary disabled:opacity-40"
            title={t('wiki.viewChanges')}
            aria-label={t('wiki.viewChanges')}
          >
            <FileDiff className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
            <span>{t('wiki.viewChanges')}</span>
          </button>
          <button
            type="button"
            data-testid={`wiki-lint-${wiki.id}`}
            disabled={!wiki.exists}
            onClick={onOpenLint}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border-default bg-surface px-2 text-[11px] text-fg-secondary hover:bg-hover-bg hover:text-fg-primary disabled:opacity-40"
            title={t('wiki.lint.button')}
            aria-label={t('wiki.lint.button')}
          >
            <Stethoscope className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
            <span>{t('wiki.lint.button')}</span>
          </button>
          <button
            type="button"
            data-testid={`wiki-edit-${wiki.id}`}
            disabled={!wiki.exists}
            onClick={onToggleEdit}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border-default text-fg-secondary hover:bg-hover-bg hover:text-fg-primary disabled:opacity-40"
            title={t('wiki.editSettings')}
            aria-label={t('wiki.editSettings')}
          >
            <Settings2 className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
          </button>
          <button
            type="button"
            data-testid={`wiki-open-folder-${wiki.id}`}
            disabled={!wiki.exists || busyId === `open:${wiki.id}`}
            onClick={onOpenFolder}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border-default text-fg-secondary hover:bg-hover-bg hover:text-fg-primary disabled:opacity-40"
            title={t('wiki.openFolder')}
            aria-label={t('wiki.openFolder')}
          >
            <FolderOpen className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
          </button>
          <button
            type="button"
            data-testid={`wiki-unregister-${wiki.id}`}
            disabled={busyId === `unregister:${wiki.id}`}
            onClick={onUnregister}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border-default text-fg-muted hover:bg-hover-bg hover:text-danger disabled:opacity-40"
            title={t('wiki.unregister')}
            aria-label={t('wiki.unregister')}
          >
            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
          </button>
        </div>
      </div>

      {dragOver && (
        <div className="rounded-md border border-dashed border-accent-border bg-accent-soft/30 px-2 py-1 text-center text-[11px] text-accent-ink">
          {t('wiki.ingest.dropHint')}
        </div>
      )}

      {wiki.exists && sourceUpdates.length > 0 && (
        <div
          data-testid={`wiki-source-updates-${wiki.id}`}
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warn/30 bg-warn/10 px-2 py-1.5 text-[11px] text-warn"
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0" strokeWidth={1.75} aria-hidden />
            <span className="truncate">
              {t('wiki.sourceUpdates.banner', { count: sourceUpdates.length })}
            </span>
          </div>
          <button
            type="button"
            data-testid={`wiki-reingest-updates-${wiki.id}`}
            disabled={ingesting}
            onClick={onReingestUpdates}
            className="flex-shrink-0 rounded border border-warn/40 bg-surface px-2 py-0.5 text-[10px] font-medium text-fg-primary hover:bg-hover-bg disabled:opacity-40"
          >
            {t('wiki.sourceUpdates.reingestAction')}
          </button>
        </div>
      )}

      {!wiki.exists && (
        <div
          data-testid={`wiki-missing-warning-${wiki.id}`}
          className="flex items-center gap-1.5 rounded-md border border-danger/30 bg-danger/10 px-2 py-1 text-[11px] text-danger"
        >
          <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0" strokeWidth={1.75} aria-hidden />
          <span>{t('wiki.missingWarning')}</span>
        </div>
      )}

      {wiki.exists && wiki.policyMissing && (
        <div className="flex items-center gap-1.5 rounded-md border border-warn/30 bg-warn/10 px-2 py-1 text-[11px] text-warn">
          <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0" strokeWidth={1.75} aria-hidden />
          <span>{t('wiki.policyMissingWarning')}</span>
        </div>
      )}

      {wiki.reservedNameWarnings.length > 0 && (
        <div className="flex items-center gap-1.5 rounded-md border border-warn/30 bg-warn/10 px-2 py-1 text-[11px] text-warn">
          <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0" strokeWidth={1.75} aria-hidden />
          <span>{t('wiki.reservedNameWarning', { count: wiki.reservedNameWarnings.length })}</span>
        </div>
      )}

      {mounted && evaluation?.status === 'provider_disallowed' && (
        <div
          data-testid={`wiki-provider-blocked-${wiki.id}`}
          title={evaluation.reason}
          className="flex items-center gap-1.5 rounded-md border border-danger/30 bg-danger/10 px-2 py-1 text-[11px] text-danger"
        >
          <ShieldAlert className="h-3.5 w-3.5 flex-shrink-0" strokeWidth={1.75} aria-hidden />
          <span>
            {t('wiki.mountStatusProviderBlocked', {
              provider: activeProvider ?? 'current',
            })}
          </span>
        </div>
      )}

      {mounted && evaluation?.status === 'degraded_read_only' && (
        <div
          data-testid={`wiki-degraded-readonly-${wiki.id}`}
          title={evaluation.reason}
          className="flex items-center gap-1.5 rounded-md border border-warn/30 bg-warn/10 px-2 py-1 text-[11px] text-warn"
        >
          <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0" strokeWidth={1.75} aria-hidden />
          <span>{t('wiki.mountStatusDegradedReadOnly')}</span>
        </div>
      )}

      {mounted &&
        evaluation &&
        (evaluation.status === 'workspace_conflict' ||
          evaluation.status === 'mount_overlap_conflict' ||
          evaluation.status === 'read_only_limit_exceeded') && (
          <div
            data-testid={`wiki-mount-conflict-${wiki.id}`}
            title={evaluation.reason}
            className="flex items-center gap-1.5 rounded-md border border-warn/30 bg-warn/10 px-2 py-1 text-[11px] text-warn"
          >
            <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0" strokeWidth={1.75} aria-hidden />
            <span>
              {t('wiki.mountStatusConflict', {
                reason: evaluation.reason ?? evaluation.status,
              })}
            </span>
          </div>
        )}

      {canMount && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-default/70 pt-2">
          <div className="min-w-0 space-y-0.5">
            <label className="inline-flex cursor-pointer items-center gap-2 text-[11px] font-medium text-fg-primary">
              <input
                type="checkbox"
                data-testid={`wiki-mount-toggle-${wiki.id}`}
                checked={mounted}
                disabled={busyId === `mount:${wiki.id}` || (!mounted && !wiki.exists)}
                onChange={onToggleMount}
                className="rounded border-border-default"
              />
              <span>
                {targetProjectName
                  ? t('wiki.mountToProject', { project: targetProjectName })
                  : t('wiki.mountLabel')}
              </span>
            </label>
            <div className="pl-5 text-[10px] text-fg-muted">{t('wiki.mountExplain')}</div>
          </div>

          {mounted && (
            <div
              role="group"
              aria-label={t('wiki.mountLabel')}
              className="inline-flex overflow-hidden rounded-md border border-border-default bg-surface text-[11px]"
            >
              <button
                type="button"
                data-testid={`wiki-writable-${wiki.id}`}
                aria-pressed={!mount.readOnly}
                disabled={busyId === `mount:${wiki.id}`}
                onClick={() => {
                  if (mount.readOnly) onSetReadOnly(false);
                }}
                className={`inline-flex items-center gap-1 px-2 py-1 ${
                  !mount.readOnly
                    ? 'bg-ok/15 font-medium text-ok'
                    : 'text-fg-muted hover:bg-hover-bg hover:text-fg-primary'
                }`}
              >
                <Pencil className="h-3 w-3" strokeWidth={1.75} aria-hidden />
                {t('wiki.modeWritable')}
              </button>
              <button
                type="button"
                data-testid={`wiki-readonly-${wiki.id}`}
                aria-pressed={mount.readOnly}
                disabled={busyId === `mount:${wiki.id}`}
                onClick={() => {
                  if (!mount.readOnly) onSetReadOnly(true);
                }}
                className={`inline-flex items-center gap-1 border-l border-border-default px-2 py-1 ${
                  mount.readOnly
                    ? 'bg-warn/15 font-medium text-warn'
                    : 'text-fg-muted hover:bg-hover-bg hover:text-fg-primary'
                }`}
              >
                <Lock className="h-3 w-3" strokeWidth={1.75} aria-hidden />
                {t('wiki.modeReadOnly')}
              </button>
            </div>
          )}
        </div>
      )}

      {editing && (
        <WikiPolicyEditor
          t={t}
          wiki={wiki}
          providers={providers}
          onCancel={onToggleEdit}
          onSaved={onPolicySaved}
          onError={onError}
        />
      )}
    </article>
  );
}

function WikiPolicyEditor({
  t,
  wiki,
  providers,
  onCancel,
  onSaved,
  onError,
}: {
  readonly t: Translate;
  readonly wiki: WikiSummaryT;
  readonly providers: readonly ProviderInfo[];
  readonly onCancel: () => void;
  readonly onSaved: () => Promise<void>;
  readonly onError: (message: string | null) => void;
}): JSX.Element {
  const [name, setName] = useState(wiki.name);
  const [description, setDescription] = useState(wiki.description);
  const [restricted, setRestricted] = useState(Boolean(wiki.allowedProviders?.length));
  const [selectedProviders, setSelectedProviders] = useState<string[]>(
    () => [...(wiki.allowedProviders ?? [])],
  );
  const [saving, setSaving] = useState(false);

  const options = useMemo(
    () => buildProviderOptions(providers, wiki.allowedProviders),
    [providers, wiki.allowedProviders],
  );

  function toggleProvider(providerId: string): void {
    setSelectedProviders((current) =>
      current.includes(providerId)
        ? current.filter((item) => item !== providerId)
        : [...current, providerId],
    );
  }

  async function handleSave(event: FormEvent): Promise<void> {
    event.preventDefault();
    const bridge = window.kodaxSpace;
    if (!bridge || !name.trim()) return;
    if (restricted && selectedProviders.length === 0) {
      onError(t('wiki.providersNoneSelected'));
      return;
    }
    setSaving(true);
    onError(null);
    try {
      const res = await bridge.invoke('wiki.policy.update', {
        wikiId: wiki.id,
        name: name.trim(),
        description: description.trim(),
        allowedProviders: resolveAllowedProvidersPatch(restricted, selectedProviders),
      });
      if (!res.ok) {
        onError(res.error.message);
        return;
      }
      await onSaved();
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      data-testid={`wiki-policy-editor-${wiki.id}`}
      onSubmit={(event) => void handleSave(event)}
      className="space-y-2.5 border-t border-border-default pt-2.5"
    >
      <div className="space-y-1">
        <label className="block text-[11px] text-fg-secondary" htmlFor={`wiki-name-${wiki.id}`}>
          {t('wiki.nameLabel')}
        </label>
        <input
          id={`wiki-name-${wiki.id}`}
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
          required
          maxLength={120}
          className="w-full rounded-md border border-border-default bg-surface px-2 py-1 text-xs text-fg-primary outline-none focus:border-accent-border"
        />
      </div>

      <div className="space-y-1">
        <label className="block text-[11px] text-fg-secondary" htmlFor={`wiki-desc-${wiki.id}`}>
          {t('wiki.descriptionLabel')}
        </label>
        <input
          id={`wiki-desc-${wiki.id}`}
          value={description}
          onChange={(event) => setDescription(event.currentTarget.value)}
          maxLength={1000}
          className="w-full rounded-md border border-border-default bg-surface px-2 py-1 text-xs text-fg-primary outline-none focus:border-accent-border"
        />
      </div>

      <div className="space-y-1.5">
        <div className="text-[11px] text-fg-secondary">{t('wiki.providersLabel')}</div>
        <div className="flex flex-wrap gap-3 text-[11px]">
          <label className="inline-flex cursor-pointer items-center gap-1.5">
            <input
              type="radio"
              name={`wiki-providers-mode-${wiki.id}`}
              checked={!restricted}
              onChange={() => setRestricted(false)}
            />
            <span>{t('wiki.providersUnrestricted')}</span>
          </label>
          <label className="inline-flex cursor-pointer items-center gap-1.5">
            <input
              type="radio"
              name={`wiki-providers-mode-${wiki.id}`}
              checked={restricted}
              onChange={() => setRestricted(true)}
            />
            <span>{t('wiki.providersRestricted')}</span>
          </label>
        </div>

        {restricted && (
          <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-border-default bg-surface p-2">
            {options.map((provider) => (
              <label
                key={provider.id}
                className="inline-flex cursor-pointer items-center gap-1.5 truncate text-[11px] text-fg-secondary"
              >
                <input
                  type="checkbox"
                  checked={selectedProviders.includes(provider.id)}
                  onChange={() => toggleProvider(provider.id)}
                />
                <span className="truncate">{provider.label}</span>
              </label>
            ))}
          </div>
        )}
      </div>

      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="h-7 rounded-md border border-border-default px-2.5 text-[11px] text-fg-secondary hover:bg-hover-bg"
        >
          {t('common.cancel')}
        </button>
        <button
          type="submit"
          disabled={saving || !name.trim()}
          className="inline-flex h-7 items-center gap-1 rounded-md border border-accent-border bg-accent-soft px-3 text-[11px] font-medium text-accent-ink hover:bg-accent-soft/80 disabled:opacity-50"
        >
          {saving && (
            <Loader2 className="h-3 w-3 animate-spin motion-reduce:animate-none" aria-hidden />
          )}
          {t('wiki.saveSettings')}
        </button>
      </div>
    </form>
  );
}
