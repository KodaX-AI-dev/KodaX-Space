import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { IpcMainInvokeEvent, WebContents, WebFrameMain } from 'electron';
import { build } from 'esbuild';
import JSZip from 'jszip';
import { PNG } from 'pngjs';
import type {
  PushPayload,
  SpaceExtensionT,
  SpaceExtensionUiCatalogEntryT,
} from '@kodax-space/space-ipc-schema';
import { setRendererTarget } from '../ipc/push.js';
import { registerSpaceExtensionChannels } from '../ipc/space-extensions.js';
import {
  reserveSkillOperation,
  saveSkillReceipt,
  skillOperation,
} from '../kodax/skill-receipts.js';
import {
  ExtensionApplicationMenuController,
  type DispatchTargetWebContents,
} from './application-menu.js';
import { SpaceExtensionHomePrefsStore } from './home-prefs.js';
import { SpaceExtensionStore } from './store.js';

const REPO_ROOT = path.resolve(fileURLToPath(new URL('../../../..', import.meta.url)));
const FROZEN_V5_COMMIT = 'ee6a407e';
const FROZEN_V6_COMMIT = 'bef23066';

function hasGitCommit(rev: string): boolean {
  try {
    execFileSync('git', ['rev-parse', '--verify', `${rev}^{commit}`], {
      cwd: REPO_ROOT,
      stdio: 'ignore',
    });
    return true;
  } catch {
    return false;
  }
}

function makeBrandPngBytes(r = 0x18, g = 0x70, b = 0xd8): { bytes: Buffer; sha256: string } {
  const png = new PNG({ width: 24, height: 24 });
  for (let i = 0; i < 24 * 24; i += 1) {
    png.data[i * 4] = r;
    png.data[i * 4 + 1] = g;
    png.data[i * 4 + 2] = b;
    png.data[i * 4 + 3] = 0xff;
  }
  const bytes = PNG.sync.write(png, { colorType: 6 });
  return { bytes, sha256: createHash('sha256').update(bytes).digest('hex') };
}

async function writeFullV7Archive(
  dir: string,
  filename: string,
  options: {
    readonly id?: string;
    readonly name?: string;
    readonly version?: string;
    readonly layoutId?: string;
    readonly menuCommandId?: string;
    readonly brandRgb?: readonly [number, number, number];
  } = {},
): Promise<{ readonly archivePath: string; readonly brandBytes: Buffer; readonly brandSha: string }> {
  const [r, g, b] = options.brandRgb ?? [0x18, 0x70, 0xd8];
  const { bytes: brandBytes, sha256: brandSha } = makeBrandPngBytes(r, g, b);
  const cmdId = options.menuCommandId ?? 'weekly-brief';
  const layoutId = options.layoutId ?? 'office-centered';
  const manifest = {
    formatVersion: 1,
    hostApiVersion: 7,
    id: options.id ?? 'example.office-suite',
    name: options.name ?? 'Office Suite',
    description: 'Full v7 pack with home layout, brand image, cards, and application menu',
    version: options.version ?? '1.0.0',
    requiredHostCapabilities: [
      'spaceUiQuickActionsV1',
      'spaceHomeV1',
      'spaceApplicationMenuV1',
    ],
    commands: [
      {
        id: cmdId,
        title: 'Weekly Brief',
        description: 'Prepare weekly summary',
        icon: 'clipboard-list',
        action: { type: 'composer.insertText', text: 'Draft a concise weekly brief:\n' },
      },
    ],
    contributes: {
      homeSections: [{ id: 'office-tasks', title: 'Office Tasks', commands: [cmdId] }],
      homeLayouts: [
        {
          id: layoutId,
          title: 'Office Centered',
          layout: 'centered',
          hero: {
            title: 'Office Workspace',
            description: 'Offline branded team home',
            image: { path: 'assets/brand.png', sha256: brandSha },
          },
          sections: ['hero', 'composer', 'featured', 'sharedCards', 'builtIn'],
          featured: 'office-tasks',
        },
      ],
      applicationMenus: [{ id: 'office-menu', title: 'Office Tools', commands: [cmdId] }],
    },
  };
  const zip = new JSZip();
  zip.file('manifest.json', JSON.stringify(manifest));
  zip.file('assets/brand.png', brandBytes);
  const archivePath = path.join(dir, filename);
  await fs.writeFile(
    archivePath,
    await zip.generateAsync({ type: 'nodebuffer', platform: 'UNIX', compression: 'STORE' }),
  );
  return { archivePath, brandBytes, brandSha };
}

async function writeZeroCommandV7LayoutArchive(
  dir: string,
  filename: string,
  options: { readonly id?: string; readonly name?: string; readonly version?: string } = {},
): Promise<string> {
  const { bytes: brandBytes, sha256: brandSha } = makeBrandPngBytes(0x22, 0x99, 0x55);
  const zip = new JSZip();
  zip.file(
    'manifest.json',
    JSON.stringify({
      formatVersion: 1,
      hostApiVersion: 7,
      id: options.id ?? 'example.brand-layout-only',
      name: options.name ?? 'Brand Layout Only',
      description: 'Zero-command layout pack',
      version: options.version ?? '1.0.0',
      requiredHostCapabilities: ['spaceHomeV1'],
      commands: [],
      contributes: {
        homeLayouts: [
          {
            id: 'brand-compact',
            title: 'Brand Compact',
            layout: 'compact',
            hero: {
              title: 'Zero-Command Brand Home',
              image: { path: 'assets/brand.png', sha256: brandSha },
            },
            sections: ['hero', 'composer', 'sharedCards'],
          },
        ],
      },
    }),
  );
  zip.file('assets/brand.png', brandBytes);
  const archivePath = path.join(dir, filename);
  await fs.writeFile(
    archivePath,
    await zip.generateAsync({ type: 'nodebuffer', platform: 'UNIX', compression: 'STORE' }),
  );
  return archivePath;
}

async function writeV6SkillArchive(dir: string, filename: string): Promise<string> {
  const zip = new JSZip();
  zip.file(
    'manifest.json',
    JSON.stringify({
      formatVersion: 1,
      hostApiVersion: 6,
      id: 'org.example.finance-actions',
      name: 'Finance Actions',
      description: 'v6 skill binding pack',
      version: '1.0.0',
      requiredHostCapabilities: ['spaceUiQuickActionsV1', 'spaceSkillDraftV1'],
      commands: [
        {
          id: 'expense-check',
          title: 'Expense Check',
          action: {
            type: 'composer.prepareSkill',
            target: { kind: 'skill', provider: 'org.example.finance', key: 'expense-query' },
            text: 'Check monthly expense report',
          },
        },
      ],
      contributes: {
        composerQuickActions: [{ command: 'expense-check' }],
      },
    }),
  );
  const archivePath = path.join(dir, filename);
  await fs.writeFile(
    archivePath,
    await zip.generateAsync({ type: 'nodebuffer', platform: 'UNIX', compression: 'STORE' }),
  );
  return archivePath;
}

interface FrozenStoreInstance {
  list(): Promise<Array<{ id: string; installationId: string; status: string; commandCount: number }>>;
  listUiCatalog(): Promise<SpaceExtensionUiCatalogEntryT[]>;
  inspectArchive(archivePath: string): Promise<unknown>;
  install(archivePath: string): Promise<{ extension?: SpaceExtensionT }>;
  setEnabled(extensionId: string, enabled: boolean, installationId?: string): Promise<SpaceExtensionT>;
  uninstall(extensionId: string, installationId?: string): Promise<boolean>;
}

interface FrozenStoreCtor {
  new (rootDir: string): FrozenStoreInstance;
}

async function loadFrozenStore(commit: string, outDir: string): Promise<FrozenStoreCtor> {
  const outfile = path.join(outDir, `frozen-${commit}.cjs`);
  await build({
    entryPoints: [path.join(REPO_ROOT, 'apps/desktop/electron/space-extensions/store.ts')],
    bundle: true,
    platform: 'node',
    outfile,
    alias: {
      '@kodax-space/space-ipc-schema': path.join(
        REPO_ROOT,
        'packages/space-ipc-schema/src/channels/space-extension.ts',
      ),
    },
    plugins: [
      {
        name: `frozen-${commit}`,
        setup(pluginBuild) {
          pluginBuild.onLoad({ filter: /\.ts$/ }, ({ path: file }) => {
            if (file.includes('node_modules')) return;
            const rel = path.relative(REPO_ROOT, file).split(path.sep).join('/');
            return {
              loader: 'ts',
              contents: execFileSync('git', ['show', `${commit}:${rel}`], {
                cwd: REPO_ROOT,
              }),
            };
          });
        },
      },
    ],
  });
  const mod = createRequire(import.meta.url)(outfile) as {
    SpaceExtensionStore: FrozenStoreCtor;
  };
  return mod.SpaceExtensionStore;
}

async function createIpcHarness(t: TestContext) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'f157-t7-ipc-'));
  const store = new SpaceExtensionStore(path.join(dir, 'extensions'));
  const homePrefs = new SpaceExtensionHomePrefsStore(
    path.join(dir, 'space', 'extension-home-prefs.json'),
    store,
  );
  const dispatches: Array<{ channel: string; payload: unknown }> = [];
  const mainFrame = {
    url: 'app://space/index.html',
    send: (channel: string, payload: unknown) => {
      dispatches.push({ channel, payload });
    },
  };
  const focusedTarget: DispatchTargetWebContents = {
    id: 951,
    isDestroyed: () => false,
    mainFrame,
    send: (channel, payload) => {
      dispatches.push({ channel, payload });
    },
  };
  let lastMenuTemplate: Electron.MenuItemConstructorOptions[] = [];
  const menuController = new ExtensionApplicationMenuController({
    platform: 'darwin',
    getAppName: () => 'KodaX Space',
    getLocale: () => 'en-US',
    getFocusedWebContents: () => focusedTarget,
    listUiCatalog: () => store.listUiCatalog(),
    getHomePrefs: () => homePrefs.get(),
    applyMenuTemplate: (template) => {
      lastMenuTemplate = template;
    },
  });
  menuController.registry.registerMainWindow(951);
  menuController.registry.setFocusedWindow(951);

  const prefsBroadcasts: Array<PushPayload<'extension.homePrefs.changed'>> = [];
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
      publishHomePrefsChanged: (payload) => {
        prefsBroadcasts.push(payload);
      },
    },
  );

  const sender = {
    id: 951,
    mainFrame: mainFrame as unknown as WebFrameMain,
    isDestroyed: () => false,
  } as WebContents;
  setRendererTarget(() => sender);
  t.after(async () => {
    setRendererTarget(() => null);
    homePrefs.dispose();
    await fs.rm(dir, { recursive: true, force: true });
  });

  const event = { sender, senderFrame: sender.mainFrame } as IpcMainInvokeEvent;
  const invoke = <T>(channel: string, input: unknown): Promise<T> =>
    handlers.get(channel)!(input, event) as Promise<T>;

  await invoke('extension.menuContext.update', {
    contextGeneration: 1,
    surface: 'partner',
    eligible: true,
    sessionId: 'sess-1',
    projectRoot: '/repo',
  });

  return {
    dir,
    store,
    homePrefs,
    menuController,
    dispatches,
    prefsBroadcasts,
    invoke,
    focusedTarget,
    getLastMenuTemplate: () => lastMenuTemplate,
  };
}

test('T7 disable invalidates selectedHomeLayout with zero resurrection on re-enable, removes menu & rejects stale dispatch, and preserves sibling pack and preferences', async (t) => {
  const h = await createIpcHarness(t);

  const office = await writeFullV7Archive(h.dir, 'office.space-extension');
  const sibling = await writeFullV7Archive(h.dir, 'sibling.space-extension', {
    id: 'example.sibling-suite',
    name: 'Sibling Suite',
    layoutId: 'sibling-home',
    menuCommandId: 'sibling-cmd',
    brandRgb: [0xd0, 0x40, 0x20],
  });

  const officeInst = (
    await h.invoke<{ extension: SpaceExtensionT }>('space.extensions.install', {
      filePath: office.archivePath,
    })
  ).extension;
  const siblingInst = (
    await h.invoke<{ extension: SpaceExtensionT }>('space.extensions.install', {
      filePath: sibling.archivePath,
    })
  ).extension;

  const officeEnabled = (
    await h.invoke<{ extension: SpaceExtensionT }>('space.extensions.setEnabled', {
      extensionId: officeInst.id,
      installationId: officeInst.installationId,
      enabled: true,
    })
  ).extension;
  const siblingEnabled = (
    await h.invoke<{ extension: SpaceExtensionT }>('space.extensions.setEnabled', {
      extensionId: siblingInst.id,
      installationId: siblingInst.installationId,
      enabled: true,
    })
  ).extension;
  assert.ok(officeEnabled.manifestSha256 && siblingEnabled.manifestSha256);

  // Select office layout on partner, sibling layout on code, plus sibling section order on partner
  const officeRef = {
    installationId: officeEnabled.installationId,
    extensionId: officeEnabled.id,
    layoutId: 'office-centered',
    manifestSha256: officeEnabled.manifestSha256,
  };
  const siblingRef = {
    installationId: siblingEnabled.installationId,
    extensionId: siblingEnabled.id,
    layoutId: 'sibling-home',
    manifestSha256: siblingEnabled.manifestSha256,
  };
  await h.invoke('extension.homePrefs.update', {
    surface: 'partner',
    expectedRevision: 0,
    selectedHomeLayout: officeRef,
    sectionOrder: {
      homeSections: [{ installationId: siblingEnabled.installationId, localId: 'office-tasks' }],
      applicationMenus: [],
    },
  });
  await h.invoke('extension.homePrefs.set', {
    surface: 'code',
    expectedRevision: 0,
    selectedHomeLayout: siblingRef,
  });
  h.prefsBroadcasts.length = 0;

  const menuRevisionBeforeDisable = h.menuController.registry.menuRevision;

  // Disable office pack -> MUST immediately clear partner.selectedHomeLayout and broadcast!
  await h.invoke('space.extensions.setEnabled', {
    extensionId: officeEnabled.id,
    installationId: officeEnabled.installationId,
    enabled: false,
  });

  const prefsAfterDisable = await h.homePrefs.get();
  assert.equal(prefsAfterDisable.partner.selectedHomeLayout, null);
  assert.equal(prefsAfterDisable.partner.revision, 2);
  assert.deepEqual(prefsAfterDisable.partner.sectionOrder.homeSections, [
    { installationId: siblingEnabled.installationId, localId: 'office-tasks' },
  ]);
  // Sibling layout on code MUST remain untouched!
  assert.deepEqual(prefsAfterDisable.code.selectedHomeLayout, siblingRef);
  assert.equal(prefsAfterDisable.code.revision, 1);

  // extension.homePrefs.changed broadcast fired for partner ONLY
  assert.deepEqual(
    h.prefsBroadcasts.map((b) => ({ surface: b.surface, revision: b.revision })),
    [{ surface: 'partner', revision: 2 }],
  );

  // Stale menu dispatch for disabled office pack rejected with ZERO delivery
  const staleDispatch = await h.menuController.registry.dispatchMenuItem({
    menuRevision: menuRevisionBeforeDisable,
    installationId: officeEnabled.installationId,
    installedAt: officeEnabled.installedAt,
    commandId: 'weekly-brief',
    getFocusedWebContents: () => h.focusedTarget,
    listUiCatalog: () => h.store.listUiCatalog(),
    getHomePrefs: () => h.homePrefs.get(),
  });
  assert.equal(staleDispatch.dispatched, false);
  assert.equal(h.dispatches.length, 0);

  // Sibling menu still dispatches cleanly at the refreshed menuRevision
  const siblingDispatch = await h.menuController.registry.dispatchMenuItem({
    menuRevision: h.menuController.registry.menuRevision,
    installationId: siblingEnabled.installationId,
    installedAt: siblingEnabled.installedAt,
    commandId: 'sibling-cmd',
    getFocusedWebContents: () => h.focusedTarget,
    listUiCatalog: () => h.store.listUiCatalog(),
    getHomePrefs: () => h.homePrefs.get(),
  });
  assert.equal(siblingDispatch.dispatched, true);
  assert.equal(h.dispatches.length, 1);

  // Re-enabling office pack MUST NOT resurrect old partner.selectedHomeLayout!
  await h.invoke('space.extensions.setEnabled', {
    extensionId: officeEnabled.id,
    installationId: officeEnabled.installationId,
    enabled: true,
  });
  const prefsAfterReenable = await h.homePrefs.get();
  assert.equal(prefsAfterReenable.partner.selectedHomeLayout, null);
  assert.equal(prefsAfterReenable.partner.revision, 2);

  // Direct store toggle (disable -> re-enable without IPC in between) also never resurrects,
  // and explicitly re-selecting on partner does NOT resurrect code!
  await h.homePrefs.setSelectedHomeLayout('partner', 2, officeRef);
  await h.homePrefs.setSelectedHomeLayout('code', 1, officeRef);
  await h.store.setEnabled(officeEnabled.id, false, officeEnabled.installationId);
  await h.store.setEnabled(officeEnabled.id, true, officeEnabled.installationId);
  await h.homePrefs.setSelectedHomeLayout('partner', 3, officeRef);
  const prefsAfterDirectToggle = await h.homePrefs.get();
  assert.deepEqual(prefsAfterDirectToggle.partner.selectedHomeLayout, officeRef);
  assert.equal(prefsAfterDirectToggle.code.selectedHomeLayout, null);
  assert.equal(prefsAfterDirectToggle.code.revision, 3);
});

test('T7 disk corruption of manifest.json or assets/brand.png isolates only the corrupted pack, aborts activation, invalidates selectedHomeLayout, rejects menu dispatch, and never resurrects when file is restored', async (t) => {
  for (const targetFile of ['assets/brand.png', 'manifest.json'] as const) {
    await t.test(`corrupting ${targetFile}`, async (st) => {
      const h = await createIpcHarness(st);
      const office = await writeFullV7Archive(h.dir, 'office.space-extension');
      const sibling = await writeFullV7Archive(h.dir, 'sibling.space-extension', {
        id: 'example.sibling-suite',
        name: 'Sibling Suite',
        layoutId: 'sibling-home',
        menuCommandId: 'sibling-cmd',
      });

      const officeInst = (
        await h.invoke<{ extension: SpaceExtensionT }>('space.extensions.install', {
          filePath: office.archivePath,
        })
      ).extension;
      const siblingInst = (
        await h.invoke<{ extension: SpaceExtensionT }>('space.extensions.install', {
          filePath: sibling.archivePath,
        })
      ).extension;

      const officeEnabled = (
        await h.invoke<{ extension: SpaceExtensionT }>('space.extensions.setEnabled', {
          extensionId: officeInst.id,
          installationId: officeInst.installationId,
          enabled: true,
        })
      ).extension;
      const siblingEnabled = (
        await h.invoke<{ extension: SpaceExtensionT }>('space.extensions.setEnabled', {
          extensionId: siblingInst.id,
          installationId: siblingInst.installationId,
          enabled: true,
        })
      ).extension;
      assert.ok(officeEnabled.manifestSha256 && siblingEnabled.manifestSha256);

      await h.invoke('extension.homePrefs.set', {
        surface: 'partner',
        expectedRevision: 0,
        selectedHomeLayout: {
          installationId: officeEnabled.installationId,
          extensionId: officeEnabled.id,
          layoutId: 'office-centered',
          manifestSha256: officeEnabled.manifestSha256,
        },
      });
      await h.invoke('extension.homePrefs.set', {
        surface: 'code',
        expectedRevision: 0,
        selectedHomeLayout: {
          installationId: siblingEnabled.installationId,
          extensionId: siblingEnabled.id,
          layoutId: 'sibling-home',
          manifestSha256: siblingEnabled.manifestSha256,
        },
      });
      h.prefsBroadcasts.length = 0;

      const signal = h.store.activationSignal(officeEnabled.installationId);
      assert.equal(signal.aborted, false);

      const diskFile = path.join(
        h.dir,
        'extensions',
        'packages',
        officeEnabled.installationId,
        targetFile,
      );
      const originalBytes = await fs.readFile(diskFile);

      // Corrupt the file on disk while active
      await fs.writeFile(diskFile, Buffer.from('corrupted-on-disk'));

      // Even BEFORE menuController.refreshCatalog(), live menu dispatch rejects because listUiCatalog re-verifies disk!
      const dispatchOnCorrupt = await h.menuController.registry.dispatchMenuItem({
        menuRevision: h.menuController.registry.menuRevision,
        installationId: officeEnabled.installationId,
        installedAt: officeEnabled.installedAt,
        commandId: 'weekly-brief',
        getFocusedWebContents: () => h.focusedTarget,
        listUiCatalog: () => h.store.listUiCatalog(),
        getHomePrefs: () => h.homePrefs.get(),
      });
      assert.equal(dispatchOnCorrupt.dispatched, false);
      assert.equal(signal.aborted, true);

      // Listing via IPC isolates ONLY the corrupted pack and broadcasts partner selectedHomeLayout invalidation
      const listed = (await h.invoke<{ extensions: SpaceExtensionT[] }>('space.extensions.list', {}))
        .extensions;
      const byId = new Map(listed.map((e) => [e.id, e]));
      assert.equal(byId.get(officeEnabled.id)?.status, 'invalid');
      assert.equal(byId.get(siblingEnabled.id)?.status, 'active');

      const prefsAfterCorrupt = await h.homePrefs.get();
      assert.equal(prefsAfterCorrupt.partner.selectedHomeLayout, null);
      assert.equal(prefsAfterCorrupt.partner.revision, 2);
      assert.equal(prefsAfterCorrupt.code.selectedHomeLayout?.extensionId, siblingEnabled.id);
      assert.equal(prefsAfterCorrupt.code.revision, 1);

      // Restoring the corrupted bytes on disk MUST NOT resurrect partner.selectedHomeLayout!
      await fs.writeFile(diskFile, originalBytes);
      const restartedPrefs = new SpaceExtensionHomePrefsStore(
        path.join(h.dir, 'space', 'extension-home-prefs.json'),
        new SpaceExtensionStore(path.join(h.dir, 'extensions')),
      );
      st.after(() => restartedPrefs.dispose());
      const afterRestore = await restartedPrefs.get();
      assert.equal(afterRestore.partner.selectedHomeLayout, null);
      assert.equal(afterRestore.code.selectedHomeLayout?.extensionId, siblingEnabled.id);
    });
  }
});

test('T7 same-ID replacement enforces TOCTOU archive & state checks, defaults disabled with new installationId, invalidates old layout, and uninstall+reinstall never resurrects', async (t) => {
  const h = await createIpcHarness(t);
  const v1 = await writeFullV7Archive(h.dir, 'office-v1.space-extension', { version: '1.0.0' });
  const v2 = await writeFullV7Archive(h.dir, 'office-v2.space-extension', { version: '2.0.0' });

  const inst1 = (
    await h.invoke<{ extension: SpaceExtensionT }>('space.extensions.install', {
      filePath: v1.archivePath,
    })
  ).extension;
  const active1 = (
    await h.invoke<{ extension: SpaceExtensionT }>('space.extensions.setEnabled', {
      extensionId: inst1.id,
      installationId: inst1.installationId,
      enabled: true,
    })
  ).extension;
  assert.ok(active1.manifestSha256);

  await h.invoke('extension.homePrefs.set', {
    surface: 'partner',
    expectedRevision: 0,
    selectedHomeLayout: {
      installationId: active1.installationId,
      extensionId: active1.id,
      layoutId: 'office-centered',
      manifestSha256: active1.manifestSha256,
    },
  });

  // Inspect v2 replacement
  const inspected = (
    await h.invoke<{
      inspection: {
        archiveSha256: string;
        replace: {
          existingInstallationId: string;
          existingVersion: string;
          existingInstalledAt: number;
        };
      };
    }>('space.extensions.inspect', { filePath: v2.archivePath })
  ).inspection;
  assert.equal(inspected.replace.existingInstallationId, active1.installationId);

  // TOCTOU 1: Mutate v2 archive bytes on disk before confirmation -> REJECTED with ZERO mutation!
  const v2TamperedBytes = await fs.readFile(v1.archivePath);
  const v2OriginalBytes = await fs.readFile(v2.archivePath);
  await fs.writeFile(v2.archivePath, v2TamperedBytes);
  await assert.rejects(
    h.invoke('space.extensions.install', {
      filePath: v2.archivePath,
      replaceConfirmation: {
        expectedArchiveSha256: inspected.archiveSha256,
        expectedInstallationId: inspected.replace.existingInstallationId,
        expectedVersion: inspected.replace.existingVersion,
        expectedInstalledAt: inspected.replace.existingInstalledAt,
      },
    }),
    /archive changed/i,
  );
  // Active v1 and partner home layout are completely intact!
  assert.equal((await h.homePrefs.get()).partner.selectedHomeLayout?.installationId, active1.installationId);

  // Restore valid v2 archive, but pass stale installed snapshot (wrong expectedVersion) -> REJECTED!
  await fs.writeFile(v2.archivePath, v2OriginalBytes);
  await assert.rejects(
    h.invoke('space.extensions.install', {
      filePath: v2.archivePath,
      replaceConfirmation: {
        expectedArchiveSha256: inspected.archiveSha256,
        expectedInstallationId: inspected.replace.existingInstallationId,
        expectedVersion: '0.9.9',
        expectedInstalledAt: inspected.replace.existingInstalledAt,
      },
    }),
    /state changed/i,
  );

  // Confirmed replacement -> defaults to disabled, fresh installationId, invalidates selectedHomeLayout!
  const signal1 = h.store.activationSignal(active1.installationId);
  const replaced = (
    await h.invoke<{ extension: SpaceExtensionT }>('space.extensions.install', {
      filePath: v2.archivePath,
      replaceConfirmation: {
        expectedArchiveSha256: inspected.archiveSha256,
        expectedInstallationId: inspected.replace.existingInstallationId,
        expectedVersion: inspected.replace.existingVersion,
        expectedInstalledAt: inspected.replace.existingInstalledAt,
      },
    })
  ).extension;
  assert.equal(replaced.enabled, false);
  assert.equal(replaced.status, 'disabled');
  assert.notEqual(replaced.installationId, active1.installationId);
  assert.equal(replaced.firstInstalledAt, active1.firstInstalledAt);
  assert.equal(signal1.aborted, true);
  assert.equal((await h.homePrefs.get()).partner.selectedHomeLayout, null);

  // Enabling replaced v2 does NOT resurrect old layout!
  const active2 = (
    await h.invoke<{ extension: SpaceExtensionT }>('space.extensions.setEnabled', {
      extensionId: replaced.id,
      installationId: replaced.installationId,
      enabled: true,
    })
  ).extension;
  assert.equal((await h.homePrefs.get()).partner.selectedHomeLayout, null);

  // Re-select layout on v2, then downgrade (replace with v1, isDowngrade: true) -> defaults disabled, NO resurrection!
  assert.ok(active2.manifestSha256);
  const revBeforeDowngrade = (await h.homePrefs.get()).partner.revision;
  await h.invoke('extension.homePrefs.set', {
    surface: 'partner',
    expectedRevision: revBeforeDowngrade,
    selectedHomeLayout: {
      installationId: active2.installationId,
      extensionId: active2.id,
      layoutId: 'office-centered',
      manifestSha256: active2.manifestSha256,
    },
  });
  const inspectDowngrade = (
    await h.invoke<{
      inspection: {
        archiveSha256: string;
        replace: {
          existingInstallationId: string;
          existingVersion: string;
          existingInstalledAt: number;
          isDowngrade: boolean;
        };
      };
    }>('space.extensions.inspect', { filePath: v1.archivePath })
  ).inspection;
  assert.equal(inspectDowngrade.replace.isDowngrade, true);
  const downgraded = (
    await h.invoke<{ extension: SpaceExtensionT }>('space.extensions.install', {
      filePath: v1.archivePath,
      replaceConfirmation: {
        expectedArchiveSha256: inspectDowngrade.archiveSha256,
        expectedInstallationId: inspectDowngrade.replace.existingInstallationId,
        expectedVersion: inspectDowngrade.replace.existingVersion,
        expectedInstalledAt: inspectDowngrade.replace.existingInstalledAt,
      },
    })
  ).extension;
  assert.equal(downgraded.enabled, false);
  assert.notEqual(downgraded.installationId, active2.installationId);
  assert.equal((await h.homePrefs.get()).partner.selectedHomeLayout, null);

  // Enable downgraded v1, re-select layout, then UNINSTALL and REINSTALL exact same archive -> NO resurrection!
  const activeDowngraded = (
    await h.invoke<{ extension: SpaceExtensionT }>('space.extensions.setEnabled', {
      extensionId: downgraded.id,
      installationId: downgraded.installationId,
      enabled: true,
    })
  ).extension;
  assert.equal((await h.homePrefs.get()).partner.selectedHomeLayout, null);
  assert.ok(activeDowngraded.manifestSha256);
  const revBeforeUninstall = (await h.homePrefs.get()).partner.revision;
  await h.invoke('extension.homePrefs.set', {
    surface: 'partner',
    expectedRevision: revBeforeUninstall,
    selectedHomeLayout: {
      installationId: activeDowngraded.installationId,
      extensionId: activeDowngraded.id,
      layoutId: 'office-centered',
      manifestSha256: activeDowngraded.manifestSha256,
    },
  });

  await h.invoke('space.extensions.uninstall', {
    extensionId: activeDowngraded.id,
    installationId: activeDowngraded.installationId,
  });
  assert.equal((await h.homePrefs.get()).partner.selectedHomeLayout, null);

  const reinstalled = (
    await h.invoke<{ extension: SpaceExtensionT }>('space.extensions.install', {
      filePath: v1.archivePath,
    })
  ).extension;
  assert.notEqual(reinstalled.installationId, activeDowngraded.installationId);
  await h.invoke('space.extensions.setEnabled', {
    extensionId: reinstalled.id,
    installationId: reinstalled.installationId,
    enabled: true,
  });
  assert.equal((await h.homePrefs.get()).partner.selectedHomeLayout, null);
});

test('T7 US24: disabling, corrupting, replacing, or uninstalling a v7 pack never erases or blocks querying F156 Skill receipts', async (t) => {
  const prevKodaxHome = process.env.KODAX_HOME;
  const kodaxHome = await fs.mkdtemp(path.join(os.tmpdir(), 'f157-t7-receipts-'));
  process.env.KODAX_HOME = kodaxHome;
  t.after(async () => {
    if (prevKodaxHome === undefined) delete process.env.KODAX_HOME;
    else process.env.KODAX_HOME = prevKodaxHome;
    await fs.rm(kodaxHome, { recursive: true, force: true });
  });

  const store = new SpaceExtensionStore(path.join(kodaxHome, 'space', 'extensions'));
  const homePrefs = new SpaceExtensionHomePrefsStore(
    path.join(kodaxHome, 'space', 'extension-home-prefs.json'),
    store,
  );
  t.after(() => homePrefs.dispose());

  const v1 = await writeFullV7Archive(kodaxHome, 'office-v1.space-extension', { version: '1.0.0' });
  const v2 = await writeFullV7Archive(kodaxHome, 'office-v2.space-extension', { version: '2.0.0' });
  const inst1 = await store.install(v1.archivePath);
  assert.ok('extension' in inst1);
  await store.setEnabled(inst1.extension.id, true, inst1.extension.installationId);

  // Reserve a pending (unknown) F156 receipt AND save an accepted receipt
  const pendingQuery = {
    sessionId: 'sess-finance-1',
    surface: 'partner' as const,
    projectRoot: path.join(kodaxHome, 'workspace'),
    operationId: crypto.randomUUID(),
  };
  const acceptedQuery = {
    sessionId: 'sess-finance-1',
    surface: 'partner' as const,
    projectRoot: path.join(kodaxHome, 'workspace'),
    operationId: crypto.randomUUID(),
  };
  assert.deepEqual(await reserveSkillOperation(pendingQuery, 'fp-pending'), { state: 'unknown' });
  await reserveSkillOperation(acceptedQuery, 'fp-accepted');
  await saveSkillReceipt(acceptedQuery, 'fp-accepted', { state: 'accepted', runId: 'run-42' });

  // 1. Disable v7 pack
  await store.setEnabled(inst1.extension.id, false, inst1.extension.installationId);
  assert.deepEqual((await skillOperation(pendingQuery))?.receipt, { state: 'unknown' });
  assert.deepEqual((await skillOperation(acceptedQuery))?.receipt, {
    state: 'accepted',
    runId: 'run-42',
  });

  // 2. Corrupt v7 pack on disk
  await fs.writeFile(
    path.join(kodaxHome, 'space', 'extensions', 'packages', inst1.extension.installationId, 'assets/brand.png'),
    Buffer.from('broken'),
  );
  await store.list();
  assert.deepEqual((await skillOperation(pendingQuery))?.receipt, { state: 'unknown' });
  assert.deepEqual((await skillOperation(acceptedQuery))?.receipt, {
    state: 'accepted',
    runId: 'run-42',
  });

  // 3. Replace v7 pack
  const inspected = await store.inspectArchive(v2.archivePath);
  assert.ok(inspected.replace);
  const replaced = await store.install(v2.archivePath, {
    replaceConfirmation: {
      expectedArchiveSha256: inspected.archiveSha256,
      expectedInstallationId: inspected.replace.existingInstallationId,
      expectedVersion: inspected.replace.existingVersion,
      expectedInstalledAt: inspected.replace.existingInstalledAt,
    },
  });
  assert.ok('extension' in replaced);
  assert.deepEqual((await skillOperation(pendingQuery))?.receipt, { state: 'unknown' });

  // 4. Uninstall v7 pack -> receipts remain intact and upgradeable to accepted!
  await store.uninstall(replaced.extension.id, replaced.extension.installationId);
  assert.deepEqual((await skillOperation(pendingQuery))?.receipt, { state: 'unknown' });
  await saveSkillReceipt(pendingQuery, 'fp-pending', { state: 'accepted', runId: 'run-recovered' });
  assert.deepEqual((await skillOperation(pendingQuery))?.receipt, {
    state: 'accepted',
    runId: 'run-recovered',
  });
});

test(
  'T7 frozen v5 reader (ee6a407e) isolates full v7 and zero-command v7 layout packs, manages v5 packs, and roundtrips cleanly back to v7',
  { skip: !hasGitCommit(FROZEN_V5_COMMIT) },
  async (t) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'f157-t7-v5-rollback-'));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const rootDir = path.join(dir, 'extensions');
    const prefsFile = path.join(dir, 'space', 'extension-home-prefs.json');

    const FrozenV5Store = await loadFrozenStore(FROZEN_V5_COMMIT, dir);
    const v7Store = new SpaceExtensionStore(rootDir);
    const v7Prefs = new SpaceExtensionHomePrefsStore(prefsFile, v7Store);
    t.after(() => v7Prefs.dispose());

    const fullArchive = await writeFullV7Archive(dir, 'full-v7.space-extension');
    const zeroCmdArchive = await writeZeroCommandV7LayoutArchive(dir, 'zero-cmd-v7.space-extension');

    const fullInst = await v7Store.install(fullArchive.archivePath);
    const zeroInst = await v7Store.install(zeroCmdArchive);
    assert.ok('extension' in fullInst && 'extension' in zeroInst);
    const fullActive = await v7Store.setEnabled(fullInst.extension.id, true, fullInst.extension.installationId);
    const zeroActive = await v7Store.setEnabled(zeroInst.extension.id, true, zeroInst.extension.installationId);
    assert.equal(zeroActive.commandCount, 0);
    assert.ok(fullActive.manifestSha256 && zeroActive.manifestSha256);

    await v7Prefs.setSelectedHomeLayout('partner', 0, {
      installationId: fullActive.installationId,
      extensionId: fullActive.id,
      layoutId: 'office-centered',
      manifestSha256: fullActive.manifestSha256,
    });
    await v7Prefs.setSelectedHomeLayout('code', 0, {
      installationId: zeroActive.installationId,
      extensionId: zeroActive.id,
      layoutId: 'brand-compact',
      manifestSha256: zeroActive.manifestSha256,
    });

    const catalogBefore = await v7Store.listUiCatalog();
    assert.equal(catalogBefore.length, 2);

    // Rollback to frozen v5 reader on the exact same extensions root
    const oldV5 = new FrozenV5Store(rootDir);
    const v5Listed = await oldV5.list();
    assert.equal(v5Listed.length, 2);
    for (const item of v5Listed) {
      assert.equal(item.status, 'incompatible', `expected ${item.id} to be incompatible in v5`);
    }
    assert.equal(v5Listed.find((e) => e.id === zeroActive.id)?.commandCount, 0);
    assert.deepEqual(await oldV5.listUiCatalog(), []);
    await assert.rejects(oldV5.inspectArchive(fullArchive.archivePath));
    await assert.rejects(oldV5.inspectArchive(zeroCmdArchive));

    // Manage v5 sample packs using frozen v5 reader
    for (const sampleName of ['office-essentials', 'developer-essentials'] as const) {
      const sampleFile = path.join(dir, `${sampleName}.space-extension`);
      const manifestBytes = await fs.readFile(
        path.join(REPO_ROOT, 'extensions', sampleName, 'manifest.json'),
      );
      const zip = new JSZip().file('manifest.json', manifestBytes);
      await fs.writeFile(sampleFile, await zip.generateAsync({ type: 'nodebuffer' }));
      await oldV5.install(sampleFile);
    }
    await oldV5.setEnabled('kodax.office-essentials', true);
    await oldV5.uninstall('kodax.developer-essentials');
    const v5Catalog = await oldV5.listUiCatalog();
    assert.deepEqual(
      v5Catalog.map((e) => e.extensionId),
      ['kodax.office-essentials'],
    );

    // Upgrade back to current v7 store -> BOTH v7 packs (including zero-command!) + office-essentials roundtrip cleanly
    const upgradedStore = new SpaceExtensionStore(rootDir);
    const upgradedList = await upgradedStore.list();
    assert.equal(upgradedList.length, 3);
    assert.ok(upgradedList.every((item) => item.status === 'active'));
    const upgradedZero = upgradedList.find((e) => e.id === zeroActive.id);
    assert.equal(upgradedZero?.commandCount, 0);
    assert.equal(upgradedZero?.homeLayoutCount, 1);

    const upgradedCatalog = await upgradedStore.listUiCatalog();
    assert.equal(upgradedCatalog.length, 3);
    assert.ok(
      upgradedCatalog.find((e) => e.extensionId === fullActive.id)?.brandImageDataUrl?.startsWith(
        'data:image/png;base64,',
      ),
    );
    assert.ok(
      upgradedCatalog.find((e) => e.extensionId === zeroActive.id)?.brandImageDataUrl?.startsWith(
        'data:image/png;base64,',
      ),
    );

    // If user uninstalled the zero-command v7 pack while on v5 and later reinstalled on v7, old code selection MUST NOT resurrect!
    await oldV5.uninstall(zeroActive.id, zeroActive.installationId);
    const afterV5UninstallStore = new SpaceExtensionStore(rootDir);
    const afterV5UninstallPrefs = new SpaceExtensionHomePrefsStore(prefsFile, afterV5UninstallStore);
    t.after(() => afterV5UninstallPrefs.dispose());
    const reinstalledZero = await afterV5UninstallStore.install(zeroCmdArchive);
    assert.ok('extension' in reinstalledZero);
    await afterV5UninstallStore.setEnabled(
      reinstalledZero.extension.id,
      true,
      reinstalledZero.extension.installationId,
    );
    const reloadedPrefs = await afterV5UninstallPrefs.get();
    assert.equal(reloadedPrefs.code.selectedHomeLayout, null);
  },
);

test(
  'T7 frozen v6 reader (bef23066) isolates full v7 and zero-command v7 layout packs, manages v6 Skill & v5 packs, and roundtrips cleanly back to v7',
  { skip: !hasGitCommit(FROZEN_V6_COMMIT) },
  async (t) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'f157-t7-v6-rollback-'));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const rootDir = path.join(dir, 'extensions');
    const prefsFile = path.join(dir, 'space', 'extension-home-prefs.json');

    const FrozenV6Store = await loadFrozenStore(FROZEN_V6_COMMIT, dir);
    const v7Store = new SpaceExtensionStore(rootDir);
    const v7Prefs = new SpaceExtensionHomePrefsStore(prefsFile, v7Store);
    t.after(() => v7Prefs.dispose());

    const fullArchive = await writeFullV7Archive(dir, 'full-v7.space-extension');
    const zeroCmdArchive = await writeZeroCommandV7LayoutArchive(dir, 'zero-cmd-v7.space-extension');

    const fullInst = await v7Store.install(fullArchive.archivePath);
    const zeroInst = await v7Store.install(zeroCmdArchive);
    assert.ok('extension' in fullInst && 'extension' in zeroInst);
    const fullActive = await v7Store.setEnabled(fullInst.extension.id, true, fullInst.extension.installationId);
    const zeroActive = await v7Store.setEnabled(zeroInst.extension.id, true, zeroInst.extension.installationId);
    assert.ok(fullActive.manifestSha256 && zeroActive.manifestSha256);

    await v7Prefs.setSelectedHomeLayout('partner', 0, {
      installationId: fullActive.installationId,
      extensionId: fullActive.id,
      layoutId: 'office-centered',
      manifestSha256: fullActive.manifestSha256,
    });

    // Rollback to frozen v6 reader
    const oldV6 = new FrozenV6Store(rootDir);
    const v6Listed = await oldV6.list();
    assert.equal(v6Listed.length, 2);
    for (const item of v6Listed) {
      assert.equal(item.status, 'incompatible', `expected ${item.id} to be incompatible in v6`);
    }
    assert.equal(v6Listed.find((e) => e.id === zeroActive.id)?.commandCount, 0);
    assert.deepEqual(await oldV6.listUiCatalog(), []);
    await assert.rejects(oldV6.inspectArchive(fullArchive.archivePath));
    await assert.rejects(oldV6.inspectArchive(zeroCmdArchive));

    // Manage v6 Skill-binding pack + v5 pack in frozen v6 reader
    const v6FinanceArchive = await writeV6SkillArchive(dir, 'finance-v6.space-extension');
    await oldV6.install(v6FinanceArchive);
    await oldV6.setEnabled('org.example.finance-actions', true);

    const officeFile = path.join(dir, 'office-essentials.space-extension');
    const officeManifest = await fs.readFile(
      path.join(REPO_ROOT, 'extensions', 'office-essentials', 'manifest.json'),
    );
    await fs.writeFile(
      officeFile,
      await new JSZip().file('manifest.json', officeManifest).generateAsync({ type: 'nodebuffer' }),
    );
    await oldV6.install(officeFile);
    await oldV6.setEnabled('kodax.office-essentials', true);

    const v6Catalog = await oldV6.listUiCatalog();
    assert.deepEqual(
      v6Catalog.map((e) => e.extensionId).sort(),
      ['kodax.office-essentials', 'org.example.finance-actions'],
    );
    assert.equal(
      v6Catalog.find((e) => e.extensionId === 'org.example.finance-actions')?.commands[0]?.action.type,
      'composer.prepareSkill',
    );

    // Upgrade back to current v7 store -> BOTH v7 packs + v6 Skill pack + v5 pack roundtrip cleanly
    const upgradedStore = new SpaceExtensionStore(rootDir);
    const upgradedList = await upgradedStore.list();
    assert.equal(upgradedList.length, 4);
    assert.ok(upgradedList.every((item) => item.status === 'active'));

    const financeRecord = upgradedList.find((e) => e.id === 'org.example.finance-actions');
    assert.ok(financeRecord);
    const admittedSkill = await upgradedStore.withSkillInstallation(
      financeRecord.installationId,
      (active) => active?.manifest.id,
    );
    assert.equal(admittedSkill, 'org.example.finance-actions');

    const upgradedCatalog = await upgradedStore.listUiCatalog();
    assert.equal(upgradedCatalog.length, 4);
    assert.equal(
      upgradedCatalog.find((e) => e.extensionId === zeroActive.id)?.commands.length,
      0,
    );
    assert.ok(
      upgradedCatalog.find((e) => e.extensionId === fullActive.id)?.brandImageDataUrl?.startsWith(
        'data:image/png;base64,',
      ),
    );

    // If user uninstalled full v7 pack while on v6 and reinstalled after returning to v7, partner selection MUST NOT resurrect!
    await oldV6.uninstall(fullActive.id, fullActive.installationId);
    const afterV6UninstallStore = new SpaceExtensionStore(rootDir);
    const afterV6UninstallPrefs = new SpaceExtensionHomePrefsStore(prefsFile, afterV6UninstallStore);
    t.after(() => afterV6UninstallPrefs.dispose());
    const reinstalledFull = await afterV6UninstallStore.install(fullArchive.archivePath);
    assert.ok('extension' in reinstalledFull);
    await afterV6UninstallStore.setEnabled(
      reinstalledFull.extension.id,
      true,
      reinstalledFull.extension.installationId,
    );
    const reloadedV6Prefs = await afterV6UninstallPrefs.get();
    assert.equal(reloadedV6Prefs.partner.selectedHomeLayout, null);
  },
);
