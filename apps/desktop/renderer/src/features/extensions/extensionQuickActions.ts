import type {
  SpaceExtensionCommandIconT,
  SpaceExtensionCommandT,
  SpaceExtensionSurfaceScopeT,
  SpaceExtensionUiCatalogEntryT,
  Surface,
} from '@kodax-space/space-ipc-schema';
import type { CommandItem } from '../../shell/commandSources.js';

export const DEFAULT_MAX_VISIBLE_QUICK_ACTIONS = 4;

/** Dynamically scales visible primary quick-action count for narrow panes so overflow folds cleanly into More. */
export function computeVisibleQuickActionCount(
  containerWidthPx: number | null,
  maxVisible = DEFAULT_MAX_VISIBLE_QUICK_ACTIONS,
): number {
  const cap = Math.max(0, maxVisible);
  if (containerWidthPx === null || !Number.isFinite(containerWidthPx) || containerWidthPx <= 0) {
    return cap;
  }
  if (containerWidthPx >= 520) return Math.min(4, cap);
  if (containerWidthPx >= 380) return Math.min(3, cap);
  if (containerWidthPx >= 260) return Math.min(2, cap);
  if (containerWidthPx >= 160) return Math.min(1, cap);
  return 0;
}

export interface ProjectedQuickAction {
  readonly qualifiedId: string;
  readonly installationId: string;
  readonly extensionId: string;
  readonly extensionName: string;
  readonly installedAt: number;
  readonly commandId: string;
  readonly title: string;
  readonly description?: string;
  readonly icon?: SpaceExtensionCommandIconT;
  readonly action: SpaceExtensionCommandT['action'];
}

export interface ProjectedQuickActionMenu {
  readonly qualifiedId: string;
  readonly extensionId: string;
  readonly extensionName: string;
  readonly title: string;
  readonly commands: readonly ProjectedQuickAction[];
}

export interface QuickActionsProjection {
  readonly hasAny: boolean;
  readonly primaryActions: readonly ProjectedQuickAction[];
  readonly overflowActions: readonly ProjectedQuickAction[];
  readonly menus: readonly ProjectedQuickActionMenu[];
}

export type DraftTemplateInsertionResult =
  | { readonly kind: 'blocked-slash' }
  | { readonly kind: 'inserted'; readonly nextValue: string; readonly caretPos: number };

function matchesSurface(
  scope: SpaceExtensionSurfaceScopeT | undefined,
  surface: Surface,
): boolean {
  return scope === undefined || scope.includes(surface);
}

function toProjectedAction(
  entry: SpaceExtensionUiCatalogEntryT,
  command: SpaceExtensionCommandT,
): ProjectedQuickAction {
  return {
    qualifiedId: `${entry.extensionId}:${command.id}`,
    installationId: entry.installationId,
    extensionId: entry.extensionId,
    extensionName: entry.extensionName,
    installedAt: entry.installedAt,
    commandId: command.id,
    title: command.title,
    ...(command.description ? { description: command.description } : {}),
    ...(command.icon ? { icon: command.icon } : {}),
    action: command.action,
  };
}

function isTextTemplate(action: SpaceExtensionCommandT['action']): boolean {
  return action?.type === 'composer.insertText' && typeof action.text === 'string';
}

function projectCommands(
  entry: SpaceExtensionUiCatalogEntryT,
  surface: Surface,
): ReadonlyMap<string, ProjectedQuickAction> {
  const commands = new Map<string, ProjectedQuickAction>();
  for (const command of entry.commands) {
    if (!matchesSurface(command.surfaces, surface)) continue;
    if (!isTextTemplate(command.action) && command.action?.type !== 'composer.prepareSkill') continue;
    commands.set(command.id, toProjectedAction(entry, command));
  }
  return commands;
}

export function triggerQuickAction(
  command: ProjectedQuickAction,
  onInsertTemplate: (text: string, command: ProjectedQuickAction) => void,
): boolean {
  if (!isTextTemplate(command.action)) return false;
  onInsertTemplate(command.action.text, command);
  return true;
}

export function projectQuickActions(
  uiCatalog: readonly SpaceExtensionUiCatalogEntryT[],
  surface: Surface,
  maxVisible = DEFAULT_MAX_VISIBLE_QUICK_ACTIONS,
): QuickActionsProjection {
  const sorted = [...uiCatalog].sort(
    (a, b) =>
      a.firstInstalledAt - b.firstInstalledAt || a.extensionId.localeCompare(b.extensionId),
  );

  const allQuickActions: ProjectedQuickAction[] = [];
  const menus: ProjectedQuickActionMenu[] = [];

  for (const entry of sorted) {
    const commandMap = projectCommands(entry, surface);

    for (const contrib of entry.contributes.composerQuickActions) {
      const cmd = commandMap.get(contrib.command);
      if (cmd && matchesSurface(contrib.surfaces, surface)) allQuickActions.push(cmd);
    }

    for (const menu of entry.contributes.composerMenus) {
      if (!matchesSurface(menu.surfaces, surface)) continue;
      const menuCommands: ProjectedQuickAction[] = [];
      for (const cmdId of menu.commands) {
        const cmd = commandMap.get(cmdId);
        if (cmd) menuCommands.push(cmd);
      }
      if (menuCommands.length > 0) {
        menus.push({
          qualifiedId: `${entry.extensionId}:${menu.id}`,
          extensionId: entry.extensionId,
          extensionName: entry.extensionName,
          title: menu.title,
          commands: menuCommands,
        });
      }
    }
  }

  const limit = Math.max(0, maxVisible);
  const primaryActions = allQuickActions.slice(0, limit);
  const overflowActions = allQuickActions.slice(limit);

  return {
    hasAny: allQuickActions.length > 0 || menus.length > 0,
    primaryActions,
    overflowActions,
    menus,
  };
}

/**
 * Non-destructive draft template insertion:
 * - Blocks when the current composer draft starts with '/' (active slash command).
 * - Never overwrites highlighted user text: inserts after selectionEnd instead.
 * - Inserts cleanly with newline separation when adjacent to non-whitespace draft text.
 */
export function applyDraftTemplateInsertion(
  currentValue: string,
  selectionStart: number,
  selectionEnd: number,
  templateText: string,
): DraftTemplateInsertionResult {
  if (currentValue.trimStart().startsWith('/')) {
    return { kind: 'blocked-slash' };
  }
  const safeStart = Math.max(0, Math.min(selectionStart, currentValue.length));
  const safeEnd = Math.max(safeStart, Math.min(selectionEnd, currentValue.length));
  // Preserve highlighted text by inserting immediately after selectionEnd (never overwriting it).
  const insertAt = safeStart !== safeEnd ? safeEnd : safeStart;
  const before = currentValue.slice(0, insertAt);
  const after = currentValue.slice(insertAt);
  const needsLeadingBreak = before.length > 0 && !/[\s\n]$/.test(before);
  const needsTrailingBreak = after.length > 0 && !/^[\s\n]/.test(after) && !/[\s\n]$/.test(templateText);
  const prefix = needsLeadingBreak ? '\n' : '';
  const suffix = needsTrailingBreak ? '\n' : '';
  const inserted = `${prefix}${templateText}${suffix}`;
  const nextValue = `${before}${inserted}${after}`;
  const caretPos = before.length + prefix.length + templateText.length;
  return { kind: 'inserted', nextValue, caretPos };
}

export interface BuildExtensionPaletteCommandsOptions {
  readonly uiCatalog: readonly SpaceExtensionUiCatalogEntryT[];
  readonly surface: Surface;
  readonly isStillActive: (installationId: string, installedAt: number) => boolean;
  readonly onInsertTemplate: (text: string) => void;
  readonly skillDetail: (command: ProjectedQuickAction) => string;
  readonly onPrepareSkill: (command: ProjectedQuickAction) => void;
  readonly onUnavailable: (reason?: string) => void;
  readonly close: () => void;
}

export function buildExtensionPaletteCommands(
  options: BuildExtensionPaletteCommandsOptions,
): readonly CommandItem[] {
  const sorted = [...options.uiCatalog].sort(
    (a, b) =>
      a.firstInstalledAt - b.firstInstalledAt || a.extensionId.localeCompare(b.extensionId),
  );

  const items: CommandItem[] = [];
  for (const entry of sorted) {
    const commandMap = projectCommands(entry, options.surface);
    for (const contrib of entry.contributes.commandPalette) {
      const cmd = commandMap.get(contrib.command);
      if (!cmd || !matchesSurface(contrib.surfaces, options.surface)) continue;
      const { qualifiedId } = cmd;
      const skill = cmd.action.type === 'composer.prepareSkill';
      const detail = skill ? options.skillDetail(cmd) : cmd.description;
      const hint = detail ? `${entry.extensionName} · ${detail}` : entry.extensionName;
      items.push({
        id: `extension:${qualifiedId}`,
        kind: 'extension',
        label: cmd.title,
        hint,
        searchText:
          `${cmd.title} ${cmd.description ?? ''} ${entry.extensionName} ${qualifiedId}`.trim(),
        onPick: () => {
          options.close();
          if (!options.isStillActive(entry.installationId, entry.installedAt))
            return options.onUnavailable();
          if (skill) return options.onPrepareSkill(cmd);
          if (!triggerQuickAction(cmd, options.onInsertTemplate)) options.onUnavailable();
        },
      });
    }
  }
  return items;
}
