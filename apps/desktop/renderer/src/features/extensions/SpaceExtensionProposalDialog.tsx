import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, ChevronRight, ShieldCheck, Sparkles, X } from 'lucide-react';
import type {
  SpaceExtensionCommandT,
  SpaceExtensionProposalT,
  SpaceExtensionSurfaceScopeT,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { useModalFocusTrap } from '../../lib/uiInteraction.js';
import { pushToast } from '../../store/toastStore.js';
import { ExtensionActionIcon } from './ExtensionQuickActionsBar.js';
import { invokeExtensionHost } from './SpaceExtensionsProvider.js';

function surfaceSummary(
  surfaces: SpaceExtensionSurfaceScopeT | undefined,
  t: ReturnType<typeof useI18n>['t'],
): string {
  const scopes = surfaces ?? ['code', 'partner'];
  return scopes
    .map((scope) =>
      scope === 'code'
        ? t('extensions.proposal.surfaceCode')
        : t('extensions.proposal.surfacePartner'),
    )
    .join(' · ');
}

export interface SpaceExtensionProposalCardProps {
  readonly proposal: SpaceExtensionProposalT;
  readonly totalCount: number;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onApply: (enable: boolean) => void;
  readonly onDismiss: () => void;
}

export function SpaceExtensionProposalCard({
  proposal,
  totalCount,
  busy,
  error,
  onApply,
  onDismiss,
}: SpaceExtensionProposalCardProps): JSX.Element {
  const { t } = useI18n();
  const cardRef = useRef<HTMLDivElement>(null);
  useModalFocusTrap({ active: true, containerRef: cardRef });
  const { manifest, inspection } = proposal;
  const commandById = new Map<string, SpaceExtensionCommandT>(
    manifest.commands.map((cmd) => [cmd.id, cmd]),
  );
  const { composerQuickActions, composerMenus, commandPalette } = manifest.contributes;
  const replace = inspection.replace;

  return (
    <div
      ref={cardRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-labelledby="space-extension-proposal-title"
      data-testid="space-extension-proposal-dialog"
      className="flex max-h-[85vh] w-full max-w-[600px] flex-col overflow-hidden rounded-xl border border-border-strong bg-surface shadow-2xl"
    >
      <div className="flex items-start justify-between gap-3 border-b border-border-default px-5 py-4">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full border border-accent/35 bg-accent/10 px-2 py-0.5 text-[11px] font-semibold text-accent-ink">
              <Sparkles className="h-3 w-3" aria-hidden />
              <span>{t('extensions.proposal.badge')}</span>
            </span>
            <span className="rounded border border-border-default bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] text-fg-secondary">
              API v{manifest.hostApiVersion}
            </span>
            {totalCount > 1 && (
              <span className="text-[11px] text-fg-muted">
                {t('extensions.proposal.queue', { current: 1, total: totalCount })}
              </span>
            )}
          </div>
          <h2
            id="space-extension-proposal-title"
            className="truncate text-base font-semibold text-fg-primary"
          >
            {manifest.name}
          </h2>
          <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-fg-muted">
            <span>{manifest.id}</span>
            <span>v{manifest.version}</span>
          </div>
          {(proposal.summary || manifest.description) && (
            <p className="text-xs leading-relaxed text-fg-secondary">
              {proposal.summary || manifest.description}
            </p>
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

      <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
        <div className="flex items-start gap-2 rounded-lg border border-border-default bg-surface-2/80 px-3 py-2 text-xs text-fg-secondary">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ok" aria-hidden />
          <span>{t('extensions.proposal.securityNote')}</span>
        </div>

        {replace && (
          <div
            data-testid="space-extension-proposal-replace-warning"
            className="space-y-1 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2.5 text-xs"
          >
            <div className="flex items-center gap-1.5 font-semibold text-warn">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>
                {t('extensions.proposal.replaceBanner', {
                  id: manifest.id,
                  currentVersion: replace.existingVersion,
                  currentSource: replace.existingSource,
                  nextVersion: manifest.version,
                })}
              </span>
            </div>
            {replace.isDowngrade && (
              <div className="text-fg-secondary">{t('extensions.replaceDowngradeWarning')}</div>
            )}
            {replace.crossRegistryMigration && (
              <div className="text-fg-secondary">{t('extensions.replaceMigrationWarning')}</div>
            )}
            {replace.addedCapabilities.length > 0 && (
              <div className="text-fg-secondary">
                {t('extensions.replaceCapabilitiesWarning', {
                  capabilities: replace.addedCapabilities.join(', '),
                })}
              </div>
            )}
          </div>
        )}

        {composerQuickActions.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-fg-secondary">
              {t('extensions.proposal.previewQuickActions', { count: composerQuickActions.length })}
            </div>
            <div
              data-testid="space-extension-proposal-quick-actions"
              className="flex flex-wrap gap-1.5 rounded-lg border border-border-default bg-surface-2/60 p-2.5"
            >
              {composerQuickActions.map((entry) => {
                const command = commandById.get(entry.command);
                if (!command) return null;
                return (
                  <span
                    key={entry.command}
                    className="inline-flex h-7 max-w-[200px] items-center gap-1.5 rounded-full border border-border-default bg-surface px-2.5 text-xs text-fg-primary"
                    title={command.description ?? command.title}
                  >
                    <ExtensionActionIcon icon={command.icon} />
                    <span className="truncate">{command.title}</span>
                  </span>
                );
              })}
            </div>
          </div>
        )}

        {composerMenus.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-fg-secondary">
              {t('extensions.proposal.previewMenus', { count: composerMenus.length })}
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {composerMenus.map((menu) => (
                <div
                  key={menu.id}
                  className="rounded-lg border border-border-default bg-surface-2/60 p-2.5 text-xs"
                >
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="font-semibold text-fg-primary">{menu.title}</span>
                    <span className="text-[11px] text-fg-muted">
                      {surfaceSummary(menu.surfaces, t)}
                    </span>
                  </div>
                  <div className="space-y-1">
                    {menu.commands.map((commandId) => {
                      const command = commandById.get(commandId);
                      if (!command) return null;
                      return (
                        <div
                          key={commandId}
                          className="flex items-center gap-1.5 rounded px-1.5 py-0.5 text-fg-secondary"
                        >
                          <ExtensionActionIcon icon={command.icon} />
                          <span className="truncate">{command.title}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {commandPalette.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-fg-secondary">
              {t('extensions.proposal.previewPalette', { count: commandPalette.length })}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {commandPalette.map((entry) => {
                const command = commandById.get(entry.command);
                if (!command) return null;
                return (
                  <span
                    key={entry.command}
                    className="inline-flex items-center gap-1 rounded border border-border-default bg-surface-2 px-2 py-0.5 text-[11px] text-fg-secondary"
                  >
                    <ExtensionActionIcon icon={command.icon} />
                    <span>{command.title}</span>
                  </span>
                );
              })}
            </div>
          </div>
        )}

        <details className="group rounded-lg border border-border-default bg-surface-2/40">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium text-fg-secondary hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent [&::-webkit-details-marker]:hidden">
            <ChevronRight
              className="h-3.5 w-3.5 text-fg-muted transition-transform group-open:rotate-90 motion-reduce:transition-none"
              aria-hidden
            />
            <span>
              {t('extensions.proposal.inspectCommands', { count: manifest.commands.length })}
            </span>
          </summary>
          <div className="space-y-2 border-t border-border-default px-3 py-2.5">
            {manifest.commands.map((command) => (
              <div
                key={command.id}
                className="space-y-1 rounded-md border border-border-default/80 bg-surface p-2 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-medium text-fg-primary">
                    <ExtensionActionIcon icon={command.icon} />
                    <span>{command.title}</span>
                    <code className="font-mono text-[11px] text-fg-muted">{command.id}</code>
                  </span>
                  <span className="text-[11px] text-fg-muted">
                    {surfaceSummary(command.surfaces, t)}
                  </span>
                </div>
                <div className="text-[11px] text-fg-muted">
                  {command.action.type === 'composer.prepareSkill'
                    ? t('extensions.proposal.prepareSkillLabel', {
                        provider: command.action.target.provider,
                        key: command.action.target.key,
                      })
                    : t('extensions.proposal.insertTextLabel')}
                </div>
                <pre className="max-h-24 overflow-auto whitespace-pre-wrap break-words rounded border border-border-default/60 bg-surface-2 px-2 py-1 font-mono text-[11px] text-fg-secondary">
                  {command.action.text}
                </pre>
              </div>
            ))}
          </div>
        </details>

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger"
          >
            {error}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-default bg-surface-2/40 px-5 py-3">
        <button
          type="button"
          data-testid="space-extension-proposal-dismiss-btn"
          disabled={busy}
          onClick={onDismiss}
          className="rounded-lg border border-border-strong bg-surface px-3 py-1.5 text-xs font-medium text-fg-secondary hover:bg-hover-bg hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
        >
          {t('extensions.proposal.dismiss')}
        </button>
        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="space-extension-proposal-install-disabled-btn"
            disabled={busy}
            onClick={() => onApply(false)}
            className="rounded-lg border border-border-strong bg-surface px-3 py-1.5 text-xs font-medium text-fg-primary hover:bg-hover-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
          >
            {busy ? t('extensions.proposal.installing') : t('extensions.proposal.installDisabled')}
          </button>
          <button
            type="button"
            data-testid="space-extension-proposal-install-enable-btn"
            disabled={busy}
            onClick={() => onApply(true)}
            className="btn-accent rounded-lg px-3.5 py-1.5 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 disabled:opacity-50"
          >
            {busy
              ? t('extensions.proposal.installing')
              : replace
                ? t('extensions.proposal.replaceAndEnable')
                : t('extensions.proposal.installAndEnable')}
          </button>
        </div>
      </div>
    </div>
  );
}

export function SpaceExtensionProposalDialog({
  onOpenChange,
}: {
  readonly onOpenChange?: (open: boolean) => void;
} = {}): JSX.Element | null {
  const { t } = useI18n();
  const [proposals, setProposals] = useState<readonly SpaceExtensionProposalT[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasProposal = proposals.length > 0;
  useEffect(() => {
    onOpenChange?.(hasProposal);
  }, [hasProposal, onOpenChange]);

  useEffect(() => {
    const bridge = window.kodaxSpace;
    if (!bridge) return;
    let active = true;
    void invokeExtensionHost('space.extensions.proposal.list', {})
      .then((res) => {
        if (active) setProposals(res.proposals);
      })
      .catch(() => undefined);
    const unsubscribe = bridge.on('space.extensions.proposal.updated', ({ proposals: next }) => {
      setProposals(next);
      setError(null);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const current = proposals[0];

  const handleDismiss = useCallback(async () => {
    if (!current || busy) return;
    setBusy(true);
    setError(null);
    try {
      await invokeExtensionHost('space.extensions.proposal.dismiss', {
        proposalId: current.proposalId,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [busy, current]);

  const handleApply = useCallback(
    async (enable: boolean) => {
      if (!current || busy) return;
      setBusy(true);
      setError(null);
      try {
        const replace = current.inspection.replace;
        await invokeExtensionHost('space.extensions.proposal.apply', {
          proposalId: current.proposalId,
          enable,
          expectedArchiveSha256: current.inspection.archiveSha256,
          ...(replace
            ? {
                replaceConfirmation: {
                  expectedArchiveSha256: current.inspection.archiveSha256,
                  expectedInstallationId: replace.existingInstallationId,
                  expectedVersion: replace.existingVersion,
                  expectedInstalledAt: replace.existingInstalledAt,
                },
              }
            : {}),
        });
        pushToast(
          t(
            enable
              ? 'extensions.proposal.installedEnabledToast'
              : 'extensions.proposal.installedDisabledToast',
            { name: current.manifest.name },
          ),
          'success',
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [busy, current, t],
  );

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
      <SpaceExtensionProposalCard
        proposal={current}
        totalCount={proposals.length}
        busy={busy}
        error={error}
        onApply={(enable) => void handleApply(enable)}
        onDismiss={() => void handleDismiss()}
      />
    </div>
  );
}
