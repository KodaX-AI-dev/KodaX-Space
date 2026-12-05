import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import {
  SNAPSHOT_RETENTION_LIMIT,
  beginWikiSnapshot,
  finishWikiSnapshot,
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
