import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  Info,
  Pencil,
  Play,
  Plus,
  Power,
  RefreshCw,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import type {
  AutomationDefinitionT,
  AutomationResolveReviewActionT,
  AutomationRunRecordT,
  AutomationStateT,
  AutomationSurfaceT,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { useAppStore } from '../../store/appStore.js';
import { useSurfaceStore } from '../../store/surface.js';
import { requestConfirm } from '../../store/confirmStore.js';
import { AutomationForm, type AutomationFormValues } from './AutomationForm.js';
import { AutomationRunTimeline } from './AutomationRunTimeline.js';
import {
  MISSED_RUN_LABEL_KEY,
  OVERLAP_LABEL_KEY,
  PERMISSION_MODE_LABEL_KEY,
  RUN_STATUS_LABEL_KEY,
  SESSION_MODE_LABEL_KEY,
  STATE_LABEL_KEY,
  SURFACE_LABEL_KEY,
  TOOL_PROFILE_LABEL_KEY,
  formatEpochTimestamp,
  formatProjectLabel,
  formatShortTimestamp,
  formatTriggersSummary,
  runStatusBadgeClass,
  stateBadgeClass,
} from './automationLabels.js';

export interface AutomationsWorkspaceProps {
  readonly onClose: () => void;
  readonly onOpenSession: (
    sessionId: string,
    surface: AutomationSurfaceT,
    projectRoot: string,
  ) => void;
}

type SurfaceFilter = 'all' | AutomationSurfaceT;
type StateFilter = 'all' | AutomationStateT;
type FormState = { readonly mode: 'create' } | { readonly mode: 'edit'; readonly id: string } | null;

const STATE_FILTER_OPTIONS: readonly AutomationStateT[] = [
  'ready',
  'running',
  'paused',
  'needs_review',
  'completed',
];

export function AutomationsWorkspace({
  onClose,
  onOpenSession,
}: AutomationsWorkspaceProps): JSX.Element {
  const { t } = useI18n();
  const projects = useAppStore((s) => s.projects);
  const currentProjectPath = useAppStore((s) => s.currentProjectPath);
  const currentSurface = useSurfaceStore((s) => s.currentSurface);

  const [automations, setAutomations] = useState<readonly AutomationDefinitionT[]>([]);
  const [surfaceFilter, setSurfaceFilter] = useState<SurfaceFilter>('all');
  const [stateFilter, setStateFilter] = useState<StateFilter>('all');
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [runs, setRuns] = useState<readonly AutomationRunRecordT[]>([]);
  const [formState, setFormState] = useState<FormState>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadAutomations = useCallback(async (): Promise<void> => {
    const bridge = window.kodaxSpace;
    if (!bridge) return;
    const res = await bridge.invoke('automation.list', undefined);
    if (!res.ok) {
      setError(t('automations.error.loadFailed', { message: res.error.message }));
      return;
    }
    setError(null);
    setAutomations(res.data.automations);
  }, [t]);

  const loadRuns = useCallback(async (definitionId: string): Promise<void> => {
    const bridge = window.kodaxSpace;
    if (!bridge) return;
    const res = await bridge.invoke('automation.listRuns', { definitionId, limit: 50 });
    if (res.ok) {
      setRuns(res.data.runs);
    }
  }, []);

  useEffect(() => {
    void loadAutomations();
  }, [loadAutomations]);

  useEffect(() => {
    const bridge = window.kodaxSpace;
    if (!bridge) return;
    return bridge.on('automation.changed', (payload) => {
      void loadAutomations();
      if (selectedId && (!payload.definitionId || payload.definitionId === selectedId)) {
        void loadRuns(selectedId);
      }
    });
  }, [loadAutomations, loadRuns, selectedId]);

  const filteredAutomations = useMemo(() => {
    return automations.filter((item) => {
      if (surfaceFilter !== 'all' && item.surface !== surfaceFilter) return false;
      if (stateFilter !== 'all' && item.state !== stateFilter) return false;
      if (projectFilter !== 'all' && item.projectRoot !== projectFilter) return false;
      return true;
    });
  }, [automations, projectFilter, stateFilter, surfaceFilter]);

  useEffect(() => {
    if (selectedId && automations.some((a) => a.id === selectedId)) return;
    setSelectedId(filteredAutomations[0]?.id ?? null);
  }, [automations, filteredAutomations, selectedId]);

  const selected = useMemo(
    () => automations.find((item) => item.id === selectedId) ?? null,
    [automations, selectedId],
  );

  useEffect(() => {
    if (!selected) {
      setRuns([]);
      return;
    }
    void loadRuns(selected.id);
  }, [selected, loadRuns]);

  const projectFilterOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of projects) map.set(p.path, p.name);
    for (const a of automations) {
      if (!map.has(a.projectRoot)) map.set(a.projectRoot, formatProjectLabel(a.projectRoot));
    }
    return [...map.entries()];
  }, [automations, projects]);

  const handleSaveForm = async (values: AutomationFormValues): Promise<void> => {
    const bridge = window.kodaxSpace;
    if (!bridge || !formState) return;
    setSubmitting(true);
    setError(null);
    try {
      if (formState.mode === 'create') {
        const res = await bridge.invoke('automation.create', {
          name: values.name,
          prompt: values.prompt,
          projectRoot: values.projectRoot,
          surface: values.surface,
          toolProfile: values.toolProfile,
          permissionMode: values.permissionMode,
          modelTier: values.modelTier,
          enabled: true,
          sessionMode: values.sessionMode,
          continuityRuns: values.continuityRuns,
          missedRun: values.missedRun,
          overlap: values.overlap,
          ...(values.budget ? { budget: values.budget } : {}),
          triggers: [...values.triggers],
        });
        if (!res.ok) {
          setError(t('automations.error.actionFailed', { message: res.error.message }));
          return;
        }
        setFormState(null);
        setSelectedId(res.data.automation.id);
        await loadAutomations();
      } else {
        const target = automations.find((item) => item.id === formState.id);
        if (!target) return;
        const res = await bridge.invoke('automation.update', {
          id: target.id,
          expectedRevisionId: target.revisionId,
          name: values.name,
          prompt: values.prompt,
          projectRoot: values.projectRoot,
          surface: values.surface,
          sessionMode: values.sessionMode,
          continuityRuns: values.continuityRuns,
          toolProfile: values.toolProfile,
          permissionMode: values.permissionMode,
          modelTier: values.modelTier,
          missedRun: values.missedRun,
          overlap: values.overlap,
          budget: values.budget ?? null,
          triggers: [...values.triggers],
        });
        if (!res.ok) {
          setError(t('automations.error.actionFailed', { message: res.error.message }));
          return;
        }
        setFormState(null);
        await loadAutomations();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleEnabled = async (item: AutomationDefinitionT): Promise<void> => {
    const bridge = window.kodaxSpace;
    if (!bridge) return;
    setBusyId(item.id);
    setError(null);
    try {
      const res = await bridge.invoke('automation.setEnabled', {
        id: item.id,
        enabled: !item.enabled,
        expectedRevisionId: item.revisionId,
      });
      if (!res.ok) {
        setError(t('automations.error.actionFailed', { message: res.error.message }));
        return;
      }
      await loadAutomations();
    } finally {
      setBusyId(null);
    }
  };

  const handleRunNow = async (item: AutomationDefinitionT): Promise<void> => {
    const bridge = window.kodaxSpace;
    if (!bridge) return;
    setBusyId(item.id);
    setError(null);
    try {
      const res = await bridge.invoke('automation.runNow', { id: item.id });
      if (!res.ok) {
        setError(t('automations.error.actionFailed', { message: res.error.message }));
        return;
      }
      setSelectedId(item.id);
      await Promise.all([loadAutomations(), loadRuns(item.id)]);
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteConfirmed = async (id: string): Promise<void> => {
    const bridge = window.kodaxSpace;
    if (!bridge) return;
    setBusyId(id);
    setError(null);
    try {
      const res = await bridge.invoke('automation.delete', { id });
      if (!res.ok) {
        setError(t('automations.error.actionFailed', { message: res.error.message }));
        return;
      }
      setConfirmDeleteId(null);
      if (selectedId === id) setSelectedId(null);
      await loadAutomations();
    } finally {
      setBusyId(null);
    }
  };

  const handleResolveReview = async (
    item: AutomationDefinitionT,
    action: AutomationResolveReviewActionT,
  ): Promise<void> => {
    const bridge = window.kodaxSpace;
    if (!bridge) return;
    setBusyId(item.id);
    setError(null);
    try {
      const res = await bridge.invoke('automation.resolveReview', {
        definitionId: item.id,
        action,
      });
      if (!res.ok) {
        setError(t('automations.error.actionFailed', { message: res.error.message }));
        return;
      }
      await Promise.all([loadAutomations(), loadRuns(item.id)]);
    } finally {
      setBusyId(null);
    }
  };

  const editingTarget =
    formState?.mode === 'edit'
      ? automations.find((item) => item.id === formState.id)
      : undefined;

  return (
    <div
      data-testid="automations-workspace"
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface text-fg-primary"
    >
      <header className="flex flex-shrink-0 items-center justify-between gap-3 border-b border-border-default px-5 py-3.5">
        <div className="flex items-center gap-2.5">
          <Zap className="h-4 w-4 text-accent" aria-hidden />
          <div>
            <h1 className="text-sm font-semibold text-fg-primary">{t('automations.title')}</h1>
            <p className="text-xs text-fg-muted">{t('automations.subtitle')}</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="automation-new-btn"
            onClick={() => {
              setError(null);
              setFormState({ mode: 'create' });
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-white hover:opacity-90"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden />
            {t('automations.newButton')}
          </button>
          <button
            type="button"
            onClick={() => void loadAutomations()}
            className="rounded-lg border border-border-default p-1.5 text-fg-muted hover:bg-hover-bg hover:text-fg-primary"
            title={t('automations.refresh')}
            aria-label={t('automations.refresh')}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
          </button>
          <button
            type="button"
            data-testid="automation-close-btn"
            onClick={onClose}
            className="rounded-lg border border-border-default p-1.5 text-fg-muted hover:bg-hover-bg hover:text-fg-primary"
            title={t('automations.close')}
            aria-label={t('automations.close')}
          >
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        </div>
      </header>

      <div
        data-testid="automation-g02-note"
        className="flex flex-shrink-0 items-center gap-2 border-b border-border-default bg-surface-2/60 px-5 py-2 text-xs text-fg-muted"
      >
        <Info className="h-3.5 w-3.5 flex-shrink-0 text-fg-muted" aria-hidden />
        <span>{t('automations.g02Note')}</span>
      </div>

      <div className="flex flex-shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-default px-5 py-2.5">
        <div className="flex items-center gap-1">
          {(['all', 'code', 'partner'] as const).map((option) => (
            <button
              key={option}
              type="button"
              data-testid={`automation-filter-surface-${option}`}
              onClick={() => setSurfaceFilter(option)}
              className={`rounded-md px-2.5 py-1 text-xs ${
                surfaceFilter === option
                  ? 'bg-surface-3 font-medium text-fg-primary'
                  : 'text-fg-muted hover:bg-hover-bg hover:text-fg-primary'
              }`}
            >
              {t(
                option === 'all'
                  ? 'automations.filter.allSurfaces'
                  : SURFACE_LABEL_KEY[option],
              )}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            data-testid="automation-filter-state"
            value={stateFilter}
            onChange={(e) => setStateFilter(e.target.value as StateFilter)}
            className="rounded-md border border-border-default bg-surface-2 px-2.5 py-1 text-xs text-fg-primary focus-visible:outline-none focus-visible:border-info focus-visible:ring-2 focus-visible:ring-info/30"
          >
            <option value="all">{t('automations.filter.allStates')}</option>
            {STATE_FILTER_OPTIONS.map((state) => (
              <option key={state} value={state}>
                {t(STATE_LABEL_KEY[state])}
              </option>
            ))}
          </select>

          <select
            data-testid="automation-filter-project"
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            className="rounded-md border border-border-default bg-surface-2 px-2.5 py-1 text-xs text-fg-primary focus-visible:outline-none focus-visible:border-info focus-visible:ring-2 focus-visible:ring-info/30"
          >
            <option value="all">{t('automations.filter.allProjects')}</option>
            {projectFilterOptions.map(([root, label]) => (
              <option key={root} value={root}>
                {label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && formState === null && (
        <div
          role="alert"
          className="mx-5 mt-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400"
        >
          {error}
        </div>
      )}

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-hidden p-5 lg:grid-cols-[minmax(280px,380px)_1fr]">
        <div className="flex min-h-0 flex-col gap-2 overflow-y-auto pr-1">
          {filteredAutomations.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border-default p-6 text-center">
              <p className="text-sm font-medium text-fg-primary">{t('automations.emptyTitle')}</p>
              <p className="mt-1 text-xs text-fg-muted">{t('automations.emptyBody')}</p>
            </div>
          ) : (
            filteredAutomations.map((item) => {
              const isSelected = item.id === selectedId;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`automation-card-${item.id}`}
                  onClick={() => {
                    void (async () => {
                      if (formState) {
                        const ok = await requestConfirm({
                          message: t('common.unsavedDiscardConfirm'),
                          danger: true,
                          confirmLabel: t('common.discard'),
                        });
                        if (!ok) return;
                      }
                      setSelectedId(item.id);
                      setFormState(null);
                      setConfirmDeleteId(null);
                    })();
                  }}
                  className={`flex flex-col gap-2 rounded-xl border p-3.5 text-left transition-colors ${
                    isSelected
                      ? 'border-accent/60 bg-surface-2'
                      : 'border-border-default bg-surface hover:bg-surface-2/60'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="truncate text-sm font-medium text-fg-primary">
                      {item.name}
                    </span>
                    <span
                      className={`flex-shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${stateBadgeClass(item.state)}`}
                    >
                      {t(STATE_LABEL_KEY[item.state])}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-fg-muted">
                    <span className="rounded bg-surface-3 px-1.5 py-0.5 text-fg-secondary">
                      {t(SURFACE_LABEL_KEY[item.surface])}
                    </span>
                    <span title={item.projectRoot} className="truncate">
                      {formatProjectLabel(item.projectRoot)}
                    </span>
                    <span>·</span>
                    <span>{t(TOOL_PROFILE_LABEL_KEY[item.toolProfile])}</span>
                    <span>·</span>
                    <span>{t(PERMISSION_MODE_LABEL_KEY[item.permissionMode])}</span>
                  </div>

                  <div
                    data-testid={`automation-card-triggers-${item.id}`}
                    className="flex items-center gap-1.5 text-[11px] text-fg-secondary"
                  >
                    <CalendarClock className="h-3 w-3 flex-shrink-0 text-fg-muted" aria-hidden />
                    <span className="truncate">{formatTriggersSummary(item.triggers, t)}</span>
                  </div>

                  {item.nextFireAt && (
                    <div
                      data-testid={`automation-card-next-run-${item.id}`}
                      className="text-[11px] text-fg-muted"
                    >
                      {t('automations.detail.nextRun')}: {formatShortTimestamp(item.nextFireAt)}
                    </div>
                  )}

                  {item.lastRunStatus && (
                    <div className="flex items-center gap-1.5 text-[11px]">
                      <span className="text-fg-muted">{t('automations.detail.lastRun')}:</span>
                      <span
                        className={`rounded-full border px-1.5 py-0.5 text-[10px] ${runStatusBadgeClass(item.lastRunStatus)}`}
                      >
                        {t(RUN_STATUS_LABEL_KEY[item.lastRunStatus])}
                      </span>
                    </div>
                  )}
                </button>
              );
            })
          )}
        </div>

        <div className="flex min-h-0 flex-col gap-4 overflow-y-auto pr-1">
          {formState !== null ? (
            <AutomationForm
              key={formState.mode === 'edit' ? `edit-${formState.id}` : 'create'}
              mode={formState.mode}
              initial={editingTarget}
              defaultProjectRoot={currentProjectPath ?? projects[0]?.path ?? ''}
              defaultSurface={currentSurface}
              projects={projects}
              submitting={submitting}
              error={error}
              onSubmit={handleSaveForm}
              onCancel={() => {
                setFormState(null);
                setError(null);
              }}
            />
          ) : selected ? (
            <>
              <section className="flex flex-col gap-3 rounded-xl border border-border-default bg-surface-2 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h2 className="truncate text-base font-semibold text-fg-primary">
                        {selected.name}
                      </h2>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${stateBadgeClass(selected.state)}`}
                      >
                        {t(STATE_LABEL_KEY[selected.state])}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-fg-muted">
                      {t(SURFACE_LABEL_KEY[selected.surface])} · {selected.projectRoot} ·{' '}
                      {t(TOOL_PROFILE_LABEL_KEY[selected.toolProfile])} ·{' '}
                      {t(PERMISSION_MODE_LABEL_KEY[selected.permissionMode])} ·{' '}
                      {t(SESSION_MODE_LABEL_KEY[selected.sessionMode])}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      data-testid={`automation-run-now-${selected.id}`}
                      disabled={busyId === selected.id}
                      onClick={() => void handleRunNow(selected)}
                      className="inline-flex items-center gap-1 rounded-lg bg-accent px-2.5 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50"
                    >
                      <Play className="h-3.5 w-3.5" aria-hidden />
                      {t(
                        busyId === selected.id
                          ? 'automations.action.running'
                          : 'automations.action.runNow',
                      )}
                    </button>
                    <button
                      type="button"
                      data-testid={`automation-toggle-${selected.id}`}
                      disabled={busyId === selected.id || selected.state === 'needs_review'}
                      onClick={() => void handleToggleEnabled(selected)}
                      className="inline-flex items-center gap-1 rounded-lg border border-border-default px-2.5 py-1.5 text-xs text-fg-primary hover:bg-hover-bg disabled:opacity-50"
                    >
                      <Power className="h-3.5 w-3.5" aria-hidden />
                      {t(
                        selected.enabled
                          ? 'automations.action.disable'
                          : 'automations.action.enable',
                      )}
                    </button>
                    <button
                      type="button"
                      data-testid={`automation-edit-${selected.id}`}
                      onClick={() => {
                        setError(null);
                        setFormState({ mode: 'edit', id: selected.id });
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-border-default px-2.5 py-1.5 text-xs text-fg-primary hover:bg-hover-bg"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden />
                      {t('automations.action.edit')}
                    </button>

                    {confirmDeleteId === selected.id ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          data-testid={`automation-delete-confirm-${selected.id}`}
                          disabled={busyId === selected.id}
                          onClick={() => void handleDeleteConfirmed(selected.id)}
                          className="rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-red-500 disabled:opacity-50"
                        >
                          {t('automations.action.confirmDelete')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="rounded-lg border border-border-default px-2 py-1.5 text-xs text-fg-muted hover:bg-hover-bg"
                        >
                          {t('automations.action.cancel')}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        data-testid={`automation-delete-${selected.id}`}
                        onClick={() => setConfirmDeleteId(selected.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-border-default px-2.5 py-1.5 text-xs text-red-400 hover:bg-red-500/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden />
                        {t('automations.action.delete')}
                      </button>
                    )}
                  </div>
                </div>

                {selected.state === 'needs_review' && (
                  <div
                    data-testid="automation-needs-review-banner"
                    role="alert"
                    className="flex flex-col gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200"
                  >
                    <div className="flex items-start gap-2">
                      <AlertTriangle
                        className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-400"
                        aria-hidden
                      />
                      <div className="flex flex-col gap-1">
                        <span className="font-semibold text-amber-300">
                          {t('automations.review.heading')}
                        </span>
                        <p className="text-amber-100/90">
                          {selected.reviewReason ?? t('automations.review.defaultReason')}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 pl-6">
                      <button
                        type="button"
                        data-testid="automation-resolve-commit"
                        disabled={busyId === selected.id}
                        onClick={() => void handleResolveReview(selected, 'commit_continue')}
                        className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-medium text-neutral-950 hover:bg-amber-400 disabled:opacity-50"
                      >
                        {t('automations.review.commitContinue')}
                      </button>
                      <button
                        type="button"
                        data-testid="automation-resolve-skip"
                        disabled={busyId === selected.id}
                        onClick={() => void handleResolveReview(selected, 'skip_resume')}
                        className="rounded-lg border border-amber-400/50 bg-surface px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/15 disabled:opacity-50"
                      >
                        {t('automations.review.skipResume')}
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border-default bg-surface px-3 py-2 text-xs text-fg-secondary">
                  <CalendarClock className="h-3.5 w-3.5 flex-shrink-0 text-accent" aria-hidden />
                  <span className="font-medium text-fg-primary">
                    {formatTriggersSummary(selected.triggers, t)}
                  </span>
                  {selected.nextFireAt && (
                    <span className="text-fg-muted">
                      · {t('automations.detail.nextRun')}: {formatShortTimestamp(selected.nextFireAt)}
                    </span>
                  )}
                  <span className="ml-auto text-[11px] text-fg-muted">
                    {t(MISSED_RUN_LABEL_KEY[selected.missedRun])} ·{' '}
                    {t(OVERLAP_LABEL_KEY[selected.overlap])}
                  </span>
                </div>

                <div
                  data-testid="automation-detail-stats"
                  className="flex flex-wrap items-center gap-3 rounded-lg border border-border-default bg-surface px-3 py-2 text-[11px] text-fg-muted"
                >
                  <span>
                    {t('automations.detail.statsFired', {
                      count: selected.stats?.firedHits ?? selected.firedHits,
                    })}
                  </span>
                  <span>·</span>
                  <span>
                    {t('automations.detail.statsQuiet', {
                      count: selected.stats?.quietHits ?? selected.quietHits,
                    })}
                  </span>
                  {((selected.stats?.zeroTokenQuietHits ?? 0) > 0 ||
                    selected.triggers.some(
                      (tr) => tr.kind === 'watch' || tr.kind === 'feed' || tr.kind === 'data_watch',
                    )) && (
                    <>
                      <span>·</span>
                      <span data-testid="automation-stat-zero-token">
                        {t('automations.detail.statsZeroToken', {
                          count: selected.stats?.zeroTokenQuietHits ?? 0,
                        })}
                      </span>
                    </>
                  )}
                  <span>·</span>
                  <span>
                    {t('automations.detail.statsTokens', {
                      count: selected.stats?.totalTokens ?? 0,
                    })}
                  </span>
                  {selected.stats?.lastCheckedAt !== undefined && (
                    <>
                      <span>·</span>
                      <span data-testid="automation-stat-last-checked">
                        {t('automations.detail.statsLastChecked', {
                          time: formatEpochTimestamp(selected.stats.lastCheckedAt),
                        })}
                      </span>
                    </>
                  )}
                </div>

                <div>
                  <h3 className="text-[11px] font-semibold uppercase tracking-wide text-fg-muted">
                    {t('automations.detail.promptHeading')}
                  </h3>
                  <pre className="mt-1.5 whitespace-pre-wrap rounded-lg border border-border-default bg-surface p-3 font-sans text-xs text-fg-secondary">
                    {selected.prompt}
                  </pre>
                </div>
              </section>

              <AutomationRunTimeline
                automation={selected}
                runs={runs}
                onOpenSession={onOpenSession}
              />
            </>
          ) : (
            <div className="rounded-xl border border-dashed border-border-default p-6 text-center text-xs text-fg-muted">
              {t('automations.selectPrompt')}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
