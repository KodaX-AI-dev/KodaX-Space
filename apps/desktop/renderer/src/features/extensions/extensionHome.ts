import type { SpaceExtensionUiCatalogEntryT, Surface } from '@kodax-space/space-ipc-schema';
import {
  matchesExtensionSurface,
  projectEntryCommands,
  sortUiCatalogEntries,
  type ResolvedExtensionCommand,
} from './extensionCommands.js';

export const DEFAULT_MAX_VISIBLE_HOME_ROWS = 2;
export const HOME_CARD_MIN_WIDTH_PX = 200;
export const HOME_CARD_GRID_GAP_PX = 12;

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
