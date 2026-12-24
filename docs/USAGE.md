# KodaX Space 运行与开发指南

> 2026-12-24 · [Space 0.2.0-alpha.6](releases/v0.2.0-alpha.6-release-readiness.md) 使用 KodaX 0.8.0-alpha.6 (kodax/2 revision 11)。验证 Task Dock 时可打开后台命令日志，观察末尾跟随、向上滚动和命令结束后的最终输出。用 `space_manual` 查询桌面操作，用 `kodax_manual` 查询 SDK 和 CLI 行为。详见[用户手册](USER_MANUAL.zh-CN.md)。

> 2026-12-23 预发布准备：版本基线更新为 Space `0.2.0-alpha.4`（跳过 `0.2.0-alpha.3` 以对齐 KodaX `0.8.0-alpha.4`），锁定 npm Registry `@kodax-ai/kodax@0.8.0-alpha.4`（`kodax/2` revision 11，五平台原生组件，`sha512-IKCPWE3K/z4C6ULw7A88qhSx5x0WjhtbgooEVs7w5MZ0e75lIKxCyziKJSFTQ7Jt8BoKQcO5oonJOlfT57554g==`）：Root、Desktop、两个 package 与 `package-lock.json` 统一为 `0.2.0-alpha.4`。tag `v0.2.0-alpha.4` 带预发布后缀（GitHub Release `prerelease=true`），最新正式版仍为 `v0.1.47`（KodaX `0.7.97`）。打包流程新增 `scripts/consolidate-unpacked-deps.mjs`（在 `scripts/after-pack.cjs` 中自动执行，由 `scripts/test/consolidate-unpacked-deps.test.mjs` 回归校验），将 real-Node 与 ASRT 纯 JS 解包依赖合并为单文件 bundle 并关闭 `asar.smartUnpack`；开发、测试与发布验证命令保持不变。发布门见 [0.2.0-alpha.4 发布记录](releases/v0.2.0-alpha.4-release-readiness.md)；下方 `0.2.0-alpha.2` 及更早记录保留原语境。

> 2026-12-22 预发布准备：版本基线更新为 Space `0.2.0-alpha.2`，SDK 不变，仍为 npm Registry `@kodax-ai/kodax@0.8.0-alpha.3`（`kodax/2` revision 10，五平台原生组件，tarball 与 `sha512` 完整性哈希不变）：Root、Desktop、两个 package 与 `package-lock.json` 统一为 `0.2.0-alpha.2`。tag `v0.2.0-alpha.2` 带预发布后缀（GitHub Release `prerelease=true`），最新正式版仍为 `v0.1.47`（KodaX `0.7.97`）。相对 `v0.2.0-alpha.1` 只带入其后六个 Space 侧修复与五处测试加固（见 [CHANGELOG](../CHANGELOG.md)），脚本、数据路径与验证流程不变；其中 Windows 打包探针 `scripts/packaged-shell-probe.mjs` 按不区分大小写比较命令账号与配置用户，并读取含空格的账号名。发布门见 [0.2.0-alpha.2 发布记录](releases/v0.2.0-alpha.2-release-readiness.md)；下方 `0.2.0-alpha.1` 及更早记录保留原语境。

> 2026-12-21 预发布准备：版本基线更新为 Space `0.2.0-alpha.1` / npm Registry `@kodax-ai/kodax@0.8.0-alpha.3`（`kodax/2` revision 10，五平台原生组件）：Root、Desktop 与 `package-lock.json` 统一为 `0.2.0-alpha.1` 并精确锁定 Registry tarball（`sha512-uviWYB97SAokVriSfvMkA2S3O4WEFZnO7ylar8HUDYjqlkl1qfZk0Ii/VdShrxvt1bQ4ep15c746I5vLzfPiHQ==`）。tag `v0.2.0-alpha.1` 带预发布后缀（GitHub Release `prerelease=true`），最新正式版仍为 `v0.1.47`（KodaX `0.7.97`）。随本版纳入 F152 v2 Host 与连续 transcript、F154 LLM Wiki 全覆盖知识库（内置 `wiki` Skill，随包共 18 个）、F155/F156 声明式 UI 扩展与 `space_extension_propose`、G01/G02 暂停/恢复/人工接管/后台命令与顶部条及 Spinner 实时指示、正交 Script 工具模式、原生视频输入、OpenAI Responses API 与 `models[].capabilityPreset`，；Provider 设置改为单列可展开行与自定义服务商双栏视图，并新增 F097 本地自动化与触发任务（左侧栏「自动化」工作区、0-Token 静默探针与 `space_automation_propose` 确认卡，验收见 [FEATURE_097 测试指南](test-guides/FEATURE_097_v0.2.0_TEST_GUIDE.md)）。验证入口不变：`npm run typecheck`、`npm run lint`、`SKIP_PTY_TESTS=1 npm test`、`npm run build:smoke`、`npm run e2e`；发布门见 [0.2.0-alpha.1 发布记录](releases/v0.2.0-alpha.1-release-readiness.md)；下方 `0.1.47` 及更早记录保留原语境。

> 2026-12-10 正式发布：版本基线更新为 Space `0.1.47` / npm Registry `@kodax-ai/kodax@0.7.97`（自 rc.11 的 SDK rc.11 升级到 0.7.97 正式版）：Root、Desktop 与 lockfile 精确固定同一 Registry tarball（`sha512-cmAVvrCTr9YkFyAkRNuujbO4vgTleXTpF4MhCo9VN8PpQly0msnkQPwVESlqv+ioa1VCBLaNIQUrqNZ7h7hw4w==`），`kodax-runtime-compat.test.ts` 的 SDK pin 断言随之更新。本版是 0.1.47 线的首个正式发布：tag `v0.1.47` 不带预发布后缀，GitHub Release 为正式版（`prerelease=false`）并成为 `releases/latest`，Windows 与 Linux 正式版安装经应用内更新收到它；`scripts/prepare-release-files.mjs` 要求版本等于 tag 去掉 `v`，四个 workspace、lockfile 与四份 `latest*.yml` 都是 `0.1.47`。自定义 Provider 可选的 `baseProvider` 经 IPC schema、`ProviderConfigStore`、`user-config` 与 `provider.list` 透传，内置 `mimo-coding` 的协议为 `openai`。验证入口不变：`npm run typecheck`、`npm run lint`、`SKIP_PTY_TESTS=1 npm test`、`npm run build:smoke`、`npm run e2e`；命令、构建矩阵与 21 个发布资产校验不变（五平台，含 Linux x64 与 arm64）。本机注意：`node_modules` 里的 `better-sqlite3` 只有一个原生绑定槽位，`npm test` 按 Node ABI 编译，`npm run e2e`、`npm run build:win` 与成品验收按 Electron ABI 编译，二者不能同时运行，否则依赖 SQLite 的单测会以 `NODE_MODULE_VERSION` 不匹配失败。发布门见 [0.1.47 发布记录](releases/v0.1.47-release-readiness.md)；下方 rc.11 及更早的发布准备记录保留原语境。

> 2026-12-07 发布准备：版本基线更新为 Space `0.1.47-rc.11` / npm Registry `@kodax-ai/kodax@0.7.97-rc.11`（自 rc.10 的 SDK rc.10 升级）：Root、Desktop 与 lockfile 精确固定同一 Registry tarball（`sha512-/YZSrbAhqp+kjXBtR7nmRRXMjymfCdlgVFYJPhniC/LFLPVDD/VNZsw+bVN3QKzoVSjL7RsJD7DzeCua09OsYg==`），`kodax-runtime-compat.test.ts` 的 SDK pin 断言随之更新。Windows：宿主启动直接运行安装目录里的 `kodax-windows-sandbox.exe`，不再向 `%LOCALAPPDATA%\KodaXNativeArtifactsV3` 写入宿主副本；只有开启命令沙箱才在该目录准备受保护副本。原生组件或缓存失败不会自动重试，启动横幅按错误码给出恢复步骤（缺文件 → 信任安装目录并恢复或重装；写入缓存被拒 → 放行 `kodax-windows-sandbox.exe` 与 `%LOCALAPPDATA%` 或检查目录权限；缓存路径不支持 → 本地 NTFS/ReFS 分区且目录内无链接；文件写完后消失 → 信任安装目录与缓存目录或从隔离区恢复），处理后点“重试启动”。验证入口不变：`npm run typecheck`、`npm run lint`、`SKIP_PTY_TESTS=1 npm test`、`npm run build:smoke`、`npm run e2e`；命令、构建矩阵与 21 个发布资产校验不变（五平台，含 Linux x64 与 arm64）。本机注意：`node_modules` 里的 `better-sqlite3` 只有一个原生绑定槽位，`npm test` 按 Node ABI 编译，`npm run e2e`、`npm run build:win` 与成品验收按 Electron ABI 编译，二者不能同时运行，否则依赖 SQLite 的单测会以 `NODE_MODULE_VERSION` 不匹配失败。发布门见 [rc.11 发布记录](releases/v0.1.47-rc.11-release-readiness.md)；下方 rc.10 发布准备记录保留原语境。

> 2026-12-04 发布准备：版本基线更新为 Space `0.1.47-rc.10` / npm Registry `@kodax-ai/kodax@0.7.97-rc.10`（自 rc.7、rc.8、rc.9 的 SDK rc.7 升级）：Root、Desktop 与 lockfile 精确固定同一 Registry tarball（`sha512-tTh8RA9sAhD8klAczOOmu0mwB9iDUVOu9lawn4H3QzALEJCRpV1s/I0WYyrDaS2SrenzW1hfhO1CmY4OnC8CxQ==`），`kodax-runtime-compat.test.ts` 的 SDK pin 断言随之更新。权限：SDK rc.10 收窄“完全访问”的询问范围（只在删除重要文件夹前询问），并允许“完全访问”直接写 `extensions/`、`integrations/`；Auto 审查模型默认值由 Host 从 `config.json#autoMode.classifierModel`（或 Host 进程环境里的 `KODAX_AUTO_MODE_CLASSIFIER_MODEL`）读取，Space 删除 `loadKodaxAutoModeDefaults` 与 `updateSessionSettings` 里的默认值合并；`minimax-coding` 目录新增 `MiniMax-M4`、移出 M3 与 M2.7。验证入口不变：`npm run typecheck`、`npm run lint`、`SKIP_PTY_TESTS=1 npm test`、`npm run build:smoke`、`npm run e2e`；命令、构建矩阵与 21 个发布资产校验不变（五平台，含 Linux x64 与 arm64）。发布门见 [rc.10 发布记录](releases/v0.1.47-rc.10-release-readiness.md)；下方 rc.9 发布准备记录保留原语境。

> 2026-12-02 发布准备：版本基线更新为 Space `0.1.47-rc.9`，SDK 不变（npm Registry `@kodax-ai/kodax@0.7.97-rc.7`）：许可证：内置生产验签公钥新增轮换后的 `kai-prod-2026-q4`，原 `kai-prod-2026-q3` 保留，两把 key 签发的 license 都能离线验证（`license/keys.ts` 由 `npm run license:sync-public-key` 生成，只含公钥）。技能设置：用户目录与项目目录下各有“打开文件夹”“从文件夹安装…”“从 ZIP 安装…”，“打开文件夹”经新的 invoke 通道 `skill.openDirectory` 由主进程解析并创建目录后用系统文件管理器打开（渲染层不提供路径），安装选择框从“下载”目录开始；项目目标须为已登记项目（`projectStore.assertAllowed`）。生产公钥轮换时把签发端导出的全部生产公钥 JSON 一次传给 `npm run license:sync-public-key`（脚本整体重写 `keys.ts`），旧 key 在其签发的 license 到期前不得移除。

> 2026-12-01 发布准备：版本基线更新为 Space `0.1.47-rc.8`，SDK 不变（npm Registry `@kodax-ai/kodax@0.7.97-rc.7`）：当前模型不支持图片输入时 composer 提前提示，`session.send` 新增拒绝原因 `image_input_unsupported` 并干净恢复草稿与图片，已加载历史页的会话不复现不确定失败气泡，未送达/已撤回排队消息与本地命令通知按时间留在原位。命令、构建矩阵与 21 个发布资产校验不变（五平台，含 Linux x64 与 arm64）。发布门见 [rc.8 发布记录](releases/v0.1.47-rc.8-release-readiness.md)；下方 rc.7 发布准备记录保留原语境。

> 2026-12-01 发布准备：版本基线更新为 Space `0.1.47-rc.7` / npm Registry `@kodax-ai/kodax@0.7.97-rc.7`（自 rc.6 的 SDK rc.6 升级）：发布文件名写明系统与 CPU（Windows `KodaX-Space-<版本>-windows-x64-Setup.exe` / `-windows-x64-Portable.exe` 及其 zip 备用包，macOS `-macos-x64` / `-macos-arm64` 的 dmg 与 zip，Linux `-linux-x86_64.AppImage`、`-linux-amd64.deb`、`-linux-arm64.AppImage`、`-linux-arm64.deb`），`scripts/prepare-release-files.mjs` 按新名称校验 21 个必需资产与 4 个更新清单，`smoke-pack` 与打包后的自动更新检查同步；命令与构建矩阵不变（五平台，含 Linux x64 与 arm64）。Windows runner 的 `%TEMP%` 是 8.3 短路径（`C:\Users\RUNNER~1\...`），SDK rc.7 会把路径里已有的短名段展开为长名，经 SDK 解析再比对路径的测试要用 `fs.realpath` 的结果（`kodax-multimodal-contract`、`kodax-runtime-control`），本机可用短路径 `TEMP` / `TMP` 复现。发布门见 [rc.7 发布记录](releases/v0.1.47-rc.7-release-readiness.md)；下方 rc.6 发布准备记录保留原语境。

> 2026-11-30 发布准备：版本基线更新为 Space `0.1.47-rc.6`，SDK 不变（npm Registry `@kodax-ai/kodax@0.7.97-rc.6`）：设置新增“已归档”页，侧栏只显示未归档的项目和任务，底部常驻“已归档”入口（F152）；运行中的 Run 标记位于时间线轨道的末端；侧栏底部栏、标题栏品牌标题与折叠项目的提醒标记有小幅调整（均只涉及渲染层）。命令、构建与打包没有变化，发布资产与 rc.5 相同（五平台，含 Linux x64 与 arm64）。发布门见 [rc.6 发布记录](releases/v0.1.47-rc.6-release-readiness.md)；下方 rc.5 发布准备记录保留原语境。

> 2026-11-29 发布准备：版本基线更新为 Space `0.1.47-rc.5` / npm Registry `@kodax-ai/kodax@0.7.97-rc.6`（自 rc.4 的 SDK rc.4 升级，含 rc.5 与 rc.6 两个 SDK 版本）：被同一 Provider 和模型连续两次以相同内容错误拒绝的会话可“在新会话中继续”（新通道 `session.recover`）；超过 8 MiB 的 daemon 响应只让该请求失败，Space 按运行状态收尾，不再重连（Issue 262）；AMA 工作预算按模型轮次计；“成果”视图列出本会话运行期间变化的文件（F151，`session.outputFiles.list`）；自定义 Provider 可选填“图片像素上限”。Linux 新增 arm64 的 AppImage 与 deb（F150）：`npm run build:linux:arm64`，发布工作流在原生 arm64 runner 上构建与验收（见第 7 节）。随发对话左侧时间线的行图标、文件查看器工具栏的“用系统默认应用打开 / 在文件管理器中显示”，以及 composer 输入（Issue 260）与附件显示（Issue 261）的修复。发布门见 [rc.5 发布记录](releases/v0.1.47-rc.5-release-readiness.md)；下方 rc.4 发布准备记录保留原语境。

> 2026-11-28 发布准备：版本基线更新为 Space `0.1.47-rc.4` / npm Registry `@kodax-ai/kodax@0.7.97-rc.4`（自 SDK rc.2 升级，含 rc.3 与 rc.4）：Windows 沙箱 setup 在独立子进程中运行（主窗口不再卡死，整个 setup 只弹一次 UAC），启动后的卡片与设置页显示进度阶段和失败原因；server 声明为只读的 MCP 工具在 Plan 和“接受编辑”下直接执行，MCP 调用可取消、默认 300 秒超时；Windows 沙箱辅助程序不再经 PowerShell 写入；安装 ffmpeg 后可审阅视频。随发文件查看器“用系统默认应用打开”（新通道 `shell.openFile`）、PDF 上一页修复、长 Run 中途打开实时视图时的“至少运行了 N 个命令”标记、安装包瘦身，以及 Linux 原生模块的 glibc 2.28 构建（见第 7 节）。发布门见 [rc.4 发布记录](releases/v0.1.47-rc.4-release-readiness.md)；下方 rc.2 发布准备记录保留原语境。

> 2026-11-24 发布准备：版本基线更新为 Space `0.1.47-rc.2` / npm Registry `@kodax-ai/kodax@0.7.97-rc.2`（自 SDK rc.1 升级）：默认 `auto` 仓库智能只提供基于 git 的工具，语义索引需 `repoIntelligenceMode` `full` / `light`（许可证有效时 Repointel 芯片显示 “Git”），跨模型推理不再泄漏为回复文本，`zhipu-coding` 新增 `glm-5.4`；对话中的压缩与模型切换显示为时间线标记，消息操作栏在悬停时显示，待确认的 Stop 重试入口在运行结束后自动清除。发布门见 [rc.2 发布记录](releases/v0.1.47-rc.2-release-readiness.md)；下方 rc.1 发布准备记录保留原语境。

> 2026-11-23 发布准备：版本基线更新为 Space `0.1.47-rc.1` / npm Registry `@kodax-ai/kodax@0.7.97-rc.1`（自 beta.13 升级，SDK Issue 433 / Space Issue 255）：任务结束后不再残留“正在运行”的工具卡（扩展内部嵌套工具调用不再单独生成工具项、Run 终态结算残留卡片、重开旧会话移除残留），模型目录与灾备默认模型刷新（Claude Fable 5.2、GPT-6.x、Qwen3.8、GLM-5.3-highspeed、MiMo v2.6）；侧栏归档任务与项目收敛为底部单一 “Archived (N)” 分区，用户查询为紧凑浅蓝气泡、用户停止显示中性提示。发布门见 [rc.1 发布记录](releases/v0.1.47-rc.1-release-readiness.md)；下方 beta.3 发布准备记录保留原语境。

> 2026-11-21 发布准备：版本基线更新为 Space `0.1.47-beta.3` / npm Registry `@kodax-ai/kodax@0.7.97-beta.13`（Stop 收敛 v3：结算未持久化的 Run 以 `actor_settlement_not_persisted` 收尾、Session 自愈期间拒发消息显示 `session_recovering`；集成健康每 2 秒走轻量查询；Session ID 改用 UUIDv7 并以末 8 位标注未命名会话；Settings 技能 ZIP 安装上限 32,768 文件；`@` 文件搜索跟随 `.gitignore`；每个子 Agent 行显示自己的 token、Run 标记稳定显示）；见 [beta.9 适配](releases/kodax-beta9-space-adaptation.md)、[beta.8 适配](releases/kodax-beta8-space-adaptation.md)、[beta.7 适配](releases/kodax-beta7-space-adaptation.md)，发布门见 [beta.3 发布记录](releases/v0.1.47-beta.3-release-readiness.md)；下方 beta.2 发布准备记录保留原语境。

> 2026-11-09 发布准备：版本基线更新为 Space `0.1.47-alpha.5` / npm Registry `@kodax-ai/kodax@0.7.97-beta.4`，四个 workspace 与 lockfile 统一版本。当前公共接口以 [beta.4 适配](releases/kodax-beta4-space-adaptation.md)为准；发布门与验证状态见 [alpha.5 发布记录](releases/v0.1.47-alpha.5-release-readiness.md)。本版为预发布，稳定版仍是 Space v0.1.46 / KodaX 0.7.96；带日期的旧记录保留原语境，本轮不替换公开标签或安装包。

> 2026-11-05 工作树更新：SDK 已锁定正式 Registry `0.7.97-beta.2`，当前实现与验收以 [beta.2 接入记录](releases/kodax-beta2-space-adaptation.md) 为准；下列 alpha.4/beta.1 基线是已发布版本记录，本轮不替换公开标签或安装包。Workflow 作为用户显式单次功能，不再提供保存、修改等管理。

> 更新日期：2026-11-04。版本基线为 Space `0.1.47-alpha.4` / npm Registry `@kodax-ai/kodax@0.7.97-beta.1`。本版为预发布，稳定版仍是 Space v0.1.46 / KodaX 0.7.96；发布门与验证状态见 [alpha.4 发布记录](releases/v0.1.47-alpha.4-release-readiness.md)，SDK 接缝和外部验证限制单独保留。
> 当前公共接口以 [beta.1 接入](releases/kodax-0.7.97-beta.1-integration.md)、[完整验收](releases/kodax-beta1-full-acceptance.md)和[补审修复](releases/kodax-beta1-claude-followup.md)为准。带日期的旧版本设计保留历史语境。

Coder 与 Partner 通过 RuntimeHostAdapter 使用 SDK 公开 Product 输入、observeView、历史分页/搜索、statistics 与 lifecycle 契约。同一 `epoch` 内实时 view 与历史页按 SDK 稳定 item ID 合并为每个 Session 一份 transcript（[ADR-010 补充](ADR/ADR-010-sdk-product-output.md)），未读部分以空洞行在原位补齐；Main/Renderer 不从普通正文 delta 或 journal/replay 重建第二份聊天，也不按正文或时间拼接。普通 Coder 草稿在首个有效输入保存后持久化；侧栏使用真实消息时间，历史空记录只读确认后隐藏。Space 手册入口为 `space_manual`，内建 `kodax_manual` 保留 SDK/CLI 机制。

SDK 与 Host 分别校验 `productClient:1`、`sessionDrafts:1`、`sandboxRuntime:11`、`runtimeAutoModeGuardrail:6`、`sharedSessionSettings:2` 和 `effectiveConfig:1` 等所需契约；Host 还校验 `providerCredentialBroker:2`，不能以版本号代替能力检查。Windows native bundle 整体解包并校验 manifest hash，沙箱设置需用户显式触发；保留已有凭据、权限和退出恢复；Partner 经同一共享 Host 使用 Agent 模式、消费时业务绑定和正常 shell/write/子 Agent 能力。可选 Artifact 包尚未发布，不把底层渲染支持当成新增桌面 PPT 能力。

## 1. 环境要求

- Node.js 22.12+（项目通过 `.nvmrc` 固定到 22.23.1，CI 读取同一文件）。
- npm 10+。
- Windows、macOS 或 Linux 桌面环境。
- 安装 native dependencies 所需的系统构建工具；Windows 通常需要 Visual Studio Build Tools。

```bash
git clone https://github.com/icetomoyo/KodaX-Space.git
cd KodaX-Space
npm install --include=dev
```

KodaX Space 是 npm workspace monorepo。不要只在 `apps/desktop` 中安装依赖，否则 workspace package、Electron native module 与根脚本可能不一致。

根、desktop manifest 与 lockfile 记录一个精确的 KodaX 版本。常规 Release/CI 使用
Registry 包；预发布测试可在 lockfile 中解析到仓库内带版本号的 vendor tgz，并固定其
sha512 完整性，通过 `npm run build:test-kodax` 显式构建。开发联调可用
`npm run link:kodax` 连接同级 `../KodaX` 源码（设置 `KODAX_REPO=<KodaX checkout>`
可临时改连其他 checkout，如 KodaX-next-dev；打包后恢复链接时沿用同一 checkout）；
打包沿用既有依赖一致性检查，
要求两个 manifest、lockfile 与安装包解析同一个版本和完整性，不再增加
“KodaX 必须 ≥0.7.78”或包元数据生命周期门禁。Runtime 连接按实际能力协商：
Space 管理的 daemon 必须返回 `daemonOrphanExit:1`，并继续要求
`permission:grant-admin`、`interruptInput:1`、`actorControlPlane:1`、
`contextCompaction:3`、`transcriptPaging:1`、`transcriptSearch:1`、
`integrationConfigResilience:1` 和
`runtimeAutoModeGuardrail:6`、`actorSettlementConvergence:2`。`@kodax-ai/kodax/sandbox` 通过独立 facade probe
验证，不能用版本号冒充 backend readiness。不得伪造 lockfile URL/SRI；本地测试包必须
使用 `kodax-ai-kodax-<version>.tgz` 命名、随 checkout 提供，并由 lockfile SRI 锁定内容。
普通 `npm run build` 和正式发布入口始终拒绝本地 tgz。

### 本地 SDK 快照开发

当根依赖指向 `file:artifacts/kodax-sdk/…` 时，跳过上面的 `npm install`。在 Space 根目录准备快照，成功后再安装依赖。

```bash
node scripts/prepare-local-kodax.mjs
npm ci
```

脚本先校验本地快照，仅在缺失时读取同级 KodaX 主仓的 `../KodaX/kodax-ai-kodax-0.8.0-alpha.1.tgz`。
快照目录名必须匹配完整 SHA-256，文件还须通过 lockfile 的 SHA-512 校验。`artifacts/` 不随 Git 分发。
若主仓已换包且本地无可用快照，将归档的原始 tgz 复制到 Space 根 `package.json` 中
`@kodax-ai/kodax` 的 `file:` 相对路径（如有损坏的缓存，先移走该缓存），重新执行以上两步。校验失败时停止安装，不要用
`npm install --force` 或重复安装掩盖同版本换包。

## 2. 启动方式

### 2.1 开发模式

```bash
npm run dev
```

该命令协调 Vite renderer、Electron main watch、native dependency ABI 和桌面进程。需要调试界面时优先使用它，不要分别手工启动多个子进程。

### 2.2 正式安装包

普通用户从 [GitHub Releases](https://github.com/KodaX-AI-dev/KodaX-Space/releases/latest) 获取安装包：

| 平台    | 产物                                                  |
| ------- | ----------------------------------------------------- |
| Windows | NSIS Setup、Portable、zip                             |
| macOS   | universal dmg，或按架构构建                           |
| Linux   | AppImage、deb（x64 与 arm64 各一套，glibc 2.28 下限） |

当前公开构建未经过面向公众的系统签名渠道，首次启动可能需要在 SmartScreen 或 Gatekeeper 中确认可信来源。

## 3. 配置与数据目录

```mermaid
flowchart TD
    Root["profile root<br/>默认 ~/.kodax"] --> Core["config.json<br/>核心运行时配置"]
    Root --> Integrations["integrations/<br/>mcp.json / extensions.json / a2a.json"]
    Root --> Shared["KodaX 共享状态<br/>sessions / skills / handoffs"]
    Root --> Space["space/<br/>UI 状态、项目、日志"]
    Root --> Runtime["runtime/<br/>Runtime daemon run/event journal"]
```

| 路径或变量                               | 作用                                        | 说明                                                                                                               |
| ---------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `~/.kodax/config.json`                   | Provider、permission、compaction 等核心配置 | CLI/SDK/Space 共用；旧 Auto engine/timing 与 `sandbox.envPass` 输入已失效；不再把 MCP/A2A/Extension 当作新写入字段 |
| `~/.kodax/integrations/mcp.json`         | 用户 MCP server 声明                        | 严格 `version: 1` + `servers`；CLI/SDK/Space 共用                                                                  |
| `~/.kodax/integrations/extensions.json`  | 受管理 Extension 路径                       | 严格 `version: 1` + `paths`；Space 加载仍需 `KODAX_SPACE_ENABLE_SDK_EXTENSIONS=1`                                  |
| `~/.kodax/integrations/a2a.json`         | Runtime A2A registration                    | 由 KodaX Runtime 持有                                                                                              |
| `<project>/.kodax/integrations/mcp.json` | 项目 MCP 覆盖                               | Space 项目兼容层；同名项目 server 优先                                                                             |
| `~/.kodax/sessions/`                     | 会话历史                                    | CLI/SDK/Space 共用                                                                                                 |
| `~/.kodax/skills/`                       | 用户 Skills                                 | 项目也可有项目级 Skills                                                                                            |
| `~/.kodax/handoffs/`                     | 桌面 handoff inbox                          | 用于上下文连续性                                                                                                   |
| `~/.kodax/space/`                        | Space UI 和桌面专属状态                     | 包含 logs、state 等                                                                                                |
| `~/.kodax/space/settings.json`           | Space versioned preferences                 | version 3；Coder 只通过 KodaX v2 Host 运行，不再保存 `coderRuntimeMode`；不属于 KodaX 核心配置或 integrations                                            |
| `<profile-root>/runtime/`                | Shared Runtime state/journal                | Coder daemon runs；默认实际为 `~/.kodax/runtime/`                                                                  |
| `KODAX_HOME=<abs>`                       | Space 与 KodaX 共享的数据根（含 Space 数据）| 该绝对路径本身就是数据根，不再追加 `.kodax`；必须在应用启动前设置；相对路径会被忽略                                 |
| `KODAX_TEST_ONBOARDING=1\|<safe-id>`     | 测试隔离 profile                            | 强制写入系统临时目录，禁止指向真实用户数据                                                                         |
| `<appData>/KodaX Space/data-root.json`   | 设置 → 常规 → 数据位置 保存的指针           | 位于数据根之外；优先于 `KODAX_HOME`；只影响 Space，不影响 CLI                                                      |

数据根优先级：测试模式 > 设置中的数据位置 > `KODAX_HOME` > `~/.kodax`。Space 在首次加载 SDK 前把结果写入 `KODAX_HOME`，所以 Space 内置终端里运行的 CLI 也使用同一位置。只想让 Space 独立于 CLI，用设置里的数据位置即可，不要写全局环境变量。

在设置中更换位置会经已验证的 Host 停止后重启；其他 KodaX 客户端（如 CLI）连接当前数据或仍有任务运行时会被拒绝，什么都不改。可选把当前数据复制到空目录（需要支持复制的 SDK），复制从不修改旧位置，JSON/JSONL 中指向旧位置的绝对路径会改写到新位置。设置的位置不可用（如移动硬盘未插）时，本次回退并询问用户，不会自动新建目录。详见 [F148](features/v0.1.47.md#feature_148-settings-based-data-location)。

`KODAX_PROFILE_DIR` 已弃用，将在下一版本移除：只设它时等价于 `KODAX_HOME`（日志会记录告警），两者同时设置以 `KODAX_HOME` 为准。

KodaX 0.7.96 的命令沙箱默认继承宿主环境，同时继续阻止固定的 KodaX/Electron 执行控制
变量。旧 `config.json#sandbox.envPass` 输入已经失效；Space 不再编辑、写入或向任何 Run
投影该字段。读取旧配置时只把它当迁移遗留，不恢复旧的环境 allow-list 语义。

沙箱诊断必须从 Settings → 安全与沙箱（宿主控制面）直接执行，或在宿主终端运行
`kodax sandbox doctor`；不要让模型通过 Bash 工具嵌套执行 doctor。Windows 受限账号按设计
不能读取宿主持有的 ASRT 状态，嵌套 doctor 因此不能代表机器级 readiness，也不应通过放宽
控制状态权限来“修复”。Space 启动、后台检查和普通工具调用不会自动请求 UAC，也不会自动开始
Setup；只有用户在启动卡片点“现在设置 / 完成设置”或在设置页确认后，主进程才在独立子进程
里调用一次 SDK activation（等待正在进行的 setup 和 UAC 提示由 SDK 负责），完成后再以真实
target-start probe 验证结果。

从旧版升级时，`config.json#mcpServers` 与 `config.json#extensions` 仍可只读回退，但不应继续作为新配置位置。Settings → Runtime 会调用当前 KodaX SDK 的 `planLegacyIntegrationMigration()` 展示迁移计划，并通过 `migrateLegacyIntegrationConfig()` 提供“迁移集成配置”按钮；它只创建缺失文件，不覆盖已有目标，也不删除旧字段，成功后会重载 MCP。命令行也可先运行 `kodax integrations migrate` 查看计划，再运行 `kodax integrations migrate --apply` 创建独立文件；确认独立文件有效后，才使用 `kodax integrations migrate --apply --cleanup-legacy` 显式清理旧字段。A2A 没有旧 `config.json` 迁移源，始终以 `integrations/a2a.json` 为权威配置。

KodaX daemon watcher 对无效集成更新保留 last-known-good。Space 以有界周期读取
daemon management health，仅在健康指纹变化时刷新投影；损坏一个可选 integration
文件不会让 Coder 断线，修复文件后 Settings 通常会在数秒内自动恢复 healthy。轮询错误
只保留上一份健康状态并记录一次有界警告，不会把核心 Runtime 标记为不可用。

## 4. 共享 Runtime Host

SDK beta.1 接入后，Coder 与 Partner 共同使用 SDK 共享 Host，Space 通过公开 Product/Runtime 契约接入。原 Embedded 切换入口已撤下，旧偏好由 SDK 的单向迁移处理；不能删除 owner-policy、锁或建立私有 Runtime 来接管会话。连接失败时保留任务与原始身份，按界面诊断修复后重试，活动任务、其他客户端或所有权未知时保持保护。

Coder 可在安全空闲时切换 Agent、Coding 和实验性 Script；Partner 默认 Agent，保留通用 shell、写文件和子 Agent，实际操作仍受权限、审批、沙箱和业务绑定约束。选择值与实际 Run 装配结果分开显示。配置“已保存”不表示活跃任务已生效，Settings 展示 Host 报告的 immediate/next_run/extension_reload/restart；缺失保持未知。

专家默认 Skill 与排队消费时点还有公开 SDK 接缝待补，见 [候选交接](releases/kodax-alpha12-partner-sdk-handoff.md)。当前源码准备不代表 SDK 已发布或全部专家已启用；正式依赖锁与安装包验收在发布通知后完成。现有凭证迁移固定原账号来源，迁移失败不切换账号。

### Windows 后台托盘与跨平台退出

Windows 默认启用后台托盘。F140 让主窗口关闭行为可在 Settings → Preferences 中设为
每次询问、最小化到托盘并保留 Runtime，或请求彻底退出；首次关闭默认询问，
并可记住选择。最小化到托盘会销毁 BrowserWindow/renderer，但保留轻量 Electron
main、托盘和 Runtime 客户端连接。托盘可重建窗口、只关闭界面，或请求安全的彻底退出；
不再提供会让 Space 自动拉起的 daemon 失去可见控制面的“仅退出 Space”动作。

Windows 彻底退出、macOS `Cmd+Q` 和 Linux 最后窗口退出使用同一生命周期：先关闭
Coder admission 并检查 blocker，再尝试 Runtime 的安全停止。active/queued/pending 工作
或其他客户端阻止安全停止时，对话框提供“保持 Space 开启”和“强行关闭”；关闭对话框
等同保持开启。强行关闭会取消当前 Space 所属的 Session Run、Agent Turn、Workflow、
外部 Agent、交互与排队输入，然后完全退出 Electron；其他客户端的任务及其 Runtime
不会被停止。共享 Runtime 的取消依据已认证的 Space principal、精确 Run/Agent ID 和
Workflow source Run，不把 Session ID 当作客户端所有权。安全准备失败时也会提供相同
的两个选项；取消、daemon 停止或最终清理即使未在有界等待内确认，也不会再次弹窗或
重新拉起 Space。自动化 fixture 可设置
`SPACE_DISABLE_TRAY=1` 获得确定性的关闭即退出行为；这不是 renderer 可写的产品偏好。
若托盘初始化失败，应用仍走相同的 complete-exit gate。

`daemonOrphanExit:1` 仅对 Space 新拉起的 daemon 启用 30 秒 orphan idle-exit。
最后一个客户端异常断开后，daemon 在没有其他客户端且任务空闲时自停；仍有任务则等到终态后重试。
旧版残留优先执行 `kodax host stop --timeout-ms 10000 --json`（更早的 KodaX CLI 用
`kodax daemon stop`，0.7.97-beta.5 及更早再加 `--profile coder`）。CLI
不可用时从 `${KODAX_HOME:-~/.kodax}/runtime/daemon/coder/daemon.json` 读取 PID，
用 `ps` 核验 `daemon serve --profile coder` 后发送 `kill -TERM <PID>`；不要按共享
进程名执行 `killall`。

Settings → Preferences 的 Terminal Shell 选择会同时作用于 Space PTY 与 Coder
命令工具。Electron main 从选中 shell 的登录环境解析 `PATH`，剥离常见密钥变量后再
建立执行环境；若 shell 不可用则显示明确诊断，不静默切到不同的执行语义。

## 5. 常用开发命令

| 目标                        | 命令                                        |
| --------------------------- | ------------------------------------------- |
| 启动开发环境                | `npm run dev`                               |
| 类型检查                    | `npm run typecheck`                         |
| Lint                        | `npm run lint`                              |
| 全量单元/集成测试           | `npm test`                                  |
| Desktop 单元测试            | `npm test -w @kodax-space/desktop`          |
| IPC schema 测试             | `npm test -w @kodax-space/space-ipc-schema` |
| 构建 renderer/main/packages | `npm run build:smoke`                       |
| Playwright E2E              | `npm run e2e`                               |
| 有界面 E2E                  | `npm run e2e:headed`                        |
| 校验 builtin skill 来源锁   | `npm run skills:check`                      |
| 从审定上游更新 builtin      | `npm run skills:update`                     |
| 打包产物检查                | `npm run smoke:pack`                        |
| packaged boot smoke         | `npm run smoke:boot`                        |

建议提交前按下面顺序执行：

```bash
npm run typecheck
npm run lint
npm test
npm run e2e
npm run build:smoke
```

高风险的 main/IPC/session/runtime 改动还应执行对应人工测试指导，例如 [v0.1.31 测试指导](test-guides/FEATURE_116_v0.1.31_TEST_GUIDE.md)。

Space 自有 builtin skill 的来源、许可证、补丁和逐文件哈希由
`resources/builtin-skills.sources.json`、`resources/builtin-skill-patches/` 与
`resources/builtin-skills.lock.json` 共同固定。正常更新必须使用 `npm run skills:update`，
审阅完整 diff 后再执行 `npm run skills:check`；不要直接修改生成的
`resources/builtin-skills/`。完整流程见 [builtin skill 维护说明](BUILTIN_SKILLS.md)。

## 6. Native module ABI

Desktop 单元测试需要 Node ABI，Electron 启动与 E2E 需要 Electron ABI。项目脚本会自动调用：

```bash
node scripts/ensure-sqlite-native.mjs node
node scripts/ensure-sqlite-native.mjs electron
```

不要并行运行会把同一个 native module 重建成不同 ABI 的测试/构建任务。典型症状是 `better-sqlite3` 或其他 native addon 报 `NODE_MODULE_VERSION` 不匹配。出现时，停止并行进程，再通过目标命令让脚本重建到正确 ABI。

`.npmrc` 启用 `engine-strict`，因此低于 Node 22.12 的安装会直接失败。Electron 与
electron-builder 二进制下载使用项目配置的镜像；若组织网络要求自建镜像，请在受控 CI
环境中覆盖对应 npm 配置，不要提交临时开发机路径。

## 7. 构建与打包

```bash
npm run build:win
npm run build:mac
npm run build:linux
npm run build:linux:arm64
```

跨平台产物最好在对应系统或 CI runner 上生成。发布前至少确认：

1. 根/desktop `package.json`、两份 lock 视图、已安装 KodaX、应用 Version IPC、CHANGELOG 和 feature doc 版本一致，且 SDK 解析为带 Registry URL/SRI 的同一个精确正式版本；
2. `npm run build:smoke` 通过；
3. pack 自动导入所有 KodaX public facade，按 Node ancestor 规则验证完整传递依赖，确认
   `app.asar.unpacked` 中的 native SQLite，并实际加载 `better-sqlite3`；
4. `npm run skills:check` 通过，打包后的 Space builtin 文件集/字节与 lock 完全一致，大小写不敏感的推广签名禁词门禁有效，SDK builtin Markdown 也仍在 `app.asar`；
5. Provider、创建会话、发送消息、后台 Session 权限/AskUser、session restore、fork/rewind/compact 完成人工冒烟；
6. Windows 本地产物由 pack 自动运行真实 `win-unpacked/KodaX Space.exe` boot smoke，
   CI 的 Windows/macOS/Linux 产物均通过对应 package/boot smoke；
7. Windows 人工验证主/Artifact 窗口图标、托盘关闭/重开/两种退出语义，以及重复查询时不出现瞬时 console 窗口；KodaX 0.7.77 保留非交互子进程隐藏，任何重现都按回归处理；
8. 正式发布后再把文档中的“开发基线”改成“公开正式版”。

当前源码使用 `electron-builder@26.15.3` 和 `node-gyp@12.2.0`，Windows CI 可运行在
`windows-latest` 的 Visual Studio 2026 工具链上。`afterPack` 通过固定的
`resedit@1.7.2` 直接修改 PE icon/version resources，不再扫描或启动缓存中的
`rcedit.exe`。相关依赖和资源门禁失败必须让安装/打包失败，不能用 `|| true` 吞掉。

Linux 正式包（x64 与 arm64）的原生模块按 glibc 2.28 构建。发布工作流在 `npm ci` 之后、打包之前，
于 manylinux 容器内运行 `scripts/linux-native-glibc228.sh`（x64 为 `quay.io/pypa/manylinux_2_28_x86_64`，
arm64 为 `quay.io/pypa/manylinux_2_28_aarch64`，在原生 `ubuntu-24.04-arm` runner 上构建，不交叉编译），重编译
SQLite 目录（Artifacts、Partner 知识索引）使用的 `better-sqlite3` 和内置终端使用的 `node-pty`；
打包后再用 `node scripts/check-linux-glibc.mjs` 校验包内全部 ELF（x64 审计 `out/linux-unpacked`，
arm64 审计 `out/linux-arm64-unpacked`），任何一个
引用高于 `GLIBC_2.28` / `GLIBCXX_3.4.25` / `CXXABI_1.3.11` 符号的文件都会让构建失败。直接在
较新发行版上执行 `npm run build:linux` 得到的包只保证兼容构建机的 glibc，不能据此宣称支持
RHEL 8 家族系统；Anolis OS 8 等 glibc 2.28 系统请使用 AppImage，并安装 `libX11-xcb` 与
`fuse-libs`。arm64 包产出 `KodaX-Space-<版本>-linux-arm64.AppImage`、`KodaX-Space-<版本>-linux-arm64.deb` 与
`latest-linux-arm64.yml`（electron-updater 在 Linux arm64 上读取它），发布 job 缺少任一项即失败。
背景与实测见 [Linux glibc 2.28 构建调研](research/kodax-space-linux-glibc-2-28-build.md)
与 [Anolis OS 8 兼容性调研](research/kodax-space-anolis-8-compatibility.md)。

正式 `build:pack` 会下载 lockfile 锁定的 KodaX Registry tarball 并校验 URL、SRI 与安装
字节。当前源码通过 `EnvHttpProxyAgent` 读取标准代理环境；代理凭据不会写入日志。下载和
dispatcher teardown 都有界，超时或非法 URL 会明确失败并结束进程。如果构建停在
`scripts/pack.mjs`，先核对 `HTTPS_PROXY`/`NO_PROXY` 和 Registry 连通性，再运行
`npm run test:release`；不要用扩大超时或跳过完整性校验掩盖网络问题。

[0.1.47 发布记录](releases/v0.1.47-release-readiness.md)记录当前正式版；历史
[v0.1.44 发布记录](releases/v0.1.44-release-readiness.md)与
[v0.1.34 发布记录](releases/v0.1.34-release-readiness.md)等继续保留当时事实。v0.1.45 已通过
精确 Registry 依赖一致性、`conversationHistory:2`/`runtimeExitSettlement:2`/`sandboxRuntime:5` 契约、完整依赖闭包、
native SQLite load、物理 sandbox helper/doctor、真实 packaged boot 和 GitHub CI 门禁后
发布。

## 8. 排障

| 现象                          | 首先检查                                                                                                                 |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 没有 Provider / API key       | Settings → Providers，检查已选来源、auth.json 权限和迁移状态；需要时明确选择环境变量或重试原凭证，不会自动换账号         |
| 会话或配置出现在错误 profile  | 设置 → 常规 → 数据位置 显示的当前位置与来源；启动前的 `KODAX_HOME`，不要在 SDK import 后修改        |
| Runtime run 失败              | 版本信息、runId、`~/.kodax/space/logs`、Runtime status/capability snapshot                                               |
| Packaged daemon 启动即退出    | `~/.kodax/space/logs`；必要时把 `scripts/diagnose-packaged-daemon.cmd` 复制到 extracted app 目录前台复现                 |
| MCP 工具不可见                | MCP panel 的 Refresh/Reload、server diagnostics；MCP 子进程由 Space 管理                                                 |
| ASRT 显示需要设置或不可用     | Settings → 安全与沙箱 → 命令沙箱（ASRT）先刷新 doctor；Windows 可在启动后的卡片或此处完成一次性设置（卡片直接开始，设置页需先确认；只弹一次 UAC，最多等 10 分钟；进行中显示进度，未完成显示原因），macOS/Linux 按指引安装依赖后再刷新 |
| E2E 启动失败且提到 native ABI | 结束并行测试，运行 `node scripts/ensure-sqlite-native.mjs electron`                                                      |
| Node 单测提到 native ABI      | 运行 `node scripts/ensure-sqlite-native.mjs node`                                                                        |
| UI 状态损坏                   | 先备份 `~/.kodax/space/`，检查日志；最后手段才重置 `state.json`                                                          |

提交问题时请包含版本、操作系统、复现步骤、是否使用独立 profile、相关日志和脱敏截图。已知问题见 [KNOWN_ISSUES.md](KNOWN_ISSUES.md)。

`scripts/diagnose-packaged-daemon.cmd` 不创建私有执行 owner，会按当前
`KODAX_HOME` 前台启动与正式包相同的 Electron→Node→KodaX CLI
链路，并在应用目录生成 `kodax-daemon-bootstrap-diagnostic.log`。该日志可能含本机路径、
profile 位置和 Runtime 错误；分享前必须人工脱敏。

## 9. 文档入口

- [文档中心](README.md)
- [用户使用手册](USER_MANUAL.zh-CN.md)
- [产品需求文档](PRD.md)
- [高层设计](HLD.md)
- [KodaX 能力台账](KODAX_CAPABILITY_LEDGER.md)
- [Feature 路线图](FEATURE_LIST.md)
- [Builtin skill 维护说明](BUILTIN_SKILLS.md)
- [v0.1.34 发布就绪清单](releases/v0.1.34-release-readiness.md)
- [v0.1.33 发布就绪清单](releases/v0.1.33-release-readiness.md)
- [v0.1.33 F141 人工测试指导](test-guides/FEATURE_141_v0.1.33_TEST_GUIDE.md)
- [v0.1.33 F142 人工测试指导](test-guides/FEATURE_142_v0.1.33_TEST_GUIDE.md)
- [贡献指南](../CONTRIBUTING.md)
