import { ConnectorComponentsPanel } from './ConnectorComponentsPanel.js';
import { useMemo, useState } from 'react';
import { AlertTriangle, Loader2, PackageOpen, Plus, RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import type {
  SpaceExtensionArchiveInspectionT,
  SpaceExtensionHomePrefsSnapshotT,
  SpaceExtensionSelectedHomeLayoutT,
  SpaceExtensionT,
  Surface,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { useSkillStatus } from './SkillStatusProvider.js';
import { useAppStore } from '../../store/appStore.js';
import { requestConfirm } from '../../store/confirmStore.js';
import { pushToast } from '../../store/toastStore.js';
import { invokeExtensionHost, useSpaceExtensions } from './SpaceExtensionsProvider.js';
import type { ExtensionCatalogSnapshot } from './extensionCatalog.js';
import {
  EMPTY_HOME_PREFS,
  isHomePrefsConflictError,
  type HomePrefsSurfaceUpdatePatch,
} from './extensionHomePrefs.js';
import { projectHomeLayoutOptions, type ProjectedHomeLayoutOption } from './extensionHome.js';
import {
  ExtensionApplicationMenuPreview,
  ExtensionHomeLayoutControls,
  ExtensionHomeLayoutPreview,
  HomeLayoutSummaryCard,
} from './ExtensionHomeLayoutSettings.js';
import { ExtensionOrganizeSettings } from './ExtensionOrganizeSettings.js';
import {
  projectExtensionMenuPreviews,
  type ExtensionMenuPreviewGroup,
} from './extensionMenus.js';
import {
  buildCreateExtensionPrompt,
  buildEditExtensionPrompt,
  isDeclarativeEditableExtension,
  launchExtensionAuthoringFlow,
} from './extensionAuthoringPrompt.js';

type Translator = ReturnType<typeof useI18n>['t'];

interface ExtensionSettingsContentProps {
  readonly snapshot: ExtensionCatalogSnapshot;
  readonly homePrefs?: SpaceExtensionHomePrefsSnapshotT;
  readonly busy: string | null;
  readonly actionError: string | null;
  readonly conflictNotice?: string | null;
  readonly onInstall: () => void;
  readonly onCreateWithAi?: () => void;
  readonly onEditWithAi?: (extension: SpaceExtensionT) => void;
  readonly onRefresh: () => void;
  readonly onSetEnabled: (extension: SpaceExtensionT) => void;
  readonly onUninstall: (extension: SpaceExtensionT) => void;
  readonly onApplyHomeLayout?: (
    surface: Surface,
    ref: SpaceExtensionSelectedHomeLayoutT,
    title: string,
  ) => void;
  readonly onResetHomeDefault?: (surface: Surface) => void;
  readonly onSetMinimalMode?: (surface: Surface, minimalMode: boolean) => void;
  readonly onUpdateSurfacePrefs?: (surface: Surface, patch: HomePrefsSurfaceUpdatePatch) => void;
}

type SkillDeclaration = NonNullable<SpaceExtensionT['skillBindings']>[number];

function skillLabel({ target, commandIds }: SkillDeclaration): string {
  return `${target.provider} / ${target.key} (${commandIds.join(', ')})`;
}

function sameTarget(a: SkillDeclaration, b: SkillDeclaration): boolean {
  return a.target.provider === b.target.provider && a.target.key === b.target.key;
}

function skillReview(inspection: SpaceExtensionArchiveInspectionT, t: Translator): string[] {
  const previous = inspection.replace?.existingSkillBindings ?? [];
  const next = inspection.skillBindings ?? [];
  if (!previous.length && !next.length) return [];
  const lines = [t('extensions.skillNotice')];
  const removed = previous.filter((old) => !next.some((item) => sameTarget(item, old)));
  for (const binding of next) {
    const target = skillLabel(binding);
    const retained = previous.find((item) => sameTarget(item, binding));
    const sameCommands = (item: SkillDeclaration) =>
      item.commandIds.length === binding.commandIds.length &&
      item.commandIds.every((id) => binding.commandIds.includes(id));
    if (retained) {
      lines.push(
        sameCommands(retained) ? target : t('extensions.skillCommandsChanged', { target }),
      );
      continue;
    }
    const index = removed.findIndex(sameCommands);
    const before = index < 0 ? undefined : removed.splice(index, 1)[0];
    lines.push(
      before
        ? t('extensions.skillChanged', { before: skillLabel(before), target })
        : t('extensions.skillAdded', { target }),
    );
  }
  for (const item of removed)
    lines.push(t('extensions.skillRemoved', { target: skillLabel(item) }));
  return lines;
}

function buildReplaceConfirmOptions(inspection: SpaceExtensionArchiveInspectionT, t: Translator) {
  const replace = inspection.replace!;
  const details = [
    t('extensions.replaceDetail', {
      id: inspection.id,
      currentVersion: replace.existingVersion,
      currentSource: replace.existingSource,
      nextVersion: inspection.version,
    }),
  ];
  if (replace.isDowngrade) details.push(t('extensions.replaceDowngradeWarning'));
  if (replace.crossRegistryMigration) details.push(t('extensions.replaceMigrationWarning'));
  if (replace.addedCapabilities.length > 0) {
    details.push(
      t('extensions.replaceCapabilitiesWarning', {
        capabilities: replace.addedCapabilities.join(', '),
      }),
    );
  }
  return {
    title: t('extensions.replaceTitle', { name: inspection.name }),
    message: [...details, ...skillReview(inspection, t)].join('\n'),
    confirmLabel: t('extensions.replaceConfirm'),
    danger: replace.isDowngrade || replace.crossRegistryMigration,
  };
}

export function ExtensionSettingsPanel({
  active = true,
  onCloseSettings,
}: {
  readonly active?: boolean;
  readonly onCloseSettings?: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const { catalog, snapshot, homePrefs, homePrefsSnapshot } = useSpaceExtensions();
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [conflictNotice, setConflictNotice] = useState<string | null>(null);

  async function run(id: string, action: () => Promise<unknown>): Promise<void> {
    if (busy) return;
    setBusy(id);
    setActionError(null);
    setConflictNotice(null);
    try {
      await action();
    } catch (error) {
      if (isHomePrefsConflictError(error)) {
        setConflictNotice(t('extensions.home.conflictNotice'));
      } else {
        setActionError(error instanceof Error ? error.message : String(error));
      }
    } finally {
      setBusy(null);
    }
  }

  async function installWithConfirmation(): Promise<void> {
    const result = await invokeExtensionHost('space.extensions.inspect', {});
    if ('cancelled' in result) return;
    const { inspection } = result;
    const { replace, filePath } = inspection;
    if (!replace) {
      if (
        inspection.skillBindings &&
        !(await requestConfirm({
          title: t('extensions.installTitle', { name: inspection.name }),
          message: skillReview(inspection, t).join('\n'),
          confirmLabel: t('extensions.install'),
        }))
      )
        return;
      await catalog.install({ filePath, expectedArchiveSha256: inspection.archiveSha256 });
      return;
    }
    if (!(await requestConfirm(buildReplaceConfirmOptions(inspection, t)))) return;
    await catalog.install({
      filePath,
      replaceConfirmation: {
        expectedArchiveSha256: inspection.archiveSha256,
        expectedInstallationId: replace.existingInstallationId,
        expectedVersion: replace.existingVersion,
        expectedInstalledAt: replace.existingInstalledAt,
      },
    });
  }

  async function uninstall(extension: SpaceExtensionT): Promise<void> {
    if (busy) return;
    const confirmed = await requestConfirm({
      title: t('extensions.uninstallTitle', { name: extension.name }),
      message: t('extensions.uninstallDetail'),
      confirmLabel: t('extensions.uninstall'),
      danger: true,
    });
    if (confirmed) {
      await run(extension.installationId, () =>
        catalog.uninstall(extension.id, extension.installationId),
      );
    }
  }

  return (
    <>
      <ExtensionSettingsContent
        snapshot={snapshot}
        homePrefs={homePrefsSnapshot.prefs}
        busy={busy}
        actionError={actionError ?? homePrefsSnapshot.error}
        conflictNotice={conflictNotice}
        onInstall={() => void run('install', installWithConfirmation)}
        onCreateWithAi={() =>
          launchExtensionAuthoringFlow(buildCreateExtensionPrompt(t), { onCloseSettings })
        }
        onEditWithAi={(extension) =>
          launchExtensionAuthoringFlow(buildEditExtensionPrompt(extension, t), { onCloseSettings })
        }
        onRefresh={() =>
          void run('refresh', async () => {
            await catalog.refresh();
            await homePrefs.refresh();
          })
        }
        onSetEnabled={(extension) =>
          void run(extension.installationId, () =>
            catalog.setEnabled(extension.id, !extension.enabled, extension.installationId),
          )
        }
        onUninstall={(extension) => void uninstall(extension)}
        onApplyHomeLayout={(surface, ref, title) =>
          void run(`layout:${surface}:${ref.installationId}:${ref.layoutId}`, async () => {
            await homePrefs.applyLayout(surface, ref);
            pushToast(
              t('extensions.home.layoutApplied', {
                title,
                surface: t(
                  surface === 'code'
                    ? 'extensions.home.surfaceCode'
                    : 'extensions.home.surfacePartner',
                ),
              }),
              'info',
              2500,
            );
          })
        }
        onResetHomeDefault={(surface) =>
          void run(`reset-home:${surface}`, async () => {
            await homePrefs.resetDefault(surface);
            pushToast(
              t('extensions.home.resetDefaultDone', {
                surface: t(
                  surface === 'code'
                    ? 'extensions.home.surfaceCode'
                    : 'extensions.home.surfacePartner',
                ),
              }),
              'info',
              2500,
            );
          })
        }
        onSetMinimalMode={(surface, minimalMode) =>
          void run(`minimal:${surface}:${minimalMode ? 1 : 0}`, async () => {
            await homePrefs.setMinimalMode(surface, minimalMode);
            pushToast(
              t(
                minimalMode
                  ? 'extensions.home.minimalEnabledDone'
                  : 'extensions.home.minimalDisabledDone',
                {
                  surface: t(
                    surface === 'code'
                      ? 'extensions.home.surfaceCode'
                      : 'extensions.home.surfacePartner',
                  ),
                },
              ),
              'info',
              2500,
            );
          })
        }
        onUpdateSurfacePrefs={(surface, patch) =>
          void run(`organize:${surface}`, async () => {
            await homePrefs.updateSurface(surface, patch);
          })
        }
      />
      <ConnectorComponentsPanel active={active} />
    </>
  );
}

function statusBadgeLabel(extension: SpaceExtensionT, t: Translator): { text: string; tone: string } {
  if (extension.status === 'incompatible') {
    return { text: t('extensions.statusIncompatible'), tone: 'border-warn/40 bg-warn/10 text-warn' };
  }
  if (extension.status === 'invalid') {
    return { text: t('extensions.statusInvalid'), tone: 'border-danger/40 bg-danger/10 text-danger' };
  }
  if (extension.status === 'active' || extension.enabled) {
    return { text: t('extensions.enabled'), tone: 'border-ok/30 bg-ok/10 text-ok' };
  }
  return { text: t('extensions.disabled'), tone: 'border-border-default text-fg-muted' };
}

function ExtensionSettingsHeader({
  loading,
  busy,
  onRefresh,
  onInstall,
  onCreateWithAi,
}: {
  readonly loading: boolean;
  readonly busy: string | null;
  readonly onRefresh: () => void;
  readonly onInstall: () => void;
  readonly onCreateWithAi?: () => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <p className="max-w-lg text-xs leading-5 text-fg-muted">{t('extensions.description')}</p>
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={onRefresh}
          disabled={busy !== null || loading}
          className="flex h-8 w-8 items-center justify-center rounded-md border border-border-default hover:bg-hover-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
          title={t('common.refresh')}
          aria-label={t('common.refresh')}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden />
        </button>
        <button
          type="button"
          data-testid="extension-install"
          onClick={onInstall}
          disabled={busy !== null}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-default bg-surface-3 px-3 text-xs font-medium hover:bg-hover-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
        >
          {busy === 'install' ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
          ) : (
            <Plus className="h-3.5 w-3.5" aria-hidden />
          )}
          {t('extensions.install')}
        </button>
        {onCreateWithAi && (
          <button
            type="button"
            data-testid="extension-create-with-ai"
            onClick={onCreateWithAi}
            disabled={busy !== null}
            className="btn-accent inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden />
            {t('extensions.createWithAi')}
          </button>
        )}
      </div>
    </div>
  );
}

function ExtensionListItem({
  extension,
  layoutOptions,
  menuPreviewGroups,
  homePrefs,
  busy,
  onEditWithAi,
  onSetEnabled,
  onUninstall,
  onPreviewLayout,
  onApplyLayout,
}: {
  readonly extension: SpaceExtensionT;
  readonly layoutOptions: readonly ProjectedHomeLayoutOption[];
  readonly menuPreviewGroups: readonly ExtensionMenuPreviewGroup[];
  readonly homePrefs: SpaceExtensionHomePrefsSnapshotT;
  readonly busy: string | null;
  readonly onEditWithAi?: (extension: SpaceExtensionT) => void;
  readonly onSetEnabled: (extension: SpaceExtensionT) => void;
  readonly onUninstall: (extension: SpaceExtensionT) => void;
  readonly onPreviewLayout?: (option: ProjectedHomeLayoutOption) => void;
  readonly onApplyLayout?: (
    surface: Surface,
    ref: SpaceExtensionSelectedHomeLayoutT,
    title: string,
  ) => void;
}): JSX.Element {
  const { t } = useI18n();
  const badge = statusBadgeLabel(extension, t);
  const skills = useSkillStatus();
  const project = useAppStore((state) =>
    state.currentSessionId ? state.currentProjectPath : null,
  );
  const { installationId } = extension;
  const toggleBlocked =
    extension.status === 'incompatible' || (extension.status === 'invalid' && !extension.enabled);
  return (
    <article
      data-installation-id={extension.installationId}
      className="rounded-xl border border-border-default bg-surface/70 p-4"
      data-testid="extension-item"
    >
      <div className="flex items-start gap-3">
        <PackageOpen className="mt-0.5 h-5 w-5 shrink-0 text-accent-ink" aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-medium">{extension.name}</h3>
            <span className="text-[11px] text-fg-muted">v{extension.version}</span>
            {extension.commandCount > 0 && (
              <span className="rounded bg-surface-3 px-1.5 py-0.5 text-[10px] text-fg-muted">
                {t('extensions.commandCount', { count: extension.commandCount })}
              </span>
            )}
            {(extension.homeLayoutCount ?? 0) > 0 && (
              <span className="rounded bg-surface-3 px-1.5 py-0.5 text-[10px] text-fg-muted">
                {t('extensions.home.layoutCount', { count: extension.homeLayoutCount ?? 0 })}
              </span>
            )}
            {(extension.applicationMenuCount ?? 0) > 0 && (
              <span className="rounded bg-surface-3 px-1.5 py-0.5 text-[10px] text-fg-muted">
                {t('extensions.menu.groupCount', { count: extension.applicationMenuCount ?? 0 })}
              </span>
            )}
          </div>
          <p className="mt-1 text-xs leading-5 text-fg-muted">{extension.description}</p>
          <p className="mt-2 break-all font-mono text-[10px] text-fg-muted">{extension.id}</p>
          {extension.skillBindings && (
            <div className="mt-2 break-all text-xs text-fg-secondary">
              <p>{t('extensions.skillNotice')}</p>
              {extension.skillBindings.map((binding) => (
                <div key={binding.commandIds[0]}>
                  <p className="font-mono">{skillLabel(binding)}</p>
                  {extension.status === 'active' &&
                    installationId &&
                    binding.commandIds.map((commandId) => (
                      <p key={commandId}>
                        {commandId} · {skills.detail({ installationId, commandId })}
                      </p>
                    ))}
                </div>
              ))}
              {extension.status === 'active' && (
                <div className="mt-1">
                  {project && <p>{t('extensions.skillScope', { project })}</p>}
                  <button
                    type="button"
                    className="text-accent-ink hover:underline"
                    onClick={skills.refresh}
                  >
                    {t('extensions.skillRefresh')}
                  </button>
                </div>
              )}
            </div>
          )}
          {extension.statusReason && (
            <p className="mt-2 flex items-start gap-1.5 rounded-md border border-danger/25 bg-danger/5 px-2.5 py-1.5 text-[11px] text-danger">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>{extension.statusReason}</span>
            </p>
          )}
        </div>
        <span className={`rounded border px-1.5 py-0.5 text-[10px] ${badge.tone}`}>{badge.text}</span>
      </div>
      {onPreviewLayout && onApplyLayout && layoutOptions.length > 0 && (
        <ExtensionHomeLayoutControls
          options={layoutOptions}
          prefs={homePrefs}
          busy={busy}
          onPreview={onPreviewLayout}
          onApply={onApplyLayout}
        />
      )}
      {menuPreviewGroups.length > 0 && (
        <ExtensionApplicationMenuPreview groups={menuPreviewGroups} />
      )}
      <div className="mt-3 flex justify-end gap-2">
        {onEditWithAi && isDeclarativeEditableExtension(extension) && (
          <button
            type="button"
            data-testid="extension-edit-with-ai"
            onClick={() => onEditWithAi(extension)}
            disabled={busy !== null}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border-default px-2.5 text-xs text-fg-primary hover:bg-hover-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
          >
            <Sparkles className="h-3 w-3 text-accent-ink" aria-hidden />
            {t('extensions.editWithAi')}
          </button>
        )}
        <button
          type="button"
          role="switch"
          aria-checked={extension.enabled}
          data-testid="extension-toggle"
          onClick={() => onSetEnabled(extension)}
          disabled={busy !== null || toggleBlocked}
          className="h-7 rounded-md border border-border-default px-2.5 text-xs hover:bg-hover-bg disabled:opacity-50"
        >
          {extension.enabled ? t('extensions.disable') : t('extensions.enable')}
        </button>
        <button
          type="button"
          data-testid="extension-uninstall"
          onClick={() => onUninstall(extension)}
          disabled={busy !== null}
          className="inline-flex h-7 items-center gap-1 rounded-md border border-border-default px-2.5 text-xs text-danger hover:bg-danger/10 disabled:opacity-50"
        >
          <Trash2 className="h-3 w-3" aria-hidden />
          {t('extensions.uninstall')}
        </button>
      </div>
    </article>
  );
}

export function ExtensionSettingsContent({
  snapshot,
  homePrefs = EMPTY_HOME_PREFS,
  busy,
  actionError,
  conflictNotice,
  onInstall,
  onCreateWithAi,
  onEditWithAi,
  onRefresh,
  onSetEnabled,
  onUninstall,
  onApplyHomeLayout,
  onResetHomeDefault,
  onSetMinimalMode,
  onUpdateSurfacePrefs,
}: ExtensionSettingsContentProps): JSX.Element {
  const { t } = useI18n();
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const error = actionError ?? snapshot.error;
  const hasDeclarative = snapshot.extensions.some(isDeclarativeEditableExtension);
  const allLayoutOptions = useMemo(
    () => projectHomeLayoutOptions(snapshot.uiCatalog),
    [snapshot.uiCatalog],
  );
  const layoutsByInstallation = useMemo(() => {
    const map = new Map<string, ProjectedHomeLayoutOption[]>();
    for (const option of allLayoutOptions) {
      const list = map.get(option.installationId) ?? [];
      list.push(option);
      map.set(option.installationId, list);
    }
    return map;
  }, [allLayoutOptions]);
  const menuPreviewsByInstallation = useMemo(
    () => projectExtensionMenuPreviews(snapshot.uiCatalog),
    [snapshot.uiCatalog],
  );
  const previewOption = useMemo(
    () =>
      previewKey
        ? (allLayoutOptions.find(
            (opt) => `${opt.installationId}:${opt.layout.id}` === previewKey,
          ) ?? null)
        : null,
    [allLayoutOptions, previewKey],
  );

  return (
    <div className="space-y-5 p-5" data-testid="extension-settings">
      <ExtensionSettingsHeader
        loading={snapshot.loading}
        busy={busy}
        onRefresh={onRefresh}
        onInstall={onInstall}
        onCreateWithAi={onCreateWithAi}
      />
      {conflictNotice && (
        <div
          role="alert"
          data-testid="home-prefs-conflict-notice"
          className="rounded-lg border border-warn/40 bg-warn/10 p-3 text-xs text-warn"
        >
          {conflictNotice}
        </div>
      )}
      {error && (
        <div role="alert" className="rounded-lg border border-danger/30 bg-danger/5 p-3 text-xs text-danger">
          {error}
        </div>
      )}
      {onResetHomeDefault && (
        <HomeLayoutSummaryCard
          uiCatalog={snapshot.uiCatalog}
          prefs={homePrefs}
          busy={busy}
          onResetDefault={onResetHomeDefault}
          onSetMinimalMode={onSetMinimalMode}
        />
      )}
      {onUpdateSurfacePrefs && (
        <ExtensionOrganizeSettings
          uiCatalog={snapshot.uiCatalog}
          prefs={homePrefs}
          busy={busy}
          onUpdateSurfacePrefs={onUpdateSurfacePrefs}
        />
      )}
      {previewOption && onApplyHomeLayout && (
        <ExtensionHomeLayoutPreview
          option={previewOption}
          prefs={homePrefs}
          busy={busy}
          onClose={() => setPreviewKey(null)}
          onApply={onApplyHomeLayout}
        />
      )}
      {onCreateWithAi && !snapshot.loading && !hasDeclarative && (
        <div
          data-testid="extensions-ai-banner"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-accent/40 bg-accent/10 px-4 py-3.5"
        >
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-accent-ink">
              {t('extensions.aiBannerTitle')}
            </div>
            <p className="mt-0.5 text-xs leading-5 text-fg-secondary">
              {t('extensions.aiBannerDetail')}
            </p>
          </div>
          <button
            type="button"
            onClick={onCreateWithAi}
            disabled={busy !== null}
            className="btn-accent inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-3 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden />
            {t('extensions.aiBannerCta')}
          </button>
        </div>
      )}
      {snapshot.loading && snapshot.extensions.length === 0 ? (
        <p role="status" className="flex items-center gap-2 py-6 text-xs text-fg-muted">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          {t('common.loading')}
        </p>
      ) : snapshot.extensions.length === 0 ? (
        <div
          data-testid="extensions-empty"
          className="rounded-xl border border-dashed border-border-default px-6 py-12 text-center"
        >
          <PackageOpen className="mx-auto mb-3 h-8 w-8 text-fg-muted" strokeWidth={1.5} aria-hidden />
          <h3 className="text-sm font-medium">{t('extensions.emptyTitle')}</h3>
          <p className="mt-2 text-xs leading-5 text-fg-muted">{t('extensions.emptyDetail')}</p>
        </div>
      ) : (
        <div className="space-y-3">
          {snapshot.extensions.map((extension) => (
            <ExtensionListItem
              key={extension.installationId}
              extension={extension}
              layoutOptions={layoutsByInstallation.get(extension.installationId) ?? []}
              menuPreviewGroups={menuPreviewsByInstallation.get(extension.installationId) ?? []}
              homePrefs={homePrefs}
              busy={busy}
              onEditWithAi={onEditWithAi}
              onSetEnabled={onSetEnabled}
              onUninstall={onUninstall}
              onPreviewLayout={(option) =>
                setPreviewKey(`${option.installationId}:${option.layout.id}`)
              }
              onApplyLayout={onApplyHomeLayout}
            />
          ))}
        </div>
      )}
    </div>
  );
}
