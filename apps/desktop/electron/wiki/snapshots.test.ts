import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, mock, test } from 'node:test';
import {
  SNAPSHOT_RETENTION_LIMIT,
  beginWikiSnapshot,
  finishWikiSnapshot,
  finishWikiSnapshotIfChanged,
  initWiki,
  listWikiSnapshots,
  readWikiManifest,
  registerRawSource,
  undoWikiSnapshot,
} from './index.js';

let scratch = '';
let wikiDir = '';

beforeEach(async () => {
  scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-wiki-snap-'));
  wikiDir = path.join(scratch, 'my-wiki');
  await initWiki(wikiDir, {
    template: 'general',
    name: 'Snapshot Wiki',
    description: 'Snapshot and undo tests',
  });
});

afterEach(async () => {
  assert.equal(path.dirname(scratch), os.tmpdir());
  await fs.rm(scratch, { recursive: true, force: true });
});

test('snapshot computes +X/-Y line diffs, ignores .wiki/, appends log.md, and restores exact bytes on undo', async () => {
  const existingPage = path.join(wikiDir, 'wiki', 'overview.md');
  const originalBytes = Buffer.from('# Overview\r\nline 1\r\nline 2\r\nline 3\r\n', 'utf8');
  await fs.writeFile(existingPage, originalBytes);

  const deletedPage = path.join(wikiDir, 'wiki', 'obsolete.md');
  const deletedBytes = Buffer.from('# Obsolete\nold content\n', 'utf8');
  await fs.writeFile(deletedPage, deletedBytes);

  const handle = await beginWikiSnapshot(wikiDir);

  // Mutate wiki files + .wiki/ scratch file (which must be ignored)
  await fs.writeFile(existingPage, '# Overview\r\nline 1\r\nline 2 updated\r\nline 3\r\nline 4\r\n');
  await fs.unlink(deletedPage);
  await fs.mkdir(path.join(wikiDir, 'wiki', 'sub'), { recursive: true });
  await fs.writeFile(path.join(wikiDir, 'wiki', 'sub', 'new-page.md'), '# New\nhello\n');
  await fs.writeFile(path.join(wikiDir, '.wiki', 'internal-temp.txt'), 'ignore me\n');

  const result = await finishWikiSnapshot(wikiDir, handle, {
    kind: 'ingest',
    summary: 'Ingested quarterly notes',
    usage: { inputTokens: 1200, outputTokens: 450, totalTokens: 1650 },
    sources: ['raw/q1.md'],
  });

  assert.equal(result.rawModified, false);
  assert.equal(result.schemaModified, false);
  assert.deepEqual(result.autoRegisteredRaw, []);

  const byPath = new Map(result.changes.map((c) => [c.relPath, c]));
  assert.equal(byPath.has('.wiki/internal-temp.txt'), false);
  assert.deepEqual(byPath.get('wiki/overview.md'), {
    relPath: 'wiki/overview.md',
    status: 'modified',
    addedLines: 2,
    removedLines: 1,
  });
  assert.deepEqual(byPath.get('wiki/obsolete.md'), {
    relPath: 'wiki/obsolete.md',
    status: 'deleted',
    addedLines: 0,
    removedLines: 2,
  });
  assert.deepEqual(byPath.get('wiki/sub/new-page.md'), {
    relPath: 'wiki/sub/new-page.md',
    status: 'added',
    addedLines: 2,
    removedLines: 0,
  });

  const logAfterFinish = await fs.readFile(path.join(wikiDir, 'log.md'), 'utf8');
  assert.match(logAfterFinish, /ingest \| Ingested quarterly notes/);
  assert.match(logAfterFinish, /1650/);

  // Undo must restore exact CRLF bytes, restore deleted file, delete added file, and log undo
  const undo = await undoWikiSnapshot(wikiDir, result.snapshotId);
  assert.equal(undo.snapshotId, result.snapshotId);
  assert.deepEqual(await fs.readFile(existingPage), originalBytes);
  assert.deepEqual(await fs.readFile(deletedPage), deletedBytes);
  await assert.rejects(() => fs.stat(path.join(wikiDir, 'wiki', 'sub', 'new-page.md')));

  const logAfterUndo = await fs.readFile(path.join(wikiDir, 'log.md'), 'utf8');
  assert.match(logAfterUndo, /undo \|/);
  assert.match(logAfterUndo, new RegExp(result.snapshotId));
});

test('snapshot flags rawModified and schemaModified, and auto-registers newly added raw/ files', async () => {
  const existingRaw = path.join(wikiDir, 'raw', 'existing.bin');
  const existingRawBytes = Buffer.from([0x00, 0x01, 0x02, 0xff, 0xfe]);
  await fs.writeFile(existingRaw, existingRawBytes);
  await registerRawSource(wikiDir, 'raw/existing.bin', { origin: 'manual' });

  const handle = await beginWikiSnapshot(wikiDir);

  // Tamper existing binary raw file, edit schema.md, and add a new raw file in chat
  await fs.writeFile(existingRaw, Buffer.from([0x00, 0x99, 0x88]));
  await fs.appendFile(path.join(wikiDir, 'schema.md'), '\n## Extra rule\n');
  await fs.writeFile(path.join(wikiDir, 'raw', 'dropped-in-chat.md'), '# Dropped\n');

  const result = await finishWikiSnapshot(wikiDir, handle, {
    kind: 'save',
    summary: 'Saved chat note and updated schema',
  });

  assert.equal(result.rawModified, true);
  assert.equal(result.schemaModified, true);
  assert.deepEqual(result.autoRegisteredRaw, ['raw/dropped-in-chat.md']);

  const manifestAfter = await readWikiManifest(wikiDir);
  assert.ok(manifestAfter.sources.some((s) => s.relPath === 'raw/dropped-in-chat.md'));

  // Undo restores exact binary bytes of existing.bin and removes dropped-in-chat.md from disk & manifest
  await undoWikiSnapshot(wikiDir, result.snapshotId);
  assert.deepEqual(await fs.readFile(existingRaw), existingRawBytes);
  await assert.rejects(() => fs.stat(path.join(wikiDir, 'raw', 'dropped-in-chat.md')));
  const manifestAfterUndo = await readWikiManifest(wikiDir);
  assert.equal(
    manifestAfterUndo.sources.some((s) => s.relPath === 'raw/dropped-in-chat.md'),
    false,
  );
});

test('snapshot retention rolls old snapshots and keeps only the latest 20', async () => {
  assert.equal(SNAPSHOT_RETENTION_LIMIT, 20);
  const createdIds: string[] = [];

  for (let i = 1; i <= 23; i += 1) {
    const handle = await beginWikiSnapshot(wikiDir);
    await fs.writeFile(path.join(wikiDir, 'wiki', 'counter.md'), `iteration ${i}\n`);
    const finished = await finishWikiSnapshot(wikiDir, handle, {
      kind: 'ingest',
      summary: `Run #${i}`,
    });
    createdIds.push(finished.snapshotId);
  }

  const listed = await listWikiSnapshots(wikiDir);
  assert.equal(listed.length, 20);
  // Newest first
  assert.equal(listed[0]?.snapshotId, createdIds[22]);
  assert.equal(listed[19]?.snapshotId, createdIds[3]);

  const diskDirs = await fs.readdir(path.join(wikiDir, '.wiki', 'snapshots'));
  assert.equal(diskDirs.length, 20);
});

test('snapshot captures and undoes root/subdir markdown pages in external Obsidian vaults without wiki/ dir', async () => {
  const vaultDir = path.join(scratch, 'obsidian-vault');
  await fs.mkdir(path.join(vaultDir, 'Notes'), { recursive: true });
  await fs.mkdir(path.join(vaultDir, '.obsidian'), { recursive: true });
  await fs.mkdir(path.join(vaultDir, '.hidden'), { recursive: true });

  const rootNotePath = path.join(vaultDir, 'RootNote.md');
  const alphaPath = path.join(vaultDir, 'Notes', 'alpha.md');
  const originalRoot = Buffer.from('# Root Note\nOriginal line\n', 'utf8');
  const originalAlpha = Buffer.from('# Alpha\nKeep me\n', 'utf8');
  await fs.writeFile(rootNotePath, originalRoot);
  await fs.writeFile(alphaPath, originalAlpha);
  await fs.writeFile(path.join(vaultDir, '.obsidian', 'workspace.md'), '# Ignored\n');
  await fs.writeFile(path.join(vaultDir, '.hidden', 'secret.md'), '# Hidden\n');

  const handle = await beginWikiSnapshot(vaultDir);

  await fs.writeFile(rootNotePath, '# Root Note\nEdited line\n');
  await fs.unlink(alphaPath);
  await fs.writeFile(path.join(vaultDir, 'Notes', 'added.md'), '# Added Note\n');
  await fs.writeFile(path.join(vaultDir, '.obsidian', 'workspace.md'), '# Changed Ignored\n');
  await fs.writeFile(path.join(vaultDir, '.hidden', 'secret.md'), '# Changed Hidden\n');

  const result = await finishWikiSnapshot(vaultDir, handle, {
    kind: 'save',
    summary: 'Edited Obsidian vault notes',
  });

  const changedPaths = result.changes.map((c) => `${c.status}:${c.relPath}`).sort();
  assert.deepEqual(changedPaths, [
    'added:Notes/added.md',
    'deleted:Notes/alpha.md',
    'modified:RootNote.md',
  ]);

  await undoWikiSnapshot(vaultDir, result.snapshotId);
  assert.deepEqual(await fs.readFile(rootNotePath), originalRoot);
  assert.deepEqual(await fs.readFile(alphaPath), originalAlpha);
  await assert.rejects(() => fs.stat(path.join(vaultDir, 'Notes', 'added.md')));
});

test('snapshot tracks added raw/, .wiki/extracted/, and manifest.json without copying binary raw into snapshot baseline, and undoes all cleanly', async () => {
  const preExistingRaw = path.join(wikiDir, 'raw', 'preexisting.pdf');
  const preExistingBytes = Buffer.from('%PDF-1.7 pre-existing large payload');
  await fs.writeFile(preExistingRaw, preExistingBytes);
  await registerRawSource(wikiDir, 'raw/preexisting.pdf', { origin: 'manual' });

  const handle = await beginWikiSnapshot(wikiDir);

  // Simulate UI ingest staging + wiki edit
  const addedRaw = path.join(wikiDir, 'raw', 'added.pdf');
  const extractedPath = path.join(wikiDir, '.wiki', 'extracted', 'added-1234.md');
  const wikiPagePath = path.join(wikiDir, 'wiki', 'Added.md');
  await fs.writeFile(addedRaw, Buffer.from('%PDF-1.7 newly ingested'));
  await fs.mkdir(path.dirname(extractedPath), { recursive: true });
  await fs.writeFile(extractedPath, '[SOURCE: added.pdf | part 1 of 1]\n\nextracted text\n');
  await registerRawSource(wikiDir, 'raw/added.pdf', {
    origin: '/tmp/added.pdf',
    extractedPaths: ['.wiki/extracted/added-1234.md'],
  });
  await fs.writeFile(wikiPagePath, '# Added\n\nSummary.\n');

  const result = await finishWikiSnapshot(wikiDir, handle, {
    kind: 'ingest',
    summary: 'Ingest added.pdf',
    sources: ['raw/added.pdf'],
  });

  // Neither unmodified preexisting.pdf nor newly added.pdf should be copied into snapshot baseline/
  const snapBaselineDir = path.join(wikiDir, '.wiki', 'snapshots', result.snapshotId, 'baseline');
  await assert.rejects(() => fs.stat(path.join(snapBaselineDir, 'raw', 'preexisting.pdf')));
  await assert.rejects(() => fs.stat(path.join(snapBaselineDir, 'raw', 'added.pdf')));

  const listed = await listWikiSnapshots(wikiDir);
  assert.deepEqual(listed[0]?.addedRawPaths, ['raw/added.pdf']);
  assert.deepEqual(listed[0]?.addedExtractedPaths, ['.wiki/extracted/added-1234.md']);
  assert.equal(listed[0]?.hasBaselineManifest, true);

  // Undo removes added raw/, .wiki/extracted/, wiki page, and restores manifest while preserving preexisting.pdf
  const undo = await undoWikiSnapshot(wikiDir, result.snapshotId);
  assert.ok(undo.deletedFiles.includes('raw/added.pdf'));
  assert.ok(undo.deletedFiles.includes('.wiki/extracted/added-1234.md'));
  assert.ok(undo.deletedFiles.includes('wiki/Added.md'));
  await assert.rejects(() => fs.stat(addedRaw));
  await assert.rejects(() => fs.stat(extractedPath));
  await assert.rejects(() => fs.stat(wikiPagePath));
  assert.deepEqual(await fs.readFile(preExistingRaw), preExistingBytes);

  const manifestAfterUndo = await readWikiManifest(wikiDir);
  assert.deepEqual(
    manifestAfterUndo.sources.map((s) => s.relPath),
    ['raw/preexisting.pdf'],
  );
});

test('snapshot deletes .wiki/manifest.json on undo when manifest did not exist in baseline', async () => {
  const bareVault = path.join(scratch, 'bare-vault');
  await fs.mkdir(path.join(bareVault, 'raw'), { recursive: true });
  const manifestPath = path.join(bareVault, '.wiki', 'manifest.json');

  const handle = await beginWikiSnapshot(bareVault);
  await fs.writeFile(path.join(bareVault, 'raw', 'first.md'), '# First\n');
  await registerRawSource(bareVault, 'raw/first.md', { origin: 'manual' });
  const result = await finishWikiSnapshot(bareVault, handle, {
    kind: 'ingest',
    summary: 'First ingest into bare vault',
  });

  await undoWikiSnapshot(bareVault, result.snapshotId);
  await assert.rejects(() => fs.stat(path.join(bareVault, 'raw', 'first.md')));
  await assert.rejects(() => fs.stat(manifestPath));
});

test('snapshot reuses cached content for aged unchanged files while still detecting rapid same-size edits', async () => {
  const agedPage = path.join(wikiDir, 'wiki', 'aged.md');
  const freshPage = path.join(wikiDir, 'wiki', 'fresh.md');
  await fs.writeFile(agedPage, '# Aged\nstable content\n', 'utf8');
  await fs.writeFile(freshPage, 'aaa', 'utf8');

  // Backdate aged.md well past the racy-clean margin so its stat entry is cacheable
  const past = new Date(Date.now() - 60_000);
  await fs.utimes(agedPage, past, past);

  // Prime cache
  const firstHandle = await beginWikiSnapshot(wikiDir);
  assert.equal(
    await finishWikiSnapshotIfChanged(wikiDir, firstHandle, {
      kind: 'ingest',
      summary: 'No-op run 1',
    }),
    null,
  );

  // Second run: aged.md should NOT be re-read from disk, while fresh.md (same-size rapid edit) MUST be detected
  let agedReads = 0;
  const origReadFile = fs.readFile.bind(fs);
  const readSpy = mock.method(fs, 'readFile', (async (
    filePath: Parameters<typeof fs.readFile>[0],
    ...rest: unknown[]
  ) => {
    if (typeof filePath === 'string' && path.resolve(filePath) === path.resolve(agedPage)) {
      agedReads += 1;
    }
    return (origReadFile as (...args: unknown[]) => Promise<unknown>)(filePath, ...rest);
  }) as typeof fs.readFile);

  try {
    const secondHandle = await beginWikiSnapshot(wikiDir);
    await fs.writeFile(freshPage, 'bbb', 'utf8');
    const result = await finishWikiSnapshotIfChanged(wikiDir, secondHandle, {
      kind: 'ingest',
      summary: 'Same-size rapid edit',
    });

    assert.equal(agedReads, 0, 'aged unchanged file should hit stat-validated snapshot cache');
    assert.ok(result, 'rapid same-size edit within racy-clean margin must be detected');
    assert.deepEqual(
      result.changes.map((c) => `${c.status}:${c.relPath}`),
      ['modified:wiki/fresh.md'],
    );
  } finally {
    readSpy.mock.restore();
  }
});
