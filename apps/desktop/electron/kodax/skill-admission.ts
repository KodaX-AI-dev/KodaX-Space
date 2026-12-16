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
  const receipt = await handoff.host.submit(client, { ...input, skill: handoff.skill });
  const refusal = z
    .object({
      state: z.literal('rejected'),
      reason: z.enum(['stale', 'denied', 'busy']),
    })
    .strict()
    .safeParse(receipt);
  if (refusal.success) throw new SkillRejected(refusal.data.reason);
  const confirmed = z
    .object({
      input: z.object({
        id: z.literal(input.requestId),
        state: z.literal('submitted'),
        runId: z.string().max(128).regex(/^\S+$/),
      }),
    })
    .safeParse(receipt);
  if (!confirmed.success) throw new Error('Skill receipt unconfirmed');
  return confirmed.data.input.runId;
}
