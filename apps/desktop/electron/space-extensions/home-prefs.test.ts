import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import JSZip from 'jszip';
import { SpaceExtensionStore } from './store.js';
import {
  HomePrefsConflictError,
  SpaceExtensionHomePrefsStore,
  verifySelectedHomeLayoutInCatalog,
} from './home-prefs.js';

async function buildLayoutPack(
  dir: string,
  filename: string,
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const zip = new JSZip();
  zip.file(
    'manifest.json',
    JSON.stringify({
      formatVersion: 1,
      hostApiVersion: 7,
      id: 'example.brand-home',
      name: '办公品牌首页',
      version: '1.0.0',
      requiredHostCapabilities: ['spaceHomeV1'],
      commands: [],
      contributes: {
        homeLayouts: [
          {
            id: 'office-centered',
            title: '办公居中首页',
            layout: 'centered',
            hero: { title: '欢迎使用办公工作台', description: '专注文档与协作' },
            sections: ['hero', 'composer', 'sharedCards', 'builtIn'],
            surfaces: ['partner'],
          },
          {
            id: 'dev-compact',
            title: '研发紧凑首页',
            layout: 'compact',
            hero: { title: '研发工作台' },
            sections: ['hero', 'composer', 'sharedCards'],
            surfaces: ['code'],
          },
        ],
      },
      ...overrides,
    }),
  );
  const archivePath = path.join(dir, filename);
  await fs.writeFile(
    archivePath,
    await zip.generateAsync({ type: 'nodebuffer', platform: 'UNIX', compression: 'STORE' }),
  );
  return archivePath;
}

test('home prefs persist per surface atomically across restarts and enforce optimistic revision concurrency', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'space-home-prefs-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const extStore = new SpaceExtensionStore(path.join(dir, 'extensions'));
  const prefsFile = path.join(dir, 'space', 'extension-home-prefs.json');
  const prefsStore = new SpaceExtensionHomePrefsStore(prefsFile, extStore);

  // Initial state: revision 0, null for both surfaces
  const initial = await prefsStore.get();
  assert.deepEqual(initial, {
    code: { surface: 'code', revision: 0, selectedHomeLayout: null },
    partner: { surface: 'partner', revision: 0, selectedHomeLayout: null },
  });

  // Install & enable pack — MUST NOT auto-switch prefs!
  const archivePath = await buildLayoutPack(dir, 'brand.space-extension');
  const installed = await extStore.install(archivePath);
  assert.ok('extension' in installed);
  const enabled = await extStore.setEnabled(installed.extension.id, true, installed.extension.installationId);
  assert.ok(enabled.manifestSha256);
  assert.deepEqual(await prefsStore.get(), initial);

  const partnerRef = {
    installationId: enabled.installationId,
    extensionId: enabled.id,
    layoutId: 'office-centered',
    manifestSha256: enabled.manifestSha256,
  };
  const codeRef = {
    installationId: enabled.installationId,
    extensionId: enabled.id,
    layoutId: 'dev-compact',
    manifestSha256: enabled.manifestSha256,
  };

  // Apply partner layout independently -> code stays default
  const afterPartner = await prefsStore.setSelectedHomeLayout('partner', 0, partnerRef);
  assert.equal(afterPartner.surfacePrefs.revision, 1);
  assert.deepEqual(afterPartner.surfacePrefs.selectedHomeLayout, partnerRef);
  assert.equal(afterPartner.prefs.code.revision, 0);
  assert.equal(afterPartner.prefs.code.selectedHomeLayout, null);

  // Apply code layout independently
  const afterCode = await prefsStore.setSelectedHomeLayout('code', 0, codeRef);
  assert.equal(afterCode.surfacePrefs.revision, 1);
  assert.deepEqual(afterCode.surfacePrefs.selectedHomeLayout, codeRef);
  assert.deepEqual(afterCode.prefs.partner.selectedHomeLayout, partnerRef);

  // Stale expectedRevision rejects with HomePrefsConflictError and ZERO partial write
  await assert.rejects(
    prefsStore.setSelectedHomeLayout('partner', 0, null),
    (err: unknown) => {
      assert.ok(err instanceof HomePrefsConflictError);
      assert.equal(err.expectedRevision, 0);
      assert.equal(err.currentRevision, 1);
      return true;
    },
  );
  await assert.rejects(
    prefsStore.resetDefault('code', 0),
    (err: unknown) => err instanceof HomePrefsConflictError,
  );

  // Survives restart (fresh SpaceExtensionHomePrefsStore reading the same file)
  const restarted = new SpaceExtensionHomePrefsStore(prefsFile, extStore);
  const reloaded = await restarted.get();
  assert.deepEqual(reloaded.partner.selectedHomeLayout, partnerRef);
  assert.equal(reloaded.partner.revision, 1);
  assert.deepEqual(reloaded.code.selectedHomeLayout, codeRef);
  assert.equal(reloaded.code.revision, 1);

  // Reset default for partner ONLY -> code remains intact
  const afterReset = await restarted.resetDefault('partner', 1);
  assert.equal(afterReset.surfacePrefs.revision, 2);
  assert.equal(afterReset.surfacePrefs.selectedHomeLayout, null);
  assert.deepEqual(afterReset.prefs.code.selectedHomeLayout, codeRef);
  assert.equal(afterReset.prefs.code.revision, 1);
});

test('home prefs write verifies live active extension, manifestSha256, layoutId, and surface applicability', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'space-home-prefs-verify-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const extStore = new SpaceExtensionStore(path.join(dir, 'extensions'));
  const prefsFile = path.join(dir, 'space', 'extension-home-prefs.json');
  const prefsStore = new SpaceExtensionHomePrefsStore(prefsFile, extStore);

  const archivePath = await buildLayoutPack(dir, 'brand.space-extension');
  const installed = await extStore.install(archivePath);
  assert.ok('extension' in installed);
  const ext = installed.extension;
  assert.ok(ext.manifestSha256);

  const partnerRef = {
    installationId: ext.installationId,
    extensionId: ext.id,
    layoutId: 'office-centered',
    manifestSha256: ext.manifestSha256,
  };

  // Disabled pack -> rejected without incrementing revision
  await assert.rejects(
    prefsStore.setSelectedHomeLayout('partner', 0, partnerRef),
    /not active/i,
  );
  assert.equal((await prefsStore.get()).partner.revision, 0);

  // Enable pack -> check surface mismatch, wrong digest, unknown layout, wrong extensionId
  await extStore.setEnabled(ext.id, true, ext.installationId);

  await assert.rejects(
    prefsStore.setSelectedHomeLayout('code', 0, partnerRef),
    /not applicable to surface/i,
  );
  await assert.rejects(
    prefsStore.setSelectedHomeLayout('partner', 0, {
      ...partnerRef,
      manifestSha256: '0'.repeat(64),
    }),
    /digest mismatch/i,
  );
  await assert.rejects(
    prefsStore.setSelectedHomeLayout('partner', 0, {
      ...partnerRef,
      layoutId: 'nonexistent',
    }),
    /not found/i,
  );
  await assert.rejects(
    prefsStore.setSelectedHomeLayout('partner', 0, {
      ...partnerRef,
      extensionId: 'example.other',
    }),
    /extension ID mismatch/i,
  );
  assert.equal((await prefsStore.get()).partner.revision, 0);
  assert.equal((await prefsStore.get()).code.revision, 0);

  // Corrupt file on disk degrades safely to default
  await fs.mkdir(path.dirname(prefsFile), { recursive: true });
  await fs.writeFile(prefsFile, '{not-valid-json');
  const recovered = await prefsStore.get();
  assert.equal(recovered.code.selectedHomeLayout, null);
  assert.equal(recovered.partner.selectedHomeLayout, null);

  // Direct catalog helper check
  const catalog = await extStore.listUiCatalog();
  assert.doesNotThrow(() => verifySelectedHomeLayoutInCatalog(catalog, 'partner', partnerRef));
});
