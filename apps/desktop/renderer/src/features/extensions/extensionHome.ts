import type {
  SpaceExtensionHomeLayoutContributionT,
  SpaceExtensionHomeLayoutSectionKindT,
  SpaceExtensionSelectedHomeLayoutT,
  SpaceExtensionUiCatalogEntryT,
  Surface,
} from '@kodax-space/space-ipc-schema';
import {
  matchesExtensionSurface,
  projectEntryCommands,
  sortUiCatalogEntries,
  type ResolvedExtensionCommand,
} from './extensionCommands.js';

export const DEFAULT_MAX_VISIBLE_HOME_ROWS = 2;
export const DEFAULT_MAX_VISIBLE_FEATURED_ROWS = 1;
export const HOME_CARD_MIN_WIDTH_PX = 200;
export const HOME_CARD_GRID_GAP_PX = 12;

export type HomeCompositionMode = 'default' | 'centered' | 'compact';

export interface ResolvedHomeHero {
  readonly title: string;
  readonly description?: string;
  readonly imageDataUrl?: string;
  readonly extensionId: string;
  readonly extensionName: string;
  readonly layoutId: string;
  readonly layoutTitle: string;
}

export interface ActiveHomeLayoutRef {
  readonly installationId: string;
  readonly extensionId: string;
  readonly extensionName: string;
  readonly layoutId: string;
  readonly layoutTitle: string;
  readonly manifestSha256: string;
}

export interface ResolvedHomeComposition {
  readonly mode: HomeCompositionMode;
  readonly activeLayout: ActiveHomeLayoutRef | null;
  readonly sections: readonly SpaceExtensionHomeLayoutSectionKindT[];
  readonly hero: ResolvedHomeHero | null;
  readonly featuredSection: ProjectedHomeSection | null;
  readonly sharedSections: readonly ProjectedHomeSection[];
  readonly showBuiltIn: boolean;
  readonly fellBackToDefault: boolean;
}

export interface ResolveHomeCompositionInput {
  readonly surface: Surface;
  readonly uiCatalog: readonly SpaceExtensionUiCatalogEntryT[];
  readonly preference: SpaceExtensionSelectedHomeLayoutT | null | undefined;
}

export interface ProjectedHomeLayoutOption {
  readonly installationId: string;
  readonly extensionId: string;
  readonly extensionName: string;
  readonly manifestSha256: string;
  readonly layout: SpaceExtensionHomeLayoutContributionT;
  readonly brandImageDataUrl?: string;
  readonly featuredSectionTitle?: string;
  readonly featuredCardCount: number;
  readonly surfaces: readonly Surface[];
}

export interface ProjectedHomeSection {
  readonly qualifiedId: string;
  readonly installationId: string;
  readonly installedAt: number;
  readonly extensionId: string;
  readonly extensionName: string;
  readonly sectionId: string;
  readonly title: string;
  readonly cards: readonly ResolvedExtensionCommand[];
}

export interface HomeSectionsProjection {
  readonly hasAny: boolean;
  readonly sections: readonly ProjectedHomeSection[];
  readonly totalCardCount: number;
}

export interface HomeSectionsSlice {
  readonly visibleSections: readonly ProjectedHomeSection[];
  readonly hiddenCardCount: number;
  readonly totalCardCount: number;
  readonly hasOverflow: boolean;
}

export interface NewConversationHomeStateInput {
  readonly surface: Surface;
  readonly currentSessionId: string | null;
  readonly welcomeDraftSessionId?: string | null;
  readonly hasMessages?: boolean;
  readonly isStreaming?: boolean;
  readonly isHistoryLoading?: boolean;
}

/** Projects active v7 homeSections for a surface sorted by firstInstalledAt -> extensionId -> manifest order. */
export function projectHomeSections(
  uiCatalog: readonly SpaceExtensionUiCatalogEntryT[],
  surface: Surface,
): HomeSectionsProjection {
  const sorted = sortUiCatalogEntries(uiCatalog);
  const sections: ProjectedHomeSection[] = [];
  let totalCardCount = 0;

  for (const entry of sorted) {
    const homeSections = entry.contributes.homeSections;
    if (!homeSections || homeSections.length === 0) continue;
    const commandMap = projectEntryCommands(entry, surface);
    for (const section of homeSections) {
      if (!matchesExtensionSurface(section.surfaces, surface)) continue;
      const cards: ResolvedExtensionCommand[] = [];
      for (const cmdId of section.commands) {
        const cmd = commandMap.get(cmdId);
        if (cmd) cards.push(cmd);
      }
      if (cards.length === 0) continue;
      totalCardCount += cards.length;
      sections.push({
        qualifiedId: `${entry.extensionId}:${section.id}`,
        installationId: entry.installationId,
        installedAt: entry.installedAt,
        extensionId: entry.extensionId,
        extensionName: entry.extensionName,
        sectionId: section.id,
        title: section.title,
        cards,
      });
    }
  }

  return {
    hasAny: sections.length > 0,
    sections,
    totalCardCount,
  };
}

/** Responsive 1-3 column grid sizing with 200 CSS px minimum card target width and single-column narrow shrink. */
export function computeHomeCardColumns(containerWidthPx: number | null): 1 | 2 | 3 {
  if (containerWidthPx === null || !Number.isFinite(containerWidthPx) || containerWidthPx <= 0) {
    return 3;
  }
  if (containerWidthPx >= HOME_CARD_MIN_WIDTH_PX * 3 + HOME_CARD_GRID_GAP_PX * 2) return 3;
  if (containerWidthPx >= HOME_CARD_MIN_WIDTH_PX * 2 + HOME_CARD_GRID_GAP_PX) return 2;
  return 1;
}

/** Caps default visible shared cards area to maxRows across sections; reveals all when expanded. */
export function sliceVisibleHomeSections(
  sections: readonly ProjectedHomeSection[],
  columns: number,
  maxRows = DEFAULT_MAX_VISIBLE_HOME_ROWS,
  expanded = false,
): HomeSectionsSlice {
  const safeCols = Math.max(1, Math.min(3, Math.floor(columns)));
  const totalCardCount = sections.reduce((sum, section) => sum + section.cards.length, 0);
  if (expanded) {
    return {
      visibleSections: sections,
      hiddenCardCount: 0,
      totalCardCount,
      hasOverflow: false,
    };
  }

  let remainingRows = Math.max(1, Math.floor(maxRows));
  const visibleSections: ProjectedHomeSection[] = [];
  let visibleCardCount = 0;

  for (const section of sections) {
    if (remainingRows <= 0 || section.cards.length === 0) break;
    const shownCards = section.cards.slice(0, remainingRows * safeCols);
    if (shownCards.length === 0) continue;
    remainingRows -= Math.ceil(shownCards.length / safeCols);
    visibleCardCount += shownCards.length;
    visibleSections.push({ ...section, cards: shownCards });
  }

  const hiddenCardCount = totalCardCount - visibleCardCount;
  return {
    visibleSections,
    hiddenCardCount,
    totalCardCount,
    hasOverflow: hiddenCardCount > 0,
  };
}

/** True only in a genuine new-conversation home state (never empty restored, loading, or cleared active sessions). */
export function isNewConversationHomeState(input: NewConversationHomeStateInput): boolean {
  if (input.currentSessionId === null) return true;
  if (input.surface !== 'code') return false;
  return (
    input.welcomeDraftSessionId !== null &&
    input.welcomeDraftSessionId !== undefined &&
    input.currentSessionId === input.welcomeDraftSessionId &&
    !input.hasMessages &&
    !input.isStreaming &&
    !input.isHistoryLoading
  );
}

const DEFAULT_HOME_SECTIONS: readonly SpaceExtensionHomeLayoutSectionKindT[] = [
  'composer',
  'sharedCards',
  'builtIn',
];

/** Projects all selectable homeLayouts declared by active extensions in deterministic install order. */
export function projectHomeLayoutOptions(
  uiCatalog: readonly SpaceExtensionUiCatalogEntryT[],
): readonly ProjectedHomeLayoutOption[] {
  const sorted = sortUiCatalogEntries(uiCatalog);
  const options: ProjectedHomeLayoutOption[] = [];
  for (const entry of sorted) {
    const layouts = entry.contributes.homeLayouts;
    if (!layouts || layouts.length === 0 || !entry.manifestSha256) continue;
    const sectionMap = new Map(
      (entry.contributes.homeSections ?? []).map((sec) => [sec.id, sec] as const),
    );
    for (const layout of layouts) {
      const featuredSec = layout.featured ? sectionMap.get(layout.featured) : undefined;
      const brandImageDataUrl =
        layout.hero?.image && entry.brandImageDataUrl ? entry.brandImageDataUrl : undefined;
      options.push({
        installationId: entry.installationId,
        extensionId: entry.extensionId,
        extensionName: entry.extensionName,
        manifestSha256: entry.manifestSha256,
        layout,
        ...(brandImageDataUrl ? { brandImageDataUrl } : {}),
        ...(featuredSec ? { featuredSectionTitle: featuredSec.title } : {}),
        featuredCardCount: featuredSec?.commands.length ?? 0,
        surfaces: layout.surfaces ?? ['code', 'partner'],
      });
    }
  }
  return options;
}

/**
 * Pure home composition resolver shared by Coder and Partner.
 * Automatically falls back to built-in 'default' if the selected layout's pack is disabled,
 * replaced (digest/installationId mismatch), uninstalled, or inapplicable to this surface.
 */
export function resolveHomeComposition(input: ResolveHomeCompositionInput): ResolvedHomeComposition {
  const { surface, uiCatalog, preference } = input;
  const allSections = projectHomeSections(uiCatalog, surface).sections;

  if (!preference) {
    return {
      mode: 'default',
      activeLayout: null,
      sections: DEFAULT_HOME_SECTIONS,
      hero: null,
      featuredSection: null,
      sharedSections: allSections,
      showBuiltIn: true,
      fellBackToDefault: false,
    };
  }

  const entry = uiCatalog.find(
    (item) =>
      item.installationId === preference.installationId &&
      item.extensionId === preference.extensionId &&
      item.manifestSha256 === preference.manifestSha256,
  );
  const layout = entry?.contributes.homeLayouts?.find(
    (item) => item.id === preference.layoutId && matchesExtensionSurface(item.surfaces, surface),
  );

  if (!entry || !layout || !entry.manifestSha256) {
    return {
      mode: 'default',
      activeLayout: null,
      sections: DEFAULT_HOME_SECTIONS,
      hero: null,
      featuredSection: null,
      sharedSections: allSections,
      showBuiltIn: true,
      fellBackToDefault: true,
    };
  }

  const hasFeatured = layout.sections.includes('featured') && layout.featured !== undefined;
  const featuredSection = hasFeatured
    ? (allSections.find(
        (sec) => sec.installationId === entry.installationId && sec.sectionId === layout.featured,
      ) ?? null)
    : null;
  const sharedSections = featuredSection
    ? allSections.filter(
        (sec) =>
          !(
            sec.installationId === featuredSection.installationId &&
            sec.sectionId === featuredSection.sectionId
          ),
      )
    : allSections;

  const heroImageDataUrl =
    layout.hero?.image && entry.brandImageDataUrl ? entry.brandImageDataUrl : undefined;
  const hero: ResolvedHomeHero | null =
    layout.sections.includes('hero') && layout.hero
      ? {
          title: layout.hero.title,
          ...(layout.hero.description ? { description: layout.hero.description } : {}),
          ...(heroImageDataUrl ? { imageDataUrl: heroImageDataUrl } : {}),
          extensionId: entry.extensionId,
          extensionName: entry.extensionName,
          layoutId: layout.id,
          layoutTitle: layout.title,
        }
      : null;

  return {
    mode: layout.layout,
    activeLayout: {
      installationId: entry.installationId,
      extensionId: entry.extensionId,
      extensionName: entry.extensionName,
      layoutId: layout.id,
      layoutTitle: layout.title,
      manifestSha256: entry.manifestSha256,
    },
    sections: layout.sections,
    hero,
    featuredSection,
    sharedSections,
    showBuiltIn: layout.sections.includes('builtIn'),
    fellBackToDefault: false,
  };
}

function collectValidCommandKeys(composition: ResolvedHomeComposition): Set<string> {
  const keys = new Set<string>();
  const addSection = (sec: ProjectedHomeSection | null): void => {
    if (!sec) return;
    for (const card of sec.cards) {
      keys.add(`${sec.installationId}:${sec.sectionId}:${card.commandId}`);
    }
  };
  addSection(composition.featuredSection);
  for (const sec of composition.sharedSections) addSection(sec);
  return keys;
}

function pruneSectionAgainstValidKeys(
  section: ProjectedHomeSection | null,
  validKeys: ReadonlySet<string>,
): ProjectedHomeSection | null {
  if (!section) return null;
  const cards = section.cards.filter((card) =>
    validKeys.has(`${section.installationId}:${section.sectionId}:${card.commandId}`),
  );
  return cards.length > 0 ? { ...section, cards } : null;
}

/**
 * While IME composition is active on the composer, defers structural layout reflow (mode/sections)
 * until compositionend, while immediately stripping any invalidated brand hero or disabled commands.
 */
export function reconcileComposingHomeComposition(
  rendered: ResolvedHomeComposition,
  incoming: ResolvedHomeComposition,
  isComposing: boolean,
): ResolvedHomeComposition {
  if (!isComposing) return incoming;

  const sameActiveLayout =
    rendered.activeLayout !== null &&
    incoming.activeLayout !== null &&
    rendered.activeLayout.installationId === incoming.activeLayout.installationId &&
    rendered.activeLayout.layoutId === incoming.activeLayout.layoutId &&
    rendered.activeLayout.manifestSha256 === incoming.activeLayout.manifestSha256;

  const validKeys = collectValidCommandKeys(incoming);
  const featuredSection = pruneSectionAgainstValidKeys(rendered.featuredSection, validKeys);
  const sharedSections = rendered.sharedSections
    .map((sec) => pruneSectionAgainstValidKeys(sec, validKeys))
    .filter((sec): sec is ProjectedHomeSection => sec !== null);

  return {
    mode: rendered.mode,
    activeLayout: sameActiveLayout ? rendered.activeLayout : null,
    sections: rendered.sections,
    hero: sameActiveLayout ? rendered.hero : null,
    featuredSection,
    sharedSections,
    showBuiltIn: rendered.showBuiltIn,
    fellBackToDefault: incoming.fellBackToDefault,
  };
}
