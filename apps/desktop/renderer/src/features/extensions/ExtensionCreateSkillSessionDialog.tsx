import { useEffect, useId, useRef } from 'react';
import type { Project } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { NoSessionSkillDialogState } from './extensionNoSessionSkill.js';

export interface ExtensionCreateSkillSessionDialogProps {
  readonly state: NoSessionSkillDialogState;
  readonly projects: readonly Pick<Project, 'path' | 'name'>[];
  readonly onSelectProject: (projectRoot: string) => void;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

/**
 * Explicit Step-1 confirmation modal for invoking a `composer.prepareSkill` command when no
 * session is active (`sessionId === null`). Clearly labels declared/unverified target provenance
 * and never creates a session or calls a model until the user confirms.
 */
export function ExtensionCreateSkillSessionDialog({
  state,
  projects,
  onSelectProject,
  onCancel,
  onConfirm,
}: ExtensionCreateSkillSessionDialogProps): JSX.Element | null {
  const { t } = useI18n();
  const titleId = useId();
  const descId = useId();
  const selectId = useId();
  const confirmButtonRef = useRef<HTMLButtonElement | null>(null);
  const open = state.phase !== 'idle';

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onCancel]);

  useEffect(() => {
    if (state.phase === 'confirming') {
      confirmButtonRef.current?.focus();
    }
  }, [state.phase]);

  if (state.phase === 'idle') return null;

  const busy = state.phase === 'creating' || state.phase === 'verifying';
  const confirmLabel =
    state.phase === 'creating'
      ? t('extensions.skill.noSessionCreating')
      : state.phase === 'verifying'
        ? t('extensions.skill.noSessionVerifying')
        : t('extensions.skill.noSessionConfirm');

  return (
    <div
      data-testid="extension-create-skill-session-backdrop"
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        data-testid="extension-create-skill-session-dialog"
        data-phase={state.phase}
        className="w-full max-w-md rounded-2xl border border-border-default bg-surface p-5 shadow-2xl"
      >
        <h2 id={titleId} className="text-base font-semibold text-fg-primary">
          {t('extensions.skill.noSessionTitle')}
        </h2>
        <p id={descId} className="mt-1.5 text-xs leading-5 text-fg-secondary">
          {t('extensions.skill.noSessionDescription')}
        </p>

        <div className="mt-4 space-y-2 rounded-xl border border-border-default bg-surface-2 px-3.5 py-3 text-xs">
          <div className="font-medium text-fg-primary">{state.command.title}</div>
          <div
            data-testid="no-session-skill-declared-source"
            className="break-all text-fg-secondary"
          >
            {t('extensions.skill.entry', {
              name: state.command.extensionName,
              id: state.command.extensionId,
            })}
          </div>
          <div
            data-testid="no-session-skill-declared-target"
            className="break-all text-fg-primary"
          >
            {t('extensions.skill.noSessionDeclaredTarget', {
              provider: state.target.provider,
              key: state.target.key,
            })}
          </div>
        </div>

        <div className="mt-4">
          <label
            htmlFor={selectId}
            className="block text-xs font-medium text-fg-secondary"
          >
            {t('extensions.skill.noSessionProjectLabel')}
          </label>
          <select
            id={selectId}
            data-testid="no-session-skill-project-select"
            disabled={busy}
            value={state.selectedProjectRoot}
            onChange={(event) => onSelectProject(event.target.value)}
            className="mt-1.5 w-full rounded-lg border border-border-default bg-surface-2 px-3 py-2 text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-border disabled:opacity-60"
          >
            {projects.map((project) => (
              <option key={project.path} value={project.path}>
                {project.name ? `${project.name} (${project.path})` : project.path}
              </option>
            ))}
          </select>
        </div>

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            data-testid="no-session-skill-cancel"
            onClick={onCancel}
            className="rounded-lg border border-border-default px-3 py-1.5 text-xs font-medium text-fg-secondary transition-colors hover:bg-hover-bg hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-border"
          >
            {t('extensions.skill.noSessionCancel')}
          </button>
          <button
            ref={confirmButtonRef}
            type="button"
            data-testid="no-session-skill-confirm"
            disabled={busy}
            aria-busy={busy}
            onClick={onConfirm}
            className="rounded-lg bg-fg-primary px-3.5 py-1.5 text-xs font-medium text-surface-1 transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-border disabled:opacity-55"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
