# KodaX Space UI Extensions — 总体架构与协议设计

> Status: Drafted (Architecture Baseline)
> Date: 2026-12-15
> Architecture Decision: [ADR-013](../ADR/ADR-013-space-ui-extensions.md)
> 2026-12-16 · [ADR-015 提案](../ADR/ADR-015-space-home-composition.md) 和[首页、应用菜单与界面组合设计](space-ui-composition.md)补充界面所有权、位置地图、首页选择与失败恢复。[F157](../features/v0.2.0.md#feature_157-space-home-and-menu-contributions) 是 v7 候选设计，尚未实现。
> 2026-12-16 · [ADR-014 提案](../ADR/ADR-014-space-capability-binding.md) 与 [能力绑定和组合交付设计](space-capability-binding.md) 补充运行时边界。绑定部分以该提案为准，F155 规范保持原义。
> First Delivery Milestone: [F155（已实现，计划随 `v0.2.0` 发布）](../features/v0.2.7.md#feature_155-space-declarative-quick-action-extensions)
> Scope: 完整定义 KodaX Space 界面扩展体系的长期架构、治理规则、安全/兼容/数据边界与演进路径。**总体架构一次性想透，但只冻结当前里程碑所需的规范性契约，不为尚未经真实需求验证的未来字段过早定死。**

---

## 0. 确定性分级（什么现在冻结，什么按需演进）

为同时满足“总体设计完备”与“Minimalist & Intelligent / 避免过度设计”，本文明确区分三档确定性：

| 等级 | 含义 | 本设计涵盖内容 |
| --- | --- | --- |
| **L-Arch（长期架构决定，已冻结）** | 跨多个版本不可破坏的系统边界与不变量 | SDK / Space / Extension 三层边界；“默认极简、用户可选丰富体验”产品原则；`Command + Contribution + View` 核心模型；声明式优先 + 沙箱补充；插件/宿主/用户三方控制权；Context 可见性与数据访问分离；生命周期操作仅影响所属/依赖资源；扩展 ID 命名空间与发布者信任分离（未验签不自动继承历史私有数据）；注册表跨表唯一性与容错降级原则；`status === 'active'` 统一可用性判定；四层数据边界；安全关键面不可篡改 |
| **L-Norm（当前版本规范契约，F155 生效）** | F155 已实现并测试的协议 | `hostApiVersion: 5` 纯声明式快捷操作包（不开放混合包）、`spaceUiQuickActionsV1`、`registry-v2.json` 双轨存储与跨表冲突隔离、统一容量上限、`composer.insertText` 与 Slash 草稿边界、TOCTOU 安全的同 ID 替换确认、`composerQuickActions` / `composerMenus` / `commandPalette`、选区保护、M1 默认单行 4 按钮 + `更多 ▾` 布局、动态失效规则 |
| **L-Cand（未来候选协议，仅验证可演进性）** | 用示例证明架构接得住，但在真实需求立项前不冻结具体字段 | 全部未来菜单槽位枚举、声明式表单控件集（Level 2）、通用沙箱 Bridge 全量 API（Level 3）、`visibleWhen` 完整谓词集、用户布局偏好文件格式、企业签名与 Experience Profile 打包格式、是否重启 `F102` 通用注册表 |

**核心定位**：`F155` 是本架构的第一个消费者和验证里程碑，**它只实现总设计的严格子集，绝不反过来限制或定义整个架构的能力上限**。

---

## 1. 产品目标与五层职责全景

**要解决的产品问题**：如何让 KodaX Space 始终保持核心产品的简洁，同时允许不同客户（办公、研发、金融、政企等）拥有差异化的工作界面与便利能力，且无需维护多套产品分支、也不污染宿主无关的 KodaX SDK？

```text
┌────────────────────────────────────────────────────────────┐
│                   Experience Composition                   │
│        默认极简体验       企业办公体验       行业定制体验     │
├────────────────────────────────────────────────────────────┤
│                    Space Extensions                        │
│     Commands      Contributions      Forms      Views      │
│     Dependencies      Resources      Metadata              │
├────────────────────────────────────────────────────────────┤
│                  Space UI Extension API                    │
│     Context         Invocation        Capability Binding   │
│     Lifecycle       Permissions       Compatibility        │
├────────────────────────────────────────────────────────────┤
│                      KodaX Space                           │
│     UI Rendering     Layout Policy     User Preferences    │
│     Native Actions   Sandbox Host      Extension Manager   │
│     Session Policy   Runtime Adapter                       │
├────────────────────────────────────────────────────────────┤
│                       KodaX SDK                            │
│     Session    Agent    Skill    Tool    MCP    Policy     │
│     SDK Extensions (headless, host-agnostic)               │
└────────────────────────────────────────────────────────────┘
```

*(注：上图表达的是逻辑职责分层，不代表必须拆分出等量的独立进程或运行时模块。)*

### 不可动摇的边界（L-Arch）

1. **默认极简，丰富体验由用户主动选择**：极简是 KodaX Space 的默认产品体验；用户可以通过安装扩展、配置个人布局偏好或采用 Experience Profile 主动选择更丰富的工作界面（如多行快捷按钮、丰富菜单、工具栏/侧栏工作区），插件不得未经用户同意强制改变或扩张核心布局。M1 的“单行最多 4 个快捷按钮”仅为默认布局约束，不是长期架构上限。
2. **SDK 宿主无关**：KodaX SDK（含共享 Host 加载的 SDK Extensions、MCP、Skill）完全不知道上层是 KodaX Space、KodaX CLI 还是 kbot；SDK 最多暴露无头能力与纯语义元数据（id、名称、描述、参数 schema），绝不携带菜单位置、按钮、图标或布局字段。
3. **Space 感知 SDK**：KodaX Space 知道底层是 KodaX SDK，并通过公开的 Runtime/Client 契约将扩展触发的受控意图映射到真实能力，且一切执行以**共享 Host 的真实能力与当前权限模式**为准（不以 Space 侧旧诊断加载器为准）。
4. **Space Extension 仅依赖公开扩展契约**：Space Extension 既不直接访问 SDK 内部实现，也不直接访问 Space 内部 React 组件树、Zustand Store、DOM 或主帧 IPC；确保 SDK 升级或 Space 界面重构时，客户扩展持续可用。
5. **生命周期操作资源隔离**：扩展的安装、预检、启停、替换与卸载操作**只能影响该扩展自身拥有或明确依赖的资源**，绝不得中断或污染其他无关扩展或 Partner 连接器任务；安装预检与用户取消必须完全无副作用。

---

## 2. 三级界面扩展能力模型（L-Arch）

界面复杂度和执行能力是两个独立维度。一级按钮也可以准备精确 Skill 草稿，三级视图不会因此获得更多执行权限。界面分级只描述输入和呈现方式，实际调用遵循[能力绑定设计](space-capability-binding.md)。

围绕 `Command`（做什么）+ `Contribution`（从哪触发）+ `View`（复杂工作台），将界面扩展按复杂度自然划分为三级，共享同一套 `.space-extension` 包外壳与生命周期：

| 级别 | 形态 | 包内组成 | 渲染与执行方式 | 典型场景 |
| --- | --- | --- | --- | --- |
| **Level 1：声明式快捷操作** | 菜单、按钮、快捷芯片、命令面板入口、后续快捷键与右键项 | 仅 `manifest.json`（无 HTML/JS） | Space 原生组件渲染；触发受控内置动作 | 办公效率包、研发效率包、高频提示词模板、常用动作聚合 |
| **Level 2：结构化交互** | 轻量参数表单与有类型的输入 | `manifest.json` + 可选受控静态资源 | Space 原生渲染和校验，提交复用已声明的命令 | 周报时间与对象、报销月份 |
| **Level 3：独立工作台视图** | 主区页面、右侧抽屉/Popout 面板、独立工作台 | `manifest.json` + 预编译 `ui/index.html`（及未来受审静态资产） | 复用 `app://space/__space-extension-frame` 沙箱 iframe + 严格 CSP + 按能力授权的 Bridge | 企业 OA 工作台、财务分析看板、CRM / 知识库浏览器、行业专属工作流 |

---

## 3. 上下文模型（Context Model，L-Arch）

决定“某个扩展入口此时是否应该出现、可用状态如何”的事实来源，由 Space 宿主统一维护一份结构化上下文快照，按 7 个逻辑域组织：

```text
Space Context (Host-Owned)
├── surface       : 'code' | 'partner'
├── project       : { hasProject, projectKind, ... }
├── session       : { hasSession, phase, permissionMode, workMode, ... }
├── composer      : { isEmpty, hasTextSelection, attachmentCount, ... }
├── selection     : { source: 'none' | 'composer' | 'transcript' | 'fileTree' | 'fileViewer', ... }
├── resource      : { kind, extension, isInProject, isRemote, ... }
└── capabilities  : { skills: Set<string>, mcpServers / tools, connectors, hostCapabilities }
```

### 核心安全原则：可见性判定 ≠ 数据访问权（L-Arch）

- **宿主代判可见性**：扩展可以通过结构化条件声明（F155 一期为 `surfaces`，后续按需演进为受限结构化对象如 `visibleWhen: { hasTextSelection: true, resourceExtensions: ['.xlsx', '.csv'] }`，不引入图灵完备脚本语言）表达展示条件；**由 Space 宿主本地求值决定是否显示或置灰按钮**。
- **零隐式数据泄露**：宿主根据 `hasTextSelection: true` 展示“翻译”按钮，**绝不意味着扩展自动拿到了用户选中的文本、文件内容或会话记录**。只有在用户显式点击该按钮、经由 Invocation Model 授权绑定后，受控输入才会被交给对应宿主动作处理。

---

## 4. 命令调用模型（Invocation Model，L-Arch）

同一个 `Command`（如 `com.acme.office:translate`）未来可以从不同界面入口被触发，因此定义统一调用管线：

```text
Trigger Source (输入框按钮 / 更多菜单 / 命令面板 / 右键菜单 / 表单提交 / 快捷键)
   │
   ▼
1. Identity & Liveness Check   校验 <extensionId>:<commandId> 仍处于 enabled 且版本未失效
   │
   ▼
2. Context Snapshot Capture    捕获触发瞬间的不可变上下文快照（surface / session / selection / resource）
   │
   ▼
3. Input Binding               按入口与命令声明绑定输入（草稿 / 选中文本 / 文件引用 / 表单字段 / 用户追问）
   │
   ▼
4. Capability & Policy Gate    校验依赖能力（Skill / MCP / Connector）在共享 Host 中是否就绪；评估权限确认等级
   │
   ▼
5. Controlled Action Execution 执行白名单语义动作（绝非任意代码或任意 IPC）
   │
   ▼
6. Deterministic Outcome       成功反馈 / 明确错误提示 / 可恢复引导（如“需先启用某 Skill”）/ 支持取消
```

### 同一 Command 多入口复用示意（L-Cand）

| 触发入口 | 捕获到的输入绑定 | 最终效果（同属 `translate` 命令） |
| --- | --- | --- |
| 输入框快捷按钮 | 无选区时为草稿模板；未来支持显式 `selection` 绑定 | 在草稿中安全插入翻译模板（不覆盖未显式绑定的选区） |
| 对话回复右键菜单 | 选中的回复片段 | 将选中内容与翻译意图带入输入框或弹出确认表单 |
| 文件浏览器右键菜单 | 选中的项目文件引用（`@path`） | 生成针对该文件的翻译草稿 |
| 命令面板（`Ctrl/Cmd+Shift+P`） | 当前会话上下文 | 插入草稿或唤起参数表单 |

### 语义动作家族与确认等级分层

| Action 类型 | 阶段 | 行为语义 | 权限与确认边界 |
| --- | --- | --- | --- |
| `composer.insertText` | **L-Norm (F155)** | 向输入框插入可编辑纯文本提示词模板 | 模板禁止以 `/` 或 `!` 开头；当输入框已有 `/` 命令草稿时阻止普通模板插入并明确提示；绝不自动发送；不静默覆盖选区 |
| `composer.prepareSkill` | L-Cand (F156) | 准备有独立目标标识的可编辑参数，用户发送时由 Runtime 核对预期实现并准入 | 只引用不安装。来源、作用域或资格无法验证时不可执行，不回退到按名输入 |
| `form.open` | L-Cand (Level 2) | 打开 Space 原生渲染的声明式参数表单，提交后合成草稿或进入下一步受控动作 | 表单校验由宿主执行；提交默认落草稿，高风险动作需显式确认 |
| `view.open` | L-Cand (Level 3) | 在主区 / 右侧抽屉 / 弹窗打开该扩展的隔离沙箱视图 | 严格绑定归属 `extensionId`；子帧仅能通过受控 Bridge 通信 |
| `session.applyPreset` | L-Cand (Level 2) | 套用已审核的专家/会话策略预设（复用 [ADR-012](../ADR/ADR-012-partner-is-a-session-policy-preset.md)） | 不放宽工具权限或绕过权限模式 |

---

## 5. Manifest 协议、容量模型与兼容降级（L-Arch + L-Norm）

### 5.1 统一 Manifest 逻辑结构

```text
manifest.json
├── formatVersion              : 1（归档包结构版本）
├── hostApiVersion             : 1..4 (Legacy) | 5 (F155) | 6+ (Future)
├── id / name / description / version
├── requiredHostCapabilities   : 显式能力协商列表（如 partnerExpertWorkflowsV1, spaceUiQuickActionsV1）
├── ui?                        : v1–v4 必须声明 ui；v5（F155）禁止声明 ui、experts、connectors；v6+ 按未来对应协议决定
├── experts[] / connectors[]   : 既有 Partner 声明，向后兼容
├── commands[]                 : 命令定义（L-Norm: F155 引入）
│   └── action.target?         : (L-Cand) F156 直接在命令动作内声明运行时目标，区别于包级 Space 特性
├── contributes                : 入口贡献（L-Norm: composerQuickActions / composerMenus / commandPalette；L-Cand: toolbar / contextMenus / sidebar / keybindings）
├── forms[]?                   : (L-Cand) Level 2 原生声明式表单定义
└── views[]?                   : (L-Cand) Level 3 通用沙箱视图入口声明
```

### 5.2 统一容量与资源边界（解决原有上限冲突，L-Norm）

为避免单条字段上限与文件/注册表上限自相矛盾，全链路建立一致的容量数学模型：

| 层级 | 上限 | 设计依据与演进规则 |
| --- | --- | --- |
| 单条命令模板（`composer.insertText.text`） | **2,000 字符**（单条 UTF-8 上限 ≤ 6 KiB） | 覆盖绝大多数办公/研发提示词模板，同时防止单按钮注入超长隐蔽文本 |
| 单包命令数量（`commands`） | **最多 32 条** | 与 `MAX_MANIFEST_BYTES` 匹配 |
| 单包 Manifest 文件（`manifest.json`） | v1–v4 维持 **64 KiB**；v5+ 提升至 **128 KiB** | 32 条常规中英文命令（每条 1–3 KiB）可完整装入；同时仍严控解析内存与启动开销；若声明超大模板（32 条全满 6 KiB 达 192 KiB），在解析前按 128 KiB 字节上限明确报错 |
| 未来大型模板/表单资产（Level 2+） | 允许放入归档 `resources/` 独立文件并带 SHA-256 校验（L-Cand） | 避免将大文档塞进 `manifest.json` 膨胀索引 |
| 单个 `.space-extension` 归档总大小 | **4 MiB**（现有上限保持不变） | 足以容纳清单 + 预编译 HTML 视图 + 静态图标/资源 |
| 全部已安装扩展数量 | **最多 64 个**（跨 legacy + v2 注册表合计） | 与现有容量上限一致 |
| 注册表索引体积（`registry-v2.json`） | **256 KiB**（**只存轻量元数据与 `manifestSha256`，不再把完整 `manifest` 内联抄进注册表**） | 64 个扩展的轻量索引仅约 ~32 KiB，彻底消除内联大 manifest 撑爆 1 MiB 限制的风险 |

### 5.3 注册表分离、跨表冲突治理与真实回退兼容（L-Arch + L-Norm）

**已验证的历史事实**：已发布客户端（`v0.1.46` / `v0.1.47`）使用严格整体解析校验 `registry.json`（`version: 1`），其中任何一条 `hostApiVersion >= 5` 的记录都会导致**整份 `registry.json` 解析失败**，进而破坏既有的 `kodax.partner-library`。

因此确立双层兼容与跨表唯一性机制：

1. **面向已发布旧客户端的向后回退安全（双轨注册表）**：
   - `registry.json`（v1）：**只存 `hostApiVersion <= 4` 的包**（如现有 `kodax.partner-library`），格式与旧版 100% 一致；
   - `registry-v2.json`（v2）：**承载所有 `hostApiVersion >= 5` 的新扩展包**（仅存轻量索引元数据 + `manifestSha256` + `firstInstalledAt`）；
   - **明确且诚实的回退承诺**：当用户从 `v0.2.0+` 回退到已发布的 `v0.1.47` 时，**所有仍保持在 `hostApiVersion <= 4` 的既有扩展（如当前 v4 `kodax.partner-library`）**仍从 `registry.json` 正常加载与使用；`registry-v2.json` 被旧客户端安全忽略，v5+ 包休眠且不丢数据。但任何已经显式升级到 `v5+` 的扩展本身将不再受旧版 `v0.1.47` 支持（升级确认中会明示）。
2. **面向未来新版本的前向容错与统一可用性语义（L-Arch）**：
   - `v0.2.0+` 读取 `registry-v2.json` 时按条目（per-entry）独立解析，严格区分**用户意愿**（`enabled: boolean`）与**宿主实际可用状态**（`status`）：
     - `active`：`enabled === true`、协议受支持、无跨表冲突且磁盘完整性校验通过；
     - `disabled`：用户手动停用（`enabled === false`）且无冲突/兼容阻断；
     - `incompatible`：需要更高 `hostApiVersion` 或未知 `requiredHostCapabilities`——保留在列表并展示“需要更新 KodaX Space”，不影响其他扩展加载；
     - `invalid`：磁盘包缺失、符号链接篡改、哈希不匹配或存在跨注册表同 ID 冲突——隔离报错并允许用户显式处理，不拖垮整个扩展系统。
   - **所有实际功能入口（快捷按钮、命令面板、Partner 视图、专家、连接器）必须统一以 `status === 'active'` 为准**，绝不能仅凭 `enabled === true` 放行。
3. **跨注册表同 ID 冲突与中断恢复规则（L-Arch + L-Norm）**：
   - 扩展 `id` 在两份注册表组成的逻辑目录（`registry.json ∪ registry-v2.json`）中**全局唯一**；
   - 正常安装/替换时必须跨两份注册表统一检测同 ID；若发生跨注册表替换（如 v4 → v5 或 v5 → v4），先写目标注册表、再移除源注册表，并要求启动加载可从任意中断状态恢复；
   - 若用户曾在旧版客户端（看不到 `registry-v2.json`）安装了与某 v5 包同 ID 的 v4 包、升级后导致两份注册表同时存在同一 `id`：启动时**将两个冲突条目同时隔离为 `status: 'invalid'`（冲突原因显式可见），禁止同时激活、禁止静默覆盖或自动删除**，由用户在扩展管理页显式选择移除其一以解除冲突。

---

## 6. 宿主布局治理与三方控制权（L-Arch）

**布局所有权提案**。三级能力模型描述扩展如何运行。布局治理另区分多来源增量贡献、用户单选和宿主独占。首页布局由用户按 Surface 单选，卡片和应用菜单允许叠加，真实输入框与安全面始终由宿主控制。详见[界面地图](space-ui-composition.md#3-界面地图)和[偏好与恢复](space-ui-composition.md#7-偏好与失败恢复)。这项提案保留已有三级编号及旧包契约。

为避免“装 5 个插件出现 30 个按钮”导致界面失控，确立不可违背的三方权责：

| 角色 | 权限范围 | 明确限制 |
| --- | --- | --- |
| **插件开发者** | 声明 `commands`、推荐展示位置、图标（白名单）与分组 | 不能强制常驻主区、不能独占排序置顶、不能隐藏其他插件或核心控件 |
| **Space 宿主** | 决定每个区域的默认可见容量、折叠/溢出收口到 `更多 ▾`、多插件确定性排序、冲突隔离、安全门控，以及在用户主动选择丰富布局/Experience Profile 时的受控渲染 | 保证默认体验极简，且核心对话区、基础控件与安全弹窗永不被未经同意的扩展挤占 |
| **最终用户** | 启用/禁用/卸载扩展；后续（L-Cand）可主动选择更丰富的布局（如多行快捷栏、更多展开区域），并对任意 `<extensionId>:<commandId>` 固定、隐藏或重排 | 用户偏好独立于扩展包存储，升级/禁用/重装不丢失 |

### 确定性排序与命名空间隔离规则（L-Norm）

- 所有跨扩展标识统一使用全限定键 `<extensionId>:<commandId>`（菜单组为 `<extensionId>:<menuId>`）；
- 同一插件内部禁止重复 `command.id`、重复 `menu.id` 或同一贡献列表内重复引用同一命令（schema 强拒绝）；
- 多插件并存时的默认稳定顺序：**按 `firstInstalledAt` 升序**，同时间戳按 `extensionId` 字典序。**同 ID 升级/替换保留原 `firstInstalledAt`**，避免插件一更新按钮位置乱跳。

---

## 7. 安全模型、身份信任与四层数据生命周期（L-Arch）

### 7.1 威胁矩阵与防护底线

| 威胁类型 | 防护边界 |
| --- | --- |
| 任意代码执行 / 主帧 IPC 越权 | 主 Renderer 永不执行插件 JS；沙箱视图仅运行在 `app://space/__space-extension-frame` + 无网络 CSP + 白名单消息桥 |
| 误导性按钮 / 恶意提示词注入 | `composer.insertText` 禁止 `/` 与 `!` 开头；默认只插入可编辑草稿、不自动发送；溢出菜单与命令面板始终标注来源插件名称 |
| UI 伪造与遮挡 | 安全关键面（权限确认弹窗 `PermissionModal`、远端写审核、Provider 凭据配置、沙箱设置）由宿主独占，插件不可叠加或遮挡 |
| 归档攻击与磁盘越权 | 沿用现有 ZIP 条目白名单、解压比/压缩炸弹、路径穿越、符号链接、常规文件读写、大小上限与哈希完整性校验 |
| 沙箱视图越权读数据 | 遵循最小权限原则：不给子帧暴露凭据、原始文件系统路径或未授权会话内容；仅按 `requiredHostCapabilities` 开放对应 Bridge 方法 |

### 7.2 扩展 ID 唯一性与发布者身份信任分离（L-Arch）

**核心原则**：归档内 SHA-256 哈希只提供**内容完整性校验**，**绝不是发布者身份认证**。

在尚未引入正式数字签名体系之前，同 ID 扩展安装/覆盖遵循严格保护规则：

1. **禁止静默覆盖且绑定确认事实（防 TOCTOU）**：安装与已安装扩展同 `id` 的包时，主进程先无副作用地预检并返回差异信息（归档精确 `archiveSha256`、当前版本/来源/注册表位置/声明能力 vs 新包版本/来源/声明能力、是否降级或跨注册表迁移），由可信 UI 展示明确确认；提交替换时必须重新核对归档哈希与当前已安装状态，若确认期间任一方发生变化则拒绝提交并要求重新确认。
2. **默认禁用**：所有手动安装或替换后的包默认保持 `enabled: false`（与现有 F146 一致），须由用户显式启用。
3. **来源层级隔离**：区分 `bundled`（随安装包预置）、`managed`（未来企业策略下发）与 `user`（用户手动安装）。若用户手动安装包试图覆盖 `bundled` / `managed` 同 ID 包，必须给出显式警告并由用户确认，且企业策略可禁止覆盖受管扩展。
4. **私有数据保留 ≠ 私有数据访问授权（防卸载后重装劫持）**：
   - 每个扩展私有数据位于 `<Space data>/extension-data/<extensionId>/`，彼此严格隔离；
   - **未验证发布者身份的新安装包默认不得自动继承历史私有数据**——该原则不仅覆盖“同 ID 直接覆盖”，也覆盖“安装旧包产生私有数据 → 卸载（保留数据）→ 安装新的未验签同 ID 包”场景；
   - 继承历史私有数据必须经过宿主显式授权确认（或在 M3 引入发布者数字签名后仅允许同发布者公钥自动继承，跨公钥直接拒绝）；
   - **M1（F155）不向 v5 扩展开放任何私有数据访问 API**，本原则作为长期安全不变量在 M3 开放私有数据 API 时强制落盘。

### 7.3 四层数据分离与生命周期行为（L-Arch）

| 数据层 | 存储位置 | 禁用扩展 | 卸载扩展 | 同 ID 升级 |
| --- | --- | --- | --- | --- |
| **1. 不可变包与索引** | `<Space data>/extensions/packages/<uuid>/` + `registry*.json` | 保留包，标记 `enabled: false` | 删除包目录与注册表项 | 原子替换包目录，保留 `firstInstalledAt` |
| **2. 扩展私有数据** | `<Space data>/extension-data/<extensionId>/` | 保留，停止访问 | 默认保留（但**不自动授权**给后续未验签的同 ID 重安装包） | 未验签需显式授权；验签后仅同发布者自动继承 |
| **3. 用户界面偏好** *(L-Cand)* | `<Space data>/space/ui-extension-prefs.json` | 保留，不渲染 | 保留（悬空 ID 自动忽略） | 保留 |
| **4. 会话历史与草稿** | SDK Session Store / 内存草稿 | **完全不受影响** | **完全不受影响** | **完全不受影响** |

---

## 8. 产品体验组合（Experience Composition，L-Arch / L-Cand）

回应最核心的产品诉求——**同一套 KodaX Space 代码库，服务完全不同的客户群体，不维护产品分支、不无限增加 Surface**：

| 概念 | 职责 | 示例 |
| --- | --- | --- |
| **KodaX Extension（运行时扩展）** | 独立提供可跨客户端复用的能力，部分能力仅供运行时内部使用 | 提供业务 Skill 或受管命令的模块 |
| **Space Extension（界面扩展）** | 提供独立的界面入口、表单、视图或能力引用 | `kodax.office-essentials`、`com.acme.oa-workbench` |
| **Session Policy Preset（会话策略预设）** | 提供引擎侧角色提示词、默认 Skill、默认权限与工具租约绑定（[ADR-012](../ADR/ADR-012-partner-is-a-session-policy-preset.md)） | Partner 办公预设、财务分析专家预设 |
| **Experience Profile（体验组合，L-Cand）** | 面向交付的组合声明：把一组推荐扩展包 + 默认会话策略预设 + 推荐快捷入口布局打包为一套可安装/可预置的客户体验方案 | “默认极简体验”、“企业办公体验”、“金融行业体验” |

- **标识和所有权独立**。仅 Space 命令使用 `<extensionId>:<commandId>`。运行时目标、会话预设和体验方案各有标识。上层方案可引用多个独立组件，分别管理版本、确认、启停和卸载，详见[组合交付设计](space-capability-binding.md)。
- **与现有 Partner 能力整合**：`kodax.partner-library`（F146）继续正常运作；`PartnerCapabilityBar` 与通用快捷操作栏和平共存；Coder 与 Partner 共享本体系，不再按 Surface 复制两套扩展基础设施。

---

## 9. 扩展开发者体验与 LLM-First 渐进路径（Developer Experience，L-Arch / L-Cand）

将扩展作者分为三类，提供逐级平滑演进的工具链，避免所有人被迫写前端工程：

| 作者画像 | 典型需求 | 目标开发链路 |
| --- | --- | --- |
| **普通用户（非技术）** | “帮我在输入框上加 4 个销售跟进按钮” | **Level 1 (LLM-First)**：自然语言描述 → KodaX 读取公开 JSON Schema 生成纯声明式 Manifest → 宿主本地校验 + 界面预览 → 一键打包安装并启用（预览与一键安装为后续体验切片） |
| **企业 IT / 解决方案工程师** | 为部门配置常用表单、对接公司 Skill / MCP | **Level 2**：编写 Manifest + 声明式 Form Schema + 命令级能力引用 → 本地校验与打包 CLI → 企业分发 |
| **专业前端/应用开发者** | 打造独立企业工作台与复杂看板 | **Level 3**：Manifest + 预编译 `ui/index.html` + Sandbox Bridge SDK → 本地打包与兼容性检查 |

**基础研发配套（随里程碑逐步落地）**：
- 从 F155 起提供可导出的 Manifest 校验器与独立打包脚本 `scripts/build-declarative-extension.mjs`（含逐字段人类可读报错与容量超限提示）；
- 提供两套官方参考示例包（`extensions/office-essentials`、`extensions/developer-essentials`）作为文档与测试基准；
- 后续（L-Cand）发布公开 JSON Schema 文件供 KodaX 自身（LLM）与外部编辑器自动补全与校验，并在 Space 内提供声明式扩展实时预览安装流。

---

## 10. 端到端场景反演验证

用三个跨级别真实场景反向检验上述架构能否自然承接、不出现协议断层：

### 场景 A：纯声明式办公快捷操作包（Level 1 — `F155` 验证）

- **包形态**：`kodax.office-essentials-0.1.0.space-extension`，仅含 `manifest.json`（`hostApiVersion: 5`、`requiredHostCapabilities: ["spaceUiQuickActionsV1"]`）。
- **流转**：
  1. 用户安装 → `archive.ts` 校验为合法无 `ui` 包 → 写入 `registry-v2.json`（默认禁用）；
  2. 用户启用 → `space.extensions.uiCatalog` 返回规范化命令列表；
  3. 输入框上方渲染单行最多 4 个原生按钮 + `更多 ▾`（其余按钮与“办公助手”分组），`Ctrl/Cmd+Shift+P` 命令面板同步出现来源标注为 `Office Essentials` 的条目；
  4. 用户点击“生成周报” → 宿主校验扩展仍启用 → 安全插入可编辑草稿（不破坏已有草稿与选区、不自动发送）；
  5. 用户禁用 → 所有按钮与命令面板项即时消失，草稿与历史完好；若回退客户端到 `v0.1.47`，既有 `kodax.partner-library` 仍从 `registry.json` 正常加载。

### 场景 B：带原生表单与 Skill/MCP 依赖的企业业务扩展（Level 2 — 候选演进验证）

- **F156 的起点**。财务助手声明一个报销 Skill 目标和一个本地清单模板。见[候选清单](space-capability-binding.md)。从快捷栏、菜单或命令面板准备同一命令时，Space 显示实际来源与可编辑参数。Skill 不可验证时仅该命令不可用。
- **后续表单**。用户在原生表单选月份，提交后仍复用同一命令和发送确认。表单另行协商，不属于 F156 的 v6 草案。
- **执行与依赖**。Runtime 在准入时校验目标，Skill 内部使用 MCP 仍受当时权限和连接状态约束。成功启动 Skill 不能证明业务查询成功。

### 场景 C：带侧栏入口与隔离工作台的企业运营台（Level 3 — 候选演进验证）

- **假设包**：`com.acme.ops-workbench`（`hostApiVersion: 7`，声明 `requiredHostCapabilities: ["spaceUiViewsV1", "spaceExtensionPrivateDataV1"]`）。
- **流转**：
  - `manifest.json` 声明 `ui`（或 `views[]` 指定容器类型 `main | drawer`）、一个侧栏入口贡献引用 `open-workbench` 命令（`action: { type: "view.open", viewId: "main" }`）；
  - 点击侧栏入口 → Space 宿主挂载通用 `ExtensionViewHost`，在 `app://space/__space-extension-frame` 沙箱 iframe 内渲染工作台；
  - 工作台页面通过受控 Bridge 仅可读写 `extension-data/com.acme.ops-workbench/` 下的私有配置、查询脱敏后的安全上下文摘要，或请求宿主发起受审的预声明命令（如“针对此审批单生成处理草稿”）；
  - **绝不获得节点 API、任意文件读写、凭据明文或绕过权限卡的能力**；同 ID 升级时经过身份/能力差异确认，保护私有数据不被悄悄接管。

---

## 11. 里程碑演进映射（从总设计到克制落地）

下表描述能力依赖。Space `v0.2.0` 与 KodaX `0.8.0` 同期交付 F157，随版包含 F155 所需基础。F156 精确发送另行验收。其余 M2 和 M3 均未分配版本。

| 里程碑 | 对应 Feature | 解锁能力（严格为总设计子集） | 明确延后 |
| --- | --- | --- | --- |
| **M1（开发完成）** | [F155（已实现，计划随 `v0.2.0` 发布）](../features/v0.2.7.md#feature_155-space-declarative-quick-action-extensions) | `hostApiVersion: 5` **限定为纯声明式快捷操作包**（仅 `manifest.json`，不含 `ui`/`experts`/`connectors`）；`registry-v2.json` 双轨存储、逐条容错与跨表冲突隔离；无副作用预检 + TOCTOU 替换确认 + 生命周期不中断无关 Partner 连接器；统一容量模型；`commands`（`composer.insertText`，禁 `/`、`!` 开头及已有 Slash 草稿保护）+ `composerQuickActions` / `composerMenus` / `commandPalette`；M1 默认单行 4 按钮 + `更多 ▾` + `status === 'active'` 统一门控；`Office Essentials` & `Developer Essentials` 样板包 | 不重启 `F102`；M1 不支持 v5 混合包（`ui`+`experts`+`commands`）；不做 Skill 绑定、表单、右键/工具栏/侧栏、通用沙箱视图、用户自定义布局、私有数据 API |
| **M1.5（T1–T7 完成，T8 进行中）** | [F156 (`v0.2.0`)](../features/v0.2.0.md#feature_156-space-extension-capability-binding) | 复用 M1 入口，精确 Skill 草稿、命令级可用性和发送复核 | 公开 Runtime 不能保证目标一致时延后，不用名称或文本模拟 |
| **首页与菜单（Planned）** | [F157 (`v0.2.0`)](../features/v0.2.0.md#feature_157-space-home-and-menu-contributions) | 新会话首页方案、主视觉、命令卡片、应用菜单、预览与布局偏好。保留 F156 的执行限制 | 数据卡、通用表单和任意脚本均不在 v7 范围 |
| **M2 其余能力（候选）** | 待立项 | 结构化 `visibleWhen` 条件、选区与资源绑定、工具栏、侧栏、右键菜单、快捷键、Level 2 原生表单 | 满足 3+ 真实内部消费者门禁后再评估 F102 |
| **M3（企业工作台阶段）** | 待立项 | 通用沙箱视图容器（主区 / 右侧抽屉）与分级 Bridge；插件私有数据 API；Experience Profile 企业组合预置；发布者数字签名与托管策略 | — |
