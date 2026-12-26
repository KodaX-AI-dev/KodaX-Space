import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import JSZip from 'jszip';
import { PNG } from 'pngjs';
import { z } from 'zod';
import {
  spaceConnectorDefinitionSchema,
  spaceExpertDefinitionSchema,
  spaceExtensionIdSchema,
} from '@kodax-space/space-ipc-schema';
import { SpaceExtensionStore } from './store.js';

/** Exact frozen v0.1.47 strict manifest & registry schemas (rejects any unknown keys). */
const frozenV0147ManifestSchema = z
  .object({
    formatVersion: z.literal(1),
    hostApiVersion: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
    id: spaceExtensionIdSchema,
    name: z.string().trim().min(1).max(80),
    description: z.string().max(280),
    version: z
      .string()
      .max(64)
      .regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/),
    ui: z
      .object({
        entry: z.literal('ui/index.html'),
        sha256: z.string().regex(/^[a-f0-9]{64}$/),
      })
      .strict(),
    requiredHostCapabilities: z
      .array(z.enum(['partnerNativeDocumentDeliveryV1', 'partnerExpertWorkflowsV1']))
      .max(16)
      .default([]),
    experts: z.array(spaceExpertDefinitionSchema).max(128).default([]),
    connectors: z.array(spaceConnectorDefinitionSchema).max(64).default([]),
  })
  .strict();

const frozenV0147RegistrySchema = z
  .object({
    version: z.literal(1),
    entries: z
      .array(
        z
          .object({
            directory: z.string().uuid(),
            manifest: frozenV0147ManifestSchema,
            enabled: z.boolean(),
            installedAt: z.number().int().nonnegative(),
          })
          .strict(),
      )
      .max(64),
    provisionedBundledIds: z.array(z.string().min(1).max(128)).max(64).default([]),
  })
  .strict();

const LEGACY_HTML = '<!doctype html><html lang="zh-CN"><body><h1>Partner</h1></body></html>';

async function fixture(t: TestContext): Promise<{ directory: string; rootDir: string }> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'space-ext-store-v2-test-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return { directory, rootDir: path.join(directory, 'extensions') };
}

async function makeV4Archive(
  dir: string,
  name: string,
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const zip = new JSZip();
  zip.file(
    'manifest.json',
    JSON.stringify({
      formatVersion: 1,
      hostApiVersion: 4,
      id: 'kodax.partner-library',
      name: 'Partner 插件库',
      description: '专家和连接器',
      version: '0.1.0',
      ui: { entry: 'ui/index.html', sha256: createHash('sha256').update(LEGACY_HTML).digest('hex') },
      experts: [],
      connectors: [],
      ...overrides,
    }),
  );
  zip.file('ui/index.html', LEGACY_HTML);
  const filePath = path.join(dir, name);
  await fs.writeFile(
    filePath,
    await zip.generateAsync({ type: 'nodebuffer', platform: 'UNIX', compression: 'STORE' }),
  );
  return filePath;
}

async function makeV5Archive(
  dir: string,
  name: string,
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const zip = new JSZip();
  zip.file(
    'manifest.json',
    JSON.stringify({
      formatVersion: 1,
      hostApiVersion: 5,
      id: 'kodax.office-essentials',
      name: 'Office Essentials',
      description: '办公快捷操作',
      version: '0.1.0',
      requiredHostCapabilities: ['spaceUiQuickActionsV1'],
      commands: [
        {
          id: 'weekly-report',
          title: '生成周报',
          icon: 'clipboard-list',
          action: { type: 'composer.insertText', text: '请帮我整理本周周报：\n' },
        },
      ],
      contributes: {
        composerQuickActions: [{ command: 'weekly-report' }],
        composerMenus: [{ id: 'office', title: '办公助手', commands: ['weekly-report'] }],
        commandPalette: [{ command: 'weekly-report' }],
      },
      ...overrides,
    }),
  );
  const filePath = path.join(dir, name);
  await fs.writeFile(
    filePath,
    await zip.generateAsync({ type: 'nodebuffer', platform: 'UNIX', compression: 'STORE' }),
  );
  return filePath;
}

async function installConfirmed(
  store: SpaceExtensionStore,
  archivePath: string,
): Promise<import('@kodax-space/space-ipc-schema').SpaceExtensionT> {
  const first = await store.install(archivePath);
  if ('extension' in first) return first.extension;
  const { inspection } = first;
  assert.ok(inspection.replace);
  const confirmed = await store.install(archivePath, {
    replaceConfirmation: {
      expectedArchiveSha256: inspection.archiveSha256,
      expectedInstallationId: inspection.replace.existingInstallationId,
      expectedVersion: inspection.replace.existingVersion,
      expectedInstalledAt: inspection.replace.existingInstalledAt,
    },
  });
  assert.equal('extension' in confirmed, true);
  return (confirmed as { extension: import('@kodax-space/space-ipc-schema').SpaceExtensionT })
    .extension;
}

test('v5 pure declarative extensions persist in registry-v2.json, expose uiCatalog only when active, and keep legacy registry.json v0.1.47-compatible', async (t) => {
  const { directory, rootDir } = await fixture(t);
  const store = new SpaceExtensionStore(rootDir);

  const v4Path = await makeV4Archive(directory, 'partner.space-extension');
  const v5Path = await makeV5Archive(directory, 'office.space-extension');

  const v4 = await installConfirmed(store, v4Path);
  const v5 = await installConfirmed(store, v5Path);

  assert.equal(v4.status, 'disabled');
  assert.equal(v4.hasView, true);
  assert.equal(v4.commandCount, 0);
  assert.equal(v5.status, 'disabled');
  assert.equal(v5.hasView, false);
  assert.equal(v5.commandCount, 1);
  assert.deepEqual(await store.listUiCatalog(), []);

  // Simulate real shipped v0.1.47 client reading registry.json with exact .strict() schema
  const legacyRaw = JSON.parse(
    await fs.readFile(path.join(rootDir, 'registry.json'), 'utf8'),
  ) as unknown;
  const legacyParsed = frozenV0147RegistrySchema.parse(legacyRaw);
  assert.equal(legacyParsed.entries.length, 1);
  assert.equal(legacyParsed.entries[0]?.manifest.id, 'kodax.partner-library');

  // Persisted v4 manifest on disk must have NO v5 keys; persisted v5 manifest must have NO v1-v4 forbidden keys
  const v4DiskManifest = JSON.parse(
    await fs.readFile(path.join(rootDir, 'packages', v4.installationId, 'manifest.json'), 'utf8'),
  ) as Record<string, unknown>;
  assert.equal('commands' in v4DiskManifest, false);
  assert.equal('contributes' in v4DiskManifest, false);
  const v5DiskManifest = JSON.parse(
    await fs.readFile(path.join(rootDir, 'packages', v5.installationId, 'manifest.json'), 'utf8'),
  ) as Record<string, unknown>;
  assert.equal('ui' in v5DiskManifest, false);
  assert.equal('experts' in v5DiskManifest, false);
  assert.equal('connectors' in v5DiskManifest, false);

  // Enable v5 -> active & visible in uiCatalog; getView explicitly rejects
  const activeV5 = await store.setEnabled(v5.id, true);
  assert.equal(activeV5.status, 'active');
  const uiCatalog = await store.listUiCatalog();
  assert.equal(uiCatalog.length, 1);
  assert.equal(uiCatalog[0]?.extensionId, 'kodax.office-essentials');
  assert.equal(uiCatalog[0]?.commands[0]?.id, 'weekly-report');
  await assert.rejects(store.getView(v5.id), /no ui view|does not declare a UI view/i);

  // Disable -> removed from uiCatalog
  const disabledV5 = await store.setEnabled(v5.id, false);
  assert.equal(disabledV5.status, 'disabled');
  assert.deepEqual(await store.listUiCatalog(), []);
});

test('v2 isolates future and tampered entries while other packages can be added and removed', async (t) => {
  const { directory, rootDir } = await fixture(t);
  const store = new SpaceExtensionStore(rootDir);
  const v5Good = await installConfirmed(
    store,
    await makeV5Archive(directory, 'good.space-extension', { id: 'kodax.good-pack' }),
  );
  await store.setEnabled(v5Good.id, true);
  const v5Tampered = await installConfirmed(
    store,
    await makeV5Archive(directory, 'tampered.space-extension', { id: 'kodax.tampered-pack' }),
  );
  await store.setEnabled(v5Tampered.id, true);

  // Tamper manifest on disk for tampered pack
  await fs.writeFile(
    path.join(rootDir, 'packages', v5Tampered.installationId, 'manifest.json'),
    JSON.stringify({ hacked: true }),
  );

  // Inject a future hostApiVersion: 8 record directly into registry-v2.json
  const reg2Path = path.join(rootDir, 'registry-v2.json');
  const reg2 = JSON.parse(await fs.readFile(reg2Path, 'utf8')) as {
    version: 2;
    entries: Array<Record<string, unknown>>;
  };
  reg2.entries.push({
    installationId: '66666666-6666-4666-8666-666666666666',
    id: 'kodax.future-pack',
    formatVersion: 1,
    hostApiVersion: 8,
    name: 'Future Pack',
    description: 'Requires v8',
    version: '2.0.0',
    enabled: true,
    source: 'user',
    firstInstalledAt: 100,
    installedAt: 100,
    manifestSha256: 'b'.repeat(64),
    hasView: false,
    commandCount: 1,
    expertCount: 0,
    connectorCount: 0,
  });
  await fs.writeFile(reg2Path, JSON.stringify(reg2));

  const listed = await store.list();
  const byId = new Map(listed.map((e) => [e.id, e]));
  assert.equal(byId.get('kodax.good-pack')?.status, 'active');
  assert.equal(byId.get('kodax.tampered-pack')?.status, 'invalid');
  assert.equal(byId.get('kodax.tampered-pack')?.enabled, true);
  assert.equal(byId.get('kodax.future-pack')?.status, 'incompatible');

  // uiCatalog returns ONLY active healthy entry
  const uiCatalog = await store.listUiCatalog();
  assert.deepEqual(
    uiCatalog.map((e) => e.extensionId),
    ['kodax.good-pack'],
  );
  const other = await installConfirmed(
    store,
    await makeV5Archive(directory, 'other.space-extension', { id: 'kodax.other-pack' }),
  );
  await store.uninstall(other.id, other.installationId);
  const restarted = new SpaceExtensionStore(rootDir);
  const remaining = await restarted.list();
  assert.deepEqual(remaining.find((item) => item.id === 'kodax.future-pack'), byId.get('kodax.future-pack'));
  assert.deepEqual(await restarted.listUiCatalog(), uiCatalog);
});

test('cross-registry same-ID conflict quarantines both entries and resolves cleanly when removing one by installationId', async (t) => {
  const { directory, rootDir } = await fixture(t);
  const store = new SpaceExtensionStore(rootDir);

  // 1) Install v5 with id 'com.company.office'
  const v5 = await installConfirmed(
    store,
    await makeV5Archive(directory, 'office-v5.space-extension', { id: 'com.company.office' }),
  );
  await store.setEnabled(v5.id, true);

  // 2) Simulate user rolling back to v0.1.47 and installing a v4 with the SAME id into registry.json
  const v4Dir = '44444444-4444-4444-8444-444444444444';
  const v4Manifest = {
    formatVersion: 1,
    hostApiVersion: 4,
    id: 'com.company.office',
    name: 'Company Office Legacy',
    description: 'Legacy v4',
    version: '0.9.0',
    ui: { entry: 'ui/index.html', sha256: createHash('sha256').update(LEGACY_HTML).digest('hex') },
    experts: [],
    connectors: [],
  };
  await fs.mkdir(path.join(rootDir, 'packages', v4Dir, 'ui'), { recursive: true });
  await fs.writeFile(
    path.join(rootDir, 'packages', v4Dir, 'manifest.json'),
    JSON.stringify(v4Manifest),
  );
  await fs.writeFile(path.join(rootDir, 'packages', v4Dir, 'ui/index.html'), LEGACY_HTML);
  await fs.writeFile(
    path.join(rootDir, 'registry.json'),
    JSON.stringify({
      version: 1,
      entries: [{ directory: v4Dir, manifest: v4Manifest, enabled: true, installedAt: 500 }],
      provisionedBundledIds: [],
    }),
  );

  // 3) Reopen store -> BOTH copies listed with distinct installationIds and BOTH quarantined as 'invalid'
  const reopened = new SpaceExtensionStore(rootDir);
  const entries = await reopened.list();
  assert.equal(entries.length, 2);
  assert.ok(entries.every((e) => e.id === 'com.company.office'));
  assert.ok(entries.every((e) => e.status === 'invalid'));
  assert.ok(entries.every((e) => /conflict/i.test(e.statusReason ?? '')));
  assert.notEqual(entries[0]?.installationId, entries[1]?.installationId);
  assert.deepEqual(await reopened.listUiCatalog(), []);
  await assert.rejects(reopened.getView('com.company.office'), /conflict|invalid/i);
  await assert.rejects(reopened.uninstall('com.company.office'), /installationId|conflict/i);

  // 4) Uninstall the legacy v4 copy by exact installationId -> v5 copy immediately recovers as active!
  assert.equal(await reopened.uninstall('com.company.office', v4Dir), true);
  const after = await reopened.list();
  assert.equal(after.length, 1);
  assert.equal(after[0]?.installationId, v5.installationId);
  assert.equal(after[0]?.status, 'active');
  assert.equal((await reopened.listUiCatalog()).length, 1);
});

test('inspectArchive is side-effect-free, TOCTOU replace confirmation rejects drifted archive/state, and upgrade preserves firstInstalledAt', async (t) => {
  const { directory, rootDir } = await fixture(t);
  const store = new SpaceExtensionStore(rootDir);

  const v1Path = await makeV5Archive(directory, 'office-010.space-extension', { version: '0.1.0' });
  const inspect1 = await store.inspectArchive(v1Path);
  assert.equal(inspect1.replace, undefined);
  assert.deepEqual(await store.list(), []); // zero side effects

  const installed1 = await installConfirmed(store, v1Path);
  const originalFirstInstalledAt = installed1.firstInstalledAt;

  // Build v2 upgrade archive
  const v2Path = await makeV5Archive(directory, 'office-020.space-extension', { version: '0.2.0' });
  const inspect2 = await store.inspectArchive(v2Path);
  assert.ok(inspect2.replace);
  assert.equal(inspect2.replace.existingInstallationId, installed1.installationId);
  assert.equal(inspect2.replace.existingVersion, '0.1.0');
  assert.equal(inspect2.replace.isDowngrade, false);

  // TOCTOU: wrong archiveSha256 MUST fail closed
  await assert.rejects(
    store.install(v2Path, {
      replaceConfirmation: {
        expectedArchiveSha256: '0'.repeat(64),
        expectedInstallationId: installed1.installationId,
        expectedVersion: '0.1.0',
        expectedInstalledAt: installed1.installedAt,
      },
    }),
    /changed|mismatch|confirmation/i,
  );

  // Valid confirmation succeeds and preserves firstInstalledAt
  const installed2Res = await store.install(v2Path, {
    replaceConfirmation: {
      expectedArchiveSha256: inspect2.archiveSha256,
      expectedInstallationId: installed1.installationId,
      expectedVersion: '0.1.0',
      expectedInstalledAt: installed1.installedAt,
    },
  });
  assert.equal('extension' in installed2Res, true);
  const installed2 = (installed2Res as { extension: typeof installed1 }).extension;
  assert.equal(installed2.version, '0.2.0');
  assert.equal(installed2.enabled, false);
  assert.equal(installed2.firstInstalledAt, originalFirstInstalledAt);
});

test('P1: concurrent first installs of the same ID require replace confirmation for the second caller instead of silently overwriting', async (t) => {
  const { directory, rootDir } = await fixture(t);
  const store = new SpaceExtensionStore(rootDir);
  const v1Path = await makeV5Archive(directory, 'race-1.space-extension', { version: '0.1.0' });
  const v2Path = await makeV5Archive(directory, 'race-2.space-extension', { version: '0.2.0' });

  const [first, second] = await Promise.all([store.install(v1Path), store.install(v2Path)]);
  const installedCount = [first, second].filter((r) => 'extension' in r).length;
  const confirmCount = [first, second].filter((r) => 'replaceConfirmationRequired' in r).length;
  assert.equal(installedCount, 1);
  assert.equal(confirmCount, 1);
  const listed = await store.list();
  assert.equal(listed.length, 1);
  assert.equal(listed[0]?.version, '0.1.0');
});

test('P1: second registry write failure during bundled provisioning or cross-registry migration never deletes an already-committed package directory', async (t) => {
  const { directory, rootDir } = await fixture(t);
  const store = new SpaceExtensionStore(rootDir);
  const v4Path = await makeV4Archive(directory, 'partner.space-extension');

  // Inject failure on registry-v2.json write by placing a directory at registry-v2.json
  await fs.mkdir(path.join(rootDir, 'registry-v2.json'), { recursive: true });
  await assert.rejects(store.provisionBundled(v4Path, 'kodax.partner-library'));

  // Remove obstacle and verify the committed legacy registry entry STILL has its intact package directory!
  await fs.rm(path.join(rootDir, 'registry-v2.json'), { recursive: true, force: true });
  const restarted = new SpaceExtensionStore(rootDir);
  await restarted.provisionBundled(v4Path, 'kodax.partner-library');
  const listed = await restarted.list();
  assert.equal(listed.length, 1);
  assert.equal(listed[0]?.id, 'kodax.partner-library');
  assert.equal(listed[0]?.status, 'active');

  // Now simulate cross-registry migration (v4 -> v5) where updating legacy registry.json fails after registry-v2.json commits
  const v5Path = await makeV5Archive(directory, 'partner-v5.space-extension', {
    id: 'kodax.partner-library',
    version: '2.0.0',
  });
  const legacyPath = path.join(rootDir, 'registry.json');
  const originalLegacyBytes = await fs.readFile(legacyPath);
  // Force legacy registry rewrite failure via read-only directory obstacle or invalid path?
  // On Windows, make a subdirectory at the atomic temp target or test via injectable hook on Store:
  // Even simpler and deterministic cross-platform: inject a fault via store's protected/optional hook or test rollback!
  const faultyStore = new SpaceExtensionStore(rootDir, {
    onBeforeWriteLegacyRegistry: async () => {
      throw new Error('simulated legacy registry write failure');
    },
  });
  const inspectV5 = await faultyStore.inspectArchive(v5Path);
  assert.ok(inspectV5.replace);
  await assert.rejects(
    faultyStore.install(v5Path, {
      replaceConfirmation: {
        expectedArchiveSha256: inspectV5.archiveSha256,
        expectedInstallationId: inspectV5.replace.existingInstallationId,
        expectedVersion: inspectV5.replace.existingVersion,
        expectedInstalledAt: inspectV5.replace.existingInstalledAt,
      },
    }),
    /simulated legacy registry write failure/,
  );

  // Neither package directory was deleted! Restart sees conflict safely (both intact) and uninstalling old resolves to active v5!
  const afterCrash = new SpaceExtensionStore(rootDir);
  const conflicted = await afterCrash.list();
  assert.equal(conflicted.length, 2);
  assert.ok(conflicted.every((item) => item.status === 'invalid'));
  const oldCopy = conflicted.find((item) => item.hasView);
  const newCopy = conflicted.find((item) => !item.hasView);
  assert.ok(oldCopy && newCopy);
  // Uninstall old v4 copy -> new v5 copy recovers cleanly (its files were NOT deleted!)
  await afterCrash.uninstall('kodax.partner-library', oldCopy.installationId);
  const recovered = await afterCrash.setEnabled('kodax.partner-library', true, newCopy.installationId);
  assert.equal(recovered.status, 'active');
  assert.equal(recovered.version, '2.0.0');
  assert.ok(originalLegacyBytes.length > 0);
});

test('missing manifest.json on disk produces user-friendly statusReason with ZERO leaked filesystem paths', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'space-ext-redact-path-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const rootDir = path.join(dir, 'extensions');
  const store = new SpaceExtensionStore(rootDir);

  const v5Path = await makeV5Archive(dir, 'office.space-extension', {
    id: 'kodax.office-essentials',
    version: '0.1.0',
  });
  const ext = await installConfirmed(store, v5Path);
  await store.setEnabled(ext.id, true, ext.installationId);

  // Remove manifest.json on disk to trigger ENOENT
  await fs.rm(path.join(rootDir, 'packages', ext.installationId, 'manifest.json'));
  const [listed] = await store.list();
  assert.ok(listed);
  assert.equal(listed.status, 'invalid');
  assert.ok(listed.statusReason && listed.statusReason.length > 0);
  assert.equal(listed.statusReason.includes(dir), false, `leaked dir: ${listed.statusReason}`);
  assert.equal(listed.statusReason.includes(rootDir), false, `leaked rootDir: ${listed.statusReason}`);
  assert.equal(listed.statusReason.includes('manifest.json'), false, `leaked filename: ${listed.statusReason}`);
  assert.equal(/[A-Za-z]:\\/.test(listed.statusReason), false, `leaked Windows drive path: ${listed.statusReason}`);
  assert.equal(/\/tmp\/|\/var\/|\/Users\/|\/home\//.test(listed.statusReason), false, `leaked POSIX path: ${listed.statusReason}`);
});

test('unified store.install enforces replaceConfirmation on same-ID reinstall instead of silently overwriting', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'space-ext-unified-install-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new SpaceExtensionStore(path.join(dir, 'extensions'));

  const v1Path = await makeV5Archive(dir, 'office-v1.space-extension', {
    id: 'kodax.office-essentials',
    version: '0.1.0',
  });
  const v2Path = await makeV5Archive(dir, 'office-v2.space-extension', {
    id: 'kodax.office-essentials',
    version: '0.2.0',
  });
  const first = await store.install(v1Path);
  assert.equal('extension' in first, true);

  // Second direct store.install without replaceConfirmation MUST require confirmation, never overwrite!
  const second = await store.install(v2Path);
  assert.equal('replaceConfirmationRequired' in second, true);
  const listed = await store.list();
  assert.equal(listed.length, 1);
  assert.equal(listed[0]?.version, '0.1.0');
});

test('corrupted v2 registry entry with identifiable id/installationId surfaces as invalid and can be uninstalled cleanly without leaving duplicates', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'space-ext-corrupt-v2-entry-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const rootDir = path.join(dir, 'extensions');
  const store = new SpaceExtensionStore(rootDir);

  const v5Path = await makeV5Archive(dir, 'office.space-extension', {
    id: 'kodax.office-essentials',
    version: '0.1.0',
  });
  const ext = await installConfirmed(store, v5Path);

  // Corrupt the persisted v2 entry by removing required field `commandCount`, plus add one unidentifiable junk entry
  const reg2Path = path.join(rootDir, 'registry-v2.json');
  const reg2 = JSON.parse(await fs.readFile(reg2Path, 'utf8')) as {
    version: 2;
    entries: Array<Record<string, unknown>>;
    bundledInstallationIds: string[];
  };
  delete reg2.entries[0]!.commandCount;
  reg2.entries.push({ broken: true });
  await fs.writeFile(reg2Path, JSON.stringify(reg2));

  // Identifiable corrupted entry MUST be visible as invalid (not hidden!) and refuse enablement
  const listed = await store.list();
  assert.equal(listed.length, 1);
  assert.equal(listed[0]?.id, 'kodax.office-essentials');
  assert.equal(listed[0]?.installationId, ext.installationId);
  assert.equal(listed[0]?.status, 'invalid');
  assert.match(listed[0]?.statusReason ?? '', /corrupted/i);
  await assert.rejects(store.setEnabled(ext.id, true, ext.installationId), /corrupted/i);

  // Reinstalling same ID without confirmation MUST require confirmation rather than creating a hidden duplicate
  const reinstall = await store.install(v5Path);
  assert.equal('replaceConfirmationRequired' in reinstall, true);

  // Uninstalling by installationId removes the corrupted entry cleanly from registry-v2.json
  assert.equal(await store.uninstall(ext.id, ext.installationId), true);
  assert.deepEqual(await store.list(), []);
  const afterReg2 = JSON.parse(await fs.readFile(reg2Path, 'utf8')) as {
    entries: Array<Record<string, unknown>>;
  };
  assert.equal(
    afterReg2.entries.some((e) => e.installationId === ext.installationId),
    false,
  );
});

async function makeV7Archive(
  dir: string,
  name: string,
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const zip = new JSZip();
  zip.file(
    'manifest.json',
    JSON.stringify({
      formatVersion: 1,
      hostApiVersion: 7,
      id: 'example.sales',
      name: '销售助手',
      version: '1.0.0',
      requiredHostCapabilities: ['spaceUiQuickActionsV1', 'spaceHomeV1'],
      commands: [
        {
          id: 'follow-up',
          title: '客户跟进',
          description: '从沟通记录提取需求与下一步',
          icon: 'clipboard-list',
          action: {
            type: 'composer.insertText',
            text: '请把以下沟通记录整理成需求、风险和下一步行动。\n',
          },
        },
      ],
      contributes: {
        homeSections: [{ id: 'leads', title: '销售工作', commands: ['follow-up'] }],
      },
      ...overrides,
    }),
  );
  const filePath = path.join(dir, name);
  await fs.writeFile(
    filePath,
    await zip.generateAsync({ type: 'nodebuffer', platform: 'UNIX', compression: 'STORE' }),
  );
  return filePath;
}

test('v7 homeSections lifecycle: inspect, install disabled, enable projects uiCatalog without disk paths, disable/tamper hides, and skillBindings match declared skills', async (t) => {
  const { directory, rootDir } = await fixture(t);
  const store = new SpaceExtensionStore(rootDir);

  // 1. Template-only v7 pack
  const salesArchive = await makeV7Archive(directory, 'sales-v7.space-extension');
  const inspection = await store.inspectArchive(salesArchive);
  assert.equal(inspection.hostApiVersion, 7);
  assert.equal(inspection.hasView, false);
  assert.equal(inspection.commandCount, 1);
  assert.equal(inspection.skillBindings, undefined);
  assert.deepEqual(inspection.requiredHostCapabilities, ['spaceUiQuickActionsV1', 'spaceHomeV1']);

  const installed = await installConfirmed(store, salesArchive);
  assert.equal(installed.status, 'disabled');
  assert.equal(installed.skillBindings, undefined);
  assert.deepEqual(await store.listUiCatalog(), []);

  // Enable -> active & projected into uiCatalog with homeSections and no disk paths
  const active = await store.setEnabled(installed.id, true);
  assert.equal(active.status, 'active');
  const catalog = await store.listUiCatalog();
  assert.equal(catalog.length, 1);
  assert.equal(catalog[0]?.extensionId, 'example.sales');
  assert.equal(catalog[0]?.contributes.homeSections?.length, 1);
  assert.equal(catalog[0]?.contributes.homeSections?.[0]?.id, 'leads');
  assert.equal(JSON.stringify(catalog).includes(rootDir), false);

  // Template-only v7 is NOT admitted by withSkillInstallation
  const noSkill = await store.withSkillInstallation(installed.installationId, (res) => res);
  assert.equal(noSkill, undefined);

  // Disable -> removed from uiCatalog
  const disabled = await store.setEnabled(installed.id, false);
  assert.equal(disabled.status, 'disabled');
  assert.deepEqual(await store.listUiCatalog(), []);

  // 2. v7 pack with composer.prepareSkill reports skillBindings even while disabled and resolves in withSkillInstallation when active
  const target = { kind: 'skill', provider: 'org.example.finance', key: 'expense-query' };
  const skillV7Archive = await makeV7Archive(directory, 'finance-v7.space-extension', {
    id: 'org.example.finance-home',
    name: '财务首页卡片',
    requiredHostCapabilities: ['spaceUiQuickActionsV1', 'spaceHomeV1', 'spaceSkillDraftV1'],
    commands: [
      {
        id: 'expense',
        title: '报销查询',
        action: { type: 'composer.prepareSkill', target, text: '查询本月报销进度' },
      },
    ],
    contributes: {
      homeSections: [{ id: 'finance-cards', title: '财务任务', commands: ['expense'] }],
    },
  });
  const skillInstalled = await installConfirmed(store, skillV7Archive);
  assert.equal(skillInstalled.status, 'disabled');
  assert.deepEqual(skillInstalled.skillBindings, [{ target, commandIds: ['expense'] }]);

  await store.setEnabled(skillInstalled.id, true);
  const skillEntry = await store.withSkillInstallation(skillInstalled.installationId, (res) => res);
  assert.ok(skillEntry);
  assert.equal(skillEntry.manifest.hostApiVersion, 7);

  // Tamper manifest on disk -> becomes invalid and excluded from uiCatalog
  await fs.writeFile(
    path.join(rootDir, 'packages', skillInstalled.installationId, 'manifest.json'),
    JSON.stringify({ tampered: true }),
  );
  const afterTamper = (await store.list()).find((e) => e.id === skillInstalled.id);
  assert.equal(afterTamper?.status, 'invalid');
  assert.deepEqual(await store.listUiCatalog(), []);
});

test('v7 zero-command homeLayouts pack installs, exposes manifestSha256 and homeLayoutCount, and rejects assets/brand.png in T3', async (t) => {
  const { directory, rootDir } = await fixture(t);
  const store = new SpaceExtensionStore(rootDir);

  const brandArchive = await makeV7Archive(directory, 'brand-home-v7.space-extension', {
    id: 'example.brand-home',
    name: '办公品牌首页',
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
      ],
    },
  });

  const installed = await installConfirmed(store, brandArchive);
  assert.equal(installed.commandCount, 0);
  assert.equal(installed.hasView, false);
  assert.equal(installed.homeLayoutCount, 1);
  assert.match(installed.manifestSha256 ?? '', /^[a-f0-9]{64}$/);
  assert.equal(installed.status, 'disabled');

  const enabled = await store.setEnabled(installed.id, true, installed.installationId);
  assert.equal(enabled.status, 'active');
  assert.equal(enabled.commandCount, 0);
  assert.equal(enabled.homeLayoutCount, 1);

  const catalog = await store.listUiCatalog();
  assert.equal(catalog.length, 1);
  assert.equal(catalog[0]?.extensionId, 'example.brand-home');
  assert.equal(catalog[0]?.manifestSha256, enabled.manifestSha256);
  assert.deepEqual(catalog[0]?.commands, []);
  assert.equal(catalog[0]?.contributes.homeLayouts?.length, 1);
  assert.equal(catalog[0]?.contributes.homeLayouts?.[0]?.id, 'office-centered');

  // assets/brand.png is still explicitly rejected in T3 until T4
  const zipWithBrand = new JSZip();
  zipWithBrand.file(
    'manifest.json',
    JSON.stringify({
      formatVersion: 1,
      hostApiVersion: 7,
      id: 'example.brand-img',
      name: '品牌图',
      version: '1.0.0',
      requiredHostCapabilities: ['spaceHomeV1'],
      commands: [],
      contributes: {
        homeLayouts: [
          {
            id: 'l1',
            title: '首页',
            layout: 'centered',
            hero: { title: 'Hi' },
            sections: ['hero', 'composer', 'sharedCards'],
          },
        ],
      },
    }),
  );
  zipWithBrand.file('assets/brand.png', Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  const assetArchive = path.join(directory, 'brand-with-asset.space-extension');
  await fs.writeFile(
    assetArchive,
    await zipWithBrand.generateAsync({ type: 'nodebuffer', platform: 'UNIX', compression: 'STORE' }),
  );
  await assert.rejects(store.inspectArchive(assetArchive), /Unexpected archive entry/);
});

test('v7 brand image lifecycle: stages assets/brand.png, projects sanitized data URL in uiCatalog, and falls back immediately on post-install disk corruption without affecting other packs', async (t) => {
  const { directory, rootDir } = await fixture(t);
  const store = new SpaceExtensionStore(rootDir);

  const png = new PNG({ width: 24, height: 24 });
  for (let i = 0; i < 24 * 24; i += 1) {
    png.data[i * 4] = 0x10;
    png.data[i * 4 + 1] = 0x80;
    png.data[i * 4 + 2] = 0xf0;
    png.data[i * 4 + 3] = 0xff;
  }
  const brandBytes = PNG.sync.write(png, { colorType: 6 });
  const brandSha = createHash('sha256').update(brandBytes).digest('hex');

  const brandZip = new JSZip();
  brandZip.file(
    'manifest.json',
    JSON.stringify({
      formatVersion: 1,
      hostApiVersion: 7,
      id: 'example.enterprise-brand',
      name: '企业品牌首页',
      version: '1.0.0',
      requiredHostCapabilities: ['spaceHomeV1'],
      commands: [],
      contributes: {
        homeLayouts: [
          {
            id: 'enterprise-centered',
            title: '企业居中首页',
            layout: 'centered',
            hero: {
              title: '欢迎使用企业空间',
              description: '离线品牌图与团队首页',
              image: { path: 'assets/brand.png', sha256: brandSha },
            },
            sections: ['hero', 'composer', 'sharedCards'],
          },
        ],
      },
    }),
  );
  brandZip.file('assets/brand.png', brandBytes);
  const brandArchivePath = path.join(directory, 'enterprise-brand.space-extension');
  await fs.writeFile(
    brandArchivePath,
    await brandZip.generateAsync({ type: 'nodebuffer', platform: 'UNIX', compression: 'STORE' }),
  );

  // 1. Preflight inspection returns sanitized data URL without leaking local disk paths
  const inspection = await store.inspectArchive(brandArchivePath);
  assert.ok(inspection.brandImageDataUrl?.startsWith('data:image/png;base64,'));
  assert.equal(inspection.brandImageDataUrl?.includes(directory), false);

  // 2. Install brand pack + independent third-party card pack and enable both
  const brandExt = await installConfirmed(store, brandArchivePath);
  const salesArchive = await makeV7Archive(directory, 'sales-sibling.space-extension');
  const salesExt = await installConfirmed(store, salesArchive);
  await store.setEnabled(brandExt.id, true, brandExt.installationId);
  await store.setEnabled(salesExt.id, true, salesExt.installationId);

  const catalogBefore = await store.listUiCatalog();
  assert.equal(catalogBefore.length, 2);
  const brandCatalogEntry = catalogBefore.find((e) => e.extensionId === 'example.enterprise-brand');
  assert.ok(brandCatalogEntry?.brandImageDataUrl?.startsWith('data:image/png;base64,'));
  assert.equal(JSON.stringify(catalogBefore).includes(rootDir), false);

  // 3. Post-install corruption (tampered bytes) -> brand pack immediately becomes invalid & excluded from uiCatalog, sibling stays active!
  const installedBrandFile = path.join(rootDir, 'packages', brandExt.installationId, 'assets', 'brand.png');
  await fs.writeFile(installedBrandFile, Buffer.from('corrupted-not-a-png'));

  const listedAfterTamper = await store.list();
  const tamperedBrand = listedAfterTamper.find((e) => e.id === 'example.enterprise-brand');
  const siblingSales = listedAfterTamper.find((e) => e.id === 'example.sales');
  assert.equal(tamperedBrand?.status, 'invalid');
  assert.match(tamperedBrand?.statusReason ?? '', /integrity hash mismatch/i);
  assert.equal(tamperedBrand?.statusReason?.includes(rootDir), false);
  assert.equal(siblingSales?.status, 'active');

  const catalogAfterTamper = await store.listUiCatalog();
  assert.deepEqual(
    catalogAfterTamper.map((e) => e.extensionId),
    ['example.sales'],
  );

  // 4. Post-install missing brand image file -> invalid with redacted statusReason & cannot re-enable
  await fs.rm(installedBrandFile);
  const listedAfterDelete = await store.list();
  const missingBrand = listedAfterDelete.find((e) => e.id === 'example.enterprise-brand');
  assert.equal(missingBrand?.status, 'invalid');
  assert.equal(missingBrand?.statusReason?.includes(rootDir), false);
  assert.equal(missingBrand?.statusReason?.includes('brand.png'), false);
  await assert.rejects(store.setEnabled(brandExt.id, true, brandExt.installationId));
});

test('v7 applicationMenus-only package installs cleanly, reports applicationMenuCount, and projects to uiCatalog only while active', async (t) => {
  const { directory, rootDir } = await fixture(t);
  const store = new SpaceExtensionStore(rootDir);

  const menuArchive = await makeV7Archive(directory, 'dev-menus.space-extension', {
    id: 'example.dev-menus',
    name: '研发应用菜单',
    requiredHostCapabilities: ['spaceUiQuickActionsV1', 'spaceApplicationMenuV1'],
    commands: [
      {
        id: 'review-pr',
        title: '评审变更',
        action: { type: 'composer.insertText', text: '请评审当前改动。\n' },
      },
    ],
    contributes: {
      applicationMenus: [{ id: 'dev', title: '研发操作', commands: ['review-pr'] }],
    },
  });

  const installed = await installConfirmed(store, menuArchive);
  assert.equal(installed.status, 'disabled');
  assert.equal(installed.applicationMenuCount, 1);
  assert.deepEqual(await store.listUiCatalog(), []);

  const enabled = await store.setEnabled(installed.id, true, installed.installationId);
  assert.equal(enabled.status, 'active');
  assert.equal(enabled.applicationMenuCount, 1);

  const catalog = await store.listUiCatalog();
  assert.equal(catalog.length, 1);
  assert.deepEqual(catalog[0]?.contributes.applicationMenus, [
    { id: 'dev', title: '研发操作', commands: ['review-pr'] },
  ]);

  // Disabling immediately removes applicationMenus from uiCatalog
  await store.setEnabled(installed.id, false, installed.installationId);
  assert.deepEqual(await store.listUiCatalog(), []);
});
