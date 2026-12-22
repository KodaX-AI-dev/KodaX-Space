import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import type { KodaXHostClient } from '@kodax-ai/kodax/client';

import { RuntimeHostAdapter } from '../kodax/runtime-host-adapter.js';
import { setSessionStoreImpl, type SessionStoreImpl } from '../kodax/session-store.js';
import { WikiRegistryStore } from '../wiki/registry-store.js';
import { WikiSessionSyncCoordinator } from '../wiki/session-sync.js';

const HOST_METHODS = [
  'host.get',
  'host.preflight',
  'session.list',
  'session.get',
  'session.create',
  'session.settings.get',
  'session.settings.update',
  'session.policy.update',
  'session.cancel',
  'input.submit',
  'input.get',
  'input.withdraw',
  'run.get',
  'run.list',
  'run.wait',
  'run.stop',
  'run.startTool',
  'interaction.respond',
  'config.get',
  'config.update',
  'extension.list',
  'skill.list',
  'command.list',
  'command.execute',
  'client.exit.request',
  'client.exit.get',
  'client.exit.list',
  'lease.register',
];

function createTestIdentityStore() {
  return {
    openInstance: async () => ({
      clientId: 'client_perf_test',
      instanceId: 'inst_perf_test',
      instanceSecret: 'secret_perf_test',
      name: 'kodax-space',
      version: '0.0.0-test',
    }),
  };
}

test('authoritative observeHost documents do not trigger redundant session.list calls on init, pushes, live run transitions, or background refresh', async () => {
  let resolveClosed!: () => void;
  const closed = new Promise<void>((resolve) => {
    resolveClosed = resolve;
  });

  let sessionListCalls = 0;
  let hostObserver: { onView: (doc: unknown) => void } | undefined;
  let sessionObserver:
    | {
        onView: (view: unknown, change: { epoch: string; reset: boolean }) => void;
      }
    | undefined;

  const initialSession = {
    id: 's_perf_1',
    title: 'Perf Session',
    workspaceRoot: 'C:\\repo',
    updatedAt: Date.now(),
    messageCount: 2,
  };

  setSessionStoreImpl({
    listSessions: async () => [],
    deleteSession: async () => ({ ok: true }),
    loadSession: async (sessionId) =>
      sessionId === 's_perf_1'
        ? ({ title: 'Perf Session', messages: [], gitRoot: 'C:\\repo', tag: 'code' } as never)
        : null,
    watchSessions: () => ({ close() {} }),
  } as SessionStoreImpl);

  const hostClient = {
    handshake: {
      host: { id: 'rt_perf', version: '0.8.0-alpha.3', profile: 'default' },
      methods: HOST_METHODS,
    },
    closed,
    close: () => resolveClosed(),
    answerLeaseRequests: () => undefined,
    answerToolCalls: () => undefined,
    onConnectionChange: () => () => undefined,
    observeHost: async (observer: { onView: (doc: unknown) => void }) => {
      hostObserver = observer;
      observer.onView({
        items: [],
        sessions: [initialSession],
        runs: [],
        interactions: [],
        workflows: [],
      });
      return { close: () => undefined };
    },
    observeSession: async (
      _sessionId: string,
      observer: { onView: (view: unknown, change: { epoch: string; reset: boolean }) => void },
    ) => {
      sessionObserver = observer;
      observer.onView(
        {
          session: initialSession,
          settings: { provider: 'anthropic', permissionMode: 'auto' },
          runs: [],
          queue: [],
          interactions: [],
          items: [],
          todos: [],
          workflows: [],
        },
        { epoch: 'epoch-1', reset: false },
      );
      return { close: () => undefined };
    },
    call: async (method: string, params?: Record<string, unknown>) => {
      if (method === 'host.get') {
        return { host: { id: 'rt_perf', version: '0.8.0-alpha.3', startedAt: Date.now() } };
      }
      if (method === 'session.list') {
        sessionListCalls += 1;
        return { items: [initialSession] };
      }
      if (method === 'run.get') {
        return {
          run: {
            id: String(params?.runId ?? 'run_1'),
            sessionId: 's_perf_1',
            phase: 'running',
            provider: 'anthropic',
            startedAt: Date.now(),
          },
        };
      }
      if (method === 'stats.get') {
        return {
          stats: {
            revision: 1,
            coverage: 'complete',
            issues: [],
            requestCount: 0,
            toolCallCount: 0,
            usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
            contexts: [],
          },
        };
      }
      if (method === 'actor.tree') {
        return { items: [] };
      }
      if (method === 'actor.wait') {
        return new Promise(() => undefined);
      }
      throw new Error(`unexpected method ${method}`);
    },
  } as unknown as KodaXHostClient<'local'>;

  const pushedProfiles: Array<{ sessions: ReadonlyArray<{ sessionId: string; activeRun?: { runId: string } }> }> = [];
  const adapter = new RuntimeHostAdapter({
    hostClientFactory: async () => hostClient,
    identityStore: createTestIdentityStore(),
    push: (channel, payload) => {
      if (channel === 'runtime.profileChanged') {
        pushedProfiles.push(payload as (typeof pushedProfiles)[number]);
      }
    },
  });

  try {
    await adapter.initialize();
    assert.equal(sessionListCalls, 0, 'initialize() should project the non-empty observeHost document without a duplicate session.list');
    assert.equal(pushedProfiles.at(-1)?.sessions[0]?.sessionId, 's_perf_1');

    // Host pushes a new document with a running Run
    hostObserver!.onView({
      items: [],
      sessions: [initialSession],
      runs: [{ id: 'run_perf_1', sessionId: 's_perf_1', phase: 'running' }],
      interactions: [],
      workflows: [],
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(sessionListCalls, 0, 'observeHost.onView must project the pushed document directly without calling session.list');
    assert.equal(pushedProfiles.at(-1)?.sessions[0]?.activeRun?.runId, 'run_perf_1');

    // Observing the session and receiving a run change via commitLive must also not poll session.list
    await adapter.readSessionLiveSnapshot('s_perf_1', true);
    sessionObserver!.onView(
      {
        session: initialSession,
        settings: { provider: 'anthropic', permissionMode: 'auto' },
        runs: [{ id: 'run_perf_1', sessionId: 's_perf_1', phase: 'running' }],
        queue: [],
        interactions: [],
        items: [],
        todos: [],
        workflows: [],
      },
      { epoch: 'epoch-2', reset: false },
    );
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(sessionListCalls, 0, 'commitLive must not trigger a redundant session.list while observeHost is authoritative');

    // Background 30s / focus profile refresh reuses authoritative observeHost document
    adapter.requestRuntimeProfileRefresh();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(sessionListCalls, 0, 'requestRuntimeProfileRefresh should reuse authoritative observeHost state instead of scanning session.list');
  } finally {
    await adapter.close();
    setSessionStoreImpl(null);
  }
});

test('updateSessionSettings skips wiki mount sync when provider did not change and syncs when provider changes', async () => {
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-perf-wiki-sync-'));
  const kodaxHome = path.join(scratch, '.kodax');
  const projectRoot = path.join(scratch, 'workspace');
  await fs.mkdir(projectRoot, { recursive: true });

  let resolveClosed!: () => void;
  const closed = new Promise<void>((resolve) => {
    resolveClosed = resolve;
  });

  let hostProvider = 'anthropic';
  let revision = 1;
  let syncSessionCalls = 0;

  const store = new WikiRegistryStore({
    filePath: path.join(kodaxHome, 'space', 'wikis.json'),
  });
  const wikiSync = new WikiSessionSyncCoordinator({ store, kodaxHome });
  const originalSyncSession = wikiSync.syncSession.bind(wikiSync);
  wikiSync.syncSession = async (input) => {
    syncSessionCalls += 1;
    return originalSyncSession(input);
  };

  const sessionSummary = {
    id: 's_wiki_provider',
    title: 'Wiki Provider',
    workspaceRoot: projectRoot,
    updatedAt: Date.now(),
    messageCount: 1,
  };

  setSessionStoreImpl({
    listSessions: async () => [],
    deleteSession: async () => ({ ok: true }),
    loadSession: async (sessionId) =>
      sessionId === 's_wiki_provider'
        ? ({ title: 'Wiki Provider', messages: [], gitRoot: projectRoot, tag: 'code' } as never)
        : null,
    watchSessions: () => ({ close() {} }),
  } as SessionStoreImpl);

  const hostClient = {
    handshake: {
      host: { id: 'rt_wiki_provider', version: '0.8.0-alpha.3', profile: 'default' },
      methods: HOST_METHODS,
    },
    closed,
    close: () => resolveClosed(),
    answerLeaseRequests: () => undefined,
    answerToolCalls: () => undefined,
    onConnectionChange: () => () => undefined,
    observeHost: async (observer: { onView: (doc: unknown) => void }) => {
      observer.onView({
        items: [],
        sessions: [sessionSummary],
        runs: [],
        interactions: [],
        workflows: [],
      });
      return { close: () => undefined };
    },
    call: async (method: string, params?: Record<string, unknown>) => {
      if (method === 'host.get') {
        return { host: { id: 'rt_wiki_provider', version: '0.8.0-alpha.3', startedAt: Date.now() } };
      }
      if (method === 'session.get') {
        return { session: sessionSummary, phase: 'idle' };
      }
      if (method === 'session.settings.get') {
        return {
          settings: { provider: hostProvider, permissionMode: 'auto' },
          revision: String(revision),
          workModeLocked: false,
        };
      }
      if (method === 'session.settings.update') {
        const patch = (params?.patch ?? {}) as Record<string, unknown>;
        if (typeof patch.provider === 'string') hostProvider = patch.provider;
        revision += 1;
        return {
          settings: { provider: hostProvider, permissionMode: 'auto' },
          revision: String(revision),
          workModeLocked: false,
        };
      }
      throw new Error(`unexpected method ${method}`);
    },
  } as unknown as KodaXHostClient<'local'>;

  const adapter = new RuntimeHostAdapter({
    profileRoot: kodaxHome,
    hostClientFactory: async () => hostClient,
    identityStore: createTestIdentityStore(),
    wikiSessionSync: wikiSync,
  });

  try {
    await adapter.initialize();

    const identity = {
      sessionId: 's_wiki_provider',
      projectRoot,
      surface: 'code' as const,
      ephemeral: false,
    };
    // Unchanged provider (typical every-turn syncRuntimeSessionSettings call) must NOT sync wiki mounts
    await adapter.updateSessionSettings(
      's_wiki_provider',
      {
        provider: 'anthropic',
        permissionMode: 'auto',
      },
      identity,
    );
    assert.equal(syncSessionCalls, 0, 'unchanged provider should not trigger redundant wiki mount sync');

    // Actual provider switch MUST sync wiki mounts
    await adapter.updateSessionSettings(
      's_wiki_provider',
      {
        provider: 'openai',
        permissionMode: 'auto',
      },
      identity,
    );
    assert.equal(syncSessionCalls, 1, 'changing provider must trigger wiki mount sync');
  } finally {
    await adapter.close();
    setSessionStoreImpl(null);
    await fs.rm(scratch, { recursive: true, force: true });
  }
});
