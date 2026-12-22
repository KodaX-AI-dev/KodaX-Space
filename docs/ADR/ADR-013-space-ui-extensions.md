# ADR-013: KodaX Space UI Extensions — 三层边界、Command 中心模型与声明式优先

- **Status**: Accepted
- **Date**: 2026-12-15
- **后续提案** [ADR-014](ADR-014-space-capability-binding.md) 讨论运行时绑定和两类扩展的独立交付，保留本决策与 F155 的原有范围。
- **Companion**: [ADR-003](ADR-003-kodax-integration-in-process.md)（in-process 复用内核）、[ADR-012](ADR-012-partner-is-a-session-policy-preset.md)（Partner 是同一引擎上的会话策略预设）、[总体架构与协议设计](../design/space-ui-extensions.md)、[F155 第一期里程碑设计](../features/v0.2.7.md#feature_155-space-declarative-quick-action-extensions)

## Context

不同客户对桌面工作界面的偏好差异显著：有的客户偏好极简对话界面，有的客户偏好类似 WorkBuddy 的丰富便利入口（快捷按钮、多级菜单、场景模板、垂直工作台）。同时，KodaX 生态存在多类上层宿主（KodaX Space、KodaX CLI、kbot 等），且有一条不可动摇的架构前提：

> **KodaX SDK 不知道上层是 KodaX Space、kbot 还是其他客户端；KodaX Space 知道底层是 KodaX SDK。**

如果为了迎合某一类客户的界面偏好而在 KodaX Space 默认壳层堆砌非核心按钮与菜单，会破坏核心产品的极简性；如果按客户分叉 Space 代码仓库，维护成本不可控；如果把 UI 概念放进 KodaX SDK 扩展协议，则会污染宿主无关的内核层。

复核当前代码库证据（2026-12-15）：

1. **KodaX SDK 侧扩展**（由共享 Host 从 `~/.kodax/extensions` 和 `~/.kodax/integrations/extensions.json` 加载，见 [space-manual-topics.ts](../../apps/desktop/electron/kodax/space-manual-topics.ts#L1148-L1157)）与 MCP / Skill 共同提供无头运行时能力，本身不感知上层 UI；部分扩展命令还受宿主执行边界约束（见 [runtime-host-adapter.ts](../../apps/desktop/electron/kodax/runtime-host-adapter.ts#L6201-L6208)）。
2. **KodaX Space 侧扩展**（`.space-extension` 包，见 [space-extension.ts](../../packages/space-ipc-schema/src/channels/space-extension.ts)、[store.ts](../../apps/desktop/electron/space-extensions/store.ts)、[space-extension-frame.ts](../../apps/desktop/electron/window/space-extension-frame.ts)）已具备独立的包校验、安装/启停/卸载生命周期、沙箱 iframe 与受控消息桥，且 [PartnerCapabilityBar.tsx](../../apps/desktop/renderer/src/features/extensions/PartnerCapabilityBar.tsx#L114-L158) 已验证“manifest 声明 → Space 原生渲染按钮 → 插入草稿”的最小链路，但当前仍强绑定 Partner 业务语义与必填 `ui/index.html`。
3. [FEATURE_LIST.md](../FEATURE_LIST.md#reviewed-out-in-the-2026-07-12-roadmap-rebase) 中的 `F102 slot registry` 处于 Shelved 状态（重开条件：至少三个真实内部消费者需要同一类型化扩展接缝）。

## Decision

正式确立 **KodaX Space UI Extensions** 作为 KodaX Space 长期的界面扩展架构，遵循五项核心决策：

### 1. 严格三层职责边界

```text
客户体验扩展层（Space Extensions：.space-extension）
  │  只依赖 Space 公开的 UI Extension 契约（不直接依赖 SDK 或 Space 内部实现）
  ▼
KodaX Space 宿主层（Space UI Extension API）
  │  核心极简；原生渲染界面、管理布局容量与安全边界；将受控动作映射为公开 Runtime 契约
  ▼
KodaX SDK 内核层（Tool / Skill / MCP / Hook / Policy / SDK Extensions）
     完全宿主无关；只提供无头能力与纯语义元数据，绝不携带菜单位置、按钮或布局字段
```

- 需要跨客户端（Space / CLI / kbot）复用的业务执行能力，归 SDK 扩展 / MCP / Skill；
- 面向桌面端的菜单、快捷按钮、输入表单、工作台体验增强，归 Space Extension。

### 2. 以 `Command + Contribution + View` 为核心模型

- **Command（命令）**：定义“做什么”与基础展示元信息（局部 ID，宿主内全限定为 `<extensionId>:<commandId>`；图标限定为宿主白名单；绑定受控动作类型）。
- **Contribution（界面贡献）**：定义“从哪里触发”（引用已声明的 Command，使其可复用于输入框快捷操作栏、溢出菜单、命令面板以及后续按需开放的入口，而无需重复定义行为）。
- **View（视图）**：仅在复杂交互工作台场景下按需提供隔离的沙箱视图（复用 `app://space/__space-extension-frame` 严格 CSP 边界）。

### 3. 声明式优先，增量扩展，禁止主 Renderer 注入

- **声明式优先**：菜单、快捷按钮及未来的轻量参数表单均由 Space 宿主依据强校验 Schema 原生渲染，保证主题、无障碍、响应式与组件升级兼容，同时也天然适合 LLM 生成与校验（LLM-first）。
- **沙箱视图补充**：只有复杂工作台使用隔离 iframe + 白名单消息桥。
- **增量模型（Additive）**：扩展只能增量提供受控入口与视图，不能注入任意 React/JS 到主 Renderer，不能篡改、遮挡或隐藏权限确认弹窗、审核流程、凭据配置与沙箱设置等安全关键面。

### 4. 三方控制权分离与“默认极简、丰富可选”原则

- **默认极简，用户可选丰富**：极简是 KodaX Space 的默认体验；用户可以主动选择更丰富的工作布局（如多行快捷按钮、丰富菜单、工具栏或 Experience Profile），插件不得未经用户同意强制改变或扩张核心布局。M1 的单行默认容量仅为默认规范，不构成长期架构上限。
- **插件开发者**：提供 Command 定义、推荐展示入口与受控内容。
- **Space 宿主**：拥有最终布局渲染权、默认容量与溢出折叠、多插件冲突隔离以及安全审查与执行门控。
- **最终用户**：拥有启用/禁用/卸载权，以及后续演进中主动选择更丰富布局、固定、隐藏与排序的控制权。

### 5. 最小演进原则、上下文隔离与身份/兼容底线

- **声明式并非零风险**：声明式扩展消除任意代码执行与 IPC 越权，但仍需防范误导性按钮、恶意提示词模板与误触发。默认动作应以“向可编辑草稿插入纯文本 / 显式确认”为主（隔离 Slash `/` 与 `!` 命令语义）；UI 上出现按钮绝不等于绕过 KodaX Runtime 权限模式或获得新工具权限。
- **上下文可见性 ≠ 数据访问权**：宿主可依据结构化上下文（界面、项目、会话、选区、资源、能力状态）决定扩展入口是否显示，但扩展不得因此隐式获取选区原文、文件内容或会话数据。
- **生命周期操作资源隔离**：扩展的安装、预检、启停、替换与卸载只能影响该扩展自身拥有或明确依赖的资源，不得中断无关扩展或 Partner 连接器任务；安装预检与取消必须无副作用。
- **扩展 ID 唯一性 ≠ 发布者身份可信性**：归档 SHA-256 哈希仅用于内容完整性校验，不代表发布者签名。未引入签名体系前，禁止静默同 ID 覆盖（须绑定归档哈希与当前状态确认）；**私有数据保留 ≠ 私有数据访问授权**，未验证身份的新包默认不得自动继承历史私有数据（含卸载后同 ID 重装场景）。
- **注册表容错、跨表唯一与可用性判定**：注册表存储格式与 Manifest 协议版本独立演进，扩展 ID 在逻辑目录中全局唯一；单个不兼容、损坏或跨表冲突的扩展须被隔离，不得导致整份注册表失败或破坏已发布旧客户端对既有 `registry.json`（v1–v4）的读取；`enabled` 表示用户意愿，所有实际功能入口统一以宿主判定的 `status === 'active'` 为准。
- **四层数据边界**：卸载与停用须严格区分不可变扩展包资源、扩展私有数据、用户界面偏好与会话历史/草稿，不破坏用户已有会话与草稿。
- **架构完整，实施克制**：总体架构（见 [space-ui-extensions.md](../design/space-ui-extensions.md)）一次想透，但只冻结当前里程碑契约；暂不重启 `F102` 通用 slot registry，先通过真实场景（F155）验证闭环，待满足门禁后再决定是否抽象通用注册表。

## 被否决的方案

| 方案 | 否决理由 |
| --- | --- |
| 在 KodaX Space 默认 UI 中直接内置 WorkBuddy 风格全套菜单与快捷按钮 | 违背核心极简原则；不同客户偏好冲突，会持续膨胀默认主界面 |
| 按客户需求 fork 多个 KodaX Space 产品分支 | 维护、测试、安全更新与 SDK 升级成本呈倍数放大 |
| 在 KodaX SDK 扩展协议中增加 UI 菜单/按钮/布局声明 | 打破“SDK 不感知上层宿主”的前提，污染 CLI / kbot 等共享内核契约 |
| 开放主 Renderer 加载第三方 JS / React 组件（Obsidian 式注入） | 击穿 Electron `contextIsolation` / `sandbox` 与主帧 IPC 信任边界；Space 每次 UI 重构都会导致客户插件大面积失效 |
| 首期一次性重启 `F102` 并开放全套 Slot、任意 `runSlash` / `spaceControl.*` / `when` 表达式语言 | 违背“3+ 真实消费者再抽象”与最小演进原则；`runSlash` 存在 CLI-only 命令与高副作用风险 |
| **Space 独有 UI Extensions（`Command + Contribution + View`、声明式优先、三方控制权）** | ✅ 采纳 |

## 后果与重审条件

### 接受的约束

- 第三方插件无法任意接管主窗口 DOM 或替换核心布局，定制自由度受限于 Space 公开的契约演进节奏。
- 现有 `.space-extension` 管线（`space-extension.ts`、`archive.ts`、`store.ts`、`extensionViewPolicy.ts`）需解耦对 `ui/index.html` 与 Partner 页面的强制绑定，同时保持对已发布 `kodax.partner-library` 包的向后兼容。

### 获得的能力

- 核心 Space 始终保持简洁，不同行业/角色客户可通过安装不同 `.space-extension` 包获得差异化工作体验，无需分叉源码。
- Coder 与 Partner 沿用 [ADR-012](ADR-012-partner-is-a-session-policy-preset.md) 共享同一套 UI 扩展体系。
- 纯声明式、强校验 JSON 包使非技术客户未来可借助 KodaX 自身按 Schema 生成专属工作界面包。

### 重审条件

- 当至少三个独立的内部/扩展界面消费者需要统一的布局槽位、上下文条件与用户自定义固定机制时，重审并评估重启 `F102` 通用 slot registry。
- 当客户对离线交互式工作台的需求超出当前 `app://space/__space-extension-frame` 单页 HTML 能力时，单独评审受控多资源沙箱视图协议，但仍不得开放主 Renderer 代码注入。
- 若未来需要支持企业统一策略分发与签名信任链，应在此 ADR 基础上新增独立的发布者签名与策略分发 ADR，不将完整性 SHA-256 哈希冒充为发布者身份认证。
