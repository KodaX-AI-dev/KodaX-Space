// Skill discovery + invocation channels — FEATURE_035.
//
// KodaX skill 体系（user-/project-/plugin-/builtin-level SKILL.md frontmatter 注册）。
// Space wire：
//   - skill.discover  → 列所有允许显示在菜单中的 skill（meta only，不读 full body）
//   - skill.invoke    → compatibility-only prompt preview for older callers. Production
//                      execution uses one session.send carrying the raw slash text plus
//                      a name/args intent; main resolves trusted policy and admits the Run.

import { catalogCursor } from './catalog-cursor.js';
import { z } from 'zod';

// Skill 来源：跟 SDK SkillSource 严格对齐
const skillSourceSchema = z.enum(['user', 'project', 'plugin', 'builtin', 'learned']);

// Persisted references and the legacy invoke channel keep their original v1 limits.
export const configuredSkillNameSchema = z.string().min(1).max(64).regex(/^[a-z0-9][a-z0-9._:-]*$/);

// Skill 元数据（discover 输出）。description 上限同 slash command。
export const skillMetaSchema = z.object({
  // Keep the whole explicit reference. The Host inline parser stops before trailing punctuation.
  name: z
    .string()
    .min(1)
    .max(256)
    .regex(/^[a-z0-9](?:[a-z0-9._:-]*[a-z0-9_])?$/),
  description: z.string().max(512),
  /** 参数提示，如 '<filename>'。可空。*/
  argumentHint: z.string().max(128).optional(),
  source: skillSourceSchema,
  /** 已 discover 的 SKILL.md 绝对路径。用于"locate in OS"功能 + popover tooltip。*/
  path: z.string().min(1).max(4096),
});

// ---- Invoke: skill.discover ----
//
// 只需要 projectRoot —— skill discovery 不依赖 live SDK session。
// 用户从 Recents 恢复历史会话时 UI 有 sessionId 但 SDK 没 live session，
// 历史路径不该让 discover 失败。
export const skillDiscoverChannel = {
  name: 'skill.discover',
  direction: 'invoke',
  input: z.object({
    cursor: catalogCursor,
    projectRoot: z.string().min(1).max(4096),
    /** Also invalidate Space's compatibility registry on the first page. Menu rows come from skill.list. */
    forceReload: z.boolean().optional(),
  }),
  output: z.object({
    /** 每页最多 256 项。 */
    nextCursor: catalogCursor,
    skills: z.array(skillMetaSchema).max(256),
  }),
} as const;

// ---- Invoke: skill.invoke ----
//
// Compatibility-only preview: main 拿 name + args → SkillRegistry.invoke 返回 SkillInvokeResult，
// success → { ok:true, resolvedPrompt }，
// !success → { ok:false, error:string }
//
// Do not use this channel to execute a Skill. Splitting expansion from session.send loses the
// SDK's structured Skill policy, lifecycle and single idempotent admission boundary.
//
// args 与 slash.exec args 上限对齐 (max 20 strings @ 2048 char)，单 prompt 上限 1MB
// 在 session.send 处由 sessionSendChannel 把守，这里不重复 cap。
export const skillInvokeChannel = {
  name: 'skill.invoke',
  direction: 'invoke',
  input: z.object({
    sessionId: z.string().min(1),
    skillName: configuredSkillNameSchema,
    args: z.array(z.string().max(2048)).max(20),
  }),
  output: z.object({
    ok: z.boolean(),
    /** 仅 ok:true 有 — 已经 resolve $VAR / $ARGUMENTS / !`cmd` 的完整 prompt 文本。 */
    resolvedPrompt: z.string().max(1_048_576).optional(),
    /** 仅 ok:false 有 — user-displayable 失败原因（SKILL.md 解析失败 / dynamic context 执行失败 / ... ） */
    error: z.string().max(2048).optional(),
  }),
} as const;

const skillTarget = {
  target: z.enum(['user', 'project']),
  projectRoot: z.string().min(1).max(4096).optional(),
};

// ---- Invoke: skill.install ----
//
// Validates and copies a skill folder or .zip chosen in a main-owned file dialog.
export const skillInstallChannel = {
  name: 'skill.install',
  direction: 'invoke',
  input: z.object({ source: z.enum(['directory', 'archive']), ...skillTarget }).strict(),
  output: z
    .object({
      cancelled: z.boolean().optional(),
      installed: z.boolean().optional(),
      name: z
        .string()
        .regex(/^[a-z0-9][a-z0-9._:-]{0,63}$/)
        .min(1)
        .max(64)
        .optional(),
      installDir: z.string().min(1).max(4096).optional(),
      targetDir: z.string().min(1).max(4096).optional(),
    })
    .strict(),
} as const;

// ---- Invoke: skill.openDirectory ----
//
// Main resolves the user or project skills directory, creates it when missing, and opens it in
// the OS file manager. The renderer never supplies the path.
export const skillOpenDirectoryChannel = {
  name: 'skill.openDirectory',
  direction: 'invoke',
  input: z.object(skillTarget).strict(),
  output: z.object({ path: z.string().min(1).max(4096) }).strict(),
} as const;

export type SkillMeta = z.infer<typeof skillMetaSchema>;
export type SkillSource = z.infer<typeof skillSourceSchema>;
