import assert from 'node:assert/strict';
import test from 'node:test';
import {
  projectClientExitReceipt,
  settleRuntimeClientExit,
  runtimeExitConfirmsHostStopped,
  type HostExitRecord,
} from './runtime-client-exit.js';

const receipt: HostExitRecord = {
  id: 'exit',
  runtimeId: 'host',
  requestedAt: Date.parse('2026-10-10T00:00:00Z'),
  updatedAt: Date.parse('2026-10-10T00:00:00Z'),
  cleanup: {
    state: 'succeeded',
    actorTurns: [],
    operationIds: [],
    runIds: [],
    withdrawnInputs: [],
    issues: [],
  },
  host: { requested: true, state: 'accepted' },
};

test('an accepted Host exit does not prove complete exit', () => {
  assert.equal(projectClientExitReceipt(receipt).status, 'blocked');
});
test('verified cleanup lets Space exit while preserving another client Host', () => {
  assert.equal(
    projectClientExitReceipt({ ...receipt, host: { ...receipt.host, state: 'protected' } }).status,
    'clean',
  );
});

test('a peer protected after preflight permits personal exit but cannot authorize installation', () => {
  const settlement = projectClientExitReceipt({
    ...receipt,
    host: { ...receipt.host, state: 'protected' },
    recovery: {
      state: 'blocked',
      checkedAt: Date.parse('2026-11-02T00:00:00Z'),
      reason: 'host_protected',
      nextAction: 'retry_exit',
    },
  });
  assert.equal(settlement.status, 'clean');
  assert.equal(runtimeExitConfirmsHostStopped(settlement), false);
  assert.equal(
    runtimeExitConfirmsHostStopped(
      projectClientExitReceipt({
        ...receipt,
        host: { ...receipt.host, state: 'succeeded' },
      }),
    ),
    true,
  );
});
test('unknown client cleanup retains recovery even after Host success', () => {
  assert.equal(
    projectClientExitReceipt({
      ...receipt,
      cleanup: { ...receipt.cleanup, state: 'unknown', issues: ['executor did not settle'] },
      host: { ...receipt.host, state: 'succeeded' },
    }).status,
    'blocked',
  );
});

test('verified exit of the old Host cannot authorize installation over its replacement', () => {
  const settlement = projectClientExitReceipt({
    ...receipt,
    host: { ...receipt.host, state: 'succeeded', replacementRunning: true },
    recovery: {
      state: 'ready',
      checkedAt: Date.parse('2026-11-02T00:00:00Z'),
      reason: 'host_shutdown_verified',
      nextAction: 'start_or_connect',
    },
  });
  assert.equal(settlement.status, 'clean');
  assert.equal(runtimeExitConfirmsHostStopped(settlement), false);
});

test('fresh SDK readiness releases startup without rewriting unknown historical cleanup', () => {
  const historical: HostExitRecord = {
    ...receipt,
    cleanup: { ...receipt.cleanup, state: 'unknown', issues: ['original outcome is unknown'] },
    host: { ...receipt.host, state: 'succeeded' },
    recovery: {
      state: 'ready',
      checkedAt: Date.parse('2026-10-28T00:00:00Z'),
      reason: 'host_shutdown_verified',
      nextAction: 'start_or_connect',
    },
  };
  const projected = projectClientExitReceipt(historical);
  assert.equal(projected.status, 'recovered');
  assert.equal(projected.receipt?.cleanup.state, 'unknown');
  assert.deepEqual(projected.receipt, historical);
});

test('a fresh blocking recovery assessment overrides a historical clean receipt', () => {
  const projected = projectClientExitReceipt({
    ...receipt,
    host: { ...receipt.host, state: 'succeeded' },
    recovery: {
      state: 'blocked',
      checkedAt: Date.parse('2026-10-28T00:00:00Z'),
      reason: 'containment_active',
      nextAction: 'retry_verification',
    },
  });
  assert.equal(projected.status, 'blocked');
  if (projected.status === 'blocked') {
    assert.equal(projected.reason, 'containment_active');
    assert.equal(projected.nextAction, 'retry-automatically');
  }
});

test('crash recovery readiness preserves unknown cleanup and cannot certify graceful Host shutdown', () => {
  const historical: HostExitRecord = {
    ...receipt,
    cleanup: {
      ...receipt.cleanup,
      state: 'unknown',
      issues: ['shutdown outcome was never published'],
    },
    host: { ...receipt.host, state: 'unknown' },
    recovery: {
      state: 'ready',
      checkedAt: Date.parse('2026-11-06T00:00:00Z'),
      reason: 'host_generation_terminated',
      nextAction: 'start_or_connect',
    },
  };
  const settlement = projectClientExitReceipt(historical);

  assert.equal(settlement.status, 'recovered');
  assert.equal(settlement.receipt?.cleanup.state, 'unknown');
  assert.equal(settlement.receipt?.host.state, 'unknown');
  assert.equal(runtimeExitConfirmsHostStopped(settlement), false);
  assert.deepEqual(settlement.receipt, historical);
});

test('verified personal cleanup can finish while the SDK protects an online peer Host', () => {
  const projected = projectClientExitReceipt({
    ...receipt,
    host: { ...receipt.host, state: 'protected' },
    recovery: {
      state: 'blocked',
      checkedAt: Date.parse('2026-10-28T00:00:00Z'),
      reason: 'host_protected',
      nextAction: 'retry_exit',
    },
  });
  assert.equal(projected.status, 'clean');
  assert.equal(projected.receipt?.host.state, 'protected');
  assert.equal(projected.receipt?.recovery?.state, 'blocked', 'Host shutdown is still blocked');
});

test('exit waits for verified cleanup using the accepted request identity', async () => {
  const calls: string[] = [];
  const result = await settleRuntimeClientExit({
    configHome: 'unused',
    requestId: 'exit',
    onAccepted: async (value) => {
      calls.push(`persist:${value.id}`);
    },
    client: {
      call: (async (method: string, params?: Record<string, unknown>) => {
        if (method === 'client.exit.request') {
          calls.push(`request:${String(params?.requestId)}`);
          return { exit: { ...receipt, cleanup: { ...receipt.cleanup, state: 'pending' } } };
        }
        if (method === 'client.exit.get') {
          calls.push(`read:${String(params?.exitId)}`);
          return { exit: { ...receipt, host: { ...receipt.host, state: 'succeeded' } } };
        }
        throw new Error(`unexpected method ${method}`);
      }) as NonNullable<Parameters<typeof settleRuntimeClientExit>[0]['client']>['call'],
    },
  });
  assert.equal(result.status, 'clean');
  assert.deepEqual(calls, ['request:exit', 'persist:exit', 'read:exit']);
});

test('a nonresponding confirmation stays unknown and retains the accepted receipt', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let accepted = false;
  const pending = settleRuntimeClientExit({
    configHome: 'unused',
    requestId: 'exit',
    clientInfo: {
      name: 'Space',
      instanceId: 'fixture',
      instanceSecret: 'fixture-secret-01234567890123456789',
    },
    onAccepted: async () => {
      accepted = true;
    },
    client: {
      call: (async (method: string) => {
        if (method === 'client.exit.request') {
          return { exit: { ...receipt, cleanup: { ...receipt.cleanup, state: 'pending' } } };
        }
        if (method === 'client.exit.get') {
          return new Promise(() => undefined);
        }
        throw new Error(`unexpected method ${method}`);
      }) as NonNullable<Parameters<typeof settleRuntimeClientExit>[0]['client']>['call'],
    },
  });
  await Promise.resolve();
  await Promise.resolve();
  t.mock.timers.tick(15_001);
  const result = await pending;
  assert.equal(accepted, true);
  assert.equal(result.status, 'blocked');
  assert.equal(result.receipt?.id, 'exit');
  assert.equal(result.receipt?.cleanup.state, 'pending');
});
