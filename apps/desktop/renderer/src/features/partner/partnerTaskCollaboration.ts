import type { SkillMeta } from '@kodax-space/space-ipc-schema';
import { toolCallInput, type ProductToolCall } from '../session/productTools.js';

import { inlineSlashReferences, type SlashCommandNameLike } from '../../shell/skillSlash.js';
const EMPTY_SKILLS: readonly SkillMeta[] = [];
/** The tools that run a Skill by name. */
export const PARTNER_SKILL_TOOLS: ReadonlySet<string> = new Set(['skill', 'skill.invoke']);

export interface PartnerTaskSkillCatalog {
  readonly scopeKey: string;
  readonly skills: readonly SkillMeta[];
}

export function partnerTaskCollaborationScopeKey(
  projectRoot: string | null,
  sessionId: string | null,
): string {
  return JSON.stringify([projectRoot, sessionId]);
}

export function selectPartnerTaskSkillsForScope(
  catalog: PartnerTaskSkillCatalog,
  scopeKey: string,
): readonly SkillMeta[] {
  return catalog.scopeKey === scopeKey ? catalog.skills : EMPTY_SKILLS;
}

function addInstalledSkill(result: string[], installed: ReadonlySet<string>, value: unknown): void {
  if (typeof value !== 'string' || !installed.has(value) || result.includes(value)) return;
  result.push(value);
}

export function collectPartnerTaskSkillNames(input: {
  readonly skills: readonly SkillMeta[];
  readonly commands?: readonly SlashCommandNameLike[] | null;
  readonly messageTexts: readonly string[];
  readonly toolCalls: readonly ProductToolCall[];
  readonly expertSkillName?: string;
}): readonly string[] {
  const installed = new Set(input.skills.map((skill) => skill.name));
  const result: string[] = [];
  addInstalledSkill(result, installed, input.expertSkillName);

  for (const text of input.messageTexts) {
    for (const ref of inlineSlashReferences(
      text,
      input.commands === undefined ? [] : input.commands,
      true,
    )) {
      if (ref.kind === 'skill') addInstalledSkill(result, installed, ref.name);
    }
  }

  for (const call of input.toolCalls) {
    if (!PARTNER_SKILL_TOOLS.has(call.name)) continue;
    const toolInput = toolCallInput(call);
    addInstalledSkill(result, installed, toolInput.name ?? toolInput.skillName);
  }
  return result;
}
