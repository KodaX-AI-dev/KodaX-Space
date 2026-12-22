import assert from 'node:assert/strict';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { ensureKodaXHostClient } from '@kodax-ai/kodax/client';
import { getKodaXRuntimeOwnerState, waitForRuntimeDaemonShutdown } from '@kodax-ai/kodax/runtime';

const owned = new WeakMap();
export async function createOwnedHost({ homeDir, userInputTimeoutMs }) {
  assert.ok(path.isAbsolute(homeDir), 'owned fixtures require an explicit isolated home');
  assert.equal(
    getKodaXRuntimeOwnerState({ homeDir }).ownerStatus,
    'unowned',
    'fixture home already has a Host',
  );
  const client = await ensureKodaXHostClient({
    homeDir,
    userInputTimeoutMs,
    exitWhenIdle: true,
    client: { name: 'space-release', version: 'fixture' },
  });
  const { owner } = getKodaXRuntimeOwnerState({ homeDir });
  assert.equal(owner?.runtimeId, client.handshake.host.id);
  owned.set(client, { homeDir, owner });
  return client;
}

export function command(client, method, params = {}) {
  return client.call(method, { requestId: randomUUID(), ...params });
}

export async function createSession(client, projectRoot, patch) {
  const { session } = await command(client, 'session.create', {
    projectRoot,
    title: 'Release fixture',
  });
  await command(client, 'session.settings.update', {
    sessionId: session.id,
    patch: { provider: 'anthropic', ...patch },
  });
  return session;
}

export async function startTool(client, sessionId, tool, input, leases) {
  const { run } = await command(client, 'run.startTool', {
    sessionId,
    tool,
    input,
    text: 'Offline fixture operation',
    leases,
  });
  return run;
}

export async function waitForRun(client, runId) {
  const { run } = await client.call('run.wait', { runId, timeoutMs: 30000 });
  return run;
}

export async function fixtureCredential(client, provider) {
  client.answerLeaseRequests(async () => 'offline-fixture');
  const { lease } = await command(client, 'lease.register', {
    kind: 'credential',
    providers: [provider],
  });
  return { credential: lease.id };
}

export async function stopOwnedHost(client, { syntheticCrash = false } = {}) {
  if (!client) return;
  const record = owned.get(client);
  assert.ok(record, 'never stop an unowned Host');
  const { homeDir, owner } = record;
  const state = getKodaXRuntimeOwnerState({ homeDir });
  assert.equal(state.owner?.runtimeId, owner.runtimeId, 'never stop a replacement Host');
  assert.equal(state.owner.pid, owner.pid);
  if (syntheticCrash) {
    assert.ok(path.basename(homeDir).startsWith('space-admission-'));
    assert.notEqual(owner.pid, process.pid);
    client.close();
    process.kill(owner.pid, 'SIGKILL');
    await client.closed;
    const deadline = Date.now() + 10000;
    while (true) {
      try {
        process.kill(owner.pid, 0);
      } catch (error) {
        if (error.code === 'ESRCH') break;
        throw error;
      }
      assert.ok(Date.now() < deadline, 'synthetic Host did not exit');
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  } else {
    try {
      await command(client, 'host.stop');
    } finally {
      client.close();
      await client.closed;
    }
    const verified = await waitForRuntimeDaemonShutdown({
      configHome: path.join(homeDir, '.kodax'),
      owner,
      timeoutMs: 15000,
    });
    assert.equal(verified.status, 'succeeded', JSON.stringify(verified));
  }
  owned.delete(client);
}
