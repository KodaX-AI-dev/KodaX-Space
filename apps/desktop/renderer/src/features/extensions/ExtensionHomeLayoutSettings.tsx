import { Check, Eye, EyeOff, LayoutTemplate, Menu, RotateCcw, Sparkles, X } from 'lucide-react';
import type {
  SpaceExtensionHomePrefsSnapshotT,
  SpaceExtensionSelectedHomeLayoutT,
  SpaceExtensionUiCatalogEntryT,
  Surface,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import {
  projectHomeLayoutOptions,
  resolveHomeComposition,
  type ProjectedHomeLayoutOption,
} from './extensionHome.js';
import type { ExtensionMenuPreviewGroup } from './extensionMenus.js';

function isSelectedOnSurface(
  prefs: SpaceExtensionHomePrefsSnapshotT,
  surface: Surface,
  option: ProjectedHomeLayoutOption,
): boolean {
  const selected = prefs[surface].selectedHomeLayout;
  return (
    selected !== null &&
    selected.installationId === option.installationId &&
    selected.extensionId === option.extensionId &&
    selected.layoutId === option.layout.id &&
    selected.manifestSha256 === option.manifestSha256
  );
}

function toSelectionRef(option: ProjectedHomeLayoutOption): SpaceExtensionSelectedHomeLayoutT {
  return {
    installationId: option.installationId,
    extensionId: option.extensionId,
    layoutId: option.layout.id,
    manifestSha256: option.manifestSha256,
  };
}

/**
 * Per-surface summary bar showing active home layout & minimal mode state for Coder and Partner,
 * clearly separating "Reset to default home" from "Restore minimal / Show extension entries".
 */
export function HomeLayoutSummaryCard({
  uiCatalog,
  prefs,
  busy,
  onResetDefault,
  onSetMinimalMode,
}: {
  readonly uiCatalog: readonly SpaceExtensionUiCatalogEntryT[];
  readonly prefs: SpaceExtensionHomePrefsSnapshotT;
  readonly busy: string | null;
  readonly onResetDefault: (surface: Surface) => void;
  readonly onSetMinimalMode?: (surface: Surface, minimalMode: boolean) => void;
}): JSX.Element | null {
  const { t } = useI18n();
  const options = projectHomeLayoutOptions(uiCatalog);
  const hasAnyCatalogEntries = uiCatalog.some(
    (entry) =>
      entry.commands.length > 0 ||
      (entry.contributes.homeLayouts?.length ?? 0) > 0 ||
      (entry.contributes.homeSections?.length ?? 0) > 0 ||
      (entry.contributes.applicationMenus?.length ?? 0) > 0,
  );
  const hasAnyPrefsState =
    prefs.code.selectedHomeLayout !== null ||
    prefs.partner.selectedHomeLayout !== null ||
    prefs.code.minimalMode ||
    prefs.partner.minimalMode ||
    prefs.code.hiddenEntries.length > 0 ||
    prefs.partner.hiddenEntries.length > 0;
  if (options.length === 0 && !hasAnyCatalogEntries && !hasAnyPrefsState) return null;

  const surfaces: readonly Surface[] = ['code', 'partner'];

  return (
    <section
      data-testid="home-layout-summary"
      aria-label={t('extensions.home.settingsTitle')}
      className="rounded-xl border border-border-default bg-surface/70 p-4"
    >
      <div className="flex items-start gap-2.5">
        <LayoutTemplate className="mt-0.5 h-4 w-4 shrink-0 text-accent-ink" aria-hidden />
        <div className="min-w-0 flex-1">
          <h3 className="text-xs font-semibold text-fg-primary">
            {t('extensions.home.settingsTitle')}
          </h3>
          <p className="mt-0.5 text-[11px] leading-5 text-fg-muted">
            {t('extensions.home.settingsHint')}
          </p>
          <p className="mt-1 text-[11px] leading-5 text-fg-muted">
            {t('extensions.home.resetVsMinimalHint')}
          </p>
        </div>
      </div>

      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {surfaces.map((surface) => {
          const surfacePrefs = prefs[surface];
          const pref = surfacePrefs.selectedHomeLayout;
          const isMinimal = surfacePrefs.minimalMode;
          const resolved = resolveHomeComposition({
            surface,
            uiCatalog,
            surfacePrefs,
          });
          const surfaceLabel = t(
            surface === 'code' ? 'extensions.home.surfaceCode' : 'extensions.home.surfacePartner',
          );
          const activeLabel = isMinimal
            ? t('extensions.home.minimalActiveLabel')
            : resolved.activeLayout
              ? `${resolved.activeLayout.layoutTitle} · ${resolved.activeLayout.extensionName}`
              : t('extensions.home.defaultHomeName');

          return (
            <div
              key={surface}
              data-testid={`home-layout-status-${surface}`}
              className="flex flex-col justify-between gap-2 rounded-lg border border-border-default/70 bg-surface-2/60 px-3 py-2.5"
            >
              <div className="min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-fg-secondary">{surfaceLabel}</span>
                  {isMinimal && (
                    <span
                      data-testid={`home-minimal-badge-${surface}`}
                      className="rounded border border-warn/40 bg-warn/10 px-1.5 py-0.5 text-[10px] text-warn"
                    >
                      {t('extensions.home.minimalBadge')}
                    </span>
                  )}
                </div>
                <div className="mt-0.5 truncate text-xs text-fg-primary">{activeLabel}</div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  data-testid={`home-layout-reset-${surface}`}
                  disabled={busy !== null || pref === null}
                  onClick={() => onResetDefault(surface)}
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-border-default px-2 text-[11px] text-fg-secondary hover:bg-hover-bg hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-45"
                >
                  <RotateCcw className="h-3 w-3" aria-hidden />
                  {t('extensions.home.resetDefault')}
                </button>
                {onSetMinimalMode &&
                  (isMinimal ? (
                    <button
                      type="button"
                      data-testid={`home-minimal-disable-${surface}`}
                      disabled={busy !== null}
                      onClick={() => onSetMinimalMode(surface, false)}
                      className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-accent-border/60 bg-accent/10 px-2 text-[11px] font-medium text-accent-ink hover:bg-accent/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-45"
                    >
                      <Eye className="h-3 w-3" aria-hidden />
                      {t('extensions.home.showExtensionEntries')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-testid={`home-minimal-enable-${surface}`}
                      disabled={busy !== null}
                      onClick={() => onSetMinimalMode(surface, true)}
                      className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-border-default px-2 text-[11px] text-fg-secondary hover:bg-hover-bg hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-45"
                    >
                      <EyeOff className="h-3 w-3" aria-hidden />
                      {t('extensions.home.restoreMinimal')}
                    </button>
                  ))}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/**
 * Per-extension declared homeLayouts controls inside ExtensionListItem:
 * Preview (placeholder-only), Apply to Coder, Apply to Partner.
 */
export function ExtensionHomeLayoutControls({
  options,
  prefs,
  busy,
  onPreview,
  onApply,
}: {
  readonly options: readonly ProjectedHomeLayoutOption[];
  readonly prefs: SpaceExtensionHomePrefsSnapshotT;
  readonly busy: string | null;
  readonly onPreview: (option: ProjectedHomeLayoutOption) => void;
  readonly onApply: (surface: Surface, ref: SpaceExtensionSelectedHomeLayoutT, title: string) => void;
}): JSX.Element | null {
  const { t } = useI18n();
  if (options.length === 0) return null;

  return (
    <div
      data-testid="extension-home-layouts-list"
      className="mt-3 space-y-2 border-t border-border-default/60 pt-3"
    >
      {options.map((option) => {
        const supportsCode = option.surfaces.includes('code');
        const supportsPartner = option.surfaces.includes('partner');
        const activeCode = isSelectedOnSurface(prefs, 'code', option);
        const activePartner = isSelectedOnSurface(prefs, 'partner', option);
        const modeLabel = t(
          option.layout.layout === 'compact'
            ? 'extensions.home.modeCompact'
            : 'extensions.home.modeCentered',
        );
        const idSuffix = `${option.extensionId}-${option.layout.id}`;

        return (
          <div
            key={`${option.installationId}:${option.layout.id}`}
            data-testid={`home-layout-option-${idSuffix}`}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-default/70 bg-surface-2/40 px-3 py-2"
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-medium text-fg-primary">{option.layout.title}</span>
                <span className="rounded bg-surface-3 px-1.5 py-0.5 text-[10px] text-fg-muted">
                  {modeLabel}
                </span>
                {option.brandImageDataUrl && (
                  <span
                    data-testid="home-layout-brand-badge"
                    className="rounded border border-accent-border/30 bg-accent-ink/5 px-1.5 py-0.5 text-[10px] text-accent-ink"
                  >
                    {t('extensions.home.brandImageBadge')}
                  </span>
                )}
                {supportsCode && (
                  <span className="rounded border border-border-default px-1.5 py-0.5 text-[10px] text-fg-muted">
                    {t('extensions.home.surfaceCode')}
                  </span>
                )}
                {supportsPartner && (
                  <span className="rounded border border-border-default px-1.5 py-0.5 text-[10px] text-fg-muted">
                    {t('extensions.home.surfacePartner')}
                  </span>
                )}
              </div>
              {option.layout.hero?.description && (
                <p className="mt-0.5 truncate text-[11px] text-fg-muted">
                  {option.layout.hero.description}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                data-testid={`home-layout-preview-${idSuffix}`}
                onClick={() => onPreview(option)}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-border-default px-2 text-[11px] text-fg-secondary hover:bg-hover-bg hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <Eye className="h-3 w-3" aria-hidden />
                {t('extensions.home.preview')}
              </button>

              {supportsCode && (
                <button
                  type="button"
                  data-testid={`home-layout-apply-code-${idSuffix}`}
                  disabled={busy !== null || activeCode || prefs.code.minimalMode}
                  title={
                    prefs.code.minimalMode ? t('extensions.home.exitMinimalToApplyHint') : undefined
                  }
                  onClick={() => onApply('code', toSelectionRef(option), option.layout.title)}
                  className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60 ${
                    activeCode
                      ? 'border-ok/40 bg-ok/10 text-ok'
                      : 'border-border-default text-fg-primary hover:bg-hover-bg'
                  }`}
                >
                  {activeCode && <Check className="h-3 w-3" aria-hidden />}
                  {t(activeCode ? 'extensions.home.appliedToCode' : 'extensions.home.applyToCode')}
                </button>
              )}

              {supportsPartner && (
                <button
                  type="button"
                  data-testid={`home-layout-apply-partner-${idSuffix}`}
                  disabled={busy !== null || activePartner || prefs.partner.minimalMode}
                  title={
                    prefs.partner.minimalMode
                      ? t('extensions.home.exitMinimalToApplyHint')
                      : undefined
                  }
                  onClick={() => onApply('partner', toSelectionRef(option), option.layout.title)}
                  className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60 ${
                    activePartner
                      ? 'border-ok/40 bg-ok/10 text-ok'
                      : 'border-border-default text-fg-primary hover:bg-hover-bg'
                  }`}
                >
                  {activePartner && <Check className="h-3 w-3" aria-hidden />}
                  {t(
                    activePartner
                      ? 'extensions.home.appliedToPartner'
                      : 'extensions.home.applyToPartner',
                  )}
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Static placeholder-only preview panel for a homeLayout.
 * Pure presentation component: NEVER reads real drafts, history, sessions, or business data,
 * NEVER switches the live home, NEVER creates sessions, and NEVER calls models.
 */
export function ExtensionHomeLayoutPreview({
  option,
  prefs,
  busy,
  onClose,
  onApply,
}: {
  readonly option: ProjectedHomeLayoutOption;
  readonly prefs: SpaceExtensionHomePrefsSnapshotT;
  readonly busy: string | null;
  readonly onClose: () => void;
  readonly onApply: (surface: Surface, ref: SpaceExtensionSelectedHomeLayoutT, title: string) => void;
}): JSX.Element {
  const { t } = useI18n();
  const isCompact = option.layout.layout === 'compact';
  const supportsCode = option.surfaces.includes('code');
  const supportsPartner = option.surfaces.includes('partner');
  const activeCode = isSelectedOnSurface(prefs, 'code', option);
  const activePartner = isSelectedOnSurface(prefs, 'partner', option);
  const modeLabel = t(isCompact ? 'extensions.home.modeCompact' : 'extensions.home.modeCentered');
  const featuredPlaceholderCount = Math.max(1, Math.min(3, option.featuredCardCount || 2));

  return (
    <section
      role="region"
      aria-label={`${t('extensions.home.preview')}: ${option.layout.title}`}
      data-testid="home-layout-preview-panel"
      data-layout-mode={option.layout.layout}
      className="rounded-xl border border-accent-border/40 bg-surface-2/80 p-4 shadow-sm"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-fg-primary">{option.layout.title}</h3>
            <span className="rounded bg-surface-3 px-1.5 py-0.5 text-[10px] text-fg-muted">
              {modeLabel}
            </span>
            <span className="text-[11px] text-fg-muted">{option.extensionName}</span>
          </div>
          <p className="mt-1 text-[11px] leading-5 text-fg-muted">
            {t('extensions.home.previewNotice')}
          </p>
        </div>
        <button
          type="button"
          data-testid="home-layout-preview-close"
          onClick={onClose}
          aria-label={t('extensions.home.closePreview')}
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border-default text-fg-muted hover:bg-hover-bg hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <X className="h-3.5 w-3.5" aria-hidden />
        </button>
      </div>

      {/* Static wireframe rendered exclusively from manifest metadata and placeholder strings */}
      <div
        data-testid="home-layout-preview-canvas"
        className={`mt-3 rounded-lg border border-border-default bg-surface ${isCompact ? 'space-y-2.5 p-3' : 'space-y-4 p-5'}`}
      >
        {option.layout.sections.map((kind) => {
          if (kind === 'hero' && option.layout.hero) {
            return (
              <div
                key="hero"
                data-testid="preview-section-hero"
                className={isCompact ? 'flex items-center gap-2.5 text-left' : 'text-center'}
              >
                {option.brandImageDataUrl ? (
                  <img
                    src={option.brandImageDataUrl}
                    alt=""
                    aria-hidden="true"
                    data-testid="preview-hero-brand-image"
                    className={
                      isCompact
                        ? 'h-7 max-h-7 w-auto max-w-[112px] shrink-0 rounded-md object-contain'
                        : 'mx-auto mb-2 max-h-11 w-auto max-w-[160px] shrink-0 rounded-lg object-contain'
                    }
                  />
                ) : (
                  <span
                    className={
                      isCompact
                        ? 'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-accent-border/20 bg-accent-ink/5 text-accent-ink'
                        : 'mx-auto mb-2 inline-flex h-9 w-9 items-center justify-center rounded-xl border border-accent-border/20 bg-accent-ink/5 text-accent-ink'
                    }
                  >
                    <Sparkles className="h-4 w-4" aria-hidden />
                  </span>
                )}
                <div className="min-w-0">
                  <div className={isCompact ? 'text-sm font-semibold' : 'text-base font-semibold'}>
                    {option.layout.hero.title}
                  </div>
                  {option.layout.hero.description && (
                    <div className="mt-0.5 text-xs text-fg-muted">
                      {option.layout.hero.description}
                    </div>
                  )}
                </div>
              </div>
            );
          }

          if (kind === 'composer') {
            return (
              <div
                key="composer"
                data-testid="preview-section-composer"
                className="rounded-lg border border-dashed border-accent-border/50 bg-surface-2/60 px-3 py-2.5 text-xs text-fg-muted"
              >
                {t('extensions.home.previewComposerPlaceholder')}
              </div>
            );
          }

          if (kind === 'featured') {
            return (
              <div key="featured" data-testid="preview-section-featured" className="space-y-1.5">
                <div className="text-[11px] font-medium text-fg-secondary">
                  {t('extensions.home.previewFeaturedPlaceholder', {
                    title: option.featuredSectionTitle ?? option.layout.featured ?? '',
                  })}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {Array.from({ length: featuredPlaceholderCount }, (_, i) => (
                    <div
                      key={i}
                      className="rounded-md border border-border-default bg-surface-2/50 px-2.5 py-2 text-[11px] text-fg-muted"
                    >
                      {t('extensions.home.previewCardPlaceholder')}
                    </div>
                  ))}
                </div>
              </div>
            );
          }

          if (kind === 'sharedCards') {
            return (
              <div
                key="sharedCards"
                data-testid="preview-section-sharedCards"
                className="rounded-md border border-dashed border-border-default px-3 py-2 text-[11px] text-fg-muted"
              >
                {t('extensions.home.previewSharedPlaceholder')}
              </div>
            );
          }

          if (kind === 'builtIn') {
            return (
              <div
                key="builtIn"
                data-testid="preview-section-builtIn"
                className="rounded-md border border-dashed border-border-default/70 bg-surface-2/30 px-3 py-2 text-[11px] text-fg-muted"
              >
                {t('extensions.home.previewBuiltInPlaceholder')}
              </div>
            );
          }
          return null;
        })}
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        {supportsCode && (
          <button
            type="button"
            data-testid="home-layout-preview-apply-code"
            disabled={busy !== null || activeCode || prefs.code.minimalMode}
            title={prefs.code.minimalMode ? t('extensions.home.exitMinimalToApplyHint') : undefined}
            onClick={() => onApply('code', toSelectionRef(option), option.layout.title)}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border-default bg-surface px-2.5 text-xs text-fg-primary hover:bg-hover-bg disabled:opacity-60"
          >
            {activeCode && <Check className="h-3 w-3 text-ok" aria-hidden />}
            {t(activeCode ? 'extensions.home.appliedToCode' : 'extensions.home.applyToCode')}
          </button>
        )}
        {supportsPartner && (
          <button
            type="button"
            data-testid="home-layout-preview-apply-partner"
            disabled={busy !== null || activePartner || prefs.partner.minimalMode}
            title={
              prefs.partner.minimalMode ? t('extensions.home.exitMinimalToApplyHint') : undefined
            }
            onClick={() => onApply('partner', toSelectionRef(option), option.layout.title)}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border-default bg-surface px-2.5 text-xs text-fg-primary hover:bg-hover-bg disabled:opacity-60"
          >
            {activePartner && <Check className="h-3 w-3 text-ok" aria-hidden />}
            {t(activePartner ? 'extensions.home.appliedToPartner' : 'extensions.home.applyToPartner')}
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-7 items-center rounded-md border border-border-default px-2.5 text-xs text-fg-secondary hover:bg-hover-bg"
        >
          {t('extensions.home.closePreview')}
        </button>
      </div>
    </section>
  );
}

/**
 * Strictly read-only Settings preview of declared `applicationMenus` groups and commands (Story 7).
 * Never executes commands and never reads drafts, sessions, or user business data.
 */
export function ExtensionApplicationMenuPreview({
  groups,
}: {
  readonly groups: readonly ExtensionMenuPreviewGroup[];
}): JSX.Element | null {
  const { t } = useI18n();
  if (groups.length === 0) return null;

  return (
    <div
      data-testid="extension-application-menus-preview"
      className="mt-3 space-y-2 border-t border-border-default/60 pt-3"
    >
      <div className="flex items-center gap-1.5 text-[11px] font-medium text-fg-secondary">
        <Menu className="h-3.5 w-3.5 text-accent-ink" aria-hidden />
        <span>{t('extensions.menu.previewHeading')}</span>
      </div>
      <div className="space-y-1.5">
        {groups.map((group) => (
          <div
            key={group.id}
            data-testid={`extension-menu-preview-group-${group.id}`}
            className="rounded-lg border border-border-default/70 bg-surface-2/40 px-3 py-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-fg-primary">
                {t('extensions.menu.previewPath', {
                  extension: group.extensionName,
                  group: group.title,
                })}
              </span>
              <div className="flex items-center gap-1">
                {group.surfaces.includes('code') && (
                  <span className="rounded border border-border-default px-1.5 py-0.5 text-[10px] text-fg-muted">
                    {t('extensions.home.surfaceCode')}
                  </span>
                )}
                {group.surfaces.includes('partner') && (
                  <span className="rounded border border-border-default px-1.5 py-0.5 text-[10px] text-fg-muted">
                    {t('extensions.home.surfacePartner')}
                  </span>
                )}
              </div>
            </div>
            <ul className="mt-1.5 space-y-1">
              {group.commands.map((cmd) => (
                <li
                  key={cmd.id}
                  className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-fg-secondary"
                >
                  <span className="min-w-0 truncate">{cmd.title}</span>
                  <span className="rounded bg-surface-3 px-1.5 py-0.5 text-[10px] text-fg-muted">
                    {t(
                      cmd.actionType === 'composer.prepareSkill'
                        ? 'extensions.menu.actionSkill'
                        : 'extensions.menu.actionTemplate',
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}
