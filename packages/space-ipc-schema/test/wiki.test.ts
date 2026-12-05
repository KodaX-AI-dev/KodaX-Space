import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  INVOKE_CHANNEL_NAMES,
  invokeChannels,
  wikiCreateChannel,
  wikiListChannel,
  wikiMountsListChannel,
  wikiMountsSetChannel,
  wikiOpenFolderChannel,
  wikiPolicyUpdateChannel,
  wikiProjectMountSchema,
  wikiRegisterExternalChannel,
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
    'wiki.list',
    'wiki.mounts.list',
    'wiki.mounts.set',
    'wiki.openFolder',
    'wiki.policy.update',
    'wiki.registerExternal',
    'wiki.unregister',
  ]);
  assert.equal(invokeChannels['wiki.list'], wikiListChannel);
  assert.equal(invokeChannels['wiki.create'], wikiCreateChannel);
  assert.equal(invokeChannels['wiki.registerExternal'], wikiRegisterExternalChannel);
  assert.equal(invokeChannels['wiki.unregister'], wikiUnregisterChannel);
  assert.equal(invokeChannels['wiki.policy.update'], wikiPolicyUpdateChannel);
  assert.equal(invokeChannels['wiki.openFolder'], wikiOpenFolderChannel);
  assert.equal(invokeChannels['wiki.mounts.list'], wikiMountsListChannel);
  assert.equal(invokeChannels['wiki.mounts.set'], wikiMountsSetChannel);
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
