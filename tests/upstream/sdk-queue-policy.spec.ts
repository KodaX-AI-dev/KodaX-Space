import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import {
  createLocalSdkProvider,
  currentSdkSession,
  launchRealSdkSpace,
  sendSdkPrompt,
} from '../e2e/sdk-provider-fixture.js';
import { runIsolatedSdkProbe } from '../e2e/sdk-runtime-probe.js';

for (const leased of [false, true]) {
  test(`dequeue reads the updated default Skill ${leased ? 'with' : 'without'} an input lease`, async () => {
    test.setTimeout(90_000);
    const provider = await createLocalSdkProvider();
    const { space } = await launchRealSdkSpace(`queue-policy-${randomUUID()}`, provider.url);
    try {
      await sendSdkPrompt(space, 'HOLD_QUEUE');
      await expect.poll(() => provider.requests).toContain('HOLD_QUEUE');
      const sessionId = await currentSdkSession(space);
      const inputId = randomUUID();
      await runIsolatedSdkProbe(
        space,
        `
          const { sessionId, inputId, leased } = process.env;
          const hostTools = crypto.randomUUID();
          await client.call('lease.register', {
            kind: 'host_tool', requestId: hostTools,
            tools: [{
              name: 'queue_probe', description: 'Unused test tool',
              inputSchema: { type: 'object', properties: {} }, sideEffect: 'none',
            }],
          });
          const { input } = await client.call('input.submit', {
            sessionId, requestId: inputId, delivery: 'after_turn', text: 'QUEUE_MUST_NOT_SEND',
            ...(leased === 'yes' ? { leases: { hostTools } } : {}),
          });
          assert.equal(input.state, 'queued');
          const { policy } = await client.call('session.policy.get', { sessionId });
          const defaultSkill = { name: 'missing-queue-skill' };
          await client.call('session.policy.update', {
            requestId: crypto.randomUUID(), sessionId, policy: { ...policy, defaultSkill },
          });
          assert.deepEqual((await client.call('session.policy.get', { sessionId })).policy.defaultSkill, defaultSkill);
        `,
        { sessionId, inputId, leased: leased ? 'yes' : 'no' },
        15_000,
      );
      provider.release('HOLD_QUEUE');
      await expect
        .poll(async () => {
          const { stdout } = await runIsolatedSdkProbe(
            space,
            `
            const { sessionId, inputId } = process.env;
            const { input } = await client.call('input.get', { sessionId, inputId });
            process.stdout.write(input.admissionError?.code ?? input.state);
          `,
            { sessionId, inputId },
            15_000,
          );
          return { admission: stdout, requests: provider.requests };
        })
        .toEqual({ admission: 'default_skill_unavailable', requests: ['HOLD_QUEUE'] });
    } finally {
      provider.release('HOLD_QUEUE');
      await provider.close();
      await space.close();
    }
  });
}
