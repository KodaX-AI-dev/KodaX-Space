# Partner Feature List

## Authority

本文件是 Partner 特有 Feature（界面、预设与专家内容）、开发状态和 Space 集成状态的权威来源。通用能力（连接器、专家机制、文档 Skill、记忆笔记、知识库、输出文件、证据、浏览器）用 Space `F###` 跟踪，见 [ADR-012](../ADR/ADR-012-partner-is-a-session-policy-preset.md)。

- Space 正式 Feature、目标版本和发布状态以 [`docs/FEATURE_LIST.md`](../FEATURE_LIST.md) 为准。
- Partner 的 `Completed` 只表示本地产品线实现与验收完成，不等于已经进入 Space。
- 只有目标提交已进入 Space 主线并具有可核验证据时，才能标记 `Integrated`。
- Partner Feature 使用 `PF###`；Space Feature 使用 `F###`。新 Space ID 只能由全局 Feature 流程分配。

## Version Info

- Current Partner Release: `0.1.0` (Pre-release)
- Planned Partner Version: `v0.1.0`
- Partner Library Target: `0.1.0`
- Current Source Baseline: KodaX Space `v0.1.47-beta.3` / Registry KodaX `0.7.97-beta.13`，候选；当前宿主与不变的 Partner 验收边界见 [INTEGRATION](INTEGRATION.md#6-当前集成快照)。
- Upstream Baseline: `origin/main`（只读取和吸收上游改动，不修改主线）
- Development / Upload Branch: `feature/partner-maintenance-20260917`（代码、修复和文档统一上传；不向 main 提 PR 或合并，见 [Development](DEVELOPMENT.md)）
- Historical Integration Git Snapshot: main merge `a2f7a1b0` via [PR #5](https://github.com/KodaX-AI-dev/KodaX-Space/pull/5); source `f8daed67` preserved; beta.3 status: [release readiness](../releases/v0.1.46-beta.3-release-readiness.md)
- Last Updated: 2026-12-24（新增 PF017、PF018、PF019、PF020；吸收 `origin/main` 至 Space `0.2.0-alpha.5`）

Integration evidence: PF001–PF013 existing implementations entered `main` in [PR #5](https://github.com/KodaX-AI-dev/KodaX-Space/pull/5) at `a2f7a1b0` and originally shipped in Space beta.3, whose GitHub release was subsequently withdrawn. Integration history is retained in the beta.4 candidate; this does not complete the remaining development or real-account acceptance for PF001–PF003. Existing F146 mappings are retained; no new Space F-ID is assigned.

## Feature Index

| ID    | Title                                                | Category    | Priority | Partner Target | Dev Status | Integration | Space Feature | Design                                                |
| ----- | ---------------------------------------------------- | ----------- | -------- | -------------- | ---------- | ----------- | ------------- | ----------------------------------------------------- |
| PF001 | Partner Extension & Expert Library                   | New         | High     | `v0.1.0`       | InProgress | Integrated  | F146          | [PF001 design](features/v0.1.0.md#feature-pf001)      |
| PF002 | Governed Connector Previews & Feishu Platform Expert | New         | High     | `v0.1.0`       | InProgress | Integrated  | F146          | [PF002 design](features/v0.1.0.md#feature-pf002)      |
| PF003 | Receipt-First Delivery & Unified Workspace           | Enhancement | High     | `v0.1.0`       | InProgress | Integrated  | F146          | [PF003 design](features/v0.1.0.md#feature-pf003)      |
| PF004 | Shared Connector Capabilities & Builder Methodology  | Enhancement | High     | `v0.1.0`       | Completed  | Integrated  | —             | [PF004 design](features/v0.1.0.md#feature-pf004)      |
| PF005 | Tencent Docs & Personal Mail Connectors              | New         | High     | `v0.1.0`       | Completed  | Integrated  | —             | [PF005 design](features/v0.1.0.md#feature-pf005)      |
| PF006 | Slack, Zoom & GitHub Read Connectors                 | New         | High     | `v0.1.0`       | Completed  | Integrated  | —             | [PF006 design](features/v0.1.0.md#feature-pf006)      |
| PF007 | Composable Experts & Shared Connector Guidance       | Enhancement | High     | `v0.1.0`       | Completed  | Integrated  | —             | [PF007 design](features/v0.1.0.md#feature-pf007)      |
| PF008 | Persistent Expert Conversations                      | Enhancement | High     | `v0.1.0`       | Completed  | Integrated  | —             | [PF008 design](features/v0.1.0.md#feature-pf008)      |
| PF009 | Reusable Expert Catalog Expansion                    | Enhancement | High     | `v0.1.0`       | Completed  | Integrated  | —             | [PF009 design](features/v0.1.0.md#feature-pf009)      |
| PF010 | Office Expert Research & Reuse                       | Enhancement | High     | `v0.1.0`       | Completed  | Integrated  | —             | [PF010 design](features/v0.1.0.md#feature-pf010)      |
| PF011 | Expert Portraits & Browsable Profiles                | Enhancement | High     | `v0.1.0`       | Completed  | Integrated  | —             | [PF011 design](features/v0.1.0.md#feature-pf011)      |
| PF012 | Partner Cold-start Home                              | Enhancement | Medium   | `v0.1.0`       | Completed  | Integrated  | —             | [PF012 design](features/v0.1.0.md#feature-pf012)      |
| PF013 | Sales, Hiring, Onboarding & Presentations            | Enhancement | Medium   | `v0.1.0`       | Completed  | Integrated  | —             | [PF013 design](features/v0.1.0.md#feature-pf013)      |
| PF014 | Partner SDK History Turns for Fork & Rewind          | Enhancement | High     | `v0.1.0`       | Completed  | Integrated  | —             | [PF014 design](features/v0.1.0.md#feature-pf014)      |
| PF015 | Office Task Home & Slide Style Picker                | Enhancement | High     | `v0.1.0`       | InProgress | Local       | —             | [PF015](#pf015--office-task-home--slide-style-picker) |
| PF016 | Editable Slides                                      | New         | High     | `v0.1.0`       | InProgress | Local       | —             | [PF016](#pf016--editable-slides)                      |
| PF017 | Editable Documents                                   | New         | High     | `v0.1.0`       | InProgress | Local       | —             | [PF017](#pf017--editable-documents)                   |
| PF018 | Editable Workbooks                                   | New         | High     | `v0.1.0`       | InProgress | Local       | —             | [PF018](#pf018--editable-workbooks)                   |
| PF019 | Own Templates                                        | New         | High     | `v0.1.0`       | InProgress | Local       | —             | [PF019](#pf019--own-templates)                        |
| PF020 | Whiteboards                                          | New         | High     | `v0.1.0`       | InProgress | Local       | —             | [PF020](#pf020--whiteboards)                          |

## Feature Details

<a id="pf001--partner-plugin-library-extension"></a>

### PF001 — Partner Extension & Expert Library

- Description: 交付可独立安装和停用的 Partner Extension，以及预置与用户专家、可选 Skill、会话绑定和不可变专家快照；对应既有 P1–P3。
- Category: New
- Priority: High
- Partner Target: `v0.1.0`
- Dev Status: InProgress
- Integration Status: Integrated
- Space Feature: F146
- Design: [PF001 version design](features/v0.1.0.md#feature-pf001)
- Created: 2026-08-31
- Updated: 2026-09-14
- Evidence: [P1–P3 实施记录](features/v0.1.61-partner-plugin-library.md)、[P1–P3 评审](features/F146-plugin-library-review.md)、[人工测试指南 TC-001–TC-009](test-guides/FEATURE_146_v0.1.61_TEST_GUIDE.md)

### PF002 — Governed Connector Previews & Feishu Platform Expert

- Description: 交付受可信宿主管理的连接器预览、账号与会话范围、读取和受审写入，并以飞书办公套件专家及受控 Base 创建形成首个平台切片；对应既有 P4–P7。
- Category: New
- Priority: High
- Partner Target: `v0.1.0`
- Dev Status: InProgress
- Integration Status: Integrated
- Space Feature: F146
- Design: [PF002 version design](features/v0.1.0.md#feature-pf002)
- Created: 2026-09-04
- Updated: 2026-09-14
- Evidence: [P4–P7 实施记录](features/v0.1.61-partner-plugin-library.md)、[飞书契约](features/f146-p4-p5-feishu.md)、[P4/P5 评审](features/F146-p4-p5-review.md)、[首次连接记录](features/f146-feishu-onboarding.md)、[多连接器设计](features/f146-multi-connectors.md)、[多连接器评审](features/F146-multi-connectors-review.md)、[人工测试指南 TC-010–TC-038](test-guides/FEATURE_146_v0.1.61_TEST_GUIDE.md)

### PF003 — Receipt-First Delivery & Unified Workspace

- Description: 以可信创建回执优先交付平台原生资源，把资源创建状态与内容校验状态分开，并将网页、文件、Artifact、Skill 和专家汇入统一详情工作区；对应既有 P8–P9。
- Category: Enhancement
- Priority: High
- Partner Target: `v0.1.0`
- Dev Status: InProgress
- Integration Status: Integrated
- Space Feature: F146
- Design: [PF003 version design](features/v0.1.0.md#feature-pf003)
- Created: 2026-09-04
- Updated: 2026-09-14
- Evidence: [P8–P9 实施与自动验证记录](features/v0.1.61-partner-plugin-library.md)、[P8 人工测试素材 TC-039–TC-045](test-guides/FEATURE_146_v0.1.61_TEST_GUIDE.md)

### PF004 — Shared Connector Capabilities & Builder Methodology

- Description: 将连接器的资源身份、已实现操作和右侧资料/网页打开机制收敛到共享宿主契约；更新 Codex 连接器开发 Skill，供后续服务复用账号、会话、审核与成果链路。
- Category: Enhancement
- Priority: High
- Partner Target: `v0.1.0`
- Dev Status: Completed
- Integration Status: Integrated
- Space Feature: —（本次保留 Partner PF 编号，未新增 Space F-ID）
- Design: [PF004 version design](features/v0.1.0.md#feature-pf004)
- Created: 2026-09-07
- Updated: 2026-09-14
- Evidence: [PF004 验收记录](features/PF004-shared-connector-validation.md)：完整基线 3,918 PASS / 4 跳过，最终定向 54 PASS，类型/lint/构建、独立 Skill 试用和隔离 macOS Electron 验证通过。其他 provider 的 fixture 不代表真实账号验收。

### PF005 — Tencent Docs & Personal Mail Connectors

- Description: 新增腾讯文档、网易 163 和 QQ 个人邮箱；共享可信输入、会话范围、搜索与资料详情、平台文档回执，邮件回复沿用本地 Artifact。
- Category: New
- Priority: High
- Partner Target: `v0.1.0`
- Dev Status: Completed
- Integration Status: Integrated
- Space Feature: —（本次未新增 Space F-ID）
- Design: [PF005 version design](features/v0.1.0.md#feature-pf005)
- Created: 2026-09-07
- Updated: 2026-09-14
- Evidence: [PF005 验收记录](features/PF005-tencent-mail-validation.md)，首批本地开发验收完成：全量回归 3,991 PASS / 4 平台跳过，最终域名修正定向 UI 40/40、归档 3/3 和打包 Electron 复验通过；真实账号未验收。

`F146 <- PF001, PF002, PF003`。三个 PF 分别维护 Partner 内部验收边界，但共同承接一个 Space 可交付 Feature；F122–F124 等是 Space 既有基线；F153（共享能力）、F154（LLM Wiki 知识库）、F117（记忆笔记）是 Space 通用能力，不在 Partner 台账重复登记。F096 已移出，F130 已关闭（由 PF001/PF003/PF012 交付）。

### PF006 — Slack, Zoom & GitHub Read Connectors

- Description: 替换 Slack、Zoom 占位，并新增 GitHub。自有应用凭据经可信宿主验证，按选定资源读取并进入共享资料与网页右栏。
- Category: New
- Priority: High
- Partner Target: `v0.1.0`
- Dev Status: Completed
- Integration Status: Integrated
- Space Feature: —（本次未新增 Space F-ID）
- Design: [PF006 version design](features/v0.1.0.md#feature-pf006)
- Created: 2026-09-07
- Updated: 2026-09-14
- Evidence: [PF006 验收记录](features/PF006-slack-zoom-github-validation.md)：全量 4,011 PASS / 4 平台跳过，类型/lint/构建及隔离 macOS Electron 通过，独立复测 10/10；三家真实账号未验证。

### PF007 — Composable Experts & Shared Connector Guidance

- Description: 取消平台专家分类，将操作引导迁入共享连接器入口；完善专家方法与交付标准，建设产品管理和深度研究样板，并沉淀专家开发规范。
- Category: Enhancement
- Priority: High
- Partner Target: `v0.1.0`
- Dev Status: Completed
- Integration Status: Integrated
- Space Feature: —（本次未新增 Space F-ID）
- Design: [PF007 version design](features/v0.1.0.md#feature-pf007)
- Created: 2026-09-07
- Updated: 2026-09-14
- Evidence: [PF007 验收记录](features/PF007-expert-workflows-validation.md)：4,022 PASS / 4 跳过，核心行覆盖 98.22%，类型/lint/构建与隔离 Electron 通过；双轴评审无未处理发现。真实模型质量和新增账号操作未验收。

### PF008 — Persistent Expert Conversations

- Description: 落实专家持续绑定当前会话的语义；完善持续生效提示与模型约束，验证两个样板的连续任务、恢复、切换/移除及 Skill 选择。
- Category: Enhancement
- Priority: High
- Partner Target: `v0.1.0`
- Dev Status: Completed
- Integration Status: Integrated
- Space Feature: —（本次未新增 Space F-ID）
- Design: [PF008 version design](features/v0.1.0.md#feature-pf008)
- Created: 2026-09-07
- Updated: 2026-09-14
- Evidence: [PF008 验收记录](features/PF008-persistent-expert-validation.md)；全量 4,027 PASS / 4 平台跳过，修复后 22 项 UI 回归通过；双轴评审无未处理发现，macOS arm64 隔离桌面通过；当时未发布，当前 beta.3 交付见上方集成证据。

### PF009 — Reusable Expert Catalog Expansion

- Description: 调研并建设更多可用专家，优先复用 WorkBuddy、豆包工作及其开放来源的方法 Skill，补齐输入、交付标准与 Space 适配。
- Category: Enhancement
- Priority: High
- Partner Target: `v0.1.0`
- Dev Status: Completed
- Integration Status: Integrated
- Space Feature: —
- Design: [PF009 version design](features/v0.1.0.md#feature-pf009)
- Created: 2026-09-07
- Updated: 2026-09-14

- Evidence: [PF009 验收记录](features/PF009-expert-expansion-validation.md)：61 项独立定向/打包测试通过，最后复用方法另复验 2 项；8 专家真实桌面通过。真实模型基本样板完成，复杂排期与非推理模式存在已记录限制。

### PF010 — Office Expert Research & Reuse

- Description: 梳理 WorkBuddy 与豆包工作的办公专家，优先寻找原始提示词和 Skill，建设适合 Space 的专家。
- Category: Enhancement
- Priority: High
- Partner Target: `v0.1.0`
- Dev Status: Completed
- Integration Status: Integrated
- Space Feature: —
- Design: [PF010 design](features/v0.1.0.md#feature-pf010)
- Created: 2026-09-08
- Updated: 2026-09-14
- Evidence: [PF010 调研与复用](features/PF010-office-expert-research.md)、[PF010 验收](features/PF010-office-expert-validation.md)：65项独立定向测试、最终修正复测、四个真实模型样板及12专家隔离Electron流程完成；已安装新插件，用户桌面启动被系统锁屏阻止。

### PF011 — Expert Portraits & Browsable Profiles

- Description: 参考连接器与用户提供的 WorkBuddy 截图，简化专家卡片，设计16枚头像并完善专家详情说明。
- Category: Enhancement
- Priority: High
- Partner Target: `v0.1.0`
- Dev Status: Completed
- Integration Status: Integrated
- Space Feature: —
- Design: [PF011 design](features/v0.1.0.md#feature-pf011)
- Created: 2026-09-08
- Updated: 2026-09-14
- Evidence: [PF011 验收与素材](features/PF011-expert-presentation-validation.md)：16原创头像，22项定向测试与12专家隔离Electron流程通过；本机插件已更新。

### PF012 — Partner Cold-start Home

- Description: 参考 WorkBuddy 设计默认冷启动首页，以任务输入、办公示例、专家和资料入口帮助用户开始。
- Category: Enhancement
- Priority: Medium
- Partner Target: `v0.1.0`
- Dev Status: Completed
- Integration Status: Integrated
- Space Feature: —
- Design: [PF012 design](features/v0.1.0.md#feature-pf012)
- Created: 2026-09-08
- Updated: 2026-09-14
- Evidence: [PF012 设计与验收](features/PF012-home-validation.md)：六示例、草稿保留、专家头像、首发会话和窄窗口在隔离Electron通过；类型/lint通过；既有SSR失败另列。

### PF013 — Sales, Hiring, Onboarding & Presentations

- Description: 扩充办公专家，新增销售拜访、招聘面试、入职和HTML演示，复用成熟方法与现有头像。
- Category: Enhancement
- Priority: Medium
- Partner Target: `v0.1.0`
- Dev Status: Completed
- Integration Status: Integrated
- Space Feature: —
- Design: [PF013 design](features/v0.1.0.md#feature-pf013)
- Created: 2026-09-08
- Updated: 2026-09-14
- Evidence: [PF013验收与样板](features/PF013-expert-expansion-validation.md)。

### PF014 — Partner SDK History Turns for Fork & Rewind

- Description: 非 Mock 的 Partner 会话与 Coder 共用 KodaX beta.4 历史轮次契约：Fork/回退先由 SDK 解析完整轮次目标再整体提交，不再出现“需要精确历史边界”；Fork 子会话保留专家快照与连接器范围。
- Category: Enhancement
- Priority: High
- Partner Target: `v0.1.0`
- Dev Status: Completed
- Integration Status: Integrated
- Space Feature: —（随 Space beta.4 SDK 适配；未新增 Space F-ID）
- Design: [PF014 design](features/v0.1.0.md#feature-pf014)
- Created: 2026-11-08
- Updated: 2026-11-08
- Evidence: 随 Space beta.4 适配集成到主线，代码提交 `74f55ee8`；Runtime Partner Fork/回退、子会话工作面与绑定保留的源码/Windows 成品场景通过（retries=0）。见 [主线整合验收](../releases/kodax-beta4-space-adaptation.md#本次主线整合与复验) 和 [集成映射](INTEGRATION.md)。未发布新版本。

### PF015 — Office Task Home & Slide Style Picker

- Description: Partner 页面骨架按“交付一件作品”组织：首页（一条输入框，现成的作品在四周漂动，下方五个会动的小物件选要做什么）、作品页、模版页（第二个标签为我的素材）、插件页（专家、技能、连接器三个标签）、对话与作品并排的会话页、对应的左侧栏。模版是现成的整份成品，按用户要求恢复为独立一页；样子仍可在做好后更换。首页仍按成果组织，任务会自动绑定合适的专家；专家和技能按用户要求（2026-12-23）恢复入口，与连接器同在插件页。写文档与做 PPT 直接使用 Partner 基础 Agent，不恢复已停用的“文档处理”“幻灯片”专家。
- Category: Enhancement
- Priority: High
- Partner Target: `v0.1.0`
- Dev Status: InProgress
- Integration Status: Local
- Space Feature: —
- Design: 设计稿 `docs/design/partner-office/index.html`。要做的类型集中在 `partnerOfficeTasks.ts`，作品的合并、分类和读取集中在 `partnerWorks.ts`；新增一种能力时在这两处登记，再加它自己的查看页。首页四周的作品由 `PartnerOrbit.tsx` 画，直接使用模版的真实内容，位置由 `orbit.ts` 算（三圈，越往外越大越慢，不会压到中间），每一帧只改位置、不重画；大字里的需求在 `homeExamples.ts`，每份模版一句。选择做什么的小物件是 `PartnerDock.tsx`，图形在 `DockObjects.tsx`，动作在 `partner.css`。输入框仍是与 Coder 共用的那一个，首页只用 `.partner-home` 下的样式把它排成一条，不改组件。看不见时停止，减少动态效果或极简档时只显示一页。输入框里的灰字示例由 `PartnerStage.tsx` 给出，不写入编辑器；发送由 `usePartnerSubmit.ts` 先接手：空白时换成示例，新的 PPT 先由 `PartnerTemplatePicker.tsx` 选模版。选了哪一种在 `partnerRequest.ts`，随请求交给 Agent；右侧的占位页是 `SlidesStarting.tsx`（面板标签类型 `deckStart`），PPT 建好后被作品标签替换。架构就是一份只有封面的 PPT：`coming` 列出还没做的页（标题、讲什么、版式），`planning` 表示还在用户手里，此时 `add_page` 会被拒绝；用户点“开始做”或 Agent 在用户同意后发出 `start` 才继续。架构页是 `SlidesOutline.tsx`，和编辑器共用 `deckDrafts.ts` 的保存与撤销。录屏用的场景、演示模型和步骤在 `docs/partner/demo-recording/`。外观集中在 `partner.css`，只在 `<html data-surface="partner">` 下生效，不影响 Coder。PPT 的生成与点选修改见 PF016，改图片未包含在内。素材保存在 Space 数据目录的 `assets/`（`electron/assets/asset-store.ts`），所有项目共用；删除只从列表移走，文件保留给已引用它的 PPT。插件页在 `PartnerPluginsPage.tsx`，三个标签各自一个文件；专家目录由 `usePartnerExpertCatalog.ts` 读取，输入框“+”共用，已停用的专家不列出；自带技能的中文名在 `partnerSkillText.ts`，新增办公技能时在此登记。插件库自带的隔离页面不再用于内置库，其他已安装的插件库仍可从专家标签底部打开。原“资料”面板没有界面入口，代码仍保留，待决定是否移除。
- Created: 2026-12-22
- Updated: 2026-12-23
- Evidence: `partnerOfficeTasks.test.ts`、`partnerExpertDraft.test.ts`、`partnerSkillText.test.ts`、`PartnerHome.test.ts`、`orbit.test.ts`、`homeExamples.test.ts`、`partnerWorks.test.ts`、`PartnerSessionBar.test.tsx`、`homeTopic.test.ts`、`asset-store.test.ts`、`prepareAsset.test.ts`、`autoTitle.test.ts`、`tests/e2e/{partner-layout,partner-mode,partner-slides,partner-assets,partner-bundled,partner-connections}.spec.ts`（最后一项用真实 stdio MCP 服务验证 Partner 可调用）。尚未用真实模型验收成果质量。

### PF016 — Editable Slides

- Description: 从模版或一句需求开始，Agent 生成 PPT；用户点选一处说怎么改，或直接在页面上改字、拖动、改数据、加页调序；可放映，另存为原生可编辑的 PPTX 或 PDF。
- Category: New
- Priority: High
- Partner Target: `v0.1.0`
- Dev Status: InProgress
- Integration Status: Local
- Space Feature: —
- Design: 文档是一份页与元素清单（`packages/space-ipc-schema/src/slides.ts`），保存为 `slides` 类型 Artifact，沿用现有版本、右侧面板和另存为。Agent 只给每页内容，`slide-layout.ts` 计算位置与字号；`slide-changes.ts` 按页与元素编号修改，全部成功或全部不改，Agent 工具与手动编辑共用；两者都在共享包中，主进程与渲染进程使用同一份。样式在 `slide-styles.ts`：配色、字体，以及封面、章节页和结束页的构图（`opening`：图片放哪、文字挂在哪、标题最大多大）；内页在各样式中位置相同。换样式时 `pageInStyle` 只重排这三种页面。每种样式有四种底色（`tone`）。自带图片登记在 `slide-pictures.ts`（编号以 `space-` 开头，文件在 `apps/desktop/public/slide-pictures/`），是普通的图片元素，可以换掉、裁剪和导出；图片由本项目用着色器渲染，没有第三方素材。工具说明不能超过 4096 字，否则所有消息都发不出去，有测试把关。Agent 能写的内容在 `slide-content.ts`。
  - 逐页生成：`create_slides` 的 `outline` 记下整份目录，未写的页存在 `coming`，`update_slides` 的 `add_page` 每次写一页，回答里说明下一页是什么。只在末尾加页时不检查版本，因此用户可以同时修改前面的页。做的过程中存下的版本以 `SLIDES_IN_THE_MAKING` 标记，历史中不显示。界面的跟随、标记和提示在 `useAgentPages.ts`。
  - 局部样式：文字仍是一段纯文本，样式不同的部分另记在 `marks`（`slide-words.ts`），Agent 改字不受影响；表格的单元格样式记在 `cells`，列宽、行高记在 `widths`、`heights`。合并的格子记在左上角那一格的 `rowSpan` / `colSpan`，网格本身始终完整，被盖住的格子留空。`slide-table.ts` 的 `slideCellText` 把一格变成一段文字，页面、输入和导出都用它，所以格子里也能只改几个字。`format` 的 `part` 限定到几个字或一块格子，`merge` 合并或拆分。
  - 页面上打字：`SlideTextField.tsx`（文字，每次输入后按数据重画，输入法组字时不动）、`SlideTableField.tsx`（表格，正在输入的那一格用的也是 `SlideTextField`）、`SlideCrop.tsx`（裁剪）。`slidePart.ts` 记住正在改哪一部分，工具条、设置面板、右键和快捷键都经过 `slideEdits.ts`，因此效果一致。工具条在 `SlideFloatBar.tsx`。
  - 批注：保存在页面的 `comments` 中，`comment` / `reply` / `remove_comment` 与其他修改走同一套；工具里的回复一律记为 Agent 所写。可以点一处，也可以画圈或框选（`SlideMarks.tsx`）：画的线存在批注的 `marks` 里，`slide-marks.ts` 算出圈住了哪些元素，Agent 拿到的是元素名称，不是线条。写完直接发给 AI 或先记下；发出去的批注在原处显示“AI 正在改”（`useAskedComments.ts`），回复也在原处。界面在 `SlideComments.tsx`。
  - 整页操作：`SlideRail.tsx` 支持多选、右键、复制粘贴（可跨 PPT）和“看全部页面”，改动由 `slidePages.ts` 算出。放映时跳过的页带 `skip`，导出的 PPTX 里是隐藏页。
  - 查找替换：`slideFind.ts` 覆盖文字、表格、图表名称和讲稿，替换后保留样式。检查排版：`slide-layout.ts` 的 `slidePageIssues` 找出超出框、出页面、重叠和字太小，界面（`SlideCheck.tsx`）和 Agent 做完一页后的自查用同一份规则。
  - 手动编辑：`features/slides/deckDrafts.ts` 负责保存、撤销和合并。`artifact.create` 增加 `baseVersion`（版本已变时不保存并返回 `outdated`）与 `amend`（写回本次编辑的版本）；Agent 开始运行后不再写回，避免改动它可能已读过的版本。版本满 100 时 PPT 丢弃最旧的，其他类型仍拒绝。
  - 编辑器：`SlidesEditor.tsx` 组装 `SlideRail`（页面）、`SlideStage`（画布与缩放）、`SlideCanvas`（选中、拖动、改字）、`SlideToolbar`（悬浮工具条）、`SlideInspector`（设置、样子、图层）。`slideSelection.ts` 保存打开的页和选中的元素，随消息写进 `<slide_selection>`；`deckExpanded.ts` 控制占满窗口。
  - 模版：`features/slides/templates/` 中的内容加样式，不是另一种格式；选中后把页面顺序写进 `<slide_template>` 随消息送出（`slideTemplateChoice.ts`），只含示例标题，不含示例数字。
  - PDF：`electron/slides/deck-pdf.ts` 在不显示的窗口中载入同一页面组件并打印。
- Not yet: 逐个元素设置动画、演讲者双屏、把圈出的画面作为图片发给模型；组合和锁定不写进导出的文件；在原文件上修改别人的 PPTX。
- Created: 2026-12-22
- Updated: 2026-12-23
- Evidence: `packages/space-ipc-schema/src/{slides,slide-table}.test.ts`、`features/slides/templates/templates.test.ts`、`electron/slides/slides-tools.test.ts`、`features/slides/**/*.test.ts`、`tests/e2e/{partner-slides,partner-slides-edit,partner-slides-agent,partner-slides-tools,partner-slides-table,partner-slides-pages,partner-assets}.spec.ts`（真实 Electron 窗口，模型调用为脚本）。导出的 PPTX 用 macOS 系统预览渲染核对过版式（系统预览不显示任何图表）；在 macOS 的 WPS 中打开过文字样式、形状、图片和表格（含合并单元格）并据此修正了表格行线，图表随文档在 WPS 中核对过，并修正了整数后多一个点的数字格式。尚未在 PowerPoint 中打开，尚未用真实模型验收内容质量。

### PF017 — Editable Documents

- Description: 从模版或一句需求开始，Agent 先交提纲、用户改定后一节一节写；用户直接在页面上写和改，也可以选中几个字或写批注让 Agent 改，改动有前后对比、能逐处恢复；另存为原生可编辑的 Word，或 PDF、Markdown。
- Category: New
- Priority: High
- Partner Target: `v0.1.0`
- Dev Status: InProgress
- Integration Status: Local
- Space Feature: —
- Design: 文档是一串带编号的段落（`packages/space-ipc-schema/src/docs.ts`：标题、正文、列表、引用、提示框、代码、表格、图表、图片、分隔线、分页、目录、未写的一节），保存为 `doc` 类型 Artifact，沿用现有版本、右侧面板和另存为。两者都在共享包中，主进程与渲染进程使用同一份。
  - Agent 的写法：`create_doc` / `read_doc` / `update_doc`（`electron/docs/docs-tools.ts`）。内容用 Markdown 交流（`doc-markdown.ts`，一行一段，另有目录、分页、图表、提示框的写法），修改用按编号的改法（`doc-changes.ts`），全部成功或全部不改，手动编辑也用同一套。提纲里未写的节是 `pending`；用户确认前 Agent 不能写内容。
  - 同时修改：用户在一段里打字时，Agent 仍可以改别的段落——工具比较它要改的几段从它读过的版本到现在有没有变，没变就直接改上去，变了才要求重新读取。反过来，手动修改会加在 Agent 的新版本之上（`docDrafts.ts`）。Agent 改过的段落记下改之前的样子，供对比和恢复；第一次写成的内容不算修改。
  - 编辑器：文字编辑用项目里已有的 Lexical（`docNodes.tsx`、`DocSurface.tsx`、`docCommands.ts`），每段是一个带编号的节点；`DocEditor.tsx` 组装目录、页面、选字工具条、表格工具条、插入菜单、段落手柄、批注与对比（`DocMargin.tsx`）和设置面板。查找替换、图表数据、批注卡片、弹出面板与 PPT 共用同一组件。编辑器出错时只关掉文档这一块，内容在编辑器之外保存，可以重新打开（`DocGuard.tsx`）。
  - 布局与动效（2026-12-24 按 Open Artifacts 的文档重做）：页面是一整片白，正文居中，没有灰底和纸边（深色主题保留白纸）。目录平时是左侧几道短横线，指过去原地长成列表（`DocOutline.tsx`），点了就收。整份文档的工具（样子、设置、查找、缩放、字数）放进标签那一行（`docHeader.ts` 提供位置），底部只留一行图标，打字时隐去。打开批注或对比时正文整体左移，卡片落在旁边空白处，放不下才浮在下方。`docMotion.ts` 管所有动作：跳转滑动；AI 的内容跟着光标逐字出现，只是还没画出来，不改文字，随时可以保存和编辑；改过的段落亮一下；换样子和占满窗口用浏览器的界面过渡。系统设置为减少动态效果或 Space 为极简档时全部直接到位。
  - 插入菜单（2026-12-24 对照 Open Artifacts 重做）：`docInserts.ts` 列出能放的内容和找它用的词（中文、拼音、首字母、英文），`DocSlash.tsx` 是输入 `/` 后的菜单，底部“＋”用同一份清单。菜单高度不超过光标上方或下方的空间；键盘带动列表时，停在上面的鼠标不算选择。句子中间和单元格里只列放得进去的（标签、日期、脚注）；空行里 `/` 后面写的话找不到对应内容时，就是让 AI 写的内容。需要先选或先写的内容（标签、日期、脚注、图片、让 AI 写）在光标处开小面板（`DocHere.tsx`），点已有的标签、日期、脚注编号打开同一个面板来改。
  - 标签与日期没有自己的格式：标签是带底色的几个字（`docLabels.ts`），日期是写全的文字（`docDates.ts` 识别并按原写法改写）。脚注是文字的一个属性，跟着它前面那个字走，编号由样式表计数，正文、查找和批注都不受影响；AI 的写法是 `^[说明]`，Word 里是原生脚注，PDF 和页面列在文末，Markdown 用 `[^1]`。
  - 在光标处让 AI 写：消息带上那个空行的编号和它前面的话（`docSelection.ts` 的 `here`），AI 写在这一行的位置，写的过程和写好后的恢复与别处相同。
  - 样子：`doc-styles.ts` 六种（简洁、报告、书卷、公文、合同、清新），决定字体、字号、标题编排、缩进和图表颜色；页面、Word 和 PDF 用同一份。模版在 `features/docs/templates/`，是示例内容加样子，不是另一种格式；选中后只把结构写进 `<doc_template>` 送出，不带示例数字。
  - 导出：`electron/docs/docs-docx.ts` 写原生 Word（标题样式、目录域、列表编号、表格、图表、链接、页眉和页码），图表与 PPT 共用 `writeCharts`；PDF 与 PPT 共用不显示的打印窗口，按 A4 分页；Markdown 只留通用写法。
- Not yet: 多人同时编辑、一份文档多个标签页、把自己打的字记为修订、公式、折叠列表和视频链接（进不了 Word 和纸面）、在原文件上修改别人的 Word（由 Space 的文档能力负责）。
- Created: 2026-12-23
- Updated: 2026-12-24
- Evidence: `packages/space-ipc-schema/src/docs.test.ts`、`electron/docs/docs-tools.test.ts`、`features/docs/*.test.ts`、`tests/e2e/partner-docs.spec.ts`（真实 Electron 窗口，模型调用为脚本，含三种导出文件的内容检查）。六种样子的 Word 文件都通过了公开的 Office 文件格式校验，并在 macOS 的 WPS 中打开核对过标题大纲、目录、页眉、表格、图表和公文排版。尚未在 Microsoft Word 中打开，尚未用真实模型验收内容质量，未在 Windows 上试过。

### PF018 — Editable Workbooks

- Description: 从模版、一句需求或用户自己的 Excel 开始，Agent 先交方案（有哪些表、哪些列）、用户改定后一张一张填；用户像用 Excel 一样直接改，也可以选中几格或写批注让 Agent 改，改过的格子有标记、能看原值、能放回；另存为原生 Excel，或把当前表存成 CSV。
- Category: New
- Priority: High
- Partner Target: `v0.1.0`
- Dev Status: InProgress
- Integration Status: Local
- Space Feature: —
- Design: 一份工作簿由若干张表组成（`packages/space-ipc-schema/src/sheets.ts`），保存为 `sheet` 类型 Artifact，沿用现有版本、右侧面板和另存为。格子只存输入的值或公式，结果随时算出，不存；格子的样子在工作簿里只存一份，格子记编号。存盘时按行存值、按列存成段的样子，因为单个 Artifact 上限是 1 MB：5000 行 10 列带公式约 0.4 MB。上限为 10 万格、2 万行、200 列、40 张表。
  - 公式（自己写的，没有引入第三方库）：`sheet-formula.ts` 读公式、在增删行列、复制、移动和改表名时改写引用；`sheet-calc.ts` 用到哪格算哪格，长链（如逐行余额）分段算，自我引用报 `#CIRC!`，同一区域被反复查找时留一份索引（5000 行 COUNTIF 约 20 毫秒）；`sheet-functions.ts` 有 130 多个函数，结果与 Excel 一致；`sheet-format.ts` 是数字格式和输入识别（编号开头的 0、超过 15 位的号码保留为文字）。中文输入法打出的全角符号会自动换成公式能用的。
  - 改法只有一套（`sheet-changes.ts`）：Agent 和手工编辑都是同样的操作，全部成功或全部不改。每张表记着行列变动过几次（`shape`），行列动过后，旧地址不再可用，避免改到别的格子上。`sheet-table.ts` 认出一张表的表头、行和合计，加在末尾的行因此会被合计、汇总、图表、规则和筛选算进去。
  - Agent 工具：`create_sheet` / `read_sheet` / `update_sheet`（`electron/sheets/sheets-tools.ts`）。`create_sheet` 可以带 `file`，把 Excel 或 CSV 读成一份新工作簿，原文件不动；只能读当前文件夹里的，或用户自己加到对话里的文件（`given-files.ts`，由 `session.send` 的附件登记，只登记 Partner 会话）。`read_sheet` 同时给出公式和结果，长表给前几十行和每列的概况；写入后如有公式报错，会直接告诉 Agent。用户改过同一格时拒绝覆盖，改的是别处则直接合并。
  - 编辑器（`features/sheets/`）：`SheetGrid.tsx` 只画看得见的格子，冻结的行列是四块独立的区域；`SheetEditor.tsx` 组装编辑栏、网格、底部工具条和表标签。格子里一直有一个看不见的输入框，中文输入法的第一个字母不会丢。`sheetDrafts.ts` 管保存、撤销和合并，Agent 的改动也能撤销；撤销只带走自己改的，没存上的会自动重试。筛选藏起来的行，删除、填充、粘贴都跳过（`exceptRows`）。
  - 图表画在格子上、数据取自格子，隐藏的行不画；屏幕上的画法在 `SheetChartDraw.tsx`，与导出的原生图表同一套配色。条件格式和筛选的判断在 `sheet-rules.ts`，屏幕和导出共用。
  - 模版在 `features/sheets/templates/`，8 份，中英文同一套结构（英文由词表换词得到，公式不会走样）；选中后只把表、列、公式和规则写进 `<sheet_template>` 送出，不带示例数字。
  - 导出：`electron/sheets/sheets-xlsx.ts` 直接生成原生文件，公式、下拉、条件格式、筛选、冻结、合并、图表都是 Excel 自己的，打印时按页宽缩放、每页重复表头。读入在 `sheets-read.ts`：值、公式、数字格式（含中文 Excel 只记编号的日期格式）、字体颜色、底色、框线、列宽、合并、冻结、筛选和下拉选项；每个公式都和文件里存的结果对一遍，算不了或对不上的保留文件里的结果；图表、条件格式和单元格批注不带过来。这些都会告诉用户。CSV、网页和文本形式的 `.xls` 按 UTF-8、UTF-16 或国标编码读，长号码保留为文字。
- Not yet: 透视表、宏、多人同时编辑、自定义名称、会自动铺开的动态数组函数（FILTER、UNIQUE 等）、把图片放进格子、PDF（可在 Excel 或 WPS 里打印）、直接修改用户的原文件（由 Space 的文档能力负责）、分数和中文大写数字的显示格式（显示为普通数字）、合并格超过 2000 处的文件。勾选框在 Excel 和 WPS 里显示为 TRUE / FALSE。
- Created: 2026-12-24
- Updated: 2026-12-24
- Evidence: `packages/space-ipc-schema/src/sheet-*.test.ts`、`electron/sheets/sheets-*.test.ts`、`features/sheets/**/*.test.ts`、`tests/e2e/partner-sheets.spec.ts`（真实 Electron 窗口，模型调用为脚本，含读入文件夹外的 Excel 和两种导出文件的内容检查）。导出的示例和 8 份模版都通过了公开的 Office 文件格式校验；在 macOS 的 WPS 中打开过一份示例，核对了条件求和、查找、文字连接、数组公式和逐月滚动的结果、条件格式、筛选、冻结和 5 种图表。5000 行 10 列的表滚动全程 60 帧，改一格约 20 毫秒。尚未在 Microsoft Excel 中打开，尚未用真实模型验收，未在 Windows 上试过。

### PF019 — Own Templates

- Description: 把自己的 PPT、Word、Excel 变成模版，或把在这里做好的作品存成模版；做新的一份时照着它来。PPT 用它的真实页面，Word 复制一份再填空，Excel 连公式和格式一起复制。原文件不改动。
- Category: New
- Priority: High
- Partner Target: `v0.1.0`
- Dev Status: InProgress
- Integration Status: Local
- Space Feature: —
- Design: 导入的文件读成 PF016–PF018 的同一种内容（`slides`、`doc`、`sheet`），因此预览、编辑和导出不需要另一套。模版存在 `<data>/templates/`（一份清单，加每份一个 JSON），图片按内容去重后存进素材库，但不在“我的素材”里显示。读文件在主进程 `electron/templates/`，没有引入第三方库。
  - 外观跟着作品走：从文件里取的字体、字号、配色写成 `own:{…}` 样式（`own-styles.ts`），直接存在作品里，删掉模版不影响已经做好的作品。
  - PPT（`pptx-read.ts`）：每页按“幻灯片 → 版式 → 母版”合在一起读，文字、图形、渐变、按形状裁切的图片、表格、图表和 SmartArt 都读成能改的元素；画不出的形状画成图片。只有版式、没有页面的 `.potx` 用它的版式当页面。最多 40 页。页脚的单位名和页码认作页脚，换页序时页码跟着变。
  - Agent 做 PPT 时拿到的是模版每页有哪些位置、各能写多少字（`templatePages`），按 `{layout:"own", from, texts, put, drop}` 填；没填的文字、表格和图表连同它的图形（圆圈、卡片上的线）一起去掉；图片默认留下，示例里的人像、Logo 由 Agent 点名去掉或换掉。提纲里显示模版的真实页面，手工加页和换版式也能选模版里的页。
  - Word（`docx-read.ts`）：标题（没用标题样式的按外观认，红头文件的发文单位、编号不当标题）、列表和编号（按 Word 的规则数，包括重新开始、跨段接着数和甲乙丙；这里会数得不一样时，把编号写成文字，因为条款之间会互相引用）、填写控件和旧式勾选框、修订（按全部接受后的样子）、表格、图片、脚注、文本框、页眉文字。表格的合并单元格记在 `joins`，格子仍按完整的行列存（`doc-tables.ts`），Markdown 里写作 `<<`（并到左边）和 `^^`（并到上边），导出为 Word 原生的合并。`update_doc` 增加 `cell`，按第几行第几列填一格，用于登记表、审批表这类空着的格子。编辑器里可以合并和拆分单元格。
  - Excel（`sheets-read.ts`）：同 PF018 的读入，另支持 `.xltx`、`.xls` 和 WPS 的 `.et`、`.ett`。
  - 入口：模版页的“我的模版”（可拖入文件）、三种作品的选模版窗口（自己的排在前面，当场也能导入）、导出菜单里的“存成模版”。需求里提到某份模版的名字时，直接打开对应的窗口并选中它（`templateNamed`）。
  - 没能带过来的内容在导入时逐项说明，在选模版的窗口里导入也一样；读不了的给出原因和办法。读出来的内容存之前先试着打开一遍，打不开就不收。模版清单文件坏了，会从各份模版重新整理出来，坏的那份留在旁边。
- Not yet: 旧格式 `.ppt`、`.doc`、`.wps`、`.dps`（提示另存为新格式）、PDF；PPT 的动画、切换效果和 EMF / WMF 图片；Word 的页边距、分栏、页眉页脚里的图片位置和文本框位置；公司母版的统一管理（由 F129 负责）；多人共用模版。
- Created: 2026-12-24
- Updated: 2026-12-24
- Evidence: `electron/templates/templates.test.ts`、`packages/space-ipc-schema/src/doc-tables.test.ts`、`features/docs/docNodes.test.ts`、`tests/e2e/partner-templates.spec.ts`（真实 Electron 窗口，模型调用为脚本：导入三种文件、各做一份、导出、存成模版、删除）。

### PF020 — Whiteboards

- Description: 说出要画什么，选一份模版，AI 在一块白板上一个分区一个分区地画出来：流程图、跨部门流程、思维导图、头脑风暴、复盘看板、路线图、四象限、组织架构等。每样东西都能拖动、改字、连线，也可以自己贴便利贴、手绘、加图片和表格；圈出来或写批注让 AI 接着改；导出图片或 PDF。
- Category: New
- Priority: High
- Partner Target: `v0.1.0`
- Dev Status: InProgress
- Integration Status: Local
- Space Feature: —
- Design: 白板是一个 `board` Artifact，内容是一块平面上的东西（`boards.ts`）：便利贴、12 种形状、文字、分区、连线、手绘、图片、表格，加批注和还没画的部分。没有引入第三方库。
  - Agent 只说内容，不说位置：`create_board`、`read_board`、`update_board` 的一个部分是“流程 / 思维导图 / 树 / 时间线 / 分栏 / 四象限 / 网格 / 表格 / 便利贴 / 循环 / 鱼骨图”之一（`board-parts.ts`），大小、位置和连线由 `board-layout.ts` 算。流程图里主线走直线，分支上下分开，退回的线走外圈，线不从别的步骤中间穿过（`board-graph.ts`、`board-routes.ts`）。
  - 一次只画一个部分，画面跟着新画的走；自己挪开以后不再跟。用户在板上放了自己的东西之后，AI 再加的部分放在下面，已有的内容不动。
  - 手工和 Agent 的修改是同一种按编号的改动（`board-changes.ts`），保存、撤销和版本与 PF016–PF018 相同：一段连续的手改算一个版本；AI 工作时手改的内容合到它的版本上。手工新加的东西用随机编号，不会和 Agent 的编号相撞。拖动或打字时 AI 改了同一个东西，手势结束后把手改的部分合到新的内容上（`boardMerge.ts`）。用户锁定的东西 AI 不能改，删除分区时也留下。一块白板最多 2000 个东西、1 MB，放不下时当场说明。
  - 编辑器在 `features/boards/`：`BoardCanvas.tsx` 管指针（选、拖、对齐线、改大小、连线、画、写字），`BoardEditor.tsx` 管快捷键、菜单、批注和跟随，手势结束才算一次改动。连线跟着东西走并自动绕开；从四周圆点点一下是接着加一个并连上，拖出去是连线。粘贴一段列表变成便利贴，粘贴 Excel 的几格变成表格。超过 240 个东西时只画看得见的。不用鼠标也能选：方向键选第一个，Alt 加方向键选旁边的，回车写字。“整理”只用于流程和零散的便利贴，泳道、四象限、分栏、时间线保持原样。
  - 导出：同一套画法在隐藏窗口里画出整块板，图片是 2 倍清晰度，PDF 是一页，文字可选中（`deck-pdf.ts` 的 `printBoard`）。
  - 模版在 `features/boards/templates/`，8 份，中英文；选中后只把有哪些部分写进 `<board_template>`，不带示例文字。也能把自己的白板存成模版（PF019）。
- Not yet: 多人同时编辑、投票、计时、导出成 PPT、从图片或 Visio 等文件读入、把白板里的内容直接变成 PPT 或表格。
- Created: 2026-12-24
- Updated: 2026-12-24
- Evidence: `packages/space-ipc-schema/src/boards.test.ts`、`electron/boards/boards-tools.test.ts`、`features/boards/**/*.test.ts`、`tests/e2e/partner-boards.spec.ts`（真实 Electron 窗口，模型调用为脚本，含两种导出文件的检查）。1000 个东西的白板，平移、缩放和拖动全程 60 帧。尚未用真实模型验收，未在 Windows 上试过。

## Summary

- Total: 20
- Planned: 0
- InProgress: 8
- Completed: 11
- Local: 5
- Ready: 0
- Proposed: 0
- Integrated: 14
- Next PF ID: PF021
