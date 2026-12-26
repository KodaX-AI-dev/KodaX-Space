import {
  buildExtensionMenuModel,
  isApplicationMenuCommandVisible,
  type ExtensionMenuDispatchPayloadT,
  type SpaceExtensionCommandActionT,
  type SpaceExtensionSurfaceHomePrefsT,
  type SpaceExtensionSurfaceScopeT,
  type SpaceExtensionUiCatalogEntryT,
  type Surface,
} from '@kodax-space/space-ipc-schema';
import {
  dispatchExtensionCommand,
  type ExtensionCommandCatalogSource,
  type ExtensionCommandRejectionReason,
  type ResolvedExtensionCommand,
} from './extensionCommands.js';

export {
  MAX_TOP_LEVEL_EXTENSION_MENU_SOURCES,
  buildExtensionMenuModel,
  type BuildExtensionMenuModelOptions,
  type ExtensionMenuCommandItem,
  type ExtensionMenuModel,
  type ExtensionMenuSourceGroup,
  type ExtensionMenuSubGroup,
} from '@kodax-space/space-ipc-schema';

const MAX_CONSUMED_DISPATCH_IDS = 256;

export function createExtensionMenuDispatchId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export interface ExtensionMenuOpenSnapshot {
  readonly contextGeneration: number;
  readonly surface: Surface;
  readonly sessionId: string | null;
}

export interface ExtensionMenuLiveTargetState {
  readonly contextGeneration: number;
  readonly windowFocused: boolean;
  readonly eligible: boolean;
  readonly surface: Surface;
  readonly sessionId: string | null;
  readonly projectRoot: string | null;
}

export interface ExtensionMenuEligibilityInputs {
  readonly windowFocused: boolean;
  readonly settingsOpen: boolean;
  readonly automationsOpen: boolean;
  readonly visibleExtensionOpen: boolean;
  readonly connectorDialogOpen: boolean;
  readonly wikiPopoutOpen: boolean;
  readonly rightSidebarWorkspaceMode: boolean;
  readonly commandPaletteOpen: boolean;
  readonly helpOverlayOpen: boolean;
  readonly permissionModalOpen: boolean;
  readonly confirmDialogOpen: boolean;
  readonly proposalDialogOpen: boolean;
  readonly automationProposalDialogOpen?: boolean;
  readonly noSessionSkillDialogOpen?: boolean;
  readonly composerEditable?: boolean;
}

/**
 * Defense-in-depth DOM check for any open blocking modal dialog (`role="dialog" aria-modal="true"`),
 * ensuring untracked modal overlays also block extension menu dispatch with zero write.
 */
export function hasBlockingModalDialog(): boolean {
  return (
    typeof document !== 'undefined' &&
    document.querySelector('[role="dialog"][aria-modal="true"]') !== null
  );
}

/**
 * Computes whether the current window can safely accept an extension application-menu command.
 * Fails closed whenever focus is absent, a blocking modal/overlay covers the workspace, or
 * the composer is hidden/non-editable.
 */
export function computeExtensionMenuEligibility(inputs: ExtensionMenuEligibilityInputs): boolean {
  return (
    inputs.windowFocused &&
    !inputs.settingsOpen &&
    !inputs.automationsOpen &&
    !inputs.visibleExtensionOpen &&
    !inputs.connectorDialogOpen &&
    !inputs.wikiPopoutOpen &&
    !inputs.rightSidebarWorkspaceMode &&
    !inputs.commandPaletteOpen &&
    !inputs.helpOverlayOpen &&
    !inputs.permissionModalOpen &&
    !inputs.confirmDialogOpen &&
    !inputs.proposalDialogOpen &&
    !inputs.automationProposalDialogOpen &&
    !inputs.noSessionSkillDialogOpen &&
    inputs.composerEditable !== false
  );
}

export type ExtensionMenuGuardRejectionReason =
  | 'replayed-dispatch'
  | 'ineligible-target'
  | 'context-mismatch'
  | 'minimal-mode'
  | 'hidden-command'
  | 'insert-failed'
  | 'skill-not-enabled'
  | ExtensionCommandRejectionReason;

export type ExtensionMenuGuardResult =
  | {
      readonly ok: true;
      readonly actionType: 'composer.insertText' | 'composer.prepareSkill';
      readonly command: ResolvedExtensionCommand;
    }
  | {
      readonly ok: false;
      readonly reason: ExtensionMenuGuardRejectionReason;
    };

export interface ConsumeExtensionMenuDispatchOptions {
  readonly getLiveState: () => ExtensionMenuLiveTargetState;
  readonly getCatalog: () => ExtensionCommandCatalogSource | null | undefined;
  readonly getSurfacePrefs?: () => SpaceExtensionSurfaceHomePrefsT | null | undefined;
  readonly hasBlockingModal?: () => boolean;
  readonly onInsertTemplate: (text: string, command: ResolvedExtensionCommand) => boolean | void;
  /** Optional hook for T8 Skill preparation; when omitted (T5), Skill commands fail closed. */
  readonly onPrepareSkill?: (command: ResolvedExtensionCommand) => void;
  readonly onSkillUnavailable?: (command: ResolvedExtensionCommand) => void;
  readonly onRejected?: (reason: ExtensionMenuGuardRejectionReason) => void;
}

/**
 * Renderer-side once-only dispatch guard shared by macOS native menu pushes and non-macOS
 * titlebar menu activations. Guarantees every `dispatchId` is consumed at most once and re-verifies
 * focus, modal eligibility, context generation, surface, session, and live active catalog.
 */
export class ExtensionMenuDispatchGuard {
  private readonly consumedIds = new Set<string>();
  private readonly consumedOrder: string[] = [];

  private markConsumed(dispatchId: string): boolean {
    if (this.consumedIds.has(dispatchId)) return false;
    this.consumedIds.add(dispatchId);
    this.consumedOrder.push(dispatchId);
    while (this.consumedOrder.length > MAX_CONSUMED_DISPATCH_IDS) {
      const oldest = this.consumedOrder.shift();
      if (oldest) this.consumedIds.delete(oldest);
    }
    return true;
  }

  consumeDispatch(
    payload: ExtensionMenuDispatchPayloadT,
    options: ConsumeExtensionMenuDispatchOptions,
  ): ExtensionMenuGuardResult {
    if (!this.markConsumed(payload.dispatchId)) {
      return { ok: false, reason: 'replayed-dispatch' };
    }

    const live = options.getLiveState();
    const checkBlockingModal = options.hasBlockingModal ?? hasBlockingModalDialog;
    if (!live.windowFocused || !live.eligible || checkBlockingModal()) {
      options.onRejected?.('ineligible-target');
      return { ok: false, reason: 'ineligible-target' };
    }
    if (
      live.contextGeneration !== payload.expectedContextGeneration ||
      live.surface !== payload.expectedSurface ||
      live.sessionId !== payload.expectedSessionId
    ) {
      options.onRejected?.('context-mismatch');
      return { ok: false, reason: 'context-mismatch' };
    }

    const surfacePrefs = options.getSurfacePrefs?.();
    if (surfacePrefs?.minimalMode) {
      options.onRejected?.('minimal-mode');
      return { ok: false, reason: 'minimal-mode' };
    }
    const catalogSnapshot = options.getCatalog();
    if (
      surfacePrefs &&
      catalogSnapshot &&
      !isApplicationMenuCommandVisible(
        catalogSnapshot.uiCatalog,
        payload.installationId,
        payload.installedAt,
        payload.commandId,
        live.surface,
        surfacePrefs,
      )
    ) {
      options.onRejected?.('hidden-command');
      return { ok: false, reason: 'hidden-command' };
    }

    let insertSucceeded = true;
    let skillRejected = false;
    const result = dispatchExtensionCommand({
      getCatalog: options.getCatalog,
      ref: {
        installationId: payload.installationId,
        installedAt: payload.installedAt,
        commandId: payload.commandId,
        surface: live.surface,
        placement: 'applicationMenus',
      },
      onInsertTemplate: (text, command) => {
        const delivered = options.onInsertTemplate(text, command);
        if (delivered === false) insertSucceeded = false;
      },
      onPrepareSkill: (command) => {
        if (options.onPrepareSkill) {
          options.onPrepareSkill(command);
        } else {
          skillRejected = true;
          options.onSkillUnavailable?.(command);
        }
      },
      onUnavailable: (reason) => {
        options.onRejected?.(reason);
      },
    });

    if (!result.ok) {
      return { ok: false, reason: result.reason };
    }
    if (result.actionType === 'composer.insertText' && !insertSucceeded) {
      options.onRejected?.('insert-failed');
      return { ok: false, reason: 'insert-failed' };
    }
    if (result.actionType === 'composer.prepareSkill' && skillRejected) {
      return { ok: false, reason: 'skill-not-enabled' };
    }
    return result;
  }
}

export interface ExtensionMenuPreviewCommand {
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  readonly actionType: SpaceExtensionCommandActionT['type'];
  readonly surfaces: readonly Surface[];
}

export interface ExtensionMenuPreviewGroup {
  readonly id: string;
  readonly title: string;
  readonly extensionName: string;
  readonly surfaces: readonly Surface[];
  readonly commands: readonly ExtensionMenuPreviewCommand[];
}

const ALL_SURFACES: readonly Surface[] = ['code', 'partner'];

function intersectPreviewSurfaces(
  a: SpaceExtensionSurfaceScopeT | undefined,
  b: SpaceExtensionSurfaceScopeT | undefined,
): readonly Surface[] {
  const left = a ?? ALL_SURFACES;
  const right = b ?? ALL_SURFACES;
  return left.filter((surface) => right.includes(surface));
}

/**
 * Projects read-only `applicationMenus` group & command preview metadata for Settings (Story 7).
 * Produces zero executable callbacks and never reads real drafts, history, or sessions.
 */
export function projectExtensionMenuPreviews(
  uiCatalog: readonly SpaceExtensionUiCatalogEntryT[],
): ReadonlyMap<string, readonly ExtensionMenuPreviewGroup[]> {
  const map = new Map<string, ExtensionMenuPreviewGroup[]>();
  for (const entry of uiCatalog) {
    const groups = entry.contributes.applicationMenus ?? [];
    if (groups.length === 0) continue;
    const commandById = new Map(entry.commands.map((cmd) => [cmd.id, cmd]));
    const projected: ExtensionMenuPreviewGroup[] = [];
    for (const group of groups) {
      const commands: ExtensionMenuPreviewCommand[] = [];
      for (const cmdId of group.commands) {
        const cmd = commandById.get(cmdId);
        if (!cmd) continue;
        const surfaces = intersectPreviewSurfaces(cmd.surfaces, group.surfaces);
        if (surfaces.length === 0) continue;
        commands.push({
          id: cmd.id,
          title: cmd.title,
          ...(cmd.description ? { description: cmd.description } : {}),
          actionType: cmd.action.type,
          surfaces,
        });
      }
      if (commands.length > 0) {
        projected.push({
          id: group.id,
          title: group.title,
          extensionName: entry.extensionName,
          surfaces: group.surfaces ?? ALL_SURFACES,
          commands,
        });
      }
    }
    if (projected.length > 0) {
      map.set(entry.installationId, projected);
    }
  }
  return map;
}

export function hasActiveApplicationMenuItems(
  uiCatalog: readonly SpaceExtensionUiCatalogEntryT[],
  surface: Surface,
): boolean {
  return (
    buildExtensionMenuModel({
      uiCatalog,
      surface,
      eligible: true,
      locale: 'en-US',
    }) !== null
  );
}
