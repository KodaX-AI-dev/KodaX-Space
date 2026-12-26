import type {
  SpaceExtensionHiddenEntryT,
  SpaceExtensionHomeLayoutContributionT,
  SpaceExtensionHomeLayoutSectionKindT,
  SpaceExtensionItemOrderEntryT,
  SpaceExtensionSectionOrderEntryT,
  SpaceExtensionSelectedHomeLayoutT,
  SpaceExtensionSurfaceHomePrefsT,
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
  readonly minimalMode: boolean;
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
  readonly preference?: SpaceExtensionSelectedHomeLayoutT | null;
  readonly surfacePrefs?: SpaceExtensionSurfaceHomePrefsT | null;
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

function sectionOrderKey(installationId: string, localId: string): string {
  return `${installationId}:${localId}`;
}

function cardOrderKey(installationId: string, localId: string, commandId: string): string {
  return `${installationId}:${localId}:${commandId}`;
}

function buildHomeHiddenSets(hiddenEntries: readonly SpaceExtensionHiddenEntryT[] | undefined): {
  readonly hiddenSections: ReadonlySet<string>;
  readonly hiddenCards: ReadonlySet<string>;
} {
  const hiddenSections = new Set<string>();
  const hiddenCards = new Set<string>();
  if (!hiddenEntries) return { hiddenSections, hiddenCards };
  for (const entry of hiddenEntries) {
    if (entry.placement !== 'homeSections') continue;
    if (entry.contributionKind === 'section') {
      hiddenSections.add(sectionOrderKey(entry.installationId, entry.localId));
    } else if (entry.contributionKind === 'card' && entry.commandId) {
      hiddenCards.add(cardOrderKey(entry.installationId, entry.localId, entry.commandId));
    }
  }
  return { hiddenSections, hiddenCards };
}

function buildSectionRankMap(
  order: readonly SpaceExtensionSectionOrderEntryT[] | undefined,
): ReadonlyMap<string, number> {
  const map = new Map<string, number>();
  if (!order) return map;
  order.forEach((entry, idx) => {
    const key = sectionOrderKey(entry.installationId, entry.localId);
    if (!map.has(key)) map.set(key, idx);
  });
  return map;
}

function buildCardRankMap(
  order: readonly SpaceExtensionItemOrderEntryT[] | undefined,
): ReadonlyMap<string, number> {
  const map = new Map<string, number>();
  if (!order) return map;
  order.forEach((entry, idx) => {
    const key = cardOrderKey(entry.installationId, entry.localId, entry.commandId);
    if (!map.has(key)) map.set(key, idx);
  });
  return map;
}

function sortByRank<T>(items: readonly T[], getRank: (item: T) => number | undefined): T[] {
  return items
    .map((item, fallbackIndex) => ({ item, rank: getRank(item), fallbackIndex }))
    .sort((a, b) => {
      const aHas = a.rank !== undefined;
      const bHas = b.rank !== undefined;
      if (aHas && bHas) return a.rank! - b.rank!;
      if (aHas) return -1;
      if (bHas) return 1;
      return a.fallbackIndex - b.fallbackIndex;
    })
    .map((entry) => entry.item);
}

/**
 * Projects active v7 homeSections for a surface.
 * Precedence: minimalMode > hiddenEntries > user order (sectionOrder/itemOrder) >
 * pack declaration order (firstInstalledAt -> extensionId -> manifest order).
 */
export function projectHomeSections(
  uiCatalog: readonly SpaceExtensionUiCatalogEntryT[],
  surface: Surface,
  surfacePrefs?: SpaceExtensionSurfaceHomePrefsT | null,
): HomeSectionsProjection {
  if (surfacePrefs?.minimalMode) {
    return { hasAny: false, sections: [], totalCardCount: 0 };
  }

  const { hiddenSections, hiddenCards } = buildHomeHiddenSets(surfacePrefs?.hiddenEntries);
  const sectionRanks = buildSectionRankMap(surfacePrefs?.sectionOrder.homeSections);
  const cardRanks = buildCardRankMap(surfacePrefs?.itemOrder.homeSections);
  const sorted = sortUiCatalogEntries(uiCatalog);
  const rawSections: ProjectedHomeSection[] = [];

  for (const entry of sorted) {
    const homeSections = entry.contributes.homeSections;
    if (!homeSections || homeSections.length === 0) continue;
    const commandMap = projectEntryCommands(entry, surface);
    for (const section of homeSections) {
      if (!matchesExtensionSurface(section.surfaces, surface)) continue;
      if (hiddenSections.has(sectionOrderKey(entry.installationId, section.id))) continue;
      const cards: ResolvedExtensionCommand[] = [];
      for (const cmdId of section.commands) {
        if (hiddenCards.has(cardOrderKey(entry.installationId, section.id, cmdId))) continue;
        const cmd = commandMap.get(cmdId);
        if (cmd) cards.push(cmd);
      }
      if (cards.length === 0) continue;
      const orderedCards = sortByRank(cards, (card) =>
        cardRanks.get(cardOrderKey(entry.installationId, section.id, card.commandId)),
      );
      rawSections.push({
        qualifiedId: `${entry.extensionId}:${section.id}`,
        installationId: entry.installationId,
        installedAt: entry.installedAt,
        extensionId: entry.extensionId,
        extensionName: entry.extensionName,
        sectionId: section.id,
        title: section.title,
        cards: orderedCards,
      });
    }
  }

  const sections = sortByRank(rawSections, (sec) =>
    sectionRanks.get(sectionOrderKey(sec.installationId, sec.sectionId)),
  );
  const totalCardCount = sections.reduce((sum, sec) => sum + sec.cards.length, 0);

  return {
    hasAny: sections.length > 0,
    sections,
    totalCardCount,
  };
}

/** Checks whether a specific home card remains active and visible on `surface` under live prefs. */
export function isHomeSectionCardVisible(
  uiCatalog: readonly SpaceExtensionUiCatalogEntryT[],
  installationId: string,
  installedAt: number,
  sectionId: string,
  commandId: string,
  surface: Surface,
  surfacePrefs?: SpaceExtensionSurfaceHomePrefsT | null,
): boolean {
  if (surfacePrefs?.minimalMode) return false;
  const entry = uiCatalog.find(
    (item) => item.installationId === installationId && item.installedAt === installedAt,
  );
  if (!entry) return false;
  const command = entry.commands.find((cmd) => cmd.id === commandId);
  if (!command || !matchesExtensionSurface(command.surfaces, surface)) return false;
  const { hiddenSections, hiddenCards } = buildHomeHiddenSets(surfacePrefs?.hiddenEntries);
  if (hiddenSections.has(sectionOrderKey(installationId, sectionId))) return false;
  if (hiddenCards.has(cardOrderKey(installationId, sectionId, commandId))) return false;
  return (entry.contributes.homeSections ?? []).some(
    (section) =>
      section.id === sectionId &&
      matchesExtensionSurface(section.surfaces, surface) &&
      section.commands.includes(commandId),
  );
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
  const { surface, uiCatalog, surfacePrefs } = input;
  if (surfacePrefs?.minimalMode) {
    return {
      mode: 'default',
      minimalMode: true,
      activeLayout: null,
      sections: DEFAULT_HOME_SECTIONS,
      hero: null,
      featuredSection: null,
      sharedSections: [],
      showBuiltIn: true,
      fellBackToDefault: false,
    };
  }

  const preference =
    input.preference !== undefined ? input.preference : (surfacePrefs?.selectedHomeLayout ?? null);
  const allSections = projectHomeSections(uiCatalog, surface, surfacePrefs).sections;

  if (!preference) {
    return {
      mode: 'default',
      minimalMode: false,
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
      minimalMode: false,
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
    minimalMode: false,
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
    minimalMode: incoming.minimalMode,
    activeLayout: sameActiveLayout ? rendered.activeLayout : null,
    sections: rendered.sections,
    hero: sameActiveLayout ? rendered.hero : null,
    featuredSection,
    sharedSections,
    showBuiltIn: rendered.showBuiltIn,
    fellBackToDefault: incoming.fellBackToDefault,
  };
}
