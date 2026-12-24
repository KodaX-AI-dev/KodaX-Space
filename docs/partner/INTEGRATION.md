# Partner 与 Space/Coder 集成契约

> 2026-11-05 工作树已接入 SDK `0.7.97-beta.2`：可信 profile 使用 `requiredWorkMode:'agent'`，Host 在实际准入、排队消费和装配时核验，`execution_mode_mismatch` 保留原问题。约束不禁用 shell/write/子 Agent；恢复记录保留原要求。Workflow 是用户显式单次执行，不再提供保存/编辑等管理。当前验收见 [beta.2 接入](../releases/kodax-beta2-space-adaptation.md)，下列发布基线保留历史语境。

> 2026-11-04 版本基线：Space `0.1.47-alpha.4` / Registry SDK `0.7.97-beta.1`。本轮发布状态、验收与未关闭边界见 [alpha.4 发布记录](../releases/v0.1.47-alpha.4-release-readiness.md)；下方带日期的旧记录保留历史语境。

2026-11-03 补审：本地文件提案重新进入任务卡与按需详情审核，详情启动器提供审核、交付与 checkpoint 历史/回滚入口；不恢复旧永久 Workbench。详情按当前 Partner Session 挂载，切面或切会话不沿用旧审核状态。Host 工具注册拒绝明确矛盾的 Session 标记，仍兼容缺失旧字段，正常 shell/write/子 Agent 能力保留。验证状态及 SDK 外部缺口见 [补审记录](../releases/kodax-beta1-claude-followup.md)。

## 1. 文档职责与权威来源

本文记录 Partner 与 Space/Coder 的共享接缝、Feature 映射、上游差异和集成证据。

- Partner 开发与集成状态：[Partner Feature List](FEATURE_LIST.md)
- Space 正式功能状态：[Space Feature List](../FEATURE_LIST.md)
- Space 共享架构：[Space HLD](../HLD.md)
- Partner 内部架构：[Partner HLD](HLD.md)
- 上游同步和验证流程：[Development](DEVELOPMENT.md)

本文不复制完整产品需求，也不以本地 `Completed` 冒充 Space `Integrated`。

## 2. 产品线所有权

| 范围                                                | 主要维护   | 评审规则                                    |
| --------------------------------------------------- | ---------- | ------------------------------------------- |
| `docs/partner/**`、Partner 插件包与专属 UI          | Partner    | 影响共享契约时增加 Space 评审               |
| Connector host 与 Partner Runtime adapter           | Partner    | 安全、凭据、远端写入和 Session 接缝共同评审 |
| IPC schema、Space Extension host、Shell/Main/Window | Space 共享 | Partner 与 Coder 双向回归                   |
| Space 总 PRD/HLD/Feature List/发布记录              | Space 共享 | 只有融合被接受后更新                        |

## 3. Shared Seams

| 接缝                       | 主要位置                                           | 不变量                                                         |
| -------------------------- | -------------------------------------------------- | -------------------------------------------------------------- |
| Surface Runtime owner      | `host.ts`、`session-adapter.ts`、`real-session.ts` | Partner 与 Coder 使用同一 Host owner；Partner 只是会话策略预设 |
| Session 与 Expert snapshot | session schema、runtime store                      | 恢复、切换和 fork 保持精确版本                                 |
| IPC/preload                | IPC schema、handler、preload allowlist             | 先定义 typed contract，再接 UI                                 |
| Extension Host             | `space-extensions/**`                              | 通用能力需要共同评审                                           |
| Connector Host             | `partner-connectors/**`                            | Partner 主维护，主进程作最终授权                               |
| Shell/布局                 | `Shell.tsx`、`BottomBar.tsx`、`LeftSidebar.tsx`    | `code` surface 行为保持不变                                    |
| Browser 安全               | CSP、navigation guard、frame policy                | 平台接入不得放宽全局策略                                       |
| Build/Packaging            | manifests、scripts、builder config                 | 主应用和独立 Extension 都要验证                                |

## 4. Coder 非回归约束

- `surface === 'code'` 的工具、布局、会话、daemon 和快捷入口保持原行为。
- 通用能力（连接器、专家、输出文件、证据）按 F153 对 Coder 开放；Coder 不依赖 Partner 插件是否安装。
- Partner Extension 不通过修改 Coder 业务逻辑获得权限。
- Partner Extension 缺失、禁用或不兼容时，Space 和 Coder 仍能启动。
- 共享文件即使自动合并，也必须执行 Coder 回归；文本无冲突不等于行为兼容。

## 5. Partner → Space Feature 映射

```text
Partner 开发：Planned -> InProgress -> Completed
Partner 融合：Local -> Ready -> Proposed -> Integrated
```

| Partner Feature | Space Feature | Target   | Development | Integration | Evidence                                                                                                                                                        | Updated    |
| --------------- | ------------- | -------- | ----------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| PF001           | F146          | `v0.1.0` | InProgress  | Integrated  | [PR #5](https://github.com/KodaX-AI-dev/KodaX-Space/pull/5), main `a2f7a1b0`, [beta.3](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.46-beta.3) | 2026-09-14 |
| PF002           | F146          | `v0.1.0` | InProgress  | Integrated  | [PR #5](https://github.com/KodaX-AI-dev/KodaX-Space/pull/5), main `a2f7a1b0`, [beta.3](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.46-beta.3) | 2026-09-14 |
| PF003           | F146          | `v0.1.0` | InProgress  | Integrated  | [PR #5](https://github.com/KodaX-AI-dev/KodaX-Space/pull/5), main `a2f7a1b0`, [beta.3](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.46-beta.3) | 2026-09-14 |
| PF004           | —             | `v0.1.0` | Completed   | Integrated  | [PR #5](https://github.com/KodaX-AI-dev/KodaX-Space/pull/5), main `a2f7a1b0`, [beta.3](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.46-beta.3) | 2026-09-14 |
| PF005           | —             | `v0.1.0` | Completed   | Integrated  | [PR #5](https://github.com/KodaX-AI-dev/KodaX-Space/pull/5), main `a2f7a1b0`, [beta.3](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.46-beta.3) | 2026-09-14 |
| PF006           | —             | `v0.1.0` | Completed   | Integrated  | [PR #5](https://github.com/KodaX-AI-dev/KodaX-Space/pull/5), main `a2f7a1b0`, [beta.3](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.46-beta.3) | 2026-09-14 |
| PF007           | —             | `v0.1.0` | Completed   | Integrated  | [PR #5](https://github.com/KodaX-AI-dev/KodaX-Space/pull/5), main `a2f7a1b0`, [beta.3](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.46-beta.3) | 2026-09-14 |
| PF008           | —             | `v0.1.0` | Completed   | Integrated  | [PR #5](https://github.com/KodaX-AI-dev/KodaX-Space/pull/5), main `a2f7a1b0`, [beta.3](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.46-beta.3) | 2026-09-14 |
| PF009           | —             | `v0.1.0` | Completed   | Integrated  | [PR #5](https://github.com/KodaX-AI-dev/KodaX-Space/pull/5), main `a2f7a1b0`, [beta.3](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.46-beta.3) | 2026-09-14 |
| PF010           | —             | `v0.1.0` | Completed   | Integrated  | [PR #5](https://github.com/KodaX-AI-dev/KodaX-Space/pull/5), main `a2f7a1b0`, [beta.3](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.46-beta.3) | 2026-09-14 |
| PF011           | —             | `v0.1.0` | Completed   | Integrated  | [PR #5](https://github.com/KodaX-AI-dev/KodaX-Space/pull/5), main `a2f7a1b0`, [beta.3](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.46-beta.3) | 2026-09-14 |
| PF012           | —             | `v0.1.0` | Completed   | Integrated  | [PR #5](https://github.com/KodaX-AI-dev/KodaX-Space/pull/5), main `a2f7a1b0`, [beta.3](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.46-beta.3) | 2026-09-14 |
| PF013           | —             | `v0.1.0` | Completed   | Integrated  | [PR #5](https://github.com/KodaX-AI-dev/KodaX-Space/pull/5), main `a2f7a1b0`, [beta.3](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.46-beta.3) | 2026-09-14 |
| PF014           | —             | `v0.1.0` | Completed   | Integrated  | main `74f55ee8`；[Space beta.4 主线整合与源码/Windows 成品验收](../releases/kodax-beta4-space-adaptation.md#本次主线整合与复验)，未发布                         | 2026-11-08 |

```text
F146 <- PF001, PF002, PF003
```

规则：

- 不在本表复制 PF 的完整描述。
- 没有现存 F-ID 时不得猜测或抢占编号。
- 进入 `Ready`、`Proposed`、`Integrated` 时记录目标分支、PR/提交和验证证据。
- 一个 Space F-ID 可以承接多个 PF；映射不改变两边各自的状态权威。

## 6. 当前集成快照

2026-11-14：当前源码升级为 SDK `0.7.97-beta.9`（Registry），Partner 会话同样使用每个 `KODAX_HOME` 一个 Host，见 [beta.9 适配](../releases/kodax-beta9-space-adaptation.md)、[beta.8 适配](../releases/kodax-beta8-space-adaptation.md)、[beta.7 适配](../releases/kodax-beta7-space-adaptation.md)。此前主线为 Space `0.1.47-alpha.4` 源码 / Registry SDK `0.7.97-beta.4`，PF014 代码提交 `74f55ee8` 已集成；已发布的 Space alpha.4 仍使用原始 SDK beta.1。本轮源码及 Windows 目录包验证不创建新发布，也不将外部账号、Coder 共享或自动替换已有库视为已验收。见 [beta.4 主线整合验收](../releases/kodax-beta4-space-adaptation.md#本次主线整合与复验)。

此前 alpha.2 准备快照（历史）：宿主候选为 Space `0.1.47-alpha.2` / Registry SDK `0.7.97-alpha.6`，当时尚未发布。彼时最新稳定版为 Space `0.1.46`，已发布预发布版为 `0.1.47-alpha.1`。Partner 保留既有 inline owner、内置库和 Host API 边界；相关记录见 [alpha.2 readiness](../releases/v0.1.47-alpha.2-release-readiness.md)。beta.3 Release 撤回、beta.4 候选修复及以下集成记录均保留历史语境。

### beta.3 历史交付

2026-09-14：PF001–PF013 的既有实现已通过 [PR #5](https://github.com/KodaX-AI-dev/KodaX-Space/pull/5) 合入组织 `main@a2f7a1b0`，并由 [tag workflow](https://github.com/KodaX-AI-dev/KodaX-Space/actions/runs/34826263946) 发布 [Space 0.1.46-beta.3](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.46-beta.3)。Partner library 保持 `0.1.0` / host API 4，SDK 精确 `0.7.96-rc.4`。开发状态与集成状态独立：PF001–PF003 仍为 InProgress，其余仍为 Completed。真实外部账号、手动安装升级及 Coder 专家/连接器共享不因此视为完成。验证细节见 [release readiness](../releases/v0.1.46-beta.3-release-readiness.md)。

### 历史快照（2026-09-04，保留原始基线）

| 项目                   | 当前证据                                                                 |
| ---------------------- | ------------------------------------------------------------------------ |
| Partner branch         | `integration/partner-upstream-20260904-v0.1.0@ea7d61c`（本次文档重整前） |
| Space baseline         | `package-lock.json`：Space `0.1.46-alpha.5` / KodaX `0.7.96-beta.1`      |
| Partner release target | `v0.1.0`                                                                 |
| Partner library target | `0.1.0`                                                                  |
| Partner Features       | PF001、PF002、PF003 / F146，均为 `InProgress / Local`                    |

该表是带日期的集成快照，不替代 Git。每次同步后应更新提交证据和验证结果；Partner library 的目标版本只有在 manifest 与打包产物同步后才成为发布事实。

2026-09-07 增量：PF004 共享连接器能力与 Codex 开发方法已完成本地验收。基于 `241a6de` 加本地工作区修复；状态为 `Completed / Local`，证据见 [PF004 验收记录](features/PF004-shared-connector-validation.md)，上游映射待集成时确认。旧表保留为 2026-09-04 快照。

## 7. 待协调的上游差异

2026-09-14 集成前记录（以下候选状态已由第 6 节发布结果取代）：以组织 `main@09bee3b7`（Space `0.1.46-beta.2` / KodaX `0.7.96-rc.4`）融合个人分支 `193e7ebf`，本地分支 `integration/partner-bundled-release`。本轮目标是安装新版 Space 即可使用现有 Partner，Coder 共享能力后续处理。随包默认启用及兼容修正见 [交付与验证记录](releases/space-bundled-integration.md)；来源分支已上传；现准备 `feature/partner-bundled-release` 的 mainline PR 与 beta.3 验收。实际合并前不变更 PF 的 `Integrated` 状态。上节旧表保留为历史快照。

- PF004 触及 IPC schema、聊天链接与 Shell/详情共享接缝；必须验证 Coder 链接行为与浏览器策略，不能据此自动宣告 F146 完成。
- F096 已于 2026-11-29 移出；连接器目录由 Space F153 开放给 Coder。F130 已关闭，由 PF001/PF003/PF012 交付。
- PF001–PF003 都是 F146 的 Partner 内部切片；在上游接受前不复制成三个 Space Feature。
- Partner `v0.1.0` 与 library `0.1.0` 是独立版本轴，不覆盖 Space `v0.1.46-alpha.5` 或 KodaX `0.7.96-beta.1`。

### 2026-12-23：Partner 办公重构（PF015–PF020，`Local`）

基线为 `origin/main@cff22aa0`（Space `0.2.0-alpha.5`，KodaX `0.8.0-alpha.5`），已并入统一分支 `feature/partner-maintenance-20260917` 的本地版本，未推送、未合入 Space。

只对 Partner 生效：首页、作品、模版、插件与会话页；`partner.css`；做 PPT、文档、表格和白板的十三个工具（`list_assets`、`create_slides`、`read_slides`、`update_slides`、`create_doc`、`read_doc`、`update_doc`、`create_sheet`、`read_sheet`、`update_sheet`、`create_board`、`read_board`、`update_board`）登记在 `partner-host-tools.ts`，Coder 会话不借出；左侧栏、标题栏、对话和输入框的不同写法按 `surface === 'partner'` 区分。

Coder 的界面、工具和对话行为不变。共享文件里只加了按 Partner 区分的分支：左侧栏（`PartnerSidebarNav.tsx`）、窗口外框、输入框和对话流；另存为后“打开”（`saveWork.ts`、`partner.openSaved`）、PPT 打印窗口（`deck-pdf.ts`）都在 Partner 自己的文件里。

共享契约只增加、不改旧字段：Artifact 类型 `slides`、`doc`、`sheet`、`board`；`artifact.create` 的 `baseVersion` / `amend` / `outdated`；`artifact.export` 的 `pdf`、`markdown`、`csv`；`partner.assets.*`、`partner.templates.*` 与 `partner.openSaved` 通道；`slides` 和 `doc` 的样式除内置名字外还可以是 `own:{…}`，`doc` 的表格增加 `joins`（合并单元格）。旧版 Space 遇到 `slides`、`doc`、`sheet`、`board` 会跳过并记录警告，不影响其他 Artifact，文件不删除。

需要与 Space 协调：

- F129（可编辑 PPTX）、F137（文档能力）：PF016 已有自己的页面模型和 PPTX 写出（`pptxgenjs`），F129 / F137 计划只保留一个 PPTX 服务并同时供 Coder 使用。2026-12-23 用户决定：Partner 内的 PPT 以 PF016 为准；Coder 是否接入由 Space 决定，接入前 PPT 工具只登记给 Partner 会话。F129 / F137 的范围需据此调整，尚未与 Space 沟通。
- F129（公司母版）、F137（文档能力）与 PF019：PF019 把用户自己的 PPT、Word、Excel 读成模版，另做一份新的，不修改原文件；统一管理公司母版、在原文件上修改仍归 F129 / F137。读文件的代码在 `electron/templates/`，如果 F137 需要同样的读取能力，可以商量共用。
- F137（文档能力）与 PF017：PF017 只管在 Space 里写和改自己的文档并写出 Word；读取和修改已有的 Word、公司母版仍归 F137。文档编辑新增依赖 `@lexical/link`、`@lexical/selection`、`@lexical/table`、`@lexical/utils`（与项目已有的 Lexical 同为 0.53.0，原本就随它安装）。
- F157（可换首页与任务卡片）：设计以 `PartnerStarterTasks.tsx` 为内置推荐来源，本次已移除，改为 `partnerOfficeTasks.ts`；接入点需重新确认。
- F153（共享专家、连接器与输出文件）：作品页和插件页读取的仍是现有存储与通道，没有新建副本；合并时需一起迁移。
- F154（知识库）、F097（自动化）：按产品决定不在 Partner 页面设入口，功能与数据不变，在 Coder 中管理。

## 8. 上游同步与分支交付门槛

2026-09-17 起，本开发线统一使用 `feature/partner-maintenance-20260917`。此前向 main 提交 PR 和合并的授权已结束，后续只交付自己的分支。

1. 在当前组织集成 checkout 保存本地修改，确认当前为上述统一分支且工作区干净。
2. 从组织 `origin` 获取最新主线，将需要的 `origin/main` 改动合入自己的分支，解决共享代码和文档冲突；不修改 `main`。
3. 验证 Partner Extension、Partner/Coder desktop、IPC、类型、lint 和打包。
4. 记录真实服务人工项与自动 fixture 的差异。
5. 代码、测试和文档统一上传到 `origin/feature/partner-maintenance-20260917`，不分散上传到三个旧交付分支，不自动创建新上传分支。
6. 不向 `main` 推送、提 PR 或合并，不因分支上传而标记新工作 `Integrated`，不自动创建发布标签或 Release。

详细命令见 [Development](DEVELOPMENT.md)。

## 9. 兼容性来源

不要在多份文档手抄易漂移版本，检查以下权威文件：

| 项目                    | 权威来源                                        |
| ----------------------- | ----------------------------------------------- |
| Space version           | `package.json`                                  |
| Desktop version         | `apps/desktop/package.json`                     |
| KodaX version/integrity | `package-lock.json`                             |
| Partner Library version | `extensions/partner-library/manifest.json`      |
| Host API                | Partner manifest + IPC schema                   |
| Host capabilities       | Partner manifest + Electron host implementation |

## 10. 回滚与总文档更新

- 优先关闭单个 Extension action 或 connector，不回滚整个 Space Runtime。
- 保留历史记录不表示旧动作仍可执行；授权撤销和安全策略始终优先。
- Partner 详细文档只在 `docs/partner/**` 维护。
- Space README/PRD/HLD 只保留 Partner 定位和共享契约；接受融合后才更新相关句子与链接。
- Space `FEATURE_LIST.md` 保留 F146 的总体状态和 Partner PF 链接，不复制 P1–P9 细节。

## 历史开发验收记录（2026-09-07）

以下保留各切片当时的本地验收和未发布状态；当前主线集成和 beta.3 发布证据以第 5、6 节为准。

2026-09-07 增量：PF005 腾讯文档与个人邮箱首批能力已完成本地开发验收，状态 `Completed / Local`；新增三家真实账号均未验收。详见 [PF005 验收记录](features/PF005-tencent-mail-validation.md)，未发布或合并 Space。

2026-09-07 增量：PF006 Slack、Zoom 与 GitHub 首版读取能力完成本地开发验收，`Completed / Local`；全量 4,011 PASS / 4 平台跳过，独立加载时序复测 10/10，macOS arm64 隔离打包窗口验证通过。与 PF004/PF005 共享资源和右栏接缝；真实账号未验收，未发布或合入 Space。见 [PF006 验收记录](features/PF006-slack-zoom-github-validation.md)。

2026-09-07 增量：PF007 专家组合能力与共享连接器引导完成本地验收，`Completed / Local`。岗位/任务共用机制，飞书平台预设退役兼容历史会话；产品管理与深度研究具备独立方法 Skill 及交付标准。全量 4,022 PASS / 4 跳过，实际 macOS arm64 隔离应用验证通过，双轴评审无未处理发现。未发布或合入 Space，Space F-ID 待集成时确认。见 [PF007 验收记录](features/PF007-expert-workflows-validation.md)。

2026-09-07 增量：PF008 会话专家持续绑定完成本地验收，`Completed / Local`。专家复用同一 Partner Agent、上下文、每轮方法加载和连接器权限；输入框与详情明确持续使用及不可用状态。两个实际样板的多轮、Host/SDK 恢复、切换/移除和会话隔离通过；全量 4,027 PASS / 4 跳过，评审修复后 22 项 UI 回归及 macOS arm64 隔离桌面通过。未发布或合入 Space。见 [PF008 验收记录](features/PF008-persistent-expert-validation.md)。

## 2026-11-02：alpha.12 共享 Host 候选接入

这是源码准备，不能视作 Partner 已正式集成。普通 Partner/prompt-only 专家以 Agent 工作模式通过共享 Host 执行，Space 以 lease 提供 persona/验证、KB/来源、连接器、交付与 Artifact。用户已明确通用 shell/write/subagent 不按 Partner 身份禁用，正常权限、审批、沙箱、工作区、管理员及连接器绑定继续约束实际操作。Partner KB 与产品提案审批保留原业务入口，不等同于另一个 Session writer。

专家默认 Skill 与 after-turn 消费时读取最新已提交业务绑定曾有 SDK 缺口（[交接段落](../releases/kodax-alpha12-partner-sdk-handoff.md)）；SDK beta.1 已交付 `productExecutionBinding`，Space 已接入，当前状态见 [§6](#6-当前集成快照)。现有 PF 状态不因本地库测试或 SDK CI 通过而改为集成完成。真实 Host、正式包、账户/外部服务和跨平台结果分别按 [候选清单](../releases/kodax-0.7.97-alpha.12-preparation.md) 与 F121 测试指南验收。

## 2026-11-03：正式 SDK beta.1 接入

Space 已锁定 Registry `@kodax-ai/kodax@0.7.97-beta.1`。默认 Skill、真实消费时业务绑定和 Host promotion 接缝已进入产品实现；主流程与队列不在 Main 展开 Skill。恢复使用原业务快照，无法证明旧范围则明确拒绝；Partner 不增加 shell/write/子 Agent 禁用名单。源码、正式包及实际测试结果以 [beta.1 验收](../releases/kodax-0.7.97-beta.1-integration.md) 为准，历史 PF 验收不替代本次共享 Host 验收，外部服务与跨平台验证仍分别记录。
