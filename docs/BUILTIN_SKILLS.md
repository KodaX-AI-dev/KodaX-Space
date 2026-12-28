# Space builtin skill maintenance

> 2026-12-28 · [Space 0.2.0-alpha.7](releases/v0.2.0-alpha.7-release-readiness.md) 使用 KodaX 0.8.0-alpha.6 (kodax/2 revision 11)。随包分发 18 个内置 Skill。wiki 区分项目挂载和临时维护。用 space_manual 的 wiki 和 extensions 主题查询操作，用 SDK 的 kodax_manual 查询底层机制。

> 2026-12-23 版本基线：Space `0.2.0-alpha.4` / Registry SDK `0.8.0-alpha.4`（内置 Skill 集合不变，随包仍为 18 个）。打包解包策略升级后，内置 Skill 及其脚本所需纯 JS 包（`yaml`、`fflate`、`jszip`、`pngjs`、`fast-xml-parser`、`pptxgenjs`）改为在 `afterPack` 中以单文件 esbuild bundle 落盘于 `app.asar.unpacked/node_modules`，仍由 `npm run skills:check`、`consolidate-unpacked-deps.test.mjs` 与 `smoke-pack` 校验完整性。发布门见 [0.2.0-alpha.4 发布记录](releases/v0.2.0-alpha.4-release-readiness.md)；下方记录保留原语境。

> 2026-12-22 版本基线：Space `0.2.0-alpha.2` / Registry SDK `0.8.0-alpha.3`（SDK 与内置 Skill 集合不变，随包仍为 18 个）。本版只带入 `v0.2.0-alpha.1` 之后的六个修复，不新增或修改内置 Skill；发布门见 [0.2.0-alpha.2 发布记录](releases/v0.2.0-alpha.2-release-readiness.md)；下方记录保留原语境。

> 2026-12-21 版本基线：Space `0.2.0-alpha.1` / Registry SDK `0.8.0-alpha.3`（`0.2.0` 线首个预发布）。随包内置 Skill 增至 **18 个**（在原 17 个基础上新增第一方内置 Skill `wiki`，支撑 F154 LLM Wiki 知识库整理与检索，位于 `resources/first-party-skills/wiki` 并同步至 `resources/builtin-skills/wiki`）；SDK 侧内置 Skill 发现另覆盖 `visual-craft`（与 `visual-review` 并列）。所有内置 Skill 继续以实体文件解包在 `app.asar.unpacked`，由 `npm run skills:check` 与打包 smoke 校验完整性。发布门见 [0.2.0-alpha.1 发布记录](releases/v0.2.0-alpha.1-release-readiness.md)；下方 `0.1.47` 及更早基线记录保留原语境。

> 2026-12-10 版本基线：Space `0.1.47` / Registry SDK `0.7.97`（0.1.47 线的首个正式发布）。内置 Skill 仍为 17 个；本版把 SDK 升到 0.7.97 正式版（自定义 Provider 的 `baseProvider`、循环断路器与 `RUNAWAY_STREAM`、KodaX 状态目录只匹配顶层、沙箱凭据隔离、Skill 符号链接越界拦截、Windows shell 加固），其中符号链接拦截由 SDK 在 Skill 加载与 `skill` 工具执行时负责，内置 Skill 以实体文件解包在 `app.asar.unpacked`，不受影响；不涉及内置 Skill 的分发、`SKILL.md` 内容或打包完整性门禁。本轮发布状态、验收与未关闭边界见 [0.1.47 发布记录](releases/v0.1.47-release-readiness.md)；下方 rc.11 与更早的基线记录保留原语境。

> 2026-12-07 版本基线：Space `0.1.47-rc.11` / Registry SDK `0.7.97-rc.11`。内置 Skill 仍为 17 个；本版把 SDK 升到 rc.11（Windows 原生辅助程序改为就地运行、原生组件失败的四个不可重试错误码、经 junction 迁移的配置目录、`kodax-windows-sandbox.exe` 的版本信息与 `asInvoker` 清单），不涉及内置 Skill 的分发、`SKILL.md` 内容或打包完整性门禁。本轮发布状态、验收与未关闭边界见 [rc.11 发布记录](releases/v0.1.47-rc.11-release-readiness.md)；下方 rc.10 与更早的基线记录保留原语境。

> 2026-12-04 版本基线：Space `0.1.47-rc.10` / Registry SDK `0.7.97-rc.10`。内置 Skill 仍为 17 个；本版把 SDK 升到 rc.10（“完全访问”的询问范围收窄、直接写入 `extensions/` 与 `integrations/`、审查模型默认值由 Host 读取、MiniMax 目录变更、短 API Key 的流式回复修复），不涉及内置 Skill 的分发、`SKILL.md` 内容或打包完整性门禁。本轮发布状态、验收与未关闭边界见 [rc.10 发布记录](releases/v0.1.47-rc.10-release-readiness.md)；下方 rc.9 与更早的基线记录保留原语境。

> 2026-12-02 版本基线：Space `0.1.47-rc.9` / Registry SDK `0.7.97-rc.7`。内置 Skill 仍为 17 个，SDK 不变；本版的变化（轮换后的 license 公钥、设置里打开用户/项目技能目录与安装选择框从“下载”开始）不涉及内置 Skill 的分发与打包完整性门禁。本轮发布状态、验收与未关闭边界见 [rc.9 发布记录](releases/v0.1.47-rc.9-release-readiness.md)。

> 2026-12-01 版本基线：Space `0.1.47-rc.8` / Registry SDK `0.7.97-rc.7`。内置 Skill 仍为 17 个，SDK 不变；本版的变化（纯文本模型附带图片提前提示与拒收恢复、未发送/未送达消息排序修复）不涉及内置 Skill 的分发与打包完整性门禁。本轮发布状态、验收与未关闭边界见 [rc.8 发布记录](releases/v0.1.47-rc.8-release-readiness.md)；下方 rc.7 与更早的基线记录保留原语境。

> 2026-12-01 版本基线：Space `0.1.47-rc.7` / Registry SDK `0.7.97-rc.7`。内置 Skill 仍为 17 个；本版的变化（粘贴文件引用、SDK rc.7 的权限询问与 Windows 沙箱修复、写明系统的发布文件名、Linux 启动画面修复）不涉及内置 Skill 的分发与打包完整性门禁，SDK rc.7 的状态写入限制不含 Skill 目录。本轮发布状态、验收与未关闭边界见 [rc.7 发布记录](releases/v0.1.47-rc.7-release-readiness.md)；下方 rc.6 与更早的基线记录保留原语境。

> 2026-11-30 版本基线：Space `0.1.47-rc.6` / Registry SDK `0.7.97-rc.6`。内置 Skill 仍为 17 个，SDK 不变，本版的功能变化（设置“已归档”页、时间线末端的 Run 标记、侧栏底部栏与提醒标记）不涉及内置 Skill 的分发与打包完整性门禁。本轮发布状态、验收与未关闭边界见 [rc.6 发布记录](releases/v0.1.47-rc.6-release-readiness.md)；下方 rc.5 与更早的基线记录保留原语境。

> 2026-11-29 版本基线：Space `0.1.47-rc.5` / Registry SDK `0.7.97-rc.6`。内置 Skill 仍为 17 个，本版没有增减；SDK rc.5 / rc.6 不改变内置 Skill 的分发与打包完整性门禁。本轮发布状态、验收与未关闭边界见 [rc.5 发布记录](releases/v0.1.47-rc.5-release-readiness.md)；下方 rc.4 与更早的基线记录保留原语境。

> 2026-11-28 版本基线：Space `0.1.47-rc.4` / Registry SDK `0.7.97-rc.4`。内置 Skill 为 17 个：不再随包发布 `huashu-design`（固定上游快照已停止同步，其背景音乐与风格样张约 37 MB），需要它的用户可作为用户或项目 Skill 安装。本轮发布状态、验收与未关闭边界见 [rc.4 发布记录](releases/v0.1.47-rc.4-release-readiness.md)；下方 beta.3 与更早的基线记录保留原语境。

> 2026-11-14：当前工作树已升级为 SDK `0.7.97-beta.9`（Registry），见 [beta.9 适配](releases/kodax-beta9-space-adaptation.md)、[beta.8 适配](releases/kodax-beta8-space-adaptation.md)、[beta.7 适配](releases/kodax-beta7-space-adaptation.md)；下方 alpha.5 发布准备记录保留原语境。

> 2026-11-21 版本基线：Space `0.1.47-beta.3` / Registry SDK `0.7.97-beta.13`。内置 Skill 脚本在打包版中从 `app.asar.unpacked` 运行，脚本依赖的 npm 包（yaml、fflate）一并解包并由打包 smoke 校验；Windows 注册等待占用 `extensions.json` 的扫描器；集成健康（含 Skills）每 2 秒走 Host 轻量健康查询。Settings 的用户/项目 ZIP 与文件夹安装接受最多 32,768 个文件的技能（Issue 253）。本轮发布状态、验收与未关闭边界见 [beta.3 发布记录](releases/v0.1.47-beta.3-release-readiness.md)；beta.2/beta.1/alpha.5/alpha.4 基线记录保留为已发布历史，下方带日期的旧记录保留历史语境。

KodaX Space ships its own vetted skills from `resources/builtin-skills`. They are
installed with the application under `resources/builtin-skills`, registered
automatically at startup, and presented by Space as `builtin`.

The files stay outside `app.asar` deliberately. Skill-owned Python, Node, and
shell scripts need ordinary filesystem paths. Users do not need to install the
skill itself separately. Optional upstream workflows (for example browser,
video, TTS, or AI-review export pipelines) may still require their documented
Node/Python packages, Playwright browser binaries, `ffmpeg`, a POSIX-compatible
shell, or API credentials. Builtin delivery does not embed those external
command runtimes.

## Discovery with the Coder daemon

When Coder uses the shared Runtime daemon, Composer discovery merges two bounded catalogs:

1. the installer-owned Space builtin subset; and
2. the Runtime daemon Skill catalog.

The merge is by exact Skill name. A Space builtin is emitted first and wins a collision so the
entry shown in slash completion resolves through the same local registry used by `skill.invoke`;
duplicate rows are never shown. User/project precedence remains the KodaX registry's responsibility
and is not changed by this merge.

Failure remains fail-soft for discovery: if the local builtin subset cannot be read, Space returns
the daemon catalog; if daemon discovery fails, Space falls back to the complete local registry. The
IPC result still validates each item and keeps the existing 256-entry cap.

## Source of truth

- `resources/builtin-skills.sources.json` declares either an upstream repository
  and its approved redistribution inputs, or a Space-owned path under
  `resources/first-party-skills/`.
- `resources/builtin-skill-patches/` contains reviewable Space-specific changes.
- `resources/builtin-skills.lock.json` records the resolved upstream commit or
  content-addressed first-party revision, patch hashes, and SHA-256/size of every
  shipped file.
- `resources/builtin-skills/` is the generated, vendored snapshot.

Only content whose license permits copying, modification, and redistribution may
be added. A changed upstream license hash stops synchronization and requires
manual legal review.

## Updating from upstream

```bash
npm run skills:update
npm run skills:check
```

`skills:update` clones configured upstream branches or reads declared
first-party sources, verifies approved license hashes where applicable, rejects
symlinks, secrets, and dynamic-context shell tokens, applies Space patches, and
rewrites both the vendored tree and integrity lock.

## First-party platform expert skills

`feishu-office-suite` is the first Space-owned platform expert Skill. Its
editable source lives in `resources/first-party-skills/feishu-office-suite`; the
generated copy under `resources/builtin-skills/` is the packaged artifact. The
Skill routes only to Partner's typed Feishu document and Base tools. It does not
replace connector authorization, expose a raw CLI, or claim support for the
rest of the Feishu product suite.

First-party revisions use `first-party:<sha256>` over the complete source file
manifest. `skills:check` therefore fails when either the authored source or the
generated packaged copy drifts from the lock.

Review the resulting diff before committing:

1. Read upstream release notes and the full current license.
2. Confirm the resolved revisions in `resources/builtin-skills.lock.json`.
3. Check that every Space patch still expresses the intended policy.
4. Run the skill-specific tests, `npm run typecheck`, and a real package smoke.

Recommended maintenance policy:

1. Update through a dedicated dependency-style pull request, never as an
   unreviewed side effect of a product change.
2. Resolve a new upstream Git commit only when intentionally requested; do not
   follow a moving branch during packaging.
3. Treat license-hash or patch-context changes as manual-review blockers.
4. Review upstream additions as executable supply-chain input, including nested
   scripts, binaries, prompts, network behavior, and external commands.
5. Land the regenerated tree, source manifest changes, patches, and integrity
   lock together.
6. Run the complete release gate on the final candidate. A previously packaged
   snapshot does not validate a newly synchronized tree.

The synchronizer performs a case-insensitive forbidden-text check after all
patches. An upstream rename or newly introduced signature must stop the update
for review; do not weaken the scan to make a moving patch pass. The MIT license
and upstream authorship remain in the shipped snapshot even though generated
user output carries no default tool promotion.

For a local preview of already installed sources:

```bash
npm run skills:update:installed
npm run skills:check:installed
```

This reads matching directories from `~/.agents/skills`. It is useful for local
inspection. The normal `skills:check`, release tests, and release builds reject
these `installed:` revisions; regenerate with `npm run skills:update` before
shipping so the lock records an auditable Git commit.

## Packaging regression guard

`scripts/smoke-pack.mjs` requires the packaged Space builtin file set to match
the integrity lock exactly, then compares every byte. It also verifies that
KodaX SDK builtin Markdown remains inside `app.asar`, that every KodaX builtin
Skill file is present in `app.asar.unpacked` (builtin scripts run under a real
`node`), and that every package a builtin Skill script imports (for example
`yaml` or `fflate`) is unpacked under `app.asar.unpacked/node_modules`. Source
synchronization also rejects broken or escaping local Markdown links. A missing
or unexpected resource, stale patch, invalid link, or changed byte fails
validation instead of producing a partially working release.

The current release gate and artifact expectations are tracked in the
[v0.1.43 release-readiness checklist](releases/v0.1.43-release-readiness.md).

## Current license exclusion

The locally installed `pdf`, `pptx`, `xlsx`, and `docx` skills carry Anthropic
terms that explicitly prohibit retaining, copying, modifying, or distributing
the materials outside the service. Those copies must not be vendored into
KodaX Space. Use a redistributable implementation or obtain explicit
redistribution permission before adding equivalent builtin skills.

F137 plans independent Chinese-first `docx`, `pdf`, `xlsx`, and `pptx`
implementations for `v1.5.0` (moved from `v0.2.15`), bound as one Space document Host Tool for Coder and Partner. Their design starts from Space's own document
contracts and public format/library documentation; a later capability-only
comparison is recorded without copying or translating proprietary prompts,
code, examples, assets, tests, or structure. GA uses bounded Worker/child-process
inspection and execution, cancellable jobs, and truthful validation while
delivering complete format workflows. F137 owns reusable native PPTX mechanics;
F129 (`v1.6.0`) later reuses them for Studio and target-Office verification. Adapter-backed
OCR/recalculation/render operations remain unavailable only when their adapters
or functional/fidelity fixtures do not qualify; the `post-v1.x` F138 OS sandbox
is not a prerequisite. First-party authored sources are kept separate from
generated builtin snapshots. See
[the v1.5.0 design](features/v1.5.0.md).
