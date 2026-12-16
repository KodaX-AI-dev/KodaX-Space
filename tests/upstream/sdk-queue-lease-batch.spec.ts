import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import {
  createLocalSdkProvider,
  currentSdkSession,
  launchRealSdkSpace,
  sendSdkPrompt,
} from '../e2e/sdk-provider-fixture.js';
import { runIsolatedSdkProbe } from '../e2e/sdk-runtime-probe.js';

const probe = `
  const { sessionId, kind, providerId, ready } = process.env;
  const leaseId = crypto.randomUUID();
  const credential = kind === 'credential';
  if (credential) client.answerLeaseRequests(async () => 'space-e2e-fixture');
  async function register(name) {
    const binding = credential ? { providers: [providerId] } : {
      tools: [{
        name, description: 'Unused test tool',
        inputSchema: { type: 'object', properties: {} }, sideEffect: 'none',
      }],
    };
    const { lease } = await client.call('lease.register', { kind, requestId: leaseId, ...binding });
    assert.equal(lease.id, leaseId);
  }
  const leases = credential ? { credential: leaseId } : { hostTools: leaseId };
  async function queue(requestId, text) {
    const { input } = await client.call('input.submit', {
      sessionId, requestId, text, leases, delivery: 'after_turn',
    });
    assert.equal(input.state, 'queued');
    assert.equal(input.id, requestId);
  }

  const first = crypto.randomUUID();
  const second = { sessionId, inputId: crypto.randomUUID() };
  await register('original_probe');
  await queue(first, 'ALLOW_FIRST');
  await queue(second.inputId, 'DO_NOT_SEND_SECOND');
  await client.call('lease.revoke', { requestId: crypto.randomUUID(), kind, leaseId });
  await register('replacement_probe');
  // Only the first input is authorized to use the replacement registration.
  await queue(first, 'ALLOW_FIRST');
  await (await import('node:fs/promises')).writeFile(ready, 'ready');

  const deadline = Date.now() + 20_000;
  // The blocked receipt can be visible before the first Run has started.
  let started, blocked;
  while (Date.now() < deadline) {
    started = (await client.call('input.get', { sessionId, inputId: first })).input;
    blocked = (await client.call('input.get', second)).input;
    assert.equal(blocked.state, 'queued');
    if (started.runId && blocked.admissionError) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(started?.runId);
  assert.equal(blocked?.admissionError?.code, 'execution_binding_unavailable');
  await client.call('run.wait', { runId: started.runId });
  const withdrawn = await client.call('input.withdraw', { ...second, requestId: crypto.randomUUID() });
  assert.equal(withdrawn.input.text, 'DO_NOT_SEND_SECOND');
  assert.equal((await client.call('input.get', second)).input.state, 'withdrawn');
`;

for (const kind of ['host_tool', 'credential']) {
  test(`replacing a ${kind} lease authorizes only the resubmitted input in a queued batch`, async () => {
    test.setTimeout(90_000);
    const provider = await createLocalSdkProvider();
    const { space, providerId } = await launchRealSdkSpace(
      `queue-batch-${randomUUID()}`,
      provider.url,
    );
    try {
      await sendSdkPrompt(space, 'HOLD_QUEUE');
      await expect.poll(() => provider.requests).toContain('HOLD_QUEUE');
      const sessionId = await currentSdkSession(space);
      const ready = test.info().outputPath('lease-replaced');
      await Promise.all([
        runIsolatedSdkProbe(space, probe, { sessionId, providerId, kind, ready }, 40_000),
        expect
          .poll(() => existsSync(ready))
          .toBe(true)
          .then(() => provider.release('HOLD_QUEUE')),
      ]);
      expect(provider.requests).toEqual(['HOLD_QUEUE', 'ALLOW_FIRST']);
      expect(provider.lastMessages).not.toContain('DO_NOT_SEND_SECOND');
    } finally {
      provider.release('HOLD_QUEUE');
      await provider.close();
      await space.close();
    }
  });
}
