import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import {
  initWiki,
  readWikiManifest,
  registerRawSource,
  scanRawChanges,
} from './index.js';

let scratch = '';
let wikiDir = '';

beforeEach(async () => {
  scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-wiki-manifest-'));
  wikiDir = path.join(scratch, 'my-wiki');
  await initWiki(wikiDir, {
    template: 'research',
    name: 'Research Wiki',
    description: 'Raw source manifest tests',
  });
});

afterEach(async () => {
  assert.equal(path.dirname(scratch), os.tmpdir());
  await fs.rm(scratch, { recursive: true, force: true });
});

test('registerRawSource records sha256, bytes, origin, and extractedPaths in manifest.json', async () => {
  const rawFile = path.join(wikiDir, 'raw', 'paper.pdf');
  const rawBytes = Buffer.from('%PDF-1.7 sample content\n', 'utf8');
  await fs.writeFile(rawFile, rawBytes);
  await fs.mkdir(path.join(wikiDir, '.wiki', 'extracted'), { recursive: true });
  await fs.writeFile(
    path.join(wikiDir, '.wiki', 'extracted', 'paper.part1.md'),
    '[SOURCE: https://example.com/paper.pdf | part 1 of 1]\nHello\n',
  );

  const entry = await registerRawSource(wikiDir, 'raw/paper.pdf', {
    origin: 'https://example.com/paper.pdf',
    extractedPaths: ['.wiki/extracted/paper.part1.md'],
  });

  const expectedHash = createHash('sha256').update(rawBytes).digest('hex');
  assert.equal(entry.relPath, 'raw/paper.pdf');
  assert.equal(entry.sha256, expectedHash);
  assert.equal(entry.bytes, rawBytes.byteLength);
  assert.equal(entry.origin, 'https://example.com/paper.pdf');
  assert.deepEqual(entry.extractedPaths, ['.wiki/extracted/paper.part1.md']);

  const manifest = await readWikiManifest(wikiDir);
  assert.equal(manifest.version, 1);
  assert.equal(manifest.sources.length, 1);
  assert.equal(manifest.sources[0]?.sha256, expectedHash);
});

test('registerRawSource rejects paths outside raw/ or traversing outside wiki root', async () => {
  await fs.writeFile(path.join(wikiDir, 'wiki', 'note.md'), '# Note\n');

  await assert.rejects(
    () => registerRawSource(wikiDir, 'wiki/note.md', { origin: 'local' }),
    /raw\//i,
  );
  await assert.rejects(
    () => registerRawSource(wikiDir, 'raw/../../outside.txt', { origin: 'local' }),
    /invalid|escapes/i,
  );
});

test('scanRawChanges detects added, modified, and deleted raw/ files', async () => {
  await fs.writeFile(path.join(wikiDir, 'raw', 'keep.md'), 'keep v1\n');
  await fs.writeFile(path.join(wikiDir, 'raw', 'tampered.md'), 'original\n');
  await fs.writeFile(path.join(wikiDir, 'raw', 'removed.md'), 'bye\n');

  await registerRawSource(wikiDir, 'raw/keep.md', { origin: 'manual' });
  await registerRawSource(wikiDir, 'raw/tampered.md', { origin: 'manual' });
  await registerRawSource(wikiDir, 'raw/removed.md', { origin: 'manual' });

  // Mutate raw/
  await fs.writeFile(path.join(wikiDir, 'raw', 'tampered.md'), 'tampered!\n');
  await fs.unlink(path.join(wikiDir, 'raw', 'removed.md'));
  await fs.writeFile(path.join(wikiDir, 'raw', 'untracked.md'), 'new file\n');

  const scan = await scanRawChanges(wikiDir);
  assert.deepEqual(
    scan.added.map((x) => x.relPath),
    ['raw/untracked.md'],
  );
  assert.deepEqual(
    scan.modified.map((x) => x.relPath),
    ['raw/tampered.md'],
  );
  assert.notEqual(scan.modified[0]?.expectedSha256, scan.modified[0]?.actualSha256);
  assert.deepEqual(
    scan.deleted.map((x) => x.relPath),
    ['raw/removed.md'],
  );
  assert.deepEqual(scan.originChanged, []);
});

test('scanRawChanges detects when a tracked local origin file changes on disk', async () => {
  const externalOrigin = path.join(scratch, 'source-report.md');
  await fs.writeFile(externalOrigin, '# Q1 Report\nRevenue: 100\n');
  await fs.copyFile(externalOrigin, path.join(wikiDir, 'raw', 'source-report.md'));

  await registerRawSource(wikiDir, 'raw/source-report.md', { origin: externalOrigin });

  // Before modification: no origin change
  const cleanScan = await scanRawChanges(wikiDir);
  assert.deepEqual(cleanScan.originChanged, []);

  // Touch mtime without changing content: hash check prevents false positive
  const future = new Date(Date.now() + 5000);
  await fs.utimes(externalOrigin, future, future);
  const touchedScan = await scanRawChanges(wikiDir);
  assert.deepEqual(touchedScan.originChanged, []);

  // Actually modify content of local origin file
  await fs.writeFile(externalOrigin, '# Q1 Report (Revised)\nRevenue: 120\n');
  const updatedScan = await scanRawChanges(wikiDir);
  assert.equal(updatedScan.originChanged.length, 1);
  assert.equal(updatedScan.originChanged[0]?.relPath, 'raw/source-report.md');
  assert.equal(updatedScan.originChanged[0]?.origin, path.resolve(externalOrigin));
  assert.notEqual(
    updatedScan.originChanged[0]?.previousOriginSha256,
    updatedScan.originChanged[0]?.currentOriginSha256,
  );
});
