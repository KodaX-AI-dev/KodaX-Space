import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  consolidatePackagedResources,
  deduplicateNodePtyWindowsConpty,
} from '../consolidate-unpacked-deps.mjs';

const repoRoot = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));

async function countFiles(dir) {
  let count = 0;
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) count += await countFiles(fullPath);
    else if (entry.isFile()) count += 1;
  }
  return count;
}

test('consolidates real-Node unpacked packages and ASRT resources into minimal working bundles', async (t) => {
  const fixtureRoot = await realpath(
    await mkdtemp(path.join(os.tmpdir(), 'space-consolidate-deps-')),
  );
  t.after(() => rm(fixtureRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

  const resourcesDir = path.join(fixtureRoot, 'resources');
  const unpackedArtifacts = path.join(
    resourcesDir,
    'app.asar.unpacked',
    'node_modules',
    '@kodax-ai',
    'kodax',
    'dist',
    'artifacts',
  );
  await mkdir(unpackedArtifacts, { recursive: true });

  // Mirror the raw ASRT extraResources directories into the fixture.
  const sdkModules = path.join(repoRoot, 'node_modules', '@kodax-ai', 'kodax', 'node_modules');
  const rawResourceCopies = [
    ['zod', path.join(sdkModules, 'zod')],
    ['node-forge', path.join(sdkModules, 'node-forge')],
    [
      '@anthropic-ai/sandbox-runtime/node_modules/commander',
      path.join(sdkModules, '@anthropic-ai', 'sandbox-runtime', 'node_modules', 'commander'),
    ],
  ];
  for (const [relTarget, src] of rawResourceCopies) {
    const dest = path.join(resourcesDir, 'node_modules', ...relTarget.split('/'));
    await mkdir(path.dirname(dest), { recursive: true });
    await cp(src, dest, { recursive: true });
  }

  const beforeResourceFiles = await countFiles(path.join(resourcesDir, 'node_modules'));
  assert.ok(
    beforeResourceFiles > 200,
    `expected >200 raw ASRT dep files, got ${beforeResourceFiles}`,
  );

  const summary = await consolidatePackagedResources({
    repoRoot,
    resourcesDir,
    platform: 'win32',
    arch: 'x64',
  });

  assert.deepEqual(summary.stagedPackages.sort(), [
    'fast-xml-parser',
    'fflate',
    'jszip',
    'pngjs',
    'pptxgenjs',
    'yaml',
  ]);
  assert.deepEqual(summary.consolidatedResources.sort(), [
    '@anthropic-ai/sandbox-runtime/node_modules/commander',
    'node-forge',
    'zod',
  ]);

  const unpackedModules = path.join(resourcesDir, 'app.asar.unpacked', 'node_modules');
  for (const pkg of summary.stagedPackages) {
    const files = await countFiles(path.join(unpackedModules, pkg));
    assert.ok(files <= 5, `expected ${pkg} to consolidate to <=5 files, got ${files}`);
  }
  const afterResourceFiles = await countFiles(path.join(resourcesDir, 'node_modules'));
  assert.ok(
    afterResourceFiles <= 15,
    `expected consolidated ASRT deps <=15 files, got ${afterResourceFiles}`,
  );

  // Exercise every consolidated package under an isolated real Node process (ESM + CJS)
  // anchored inside the fixture directory so it cannot resolve from repoRoot/node_modules.
  const probeScript = path.join(unpackedArtifacts, 'probe-consolidated.mjs');
  await writeFile(
    probeScript,
    `
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { parse, stringify } from 'yaml';
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import JSZip from 'jszip';
import { PNG } from 'pngjs';
import { XMLParser } from 'fast-xml-parser';
import PptxGenJS from 'pptxgenjs';
import { z } from 'zod';
import forge from 'node-forge';
import { Command } from '@anthropic-ai/sandbox-runtime/node_modules/commander/esm.mjs';

const req = createRequire(import.meta.url);
const asrtReq = createRequire(${JSON.stringify(
      path.join(resourcesDir, 'node_modules', '@anthropic-ai', 'sandbox-runtime', 'package.json'),
    )});

// Ensure resolution stayed inside the fixture, never escaping to the repo.
for (const mod of ['yaml', 'fflate', 'jszip', 'pngjs', 'fast-xml-parser', 'pptxgenjs']) {
  const resolved = req.resolve(mod);
  assert.ok(resolved.startsWith(${JSON.stringify(unpackedModules)}), mod + ' escaped: ' + resolved);
}
for (const mod of ['zod', 'node-forge', 'commander']) {
  const resolved = asrtReq.resolve(mod);
  assert.ok(
    resolved.startsWith(${JSON.stringify(path.join(resourcesDir, 'node_modules'))}),
    mod + ' escaped: ' + resolved,
  );
}

// 1. yaml (ESM + CJS)
assert.deepEqual(parse(stringify({ ok: true, items: [1, 2] })), { ok: true, items: [1, 2] });
assert.deepEqual(req('yaml').parse('k: v'), { k: 'v' });

// 2. fflate (ESM + CJS)
const zipped = zipSync({ 'a.txt': strToU8('hello') });
assert.equal(strFromU8(unzipSync(zipped)['a.txt']), 'hello');
assert.equal(req('fflate').strFromU8(req('fflate').unzipSync(zipped)['a.txt']), 'hello');

// 3. jszip (ESM + CJS)
const jz = new JSZip();
jz.file('hello.txt', 'world');
const jzBuf = await jz.generateAsync({ type: 'nodebuffer' });
const loaded = await req('jszip').loadAsync(jzBuf);
assert.equal(await loaded.file('hello.txt').async('string'), 'world');

// 4. pngjs (ESM + CJS)
const png = new PNG({ width: 2, height: 1 });
png.data.set([255, 0, 0, 255, 0, 255, 0, 255]);
const pngBuf = PNG.sync.write(png);
assert.equal(req('pngjs').PNG.sync.read(pngBuf).width, 2);

// 5. fast-xml-parser (ESM + CJS)
assert.deepEqual(new XMLParser().parse('<root><v>42</v></root>'), { root: { v: 42 } });
const CjsXml = req('fast-xml-parser').XMLParser;
assert.deepEqual(new CjsXml().parse('<a/>'), { a: '' });

// 6. pptxgenjs (ESM + CJS, sharing external jszip)
const pptx = new PptxGenJS();
pptx.addSlide().addText('KodaX Space', { x: 1, y: 1 });
const pptxBuf = await pptx.write({ outputType: 'nodebuffer' });
const pptxZip = await JSZip.loadAsync(pptxBuf);
assert.ok(pptxZip.file('[Content_Types].xml'));
assert.equal(typeof req('pptxgenjs'), 'function');

// 7. zod (ESM + CJS)
assert.deepEqual(z.object({ n: z.number() }).parse({ n: 7 }), { n: 7 });
assert.deepEqual(asrtReq('zod').z.string().parse('ok'), 'ok');

// 8. node-forge (ESM + CJS)
const digest = forge.md.sha256.create().update('kodax').digest().toHex();
assert.equal(digest.length, 64);
assert.equal(asrtReq('node-forge').md.sha256.create().update('kodax').digest().toHex(), digest);

// 9. commander (ESM + CJS)
const cmd = new Command().option('-p, --port <n>').parse(['node', 'cli', '-p', '9000']);
assert.equal(cmd.opts().port, '9000');
const cjsCmd = new (asrtReq('commander').Command)()
  .option('-x, --flag')
  .parse(['node', 'cli', '-x']);
assert.equal(cjsCmd.opts().flag, true);

process.stdout.write('CONSOLIDATED_PROBE=ok\\n');
`,
    'utf8',
  );

  const { stdout } = await promisify(execFile)(process.execPath, [probeScript], {
    cwd: fixtureRoot,
    timeout: 30_000,
    windowsHide: true,
  });
  assert.match(stdout, /CONSOLIDATED_PROBE=ok/);
});

test('deduplicateNodePtyWindowsConpty removes duplicate build/Release/conpty only when prebuilds exist and build/Release/conpty.node is absent', async (t) => {
  const fixtureRoot = await mkdtemp(path.join(os.tmpdir(), 'space-nodepty-dedupe-'));
  t.after(() => rm(fixtureRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

  const ptyRoot = path.join(fixtureRoot, 'node_modules', 'node-pty');
  const prebuildExe = path.join(ptyRoot, 'prebuilds', 'win32-x64', 'conpty', 'OpenConsole.exe');
  const releaseExe = path.join(ptyRoot, 'build', 'Release', 'conpty', 'OpenConsole.exe');
  await mkdir(path.dirname(prebuildExe), { recursive: true });
  await mkdir(path.dirname(releaseExe), { recursive: true });
  await writeFile(prebuildExe, 'exe');
  await writeFile(releaseExe, 'exe');

  const removed = await deduplicateNodePtyWindowsConpty(fixtureRoot, {
    platform: 'win32',
    arch: 'x64',
  });
  assert.equal(removed, true);
  assert.equal(existsSync(releaseExe), false);
  assert.equal(existsSync(prebuildExe), true);

  // If build/Release/conpty.node IS present, build/Release/conpty must be preserved.
  await mkdir(path.dirname(releaseExe), { recursive: true });
  await writeFile(releaseExe, 'exe');
  await writeFile(path.join(ptyRoot, 'build', 'Release', 'conpty.node'), 'native');
  const kept = await deduplicateNodePtyWindowsConpty(fixtureRoot, {
    platform: 'win32',
    arch: 'x64',
  });
  assert.equal(kept, false);
  assert.equal(existsSync(releaseExe), true);
});
