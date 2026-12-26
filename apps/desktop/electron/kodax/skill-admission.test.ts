import assert from 'node:assert/strict';
import test from 'node:test';
import type { KodaXHostClient } from '@kodax-ai/kodax/client';
import { confirmedSkillRun, SkillRejected, submitExactSkill } from './skill-admission.js';

test('exact submissions distinguish documented refusals from uncertain delivery despite open reasons', async () => {
  for (const [kodaxCode, reason, expected] of [
    ['unauthorized', 'locked', 'denied'],
    ['forbidden', 'skill_policy_blocked', 'denied'],
    ['method_not_found', undefined, 'unsupported'],
    ['invalid_params', undefined, 'unsupported'],
    ['resync_required', 'skill_evidence_expired', 'stale'],
    ['resync_required', 'skill_evidence_mismatch', 'stale'],
    ['resync_required', 'skill_registration_changed', 'stale'],
    ['resync_required', 'skill_revision_changed', 'stale'],
    ['not_found', 'skill_not_found', 'stale'],
    ['conflict', 'skill_ambiguous', 'stale'],
    ['conflict', 'session_busy', 'busy'],
    ['conflict', 'request_id_reused', 'denied'],
    ['invalid_state', 'skill_unsupported_in_scope', 'denied'],
    ['unavailable', 'skill_registry_unavailable', 'unavailable'],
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

test('submitExactSkill enforces stale handoff check, structured refusals, and confirmedSkillRun validation', async () => {
  const requestId = crypto.randomUUID();
  const baseInput = {
    sessionId: 'north',
    requestId,
    text: 'audit',
    delivery: 'immediate' as const,
    leases: {},
  };
  const skill = {
    target: { kind: 'skill' as const, origin: 'extension' as const, provider: 'finance', key: 'expense' },
    evidence: 'proof',
  };

  await assert.rejects(
    submitExactSkill(
      {
        host: {
          connection: {},
          resolve: async () => assert.fail('unexpected resolve'),
          submit: async () => assert.fail('must not submit when handoff is no longer current'),
        },
        current: () => false,
        skill,
      },
      {} as KodaXHostClient<'local'>,
      baseInput,
    ),
    (error: unknown) => error instanceof SkillRejected && error.reason === 'stale',
  );

  await assert.rejects(
    submitExactSkill(
      {
        host: {
          connection: {},
          resolve: async () => assert.fail('unexpected resolve'),
          submit: async () => ({ state: 'rejected', reason: 'busy' }),
        },
        current: () => true,
        skill,
      },
      {} as KodaXHostClient<'local'>,
      baseInput,
    ),
    (error: unknown) => error instanceof SkillRejected && error.reason === 'busy',
  );

  await assert.rejects(
    submitExactSkill(
      {
        host: {
          connection: {},
          resolve: async () => assert.fail('unexpected resolve'),
          submit: async () => ({ input: { id: requestId, state: 'queued' } }),
        },
        current: () => true,
        skill,
      },
      {} as KodaXHostClient<'local'>,
      baseInput,
    ),
    /Skill receipt unconfirmed/,
  );

  assert.equal(
    confirmedSkillRun({ input: { id: requestId, sessionId: 'north', state: 'submitted', runId: 'run-1' } }, 'north', requestId),
    'run-1',
  );
  assert.equal(
    confirmedSkillRun({ input: { id: requestId, sessionId: 'south', state: 'submitted', runId: 'run-1' } }, 'north', requestId),
    undefined,
  );
  assert.equal(
    confirmedSkillRun({ input: { id: requestId, state: 'submitted', runId: 'has space' } }, 'north', requestId),
    undefined,
  );
});
