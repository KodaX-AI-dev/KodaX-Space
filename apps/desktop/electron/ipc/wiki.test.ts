import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { invokeChannels } from '@kodax-space/space-ipc-schema';
import { WikiRegistryStore } from '../wiki/registry-store.js';
import { createWikiHandlers } from './wiki.js';

async function withWikiIpcHarness(
  run: (ctx: {
    readonly root: string;
    readonly projectRoot: string;
    readonly handlers: ReturnType<typeof createWikiHandlers>;
    readonly openedPaths: string[];
    readonly allowedProjects: Set<string>;
  }) => Promise<void>,
): Promise<void> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-wiki-ipc-'));
  const kodaxHome = path.join(root, '.kodax');
  const projectRoot = path.join(root, 'workspace', 'demo');
  await fs.mkdir(projectRoot, { recursive: true });
  const allowedProjects = new Set([path.resolve(projectRoot)]);
  const openedPaths: string[] = [];

  const store = new WikiRegistryStore({
    filePath: path.join(kodaxHome, 'space', 'wikis.json'),
    kodaxHome,
    wikisBaseDir: path.join(kodaxHome, 'wikis'),
  });

  const handlers = createWikiHandlers({
    store,
    assertProjectAllowed: async (candidate) => {
      const resolved = path.resolve(candidate);
      if (!allowedProjects.has(resolved)) {
        throw new Error(`Project is not in allowlist: ${candidate}`);
      }
      return resolved;
    },
    openPath: async (target) => {
      openedPaths.push(target);
      return '';
    },
  });

  try {
    await run({ root, projectRoot, handlers, openedPaths, allowedProjects });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

test('wiki IPC handlers satisfy schema contracts across create, list, policy, mounts, openFolder, and unregister', async () => {
  await withWikiIpcHarness(async ({ projectRoot, handlers, openedPaths }) => {
    const emptyList = invokeChannels['wiki.list'].output.parse(await handlers.list());
    assert.deepEqual(emptyList.wikis, []);

    const created = invokeChannels['wiki.create'].output.parse(
      await handlers.create({
        name: 'Team Wiki',
        description: 'Shared decisions',
        template: 'project',
        scope: 'project',
        projectRoot,
      }),
    );
    assert.equal(created.wiki.scope, 'project');

    const listed = invokeChannels['wiki.list'].output.parse(await handlers.list());
    assert.equal(listed.wikis.length, 1);

    const updated = invokeChannels['wiki.policy.update'].output.parse(
      await handlers.policyUpdate({
        wikiId: created.wiki.id,
        name: 'Team Architecture Wiki',
        allowedProviders: ['anthropic'],
      }),
    );
    assert.equal(updated.wiki.name, 'Team Architecture Wiki');
    assert.deepEqual(updated.wiki.allowedProviders, ['anthropic']);

    const mounts = invokeChannels['wiki.mounts.list'].output.parse(
      await handlers.mountsList({ projectRoot }),
    );
    assert.deepEqual(mounts.mounts, [{ wikiId: created.wiki.id, readOnly: false }]);

    const updatedMounts = invokeChannels['wiki.mounts.set'].output.parse(
      await handlers.mountsSet({
        projectRoot,
        mounts: [{ wikiId: created.wiki.id, readOnly: true }],
      }),
    );
    assert.deepEqual(updatedMounts.mounts, [{ wikiId: created.wiki.id, readOnly: true }]);

    const opened = invokeChannels['wiki.openFolder'].output.parse(
      await handlers.openFolder({ wikiId: created.wiki.id }),
    );
    assert.deepEqual(opened, { opened: true });
    assert.deepEqual(openedPaths, [created.wiki.rootDir]);

    const removed = invokeChannels['wiki.unregister'].output.parse(
      await handlers.unregister({ wikiId: created.wiki.id }),
    );
    assert.deepEqual(removed, { removed: true });
  });
});

test('wiki.registerExternal onboards existing folder and rejects relative or network paths', async () => {
  await withWikiIpcHarness(async ({ root, handlers }) => {
    const vaultDir = path.join(root, 'existing-vault');
    await fs.mkdir(vaultDir, { recursive: true });
    await fs.writeFile(path.join(vaultDir, 'note.md'), '# Existing\n');

    const registered = invokeChannels['wiki.registerExternal'].output.parse(
      await handlers.registerExternal({
        rootDir: vaultDir,
        name: 'Vault',
        description: 'Obsidian notes',
      }),
    );
    assert.equal(registered.alreadyRegistered, false);
    assert.equal(registered.wiki.name, 'Vault');

    await assert.rejects(
      () => handlers.registerExternal({ rootDir: 'relative/path' }),
      /absolute path/i,
    );
    await assert.rejects(
      () => handlers.registerExternal({ rootDir: '\\\\server\\share\\vault' }),
      /network path/i,
    );
  });
});

test('wiki mounts and project creation enforce project allowlist and openFolder handles missing dirs', async () => {
  await withWikiIpcHarness(async ({ root, handlers }) => {
    const unapprovedProject = path.join(root, 'workspace', 'unapproved');
    await fs.mkdir(unapprovedProject, { recursive: true });

    await assert.rejects(
      () => handlers.mountsList({ projectRoot: unapprovedProject }),
      /allowlist/i,
    );
    await assert.rejects(
      () =>
        handlers.create({
          name: 'Blocked',
          description: '',
          template: 'project',
          scope: 'project',
          projectRoot: unapprovedProject,
        }),
      /allowlist/i,
    );

    const missing = invokeChannels['wiki.openFolder'].output.parse(
      await handlers.openFolder({ wikiId: 'missing-wiki' }),
    );
    assert.deepEqual(missing, { opened: false, reason: 'not-found' });
  });
});

test('wiki page browsing, out-of-project reading, log reading, and wikilink resolution enforce safety and mount order', async () => {
  await withWikiIpcHarness(async ({ root, projectRoot, handlers }) => {
    const externalVault = path.join(root, 'external-obsidian');
    await fs.mkdir(path.join(externalVault, 'Notes'), { recursive: true });
    await fs.writeFile(
      path.join(externalVault, 'Notes', '架构设计.md'),
      '# 架构设计\n\n参考 [[Shared Topic]]。\n',
    );
    await fs.writeFile(path.join(externalVault, 'Notes', 'Shared Topic.md'), '# External Shared\n');

    const registeredExternal = await handlers.registerExternal({
      rootDir: externalVault,
      name: 'External Vault',
    });

    const userWiki = await handlers.create({
      name: 'User Knowledge',
      description: 'Cross-project notes',
      template: 'general',
      scope: 'user',
    });
    await fs.writeFile(
      path.join(userWiki.wiki.rootDir, 'wiki', 'Shared Topic.md'),
      '# User Shared\n',
    );

    const unmountedWiki = await handlers.create({
      name: 'Unmounted Private',
      description: '',
      template: 'general',
      scope: 'user',
    });
    await fs.writeFile(
      path.join(unmountedWiki.wiki.rootDir, 'wiki', 'Secret Note.md'),
      '# Secret Note\n',
    );

    // Mount userWiki first, then externalVault on projectRoot
    await handlers.mountsSet({
      projectRoot,
      mounts: [
        { wikiId: userWiki.wiki.id, readOnly: false },
        { wikiId: registeredExternal.wiki.id, readOnly: true },
      ],
    });

    // List pages of out-of-project external wiki
    const pages = invokeChannels['wiki.pages.list'].output.parse(
      await handlers.pagesList({ wikiId: registeredExternal.wiki.id }),
    );
    assert.ok(pages.pages.some((p) => p.relPath === 'Notes/架构设计.md'));

    // Read out-of-project page
    const page = invokeChannels['wiki.page.read'].output.parse(
      await handlers.pageRead({
        wikiId: registeredExternal.wiki.id,
        relPath: 'Notes/架构设计.md',
      }),
    );
    assert.equal(page.title, '架构设计');
    assert.match(page.content, /\[\[Shared Topic\]\]/);

    // Reject path traversal & .wiki internal reads
    await assert.rejects(
      () => handlers.pageRead({ wikiId: registeredExternal.wiki.id, relPath: '../outside.md' }),
      /traversal|invalid|escape/i,
    );
    await assert.rejects(
      () =>
        handlers.pageRead({
          wikiId: registeredExternal.wiki.id,
          relPath: '.wiki/policy.json',
        }),
      /internal|\.wiki|forbidden/i,
    );

    // Resolve link with projectRoot follows mount order (userWiki before externalVault)
    const fromProject = invokeChannels['wiki.resolveLink'].output.parse(
      await handlers.resolveLink({ target: 'Shared Topic#Intro|Shared', projectRoot }),
    );
    assert.deepEqual(fromProject, {
      resolved: true,
      wikiId: userWiki.wiki.id,
      relPath: 'wiki/Shared Topic.md',
      heading: 'Intro',
    });

    // Resolve link with explicit wikiId checks that wiki first
    const fromExplicitWiki = invokeChannels['wiki.resolveLink'].output.parse(
      await handlers.resolveLink({
        target: 'Shared Topic',
        wikiId: registeredExternal.wiki.id,
        projectRoot,
      }),
    );
    assert.deepEqual(fromExplicitWiki, {
      resolved: true,
      wikiId: registeredExternal.wiki.id,
      relPath: 'Notes/Shared Topic.md',
    });

    // Resolve link with projectRoot does NOT leak unmounted wiki pages
    const unmountedResolution = invokeChannels['wiki.resolveLink'].output.parse(
      await handlers.resolveLink({ target: 'Secret Note', projectRoot }),
    );
    assert.deepEqual(unmountedResolution, {
      resolved: false,
      target: 'Secret Note',
    });

    // Read log.md with limit
    const log = invokeChannels['wiki.log.read'].output.parse(
      await handlers.logRead({ wikiId: userWiki.wiki.id, limit: 10 }),
    );
    assert.equal(log.exists, true);
    assert.match(log.content, /User Knowledge/);
  });
});
