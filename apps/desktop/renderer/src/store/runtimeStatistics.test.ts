import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import type { SpaceSessionStatisticsT } from '@kodax-space/space-ipc-schema';
import { useAppStore } from './appStore.js';

const summary: SpaceSessionStatisticsT = {
  runtimeId: 'host',
  sessionId: 's',
  revision: 1,
  coverage: 'partial',
  issues: ['usage unavailable'],
  contexts: [],
  requestCount: 2,
  requestsWithoutUsage: 1,
  physicalRequestCount: 3,
  operationCount: 1,
  usage: {
    inputTokens: 100,
    outputTokens: 20,
    totalTokens: 120,
    cacheReadTokens: 30,
    cacheWriteTokens: 10,
    thoughtTokens: 0,
  },
};
beforeEach(() =>
  useAppStore.setState({
    sessionTokenUsageBySession: {},
    runtimeConnection: {
      state: 'ready',
      runtimeId: 'host',
      stale: false,
      changedAt: 1,
      capabilities: [],
    },
  }),
);

test('Host totals replace prior totals without double counting and reject stale or foreign pushes', () => {
  const store = useAppStore.getState();
  store.replaceSessionStatistics(summary);
  store.replaceSessionStatistics(summary);
  store.replaceSessionStatistics({
    ...summary,
    revision: 0,
    usage: { ...summary.usage, inputTokens: 999 },
  });
  store.replaceSessionStatistics({ ...summary, runtimeId: 'foreign', revision: 9 });
  assert.equal(useAppStore.getState().sessionTokenUsageBySession.s?.inputTokens, 100);
  assert.equal(
    useAppStore.getState().sessionTokenUsageBySession.s?.statistics?.coverage,
    'partial',
  );
  useAppStore.setState({
    runtimeConnection: { state: 'reconnecting', stale: true, changedAt: 2, capabilities: [] },
  });
  store.replaceSessionStatistics({ ...summary, revision: 9 });
  assert.equal(useAppStore.getState().sessionTokenUsageBySession.s?.statistics?.revision, 1);
});

function rootContext(
  revision: number,
  usedTokens: number,
  target: SpaceSessionStatisticsT['contexts'][number]['target'] = { kind: 'run', runId: 'r' },
): SpaceSessionStatisticsT['contexts'][number] {
  const total = usedTokens;
  return {
    runtimeId: 'host',
    revision,
    target,
    sessionId: 's',
    contextId: 's',
    contextKind: target.kind === 'actor_turn' ? 'child' : 'root',
    contextRevision: revision,
    profile: 'balanced',
    contextWindow: 200_000,
    smallWindow: false,
    pressure: 'low',
    tokenBreakdown: {
      systemPrompt: 0,
      toolSchemas: 0,
      skillCatalog: 0,
      mcpCatalog: 0,
      transcript: total,
      pendingInput: 0,
      recentToolResults: 0,
      reservedResponse: 0,
      total,
    },
    usedTokens,
    availableTokens: 200_000 - usedTokens,
    usedRatio: usedTokens / 200_000,
    toolSchemaRatio: 0,
    createdAt: '2026-01-01T00:00:00Z',
    recommendations: [],
  };
}

test('each newer root reading, a compaction included, moves the context gauge; a worker never does', () => {
  useAppStore.setState({ contextBudgetBySession: {} });
  const store = useAppStore.getState();
  const gauge = () => useAppStore.getState().contextBudgetBySession.s?.usedTokens;
  store.replaceSessionStatistics({ ...summary, contexts: [rootContext(1, 1000)] });
  assert.equal(gauge(), 1000);
  store.replaceSessionStatistics({
    ...summary,
    revision: 2,
    contexts: [rootContext(1, 1000), rootContext(2, 4000)],
  });
  assert.equal(gauge(), 4000);
  const compacted = rootContext(3, 900, {
    kind: 'operation',
    operationId: 'op',
    operation: 'session.compact',
  });
  store.replaceSessionStatistics({ ...summary, revision: 3, contexts: [compacted] });
  assert.equal(gauge(), 900);
  const worker = rootContext(4, 50_000, { kind: 'actor_turn', actorPath: 'a', turnId: 't' });
  store.replaceSessionStatistics({ ...summary, revision: 4, contexts: [compacted, worker] });
  assert.equal(gauge(), 900);
});
