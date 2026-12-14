<p align="center">
  <img src="resources/icon.png" alt="KodaX Space" width="128">
</p>

<h1 align="center">KodaX Space</h1>

<p align="center">
  <b>Provider 中立、本地优先的 KodaX Coding Agent 桌面工作台。</b><br>
  基于 Electron + React，将项目会话、任务观测、代码评审、Workflow、MCP、Artifact、记忆笔记与 KodaX SDK runtime 组织进统一桌面界面。
</p>

<p align="center">
  <a href="https://github.com/KodaX-AI-dev/KodaX-Space/releases/latest"><img alt="release" src="https://img.shields.io/github/v/release/KodaX-AI-dev/KodaX-Space?style=flat-square"></a>
  <a href="LICENSE"><img alt="license" src="https://img.shields.io/badge/license-KAI--FCL-orange?style=flat-square"></a>
  <a href="https://github.com/KodaX-AI-dev/KodaX-Space/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/KodaX-AI-dev/KodaX-Space/ci.yml?style=flat-square&label=ci"></a>
  <img alt="KodaX SDK" src="https://img.shields.io/badge/KodaX_SDK-0.7.97-2ea44f?style=flat-square">
  <img alt="platforms" src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-34495e?style=flat-square">
</p>

<p align="center">
  <a href="#快速开始">快速开始</a> ·
  <a href="#为什么使用-kodax-space">为什么使用</a> ·
  <a href="#当前源码基线">当前源码基线</a> ·
  <a href="#开发">开发</a> ·
  <a href="#文档">文档</a> ·
  <a href="README.md">English README</a>
</p>

---

## 快速开始

### 下载安装包

正式版为 [`v0.1.47`](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.47)，即 0.1.47 线的首个正式发布，精确依赖正式版 KodaX `0.7.97`；发布门见[发布记录](docs/releases/v0.1.47-release-readiness.md)，发布结果与资产校验见[发布验证](docs/releases/v0.1.47-release-verification.md)。上一个正式版为 [`v0.1.46`](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.46)。

| 平台    | 安装包                                                                            |
| ------- | --------------------------------------------------------------------------------- |
| Windows | NSIS `Setup.exe`、`Portable.exe`，以及 zip 备用包                                 |
| macOS   | Intel / Apple Silicon `.dmg`                                                      |
| Linux   | `AppImage` 和 `.deb`，x64（`x86_64` / `amd64`）与 arm64（`arm64`），glibc 2.28 起 |

0.1.47-rc.7 起文件名写明系统：`KodaX-Space-<版本>-windows-x64-Setup.exe`、`-macos-arm64.dmg`、`-linux-x86_64.AppImage` 等。

当前公开构建未做系统级公开签名。首次启动时，Windows SmartScreen 或 macOS Gatekeeper 可能需要手动确认。请只从可信的 KodaX-AI 分发渠道获取安装包。

### 从源码启动

```bash
git clone https://github.com/KodaX-AI-dev/KodaX-Space.git
cd KodaX-Space
npm install --include=dev
npm run dev
```

`npm run dev` 会同时启动 Vite renderer、Electron main 进程，以及桌面客户端所用的 KodaX runtime 集成。

---

## 为什么使用 KodaX Space

<table>
  <tr>
    <td width="33%" valign="top">
      <h3>本地优先的桌面壳</h3>
      Project、Session、偏好、MCP 配置、Skills、Artifact 与 KodaX 生态状态围绕用户本机组织，不强制进入云端工作流。
    </td>
    <td width="33%" valign="top">
      <h3>Provider 中立</h3>
      Space 消费 KodaX provider aliases 和自定义 OpenAI/Anthropic-compatible provider，不把桌面体验绑定到单一模型厂商。
    </td>
    <td width="33%" valign="top">
      <h3>任务导向 UI</h3>
      Environment Hub、Task Dock、Review Workspace、Artifact Workspace、Terminal 与 Floating Surface Policy 将状态、证据、评审和决策分层。
    </td>
  </tr>
  <tr>
    <td valign="top">
      <h3>KodaX SDK 一等桌面面</h3>
      Space 在 Electron main 进程中 in-process import KodaX SDK，和 KodaX CLI/REPL 共享 session、workflow、skill、MCP 与 runtime event 语义。
    </td>
    <td valign="top">
      <h3>受治理的自动化</h3>
      Permission mode、对话流内联提问卡、SDK auth.json、可信 IPC schema 与本地 license gate，让 agent 工作可见、可审、可控。
    </td>
    <td valign="top">
      <h3>丰富的项目上下文</h3>
      内置多 tab 终端、PDF/docx/xlsx 预览、图片输入、Workflow 面板、Memory 笔记、Scoped Markdown Agents，帮助长会话保持可检查。
    </td>
  </tr>
</table>

## 当前源码基线

**当前源码为 Space 0.1.47（0.1.47 线的首个正式发布），精确依赖已发布的正式版 SDK `0.7.97`（0.7.97：自定义 Provider 可通过 `baseProvider` 继承内置服务商——为官方端点配置第二个 API Key 时，协议与规范化后的 Base URL 是官方地址，即继承该内置服务商的模型列表、上下文与输出上限、推理设置、缓存能力、费率与线协议细节；Session view 的重试、恢复、限流与自动压缩提示稳定排在所属这次尝试的思考与回答之前；Windows shell 加固（`-EncodedCommand` 与 fail-closed 的 `cmd.exe`）；确定性的循环断路器拦截第 5 次相同工具调用，`RUNAWAY_STREAM` 中止重复失控的流；纯文本模型下 `read` 拒绝读取本地图片；KodaX 状态目录名只匹配数据目录顶层；沙箱中的命令不能读取 `auth.json`、`mcp-tokens/` 与 `mcp-clients/`；rc.11：Windows 上宿主直接在安装目录里运行自带的、经哈希校验的 `kodax-windows-sandbox.exe`，启动时不再把 host-only 副本复制到 `%LOCALAPPDATA%\KodaXNativeArtifactsV3`，只有沙箱账户运行的副本仍留在该目录；原生辅助程序失败时以四个不可重试的错误码之一说明原因（`native_artifact_missing`、`native_artifact_removed_after_provision`、`native_artifact_provision_access_denied`、`native_artifact_cache_path_unsupported`），取代笼统的“不可用”信息；`kodax-windows-sandbox.exe` 带版本信息与 `asInvoker` 清单，通过 junction 迁移到其他磁盘的配置目录可用；rc.10：“完全访问”只在删除重要文件夹前询问——递归删除文件系统或盘符根、盘符或用户主目录下的一级文件夹、用户主目录、项目或其上级文件夹，或用 `rm *` 这类通配清空其中之一——并直接写入 `extensions/` 与 `integrations/`；`mkfs`、面向设备的 `dd`、fork 炸弹与项目外更深层的删除不再询问；Host 把 `~/.kodax/config.json` 里的 Auto 审查模型作为每个会话的默认值；MiniMax Coding 新增 MiniMax-M4，移除 M3 与 M2.7；很短的 Provider API Key 不再把一条流式回复拆成很多条；rc.7：写入 KodaX 自身状态时在“接受编辑”与 Auto 下每次只放行一个调用；A2A 服务启动失败时显示在集成健康度里，不再阻塞 Host 启动；按用户安装的 Windows 版本保留可用的沙箱，因为就绪检查改在 shell 自己的目录里运行；rc.6：AMA 工作预算按模型轮次计，不再按工具调用数；超过 8 MiB 的 daemon 响应只让该请求失败，不再断开连接；rc.5：边长超过 8000 像素的图片在请求中缩放，被 Provider 反复拒绝的会话可以在新会话中继续，不调用模型）。0.1.47 随发：自定义 Provider 表单新增可选的“继承内置服务商”，每个官方端点有预设并自动填入协议、Base URL 与默认模型；`provider.list` 解析继承的模型列表，编辑表单时不会把它固化；内置 `mimo-coding` 改用 OpenAI 兼容协议。KodaX 0.7.97 自带三个未关闭项：被循环断路器结束的 Run 显示为正常完成，没有说明拦截原因的提示；SDK 内置清单之外的工具（包括 Space 添加的工具）不会重置计数；自动压缩的摘要指令只经由 Provider 的 ephemeral suffix 发送（SDK Issues 480–482）。rc.11 随发：原生辅助程序或沙箱缓存失败不再自动重试，路径脱敏后仍保留真实的辅助程序错误（含带空格的安装目录），启动横幅与 Windows 沙箱 setup 按错误码给出对应提示；全新配置在工作区窗口打开前就决定是否采用旧版本存储的凭据，慢机器上首次启动不再去读系统钥匙串。rc.10 随发：“完全访问”的模式说明（Coder 与 Partner）写明收窄后的询问范围，应用内手册说明在哪里设置审查模型、MiniMax 还保留哪些模型。rc.9 随发：信任轮换后的生产 license 公钥 `kai-prod-2026-q4`（`kai-prod-2026-q3` 保留），两把 key 签发的 license 都能离线验证；设置 → 技能在用户目录和项目目录下各有“打开文件夹”“从文件夹安装…”“从 ZIP 安装…”，“打开文件夹”在目录不存在时先创建再用文件管理器打开，把技能文件夹复制进去即可，两个安装选择框从“下载”目录开始。rc.8 随发：当前所选模型不支持图片输入时，附加上图片后输入框会立即给出提示（不禁用发送）；向纯文本模型发送图片会按“当前模型不支持图片输入”干净拒绝，草稿与图片恢复到输入框且不留下未发送气泡；已加载历史页的会话中因其他原因恢复到输入框的发送不会重新沉到对话底部；未送达的中断消息和已撤回的带图排队消息按发送时间留在原位，本地命令提示（如 `/status`）留在之后排队消息的上方。rc.7 随发：在文件管理器里复制的文件可以粘贴到 composer 作为文件引用，与拖入完全相同（项目内文件成为 `@path`，项目外文件成为文件链接，图片成为内联图片，最多 32 个）；发布文件名写明系统与 CPU（`KodaX-Space-<版本>-windows-x64-Setup.exe`、`-macos-arm64.dmg`、`-linux-arm64.AppImage`）；Linux AppImage 启动慢时不再停在启动画面（Issue 264）。rc.5 随发：“成果”视图列出本会话运行期间变化的文件（F151），对话左侧时间线用每行自己的图标代替彩色圆点，自定义 Provider 可选填“图片像素上限”，文件查看器工具栏可打开项目文件并在文件管理器中显示，Linux 新增 arm64 的 `AppImage` 与 `.deb`（F150）。Space 0.1.47-rc.6 随发 F152：已归档的项目和任务离开侧栏，集中到设置的“已归档”页（可搜索、按类型和项目筛选，可打开、取消归档、删除），入口是侧栏底部常驻的“已归档”按钮和归档提示里的“查看”；运行中的 Run 标记改为左侧时间线的最后一个节点；侧栏很窄时底部的“已归档”和“设置”只显示图标，标题栏的“KodaX Space”标题加大，折叠项目的提醒标记不再计入置顶任务。rc.4（Windows 沙箱 setup 在独立进程中运行，整个 setup 只弹一次 UAC、允许稍后批准，并显示进度与失败原因；server 声明为只读的 MCP 工具在 Plan 和“接受编辑”模式下直接执行，MCP 调用可以取消，Windows 沙箱辅助程序不再通过 PowerShell 写入，ffmpeg 安装在固定位置时可审阅视频）。rc.2 起（RepoIntel 默认只提供基于 git 的 `repo_overview` / `changed_scope` / `changed_diff`，语义索引需把 `repoIntelligenceMode` 设为 `full` 或 `light` 才启用；切换模型后不再把思考写进回复；新增 `glm-5.4`）。rc.1 起（任务结束后不再留下“正在运行”的工具卡，扩展内部发起的调用也一样，重新打开旧会话会移除此类残留；模型目录新增 Claude Fable 5.2、GPT-6.x、Qwen3.8、GLM-5.3-highspeed 与 MiMo v2.6）。beta.13 起（会话恢复期间发送被拒时提示“正在恢复”，不再显示 Host 报错；Skill 运行保存用户原话；会话数量上千时读取仍然很快）。beta.12 起每次停止都有最终结果，子 Agent 状态未保存的会话在后台自动恢复，失败 Run 显示 Provider 原始错误文本。beta.11 起失败 Run 的错误保留在对话中、Run 工作时可继续加载更早的历史页、打包版内置 Skill 从 `app.asar.unpacked` 运行；beta.10 起提供排队消息合并显示、数据复制到新位置与中断消息撤回。** 适配见 [beta.9 接入记录](docs/releases/kodax-beta9-space-adaptation.md)、[beta.8 接入记录](docs/releases/kodax-beta8-space-adaptation.md)、[beta.7 接入记录](docs/releases/kodax-beta7-space-adaptation.md)，此前验收见 [beta.4](docs/releases/kodax-beta4-space-adaptation.md)、[beta.3](docs/releases/kodax-beta3-space-adaptation.md)与[beta.2](docs/releases/kodax-beta2-space-adaptation.md)接入记录。已发布的 Space `0.1.47-alpha.4` 使用 beta.1 原始构建，其[发布记录](docs/releases/v0.1.47-alpha.4-release-readiness.md)记录当次验收。Root/Desktop 使用同一 SDK，lockfile 和成品门禁核验 Registry 字节。

- 共享 Coder 输入、当前聊天、历史分页/搜索、统计和退出均使用 SDK 公共契约。当前 view 与历史窗口分开，保留图片、长正文、工具和 Artifact 身份，刷新不重复拼接对话。
- 普通 Coder 新会话在首个有效输入保存后才落盘；旧空记录仅在完整历史确认后隐藏，不删除原文件。侧栏使用真实消息时间，设置与元数据不会把旧会话顶到最前。
- SDK 包与 Host 分别验证能力，包含 `productClient:1`、`sessionDrafts:1`、`sandboxRuntime:11`、`runtimeAutoModeGuardrail:6`、`sharedSessionSettings:2` 和 `effectiveConfig:1`；Host 还要求 `providerCredentialBroker:2`。不以版本号代替能力协商。
- Space 产品问题使用 `space_manual`；`kodax_manual` 保留 SDK/CLI 机制手册。SDK 内置 `relationship_scan.depth` 已使用整数范围，Gemini 兼容请求不需要客户端 schema 补丁。
- 实时 Sidecar Verifier 与 `/verifier-log` 已移除；保留 Stall logging 和历史记录，结果检查使用工具证据与 `visual-review`。可选 `@kodax-ai/artifacts` 尚未发布，不宣称新增 PPT 工具。

Windows、macOS、Linux 沿用现有沙箱、凭据和退出边界；macOS ad-hoc 构建没有 Developer ID 或公证，仍需手动下载 DMG 更新。Partner 经共享 Host 使用 Agent 模式，保留内置库、shell/write/子 Agent 和外部账号验收边界。

见[发布记录](docs/releases/v0.1.47-release-readiness.md)、[版本设计](docs/features/v0.1.47.md)、[用户手册](docs/USER_MANUAL.zh-CN.md)和[能力台账](docs/KODAX_CAPABILITY_LEDGER.md)。

## 当前正式版本

最新稳定版为 [`v0.1.47`](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.47)（2026-12-10），精确依赖正式版 KodaX `0.7.97`，是 0.1.47 线的首个正式发布，rc.1 至 rc.11 候选的全部契约与修复随版发布，逐版变化见 [CHANGELOG](CHANGELOG.md)。源码就绪不代表已发布：只有在同一提交的 `ci` 与 `build` 通过后才推送 tag，release workflow 发布前会再次核对它们。

上一个稳定版为 [`v0.1.46`](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.46)（2026-10-06，KodaX `0.7.96`），作为历史版本保留。

先前 Partner beta.3 的 Release 已撤回，tag 和原验收记录保留为历史；后续稳定版继续包含现有 Partner 集成。完整版本变化见 [CHANGELOG](CHANGELOG.md)。

## 历史发布

**v0.1.35 - Durable Managed Runs and Session History Integrity**

[`v0.1.35`](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.35) 已于 2026-08-05 发布，package 版本为 `0.1.35`，精确对齐 KodaX 0.7.80。Space 通过 `managedRunDurability:1` 保护 canonical Run 边界，以 `runId`/`turnId` 保持实时与历史对应。

**v0.1.34 - Runtime Safety and Desktop Lifecycle Hardening**

[`v0.1.34`](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.34) 已于 2026-07-30 正式发布，package 版本为 `0.1.34`，精确对齐 npm 正式发布的 KodaX 0.7.78。必需的 `main`、四平台预检和 tag release workflow 已全部通过；完整证据与公开产物摘要记录在发布就绪文档中。

| 领域         | 摘要                                                                                                                          |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| Runtime 安全 | 显式能力协商新增 orphan exit、集成韧性、Auto v4、Skill learning-loop 与有界 sandbox observation，不使用仅 SemVer 的在线门禁。 |
| 集成健康     | MCP/A2A/Extension 保留 last-known-good，投影 watcher/revision/reload 诊断，并对 Space MCP manager 做事务切换。                |
| 桌面生命周期 | Windows/macOS/Linux 真正退出会停止 Runtime 或恢复 Space；仅 Space 自动拉起的 daemon 获得 30 秒空闲孤儿回收。                  |
| 正式包执行   | ASRT/sandbox helper 从物理 resources 解析；界面区分 sandbox 成功、普通权限 fallback 和未使用 sandbox。                        |
| 启动与历史   | main-owned overlay 消除重复 loading 闪烁，位置化 replay 保证 interrupt 回复仍位于下一条用户 query 之前。                      |
| 验证         | 本地与 GitHub 证据写入版本化 readiness 文档；Issue 133 与 F138 的未完成边界继续明确保留。                                     |

完整说明见 [CHANGELOG.md](CHANGELOG.md)、[v0.1.34 设计](docs/features/v0.1.34.md)和[v0.1.34 发布记录](docs/releases/v0.1.34-release-readiness.md)。

## 历史正式版本

**v0.1.32 - Shared Coder and Usable Partner Knowledge**

正式发布：2026-07-25，精确对齐 KodaX 0.7.76。该版本把 Coder 迁到共享 profile daemon，交付 F122-F124 Partner 知识/引用 grounding、受审 builtin、精确历史体验和 Windows 可控托盘 owner。详见 [v0.1.32 设计](docs/features/v0.1.32.md)与[发布记录](docs/releases/v0.1.32-release-readiness.md)。

**v0.1.31 - Runtime Contract Alignment and Semantic Control**

正式发布：2026-07-12，tag 为 `v0.1.31`。F116、F055、F069、F120 在精确 KodaX 0.7.68 基线上一并交付。详见 [v0.1.31 设计](docs/features/v0.1.31.md)和[F116 实施记录](docs/features/v0.1.31-implementation-plan.md)。

**v0.1.30 - External Agent Orchestration Gateway Foundation**

正式发布：2026-07-12，tag 为 `v0.1.30`。

本版本对齐 `@kodax-ai/kodax@0.7.67`，并把协议中立的 External Agent Executor Plane 接入 Space 现有实时会话和 Workflow Host。

| 领域               | 摘要                                                                                                                                   |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| 统一调度           | Worker 与显式 Workflow 共用一个 `agentExecutorPlane`、策略过滤目录、不透明 `agent_id` 路由和持久任务账本。                             |
| Main 进程治理      | 注册写入、策略、凭据代理、Artifact 边界和持久化均留在 main；renderer 只接收脱敏摘要。                                                  |
| Reference 产品界面 | Runtime 设置页管理和预检注册；Workflow 启动器选择实时默认子 Agent；Task Dock 展示生命周期、审计事件、输入、取消与对账操作。            |
| 双语验收           | 完整 Reference Agent 界面已适配英文和简体中文，并由 Electron E2E 覆盖。                                                                |
| 能力真实性         | Runtime 配置的 A2A 在 KodaX 0.7.77 Coder daemon 能力协商通过后可用；MCP Tasks 与受治理 HTTP 在各自适配器交付并通过合规验证前保持隐藏。 |
| KodaX 0.7.67       | 兼容测试覆盖 Runtime Worker hard-dispose，以及外部 Agent 注册、发现、启动和终态结果闭环。                                              |

完整版本说明见 [CHANGELOG.md](CHANGELOG.md)、[docs/features/v0.1.30.md](docs/features/v0.1.30.md) 与 [F115 External Agent 设计](docs/features/v0.1.30-external-agents.md)。

## 产品界面

| 界面               | 用途                                                                                                                                                                                                            |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Coder workspace    | 主 AI Coding Session 界面，底层由 KodaX SDK runtime 驱动；当前源码把有效上下文与累计会话 Token 分为两个状态入口。                                                                                               |
| Environment Hub    | 紧凑的项目、会话、环境路由器，承载 location、branch、changes、sources、mode context。                                                                                                                           |
| Task Dock          | 右侧常驻任务面，显示 run 状态、plan、agents、workflow、changes、sources、artifacts、context。                                                                                                                   |
| Review workspace   | 用于查看 diff 和文件评审。                                                                                                                                                                                      |
| Artifact workspace | 用于预览、检查、导出生成产物。                                                                                                                                                                                  |
| Terminal workspace | 作用域绑定到当前项目的真实 PTY 多 tab 终端。                                                                                                                                                                    |
| MCP 和 Skills      | KodaX MCP servers 与 skills 的桌面管理和展示入口，并随包提供经审查的 `frontend-slides` 等 builtin。                                                                                                             |
| Memory 笔记        | 确认 agent 推断出的笔记，查看任一笔记，忘掉已不成立的笔记。                                                                                                                                                     |
| Partner surface    | 已启用 workspace-first 知识工作界面，提供 Sources、KB、Outputs、checkpoint 写入、Office/PDF 便利生成与本地 policy/audit。                                                                                       |
| External Agents    | KodaX 0.7.89 Runtime 配置的 Coder Agent 使用独占 Actor owner、durable managed Run 和统一 Actor/Turn 任务；Space Reference Agent 保留主窗口管理和 durable Task Dock 干预路径。MCP Tasks 与受治理 HTTP 继续门控。 |

## 配置模型

本集成分支将 Partner 插件库随 Space 一起打包。首次启动后进入 **Partner → 插件**，即可选择专家及默认方法；使用外部服务时，仍需连接自己的账号并授权资料范围。用户停用、卸载及已有手动安装包的选择会保留。验证和发布状态见[集成与交付记录](docs/partner/releases/space-bundled-integration.md)；Coder 共用能力另行推进。

KodaX Space 会尽量复用 KodaX 生态状态；桌面 UI 特有状态则由 Space 自己管理。

| 状态                                     | 行为                                                                                                                      |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `~/.kodax/config.json`                   | CLI/SDK/Space 共享的 provider/model/effort/permission/custom provider/compaction 等核心配置；不再新写 MCP/A2A/Extension。 |
| `~/.kodax/integrations/mcp.json`         | 版本化的用户 MCP server 声明；Settings 可迁移只读回退的旧 `config.json#mcpServers`，且默认保留旧字段。                    |
| `~/.kodax/integrations/extensions.json`  | 版本化的可信 filesystem Extension 路径；Space 默认只发现，设置 `KODAX_SPACE_ENABLE_SDK_EXTENSIONS=1` 后才加载。           |
| `~/.kodax/integrations/a2a.json`         | 版本化、由 Runtime 持有的 A2A registration 配置。                                                                         |
| `<project>/.kodax/integrations/mcp.json` | Space 项目 MCP 兼容层；同名项目 server 覆盖全局声明。                                                                     |
| `~/.kodax/sessions/`                     | 与 KodaX CLI/REPL 共享 session 历史。                                                                                     |
| `~/.kodax/handoffs/`                     | 桌面 handoff inbox，用于 session continuity。                                                                             |
| `~/.kodax/skills/` 和项目 skills         | 由 KodaX skills runtime 发现。                                                                                            |
| API keys                                 | 模型 Key 使用权限保护的明文 auth.json，或用户明确选择的环境变量。旧凭证迁移和部分连接器/外部 CLI 仍依赖系统保护存储。     |
| `~/.kodax/space/`                        | Space 自有偏好、项目、UI 状态和桌面元数据。                                                                               |
| `<profile-root>/runtime/`                | Shared Runtime daemon 状态与 run/event journal；默认 profile 下实际为 `~/.kodax/runtime/`。                               |

## 架构

KodaX Space 是 npm workspace monorepo，包含 Electron main、沙箱化 React renderer，以及共享 IPC/UI 包。

```text
KodaX-Space/
├── apps/
│   └── desktop/
│       ├── electron/          # Electron main、preload、IPC handlers、KodaX host integration
│       └── renderer/          # React UI、shell、features、stores、visual surfaces
├── packages/
│   ├── space-ipc-schema/      # renderer <-> main IPC 的 zod schema
│   └── space-ui-kit/          # 共享 UI primitives
├── docs/                      # PRD、HLD、ADR、feature notes、manuals、ledgers
├── e2e/ and tests/            # Playwright 与集成覆盖
├── scripts/                   # dev、build、packaging、smoke helpers
└── resources/                 # app icon 与 license policy resources
```

关键技术选择：

| 层              | 选择                                                                                                                                                               |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Shell           | Electron 42                                                                                                                                                        |
| Renderer        | React 19、Vite、TypeScript、Zustand                                                                                                                                |
| UI/runtime 分离 | Renderer 不直接执行 LLM/tool；特权工作留在 Electron main。                                                                                                         |
| KodaX 集成      | Coder 与 Partner 经公共 Product Client 使用共享 Host；Coder 默认 Coding，Partner 使用 Agent 和可信业务绑定。Main 提供产品工具与授权，不创建第二个 Session writer。 |
| IPC             | 来自 `@kodax-space/space-ipc-schema` 的 zod-validated contracts。                                                                                                  |
| Terminal        | xterm.js + node-pty。                                                                                                                                              |
| Preview         | Monaco、pdfjs、mammoth/docx、SheetJS/xlsx。                                                                                                                        |
| Tests           | Node test runner、Playwright、typecheck、packaging smoke checks。                                                                                                  |

## 开发

请使用 Node.js 22.12 或更高版本。仓库在 `.nvmrc` 中固定 Node 22.23.1，CI 读取同一文件。

```bash
# 安装依赖
npm install --include=dev

# 启动 Vite + Electron 开发模式
npm run dev

# 类型检查 Electron main、renderer 和 workspace packages
npm run typecheck

# 运行 workspace 单元测试
npm test

# 构建 renderer + main + workspace packages，不打安装包
npm run build:smoke

# 打包安装包
npm run build:win
npm run build:mac
npm run build:linux

# 校验打包结果
npm run smoke:pack
```

常用定向命令：

```bash
npm test -w @kodax-space/desktop
npm test -w @kodax-space/space-ipc-schema
npm run e2e
npm run e2e:headed
```

## 文档

| 文档                                                                                                             | 用途                                                                       |
| ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| [README.md](README.md)                                                                                           | 英文 README。                                                              |
| [CONTRIBUTING.md](CONTRIBUTING.md)                                                                               | 贡献边界、验证要求和文档同步规则。                                         |
| [docs/README.md](docs/README.md)                                                                                 | 文档中心，以及当前文档/历史文档索引。                                      |
| [docs/USER_MANUAL.zh-CN.md](docs/USER_MANUAL.zh-CN.md)                                                           | 当前版本的图解中文手册；旧截图仅辅助定位。                                 |
| [docs/USAGE.md](docs/USAGE.md)                                                                                   | 源码启动、profile、Runtime Host、测试、打包与排障。                        |
| [docs/BUILTIN_SKILLS.md](docs/BUILTIN_SKILLS.md)                                                                 | builtin skill 的来源、许可、更新、补丁和打包完整性流程。                   |
| [docs/releases/v0.1.34-release-readiness.md](docs/releases/v0.1.34-release-readiness.md)                         | v0.1.34 的发布门禁、产物摘要、已知风险与发布证据。                         |
| [docs/releases/v0.1.37-release-readiness.md](docs/releases/v0.1.37-release-readiness.md)                         | v0.1.37 的 KodaX 0.7.83 合约、门禁与发布证据。                             |
| [docs/features/v0.1.45.md](docs/features/v0.1.45.md)                                                             | v0.1.45 内联提问卡与 KodaX 0.7.95 边界。                                   |
| [docs/releases/v0.1.45-release-readiness.md](docs/releases/v0.1.45-release-readiness.md)                         | v0.1.45 门禁、精确 KodaX 0.7.95 合约与发布证据。                           |
| [docs/test-guides/ISSUE_193_v0.1.45_REGRESSION_GUIDE.md](docs/test-guides/ISSUE_193_v0.1.45_REGRESSION_GUIDE.md) | v0.1.45 对话因果顺序及 Sidecar/Interrupt 刷新恢复覆盖。                    |
| [docs/test-guides/ISSUE_196_v0.1.45_REGRESSION_GUIDE.md](docs/test-guides/ISSUE_196_v0.1.45_REGRESSION_GUIDE.md) | v0.1.45 Session 历史、queue、状态、加载与压缩反馈覆盖。                    |
| [docs/test-guides/ISSUE_197_v0.1.45_REGRESSION_GUIDE.md](docs/test-guides/ISSUE_197_v0.1.45_REGRESSION_GUIDE.md) | v0.1.45 构建代理与退出恢复覆盖。                                           |
| [docs/features/v0.1.44.md](docs/features/v0.1.44.md)                                                             | 历史 v0.1.44 原生提醒、后台退出结算与 KodaX 0.7.93 边界。                  |
| [docs/releases/v0.1.44-release-readiness.md](docs/releases/v0.1.44-release-readiness.md)                         | 历史 v0.1.44 门禁、精确 KodaX 0.7.93 合约与发布证据。                      |
| [docs/test-guides/FEATURE_145_v0.1.44_TEST_GUIDE.md](docs/test-guides/FEATURE_145_v0.1.44_TEST_GUIDE.md)         | 历史 v0.1.44 原生数字角标验收覆盖。                                        |
| [docs/test-guides/ISSUE_189_v0.1.44_REGRESSION_GUIDE.md](docs/test-guides/ISSUE_189_v0.1.44_REGRESSION_GUIDE.md) | 历史 v0.1.44 后台完整退出结算覆盖。                                        |
| [docs/test-guides/ISSUE_190_v0.1.44_REGRESSION_GUIDE.md](docs/test-guides/ISSUE_190_v0.1.44_REGRESSION_GUIDE.md) | 历史 v0.1.44 previous-boot Windows ACL 恢复覆盖。                          |
| [docs/test-guides/ISSUE_191_v0.1.44_REGRESSION_GUIDE.md](docs/test-guides/ISSUE_191_v0.1.44_REGRESSION_GUIDE.md) | 历史 v0.1.44 外部任务空态与重试态覆盖。                                    |
| [docs/test-guides/ISSUE_192_v0.1.44_REGRESSION_GUIDE.md](docs/test-guides/ISSUE_192_v0.1.44_REGRESSION_GUIDE.md) | 历史 v0.1.44 安静安全退出通知覆盖。                                        |
| [docs/features/v0.1.43.md](docs/features/v0.1.43.md)                                                             | v0.1.43 Runtime 退出、KodaX 0.7.92、sandbox v4 与发布边界。                |
| [docs/releases/v0.1.43-release-readiness.md](docs/releases/v0.1.43-release-readiness.md)                         | v0.1.43 门禁、精确 KodaX 0.7.92 合约与发布证据。                           |
| [docs/test-guides/ISSUE_188_v0.1.43_REGRESSION_GUIDE.md](docs/test-guides/ISSUE_188_v0.1.43_REGRESSION_GUIDE.md) | v0.1.43 完整退出结算与恢复覆盖。                                           |
| [docs/test-guides/ISSUE_256_v0.1.43_REGRESSION_GUIDE.md](docs/test-guides/ISSUE_256_v0.1.43_REGRESSION_GUIDE.md) | v0.1.43 sandbox v4 / crash-outcome v2 覆盖。                               |
| [docs/features/v0.1.42.md](docs/features/v0.1.42.md)                                                             | 历史 v0.1.42 causal transcript, latest KodaX 0.7.89, and release boundary. |
| [docs/releases/v0.1.42-release-readiness.md](docs/releases/v0.1.42-release-readiness.md)                         | 历史 v0.1.42 gates, exact KodaX 0.7.89 contract, and release evidence.     |
| [docs/test-guides/ISSUE_182_v0.1.42_REGRESSION_GUIDE.md](docs/test-guides/ISSUE_182_v0.1.42_REGRESSION_GUIDE.md) | v0.1.42 canonical/live ordering regression coverage.                       |
| [docs/test-guides/ISSUE_183_v0.1.42_REGRESSION_GUIDE.md](docs/test-guides/ISSUE_183_v0.1.42_REGRESSION_GUIDE.md) | v0.1.42 terminal owner reconciliation coverage.                            |
| [docs/test-guides/ISSUE_184_v0.1.42_REGRESSION_GUIDE.md](docs/test-guides/ISSUE_184_v0.1.42_REGRESSION_GUIDE.md) | v0.1.42 continued-Run projection coverage.                                 |
| [docs/test-guides/ISSUE_185_v0.1.42_REGRESSION_GUIDE.md](docs/test-guides/ISSUE_185_v0.1.42_REGRESSION_GUIDE.md) | v0.1.42 completion notification and Actor v2 coverage.                     |
| [docs/features/v0.1.40.md](docs/features/v0.1.40.md)                                                             | v0.1.40 维护范围与 KodaX 0.7.86 sandbox 边界。                             |
| [docs/releases/v0.1.40-release-readiness.md](docs/releases/v0.1.40-release-readiness.md)                         | v0.1.40 门禁、KodaX 0.7.86 合约与发布证据。                                |
| [docs/features/v0.1.39.md](docs/features/v0.1.39.md)                                                             | 历史 v0.1.39 维护范围与 KodaX 0.7.85 边界。                                |
| [docs/releases/v0.1.39-release-readiness.md](docs/releases/v0.1.39-release-readiness.md)                         | 历史 v0.1.39 门禁、KodaX 0.7.85 合约与发布证据。                           |
| [docs/features/v0.1.38.md](docs/features/v0.1.38.md)                                                             | 历史 v0.1.38 维护范围与 KodaX 0.7.84 边界。                                |
| [docs/releases/v0.1.38-release-readiness.md](docs/releases/v0.1.38-release-readiness.md)                         | 历史 v0.1.38 门禁、KodaX 0.7.84 合约与发布证据。                           |
| [docs/CODING_AGENT_BEGINNER_BEST_PRACTICES.zh-CN.md](docs/CODING_AGENT_BEGINNER_BEST_PRACTICES.zh-CN.md)         | Coding Agent 初学者最佳实践教程，覆盖软件研发和微服务场景。                |
| [docs/PRD.md](docs/PRD.md)                                                                                       | 产品需求和产品定位。                                                       |
| [docs/HLD.md](docs/HLD.md)                                                                                       | 高层架构与系统设计。                                                       |
| [docs/ADR/](docs/ADR/)                                                                                           | 架构决策记录。                                                             |
| [docs/FEATURE_LIST.md](docs/FEATURE_LIST.md)                                                                     | Feature ledger、roadmap 和 release planning 状态。                         |
| [docs/FEATURES_ARCHIVED.md](docs/FEATURES_ARCHIVED.md)                                                           | 已归档版本索引、reviewed-out 决策和 reopen gates。                         |
| [docs/KODAX_CAPABILITY_LEDGER.md](docs/KODAX_CAPABILITY_LEDGER.md)                                               | KodaX SDK 能力消费和降级说明。                                             |
| [CHANGELOG.md](CHANGELOG.md)                                                                                     | 版本历史。                                                                 |

## 路线图

近期计划以 [docs/FEATURE_LIST.md](docs/FEATURE_LIST.md) 为准。当前重点：

| 版本线            | 重点                                                                                                                                                                                                                   |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v0.1.32`         | 已发布 Shared-daemon Coder、Partner 项目知识/引用、受审 builtin、精确历史体验、Windows 图标/托盘与发布加固。                                                                                                           |
| `v0.1.33`         | 修正后的 KodaX 0.7.77 正式版：Daemon/Embedded 安全选择、会话文件操作、附件/上下文修复与打包 Runtime 门禁。                                                                                                             |
| `v0.1.34`         | KodaX 0.7.78 Runtime 安全、集成韧性、可见彻底退出、sandbox helper 打包、启动 UX 和历史回放加固。                                                                                                                       |
| `v0.1.35`         | npm 正式 KodaX 0.7.80、durable managed Run 协商、会话历史完整性、Auto timeout 默认值与对应手册/测试。                                                                                                                  |
| `v0.1.35`         | 基于已发布 Runtime 学习闭环的最小 learned Skill 安全控制面，不建设第二套存储或多 carrier Learning Center。                                                                                                             |
| `v0.1.36`         | KodaX 0.7.82、活动 Session 输入准入、history/live 对齐、跨 Session 恢复隔离与发布文档收口。                                                                                                                            |
| `v0.1.37`         | KodaX 0.7.83、多 Session 恢复、安全退出重启、语义启动背景和发布文档对齐。                                                                                                                                              |
| `v0.1.44`         | 精确 KodaX 0.7.93、F145 原生提醒、后台完整退出、Task Dock/Repointel/历史对齐与外部任务恢复态。                                                                                                                         |
| `v0.1.45`         | 精确 KodaX 0.7.95、内联 ask_user/guardrail 提问卡、conversationHistory v2、sandbox v5、已准入 Run 重连恢复与幂等发送单气泡。                                                                                           |
| `v0.1.43`         | 精确 KodaX 0.7.92、SDK-owned 完整退出、sandboxRuntime v4、crashOutcomeModel v2 与有效 live-output segment。                                                                                                            |
| `v0.1.42`         | 精确 KodaX 0.7.89、Actor settlement v2 与 Session/Run/Turn 因果 transcript 对齐。                                                                                                                                      |
| `v0.1.40`         | KodaX 0.7.86、sandboxRuntime v3、Issue 128 打包 Shell、stale owner 恢复、可重试 owner 清理与完整发布文档同步。                                                                                                         |
| `v0.1.39`         | KodaX 0.7.85、Actor settlement convergence、Session journal epoch 隔离、unknown Run 输入、精确 Stop、输入去重与完整发布文档同步。                                                                                      |
| `v0.1.38`         | KodaX 0.7.84、Agent progress/Stop 收敛、Session 重新激活恢复、图标打包与完整发布文档同步。                                                                                                                             |
| `v0.1.61-v0.1.73` | 仅修 bug（2026-11-29）。                                                                                                                                                                                               |
| `v0.2.x`          | 迁移到 KodaX SDK v2 Host 并提供连续会话 transcript（`v0.2.0`），随后是发布就绪、本地化、Governed Browser、Coder 与 Partner 共用的能力、本地 Automations、原生文档 Skill、记忆笔记、LLM Wiki 知识库与经验证的演示文稿。 |

Remote runner、Notebook、Knowledge Graph、向量检索、桌面 screen automation 和未发布 External Agent adapter 都是带 reopen gate 的 watchlist，不是已承诺版本 feature。

## License

[KodaX-AI Fair Core License (KAI-FCL)](LICENSE) - Copyright 2026 icetomoyo。

KAI-FCL 是 source-available / fair-core 协议，不是 OSI open source。商业、企业、托管部署或客户再分发用途，需要 KodaX-AI 授权，并在需要时具备有效 entitlement。

KodaX-AI 当前官方许可政策：KodaX Space 0.1.27 及之后版本，在由 KodaX-AI 带有该 notice 分发时，适用 KAI-FCL 或配套 KodaX-AI 客户条款。此前已带 Apache-2.0 notice 分发的历史 tag、source archive、installer 或其他副本，仍只对那些特定副本保留 Apache-2.0。
