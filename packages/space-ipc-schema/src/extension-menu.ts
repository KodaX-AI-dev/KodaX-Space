import type {
  SpaceExtensionCommandActionT,
  SpaceExtensionHiddenEntryT,
  SpaceExtensionItemOrderEntryT,
  SpaceExtensionSectionOrderEntryT,
  SpaceExtensionSurfaceHomePrefsT,
  SpaceExtensionSurfaceScopeT,
  SpaceExtensionUiCatalogEntryT,
} from './channels/space-extension.js';
import type { Surface } from './channels/session.js';
import type { SupportedLocaleT } from './channels/settings.js';

export const MAX_TOP_LEVEL_EXTENSION_MENU_SOURCES = 8;

export interface ExtensionMenuCommandItem {
  readonly installationId: string;
  readonly extensionId: string;
  readonly extensionName: string;
  readonly installedAt: number;
  readonly commandId: string;
  readonly title: string;
  readonly description?: string;
  readonly actionType: SpaceExtensionCommandActionT['type'];
  readonly enabled: boolean;
}

export interface ExtensionMenuSubGroup {
  readonly id: string;
  readonly title: string;
  readonly items: readonly ExtensionMenuCommandItem[];
}

export interface ExtensionMenuSourceGroup {
  readonly installationId: string;
  readonly extensionId: string;
  readonly extensionName: string;
  readonly firstInstalledAt: number;
  readonly installedAt: number;
  readonly displayLabel: string;
  readonly groups: readonly ExtensionMenuSubGroup[];
}

export interface ExtensionMenuModel {
  readonly label: string;
  readonly overflowLabel: string;
  readonly eligible: boolean;
  readonly surface: Surface;
  readonly primarySources: readonly ExtensionMenuSourceGroup[];
  readonly overflowSources: readonly ExtensionMenuSourceGroup[];
}

export interface BuildExtensionMenuModelOptions {
  readonly uiCatalog: readonly SpaceExtensionUiCatalogEntryT[];
  readonly surface: Surface;
  readonly eligible: boolean;
  readonly locale: SupportedLocaleT;
  readonly surfacePrefs?: SpaceExtensionSurfaceHomePrefsT | null;
}

function matchesSurface(scope: SpaceExtensionSurfaceScopeT | undefined, surface: Surface): boolean {
  return scope === undefined || scope.includes(surface);
}

export function extensionGroupRankKey(installationId: string, localId: string): string {
  return `${installationId}:${localId}`;
}

export function extensionItemRankKey(
  installationId: string,
  localId: string,
  commandId: string,
): string {
  return `${installationId}:${localId}:${commandId}`;
}

function buildHiddenMenuSets(hiddenEntries: readonly SpaceExtensionHiddenEntryT[] | undefined): {
  readonly hiddenGroups: ReadonlySet<string>;
  readonly hiddenItems: ReadonlySet<string>;
} {
  const hiddenGroups = new Set<string>();
  const hiddenItems = new Set<string>();
  if (!hiddenEntries) return { hiddenGroups, hiddenItems };
  for (const entry of hiddenEntries) {
    if (entry.placement !== 'applicationMenus') continue;
    if (entry.contributionKind === 'menuGroup') {
      hiddenGroups.add(extensionGroupRankKey(entry.installationId, entry.localId));
    } else if (entry.contributionKind === 'menuItem' && entry.commandId) {
      hiddenItems.add(extensionItemRankKey(entry.installationId, entry.localId, entry.commandId));
    }
  }
  return { hiddenGroups, hiddenItems };
}

export function buildGroupOrderIndex(
  order: readonly SpaceExtensionSectionOrderEntryT[] | undefined,
): ReadonlyMap<string, number> {
  const index = new Map<string, number>();
  if (!order) return index;
  order.forEach((entry, idx) => {
    const key = extensionGroupRankKey(entry.installationId, entry.localId);
    if (!index.has(key)) index.set(key, idx);
  });
  return index;
}

export function buildItemOrderIndex(
  order: readonly SpaceExtensionItemOrderEntryT[] | undefined,
): ReadonlyMap<string, number> {
  const index = new Map<string, number>();
  if (!order) return index;
  order.forEach((entry, idx) => {
    const key = extensionItemRankKey(entry.installationId, entry.localId, entry.commandId);
    if (!index.has(key)) index.set(key, idx);
  });
  return index;
}

export function sortByUserRank<T>(
  items: readonly T[],
  getRank: (item: T) => number | undefined,
): T[] {
  return items
    .map((item, fallbackIndex) => ({
      item,
      rank: getRank(item),
      fallbackIndex,
    }))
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

/** Escapes `&` mnemonics so OS menus render extension labels strictly as plain text. */
export function escapeNativeMenuLabel(label: string): string {
  return label.replace(/&/g, '&&');
}

/**
 * Pure visibility check shared by main-process native dispatch and renderer titlebar/native guards.
 * Enforces minimalMode > hiddenEntries > live active catalog.
 */
export function isApplicationMenuCommandVisible(
  uiCatalog: readonly SpaceExtensionUiCatalogEntryT[],
  installationId: string,
  installedAt: number,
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
  if (!command || !matchesSurface(command.surfaces, surface)) return false;

  const { hiddenGroups, hiddenItems } = buildHiddenMenuSets(surfacePrefs?.hiddenEntries);
  return (entry.contributes.applicationMenus ?? []).some((group) => {
    if (!matchesSurface(group.surfaces, surface)) return false;
    if (!group.commands.includes(commandId)) return false;
    if (hiddenGroups.has(extensionGroupRankKey(installationId, group.id))) return false;
    if (hiddenItems.has(extensionItemRankKey(installationId, group.id, commandId))) return false;
    return true;
  });
}

/**
 * Pure, deterministic application menu projection shared by macOS native menus and
 * non-macOS titlebar menus. Returns `null` when minimalMode is enabled or zero visible items exist.
 * Precedence: minimalMode > hiddenEntries > user order > pack declaration order.
 */
export function buildExtensionMenuModel(
  options: BuildExtensionMenuModelOptions,
): ExtensionMenuModel | null {
  const { uiCatalog, surface, eligible, locale, surfacePrefs } = options;
  if (surfacePrefs?.minimalMode) return null;

  const { hiddenGroups, hiddenItems } = buildHiddenMenuSets(surfacePrefs?.hiddenEntries);
  const groupRankMap = buildGroupOrderIndex(surfacePrefs?.sectionOrder.applicationMenus);
  const itemRankMap = buildItemOrderIndex(surfacePrefs?.itemOrder.applicationMenus);

  const sorted = [...uiCatalog].sort(
    (a, b) =>
      a.firstInstalledAt - b.firstInstalledAt || a.extensionId.localeCompare(b.extensionId),
  );

  const rawSources: Array<Omit<ExtensionMenuSourceGroup, 'displayLabel'>> = [];
  for (const entry of sorted) {
    const declaredMenus = entry.contributes.applicationMenus ?? [];
    if (declaredMenus.length === 0) continue;
    const commandById = new Map(entry.commands.map((cmd) => [cmd.id, cmd]));
    const visibleGroups: ExtensionMenuSubGroup[] = [];

    for (const menuGroup of declaredMenus) {
      if (!matchesSurface(menuGroup.surfaces, surface)) continue;
      if (hiddenGroups.has(extensionGroupRankKey(entry.installationId, menuGroup.id))) continue;

      const items: ExtensionMenuCommandItem[] = [];
      for (const commandId of menuGroup.commands) {
        if (hiddenItems.has(extensionItemRankKey(entry.installationId, menuGroup.id, commandId))) continue;
        const command = commandById.get(commandId);
        if (!command || !matchesSurface(command.surfaces, surface)) continue;
        items.push({
          installationId: entry.installationId,
          extensionId: entry.extensionId,
          extensionName: entry.extensionName,
          installedAt: entry.installedAt,
          commandId: command.id,
          title: command.title,
          ...(command.description ? { description: command.description } : {}),
          actionType: command.action.type,
          enabled: eligible,
        });
      }
      if (items.length > 0) {
        const orderedItems = sortByUserRank(items, (item) =>
          itemRankMap.get(extensionItemRankKey(entry.installationId, menuGroup.id, item.commandId)),
        );
        visibleGroups.push({ id: menuGroup.id, title: menuGroup.title, items: orderedItems });
      }
    }

    if (visibleGroups.length > 0) {
      const orderedGroups = sortByUserRank(visibleGroups, (group) =>
        groupRankMap.get(extensionGroupRankKey(entry.installationId, group.id)),
      );
      rawSources.push({
        installationId: entry.installationId,
        extensionId: entry.extensionId,
        extensionName: entry.extensionName,
        firstInstalledAt: entry.firstInstalledAt,
        installedAt: entry.installedAt,
        groups: orderedGroups,
      });
    }
  }

  if (rawSources.length === 0) return null;

  const orderedSources = sortByUserRank(rawSources, (source) => {
    let best: number | undefined;
    for (const group of source.groups) {
      const rank = groupRankMap.get(extensionGroupRankKey(source.installationId, group.id));
      if (rank !== undefined && (best === undefined || rank < best)) {
        best = rank;
      }
    }
    return best;
  });

  const nameCounts = new Map<string, number>();
  for (const source of orderedSources) {
    nameCounts.set(source.extensionName, (nameCounts.get(source.extensionName) ?? 0) + 1);
  }

  const sources: ExtensionMenuSourceGroup[] = orderedSources.map((source) => ({
    ...source,
    displayLabel:
      (nameCounts.get(source.extensionName) ?? 0) > 1
        ? `${source.extensionName} (${source.extensionId})`
        : source.extensionName,
  }));

  return {
    label: locale === 'zh-CN' ? '扩展' : 'Extensions',
    overflowLabel: locale === 'zh-CN' ? '更多扩展' : 'More Extensions',
    eligible,
    surface,
    primarySources: sources.slice(0, MAX_TOP_LEVEL_EXTENSION_MENU_SOURCES),
    overflowSources: sources.slice(MAX_TOP_LEVEL_EXTENSION_MENU_SOURCES),
  };
}
