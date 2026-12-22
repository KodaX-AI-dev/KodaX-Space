import { z } from 'zod';
import { isHostError } from './runtime/host-catalog.js';
import type { SkillHandoff, SkillHost } from './skill-host.js';

export class SkillRejected extends Error {
  constructor(readonly reason: 'stale' | 'denied' | 'busy' | 'unsupported' | 'unavailable') {
    super('Skill not admitted');
  }
}

// Only documented pre-admission refusals unlock a new confirmation. Transport
// errors and unrecognized replies leave the original operation frozen.
const refusals = [
  ['resync_required', 'skill_evidence_expired', 'stale'],
  ['resync_required', 'skill_evidence_mismatch', 'stale'],
  ['resync_required', 'skill_registration_changed', 'stale'],
  ['resync_required', 'skill_revision_changed', 'stale'],
  ['not_found', 'skill_not_found', 'stale'],
  ['conflict', 'skill_ambiguous', 'stale'],
  ['conflict', 'session_busy', 'busy'],
  ['conflict', 'request_id_reused', 'denied'],
  ['unauthorized', undefined, 'denied'],
  ['forbidden', undefined, 'denied'],
  ['invalid_state', 'skill_unsupported_in_scope', 'denied'],
  ['invalid_params', undefined, 'unsupported'],
  ['method_not_found', undefined, 'unsupported'],
  ['unavailable', 'skill_registry_unavailable', 'unavailable'],
] as const;

function handleSkillError(error: unknown): never {
  const refusal = refusals.find(([code, reason]) => isHostError(error, code, reason));
  if (refusal) throw new SkillRejected(refusal[2]);
  throw error;
}

export async function submitExactSkill(
  handoff: SkillHandoff,
  client: Parameters<SkillHost['submit']>[0],
  input: Omit<Parameters<SkillHost['submit']>[1], 'skill'>,
) {
  if (!handoff.current()) throw new SkillRejected('stale');
  handoff.onSubmit?.();
  const receipt = await handoff.host
    .submit(client, { ...input, skill: handoff.skill })
    .catch(handleSkillError);
  const refusal = z
    .object({
      state: z.literal('rejected'),
      reason: z.enum(['stale', 'denied', 'busy']),
    })
    .strict()
    .safeParse(receipt);
  if (refusal.success) throw new SkillRejected(refusal.data.reason);
  const runId = confirmedSkillRun(receipt, input.sessionId, input.requestId);
  if (!runId) throw new Error('Skill receipt unconfirmed');
  return runId;
}

export function confirmedSkillRun(receipt: unknown, sessionId: string, inputId: string) {
  const confirmed = z
    .object({
      input: z.object({
        id: z.literal(inputId),
        sessionId: z.literal(sessionId).optional(),
        state: z.literal('submitted'),
        runId: z.string().max(128).regex(/^\S+$/),
      }),
    })
    .safeParse(receipt);
  return confirmed.data?.input.runId;
}
