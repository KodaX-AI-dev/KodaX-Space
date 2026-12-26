import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { spaceExtensionManifestSchema } from '@kodax-space/space-ipc-schema';
import { buildDeclarativeExtension } from '../build-declarative-extension.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('builds Office Essentials and Developer Essentials sample packs as pure declarative v5 archives', async (t) => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'space-decl-ext-build-test-'));
  t.after(() => fs.rm(tmpDir, { recursive: true, force: true }));

  const outDir = path.join(tmpDir, 'out');
  const office = await buildDeclarativeExtension({
    sourceDir: path.join(repoRoot, 'extensions', 'office-essentials'),
    outDir,
  });
  const dev = await buildDeclarativeExtension({
    sourceDir: path.join(repoRoot, 'extensions', 'developer-essentials'),
    outDir,
  });

  assert.equal(path.extname(office.archivePath), '.space-extension');
  assert.equal(path.extname(dev.archivePath), '.space-extension');
  assert.equal(office.manifest.id, 'kodax.office-essentials');
  assert.equal(office.manifest.commands.length, 7);
  assert.equal(dev.manifest.id, 'kodax.developer-essentials');
  assert.equal(dev.manifest.commands.length, 6);

  // Verify embedded manifest.json inside built v5 archives contains ONLY manifest.json and ZERO forbidden v1-v4 keys
  for (const built of [office, dev]) {
    const bytes = await fs.readFile(built.archivePath);
    assert.equal(bytes.readUInt32LE(0), 0x04034b50);
    const zip = await JSZip.loadAsync(bytes);
    assert.deepEqual(Object.keys(zip.files).sort(), ['manifest.json']);
    const manifestEntry = zip.file('manifest.json');
    assert.ok(manifestEntry, 'v5 archive must contain manifest.json');
    const rawManifest = JSON.parse(await manifestEntry.async('string'));
    assert.equal(rawManifest.hostApiVersion, 5);
    assert.equal('ui' in rawManifest, false, 'v5 archive manifest must not contain ui');
    assert.equal('experts' in rawManifest, false, 'v5 archive manifest must not contain experts');
    assert.equal(
      'connectors' in rawManifest,
      false,
      'v5 archive manifest must not contain connectors',
    );
    const parsed = spaceExtensionManifestSchema.parse(rawManifest);
    assert.equal(parsed.id, built.manifest.id);
  }

  assert.deepEqual(
    office.manifest.contributes.composerQuickActions.slice(0, 4).map((a) => a.command),
    ['write-doc', 'slides-outline', 'data-analysis', 'translate'],
  );
  assert.equal(office.manifest.contributes.composerMenus[0]?.title, '办公助手');
  assert.deepEqual(
    dev.manifest.contributes.composerQuickActions.slice(0, 4).map((a) => a.command),
    ['code-review', 'generate-tests', 'explain-code', 'analyze-error'],
  );
  assert.equal(dev.manifest.contributes.composerMenus[0]?.title, '研发助手');
});

test('builds a hostApiVersion 7 homeSections pack strictly and rejects unimplemented v7 declarations', async (t) => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'space-decl-ext-v7-test-'));
  t.after(() => fs.rm(tmpDir, { recursive: true, force: true }));

  const validDir = path.join(tmpDir, 'sales-v7');
  await fs.mkdir(validDir, { recursive: true });
  await fs.writeFile(
    path.join(validDir, 'manifest.json'),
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
            text: '请整理以下客户沟通记录：\n',
          },
        },
      ],
      contributes: {
        homeSections: [{ id: 'leads', title: '销售工作', commands: ['follow-up'] }],
      },
    }),
  );

  const outDir = path.join(tmpDir, 'out');
  const built = await buildDeclarativeExtension({ sourceDir: validDir, outDir });
  assert.equal(built.manifest.hostApiVersion, 7);
  assert.equal(built.manifest.contributes.homeSections?.length, 1);

  const bytes = await fs.readFile(built.archivePath);
  const zip = await JSZip.loadAsync(bytes);
  assert.deepEqual(Object.keys(zip.files).sort(), ['manifest.json']);
  const rawManifest = JSON.parse(await zip.file('manifest.json').async('string'));
  assert.equal(rawManifest.hostApiVersion, 7);
  assert.equal('ui' in rawManifest, false);
  assert.equal('experts' in rawManifest, false);
  assert.equal('connectors' in rawManifest, false);
  assert.equal(rawManifest.contributes.homeSections[0].id, 'leads');

  // Unimplemented homeLayouts must fail packaging cleanly
  const badDir = path.join(tmpDir, 'bad-v7');
  await fs.mkdir(badDir, { recursive: true });
  await fs.writeFile(
    path.join(badDir, 'manifest.json'),
    JSON.stringify({
      formatVersion: 1,
      hostApiVersion: 7,
      id: 'example.bad-layout',
      name: '未实现布局',
      version: '1.0.0',
      requiredHostCapabilities: ['spaceUiQuickActionsV1', 'spaceHomeV1'],
      commands: [
        {
          id: 'follow-up',
          title: '客户跟进',
          action: { type: 'composer.insertText', text: '整理记录' },
        },
      ],
      contributes: {
        homeSections: [{ id: 'leads', title: '销售工作', commands: ['follow-up'] }],
        homeLayouts: [{ id: 'l1', title: 'L1', layout: 'centered', sections: ['composer', 'sharedCards'] }],
      },
    }),
  );
  await assert.rejects(buildDeclarativeExtension({ sourceDir: badDir, outDir }));
});
