import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import {
  _resetSpaceBuiltinSkillsForTests,
  isSpaceBuiltinSkillPath,
  registerSpaceBuiltinSkills,
  ensureSpaceBuiltinSkillsOnHost,
  resolveSpaceBuiltinSkillsPath,
} from '../skill/space-builtins.js';
import { toSkillMeta } from '../skill/registry.js';

let temporaryRoot: string;
let builtinRoot: string;

beforeEach(() => {
  _resetSpaceBuiltinSkillsForTests();
  temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'kodax-space-builtins-'));
  builtinRoot = path.join(temporaryRoot, 'builtin-skills');
  const skillRoot = path.join(builtinRoot, 'space-test-skill');
  fs.mkdirSync(skillRoot, { recursive: true });
  fs.writeFileSync(
    path.join(skillRoot, 'SKILL.md'),
    '---\nname: space-test-skill\ndescription: test builtin\n---\nbody\n',
  );
});

afterEach(() => {
  _resetSpaceBuiltinSkillsForTests();
  if (temporaryRoot && fs.existsSync(temporaryRoot)) {
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  }
});

test('resolveSpaceBuiltinSkillsPath selects repository resources in dev and installed resources when packaged', () => {
  assert.equal(
    resolveSpaceBuiltinSkillsPath({
      isPackaged: false,
      mainDirectory: path.join(temporaryRoot, 'app', 'dist-electron'),
      resourcesPath: path.join(temporaryRoot, 'installed-resources'),
    }),
    path.join(temporaryRoot, 'app', 'resources', 'builtin-skills'),
  );
  assert.equal(
    resolveSpaceBuiltinSkillsPath({
      isPackaged: true,
      mainDirectory: path.join(temporaryRoot, 'installed-resources', 'app.asar'),
      resourcesPath: path.join(temporaryRoot, 'installed-resources'),
    }),
    path.join(temporaryRoot, 'installed-resources', 'builtin-skills'),
  );
});

test('registerSpaceBuiltinSkills is idempotent and makes the installer-owned path discoverable', async () => {
  const first = await registerSpaceBuiltinSkills(builtinRoot);
  const second = await registerSpaceBuiltinSkills(builtinRoot);
  assert.deepEqual(first.skillNames, ['space-test-skill']);
  assert.deepEqual(second, first);

  const sdk = await import('@kodax-ai/kodax/skills');
  assert.ok(sdk.listPluginSkillPaths().includes(path.resolve(builtinRoot)));
  assert.equal(isSpaceBuiltinSkillPath(path.join(builtinRoot, 'space-test-skill')), true);
  assert.equal(isSpaceBuiltinSkillPath(`${builtinRoot}-sibling/space-test-skill`), false);
});

test('Host registration preserves existing extensions and is idempotent per attachment', async () => {
  await registerSpaceBuiltinSkills(builtinRoot);
  fs.writeFileSync(
    path.join(temporaryRoot, 'space-builtins.mjs'),
    'export default function(api) { api.registerSkillPath("./builtin-skills"); }',
  );
  const sdk = await import('@kodax-ai/kodax/repl');
  sdk.writeIntegrationDocument({
    domain: 'extensions',
    configHome: temporaryRoot,
    document: { version: 1, paths: ['user-extension.mjs'] },
    validate: sdk.parseExtensionsIntegrationDocument,
    expectedRevision: null,
  });
  let reads = 0;
  const host = {
    call: async () => {
      reads++;
      return {
        active: true,
        extensions: [
          {
            path: path.join(temporaryRoot, 'space-builtins.mjs'),
            label: 'Skills',
            loadSource: 'config' as const,
          },
        ],
        failures: [],
      };
    },
  };
  await ensureSpaceBuiltinSkillsOnHost(host, temporaryRoot);
  await ensureSpaceBuiltinSkillsOnHost(host, temporaryRoot);
  assert.deepEqual(sdk.readExtensionsIntegration(temporaryRoot).document.paths, [
    'user-extension.mjs',
    path.join(temporaryRoot, 'space-builtins.mjs'),
    path.join(temporaryRoot, 'space-artifacts.mjs'),
  ]);
  assert.equal(reads, 1);
});

test('Host builtin registration retries transient atomic replacement without losing user extensions', async (t) => {
  await registerSpaceBuiltinSkills(builtinRoot);
  const entry = path.join(temporaryRoot, 'space-builtins.mjs');
  fs.writeFileSync(entry, 'export default()=>{}');
  const sdk = await import('@kodax-ai/kodax/repl');
  sdk.writeIntegrationDocument({
    domain: 'extensions',
    configHome: temporaryRoot,
    document: { version: 1, paths: ['user-extension.mjs'] },
    validate: sdk.parseExtensionsIntegrationDocument,
    expectedRevision: null,
  });
  const rename = fs.renameSync;
  let occupied = 2;
  const mocked = t.mock.method(
    fs,
    'renameSync',
    (source: Parameters<typeof rename>[0], destination: Parameters<typeof rename>[1]) => {
      if (
        String(destination) === path.join(temporaryRoot, 'integrations', 'extensions.json') &&
        occupied > 0
      ) {
        occupied--;
        throw Object.assign(new Error('File temporarily occupied'), { code: 'EBUSY' });
      }
      return rename(source, destination);
    },
  );
  syncBuiltinESMExports();
  t.after(() => {
    mocked.mock.restore();
    syncBuiltinESMExports();
  });
  await ensureSpaceBuiltinSkillsOnHost(
    {
      call: async () => ({
        active: true,
        extensions: [{ path: entry, label: 'Skills', loadSource: 'config' as const }],
        failures: [],
      }),
    },
    temporaryRoot,
  );
  assert.equal(occupied, 0);
  assert.deepEqual(sdk.readExtensionsIntegration(temporaryRoot).document.paths, [
    'user-extension.mjs',
    entry,
    path.join(temporaryRoot, 'space-artifacts.mjs'),
  ]);
});

test('Host builtin registration rides out a Windows scanner holding extensions.json for 600 ms', async (t) => {
  await registerSpaceBuiltinSkills(builtinRoot);
  const entry = path.join(temporaryRoot, 'space-builtins.mjs');
  fs.writeFileSync(entry, 'export default()=>{}');
  const sdk = await import('@kodax-ai/kodax/repl');
  sdk.writeIntegrationDocument({
    domain: 'extensions',
    configHome: temporaryRoot,
    document: { version: 1, paths: ['user-extension.mjs'] },
    validate: sdk.parseExtensionsIntegrationDocument,
    expectedRevision: null,
  });
  const rename = fs.renameSync;
  const releasedAt = Date.now() + 600;
  const mocked = t.mock.method(
    fs,
    'renameSync',
    (source: Parameters<typeof rename>[0], destination: Parameters<typeof rename>[1]) => {
      if (
        String(destination) === path.join(temporaryRoot, 'integrations', 'extensions.json') &&
        Date.now() < releasedAt
      ) {
        throw Object.assign(new Error('Scanner holds the file'), { code: 'EPERM' });
      }
      return rename(source, destination);
    },
  );
  syncBuiltinESMExports();
  t.after(() => {
    mocked.mock.restore();
    syncBuiltinESMExports();
  });
  await ensureSpaceBuiltinSkillsOnHost(
    {
      call: async () => ({
        active: true,
        extensions: [{ path: entry, label: 'Skills', loadSource: 'config' as const }],
        failures: [],
      }),
    },
    temporaryRoot,
  );
  assert.deepEqual(sdk.readExtensionsIntegration(temporaryRoot).document.paths, [
    'user-extension.mjs',
    entry,
    path.join(temporaryRoot, 'space-artifacts.mjs'),
  ]);
});

test('exhausted file occupation preserves configuration and a later admission can repair registration', async (t) => {
  await registerSpaceBuiltinSkills(builtinRoot);
  const entry = path.join(temporaryRoot, 'space-builtins.mjs');
  fs.writeFileSync(entry, 'export default()=>{}');
  const sdk = await import('@kodax-ai/kodax/repl');
  sdk.writeIntegrationDocument({
    domain: 'extensions',
    configHome: temporaryRoot,
    document: { version: 1, paths: ['user-extension.mjs'] },
    validate: sdk.parseExtensionsIntegrationDocument,
    expectedRevision: null,
  });
  const rename = fs.renameSync;
  let attempts = 0;
  let occupied = true;
  const mocked = t.mock.method(
    fs,
    'renameSync',
    (source: Parameters<typeof rename>[0], destination: Parameters<typeof rename>[1]) => {
      if (
        occupied &&
        String(destination) === path.join(temporaryRoot, 'integrations', 'extensions.json')
      ) {
        attempts++;
        throw Object.assign(new Error('Still occupied'), { code: 'EBUSY' });
      }
      return rename(source, destination);
    },
  );
  syncBuiltinESMExports();
  t.after(() => {
    mocked.mock.restore();
    syncBuiltinESMExports();
  });
  const host = {
    call: async () => ({
      active: true,
      extensions: [{ path: entry, label: 'Skills', loadSource: 'config' as const }],
      failures: [],
    }),
  };
  await ensureSpaceBuiltinSkillsOnHost(host, temporaryRoot);
  assert.equal(attempts, 7);
  assert.deepEqual(sdk.readExtensionsIntegration(temporaryRoot).document.paths, [
    'user-extension.mjs',
  ]);
  occupied = false;
  await ensureSpaceBuiltinSkillsOnHost(host, temporaryRoot);
  assert.equal(attempts, 7);
  assert.ok(sdk.readExtensionsIntegration(temporaryRoot).document.paths.includes(entry));
});

test('optional Artifact registration preserves user paths without gating builtin activation', async () => {
  await registerSpaceBuiltinSkills(builtinRoot);
  const builtinEntry = path.join(temporaryRoot, 'space-builtins.mjs');
  const artifactEntry = path.join(temporaryRoot, 'space-artifacts.mjs');
  fs.writeFileSync(
    builtinEntry,
    'export default api => api.registerSkillPath("./builtin-skills");',
  );
  fs.writeFileSync(artifactEntry, 'export default () => { throw new Error("Node unavailable"); };');
  const sdk = await import('@kodax-ai/kodax/repl');
  await ensureSpaceBuiltinSkillsOnHost(
    {
      call: async () => ({
        active: true,
        extensions: [{ path: builtinEntry, label: 'Skills', loadSource: 'config' as const }],
        failures: [],
      }),
    },
    temporaryRoot,
  );
  assert.deepEqual(sdk.readExtensionsIntegration(temporaryRoot).document.paths, [
    builtinEntry,
    artifactEntry,
  ]);
});

test('missing optional builtin extension does not reject admission and retries after repair', async () => {
  await registerSpaceBuiltinSkills(builtinRoot);
  const entry = path.join(temporaryRoot, 'space-builtins.mjs');
  let reads = 0;
  const host = {
    call: async () => {
      reads++;
      return {
        active: true,
        extensions: [{ path: entry, label: 'Skills', loadSource: 'config' as const }],
        failures: [],
      };
    },
  };
  await Promise.all([
    ensureSpaceBuiltinSkillsOnHost(host, temporaryRoot),
    ensureSpaceBuiltinSkillsOnHost(host, temporaryRoot),
  ]);
  assert.equal(reads, 0);
  fs.writeFileSync(entry, 'export default api => api.registerSkillPath("./builtin-skills");');
  await ensureSpaceBuiltinSkillsOnHost(host, temporaryRoot);
  assert.equal(reads, 1);
});

test('an Artifact extension failure leaves actual Host Skills and Session history readable', async () => {
  await registerSpaceBuiltinSkills(builtinRoot);
  fs.writeFileSync(
    path.join(temporaryRoot, 'space-builtins.mjs'),
    'export default api => api.registerSkillPath("./builtin-skills");',
  );
  fs.writeFileSync(
    path.join(temporaryRoot, 'space-artifacts.mjs'),
    'export default () => { throw new Error("Artifact Node unavailable"); };',
  );
  const { ensureKodaXHostClient } = await import('@kodax-ai/kodax/client');
  const { settleRuntimeClientExit } = await import('../kodax/runtime/runtime-client-exit.js');
  const clientInfo = {
    name: 'space-builtins-test',
    version: '0.0.0-test',
    instanceId: 'space-builtins-test-instance',
    instanceSecret: 'space-builtins-test-secret-0123456789',
  };
  const host = await ensureKodaXHostClient({
    homeDir: temporaryRoot,
    client: clientInfo,
  });
  try {
    await ensureSpaceBuiltinSkillsOnHost(host, path.join(temporaryRoot, '.kodax'));
    const catalog = await host.call('extension.list');
    assert.ok(
      catalog.failures.some((failure) => failure.message.includes('Artifact Node unavailable')),
    );
    const { items: skills } = await host.call('skill.list', { projectRoot: temporaryRoot });
    assert.ok(skills.some((skill) => skill.name === 'space-test-skill'));
    const { session } = await host.call('session.create', {
      requestId: 'create-builtins-session',
      projectRoot: temporaryRoot,
    });
    await host.call('session.settings.update', {
      requestId: 'update-builtins-settings',
      sessionId: session.id,
      patch: { provider: 'openai', permissionMode: 'full-access' },
    });
    fs.writeFileSync(path.join(temporaryRoot, 'readable.txt'), 'History remains available.');
    const { run } = await host.call('run.startTool', {
      requestId: 'read-after-optional-extension-failure',
      sessionId: session.id,
      text: 'Read readable.txt',
      tool: 'read',
      input: { path: 'readable.txt' },
    });
    const waited = await host.call('run.wait', { runId: run.id, timeoutMs: 30_000 });
    assert.equal(waited.run.phase, 'completed');
    const history = await host.call('history.read', { sessionId: session.id });
    assert.ok(history.items.some((item) => item.text.includes('History remains available.')));
  } finally {
    try {
      const settled = await settleRuntimeClientExit({
        configHome: path.join(temporaryRoot, '.kodax'),
        homeDir: temporaryRoot,
        client: host,
        clientInfo,
        shutdownHost: true,
      });
      assert.equal(settled.status, 'clean', JSON.stringify(settled));
      assert.equal(settled.receipt?.host.state, 'succeeded');
    } finally {
      host.close();
      await host.closed;
    }
  }
});

for (const registeredInHost of [false, true]) {
  test(`explicit builtin policy crosses the real daemon boundary (Host registered=${registeredInHost})`, async (t) => {
    await registerSpaceBuiltinSkills(builtinRoot);
    const keyName = 'SPACE_BUILTIN_FIXTURE_KEY';
    const previousKey = process.env[keyName];
    process.env[keyName] = 'offline-fixture';
    let requests = 0;
    const wire = createServer(async (request, response) => {
      for await (const _chunk of request) {
        /* Drain the local fixture request. */
      }
      requests++;
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.end(
        `data: ${JSON.stringify({
          id: 'skill-fixture',
          choices: [{ index: 0, delta: { content: 'Fixture complete.' }, finish_reason: 'stop' }],
        })}\n\ndata: [DONE]\n\n`,
      );
    });
    t.after(async () => {
      wire.closeAllConnections();
      await new Promise<void>((resolve) => wire.close(() => resolve()));
      if (previousKey === undefined) delete process.env[keyName];
      else process.env[keyName] = previousKey;
    });
    await new Promise<void>((resolve) => wire.listen(0, '127.0.0.1', resolve));
    const address = wire.address();
    assert.ok(address && typeof address === 'object');
    const { ensureKodaXRuntime, waitForRuntimeDaemonShutdown } =
      await import('@kodax-ai/kodax/runtime');
    const runtime = await ensureKodaXRuntime({ homeDir: temporaryRoot, defaultProvider: 'openai' });
    const owner = (await runtime.daemon.inspect()).owner;
    try {
      if (registeredInHost) {
        fs.writeFileSync(
          path.join(temporaryRoot, 'space-builtins.mjs'),
          'export default api => api.registerSkillPath("./builtin-skills");',
        );
        const { ensureKodaXHostClient } = await import('@kodax-ai/kodax/client');
        const host = await ensureKodaXHostClient({
          homeDir: temporaryRoot,
          client: { name: 'space-builtins-register', version: '0.0.0-test' },
        });
        try {
          await ensureSpaceBuiltinSkillsOnHost(host, path.join(temporaryRoot, '.kodax'));
        } finally {
          host.close();
          await host.closed;
        }
      }
      await runtime.catalog.upsertCustomProvider({
        name: 'space-skill-fixture',
        protocol: 'openai',
        model: 'fixture',
        apiKeyEnv: keyName,
        baseUrl: `http://127.0.0.1:${address.port}/v1`,
      });
      const session = await runtime.sessions.create({
        projectPath: temporaryRoot,
        gitRoot: temporaryRoot,
      });
      const run = await runtime.runs.start({
        sessionId: session.id,
        prompt: 'Use the fixture Skill.',
        options: {
          provider: 'space-skill-fixture',
          modelOverride: 'fixture',
          agentMode: 'ama',
          lsp: false,
          context: {
            gitRoot: temporaryRoot,
            executionCwd: temporaryRoot,
            repoIntelligenceMode: 'off',
            skillInvocation: {
              name: 'space-test-skill',
              path: path.join(builtinRoot, 'space-test-skill', 'SKILL.md'),
              expandedContent: 'Fixture Skill body.',
              runtimePolicy: { enforceAtRuntime: true },
            },
          },
        },
      });
      const result = await run.result;
      if (registeredInHost) {
        assert.equal(result.phase, 'completed', JSON.stringify(result));
        assert.ok(requests > 0);
      } else {
        assert.equal(result.phase, 'failed');
        assert.equal(requests, 0);
        assert.equal(result.failureDetail?.failureKind, 'local_execution');
        assert.equal(result.failureDetail?.stage, 'skill_load');
        assert.equal(result.failureDetail?.providerErrorCode, 'skill_not_found');
        assert.equal(result.failureDetail?.skillName, 'space-test-skill');
        assert.doesNotMatch(result.failureDetail?.safeMessage ?? '', /Provider|[A-Z]:\\/);
      }
    } finally {
      try {
        await runtime.daemon.shutdown();
      } finally {
        await runtime.close();
      }
      assert.equal(
        (
          await waitForRuntimeDaemonShutdown({
            configHome: path.join(temporaryRoot, '.kodax'),
            owner,
          })
        ).status,
        'succeeded',
      );
    }
  });
}

test('repository builtin snapshot contains the formal Feishu expert skill and design skills', async () => {
  const repositoryBuiltinRoot = path.resolve(
    import.meta.dirname,
    '..',
    '..',
    '..',
    '..',
    'resources',
    'builtin-skills',
  );
  const result = await registerSpaceBuiltinSkills(repositoryBuiltinRoot);

  assert.deepEqual(result.skillNames, [
    'call-prep',
    'copywriting',
    'customer-research',
    'draft-response',
    'feishu-office-suite',
    'frontend-slides',
    'interview-prep',
    'knowledge-synthesis',
    'onboarding',
    'partner-business-communication',
    'partner-data-analysis',
    'partner-deep-research',
    'partner-meeting-minutes',
    'partner-product-management',
    'partner-project-management',
    'process-doc',
    'status-report',
    'wiki',
  ]);

  const sdk = await import('@kodax-ai/kodax/skills');
  const registry = new sdk.SkillRegistry(temporaryRoot);
  await registry.discover();
  const discovered = registry
    .listUserInvocable()
    // A developer machine may already have a same-name user/project override.
    // KodaX precedence must keep that override; the installer root is verified above
    // through registration and result.skillNames rather than by defeating precedence.
    .filter((skill) => result.skillNames.includes(skill.name))
    .map((skill) => skill.name)
    .sort();
  assert.deepEqual(discovered, result.skillNames);
  await Promise.all(result.skillNames.map((name) => registry.loadFull(name)));
});

test('registerSpaceBuiltinSkills rejects an empty or damaged resource tree without trusting it', async () => {
  fs.rmSync(path.join(builtinRoot, 'space-test-skill', 'SKILL.md'));

  await assert.rejects(registerSpaceBuiltinSkills(builtinRoot), /no SKILL\.md found/);
  assert.equal(isSpaceBuiltinSkillPath(path.join(builtinRoot, 'space-test-skill')), false);
});

test('Space maps its registered SDK plugin path to builtin metadata', async () => {
  await registerSpaceBuiltinSkills(builtinRoot);
  const sdk = await import('@kodax-ai/kodax/skills');
  const registry = new sdk.SkillRegistry(temporaryRoot);
  await registry.discover();
  const discovered = registry.get('space-test-skill');
  assert.ok(discovered);
  assert.equal(discovered.source, 'plugin');
  assert.equal(discovered.path, path.join(builtinRoot, 'space-test-skill'));

  const mapped = toSkillMeta(discovered);
  assert.equal(mapped.source, 'builtin');
});
