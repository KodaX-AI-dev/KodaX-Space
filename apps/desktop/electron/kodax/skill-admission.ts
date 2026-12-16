import { z } from 'zod';
import type { SkillHandoff, SkillHost } from './skill-host.js';

export class SkillRejected extends Error {
  constructor(readonly reason: 'stale' | 'denied' | 'busy') {
    super('Skill not admitted');
  }
}

export async function submitExactSkill(
  handoff: SkillHandoff,
  client: Parameters<SkillHost['submit']>[0],
  input: Omit<Parameters<SkillHost['submit']>[1], 'skill'>,
) {
  if (!handoff.current()) throw new SkillRejected('stale');
  handoff.onSubmit?.();
  const receipt = await handoff.host.submit(client, { ...input, skill: handoff.skill });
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
