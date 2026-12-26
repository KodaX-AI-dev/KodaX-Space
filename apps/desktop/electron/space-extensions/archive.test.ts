import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import JSZip from 'jszip';
import { PNG } from 'pngjs';
import { readSpaceExtensionArchive } from './archive.js';

async function tempDir(t: TestContext): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'space-ext-archive-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

async function writeZip(
  dir: string,
  name: string,
  files: Record<string, string | Buffer>,
): Promise<{ filePath: string; archiveSha256: string }> {
  const zip = new JSZip();
  for (const [entry, content] of Object.entries(files)) {
    zip.file(entry, content);
  }
  const bytes = await zip.generateAsync({
    type: 'nodebuffer',
    platform: 'UNIX',
    compression: 'STORE',
  });
  const filePath = path.join(dir, name);
  await fs.writeFile(filePath, bytes);
  return {
    filePath,
    archiveSha256: createHash('sha256').update(bytes).digest('hex'),
  };
}

function makeV5Manifest(commands: Array<Record<string, unknown>>): Record<string, unknown> {
  return {
    formatVersion: 1,
    hostApiVersion: 5,
    id: 'kodax.office-essentials',
    name: 'Office Essentials',
    description: '办公快捷操作',
    version: '0.1.0',
    requiredHostCapabilities: ['spaceUiQuickActionsV1'],
    commands,
    contributes: {
      composerQuickActions: commands.slice(0, 4).map((c) => ({ command: c.id })),
    },
  };
}

test('reads a valid v5 pure declarative archive without ui/index.html and computes hashes', async (t) => {
  const dir = await tempDir(t);
  const manifestJson = JSON.stringify(
    makeV5Manifest([
      {
        id: 'weekly-report',
        title: '生成周报',
        action: { type: 'composer.insertText', text: '请整理本周周报：\n' },
      },
    ]),
  );
  const { filePath, archiveSha256 } = await writeZip(dir, 'office.space-extension', {
    'manifest.json': manifestJson,
  });

  const result = await readSpaceExtensionArchive(filePath);
  assert.equal(result.manifest.hostApiVersion, 5);
  assert.equal(result.manifest.id, 'kodax.office-essentials');
  assert.equal(result.html, undefined);
  assert.equal(result.archiveSha256, archiveSha256);
  assert.equal(
    result.manifestSha256,
    createHash('sha256').update(Buffer.from(manifestJson, 'utf8')).digest('hex'),
  );
});

test('rejects v5 archive containing ui/index.html or any extra entry', async (t) => {
  const dir = await tempDir(t);
  const manifestJson = JSON.stringify(
    makeV5Manifest([
      {
        id: 'weekly-report',
        title: '生成周报',
        action: { type: 'composer.insertText', text: '请整理周报' },
      },
    ]),
  );
  const { filePath } = await writeZip(dir, 'office-with-ui.space-extension', {
    'manifest.json': manifestJson,
    'ui/index.html': '<!doctype html><html><body>no</body></html>',
  });

  await assert.rejects(readSpaceExtensionArchive(filePath), /only manifest\.json|unexpected/i);
});

test('allows v5 manifest between 64 KiB and 128 KiB and rejects manifests over 128 KiB', async (t) => {
  const dir = await tempDir(t);
  // 28 commands × ~2500 bytes (Chinese chars ~850 chars ≈ 2550 bytes) -> ~72 KiB (> 64 KiB, < 128 KiB)
  const mediumCommands = Array.from({ length: 28 }, (_, i) => ({
    id: `cmd-${i}`,
    title: `快捷命令${i}`,
    action: { type: 'composer.insertText', text: '甲'.repeat(850) },
  }));
  const mediumJson = JSON.stringify(makeV5Manifest(mediumCommands));
  assert.ok(Buffer.byteLength(mediumJson, 'utf8') > 64 * 1024);
  assert.ok(Buffer.byteLength(mediumJson, 'utf8') <= 128 * 1024);
  const { filePath: mediumPath } = await writeZip(dir, 'medium.space-extension', {
    'manifest.json': mediumJson,
  });
  const parsed = await readSpaceExtensionArchive(mediumPath);
  assert.equal(parsed.manifest.commands.length, 28);

  // 32 commands × ~1500 Chinese chars ≈ 144 KiB (> 128 KiB)
  const hugeCommands = Array.from({ length: 32 }, (_, i) => ({
    id: `cmd-${i}`,
    title: `快捷命令${i}`,
    action: { type: 'composer.insertText', text: '甲'.repeat(1500) },
  }));
  const hugeJson = JSON.stringify(makeV5Manifest(hugeCommands));
  assert.ok(Buffer.byteLength(hugeJson, 'utf8') > 128 * 1024);
  const { filePath: hugePath } = await writeZip(dir, 'huge.space-extension', {
    'manifest.json': hugeJson,
  });
  await assert.rejects(readSpaceExtensionArchive(hugePath), /size limit/i);
});

test('keeps v1-v4 manifest limit at 64 KiB and returns html + hashes', async (t) => {
  const dir = await tempDir(t);
  const html = '<!doctype html><html><body>ok</body></html>';
  const htmlSha = createHash('sha256').update(html).digest('hex');
  const oversizedExperts = Array.from({ length: 64 }, (_, i) => ({
    id: `exp-${i}`,
    revision: 1,
    name: `专家${i}`,
    description: '说明',
    prompt: 'x'.repeat(1200),
  }));
  const oversizedV4 = JSON.stringify({
    formatVersion: 1,
    hostApiVersion: 4,
    id: 'legacy-big',
    name: 'Legacy',
    description: '',
    version: '1.0.0',
    ui: { entry: 'ui/index.html', sha256: htmlSha },
    experts: oversizedExperts,
    connectors: [],
  });
  assert.ok(Buffer.byteLength(oversizedV4, 'utf8') > 64 * 1024);
  assert.ok(Buffer.byteLength(oversizedV4, 'utf8') < 128 * 1024);
  const { filePath: badV4Path } = await writeZip(dir, 'bad-v4.space-extension', {
    'manifest.json': oversizedV4,
    'ui/index.html': html,
  });
  await assert.rejects(readSpaceExtensionArchive(badV4Path), /65536|size limit/i);

  const validV4 = JSON.stringify({
    formatVersion: 1,
    hostApiVersion: 4,
    id: 'legacy-ok',
    name: 'Legacy',
    description: '',
    version: '1.0.0',
    ui: { entry: 'ui/index.html', sha256: htmlSha },
    experts: [],
    connectors: [],
  });
  const { filePath: okV4Path, archiveSha256 } = await writeZip(dir, 'ok-v4.space-extension', {
    'manifest.json': validV4,
    'ui/index.html': html,
  });
  const ok = await readSpaceExtensionArchive(okV4Path);
  assert.equal(ok.html, html);
  assert.equal(ok.archiveSha256, archiveSha256);
});

test('reads valid v7 homeSections archive up to 128 KiB and rejects assets/brand.png or extra files in T2', async (t) => {
  const dir = await tempDir(t);
  const v7Manifest = {
    formatVersion: 1,
    hostApiVersion: 7,
    id: 'example.sales',
    name: '销售助手',
    version: '1.0.0',
    requiredHostCapabilities: ['spaceUiQuickActionsV1', 'spaceHomeV1'],
    commands: Array.from({ length: 24 }, (_, i) => ({
      id: `lead-${i}`,
      title: `客户跟进 ${i}`,
      action: { type: 'composer.insertText', text: '甲'.repeat(900) },
    })),
    contributes: {
      homeSections: [
        { id: 'leads-1', title: '销售工作一', commands: Array.from({ length: 8 }, (_, i) => `lead-${i}`) },
        { id: 'leads-2', title: '销售工作二', commands: Array.from({ length: 8 }, (_, i) => `lead-${i + 8}`) },
        { id: 'leads-3', title: '销售工作三', commands: Array.from({ length: 8 }, (_, i) => `lead-${i + 16}`) },
      ],
    },
  };
  const v7Json = JSON.stringify(v7Manifest);
  assert.ok(Buffer.byteLength(v7Json, 'utf8') > 64 * 1024);
  assert.ok(Buffer.byteLength(v7Json, 'utf8') <= 128 * 1024);

  const { filePath } = await writeZip(dir, 'sales-v7.space-extension', {
    'manifest.json': v7Json,
  });
  const parsed = await readSpaceExtensionArchive(filePath);
  assert.equal(parsed.manifest.hostApiVersion, 7);
  assert.equal(parsed.html, undefined);
  assert.equal(parsed.manifest.contributes.homeSections?.length, 3);

  // Reject undeclared assets/brand.png and extra executable files
  const smallV7 = JSON.stringify({
    ...v7Manifest,
    commands: [
      {
        id: 'lead-0',
        title: '客户跟进',
        action: { type: 'composer.insertText', text: '整理记录\n' },
      },
    ],
    contributes: { homeSections: [{ id: 'leads', title: '销售工作', commands: ['lead-0'] }] },
  });
  for (const extraEntry of ['assets/brand.png', 'ui/index.html', 'run.sh']) {
    const { filePath: badPath } = await writeZip(dir, `bad-${extraEntry.replace(/\//g, '-')}.space-extension`, {
      'manifest.json': smallV7,
      [extraEntry]: 'unexpected',
    });
    await assert.rejects(
      readSpaceExtensionArchive(badPath),
      /unexpected|only manifest\.json/i,
      `expected rejection for extra entry ${extraEntry}`,
    );
  }
});

function makeValidBrandPng(width = 32, height = 32): Buffer {
  const png = new PNG({ width, height });
  for (let i = 0; i < width * height; i += 1) {
    png.data[i * 4] = 0x20;
    png.data[i * 4 + 1] = 0x60;
    png.data[i * 4 + 2] = 0xc0;
    png.data[i * 4 + 3] = 0xff;
  }
  return PNG.sync.write(png, { colorType: 6 });
}

function makeV7BrandManifest(sha256: string): string {
  return JSON.stringify({
    formatVersion: 1,
    hostApiVersion: 7,
    id: 'example.brand-home',
    name: '企业品牌首页',
    version: '1.0.0',
    requiredHostCapabilities: ['spaceHomeV1'],
    commands: [],
    contributes: {
      homeLayouts: [
        {
          id: 'office-centered',
          title: '办公居中首页',
          layout: 'centered',
          hero: {
            title: '欢迎使用企业工作台',
            description: '离线品牌主视觉',
            image: { path: 'assets/brand.png', sha256 },
          },
          sections: ['hero', 'composer', 'sharedCards'],
        },
      ],
    },
  });
}

test('reads valid v7 archive with declared assets/brand.png, re-encodes to PNG data URL, and enforces all brand archive guardrails', async (t) => {
  const dir = await tempDir(t);
  const pngBytes = makeValidBrandPng(32, 16);
  const pngSha = createHash('sha256').update(pngBytes).digest('hex');
  const manifestJson = makeV7BrandManifest(pngSha);

  // 1. Valid archive with assets/brand.png succeeds and returns re-encoded data URL
  const { filePath: okPath } = await writeZip(dir, 'brand-ok.space-extension', {
    'manifest.json': manifestJson,
    'assets/brand.png': pngBytes,
  });
  const parsed = await readSpaceExtensionArchive(okPath);
  assert.equal(parsed.manifest.hostApiVersion, 7);
  assert.equal(parsed.html, undefined);
  assert.ok(parsed.brandImageBytes?.equals(pngBytes));
  assert.ok(parsed.brandImageDataUrl?.startsWith('data:image/png;base64,'));

  // 2. Missing assets/brand.png when hero.image IS declared -> rejected
  const { filePath: missingPath } = await writeZip(dir, 'brand-missing.space-extension', {
    'manifest.json': manifestJson,
  });
  await assert.rejects(readSpaceExtensionArchive(missingPath), /brand image.*missing|assets\/brand\.png/i);

  // 3. Unlisted extra file alongside assets/brand.png -> rejected
  const { filePath: extraPath } = await writeZip(dir, 'brand-extra.space-extension', {
    'manifest.json': manifestJson,
    'assets/brand.png': pngBytes,
    'assets/other.png': pngBytes,
  });
  await assert.rejects(readSpaceExtensionArchive(extraPath), /unexpected/i);

  // 4. v4 archive containing assets/brand.png -> rejected
  const v4Html = '<!doctype html><html><body>ok</body></html>';
  const v4Manifest = JSON.stringify({
    formatVersion: 1,
    hostApiVersion: 4,
    id: 'legacy.with-brand',
    name: 'Legacy',
    description: '',
    version: '1.0.0',
    ui: { entry: 'ui/index.html', sha256: createHash('sha256').update(v4Html).digest('hex') },
    experts: [],
    connectors: [],
  });
  const { filePath: v4WithBrand } = await writeZip(dir, 'v4-brand.space-extension', {
    'manifest.json': v4Manifest,
    'ui/index.html': v4Html,
    'assets/brand.png': pngBytes,
  });
  await assert.rejects(readSpaceExtensionArchive(v4WithBrand), /unexpected/i);

  // 5. Symlink assets/brand.png in zip -> rejected
  const symlinkZip = new JSZip();
  symlinkZip.file('manifest.json', manifestJson, { unixPermissions: 0o100644 });
  symlinkZip.file('assets/brand.png', '/etc/passwd', { unixPermissions: 0o120777 });
  const symlinkPath = path.join(dir, 'brand-symlink.space-extension');
  await fs.writeFile(
    symlinkPath,
    await symlinkZip.generateAsync({ type: 'nodebuffer', platform: 'UNIX', compression: 'STORE' }),
  );
  await assert.rejects(readSpaceExtensionArchive(symlinkPath), /symlink|non-regular/i);

  // 6. Path traversal entry in zip -> rejected
  const { filePath: traversalPath } = await writeZip(dir, 'brand-traversal.space-extension', {
    'manifest.json': manifestJson,
    'assets/../brand.png': pngBytes,
  });
  await assert.rejects(readSpaceExtensionArchive(traversalPath), /invalid|unexpected|\.\./i);

  // 7. SHA-256 mismatch -> rejected in preflight
  const { filePath: badShaPath } = await writeZip(dir, 'brand-bad-sha.space-extension', {
    'manifest.json': makeV7BrandManifest('0'.repeat(64)),
    'assets/brand.png': pngBytes,
  });
  await assert.rejects(readSpaceExtensionArchive(badShaPath), /integrity hash mismatch/i);

  // 8. Spoofed JPEG renamed to assets/brand.png -> rejected even if sha256 matches
  const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
  const { filePath: jpegPath } = await writeZip(dir, 'brand-jpeg.space-extension', {
    'manifest.json': makeV7BrandManifest(createHash('sha256').update(fakeJpeg).digest('hex')),
    'assets/brand.png': fakeJpeg,
  });
  await assert.rejects(readSpaceExtensionArchive(jpegPath), /valid PNG/i);

  // 9. Duplicate zip entry for assets/brand.png -> rejected
  const dupZip = new JSZip();
  dupZip.file('manifest.json', manifestJson, { unixPermissions: 0o100644 });
  dupZip.file('assets/brand.png', pngBytes, { unixPermissions: 0o100644 });
  dupZip.file('assets/brand.pn_', pngBytes, { unixPermissions: 0o100644 });
  const dupBuf = Buffer.from(
    await dupZip.generateAsync({ type: 'nodebuffer', platform: 'UNIX', compression: 'STORE' }),
  );
  // Rewrite both local header & central directory occurrences of 'assets/brand.pn_' -> 'assets/brand.png'
  const needle = Buffer.from('assets/brand.pn_', 'ascii');
  const replacement = Buffer.from('assets/brand.png', 'ascii');
  let searchFrom = 0;
  let replaced = 0;
  while (true) {
    const idx = dupBuf.indexOf(needle, searchFrom);
    if (idx < 0) break;
    replacement.copy(dupBuf, idx);
    searchFrom = idx + replacement.length;
    replaced += 1;
  }
  assert.equal(replaced, 2);
  const dupPath = path.join(dir, 'brand-dup.space-extension');
  await fs.writeFile(dupPath, dupBuf);
  await assert.rejects(readSpaceExtensionArchive(dupPath), /duplicate/i);
});
