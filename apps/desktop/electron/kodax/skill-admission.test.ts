import assert from 'node:assert/strict';
import test from 'node:test';
import type { KodaXHostClient } from '@kodax-ai/kodax/client';
import { SkillRejected, submitExactSkill } from './skill-admission.js';

test('exact submissions distinguish documented refusals from uncertain delivery despite open reasons', async () => {
  for (const [kodaxCode, reason, expected] of [
    ['unauthorized', 'locked', 'denied'],
    ['forbidden', 'locked', 'denied'],
    ['method_not_found', undefined, 'unsupported'],
    ['invalid_params', undefined, 'unsupported'],
    ['resync_required', 'skill_evidence_expired', 'stale'],
    ['conflict', 'request_id_reused', 'denied'],
    ['unknown_outcome', 'connection_closed', undefined],
    ['timeout', undefined, undefined],
    ['unavailable', 'connection_closed', undefined],
  ] as const) {
    const failure = Object.assign(new Error('private detail'), { kodaxCode, reason });
    let submits = 0;
    const result = submitExactSkill(
      {
        host: {
          connection: {},
          resolve: async () => assert.fail('must not refresh evidence'),
          submit: async () => {
            submits++;
            throw failure;
          },
        },
        current: () => true,
        skill: {
          target: { kind: 'skill', origin: 'extension', provider: 'finance', key: 'expense' },
          evidence: 'proof',
        },
      },
      {} as KodaXHostClient<'local'>,
      {
        sessionId: 'north',
        requestId: crypto.randomUUID(),
        text: 'audit',
        delivery: 'immediate',
        leases: {},
      },
    );
    await assert.rejects(result, (error: unknown) =>
      expected ? error instanceof SkillRejected && error.reason === expected : error === failure,
    );
    assert.equal(submits, 1);
  }
});
