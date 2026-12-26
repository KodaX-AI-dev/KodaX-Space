import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { PNG } from 'pngjs';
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

  // Zero-command v7 homeLayouts brand pack builds strictly with manifest.json only
  const brandDir = path.join(tmpDir, 'brand-layout-v7');
  await fs.mkdir(brandDir, { recursive: true });
  await fs.writeFile(
    path.join(brandDir, 'manifest.json'),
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
            hero: { title: '欢迎使用办公工作台', description: '专注文档与协作' },
            sections: ['hero', 'composer', 'sharedCards'],
          },
        ],
      },
    }),
  );
  const builtBrand = await buildDeclarativeExtension({ sourceDir: brandDir, outDir });
  assert.equal(builtBrand.manifest.commands.length, 0);
  assert.equal(builtBrand.manifest.contributes.homeLayouts?.length, 1);
  const brandZip = await JSZip.loadAsync(await fs.readFile(builtBrand.archivePath));
  assert.deepEqual(Object.keys(brandZip.files).sort(), ['manifest.json']);
  const rawBrand = JSON.parse(await brandZip.file('manifest.json').async('string'));
  assert.deepEqual(rawBrand.commands, []);
  assert.equal(rawBrand.contributes.homeLayouts[0].id, 'office-home');

  // Valid v7 applicationMenus-only pack builds cleanly and serializes applicationMenus
  const menuOnlyDir = path.join(tmpDir, 'v7-menu-only');
  await fs.mkdir(menuOnlyDir, { recursive: true });
  await fs.writeFile(
    path.join(menuOnlyDir, 'manifest.json'),
    JSON.stringify({
      formatVersion: 1,
      hostApiVersion: 7,
      id: 'example.dev-menu',
      name: '研发应用菜单',
      version: '1.0.0',
      requiredHostCapabilities: ['spaceUiQuickActionsV1', 'spaceApplicationMenuV1'],
      commands: [
        {
          id: 'review-diff',
          title: '评审差异',
          action: { type: 'composer.insertText', text: '请评审当前差异。\n' },
        },
      ],
      contributes: {
        applicationMenus: [{ id: 'dev', title: '研发操作', commands: ['review-diff'] }],
      },
    }),
  );
  const builtMenu = await buildDeclarativeExtension({ sourceDir: menuOnlyDir, outDir });
  assert.equal(builtMenu.manifest.contributes.applicationMenus?.length, 1);
  const menuZip = await JSZip.loadAsync(await fs.readFile(builtMenu.archivePath));
  assert.deepEqual(Object.keys(menuZip.files).sort(), ['manifest.json']);
  const rawMenu = JSON.parse(await menuZip.file('manifest.json').async('string'));
  assert.equal(rawMenu.contributes.applicationMenus[0].id, 'dev');

  // Invalid applicationMenus (missing capability or forbidden accelerator) fails packaging cleanly
  const badMenuDir = path.join(tmpDir, 'bad-v7-menu');
  await fs.mkdir(badMenuDir, { recursive: true });
  await fs.writeFile(
    path.join(badMenuDir, 'manifest.json'),
    JSON.stringify({
      formatVersion: 1,
      hostApiVersion: 7,
      id: 'example.bad-menu',
      name: '非法菜单',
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
        applicationMenus: [{ id: 'm1', title: 'M1', commands: ['follow-up'] }],
      },
    }),
  );
  await assert.rejects(buildDeclarativeExtension({ sourceDir: badMenuDir, outDir }));
});

function makePackagerPng(width = 32, height = 16) {
  const png = new PNG({ width, height });
  for (let i = 0; i < width * height; i += 1) {
    png.data[i * 4] = 0x33;
    png.data[i * 4 + 1] = 0x66;
    png.data[i * 4 + 2] = 0x99;
    png.data[i * 4 + 3] = 0xff;
  }
  return PNG.sync.write(png, { colorType: 6 });
}

test('bundles validated assets/brand.png for v7 hero.image and rejects missing, mismatched, invalid, or undeclared extra files', async (t) => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'space-decl-ext-brand-test-'));
  t.after(() => fs.rm(tmpDir, { recursive: true, force: true }));
  const outDir = path.join(tmpDir, 'out');

  const pngBytes = makePackagerPng(48, 24);
  const pngSha = createHash('sha256').update(pngBytes).digest('hex');

  const makeManifest = (sha) =>
    JSON.stringify({
      formatVersion: 1,
      hostApiVersion: 7,
      id: 'example.brand-pack',
      name: '企业品牌首页',
      version: '1.0.0',
      requiredHostCapabilities: ['spaceHomeV1'],
      commands: [],
      contributes: {
        homeLayouts: [
          {
            id: 'brand-centered',
            title: '品牌居中首页',
            layout: 'centered',
            hero: {
              title: '欢迎使用品牌首页',
              image: { path: 'assets/brand.png', sha256: sha },
            },
            sections: ['hero', 'composer', 'sharedCards'],
          },
        ],
      },
    });

  // 1. Valid v7 brand pack bundles manifest.json + assets/brand.png
  const okDir = path.join(tmpDir, 'brand-ok');
  await fs.mkdir(path.join(okDir, 'assets'), { recursive: true });
  await fs.writeFile(path.join(okDir, 'manifest.json'), makeManifest(pngSha));
  await fs.writeFile(path.join(okDir, 'assets', 'brand.png'), pngBytes);
  const built = await buildDeclarativeExtension({ sourceDir: okDir, outDir });
  const zip = await JSZip.loadAsync(await fs.readFile(built.archivePath));
  assert.deepEqual(Object.keys(zip.files).sort(), ['assets/brand.png', 'manifest.json']);
  const packedPng = await zip.file('assets/brand.png').async('nodebuffer');
  assert.equal(packedPng.equals(pngBytes), true);

  // 2. Missing assets/brand.png when hero.image declared -> rejected
  const missingDir = path.join(tmpDir, 'brand-missing');
  await fs.mkdir(missingDir, { recursive: true });
  await fs.writeFile(path.join(missingDir, 'manifest.json'), makeManifest(pngSha));
  await assert.rejects(buildDeclarativeExtension({ sourceDir: missingDir, outDir }));

  // 3. SHA-256 mismatch -> rejected
  const mismatchDir = path.join(tmpDir, 'brand-mismatch');
  await fs.mkdir(path.join(mismatchDir, 'assets'), { recursive: true });
  await fs.writeFile(path.join(mismatchDir, 'manifest.json'), makeManifest('0'.repeat(64)));
  await fs.writeFile(path.join(mismatchDir, 'assets', 'brand.png'), pngBytes);
  await assert.rejects(buildDeclarativeExtension({ sourceDir: mismatchDir, outDir }), /sha256|hash/i);

  // 4. Spoofed non-PNG (SVG) with matching sha256 -> rejected
  const spoofDir = path.join(tmpDir, 'brand-spoof');
  const fakeSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  await fs.mkdir(path.join(spoofDir, 'assets'), { recursive: true });
  await fs.writeFile(
    path.join(spoofDir, 'manifest.json'),
    makeManifest(createHash('sha256').update(fakeSvg).digest('hex')),
  );
  await fs.writeFile(path.join(spoofDir, 'assets', 'brand.png'), fakeSvg);
  await assert.rejects(buildDeclarativeExtension({ sourceDir: spoofDir, outDir }), /valid PNG/i);

  // 5. Dimensions > 1024 px -> rejected
  const bigDir = path.join(tmpDir, 'brand-big');
  const bigPng = makePackagerPng(1025, 4);
  await fs.mkdir(path.join(bigDir, 'assets'), { recursive: true });
  await fs.writeFile(
    path.join(bigDir, 'manifest.json'),
    makeManifest(createHash('sha256').update(bigPng).digest('hex')),
  );
  await fs.writeFile(path.join(bigDir, 'assets', 'brand.png'), bigPng);
  await assert.rejects(buildDeclarativeExtension({ sourceDir: bigDir, outDir }), /dimensions/i);

  // 5b. Polyglot PNG with trailing bytes after IEND -> rejected
  const trailingDir = path.join(tmpDir, 'brand-trailing');
  const trailingPng = Buffer.concat([pngBytes, Buffer.from('<html>evil</html>')]);
  await fs.mkdir(path.join(trailingDir, 'assets'), { recursive: true });
  await fs.writeFile(
    path.join(trailingDir, 'manifest.json'),
    makeManifest(createHash('sha256').update(trailingPng).digest('hex')),
  );
  await fs.writeFile(path.join(trailingDir, 'assets', 'brand.png'), trailingPng);
  await assert.rejects(buildDeclarativeExtension({ sourceDir: trailingDir, outDir }), /valid PNG/i);

  // 5c. Animated PNG (APNG acTL chunk) -> rejected
  const apngDir = path.join(tmpDir, 'brand-apng');
  const iendOffset = pngBytes.length - 12;
  const actlData = Buffer.alloc(8);
  actlData.writeUInt32BE(2, 0);
  const actlChunk = Buffer.concat([
    Buffer.from([0, 0, 0, 8]),
    Buffer.from('acTL', 'ascii'),
    actlData,
    Buffer.alloc(4),
  ]);
  const apngBytes = Buffer.concat([
    pngBytes.subarray(0, iendOffset),
    actlChunk,
    pngBytes.subarray(iendOffset),
  ]);
  await fs.mkdir(path.join(apngDir, 'assets'), { recursive: true });
  await fs.writeFile(
    path.join(apngDir, 'manifest.json'),
    makeManifest(createHash('sha256').update(apngBytes).digest('hex')),
  );
  await fs.writeFile(path.join(apngDir, 'assets', 'brand.png'), apngBytes);
  await assert.rejects(buildDeclarativeExtension({ sourceDir: apngDir, outDir }), /APNG|animated/i);

  // 6. Undeclared extra file (assets/extra.png or assets/brand.png without hero.image) -> rejected
  const extraAssetDir = path.join(tmpDir, 'brand-extra-asset');
  await fs.mkdir(path.join(extraAssetDir, 'assets'), { recursive: true });
  await fs.writeFile(path.join(extraAssetDir, 'manifest.json'), makeManifest(pngSha));
  await fs.writeFile(path.join(extraAssetDir, 'assets', 'brand.png'), pngBytes);
  await fs.writeFile(path.join(extraAssetDir, 'assets', 'extra.png'), pngBytes);
  await assert.rejects(buildDeclarativeExtension({ sourceDir: extraAssetDir, outDir }), /unexpected|undeclared/i);

  const undeclaredBrandDir = path.join(tmpDir, 'undeclared-brand');
  await fs.mkdir(path.join(undeclaredBrandDir, 'assets'), { recursive: true });
  await fs.writeFile(
    path.join(undeclaredBrandDir, 'manifest.json'),
    JSON.stringify({
      formatVersion: 1,
      hostApiVersion: 7,
      id: 'example.no-brand',
      name: '无品牌图',
      version: '1.0.0',
      requiredHostCapabilities: ['spaceHomeV1'],
      commands: [],
      contributes: {
        homeLayouts: [
          {
            id: 'l1',
            title: 'L1',
            layout: 'centered',
            hero: { title: 'Hi' },
            sections: ['hero', 'composer', 'sharedCards'],
          },
        ],
      },
    }),
  );
  await fs.writeFile(path.join(undeclaredBrandDir, 'assets', 'brand.png'), pngBytes);
  await assert.rejects(
    buildDeclarativeExtension({ sourceDir: undeclaredBrandDir, outDir }),
    /unexpected|undeclared/i,
  );
});

test('builds the three standalone v7 sample packs cleanly with validated brand.png and zero Skill dependencies', async (t) => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'space-decl-ext-v7-samples-'));
  t.after(() => fs.rm(tmpDir, { recursive: true, force: true }));
  const outDir = path.join(tmpDir, 'out');

  const office = await buildDeclarativeExtension({
    sourceDir: path.join(repoRoot, 'extensions', 'office-home-sample'),
    outDir,
  });
  const developer = await buildDeclarativeExtension({
    sourceDir: path.join(repoRoot, 'extensions', 'developer-home-sample'),
    outDir,
  });
  const team = await buildDeclarativeExtension({
    sourceDir: path.join(repoRoot, 'extensions', 'team-cards-sample'),
    outDir,
  });

  assert.equal(office.manifest.id, 'kodax.office-home-sample');
  assert.equal(developer.manifest.id, 'kodax.developer-home-sample');
  assert.equal(team.manifest.id, 'kodax.team-cards-sample');
  assert.equal(office.manifest.contributes.homeLayouts?.[0]?.layout, 'centered');
  assert.equal(developer.manifest.contributes.homeLayouts?.[0]?.layout, 'compact');
  assert.equal(team.manifest.contributes.homeLayouts?.length ?? 0, 0);

  // Verify deliberately shared command title for multi-pack source disambiguation
  const officeDaily = office.manifest.commands.find((c) => c.id === 'daily-sync');
  const teamDaily = team.manifest.commands.find((c) => c.id === 'team-daily-sync');
  assert.equal(officeDaily?.title, '每日同步');
  assert.equal(teamDaily?.title, '每日同步');
  assert.notEqual(officeDaily?.action.text, teamDaily?.action.text);

  // Verify zip contents, zero forbidden keys, and template-only commands
  for (const [built, expectedFiles] of [
    [office, ['assets/brand.png', 'manifest.json']],
    [developer, ['manifest.json']],
    [team, ['manifest.json']],
  ]) {
    assert.equal(built.manifest.hostApiVersion, 7);
    assert.equal(
      built.manifest.commands.every((cmd) => cmd.action.type === 'composer.insertText'),
      true,
    );
    const zip = await JSZip.loadAsync(await fs.readFile(built.archivePath));
    assert.deepEqual(Object.keys(zip.files).sort(), expectedFiles);
    const raw = JSON.parse(await zip.file('manifest.json').async('string'));
    assert.equal(raw.hostApiVersion, 7);
    assert.equal('ui' in raw, false);
    assert.equal('experts' in raw, false);
    assert.equal('connectors' in raw, false);
    spaceExtensionManifestSchema.parse(raw);
  }

  // Verify office brand.png matches declared SHA-256 and decodes within bounds
  const officeZip = await JSZip.loadAsync(await fs.readFile(office.archivePath));
  const brandBytes = await officeZip.file('assets/brand.png').async('nodebuffer');
  const declaredSha = office.manifest.contributes.homeLayouts?.[0]?.hero?.image?.sha256;
  assert.equal(createHash('sha256').update(brandBytes).digest('hex'), declaredSha);
  const decoded = PNG.sync.read(brandBytes, { checkCRC: true });
  assert.ok(decoded.width > 0 && decoded.width <= 1024);
  assert.ok(decoded.height > 0 && decoded.height <= 1024);
});
