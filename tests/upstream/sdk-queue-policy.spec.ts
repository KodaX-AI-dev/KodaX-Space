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

const submit = `
  const { sessionId, inputId, mode, providerId } = process.env;
  const requestId = crypto.randomUUID();
  let leases;
  if (mode === 'credential') {
    client.answerLeaseRequests(async () => 'space-e2e-fixture');
    const { lease } = await client.call('lease.register', {
      kind: 'credential', requestId, providers: [providerId],
    });
    leases = { credential: lease.id };
  } else if (mode !== 'none') {
    const { lease } = await client.call('lease.register', {
      kind: 'host_tool', requestId,
      tools: [{
        name: 'queue_probe', description: 'Unused test tool',
        inputSchema: { type: 'object', properties: {} }, sideEffect: 'none',
      }],
    });
    leases = { hostTools: lease.id };
  }
  const { input } = await client.call('input.submit', {
    sessionId, requestId: inputId, delivery: 'after_turn', text: 'QUEUE_MUST_NOT_SEND', leases,
  });
  assert.equal(input.state, 'queued');
  const { policy } = await client.call('session.policy.get', { sessionId });
  const defaultSkill = { name: 'missing-queue-skill' };
  await client.call('session.policy.update', {
    requestId: crypto.randomUUID(), sessionId, policy: { ...policy, defaultSkill },
  });
  assert.deepEqual((await client.call('session.policy.get', { sessionId })).policy.defaultSkill, defaultSkill);
`;

const verify = `
  const target = { sessionId: process.env.sessionId, inputId: process.env.inputId };
  const deadline = Date.now() + 20_000;
  while (true) {
    const { input } = await client.call('input.get', target);
    assert.equal(input.state, 'queued');
    if (input.admissionError || Date.now() > deadline) {
      assert.equal(input.admissionError?.code, process.env.expected);
      break;
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const withdrawn = await client.call('input.withdraw', { ...target, requestId: crypto.randomUUID() });
  assert.equal(withdrawn.input.text, 'QUEUE_MUST_NOT_SEND');
  assert.equal(withdrawn.input.delivery, 'after_turn');
  assert.equal((await client.call('input.get', target)).input.state, 'withdrawn');
`;

for (const mode of ['none', 'hostTools', 'credential', 'disconnected']) {
  const expected =
    mode === 'disconnected' ? 'execution_binding_unavailable' : 'default_skill_unavailable';
  test(`dequeue reports ${expected} after a default Skill change (lease: ${mode})`, async () => {
    test.setTimeout(90_000);
    const provider = await createLocalSdkProvider();
    const { space, providerId } = await launchRealSdkSpace(
      `queue-policy-${randomUUID()}`,
      provider.url,
    );
    try {
      await sendSdkPrompt(space, 'HOLD_QUEUE');
      await expect.poll(() => provider.requests).toContain('HOLD_QUEUE');
      const sessionId = await currentSdkSession(space);
      const env = { sessionId, inputId: randomUUID(), mode, providerId, expected };
      if (mode === 'disconnected') {
        await runIsolatedSdkProbe(space, submit, env, 15_000);
        provider.release('HOLD_QUEUE');
        await runIsolatedSdkProbe(space, verify, env, 30_000);
      } else {
        // Keep the submitting Client connected through admission. Closing it revokes private leases.
        const ready = test.info().outputPath('policy-ready');
        const signal =
          "await (await import('node:fs/promises')).writeFile(process.env.ready, 'ready');";
        await Promise.all([
          runIsolatedSdkProbe(space, submit + signal + verify, { ...env, ready }, 40_000),
          expect
            .poll(() => existsSync(ready))
            .toBe(true)
            .then(() => provider.release('HOLD_QUEUE')),
        ]);
      }
      expect(provider.requests).toEqual(['HOLD_QUEUE']);
    } finally {
      provider.release('HOLD_QUEUE');
      await provider.close();
      await space.close();
    }
  });
}
