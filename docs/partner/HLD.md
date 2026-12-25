# KodaX Space Partner 高层设计（HLD）

> 本文负责 Partner 产品线内部架构。Space 进程模型、Runtime 所有权、全局 IPC 和安全基线以 [Space HLD](../HLD.md) 为准；Partner 的共享决策以 [ADR-012](../ADR/ADR-012-partner-is-a-session-policy-preset.md) 为准（部分替代 ADR-007）。共享契约变化先记录在 [INTEGRATION.md](INTEGRATION.md)，经双方接受后再更新全局文档。

## 1. 目标与非目标

本设计使 Partner 能在 Space 中组合知识工作 Profile、专家、连接器、资料和成果，同时保持清晰的进程、安全和数据所有权。

非目标：

- 不创建第二套 KodaX Runtime 或会话内核。
- 不让 Extension/Renderer 执行可信工具或持有凭据。
- 不复制 Session、Connector、Expert、Artifact 或 IPC 的第二套状态机。
- 不为 Partner 复制 Coder 已有的执行路径；通用能力两个界面共用。
- 不把源码和运行数据移动到 `docs/partner/`。

## 2. 不可破坏的架构约束

1. Partner 与 Coder 使用同一 KodaX Host 和执行路径。Partner 是会话策略预设：agent profile 或专家、提示词、默认 Skill、Host Tool 租约和更保守的默认权限，F152 第 5 批起经 v2 `session.policy.update` 下发。工具不按界面删减。
2. Renderer 与 Extension frame 不运行 OAuth、CLI、Keychain 或真实远端工具。
3. `extensions/partner-library` 是声明式、独立构建的 UI/目录包，不是可信主进程插件。
4. 账号身份、凭据、会话授权、资源范围、策略、写入审核和真实调用只由可信宿主处理。
5. IPC schema、Host API 和 capability handshake 是跨层契约；UI 可见状态不是授权证据。
6. 共享文件的修改必须同时验证 Partner 和 Coder。

## 3. 系统拓扑

```text
Partner Extension
manifest + isolated UI
          │ limited frame messages
          ▼
Partner Renderer UI ── typed preload IPC ──► Electron Main
                                               ├─ Space Extension Host
                                               ├─ Partner Connector Host
                                               │    ├─ OAuth / Keychain
                                               │    ├─ official CLI / remote MCP
                                               │    └─ scope / policy / reviewed write
                                               ├─ Partner session-policy preset
                                               │    └─ shared KodaX Host (same as Coder)
                                               └─ source/artifact/delivery stores (shared by F153)

Coder Renderer ─────────────────────────────► shared KodaX Host
```

## 4. 组件与职责

| 组件                 | 主要源码位置                                                                                             | 所有权                                 |
| -------------------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| Partner 插件包       | `extensions/partner-library/**`                                                                          | Partner 主维护，非可信扩展             |
| Partner 工作区       | `apps/desktop/renderer/src/features/partner/**`                                                          | Partner 主维护                         |
| 专家/连接器 UI       | `apps/desktop/renderer/src/features/extensions/Partner*`、`partner*`                                     | Partner 主维护，共享 Extension Host    |
| 连接器可信宿主       | `apps/desktop/electron/partner-connectors/**`                                                            | Partner 主维护，安全变化需共同评审     |
| Partner Runtime 适配 | `apps/desktop/electron/kodax/partner-*`                                                                  | Partner 主维护，共享会话接缝需共同评审 |
| 通用扩展宿主         | `apps/desktop/electron/space-extensions/**`                                                              | Space 共享                             |
| IPC 契约             | `packages/space-ipc-schema/**`                                                                           | Space 共享                             |
| Shell/Main/Window    | `apps/desktop/renderer/src/shell/**`、`apps/desktop/electron/main.ts`、`apps/desktop/electron/window/**` | Space 共享                             |

### 4.1 PPT、文档、表格、白板编辑器的共同规则

外观和习惯一致，布局和工具按各自的用法设计（2026-12-24 用户决定，参照 Open Artifacts）。新增一种编辑器（图片等）时照此执行。

**必须一样**

| 事情                                     | 规则                                                                                                                                                | 实现                                                                                             |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| 整份作品的工具                           | 换样子、设置、更多（查找、快捷键、缩放等）放在标签那一行，在版本、展开、导出的左边，只用图标                                                        | `docHeader.ts` 提供位置，`SlideDeckTools` / `DocViewTools` / `SheetViewTools` / `BoardViewTools` |
| 工具条                                   | 白色圆角，高 38，只有一行；放不下就收进“更多”，不折行，也不压到设置栏                                                                               | `partner.css` 的 `.slides-bar`                                                                   |
| 底部工具条                               | 顺序是撤销、重做，然后是这类作品自己的工具（要放进去的东西按图片、图表、表格排），批注，最后是“让 AI 改”                                            | `SlideToolbar` / `DocToolbar` / `SheetTools` / `BoardToolbar`                                    |
| 让 AI 改                                 | 同一个按钮，点开变成一行输入；选中东西时的工具条里，最左边是 AI，其次是批注                                                                         | `AskBox.tsx`                                                                                     |
| 开始之前                                 | PPT 和文档叫提纲，表格叫方案，白板没有这一步（画错了一眼能看出来，挪一下就好）；底部中间同一条“一共…，可以直接改”和开始按钮；这时标签那一行不放工具 | `StartBar.tsx`                                                                                   |
| 快捷键                                   | 撤销 ⌘Z、重做 ⇧⌘Z、查找 ⌘F、批注 ⌥⌘M、快捷键列表 ⌘/；提示里写出快捷键                                                                               | `SlideKeys.tsx`                                                                                  |
| 图标                                     | 一个图标只有一个意思；调色盘只表示“换样子”                                                                                                          | —                                                                                                |
| 批注、查找、提示条、弹出菜单、展开的过渡 | 同一套组件                                                                                                                                          | `CommentTalk` / `SlideFindCard` / `SlideNotice` / `SlidePopover` / `docMotion.ts`                |

**各按用法**

|      | 布局                                                                                 | 工具                                                                                                     |
| ---- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| PPT  | 左边页面列表，中间灰底画布，占满窗口时右边常驻设置栏；放映、翻页、缩放浮在画布右上角 | 底部是要放的东西，窗口够宽时带名字；选中后上方出现工具条                                                 |
| 文档 | 整片白页，目录是左侧几道短横线；设置需要时才打开                                     | 底部只有图标，打字时隐去；选中文字才出现格式工具                                                         |
| 表格 | 满屏格子，上面是编辑栏，下面是表标签；没有设置栏                                     | 底部是格式工具；旁边有对话、放不下时，小数位数、下拉、勾选和条件格式收进“更多”                           |
| 白板 | 一整块可以无限拖动的平面，没有页、没有设置栏；缩放浮在右上角，与 PPT 同一位置        | 底部是要放的东西，画笔打开时上面多一行笔、荧光笔、橡皮；选中后上方出现工具条，四周的圆点用来接着加和连线 |

### 4.2 编辑器和模版：用到才载入

软件启动时不带编辑器，也不带模版内容，所以多一种编辑器、多一批模版都不会拖慢启动；只用 Coder 的人不会载入它们（2026-12-24 用户决定）。

- **编辑器和带模版的页面**：统一从 `partnerParts.tsx` 引入，第一次显示时才读那个文件（`onDemand.tsx`）。要做的作品一开始，它的编辑器就在后台载入，第一部分画好时直接能显示。别的地方直接 `import` 其中一个，就会把它带回启动文件；`partner-layout.spec.ts` 会检查。
- **选中的模版**：自带它的文字（`SharedSlideTemplate` 等的 `text`），输入框和“正在准备”的画面不必为了一份模版载入全部。
- **模版的样子**：靠近屏幕时才画，离开后收起（`WhenNear.tsx`），位置一直留着，滚动时页面不会跳。
- **用户自己的模版**：先只读名单，内容看到或选中时才读。

每类 200 份内置模版（共 800 份）时，在开发用的 Mac 上测得：

| 事情               | 之前    | 现在    |
| ------------------ | ------- | ------- |
| 启动后第一次出画面 | 0.76 秒 | 0.12 秒 |
| 打开模版页         | 1.14 秒 | 0.10 秒 |
| 模版页里的元素     | 11.6 万 | 0.7 万  |

## 5. 专家会话流程

1. Extension 声明专家定义、revision、示例任务和可选 Skill ID。
2. Renderer 展示选择，但不得覆盖草稿或自动发送。
3. Electron host 校验 Extension/专家仍可用，将专家快照绑定到 Partner 会话。
4. 每轮开始时主进程（`partnerExecutionContext`）组合基础 Partner Profile、专家快照、动态资料和 Host Tool 租约；F152 第 5 批起作为一次 `session.policy.update` 下发。
5. 当前轮使用不可变快照；修改、切换或卸载从下一轮生效。
6. 恢复、fork 和删除通过统一 Session lifecycle 保持或清理对应绑定。

## 6. 连接器与远端操作流程

```text
插件声明能力
  → 用户连接账号
  → 当前会话选择连接
  → 授权明确资源范围
  → run-scoped 工具物化
  → 宿主派发前重新校验
  → provider adapter 执行
  → receipt / read-back / provenance
  → Partner 任务详情或受审修改
```

- 读取只返回当前授权资源的带来源快照。
- 符合既定契约的低风险新建可直接执行；既有内容修改继续先审后提交。
- 删除、覆盖、权限、群发和后台同步默认不开放。
- `failed`、`unknown`、`partial` 不得显示为成功，也不得自动重试可能已经派发的操作。
- 远端 canonical URL 只能由 provider adapter 校验后交给 Partner 右侧隔离网页会话。

## 7. Extension 安装与隔离

- 安装包保持 `manifest.json + ui/index.html` 归档形态。
- Extension 声明 `requiredHostCapabilities`；宿主按能力而不是显示文案或版本猜测决定是否加载。
- iframe/webview 使用受限协议与 CSP，不获得 Node、任意 IPC 或宿主文件系统。
- 禁用、卸载或不兼容必须停止新能力，同时保留可安全读取的历史会话和审计记录。

## 8. 数据与状态所有权

运行数据位于 Space data directory，不在 Git 仓库，也不属于文档迁移：

```text
extensions/registry.json
extensions/packages/**
extension-data/<extensionId>/experts.json
partner-connectors/records.json
partner-sources.json
partner-kb.json
partner-file-proposals.json
partner-deliveries.json
partner-checkpoints*
```

凭据继续由官方 CLI profile、系统 Keychain 或受控 OAuth owner 保存。不得写入仓库、Extension 包、模型上下文、Artifact 或普通日志。

## 9. 安全边界

- Extension/Renderer 提供意图和展示，Electron main 作最终准入。
- 每次真实操作都重新校验 surface、session、connection ID/revision、scope、capability 和策略。
- 模型参数不能携带或选择 token、connection identity、任意 CLI argv 或未授权 URL。
- 外部资源身份、回执与内容核验分开记录；无法确认的结果失败关闭。
- Browser 登录 Cookie 与连接器 OAuth 身份独立，二者不能相互冒充。

## 10. 版本、身份与兼容性

以下身份必须稳定：

- Extension ID：`kodax.partner-library`
- connector ID
- expert ID 与 revision
- `hostApiVersion`
- `requiredHostCapabilities`
- 归档入口 `manifest.json` 与 `ui/index.html`

Space 应用版本、Partner library SemVer 和 Host API/capability 分别管理。源码目录整理不能顺便改变产品身份、持久化 key 或授权含义。

当前 `v0.1.0` 候选采用以下兼容边界：

- Partner 产品目标为 `v0.1.0`，首个 Partner Library 归档与之对齐为 `0.1.0`。
- Space 宿主保持上游兼容基线 `v0.1.46-alpha.5`，KodaX 依赖保持 `0.7.96-beta.1`；整理 Partner 版本不得修改 Space 根版本。
- Host API 与 capability 继续独立协商；当前能力依赖以 manifest 和 typed contract 为准，而不是从 `0.1.0` 版本字符串推断。
- Partner 发布标签使用 `partner-vX.Y.Z` 命名空间，避免与 Space 的 `vX.Y.Z` 标签混淆。

## 11. 失败、恢复与回滚

- Extension action 和单个 connector 可以独立禁用。
- 进程中断后，只有能证明未派发的任务才能安全重试；派发状态不明时收敛为 `unknown`。
- 旧持久化记录保持单向迁移和向前可读；不承诺新格式写入后可由旧二进制安全降级。
- Partner Extension 缺失或禁用时，Space/Coder 和核心 Partner 对话仍可启动。

## 12. 架构决策

跨 Space/Coder 的决策继续写入全局 ADR。Partner 内部决策放在 [`ADR/`](ADR/)；何时建立新 ADR 见 [Partner ADR 索引](ADR/README.md)。当前版本的具体接口分别见 [PF001](features/v0.1.0.md#feature-pf001)、[PF002](features/v0.1.0.md#feature-pf002)和[PF003](features/v0.1.0.md#feature-pf003)；原 P1–P9 的详细过程保留在[历史开发计划](features/v0.1.61-partner-plugin-library.md)中。
