import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, ChevronRight, Clock, ShieldCheck, Sparkles, X } from 'lucide-react';
import type { AutomationProposalT } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { useModalFocusTrap } from '../../lib/uiInteraction.js';
import { pushToast } from '../../store/toastStore.js';
import {
  PERMISSION_MODE_LABEL_KEY,
  SESSION_MODE_LABEL_KEY,
  SURFACE_LABEL_KEY,
  TOOL_PROFILE_LABEL_KEY,
  formatEpochTimestamp,
  formatProjectLabel,
} from './automationLabels.js';

export interface AutomationProposalModalProps {
  readonly proposal: AutomationProposalT;
  readonly totalCount: number;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onConfirm: () => void;
  readonly onDismiss: () => void;
}

function ProposalMetadataGrid({ proposal }: { readonly proposal: AutomationProposalT }): JSX.Element {
  const { t } = useI18n();
  const { draft } = proposal;
  const rows: ReadonlyArray<{ readonly label: string; readonly value: string; readonly title?: string }> = [
    {
      label: t('automations.proposal.projectLabel'),
      value: formatProjectLabel(proposal.projectRoot),
      title: proposal.projectRoot,
    },
    {
      label: t('automations.proposal.surfaceLabel'),
      value: t(SURFACE_LABEL_KEY[proposal.surface]),
    },
    {
      label: t('automations.proposal.toolProfileLabel'),
      value: t(TOOL_PROFILE_LABEL_KEY[draft.toolProfile]),
    },
    {
      label: t('automations.proposal.permissionModeLabel'),
      value: t(PERMISSION_MODE_LABEL_KEY[draft.permissionMode]),
    },
    {
      label: t('automations.proposal.sessionModeLabel'),
      value: t(SESSION_MODE_LABEL_KEY[draft.sessionMode]),
    },
  ];
  return (
    <dl className="grid grid-cols-2 gap-2 rounded-lg border border-border-default bg-surface-2/60 p-3 text-xs">
      {rows.map((row) => (
        <div key={row.label} className="min-w-0 space-y-0.5">
          <dt className="text-[11px] text-fg-muted">{row.label}</dt>
          <dd className="truncate font-medium text-fg-primary" title={row.title ?? row.value}>
            {row.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function AutomationProposalModal({
  proposal,
  totalCount,
  busy,
  error,
  onConfirm,
  onDismiss,
}: AutomationProposalModalProps): JSX.Element {
  const { t } = useI18n();
  const cardRef = useRef<HTMLDivElement>(null);
  useModalFocusTrap({ active: true, containerRef: cardRef });
  const isUpdate = proposal.action === 'update';

  return (
    <div
      ref={cardRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-labelledby="automation-proposal-title"
      data-testid="automation-proposal-dialog"
      className="flex max-h-[85vh] w-full max-w-[600px] flex-col overflow-hidden rounded-xl border border-border-strong bg-surface shadow-2xl"
    >
      <div className="flex items-start justify-between gap-3 border-b border-border-default px-5 py-4">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              data-testid="automation-proposal-action"
              className="inline-flex items-center gap-1 rounded-full border border-accent/35 bg-accent/10 px-2 py-0.5 text-[11px] font-semibold text-accent-ink"
            >
              <Sparkles className="h-3 w-3" aria-hidden />
              <span>
                {isUpdate
                  ? t('automations.proposal.badgeUpdate')
                  : t('automations.proposal.badgeCreate')}
              </span>
            </span>
            {totalCount > 1 && (
              <span className="text-[11px] text-fg-muted">
                {t('automations.proposal.queue', { current: 1, total: totalCount })}
              </span>
            )}
          </div>
          <h2
            id="automation-proposal-title"
            className="truncate text-base font-semibold text-fg-primary"
          >
            {proposal.draft.name}
          </h2>
          {proposal.summary && (
            <p className="text-xs leading-relaxed text-fg-secondary">{proposal.summary}</p>
          )}
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={onDismiss}
          aria-label={t('common.close')}
          className="rounded-lg p-1 text-fg-muted hover:bg-hover-bg hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>

      <div className="flex-1 space-y-3.5 overflow-y-auto px-5 py-4">
        <div className="flex items-start gap-2 rounded-lg border border-border-default bg-surface-2/80 px-3 py-2 text-xs text-fg-secondary">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ok" aria-hidden />
          <span>{t('automations.proposal.securityNote')}</span>
        </div>

        {proposal.localOrLanUrls.length > 0 && (
          <div
            data-testid="automation-proposal-lan-warning"
            className="space-y-1.5 rounded-lg border border-amber-500/50 bg-amber-500/15 px-3 py-2.5 text-xs"
          >
            <div className="flex items-center gap-1.5 font-semibold text-amber-400">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>{t('automations.proposal.lanWarningTitle')}</span>
            </div>
            <p className="text-fg-secondary">{t('automations.proposal.lanWarningBody')}</p>
            <ul className="space-y-1">
              {proposal.localOrLanUrls.map((url) => (
                <li
                  key={url}
                  className="break-all rounded border border-amber-500/30 bg-surface/80 px-2 py-1 font-mono text-[11px] text-fg-primary"
                >
                  {url}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="space-y-1.5 rounded-lg border border-border-default bg-surface-2/60 p-3 text-xs">
          <div className="flex items-center gap-1.5 font-medium text-fg-secondary">
            <Clock className="h-3.5 w-3.5 text-fg-muted" aria-hidden />
            <span>{t('automations.proposal.triggersLabel')}</span>
          </div>
          <div
            data-testid="automation-proposal-trigger-summary"
            className="break-words text-fg-primary"
          >
            {proposal.triggerSummary}
          </div>
          {proposal.nextRuns.length > 0 && (
            <div data-testid="automation-proposal-next-runs" className="space-y-1 pt-1">
              <div className="text-[11px] text-fg-muted">
                {t('automations.proposal.nextRunsLabel')}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {proposal.nextRuns.map((ts, idx) => (
                  <span
                    key={`${ts}-${idx}`}
                    data-testid={`automation-proposal-next-run-${idx}`}
                    className="rounded border border-border-default bg-surface px-2 py-0.5 font-mono text-[11px] text-fg-secondary"
                  >
                    {formatEpochTimestamp(ts)}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        <ProposalMetadataGrid proposal={proposal} />

        <details className="group rounded-lg border border-border-default bg-surface-2/40">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium text-fg-secondary hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent [&::-webkit-details-marker]:hidden">
            <ChevronRight
              className="h-3.5 w-3.5 text-fg-muted transition-transform group-open:rotate-90 motion-reduce:transition-none"
              aria-hidden
            />
            <span>{t('automations.proposal.inspectPrompt')}</span>
          </summary>
          <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-words border-t border-border-default px-3 py-2.5 font-mono text-[11px] text-fg-secondary">
            {proposal.draft.prompt}
          </pre>
        </details>

        {error && (
          <div
            role="alert"
            data-testid="automation-proposal-error"
            className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger"
          >
            {error}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-default bg-surface-2/40 px-5 py-3">
        <button
          type="button"
          data-testid="automation-proposal-dismiss"
          disabled={busy}
          onClick={onDismiss}
          className="rounded-lg border border-border-strong bg-surface px-3 py-1.5 text-xs font-medium text-fg-secondary hover:bg-hover-bg hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
        >
          {t('automations.proposal.dismiss')}
        </button>
        <button
          type="button"
          data-testid="automation-proposal-confirm"
          disabled={busy}
          onClick={onConfirm}
          className="btn-accent rounded-lg px-3.5 py-1.5 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 disabled:opacity-50"
        >
          {busy
            ? t('automations.proposal.applying')
            : isUpdate
              ? t('automations.proposal.confirmUpdate')
              : t('automations.proposal.confirmCreate')}
        </button>
      </div>
    </div>
  );
}

export function AutomationProposalCard({
  onOpenChange,
}: {
  readonly onOpenChange?: (open: boolean) => void;
} = {}): JSX.Element | null {
  const { t } = useI18n();
  const [proposals, setProposals] = useState<readonly AutomationProposalT[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const bridge = window.kodaxSpace;
    if (!bridge) return;
    let active = true;
    void bridge
      .invoke('automation.proposal.list', {})
      .then((res) => {
        if (!active) return;
        if (res.ok) {
          setProposals(res.data.proposals);
        } else {
          console.warn('[AutomationProposalCard] failed to load proposals:', res.error.message);
        }
      })
      .catch((err: unknown) => {
        if (!active) return;
        console.warn(
          '[AutomationProposalCard] failed to load proposals:',
          err instanceof Error ? err.message : String(err),
        );
      });
    const unsubscribe = bridge.on('automation.proposal.updated', ({ proposals: next }) => {
      setProposals(next);
      setError(null);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const current = proposals[0];

  useEffect(() => {
    onOpenChange?.(current !== undefined);
    return () => {
      onOpenChange?.(false);
    };
  }, [current, onOpenChange]);

  const handleDismiss = useCallback(async () => {
    const bridge = window.kodaxSpace;
    if (!bridge || !current || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await bridge.invoke('automation.proposal.dismiss', {
        proposalId: current.proposalId,
      });
      if (!res.ok) setError(res.error.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [busy, current]);

  const handleConfirm = useCallback(async () => {
    const bridge = window.kodaxSpace;
    if (!bridge || !current || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await bridge.invoke('automation.proposal.apply', {
        proposalId: current.proposalId,
        proposalHash: current.proposalHash,
      });
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      pushToast(
        t(
          current.action === 'update'
            ? 'automations.proposal.appliedUpdateToast'
            : 'automations.proposal.appliedCreateToast',
          { name: res.data.definition.name },
        ),
        'success',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [busy, current, t]);

  useEffect(() => {
    if (!current) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        event.preventDefault();
        void handleDismiss();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, current, handleDismiss]);

  if (!current) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]">
      <AutomationProposalModal
        proposal={current}
        totalCount={proposals.length}
        busy={busy}
        error={error}
        onConfirm={() => void handleConfirm()}
        onDismiss={() => void handleDismiss()}
      />
    </div>
  );
}
