import type {
  SpaceExtensionHiddenEntryT,
  SpaceExtensionSurfaceHomePrefsT,
  SpaceExtensionUiCatalogEntryT,
  Surface,
} from '@kodax-space/space-ipc-schema';
import type { CommandItem } from '../../shell/commandSources.js';
import {
  dispatchExtensionCommand,
  isValidTextTemplateAction,
  matchesExtensionSurface,
  projectEntryCommands,
  sortUiCatalogEntries,
  toExtensionCommandRef,
  type ExtensionCommandCatalogSource,
  type ResolvedExtensionCommand,
} from './extensionCommands.js';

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

export type ProjectedQuickAction = ResolvedExtensionCommand;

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

export function triggerQuickAction(
  command: ProjectedQuickAction,
  onInsertTemplate: (text: string, command: ProjectedQuickAction) => void,
): boolean {
  if (!isValidTextTemplateAction(command.action)) return false;
  onInsertTemplate(command.action.text, command);
  return true;
}

function isQuickActionHidden(
  hiddenEntries: readonly SpaceExtensionHiddenEntryT[] | undefined,
  installationId: string,
  commandId: string,
): boolean {
  if (!hiddenEntries) return false;
  return hiddenEntries.some(
    (entry) =>
      entry.placement === 'composerQuickActions' &&
      entry.installationId === installationId &&
      entry.commandId === commandId,
  );
}

function isComposerMenuGroupHidden(
  hiddenEntries: readonly SpaceExtensionHiddenEntryT[] | undefined,
  installationId: string,
  menuId: string,
): boolean {
  if (!hiddenEntries) return false;
  return hiddenEntries.some(
    (entry) =>
      entry.placement === 'composerMenus' &&
      entry.contributionKind === 'menuGroup' &&
      entry.installationId === installationId &&
      entry.localId === menuId,
  );
}

function isComposerMenuItemHidden(
  hiddenEntries: readonly SpaceExtensionHiddenEntryT[] | undefined,
  installationId: string,
  menuId: string,
  commandId: string,
): boolean {
  if (!hiddenEntries) return false;
  return hiddenEntries.some(
    (entry) =>
      entry.placement === 'composerMenus' &&
      entry.contributionKind === 'menuItem' &&
      entry.installationId === installationId &&
      entry.localId === menuId &&
      entry.commandId === commandId,
  );
}

function isPaletteCommandHidden(
  hiddenEntries: readonly SpaceExtensionHiddenEntryT[] | undefined,
  installationId: string,
  commandId: string,
): boolean {
  if (!hiddenEntries) return false;
  return hiddenEntries.some(
    (entry) =>
      entry.placement === 'commandPalette' &&
      entry.installationId === installationId &&
      entry.commandId === commandId,
  );
}

export function projectQuickActions(
  uiCatalog: readonly SpaceExtensionUiCatalogEntryT[],
  surface: Surface,
  maxVisible = DEFAULT_MAX_VISIBLE_QUICK_ACTIONS,
  surfacePrefs?: SpaceExtensionSurfaceHomePrefsT | null,
): QuickActionsProjection {
  if (surfacePrefs?.minimalMode) {
    return {
      hasAny: false,
      primaryActions: [],
      overflowActions: [],
      menus: [],
    };
  }
  const hiddenEntries = surfacePrefs?.hiddenEntries;
  const sorted = sortUiCatalogEntries(uiCatalog);

  const allQuickActions: ProjectedQuickAction[] = [];
  const menus: ProjectedQuickActionMenu[] = [];

  for (const entry of sorted) {
    const commandMap = projectEntryCommands(entry, surface);

    for (const contrib of entry.contributes.composerQuickActions) {
      if (isQuickActionHidden(hiddenEntries, entry.installationId, contrib.command)) continue;
      const cmd = commandMap.get(contrib.command);
      if (cmd && matchesExtensionSurface(contrib.surfaces, surface)) allQuickActions.push(cmd);
    }

    for (const menu of entry.contributes.composerMenus) {
      if (!matchesExtensionSurface(menu.surfaces, surface)) continue;
      if (isComposerMenuGroupHidden(hiddenEntries, entry.installationId, menu.id)) continue;
      const menuCommands: ProjectedQuickAction[] = [];
      for (const cmdId of menu.commands) {
        if (isComposerMenuItemHidden(hiddenEntries, entry.installationId, menu.id, cmdId)) continue;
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
  const needsTrailingBreak =
    after.length > 0 && !/^[\s\n]/.test(after) && !/[\s\n]$/.test(templateText);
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
  readonly surfacePrefs?: SpaceExtensionSurfaceHomePrefsT | null;
  readonly getLiveSurfacePrefs?: () => SpaceExtensionSurfaceHomePrefsT | null | undefined;
  readonly getLiveCatalog?: () => ExtensionCommandCatalogSource | null | undefined;
  readonly isStillActive?: (installationId: string, installedAt: number) => boolean;
  readonly onInsertTemplate: (text: string) => void;
  readonly skillDetail: (command: ProjectedQuickAction) => string;
  readonly onPrepareSkill: (command: ProjectedQuickAction) => void;
  readonly onUnavailable: () => void;
  readonly close: () => void;
}

export function buildExtensionPaletteCommands(
  options: BuildExtensionPaletteCommandsOptions,
): readonly CommandItem[] {
  if (options.surfacePrefs?.minimalMode) return [];
  const hiddenEntries = options.surfacePrefs?.hiddenEntries;
  const sorted = sortUiCatalogEntries(options.uiCatalog);

  const items: CommandItem[] = [];
  for (const entry of sorted) {
    const commandMap = projectEntryCommands(entry, options.surface);
    for (const contrib of entry.contributes.commandPalette) {
      if (isPaletteCommandHidden(hiddenEntries, entry.installationId, contrib.command)) continue;
      const cmd = commandMap.get(contrib.command);
      if (!cmd || !matchesExtensionSurface(contrib.surfaces, options.surface)) continue;
      const { qualifiedId } = cmd;
      const skill = cmd.action.type === 'composer.prepareSkill';
      const detail = skill ? options.skillDetail(cmd) : cmd.description;
      const hint = detail ? `${entry.extensionName} · ${detail}` : entry.extensionName;
      const ref = toExtensionCommandRef(cmd, options.surface, 'commandPalette');
      items.push({
        id: `extension:${qualifiedId}`,
        kind: 'extension',
        label: cmd.title,
        hint,
        searchText:
          `${cmd.title} ${cmd.description ?? ''} ${entry.extensionName} ${qualifiedId}`.trim(),
        onPick: () => {
          options.close();
          const livePrefs = options.getLiveSurfacePrefs?.();
          if (
            livePrefs?.minimalMode ||
            isPaletteCommandHidden(livePrefs?.hiddenEntries, entry.installationId, contrib.command)
          ) {
            options.onUnavailable();
            return;
          }
          if (
            options.isStillActive &&
            !options.isStillActive(entry.installationId, entry.installedAt)
          ) {
            options.onUnavailable();
            return;
          }
          dispatchExtensionCommand({
            getCatalog: () =>
              options.getLiveCatalog ? options.getLiveCatalog() : { uiCatalog: options.uiCatalog },
            ref,
            onInsertTemplate: (text) => options.onInsertTemplate(text),
            onPrepareSkill: (resolved) => options.onPrepareSkill(resolved),
            onUnavailable: () => options.onUnavailable(),
          });
        },
      });
    }
  }
  return items;
}
