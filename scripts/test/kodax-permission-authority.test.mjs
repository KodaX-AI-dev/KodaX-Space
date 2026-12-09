import { createProviderHttpFixture, saveFixtureProvider } from './provider-http-fixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  createOwnedTestRuntime,
  stopOwnedTestRuntime,
  bindOwnedTestProvider,
  startOwnedTestRun,
} from './owned-runtime-fixture.mjs';
import { allowAll, runKodaX, runManagedTask } from '@kodax-ai/kodax/coding';
import { KodaXBaseProvider, registerModelProvider } from '@kodax-ai/kodax/llm';

const repository = fileURLToPath(new URL('../../', import.meta.url));
const providerName = 'space-permission-fixture';
const keyName = 'SPACE_PERMISSION_FIXTURE_KEY';
const response = (text) => ({
  textBlocks: [{ type: 'text', text }],
  toolBlocks: [],
  thinkingBlocks: [],
});

async function fixture(t, stream) {
  const scratch = path.join(repository, 'scratch');
  await fs.mkdir(scratch, { recursive: true });
  const root = await fs.mkdtemp(path.join(scratch, 'sdk-permissions-'));
  const workspace = path.join(root, 'workspace');
  const target = path.join(root, 'outside', 'file.txt');
  await fs.mkdir(workspace);
  await fs.mkdir(path.dirname(target));
  // An OS-temp fixture would accidentally satisfy the SDK's ordinary write roots.
  const relativeToTemp = path.relative(os.tmpdir(), target);
  assert.ok(relativeToTemp.startsWith('..') || path.isAbsolute(relativeToTemp));
  class Provider extends KodaXBaseProvider {
    name = providerName;
    supportsThinking = false;
    config = { apiKeyEnv: keyName, model: 'fixture', supportsThinking: false };
    stream = stream;
  }
  const previousKey = process.env[keyName];
  process.env[keyName] = 'offline-fixture';
  const unregister = registerModelProvider(providerName, () => new Provider());
  t.after(async () => {
    unregister();
    if (previousKey === undefined) delete process.env[keyName];
    else process.env[keyName] = previousKey;
    assert.equal(path.dirname(root), scratch);
    assert.ok(path.basename(root).startsWith('sdk-permissions-'));
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const connection = await createProviderHttpFixture(t, { name: providerName, keyName, stream });
  await saveFixtureProvider(path.join(root, 'home'), connection);
  return { root, workspace, target, connection };
}

async function runtimeFixture(paths, permissionMode) {
  const runtime = await createOwnedTestRuntime({
    homeDir: path.join(paths.root, 'home'),
    sessionsDir: path.join(paths.root, 'sessions'),
    defaultProvider: providerName,
    defaultModel: 'fixture',
    sharedDaemonHost: true,
  });
  bindOwnedTestProvider(runtime, paths.connection);
  const session = await runtime.sessions.create({ projectPath: paths.workspace });
  await runtime.sessions.updateSettings(session.id, { permissionMode });
  return { runtime, session, close: () => stopOwnedTestRuntime(runtime) };
}

test(
  'an already-cancelled direct Run completes without calling the Provider',
  {
    // SDK 0.7.97-beta.12+ rejects a pre-aborted runKodaX with AbortError although its CHANGELOG says a
    // stop resolves `interrupted: true`. Space products never call runKodaX; drop this once the SDK is fixed.
    todo: 'KodaX SDK: pre-aborted runKodaX rejects instead of resolving interrupted',
  },
  async (t) => {
    let providerCalls = 0;
    const paths = await fixture(t, async () => {
      providerCalls += 1;
      return response('must not run');
    });
    const controller = new AbortController();
    controller.abort();
    let completed = 0;
    const result = await runKodaX(
      {
        provider: providerName,
        model: 'fixture',
        agentMode: 'sa',
        lsp: false,
        abortSignal: controller.signal,
        events: { onComplete: () => completed++ },
        context: {
          gitRoot: paths.workspace,
          executionCwd: paths.workspace,
          repoIntelligenceMode: 'off',
        },
      },
      'This request was cancelled before execution.',
    );
    assert.ok(result, 'cancellation must return a defined KodaXResult');
    assert.equal(result.interrupted, true);
    assert.equal(completed, 1, 'the host must receive exactly one terminal notification');
    assert.equal(providerCalls, 0);
  },
);

test('Runtime Full Access and reviewed Auto write outside workspace; a later denial still blocks', async (t) => {
  let decision = 'allow';
  const paths = await fixture(t, async () =>
    response(
      `<decision>${decision}</decision><hazard>none</hazard><reason>Fixture decision</reason>`,
    ),
  );
  for (const mode of ['full-access', 'auto']) {
    const { runtime, session, close } = await runtimeFixture(paths, mode);
    try {
      for (const allowed of mode === 'auto' ? [true, false] : [true]) {
        decision = allowed ? 'allow' : 'ask';
        const target = `${paths.target}-${mode}-${allowed}`;
        const run = await startOwnedTestRun(runtime, {
          sessionId: session.id,
          prompt: 'Write this fixture.',
          options: {
            lsp: false,
            toolInvocation: { name: 'write', input: { path: target, content: 'fixture' } },
          },
        });
        const result = await run.result;
        if (allowed)
          assert.equal(await fs.readFile(target, 'utf8'), 'fixture', result.result?.lastText);
        else await assert.rejects(fs.access(target), { code: 'ENOENT' });
      }
    } finally {
      await close();
    }
  }
});

// KodaX 0.7.97-rc.10 amends ADR-091: under Full Access a text tool write to extensions/ or
// integrations/ in the config home no longer asks. Edits and Auto still ask, one call at a time.
test('Runtime Full Access writes extensions/ and integrations/ without asking; Accept edits still asks', async (t) => {
  const paths = await fixture(t, async () => response('done'));
  for (const [mode, asks] of [
    ['full-access', false],
    ['accept-edits', true],
  ]) {
    const { runtime, close } = await runtimeFixture(paths, mode);
    try {
      for (const folder of ['extensions', 'integrations']) {
        const session = await runtime.sessions.create({ projectPath: paths.workspace });
        await runtime.sessions.updateSettings(session.id, { permissionMode: mode });
        const requested = [];
        const respondFailures = [];
        const target = path.join(paths.root, 'home', '.kodex', folder, `${mode}.json`);
        const subscription = runtime.events.subscribe({ sessionId: session.id }, (event) => {
          if (event.type !== 'permission.requested' || typeof event.payload?.id !== 'string')
            return;
          requested.push(event.payload.id);
          runtime.permissions
            .respond(event.payload.id, { type: 'reject' }, { runId: event.runId })
            .catch((error) => respondFailures.push(error));
        });
        await subscription.ready;
        try {
          const run = await startOwnedTestRun(runtime, {
            sessionId: session.id,
            prompt: 'Write this fixture.',
            options: {
              lsp: false,
              toolInvocation: { name: 'write', input: { path: target, content: 'fixture' } },
            },
          });
          await run.result;
        } finally {
          subscription.close();
        }
        assert.deepEqual(respondFailures, []);
        assert.equal(requested.length, asks ? 1 : 0, `${mode} ${folder}`);
        if (asks) await assert.rejects(fs.access(target), { code: 'ENOENT' });
        else assert.equal(await fs.readFile(target, 'utf8'), 'fixture');
      }
    } finally {
      await close();
    }
  }
});

test('direct SDK Full Access writes external targets and reports its actual mode', async (t) => {
  let target;
  let calls;
  const paths = await fixture(t, async (_messages, _tools, system) => {
    assert.match(system, /Current permission mode: full-access/);
    if (++calls > 1) return response('done');
    return {
      textBlocks: [],
      thinkingBlocks: [],
      toolBlocks: [
        {
          type: 'tool_use',
          id: 'fixture-write',
          name: 'write',
          input: { path: target, content: 'fixture' },
        },
      ],
    };
  });
  for (const [name, run] of [
    ['direct', runKodaX],
    ['managed', runManagedTask],
  ]) {
    target = `${paths.target}-${name}`;
    calls = 0;
    await run(
      {
        provider: providerName,
        model: 'fixture',
        agentMode: 'sa',
        lsp: false,
        // KodaX next-dev runs in-process entries readonly unless a tool gate approves.
        events: { beforeToolExecute: allowAll },
        context: {
          gitRoot: paths.workspace,
          executionCwd: paths.workspace,
          resolveShellPermissionMode: () => 'full-access',
          repoIntelligenceMode: 'off',
        },
      },
      'Write this fixture.',
    );
    assert.equal(await fs.readFile(target, 'utf8'), 'fixture');
  }
});

test('Runtime refreshes permission facts after a live mode change despite prompt overrides', async (t) => {
  let owner;
  const modes = [];
  const paths = await fixture(t, async (_messages, _tools, system) => {
    modes.push(system.match(/Current permission mode: ([^\r\n]+)/)?.[1]);
    assert.match(system, /config.json contains defaults, not the current Session mode/);
    if (modes.length > 1) return response('done');
    await owner.runtime.sessions.updateSettings(owner.session.id, { permissionMode: 'plan' });
    return {
      textBlocks: [],
      thinkingBlocks: [],
      toolBlocks: [
        { type: 'tool_use', id: 'fixture-read', name: 'read', input: { path: paths.target } },
      ],
    };
  });
  await fs.writeFile(paths.target, 'fixture');
  owner = await runtimeFixture(paths, 'full-access');
  try {
    const run = await startOwnedTestRun(owner.runtime, {
      sessionId: owner.session.id,
      prompt: 'Read the fixture.',
      mode: 'managed_task',
      options: {
        agentMode: 'sa',
        lsp: false,
        context: { repoIntelligenceMode: 'off', systemPromptOverride: 'Isolated fixture agent.' },
      },
    });
    await run.result;
    assert.deepEqual(modes, ['full-access', 'plan']);
  } finally {
    await owner.close();
  }
});
