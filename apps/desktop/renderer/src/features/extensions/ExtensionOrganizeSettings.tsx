import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  Layers,
  RotateCcw,
} from 'lucide-react';
import type {
  SpaceExtensionHomePrefsSnapshotT,
  SpaceExtensionSurfaceHomePrefsT,
  SpaceExtensionUiCatalogEntryT,
  Surface,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { HomePrefsSurfaceUpdatePatch } from './extensionHomePrefs.js';
import {
  buildHideGroupPatch,
  buildHideItemPatch,
  buildMoveGroupPatch,
  buildMoveItemPatch,
  buildRestoreHiddenPatch,
  hiddenEntryKey,
  projectOrganizableGroups,
  type OrganizableGroup,
  type OrganizablePlacement,
  type ResolvedHiddenEntry,
} from './extensionHomeOrganize.js';

interface OrganizePlacementBlockProps {
  readonly placement: OrganizablePlacement;
  readonly surface: Surface;
  readonly heading: string;
  readonly visibleGroups: readonly OrganizableGroup[];
  readonly hiddenItems: readonly ResolvedHiddenEntry[];
  readonly surfacePrefs: SpaceExtensionSurfaceHomePrefsT;
  readonly busy: string | null;
  readonly onUpdate: (surface: Surface, patch: HomePrefsSurfaceUpdatePatch) => void;
}

function OrganizePlacementBlock({
  placement,
  surface,
  heading,
  visibleGroups,
  hiddenItems,
  surfacePrefs,
  busy,
  onUpdate,
}: OrganizePlacementBlockProps): JSX.Element | null {
  const { t } = useI18n();
  const [hiddenOpen, setHiddenOpen] = useState(false);

  if (visibleGroups.length === 0 && hiddenItems.length === 0) return null;

  return (
    <div
      data-testid={`organize-placement-${placement}`}
      className="space-y-2 rounded-lg border border-border-default/70 bg-surface-2/40 p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-xs font-semibold text-fg-primary">{heading}</h4>
        <span className="text-[10px] text-fg-muted">
          {t('extensions.organize.visibleGroupCount', { count: visibleGroups.length })}
        </span>
      </div>

      {visibleGroups.length === 0 ? (
        <p className="text-[11px] text-fg-muted">{t('extensions.organize.allHidden')}</p>
      ) : (
        <div className="space-y-2">
          {visibleGroups.map((group, groupIndex) => {
            const groupSlug = `${placement}-${group.extensionId}-${group.localId}`;
            return (
              <div
                key={`${group.installationId}:${group.localId}`}
                data-testid={`organize-group-${groupSlug}`}
                className="rounded-lg border border-border-default bg-surface/80 p-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-medium text-fg-primary">{group.title}</span>
                      <span className="rounded bg-surface-3 px-1.5 py-0.5 text-[10px] text-fg-muted">
                        {group.sourceDisplayLabel}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      data-testid={`organize-group-up-${groupSlug}`}
                      aria-label={t('extensions.organize.moveGroupUp', { title: group.title })}
                      disabled={busy !== null || groupIndex === 0}
                      onClick={() => {
                        const patch = buildMoveGroupPatch(
                          visibleGroups,
                          surfacePrefs,
                          placement,
                          groupIndex,
                          'up',
                        );
                        if (patch) onUpdate(surface, patch);
                      }}
                      className="inline-flex h-6 w-6 items-center justify-center rounded border border-border-default text-fg-secondary hover:bg-hover-bg hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40"
                    >
                      <ArrowUp className="h-3 w-3" aria-hidden />
                    </button>
                    <button
                      type="button"
                      data-testid={`organize-group-down-${groupSlug}`}
                      aria-label={t('extensions.organize.moveGroupDown', { title: group.title })}
                      disabled={busy !== null || groupIndex === visibleGroups.length - 1}
                      onClick={() => {
                        const patch = buildMoveGroupPatch(
                          visibleGroups,
                          surfacePrefs,
                          placement,
                          groupIndex,
                          'down',
                        );
                        if (patch) onUpdate(surface, patch);
                      }}
                      className="inline-flex h-6 w-6 items-center justify-center rounded border border-border-default text-fg-secondary hover:bg-hover-bg hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40"
                    >
                      <ArrowDown className="h-3 w-3" aria-hidden />
                    </button>
                    <button
                      type="button"
                      data-testid={`organize-group-hide-${groupSlug}`}
                      aria-label={t('extensions.organize.hideGroup', { title: group.title })}
                      disabled={busy !== null}
                      onClick={() =>
                        onUpdate(
                          surface,
                          buildHideGroupPatch(
                            surfacePrefs,
                            placement,
                            group.installationId,
                            group.localId,
                          ),
                        )
                      }
                      className="inline-flex h-6 items-center gap-1 rounded border border-border-default px-1.5 text-[10px] text-fg-secondary hover:bg-hover-bg hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40"
                    >
                      <EyeOff className="h-3 w-3" aria-hidden />
                      {t('extensions.organize.hide')}
                    </button>
                  </div>
                </div>

                <ul className="mt-2 space-y-1 border-t border-border-default/60 pt-2">
                  {group.items.map((item, itemIndex) => {
                    const itemSlug = `${groupSlug}-${item.commandId}`;
                    return (
                      <li
                        key={`${item.installationId}:${item.localId}:${item.commandId}`}
                        data-testid={`organize-item-${itemSlug}`}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-surface-2/50 px-2 py-1 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <span className="font-medium text-fg-primary">{item.title}</span>
                          <span className="ml-1.5 text-[10px] text-fg-muted">
                            {item.sourceDisplayLabel}
                          </span>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            data-testid={`organize-item-up-${itemSlug}`}
                            aria-label={t('extensions.organize.moveItemUp', { title: item.title })}
                            disabled={busy !== null || itemIndex === 0}
                            onClick={() => {
                              const patch = buildMoveItemPatch(
                                group,
                                surfacePrefs,
                                placement,
                                itemIndex,
                                'up',
                              );
                              if (patch) onUpdate(surface, patch);
                            }}
                            className="inline-flex h-6 w-6 items-center justify-center rounded border border-border-default text-fg-secondary hover:bg-hover-bg hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40"
                          >
                            <ArrowUp className="h-3 w-3" aria-hidden />
                          </button>
                          <button
                            type="button"
                            data-testid={`organize-item-down-${itemSlug}`}
                            aria-label={t('extensions.organize.moveItemDown', {
                              title: item.title,
                            })}
                            disabled={busy !== null || itemIndex === group.items.length - 1}
                            onClick={() => {
                              const patch = buildMoveItemPatch(
                                group,
                                surfacePrefs,
                                placement,
                                itemIndex,
                                'down',
                              );
                              if (patch) onUpdate(surface, patch);
                            }}
                            className="inline-flex h-6 w-6 items-center justify-center rounded border border-border-default text-fg-secondary hover:bg-hover-bg hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40"
                          >
                            <ArrowDown className="h-3 w-3" aria-hidden />
                          </button>
                          <button
                            type="button"
                            data-testid={`organize-item-hide-${itemSlug}`}
                            aria-label={t('extensions.organize.hideItem', { title: item.title })}
                            disabled={busy !== null}
                            onClick={() =>
                              onUpdate(
                                surface,
                                buildHideItemPatch(
                                  surfacePrefs,
                                  placement,
                                  item.installationId,
                                  item.localId,
                                  item.commandId,
                                ),
                              )
                            }
                            className="inline-flex h-6 items-center gap-1 rounded border border-border-default px-1.5 text-[10px] text-fg-secondary hover:bg-hover-bg hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40"
                          >
                            <EyeOff className="h-3 w-3" aria-hidden />
                            {t('extensions.organize.hide')}
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
      )}

      {hiddenItems.length > 0 && (
        <div className="border-t border-border-default/60 pt-2">
          <button
            type="button"
            aria-expanded={hiddenOpen}
            data-testid={`organize-hidden-toggle-${placement}`}
            onClick={() => setHiddenOpen((prev) => !prev)}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-fg-secondary hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            {hiddenOpen ? (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" aria-hidden />
            )}
            <span>{t('extensions.organize.hiddenToggle', { count: hiddenItems.length })}</span>
          </button>

          {hiddenOpen && (
            <ul className="mt-2 space-y-1">
              {hiddenItems.map((hidden, idx) => {
                const { entry } = hidden;
                const restoreId = `organize-restore-${placement}-${entry.installationId}-${entry.localId}${entry.commandId ? `-${entry.commandId}` : ''}`;
                return (
                  <li
                    key={hiddenEntryKey(entry)}
                    data-testid={`organize-hidden-entry-${placement}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-dashed border-border-default bg-surface/60 px-2.5 py-1.5 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <span className="font-medium text-fg-primary">{hidden.title}</span>
                      {hidden.groupTitle && (
                        <span className="ml-1.5 text-[10px] text-fg-muted">
                          · {hidden.groupTitle}
                        </span>
                      )}
                      <span className="ml-1.5 text-[10px] text-fg-muted">
                        ({hidden.sourceDisplayLabel})
                      </span>
                    </div>
                    <button
                      type="button"
                      data-testid={restoreId}
                      disabled={busy !== null}
                      onClick={() =>
                        onUpdate(surface, buildRestoreHiddenPatch(surfacePrefs, entry))
                      }
                      className="inline-flex h-6 items-center gap-1 rounded border border-border-default px-2 text-[10px] text-fg-primary hover:bg-hover-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40"
                    >
                      <RotateCcw className="h-3 w-3" aria-hidden />
                      {t('extensions.organize.restore')}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Trusted Settings panel for multi-pack organization per surface:
 * reorder groups/items (keyboard-accessible Up/Down), hide per placement, and restore hidden entries.
 */
export function ExtensionOrganizeSettings({
  uiCatalog,
  prefs,
  busy,
  onUpdateSurfacePrefs,
}: {
  readonly uiCatalog: readonly SpaceExtensionUiCatalogEntryT[];
  readonly prefs: SpaceExtensionHomePrefsSnapshotT;
  readonly busy: string | null;
  readonly onUpdateSurfacePrefs: (surface: Surface, patch: HomePrefsSurfaceUpdatePatch) => void;
}): JSX.Element | null {
  const { t } = useI18n();
  const [activeSurface, setActiveSurface] = useState<Surface>('code');

  const codeHome = useMemo(
    () => projectOrganizableGroups(uiCatalog, 'code', prefs.code, 'homeSections'),
    [uiCatalog, prefs.code],
  );
  const codeMenu = useMemo(
    () => projectOrganizableGroups(uiCatalog, 'code', prefs.code, 'applicationMenus'),
    [uiCatalog, prefs.code],
  );
  const partnerHome = useMemo(
    () => projectOrganizableGroups(uiCatalog, 'partner', prefs.partner, 'homeSections'),
    [uiCatalog, prefs.partner],
  );
  const partnerMenu = useMemo(
    () => projectOrganizableGroups(uiCatalog, 'partner', prefs.partner, 'applicationMenus'),
    [uiCatalog, prefs.partner],
  );

  const hasAny =
    codeHome.visibleGroups.length > 0 ||
    codeHome.hiddenItems.length > 0 ||
    codeMenu.visibleGroups.length > 0 ||
    codeMenu.hiddenItems.length > 0 ||
    partnerHome.visibleGroups.length > 0 ||
    partnerHome.hiddenItems.length > 0 ||
    partnerMenu.visibleGroups.length > 0 ||
    partnerMenu.hiddenItems.length > 0;

  if (!hasAny) return null;

  const surfacePrefs = prefs[activeSurface];
  const homeProj = activeSurface === 'code' ? codeHome : partnerHome;
  const menuProj = activeSurface === 'code' ? codeMenu : partnerMenu;
  const surfaceHasAny =
    homeProj.visibleGroups.length > 0 ||
    homeProj.hiddenItems.length > 0 ||
    menuProj.visibleGroups.length > 0 ||
    menuProj.hiddenItems.length > 0;

  return (
    <section
      data-testid="home-organize-panel"
      aria-label={t('extensions.organize.title')}
      className="rounded-xl border border-border-default bg-surface/70 p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2.5">
          <Layers className="mt-0.5 h-4 w-4 shrink-0 text-accent-ink" aria-hidden />
          <div className="min-w-0">
            <h3 className="text-xs font-semibold text-fg-primary">
              {t('extensions.organize.title')}
            </h3>
            <p className="mt-0.5 text-[11px] leading-5 text-fg-muted">
              {t('extensions.organize.hint')}
            </p>
          </div>
        </div>
        <div role="tablist" aria-label={t('extensions.organize.surfaceTabs')} className="flex gap-1">
          {(['code', 'partner'] as const).map((surface) => {
            const selected = activeSurface === surface;
            return (
              <button
                key={surface}
                type="button"
                role="tab"
                aria-selected={selected}
                data-testid={`organize-surface-tab-${surface}`}
                onClick={() => setActiveSurface(surface)}
                className={`h-7 rounded-md border px-2.5 text-[11px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  selected
                    ? 'border-accent-border bg-accent/10 text-accent-ink'
                    : 'border-border-default text-fg-secondary hover:bg-hover-bg'
                }`}
              >
                {t(
                  surface === 'code'
                    ? 'extensions.home.surfaceCode'
                    : 'extensions.home.surfacePartner',
                )}
              </button>
            );
          })}
        </div>
      </div>

      {surfacePrefs.minimalMode && (
        <div
          data-testid="organize-minimal-notice"
          className="mt-3 flex items-center gap-2 rounded-lg border border-warn/30 bg-warn/5 px-3 py-2 text-[11px] text-fg-secondary"
        >
          <Eye className="h-3.5 w-3.5 shrink-0 text-warn" aria-hidden />
          <span>{t('extensions.organize.minimalPreservedHint')}</span>
        </div>
      )}

      <div className="mt-3 space-y-3">
        {!surfaceHasAny ? (
          <p className="text-xs text-fg-muted">{t('extensions.organize.emptySurface')}</p>
        ) : (
          <>
            <OrganizePlacementBlock
              placement="homeSections"
              surface={activeSurface}
              heading={t('extensions.organize.homeCardsHeading')}
              visibleGroups={homeProj.visibleGroups}
              hiddenItems={homeProj.hiddenItems}
              surfacePrefs={surfacePrefs}
              busy={busy}
              onUpdate={onUpdateSurfacePrefs}
            />
            <OrganizePlacementBlock
              placement="applicationMenus"
              surface={activeSurface}
              heading={t('extensions.organize.appMenusHeading')}
              visibleGroups={menuProj.visibleGroups}
              hiddenItems={menuProj.hiddenItems}
              surfacePrefs={surfacePrefs}
              busy={busy}
              onUpdate={onUpdateSurfacePrefs}
            />
          </>
        )}
      </div>
    </section>
  );
}
