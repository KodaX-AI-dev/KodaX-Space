import { useState, type FormEvent } from 'react';
import {
  validateAutomationHttpUrl,
  validateSafeJsonPath,
  validateSafeRegexPattern,
  type AutomationBudgetT,
  type AutomationDefinitionT,
  type AutomationMissedPolicyT,
  type AutomationModelTierT,
  type AutomationOverlapPolicyT,
  type AutomationSessionModeT,
  type AutomationSurfaceT,
  type AutomationToolProfileT,
  type AutomationTriggerT,
  type PermissionMode,
  type Project,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { AutomationTriggersEditor } from './AutomationTriggersEditor.js';
import {
  CONTINUITY_OPTION_LABEL_KEYS,
  MISSED_RUN_LABEL_KEY,
  OVERLAP_LABEL_KEY,
  PERMISSION_MODE_LABEL_KEY,
  SESSION_MODE_LABEL_KEY,
  SURFACE_LABEL_KEY,
  TOOL_PROFILE_LABEL_KEY,
} from './automationLabels.js';

export interface AutomationFormValues {
  readonly name: string;
  readonly prompt: string;
  readonly projectRoot: string;
  readonly surface: AutomationSurfaceT;
  readonly sessionMode: AutomationSessionModeT;
  readonly continuityRuns: number;
  readonly toolProfile: AutomationToolProfileT;
  readonly permissionMode: PermissionMode;
  readonly modelTier: AutomationModelTierT;
  readonly missedRun: AutomationMissedPolicyT;
  readonly overlap: AutomationOverlapPolicyT;
  readonly budget?: AutomationBudgetT;
  readonly triggers: readonly AutomationTriggerT[];
}

interface AutomationFormProps {
  readonly mode: 'create' | 'edit';
  readonly initial?: AutomationDefinitionT;
  readonly defaultProjectRoot: string;
  readonly defaultSurface: AutomationSurfaceT;
  readonly projects: readonly Project[];
  readonly submitting: boolean;
  readonly error: string | null;
  readonly onSubmit: (values: AutomationFormValues) => Promise<void>;
  readonly onCancel: () => void;
}

const TOOL_PROFILES: readonly AutomationToolProfileT[] = [
  'monitor_readonly',
  'report_writer',
  'full_automation',
];

const PERMISSION_MODES: readonly PermissionMode[] = [
  'plan',
  'accept-edits',
  'auto',
  'full-access',
];

const SURFACES: readonly AutomationSurfaceT[] = ['code', 'partner'];
const SESSION_MODES: readonly AutomationSessionModeT[] = ['isolated', 'reuse_dedicated'];
const CONTINUITY_COUNTS: readonly number[] = [0, 1, 2, 3];
const MISSED_POLICIES: readonly AutomationMissedPolicyT[] = ['skip', 'run-once'];
const OVERLAP_POLICIES: readonly AutomationOverlapPolicyT[] = ['skip', 'serialize'];

function parseOptionalBoundedInt(
  raw: string,
  min: number,
  max: number,
): { readonly ok: true; readonly value?: number } | { readonly ok: false } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: undefined };
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    return { ok: false };
  }
  return { ok: true, value: parsed };
}

export function AutomationForm({
  mode,
  initial,
  defaultProjectRoot,
  defaultSurface,
  projects,
  submitting,
  error,
  onSubmit,
  onCancel,
}: AutomationFormProps): JSX.Element {
  const { t } = useI18n();
  const [name, setName] = useState(initial?.name ?? '');
  const [prompt, setPrompt] = useState(initial?.prompt ?? '');
  const [projectRoot, setProjectRoot] = useState(
    initial?.projectRoot ?? defaultProjectRoot ?? projects[0]?.path ?? '',
  );
  const [surface, setSurface] = useState<AutomationSurfaceT>(initial?.surface ?? defaultSurface);
  const [sessionMode, setSessionMode] = useState<AutomationSessionModeT>(
    initial?.sessionMode ?? 'isolated',
  );
  const [continuityRuns, setContinuityRuns] = useState<number>(initial?.continuityRuns ?? 3);
  const [toolProfile, setToolProfile] = useState<AutomationToolProfileT>(
    initial?.toolProfile ?? 'monitor_readonly',
  );
  const [permissionMode, setPermissionMode] = useState<PermissionMode>(
    initial?.permissionMode ?? 'accept-edits',
  );
  const [modelTier, setModelTier] = useState<AutomationModelTierT>(
    initial?.modelTier ?? (mode === 'create' ? 'fast' : 'default'),
  );
  const [missedRun, setMissedRun] = useState<AutomationMissedPolicyT>(initial?.missedRun ?? 'skip');
  const [overlap, setOverlap] = useState<AutomationOverlapPolicyT>(initial?.overlap ?? 'skip');
  const [budgetMaxIter, setBudgetMaxIter] = useState<string>(
    initial?.budget?.maxIter !== undefined ? String(initial.budget.maxIter) : '',
  );
  const [budgetMaxDurationSec, setBudgetMaxDurationSec] = useState<string>(
    initial?.budget?.maxDurationMs !== undefined
      ? String(Math.round(initial.budget.maxDurationMs / 1000))
      : '',
  );
  const [budgetMaxTokens, setBudgetMaxTokens] = useState<string>(
    initial?.budget?.maxTokens !== undefined ? String(initial.budget.maxTokens) : '',
  );
  const [triggers, setTriggers] = useState<readonly AutomationTriggerT[]>(initial?.triggers ?? []);
  const [validationError, setValidationError] = useState<string | null>(null);

  const projectOptions = projects.some((p) => p.path === projectRoot) || !projectRoot
    ? projects
    : [{ path: projectRoot, name: projectRoot, addedAt: 0, lastUsedAt: 0 }, ...projects];

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!name.trim() || !prompt.trim() || !projectRoot.trim()) {
      setValidationError(t('automations.form.validationRequired'));
      return;
    }
    for (const trigger of triggers) {
      if (trigger.kind === 'schedule' && trigger.cadence === 'weekly') {
        if (!trigger.weekdays || trigger.weekdays.length === 0) {
          setValidationError(t('automations.form.validationWeeklyDay'));
          return;
        }
      }
      if (trigger.kind === 'once' && Number.isNaN(Date.parse(trigger.at))) {
        setValidationError(t('automations.form.validationOnceDate'));
        return;
      }
      if (trigger.kind === 'watch' && !trigger.path.trim()) {
        setValidationError(t('automations.form.validationWatchPath'));
        return;
      }
      if (trigger.kind === 'feed' || trigger.kind === 'data_watch') {
        if (!validateAutomationHttpUrl(trigger.url).ok) {
          setValidationError(t('automations.form.validationHttpUrl'));
          return;
        }
      }
      if (trigger.kind === 'data_watch') {
        if (
          (trigger.extract.kind === 'json_path' && !validateSafeJsonPath(trigger.extract.expr).ok) ||
          (trigger.extract.kind === 'regex' && !validateSafeRegexPattern(trigger.extract.expr).ok)
        ) {
          setValidationError(t('automations.form.validationExtractExpr'));
          return;
        }
      }
    }
    const parsedIter = parseOptionalBoundedInt(budgetMaxIter, 1, 200);
    const parsedDurationSec = parseOptionalBoundedInt(budgetMaxDurationSec, 1, 3600);
    const parsedTokens = parseOptionalBoundedInt(budgetMaxTokens, 256, 2_000_000);
    if (!parsedIter.ok || !parsedDurationSec.ok || !parsedTokens.ok) {
      setValidationError(t('automations.form.validationBudget'));
      return;
    }
    const budget: AutomationBudgetT | undefined =
      parsedIter.value !== undefined ||
      parsedDurationSec.value !== undefined ||
      parsedTokens.value !== undefined
        ? {
            ...(parsedIter.value !== undefined ? { maxIter: parsedIter.value } : {}),
            ...(parsedDurationSec.value !== undefined
              ? { maxDurationMs: parsedDurationSec.value * 1000 }
              : {}),
            ...(parsedTokens.value !== undefined ? { maxTokens: parsedTokens.value } : {}),
          }
        : undefined;

    setValidationError(null);
    void onSubmit({
      name: name.trim(),
      prompt: prompt.trim(),
      projectRoot: projectRoot.trim(),
      surface,
      sessionMode,
      continuityRuns,
      toolProfile,
      permissionMode,
      modelTier,
      missedRun,
      overlap,
      ...(budget ? { budget } : {}),
      triggers,
    });
  };

  const visibleError = validationError ?? error;

  return (
    <form
      data-testid="automation-form"
      onSubmit={handleSubmit}
      className="flex flex-col gap-4 rounded-xl border border-border-default bg-surface-2 p-5"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-fg-primary">
          {t(mode === 'create' ? 'automations.form.createTitle' : 'automations.form.editTitle')}
        </h2>
      </div>

      {visibleError && (
        <div
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400"
        >
          {visibleError}
        </div>
      )}

      <label className="flex flex-col gap-1.5 text-xs text-fg-secondary">
        <span>{t('automations.form.nameLabel')}</span>
        <input
          type="text"
          data-testid="automation-input-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t('automations.form.namePlaceholder')}
          className="rounded-lg border border-border-default bg-surface px-3 py-2 text-sm text-fg-primary focus-visible:outline-none focus-visible:border-info focus-visible:ring-2 focus-visible:ring-info/30"
        />
      </label>

      <label className="flex flex-col gap-1.5 text-xs text-fg-secondary">
        <span>{t('automations.form.promptLabel')}</span>
        <textarea
          rows={5}
          data-testid="automation-input-prompt"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder={t('automations.form.promptPlaceholder')}
          className="rounded-lg border border-border-default bg-surface px-3 py-2 text-sm text-fg-primary focus-visible:outline-none focus-visible:border-info focus-visible:ring-2 focus-visible:ring-info/30"
        />
      </label>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5 text-xs text-fg-secondary">
          <span>{t('automations.form.projectLabel')}</span>
          {projectOptions.length > 0 ? (
            <select
              data-testid="automation-input-project"
              value={projectRoot}
              onChange={(e) => setProjectRoot(e.target.value)}
              className="rounded-lg border border-border-default bg-surface px-3 py-2 text-sm text-fg-primary focus-visible:outline-none focus-visible:border-info focus-visible:ring-2 focus-visible:ring-info/30"
            >
              {projectOptions.map((project) => (
                <option key={project.path} value={project.path}>
                  {project.name} ({project.path})
                </option>
              ))}
            </select>
          ) : (
            <input
              type="text"
              data-testid="automation-input-project"
              value={projectRoot}
              onChange={(e) => setProjectRoot(e.target.value)}
              placeholder={t('automations.form.projectPlaceholder')}
              className="rounded-lg border border-border-default bg-surface px-3 py-2 text-sm text-fg-primary focus-visible:outline-none focus-visible:border-info focus-visible:ring-2 focus-visible:ring-info/30"
            />
          )}
        </label>

        <label className="flex flex-col gap-1.5 text-xs text-fg-secondary">
          <span>{t('automations.form.surfaceLabel')}</span>
          <select
            data-testid="automation-input-surface"
            value={surface}
            onChange={(e) => setSurface(e.target.value as AutomationSurfaceT)}
            className="rounded-lg border border-border-default bg-surface px-3 py-2 text-sm text-fg-primary focus-visible:outline-none focus-visible:border-info focus-visible:ring-2 focus-visible:ring-info/30"
          >
            {SURFACES.map((item) => (
              <option key={item} value={item}>
                {t(SURFACE_LABEL_KEY[item])}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1.5 text-xs text-fg-secondary">
          <span>{t('automations.form.toolProfileLabel')}</span>
          <select
            data-testid="automation-input-tool-profile"
            value={toolProfile}
            onChange={(e) => setToolProfile(e.target.value as AutomationToolProfileT)}
            className="rounded-lg border border-border-default bg-surface px-3 py-2 text-sm text-fg-primary focus-visible:outline-none focus-visible:border-info focus-visible:ring-2 focus-visible:ring-info/30"
          >
            {TOOL_PROFILES.map((item) => (
              <option key={item} value={item}>
                {t(TOOL_PROFILE_LABEL_KEY[item])}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1.5 text-xs text-fg-secondary">
          <span>{t('automations.form.permissionModeLabel')}</span>
          <select
            data-testid="automation-input-permission-mode"
            value={permissionMode}
            onChange={(e) => setPermissionMode(e.target.value as PermissionMode)}
            className="rounded-lg border border-border-default bg-surface px-3 py-2 text-sm text-fg-primary focus-visible:outline-none focus-visible:border-info focus-visible:ring-2 focus-visible:ring-info/30"
          >
            {PERMISSION_MODES.map((item) => (
              <option key={item} value={item}>
                {t(PERMISSION_MODE_LABEL_KEY[item])}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1.5 text-xs text-fg-secondary">
          <span>{t('automations.form.sessionModeLabel')}</span>
          <select
            data-testid="automation-input-session-mode"
            value={sessionMode}
            onChange={(e) => setSessionMode(e.target.value as AutomationSessionModeT)}
            className="rounded-lg border border-border-default bg-surface px-3 py-2 text-sm text-fg-primary focus-visible:outline-none focus-visible:border-info focus-visible:ring-2 focus-visible:ring-info/30"
          >
            {SESSION_MODES.map((item) => (
              <option key={item} value={item}>
                {t(SESSION_MODE_LABEL_KEY[item])}
              </option>
            ))}
          </select>
        </label>

        {sessionMode === 'isolated' && (
          <label className="flex flex-col gap-1.5 text-xs text-fg-secondary">
            <span>{t('automations.form.continuityRunsLabel')}</span>
            <select
              data-testid="automation-input-continuity-runs"
              value={String(continuityRuns)}
              onChange={(e) => setContinuityRuns(Number(e.target.value))}
              className="rounded-lg border border-border-default bg-surface px-3 py-2 text-sm text-fg-primary focus-visible:outline-none focus-visible:border-info focus-visible:ring-2 focus-visible:ring-info/30"
            >
              {CONTINUITY_COUNTS.map((count) => (
                <option key={count} value={String(count)}>
                  {t(CONTINUITY_OPTION_LABEL_KEYS[count] ?? 'automations.form.continuityOption.3')}
                </option>
              ))}
            </select>
          </label>
        )}

        <label className="flex flex-col gap-1.5 text-xs text-fg-secondary">
          <span>{t('automations.form.modelTierLabel')}</span>
          <select
            data-testid="automation-input-model-tier"
            value={modelTier}
            onChange={(e) => setModelTier(e.target.value as AutomationModelTierT)}
            className="rounded-lg border border-border-default bg-surface px-3 py-2 text-sm text-fg-primary focus-visible:outline-none focus-visible:border-info focus-visible:ring-2 focus-visible:ring-info/30"
          >
            <option value="default">{t('automations.form.modelTier.default')}</option>
            <option value="fast">{t('automations.form.modelTier.fast')}</option>
            <option value="deep">{t('automations.form.modelTier.deep')}</option>
          </select>
        </label>

        <label className="flex flex-col gap-1.5 text-xs text-fg-secondary">
          <span>{t('automations.form.missedRunLabel')}</span>
          <select
            data-testid="automation-input-missed-run"
            value={missedRun}
            onChange={(e) => setMissedRun(e.target.value as AutomationMissedPolicyT)}
            className="rounded-lg border border-border-default bg-surface px-3 py-2 text-sm text-fg-primary focus-visible:outline-none focus-visible:border-info focus-visible:ring-2 focus-visible:ring-info/30"
          >
            {MISSED_POLICIES.map((item) => (
              <option key={item} value={item}>
                {t(MISSED_RUN_LABEL_KEY[item])}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1.5 text-xs text-fg-secondary">
          <span>{t('automations.form.overlapLabel')}</span>
          <select
            data-testid="automation-input-overlap"
            value={overlap}
            onChange={(e) => setOverlap(e.target.value as AutomationOverlapPolicyT)}
            className="rounded-lg border border-border-default bg-surface px-3 py-2 text-sm text-fg-primary focus-visible:outline-none focus-visible:border-info focus-visible:ring-2 focus-visible:ring-info/30"
          >
            {OVERLAP_POLICIES.map((item) => (
              <option key={item} value={item}>
                {t(OVERLAP_LABEL_KEY[item])}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex flex-col gap-2 rounded-lg border border-border-default bg-surface/60 p-3">
        <span className="text-xs font-medium text-fg-secondary">
          {t('automations.form.budgetHeading')}
        </span>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-xs text-fg-muted">
            <span>{t('automations.form.budgetMaxIterLabel')}</span>
            <input
              type="number"
              min={1}
              max={200}
              data-testid="automation-input-budget-max-iter"
              value={budgetMaxIter}
              onChange={(e) => setBudgetMaxIter(e.target.value)}
              placeholder="1–200"
              className="rounded-lg border border-border-default bg-surface px-2.5 py-1.5 text-xs text-fg-primary focus-visible:outline-none focus-visible:border-info focus-visible:ring-2 focus-visible:ring-info/30"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-fg-muted">
            <span>{t('automations.form.budgetMaxDurationLabel')}</span>
            <input
              type="number"
              min={1}
              max={3600}
              data-testid="automation-input-budget-max-duration"
              value={budgetMaxDurationSec}
              onChange={(e) => setBudgetMaxDurationSec(e.target.value)}
              placeholder="1–3600"
              className="rounded-lg border border-border-default bg-surface px-2.5 py-1.5 text-xs text-fg-primary focus-visible:outline-none focus-visible:border-info focus-visible:ring-2 focus-visible:ring-info/30"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-fg-muted">
            <span>{t('automations.form.budgetMaxTokensLabel')}</span>
            <input
              type="number"
              min={256}
              max={2000000}
              data-testid="automation-input-budget-max-tokens"
              value={budgetMaxTokens}
              onChange={(e) => setBudgetMaxTokens(e.target.value)}
              placeholder="256–2000000"
              className="rounded-lg border border-border-default bg-surface px-2.5 py-1.5 text-xs text-fg-primary focus-visible:outline-none focus-visible:border-info focus-visible:ring-2 focus-visible:ring-info/30"
            />
          </label>
        </div>
      </div>

      <AutomationTriggersEditor
        definitionId={initial?.id}
        projectRoot={projectRoot}
        triggers={triggers}
        onChange={setTriggers}
      />

      <div className="flex items-center justify-end gap-2 pt-1">
        <button
          type="button"
          data-testid="automation-form-cancel"
          onClick={onCancel}
          disabled={submitting}
          className="rounded-lg border border-border-default px-3 py-1.5 text-xs text-fg-secondary hover:bg-hover-bg disabled:opacity-50"
        >
          {t('automations.action.cancel')}
        </button>
        <button
          type="submit"
          data-testid="automation-form-submit"
          disabled={submitting}
          className="rounded-lg bg-accent px-3.5 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50"
        >
          {t(mode === 'create' ? 'automations.action.create' : 'automations.action.save')}
        </button>
      </div>
    </form>
  );
}
