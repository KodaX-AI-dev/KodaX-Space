// F064 / F152 Batch 7 — Host config.workflow-backed WorkflowPolicy:
// defaults, normalize + clamp (hard ceilings, 0 = unlimited), and Host CAS update retries.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HostProtocolError, type KodaXHostClient } from '@kodax-ai/kodax/client';
import {
  DEFAULT_WORKFLOW_POLICY,
  buildWorkflowHostPolicy,
  normalizeWorkflowPolicy,
} from '../kodax/runtime/host-workflow.js';
import { RuntimeHostAdapter } from '../kodax/runtime-host-adapter.js';

function createConfigHostAdapter(initialWorkflow?: Record<string, unknown>) {
  let revision = 1;
  let workflowConfig: Record<string, unknown> | undefined = initialWorkflow
    ? { ...initialWorkflow }
    : undefined;
  let conflictOnce = false;
  const updateCalls: Array<Record<string, unknown>> = [];

  let resolveClosed!: () => void;
  const closed = new Promise<void>((resolve) => {
    resolveClosed = resolve;
  });
  const hostClient = {
    handshake: {
      host: { id: 'rt_policy', version: '0.7.97-rc.7' },
      methods: ['host.get', 'host.preflight', 'session.list', 'session.get', 'session.create', 'session.settings.get', 'session.settings.update', 'session.cancel', 'input.submit', 'input.get', 'input.withdraw', 'run.get', 'run.list', 'run.wait', 'run.stop', 'run.startTool', 'interaction.respond', 'config.get', 'config.update', 'extension.list', 'skill.list', 'command.list', 'command.execute', 'client.exit.request', 'client.exit.get', 'client.exit.list', 'lease.register'],
    },
    closed,
    close: () => resolveClosed(),
    answerLeaseRequests: () => undefined,
    answerToolCalls: () => undefined,
    onConnectionChange: () => () => undefined,
    observeHost: async (observer: { onView: (doc: unknown) => void }) => {
      observer.onView({ items: [], sessions: [], runs: [], interactions: [], workflows: [] });
      return { close: () => undefined };
    },
    call: async (method: string, params?: Record<string, unknown>) => {
      if (method === 'host.get') {
        return {
          host: { id: 'rt_policy', version: '0.7.97-rc.7', startedAt: Date.now() },
        };
      }
      if (method === 'session.list') {
        return { items: [] };
      }
      if (method === 'config.get') {
        return {
          config: workflowConfig ? { workflow: { ...workflowConfig } } : {},
          revision: String(revision),
          effective: { persisted: 'loaded', entries: {}, credentials: {} },
        };
      }
      if (method === 'config.update') {
        updateCalls.push(params ?? {});
        if (conflictOnce) {
          conflictOnce = false;
          revision += 1;
          throw new HostProtocolError('conflict', 'revision mismatch', {
            reason: 'revision_mismatch',
          });
        }
        assert.equal(params?.ifRevision, String(revision));
        assert.equal(typeof params?.requestId, 'string');
        const patch = (params?.patch as { workflow?: Record<string, unknown> } | undefined)
          ?.workflow;
        workflowConfig = patch ? { ...patch } : undefined;
        revision += 1;
        return {
          config: workflowConfig ? { workflow: { ...workflowConfig } } : {},
          revision: String(revision),
        };
      }
      throw new Error(`unexpected method ${method}`);
    },
  } as unknown as KodaXHostClient<'local'>;

  const adapter = new RuntimeHostAdapter({
    hostClientFactory: async () => hostClient,
    identityStore: {
      openInstance: async () => ({
        clientId: 'client_policy',
        instanceId: 'inst_policy',
        instanceSecret: 'secret_policy',
        name: 'kodax-space',
        version: '0.0.0-test',
      }),
    },
  });

  return {
    adapter,
    updateCalls,
    setConflictOnce: () => {
      conflictOnce = true;
    },
  };
}

test('default policy: conservative caps with 0 = unlimited tokenBudget', () => {
  assert.ok(DEFAULT_WORKFLOW_POLICY.maxAgents <= 64);
  assert.ok(DEFAULT_WORKFLOW_POLICY.maxConcurrency <= 16);
  assert.equal(DEFAULT_WORKFLOW_POLICY.tokenBudget, 0);
});

test('buildWorkflowHostPolicy forwards tokenBudget unconditionally (0 = unlimited)', () => {
  const hp = buildWorkflowHostPolicy(DEFAULT_WORKFLOW_POLICY);
  assert.ok(Object.prototype.hasOwnProperty.call(hp, 'tokenBudget'));
  assert.deepEqual(hp, { maxAgents: 16, maxConcurrency: 8, tokenBudget: 0 });
  assert.equal(
    buildWorkflowHostPolicy({ maxAgents: 4, maxConcurrency: 2, tokenBudget: 50_000 }).tokenBudget,
    50_000,
  );
});

test('normalize clamps caps to hard ceiling and ignores unknown fields', () => {
  const p = normalizeWorkflowPolicy({
    autoStart: 'bogus',
    maxAgents: 9999,
    maxConcurrency: 9999,
    tokenBudget: 9_999_999,
  });
  assert.equal('autoStart' in p, false);
  assert.equal(p.maxAgents, 64);
  assert.equal(p.maxConcurrency, 16);
  assert.equal(p.tokenBudget, 9_999_999);
});

test('normalize floors caps at >=1 and ignores non-numeric values', () => {
  const p = normalizeWorkflowPolicy({
    maxAgents: 0,
    maxConcurrency: -5,
    tokenBudget: 'x',
  });
  assert.equal(p.maxAgents, 1);
  assert.equal(p.maxConcurrency, 1);
  assert.equal(p.tokenBudget, DEFAULT_WORKFLOW_POLICY.tokenBudget);
});

test('readWorkflowPolicy and updateWorkflowPolicy persist via Host config.get / config.update with CAS retry', async () => {
  const { adapter, updateCalls, setConflictOnce } = createConfigHostAdapter({
    maxConcurrency: 4,
  });
  try {
    await adapter.initialize();
    assert.deepEqual(await adapter.readWorkflowPolicy(), {
      maxAgents: 16,
      maxConcurrency: 4,
      tokenBudget: 0,
    });

    setConflictOnce();
    const updated = await adapter.updateWorkflowPolicy({ maxAgents: 999, tokenBudget: 50_000 });
    assert.deepEqual(updated, {
      maxAgents: 64,
      maxConcurrency: 4,
      tokenBudget: 50_000,
    });
    assert.equal(updateCalls.length, 2, 'retries once after revision_mismatch');

    const resetBudget = await adapter.updateWorkflowPolicy({ tokenBudget: 0 });
    assert.deepEqual(resetBudget, {
      maxAgents: 64,
      maxConcurrency: 4,
      tokenBudget: 0,
    });
    assert.deepEqual(await adapter.readWorkflowPolicy(), resetBudget);
  } finally {
    await adapter.close();
  }
});
