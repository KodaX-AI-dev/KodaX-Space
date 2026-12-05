import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  INVOKE_CHANNEL_NAMES,
  PUSH_CHANNEL_NAMES,
  invokeChannels,
  pushChannels,
  wikiCreateChannel,
  wikiIngestCancelChannel,
  wikiIngestEstimateChannel,
  wikiIngestRunChannel,
  wikiLintDeterministicChannel,
  wikiLintFixChannel,
  wikiLintSemanticChannel,
  wikiListChannel,
  wikiLogReadChannel,
  wikiMaintenanceProgressChannel,
  wikiMountsListChannel,
  wikiMountsSetChannel,
  wikiOpenFolderChannel,
  wikiPageReadChannel,
  wikiPagesListChannel,
  wikiPickFilesChannel,
  wikiPolicyUpdateChannel,
  wikiProjectMountSchema,
  wikiRegisterExternalChannel,
  wikiResolveLinkChannel,
  wikiSaveFromMessageChannel,
  wikiSnapshotUndoChannel,
  wikiSnapshotsListChannel,
  wikiSourceCheckUpdatesChannel,
  wikiSummarySchema,
  wikiUnregisterChannel,
} from '../src/index.js';

const sampleWiki = {
  id: 'product-notes',
  rootDir: '/Users/demo/.kodax/wikis/product-notes',
  scope: 'user' as const,
  name: 'Product Notes',
  description: 'Decisions and research summaries',
  template: 'general' as const,
  exists: true,
  policyMissing: false,
  reservedNameWarnings: [],
  registeredAt: '2026-12-06T00:00:00.000Z',
  createdAt: '2026-12-06T00:00:00.000Z',
  updatedAt: '2026-12-06T00:00:00.000Z',
};

test('wiki management channels are registered in invokeChannels and INVOKE_CHANNEL_NAMES', () => {
  const names = [...INVOKE_CHANNEL_NAMES].filter((name) => name.startsWith('wiki.')).sort();
  assert.deepEqual(names, [
    'wiki.create',
    'wiki.ingest.cancel',
    'wiki.ingest.estimate',
    'wiki.ingest.run',
    'wiki.lint.deterministic',
    'wiki.lint.fix',
    'wiki.lint.semantic',
    'wiki.list',
    'wiki.log.read',
    'wiki.mounts.list',
    'wiki.mounts.set',
    'wiki.openFolder',
    'wiki.page.read',
    'wiki.pages.list',
    'wiki.pickFiles',
    'wiki.policy.update',
    'wiki.registerExternal',
    'wiki.resolveLink',
    'wiki.saveFromMessage',
    'wiki.snapshot.undo',
    'wiki.snapshots.list',
    'wiki.source.checkUpdates',
    'wiki.unregister',
  ]);
  const pushNames = [...PUSH_CHANNEL_NAMES].filter((name) => name.startsWith('wiki.')).sort();
  assert.deepEqual(pushNames, ['wiki.changes.recorded', 'wiki.maintenance.progress']);
  assert.equal(pushChannels['wiki.maintenance.progress'], wikiMaintenanceProgressChannel);
  assert.equal(invokeChannels['wiki.list'], wikiListChannel);
  assert.equal(invokeChannels['wiki.create'], wikiCreateChannel);
  assert.equal(invokeChannels['wiki.registerExternal'], wikiRegisterExternalChannel);
  assert.equal(invokeChannels['wiki.unregister'], wikiUnregisterChannel);
  assert.equal(invokeChannels['wiki.policy.update'], wikiPolicyUpdateChannel);
  assert.equal(invokeChannels['wiki.openFolder'], wikiOpenFolderChannel);
  assert.equal(invokeChannels['wiki.mounts.list'], wikiMountsListChannel);
  assert.equal(invokeChannels['wiki.mounts.set'], wikiMountsSetChannel);
  assert.equal(invokeChannels['wiki.pages.list'], wikiPagesListChannel);
  assert.equal(invokeChannels['wiki.page.read'], wikiPageReadChannel);
  assert.equal(invokeChannels['wiki.resolveLink'], wikiResolveLinkChannel);
  assert.equal(invokeChannels['wiki.log.read'], wikiLogReadChannel);
  assert.equal(invokeChannels['wiki.snapshots.list'], wikiSnapshotsListChannel);
  assert.equal(invokeChannels['wiki.snapshot.undo'], wikiSnapshotUndoChannel);
  assert.equal(invokeChannels['wiki.saveFromMessage'], wikiSaveFromMessageChannel);
  assert.equal(invokeChannels['wiki.pickFiles'], wikiPickFilesChannel);
  assert.equal(invokeChannels['wiki.ingest.estimate'], wikiIngestEstimateChannel);
  assert.equal(invokeChannels['wiki.ingest.run'], wikiIngestRunChannel);
  assert.equal(invokeChannels['wiki.ingest.cancel'], wikiIngestCancelChannel);
  assert.equal(invokeChannels['wiki.source.checkUpdates'], wikiSourceCheckUpdatesChannel);
  assert.equal(invokeChannels['wiki.lint.deterministic'], wikiLintDeterministicChannel);
  assert.equal(invokeChannels['wiki.lint.semantic'], wikiLintSemanticChannel);
  assert.equal(invokeChannels['wiki.lint.fix'], wikiLintFixChannel);
});

test('wiki.list accepts undefined input and parses wiki summaries', () => {
  assert.equal(wikiListChannel.input.safeParse(undefined).success, true);
  assert.equal(wikiListChannel.input.safeParse({}).success, false);
  const parsed = wikiListChannel.output.parse({ wikis: [sampleWiki] });
  assert.equal(parsed.wikis[0]?.id, 'product-notes');
  assert.equal(wikiSummarySchema.safeParse({ ...sampleWiki, template: 'unknown' }).success, false);
});

test('wiki.create requires projectRoot when scope is project and validates 4 templates', () => {
  for (const template of ['general', 'project', 'research', 'dossier'] as const) {
    assert.equal(
      wikiCreateChannel.input.safeParse({
        name: 'My Wiki',
        description: 'One line',
        template,
        scope: 'user',
      }).success,
      true,
    );
  }
  assert.equal(
    wikiCreateChannel.input.safeParse({
      name: 'Repo Wiki',
      description: 'Project docs',
      template: 'project',
      scope: 'project',
    }).success,
    false,
    'project scope must require projectRoot',
  );
  assert.equal(
    wikiCreateChannel.input.safeParse({
      name: 'Repo Wiki',
      description: 'Project docs',
      template: 'project',
      scope: 'project',
      projectRoot: '/workspace/repo',
    }).success,
    true,
  );
  assert.equal(
    wikiCreateChannel.input.safeParse({
      name: '   ',
      template: 'general',
      scope: 'user',
    }).success,
    false,
    'blank name must be rejected',
  );
});

test('wiki.registerExternal rejects control chars in rootDir and accepts optional metadata', () => {
  assert.equal(
    wikiRegisterExternalChannel.input.safeParse({ rootDir: '/vault/obsidian' }).success,
    true,
  );
  assert.equal(
    wikiRegisterExternalChannel.input.safeParse({
      rootDir: '/vault/obsidian',
      name: 'Obsidian Vault',
      description: 'Personal notes',
    }).success,
    true,
  );
  assert.equal(
    wikiRegisterExternalChannel.input.safeParse({ rootDir: '/vault/\x00bad' }).success,
    false,
  );
});

test('wiki.unregister and wiki.openFolder reject unsafe wikiIds', () => {
  for (const badId of ['', '../escape', 'a/b', 'a\\b', '.hidden']) {
    assert.equal(wikiUnregisterChannel.input.safeParse({ wikiId: badId }).success, false, badId);
    assert.equal(wikiOpenFolderChannel.input.safeParse({ wikiId: badId }).success, false, badId);
  }
  assert.equal(wikiUnregisterChannel.input.safeParse({ wikiId: 'my-wiki_1' }).success, true);
  assert.equal(wikiOpenFolderChannel.input.safeParse({ wikiId: 'my-wiki_1' }).success, true);
});

test('wiki.policy.update supports nullable allowedProviders for clearing restriction', () => {
  assert.equal(
    wikiPolicyUpdateChannel.input.safeParse({
      wikiId: 'product-notes',
      name: 'Renamed',
      description: 'Updated description',
      allowedProviders: ['anthropic', 'openai'],
    }).success,
    true,
  );
  assert.equal(
    wikiPolicyUpdateChannel.input.safeParse({
      wikiId: 'product-notes',
      allowedProviders: null,
    }).success,
    true,
  );
  assert.equal(
    wikiPolicyUpdateChannel.input.safeParse({
      wikiId: 'product-notes',
      allowedProviders: [],
    }).success,
    true,
  );
});

test('wiki.mounts.list and wiki.mounts.set validate projectRoot and readOnly mounts', () => {
  assert.equal(
    wikiMountsListChannel.input.safeParse({ projectRoot: '/workspace/repo' }).success,
    true,
  );
  assert.equal(
    wikiMountsSetChannel.input.safeParse({
      projectRoot: '/workspace/repo',
      mounts: [
        { wikiId: 'product-notes', readOnly: false },
        { wikiId: 'dossier-1', readOnly: true },
      ],
    }).success,
    true,
  );
  assert.equal(
    wikiProjectMountSchema.safeParse({ wikiId: 'product-notes', readOnly: 'yes' }).success,
    false,
  );
});

test('wiki.pages.list, wiki.page.read, wiki.resolveLink, and wiki.log.read validate inputs and outputs', () => {
  assert.equal(wikiPagesListChannel.input.safeParse({ wikiId: 'product-notes' }).success, true);
  assert.equal(wikiPagesListChannel.input.safeParse({ wikiId: '../bad' }).success, false);

  assert.equal(
    wikiPageReadChannel.input.safeParse({
      wikiId: 'product-notes',
      relPath: 'wiki/架构设计.md',
    }).success,
    true,
  );
  for (const badRelPath of [
    '',
    '../secret.md',
    'wiki/../../secret.md',
    '/etc/passwd',
    'C:\\Windows\\win.ini',
    '.wiki/policy.json',
    'wiki/bad\x00.md',
  ]) {
    assert.equal(
      wikiPageReadChannel.input.safeParse({
        wikiId: 'product-notes',
        relPath: badRelPath,
      }).success,
      false,
      `expected rejection for relPath "${badRelPath}"`,
    );
  }

  assert.equal(
    wikiResolveLinkChannel.input.safeParse({
      target: 'Architecture#Caching|Cache',
      wikiId: 'product-notes',
      projectRoot: '/workspace/repo',
    }).success,
    true,
  );
  assert.equal(wikiResolveLinkChannel.input.safeParse({ target: '   ' }).success, false);
  assert.equal(
    wikiResolveLinkChannel.output.safeParse({
      resolved: true,
      wikiId: 'product-notes',
      relPath: 'wiki/Architecture.md',
      heading: 'Caching',
    }).success,
    true,
  );
  assert.equal(
    wikiResolveLinkChannel.output.safeParse({
      resolved: false,
      target: 'Missing Page',
    }).success,
    true,
  );

  assert.equal(
    wikiLogReadChannel.input.safeParse({ wikiId: 'product-notes', limit: 25 }).success,
    true,
  );
  assert.equal(
    wikiLogReadChannel.input.safeParse({ wikiId: 'product-notes', limit: 0 }).success,
    false,
  );
});

test('wiki.mounts.list activeProvider evaluation, snapshots, undo, and saveFromMessage validate schemas', () => {
  assert.equal(
    wikiMountsListChannel.input.safeParse({
      projectRoot: '/workspace/repo',
      activeProvider: 'anthropic',
    }).success,
    true,
  );
  assert.equal(
    wikiMountsListChannel.output.safeParse({
      mounts: [{ wikiId: 'product-notes', readOnly: false }],
      evaluations: [
        {
          wikiId: 'product-notes',
          requestedReadOnly: false,
          effectiveReadOnly: true,
          active: false,
          status: 'provider_disallowed',
          reason: 'Provider openai is not permitted',
        },
      ],
    }).success,
    true,
  );

  assert.equal(wikiSnapshotsListChannel.input.safeParse({ wikiId: 'product-notes' }).success, true);
  assert.equal(wikiSnapshotsListChannel.input.safeParse({ wikiId: '../bad' }).success, false);

  assert.equal(
    wikiSnapshotUndoChannel.input.safeParse({
      wikiId: 'product-notes',
      snapshotId: '20261206T000000000Z-00001-a1b2c3',
    }).success,
    true,
  );
  assert.equal(
    wikiSnapshotUndoChannel.input.safeParse({
      wikiId: 'product-notes',
      snapshotId: '../escape',
    }).success,
    false,
  );

  assert.equal(
    wikiSaveFromMessageChannel.input.safeParse({
      sessionId: 'sess_123-abc',
      wikiId: 'product-notes',
      messageContent: 'Key findings from the benchmark.',
      messageId: 'msg-1',
    }).success,
    true,
  );
  assert.equal(
    wikiSaveFromMessageChannel.input.safeParse({
      sessionId: 'sess_123',
      wikiId: 'product-notes',
      messageContent: '   ',
    }).success,
    false,
  );
  assert.equal(
    wikiSaveFromMessageChannel.input.safeParse({
      sessionId: '../bad',
      wikiId: 'product-notes',
      messageContent: 'Valid text',
    }).success,
    false,
  );
});

test('wiki ingest, cancel, source updates, pickFiles, and maintenance progress push schemas validate properly', () => {
  assert.equal(wikiPickFilesChannel.input.safeParse(undefined).success, true);
  assert.equal(wikiPickFilesChannel.output.safeParse({ filePaths: ['/tmp/a.pdf'] }).success, true);

  assert.equal(
    wikiIngestEstimateChannel.input.safeParse({
      wikiId: 'product-notes',
      filePaths: ['/tmp/a.pdf', '/tmp/b.md'],
      runOrganizeAfterBatch: true,
    }).success,
    true,
  );
  assert.equal(
    wikiIngestEstimateChannel.input.safeParse({
      wikiId: 'product-notes',
      filePaths: [],
    }).success,
    false,
  );

  assert.equal(
    wikiIngestRunChannel.input.safeParse({
      wikiId: 'product-notes',
      filePaths: ['/tmp/a.pdf'],
      provider: 'anthropic',
      model: 'claude-sonnet-4-5',
      runOrganizeAfterBatch: false,
      reingestAsNewVersion: true,
    }).success,
    true,
  );

  assert.equal(wikiIngestCancelChannel.input.safeParse({ jobId: 'job-1' }).success, true);
  assert.equal(wikiIngestCancelChannel.input.safeParse({ wikiId: 'product-notes' }).success, true);
  assert.equal(wikiIngestCancelChannel.input.safeParse({}).success, false);

  assert.equal(
    wikiSourceCheckUpdatesChannel.input.safeParse({ wikiId: 'product-notes' }).success,
    true,
  );
  assert.equal(
    wikiSourceCheckUpdatesChannel.output.safeParse({
      wikiId: 'product-notes',
      updates: [
        {
          relPath: 'raw/spec.pdf',
          fileName: 'spec.pdf',
          origin: '/tmp/spec.pdf',
          currentOriginSha256: 'abc123',
          bytes: 4096,
          mtimeMs: 1700000000000,
        },
      ],
    }).success,
    true,
  );

  assert.equal(
    wikiMaintenanceProgressChannel.payload.safeParse({
      jobId: 'job-1',
      wikiId: 'product-notes',
      wikiName: 'Product Notes',
      kind: 'ingest',
      phase: 'ingesting',
      currentIndex: 1,
      totalFiles: 3,
      currentFileName: 'report.pdf',
      currentRawRelPath: 'raw/report.pdf',
      completedFiles: 1,
      failedFiles: 0,
      pagesChanged: 2,
      totalAddedLines: 30,
      totalRemovedLines: 4,
      snapshotIds: ['snap-1'],
      usage: { inputTokens: 100, outputTokens: 50, totalTokens: 150 },
    }).success,
    true,
  );
});

test('wiki two-layer lint channels and summary nudge fields validate properly', () => {
  assert.equal(
    wikiSummarySchema.safeParse({
      ...sampleWiki,
      ingestsSinceLastLint: 5,
      lintNudgeRecommended: true,
    }).success,
    true,
  );

  assert.equal(
    wikiLintDeterministicChannel.input.safeParse({ wikiId: 'product-notes' }).success,
    true,
  );
  assert.equal(
    wikiLintDeterministicChannel.input.safeParse({ wikiId: '../bad' }).success,
    false,
  );
  assert.equal(
    wikiLintDeterministicChannel.output.safeParse({
      wikiId: 'product-notes',
      pageCount: 4,
      indexEstimatedTokens: 320,
      issues: [
        {
          code: 'broken_link',
          severity: 'error',
          relPath: 'wiki/Arch.md',
          target: 'Missing',
          message: 'Broken wikilink "[[Missing]]" in wiki/Arch.md.',
        },
        {
          code: 'frontier_redlink',
          severity: 'info',
          relPath: 'wiki/open_questions.md',
          target: 'Future Topic',
          message: 'Unresolved frontier topic.',
        },
      ],
      ingestsSinceLastLint: 5,
      nudgeThreshold: 5,
      nudgeRecommended: true,
    }).success,
    true,
  );

  assert.equal(
    wikiLintSemanticChannel.input.safeParse({
      wikiId: 'product-notes',
      provider: 'anthropic',
      model: 'claude-sonnet-4-5',
    }).success,
    true,
  );
  assert.equal(
    wikiLintSemanticChannel.output.safeParse({
      wikiId: 'product-notes',
      wikiName: 'Product Notes',
      status: 'completed',
      findings: [
        {
          id: 'sem-1',
          kind: 'contradiction',
          title: 'Timeout mismatch',
          summary: 'A says 30s, B says 60s.',
          pages: ['wiki/A.md', 'wiki/B.md'],
          suggestedFix: 'Reconcile timeout against raw/spec.md.',
        },
      ],
      usage: { inputTokens: 200, outputTokens: 80, totalTokens: 280 },
    }).success,
    true,
  );

  assert.equal(
    wikiLintFixChannel.input.safeParse({
      wikiId: 'product-notes',
      items: [],
    }).success,
    false,
    'empty fix item list must be rejected',
  );
  assert.equal(
    wikiLintFixChannel.input.safeParse({
      wikiId: 'product-notes',
      provider: 'anthropic',
      items: [
        {
          id: 'det-1',
          layer: 'deterministic',
          code: 'path_link',
          title: 'Normalize link',
          description: 'Use bare wikilink',
          pages: ['wiki/Arch.md'],
          target: 'wiki/Sub.md',
        },
      ],
    }).success,
    true,
  );
  assert.equal(
    wikiLintFixChannel.output.safeParse({
      wikiId: 'product-notes',
      wikiName: 'Product Notes',
      status: 'completed',
      fixedItemCount: 1,
      snapshotId: '20261206T000000000Z-00001-abc123',
      changes: [{ relPath: 'wiki/Arch.md', status: 'modified', addedLines: 1, removedLines: 1 }],
      totalAddedLines: 1,
      totalRemovedLines: 1,
      rawModified: false,
      schemaModified: false,
      usage: { inputTokens: 100, outputTokens: 40, totalTokens: 140 },
    }).success,
    true,
  );
});
