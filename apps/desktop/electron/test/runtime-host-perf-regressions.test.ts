import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import type { KodaXHostClient } from '@kodax-ai/kodax/client';

import { RuntimeHostAdapter } from '../kodax/runtime-host-adapter.js';
import { RuntimeInputAuthorizationStore } from '../kodax/runtime/runtime-input-authorization-store.js';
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
  'session.policy.get',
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
      host: { id: 'rt_perf', version: '0.8.0-alpha.5', profile: 'default' },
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
        return { host: { id: 'rt_perf', version: '0.8.0-alpha.5', startedAt: Date.now() } };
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

  const pushedProfiles: Array<{
    sessions: ReadonlyArray<{ sessionId: string; activeRun?: { runId: string } }>;
  }> = [];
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
    assert.equal(
      sessionListCalls,
      0,
      'initialize() should project the non-empty observeHost document without a duplicate session.list',
    );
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
    assert.equal(
      sessionListCalls,
      0,
      'observeHost.onView must project the pushed document directly without calling session.list',
    );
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
    assert.equal(
      sessionListCalls,
      0,
      'commitLive must not trigger a redundant session.list while observeHost is authoritative',
    );

    // Background 30s / focus profile refresh reuses authoritative observeHost document
    adapter.requestRuntimeProfileRefresh();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(
      sessionListCalls,
      0,
      'requestRuntimeProfileRefresh should reuse authoritative observeHost state instead of scanning session.list',
    );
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
      host: { id: 'rt_wiki_provider', version: '0.8.0-alpha.5', profile: 'default' },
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
        return {
          host: { id: 'rt_wiki_provider', version: '0.8.0-alpha.5', startedAt: Date.now() },
        };
      }
      if (method === 'session.get') {
        return { session: sessionSummary, phase: 'idle' };
      }
      if (method === 'session.policy.get') {
        return { policy: {} };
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
    assert.equal(
      syncSessionCalls,
      0,
      'unchanged provider should not trigger redundant wiki mount sync',
    );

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

test('startManagedRun reuses settings and partner identity within a single submission across turns', async () => {
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-perf-start-run-'));
  const kodaxHome = path.join(scratch, '.kodax');
  const projectRoot = path.join(scratch, 'workspace');
  await fs.mkdir(projectRoot, { recursive: true });

  let resolveClosed!: () => void;
  const closed = new Promise<void>((resolve) => {
    resolveClosed = resolve;
  });

  const store = new WikiRegistryStore({
    filePath: path.join(kodaxHome, 'space', 'wikis.json'),
  });
  const wikiSync = new WikiSessionSyncCoordinator({ store, kodaxHome });

  const sessionSummary = {
    id: 's_start_dedup',
    title: 'Dedup Session',
    workspaceRoot: projectRoot,
    updatedAt: Date.now(),
    messageCount: 1,
  };

  setSessionStoreImpl({
    listSessions: async () => [],
    deleteSession: async () => ({ ok: true }),
    loadSession: async () => null,
    watchSessions: () => ({ close() {} }),
  } as SessionStoreImpl);

  let revision = 1;
  let currentSettings: Record<string, unknown> = {
    provider: 'anthropic',
    permissionMode: 'auto',
    repoIntelligenceMode: 'full',
  };
  let sessionSettingsGetCalls = 0;
  let criticalSettingsGetCalls = 0;
  let sessionGetCalls = 0;
  let settingsGetsBeforeSubmit = 0;
  let criticalSettingsGetsBeforeSubmit = 0;
  let sessionGetsBeforeSubmit = 0;
  let runSeq = 0;
  let sessionObserver:
    | {
        onView: (view: unknown, change: { epoch: string; reset: boolean }) => void;
      }
    | undefined;

  const hostClient = {
    handshake: {
      host: { id: 'rt_start_dedup', version: '0.8.0-alpha.5', profile: 'default' },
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
        sessions: [
          {
            id: 's_other_top50',
            title: 'Other Session',
            workspaceRoot: projectRoot,
            updatedAt: Date.now(),
            messageCount: 1,
          },
        ],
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
          session: sessionSummary,
          settings: { ...currentSettings },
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
        return { host: { id: 'rt_start_dedup', version: '0.8.0-alpha.5', startedAt: Date.now() } };
      }
      if (method === 'session.get') {
        sessionGetCalls += 1;
        return { session: sessionSummary, phase: 'idle' };
      }
      if (method === 'session.settings.get') {
        sessionSettingsGetCalls += 1;
        if (!(new Error().stack ?? '').includes('copyHostSessionSettings')) {
          criticalSettingsGetCalls += 1;
        }
        return {
          settings: { ...currentSettings },
          revision: String(revision),
          workModeLocked: true,
        };
      }
      if (method === 'session.settings.update') {
        const patch = (params?.patch ?? {}) as Record<string, unknown>;
        const nextSettings: Record<string, unknown> = { ...currentSettings };
        for (const [key, value] of Object.entries(patch)) {
          if (value === null) delete nextSettings[key];
          else nextSettings[key] = value;
        }
        currentSettings = nextSettings;
        revision += 1;
        sessionObserver?.onView(
          {
            session: sessionSummary,
            settings: { ...currentSettings },
            runs: [],
            queue: [],
            interactions: [],
            items: [],
            todos: [],
            workflows: [],
          },
          { epoch: `epoch-${revision}`, reset: false },
        );
        return {
          settings: { ...currentSettings },
          revision: String(revision),
          workModeLocked: true,
        };
      }
      if (method === 'lease.register') {
        const { requestId, ...lease } = params ?? {};
        return { lease: { id: String(requestId ?? 'lease_1'), ...lease } };
      }
      if (method === 'lease.resume') {
        return { lease: { id: String(params?.leaseId ?? 'lease_1'), kind: params?.kind } };
      }
      if (method === 'input.submit') {
        settingsGetsBeforeSubmit = sessionSettingsGetCalls;
        criticalSettingsGetsBeforeSubmit = criticalSettingsGetCalls;
        sessionGetsBeforeSubmit = sessionGetCalls;
        runSeq += 1;
        return {
          input: {
            id: String(params?.requestId ?? `in_${runSeq}`),
            sessionId: 's_start_dedup',
            state: 'running',
            runId: `run_${runSeq}`,
          },
        };
      }
      if (method === 'run.wait') {
        return {
          run: {
            id: String(params?.runId ?? 'run_1'),
            sessionId: 's_start_dedup',
            phase: 'completed',
            provider: 'anthropic',
            startedAt: Date.now(),
          },
        };
      }
      if (method === 'run.get') {
        return {
          run: {
            id: String(params?.runId ?? 'run_1'),
            sessionId: 's_start_dedup',
            phase: 'completed',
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
      if (method === 'actor.tree') return { items: [] };
      if (method === 'actor.wait') {
        return Number(params?.timeoutMs ?? 0) === 0
          ? { events: [], nextCursor: '0' }
          : new Promise(() => undefined);
      }
      if (method === 'config.get') {
        return {
          effective: { entries: {} },
          layers: [],
          revision: '1',
        };
      }
      if (method === 'config.update') {
        return {
          effective: { entries: {} },
          layers: [],
          revision: '2',
        };
      }
      if (method === 'skill.list') return { items: [] };
      if (method === 'session.policy.get') return { policy: {} };
      throw new Error(`unexpected method ${method}`);
    },
  } as unknown as KodaXHostClient<'local'>;

  const adapter = new RuntimeHostAdapter({
    profileRoot: kodaxHome,
    hostClientFactory: async () => hostClient,
    identityStore: createTestIdentityStore(),
    inputAuthorizationStore: new RuntimeInputAuthorizationStore(
      path.join(kodaxHome, 'space', 'input-authorizations'),
    ),
    wikiSessionSync: wikiSync,
    credentialResolver: async () => 'test-key',
    credentialProvidersResolver: async () => [],
  });

  try {
    await adapter.initialize();
    await adapter.ensureObserved('s_start_dedup');
    // Reset counters after initial observation settles
    await new Promise((r) => setTimeout(r, 20));
    sessionSettingsGetCalls = 0;
    criticalSettingsGetCalls = 0;
    sessionGetCalls = 0;

    // Turn 1: syncRepoIntelligencePolicy updates settings; startHostRun should reuse that snapshot
    // (avoiding extra hostRunLeases + syncSessionRoots gets) and query partner identity once.
    const handle1 = await adapter.startManagedRun({
      sessionId: 's_start_dedup',
      inputId: 'turn-1',
      prompt: 'first turn',
    });
    await handle1.result;
    assert.equal(
      criticalSettingsGetsBeforeSubmit,
      1,
      `Turn 1 expected exactly 1 critical-path session.settings.get before input.submit (syncRepo reused by hostRunLeases + wikiSync), got ${criticalSettingsGetsBeforeSubmit} (total ${settingsGetsBeforeSubmit})`,
    );
    assert.equal(
      sessionGetsBeforeSubmit,
      1,
      `Turn 1 expected exactly 1 session.get before input.submit (shared across hostRunLeases + applySessionPolicyAndWikis), got ${sessionGetsBeforeSubmit}`,
    );

    // Wait for any background copyHostSessionSettings triggered by Turn 1's view update to settle
    await new Promise((r) => setTimeout(r, 20));

    // Turn 2: syncRepoIntelligencePolicy is a no-op; startHostRun should issue only 1
    // session.settings.get (shared between hostRunLeases and wikiSync.syncSession) and 1 session.get.
    sessionSettingsGetCalls = 0;
    criticalSettingsGetCalls = 0;
    sessionGetCalls = 0;
    settingsGetsBeforeSubmit = 0;
    criticalSettingsGetsBeforeSubmit = 0;
    sessionGetsBeforeSubmit = 0;
    const handle2 = await adapter.startManagedRun({
      sessionId: 's_start_dedup',
      inputId: 'turn-2',
      prompt: 'second turn',
    });
    await handle2.result;
    assert.equal(
      criticalSettingsGetsBeforeSubmit,
      1,
      `Turn 2 expected exactly 1 critical-path session.settings.get before input.submit, got ${criticalSettingsGetsBeforeSubmit} (total ${settingsGetsBeforeSubmit})`,
    );
    assert.equal(
      sessionGetsBeforeSubmit,
      1,
      `Turn 2 expected exactly 1 session.get before input.submit, got ${sessionGetsBeforeSubmit}`,
    );
  } finally {
    await adapter.close();
    setSessionStoreImpl(null);
    await fs.rm(scratch, { recursive: true, force: true });
  }
});

test('syncSession reuses initialSettings when roots match and falls back to fresh session.settings.get on CAS conflict', async () => {
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-perf-wiki-cas-'));
  const kodaxHome = path.join(scratch, '.kodax');
  const projectRoot = path.join(scratch, 'workspace');
  const wikiRoot = path.join(scratch, 'wiki-kb');
  await fs.mkdir(projectRoot, { recursive: true });
  await fs.mkdir(wikiRoot, { recursive: true });

  const store = new WikiRegistryStore({
    filePath: path.join(kodaxHome, 'space', 'wikis.json'),
  });
  const created = await store.createWiki({
    name: 'Perf KB',
    description: 'CAS test wiki',
    template: 'general',
    scope: 'user',
    customDir: wikiRoot,
  });
  await store.setProjectMounts(projectRoot, [{ wikiId: created.wiki.id, readOnly: false }]);

  const wikiSync = new WikiSessionSyncCoordinator({ store, kodaxHome });
  let settingsGetCalls = 0;
  const updateRevisions: string[] = [];
  let hostRevision = '2';

  const client = {
    call: async (method: string, params: Record<string, unknown>) => {
      if (method === 'session.settings.get') {
        settingsGetCalls += 1;
        return {
          settings: { provider: 'anthropic', writableRoots: [], readOnlyRoots: [] },
          revision: hostRevision,
          workModeLocked: true,
        };
      }
      if (method === 'session.settings.update') {
        const ifRev = String(params.ifRevision ?? '');
        updateRevisions.push(ifRev);
        if (ifRev !== hostRevision) {
          throw Object.assign(new Error('revision mismatch'), {
            kodaxCode: 'conflict',
            reason: 'revision_mismatch',
          });
        }
        hostRevision = '3';
        return {
          settings: { provider: 'anthropic', ...(params.patch as Record<string, unknown>) },
          revision: hostRevision,
          workModeLocked: true,
        };
      }
      if (method === 'session.get') {
        return { session: { id: 's_cas_1' }, phase: 'idle' };
      }
      if (method === 'session.policy.get') return { policy: {} };
      if (method === 'session.policy.update') return { ok: true };
      throw new Error(`unexpected method ${method}`);
    },
  };

  try {
    // 1. Stale initialSettings (rev '1' while Host is at rev '2') triggers CAS conflict -> fresh GET -> retry at rev '2'
    const synced = await wikiSync.syncSession({
      client: client as never,
      sessionId: 's_cas_1',
      projectRoot,
      activeProvider: 'anthropic',
      kodaxHome,
      initialSettings: {
        settings: { provider: 'anthropic', writableRoots: [], readOnlyRoots: [] },
        revision: '1',
      },
    });
    assert.deepEqual(updateRevisions, ['1', '2']);
    assert.equal(
      settingsGetCalls,
      1,
      'CAS conflict should trigger exactly 1 fresh session.settings.get retry',
    );

    // 2. Fresh initialSettings whose roots already match must skip session.settings.get completely
    settingsGetCalls = 0;
    updateRevisions.length = 0;
    await wikiSync.syncSession({
      client: client as never,
      sessionId: 's_cas_1',
      projectRoot,
      activeProvider: 'anthropic',
      kodaxHome,
      initialSettings: {
        settings: {
          provider: 'anthropic',
          writableRoots: [...synced.writableRoots],
          readOnlyRoots: [...synced.readOnlyRoots],
        },
        revision: '3',
      },
    });
    assert.equal(
      settingsGetCalls,
      0,
      'matching initialSettings must avoid redundant session.settings.get',
    );
    assert.deepEqual(updateRevisions, []);
  } finally {
    await fs.rm(scratch, { recursive: true, force: true });
  }
});
