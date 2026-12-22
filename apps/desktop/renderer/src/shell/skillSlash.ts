import {
  skillMetaSchema,
  slashCommandTokenSchema,
  type SkillMeta,
} from '@kodax-space/space-ipc-schema';

export interface SlashCommandNameLike {
  readonly name: string;
  readonly aliases?: readonly string[];
}

function normalizeSlashToken(value: string): string {
  return value.trim().toLowerCase();
}

export function hasSkillSlashConflict(
  name: string,
  commands: readonly SlashCommandNameLike[] = [],
): boolean {
  const target = normalizeSlashToken(name);
  return commands.some((command) => {
    if (normalizeSlashToken(command.name) === target) return true;
    return (command.aliases ?? []).some((alias) => normalizeSlashToken(alias) === target);
  });
}

export function skillSlashText(name: string): string {
  return `/${name}`;
}

export function safeSkillSlashText(
  name: string,
  commands: readonly SlashCommandNameLike[] | null = [],
): string {
  return !commands || hasSkillSlashConflict(name, commands)
    ? explicitSkillText(name)
    : skillSlashText(name);
}

// An explicit pick keeps its kind even if a command appears after discovery.
function explicitSkillText(name: string) {
  return `/skill:${name}`;
}

export function skillSlashInsertText(name: string): string {
  return explicitSkillText(name) + ' ';
}

export function skillSlashEchoText(name: string, args: readonly string[]): string {
  const rest = args.join(' ').trim();
  return rest ? `${skillSlashText(name)} ${rest}` : skillSlashText(name);
}

export function parseLegacySkillToken(token: string): string | null {
  const match = token.match(/^skill:(.+)$/i);
  return match?.[1] ?? null;
}

export function skillInsertToken(
  skill: Pick<SkillMeta, 'name' | 'path'>,
  commands: readonly SlashCommandNameLike[],
) {
  return {
    kind: 'skill' as const,
    label: safeSkillSlashText(skill.name, commands),
    value: explicitSkillText(skill.name),
    detail: skill.path,
  };
}

export interface InlineSlashReference {
  start: number;
  value: string;
  name: string;
  kind: 'command' | 'skill';
}

// Match complete references only. A URL or path segment cannot introduce a Skill.
// Unknown command catalogs leave bare references unverified. Explicit picks keep their kind.
export function inlineSlashReferences(
  text: string,
  commands: readonly SlashCommandNameLike[] | null,
  includeBareInline = false,
): InlineSlashReference[] {
  const refs: InlineSlashReference[] = [];
  const candidates = /(^|\s)\/([^\s，。！？；、,;!?"'()[\]<>]+)/gu;
  for (const match of text.matchAll(candidates)) {
    const start = match.index + match[1]!.length;
    const raw = match[2]!;
    const explicit = /^skill:/i.test(raw);
    if (!explicit && start !== 0 && !includeBareInline) continue;
    const token = raw.replace(/[.:]+$/u, '');
    const name = explicit ? token.slice(6) : token;
    const isCommand = !explicit && (!commands || hasSkillSlashConflict(name, commands));
    if (
      isCommand
        ? !slashCommandTokenSchema.safeParse(name).success
        : !skillMetaSchema.shape.name.safeParse(name).success
    )
      continue;
    refs.push({ start, value: '/' + token, name, kind: isCommand ? 'command' : 'skill' });
  }
  return refs;
}

/** Inline references show their kind with an icon, so the `/` and `/skill:` wire prefixes are noise. */
export function commandReferenceLabel(text: string): string {
  return text.replace(/^\/(?:skill:)?/i, '');
}
