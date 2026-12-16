import type { SpaceExtensionCommandActionT } from '@kodax-space/space-ipc-schema';

export type SkillTarget = Extract<
  SpaceExtensionCommandActionT,
  { type: 'composer.prepareSkill' }
>['target'];

export interface SkillHost {
  resolve(input: {
    sessionId: string;
    target: SkillTarget & { origin: 'extension' | 'builtin' };
  }): Promise<unknown>;
}

// The published revision 8 client cannot prove exact invocation or recover its receipt.
// Never connect, register built-ins or fall back to skill.list for a dependency check.
export function getSkillHost(): SkillHost | undefined {
  return undefined;
}
