# F154 — LLM Wiki Knowledge Base 测试指南

设计：[F154](../features/v0.2.6.md#feature_154-llm-wiki-knowledge-base) | 模式参考：[llm-wiki.md](../llm-wiki.md) | 架构对比：[anthropic-knowledge-wiki-vs-f154-2026-12-05.md](../research/anthropic-knowledge-wiki-vs-f154-2026-12-05.md)

## 前置条件

- 使用隔离测试数据根（设置 → 常规 → 数据位置，或启动环境变量 `KODAX_HOME=<临时目录>`），避免影响日常真实知识库与会话。
- 验证 Space 0.2.0-beta.1 时使用锁文件中的 `@kodax-ai/kodax@0.8.0-beta.1`（kodax/2 revision 13，含 ADR-114 异步状态索引锁与独立临时会话清理）。下方历史记录保留原语境。

## 重复入库跳过与只读/Shell 边界加固（0.2.0-beta.1）

1. 对同一份未修改的源文件再次发起入库，确认入库估算对话框标注「未变化」，跳过重复拷贝与模型调用（0 Token 消耗），且入库提示词与提取影子不包含本机绝对源路径。
2. 在未挂载知识库的会话中，使用文件工具、代码分析工具或常规 `bash` 命令探测 `wikis.json` 或 `<KODAX_HOME>/wikis/`，确认被 `tool:before` 拦截且不影响正常项目工作区命令。
3. 将知识库以只读挂载到项目，确认会话既无法修改知识库目录内文件，也无法修改 `.wiki/manifest.json` 指向的外部原始源文件（项目工作区与可写知识库不受影响）。
4. 自动化回归运行 `node --test scripts/test/space-builtins-wiki-guard.test.mjs` 与 `node --test --import tsx apps/desktop/electron/wiki/maintenance-runner.test.ts apps/desktop/electron/wiki/session-sync.test.ts apps/desktop/renderer/src/features/wiki/WikiPanel.test.tsx`。
- 至少配置 1 个可用 Provider；如需验证 Provider 白名单拦截（Q11/Q21），建议配置 2 个不同 Provider。
- 准备 1 个本地项目目录（用于挂载知识库与测试项目库 `<项目>/.agent/wiki/`）、1 个已有 Markdown 文件夹或 Obsidian 库（验证无损接入）、以及若干待入库样本文件（含 `.md`/`.txt` 与至少 1 份二进制 `.pdf`/`.docx`/`.xlsx`/`.pptx`）。

## 自动化覆盖

| 范围 | 命令 |
| --- | --- |
| 构建与内置 Skill 校验（含内置 `wiki` Skill） | `npm run build:smoke` |
| 全仓 TypeScript 类型检查 | `npm run typecheck` |
| IPC Schema 契约测试（含 `wiki.*` 全部通道与退役旧 `partner.kb.*`） | `npm test -w @kodax-space/space-ipc-schema` |
| Seam 1 — 纯 TS Wiki 核心（模板初始化、清单哈希、快照 Diff/Undo、确定性 Lint、挂载装配、Q14 迁移与回滚） | `node --test --import tsx apps/desktop/electron/wiki/*.test.ts` |
| Seam 2 — `wiki.*` IPC 契约与维护会话、二进制抽取、两层体检 | `node --test --import tsx apps/desktop/electron/ipc/wiki.test.ts` |
| Partner Sources FTS5 与 Context Broker 回归（确认 FTS5 链路无损） | `node --test --import tsx apps/desktop/electron/kodax/partner-profile.test.ts apps/desktop/electron/test/partner-context-broker.test.ts apps/desktop/electron/test/partner-durable-store-atomic.test.ts apps/desktop/electron/test/partner-profile.test.ts apps/desktop/electron/test/partner-source-ingestion.test.ts apps/desktop/electron/test/partner-source-store.test.ts apps/desktop/electron/test/partner-source-tool.test.ts` |
| 渲染层组件与 `[[wikilink]]` / 面板 / 体检 / 存回单元测试 | `node --test --import tsx apps/desktop/renderer/src/features/wiki/*.test.ts apps/desktop/renderer/src/features/wiki/*.test.tsx apps/desktop/renderer/src/features/partner/PartnerSourcesSurface.test.tsx` |
| Playwright Electron 全链路 E2E（Q14 启动迁移、建库/模板、可写/只读挂载、项目外 `[[wikilink]]` 跳转、变更查看与一键撤销） | `npx playwright test tests/e2e/wiki-knowledge-base.spec.ts` |

## 人工验收场景

### A. 四档模板建库与存储位置（Q3/Q12/Q15/Q30/Q33）

1. 在 **Coder** 左侧导航点击“知识库”打开 `WikiPanel`；切换到 **Partner** 界面确认顶部/右侧详情区同样可直达同一 `WikiPanel`。
2. 点击新建，分别选择 4 套模板验证初始 `schema.md` 与目录结构（`raw/`、`wiki/`、`index.md`、`log.md`、`schema.md`、`.wiki/policy.json`、`.wiki/manifest.json`）：
   - `通用（general）`
   - `项目（project）`（选择项目范围时默认创建在 `<项目>/.agent/wiki/` 并自动以可写挂载到当前项目）
   - `研究（research）`
   - `专题资料室 / 尽调与审查（dossier）`
3. 确认用户级知识库默认落在 `<KODAX_HOME>/wikis/<safe-id>/`，点击卡片“在文件夹中打开”可直接在系统文件管理器定位。

### B. 已有 Obsidian 库无损接入与取消登记（Q3/Q13）

1. 准备一个含 `.obsidian/`、中文文件名（如 `产品方案.md`）、含空格文件名及无 YAML frontmatter 的现有 Markdown 目录，并事先写入自定义 `index.md`。
2. 在 `WikiPanel` 点击“登记已有文件夹”选择该目录：
   - 确认原有 `index.md` 与所有 `.md` 文件字节级原样保留，不被覆盖。
   - 点击“浏览”打开页面并点击中文/空格标题及 `[[wikilink]]` 跳转正常。
3. 对该库执行“取消登记”：确认仅从本机登记表和项目挂载中移除，磁盘上的原文件夹与文件完全保留。

### C. 多库挂载、可写 / 只读硬锁与边界保护（Q2/Q34）

1. 在同一项目中勾选挂载 2 个以上 wiki，将其中 1 个切换为 **只读**、另 1 个保持 **可写**。
2. 在对话中要求 Agent 向只读 wiki 写入新页面：
   - 确认 `write`/`edit` 工具在所有权限模式（含 Full Access）下被 KodaX `readOnlyRoots` 硬拒绝；
   - 在 `plan`/`accept-edits`/`auto` 模式下，`bash` 写该目录亦被 OS 沙箱拦截。
3. 在对话中要求 Agent 向可写 wiki 写入页面：正常完成写入。
4. 边界验证（Windows）：若尝试把当前项目的祖先目录登记为只读 wiki 并挂载，界面应明确提示工作区路径冲突而不会导致整个会话沙箱启动失败。

### D. Provider 白名单隐私拦截（Q11/Q21/Q31）

1. 打开某 wiki 的设置编辑器，将“允许的模型供应商”限制为仅允许 Provider A（例如 `anthropic`），保存。
2. 当会话使用 Provider A 时：该 wiki 正常挂载并在会话说明中列出。
3. 将会话切换为 Provider B（未在白名单内）：
   - 确认 `WikiPanel` 对该卡片显示“当前供应商不允许”提示与原因；
   - 确认本会话中不再向模型暴露该 wiki 路径、不列入 `writableRoots`/`readOnlyRoots`，且点击消息“存入知识库”无法选择该受限库。
4. 清空白名单（恢复不限制）：切回任意 Provider 均可正常挂载。

### E. 二进制资料入库（PDF/DOCX/XLSX/PPTX）、Token 预估与批量 Organize（Q4/Q5/Q10/Q25/Q35）

1. 点击某可写 wiki 的“加入资料”或直接拖入 1 份 PDF/DOCX 文件：
   - 弹出 Token 预估确认框，标注需二进制抽取及预估输入/输出 Token；
   - 确认后观察进度横幅（`extracting` → `ingesting` → `done`），确认主会话列表不闪现后台 `temporary: true` 维护会话；
   - 检查磁盘：原文件完整保留在 `raw/`，`.wiki/extracted/` 下生成带 `[SOURCE: <origin> | part n of N]` 头的纯文本旁路，`.wiki/manifest.json` 记录 `sha256` 与 `extractedPaths`，`log.md` 记录实际 Token 用量。
2. 一次性拖入 **≥ 3 份**资料：
   - 确认预估框展示总 Token 预估，并默认勾选“入库完成后执行一次全局 Organize 整理”；
   - 运行完成后验证按单份文档轮转入库 + 收尾 Organize 阶段产出清晰变更快照；也可中途点击“取消”验证中止行为。
3. 外部修改某份已入库原文件后刷新 `WikiPanel`：
   - 确认出现“源文件有更新，重新加入”提示；确认重新加入后旧版本保留在 `raw/`，新版本作为新资料入库。

### F. 两层体检（确定性 Lint + LLM 语义体检与按项修复）（Q9/Q26/Q36）

1. 连续入库若干份资料后，确认卡片与阅读器体检标签上出现轻量的“建议体检”提示。
2. 打开“体检（Health Check）”标签，查看第 1 层 6 项确定性检查：
   - 故意制造 1 条断链（`[[不存在的页]]`）、1 条带路径/后缀链接（`[[wiki/foo.md]]`）、1 个孤立页、1 处 `index.md` 漏登、1 处 `raw/` 手动篡改：确认均能准确检出并按严重级别分组；
   - 验证 `wiki/open_questions.md` 中的红链归入 `frontier_redlink`（info）而非错误断链；
   - 验证中文文件名、含空格标题与无 YAML frontmatter 的 Obsidian 页面 **0 误报**。
3. 点击“运行 LLM 语义体检”：在 `temporary: true` 维护会话中检出矛盾、过期声明、缺失页面或建议交叉链接。
4. 勾选部分问题点击“修复所选项”：确认在维护会话中按 Organize 契约修复、生成变更快照，并支持在“变更”标签一键撤销。

### G. 对话内查询、`[[wikilink]]` 跳转、Q8 存回、Q27 加资料与一键撤销（Q6/Q7/Q8/Q19/Q20/Q27）

1. 在 Coder 或 Partner 会话中提问并让 Agent 查知识库：
   - 确认回复中的 `[[页面]]` 渲染为可点击链接；点击后在 `WikiReaderView` 中直接打开项目外 wiki 页面，且页面内 `[[wikilink]]` 可继续跳转并支持前进/后退历史。
2. 点击某条助手消息底部的“存入知识库（Save to Wiki）”（Q8），选择目标可写 wiki：
   - 确认在当前会话中执行写入，Run 结束后自动生成变更快照（含每页 `+X/-Y` 行数）。
3. 在对话中直接让 Agent 把外部文件复制进 `raw/` 并入库（Q27）：
   - 确认 Run 结束后自动补记 `raw/` 文件 sha256 到 `.wiki/manifest.json` 并在变更记录中展示。
4. 在 `WikiPanel` 打开“变更（Changes）”标签，点击任意快照的 **撤销（Undo）** 并在确认弹窗确认：
   - 确认该次 Run 新增的文件被删除、修改的文件按基线字节级恢复、快照标记为已撤销，且 `log.md` 追加一条 `undo` 记录。

### H. Q14 旧 `partner-kb.json` 无损迁移、回退与 Partner Sources FTS5 共存

1. 在隔离测试数据根 `<KODAX_HOME>/space/partner-kb.json` 预置一份含多项目、普通页、归档页（`status: "archived"`）及 `source` 页的旧 Partner KB JSON，记录其 SHA-256。
2. 启动 Space 并打开原项目：
   - 确认 `<KODAX_HOME>/wikis/<project-slug>-kb/` 已自动生成并按可写挂载到原项目；
   - 确认普通页位于 `wiki/<slug>.md`、归档页位于 `wiki/archived/<slug>.md`、含正文的来源页导出为 `wiki/sources-migrated.md`、`.wiki/manifest.json` 保留 `legacySourceId`、`index.md` 按原 `pageType` 分组、`log.md` 含 `migrate` 记录；
   - 确认原 `<KODAX_HOME>/space/partner-kb.json` 的 SHA-256 字节级未变（只读备份）。
3. 重启 Space 第二次：确认迁移严格幂等，不重复创建 wiki 或覆盖用户修改。
4. 验证回退流程：在 `WikiPanel` 取消登记导出的 wiki 并删除 `<KODAX_HOME>/wikis/<id>/`，确认原 `partner-kb.json` 仍完好无损。
5. 切换到 Partner 模式，在左侧“资料（Sources）”面板添加项目文件并提问：
   - 确认旧 `KnowledgeBasePanel` 及 5 个 `partner_kb_*` 工具已退役，但 Partner Sources 附件与 SQLite FTS5 索引、证据引用（`#kodax-cite-...`）仍完整可用。

## 失败排查

- **ADR-091 保留名告警**：若 wiki 位于 `<KODAX_HOME>/wikis/` 下且包含 `config.json`、`auth.json*`、`.env`、`.ssh`、`credentials` 等通用敏感文件名，核心模块与体检会发出 `reserved_name` 警告且 Agent 无法自动写入该文件——重命名文件或将其移出知识库即可。
- **Windows 只读挂载与工作区冲突**：KodaX Windows 沙箱禁止 `readOnlyRoot` 成为 `workspaceRoot` 的祖先目录；若命中冲突，请将 wiki 移至项目外的 `<KODAX_HOME>/wikis/` 或项目内的 `.agent/wiki/`。
- **二进制资料抽取失败**：确认 `dist-electron/partner-source-extraction-worker.js` 已通过 `npm run build:smoke` 生成，且目标文件未损坏或加密。
- **迁移跳过或部分失败**：查看主进程启动日志 `[startup] Legacy partner-kb.json migration...`；若 `partner-kb.json` 存在损坏 JSON，Space 会记录警告并安全跳过而不阻塞启动；若单项目失败，残留 `.partner-kb-migrate-*` staging 目录会被自动清理，修复原因后重启仅重试未迁移项目。
- **Playwright E2E 异常退出或旧 Daemon 残留**：先确认已执行 `npm run build:smoke`，且无残留旧版 daemon 进程（可执行 `kodax host stop` 后重跑）。
