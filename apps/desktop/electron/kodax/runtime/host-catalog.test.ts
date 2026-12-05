import assert from 'node:assert/strict';
import test from 'node:test';
import { HostProtocolError } from '@kodax-ai/kodax/client';
import {
  asCustomProvider,
  findHostCommand,
  isHostError,
  projectHostEffectiveConfig,
  projectHostIntegrationHealth,
  projectHostMcpServer,
  projectHostMcpTools,
  projectHostRepoIntelligence,
  projectHostRequestFact,
  projectHostSessionDiagnostics,
  projectHostStatistics,
  projectHostToolFact,
} from './host-catalog.js';

const ids = { runtimeId: 'rt_1', sessionId: 's_1' };

test('commands resolve by name before alias, case-insensitively', () => {
  const commands = [
    { name: 'deploy', aliases: ['ship'], source: 'prompt' },
    { name: 'ship', source: 'extension' },
  ];
  assert.equal(findHostCommand(commands, 'SHIP')?.source, 'extension');
  assert.equal(findHostCommand(commands.slice(0, 1), 'Ship')?.name, 'deploy');
  assert.equal(findHostCommand(commands, 'missing'), undefined);
});

test('statistics regain the Space boundary ids and ISO context times', () => {
  const summary = projectHostStatistics(
    {
      revision: 3,
      coverage: 'complete',
      issues: [],
      usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 },
      requestCount: 1,
      requestsWithoutUsage: 0,
      physicalRequestCount: 1,
      operationCount: 0,
      contexts: [
        {
          target: { kind: 'run', runId: 'run_1' },
          profile: 'balanced',
          contextWindow: 100,
          smallWindow: false,
          pressure: 'low',
          tokenBreakdown: {
            systemPrompt: 0,
            toolSchemas: 0,
            skillCatalog: 0,
            mcpCatalog: 0,
            transcript: 0,
            pendingInput: 0,
            recentToolResults: 0,
            reservedResponse: 0,
            total: 0,
          },
          usedTokens: 0,
          availableTokens: 100,
          usedRatio: 0,
          toolSchemaRatio: 0,
          recommendations: [],
          createdAt: Date.UTC(2026, 0, 2),
          revision: 1,
        },
      ],
    },
    ids,
  );
  assert.equal(summary.runtimeId, 'rt_1');
  assert.equal(summary.sessionId, 's_1');
  assert.deepEqual(summary.usage, {
    inputTokens: 1,
    outputTokens: 2,
    totalTokens: 3,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    thoughtTokens: 0,
  });
  assert.equal(summary.contexts[0]?.createdAt, '2026-01-02T00:00:00.000Z');
  assert.equal(summary.contexts[0]?.runtimeId, 'rt_1');
  assert.equal(summary.contexts[0]?.sessionId, 's_1');
  assert.equal(summary.contexts[0]?.runId, 'run_1');
});

test('request facts return to the v1 names Space keeps', () => {
  const fact = projectHostRequestFact(
    {
      id: 'req_2',
      logicalId: 'req_1',
      previousId: 'req_0',
      provider: 'openai',
      purpose: 'primary',
      attempt: 2,
      fallback: true,
      boundary: 'physical_attempt',
      dispatch: 'dispatched',
      state: 'succeeded',
      startedAt: Date.UTC(2026, 0, 2),
      endedAt: Date.UTC(2026, 0, 2, 0, 0, 1),
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2, cacheReadTokens: 4 },
      partialUsage: { inputTokens: 1, outputTokens: 0, totalTokens: 1 },
      target: { kind: 'run', runId: 'run_1' },
      revision: 5,
    },
    ids,
  );
  assert.deepEqual(fact, {
    requestId: 'req_2',
    logicalRequestId: 'req_1',
    previousRequestId: 'req_0',
    sessionId: 's_1',
    runtimeId: 'rt_1',
    provider: 'openai',
    purpose: 'primary',
    attempt: 2,
    fallback: true,
    boundary: 'physical_attempt',
    dispatch: 'dispatched',
    state: 'succeeded',
    startedAt: '2026-01-02T00:00:00.000Z',
    endedAt: '2026-01-02T00:00:01.000Z',
    usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2, cachedReadTokens: 4 },
    target: { kind: 'run', runId: 'run_1' },
    revision: 5,
  });
});

test('tool facts carry the versioned sandbox record Space renders', () => {
  const fact = projectHostToolFact(
    {
      id: 'call_1',
      toolId: 'tool_1',
      name: 'bash',
      state: 'completed',
      result: 'succeeded',
      updatedAt: Date.UTC(2026, 0, 2),
      target: { kind: 'run', runId: 'run_1' },
      sandbox: [{ state: 'not_selected' }],
      revision: 1,
    },
    ids,
  );
  assert.equal(fact.updatedAt, '2026-01-02T00:00:00.000Z');
  assert.equal(fact.sessionId, 's_1');
  assert.equal(fact.runtimeId, 'rt_1');
  assert.deepEqual(fact.sandbox, [{ version: 1, state: 'not_selected' }]);
});

test('MCP servers and tool lists keep the SDK status shape', () => {
  const server = projectHostMcpServer({
    name: 'files',
    config: { type: 'stdio', command: 'files' },
    connect: 'lazy',
    status: 'connected',
    transport: 'stdio',
    tools: 2,
    resources: 0,
    prompts: 0,
    stale: true,
    cachedAt: '2026-01-02T00:00:00.000Z',
  });
  assert.equal(server.serverId, 'files');
  assert.equal(server.resolvedTransport, 'stdio');
  assert.equal(server.dirty, true);
  assert.deepEqual(
    projectHostMcpTools(
      [{ server: 'files', tools: [{ id: 'files.read', name: 'read', summary: 'Read' }] }],
      'files',
    ),
    { serverId: 'files', tools: [{ id: 'files.read', name: 'read', summary: 'Read' }] },
  );
  assert.throws(
    () => projectHostMcpTools([{ server: 'files', error: 'spawn failed' }], 'files'),
    /spawn failed/,
  );
  assert.deepEqual(projectHostMcpTools([], 'files'), { serverId: 'files', tools: [] });
});

test('effective config keeps only application timings Space understands', () => {
  const effective = projectHostEffectiveConfig({
    persisted: 'valid',
    entries: {
      fallbackProviders: { present: true, applied: true, source: 'environment', priority: 1 },
    },
    credentials: { OPENAI_API_KEY: { present: true, source: 'environment' } },
    application: { provider: 'next_run', future: 'someday' },
  });
  assert.equal(effective.entries.fallbackProviders?.source, 'environment');
  assert.deepEqual(effective.credentials.OPENAI_API_KEY, { present: true, source: 'environment' });
  assert.deepEqual(effective.application, { provider: 'next_run' });
});

test('repository diagnostics regain their ids and reject unknown states', () => {
  const status = {
    configuredMode: 'auto',
    requestedMode: 'full',
    effectiveEngine: 'light',
    status: 'limited',
    initialized: true,
    warnings: ['fallback'],
    workspaceRoot: 'C:\\repo',
  };
  assert.deepEqual(projectHostRepoIntelligence(status, ids), {
    ...status,
    runtimeId: 'rt_1',
    sessionId: 's_1',
  });
  assert.throws(() => projectHostRepoIntelligence({ ...status, status: 'melting' }, ids), /status/);
});

test('session diagnostics stay inside the attached Host and Session', () => {
  const record = { runtimeId: 'rt_1', sessionId: 's_1', run: { phase: 'running', errors: [] } };
  assert.equal(projectHostSessionDiagnostics(record, ids).run.phase, 'running');
  assert.throws(
    () => projectHostSessionDiagnostics({ ...record, sessionId: 's_2' }, ids),
    /boundary/,
  );
});

test('integration health returns to ISO times', () => {
  assert.deepEqual(
    projectHostIntegrationHealth({
      state: 'degraded',
      domains: [
        {
          domain: 'mcp',
          path: 'C:\\mcp.json',
          lastReloadAt: Date.UTC(2026, 0, 2),
          diagnostic: { code: 'invalid-config', message: 'bad', at: Date.UTC(2026, 0, 2) },
          watching: true,
        },
      ],
    }),
    {
      state: 'degraded',
      domains: [
        {
          domain: 'mcp',
          path: 'C:\\mcp.json',
          lastReloadAt: '2026-01-02T00:00:00.000Z',
          diagnostic: { code: 'invalid-config', message: 'bad', time: '2026-01-02T00:00:00.000Z' },
          watching: true,
        },
      ],
    },
  );
  assert.equal(projectHostIntegrationHealth(undefined), undefined);
});

test('custom providers keep their SDK config and refuse a nameless record', () => {
  const provider = { name: 'local', protocol: 'openai', baseUrl: 'http://x', apiKeyEnv: 'K' };
  assert.equal(asCustomProvider(provider).name, 'local');
  assert.throws(() => asCustomProvider({ protocol: 'openai' }), /name/);
});

test('v2 failures are judged by code and reason, never by message', () => {
  const missing = new HostProtocolError('not_found', 'Session not found', {
    reason: 'promotion_not_found',
  });
  assert.equal(isHostError(missing, 'not_found'), true);
  assert.equal(isHostError(missing, 'not_found', 'promotion_not_found'), true);
  assert.equal(isHostError(missing, 'not_found', 'session_not_found'), false);
  assert.equal(isHostError(missing, 'conflict'), false);
  assert.equal(isHostError(new Error('not_found'), 'not_found'), false);
  assert.equal(
    isHostError(Object.assign(new Error('x'), { code: 'not_found' }), 'not_found'),
    false,
  );
});
