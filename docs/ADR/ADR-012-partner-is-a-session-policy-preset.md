# ADR-012: Partner 是同一引擎上的会话策略预设，能力通用

- **Status**: Accepted
- **Date**: 2026-11-29
- **Supersedes**: [ADR-007](ADR-007-partner-surface-model.md) 中的工具白名单（`non-bash-subset`）、Partner 专属能力与"把 Partner 能力放进 Coder"的否决
- **Companion**: [F153 设计](../features/v0.2.12.md#feature_153-shared-capabilities-for-coder-and-partner)、[F152 SDK v2 Host 迁移](../features/v0.2.0.md)、[PRD §2.3](../PRD.md)

## Context

ADR-007 把 Partner 定义为同一 runtime 上的一个 surface，但随后的文档与实现把它做成了一条独立产品线：Partner 有自己的工具白名单（默认无 bash）、连接器、专家、交付、资料、知识库与输出存储，并在多处写明"Coder 不接收 Partner 能力"。

2026-11-29 复核实际执行路径：

1. Partner 运行已经在共享 daemon 上执行。`partner-host-tools.ts` 的 `partnerExecutionContext` 返回 `requiredWorkMode: 'agent'`、Partner 指令与证据叠加的 `agentProfile`，以及专家 `defaultSkill`；运行时追加 Partner Host Tool 租约。shell、写入和子智能体没有被移除，只由权限模式门控。
2. 默认无 bash 的白名单只在旧的嵌入式路径（`real-session.ts` 的 `isPartnerToolAllowed`）中生效。
3. SDK v2 Host 的 `session.policy.update {agentProfile, tools, prompt, interactions, defaultSkill, leases}` 正好表达"同一引擎、不同会话策略"。

用户对 Partner 的定位：在编码方面比 Coder 轻、更便于非技术人员使用，但在办公和拓展方面能力更多。旧的独立产品线说法可以删除。

## Decision

1. **同一引擎**：Partner 与 Coder 使用同一个 KodaX Host 和同一执行路径。没有单独的 Partner 执行路径。
2. **Partner 是会话策略预设**：agent profile 或专家、提示词、默认 Skill、工具与租约绑定，以及更保守的默认权限模式。F152 第 5 批把它实现为 `session.policy.update` 预设。
3. **工具不按界面删减**：Partner 会话可使用 shell、写入和子智能体，受权限模式门控。"编码方面更轻"指界面不暴露编码复杂度，不指移除工具。
4. **能力通用**：连接器、专家、文档 Skill、记忆笔记、知识库、输出文件、资料与证据、浏览器对两个界面都可用。差异只在默认值、预设和界面简化。
5. **台账划分**：通用能力用 Space `F###` 跟踪（F153 共享能力、F154 知识库、F117 记忆笔记、F137 文档、F050 浏览器、F129 演示）；Partner `PF###` 只跟踪 Partner 特有的界面、预设与专家内容。

## 被否决方案

- **保留独立产品线**：每项能力两份存储、工具和 IPC，Coder 用户拿不到办公能力，且与实际执行路径不符。
- **Partner 默认无 bash 的白名单**：只存在于旧嵌入式路径；在共享 daemon 上维持它需要额外的工具过滤层，而权限模式已经提供门控。
- **把 Partner 并入 Coder、不保留预设**：非技术用户需要更简单的界面和更保守的默认值。

## 后果与重审条件

- ADR-007 的工具白名单、"Partner 能力不进入 Coder"和"不经 Coder daemon"的表述失效；其余历史修订保留作记录。
- 已有 Partner 专用存储在 F153 中迁移为通用存储；知识库由 F154 单独设计。
- 旧的嵌入式 Partner 路径与其工具白名单随 F152 第 8 批移除。
- 若出现必须对 Partner 会话硬性禁用某类工具的合规要求，用会话策略中的工具绑定表达，并重审第 3 条。
