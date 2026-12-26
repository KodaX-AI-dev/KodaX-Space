import {
  buildGroupOrderIndex,
  buildItemOrderIndex,
  extensionGroupRankKey,
  extensionItemRankKey,
  sortByUserRank,
  type SpaceExtensionHiddenEntryT,
  type SpaceExtensionItemOrderEntryT,
  type SpaceExtensionSectionOrderEntryT,
  type SpaceExtensionSurfaceHomePrefsT,
  type SpaceExtensionUiCatalogEntryT,
  type Surface,
} from '@kodax-space/space-ipc-schema';
import {
  matchesExtensionSurface,
  projectEntryCommands,
  sortUiCatalogEntries,
} from './extensionCommands.js';
import type { HomePrefsSurfaceUpdatePatch } from './extensionHomePrefs.js';

export type OrganizablePlacement = 'homeSections' | 'applicationMenus';

export interface OrganizableItem {
  readonly installationId: string;
  readonly extensionId: string;
  readonly extensionName: string;
  readonly sourceDisplayLabel: string;
  readonly localId: string;
  readonly commandId: string;
  readonly title: string;
  readonly description?: string;
}

export interface OrganizableGroup {
  readonly placement: OrganizablePlacement;
  readonly installationId: string;
  readonly extensionId: string;
  readonly extensionName: string;
  readonly sourceDisplayLabel: string;
  readonly localId: string;
  readonly title: string;
  readonly items: readonly OrganizableItem[];
}

export interface ResolvedHiddenEntry {
  readonly entry: SpaceExtensionHiddenEntryT;
  readonly title: string;
  readonly groupTitle?: string;
  readonly extensionName?: string;
  readonly extensionId?: string;
  readonly sourceDisplayLabel: string;
}

export interface OrganizablePlacementProjection {
  readonly visibleGroups: readonly OrganizableGroup[];
  readonly hiddenItems: readonly ResolvedHiddenEntry[];
}

export function hiddenEntryKey(entry: SpaceExtensionHiddenEntryT): string {
  return `${entry.placement}|${entry.installationId}|${entry.contributionKind}|${entry.localId}|${entry.commandId ?? ''}`;
}

function buildSourceDisplayLabels(
  entries: readonly SpaceExtensionUiCatalogEntryT[],
): ReadonlyMap<string, string> {
  const nameCounts = new Map<string, number>();
  for (const entry of entries) {
    nameCounts.set(entry.extensionName, (nameCounts.get(entry.extensionName) ?? 0) + 1);
  }
  const labels = new Map<string, string>();
  for (const entry of entries) {
    const label =
      (nameCounts.get(entry.extensionName) ?? 0) > 1
        ? `${entry.extensionName} (${entry.extensionId})`
        : entry.extensionName;
    labels.set(entry.installationId, label);
  }
  return labels;
}

interface DeclaredGroupMeta {
  readonly installationId: string;
  readonly extensionId: string;
  readonly extensionName: string;
  readonly sourceDisplayLabel: string;
  readonly localId: string;
  readonly title: string;
  readonly commands: readonly {
    readonly commandId: string;
    readonly title: string;
    readonly description?: string;
  }[];
}

function collectDeclaredGroups(
  uiCatalog: readonly SpaceExtensionUiCatalogEntryT[],
  surface: Surface,
  placement: OrganizablePlacement,
  sourceLabels: ReadonlyMap<string, string>,
): readonly DeclaredGroupMeta[] {
  const sorted = sortUiCatalogEntries(uiCatalog);
  const groups: DeclaredGroupMeta[] = [];

  for (const entry of sorted) {
    const rawGroups =
      placement === 'homeSections'
        ? (entry.contributes.homeSections ?? [])
        : (entry.contributes.applicationMenus ?? []);
    if (rawGroups.length === 0) continue;
    const commandMap = projectEntryCommands(entry, surface);
    const sourceDisplayLabel = sourceLabels.get(entry.installationId) ?? entry.extensionName;

    for (const grp of rawGroups) {
      if (!matchesExtensionSurface(grp.surfaces, surface)) continue;
      const commands: Array<{
        readonly commandId: string;
        readonly title: string;
        readonly description?: string;
      }> = [];
      for (const cmdId of grp.commands) {
        const cmd = commandMap.get(cmdId);
        if (!cmd) continue;
        commands.push({
          commandId: cmd.commandId,
          title: cmd.title,
          ...(cmd.description ? { description: cmd.description } : {}),
        });
      }
      if (commands.length === 0) continue;
      groups.push({
        installationId: entry.installationId,
        extensionId: entry.extensionId,
        extensionName: entry.extensionName,
        sourceDisplayLabel,
        localId: grp.id,
        title: grp.title,
        commands,
      });
    }
  }
  return groups;
}

/**
 * Projects active visible groups/items and hidden entries for Settings organization on one surface & placement.
 * Ignores minimalMode so users can inspect and manage their preserved preferences even while minimalMode is active.
 */
export function projectOrganizableGroups(
  uiCatalog: readonly SpaceExtensionUiCatalogEntryT[],
  surface: Surface,
  surfacePrefs: SpaceExtensionSurfaceHomePrefsT,
  placement: OrganizablePlacement,
): OrganizablePlacementProjection {
  const sourceLabels = buildSourceDisplayLabels(uiCatalog);
  const declaredGroups = collectDeclaredGroups(uiCatalog, surface, placement, sourceLabels);
  const declaredGroupMap = new Map(
    declaredGroups.map(
      (grp) => [extensionGroupRankKey(grp.installationId, grp.localId), grp] as const,
    ),
  );
  const entryByInstallation = new Map(uiCatalog.map((e) => [e.installationId, e] as const));

  const groupKind = placement === 'homeSections' ? 'section' : 'menuGroup';
  const itemKind = placement === 'homeSections' ? 'card' : 'menuItem';

  const hiddenGroupKeys = new Set<string>();
  const hiddenItemKeys = new Set<string>();
  const hiddenItems: ResolvedHiddenEntry[] = [];

  for (const hidden of surfacePrefs.hiddenEntries) {
    if (hidden.placement !== placement) continue;
    const gKey = extensionGroupRankKey(hidden.installationId, hidden.localId);
    const grp = declaredGroupMap.get(gKey);
    const ext = entryByInstallation.get(hidden.installationId);
    const sourceDisplayLabel =
      grp?.sourceDisplayLabel ??
      sourceLabels.get(hidden.installationId) ??
      ext?.extensionName ??
      hidden.installationId;

    if (hidden.contributionKind === groupKind) {
      hiddenGroupKeys.add(gKey);
      hiddenItems.push({
        entry: hidden,
        title: grp?.title ?? hidden.localId,
        ...(grp ? { extensionName: grp.extensionName, extensionId: grp.extensionId } : {}),
        sourceDisplayLabel,
      });
    } else if (hidden.contributionKind === itemKind && hidden.commandId) {
      hiddenItemKeys.add(
        extensionItemRankKey(hidden.installationId, hidden.localId, hidden.commandId),
      );
      const cmd = grp?.commands.find((c) => c.commandId === hidden.commandId);
      hiddenItems.push({
        entry: hidden,
        title: cmd?.title ?? hidden.commandId,
        ...(grp ? { groupTitle: grp.title, extensionName: grp.extensionName, extensionId: grp.extensionId } : {}),
        sourceDisplayLabel,
      });
    }
  }

  const groupRankMap = buildGroupOrderIndex(surfacePrefs.sectionOrder[placement]);
  const itemRankMap = buildItemOrderIndex(surfacePrefs.itemOrder[placement]);

  const rawVisible: OrganizableGroup[] = [];
  for (const grp of declaredGroups) {
    if (hiddenGroupKeys.has(extensionGroupRankKey(grp.installationId, grp.localId))) continue;
    const visibleItems: OrganizableItem[] = [];
    for (const cmd of grp.commands) {
      if (
        hiddenItemKeys.has(extensionItemRankKey(grp.installationId, grp.localId, cmd.commandId))
      ) {
        continue;
      }
      visibleItems.push({
        installationId: grp.installationId,
        extensionId: grp.extensionId,
        extensionName: grp.extensionName,
        sourceDisplayLabel: grp.sourceDisplayLabel,
        localId: grp.localId,
        commandId: cmd.commandId,
        title: cmd.title,
        ...(cmd.description ? { description: cmd.description } : {}),
      });
    }
    if (visibleItems.length === 0) continue;
    const orderedItems = sortByUserRank(visibleItems, (item) =>
      itemRankMap.get(extensionItemRankKey(item.installationId, item.localId, item.commandId)),
    );
    rawVisible.push({
      placement,
      installationId: grp.installationId,
      extensionId: grp.extensionId,
      extensionName: grp.extensionName,
      sourceDisplayLabel: grp.sourceDisplayLabel,
      localId: grp.localId,
      title: grp.title,
      items: orderedItems,
    });
  }

  const visibleGroups = sortByUserRank(rawVisible, (grp) =>
    groupRankMap.get(extensionGroupRankKey(grp.installationId, grp.localId)),
  );

  return { visibleGroups, hiddenItems };
}

export function buildHideGroupPatch(
  surfacePrefs: SpaceExtensionSurfaceHomePrefsT,
  placement: OrganizablePlacement,
  installationId: string,
  localId: string,
): HomePrefsSurfaceUpdatePatch {
  const entry: SpaceExtensionHiddenEntryT = {
    placement,
    installationId,
    contributionKind: placement === 'homeSections' ? 'section' : 'menuGroup',
    localId,
  };
  const key = hiddenEntryKey(entry);
  if (surfacePrefs.hiddenEntries.some((item) => hiddenEntryKey(item) === key)) {
    return { hiddenEntries: surfacePrefs.hiddenEntries };
  }
  return { hiddenEntries: [...surfacePrefs.hiddenEntries, entry] };
}

export function buildHideItemPatch(
  surfacePrefs: SpaceExtensionSurfaceHomePrefsT,
  placement: OrganizablePlacement,
  installationId: string,
  localId: string,
  commandId: string,
): HomePrefsSurfaceUpdatePatch {
  const entry: SpaceExtensionHiddenEntryT = {
    placement,
    installationId,
    contributionKind: placement === 'homeSections' ? 'card' : 'menuItem',
    localId,
    commandId,
  };
  const key = hiddenEntryKey(entry);
  if (surfacePrefs.hiddenEntries.some((item) => hiddenEntryKey(item) === key)) {
    return { hiddenEntries: surfacePrefs.hiddenEntries };
  }
  return { hiddenEntries: [...surfacePrefs.hiddenEntries, entry] };
}

export function buildRestoreHiddenPatch(
  surfacePrefs: SpaceExtensionSurfaceHomePrefsT,
  target: SpaceExtensionHiddenEntryT,
): HomePrefsSurfaceUpdatePatch {
  const targetKey = hiddenEntryKey(target);
  return {
    hiddenEntries: surfacePrefs.hiddenEntries.filter((item) => hiddenEntryKey(item) !== targetKey),
  };
}

export function buildMoveGroupPatch(
  visibleGroups: readonly OrganizableGroup[],
  surfacePrefs: SpaceExtensionSurfaceHomePrefsT,
  placement: OrganizablePlacement,
  index: number,
  direction: 'up' | 'down',
): HomePrefsSurfaceUpdatePatch | null {
  const targetIndex = direction === 'up' ? index - 1 : index + 1;
  if (index < 0 || index >= visibleGroups.length) return null;
  if (targetIndex < 0 || targetIndex >= visibleGroups.length) return null;

  const reordered = [...visibleGroups];
  const moved = reordered[index]!;
  reordered[index] = reordered[targetIndex]!;
  reordered[targetIndex] = moved;

  const nextVisibleEntries: SpaceExtensionSectionOrderEntryT[] = reordered.map((grp) => ({
    installationId: grp.installationId,
    localId: grp.localId,
  }));
  const visibleKeySet = new Set(
    nextVisibleEntries.map((entry) => extensionGroupRankKey(entry.installationId, entry.localId)),
  );
  const preservedHiddenOrder = surfacePrefs.sectionOrder[placement].filter(
    (entry) => !visibleKeySet.has(extensionGroupRankKey(entry.installationId, entry.localId)),
  );

  return {
    sectionOrder: {
      ...surfacePrefs.sectionOrder,
      [placement]: [...nextVisibleEntries, ...preservedHiddenOrder],
    },
  };
}

export function buildMoveItemPatch(
  group: OrganizableGroup,
  surfacePrefs: SpaceExtensionSurfaceHomePrefsT,
  placement: OrganizablePlacement,
  itemIndex: number,
  direction: 'up' | 'down',
): HomePrefsSurfaceUpdatePatch | null {
  const targetIndex = direction === 'up' ? itemIndex - 1 : itemIndex + 1;
  if (itemIndex < 0 || itemIndex >= group.items.length) return null;
  if (targetIndex < 0 || targetIndex >= group.items.length) return null;

  const reordered = [...group.items];
  const moved = reordered[itemIndex]!;
  reordered[itemIndex] = reordered[targetIndex]!;
  reordered[targetIndex] = moved;

  const nextGroupItems: SpaceExtensionItemOrderEntryT[] = reordered.map((item) => ({
    installationId: item.installationId,
    localId: item.localId,
    commandId: item.commandId,
  }));
  const movedKeys = new Set(
    nextGroupItems.map((entry) =>
      extensionItemRankKey(entry.installationId, entry.localId, entry.commandId),
    ),
  );
  const otherEntries = surfacePrefs.itemOrder[placement].filter(
    (entry) =>
      !(entry.installationId === group.installationId && entry.localId === group.localId) ||
      !movedKeys.has(extensionItemRankKey(entry.installationId, entry.localId, entry.commandId)),
  );

  return {
    itemOrder: {
      ...surfacePrefs.itemOrder,
      [placement]: [...otherEntries, ...nextGroupItems],
    },
  };
}
