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
