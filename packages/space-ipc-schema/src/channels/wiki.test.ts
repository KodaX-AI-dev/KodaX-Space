import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PUSH_CHANNEL_NAMES,
  pushChannels,
  wikiChangesRecordedChannel,
  wikiSnapshotMetaSchema,
} from '../index.js';

test('wiki.changes.recorded push channel is registered in pushChannels and PUSH_CHANNEL_NAMES', () => {
  assert.equal(PUSH_CHANNEL_NAMES.has('wiki.changes.recorded'), true);
  assert.equal(pushChannels['wiki.changes.recorded'], wikiChangesRecordedChannel);

  const valid = wikiChangesRecordedChannel.payload.safeParse({
    sessionId: 'sess-123',
    runId: 'run-456',
    changes: [
      {
        wikiId: 'research-notes',
        wikiName: 'Research Notes',
        changeId: '20261206T000000000Z-00001-abcdef',
        operation: 'save',
        summary: 'Save assistant reply to Research Notes',
        filesChanged: 2,
        addedLines: 14,
        removedLines: 3,
        tokenUsage: { inputTokens: 320, outputTokens: 80, totalTokens: 400 },
        createdAt: '2026-12-06T00:00:00.000Z',
      },
    ],
  });
  assert.equal(valid.success, true);

  const emptyChanges = wikiChangesRecordedChannel.payload.safeParse({
    sessionId: 'sess-123',
    runId: 'run-456',
    changes: [],
  });
  assert.equal(emptyChanges.success, false);
});

test('wikiSnapshotMetaSchema accepts both legacy and extended ingest rollback metadata', () => {
  const legacy = wikiSnapshotMetaSchema.safeParse({
    version: 1,
    snapshotId: '20261206T000000000Z-00001-abcdef',
    kind: 'ingest',
    summary: 'Legacy snapshot',
    createdAt: '2026-12-06T00:00:00.000Z',
    changes: [{ relPath: 'wiki/a.md', status: 'added', addedLines: 5, removedLines: 0 }],
    rawModified: false,
    schemaModified: false,
    autoRegisteredRaw: [],
    hasBaselineManifest: false,
  });
  assert.equal(legacy.success, true);

  const extended = wikiSnapshotMetaSchema.safeParse({
    version: 1,
    snapshotId: '20261206T000000000Z-00002-123456',
    kind: 'ingest',
    summary: 'Extended snapshot',
    createdAt: '2026-12-06T00:00:00.000Z',
    changes: [
      { relPath: 'raw/report.pdf', status: 'added', addedLines: 0, removedLines: 0 },
      { relPath: 'wiki/Report.md', status: 'added', addedLines: 10, removedLines: 0 },
    ],
    rawModified: false,
    schemaModified: false,
    autoRegisteredRaw: [],
    hasBaselineManifest: true,
    manifestExistedInBaseline: true,
    addedRawPaths: ['raw/report.pdf'],
    addedExtractedPaths: ['.wiki/extracted/report-12345678.md'],
  });
  assert.equal(extended.success, true);
});
