# KodaX Space 高层设计（HLD）

> 2026-12-31 · [Space 0.2.0-beta.1](releases/v0.2.0-beta.1-release-readiness.md) 使用 KodaX 0.8.0-beta.1 (kodax/2 revision 13)。继承 ADR-114 异步 `run-status-index` 单一锁与 `temporary: true` 会话独立清理；`tool:before` 钩子扩展覆盖 `bash`、代码分析工具与只读挂载的外部原始源文件，见 [ADR-016](ADR/ADR-016-wiki-mount-read-isolation.md)。

> 2026-12-23 预发布：版本基线更新为 Space `0.2.0-alpha.4`（跳过 `0.2.0-alpha.3` 以对齐 KodaX `0.8.0-alpha.4`），锁定 npm Registry `@kodax-ai/kodax@0.8.0-alpha.4`（`kodax/2` revision 11，五平台原生组件），四个 workspace 与 lockfile 统一为 `0.2.0-alpha.4`。架构与运行时更新：`spaceHostToolLease` 透传 rev 11 可选 `serialScope`、`outputSchema` 与 `haltSerialScope`（Space 既有工具不主动声明 `serialScope` 以保持旧 Host 兼容）；`RuntimeHostAdapter` 在 `observeHost` 建立权威推送后直接复用 `HostDocument` 避免重复 `session.list`，`updateSessionSettings` 仅在 Provider 实际变化时同步 Wiki 挂载，`session-store` 经单例 `SessionManager` 复用 SDK `FileSessionStorage` 缓存；Shell 启动与 profile canary 探针通过 TTL 延至 10 分钟；Wiki 快照以 16 并发加 stat 校验 LRU 缓存（2 s racy-clean 余量）采集文件；打包阶段在 `afterPack` 中经 `scripts/consolidate-unpacked-deps.mjs` 合并 real-Node 与 ASRT 纯 JS 解包依赖并禁用 `asar.smartUnpack`，大幅减少 Windows 物理脚本文件数。最新正式版仍为 `v0.1.47`（KodaX `0.7.97`）。发布门见 [0.2.0-alpha.4 发布记录](releases/v0.2.0-alpha.4-release-readiness.md)；下方 `0.2.0-alpha.2` 及更早记录保留原语境。

> 2026-12-22 预发布：版本基线更新为 Space `0.2.0-alpha.2`（`0.2.0` 线第二个预发布），SDK 不变，仍为 npm Registry `@kodax-ai/kodax@0.8.0-alpha.3`（`kodax/2` revision 10），四个 workspace 与 lockfile 统一为 `0.2.0-alpha.2`。本版原样携带 `v0.2.0-alpha.1` 的架构与契约，只带入其后六个 Space 侧修复：Runtime 被替换（含 Runtime profile 直接替换 `runtimeId`）时清除已应答的权限请求与提问；向下读取中间消息期间，滚轮、键盘、触摸与滚动各路径都保持自动跟随关闭并在读入后恢复读者锚点；读者在读入期间到达最新行时保持跟随；Skill 动态上下文命令在进入自身进程组前被取消时按 PID 终止；Windows 打包探针按不区分大小写比较命令账号并读取含空格的账号名；刚打开的会话尚未跟随到最新行时打开的对话搜索，关闭后回到最新行。最新正式版仍为 `v0.1.47`（KodaX `0.7.97`）。发布门见 [0.2.0-alpha.2 发布记录](releases/v0.2.0-alpha.2-release-readiness.md)；下方 `0.2.0-alpha.1` 及更早记录保留原语境。

> 2026-12-21 预发布准备：版本基线更新为 Space `0.2.0-alpha.1` / npm Registry `@kodax-ai/kodax@0.8.0-alpha.3`（`kodax/2` revision 10，五平台原生组件），四个 workspace 与 lockfile 统一为 `0.2.0-alpha.1`；本版为 `0.2.0` 线首个预发布，最新正式版仍为 `v0.1.47`。架构变化：主链路全面迁移至公开 `@kodax-ai/kodax/client` v2 Host 协议并移除 v1 daemon 连接，Partner 统一收敛为 `session.policy.update` 预设（ADR-012），会话渲染合并为单条按 ID 衔接的连续 transcript（F152）；新增本地纯 Markdown 知识库子系统（F154 LLM Wiki，借由 `readOnlyRoots` / `temporary: true` 维护会话与隔离提取影子实现只读边界与原子撤销）；新增声明式 UI 扩展注册表与 `space_extension_propose` 借出工具（F155/F156 + TOCTOU 确认安装）；接入正交 `toolMode: 'script' | 'direct'`、原生视频输入魔数校验、自定义 Provider `api: 'responses'` 与 `models[].capabilityPreset`；接入 G01/G02 软暂停/恢复、人工接管（`handoff`）与 `background` 实时投影域（顶部状态条、Task Dock 与对话流 Spinner 共享 `backgroundShells` / `wake` 状态）；自定义 Provider 设置改为单列可展开行与双栏子视图，档位模型经 `provider.setModelTiers` 与 Host `config.update` 的 `providerModelTiers` 即时生效（外部 Agent 编辑表单仍在对应卡片正下方内联展开）；新增主进程自动化子系统（F097：数据根 `space/` 下的独立 SQLite、`automation.*` IPC、确定性 L0 探针与两阶段游标、经 v2 Host `session.create` / `session.policy.update` / `input.submit` 的幂等派发，以及 `space_automation_propose` / `space_automation_mark_quiet` 宿主工具）。应用内 `space_manual`（含新 `wiki` 与 `automations` 主题）与用户手册同步，SDK 自有 `kodax_manual` 不被覆盖。发布门见 [0.2.0-alpha.1 发布记录](releases/v0.2.0-alpha.1-release-readiness.md)；下方 `0.1.47` 及更早记录保留原语境。

> 2026-12-10 正式发布：版本基线更新为 Space `0.1.47` / npm Registry `@kodax-ai/kodax@0.7.97`（自 rc.11 的 SDK rc.11 升级到 0.7.97 正式版），四个 workspace 与 lockfile 统一版本。本版是 0.1.47 线的首个正式发布：rc.1 至 rc.11 的全部契约与修复随版发布，Space v0.1.47 / KodaX 0.7.97 成为最新的正式版组合，v0.1.46 / KodaX 0.7.96 转为历史版本。架构变化：自定义 Provider 的归属边界——SDK 在 `customProviders` 条目上新增可选的 `baseProvider`，官方端点的第二个 API Key 在协议与规范化 Base URL 匹配时继承内置服务商的模型列表、上下文与输出上限、推理设置、缓存能力、费率与线协议细节，不匹配时按普通自定义端点处理；继承的匹配与校验由 SDK 负责，Space 只承载该字段，并在 `provider.list` 里读取 SDK 解析出的模型列表（标记 `inheritedModels`，编辑表单时不把它固化为显式列表）。其余为 SDK 内部变化，不新增 Space 模块或 IPC：循环断路器与 `RUNAWAY_STREAM` 由 Runner 决定；KodaX 状态目录只匹配数据目录顶层，沙箱命令不能读取 `auth.json`、`mcp-tokens/` 与 `mcp-clients/`；Session 内工具列表保持稳定，压缩复用缓存前缀；Windows shell 以 `-EncodedCommand` 运行，多行 `cmd.exe` 命令在启动前拒绝。Space 不设置 `context.allowBackgroundShell` 与 `cacheAffinityKey`，也不创建 `temporary: true` 的会话。SDK 0.7.97 的三个未关闭项（SDK Issues 480–482）随版发布，见发布记录的保留边界。应用内 `space_manual` 与用户手册同步，SDK 自有 `kodax_manual` 不被覆盖。发布门见 [0.1.47 发布记录](releases/v0.1.47-release-readiness.md)；下方 rc.11 及更早的发布准备记录保留原语境。

> 2026-12-07 发布准备：版本基线更新为 Space `0.1.47-rc.11` / npm Registry `@kodax-ai/kodax@0.7.97-rc.11`（自 rc.10 的 SDK rc.10 升级）。架构变化（SDK ADR-104，SDK Issues 476–479）：Windows 宿主侧的原生辅助程序（Job 监督、SID 探测、进程辅助、文本绑定、提权 setup 辅助）改为就地运行安装目录里经哈希校验的 `kodax-windows-sandbox.exe`，Host 启动不再向 `%LOCALAPPDATA%\KodaXNativeArtifactsV3` 写入 host-only 副本；只有沙箱账户运行的副本仍写入该缓存目录，旧的 `host-only` 目录不再使用。失败归属不变：原因由 SDK 给出（`NativeArtifactError`，`retryable: false`，以 `[code]` 开头的四个稳定错误码），Host 启动把它作为 `daemon_startup_failed` 的 reason，沙箱 setup 把它作为 `code`。Space 仍只负责两件事：`RuntimeHostAdapter` 不在这四个错误码上花费自动重试（手动“重试启动”照旧可用），并把 `reason` 里的 Windows 路径（含空格）整体脱敏后投影给渲染层；渲染层的 `RuntimeStartupStatus` 与沙箱 setup 卡片按错误码选择本地化提示（`messages.ts` 中英），IPC schema 的 setup 失败原因新增 `native-missing`、`native-access-denied`、`native-cache-path`。启动顺序：Provider 凭据存储在启动边界初始化，旧版本凭据基线（`space-provider-upgrade`）总在渲染层的首次项目恢复之前判定。应用内 `space_manual` 的故障排查主题、软件更新一节与用户手册同步，SDK 自有 `kodax_manual` 不被覆盖。发布门见 [rc.11 发布记录](releases/v0.1.47-rc.11-release-readiness.md)；下方 rc.10 发布准备记录保留原语境。

> 2026-12-04 发布准备：版本基线更新为 Space `0.1.47-rc.10` / npm Registry `@kodax-ai/kodax@0.7.97-rc.10`（自 rc.7、rc.8、rc.9 的 SDK rc.7 升级）。架构变化：Auto 审查模型的默认值由 Host 统一提供（SDK Issue 469）——Host 读取 `config.json#autoMode.classifierModel` 与自己进程环境里的 `KODAX_AUTO_MODE_CLASSIFIER_MODEL`，Space 不再在 `RuntimeHostAdapter.updateSessionSettings` 里合并该默认值（`withMissingAutoModeDefaults`、`autoModeDefaultsResolver`、`loadKodaxAutoModeDefaults` 删除），`user-config.ts` 只保留 `loadKodaxUserDefaults` 对 `autoModeClassifierModel` 的上报。权限 owner 不变：哪些调用需要询问由 SDK 决定，“完全访问”现在只对删除重要文件夹询问，并直接写 `extensions/`、`integrations/`（ADR-092 收窄、ADR-091 修订）；Space 仍只负责投影 Runtime 的询问卡（`request.reason`、只放行本次调用）与模式说明文案（`messages.ts` 中英）。Session view 的凭据脱敏由 SDK 保留各类 id，很短的 API Key 不再把一条流式回复拆成多条。应用内 `space_manual` 的 `permissions`、`providers` 主题与用户手册同步，SDK 自有 `kodax_manual` 不被覆盖。发布门见 [rc.10 发布记录](releases/v0.1.47-rc.10-release-readiness.md)；下方 rc.9 发布准备记录保留原语境。

> 2026-12-02 发布准备：版本基线更新为 Space `0.1.47-rc.9`，SDK 不变（npm Registry `@kodax-ai/kodax@0.7.97-rc.7`）。架构变化：license 验签信任列表 `EMBEDDED_LICENSE_KEYS` 为 `kai-prod-2026-q3` 与 `kai-prod-2026-q4` 两把生产公钥，按信封 `kid` 选择；技能目录的打开与创建由主进程拥有（新 invoke 通道 `skill.openDirectory`，输入只含 `target` / `projectRoot`，`shell.openPath` 打开），项目目标与 `skill.install` 一样经 `projectStore.assertAllowed` 校验为已登记项目。

> 2026-12-01 发布准备：版本基线更新为 Space `0.1.47-rc.8`，SDK 不变（npm Registry `@kodax-ai/kodax@0.7.97-rc.7`）。架构变化：图片能力判定集中到主进程 `providers/model-images.ts` 的 `modelRejectsImageInput`（合并 Provider/Model 能力与 `@kodax-ai/kodax/media` 的 `getModelInputCapabilities`，mock 路由返回 `false`）。`session.send` 准入前检查它，拒绝时返回业务结果 `{ accepted: false, reason: 'image_input_unsupported', queueMode }`（`sessionSendRejectionReasonSchema` 新增枚举值）而非抛出 `HANDLER_ERROR`，渲染层随之移除临时气泡并恢复草稿与图片；`provider.modelContextWindow` 复用同一判定，凡 `session.send` 会拒收图片时都上报 `multimodalSupport: 'none'`。渲染层将 `ContextWindowIndicator`、`ModelEffortSelector` 与 `BottomBar` 共用的当前路由解析抽入 `shell/activeModelRoute.ts`（`useActiveModelRoute` / `useActiveModelRejectsImages`），附加上图片即提前提示且不阻塞发送。会话投影：`ambiguousSendFailurePatch` 把 `sendFailedAmbiguously` 同步写入历史实时尾部（`rememberHistoryLiveUsers`），避免已安装历史页的会话重新暴露未认领的失败发送；`projectProductConversation` 将 `status: 'failed'` 的排队行拆入按 `sentAt` 排序的 `settled` 列表与本地通知一同插入，并使本地通知也能插在 `queued_user` 行之前。发布门见 [rc.8 发布记录](releases/v0.1.47-rc.8-release-readiness.md)；下方 rc.7 发布准备记录保留原语境。

> 2026-12-01 发布准备：版本基线更新为 Space `0.1.47-rc.7` / npm Registry `@kodax-ai/kodax@0.7.97-rc.7`（自 rc.6 的 SDK rc.6 升级）。架构变化：权限卡的原因来源改为 Runtime 的 `request.reason`（最长 512 字符），仅当 Space 判定命令危险且 Runtime 未给出原因或扩展也在询问时沿用扩展的原因（`coder-daemon-projection.ts`、`PermissionModal`）；这些由 Runtime 发起的询问只放行本次调用，没有“始终允许”；Memory 与运行中的 Host 状态的文本工具写入在任何模式下被 SDK 拒绝（ADR-091/092）。Windows 沙箱：SDK 的 setup 后启动检查改在 COMSPEC 目录里运行并可能返回 `launch_probe_failed`，Space 把它映射为新的失败原因 `launch-failed`（`sandboxSetupFailureReasonSchema`、`sandbox-controller.ts`），诊断把 `0x8007010B`（沙箱账号打不开工作目录）单独命名（Issue 263）。A2A serving 不再决定 Host 是否启动（SDK ADR-093），失败显示在集成健康度并由 Host 自行重试，Space 侧无需改动。Chromium 渲染开关集中到 `window/rendering-guards.ts`（`chromiumRenderingGuards(platform)`）：Linux 与 Windows 都传入 `disable-backgrounding-occluded-windows`，Windows 另禁用 `CalculateNativeWinOcclusion`，macOS 保持默认（Issue 264）。发布文件名由 `electron-builder.yml` 统一为 `KodaX-Space-${version}-<system>-<cpu>`，`scripts/prepare-release-files.mjs`、`smoke-pack.mjs` 与打包后的自动更新检查同步；粘贴文件只涉及渲染进程（`BottomBar.tsx` 走既有 `attachLocalFiles`，来源 `clipboard`）。SDK `resolveToolTargetPath` 在 Windows 上展开路径中已有的 8.3 短名段，契约测试比对解析后的路径。发布门见 [rc.7 发布记录](releases/v0.1.47-rc.7-release-readiness.md)；下方 rc.6 发布准备记录保留原语境。

> 2026-11-30 发布准备：版本基线更新为 Space `0.1.47-rc.6`，SDK 不变（npm Registry `@kodax-ai/kodax@0.7.97-rc.6`）。架构变化限于渲染层：设置新增 `archived` 页（`SettingsPageId`，分组“任务”；`features/settings/ArchivedSettings.tsx` 与纯函数模型 `archivedItems.ts`），`LeftSidebar` 移除已归档分组与 `archivedProjectsExpanded` 折叠状态，`SidebarFooter` 新增常驻“已归档”入口（数量与提醒），入口与归档提示里的“查看”都派发窗口事件 `kodax-space.open-archived-settings`，由 `Shell` 打开该页；`Toast` 增加可选的单个操作按钮（`action: { label, run }`）；`usePinnedSessionsOutsideWindow` 泛化为 `useSessionsOutsideWindow`，置顶区与已归档页共用，按 id 用 `session.list { surface, sessionIds }` 补齐窗口外的任务。无新增 IPC 通道、存储字段或 SDK 变更（项目归档状态仍在 `projects.json`，任务归档标记仍在 `session-flags.json`）。对话流：`ActivitySpinner` 的 Run 标记成为时间线轨道的最后一个节点（`rail-node--live`），`activity-rail-end` 遮住其下的线，子 Agent 行去掉自己的竖线。侧栏底部栏（`SidebarFooter`）去掉品牌文字，`ArchivedEntry` 在前、Settings 在后，`SidebarFooter` 在布局效果里量出两项带标签时所需的宽度（同步读取时临时加 `.sidebar-footer--measure`），放不进内容盒时置 `data-labels="hidden"` 只显示图标，并用 `ResizeObserver` 在底栏、计数、提醒或语言变化时重新测量；`LeftSidebar` 的折叠项目汇总只统计未置顶任务（`listedSessions`），`SessionTree` 用 `summarizeAttention` 把首屏之外需要你处理的任务汇总到“展开显示 / 展示全部”旁的 `ProjectAttentionBadge`；标题栏品牌标题改为 13 px 半粗，“Space”用 `text-accent-ink`。发布门与验证状态见 [rc.6 发布记录](releases/v0.1.47-rc.6-release-readiness.md)。本版为预发布，稳定版仍是 Space v0.1.46 / KodaX 0.7.96；带日期的旧记录保留原语境。

> 2026-11-29 发布准备：版本基线更新为 Space `0.1.47-rc.5` / npm Registry `@kodax-ai/kodax@0.7.97-rc.6`（自 rc.4 的 SDK rc.4 升级，含 rc.5 与 rc.6 两个 SDK 版本）。架构变化：会话产出文件（F151）由 Electron main 的 `SessionOutputTracker`（`projects/session-output-files.ts`）在每次运行的开始与终态各做一次项目文件快照（path / size / mtime，复用项目文件遍历的忽略规则，上限 20000 个文件），比对结果按会话保存在 `<数据根>/space/session-output-files.json`，随会话删除；`ipc/push.ts` 的 `observeSessionEvents` 让 tracker 观察经校验的 `session.event`。新增只读 Invoke 通道 `session.outputFiles.list` 与推送事件 `session.outputFiles.changed`；渲染层“成果”视图的文件分组经 `OutputFileViewer` 复用 `FileViewer` 预览，工具栏的“用系统默认应用打开 / 在文件管理器中显示”走 `lib/openPath.ts` 现有的 `openFileWithSystem` / `revealPath`。被拒历史的恢复（SDK rc.5）：schema 透传 `failureDetail.historyRejected`，新增 Invoke 通道 `session.recover`（`{ sessionId } → { newSessionId, createdAt, title }`），main 调用 Runtime `sessions.recover` 并以 fork 已有的 `adoptDerivedSession` 登记派生会话，渲染层 `lib/recoverSession.ts` 切换过去；Space 从不自动恢复。SDK rc.6 的超大结果：`runtime-host-adapter.ts` 的 `runs.await` 遇到 `response_too_large` 时在同一连接上按 `runs.get` 的终态收尾，不重连；旧 Host 断连的 `invalid_frame` 分支保留（Issue 262）。自定义 Provider 配置新增可选 `imagePixelCap`（`providers/config.ts`、`user-config.ts`，schema `provider` 通道），SDK 按它和默认值缩小请求图片。打包边界（F150）：发布工作流的 build 与成品验收矩阵新增原生 `ubuntu-24.04-arm`（`build:linux:arm64`，产物目录 `linux-arm64-unpacked`），`better-sqlite3` 与 `node-pty` 在 `quay.io/pypa/manylinux_2_28_aarch64` 容器内重编译，`scripts/check-linux-glibc.mjs` 审计包内全部 ELF；arm64 客户端由 electron-updater 读取 `latest-linux-arm64.yml`，`updater.ts` 不变；`scripts/prepare-release-files.mjs` 把 arm64 的 AppImage、deb 与更新清单列为必需资产，见第 11 节与 15.2 节。SDK rc.5 / rc.6 的事实见 [能力台账](KODAX_CAPABILITY_LEDGER.md)。发布门与验证状态见 [rc.5 发布记录](releases/v0.1.47-rc.5-release-readiness.md)。本版为预发布，稳定版仍是 Space v0.1.46 / KodaX 0.7.96；带日期的旧记录保留原语境。

> 2026-11-28 发布准备：版本基线更新为 Space `0.1.47-rc.4` / npm Registry `@kodax-ai/kodax@0.7.97-rc.4`（自 rc.2 的 SDK rc.2 升级，含 rc.3 与 rc.4 两个 SDK 版本）。架构变化：Windows 命令沙箱 setup 不在 Electron main 内执行，改由 `sandbox-setup-process.ts` 拉起独立子进程（Electron 以 Node 模式运行内联 worker，导入 SDK 的 `./agent` 与 `./sandbox` 入口），主进程只串行化沙箱操作、映射失败原因并转发阶段；新增推送通道 `sandbox.setupProgress`，渲染层由 `sandboxSetupStore` 统一持有状态，设置页与启动卡片共用；卡片只提供入口（“现在设置”直接开始，“以后再说”之后不再提示，中途停止的 setup 以“完成设置”再次提供）。IPC 另新增 `shell.openFile`（文档/媒体扩展名白名单，见 [DD](DD.md)）。SDK rc.3（`mcp_call` 按注解执行、MCP 调用可取消、Windows 辅助程序不经 PowerShell、视频审阅）与 rc.4（整个 setup 只请求一次 UAC、10 分钟独立计时、稳定的 setup code 与阶段）的事实见 [能力台账](KODAX_CAPABILITY_LEDGER.md)。发布门与验证状态见 [rc.4 发布记录](releases/v0.1.47-rc.4-release-readiness.md)。本版为预发布，稳定版仍是 Space v0.1.46 / KodaX 0.7.96；带日期的旧记录保留原语境。

> 2026-11-21 发布准备：版本基线更新为 Space `0.1.47-beta.3` / npm Registry `@kodax-ai/kodax@0.7.97-beta.13`，四个 workspace 与 lockfile 统一版本。本预发布在 beta.2 之上将 SDK 精确固定到 beta.13 并要求 `actorSettlementConvergence` v3：每次 Stop 都到达最终结果，结算未持久化时 Run 以 `actor_settlement_not_persisted` 结束、失败详情带 Provider 原文 `failureDetail.detail` 行、Session 后台自愈期间拒发消息（composer 显示 `session_recovering`，Stop 提示“会话恢复中”而不再红色失败重试）；集成健康（MCP/Skills/扩展）改为每 2 秒的 Host 轻量查询，不再反复全量预检；Session ID 改用 UUIDv7，未命名会话以末 8 位标注；SA 模式退役（每个根 Run 走托管 Worker）。随发：侧栏未列出的位置也提示“需要你”的会话、新打开项目置顶、Settings 技能 ZIP 安装上限 32,768 文件且超限零写入（Issue 253）、Partner 产物文件链接按唯一最优候选打开且 `@`/文件列表跟随 `.gitignore`（`locate` 可无忽略重扫）、每个子 Agent 行显示自己的 ↑/↓ token、Run 标记稳定显示且跟随不因窗口失焦丢失。当前公共接口以 [beta.9 适配](releases/kodax-beta9-space-adaptation.md)、[beta.8 适配](releases/kodax-beta8-space-adaptation.md)与 [beta.7 适配](releases/kodax-beta7-space-adaptation.md)为准；发布门与验证状态见 [beta.3 发布记录](releases/v0.1.47-beta.3-release-readiness.md)。本版为预发布，稳定版仍是 Space v0.1.46 / KodaX 0.7.96；带日期的旧记录保留原语境，本轮不替换公开标签或安装包。beta.4 历史契约 v2 与 AGENTS.md 精确路径编辑不变。

> 2026-11-08 当前工作树：Registry SDK `0.7.97-beta.3`，见 [完整适配与验收](releases/kodax-beta3-space-adaptation.md)。工作模式仅首轮 Run 接纳前选择；历史定位与整轮操作按实际 Host 能力开放；规则片段保留独立来源。以下带日期的旧版本记录保持历史语境。

> 2026-11-05 工作树更新：SDK 已锁定正式 Registry `0.7.97-beta.2`，当前实现与验收以 [beta.2 接入记录](releases/kodax-beta2-space-adaptation.md) 为准；下列 alpha.4/beta.1 基线是已发布版本记录，本轮不替换公开标签或安装包。Workflow 作为用户显式单次功能，不再提供保存、修改等管理。

> 更新日期：2026-11-04。版本基线为 Space `0.1.47-alpha.4` / npm Registry `@kodax-ai/kodax@0.7.97-beta.1`。本版为预发布，稳定版仍是 Space v0.1.46 / KodaX 0.7.96；发布门与验证状态见 [alpha.4 发布记录](releases/v0.1.47-alpha.4-release-readiness.md)，SDK 接缝和外部验证限制单独保留。
> 当前公共接口以 [beta.1 接入](releases/kodax-0.7.97-beta.1-integration.md)、[完整验收](releases/kodax-beta1-full-acceptance.md)和[补审修复](releases/kodax-beta1-claude-followup.md)为准。带日期的旧版本设计保留历史语境。

Coder 与 Partner 通过 RuntimeHostAdapter 使用 SDK 公开 Product 输入、observeView、历史分页/搜索、statistics 与 lifecycle 契约。当前 view 与历史窗口独立，Main/Renderer 不从普通正文 delta 或 journal/replay 重建第二份聊天。普通 Coder 草稿在首个有效输入保存后持久化；侧栏使用真实消息时间，历史空记录只读确认后隐藏。Space 手册入口为 `space_manual`，内建 `kodax_manual` 保留 SDK/CLI 机制。

SDK 与 Host 分别校验 `productClient:1`、`sessionDrafts:1`、`sandboxRuntime:11`、`runtimeAutoModeGuardrail:6`、`sharedSessionSettings:2` 和 `effectiveConfig:1` 等所需契约；Host 还校验 `providerCredentialBroker:2`，不能以版本号代替能力检查。Windows native bundle 整体解包并校验 manifest hash，沙箱设置需用户显式触发（启动卡片只提供入口，setup 在独立子进程中运行，主窗口不阻塞）；保留已有凭据、权限和退出恢复；Partner 经同一共享 Host 使用 Agent 模式、消费时业务绑定和正常 shell/write/子 Agent 能力。可选 Artifact 包尚未发布，不把底层渲染支持当成新增桌面 PPT 能力。

共享 Session 目录以实际 Host 为唯一 writer；`default` / `coder` 是连接 profile，不是两个独立 writer 域。SDK 负责发现、认证和安全替换 owner。新建 Host 使用交互式生命周期；已有同安装兼容 Host 保留其 persistent/service 生命周期。Space 连接失败保持可见并自动恢复所选 SDK view，不能从本地正文文件拼造历史。

## 0. 中文导读

KodaX Space 不是新 agent，而是**复用 KodaX 内核的 Electron 桌面客户端**。架构 7 条核心判断：

1. **进程模型** = Electron main / preload / renderer + SDK 共享 Runtime Host。真实 Coder 与 Partner 使用同一 Host owner；Main 提供可信凭据、产品工具与授权绑定，不创建第二个 Session writer。
2. **与 KodaX 的边界** = SDK 公共 Product Client / Runtime 契约，不通过 ACP。Coder 默认 Coding，可在 Host 安全空闲时选择 Agent / 实验性 Script；Partner 使用 Agent 注入，保留正常 shell/write/子 Agent 能力。Renderer 仅通过 Space 的类型化 IPC 访问 Main。
3. **Shell 选择** = Electron。理由见 [ADR-001](ADR/ADR-001-shell-electron.md)（含 OpenCode 反向迁移实证）。
4. **Native 集成** = 仅在 profile 证明 JS/Worker 路径存在实质热瓶颈时引入 NAPI-RS；历史 native-helper 提案已移入 watchlist。见 [ADR-002](ADR/ADR-002-rust-integration-napi.md)。
5. **面板模型** = 双面板（Code / Partner）+ Quick Ask popover。无独立 Chat 面板。见 [ADR-004](ADR/ADR-004-panel-model.md)。
6. **数据持久层** = SDK 拥有 canonical Session、输入、配置与权限受限的 auth.json；Space 保留界面偏好、产品材料与明确的用户恢复副本。Quick Ask 使用临时 SDK Session，确认 promotion 后原 Session 转为正式会话，不复制消息另造一份。
7. **CLI ↔ Space session 协同** = 经共享 Host 的认证、当前 view、独立历史窗口与版本化设置协同；handoff 仅用于显式上下文连续性。历史/原文读取使用 SDK 项目身份和修订，不读取 Renderer 任意 outputPath。

**ACP 在 KodaX 生态的定位**：KodaX 内核继续维护 ACP server，服务**第三方 host**（Zed / Claude Code Desktop / 未来 IDE）。Space 是 KodaX 的 first-party UI，**不通过 ACP 接 KodaX**。

---

## 1. 系统总览

### 1.1 全景图

下图保留 `v0.1.33` F121 的历史拓扑；当前 Coder/Partner 的共享 Host 和输出以本页版本基线及 ADR-010 为准；`v0.1.31` 的双 surface inline owner 仅作为历史兼容基线保留。

```text
┌──────────────────────────────────────────────────────────────────┐
│  KodaX Space (Electron app)                                       │
│                                                                   │
│  ┌──────────────────────┐    ┌──────────────────────────────────┐ │
│  │ Renderer (React)     │◄──►│ Main (Node)                      │ │
│  │  • UI / state        │    │  • BrowserWindow / OS API        │ │
│  │  • Monaco / xterm    │    │  • IPC handlers (zod-validated)  │ │
│  │  • Zustand store     │    │  • SurfaceRuntimeRouter:         │ │
│  │  • 仅 import KodaX   │    │     - CoderDaemonAdapter         │ │
│  │    类型 + 常量       │    │     - PartnerInlineAdapter       │ │
│  └──────────────────────┘    │  • Space policy/audit/artifacts  │ │
│            ▲                 │  • credential/host-tool bridges  │ │
│            │ Electron IPC    │  • Native modules only by profile│ │
│            │ (contextBridge) │                                  │ │
│            ▼                 │                                  │ │
│  │ Preload (sandbox)    │    │  • Credentials / manual update        │ │
│  └──────────────────────┘    └────────────┬─────────────────────┘ │
└──────────────────────────────────────────┬─┴─────────────────────┘
                                           │ local authenticated Runtime transport
                                           ▼
                                  ┌──────────────────────┐
                                  │ KodaX Runtime daemon │ ← CLI / IDE clients
                                  │ Coder owner/profile  │
                                  └──────────┬───────────┘
                                             ▼
                                      LLM / Coder MCP

Space main separately owns Partner inline Runtime, Partner tools/MCP,
Space Artifact/Control handlers, credential broker, BrowserWindow and OS integration.
```

### 1.2 三条不可破坏约束

1. **No-LLM-in-renderer**：renderer 进程绝不直接调 LLM SDK 或任何 KodaX runtime；renderer 只 import 类型/常量
2. **No-tool-execution-in-renderer**：工具只在受信任的 Coder daemon 或 Space main（Partner/Space host tool）执行
3. **No-duplicate-session-truth**：Coder 与 Partner 的 live truth 只在共享 Host。session 持久化仍由 KodaX 内核负责，Space 仅追加 UI 偏好与 Space-owned data

---

## 2. 进程模型

### 2.1 进程列表

| 进程                 | 角色                   | 持久                  | 内含                                                          |
| -------------------- | ---------------------- | --------------------- | ------------------------------------------------------------- |
| `space-main`         | Electron main（Node）  | 应用/Windows 托盘周期 | IPC、Coder/Partner Product Client、Space host tools、后台托盘 |
| `space-preload`      | Electron preload       | 每窗口                | 安全桥（contextBridge）                                       |
| `space-renderer`     | React UI               | 每窗口                | UI only，无 KodaX runtime                                     |
| `quick-ask-window`   | 独立 BrowserWindow     | 按需                  | Quick Ask renderer；Coder session 由 daemon 拥有              |
| KodaX Runtime daemon | Coder Runtime owner    | profile 周期          | Coder session/run/live truth；供 Space/CLI/IDE 共享           |
| MCP server children  | MCP server             | owner 按需 spawn      | Coder 由 daemon 管；Partner/Space residual 由 main 管         |
| Repointel daemon     | 系统级（用户提前安装） | 系统周期              | KodaX 内核已通过 loopback HTTP 接，Space 无关                 |

### 2.2 关键差别（与 sidecar+ACP 模型对比）

- **没有独立 kodax-acp 子进程**——F121 的 Coder daemon 使用 KodaX Runtime transport；Partner owner 仍处于 Electron main 信任边界
- **没有 stdio + ACP 协议层**——main 通过公开 Runtime facade 接入 daemon；renderer 仍只看 Space zod IPC
- **MCP lifecycle 按 surface 单 owner**——Coder children 由 daemon 管；Partner/Space-owned residual 才由 Space MCP Manager 管
- **Repointel daemon 是独立系统服务**——KodaX 内核连接它，Space 透过 KodaX 看其状态
- **Windows 可配置关闭行为仍由 main 决策**——F140 在可用托盘下把用户关闭串行为 ask/minimize-to-tray/quit-completely；BrowserWindow/renderer 按窗口周期释放，Electron main 作为可见托盘 owner 继续持有 Runtime client。`v0.1.33` 没有独立 tray helper，因此不声称关闭窗口后 main 也已退出

### 2.3 Electron 安全基线

| 项                            | 值                                                          |
| ----------------------------- | ----------------------------------------------------------- |
| `contextIsolation`            | `true`                                                      |
| `nodeIntegration`             | `false`                                                     |
| `sandbox` (renderer)          | `true`                                                      |
| `webSecurity`                 | `true`                                                      |
| `allowRunningInsecureContent` | `false`                                                     |
| 远程模块                      | 关闭                                                        |
| CSP（renderer）               | `default-src 'self'; script-src 'self'; connect-src 'self'` |
| preload                       | 仅暴露白名单 IPC channel                                    |

---

## 3. 仓库结构

```
KodaX-Space/
├── apps/
│   └── desktop/
│       ├── electron/                ← Electron main + preload
│       │   ├── main.ts              ← BrowserWindow, lifecycle
│       │   ├── preload.ts           ← contextBridge
│       │   ├── kodax/runtime-host-adapter.ts ← inline Runtime owner、能力快照、runId/abort、回滚选择
│       │   ├── kodax/host.ts        ← Space session registry 与兼容投影
│       │   ├── skill/space-builtins.ts ← Space builtin 注册、路径解析与启动隔离
│       │   ├── ipc/                 ← zod-validated IPC handlers
│       │   │   ├── session.ts
│       │   │   ├── permission.ts
│       │   │   ├── mcp.ts
│       │   │   └── provider.ts
│       │   ├── providers/provider-storage.ts← SDK auth.json + legacy migration
│       │   ├── auto-update.ts
│       │   └── menus.ts
│       └── renderer/                ← React renderer
│           ├── main.tsx
│           ├── App.tsx
│           ├── features/
│           │   ├── session/         ← Coder 对话/消息/工具视图
│           │   ├── partner/         ← 已发布 Partner workbench/surface
│           │   ├── quick-ask/       ← 已发布 Quick Ask popover
│           │   ├── permission/
│           │   ├── provider/
│           │   ├── mcp/
│           │   ├── repointel/
│           │   ├── session/
│           │   └── terminal/
│           ├── components/
│           ├── stores/              ← Zustand
│           └── theme/
├── packages/
│   ├── space-ipc-schema/            ← zod schemas (renderer↔main 通信契约)
│   └── space-ui-kit/                ← design system
├── resources/
│   ├── builtin-skills/               ← 生成的可再分发 builtin 快照
│   ├── builtin-skill-patches/        ← Space 审查补丁
│   ├── builtin-skills.sources.json   ← 上游/许可声明
│   └── builtin-skills.lock.json      ← revision + 逐文件完整性
├── scripts/
└── docs/
    ├── PRD.md
    ├── HLD.md   ← 本文档
    └── ADR/
```

---

## 4. KodaX 集成

### 4.1 Runtime Host Adapter

```typescript
import path from 'node:path';
import { createKodaXRuntime, type KodaXRuntime } from '@kodax-ai/kodax/runtime';

const runtime: KodaXRuntime = await createKodaXRuntime({
  mode: 'embedded',
  isolation: 'inline', // v0.1.31 migration baseline
  sessionsDir: path.join(profileRoot, 'sessions'),
  clientInfo: { name: 'kodax-space', version: SPACE_VERSION },
  capabilities: {
    richEvents: true,
    permissionPrompts: true,
    commandCatalog: true,
    skillCatalog: true,
    artifactUpload: true,
    contextDiagnostics: true,
  },
});
```

`RuntimeHostAdapter` wraps the public facade and presents a bounded Space-owned compatibility surface. The corrected `v0.1.33` release coordinates:

- Coder daemon initialization/identity, capability validation, subscription readiness and detach-only close;
- Coder session/run/live projection, transcript, compact, fork, rewind, queue and shared settings routes;
- Runtime interaction, Workflow read/control, catalog/MCP and configured Agent Actor/Turn services;
- compaction v3 durability, revision-bound transcript paging/search, root/child history ownership,
  privacy-safe root context-budget snapshots, and Provider usage/cache diagnostics;
- mailbox-driven model coordination while Space keeps Actor progress on the UI/SDK telemetry path;
- Partner inline initialization plus the customer-selectable, restart-bound Coder Daemon/Embedded
  owner boundary.

The adapter does **not** claim every public Runtime service as a migrated Space route. For Coder, Runtime owns sessions/runs/settings/interactions, Workflow observation/control, catalog discovery, MCP tool discovery/reload, and configured External Agent Actor/Turns. Space remains authoritative for renderer projection, Partner tools/profile/policy, MCP process lifecycle/logs, Workflow library/start/admin, artifacts, and the Reference Agent executor-plane store. These residual paths are reported as host providers, not Runtime-native support.

The published `v0.1.33` default attaches Coder to the profile daemon and keeps Partner inline
because Partner injects process-local tools, profiles, callbacks and policy. F141 exposes only the
closed `daemon | embedded` Coder choice. It closes a main-process admission boundary, drains
already-entered Runtime operations, blocks ManagedSession, running/paused Workflow, non-terminal
External Agent, permission/AskUser and queued work, converts owner policy, persists the preference,
and restarts. Startup delegates a persisted daemon preference plus inline policy to the SDK's
atomic daemon-enable reconciliation before Runtime connection. Only a provably abandoned inline
owner is recovered; active, unreadable, legacy-kind, daemon-kind, or unverifiable owners fail closed. Missing required Coder
capability never creates a hidden owner, and no arbitrary Runtime endpoint, mixed-owner preference,
or live failover is added.

On Windows, F136 keeps the adapter connection in the lightweight Electron main
process after the last BrowserWindow is destroyed. Tray activation recreates a
window against the same main-process services. **Quit Space, keep Runtime**
performs detach-only close; **Complete exit** inspects daemon management,
disconnects Space, and invokes the published CLI stop path only when Runtime's
idle/no-peer safety gate allows it. A same-version stale daemon may be replaced
through the same fail-closed gate. Tray creation failure restores ordinary
quit-on-close behavior so no invisible owner remains.

### 4.2 Session and run lifecycle

```typescript
await runtimeHostAdapter.ensureSession({
  sessionId,
  projectRoot,
  surface,
  ephemeral,
});

const run = await runtimeHostAdapter.startManagedRun({
  sessionId,
  prompt: userPrompt,
  mode: 'managed_task',
  permissionBroker: 'client',
  options: effectiveSpaceOptions, // existing Partner/permission/events callbacks
});

const outcome = await run.result;
```

Coder rich events are reduced into one bounded main-process live projection and pushed through Space IPC with cursor/gap recovery; the renderer never consumes the raw Runtime stream. Partner retains the existing callback translator. Both paths normalize completion/failure/cancellation into one terminal UI outcome.

Permission and AskUser queues remain durable across Session switches, but renderer presentation is
Session-scoped: foreground modals select only the active Session's requests. Sidebar attention is a
separate projection that prioritizes the current Session and then every background Session waiting
for a human before applying the bounded list cap. `awaiting_user` outranks transient run/error frames,
and answering one request never consumes another Session's queue entry.

Session transcript persistence remains KodaX-owned. Before large compaction evicts raw context, compaction v3 durably commits the exact lineage; the canonical producer checkpoint bytes, recovery guidance, first-kept pointer, and post-compact attachments remain on one active path, while legacy suffix-free checkpoints remain readable. Space consumes revision-bound pages/chunks/search and never lets child or live-only state replace the root transcript projection. Model `wait_agent` and SDK `runtime.agents.wait()` deliberately have different semantics: the first waits for mailbox/user/interruption/timeout control signals, while the second remains event telemetry for UI and diagnostics.

Context pressure and cumulative usage deliberately use separate derived stores:

- `tokensBySession` holds only the accepted root-context count/revision used by the context gauge.
- `contextBudgetBySession` holds the latest matching root `context_budget_snapshot`. The IPC payload
  contains category counts and policy facts, never prompt/message/tool bodies.
- `sessionTokenUsageBySession` sums Provider-reported physical calls attributed to the Session,
  including child Agents. On 0.7.77, completed `provider_cache_diagnostic` events are authoritative
  and deduplicated by request ID; `iteration_end.usage` is only the legacy/mock fallback before
  diagnostics activate. Cache-read and cache-write values remain input subsets.
- `providerCacheDiagnosticBySession` holds only the latest completed root diagnostic with bounded
  request identity hashes, counts, Provider/Model facts, and usage.

The effective context denominator is the final automatic-compaction threshold carried with the
resolved model-policy snapshot. Provider root token count is authoritative; a context-budget
fallback subtracts reserved response capacity because that capacity is not active input. Model
maximum context remains a separate capability fact. Cumulative usage is locally persisted across a
renderer restart and deleted with its Session; it is a UI continuity cache, not a Provider billing
ledger.

Space stores UI preferences, compatibility projections/caches, Space-only session settings, Partner artifacts/KB/deliveries/policy records, and correlation metadata only where those are explicitly Space responsibilities.

### 4.3 Runtime failure and degradation

| Failure                                 | Handling                                                                                                                                                                                                                                                                                     |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Missing Runtime capability              | Fail closed; hide/disable the action and expose a redacted reason in capability health/diagnostics.                                                                                                                                                                                          |
| LLM/provider network error              | KodaX owns retry/recovery semantics; Space renders structured state/action.                                                                                                                                                                                                                  |
| Invalid MCP/A2A/Extension configuration | Space reports the SDK/Runtime validation error and identifies the authoritative split file without deleting, rewriting, or silently resetting user configuration. The user repairs or migrates the named file; inbound A2A authority changes may still require the Runtime owner to restart. |
| Coder daemon unavailable                | Fail Coder closed with a redacted diagnostic; never silently replay or downgrade accepted work to inline.                                                                                                                                                                                    |
| Main process crash                      | On restart, recover KodaX sessions and Space-owned durable stores, then reconcile persisted Coder mode with owner policy before Runtime connection; do not claim cross-process Workflow replay.                                                                                              |
| Long-session/context pressure           | Consume Runtime context-budget/compaction events; measure against the final effective threshold and do not add a second policy.                                                                                                                                                              |
| Missing Provider usage fields           | Show unavailable cache/usage categories as unknown; never estimate billing or merge diagnostic duplicates.                                                                                                                                                                                   |
| Stale same-version daemon               | Inspect advertised capabilities; retire and reconnect only when no work, pending interaction, or other client remains.                                                                                                                                                                       |
| Windows tray unavailable                | Route last-window close through the same complete-exit gate; daemon stop must be confirmed or a visible Space surface is restored.                                                                                                                                                           |
| macOS Cmd+Q / Linux last-window exit    | Close Coder admission, block on active work/other clients, then stop daemon; stop failure relaunches Space instead of leaving an invisible daemon.                                                                                                                                           |
| Space crash / SIGKILL                   | A Space-started daemon advertising `daemonOrphanExit:1` waits 30 seconds after the last client disconnects, preserves active work/other clients, and self-stops once idle.                                                                                                                   |

### 4.4 ACP 与 Space 的关系

**Space 不用 ACP**。KodaX 内核的 ACP server (`src/acp_server.ts`) 继续维护，但服务对象是：

- Zed editor
- Claude Code Desktop
- 未来其他第三方 IDE / 桌面 host

KodaX ACP 演进（如新增 notification / endpoint）对 Space **没有直接影响**——Space 是 SDK 消费者，跟 SDK 走，不跟 ACP 走。

---

## 5. 复用 KodaX SDK

### 5.1 包级用法

| Public export             | Main 进程                                                                                  | Renderer                        |
| ------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------- |
| `@kodax-ai/kodax/runtime` | ✅ F116 长期 host boundary                                                                 | ❌                              |
| `@kodax-ai/kodax/coding`  | ✅ Space-owned tools/profile integration and compatibility bridge                          | 仅类型，且应尽量经 Space schema |
| `@kodax-ai/kodax/agent`   | ✅ Agent/Profile/External Agent public contracts                                           | 仅安全 DTO 类型                 |
| `@kodax-ai/kodax/llm`     | ✅ provider/capability utilities                                                           | 仅安全类型/静态 metadata        |
| `@kodax-ai/kodax/skills`  | ✅ daemon-first Coder discovery；install/invoke 与 Partner residual 留 Space host provider | ❌ runtime                      |
| `@kodax-ai/kodax/mcp`     | ✅ Coder tool discovery/reload 同步 daemon；进程/日志与 Partner residual 留 main           | ❌                              |
| `@kodax-ai/kodax/session` | ✅ persisted-session utilities where Runtime lacks an equivalent                           | ❌                              |
| `@kodax-ai/kodax/repl`    | ✅ audited public explicit-Skill preparation/lifecycle helpers only                        | ❌                              |

Space pins the root package and uses its documented public subpath exports. Internal workspace-package paths and generated chunk filenames are not contracts.

### 5.2 SDK 拉入方式

- **Release/CI**：exact `@kodax-ai/kodax` dependency and lockfile; normal releases require the Registry. Pre-release validation may use a repository-vendored, versioned tgz pinned by lockfile SRI, but only through the explicit local-test packaging entry point. Packaging verifies the locked physical package and required Worker/native sidecars.
- **同仓开发**：`npm run link:kodax` links the adjacent checkout temporarily (`KODAX_REPO` selects another checkout); release checks must prove no source link remains.
- **Contract policy**：capability negotiation and compatibility probes determine support. Version comparisons may select compatibility code but may not invent a capability.

### 5.3 CI 不变量

允许：

- ✅ `space-main` imports documented `@kodax-ai/kodax/*` public exports
- ✅ `space-renderer` imports only erased types or explicitly reviewed static metadata; preferred UI contracts come from `space-ipc-schema`

禁止：

- ❌ `space-renderer` 的 bundle 含 `@anthropic-ai/sdk` / `openai` / 任何 LLM SDK runtime
- ❌ `space-renderer` bundle contains Runtime/KodaXClient/tool execution code
- ❌ Space 任意进程含 KodaX 内部 coding tool 实现的 fork

CI 加 `depcheck` + `ts-prune` + 自定义 ESLint 规则（`no-restricted-imports`）阻断。

---

## 6. MCP / Connector / Skill / 扩展生态

### 6.1 MCP

KodaX 生态已有 MCP 能力。`v0.1.33` 按公开服务拆分所有权：Coder 的 tool discovery 与 reload 同步 daemon；Space MCP Manager 继续管理 server 子进程、状态和日志，并服务 Partner/明确 residual。Space 的角色：

- UI 层提供 MCP server 列表、启停开关、`.mcpb` 一键安装
- 用户配置读写 `~/.kodax/integrations/mcp.json`（严格 `version: 1` + `servers`），与 CLI/REPL/SDK 共享；项目兼容层使用 `<project>/.kodax/integrations/mcp.json`，项目同名 server 覆盖用户声明
- 旧 `config.json#mcpServers` 只由 SDK reader 作只读迁移回退；首次 SDK CRUD 会把旧条目 staged 到独立文件，新代码不再手写根配置
- Settings 通过受校验 IPC 调用 SDK migration plan/apply；apply 固定 `cleanupLegacy: false`，只创建缺失文件，之后走既有 MCP reload/Extension runtime invalidation 边界
- server start/stop/logs 继续由 Space main 管理；Coder `tools/reload` 优先走 daemon，并在不可用时保持明确的 host-provider/failure 语义

### 6.2 `.mcpb` Desktop Extension

`.mcpb` 安装/文件关联/拖放已发布。Space main 验证 manifest、解包边界和注册状态，renderer 仅显示脱敏结果。兼容性以 fixture/smoke 证明为准，不宣称所有第三方包 100% 可用。

### 6.3 SDK filesystem Extensions 与 A2A

- `~/.kodax/integrations/extensions.json` 是严格 `version: 1` + `paths` 文档。Space 通过 SDK reader 合并默认 `~/.kodax/extensions` discovery 与受管理 paths，再按 entrypoint 去重；加载进程内代码仍受 `KODAX_SPACE_ENABLE_SDK_EXTENSIONS=1` 显式 opt-in 约束。
- `~/.kodax/integrations/a2a.json` 是 Runtime-owned A2A 配置。Space 只消费 daemon 的版本化 registration/dispatchability 与 Actor/Turn 投影，不复制 A2A migration/auth/resource-server owner。
- Settings 会展示同一 SDK dry-run plan 并提供迁移按钮；`kodax integrations migrate` / `--apply` 是等价 CLI 路径。两者都不会覆盖已有目标，Space 也不会自动清理旧字段；`--cleanup-legacy` 只能在新文件验证后显式执行。

### 6.4 Connector foundation（F096）

> 2026-11-29：F096 已移出路线图。连接器已交付（PF002、PF004–PF006），F153（`v1.1.0`，原 `v0.2.12`）把同一连接器目录开放给 Coder，与 MCP 并列。本节保留为设计约束。

Connector 不是 “OAuth-flavored MCP” 的同义词。F096 定义 provider-specific adapter + shared catalog/auth/read snapshot/provenance/revocation boundary：

- token/credential 只进 OS credential store；renderer/model/KB/log 不接触 secret；
- OAuth/device/callback flow 由 main 受信任边界处理；
- read snapshot 是 immutable/cited source；refresh 产生新版本；
- Connector `v1` 不开放 send/comment/merge/PR 等写动作；
- MCP、browser、Connector 可以互补，但三者拥有不同 lifecycle/permission/audit contract。

### 6.5 Skill

Skill 继续通过 KodaX public Skill API 与 Space compatibility bridge 管理；F116 不迁移 Runtime catalog：

- Skill 发现路径：`~/.kodax/skills/`、`<project>/.kodax/skills/`、Space 内置；用户/项目同名项保持 KodaX 既有优先级，不修改安装包内容
- UI 提供 Skill 浏览器和安装入口；目录发现/调用保持现有 public Skill bridge
- 显式 `/<skill>` 或 query 中段 `/skill:<name>` 执行只走一次幂等 `session.send`：Renderer 沿普通发送路径原样提交用户文本与附件，不解析、重建或附带第二份 Skill 意图。Electron main 在同一 admission 内用可信 registry 识别 Skill，保留 token 后的原始参数后缀，执行启动钩子并把结构化 `skillInvocation` 交给 Runtime。Renderer 不接收展开正文、工具策略、路径或 hook 命令；忙碌 Session、未知的明确 Skill 和 fork-context Skill 均事实性拒绝，不降级成普通文本
- 自然语言触发逻辑在 KodaX；Space 在触发后显示 `skill-active` 标签
- F135 把 `frontend-slides` 等 Space builtin 作为 Space-owned plugin root 注册，并在 UI 中映射为 `builtin`。资源位于安装包 `resources/builtin-skills` 而非 `app.asar`，使 Python/Node/shell/二进制资产获得普通文件系统路径；启动注册 best-effort，单个 builtin 故障不会阻止应用启动；Coder daemon 模式下，Space-owned builtin 目录与 Runtime 目录按名称合并并由 Space builtin 优先去重
- builtin 来源由上游 Git revision、许可哈希、Space 补丁和逐文件 SHA-256 lock 固定；同步拒绝许可漂移、symlink、secret/dynamic shell 风险和 release 中的 `installed:` 临时 revision，package smoke 要求文件集与字节完全一致
- 本地 `pdf`/`pptx`/`xlsx`/`docx` skill 的当前许可不允许再分发，因此不进入 Space builtin；文件预览/现有 Office writer 与是否分发同名 skill 是独立能力

Space 将 plugin-root 内容标成 `builtin` 只是产品来源分类，不降低信任边界：权限、
工具副作用和可执行脚本仍按第三方 Skill 的保守策略处理。完整维护流程见
[BUILTIN_SKILLS.md](BUILTIN_SKILLS.md)。

Runtime catalog 与 Extension reload 继续按 Coder daemon、Partner embedded 和 Space residual owner 分离；不能因 public facade 存在就宣称已经统一迁移。

---

## 7. 文件系统抽象

### 7.1 Project 模型

```typescript
type Project = {
  rootPath: string;
  isGit: boolean;
  gitBranch?: string;
  recentSessionsIds: string[];
  pinnedFiles?: string[];
};
```

存储：`~/.kodax/space/projects.json`（Space 独占）。

### 7.2 文件读取与 diff

- Main 用 `fs.promises.readFile` 读文件给 renderer 做 diff 展示
- Renderer 永不直接 `fs`（contextIsolation）
- 写文件由 KodaX 内核 `write` / `edit` tool 完成，受 permission 守护

### 7.3 路径安全

- Renderer 显示的文件读取限定在 `Project.rootPath` 子树（main 侧防 path traversal）
- 拖拽外部文件要求二次确认才注入 session
- Workspace/worktree isolation 不是当前承诺，也不等同安全 sandbox；只有独立 feature/threat model 通过 reopen gate 后才实现。

### 7.4 文档与原生工具执行

- F137/F129 的解析、Office render/recalculation 和 OCR 不占用 Electron main：纯 JS 解析走
  有 heap/输入/时间限制的 Worker，原生 adapter 走 job-scoped 子进程、私有 staging/profile、
  禁宏/链接更新、取消和整树清理。
- 该基线用于先完成功能和故障隔离，不宣称 OS 层文件系统/网络/进程/native-resource
  containment，也不因缺少 OS backend 禁用已经通过功能/保真测试的 adapter。
- F138 在 `post-v1.x`（原 `post-v0.5.x`）以可替换 backend 增加平台强制隔离；可复用 KodaX 0.7.78
  的公开 command-sandbox facade，但文档 staging、凭据、native-resource、打包和平台验收
  仍由 Space 持有，也不回溯改变 Document Job、Presentation Project 或 Delivery 契约。

---

## 8. 权限与审计

### 8.1 三层权限

1. **KodaX 内核层**（Auto[LLM] classifier、Auto[Rules]、Accept-edits fallback 与权限 grant）
2. **Space UI 层**（弹窗与录入；F121 的 Coder `Always allow` 仅回传 Runtime 给出的不透明精确 grant suggestion，绝不由 UI 扩大工具或 shell 范围；Partner 同样通过共享 Host 的权限与业务绑定）
3. **Credentials**: Provider API keys use SDK permission-protected plaintext auth.json with atomic CAS; Main brokers scoped access. Legacy migration and remaining connectors retain OS-protected storage.

唯一真理面在 KodaX。Space 是显示器 + 录入器。

### 8.2 静态危险操作边界（非 Auto[LLM] 决策路径）

Space 的静态检测仅用于 `accept-edits`、未安装 Auto guardrail 的 fallback 和其他由本地 broker
拥有决策权的路径。成功安装 Auto guardrail 后，KodaX 先完成工具裁决；Space 不得再用下列
模式覆盖合法的 LLM `allow`，只负责展示并录入 KodaX 明确发出的 `ask`：

- `rm -rf` / `rmdir /S` 任何变体
- `git push --force` / `git push -f`
- `git reset --hard` 到远程同步分支
- `chmod 777` / `chmod -R`
- 任何越过项目根的写
- 任何对 `~/.kodax/` / `~/.aws/` / `~/.ssh/` 的写

### 8.3 审计

- KodaX 内核已写 `~/.kodax/sessions/<id>.jsonl`（含 tool calls）
- Space 不另写；提供 GUI 检索视图
- Long-term enterprise: any syslog/SIEM forwarder requires a separate privacy/redaction/tenant policy and consumes bounded Runtime/audit events.

---

## 9. UI 架构

### 9.1 Renderer 技术栈

| 选择                  | 理由                                                         |
| --------------------- | ------------------------------------------------------------ |
| React 19 + TypeScript | 当前 renderer 与 UI kit 基线；KodaX REPL 也使用 React 19/Ink |
| Vite                  | HMR 快                                                       |
| Zustand               | 轻量 store                                                   |
| Tailwind + shadcn/ui  | 主题与组件库                                                 |
| Monaco Editor         | diff + 只读浏览（非主编辑工作流）                            |
| xterm.js + node-pty   | 内置终端                                                     |
| Mermaid / Recharts    | session lineage 图、token 仪表盘                             |

### 9.2 State 模型

```typescript
type RootState = {
  app:        { theme, locale, version, updateAvailable };
  providers:  Record<ProviderId, ProviderState>;
  projects:   Project[];
  sessions:   Record<SessionId, SessionState>;
  activeSessionId: SessionId | null;
  mcp:        { servers: McpServerState[], extensions: McpbExtension[] };
  repointel:  { mode, engine, transport, daemonStatus, traceEnabled };
  permissions:{ history: PermissionRecord[], rules: PermissionRule[] };
  workBudget: { used, cap } per session;
};
```

事件来源：

- KodaX 事件（`KodaXEvents`）→ main 转发 IPC `session-event` → store reducer
- 用户 action → IPC `intent` → main 调用 KodaX SDK → 结果回写

### 9.3 Renderer 不变量

- 无 `import '@anthropic-ai/sdk'` / `openai` / 任何 LLM SDK runtime
- 无 `import { runKodaX }` / `KodaXClient` runtime
- 无 `import 'electron'`
- 无 `child_process` / `fs` 直接调用
- 外部 URL 经 main 的 `shell.openExternal` 白名单

### 9.4 Surface 抽象

> 决策见 [ADR-012](ADR/ADR-012-partner-is-a-session-policy-preset.md)（部分替代 [ADR-007](ADR/ADR-007-partner-surface-model.md)）：Partner 与 Coder 使用同一引擎和同一 Host owner，Partner 是会话策略预设加简化界面，能力通用。本节给数据形态。

```typescript
type Surface = 'code' | 'partner';

interface SurfaceSpec {
  sessionKind: 'code' | 'partner';
  // 工具不按界面删减；两个界面都受权限模式门控。
  tools: ToolPolicy;
  layout: 'code-workspace' | 'doc-workspace';
  // Partner 默认：作用域不限 git，artifact 为一等产物
  scope?: 'git-root' | 'any-dir'; // partner = any-dir（含 Documents/Downloads）
  artifacts?: boolean; // partner = true
  // Partner 的会话策略预设（专家 profile、提示词、默认 Skill、租约绑定），
  // F152 第 5 批起经 v2 `session.policy.update` 下发。
  agentProfile?: 'coding-default' | 'partner';
}

const SURFACES: Record<Surface, SurfaceSpec> = {
  code: {
    sessionKind: 'code',
    tools: 'all-coding',
    layout: 'code-workspace',
    scope: 'git-root',
    artifacts: false,
    agentProfile: 'coding-default',
  },
  partner: {
    sessionKind: 'partner',
    tools: 'all-coding', // 与 Coder 相同；默认权限模式更保守
    layout: 'doc-workspace', // 对话 + 上下文栏 + 统一详情工作区（PF003）
    scope: 'any-dir',
    artifacts: true,
    agentProfile: 'partner',
  },
};

// Quick Ask 不是 Surface，是 transient popover：
type QuickAskParams = {
  mode: 'plan';
  mcpServers: [];
  persist: false;
  ephemeral: true;
  inheritProvider: 'last';
};
```

**`agentProfile='partner'` 的下发路径**：Partner 运行在共享 Host 上，`partnerExecutionContext` 给出 `requiredWorkMode: 'agent'`、带 Partner 指令与证据叠加的 agent profile 和专家默认 Skill，并追加 Partner Host Tool 租约。F152 第 5 批把这组绑定改为一次 `session.policy.update`；不再有单独的 Partner 执行路径。旧嵌入式路径的工具白名单随 F152 第 8 批删除。

**Artifact 模型**：Partner 产出（report/slides/sheet/doc）登记为可预览、可迭代（带版本）、可导出的 Space Artifact，由 Space store 持久化并由 renderer 在右栏 `doc-workspace` 预览。SDK 的 input artifact handle 仅是模型输入概念，不是 Space Artifact store。

- 当前：Coder/Partner surface switcher、独立 session scope、Partner Sources/KB/Outputs/checkpointed writes 已发布。
- Quick Ask 是独立 frameless `BrowserWindow`，使用显式 temporary plan-mode session 语义；true side-query 仍是 watchlist gate。
- 后续能力（连接器、专家、输出文件、证据、浏览器、文档 Skill、记忆笔记、知识库）作为两个界面共用的能力交付（F153 等），Partner 只在默认值、预设和界面上不同。

### 9.5 三个 BrowserWindow

- `mainWindow`：托管当前 `code` 或 `partner` surface，完整布局与 Task Dock。
- `quickAskWindow`：按需创建，frameless；F121 使用 daemon-owned ephemeral Coder session，晋升时保留同一 session/transcript identity。
- 辅助预览/浮层窗口遵守主窗口所有权、最小 preload/IPC 和 surface policy；multi-window 扩展需单独验证 session single-writer 规则。

### 9.6 共享按钮交互层

2026-10-16 F147（本轮 alpha.4 集成）：工作区改为连续中央画布与分栏，设置作为 Shell 内完整工作面；原会话、输入框及详情工作区保持挂载，隐藏区 inert，Portal 工作面可 suspended 暂停显示/焦点/快捷键而不销毁终端。玻璃仅保留于静态 chrome；深浅/系统主题、三档视觉质量共用已有 store/持久化。全部能力映射与性能边界见 [F147 清单](design/space-ui-integration.md)。不改 SDK、IPC 或执行 owner。

- `styles.css` 在应用 `body` 上为 enabled `<button>` 提供统一反馈；F147 的 `workspace.css` 在连续工作面中进一步统一材质与焦点，密集导航不移动命中目标。设置位于 Shell 内，Quick Ask/确认弹层继续使用 Portal。
- 交互色由现有 `--accent`、`--ok`、`--info`、`--thinking`、`--warn`、`--danger` token 派生；组件原有背景、阴影、尺寸、圆角和文案仍是 owner。
- `.session-token-indicator` 保留其专用蓝绿 sweep/orbit；`.window-control-button`、`.monaco-editor`、`.xterm`、`.no-ix`、`.no-button-sheen` 与 disabled 控件不接管。
- 普通按钮保持无 JS 的伪元素绘制；宽列表/菜单降低 opacity，避免重复行产生闪烁噪声。`prefers-reduced-motion` 取消 sweep travel，保留静态可见反馈。
- 全局层不能重写 action、ARIA label、权限、可用性或 positioning。absolute/fixed/sticky 按钮保留原定位，只把伪元素 inset 到自身 box。

---

## 10. 跨 Surface（Space ↔ CLI/REPL）

### 10.1 Session ID 全局唯一

KodaX 内核 `generateSessionId()` 已存在；Space 使用同一函数，session 文件 / lineage 完全互通。

### 10.2 文件级 Teleport 兼容协议（不走 ACP）

下列“退出/接管”流程是 `v0.1.31` 的兼容基线，不是 F121 的目标 owner 模型：

```text
CLI → Space:
  $ kodax --session abc123 --teleport space
    → KodaX 写 ~/.kodax/handoffs/abc123.json
       { cwd, provider, mode, last-message-id, pid }
    → CLI 进程退出

Space main 周期性 watch ~/.kodax/handoffs/
  → 发现 abc123.json → 弹通知 "Continue session abc123 from terminal?"
  → 用户确认 → RuntimeHostAdapter 加载 session
  → handoff 文件删除

Space → CLI:
  Space UI: "Continue in terminal"
    → main 写 ~/.kodax/handoffs/abc123-to-cli.json
    → 启动 OS terminal (`open -a Terminal` / `wt.exe` / `gnome-terminal`)
    → 终端跑 `kodax --session abc123 --pickup`
```

### 10.3 并发安全

- `v0.1.31`：同一 sessionId 在 CLI / Space 不能同时写，handoff 表示 writer 迁移。
- F121：handoff 文件只作为 session discovery hint；Space、CLI、IDE 可同时 attach/control，唯一 writer 是 Coder daemon。
- F121 打开 handoff 后附着 canonical daemon session，成功后才删除 hint；不导入 transcript、不创建第二 session，也不要求 CLI 退出。
- Partner 不使用共享 daemon；`partner` tag 与 Coder tag/历史无 tag 的分类及双向 mutation guard 见 [v0.1.32](features/v0.1.32.md#surface-runtime-router)。

---

## 11. 技术栈决策（最终）

| 层          | 选择                                                                                                                                    |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Shell       | **Electron 30+** ([ADR-001](ADR/ADR-001-shell-electron.md))                                                                             |
| Renderer    | **React 19 + Vite 6 + TypeScript + Zustand 5 + Tailwind + shadcn-derived UI**                                                           |
| Editor 组件 | Monaco（只读 + diff）                                                                                                                   |
| 终端组件    | xterm.js + node-pty                                                                                                                     |
| KodaX 集成  | Coder/Partner 经 Runtime facade 使用共享 Host；均不走 ACP（[v0.1.32](features/v0.1.32.md)）                                             |
| Native 加速 | 仅按 profile 引入 NAPI-RS 热路径；无已承诺 native-helper feature ([ADR-002](ADR/ADR-002-rust-integration-napi.md))                      |
| IPC schema  | zod，验证所有 renderer↔main channel                                                                                                     |
| Keychain    | `@napi-rs/keyring`（Win Credential Manager / macOS Keychain / Linux Secret Service）                                                    |
| 自动更新    | Squirrel.Mac + Squirrel.Windows                                                                                                         |
| 安装包      | NSIS (Win) + DMG/ZIP (macOS x64/arm64) + AppImage/deb (Linux x64/arm64, glibc 2.28); signing/notarization/channel trust tracked by F094 |
| 测试        | Vitest（unit）+ Playwright for Electron（E2E）                                                                                          |

### 11.1 不引入

- 不引入 Tauri（见 ADR-001）
- 不引入 Next.js（renderer 不是 SSR）
- 不引入 GraphQL（IPC 用 zod 已足够）
- 不为路线图预先引入 SQLite；只有真实查询/retention/profile 证明现有原子文件存储不足时再立项
- 不引入 Cargo workspace 跨 crate 依赖（每个 NAPI crate 独立 cargo 项目）

---

## 12. 数据持久化布局

```
~/.kodax/                       ← KodaX 内核共享区
├── config.json                 ← provider / mode / permission / compaction 等核心配置
├── integrations/
│   ├── mcp.json                ← version 1 MCP servers
│   ├── extensions.json         ← version 1 trusted extension paths
│   └── a2a.json                ← Runtime-owned A2A registration
├── permissions.json            ← Allow patterns
├── sessions/
│   ├── <session-id>.jsonl      ← 完整 transcript
│   └── <session-id>.meta.json
├── lineage/                    ← session-lineage 树
├── handoffs/                   ← teleport handoff 文件（CLI ↔ Space）
├── skills/                     ← user skills
└── space/                      ← Space 独占
    ├── preferences.json        ← 主题 / 窗口位置 / 面板布局
    ├── projects.json           ← 最近项目
    ├── connectors/             ← Connector metadata（OAuth state 加密）
    ├── quick-ask.json          ← Quick Ask 最近 provider 选择
    └── telemetry.json          ← telemetry 设置
```

### 12.1 写入策略

- `~/.kodax/space/*` 由 Space main 写，atomic rename (tmp → 目标)
- `~/.kodax/<其他>` 由对应 KodaX owner 写：Coder/Partner Session 域由共享 Host；跨 surface mutation 被拒绝
- 不在 renderer 进程写盘
- 备份/retention is store-specific. New global backup behavior requires an explicit feature with content, secret, quota, restore, and deletion semantics.

### 12.2 配置版本化

Space-owned stores use their declared schemas/migrators. KodaX integration files use the SDK's strict domain version (`mcp`/`extensions` currently `version: 1`; A2A follows its published domain contract) and public migration APIs; Space does not reinterpret those documents as one root `config.json` schema.

---

## 13. 安全模型

### 13.1 威胁模型（简化 STRIDE）

| 威胁                   | 场景                                | 缓解                                                                                                 |
| ---------------------- | ----------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Spoofing               | 假 MCP/Connector/Agent 冒充可信能力 | 显式 catalog/source/capability/preflight；签名与 distribution trust 由 F094/后续 adapter policy 管理 |
| Tampering              | 恶意 skill 改用户文件               | Skill sandbox / Permission gating                                                                    |
| Repudiation            | 用户否认操作                        | Tamper-evident audit log + signed transcript                                                         |
| Information disclosure | API key 泄露                        | Permission-protected auth.json + explicit source + Main broker + redacted logs                       |
| DoS                    | MCP fork bomb                       | child_process resource limits + watchdog                                                             |
| Privilege escalation   | 利用 IPC 突破 sandbox               | contextIsolation + zod schema 校验                                                                   |

### 13.2 IPC 防护

- 所有 renderer→main 消息经 zod schema 校验（`space-ipc-schema`）
- 拒绝任何未在 schema 声明的 channel
- main→renderer 仅在已注册 listener 路径发送，不广播

### 13.3 网络

- Main 默认无监听端口
- LLM / MCP 流量从 KodaX runtime 出（受 KodaX 自身策略）
- OAuth 回调使用临时进程内 server（完成即关）
- 手动检查更新仅访问官方 endpoint（白名单）

### 13.4 用户确认的软件更新

- Windows/macOS/Linux updater manifests 与 release assets 已进入当前 release staging。
- 启动和退出不检查、下载或安装更新；设置内显式检查，下载与重启安装分别确认。正式版只接收正式候选，预发布版只接收同通道或正式候选；候选、下载和安装边界均校验通道及确认的版本，禁止降级。
- 安装前复用 Main 的完全退出准入：活动任务或其他客户端阻止安装；Runtime 停止及本地清理完成后才启动安装器。未签名 macOS 构建从 Releases 手动下载 DMG。发布签名/notarization 与发布信任门槛仍按 F094 跟踪。
- Manifest URL/asset name 必须一致，架构合并不得覆盖，缺失 payload/sidecar/native binary 时 release staging 失败。

---

## 14. 可观测性

| 层            | 路径                                       | 内容                                                                         |
| ------------- | ------------------------------------------ | ---------------------------------------------------------------------------- |
| Electron main | F069 target: bounded rotated/redacted logs | 启动、IPC reject、Runtime/capability/updater failures                        |
| Renderer      | 经 capped zod IPC 转发到 F069 logger       | UI error metadata, no task/document bodies by default                        |
| KodaX runtime | 复用 KodaX 已有日志栈（同 main 进程）      | tool call / LLM 元信息、context category counts、hash-only cache diagnostics |
| Repointel     | 由 Repointel daemon 管理                   | —                                                                            |

- Tracing：KodaX tracing/runtime events remain KodaX-owned; Space correlates identifiers and renders supported projections.
- F069 diagnostic export is explicit, local, bounded, and redacted. No remote upload is implied.
- Remote crash/Sentry upload is not active roadmap work without a separate privacy/consent design.

---

## 15. 构建与发布

### 15.1 构建 pipeline

```text
1. exact npm workspace install and lockfile verification under the `.nvmrc` Node 22 toolchain
2. verify Space builtin source/license/patch/per-file locks; reject local installed revisions
3. typecheck/lint/unit/E2E/build
4. Electron renderer (Vite) + main/preload sidecar builds
5. swap/verify the exact published KodaX tarball; reject local links
6. electron-builder package:
   - macOS DMG + updater ZIP (x64/arm64)
   - Windows NSIS installer
   - Linux AppImage + deb (x64)
   - Windows PE icon/version resources patched through pinned pure-JavaScript `resedit`
7. packaged smoke verifies app.asar, restored KodaX builtin Markdown, the exact external Space builtin tree, node-pty/keyring/native/Runtime Worker sidecars, boot, and core journeys
8. stage/validate updater manifests, asset names, checksums, and architecture merge
9. publish GitHub Release according to F094 channel/signing policy
```

### 15.2 平台支持

| Platform      | Current release artifact | Trust/coverage note                                                                               |
| ------------- | ------------------------ | ------------------------------------------------------------------------------------------------- |
| macOS arm64   | DMG + updater ZIP        | signing/notarization policy tracked by F094                                                       |
| macOS x64     | DMG + updater ZIP        | signing/notarization policy tracked by F094                                                       |
| Windows x64   | NSIS EXE                 | signing policy tracked by F094                                                                    |
| Windows arm64 | not currently committed  | reopen through distribution evidence                                                              |
| Linux x64     | AppImage + deb           | existing release/staging path; keep smoke green                                                   |
| Linux arm64   | AppImage + deb           | F150: built and accepted on the GitHub `ubuntu-24.04-arm` runner, glibc 2.28 (Anolis OS 8 target) |

### 15.3 Native dependency policy

Space currently packages required native dependencies such as node-pty and `@napi-rs/keyring` and verifies platform binaries in smoke. New native acceleration packages are not roadmap commitments: profile first, require a material measured hot path, preserve a JS/Worker fallback where feasible, and add a complete platform/package matrix only when the feature is approved.

---

## 16. 测试策略

| 层级                    | 工具                           | 覆盖                                                    |
| ----------------------- | ------------------------------ | ------------------------------------------------------- |
| Unit（main + renderer） | Node test runner + `tsx`       | reducer、zod schema、IPC handler、KodaX runtime wrapper |
| Integration             | Node test + 真实 KodaX runtime | 起 KodaX session、跑工具、断言事件流                    |
| E2E                     | Playwright for Electron        | 用户旅程 S1–S7（见 PRD §3.2）                           |
| Smoke                   | per-platform install runner    | 装包 + 首启 + 跑 1 个 session                           |
| Compat                  | per-OS sample                  | Anthropic `.mcpb` 抽样跑                                |

NAPI crate 独立 Rust 单测 + 与 TS wrapper 的集成测。

---

## 17. 与 KodaX 内核 HLD 的对照

| KodaX 内核 HLD 概念       | KodaX Space 中的体现                                                                                          |
| ------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Surfaces                  | Space 是 KodaX 的 first-party 桌面 surface；不挪用任务逻辑                                                    |
| Intent Gate / Direct Path | 在对应 KodaX Runtime owner 内；UI 仅看 Space main 的 sanitized projection                                     |
| Scout / AMA Control Plane | 仅以"模式徽标 + Round"体现；不绘制内部图                                                                      |
| Coding Runtime            | Coder/Partner 共用 SDK Host；Partner 使用 Agent 业务绑定                                                      |
| Durable Task State        | 写盘真理面在 KodaX runtime（`~/.kodax/sessions/`）；Space 是读视图                                            |
| Skill 集成                | 通过 public Skill registry/catalog；F135 以 SDK plugin API 注册审定的 Space builtin root                      |
| 证据分层                  | UI 在 verdict 卡片浏览，不重新组织                                                                            |
| Project + SA / AMA        | UI 区分 Coder / Partner surface；Space 统一 AMA，不提供 SA 选择；Quick Ask 仍是 plan 权限的 transient session |
| npm 发布 scoped 包        | Space 把 `@kodax-ai/{coding,llm,agent,skills}` 作为 dependency 按需拉                                         |

---

## 18. 与 KodaX-private（Repointel）的边界

Space 严格遵守：

1. **不读取 Repointel 内部对象**——仅经 KodaX 暴露的 status 字段（`mode / engine / bridge / status / transport`）
2. **不重实现** `preturn` / `context-pack` / `impact` / `symbol` / `process` 逻辑
3. **GUI 入口只有** "warm" / "switch mode" / "open trace"
4. **不打包** KodaX-private 代码到 Space 安装包；引导用户从 KodaX-private 官方 release artifact 安装

---

## 19. 未来扩展点

### 19.1 记忆笔记与知识库

- 0.1.31 已验证 KodaX 0.7.68 `/experimental-memory`、policy shape 和 managed-run lifecycle，并只向 `space.version`/脱敏诊断投影 bounded metadata；KodaX/F228 仍分别是 runtime 与 durable governance owner。
- F117（`v1.4.0`，原 `v0.2.16`）改为记忆笔记：Coder 与 Partner 共用同一组用户级与项目级笔记，运行提出候选、用户审阅、KodaX 自动召回。原 KX-F260/F228 Memory Agent 设计作废。
- 知识库是 F154（`v0.2.6`，设计中）：按 [LLM Wiki](llm-wiki.md) 模式的 markdown wiki（`raw/`、`wiki/`、`index.md`、`log.md`、schema），索引 + 链接 + 全文检索，不用向量；两个界面共用，替换现有 `partner-kb.json`。KodaX SDK 保持业务无关，只提供通用运行时原语（`writableRoots`/`readOnlyRoots`、`session.list` 临时会话过滤、ADR-091 规则收紧与既有路径判定导出）；Wiki 无 UI 纯 TS 核心模块（零 Electron 耦合，定型后可抽独立包 `@kodax-ai/wiki`）、Space 内置 `wiki` Skill 与 4 套模板、桌面管理界面、Markdown/`[[wikilink]]` 阅读器、二进制 `raw/` 隔离抽取旁路、批量入库交互与旧库迁移均由 Space 独立演进。记忆不保存文档正文；笔记可引用 wiki 页面。
- KodaX FEATURE_308 把记忆重建为笔记（每条一个 markdown 文件，user/project 两个范围，candidate/active/disputed/archived 状态），F228 的 inbox/refs/curator/hints 契约随之退出。Space 的 Memory 面板与 `/memory` 改走 v2 Host `memory.list/get/approve/forget`：`RuntimeHostAdapter.hostClient()` 惰性打开一个 `ensureKodaXHostClient` 连接，与 v1 Runtime 共用同一 Host，关闭时一并关闭；`MemoryNotesService` 目前只解析 Coder session 的 projectRoot（F117 扩展到 Partner），命令带 `requestId` 与所看版本的 `ifRevision`。这是 v1→v2 迁移的第一个域，其余域仍走 v1，直到适配层整体迁移。
- F118 learned Skill safety surface（`v0.1.35`）已随 KodaX ADR-085（FEATURE_309）退役：KodaX 不再自动学习 Skill，删除了 `runtime.learning`、Host `learning.*`、`learningCenter`/`skillLearningLoop` 能力和 `learning:*` scope。Space 相应删除 Task Dock 的 Learned Skills 分区、`learning.*` IPC、`/learn`、`/skill(s) pending|ledger`、`/workflow pending` 与 `SPACE_DISABLE_LEARNING_MUTATIONS`。已批准的学到的 Skill 由 Host 启动时一次性转成用户 Skill，按普通 Skill 显示；旧的 `runtime-learning-cursor.json` 不再读取。

### 19.2 Governed Browser 与 Connectors

- Browser 是 Space-owned Electron capability，以 bounded tool contract 暴露，页面内容与 application origin 隔离。
- Connector 是 provider-specific API adapter + shared catalog/auth/snapshot/provenance/revocation，不与浏览器会话混为一体；目录对 Coder 与 Partner 共用（F153）。
- Connector `v1` read-only；写操作需要独立 captured target/action preview/idempotency/reconciliation/audit 设计。

### 19.3 Local Automations 与 Refreshable Artifacts

- Space owns schedule（首版不做 OS wake）；KodaX Runtime owns run/task/event/permission execution truth。
- 每次 automation 都有 Runtime session/run/task correlation，不以 untracked CLI spawn 为主架构。
- Refreshable artifacts 复用 sandboxed `interactive-html`、artifact versions 和 explicit data bindings；不重接 LiveCanvas。

### 19.4 Enterprise（长期）

- 团队配置文件下发（policy JSON via MDM）
- Provider 网关（公司自托管 endpoint，按用户接到自己的 key）
- 中央审计（SIEM 导出）
- RBAC（需要独立身份/策略架构，不作为本地 F098 的隐含范围）

---

## 20. 路线图

### 20.1 Active 0.1.x architecture lanes

| Lane                | Architectural change                                                                                                                                                                                                                                                                                  |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v0.1.31`           | `RuntimeHostAdapter` released for managed runs/transcript/compact/fork/rewind with explicit Space bridge ownership.                                                                                                                                                                                   |
| `v0.1.32`           | Move Coder to one shared profile daemon with multi-client live state/control; keep Partner embedded inline.                                                                                                                                                                                           |
| `v0.1.33`           | Stabilize KodaX 0.7.77 Actor/history/usage contracts and add bounded Shell/F140 desktop lifecycle control.                                                                                                                                                                                            |
| corrected `v0.1.33` | Add safe customer-selectable Coder ownership and exact packaged Runtime dependency/boot gates before reissuing the withdrawn release.                                                                                                                                                                 |
| `v0.1.34`           | Adopt KodaX 0.7.78 safety contracts, resilient integration health, visible complete exit/orphan recovery, physical sandbox helpers, one startup overlay, and exact positional history replay.                                                                                                         |
| `v0.1.35`           | Host the minimum learned-Skill safety surface over published `learningCenter:1` + `skillLearningLoop:1`.                                                                                                                                                                                              |
| `v0.1.36`           | Harden active-Session input admission, exact run/turn ownership, paged history reconciliation, and renderer recovery without adding a second Runtime store.                                                                                                                                           |
| `v0.1.37`           | Align the exact KodaX 0.7.83 package and release docs while preserving multi-Session recovery, safe-close recovery, and renderer ownership boundaries.                                                                                                                                                |
| `v0.1.39`           | Align the exact KodaX 0.7.85 package and manual while preserving Actor settlement convergence, Session journal epoch isolation, unknown Run admission, exact Stop, and idle-exit client boundaries.                                                                                                   |
| `v0.1.41`           | Consume the existing ordered KodaX provider.recovery event across daemon/live/history/reconnect projections, pin the latest npm KodaX package exactly, and keep Space as a bounded compatibility/presentation host.                                                                                   |
| `v0.1.42`           | Align exact KodaX 0.7.89 Actor settlement v2 and preserve Session/Run/Turn ownership across canonical/live reconciliation, delayed terminals, continued Runs, and completion notifications.                                                                                                           |
| `v0.1.43`           | Align exact KodaX 0.7.92, consume SDK-owned complete-exit settlement, require sandboxRuntime v4 plus crashOutcomeModel v2, and project live output from SDK segments only.                                                                                                                            |
| `v0.1.44`           | Align exact KodaX 0.7.93, project one native attention count per Session, continue admitted exit settlement in the background, and align Task Dock, Repointel, history, and external-task recovery surfaces.                                                                                          |
| `v0.1.45`           | Align exact KodaX 0.7.95 with `conversationHistory:2`/`runtimeExitSettlement:2`/`sandboxRuntime:5`, replace the ask-user modal with inline conversation cards plus dock recall and head-card keyboard control, recover admitted Runs after daemon reconnect, and keep one bubble per idempotent send. |
| `v0.1.40`           | Align the exact KodaX 0.7.86 package and manual, require sandboxRuntime v3, qualify the packaged Windows Shell chain, and reconcile stale inline owners through the SDK.                                                                                                                              |
| `v0.1.38`           | Align the exact KodaX 0.7.84 package and manual while preserving bounded Agent progress, same-owner Stop recovery, and Session reactivation identity boundaries.                                                                                                                                      |
| `v0.1.61-v0.1.73`   | Bug-fix only (2026-11-29); former feature lanes moved to 1.x (§20.2).                                                                                                                                                                                                                                 |

### 20.2 Active 1.0 GA & 1.x architecture lanes

| Lane        | Architectural change                                                                                                                                                                               |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v1.0.0`    | **1.0 GA** (promoted from `v0.2.0`): SDK v2 Host + continuous transcript (F152), LLM Wiki (F154), declarative UI extensions & Skill binding / home menus (F155–F157), and local automations (F097). |
| `v1.0.1`    | Release gate on the v2 Host: version cohesion, Host identity in diagnostics, packaged smoke, channels and signing policy (F094).                                                                   |
| `v1.0.2`    | Main-process title search across all projects and tasks (F158).                                                                                                                                    |
| `v1.0.3`    | Complete locale gates, including main-process and connector strings (F076).                                                                                                                        |
| `v1.0.4`    | Semantic motion, scroll affordance and state emphasis (F139).                                                                                                                                      |
| `v1.1.0`    | Make connectors, experts, output files and evidence shared capabilities of both surfaces; delete Partner-only copies (F153).                                                                       |
| `v1.2.0`    | Add isolated governed browser sessions bound through v2 Host Tool leases, with citable web snapshots (F050).                                                                                       |
| `v1.3.0`    | Explicitly refreshable/versioned Partner artifacts (F110; scheduled refresh delegates to F097).                                                                                                    |
| `v1.4.0`    | Memory notes for both surfaces over v2 `memory.*` (F117).                                                                                                                                          |
| `v1.5.0`    | One Space document Host Tool for DOCX/PDF/XLSX/PPTX bound to both surfaces (F137).                                                                                                                 |
| `v1.6.0`    | Verified native PPTX on the F137 service for both surfaces (F129).                                                                                                                                 |
| `post-v1.x` | OS-enforced document and native tool sandbox hardening (F138).                                                                                                                                     |

### 20.3 Non-committed watchlist

Native helpers, `zh-Hant`, knowledge graph, vector retrieval, remote runners, local workspace isolation, NotebookEdit, desktop screen automation, External Agent A2A/MCP Tasks/governed HTTP adapters, and Connector writes remain reopen-gated in [FEATURES_ARCHIVED.md](FEATURES_ARCHIVED.md#watchlist-and-reopen-gates). A worktree is workspace isolation, not a security sandbox.

---

## 21. ADR 索引

所有"中间决策"与"为什么不选 X"在 [ADR/](ADR/)：

- [ADR-001 — Shell 技术栈：Electron](ADR/ADR-001-shell-electron.md)
- [ADR-002 — Rust 集成策略：NAPI-RS 选择性热路径](ADR/ADR-002-rust-integration-napi.md)
- [ADR-003 — KodaX 集成模式：in-process import](ADR/ADR-003-kodax-integration-in-process.md)
- [ADR-004 — 面板模型：双面板 + Quick Ask](ADR/ADR-004-panel-model.md)
- [ADR-012 — Partner 是同一引擎上的会话策略预设，能力通用](ADR/ADR-012-partner-is-a-session-policy-preset.md)

---

## 22. 相关参考

- [KodaX PRD](../../KodaX/docs/PRD.md)
- [KodaX HLD](../../KodaX/docs/HLD.md)
- [KodaX ADR](../../KodaX/docs/ADR.md)
- 公开架构与接入边界见 [ADR](ADR/README.md) 和 [KodaX 能力台账](KODAX_CAPABILITY_LEDGER.md)；内部 Repointel 设计资料未随本仓库公开。
- [KodaX REPL 实现（同进程 import 参考）](../../KodaX/packages/repl/)
- Electron Best Practices（contextIsolation / sandbox / CSP）
- [napi-rs](https://napi.rs/)
