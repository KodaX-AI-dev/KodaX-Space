import { useCallback, useMemo, useRef, type ReactNode } from 'react';
import { LayoutDashboard, RotateCcw, Sparkles } from 'lucide-react';
import type { SpaceExtensionUiCatalogEntryT, Surface } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { pushToast } from '../../store/toastStore.js';
import { useOptionalSpaceExtensions } from './SpaceExtensionsProvider.js';
import { requestPartnerExpertManagement, usePartnerExpert } from './PartnerExpertProvider.js';
import { ExtensionHomeSections } from './ExtensionHomeSections.js';
import {
  DEFAULT_MAX_VISIBLE_FEATURED_ROWS,
  DEFAULT_MAX_VISIBLE_HOME_ROWS,
  reconcileComposingHomeComposition,
  resolveHomeComposition,
  type HomeCompositionMode,
  type ResolvedHomeComposition,
  type ResolvedHomeHero,
} from './extensionHome.js';

const EMPTY_UI_CATALOG: readonly SpaceExtensionUiCatalogEntryT[] = [];

/**
 * Resolves live home composition for a surface, deferring structural layout reflow while IME
 * composition is active on the composer while immediately removing invalidated hero/commands.
 */
export function useLiveHomeComposition(
  surface: Surface,
  isComposing: boolean,
): {
  readonly composition: ResolvedHomeComposition;
  readonly resetDefault: () => void;
} {
  const { t } = useI18n();
  const spaceExtensions = useOptionalSpaceExtensions();
  const uiCatalog = spaceExtensions?.snapshot.uiCatalog ?? EMPTY_UI_CATALOG;
  const preference = spaceExtensions?.homePrefsSnapshot.prefs[surface].selectedHomeLayout ?? null;

  const incoming = useMemo(
    () => resolveHomeComposition({ surface, uiCatalog, preference }),
    [surface, uiCatalog, preference],
  );

  const renderedRef = useRef<ResolvedHomeComposition>(incoming);
  const effective = useMemo(
    () => reconcileComposingHomeComposition(renderedRef.current, incoming, isComposing),
    [incoming, isComposing],
  );
  renderedRef.current = effective;

  const resetDefault = useCallback(() => {
    if (!spaceExtensions) return;
    void spaceExtensions.homePrefs.resetDefault(surface).then(
      () => {
        pushToast(
          t('extensions.home.resetDefaultDone', {
            surface: t(
              surface === 'code' ? 'extensions.home.surfaceCode' : 'extensions.home.surfacePartner',
            ),
          }),
          'info',
          2500,
        );
      },
      (error: unknown) => {
        pushToast(error instanceof Error ? error.message : String(error), 'error', 3500);
      },
    );
  }, [spaceExtensions, surface, t]);

  return { composition: effective, resetDefault };
}

function ExtensionHomeHero({
  hero,
  mode,
}: {
  readonly hero: ResolvedHomeHero;
  readonly mode: HomeCompositionMode;
}): JSX.Element {
  const isCompact = mode === 'compact';
  return (
    <header
      data-testid="extension-home-hero"
      data-layout-mode={mode}
      data-extension-id={hero.extensionId}
      className={
        isCompact
          ? 'mx-auto w-full max-w-[760px] shrink-0 px-4 pb-3 pt-4 text-left'
          : 'mx-auto w-full max-w-[760px] shrink-0 px-6 pb-6 pt-8 text-center'
      }
    >
      <div
        className={
          isCompact
            ? 'flex items-center gap-3'
            : 'flex flex-col items-center justify-center'
        }
      >
        {hero.imageDataUrl ? (
          <img
            src={hero.imageDataUrl}
            alt=""
            aria-hidden="true"
            data-testid="extension-home-hero-brand-image"
            className={
              isCompact
                ? 'h-9 max-h-9 w-auto max-w-[128px] shrink-0 rounded-lg object-contain'
                : 'mb-3 max-h-14 w-auto max-w-[200px] shrink-0 rounded-xl object-contain'
            }
          />
        ) : (
          <div
            className={
              isCompact
                ? 'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-accent-border/20 bg-accent-ink/5 text-accent-ink'
                : 'mb-3 inline-flex h-12 w-12 items-center justify-center rounded-2xl border border-accent-border/20 bg-accent-ink/5 text-accent-ink'
            }
          >
            <Sparkles className={isCompact ? 'h-4 w-4' : 'h-6 w-6'} strokeWidth={1.5} aria-hidden />
          </div>
        )}
        <div className="min-w-0">
          <h1
            className={
              isCompact
                ? 'text-xl font-semibold tracking-tight text-fg-primary'
                : 'text-3xl font-semibold tracking-tight text-fg-primary'
            }
          >
            {hero.title}
          </h1>
          {hero.description && (
            <p
              className={
                isCompact
                  ? 'mt-1 text-xs leading-5 text-fg-muted'
                  : 'mt-2.5 text-sm leading-6 text-fg-muted'
              }
            >
              {hero.description}
            </p>
          )}
        </div>
      </div>
    </header>
  );
}

export function ExtensionHomeBeforeComposer({
  surface,
  composition,
}: {
  readonly surface: Surface;
  readonly composition: ResolvedHomeComposition;
}): JSX.Element | null {
  const { t } = useI18n();
  const composerIdx = composition.sections.indexOf('composer');
  if (composerIdx <= 0) return null;
  const before = composition.sections.slice(0, composerIdx);

  return (
    <div data-testid="extension-home-before-composer" className="shrink-0">
      {before.map((kind) => {
        if (kind === 'hero' && composition.hero) {
          return (
            <ExtensionHomeHero
              key="hero"
              hero={composition.hero}
              mode={composition.mode}
            />
          );
        }
        if (kind === 'featured' && composition.featuredSection) {
          return (
            <ExtensionHomeSections
              key="featured"
              surface={surface}
              sections={[composition.featuredSection]}
              maxRows={DEFAULT_MAX_VISIBLE_FEATURED_ROWS}
              regionLabel={t('extensions.home.featuredRegionLabel')}
              testId="extension-home-featured"
              toggleTestId="extension-home-featured-toggle"
              className={
                composition.mode === 'compact'
                  ? 'mx-auto w-full max-w-[760px] shrink-0 px-4 pb-2 pt-1'
                  : 'mx-auto w-full max-w-[760px] shrink-0 px-4 pb-4 pt-1'
              }
            />
          );
        }
        return null;
      })}
    </div>
  );
}

export function ExtensionHomeAfterComposer({
  surface,
  composition,
  builtInContent,
  showBuiltInOverride,
  onToggleBuiltInOverride,
  onResetDefault,
}: {
  readonly surface: Surface;
  readonly composition: ResolvedHomeComposition;
  readonly builtInContent: ReactNode;
  readonly showBuiltInOverride: boolean;
  readonly onToggleBuiltInOverride: () => void;
  readonly onResetDefault: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const expert = usePartnerExpert();
  const composerIdx = composition.sections.indexOf('composer');
  const after = composerIdx >= 0 ? composition.sections.slice(composerIdx + 1) : [];
  const isCompact = composition.mode === 'compact';
  const sectionPadding = isCompact
    ? 'mx-auto w-full max-w-[760px] shrink-0 px-4 pb-3 pt-1'
    : 'mx-auto w-full max-w-[760px] shrink-0 px-4 pb-5 pt-1';

  return (
    <div data-testid="extension-home-after-composer" className="shrink-0">
      {after.map((kind) => {
        if (kind === 'featured' && composition.featuredSection) {
          return (
            <ExtensionHomeSections
              key="featured"
              surface={surface}
              sections={[composition.featuredSection]}
              maxRows={DEFAULT_MAX_VISIBLE_FEATURED_ROWS}
              regionLabel={t('extensions.home.featuredRegionLabel')}
              testId="extension-home-featured"
              toggleTestId="extension-home-featured-toggle"
              className={sectionPadding}
            />
          );
        }
        if (kind === 'sharedCards' && composition.sharedSections.length > 0) {
          return (
            <ExtensionHomeSections
              key="sharedCards"
              surface={surface}
              sections={composition.sharedSections}
              maxRows={DEFAULT_MAX_VISIBLE_HOME_ROWS}
              testId="extension-home-sections"
              toggleTestId="extension-home-toggle-all"
              className={sectionPadding}
            />
          );
        }
        if (kind === 'builtIn') {
          return (
            <div key="builtIn" data-testid="extension-home-builtin">
              {builtInContent}
            </div>
          );
        }
        return null;
      })}

      {!composition.showBuiltIn && showBuiltInOverride && (
        <div data-testid="extension-home-builtin">{builtInContent}</div>
      )}

      {composition.mode !== 'default' && (
        <footer
          data-testid="extension-home-source-bar"
          className="mx-auto flex w-full max-w-[760px] flex-wrap items-center justify-between gap-2 px-4 pb-6 pt-2 text-[11px] text-fg-muted"
        >
          <span>
            {composition.activeLayout
              ? t('extensions.home.sourceLabel', {
                  title: composition.activeLayout.layoutTitle,
                  extension: composition.activeLayout.extensionName,
                })
              : t('extensions.home.defaultHomeName')}
          </span>
          <div className="flex flex-wrap items-center gap-3">
            {surface === 'partner' && !composition.showBuiltIn && expert && (
              <button
                type="button"
                data-testid="extension-home-partner-experts"
                onClick={() => requestPartnerExpertManagement(expert.snapshot.context)}
                className="inline-flex items-center gap-1 text-fg-secondary underline-offset-2 hover:text-fg-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-border"
              >
                {t('extensions.home.partnerExpertsShortcut')}
              </button>
            )}
            {!composition.showBuiltIn && (
              <button
                type="button"
                data-testid="extension-home-toggle-builtin"
                aria-expanded={showBuiltInOverride}
                onClick={onToggleBuiltInOverride}
                className="inline-flex items-center gap-1 text-fg-secondary underline-offset-2 hover:text-fg-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-border"
              >
                <LayoutDashboard className="h-3 w-3" aria-hidden />
                {t(
                  showBuiltInOverride
                    ? 'extensions.home.hideBuiltIn'
                    : 'extensions.home.viewBuiltIn',
                )}
              </button>
            )}
            <button
              type="button"
              data-testid="extension-home-reset-default"
              onClick={onResetDefault}
              className="inline-flex items-center gap-1 text-fg-secondary underline-offset-2 hover:text-fg-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-border"
            >
              <RotateCcw className="h-3 w-3" aria-hidden />
              {t('extensions.home.resetDefault')}
            </button>
          </div>
        </footer>
      )}
    </div>
  );
}
