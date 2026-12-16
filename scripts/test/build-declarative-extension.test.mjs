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
