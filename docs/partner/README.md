# KodaX Space Partner 文档中心

> 2026-11-21 源码基线：Space `0.1.47-beta.3` / Registry SDK `0.7.97-beta.13`（候选）；当前集成状态见 [INTEGRATION §6](INTEGRATION.md#6-当前集成快照)。
>
> 2026-11-04 版本基线：Space `0.1.47-alpha.4` / Registry SDK `0.7.97-beta.1`。本轮发布状态、验收与未关闭边界见 [alpha.4 发布记录](../releases/v0.1.47-alpha.4-release-readiness.md)；下方带日期的旧记录保留历史语境。

Partner 是 KodaX Space 面向非技术用户和办公场景的界面。它与 Coder 使用同一引擎，是一组会话策略预设（专家、提示词、默认 Skill、工具与租约绑定、更保守的默认权限）加一个简化界面，见 [ADR-012](../ADR/ADR-012-partner-is-a-session-policy-preset.md)。它在编码方面比 Coder 轻（界面不暴露编码复杂度，不移除工具），在办公和拓展方面能力更多。

连接器、专家、文档 Skill、记忆笔记、知识库、输出文件、资料与证据、浏览器是 Coder 与 Partner 共用的通用能力，用 Space `F###` 跟踪。本目录记录 Partner 特有的界面、预设与专家内容，`PF###` 只跟踪这部分，由 Partner 负责人主要维护。

## 文档权威边界

| 问题                              | 权威来源                                                                                |
| --------------------------------- | --------------------------------------------------------------------------------------- |
| Space 整体产品定位与正式发布范围  | [Space PRD](../PRD.md)、[Space Feature List](../FEATURE_LIST.md)                        |
| Space/Coder/Partner 共享架构      | [Space HLD](../HLD.md)、[ADR-012](../ADR/ADR-012-partner-is-a-session-policy-preset.md) |
| Partner 详细产品定义              | [Partner PRD](PRD.md)                                                                   |
| Partner 内部架构                  | [Partner HLD](HLD.md)                                                                   |
| Partner 与 Space/Coder 的融合关系 | [Integration](INTEGRATION.md)                                                           |
| Partner 内部 Feature 与开发状态   | [Partner Feature List](FEATURE_LIST.md)                                                 |
| Partner 开发、Git、测试和上游同步 | [Development](DEVELOPMENT.md)                                                           |

边界规则：

- `docs/partner/**` 负责 Partner 内部事实，不复制 Space 总文档的完整内容。
- `docs/FEATURE_LIST.md` 是 Space 正式发布状态的权威来源；`docs/partner/FEATURE_LIST.md` 只管理 `PF###`。
- Partner 的 `Completed` 不等于已经进入 Space；只有具有主线证据的 `Integrated` 才表示完成融合。
- 共享 Runtime、IPC、安全宿主或 Coder 行为发生变化时，需要共同评审并更新 Space 级契约。
- 若文档发生矛盾，共享架构和 Space 发布事实以全局文档为准；Partner 内部产品和实现细节以本目录为准。

## Partner 产品线

Partner 当前包含三条相互配合的主线：

1. **Partner 工作面**：知识工作对话、任务上下文、资料、协作、成果与平台原生交付。
2. **插件库**：专家与连接器的发现、选择、配置和会话绑定。
3. **Space 融合**：复用 Space Runtime、Electron 可信宿主、权限、IPC、Skill、Artifact 和共享 Shell；通用能力同样对 Coder 开放（F153）。

## 当前版本与 Feature

- Partner 版本目标：`v0.1.0`（本地 Release Candidate，尚未发布）
- Partner Library 版本目标：`0.1.0`
- 兼容基线：KodaX Space `v0.1.46-alpha.5` / KodaX `0.7.96-beta.1`
- Partner Feature：`PF001 — Partner Extension & Expert Library`、`PF002 — Governed Connector Previews & Feishu Platform Expert`、`PF003 — Receipt-First Delivery & Unified Workspace`
- Space 映射：`F146 <- PF001, PF002, PF003`
- Partner 状态：[Partner Feature List](FEATURE_LIST.md)
- Space 状态：[Space Feature List](../FEATURE_LIST.md)
- Partner 版本设计：[Partner v0.1.0 / PF001–PF003](features/v0.1.0.md)
- 当前人工验收：[Partner v0.1.0 测试指南](test-guides/FEATURE_F146_PARTNER_v0.1.0_TEST_GUIDE.md)
- 发布准备：[Partner v0.1.0 Release Readiness](releases/v0.1.0-release-readiness.md)
- 历史实施证据：[F146 / P1–P9 开发计划](features/v0.1.61-partner-plugin-library.md)和[原 v0.1.61 测试指南](test-guides/FEATURE_146_v0.1.61_TEST_GUIDE.md)

三个 PF 分别管理 Partner 分支内可独立验收的产品接缝：P1–P3 映射 PF001，P4–P7 映射 PF002，P8–P9 映射 PF003。`F146` 管理这组能力是否进入 Space；Partner 的版本与 Feature 状态不能代替 Space 的版本与集成状态。

## 文档导航

### 产品与架构

- [PRD](PRD.md)：Partner 的用户、场景、产品模型、目标和边界。
- [HLD](HLD.md)：Partner 内部模块、数据流、会话、专家、连接器和可信宿主适配。
- [Integration](INTEGRATION.md)：Partner 与 Space/Coder 的共享接缝、映射和融合证据。
- [Development](DEVELOPMENT.md)：本地 Git、代码地图、同步上游、测试和发布门槛。

### Feature、验收与发布

- [Feature List](FEATURE_LIST.md)：PF 功能台账及开发/集成双状态。
- [Feature Archive](FEATURES_ARCHIVED.md)：满足归档条件的 Partner Feature 历史。
- [`features/`](features/)：Partner 功能设计、评审和实现证据。
- [`test-guides/`](test-guides/)：Partner 人工验收指导。
- [`releases/`](releases/)：Partner 独立版本记录；Space 正式发布继续记录在全局发布目录。
- [`ADR/`](ADR/)：Partner 内部决策；影响 Space/Coder 的决策继续写入全局 ADR。

### Partner v0.1.0 / F146 现有材料

- [v0.1.0 版本设计（PF001–PF003）](features/v0.1.0.md)
- [v0.1.0 人工测试指南](test-guides/FEATURE_F146_PARTNER_v0.1.0_TEST_GUIDE.md)
- [v0.1.0 发布准备](releases/v0.1.0-release-readiness.md)
- [历史 P1–P9 开发计划](features/v0.1.61-partner-plugin-library.md)
- [历史 v0.1.61 人工测试指南](test-guides/FEATURE_146_v0.1.61_TEST_GUIDE.md)
- [P1–P3 评审](features/F146-plugin-library-review.md)
- [P4/P5 飞书切片](features/f146-p4-p5-feishu.md)
- [P4/P5 评审](features/F146-p4-p5-review.md)
- [飞书首次连接](features/f146-feishu-onboarding.md)
- [多连接器路线](features/f146-multi-connectors.md)
- [多连接器评审](features/F146-multi-connectors-review.md)
- [官方办公连接器](features/f146-official-office-connectors.md)
- [企业微信证据](features/f146-wecom-evidence.md)
- [钉钉证据](features/f146-dingtalk-evidence.md)
- [腾讯会议证据](features/f146-tmeet-evidence.md)

## 代码导航

Partner 代码不会移动到文档目录；源码继续按 Electron、Renderer、Extension 和共享协议的运行职责组织：

- [Partner UI](../../apps/desktop/renderer/src/features/partner/)
- [插件与连接器 UI](../../apps/desktop/renderer/src/features/extensions/)
- [可信连接器宿主](../../apps/desktop/electron/partner-connectors/)
- [Space Extension 宿主](../../apps/desktop/electron/space-extensions/)
- [Partner 插件包](../../extensions/partner-library/)
- [插件包说明](../../extensions/partner-library/README.md)
- [共享 IPC Schema](../../packages/space-ipc-schema/)

代码的主要维护者与共同评审边界见 [Development](DEVELOPMENT.md) 和 [Integration](INTEGRATION.md)。

## Space 历史与共享来源

以下文件属于 Space 的历史或共享产品事实。本目录引用它们，但不搬移、不删除：

- [Space PRD：Partner 全场景](../PRD.md#23-partner-全场景--全功能)
- [Space HLD：Surface 抽象](../HLD.md#94-surface-抽象)
- [ADR-012：Partner 是会话策略预设](../ADR/ADR-012-partner-is-a-session-policy-preset.md)（部分替代 [ADR-007](../ADR/ADR-007-partner-surface-model.md)）
- [v0.1.30 Partner Re-enable Foundation](../features/v0.1.30.md)
- [F122–F124 Partner Knowledge 实施计划](../features/v0.1.32-partner-knowledge-implementation-plan.md)
- F130 Partner Workspace：2026-11-29 关闭，由 PF001、PF003、PF012 交付

## 维护约定

- 代码与文档统一在 `feature/partner-maintenance-20260917` 开发和上传；三个 beta.3 历史分支不再用于日常上传，不自动拆分新的上传分支。
- 不修改 `main`，不向其推送、提 PR 或合并；只将需要的 `origin/main` 更新吸收到自己的分支。具体约束见 [Development](DEVELOPMENT.md)。
- 新增、开始、完成或归档 Partner 功能时使用 `partner-feature-manager`。
- PF 设计写入 `docs/partner/features/`，不要写回 Space 的 `docs/features/`。
- Partner 测试、评审和发布证据写入本目录对应子目录。
- 在 [Integration](INTEGRATION.md) 记录自己分支的提交、Space Feature 映射和验证证据；上传自己分支不表示新工作已进入 Space 主线。
- 只有影响 Space 总产品、共享架构或正式发布时，才小范围修改全局文档。
