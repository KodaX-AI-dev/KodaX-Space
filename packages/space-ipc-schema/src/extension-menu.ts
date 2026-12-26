import type {
  SpaceExtensionCommandActionT,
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
}

function matchesSurface(scope: SpaceExtensionSurfaceScopeT | undefined, surface: Surface): boolean {
  return scope === undefined || scope.includes(surface);
}

/** Escapes `&` mnemonics so OS menus render extension labels strictly as plain text. */
export function escapeNativeMenuLabel(label: string): string {
  return label.replace(/&/g, '&&');
}

/**
 * Pure, deterministic application menu projection shared by macOS native menus and
 * non-macOS titlebar menus. Returns `null` when zero active menu items exist on `surface`.
 */
export function buildExtensionMenuModel(
  options: BuildExtensionMenuModelOptions,
): ExtensionMenuModel | null {
  const { uiCatalog, surface, eligible, locale } = options;
  const sorted = [...uiCatalog].sort(
    (a, b) =>
      a.firstInstalledAt - b.firstInstalledAt || a.extensionId.localeCompare(b.extensionId),
  );

  const rawSources: Array<Omit<ExtensionMenuSourceGroup, 'displayLabel'>> = [];
  for (const entry of sorted) {
    const declaredMenus = entry.contributes.applicationMenus ?? [];
    if (declaredMenus.length === 0) continue;
    const commandById = new Map(entry.commands.map((cmd) => [cmd.id, cmd]));
    const groups: ExtensionMenuSubGroup[] = [];

    for (const menuGroup of declaredMenus) {
      if (!matchesSurface(menuGroup.surfaces, surface)) continue;
      const items: ExtensionMenuCommandItem[] = [];
      for (const commandId of menuGroup.commands) {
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
        groups.push({ id: menuGroup.id, title: menuGroup.title, items });
      }
    }

    if (groups.length > 0) {
      rawSources.push({
        installationId: entry.installationId,
        extensionId: entry.extensionId,
        extensionName: entry.extensionName,
        firstInstalledAt: entry.firstInstalledAt,
        installedAt: entry.installedAt,
        groups,
      });
    }
  }

  if (rawSources.length === 0) return null;

  const nameCounts = new Map<string, number>();
  for (const source of rawSources) {
    nameCounts.set(source.extensionName, (nameCounts.get(source.extensionName) ?? 0) + 1);
  }

  const sources: ExtensionMenuSourceGroup[] = rawSources.map((source) => ({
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
