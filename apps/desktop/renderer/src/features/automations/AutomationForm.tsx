import { useState, type FormEvent } from 'react';
import type {
  AutomationDefinitionT,
  AutomationSurfaceT,
  AutomationToolProfileT,
  PermissionMode,
  Project,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import {
  PERMISSION_MODE_LABEL_KEY,
  SURFACE_LABEL_KEY,
  TOOL_PROFILE_LABEL_KEY,
} from './automationLabels.js';

export interface AutomationFormValues {
  readonly name: string;
  readonly prompt: string;
  readonly projectRoot: string;
  readonly surface: AutomationSurfaceT;
  readonly toolProfile: AutomationToolProfileT;
  readonly permissionMode: PermissionMode;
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
  const [toolProfile, setToolProfile] = useState<AutomationToolProfileT>(
    initial?.toolProfile ?? 'monitor_readonly',
  );
  const [permissionMode, setPermissionMode] = useState<PermissionMode>(
    initial?.permissionMode ?? 'accept-edits',
  );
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
    setValidationError(null);
    void onSubmit({
      name: name.trim(),
      prompt: prompt.trim(),
      projectRoot: projectRoot.trim(),
      surface,
      toolProfile,
      permissionMode,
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
          className="rounded-lg border border-border-default bg-surface px-3 py-2 text-sm text-fg-primary focus:outline-none"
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
          className="rounded-lg border border-border-default bg-surface px-3 py-2 text-sm text-fg-primary focus:outline-none"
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
              className="rounded-lg border border-border-default bg-surface px-3 py-2 text-sm text-fg-primary focus:outline-none"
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
              className="rounded-lg border border-border-default bg-surface px-3 py-2 text-sm text-fg-primary focus:outline-none"
            />
          )}
        </label>

        <label className="flex flex-col gap-1.5 text-xs text-fg-secondary">
          <span>{t('automations.form.surfaceLabel')}</span>
          <select
            data-testid="automation-input-surface"
            value={surface}
            onChange={(e) => setSurface(e.target.value as AutomationSurfaceT)}
            className="rounded-lg border border-border-default bg-surface px-3 py-2 text-sm text-fg-primary focus:outline-none"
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
            className="rounded-lg border border-border-default bg-surface px-3 py-2 text-sm text-fg-primary focus:outline-none"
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
            className="rounded-lg border border-border-default bg-surface px-3 py-2 text-sm text-fg-primary focus:outline-none"
          >
            {PERMISSION_MODES.map((item) => (
              <option key={item} value={item}>
                {t(PERMISSION_MODE_LABEL_KEY[item])}
              </option>
            ))}
          </select>
        </label>
      </div>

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
