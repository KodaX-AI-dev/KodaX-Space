import type { SkillMeta } from '@kodax-space/space-ipc-schema';
import { toolCallInput, type ProductToolCall } from '../session/productTools.js';

const SKILL_REFERENCE = /\/(?:skill:)?([a-z0-9][a-z0-9._:-]{0,63})(?=$|\s|["'，。；、])/giu;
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
  readonly messageTexts: readonly string[];
  readonly toolCalls: readonly ProductToolCall[];
  readonly expertSkillName?: string;
}): readonly string[] {
  const installed = new Set(input.skills.map((skill) => skill.name));
  const result: string[] = [];
  addInstalledSkill(result, installed, input.expertSkillName);

  for (const text of input.messageTexts) {
    for (const match of text.matchAll(SKILL_REFERENCE)) {
      addInstalledSkill(result, installed, match[1]);
    }
  }

  for (const call of input.toolCalls) {
    if (!PARTNER_SKILL_TOOLS.has(call.name)) continue;
    const toolInput = toolCallInput(call);
    addInstalledSkill(result, installed, toolInput.name ?? toolInput.skillName);
  }
  return result;
}
