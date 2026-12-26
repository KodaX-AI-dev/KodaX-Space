import type {
  SpaceExtensionCommandActionT,
  SpaceExtensionCommandIconT,
  SpaceExtensionCommandT,
  SpaceExtensionSurfaceScopeT,
  SpaceExtensionT,
  SpaceExtensionUiCatalogEntryT,
  Surface,
} from '@kodax-space/space-ipc-schema';

export type ExtensionCommandPlacement =
  | 'composerQuickActions'
  | 'composerMenus'
  | 'commandPalette'
  | 'homeSections'
  | 'applicationMenus';

/** Controlled, revocable reference passed by any UI entrypoint and re-verified against live catalog. */
export interface ExtensionCommandRef {
  readonly installationId: string;
  readonly installedAt: number;
  readonly commandId: string;
  readonly surface: Surface;
  readonly placement?: ExtensionCommandPlacement;
  readonly expectedCatalogGeneration?: number;
}

export interface ResolvedExtensionCommand {
  readonly qualifiedId: string;
  readonly installationId: string;
  readonly extensionId: string;
  readonly extensionName: string;
  readonly installedAt: number;
  readonly commandId: string;
  readonly title: string;
  readonly description?: string;
  readonly icon?: SpaceExtensionCommandIconT;
  readonly action: SpaceExtensionCommandActionT;
}

export interface ExtensionCommandCatalogSource {
  readonly uiCatalog: readonly SpaceExtensionUiCatalogEntryT[];
  readonly extensions?: readonly SpaceExtensionT[];
  readonly error?: string | null;
  readonly generation?: number;
}

export type ExtensionCommandRejectionReason =
  | 'missing-catalog'
  | 'catalog-error'
  | 'stale-generation'
  | 'inactive-extension'
  | 'stale-installation'
  | 'missing-command'
  | 'surface-mismatch'
  | 'not-contributed'
  | 'invalid-action';

export type ExtensionCommandResolution =
  | { readonly ok: true; readonly command: ResolvedExtensionCommand }
  | { readonly ok: false; readonly reason: ExtensionCommandRejectionReason };

export type ExtensionCommandDispatchResult =
  | {
      readonly ok: true;
      readonly actionType: 'composer.insertText';
      readonly command: ResolvedExtensionCommand;
    }
  | {
      readonly ok: true;
      readonly actionType: 'composer.prepareSkill';
      readonly command: ResolvedExtensionCommand;
    }
  | { readonly ok: false; readonly reason: ExtensionCommandRejectionReason };

export type TextTemplateAction = Extract<
  SpaceExtensionCommandActionT,
  { readonly type: 'composer.insertText' }
>;

export type PrepareSkillAction = Extract<
  SpaceExtensionCommandActionT,
  { readonly type: 'composer.prepareSkill' }
>;

export type ValidatedExtensionAction = TextTemplateAction | PrepareSkillAction;

export function matchesExtensionSurface(
  scope: SpaceExtensionSurfaceScopeT | undefined,
  surface: Surface,
): boolean {
  return scope === undefined || scope.includes(surface);
}

export function sortUiCatalogEntries(
  uiCatalog: readonly SpaceExtensionUiCatalogEntryT[],
): readonly SpaceExtensionUiCatalogEntryT[] {
  return [...uiCatalog].sort(
    (a, b) =>
      a.firstInstalledAt - b.firstInstalledAt || a.extensionId.localeCompare(b.extensionId),
  );
}

export function isValidTextTemplateAction(action: unknown): action is TextTemplateAction {
  if (typeof action !== 'object' || action === null) return false;
  const candidate = action as { readonly type?: unknown; readonly text?: unknown };
  return (
    candidate.type === 'composer.insertText' &&
    typeof candidate.text === 'string' &&
    candidate.text.length > 0 &&
    !/^[/!]/.test(candidate.text.trimStart())
  );
}

export function isValidPrepareSkillAction(action: unknown): action is PrepareSkillAction {
  if (typeof action !== 'object' || action === null) return false;
  const candidate = action as {
    readonly type?: unknown;
    readonly text?: unknown;
    readonly target?: unknown;
  };
  if (candidate.type !== 'composer.prepareSkill' || typeof candidate.text !== 'string') return false;
  if (candidate.text.length === 0 || typeof candidate.target !== 'object' || candidate.target === null) {
    return false;
  }
  const target = candidate.target as {
    readonly kind?: unknown;
    readonly provider?: unknown;
    readonly key?: unknown;
  };
  return (
    target.kind === 'skill' &&
    typeof target.provider === 'string' &&
    target.provider.length > 0 &&
    typeof target.key === 'string' &&
    target.key.length > 0
  );
}

export function isSupportedExtensionCommandAction(
  action: unknown,
): action is ValidatedExtensionAction {
  return isValidTextTemplateAction(action) || isValidPrepareSkillAction(action);
}

export function toResolvedExtensionCommand(
  entry: SpaceExtensionUiCatalogEntryT,
  command: SpaceExtensionCommandT,
): ResolvedExtensionCommand {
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

export function projectEntryCommands(
  entry: SpaceExtensionUiCatalogEntryT,
  surface: Surface,
): ReadonlyMap<string, ResolvedExtensionCommand> {
  const commands = new Map<string, ResolvedExtensionCommand>();
  for (const command of entry.commands) {
    if (!matchesExtensionSurface(command.surfaces, surface)) continue;
    if (!isSupportedExtensionCommandAction(command.action)) continue;
    commands.set(command.id, toResolvedExtensionCommand(entry, command));
  }
  return commands;
}

export function toExtensionCommandRef(
  command: Pick<ResolvedExtensionCommand, 'installationId' | 'installedAt' | 'commandId'>,
  surface: Surface,
  placement?: ExtensionCommandPlacement,
  expectedCatalogGeneration?: number,
): ExtensionCommandRef {
  return {
    installationId: command.installationId,
    installedAt: command.installedAt,
    commandId: command.commandId,
    surface,
    ...(placement !== undefined ? { placement } : {}),
    ...(expectedCatalogGeneration !== undefined ? { expectedCatalogGeneration } : {}),
  };
}

export function isCommandContributedOnSurface(
  entry: SpaceExtensionUiCatalogEntryT,
  commandId: string,
  surface: Surface,
  placement?: ExtensionCommandPlacement,
): boolean {
  const {
    composerQuickActions,
    composerMenus,
    commandPalette,
    homeSections = [],
    applicationMenus = [],
  } = entry.contributes;
  const inQuickActions = () =>
    composerQuickActions.some(
      (item) => item.command === commandId && matchesExtensionSurface(item.surfaces, surface),
    );
  const inMenus = () =>
    composerMenus.some(
      (menu) => matchesExtensionSurface(menu.surfaces, surface) && menu.commands.includes(commandId),
    );
  const inPalette = () =>
    commandPalette.some(
      (item) => item.command === commandId && matchesExtensionSurface(item.surfaces, surface),
    );
  const inHomeSections = () =>
    homeSections.some(
      (section) =>
        matchesExtensionSurface(section.surfaces, surface) && section.commands.includes(commandId),
    );
  const inApplicationMenus = () =>
    applicationMenus.some(
      (menu) => matchesExtensionSurface(menu.surfaces, surface) && menu.commands.includes(commandId),
    );

  if (placement === 'composerQuickActions') return inQuickActions();
  if (placement === 'composerMenus') return inMenus();
  if (placement === 'commandPalette') return inPalette();
  if (placement === 'homeSections') return inHomeSections();
  if (placement === 'applicationMenus') return inApplicationMenus();
  return (
    inQuickActions() || inMenus() || inPalette() || inHomeSections() || inApplicationMenus()
  );
}

/** Re-verifies a controlled command reference against the live active catalog snapshot (fail closed). */
export function resolveActiveExtensionCommand(
  catalog: ExtensionCommandCatalogSource,
  ref: ExtensionCommandRef,
): ExtensionCommandResolution {
  if (typeof catalog.error === 'string' && catalog.error.length > 0) {
    return { ok: false, reason: 'catalog-error' };
  }
  if (
    ref.expectedCatalogGeneration !== undefined &&
    catalog.generation !== undefined &&
    ref.expectedCatalogGeneration !== catalog.generation
  ) {
    return { ok: false, reason: 'stale-generation' };
  }
  const listed = catalog.extensions?.find((item) => item.installationId === ref.installationId);
  if (listed) {
    if (listed.status ? listed.status !== 'active' : !listed.enabled) {
      return { ok: false, reason: 'inactive-extension' };
    }
    if (listed.installedAt !== ref.installedAt) {
      return { ok: false, reason: 'stale-installation' };
    }
  }
  const entry = catalog.uiCatalog.find(
    (item) => item.installationId === ref.installationId && item.installedAt === ref.installedAt,
  );
  if (!entry) return { ok: false, reason: 'stale-installation' };

  const command = entry.commands.find((item) => item.id === ref.commandId);
  if (!command) return { ok: false, reason: 'missing-command' };
  if (!matchesExtensionSurface(command.surfaces, ref.surface)) {
    return { ok: false, reason: 'surface-mismatch' };
  }
  if (!isCommandContributedOnSurface(entry, command.id, ref.surface, ref.placement)) {
    return { ok: false, reason: 'not-contributed' };
  }
  if (!isSupportedExtensionCommandAction(command.action)) {
    return { ok: false, reason: 'invalid-action' };
  }
  return { ok: true, command: toResolvedExtensionCommand(entry, command) };
}

export interface DispatchExtensionCommandOptions {
  readonly getCatalog: () => ExtensionCommandCatalogSource | null | undefined;
  readonly ref: ExtensionCommandRef;
  readonly onInsertTemplate: (text: string, command: ResolvedExtensionCommand) => void;
  readonly onPrepareSkill: (command: ResolvedExtensionCommand) => void;
  readonly onUnavailable?: (reason: ExtensionCommandRejectionReason) => void;
}

/** Shared command dispatch seam used across quick actions, menus, palette, and future home/app menus. */
export function dispatchExtensionCommand(
  options: DispatchExtensionCommandOptions,
): ExtensionCommandDispatchResult {
  const catalog = options.getCatalog();
  if (!catalog) {
    options.onUnavailable?.('missing-catalog');
    return { ok: false, reason: 'missing-catalog' };
  }
  const resolved = resolveActiveExtensionCommand(catalog, options.ref);
  if (!resolved.ok) {
    options.onUnavailable?.(resolved.reason);
    return resolved;
  }
  const { command } = resolved;
  if (isValidTextTemplateAction(command.action)) {
    options.onInsertTemplate(command.action.text, command);
    return { ok: true, actionType: 'composer.insertText', command };
  }
  if (isValidPrepareSkillAction(command.action)) {
    options.onPrepareSkill(command);
    return { ok: true, actionType: 'composer.prepareSkill', command };
  }
  options.onUnavailable?.('invalid-action');
  return { ok: false, reason: 'invalid-action' };
}
