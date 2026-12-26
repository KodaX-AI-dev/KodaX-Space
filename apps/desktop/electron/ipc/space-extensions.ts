import type { IpcMainInvokeEvent } from 'electron';
import type {
  PushPayload,
  SpaceExtensionUiCatalogEntryT,
} from '@kodax-space/space-ipc-schema';
import { runWithCoderAdmission, type CoderAdmissionOptions } from '../kodax/coder-admission.js';
import {
  getSpaceExtensionHomePrefsStore,
  getSpaceExtensionProposalService,
  getSpaceExtensionStore,
  getSpaceExpertCatalog,
} from '../space-extensions/runtime.js';
import type { SpaceExtensionHomePrefsStore } from '../space-extensions/home-prefs.js';
import type { SpaceExtensionProposalService } from '../space-extensions/proposals.js';
import type { SpaceExtensionStore } from '../space-extensions/store.js';
import type { ExtensionApplicationMenuController } from '../space-extensions/application-menu.js';
import { isSpaceExtensionFrameUrl } from '../window/space-extension-frame.js';
import { isRendererTarget, pushToAllWindows, pushToRenderer } from './push.js';
import { registerChannelWithEvent } from './register.js';
import { getPartnerConnectorService } from '../partner-connectors/runtime.js';
import { getSkillHost, type SkillHost } from '../kodax/skill-host.js';
import { readSkillStatus } from '../space-extensions/skill-status.js';
import {
  prepareSkill,
  sendSkill,
  discardSkill,
  observeSkillScope,
  recoverSkillText,
  recoverSkill,
} from '../space-extensions/skill-drafts.js';

export { getSpaceExtensionStore } from '../space-extensions/runtime.js';

export interface SpaceExtensionIpcDeps extends CoderAdmissionOptions {
  readonly store?: SpaceExtensionStore;
  readonly homePrefs?: SpaceExtensionHomePrefsStore;
  readonly proposals?: SpaceExtensionProposalService;
  readonly menuController?: ExtensionApplicationMenuController;
  readonly skillHost?: SkillHost;
  readonly deactivateConnector?: <T>(
    extensionId: string | undefined,
    operation: () => Promise<T>,
  ) => Promise<T>;
  readonly publishChanged?: () => Promise<void>;
  readonly publishHomePrefsChanged?: (
    payload: PushPayload<'extension.homePrefs.changed'>,
  ) => Promise<void> | void;
  readonly chooseArchive?: () => Promise<string | undefined>;
}

export function assertSpaceExtensionSender(event: IpcMainInvokeEvent): void {
  if (
    !isRendererTarget(event.sender) ||
    event.senderFrame !== event.sender.mainFrame ||
    isSpaceExtensionFrameUrl(event.senderFrame?.url ?? '')
  )
    throw new Error('Space Extensions require the primary application main frame');
}

async function chooseExtensionArchive(): Promise<string | undefined> {
  const { BrowserWindow, dialog } = await import('electron');
  const parent = BrowserWindow.getFocusedWindow();
  const options: Electron.OpenDialogOptions = {
    title: '安装 Space 扩展',
    filters: [{ name: 'Space Extension', extensions: ['space-extension'] }],
    properties: ['openFile'],
  };
  const selected = parent
    ? await dialog.showOpenDialog(parent, options)
    : await dialog.showOpenDialog(options);
  return selected.canceled ? undefined : selected.filePaths[0];
}

/** Only trusted host UI can manage packages; child frames have no lifecycle IPC. */
export function registerSpaceExtensionChannels(
  register = registerChannelWithEvent,
  deps: SpaceExtensionIpcDeps = {},
): void {
  const store = () => deps.store ?? getSpaceExtensionStore();
  const homePrefs = () => deps.homePrefs ?? getSpaceExtensionHomePrefsStore();
  const deactivateConnector = <T>(
    extensionId: string,
    operation: () => Promise<T>,
  ): Promise<T> =>
    deps.deactivateConnector
      ? deps.deactivateConnector(extensionId, operation)
      : getPartnerConnectorService().deactivate(extensionId, operation);
  const activeHomePrefs = (): SpaceExtensionHomePrefsStore | undefined =>
    deps.homePrefs ?? (deps.store ? undefined : getSpaceExtensionHomePrefsStore());
  const publishHomePrefs = async (
    payload: PushPayload<'extension.homePrefs.changed'>,
  ): Promise<void> => {
    deps.menuController?.applyHomePrefs(payload.prefs);
    if (deps.publishHomePrefsChanged) {
      await deps.publishHomePrefsChanged(payload);
      return;
    }
    pushToAllWindows('extension.homePrefs.changed', payload);
  };
  const reconcileHomePrefs = async (
    activeCatalog?: readonly SpaceExtensionUiCatalogEntryT[],
  ): Promise<void> => {
    const prefsStore = activeHomePrefs();
    if (!prefsStore) return;
    const reconciled = await prefsStore.reconcileActiveLayouts(activeCatalog);
    for (const surface of reconciled.changedSurfaces) {
      await publishHomePrefs({
        surface,
        revision: reconciled.prefs[surface].revision,
        prefs: reconciled.prefs,
      });
    }
  };
  const publishExtensions = async (): Promise<void> => {
    await reconcileHomePrefs();
    if (deps.publishChanged) {
      await deps.publishChanged();
    } else {
      pushToRenderer('space.extensions.changed', { extensions: await store().list() });
    }
    if (deps.menuController) {
      await deps.menuController.refreshCatalog();
    }
  };
  const pickArchive = (): Promise<string | undefined> =>
    deps.chooseArchive ? deps.chooseArchive() : chooseExtensionArchive();

  registerExpertCatalogChannels(register, publishExtensions);

  register('space.extensions.list', async (_input, event) => {
    assertSpaceExtensionSender(event);
    const extensions = await store().list();
    await reconcileHomePrefs();
    return { extensions };
  });

  register('space.extensions.uiCatalog', async (_input, event) => {
    assertSpaceExtensionSender(event);
    const entries = await store().listUiCatalog();
    await reconcileHomePrefs(entries);
    return { entries };
  });

  register('space.extensions.skillStatus', async (input, event) => {
    assertSpaceExtensionSender(event);
    observeSkillScope(event.sender, input);
    return readSkillStatus(store(), input, deps.skillHost ?? getSkillHost());
  });

  register('space.extensions.prepareSkill', async (input, event) => {
    assertSpaceExtensionSender(event);
    return prepareSkill(store(), deps.skillHost ?? getSkillHost(), event.sender, input);
  });

  register('space.extensions.sendSkill', async (input, event) => {
    assertSpaceExtensionSender(event);
    return runWithCoderAdmission(deps, () =>
      sendSkill(store(), deps.skillHost ?? getSkillHost(), event.sender, input),
    );
  });

  register('space.extensions.recoverSkill', async (input, event) => {
    assertSpaceExtensionSender(event);
    return recoverSkill(input);
  });

  register('space.extensions.discardSkill', async (input, event) => {
    assertSpaceExtensionSender(event);
    return discardSkill(event.sender, input);
  });

  register('space.extensions.recoverSkillText', async ({ sessionId }, event) => {
    assertSpaceExtensionSender(event);
    return recoverSkillText(sessionId);
  });

  register('space.extensions.inspect', async (input, event) => {
    assertSpaceExtensionSender(event);
    const archive = input.filePath ?? (await pickArchive());
    if (!archive) return { cancelled: true };
    return { inspection: await store().inspectArchive(archive) };
  });

  register('space.extensions.install', async (input, event) => {
    assertSpaceExtensionSender(event);
    const archive = input.filePath ?? (await pickArchive());
    if (!archive) return { cancelled: true };
    // Validate archive & replace confirmation BEFORE deactivating connectors, and run connector
    // deactivation OUTSIDE the store queue so active connector tasks calling getManifest cannot deadlock.
    const plan = await store().prepareInstall(archive, input);
    if (plan.kind === 'confirm-required') {
      return { replaceConfirmationRequired: true, inspection: plan.inspection };
    }
    const commit = () => store().install(archive, input);
    const result =
      plan.kind === 'replace-ready' && plan.existing.connectorCount > 0
        ? await deactivateConnector(plan.existing.id, commit)
        : await commit();
    if ('replaceConfirmationRequired' in result) return result;
    await publishExtensions();
    return result;
  });

  register('space.extensions.setEnabled', async (input, event) => {
    assertSpaceExtensionSender(event);
    // Only disabling a connector-bearing extension requires revoking active connector operations.
    const needsConnectorDeactivate =
      !input.enabled && (await store().hasConnectors(input.extensionId, input.installationId));
    const runToggle = () =>
      store().setEnabled(input.extensionId, input.enabled, input.installationId);
    const extension = needsConnectorDeactivate
      ? await deactivateConnector(input.extensionId, runToggle)
      : await runToggle();
    await publishExtensions();
    return { extension };
  });

  register('space.extensions.uninstall', async (input, event) => {
    assertSpaceExtensionSender(event);
    const needsConnectorDeactivate = await store().hasConnectors(
      input.extensionId,
      input.installationId,
    );
    const runUninstall = () => store().uninstall(input.extensionId, input.installationId);
    if (needsConnectorDeactivate) {
      await deactivateConnector(input.extensionId, runUninstall);
    } else {
      await runUninstall();
    }
    await publishExtensions();
    return { ok: true };
  });

  register('space.extensions.view', async (input, event) => {
    assertSpaceExtensionSender(event);
    return store().getView(input.extensionId, input.installationId);
  });

  const proposals = () => deps.proposals ?? getSpaceExtensionProposalService();

  register('space.extensions.proposal.list', async (_input, event) => {
    assertSpaceExtensionSender(event);
    return { proposals: proposals().list() };
  });

  register('space.extensions.proposal.apply', async (input, event) => {
    assertSpaceExtensionSender(event);
    const result = await proposals().apply(input, { deactivateConnector });
    await publishExtensions();
    return result;
  });

  register('space.extensions.proposal.dismiss', async (input, event) => {
    assertSpaceExtensionSender(event);
    return { dismissed: await proposals().dismiss(input.proposalId) };
  });

  register('extension.homePrefs.get', async (_input, event) => {
    assertSpaceExtensionSender(event);
    return { prefs: await homePrefs().get() };
  });

  register('extension.homePrefs.set', async (input, event) => {
    assertSpaceExtensionSender(event);
    const result = await homePrefs().setSelectedHomeLayout(
      input.surface,
      input.expectedRevision,
      input.selectedHomeLayout,
    );
    await publishHomePrefs({
      surface: input.surface,
      revision: result.surfacePrefs.revision,
      prefs: result.prefs,
    });
    return result;
  });

  register('extension.homePrefs.update', async (input, event) => {
    assertSpaceExtensionSender(event);
    const result = await homePrefs().update(input.surface, input.expectedRevision, {
      selectedHomeLayout: input.selectedHomeLayout,
      minimalMode: input.minimalMode,
      hiddenEntries: input.hiddenEntries,
      sectionOrder: input.sectionOrder,
      itemOrder: input.itemOrder,
    });
    await publishHomePrefs({
      surface: input.surface,
      revision: result.surfacePrefs.revision,
      prefs: result.prefs,
    });
    return result;
  });

  register('extension.homePrefs.setMinimalMode', async (input, event) => {
    assertSpaceExtensionSender(event);
    const result = await homePrefs().setMinimalMode(
      input.surface,
      input.expectedRevision,
      input.minimalMode,
    );
    await publishHomePrefs({
      surface: input.surface,
      revision: result.surfacePrefs.revision,
      prefs: result.prefs,
    });
    return result;
  });

  register('extension.homePrefs.resetDefault', async (input, event) => {
    assertSpaceExtensionSender(event);
    const result = await homePrefs().resetDefault(input.surface, input.expectedRevision);
    await publishHomePrefs({
      surface: input.surface,
      revision: result.surfacePrefs.revision,
      prefs: result.prefs,
    });
    return result;
  });

  register('extension.menuContext.update', async (input, event) => {
    assertSpaceExtensionSender(event);
    if (!deps.menuController) {
      return { accepted: false, menuRevision: 0 };
    }
    const { accepted, menuRevision } = deps.menuController.handleContextUpdate(
      event.sender.id,
      input,
    );
    return { accepted, menuRevision };
  });
}

function registerExpertCatalogChannels(
  register: typeof registerChannelWithEvent,
  publishExtensions: () => Promise<void>,
): void {
  register('space.extensions.catalog', async (input, event) => {
    assertSpaceExtensionSender(event);
    return { experts: await getSpaceExpertCatalog().list(input.extensionId) };
  });
  register('space.extensions.resolveExpert', async (input, event) => {
    assertSpaceExtensionSender(event);
    return { expert: await getSpaceExpertCatalog().resolve(input) };
  });
  register('space.extensions.expert.save', async (input, event) => {
    assertSpaceExtensionSender(event);
    const expert = await getSpaceExpertCatalog().save(input);
    await publishExtensions();
    return { expert };
  });
  register('space.extensions.expert.delete', async (input, event) => {
    assertSpaceExtensionSender(event);
    await getSpaceExpertCatalog().delete(input);
    await publishExtensions();
    return { ok: true };
  });
}
