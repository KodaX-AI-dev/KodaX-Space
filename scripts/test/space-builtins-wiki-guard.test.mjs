import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import registerSpaceBuiltins, {
  createSpaceWikiToolBeforeGuard,
} from '../../resources/space-builtins.mjs';

async function setupGuardFixture() {
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-wiki-guard-'));
  const homeDir = path.join(scratch, 'home');
  const kodaxHome = path.join(homeDir, '.kodax');
  const spaceDir = path.join(kodaxHome, 'space');
  const userWikisDir = path.join(kodaxHome, 'wikis');
  const userWikiA = path.join(userWikisDir, 'wiki-a');
  const userWikiB = path.join(userWikisDir, 'wiki-b');
  const externalParent = path.join(homeDir, 'Downloads', 'reports');
  const externalWiki = path.join(externalParent, 'kodax-wiki1');
  const projectA = path.join(scratch, 'workspace', 'project-a');
  const projectALocalWiki = path.join(projectA, '.agent', 'wiki');
  const unrelatedDir = path.join(homeDir, 'notes');

  await Promise.all([
    fs.mkdir(spaceDir, { recursive: true }),
    fs.mkdir(userWikiA, { recursive: true }),
    fs.mkdir(userWikiB, { recursive: true }),
    fs.mkdir(externalWiki, { recursive: true }),
    fs.mkdir(projectALocalWiki, { recursive: true }),
    fs.mkdir(unrelatedDir, { recursive: true }),
  ]);

  await Promise.all([
    fs.writeFile(path.join(userWikiA, 'index.md'), '# Wiki A\n', 'utf8'),
    fs.writeFile(path.join(userWikiB, 'index.md'), '# Wiki B\n', 'utf8'),
    fs.writeFile(path.join(externalWiki, 'index.md'), '# External Wiki\n', 'utf8'),
    fs.writeFile(path.join(projectALocalWiki, 'index.md'), '# Local Project Wiki\n', 'utf8'),
    fs.writeFile(path.join(unrelatedDir, 'todo.md'), '# Todo\n', 'utf8'),
  ]);

  const registryPath = path.join(spaceDir, 'wikis.json');
  const accessPath = path.join(spaceDir, 'wiki-session-access.json');

  await fs.writeFile(
    registryPath,
    JSON.stringify(
      {
        version: 1,
        wikis: [
          { id: 'wiki-a', rootDir: userWikiA, scope: 'user', registeredAt: '2026-12-28T00:00:00Z' },
          { id: 'wiki-b', rootDir: userWikiB, scope: 'user', registeredAt: '2026-12-28T00:00:00Z' },
          {
            id: 'ext-1',
            rootDir: externalWiki,
            scope: 'external',
            registeredAt: '2026-12-28T00:00:00Z',
          },
          {
            id: 'proj-a-wiki',
            rootDir: projectALocalWiki,
            scope: 'project',
            projectRoot: projectA,
            registeredAt: '2026-12-28T00:00:00Z',
          },
        ],
        mountsByProject: {},
      },
      null,
      2,
    ),
    'utf8',
  );

  await fs.writeFile(
    accessPath,
    JSON.stringify(
      {
        version: 1,
        sessions: {
          'sess-no-mounts': { allowedRoots: [], updatedAt: 1000 },
          'sess-only-wiki-a': { allowedRoots: [userWikiA], updatedAt: 2000 },
        },
      },
      null,
      2,
    ),
    'utf8',
  );

  return {
    scratch,
    homeDir,
    kodaxHome,
    spaceDir,
    userWikisDir,
    userWikiA,
    userWikiB,
    externalParent,
    externalWiki,
    projectA,
    projectALocalWiki,
    unrelatedDir,
    registryPath,
    accessPath,
  };
}

test('registerSpaceBuiltins registers builtin skills and tool:before guard without registering path:read', () => {
  const skillPaths = [];
  const hooks = [];
  const disposed = [];

  const dispose = registerSpaceBuiltins({
    registerSkillPath(p) {
      skillPaths.push(p);
      return () => disposed.push('skills');
    },
    hook(name, handler) {
      hooks.push({ name, handler });
      return () => disposed.push(`hook:${name}`);
    },
  });

  assert.deepEqual(skillPaths, ['./builtin-skills']);
  assert.equal(hooks.length, 1);
  assert.equal(hooks[0].name, 'tool:before');
  assert.equal(
    hooks.some((entry) => entry.name === 'path:read'),
    false,
    'must never register a global path:read hook that disables SDK credentialOnlySearch',
  );

  dispose();
  assert.deepEqual(disposed, ['hook:tool:before', 'skills']);
});

test('Space wiki tool:before guard enforces per-session isolation while leaving CLI sessions and normal workspace searches untouched', async () => {
  const fx = await setupGuardFixture();
  try {
    const guard = createSpaceWikiToolBeforeGuard({
      kodaxHome: fx.kodaxHome,
      homeDir: fx.homeDir,
    });

    // 1. Project A with 0 mounted wikis: blocks wikis.json, user wikis, external wikis, local unmounted wiki, and tilde paths
    const blockRegistry = guard({
      name: 'read',
      sessionId: 'sess-no-mounts',
      executionCwd: fx.projectA,
      gitRoot: fx.projectA,
      input: { path: fx.registryPath },
    });
    assert.match(String(blockRegistry), /wiki registry metadata/i);

    const blockTildeRegistry = guard({
      name: 'read',
      sessionId: 'sess-no-mounts',
      executionCwd: fx.projectA,
      gitRoot: fx.projectA,
      input: { path: '~/.kodax/space/wikis.json' },
    });
    assert.match(String(blockTildeRegistry), /wiki registry metadata/i);

    const blockAccessFile = guard({
      name: 'read',
      sessionId: 'sess-no-mounts',
      executionCwd: fx.projectA,
      gitRoot: fx.projectA,
      input: { path: fx.accessPath },
    });
    assert.match(String(blockAccessFile), /wiki registry metadata/i);

    const blockExternal = guard({
      name: 'read',
      sessionId: 'sess-no-mounts',
      executionCwd: fx.projectA,
      gitRoot: fx.projectA,
      input: { path: path.join(fx.externalWiki, 'index.md') },
    });
    assert.match(String(blockExternal), /unmounted knowledge base/i);

    const blockExternalSweep = guard({
      name: 'glob',
      sessionId: 'sess-no-mounts',
      executionCwd: fx.projectA,
      gitRoot: fx.projectA,
      input: { path: fx.externalParent, pattern: '**/*.md' },
    });
    assert.match(String(blockExternalSweep), /unmounted knowledge base/i);

    const blockUserWikisSweep = guard({
      name: 'grep',
      sessionId: 'sess-no-mounts',
      executionCwd: fx.projectA,
      gitRoot: fx.projectA,
      input: { path: fx.userWikisDir, pattern: '退租' },
    });
    assert.match(String(blockUserWikisSweep), /unmounted knowledge base/i);

    const blockLocalUnmountedWiki = guard({
      name: 'read',
      sessionId: 'sess-no-mounts',
      executionCwd: fx.projectA,
      gitRoot: fx.projectA,
      input: { path: path.join(fx.projectALocalWiki, 'index.md') },
    });
    assert.match(String(blockLocalUnmountedWiki), /unmounted knowledge base/i);

    // Normal coding search over projectA workspace root MUST still be allowed (zero disruption)
    assert.equal(
      guard({
        name: 'code_search',
        sessionId: 'sess-no-mounts',
        executionCwd: fx.projectA,
        gitRoot: fx.projectA,
        input: { query: 'AgentOS', path: fx.projectA },
      }),
      undefined,
    );
    assert.equal(
      guard({
        name: 'glob',
        sessionId: 'sess-no-mounts',
        executionCwd: fx.projectA,
        gitRoot: fx.projectA,
        input: { pattern: '**/*.ts' },
      }),
      undefined,
    );

    // 2. Session with only wiki-a mounted: allows wiki-a, blocks wiki-b, external wiki, and wikis.json
    assert.equal(
      guard({
        name: 'read',
        sessionId: 'sess-only-wiki-a',
        executionCwd: fx.projectA,
        gitRoot: fx.projectA,
        input: { path: path.join(fx.userWikiA, 'index.md') },
      }),
      undefined,
    );
    assert.match(
      String(
        guard({
          name: 'read',
          sessionId: 'sess-only-wiki-a',
          executionCwd: fx.projectA,
          gitRoot: fx.projectA,
          input: { path: path.join(fx.userWikiB, 'index.md') },
        }),
      ),
      /unmounted knowledge base/i,
    );
    assert.match(
      String(
        guard({
          name: 'glob',
          sessionId: 'sess-only-wiki-a',
          executionCwd: fx.projectA,
          gitRoot: fx.projectA,
          input: { path: fx.userWikisDir, pattern: '**/*.md' },
        }),
      ),
      /unmounted knowledge base/i,
    );

    // 3. Dynamic unmount: updating wiki-session-access.json immediately revokes wiki-a access
    await new Promise((resolve) => setTimeout(resolve, 20));
    await fs.writeFile(
      fx.accessPath,
      JSON.stringify(
        {
          version: 1,
          sessions: {
            'sess-no-mounts': { allowedRoots: [], updatedAt: 1000 },
            'sess-only-wiki-a': { allowedRoots: [], updatedAt: 3000 },
          },
        },
        null,
        2,
      ),
      'utf8',
    );
    assert.match(
      String(
        guard({
          name: 'read',
          sessionId: 'sess-only-wiki-a',
          executionCwd: fx.projectA,
          gitRoot: fx.projectA,
          input: { path: path.join(fx.userWikiA, 'index.md') },
        }),
      ),
      /unmounted knowledge base/i,
    );

    // 4. Unrelated CLI kodax session (not in wiki-session-access.json) is completely untouched
    assert.equal(
      guard({
        name: 'read',
        sessionId: 'cli-session-999',
        executionCwd: fx.projectA,
        gitRoot: fx.projectA,
        input: { path: path.join(fx.externalWiki, 'index.md') },
      }),
      undefined,
    );
    assert.equal(
      guard({
        name: 'read',
        sessionId: 'cli-session-999',
        executionCwd: fx.projectA,
        gitRoot: fx.projectA,
        input: { path: fx.registryPath },
      }),
      undefined,
    );

    // 5. Symlink inside workspace pointing to an unmounted wiki is still blocked via realpath resolution
    const symlinkPath = path.join(fx.projectA, 'sneaky-link');
    let symlinkCreated = false;
    try {
      await fs.symlink(
        fx.externalWiki,
        symlinkPath,
        process.platform === 'win32' ? 'junction' : 'dir',
      );
      symlinkCreated = true;
    } catch {
      // Skip symlink sub-check if OS policy restricts symlink creation.
    }
    if (symlinkCreated) {
      assert.match(
        String(
          guard({
            name: 'read',
            sessionId: 'sess-no-mounts',
            executionCwd: fx.projectA,
            gitRoot: fx.projectA,
            input: { path: path.join(symlinkPath, 'index.md') },
          }),
        ),
        /unmounted knowledge base/i,
      );
    }
  } finally {
    await fs.rm(fx.scratch, { recursive: true, force: true });
  }
});
