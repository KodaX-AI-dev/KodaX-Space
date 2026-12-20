import { ExternalLink } from 'lucide-react';
import type {
  AutomationDefinitionT,
  AutomationRunRecordT,
  AutomationSurfaceT,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import {
  RUN_STATUS_LABEL_KEY,
  TRIGGER_KIND_LABEL_KEY,
  formatShortTimestamp,
  runStatusBadgeClass,
} from './automationLabels.js';

interface AutomationRunTimelineProps {
  readonly automation: AutomationDefinitionT;
  readonly runs: readonly AutomationRunRecordT[];
  readonly onOpenSession: (
    sessionId: string,
    surface: AutomationSurfaceT,
    projectRoot: string,
  ) => void;
}

export function AutomationRunTimeline({
  automation,
  runs,
  onOpenSession,
}: AutomationRunTimelineProps): JSX.Element {
  const { t } = useI18n();

  return (
    <section
      data-testid="automation-run-timeline"
      className="flex flex-col gap-2.5 rounded-xl border border-border-default bg-surface-2 p-4"
    >
      <h3 className="text-xs font-semibold uppercase tracking-wide text-fg-muted">
        {t('automations.detail.timelineHeading')}
      </h3>

      {runs.length === 0 ? (
        <p className="text-xs text-fg-muted">{t('automations.detail.noRuns')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {runs.map((run) => (
            <li
              key={run.id}
              data-testid={`automation-run-row-${run.id}`}
              className="flex flex-col gap-1.5 rounded-lg border border-border-default bg-surface p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${runStatusBadgeClass(run.status)}`}
                  >
                    {t(RUN_STATUS_LABEL_KEY[run.status])}
                  </span>
                  {run.quiet && (
                    <span
                      data-testid={`automation-run-quiet-${run.id}`}
                      className="rounded-full border border-border-default bg-surface-3 px-2 py-0.5 text-[11px] text-fg-secondary"
                    >
                      {t(
                        automation.sessionMode === 'isolated'
                          ? 'automations.detail.quietArchivedBadge'
                          : 'automations.detail.quietBadge',
                      )}
                    </span>
                  )}
                  <span className="text-[11px] text-fg-muted">
                    {t(TRIGGER_KIND_LABEL_KEY[run.triggerKind])}
                  </span>
                  <span className="text-[11px] text-fg-muted">
                    {formatShortTimestamp(run.startedAt)}
                  </span>
                  {run.totalTokens !== undefined && (
                    <span className="text-[11px] text-fg-muted">
                      {t('automations.detail.tokens', { count: run.totalTokens })}
                    </span>
                  )}
                </div>

                {run.sessionId && (
                  <button
                    type="button"
                    data-testid={`automation-open-session-${run.sessionId}`}
                    onClick={() =>
                      onOpenSession(run.sessionId!, automation.surface, automation.projectRoot)
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-border-default bg-surface-2 px-2 py-1 text-[11px] text-fg-primary hover:bg-hover-bg"
                  >
                    <ExternalLink className="h-3 w-3" aria-hidden />
                    {t('automations.action.openSession')}
                  </button>
                )}
              </div>

              {run.summary && <p className="text-xs text-fg-secondary">{run.summary}</p>}
              {run.quietReason && <p className="text-xs text-fg-muted">{run.quietReason}</p>}
              {run.errorMessage && <p className="text-xs text-red-400">{run.errorMessage}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
