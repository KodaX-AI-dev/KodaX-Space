import type { SpaceExtensionCommandActionT } from '@kodax-space/space-ipc-schema';
import type { KodaXHostClient, HostCallParams } from '@kodax-ai/kodax/client';

export type SkillTarget = Extract<
  SpaceExtensionCommandActionT,
  { type: 'composer.prepareSkill' }
>['target'];

type ExactTarget = SkillTarget & { origin: 'extension' | 'builtin' };

export interface SkillHandoff {
  host: SkillHost;
  skill: { target: ExactTarget; evidence: string };
  current: () => boolean;
  onSubmit?: () => void;
}

export interface SkillHost {
  resolve(input: { sessionId: string; target: ExactTarget }): Promise<unknown>;
  submit(
    client: KodaXHostClient<'local'>,
    request: {
      requestId: string;
      sessionId: string;
      text: string;
      delivery: 'immediate';
      leases: NonNullable<HostCallParams<'input.submit'>['leases']>;
      skill: SkillHandoff['skill'];
    },
  ): Promise<unknown>;
}

// The published revision 8 client cannot prove exact invocation or recover its receipt.
// Never connect, register built-ins or fall back to skill.list for a dependency check.
export function getSkillHost(): SkillHost | undefined {
  return undefined;
}
