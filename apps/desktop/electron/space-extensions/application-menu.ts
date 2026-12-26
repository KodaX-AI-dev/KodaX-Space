import { randomUUID } from 'node:crypto';
import type { MenuItemConstructorOptions } from 'electron';
import {
  buildExtensionMenuModel,
  escapeNativeMenuLabel,
  extensionMenuDispatchChannel,
  isApplicationMenuCommandVisible,
  type ExtensionMenuCommandItem,
  type ExtensionMenuContextUpdateInputT,
  type ExtensionMenuDispatchPayloadT,
  type ExtensionMenuSourceGroup,
  type SpaceExtensionHomePrefsSnapshotT,
  type SpaceExtensionSurfaceHomePrefsT,
  type SpaceExtensionUiCatalogEntryT,
  type SupportedLocaleT,
  type Surface,
} from '@kodax-space/space-ipc-schema';
import { getDiagnosticsLogger } from '../diagnostics/runtime.js';

export {
  MAX_TOP_LEVEL_EXTENSION_MENU_SOURCES,
  buildExtensionMenuModel,
  escapeNativeMenuLabel,
  type BuildExtensionMenuModelOptions,
  type ExtensionMenuCommandItem,
  type ExtensionMenuModel,
  type ExtensionMenuSourceGroup,
  type ExtensionMenuSubGroup,
} from '@kodax-space/space-ipc-schema';

export interface ExtensionMenuWindowContext {
  readonly webContentsId: number;
  readonly contextGeneration: number;
  readonly surface: Surface;
  readonly eligible: boolean;
  readonly sessionId: string | null;
  readonly projectRoot: string | null;
}

export interface DispatchTargetFrame {
  readonly send: (channel: string, payload: unknown) => void;
}

export interface DispatchTargetWebContents {
  readonly id: number;
  readonly isDestroyed: () => boolean;
  readonly mainFrame?: DispatchTargetFrame | null;
  readonly send: (channel: string, payload: unknown) => void;
}

export interface ExtensionMenuCommandSelection {
  readonly menuRevision: number;
  readonly installationId: string;
  readonly installedAt: number;
  readonly commandId: string;
}

export type ExtensionMenuDispatchResult =
  | {
      readonly dispatched: true;
      readonly dispatchId: string;
      readonly targetWebContentsId: number;
      readonly payload: ExtensionMenuDispatchPayloadT;
    }
  | {
      readonly dispatched: false;
      readonly reason:
        | 'no-focused-window'
        | 'ineligible-window'
        | 'missing-context'
        | 'ineligible-context'
        | 'stale-revision'
        | 'inactive-command'
        | 'hidden-command'
        | 'minimal-mode'
        | 'focus-changed-during-verify';
    };

export interface ExtensionMenuUpdateResult {
  readonly accepted: boolean;
  readonly menuRevision: number;
  readonly changed: boolean;
}

function sameWindowContext(
  a: ExtensionMenuWindowContext,
  b: ExtensionMenuContextUpdateInputT,
): boolean {
  return (
    a.contextGeneration === b.contextGeneration &&
    a.surface === b.surface &&
    a.eligible === b.eligible &&
    a.sessionId === b.sessionId &&
    a.projectRoot === b.projectRoot
  );
}

function isCommandActiveInApplicationMenus(
  uiCatalog: readonly SpaceExtensionUiCatalogEntryT[],
  installationId: string,
  installedAt: number,
  commandId: string,
  surface: Surface,
): boolean {
  const entry = uiCatalog.find(
    (item) => item.installationId === installationId && item.installedAt === installedAt,
  );
  if (!entry) return false;
  const command = entry.commands.find((cmd) => cmd.id === commandId);
  if (!command) return false;
  if (command.surfaces && !command.surfaces.includes(surface)) return false;
  return (entry.contributes.applicationMenus ?? []).some(
    (group) =>
      (group.surfaces === undefined || group.surfaces.includes(surface)) &&
      group.commands.includes(commandId),
  );
}

/**
 * Main-process authority tracking eligible primary windows, monotonic context generations,
 * and monotonic menu revisions. Never trusts renderer-supplied window IDs or arbitrary actions.
 */
export class ExtensionMenuTargetRegistry {
  private readonly eligibleMainWindows = new Set<number>();
  private readonly contexts = new Map<number, ExtensionMenuWindowContext>();
  private focusedWebContentsId: number | null = null;
  private revision = 1;

  get menuRevision(): number {
    return this.revision;
  }

  get focusedMainWindowId(): number | null {
    return this.focusedWebContentsId;
  }

  registerMainWindow(webContentsId: number): void {
    this.eligibleMainWindows.add(webContentsId);
  }

  unregisterMainWindow(webContentsId: number): void {
    const removed = this.eligibleMainWindows.delete(webContentsId);
    const hadContext = this.contexts.delete(webContentsId);
    if (this.focusedWebContentsId === webContentsId) {
      this.focusedWebContentsId = null;
    }
    if (removed || hadContext) this.revision += 1;
  }

  clearWindowContext(webContentsId: number): boolean {
    if (!this.eligibleMainWindows.has(webContentsId)) return false;
    this.contexts.delete(webContentsId);
    this.revision += 1;
    return true;
  }

  isEligibleMainWindow(webContentsId: number): boolean {
    return this.eligibleMainWindows.has(webContentsId);
  }

  setFocusedWindow(webContentsId: number | null): boolean {
    const next =
      webContentsId !== null && this.eligibleMainWindows.has(webContentsId) ? webContentsId : null;
    if (next === this.focusedWebContentsId) return false;
    this.focusedWebContentsId = next;
    this.revision += 1;
    return true;
  }

  bumpMenuRevision(): number {
    this.revision += 1;
    return this.revision;
  }

  getWindowContext(webContentsId: number): ExtensionMenuWindowContext | undefined {
    return this.contexts.get(webContentsId);
  }

  getActiveContext(focusedOverride?: number | null): ExtensionMenuWindowContext | null {
    const targetId = focusedOverride !== undefined ? focusedOverride : this.focusedWebContentsId;
    if (targetId === null || !this.eligibleMainWindows.has(targetId)) return null;
    return this.contexts.get(targetId) ?? null;
  }

  updateContext(
    webContentsId: number,
    input: ExtensionMenuContextUpdateInputT,
  ): ExtensionMenuUpdateResult {
    if (!this.eligibleMainWindows.has(webContentsId)) {
      return { accepted: false, menuRevision: this.revision, changed: false };
    }
    const previous = this.contexts.get(webContentsId);
    if (previous) {
      if (input.contextGeneration < previous.contextGeneration) {
        return { accepted: false, menuRevision: this.revision, changed: false };
      }
      if (sameWindowContext(previous, input)) {
        return { accepted: true, menuRevision: this.revision, changed: false };
      }
    }
    this.contexts.set(webContentsId, {
      webContentsId,
      contextGeneration: input.contextGeneration,
      surface: input.surface,
      eligible: input.eligible,
      sessionId: input.sessionId,
      projectRoot: input.projectRoot,
    });
    this.revision += 1;
    return { accepted: true, menuRevision: this.revision, changed: true };
  }

  async dispatchMenuItem(params: {
    readonly menuRevision: number;
    readonly installationId: string;
    readonly installedAt: number;
    readonly commandId: string;
    readonly getFocusedWebContents: () => DispatchTargetWebContents | null;
    readonly listUiCatalog: () => Promise<readonly SpaceExtensionUiCatalogEntryT[]>;
    readonly getHomePrefs?: () => Promise<SpaceExtensionHomePrefsSnapshotT>;
  }): Promise<ExtensionMenuDispatchResult> {
    const focused = params.getFocusedWebContents();
    if (!focused || focused.isDestroyed()) {
      return { dispatched: false, reason: 'no-focused-window' };
    }
    if (!this.eligibleMainWindows.has(focused.id)) {
      return { dispatched: false, reason: 'ineligible-window' };
    }
    if (params.menuRevision !== this.revision) {
      return { dispatched: false, reason: 'stale-revision' };
    }
    const ctx = this.contexts.get(focused.id);
    if (!ctx) return { dispatched: false, reason: 'missing-context' };
    if (!ctx.eligible) return { dispatched: false, reason: 'ineligible-context' };

    const [uiCatalog, homePrefs] = await Promise.all([
      params.listUiCatalog(),
      params.getHomePrefs ? params.getHomePrefs() : Promise.resolve(null),
    ]);
    const surfacePrefs = homePrefs ? homePrefs[ctx.surface] : null;
    if (surfacePrefs?.minimalMode) {
      return { dispatched: false, reason: 'minimal-mode' };
    }
    if (
      !isCommandActiveInApplicationMenus(
        uiCatalog,
        params.installationId,
        params.installedAt,
        params.commandId,
        ctx.surface,
      )
    ) {
      return { dispatched: false, reason: 'inactive-command' };
    }
    if (
      surfacePrefs &&
      !isApplicationMenuCommandVisible(
        uiCatalog,
        params.installationId,
        params.installedAt,
        params.commandId,
        ctx.surface,
        surfacePrefs,
      )
    ) {
      return { dispatched: false, reason: 'hidden-command' };
    }

    // Post-await TOCTOU re-check: focus, revision, and window context must remain unchanged.
    const focusedAfter = params.getFocusedWebContents();
    const ctxAfter = focusedAfter ? this.contexts.get(focusedAfter.id) : undefined;
    if (
      !focusedAfter ||
      focusedAfter.isDestroyed() ||
      focusedAfter.id !== focused.id ||
      !this.eligibleMainWindows.has(focusedAfter.id) ||
      params.menuRevision !== this.revision ||
      !ctxAfter ||
      !ctxAfter.eligible ||
      ctxAfter.contextGeneration !== ctx.contextGeneration ||
      ctxAfter.surface !== ctx.surface ||
      ctxAfter.sessionId !== ctx.sessionId
    ) {
      return { dispatched: false, reason: 'focus-changed-during-verify' };
    }

    const payload = extensionMenuDispatchChannel.payload.parse({
      dispatchId: randomUUID(),
      menuRevision: params.menuRevision,
      installationId: params.installationId,
      installedAt: params.installedAt,
      commandId: params.commandId,
      expectedContextGeneration: ctxAfter.contextGeneration,
      expectedSurface: ctxAfter.surface,
      expectedSessionId: ctxAfter.sessionId,
    });

    if (focusedAfter.mainFrame && typeof focusedAfter.mainFrame.send === 'function') {
      focusedAfter.mainFrame.send(extensionMenuDispatchChannel.name, payload);
    } else {
      focusedAfter.send(extensionMenuDispatchChannel.name, payload);
    }

    return {
      dispatched: true,
      dispatchId: payload.dispatchId,
      targetWebContentsId: focusedAfter.id,
      payload,
    };
  }
}

function buildNativeCommandItem(
  item: ExtensionMenuCommandItem,
  menuRevision: number,
  onSelectCommand: (ref: ExtensionMenuCommandSelection) => void,
): MenuItemConstructorOptions {
  return {
    label: escapeNativeMenuLabel(item.title),
    enabled: item.enabled,
    click: () => {
      onSelectCommand({
        menuRevision,
        installationId: item.installationId,
        installedAt: item.installedAt,
        commandId: item.commandId,
      });
    },
  };
}

function buildNativeSourceSubmenu(
  source: ExtensionMenuSourceGroup,
  menuRevision: number,
  onSelectCommand: (ref: ExtensionMenuCommandSelection) => void,
): MenuItemConstructorOptions {
  return {
    label: escapeNativeMenuLabel(source.displayLabel),
    submenu: source.groups.map((group) => ({
      label: escapeNativeMenuLabel(group.title),
      submenu: group.items.map((item) =>
        buildNativeCommandItem(item, menuRevision, onSelectCommand),
      ),
    })),
  };
}

export interface BuildNativeApplicationMenuOptions {
  readonly platform: NodeJS.Platform;
  readonly appName: string;
  readonly locale: SupportedLocaleT;
  readonly uiCatalog: readonly SpaceExtensionUiCatalogEntryT[];
  readonly surface: Surface;
  readonly eligible: boolean;
  readonly menuRevision: number;
  readonly surfacePrefs?: SpaceExtensionSurfaceHomePrefsT | null;
  readonly onSelectCommand: (ref: ExtensionMenuCommandSelection) => void;
}

/**
 * Builds the Electron application menu template preserving all native App/Edit/View/Window roles
 * and appending the Extensions menu on macOS when active menu contributions exist.
 */
export function buildNativeApplicationMenuTemplate(
  options: BuildNativeApplicationMenuOptions,
): MenuItemConstructorOptions[] {
  const isMac = options.platform === 'darwin';
  const base: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: options.appName,
            submenu: [
              { role: 'about' as const },
              { type: 'separator' as const },
              { role: 'hide' as const },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const },
            ],
          },
        ]
      : []),
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' as const },
        { role: 'redo' as const },
        { type: 'separator' as const },
        { role: 'cut' as const },
        { role: 'copy' as const },
        { role: 'paste' as const },
        ...(isMac
          ? [
              { role: 'pasteAndMatchStyle' as const },
              { role: 'delete' as const },
              { role: 'selectAll' as const },
            ]
          : [
              { role: 'delete' as const },
              { type: 'separator' as const },
              { role: 'selectAll' as const },
            ]),
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' as const },
        { role: 'forceReload' as const },
        { role: 'toggleDevTools' as const },
        { type: 'separator' as const },
        { role: 'togglefullscreen' as const },
      ],
    },
    {
      label: 'Window',
      submenu: [{ role: 'minimize' as const }, { role: 'close' as const }],
    },
  ];

  if (!isMac) return base;

  const model = buildExtensionMenuModel({
    uiCatalog: options.uiCatalog,
    surface: options.surface,
    eligible: options.eligible,
    locale: options.locale,
    surfacePrefs: options.surfacePrefs,
  });
  if (!model) return base;

  const extensionSubmenu: MenuItemConstructorOptions[] = model.primarySources.map((source) =>
    buildNativeSourceSubmenu(source, options.menuRevision, options.onSelectCommand),
  );
  if (model.overflowSources.length > 0) {
    extensionSubmenu.push(
      { type: 'separator' },
      {
        label: escapeNativeMenuLabel(model.overflowLabel),
        submenu: model.overflowSources.map((source) =>
          buildNativeSourceSubmenu(source, options.menuRevision, options.onSelectCommand),
        ),
      },
    );
  }

  base.push({
    label: escapeNativeMenuLabel(model.label),
    submenu: extensionSubmenu,
  });
  return base;
}

export interface NativeMenuHost {
  readonly platform: NodeJS.Platform;
  readonly getAppName: () => string;
  readonly getLocale: () => SupportedLocaleT;
  readonly getFocusedWebContents: () => DispatchTargetWebContents | null;
  readonly listUiCatalog: () => Promise<readonly SpaceExtensionUiCatalogEntryT[]>;
  readonly getHomePrefs?: () => Promise<SpaceExtensionHomePrefsSnapshotT>;
  readonly applyMenuTemplate: (template: MenuItemConstructorOptions[]) => void;
}

/**
 * Coordinates native application menu rebuilds on catalog, homePrefs, focus, context, or locale changes.
 * Only macOS appends extension items to the native bar; non-macOS uses the titlebar menu.
 */
export class ExtensionApplicationMenuController {
  readonly registry: ExtensionMenuTargetRegistry;
  private readonly host: NativeMenuHost;
  private cachedCatalog: readonly SpaceExtensionUiCatalogEntryT[] = [];
  private cachedHomePrefs: SpaceExtensionHomePrefsSnapshotT | null = null;
  private refreshToken = 0;

  constructor(host: NativeMenuHost, registry = new ExtensionMenuTargetRegistry()) {
    this.host = host;
    this.registry = registry;
  }

  rebuildFromCache(): void {
    const focused = this.host.getFocusedWebContents();
    const focusedId = focused && !focused.isDestroyed() ? focused.id : null;
    const activeCtx = this.registry.getActiveContext(focusedId);
    const surface: Surface = activeCtx?.surface ?? 'code';
    const eligible = activeCtx?.eligible === true;
    const template = buildNativeApplicationMenuTemplate({
      platform: this.host.platform,
      appName: this.host.getAppName(),
      locale: this.host.getLocale(),
      uiCatalog: this.cachedCatalog,
      surface,
      eligible,
      menuRevision: this.registry.menuRevision,
      surfacePrefs: this.cachedHomePrefs ? this.cachedHomePrefs[surface] : null,
      onSelectCommand: (selection) => {
        void this.registry.dispatchMenuItem({
          ...selection,
          getFocusedWebContents: this.host.getFocusedWebContents,
          listUiCatalog: this.host.listUiCatalog,
          getHomePrefs: this.host.getHomePrefs,
        });
      },
    });
    this.host.applyMenuTemplate(template);
  }

  applyHomePrefs(prefs: SpaceExtensionHomePrefsSnapshotT): void {
    this.cachedHomePrefs = prefs;
    this.registry.bumpMenuRevision();
    if (this.host.platform === 'darwin') {
      this.rebuildFromCache();
    }
  }

  async refreshHomePrefs(): Promise<void> {
    if (!this.host.getHomePrefs) return;
    try {
      const prefs = await this.host.getHomePrefs();
      this.applyHomePrefs(prefs);
    } catch (error) {
      // Fail closed: keep existing cached prefs or defaults.
      getDiagnosticsLogger()?.warn(
        'space-extensions',
        'menu_refresh_home_prefs_failed',
        'Failed to refresh extension home preferences for application menu',
        { error: error instanceof Error ? error.message : String(error) },
      );
    }
  }

  async refreshCatalog(): Promise<void> {
    const token = ++this.refreshToken;
    try {
      const [catalog, prefs] = await Promise.all([
        this.host.listUiCatalog(),
        this.host.getHomePrefs ? this.host.getHomePrefs() : Promise.resolve(this.cachedHomePrefs),
      ]);
      if (token !== this.refreshToken) return;
      this.cachedCatalog = catalog;
      if (prefs) this.cachedHomePrefs = prefs;
      this.registry.bumpMenuRevision();
      this.rebuildFromCache();
    } catch (error) {
      // Fail closed: keep empty menu if catalog cannot be read.
      getDiagnosticsLogger()?.warn(
        'space-extensions',
        'menu_refresh_catalog_failed',
        'Failed to refresh extension catalog for application menu',
        { error: error instanceof Error ? error.message : String(error) },
      );
      if (token !== this.refreshToken) return;
      this.cachedCatalog = [];
      this.registry.bumpMenuRevision();
      this.rebuildFromCache();
    }
  }

  handleContextUpdate(
    webContentsId: number,
    input: ExtensionMenuContextUpdateInputT,
  ): ExtensionMenuUpdateResult {
    const result = this.registry.updateContext(webContentsId, input);
    if (result.changed && this.host.platform === 'darwin') {
      this.rebuildFromCache();
    }
    return result;
  }

  handleFocusChange(webContentsId: number | null): void {
    const changed = this.registry.setFocusedWindow(webContentsId);
    if (changed && this.host.platform === 'darwin') {
      this.rebuildFromCache();
    }
  }

  handleMainFrameNavigation(webContentsId: number): void {
    const cleared = this.registry.clearWindowContext(webContentsId);
    if (cleared && this.host.platform === 'darwin') {
      this.rebuildFromCache();
    }
  }
}
