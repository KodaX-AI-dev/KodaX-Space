import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  WikiRegistryStore,
  type WikiMountsChangedEvent,
} from './registry-store.js';

async function withTempEnv(
  run: (ctx: {
    readonly root: string;
    readonly kodaxHome: string;
    readonly registryFile: string;
    readonly wikisBaseDir: string;
    readonly projectA: string;
    readonly projectB: string;
  }) => Promise<void>,
): Promise<void> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-wiki-registry-'));
  const kodaxHome = path.join(root, '.kodax');
  const registryFile = path.join(kodaxHome, 'space', 'wikis.json');
  const wikisBaseDir = path.join(kodaxHome, 'wikis');
  const projectA = path.join(root, 'projects', 'alpha');
  const projectB = path.join(root, 'projects', 'beta');
  await fs.mkdir(projectA, { recursive: true });
  await fs.mkdir(projectB, { recursive: true });
  try {
    await run({ root, kodaxHome, registryFile, wikisBaseDir, projectA, projectB });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

test('creates user wiki under <KODAX_HOME>/wikis/<safe-id> and persists across reloads', async () => {
  await withTempEnv(async ({ kodaxHome, registryFile, wikisBaseDir }) => {
    const store = new WikiRegistryStore({
      filePath: registryFile,
      kodaxHome,
      wikisBaseDir,
    });

    const first = await store.createWiki({
      name: 'Research Notes',
      description: 'Paper summaries and experiments',
      template: 'research',
      scope: 'user',
    });

    assert.equal(first.wiki.id, 'research-notes');
    assert.equal(first.wiki.rootDir, path.join(wikisBaseDir, 'research-notes'));
    assert.equal(first.wiki.scope, 'user');
    assert.equal(first.wiki.template, 'research');
    assert.equal(first.wiki.exists, true);
    assert.equal(first.wiki.policyMissing, false);

    // Duplicate name gets a clean unique safe-id and folder.
    const second = await store.createWiki({
      name: 'Research Notes',
      description: 'Second workspace',
      template: 'dossier',
      scope: 'user',
    });
    assert.equal(second.wiki.id, 'research-notes-2');
    assert.equal(second.wiki.rootDir, path.join(wikisBaseDir, 'research-notes-2'));

    // Non-ASCII name produces a valid safe ID without failing.
    const third = await store.createWiki({
      name: '尽调专题资料室',
      description: '公司尽调',
      template: 'dossier',
      scope: 'user',
    });
    assert.match(third.wiki.id, /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/);
    assert.equal(third.wiki.name, '尽调专题资料室');

    // Fresh store instance reloads persisted registry from wikis.json.
    const reloaded = new WikiRegistryStore({
      filePath: registryFile,
      kodaxHome,
      wikisBaseDir,
    });
    const wikis = await reloaded.listWikis();
    assert.equal(wikis.length, 3);
    assert.deepEqual(
      wikis.map((w) => w.id),
      [first.wiki.id, second.wiki.id, third.wiki.id],
    );
  });
});

test('creates project wiki under <projectRoot>/.agent/wiki and auto-mounts it', async () => {
  await withTempEnv(async ({ kodaxHome, registryFile, wikisBaseDir, projectA }) => {
    const events: WikiMountsChangedEvent[] = [];
    const store = new WikiRegistryStore({
      filePath: registryFile,
      kodaxHome,
      wikisBaseDir,
      onMountsChanged: (event) => {
        events.push(event);
      },
    });

    const created = await store.createWiki({
      name: 'Alpha Repo Wiki',
      description: 'Architecture decisions for alpha',
      template: 'project',
      scope: 'project',
      projectRoot: projectA,
    });

    assert.equal(created.wiki.scope, 'project');
    assert.equal(created.wiki.rootDir, path.join(projectA, '.agent', 'wiki'));
    assert.ok(created.wiki.projectRoot);

    const mounts = await store.listProjectMounts(projectA);
    assert.deepEqual(mounts, [{ wikiId: created.wiki.id, readOnly: false }]);
    assert.equal(events.length, 1);
    assert.deepEqual(events[0]?.mounts, [{ wikiId: created.wiki.id, readOnly: false }]);
  });
});

test('onboards an existing Obsidian vault losslessly without overwriting existing files', async () => {
  await withTempEnv(async ({ root, kodaxHome, registryFile, wikisBaseDir }) => {
    const vaultDir = path.join(root, 'MyObsidianVault');
    await fs.mkdir(path.join(vaultDir, '.obsidian'), { recursive: true });
    await fs.writeFile(path.join(vaultDir, 'index.md'), '# Existing Vault Index\nKeep me!\n');
    await fs.writeFile(path.join(vaultDir, 'Welcome.md'), '# Welcome\nOriginal note.\n');

    const store = new WikiRegistryStore({
      filePath: registryFile,
      kodaxHome,
      wikisBaseDir,
    });

    const first = await store.registerExternalWiki({
      rootDir: vaultDir,
      name: 'My Obsidian Vault',
      description: 'Personal second brain',
    });

    assert.equal(first.alreadyRegistered, false);
    assert.equal(first.wiki.scope, 'external');
    assert.equal(first.wiki.name, 'My Obsidian Vault');
    assert.ok(first.existingFiles.includes('index.md'));
    assert.equal(
      await fs.readFile(path.join(vaultDir, 'index.md'), 'utf8'),
      '# Existing Vault Index\nKeep me!\n',
    );
    assert.equal(
      await fs.readFile(path.join(vaultDir, 'Welcome.md'), 'utf8'),
      '# Welcome\nOriginal note.\n',
    );

    // Re-registering the same directory is idempotent.
    const second = await store.registerExternalWiki({ rootDir: vaultDir });
    assert.equal(second.alreadyRegistered, true);
    assert.equal(second.wiki.id, first.wiki.id);
    assert.equal((await store.listWikis()).length, 1);
  });
});

test('unregisterWiki removes registry entry and mounts but NEVER deletes files on disk', async () => {
  await withTempEnv(async ({ kodaxHome, registryFile, wikisBaseDir, projectA, projectB }) => {
    const mountEvents: WikiMountsChangedEvent[] = [];
    const store = new WikiRegistryStore({
      filePath: registryFile,
      kodaxHome,
      wikisBaseDir,
      onMountsChanged: (event) => {
        mountEvents.push(event);
      },
    });

    const created = await store.createWiki({
      name: 'Shared Knowledge',
      description: 'Cross-project reference',
      template: 'general',
      scope: 'user',
    });
    const notePath = path.join(created.wiki.rootDir, 'wiki', 'important.md');
    await fs.writeFile(notePath, '# Do Not Delete\n');

    await store.setProjectMounts(projectA, [{ wikiId: created.wiki.id, readOnly: false }]);
    await store.setProjectMounts(projectB, [{ wikiId: created.wiki.id, readOnly: true }]);
    mountEvents.length = 0;

    const result = await store.unregisterWiki(created.wiki.id);
    assert.equal(result.removed, true);
    assert.equal((await store.listWikis()).length, 0);
    assert.deepEqual(await store.listProjectMounts(projectA), []);
    assert.deepEqual(await store.listProjectMounts(projectB), []);
    assert.equal(mountEvents.length, 2);

    // All local files remain completely intact on disk.
    assert.equal(await fs.readFile(notePath, 'utf8'), '# Do Not Delete\n');
    assert.equal((await store.unregisterWiki(created.wiki.id)).removed, false);
  });
});

test('updates wiki policy (name, description, allowedProviders) and clears restrictions', async () => {
  await withTempEnv(async ({ kodaxHome, registryFile, wikisBaseDir, projectA }) => {
    const events: WikiMountsChangedEvent[] = [];
    const store = new WikiRegistryStore({
      filePath: registryFile,
      kodaxHome,
      wikisBaseDir,
      onMountsChanged: (event) => {
        events.push(event);
      },
    });

    const created = await store.createWiki({
      name: 'Confidential Dossier',
      description: 'Initial',
      template: 'dossier',
      scope: 'user',
    });
    await store.setProjectMounts(projectA, [{ wikiId: created.wiki.id, readOnly: true }]);
    events.length = 0;

    const restricted = await store.updateWikiPolicy(created.wiki.id, {
      name: 'Confidential Q4 Dossier',
      description: 'Restricted to private endpoints',
      allowedProviders: ['anthropic', 'openai', 'anthropic'],
    });
    assert.equal(restricted.name, 'Confidential Q4 Dossier');
    assert.equal(restricted.description, 'Restricted to private endpoints');
    assert.deepEqual(restricted.allowedProviders, ['anthropic', 'openai']);
    assert.equal(events.length, 1);

    // Passing null clears provider restriction (unrestricted).
    const unrestricted = await store.updateWikiPolicy(created.wiki.id, {
      allowedProviders: null,
    });
    assert.equal(unrestricted.allowedProviders, undefined);
    assert.equal(events.length, 2);
  });
});

test('setProjectMounts deduplicates preserving order, toggles readOnly, and rejects unknown wikiId', async () => {
  await withTempEnv(async ({ kodaxHome, registryFile, wikisBaseDir, projectA }) => {
    const subscribed: WikiMountsChangedEvent[] = [];
    const store = new WikiRegistryStore({
      filePath: registryFile,
      kodaxHome,
      wikisBaseDir,
    });
    const unsubscribe = store.subscribeMountsChanged((event) => {
      subscribed.push(event);
    });

    const wikiA = await store.createWiki({
      name: 'Wiki A',
      description: '',
      template: 'general',
      scope: 'user',
    });
    const wikiB = await store.createWiki({
      name: 'Wiki B',
      description: '',
      template: 'research',
      scope: 'user',
    });

    const saved = await store.setProjectMounts(projectA, [
      { wikiId: wikiB.wiki.id, readOnly: true },
      { wikiId: wikiA.wiki.id, readOnly: false },
      { wikiId: wikiB.wiki.id, readOnly: false },
    ]);

    assert.deepEqual(saved, [
      { wikiId: wikiB.wiki.id, readOnly: true },
      { wikiId: wikiA.wiki.id, readOnly: false },
    ]);
    assert.equal(subscribed.length, 1);

    // Toggle readOnly on wikiA.
    const toggled = await store.setProjectMounts(projectA, [
      { wikiId: wikiB.wiki.id, readOnly: true },
      { wikiId: wikiA.wiki.id, readOnly: true },
    ]);
    assert.deepEqual(toggled, [
      { wikiId: wikiB.wiki.id, readOnly: true },
      { wikiId: wikiA.wiki.id, readOnly: true },
    ]);

    await assert.rejects(
      () => store.setProjectMounts(projectA, [{ wikiId: 'does-not-exist', readOnly: false }]),
      /Unknown wiki/,
    );

    unsubscribe();
  });
});

test('listWikis flags missing folders and ADR-091 reserved names inside KODAX_HOME', async () => {
  await withTempEnv(async ({ kodaxHome, registryFile, wikisBaseDir }) => {
    const store = new WikiRegistryStore({
      filePath: registryFile,
      kodaxHome,
      wikisBaseDir,
    });

    const wiki = await store.createWiki({
      name: 'Home Wiki',
      description: 'Lives in KODAX_HOME',
      template: 'general',
      scope: 'user',
    });
    await fs.writeFile(path.join(wiki.wiki.rootDir, 'wiki', '.env'), 'SECRET=1\n');

    const withWarning = await store.listWikis();
    assert.equal(withWarning[0]?.exists, true);
    assert.ok(
      (withWarning[0]?.reservedNameWarnings.length ?? 0) > 0,
      'expected ADR-091 reserved-name warning for .env inside KODAX_HOME',
    );

    // Remove the folder from disk and verify graceful missing-folder reporting.
    await fs.rm(wiki.wiki.rootDir, { recursive: true, force: true });
    const afterDelete = await store.listWikis();
    assert.equal(afterDelete[0]?.exists, false);
    assert.equal(afterDelete[0]?.name, 'Home Wiki');
  });
});
