import { useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { SpaceExtensionUiCatalogEntryT, Surface } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { requestInsertDraftTemplate } from '../../shell/inputBridge.js';
import { pushToast } from '../../store/toastStore.js';
import { ExtensionActionIcon } from './ExtensionQuickActionsBar.js';
import { useOptionalSpaceExtensions } from './SpaceExtensionsProvider.js';
import { useSkillStatus } from './SkillStatusProvider.js';
import {
  dispatchExtensionCommand,
  toExtensionCommandRef,
  type ResolvedExtensionCommand,
} from './extensionCommands.js';
import {
  computeHomeCardColumns,
  DEFAULT_MAX_VISIBLE_HOME_ROWS,
  isHomeSectionCardVisible,
  projectHomeSections,
  sliceVisibleHomeSections,
  type ProjectedHomeSection,
} from './extensionHome.js';

const EMPTY_UI_CATALOG: readonly SpaceExtensionUiCatalogEntryT[] = [];

const GRID_COLUMNS_CLASS: Record<1 | 2 | 3, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-2',
  3: 'grid-cols-3',
};

function useMeasuredWidth(ref: RefObject<HTMLElement | null>, active: boolean): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !active || typeof ResizeObserver === 'undefined') return;
    const update = (): void => {
      const next = Math.round(el.getBoundingClientRect().width);
      if (next > 0) setWidth(next);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, active]);
  return width;
}

function HomeCardButton({
  section,
  card,
  onTrigger,
}: {
  readonly section: ProjectedHomeSection;
  readonly card: ResolvedExtensionCommand;
  readonly onTrigger: (section: ProjectedHomeSection, card: ResolvedExtensionCommand) => void;
}): JSX.Element {
  const { t } = useI18n();
  const skills = useSkillStatus();
  const isSkill = card.action.type === 'composer.prepareSkill';
  const skillStatus = isSkill ? skills.status(card) : null;
  const skillDetail = isSkill ? skills.detail(card, 'homeSections') : null;
  const skillReady = skillStatus?.state === 'ready';
  const skillCanCreate =
    isSkill && skillStatus?.state === 'needs-context' && skills.canCreateSessionForSkill;
  return (
    <button
      type="button"
      data-testid={`extension-home-card-${section.qualifiedId}-${card.commandId}`}
      data-extension-id={card.extensionId}
      data-command-id={card.commandId}
      data-skill-state={skillStatus?.state}
      data-skill-create-available={isSkill ? String(skillCanCreate) : undefined}
      title={
        isSkill
          ? `${skillDetail} (${card.extensionName})`
          : `${card.description ?? card.title} (${card.extensionName})`
      }
      aria-description={isSkill ? (skillDetail ?? undefined) : undefined}
      onClick={() => onTrigger(section, card)}
      className="flex min-w-0 flex-col justify-between rounded-xl border border-border-default bg-surface p-3.5 text-left transition-colors hover:border-accent-border hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-border"
    >
      <div className="min-w-0">
        <div className="flex items-center gap-2 text-sm font-medium text-fg-primary">
          <ExtensionActionIcon icon={card.icon} />
          <span className="truncate">{card.title}</span>
        </div>
        {card.description && (
          <p className="mt-1.5 line-clamp-2 text-xs leading-5 text-fg-muted">{card.description}</p>
        )}
      </div>
      <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px] text-fg-secondary">
        <span className="truncate">{card.extensionName}</span>
        {isSkill && (
          <span
            data-testid={`extension-home-card-skill-status-${section.qualifiedId}-${card.commandId}`}
            className={`shrink-0 text-[10px] ${
              skillReady || skillCanCreate ? 'text-accent-ink' : 'text-fg-muted'
            }`}
          >
            {t(
              skillReady
                ? 'extensions.skillReady'
                : skillCanCreate
                  ? 'extensions.skill.createAndVerifyShort'
                  : 'extensions.skillUnavailable',
            )}
          </span>
        )}
      </div>
    </button>
  );
}

function HomeSectionGroup({
  section,
  columns,
  idPrefix,
  onTrigger,
}: {
  readonly section: ProjectedHomeSection;
  readonly columns: 1 | 2 | 3;
  readonly idPrefix: string;
  readonly onTrigger: (section: ProjectedHomeSection, card: ResolvedExtensionCommand) => void;
}): JSX.Element {
  const headingId = `${idPrefix}-${section.installationId}-${section.sectionId}`;
  return (
    <div
      role="group"
      aria-labelledby={headingId}
      data-testid={`extension-home-section-${section.qualifiedId}`}
      className="space-y-2"
    >
      <div className="flex items-center justify-between gap-2 text-xs">
        <h2 id={headingId} className="truncate font-medium text-fg-secondary">
          {section.title}
        </h2>
        <span className="shrink-0 text-[11px] text-fg-muted">{section.extensionName}</span>
      </div>
      <div className={`grid gap-3 ${GRID_COLUMNS_CLASS[columns]}`}>
        {section.cards.map((card) => (
          <HomeCardButton
            key={`${section.qualifiedId}:${card.qualifiedId}`}
            section={section}
            card={card}
            onTrigger={onTrigger}
          />
        ))}
      </div>
    </div>
  );
}

export interface ExtensionHomeSectionsProps {
  readonly surface: Surface;
  /** Optional explicit catalog override (defaults to live SpaceExtensionsProvider snapshot). */
  readonly uiCatalog?: readonly SpaceExtensionUiCatalogEntryT[];
  /** Optional pre-resolved sections (used by home composition for featured & deduplicated sharedCards). */
  readonly sections?: readonly ProjectedHomeSection[];
  /** Maximum visible card rows before the keyboard-accessible expand toggle (defaults to 2). */
  readonly maxRows?: number;
  readonly regionLabel?: string;
  readonly testId?: string;
  readonly toggleTestId?: string;
  readonly className?: string;
}

export function ExtensionHomeSections({
  surface,
  uiCatalog,
  sections: explicitSections,
  maxRows = DEFAULT_MAX_VISIBLE_HOME_ROWS,
  regionLabel,
  testId = 'extension-home-sections',
  toggleTestId = 'extension-home-toggle-all',
  className,
}: ExtensionHomeSectionsProps): JSX.Element | null {
  const { t } = useI18n();
  const idPrefix = useId();
  const spaceExtensions = useOptionalSpaceExtensions();
  const skills = useSkillStatus();
  const extensionsRef = useRef(spaceExtensions);
  extensionsRef.current = spaceExtensions;
  const effectiveCatalog = uiCatalog ?? spaceExtensions?.snapshot.uiCatalog ?? EMPTY_UI_CATALOG;
  const surfacePrefs = spaceExtensions?.homePrefsSnapshot.prefs[surface] ?? null;
  const catalogRef = useRef(effectiveCatalog);
  catalogRef.current = effectiveCatalog;

  const projection = useMemo(() => {
    if (explicitSections !== undefined) {
      return {
        hasAny: explicitSections.length > 0,
        sections: explicitSections,
        totalCardCount: explicitSections.reduce((sum, sec) => sum + sec.cards.length, 0),
      };
    }
    return projectHomeSections(effectiveCatalog, surface, surfacePrefs);
  }, [explicitSections, effectiveCatalog, surface, surfacePrefs]);
  const containerRef = useRef<HTMLElement | null>(null);
  const measuredWidth = useMeasuredWidth(containerRef, projection.hasAny);
  const columns = computeHomeCardColumns(measuredWidth);

  const [expanded, setExpanded] = useState(false);
  const collapsedSlice = useMemo(
    () => sliceVisibleHomeSections(projection.sections, columns, maxRows, false),
    [projection.sections, columns, maxRows],
  );
  const activeSlice = useMemo(
    () =>
      expanded
        ? sliceVisibleHomeSections(projection.sections, columns, maxRows, true)
        : collapsedSlice,
    [expanded, projection.sections, columns, maxRows, collapsedSlice],
  );

  useEffect(() => {
    setExpanded(false);
  }, [surface]);

  useEffect(() => {
    if (!collapsedSlice.hasOverflow && expanded) setExpanded(false);
  }, [collapsedSlice.hasOverflow, expanded]);

  if (!projection.hasAny) return null;

  const handleCardTrigger = (
    section: ProjectedHomeSection,
    card: ResolvedExtensionCommand,
  ): void => {
    const liveCatalog =
      extensionsRef.current?.catalog.getSnapshot() ?? { uiCatalog: catalogRef.current };
    const liveSurfacePrefs = extensionsRef.current?.homePrefs.getSnapshot().prefs[surface] ?? null;
    if (
      liveSurfacePrefs?.minimalMode ||
      !isHomeSectionCardVisible(
        liveCatalog.uiCatalog,
        card.installationId,
        card.installedAt,
        section.sectionId,
        card.commandId,
        surface,
        liveSurfacePrefs,
      )
    ) {
      pushToast(t('extensions.quickActionUnavailable'), 'warning', 3500);
      return;
    }
    dispatchExtensionCommand({
      getCatalog: () => liveCatalog,
      ref: toExtensionCommandRef(card, surface, 'homeSections'),
      onInsertTemplate: (text) => {
        if (!requestInsertDraftTemplate(text)) {
          pushToast(t('commandPalette.insertNotReady'), 'warning', 3500);
        }
      },
      onPrepareSkill: (resolved) => {
        if (skills.scope === null) {
          skills.requestNoSessionPrepare(resolved, 'homeSections');
          return;
        }
        skills.prepare(resolved);
      },
      onUnavailable: () => pushToast(t('extensions.quickActionUnavailable'), 'warning', 3500),
    });
  };

  return (
    <section
      ref={containerRef}
      aria-label={regionLabel ?? t('extensions.home.regionLabel')}
      data-testid={testId}
      data-surface={surface}
      className={className ?? 'mx-auto w-full max-w-[760px] shrink-0 px-4 pb-6 pt-1'}
    >
      <div className="mx-auto w-full max-w-[760px] space-y-4">
        {activeSlice.visibleSections.map((section) => (
          <HomeSectionGroup
            key={`${section.installationId}:${section.sectionId}`}
            section={section}
            columns={columns}
            idPrefix={idPrefix}
            onTrigger={handleCardTrigger}
          />
        ))}
        {collapsedSlice.hasOverflow && (
          <div className="flex justify-center pt-1">
            <button
              type="button"
              aria-expanded={expanded}
              data-testid={toggleTestId}
              onClick={() => setExpanded((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded-full border border-border-default bg-surface px-3 py-1 text-xs font-medium text-fg-secondary transition-colors hover:bg-hover-bg hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-border"
            >
              <span>
                {expanded
                  ? t('extensions.home.collapse')
                  : t('extensions.home.showAll', { count: collapsedSlice.totalCardCount })}
              </span>
              {expanded ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden />
              )}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
