import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { IpcMainInvokeEvent, WebContents, WebFrameMain } from 'electron';
import JSZip from 'jszip';
import {
  spaceExtensionsInspectChannel,
  spaceExtensionsInstallChannel,
  spaceExtensionsUiCatalogChannel,
} from '@kodax-space/space-ipc-schema';
import { setRendererTarget } from './push.js';
import {
  assertSpaceExtensionSender,
  registerSpaceExtensionChannels,
} from './space-extensions.js';
import { SpaceExtensionStore } from '../space-extensions/store.js';
import { SpaceExtensionHomePrefsStore } from '../space-extensions/home-prefs.js';
import { ExtensionApplicationMenuController } from '../space-extensions/application-menu.js';

test('extension lifecycle authorizes only the primary application main frame', () => {
  const mainFrame = { url: 'app://space/index.html' } as WebFrameMain;
  const sender = { id: 701, mainFrame, isDestroyed: () => false } as WebContents;
  setRendererTarget(() => sender);
  const event = { sender, senderFrame: mainFrame } as IpcMainInvokeEvent;
  assert.doesNotThrow(() => assertSpaceExtensionSender(event));
  assert.throws(
    () =>
      assertSpaceExtensionSender({
        ...event,
        senderFrame: { url: 'app://space/__space-extension-frame' } as WebFrameMain,
      }),
    /primary application/,
  );
  assert.throws(
    () =>
      assertSpaceExtensionSender({
        ...event,
        sender: { ...sender, id: 702 } as WebContents,
      }),
    /primary application/,
  );
  setRendererTarget(() => null);
  assert.throws(() => assertSpaceExtensionSender(event), /primary application/);
});

test('v6 inspection groups exact Skill declarations and preserves disabled replacement history', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'space-skill-ipc-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const handlers = new Map<
    string,
    (input: unknown, event: IpcMainInvokeEvent) => Promise<unknown>
  >();
  registerSpaceExtensionChannels(
    ((
      channel: string,
      handler: (input: unknown, event: IpcMainInvokeEvent) => Promise<unknown>,
    ) => {
      handlers.set(channel, handler);
    }) as never,
    {
      store: new SpaceExtensionStore(path.join(dir, 'extensions')),
      deactivateConnector: () => assert.fail('unrelated connector'),
      publishChanged: async () => undefined,
    },
  );
  const sender = {
    id: 721,
    mainFrame: { url: 'app://space/index.html' },
    isDestroyed: () => false,
  } as WebContents;
  setRendererTarget(() => sender);
  t.after(() => setRendererTarget(() => null));
  const event = { sender, senderFrame: sender.mainFrame } as IpcMainInvokeEvent;
  const invoke = (channel: string, input: unknown) => handlers.get(channel)!(input, event);
  const filePath = path.join(dir, 'finance.space-extension');
  const id = 'org.example.finance-actions';
  const target = { kind: 'skill', provider: 'org.example.finance', key: 'Expense-query' };
  const manifest = {
    formatVersion: 1,
    hostApiVersion: 6,
    id,
    name: '财务助手',
    description: '',
    version: '1.0.0',
    requiredHostCapabilities: ['spaceUiQuickActionsV1', 'spaceSkillDraftV1'],
    commands: ['month', 'year'].map((command) => ({
      id: command,
      title: command,
      action: { type: 'composer.prepareSkill', target, text: command },
    })),
  };
  const write = async (fields: Record<string, unknown>, extra = false) => {
    const zip = new JSZip().file('manifest.json', JSON.stringify({ ...manifest, ...fields }));
    if (extra) zip.file('ui/index.html', 'unexpected');
    await fs.writeFile(filePath, await zip.generateAsync({ type: 'nodebuffer' }));
  };
  const inspect = async () =>
    spaceExtensionsInspectChannel.output.parse(
      await invoke('space.extensions.inspect', { filePath }),
    );
  await write({});
  const bindings = [{ target, commandIds: ['month', 'year'] }];
  const first = await inspect();
  assert.ok('inspection' in first);
  assert.deepEqual(first.inspection.skillBindings, bindings);
  await write({ version: '1.0.1' });
  await assert.rejects(
    invoke('space.extensions.install', {
      filePath,
      expectedArchiveSha256: first.inspection.archiveSha256,
    }),
    /archive changed/i,
  );
  await write({});
  const installed = spaceExtensionsInstallChannel.output.parse(
    await invoke('space.extensions.install', { filePath }),
  );
  assert.ok('extension' in installed);
  assert.equal(installed.extension.status, 'disabled');
  assert.deepEqual(installed.extension.skillBindings, bindings);
  await write({ version: '2.0.0', commands: [manifest.commands[0]] });
  const replacement = await inspect();
  assert.ok('inspection' in replacement);
  assert.deepEqual(replacement.inspection.replace?.existingSkillBindings, bindings);
  assert.deepEqual(await invoke('space.extensions.uiCatalog', {}), { entries: [] });
  await invoke('space.extensions.setEnabled', { extensionId: id, enabled: true });
  const catalog = spaceExtensionsUiCatalogChannel.output.parse(
    await invoke('space.extensions.uiCatalog', {}),
  );
  assert.deepEqual(catalog.entries[0]?.commands, manifest.commands);
  await write({ hostApiVersion: 5, requiredHostCapabilities: ['spaceUiQuickActionsV1'] });
  await assert.rejects(inspect());
  await write({ requiredHostCapabilities: ['spaceUiQuickActionsV1'] });
  await assert.rejects(inspect());
  await write({}, true);
  await assert.rejects(inspect(), /Unexpected archive entry/);
});

test('pure declarative v5 lifecycle never deactivates unrelated Partner connectors and uiCatalog enforces main-frame sender', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'space-ext-ipc-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new SpaceExtensionStore(path.join(dir, 'extensions'));
  const deactivateCalls: Array<string | undefined> = [];
  const handlers = new Map<string, (input: unknown, event: IpcMainInvokeEvent) => Promise<unknown>>();

  registerSpaceExtensionChannels(
    ((channel: string, handler: (input: unknown, event: IpcMainInvokeEvent) => Promise<unknown>) => {
      handlers.set(channel, handler);
    }) as never,
    {
      store,
      deactivateConnector: async (extensionId, op) => {
        deactivateCalls.push(extensionId);
        return op();
      },
      publishChanged: async () => undefined,
      chooseArchive: async () => undefined,
    },
  );

  const mainFrame = { url: 'app://space/index.html' } as WebFrameMain;
  const sender = { id: 711, mainFrame, isDestroyed: () => false } as WebContents;
  setRendererTarget(() => sender);
  t.after(() => setRendererTarget(() => null));
  const event = { sender, senderFrame: mainFrame } as IpcMainInvokeEvent;

  // Build v5 pure declarative archive
  const v5Zip = new JSZip();
  v5Zip.file(
    'manifest.json',
    JSON.stringify({
      formatVersion: 1,
      hostApiVersion: 5,
      id: 'kodax.office-essentials',
      name: 'Office Essentials',
      description: '办公',
      version: '0.1.0',
      requiredHostCapabilities: ['spaceUiQuickActionsV1'],
      commands: [
        { id: 'sum', title: '总结', action: { type: 'composer.insertText', text: '请总结：' } },
      ],
      contributes: { composerQuickActions: [{ command: 'sum' }] },
    }),
  );
  const v5File = path.join(dir, 'office.space-extension');
  await fs.writeFile(
    v5File,
    await v5Zip.generateAsync({ type: 'nodebuffer', platform: 'UNIX', compression: 'STORE' }),
  );

  // Inspect, install, enable, uiCatalog, disable, uninstall -> ZERO connector deactivate calls!
  const inspect = handlers.get('space.extensions.inspect')!;
  const install = handlers.get('space.extensions.install')!;
  const setEnabled = handlers.get('space.extensions.setEnabled')!;
  const uiCatalog = handlers.get('space.extensions.uiCatalog')!;
  const uninstall = handlers.get('space.extensions.uninstall')!;

  const inspected = (await inspect({ filePath: v5File }, event)) as {
    inspection: { id: string; archiveSha256: string };
  };
  assert.equal(inspected.inspection.id, 'kodax.office-essentials');
  const installed = (await install({ filePath: v5File }, event)) as {
    extension: { id: string; installationId: string };
  };
  assert.equal(installed.extension.id, 'kodax.office-essentials');

  // Re-installing same ID without confirmation returns replaceConfirmationRequired with ZERO side effects
  const needsConfirm = (await install({ filePath: v5File }, event)) as {
    replaceConfirmationRequired: boolean;
  };
  assert.equal(needsConfirm.replaceConfirmationRequired, true);

  await setEnabled(
    {
      extensionId: installed.extension.id,
      installationId: installed.extension.installationId,
      enabled: true,
    },
    event,
  );
  const catalogRes = (await uiCatalog({}, event)) as { entries: Array<{ extensionId: string }> };
  assert.equal(catalogRes.entries.length, 1);

  // Child iframe rejected for uiCatalog
  await assert.rejects(
    uiCatalog(
      {},
      {
        ...event,
        senderFrame: { url: 'app://space/__space-extension-frame' } as WebFrameMain,
      },
    ),
    /primary application/,
  );

  await uninstall(
    {
      extensionId: installed.extension.id,
      installationId: installed.extension.installationId,
    },
    event,
  );
  assert.deepEqual(deactivateCalls, []);

  // Connector-bearing v4 extension DOES deactivate ONLY its own extensionId on replace/disable/uninstall
  const html = '<!doctype html><html><body>p</body></html>';
  const v4Zip = new JSZip();
  v4Zip.file(
    'manifest.json',
    JSON.stringify({
      formatVersion: 1,
      hostApiVersion: 4,
      id: 'kodax.partner-library',
      name: 'Partner',
      description: '',
      version: '0.1.0',
      ui: { entry: 'ui/index.html', sha256: createHash('sha256').update(html).digest('hex') },
      experts: [],
      connectors: [
        { id: 'feishu-docs', adapter: 'feishu-cli', name: '飞书', description: '飞书' },
      ],
    }),
  );
  v4Zip.file('ui/index.html', html);
  const v4File = path.join(dir, 'partner.space-extension');
  await fs.writeFile(
    v4File,
    await v4Zip.generateAsync({ type: 'nodebuffer', platform: 'UNIX', compression: 'STORE' }),
  );
  await install({ filePath: v4File }, event);
  // Enabling a connector-bearing extension MUST NOT call deactivateConnector; only disable/uninstall/replace may!
  await setEnabled({ extensionId: 'kodax.partner-library', enabled: true }, event);
  assert.deepEqual(deactivateCalls, []);
  const viewHandler = handlers.get('space.extensions.view')!;
  const view = (await viewHandler({ extensionId: 'kodax.partner-library' }, event)) as {
    html: string;
  };
  assert.equal(view.html, html);

  // Inspect returns archive summary & existing installation info; replacing connector-bearing package invokes scoped deactivation
  const inspectHandler = handlers.get('space.extensions.inspect')!;
  const inspectedV4 = (await inspectHandler({ filePath: v4File }, event)) as {
    inspection: {
      archiveSha256: string;
      replace?: {
        existingInstallationId: string;
        existingVersion: string;
        existingInstalledAt: number;
      };
    };
  };
  assert.ok(inspectedV4.inspection.replace);
  const replacedV4 = (await install(
    {
      filePath: v4File,
      replaceConfirmation: {
        expectedArchiveSha256: inspectedV4.inspection.archiveSha256,
        expectedInstallationId: inspectedV4.inspection.replace.existingInstallationId,
        expectedVersion: inspectedV4.inspection.replace.existingVersion,
        expectedInstalledAt: inspectedV4.inspection.replace.existingInstalledAt,
      },
    },
    event,
  )) as { extension: { id: string } };
  assert.equal(replacedV4.extension.id, 'kodax.partner-library');
  assert.deepEqual(deactivateCalls, ['kodax.partner-library']);

  const listHandler = handlers.get('space.extensions.list')!;
  const listed = (await listHandler({}, event)) as { extensions: Array<{ id: string }> };
  assert.equal(listed.extensions.length, 1);

  await setEnabled({ extensionId: 'kodax.partner-library', enabled: false }, event);
  await uninstall({ extensionId: 'kodax.partner-library' }, event);
  assert.deepEqual(deactivateCalls, [
    'kodax.partner-library',
    'kodax.partner-library',
    'kodax.partner-library',
  ]);

  // Cancelled picker returns { cancelled: true } with zero side effects
  assert.deepEqual(await inspectHandler({}, event), { cancelled: true });
  assert.deepEqual(await install({}, event), { cancelled: true });

  // Concurrent IPC first installs for the same ID: only one commits, the other requires replace confirmation!
  const [raceA, raceB] = await Promise.all([
    install({ filePath: v5File }, event),
    install({ filePath: v5File }, event),
  ]);
  const results = [raceA, raceB] as Array<Record<string, unknown>>;
  assert.equal(results.filter((r) => 'extension' in r).length, 1);
  assert.equal(results.filter((r) => r.replaceConfirmationRequired === true).length, 1);
});

test('replacing a connector-bearing extension does not deadlock with active getManifest tasks and never deactivates on invalid confirmation', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'space-ext-ipc-deadlock-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new SpaceExtensionStore(path.join(dir, 'extensions'));
  const handlers = new Map<
    string,
    (input: unknown, event: IpcMainInvokeEvent) => Promise<unknown>
  >();
  const deactivateCalls: Array<string | undefined> = [];
  let inFlightManifestCheck: (() => Promise<void>) | undefined;

  registerSpaceExtensionChannels(
    ((channel: string, handler: (input: unknown, event: IpcMainInvokeEvent) => Promise<unknown>) => {
      handlers.set(channel, handler);
    }) as never,
    {
      store,
      deactivateConnector: async (extensionId, op) => {
        deactivateCalls.push(extensionId);
        if (inFlightManifestCheck) await inFlightManifestCheck();
        return op();
      },
      publishChanged: async () => undefined,
      chooseArchive: async () => undefined,
    },
  );

  const mainFrame = { url: 'app://space/index.html' } as WebFrameMain;
  const sender = { id: 712, mainFrame, isDestroyed: () => false } as WebContents;
  setRendererTarget(() => sender);
  t.after(() => setRendererTarget(() => null));
  const event = { sender, senderFrame: mainFrame } as IpcMainInvokeEvent;

  const html = '<!doctype html><html><body>p</body></html>';
  const buildV4 = async (version: string): Promise<string> => {
    const zip = new JSZip();
    zip.file(
      'manifest.json',
      JSON.stringify({
        formatVersion: 1,
        hostApiVersion: 4,
        id: 'kodax.partner-library',
        name: 'Partner',
        description: '',
        version,
        ui: { entry: 'ui/index.html', sha256: createHash('sha256').update(html).digest('hex') },
        experts: [],
        connectors: [
          { id: 'feishu-docs', adapter: 'feishu-cli', name: '飞书', description: '飞书' },
        ],
      }),
    );
    zip.file('ui/index.html', html);
    const archivePath = path.join(dir, `partner-${version}.space-extension`);
    await fs.writeFile(
      archivePath,
      await zip.generateAsync({ type: 'nodebuffer', platform: 'UNIX', compression: 'STORE' }),
    );
    return archivePath;
  };

  const install = handlers.get('space.extensions.install')!;
  const setEnabled = handlers.get('space.extensions.setEnabled')!;
  const inspect = handlers.get('space.extensions.inspect')!;

  const v1 = await buildV4('0.1.0');
  const v2 = await buildV4('0.2.0');
  await install({ filePath: v1 }, event);
  await setEnabled({ extensionId: 'kodax.partner-library', enabled: true }, event);

  const inspected = (await inspect({ filePath: v2 }, event)) as {
    inspection: {
      archiveSha256: string;
      replace: {
        existingInstallationId: string;
        existingVersion: string;
        existingInstalledAt: number;
      };
    };
  };

  // Invalid replaceConfirmation MUST reject BEFORE triggering connector deactivation!
  await assert.rejects(
    install(
      {
        filePath: v2,
        replaceConfirmation: {
          expectedArchiveSha256: '0'.repeat(64),
          expectedInstallationId: inspected.inspection.replace.existingInstallationId,
          expectedVersion: inspected.inspection.replace.existingVersion,
          expectedInstalledAt: inspected.inspection.replace.existingInstalledAt,
        },
      },
      event,
    ),
    /archive changed/i,
  );
  assert.deepEqual(deactivateCalls, []);

  // Valid replaceConfirmation: active connector task calls store.getManifest while deactivateConnector waits -> MUST NOT DEADLOCK!
  let manifestChecked = false;
  inFlightManifestCheck = async () => {
    const manifest = await store.getManifest('kodax.partner-library');
    assert.equal(manifest.version, '0.1.0');
    manifestChecked = true;
  };
  const replaced = (await Promise.race([
    install(
      {
        filePath: v2,
        replaceConfirmation: {
          expectedArchiveSha256: inspected.inspection.archiveSha256,
          expectedInstallationId: inspected.inspection.replace.existingInstallationId,
          expectedVersion: inspected.inspection.replace.existingVersion,
          expectedInstalledAt: inspected.inspection.replace.existingInstalledAt,
        },
      },
      event,
    ),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Deadlock detected during connector replacement')), 3000),
    ),
  ])) as { extension: { version: string } };
  assert.equal(manifestChecked, true);
  assert.equal(replaced.extension.version, '0.2.0');
  assert.deepEqual(deactivateCalls, ['kodax.partner-library']);

  // If archive changes WHILE deactivateConnector is waiting, final commit re-validates and rejects!
  const v3 = await buildV4('0.3.0');
  const inspectedV3 = (await inspect({ filePath: v3 }, event)) as {
    inspection: {
      archiveSha256: string;
      replace: {
        existingInstallationId: string;
        existingVersion: string;
        existingInstalledAt: number;
      };
    };
  };
  await setEnabled({ extensionId: 'kodax.partner-library', enabled: true }, event);
  inFlightManifestCheck = async () => {
    // Mutate archive on disk while deactivation is in flight
    await fs.copyFile(v2, v3);
  };
  await assert.rejects(
    install(
      {
        filePath: v3,
        replaceConfirmation: {
          expectedArchiveSha256: inspectedV3.inspection.archiveSha256,
          expectedInstallationId: inspectedV3.inspection.replace.existingInstallationId,
          expectedVersion: inspectedV3.inspection.replace.existingVersion,
          expectedInstalledAt: inspectedV3.inspection.replace.existingInstalledAt,
        },
      },
      event,
    ),
    /archive changed/i,
  );
});

test('extension.homePrefs IPC channels enforce main-frame sender, verify live layout, reject stale revision, broadcast changes, and never auto-switch on install/enable', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'space-home-prefs-ipc-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new SpaceExtensionStore(path.join(dir, 'extensions'));
  const { SpaceExtensionHomePrefsStore } = await import('../space-extensions/home-prefs.js');
  const homePrefs = new SpaceExtensionHomePrefsStore(
    path.join(dir, 'space', 'extension-home-prefs.json'),
    store,
  );
  const broadcasts: Array<{ surface: string; revision: number }> = [];
  const handlers = new Map<
    string,
    (input: unknown, event: IpcMainInvokeEvent) => Promise<unknown>
  >();

  registerSpaceExtensionChannels(
    ((channel: string, handler: (input: unknown, event: IpcMainInvokeEvent) => Promise<unknown>) => {
      handlers.set(channel, handler);
    }) as never,
    {
      store,
      homePrefs,
      publishChanged: async () => undefined,
      publishHomePrefsChanged: (payload) => {
        broadcasts.push({ surface: payload.surface, revision: payload.revision });
      },
    },
  );

  const mainFrame = { url: 'app://space/index.html' } as WebFrameMain;
  const sender = { id: 730, mainFrame, isDestroyed: () => false } as WebContents;
  setRendererTarget(() => sender);
  t.after(() => setRendererTarget(() => null));
  const event = { sender, senderFrame: mainFrame } as IpcMainInvokeEvent;

  const zip = new JSZip();
  zip.file(
    'manifest.json',
    JSON.stringify({
      formatVersion: 1,
      hostApiVersion: 7,
      id: 'example.brand-home',
      name: '品牌首页',
      version: '1.0.0',
      requiredHostCapabilities: ['spaceHomeV1'],
      commands: [],
      contributes: {
        homeLayouts: [
          {
            id: 'office-home',
            title: '办公居中首页',
            layout: 'centered',
            hero: { title: '欢迎使用' },
            sections: ['hero', 'composer', 'sharedCards'],
          },
        ],
      },
    }),
  );
  const archivePath = path.join(dir, 'brand.space-extension');
  await fs.writeFile(
    archivePath,
    await zip.generateAsync({ type: 'nodebuffer', platform: 'UNIX', compression: 'STORE' }),
  );

  const install = handlers.get('space.extensions.install')!;
  const setEnabled = handlers.get('space.extensions.setEnabled')!;
  const prefsGet = handlers.get('extension.homePrefs.get')!;
  const prefsSet = handlers.get('extension.homePrefs.set')!;
  const prefsReset = handlers.get('extension.homePrefs.resetDefault')!;

  // Child iframe rejected
  await assert.rejects(
    prefsGet(
      {},
      { ...event, senderFrame: { url: 'app://space/__space-extension-frame' } as WebFrameMain },
    ),
    /primary application/,
  );

  // Install & enable -> zero preference change, zero broadcast
  const installed = (await install({ filePath: archivePath }, event)) as {
    extension: { id: string; installationId: string; manifestSha256: string };
  };
  await setEnabled(
    {
      extensionId: installed.extension.id,
      installationId: installed.extension.installationId,
      enabled: true,
    },
    event,
  );
  const initial = (await prefsGet({}, event)) as {
    prefs: {
      code: { revision: number; selectedHomeLayout: unknown };
      partner: { revision: number; selectedHomeLayout: unknown };
    };
  };
  assert.equal(initial.prefs.code.selectedHomeLayout, null);
  assert.equal(initial.prefs.partner.selectedHomeLayout, null);
  assert.deepEqual(broadcasts, []);

  // Apply to partner -> broadcasts revision 1 for partner
  const ref = {
    installationId: installed.extension.installationId,
    extensionId: installed.extension.id,
    layoutId: 'office-home',
    manifestSha256: installed.extension.manifestSha256,
  };
  const setRes = (await prefsSet(
    { surface: 'partner', expectedRevision: 0, selectedHomeLayout: ref },
    event,
  )) as { surfacePrefs: { revision: number; selectedHomeLayout: unknown } };
  assert.equal(setRes.surfacePrefs.revision, 1);
  assert.deepEqual(setRes.surfacePrefs.selectedHomeLayout, ref);
  assert.deepEqual(broadcasts, [{ surface: 'partner', revision: 1 }]);

  // Stale expectedRevision rejected with no broadcast
  await assert.rejects(
    prefsSet({ surface: 'partner', expectedRevision: 0, selectedHomeLayout: null }, event),
    /revision conflict/i,
  );
  assert.deepEqual(broadcasts, [{ surface: 'partner', revision: 1 }]);

  // Reset default -> broadcasts revision 2
  const resetRes = (await prefsReset({ surface: 'partner', expectedRevision: 1 }, event)) as {
    surfacePrefs: { revision: number; selectedHomeLayout: unknown };
  };
  assert.equal(resetRes.surfacePrefs.revision, 2);
  assert.equal(resetRes.surfacePrefs.selectedHomeLayout, null);
  assert.deepEqual(broadcasts, [
    { surface: 'partner', revision: 1 },
    { surface: 'partner', revision: 2 },
  ]);
});

test('extension.menuContext.update enforces primary main frame, identifies sender via event.sender.id, and ignores auxiliary windows', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'space-ext-menu-ipc-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new SpaceExtensionStore(path.join(dir, 'extensions'));
  let menuBuildCount = 0;
  const menuController = new ExtensionApplicationMenuController({
    platform: 'darwin',
    getAppName: () => 'KodaX Space',
    getLocale: () => 'en-US',
    getFocusedWebContents: () => null,
    listUiCatalog: () => store.listUiCatalog(),
    applyMenuTemplate: () => {
      menuBuildCount += 1;
    },
  });
  menuController.registry.registerMainWindow(901);

  const handlers = new Map<
    string,
    (input: unknown, event: IpcMainInvokeEvent) => Promise<unknown>
  >();
  registerSpaceExtensionChannels(
    ((channel: string, handler: (input: unknown, event: IpcMainInvokeEvent) => Promise<unknown>) => {
      handlers.set(channel, handler);
    }) as never,
    {
      store,
      menuController,
      publishChanged: async () => undefined,
      chooseArchive: async () => undefined,
    },
  );

  const mainFrame = { url: 'app://space/index.html' } as WebFrameMain;
  const mainSender = { id: 901, mainFrame, isDestroyed: () => false } as WebContents;
  const auxSender = { id: 902, mainFrame, isDestroyed: () => false } as WebContents;
  setRendererTarget(() => mainSender);
  t.after(() => setRendererTarget(() => null));

  const updateMenuContext = handlers.get('extension.menuContext.update')!;
  const validEvent = { sender: mainSender, senderFrame: mainFrame } as IpcMainInvokeEvent;

  // Auxiliary window sender rejected by primary main-frame gate
  await assert.rejects(
    updateMenuContext(
      {
        contextGeneration: 1,
        surface: 'code',
        eligible: true,
        sessionId: null,
        projectRoot: null,
      },
      { sender: auxSender, senderFrame: mainFrame } as IpcMainInvokeEvent,
    ),
    /primary application/,
  );

  // Child extension iframe rejected
  await assert.rejects(
    updateMenuContext(
      {
        contextGeneration: 1,
        surface: 'code',
        eligible: true,
        sessionId: null,
        projectRoot: null,
      },
      {
        sender: mainSender,
        senderFrame: { url: 'app://space/__space-extension-frame' } as WebFrameMain,
      } as IpcMainInvokeEvent,
    ),
    /primary application/,
  );

  // Primary main frame accepted and triggers macOS menu rebuild
  const res1 = (await updateMenuContext(
    {
      contextGeneration: 1,
      surface: 'partner',
      eligible: true,
      sessionId: 'sess-p1',
      projectRoot: '/workspace/partner',
    },
    validEvent,
  )) as { accepted: boolean; menuRevision: number };
  assert.equal(res1.accepted, true);
  assert.equal(menuBuildCount, 1);
  assert.equal(menuController.registry.getWindowContext(901)?.surface, 'partner');

  // Stale lower generation rejected without rebuilding menu
  const resStale = (await updateMenuContext(
    {
      contextGeneration: 0,
      surface: 'code',
      eligible: false,
      sessionId: null,
      projectRoot: null,
    },
    validEvent,
  )) as { accepted: boolean; menuRevision: number };
  assert.equal(resStale.accepted, false);
  assert.equal(menuBuildCount, 1);
});

test('extension.homePrefs.update and setMinimalMode enforce sender, conflict rejection, broadcast, and rebuild native menu', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'space-ext-prefs-t6-ipc-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new SpaceExtensionStore(path.join(dir, 'extensions'));
  const homePrefs = new SpaceExtensionHomePrefsStore(
    path.join(dir, 'space', 'extension-home-prefs.json'),
    store,
  );
  let menuBuildCount = 0;
  const menuController = new ExtensionApplicationMenuController({
    platform: 'darwin',
    getAppName: () => 'KodaX Space',
    getLocale: () => 'en-US',
    getFocusedWebContents: () => null,
    listUiCatalog: () => store.listUiCatalog(),
    getHomePrefs: () => homePrefs.get(),
    applyMenuTemplate: () => {
      menuBuildCount += 1;
    },
  });

  const broadcasts: Array<{ surface: string; revision: number; minimalMode: boolean }> = [];
  const handlers = new Map<
    string,
    (input: unknown, event: IpcMainInvokeEvent) => Promise<unknown>
  >();
  registerSpaceExtensionChannels(
    ((channel: string, handler: (input: unknown, event: IpcMainInvokeEvent) => Promise<unknown>) => {
      handlers.set(channel, handler);
    }) as never,
    {
      store,
      homePrefs,
      menuController,
      publishChanged: async () => undefined,
      publishHomePrefsChanged: async (payload) => {
        broadcasts.push({
          surface: payload.surface,
          revision: payload.revision,
          minimalMode: payload.prefs[payload.surface].minimalMode,
        });
      },
      chooseArchive: async () => undefined,
    },
  );

  const mainFrame = { url: 'app://space/index.html' } as WebFrameMain;
  const sender = { id: 88, mainFrame, isDestroyed: () => false } as WebContents;
  setRendererTarget(() => sender);
  t.after(() => setRendererTarget(() => null));
  const event = { sender, senderFrame: mainFrame } as IpcMainInvokeEvent;

  const updateHandler = handlers.get('extension.homePrefs.update')!;
  const minimalHandler = handlers.get('extension.homePrefs.setMinimalMode')!;
  assert.ok(updateHandler);
  assert.ok(minimalHandler);

  const instId = '11111111-1111-4111-8111-111111111111';
  const hiddenEntry = {
    placement: 'homeSections' as const,
    installationId: instId,
    contributionKind: 'card' as const,
    localId: 'leads',
    commandId: 'follow-up',
  };
  const updated = (await updateHandler(
    {
      surface: 'code',
      expectedRevision: 0,
      hiddenEntries: [hiddenEntry],
    },
    event,
  )) as { surfacePrefs: { revision: number; hiddenEntries: unknown[] } };
  assert.equal(updated.surfacePrefs.revision, 1);
  assert.deepEqual(updated.surfacePrefs.hiddenEntries, [hiddenEntry]);
  assert.equal(menuBuildCount, 1);

  // Stale revision rejected without broadcast or menu rebuild
  await assert.rejects(
    minimalHandler({ surface: 'code', expectedRevision: 0, minimalMode: true }, event),
    /revision conflict/i,
  );
  assert.equal(menuBuildCount, 1);

  // Valid setMinimalMode -> revision 2, preserves hiddenEntries, broadcasts, rebuilds menu
  const minimal = (await minimalHandler(
    { surface: 'code', expectedRevision: 1, minimalMode: true },
    event,
  )) as { surfacePrefs: { revision: number; minimalMode: boolean; hiddenEntries: unknown[] } };
  assert.equal(minimal.surfacePrefs.revision, 2);
  assert.equal(minimal.surfacePrefs.minimalMode, true);
  assert.deepEqual(minimal.surfacePrefs.hiddenEntries, [hiddenEntry]);
  assert.equal(menuBuildCount, 2);
  assert.deepEqual(broadcasts, [
    { surface: 'code', revision: 1, minimalMode: false },
    { surface: 'code', revision: 2, minimalMode: true },
  ]);
});
