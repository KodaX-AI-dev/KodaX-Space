// builtin slash command handlers — FEATURE_031.
//
// 覆盖：
//   /mode + 错误参数 + 未知 session
//   /provider + 未知 providerId
//   /reasoning + 错误参数
//   /clear + 未知 session
//   /help 列出全部命令
//   未注册命令名 → unknown
//   handler throw → 错误信息回 renderer

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { kodaxHost } from '../kodax/host.js';
import { setUserConfigImpl, type KodaxUserConfigImpl } from '../kodax/user-config.js';
import { setRendererTarget } from '../ipc/push.js';
import {
  _resetSlashRegistryForTesting,
  getSlashHandler,
  listSlashCommands,
  registerSlash,
} from '../slash/registry.js';
import { BUILTIN_SLASH_COMMANDS } from '../slash/builtin.js';
import {
  SessionRuntimeStore,
  setSessionRuntimeStoreForTesting,
} from '../kodax/session-runtime-store.js';
import { runtimeHostAdapter } from '../kodax/runtime-host-adapter.js';
import { memoryNotesService } from '../memory/memory-service.js';
import { installSessionStoreMock } from './_helpers/session-store-mock.js';

let captured: Array<{ channel: string; payload: unknown }>;
let tempProjectRoots: string[];
let originalKodaxHome: string | undefined;
let runtimeDir = '';
let runtimeStore: SessionRuntimeStore;

beforeEach(async () => {
  captured = [];
  tempProjectRoots = [];
  originalKodaxHome = process.env.KODAX_HOME;
  runtimeDir = await mkdtemp(path.join(os.tmpdir(), 'kodax-slash-runtime-'));
  runtimeStore = new SessionRuntimeStore(runtimeDir);
  setSessionRuntimeStoreForTesting(runtimeStore);
  setRendererTarget(
    () =>
      ({
        send: (channel: string, payload: unknown) => captured.push({ channel, payload }),
        isDestroyed: () => false,
      }) as unknown as Electron.WebContents,
  );
  await kodaxHost.disposeAll();
  _resetSlashRegistryForTesting();
  for (const cmd of BUILTIN_SLASH_COMMANDS) {
    registerSlash(cmd);
  }
});

afterEach(async () => {
  setRendererTarget(() => null);
  setUserConfigImpl(null);
  setSessionRuntimeStoreForTesting(null);
  await kodaxHost.disposeAll();
  if (originalKodaxHome === undefined) delete process.env.KODAX_HOME;
  else process.env.KODAX_HOME = originalKodaxHome;
  await Promise.all(tempProjectRoots.map((dir) => rm(dir, { recursive: true, force: true })));
  await rm(runtimeDir, { recursive: true, force: true }).catch(() => {});
  tempProjectRoots = [];
  _resetSlashRegistryForTesting();
});

async function runCmd(name: string, sessionId: string, args: string[] = []) {
  const handler = getSlashHandler(name);
  assert.ok(handler, `handler /${name} should be registered`);
  return handler!.handler({ sessionId, args });
}

test('/help describes the supported turn selector and token-only cost report', async () => {
  const fork = await runCmd('help', 'help-only', ['fork']);
  const rewind = await runCmd('help', 'help-only', ['rewind']);
  const cost = await runCmd('help', 'help-only', ['cost']);
  assert.match(fork.message ?? '', /\/fork \[turn\]/);
  assert.match(rewind.message ?? '', /\/rewind \[turn\]/);
  assert.doesNotMatch(`${fork.message}\n${rewind.message}`, /entry-id|label/);
  assert.match(cost.message ?? '', /token usage \(no monetary estimate\)/);
});

test('/help lists only actionable repo, review and lineage options', async () => {
  const repo = await runCmd('help', 'help-only', ['ri']);
  assert.match(repo.message ?? '', /\/repointel \[status\|warm\]/);
  for (const command of ['review', 'tree']) {
    const usage = await runCmd('help', 'help-only', [command]);
    assert.equal(usage.ok, true);
    assert.doesNotMatch(usage.message ?? '', /--workflow|sha <hash>|entry-id|label/);
  }
});

test('/help goal explains changing and clearing a budget and resuming with a new one', async () => {
  const usage = await runCmd('help', 'help-only', ['goal']);
  assert.match(usage.message ?? '', /update .*--tokens N\|none/);
  assert.match(usage.message ?? '', /resume \[--tokens N\]/);
});

function effectiveRuntimeConfig(
  values: Readonly<Record<string, unknown>>,
  source: 'runtime_override' | 'environment' | 'persisted' | 'unset' = 'persisted',
  applied: boolean | Readonly<Record<string, boolean>> = true,
) {
  return {
    schemaVersion: 1 as const,
    capturedAt: '2026-08-29T00:00:00.000Z',
    persistedConfig: { state: 'loaded' as const },
    entries: Object.fromEntries(
      Object.entries(values).map(([key, value]) => [
        key,
        {
          present: true,
          applied: typeof applied === 'boolean' ? applied : (applied[key] ?? true),
          source,
          priority: 1,
          value,
        },
      ]),
    ),
    credentials: {},
  };
}

function mockUserConfig(config: Record<string, unknown>): void {
  const impl: KodaxUserConfigImpl = {
    loadConfig: (() => config) as never,
    registerCustomProviders: (() => undefined) as never,
  };
  setUserConfigImpl(impl);
}

async function createProjectSession(): Promise<{
  readonly sessionId: string;
  readonly projectRoot: string;
}> {
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), 'kodax-space-slash-'));
  tempProjectRoots.push(projectRoot);
  process.env.KODAX_HOME = path.join(projectRoot, '.kodax-home');
  const { sessionId } = kodaxHost.createSession({
    projectRoot,
    provider: 'anthropic',
    surface: 'partner',
  });
  return { sessionId, projectRoot };
}

test('listSlashCommands returns all builtin commands in alpha order', () => {
  const cmds = listSlashCommands().map((c) => c.name);
  // 持续随 KodaX SDK 暴露新命令而增长——做集合包含断言，而不锁死完整数量
  // 避免每次加新内置命令都得改这个测试
  const required = new Set([
    'work-mode',
    'auto',
    'clear',
    'compact',
    'copy',
    'cost',
    'delete',
    'doctor',
    'exit',
    'extensions',
    'fallback',
    'fork',
    'goal',
    'help',
    'history',
    'load',
    'mcp',
    'memory',
    'mode',
    'model',
    'new',
    'paste',
    'provider',
    'reasoning',
    'recover',
    'reload',
    'repointel',
    'review',
    'rewind',
    'save',
    'sessions',
    'skill',
    'skills',
    'stall-log',
    'status',
    'thinking',
    'workflow',
  ]);
  const sorted = cmds.slice().sort();
  for (const r of required) {
    assert.ok(sorted.includes(r), `builtin command /${r} should be registered`);
  }
  // 排序正确性仍校验
  assert.deepEqual(sorted, [...cmds].sort());
  assert.equal(cmds.includes('agent-mode'), false);
  // KodaX removed automatic Skill learning (ADR-085), so /learn is not offered.
  assert.equal(getSlashHandler('learn'), undefined);
  assert.equal(typeof getSlashHandler('agent-mode')?.handler, 'function');
});

test('retired verifier logging is absent from the Space command catalog and help', async () => {
  assert.equal(getSlashHandler('verifier-log'), undefined);
  assert.equal(
    listSlashCommands().some((command) => command.name === 'verifier-log'),
    false,
  );
  const help = await runCmd('help', 'unused-session');
  assert.doesNotMatch(help.message ?? '', /verifier-log/);
  assert.ok(getSlashHandler('stall-log'));
});

test('/fallback reads and patches the selected Coder daemon config', async (t) => {
  const originalOverride = process.env.KODAX_FALLBACK_PROVIDERS;
  delete process.env.KODAX_FALLBACK_PROVIDERS;
  const adapter = runtimeHostAdapter as unknown as {
    readEffectiveRuntimeConfig(): Promise<unknown>;
    patchRuntimeConfig(patch: Record<string, unknown>): Promise<unknown>;
  };
  const originals = {
    readEffectiveRuntimeConfig: adapter.readEffectiveRuntimeConfig,
    patchRuntimeConfig: adapter.patchRuntimeConfig,
  };
  const patches: Record<string, unknown>[] = [];
  adapter.readEffectiveRuntimeConfig = async () =>
    effectiveRuntimeConfig({ fallbackProviders: 'old-provider,second-provider' }, 'environment');
  adapter.patchRuntimeConfig = async (patch) => {
    patches.push(patch);
    return {};
  };
  t.after(() => {
    Object.assign(adapter, originals);
    if (originalOverride === undefined) delete process.env.KODAX_FALLBACK_PROVIDERS;
    else process.env.KODAX_FALLBACK_PROVIDERS = originalOverride;
  });

  const { sessionId } = kodaxHost.createSession({
    projectRoot: '/r',
    provider: 'anthropic',
    surface: 'code',
  });
  const status = await runCmd('fallback', sessionId, ['status']);
  const updated = await runCmd('fallback', sessionId, ['ark-coding,kimi-code']);

  assert.match(status.message ?? '', /old-provider/);
  assert.match(status.message ?? '', /second-provider/);
  assert.match(status.message ?? '', /effective Runtime source: environment/i);
  assert.equal(updated.ok, true);
  assert.deepEqual(patches, [{ fallbackProviders: ['ark-coding', 'kimi-code'] }]);
});

test('/fallback does not infer shared daemon state from the Electron environment', async (t) => {
  const originalOverride = process.env.KODAX_FALLBACK_PROVIDERS;
  process.env.KODAX_FALLBACK_PROVIDERS = 'env-provider';
  const adapter = runtimeHostAdapter as unknown as {
    readEffectiveRuntimeConfig(): Promise<unknown>;
    patchRuntimeConfig(patch: Record<string, unknown>): Promise<unknown>;
  };
  const originals = {
    readEffectiveRuntimeConfig: adapter.readEffectiveRuntimeConfig,
    patchRuntimeConfig: adapter.patchRuntimeConfig,
  };
  const patches: Record<string, unknown>[] = [];
  adapter.readEffectiveRuntimeConfig = async () =>
    effectiveRuntimeConfig({ fallbackProviders: ['config-provider'] }, 'persisted', false);
  adapter.patchRuntimeConfig = async (patch) => {
    patches.push(patch);
    return {};
  };
  t.after(() => {
    Object.assign(adapter, originals);
    if (originalOverride === undefined) delete process.env.KODAX_FALLBACK_PROVIDERS;
    else process.env.KODAX_FALLBACK_PROVIDERS = originalOverride;
  });

  const { sessionId } = kodaxHost.createSession({
    projectRoot: '/r',
    provider: 'anthropic',
    surface: 'code',
  });
  const status = await runCmd('fallback', sessionId, ['status']);
  const update = await runCmd('fallback', sessionId, ['ark-coding']);

  assert.doesNotMatch(status.message ?? '', /env-provider/);
  assert.doesNotMatch(status.message ?? '', /config-provider/);
  assert.match(status.message ?? '', /effective Runtime source: persisted \(not applied\)/i);
  assert.equal(update.ok, true);
  assert.match(update.message ?? '', /saved/i);
  assert.deepEqual(patches, [{ fallbackProviders: ['ark-coding'] }]);
});

test('daemon observability slash commands patch Runtime config instead of Electron env', async (t) => {
  const originalStallOverride = process.env.KODAX_STALL_LOG;
  delete process.env.KODAX_STALL_LOG;
  const adapter = runtimeHostAdapter as unknown as {
    readEffectiveRuntimeConfig(): Promise<unknown>;
    patchRuntimeConfig(patch: Record<string, unknown>): Promise<unknown>;
  };
  const originals = {
    readEffectiveRuntimeConfig: adapter.readEffectiveRuntimeConfig,
    patchRuntimeConfig: adapter.patchRuntimeConfig,
  };
  const patches: Record<string, unknown>[] = [];
  adapter.readEffectiveRuntimeConfig = async () => effectiveRuntimeConfig({ stallLog: false });
  adapter.patchRuntimeConfig = async (patch) => {
    patches.push(patch);
    return {};
  };
  t.after(() => {
    Object.assign(adapter, originals);
    if (originalStallOverride === undefined) delete process.env.KODAX_STALL_LOG;
    else process.env.KODAX_STALL_LOG = originalStallOverride;
  });

  const { sessionId } = kodaxHost.createSession({
    projectRoot: '/r',
    provider: 'anthropic',
    surface: 'code',
  });
  assert.match((await runCmd('stall-log', sessionId)).message ?? '', /off/);
  await runCmd('stall-log', sessionId, ['on']);

  assert.deepEqual(patches, [{ stallLog: true }]);
});

test('daemon observability commands do not infer shared daemon state from Electron env', async (t) => {
  const originalStallOverride = process.env.KODAX_STALL_LOG;
  process.env.KODAX_STALL_LOG = '0';
  const adapter = runtimeHostAdapter as unknown as {
    readEffectiveRuntimeConfig(): Promise<unknown>;
    patchRuntimeConfig(patch: Record<string, unknown>): Promise<unknown>;
  };
  const originals = {
    readEffectiveRuntimeConfig: adapter.readEffectiveRuntimeConfig,
    patchRuntimeConfig: adapter.patchRuntimeConfig,
  };
  const patches: Record<string, unknown>[] = [];
  adapter.readEffectiveRuntimeConfig = async () =>
    effectiveRuntimeConfig({ stallLog: '1' }, 'environment', {
      stallLog: true,
    });
  adapter.patchRuntimeConfig = async (patch) => {
    patches.push(patch);
    return {};
  };
  t.after(() => {
    Object.assign(adapter, originals);
    if (originalStallOverride === undefined) delete process.env.KODAX_STALL_LOG;
    else process.env.KODAX_STALL_LOG = originalStallOverride;
  });

  const { sessionId } = kodaxHost.createSession({
    projectRoot: '/r',
    provider: 'anthropic',
    surface: 'code',
  });
  assert.match((await runCmd('stall-log', sessionId)).message ?? '', /log: on/i);
  assert.match(
    (await runCmd('stall-log', sessionId)).message ?? '',
    /effective Runtime source: environment/i,
  );
  assert.equal((await runCmd('stall-log', sessionId, ['on'])).ok, true);
  assert.deepEqual(patches, [{ stallLog: true }]);
});

test('Partner configuration uses the same shared Host without changing Electron defaults', async (t) => {
  const originalFallback = process.env.KODAX_FALLBACK_PROVIDERS;
  const originalStall = process.env.KODAX_STALL_LOG;
  process.env.KODAX_FALLBACK_PROVIDERS = 'partner-old';
  process.env.KODAX_STALL_LOG = '1';
  const adapter = runtimeHostAdapter as unknown as {
    readEffectiveRuntimeConfig(): Promise<unknown>;
    patchRuntimeConfig(patch: Record<string, unknown>): Promise<unknown>;
  };
  const originals = {
    readEffectiveRuntimeConfig: adapter.readEffectiveRuntimeConfig,
    patchRuntimeConfig: adapter.patchRuntimeConfig,
  };
  const patches: Record<string, unknown>[] = [];
  adapter.readEffectiveRuntimeConfig = async () =>
    effectiveRuntimeConfig(
      { fallbackProviders: ['host-selected'], stallLog: true },
      'persisted',
      true,
    );
  adapter.patchRuntimeConfig = async (patch) => {
    patches.push(patch);
    return {};
  };
  t.after(() => {
    Object.assign(adapter, originals);
    if (originalFallback === undefined) delete process.env.KODAX_FALLBACK_PROVIDERS;
    else process.env.KODAX_FALLBACK_PROVIDERS = originalFallback;
    if (originalStall === undefined) delete process.env.KODAX_STALL_LOG;
    else process.env.KODAX_STALL_LOG = originalStall;
  });
  const { sessionId } = kodaxHost.createSession({
    projectRoot: '/r',
    provider: 'anthropic',
    surface: 'partner',
  });

  const fallbackStatus = await runCmd('fallback', sessionId, ['status']);
  const fallbackUpdate = await runCmd('fallback', sessionId, ['partner-new']);
  const stallUpdate = await runCmd('stall-log', sessionId, ['off']);

  assert.match(fallbackStatus.message ?? '', /host-selected/);
  assert.match(fallbackUpdate.message ?? '', /saved/i);
  assert.equal(stallUpdate.ok, true);
  assert.equal(process.env.KODAX_FALLBACK_PROVIDERS, 'partner-old');
  assert.deepEqual(patches, [{ fallbackProviders: ['partner-new'] }, { stallLog: false }]);
  assert.equal(process.env.KODAX_STALL_LOG, '1');
});

test('/mode full-access switches to the canonical direct-host profile', async () => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
  });
  const result = await runCmd('mode', sessionId, ['full-access']);
  assert.equal(result.ok, true);
  assert.equal(kodaxHost.get(sessionId)?.permissionMode, 'full-access');
  assert.equal((await runtimeStore.read(sessionId))?.permissionMode, 'full-access');
});

test('/mode rolls back the in-memory change when runtime metadata cannot be persisted', async () => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: '/r',
    provider: 'anthropic',
  });
  const runtimePath = path.join(runtimeDir, `${sessionId}.json`);
  const malformed = Buffer.from('{preserve malformed runtime state', 'utf-8');
  await writeFile(runtimePath, malformed);

  const result = await runCmd('mode', sessionId, ['plan']);

  assert.equal(result.ok, false);
  assert.match(result.message ?? '', /could not be persisted; change was rolled back/);
  assert.equal(kodaxHost.get(sessionId)?.permissionMode, 'accept-edits');
  assert.deepEqual(await readFile(runtimePath), malformed);
});

test('/mode with no args returns usage', async () => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
  });
  const result = await runCmd('mode', sessionId);
  assert.equal(result.ok, true);
  assert.ok(result.message?.includes('Usage:'));
});

test('/mode with unknown enum value returns valid-list message', async () => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
  });
  const result = await runCmd('mode', sessionId, ['turbo']);
  assert.equal(result.ok, false);
  assert.ok(result.message?.includes('plan'));
  assert.ok(result.message?.includes('accept-edits'));
  assert.ok(result.message?.includes('auto'));
  assert.ok(result.message?.includes('full-access'));
});

test('/mode on unknown session returns false', async () => {
  const result = await runCmd('mode', 's_nope', ['plan']);
  assert.equal(result.ok, false);
  assert.ok(result.message?.includes('session not found'));
});

test('/reasoning quick switches reasoning mode', async () => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
  });
  const result = await runCmd('reasoning', sessionId, ['quick']);
  assert.equal(result.ok, true);
  assert.equal(kodaxHost.get(sessionId)?.reasoningMode, 'quick');
});

test('/reasoning canonicalizes an SDK/provider effort token', async () => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
  });
  const result = await runCmd('reasoning', sessionId, [' ULTRA ']);
  assert.equal(result.ok, true);
  assert.equal(kodaxHost.get(sessionId)?.reasoningMode, 'ultra');
  assert.equal((await runtimeStore.read(sessionId))?.reasoningMode, 'ultra');
  assert.match(result.message ?? '', /reasoning -> ultra/);
});

test('/provider with unknown id rejects (catalog gate)', async () => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
  });
  const result = await runCmd('provider', sessionId, ['nonsense-provider']);
  assert.equal(result.ok, false);
  assert.ok(result.message?.includes('unknown'));
});

test('/provider accepts custom provider from KodaX config.json', async () => {
  mockUserConfig({
    customProviders: [
      {
        name: 'newapi-anthropic',
        protocol: 'anthropic',
        baseUrl: 'https://llm.example.com/v1',
        apiKeyEnv: 'NEWAPI_API_KEY',
        model: 'claude-sonnet-4-6',
      },
    ],
  });
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
  });

  const result = await runCmd('provider', sessionId, ['newapi-anthropic']);
  assert.equal(result.ok, true);
  assert.equal(kodaxHost.get(sessionId)?.provider, 'newapi-anthropic');
  assert.equal(kodaxHost.get(sessionId)?.model, 'claude-sonnet-4-6');
  assert.equal((await runtimeStore.read(sessionId))?.model, 'claude-sonnet-4-6');
});

test('/clear continues in a new session like the KodaX CLI', async () => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
  });
  // The Host Product view cannot be wiped, so clearing moves to a fresh session.
  const result = await runCmd('clear', sessionId);
  assert.equal(result.ok, true);
  assert.equal(result.message, '__action__:new-session');
});

test('/clear on unknown session returns false', async () => {
  const result = await runCmd('clear', 's_nope');
  assert.equal(result.ok, false);
});

test('/help returns echo=true with command list', async () => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
  });
  const result = await runCmd('help', sessionId);
  assert.equal(result.ok, true);
  assert.equal(result.echo, true);
  assert.ok(result.message?.includes('/mode'));
  assert.ok(result.message?.includes('/auto'));
});

test('/help supports command topics and aliases', async () => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
  });
  const result = await runCmd('help', sessionId, ['model']);
  assert.equal(result.ok, true);
  assert.equal(result.echo, true);
  assert.ok(result.message?.includes('/model'));
  assert.ok(result.message?.includes('/m'));
});

test('KodaX-compatible aliases resolve to canonical handlers', () => {
  const aliases: Array<[string, string]> = [
    ['m', 'model'],
    ['am', 'agent-mode'],
    ['a', 'auto'],
    ['reason', 'reasoning'],
    ['think', 'thinking'],
    ['t', 'thinking'],
    ['h', 'help'],
    ['?', 'help'],
    ['ri', 'repointel'],
    ['resume', 'load'],
    ['ls', 'sessions'],
    ['list', 'sessions'],
    ['rm', 'delete'],
    ['del', 'delete'],
    ['ext', 'extensions'],
    ['q', 'exit'],
    ['bye', 'exit'],
  ];
  for (const [alias, canonical] of aliases) {
    assert.equal(
      getSlashHandler(alias)?.name,
      canonical,
      `/${alias} should resolve to /${canonical}`,
    );
  }
});

test('/model sets model override on session (v0.7.42 SDK wired)', async () => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
  });
  const result = await runCmd('model', sessionId, ['claude-opus-4-7']);
  assert.equal(result.ok, true);
  assert.ok(result.message?.includes('claude-opus-4-7'));
  assert.equal(kodaxHost.get(sessionId)?.model, 'claude-opus-4-7');
});

test('/model default clears the override', async () => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
  });
  await runCmd('model', sessionId, ['claude-opus-4-7']);
  assert.equal((await runtimeStore.read(sessionId))?.model, 'claude-opus-4-7');
  const result = await runCmd('model', sessionId, ['default']);
  assert.equal(result.ok, true);
  assert.equal(kodaxHost.get(sessionId)?.model, undefined);
  assert.equal((await runtimeStore.read(sessionId))?.model, undefined);
});

test('/model default clears the persisted real-provider override for the Host to resolve', async () => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
    model: 'claude-opus-4-7',
  });
  const result = await runCmd('model', sessionId, ['default']);
  assert.equal(result.ok, true);
  assert.equal(kodaxHost.get(sessionId)?.model, undefined);
  assert.equal((await runtimeStore.read(sessionId))?.model, undefined);
});

test('/model default remains cleared when Main resumes the persisted Session', async (t) => {
  const persisted = installSessionStoreMock();
  t.after(() => persisted.reset());
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\project',
    provider: 'anthropic',
    model: 'claude-opus-4-7',
  });
  persisted.seedTagged(sessionId, 'C:\\tmp\\project', 'code');
  await runCmd('model', sessionId, ['default']);
  await kodaxHost.disposeAll();
  assert.equal(await kodaxHost.tryResume(sessionId), true);
  assert.equal(kodaxHost.get(sessionId)?.model, undefined);
  assert.equal((await runtimeStore.read(sessionId))?.model, undefined);
});

test('/model returns a timeline marker naming both models only when the model changes', async () => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
    model: 'claude-sonnet-4-6',
  });
  const switched = await runCmd('model', sessionId, ['claude-opus-4-7']);
  assert.deepEqual(switched.marker, {
    kind: 'model_change',
    from: { provider: 'anthropic', model: 'claude-sonnet-4-6' },
    to: { provider: 'anthropic', model: 'claude-opus-4-7' },
  });
  const unchanged = await runCmd('model', sessionId, ['claude-opus-4-7']);
  assert.equal(unchanged.ok, true);
  assert.equal(unchanged.marker, undefined);
});

test('/compact returns a compaction marker with the measured token counts', async (t) => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
  });
  t.mock.method(kodaxHost, 'requestCompact', async () => ({
    ok: true,
    compacted: true,
    tokensBefore: 142_000,
    tokensAfter: 31_000,
  }));
  const result = await runCmd('compact', sessionId);
  assert.equal(result.echo, true);
  assert.deepEqual(result.marker, {
    kind: 'compaction',
    tokensBefore: 142_000,
    tokensAfter: 31_000,
  });
});

test('/memory lists, confirms and forgets KodaX notes by scope-qualified id', async (t) => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
  });
  const base = { type: 'project' as const, used: 2, revision: 'r1' };
  const notes = [
    {
      ...base,
      id: 'build',
      scope: 'project' as const,
      status: 'active',
      description: 'Build first',
    },
    {
      ...base,
      id: 'tone',
      scope: 'user' as const,
      status: 'candidate',
      description: 'Be terse',
      why: 'Asked twice',
    },
    {
      ...base,
      id: 'tone',
      scope: 'project' as const,
      status: 'disputed',
      description: 'Be chatty',
    },
  ];
  t.mock.method(memoryNotesService, 'list', async () => ({ notes }));
  const approve = t.mock.method(memoryNotesService, 'approve', async () => ({
    note: { ...notes[1]!, status: 'active', body: '' },
  }));
  const forget = t.mock.method(memoryNotesService, 'forget', async () => ({}));
  t.mock.method(memoryNotesService, 'get', async () => ({
    note: { ...notes[0]!, body: 'Use npm run build:smoke.' },
  }));

  const listed = await runCmd('memory', sessionId, []);
  assert.match(listed.message ?? '', /project notes:\n {2}build {2}Build first\n {2}1 unconfirmed/);
  const candidates = await runCmd('memory', sessionId, ['candidates']);
  assert.match(candidates.message ?? '', /user:tone \[candidate\]/);
  assert.match(candidates.message ?? '', /why: Asked twice/);
  const ambiguous = await runCmd('memory', sessionId, ['approve', 'tone']);
  assert.equal(ambiguous.ok, false);
  assert.match(ambiguous.message ?? '', /use project:tone or user:tone/);
  const approved = await runCmd('memory', sessionId, ['approve', 'user:tone']);
  assert.equal(approved.ok, true);
  assert.deepEqual(approve.mock.calls[0]?.arguments[0], {
    sessionId,
    scope: 'user',
    id: 'tone',
    ifRevision: 'r1',
  });
  const already = await runCmd('memory', sessionId, ['approve', 'build']);
  assert.match(already.message ?? '', /already active/);
  assert.equal(approve.mock.callCount(), 1);
  await runCmd('memory', sessionId, ['forget', 'project:tone']);
  assert.equal(forget.mock.calls[0]?.arguments[0]?.scope, 'project');
  const shown = await runCmd('memory', sessionId, ['show', 'build']);
  assert.match(shown.message ?? '', /read 2 times[\s\S]*Use npm run build:smoke\./);
});

test('/model without arg returns usage', async () => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
  });
  const result = await runCmd('model', sessionId, []);
  assert.equal(result.ok, true);
  assert.ok(result.message?.includes('Usage'));
});

test('/auto alias switches permission mode to auto', async () => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
  });
  const result = await runCmd('a', sessionId);
  assert.equal(result.ok, true);
  assert.equal(kodaxHost.get(sessionId)?.permissionMode, 'auto');
});

test('/goal creates the goal on the Host and reports its objective and budget', async (t) => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
  });
  const goal = t.mock.method(runtimeHostAdapter, 'sessionGoal', async () => ({
    version: 1 as const,
    id: 'host-goal',
    objective: 'ship workflow',
    status: 'active' as const,
    tokenBudget: 100,
    tokensUsed: 0,
    timeUsedSeconds: 0,
    blockerTurnCount: 0,
    lastBlockerKind: null,
    createdAt: 1,
    updatedAt: 1,
  }));
  const created = await runCmd('goal', sessionId, ['ship', 'workflow', '--tokens', '100']);
  assert.equal(created.ok, true);
  assert.ok(created.message?.includes('ship workflow'));
  assert.ok(created.message?.includes('100'));
  assert.deepEqual(goal.mock.calls[0]?.arguments, [
    sessionId,
    { action: 'create', objective: 'ship workflow', tokenBudget: 100 },
  ]);
});

test('/goal status reads the Host objective and measured usage instead of a process-local map', async (t) => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
  });
  t.mock.method(runtimeHostAdapter, 'sessionGoal', async () => ({
    version: 1 as const,
    id: 'host-goal',
    objective: 'Persisted Host goal',
    status: 'active' as const,
    tokenBudget: 100,
    tokensUsed: 73,
    timeUsedSeconds: 2,
    blockerTurnCount: 0,
    lastBlockerKind: null,
    createdAt: 1,
    updatedAt: 2,
  }));
  const status = await runCmd('goal', sessionId, ['status']);
  assert.equal(status.ok, true);
  assert.match(status.message ?? '', /Persisted Host goal/);
  assert.match(status.message ?? '', /Tokens used: 73/);
});

test('/goal update revises the active goal in place and clears tokenBudget with --tokens none', async (t) => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
  });
  const goal = t.mock.method(runtimeHostAdapter, 'sessionGoal', async () => ({
    version: 1 as const,
    id: 'host-goal',
    objective: 'refined objective',
    status: 'paused' as const,
    tokenBudget: null,
    tokensUsed: 73,
    timeUsedSeconds: 2,
    blockerTurnCount: 0,
    lastBlockerKind: null,
    createdAt: 1,
    updatedAt: 3,
  }));
  const updated = await runCmd('goal', sessionId, [
    'update',
    'refined',
    'objective',
    '--tokens',
    'none',
  ]);
  assert.equal(updated.ok, true);
  assert.match(updated.message ?? '', /refined objective/);
  assert.match(updated.message ?? '', /Token budget: none/);
  assert.deepEqual(goal.mock.calls[0]?.arguments, [
    sessionId,
    { action: 'update', objective: 'refined objective', tokenBudget: null },
  ]);

  const missing = await runCmd('goal', sessionId, ['update']);
  assert.equal(missing.ok, false);
  assert.match(missing.message ?? '', /objective or --tokens is required/);
});

test('/goal resume accepts a new budget and rejects objective changes and budget removal', async (t) => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
  });
  const goal = t.mock.method(runtimeHostAdapter, 'sessionGoal', async () => null);
  assert.equal((await runCmd('goal', sessionId, ['resume', '--tokens=100'])).ok, true);
  assert.equal((await runCmd('goal', sessionId, ['resume', 'new objective'])).ok, false);
  assert.equal((await runCmd('goal', sessionId, ['resume', '--tokens', 'none'])).ok, false);
  assert.equal(goal.mock.callCount(), 1);
  assert.deepEqual(goal.mock.calls[0]?.arguments, [
    sessionId,
    { action: 'resume', tokenBudget: 100 },
  ]);
});

test('/model default clears the override instead of pinning the current provider default', async () => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
  });
  kodaxHost.setModel(sessionId, 'explicit-model');
  const result = await runCmd('model', sessionId, ['default']);
  assert.equal(result.ok, true);
  assert.equal(kodaxHost.get(sessionId)?.model, undefined);
});

test('/load, /delete, /mcp return renderer actions where appropriate', async () => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
  });
  assert.equal((await runCmd('load', sessionId)).message, '__action__:list-sessions');
  assert.equal((await runCmd('load', sessionId, ['s_123'])).message, '__action__:load-session');
  assert.equal((await runCmd('delete', sessionId, ['s_123'])).message, '__action__:delete-session');
  assert.equal((await runCmd('mcp', sessionId, ['refresh'])).message, '__action__:show-mcp');
  assert.equal((await runCmd('mcp', sessionId, ['wat'])).ok, false);
});

test('/thinking on sets thinking=true on session', async () => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
  });
  const result = await runCmd('thinking', sessionId, ['on']);
  assert.equal(result.ok, true);
  assert.equal(kodaxHost.get(sessionId)?.thinking, true);
  assert.equal((await runtimeStore.read(sessionId))?.thinking, true);
});

test('/thinking off sets thinking=false on session', async () => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
  });
  const result = await runCmd('thinking', sessionId, ['off']);
  assert.equal(result.ok, true);
  assert.equal(kodaxHost.get(sessionId)?.thinking, false);
});

test('/thinking accepts and canonicalizes custom SDK efforts', async () => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
  });
  const result = await runCmd('thinking', sessionId, ['ULTRA']);
  assert.equal(result.ok, true);
  assert.equal(kodaxHost.get(sessionId)?.reasoningMode, 'ultra');
  assert.match(result.message ?? '', /reasoning -> ultra/);
});

test('/agent-mode rejects retired AMAW inputs with a migration hint', async () => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
  });
  const result = await runCmd('agent-mode', sessionId, ['amaw']);
  assert.equal(result.ok, false);
  assert.match(result.message ?? '', /retired.*0\.7\.72.*use AMA/i);
  assert.equal(kodaxHost.get(sessionId)?.agentMode, 'ama');

  const alias = await runCmd('agent-mode', sessionId, ['ama-workflow']);
  assert.equal(alias.ok, false);
  assert.match(alias.message ?? '', /retired.*0\.7\.72.*use AMA/i);
  assert.equal(kodaxHost.get(sessionId)?.agentMode, 'ama');
});

test('/agent-mode keeps legacy toggle on AMA and rejects retired SA', async () => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
  });
  assert.equal(kodaxHost.get(sessionId)?.agentMode, 'ama');
  assert.equal((await runCmd('agent-mode', sessionId, ['toggle'])).ok, true);
  assert.equal(kodaxHost.get(sessionId)?.agentMode, 'ama');
  const retired = await runCmd('agent-mode', sessionId, ['sa']);
  assert.equal(retired.ok, false);
  assert.match(retired.message ?? '', /SA.*retired.*use AMA/);
  assert.equal((await runCmd('agent-mode', sessionId, ['toggle'])).ok, true);
  assert.equal(kodaxHost.get(sessionId)?.agentMode, 'ama');
});

test('/extensions sdk reports SDK extension discovery without loading by default', async () => {
  const { sessionId } = await createProjectSession();

  const result = await runCmd('extensions', sessionId, ['sdk']);

  assert.equal(result.ok, true);
  assert.equal(result.echo, true);
  assert.ok(result.message?.includes('SDK extension discovery'));
  assert.ok(result.message?.includes('Runtime: inactive'));
});

test('/recover candidate uses SDK recovery classifier', async () => {
  const { sessionId } = await createProjectSession();

  const result = await runCmd('recover', sessionId, ['candidate', '8', 'context length exceeded']);

  assert.equal(result.ok, true);
  assert.equal(result.echo, true);
  assert.ok(result.message?.includes('Recovery candidate:'));
});
test('/workflow runs works before workflow manager init', async () => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
  });
  const result = await runCmd('workflow', sessionId, ['runs']);
  assert.equal(result.ok, true);
  assert.equal(result.echo, true);
  assert.ok(result.message?.includes('No workflow runs'));
});

test('/workflow help offers single-use execution without persistence management', async () => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
  });
  const result = await runCmd('workflow', sessionId, ['help']);
  assert.equal(result.ok, true);
  for (const command of ['delete', 'prune', 'rerun', 'revise', 'save', 'rename'])
    assert.ok(!result.message?.includes(`/workflow ${command}`));
  assert.ok(result.message?.includes('/workflow create'));
});

test('/workflow management refuses to mutate retained definitions and history', async () => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
  });
  const result = await runCmd('workflow', sessionId, ['prune', '--dry-run']);
  assert.equal(result.ok, false);
  assert.match(result.message ?? '', /single-use/);
});

test('/workflow create without request returns usage', async () => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
  });
  const result = await runCmd('workflow', sessionId, ['create']);
  assert.equal(result.ok, false);
  assert.ok(result.message?.includes('Usage: /workflow create'));
});

test('/model on unknown session returns session_not_found', async () => {
  const result = await runCmd('model', 's_does_not_exist', ['some-model']);
  assert.equal(result.ok, false);
  assert.ok(result.message?.includes('session not found'));
});

test('/thinking on unknown session returns session_not_found', async () => {
  const result = await runCmd('thinking', 's_does_not_exist', ['on']);
  assert.equal(result.ok, false);
  assert.ok(result.message?.includes('session not found'));
});

test('/thinking with an unsafe effort token returns Usage', async () => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: 'C:\\tmp\\proj',
    provider: 'anthropic',
  });
  const result = await runCmd('thinking', sessionId, ['../max']);
  assert.equal(result.ok, false);
  assert.ok(result.message?.includes('SDK effort'));
});

test('unknown command name → getSlashHandler returns undefined', () => {
  const handler = getSlashHandler('nonexistent');
  assert.equal(handler, undefined);
});
