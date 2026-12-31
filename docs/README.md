# KodaX Space 文档中心

> 2026-12-31 · [Space 0.2.0-beta.1](releases/v0.2.0-beta.1-release-readiness.md) 使用 KodaX 0.8.0-beta.1 (kodax/2 revision 13)。升级至 SDK 0.8.0-beta.1（ADR-114 临时会话清理与状态锁、rev 12/13 瞬态上下文与模型重试进度），并加固知识库未变化源文件零 Token 跳过、只读原始源文件保护与 `tool:before` Shell 探针拦截。

> 2026-12-23 预发布：版本基线更新为 Space `0.2.0-alpha.4`（跳过 `0.2.0-alpha.3` 以对齐 KodaX `0.8.0-alpha.4`），四个 workspace 与 lockfile 统一为 `0.2.0-alpha.4`；锁定 npm Registry `@kodax-ai/kodax@0.8.0-alpha.4`（`kodax/2` revision 11，五平台原生组件）。本版升级接入 KodaX `0.8.0-alpha.4`（rev 11 有状态 Host 工具 `serialScope` / `haltSerialScope`、`outputSchema` 类型化 Script `Promise<Leaf<T>>`、会话级预热 QuickJS Worker、Host v2 增量 `run-status-index` 与 `FileSessionStorage` 缓存及 Windows supervisor 加固），`spaceHostToolLease` 透传可选 `serialScope` / `outputSchema` / `haltSerialScope`，并带来四组 Space 侧性能优化：Windows 打包解包依赖合并瘦身（`win-unpacked` 从 3,227 降至约 378 文件）、`RuntimeHostAdapter` 复用权威 `observeHost` 文档与单例 `SessionManager` 避免冗余扫描、Shell 启动与 profile canary 探针通过缓存延长至 10 分钟、Wiki 快照增加 stat 校验 LRU 缓存与 16 并发读取。应用内 `space_manual`（`tools` 主题及自动继承的 SDK `0.8.0-alpha.4` `kodax_manual` 机制主题，不覆盖内建 `kodax_manual`）与用户手册同步，最新正式版仍为 `v0.1.47`（KodaX `0.7.97`）。发布门见 [0.2.0-alpha.4 发布记录](releases/v0.2.0-alpha.4-release-readiness.md)，发布结果见 [0.2.0-alpha.4 发布验证](releases/v0.2.0-alpha.4-release-verification.md)；下方 `0.2.0-alpha.2` 及更早记录保留原语境。

> 2026-12-22 预发布：版本基线更新为 Space `0.2.0-alpha.2`（`0.2.0` 线第二个预发布），四个 workspace 与 lockfile 统一为 `0.2.0-alpha.2`；SDK 不变，仍为 npm Registry `@kodax-ai/kodax@0.8.0-alpha.3`（`kodax/2` revision 10，五平台原生组件）。本版原样携带 `v0.2.0-alpha.1`，只带入其后六个 Space 侧修复：Runtime 被替换（含 Runtime profile 直接替换 `runtimeId`）时清除已应答的权限请求与提问；向下读取中间消息期间，滚轮、键盘、触摸与滚动各路径都保持自动跟随关闭并在读入后恢复读者锚点；读者在读入期间到达最新行时保持跟随；Skill 动态上下文命令在进入自身进程组前被取消时按 PID 终止；Windows 打包探针按不区分大小写比较命令账号并读取含空格的账号名；刚打开的会话尚未跟随到最新行时打开的对话搜索，关闭后回到最新行（Issue 256）。随发五处测试加固（F156 失效 Host 用例的过期时间、长任务报告 E2E 用例、沙箱回退单测 60 s、沙箱 setup 子进程 stderr 用例对 Node 自身警告的兼容、保存历史搜索 E2E 用例等到滚动容器到底）；应用内 `space_manual` 内容不变（修复恢复的正是手册已写明的行为），最新正式版仍为 `v0.1.47`（KodaX `0.7.97`）。发布门见 [0.2.0-alpha.2 发布记录](releases/v0.2.0-alpha.2-release-readiness.md)，发布结果见 [0.2.0-alpha.2 发布验证](releases/v0.2.0-alpha.2-release-verification.md)；下方 `0.2.0-alpha.1` 及更早记录保留原语境。

> 2026-12-21 预发布：版本基线更新为 Space `0.2.0-alpha.1` / npm Registry `@kodax-ai/kodax@0.8.0-alpha.3`（`kodax/2` revision 10，五平台原生组件），四个 workspace 与 lockfile 统一为 `0.2.0-alpha.1`。本版为 `0.2.0` 线首个预发布，最新正式版仍为 `v0.1.47`（KodaX `0.7.97`）。相对 `0.1.47` 随发：F152 SDK v2 Host 迁移与单条连续 transcript（Partner 收口为 `session.policy.update` 预设、重命名同步 `session.rename`、思考块耗时、文件审批 Diff、Memory 笔记替代旧记忆控制面、`/clear` 开启新对话）；F154 LLM Wiki 知识库（Coder 与 Partner 共用全覆盖工作面、4 套模板、已有目录/Obsidian 接入、内联项目选择器与显式挂载标注、`readOnlyRoots` 只读锁定、`[[wikilink]]` 查看器、界面入库/Organize、双层 Lint、快照 Diff 一键撤销及内置 `wiki` Skill，随包内置 Skill 增至 18 个）；F155/F156 声明式 UI 扩展与 `space_extension_propose` AI 引导生成/实时预览/TOCTOU 确认安装（打包版接通 rev 9 精确 Skill 绑定与收据恢复）；G01/G02 Run 暂停/恢复、人工接管（Handoff）与后台命令/定时唤醒管理（顶部状态条、右侧「后台与定时」分区与对话流尾部 Spinner 实时呈现后台命令运行状态）；正交 Script 工具模式（`toolMode: 'script' | 'direct'`、`/script [on|off]`、`script_exec` 卡片）；自定义 Provider 支持 OpenAI Responses API、`models[].capabilityPreset` 与原生视频输入，Provider 设置改为单列可展开行（原地编辑密钥、快速档/深度档模型 `providerModelTiers`、连接测试与设为默认）与自定义服务商双栏子视图（外部 Agent 表单仍在卡片下方内联编辑）；F097 本地自动化与触发任务（左侧栏「自动化」工作区，1–10 个 `schedule` / `timer` / `once` / `watch` / `feed` / `data_watch` 触发器，0-Token 静默探针、隔离会话与静默自动归档、Needs Review 恢复及 `space_automation_propose` 确认卡）；左侧栏待关注条与系统角标同口径统计可达会话；`/goal update|resume`、`output_limit` 自动续写保留部分正文与结构化循环断路器终态。应用内 `space_manual`（新增 `wiki` 与 `automations` 主题并全量对齐最新代码；SDK 自有 `kodax_manual` 不被覆盖）与用户手册、基线文档同步。发布门见 [0.2.0-alpha.1 发布记录](releases/v0.2.0-alpha.1-release-readiness.md)，发布结果与资产校验见 [0.2.0-alpha.1 发布验证](releases/v0.2.0-alpha.1-release-verification.md)；随发三个已知问题（Issue 267、268、269）；下方 `0.1.47` 正式发布及更早记录保留原语境。

> 2026-12-10 正式发布：版本基线更新为 Space `0.1.47` / npm Registry `@kodax-ai/kodax@0.7.97`（自 rc.11 的 SDK rc.11 升级到 0.7.97 正式版），四个 workspace 与 lockfile 统一版本。本版是 0.1.47 线的首个正式发布，不再是预发布：rc.1 至 rc.11 候选的全部契约与修复原样随版发布，Space v0.1.47 / KodaX 0.7.97 成为最新的正式版组合，v0.1.46 / KodaX 0.7.96 转为历史版本。SDK 0.7.97（rc.11 之后回移的三组修复）：自定义 Provider 新增 `baseProvider`（官方端点的第二个 API Key 在协议与规范化 Base URL 匹配时继承内置服务商的模型列表、上下文与输出上限、推理设置、缓存能力、费率与线协议细节）；Session view 的重试、恢复、限流与自动压缩提示稳定排在思考与回答之前；Session 内工具列表保持稳定、压缩复用缓存前缀；Windows shell 加固（`-EncodedCommand` 与 fail-closed 的 `cmd.exe`）；确定性的 L1 循环断路器与 `RUNAWAY_STREAM` 重复流失控中止；CRLF `edit` 尾行修复；纯文本模型下 `read` 拒绝本地图片；KodaX 状态目录只匹配顶层；沙箱隔离 `auth.json` 与 `mcp-tokens/`、`mcp-clients/`；Skill 符号链接越界拦截；冗余 `kodax daemon serve` 延迟加载扩展；启动时并行重建每会话 MCP server。Space 侧随发：`baseProvider` 全链路接入（`space-ipc-schema` 的 `providerInfoSchema` / `customProviderConfigInputSchema`、`ProviderConfigStore`、`user-config`、`provider.list` 解析继承的模型列表并以 `inheritedModels` 标记、`CustomProviderForm` 的“继承内置服务商”与官方端点预设）；`mimo-coding` 目录协议与 SDK 对齐为 `openai`；`productConversation.test.ts` 固定重试与恢复提示的排序。应用内 `space_manual` 的 `custom-providers`、`permissions`、`troubleshooting` 主题与用户手册同步（SDK 自有 `kodax_manual` 不被覆盖）。KodaX 0.7.97 自带三个未关闭项（SDK Issues 480–482）：循环断路器结束的 Run 没有可供客户端显示的原因、内置清单之外的工具不重置计数、自动压缩的摘要指令只经由 ephemeral suffix 发送。发布门见 [0.1.47 发布记录](releases/v0.1.47-release-readiness.md)，发布结果与资产校验见 [0.1.47 发布验证](releases/v0.1.47-release-verification.md)；下方 rc.11 及更早的发布准备记录保留原语境。

> 2026-12-07 发布准备：版本基线更新为 Space `0.1.47-rc.11` / npm Registry `@kodax-ai/kodax@0.7.97-rc.11`（自 rc.10 的 SDK rc.10 升级），四个 workspace 与 lockfile 统一版本。SDK rc.11（ADR-104，SDK Issues 476–479）：Windows 宿主侧（Job 监督、SID 探测、进程辅助、文本绑定、提权 setup 辅助）直接运行安装目录里经哈希校验的 `kodax-windows-sandbox.exe`，启动时不再把 host-only 副本写入 `%LOCALAPPDATA%\KodaXNativeArtifactsV3`，只有沙箱账户运行的副本仍写入该缓存目录，旧的 `host-only` 目录不再使用（Issue 476）；`kodax-windows-sandbox.exe` 带 PE 版本信息与 `asInvoker` 清单（Issue 478）；原生辅助程序失败以 `NativeArtifactError`（`retryable: false`，消息以 `[code]` 开头）报告四个稳定错误码之一——`native_artifact_missing`、`native_artifact_removed_after_provision`、`native_artifact_provision_access_denied`、`native_artifact_cache_path_unsupported`——取代列出全部搜索目录的笼统“不可用”信息，Host 启动把它作为 `daemon_startup_failed` 的 reason，沙箱 setup 把它作为 `code`（Issue 477）；`%LOCALAPPDATA%` 经 junction 迁移时解析真实目录后再建立缓存（Issue 479）。Space 侧随发：`RuntimeHostAdapter` 把这四个错误码视为不可重试（上游错误即使标为可重试也不重试），`sanitizeDiagnosticError` 把含空格的 Windows 路径（如 `KodaX Space`）整体脱敏，真实的辅助程序错误不再被截断；`SandboxController` 与 IPC schema 新增 `native-missing`、`native-access-denied`、`native-cache-path` 三个 setup 失败原因（`native-blocked` 文案补充信任目录指引）；启动横幅按错误码给出对应提示，`messages.ts`（中英）新增三条启动提示与三条 setup 原因；应用内 `space_manual` 的故障排查主题与用户手册同步，软件更新一节提示 Windows 更新前先退出所有运行中的 KodaX（SDK 自有 `kodax_manual` 不被覆盖）。同时随发 rc.10 发布后的启动顺序修复：全新配置在工作区窗口打开前决定是否采用旧版本存储的凭据。`runtime-host-adapter.test.ts`、`sandbox-controller.test.ts`、`RuntimeStartupStatus.test.ts`、`SandboxSetupCard.test.ts`、`kodax-runtime-compat.test.ts`（SDK pin）与 `space-ipc-schema` 的 `sandbox.test.ts` 随之更新。发布门见 [rc.11 发布记录](releases/v0.1.47-rc.11-release-readiness.md)；下方 rc.10 发布准备记录保留原语境。

> 2026-12-04 发布准备：版本基线更新为 Space `0.1.47-rc.10` / npm Registry `@kodax-ai/kodax@0.7.97-rc.10`（自 rc.7、rc.8、rc.9 的 SDK rc.7 升级），四个 workspace 与 lockfile 统一版本。SDK rc.10（ADR-091 修订、ADR-092 收窄，SDK Issues 458/463/469）：“完全访问”只在删除重要文件夹前询问（递归删除文件系统或盘符根、盘符或用户主目录下的一级文件夹、用户主目录、项目根或其上级，或用 `rm *` 这类通配清空其中之一，带不带 `-r` 都算），`mkfs`、面向设备的 `dd`、fork 炸弹与项目外更深层的删除不再询问；“完全访问”下文本工具直接写 `extensions/`、`integrations/`，“接受编辑”与 Auto 下仍逐次询问；Host 把 `config.json#autoMode.classifierModel` 与 Host 进程自己环境里的 `KODAX_AUTO_MODE_CLASSIFIER_MODEL` 作为 Session 的 Auto 审查模型默认值，会话自己的选择优先（Issue 469），Space 删除 `runtime-host-adapter.ts` 的 `withMissingAutoModeDefaults` 与 `user-config.ts` 的 `loadKodaxAutoModeDefaults`；`minimax-coding` 新增 `MiniMax-M4`（1M 上下文、图片输入），移出 `MiniMax-M3`、`MiniMax-M2.7`、`MiniMax-M2.7-highspeed`，默认仍为 `MiniMax-M3.1-Flash`；Session view 的凭据脱敏只改内容、保留各类 id，很短的 API Key 不再把一条流式回复拆成多条前缀消息（私有 DeepSeek 部署上的报告）；批准后对工作区外改动的 `undo` 可执行（Issue 463）；排除 `spawn_agent` 的应用不再被告知“无法委派”（Issue 458）。Space 侧随发：“完全访问”的模式说明（Coder 与 Partner，中英）写明收窄后的询问范围；`provider-catalog.test.ts`、`model-context-caps.test.ts`、`runtime-host-adapter.test.ts`、`user-config.test.ts`、`coder-daemon-projection.test.ts`、`kodax-runtime-compat.test.ts` 与 `space-manual-topics.test.ts` 随 SDK 更新；应用内 `space_manual` 的 `permissions` 主题写明新的询问范围与审查模型的设置位置，`providers` 主题列出 MiniMax 现有模型并提示已移除的模型需要改选（SDK 自有 `kodax_manual` 不被覆盖）。发布门见 [rc.10 发布记录](releases/v0.1.47-rc.10-release-readiness.md)；下方 rc.9 发布准备记录保留原语境。

> 2026-12-02 发布准备：版本基线更新为 Space `0.1.47-rc.9`，SDK 不变，仍为 npm Registry `@kodax-ai/kodax@0.7.97-rc.7`，四个 workspace 与 lockfile 统一版本。随发：许可证：内置生产验签公钥新增轮换后的 `kai-prod-2026-q4`，原 `kai-prod-2026-q3` 保留，两把 key 签发的 license 都能离线验证（`license/keys.ts` 由 `npm run license:sync-public-key` 生成，只含公钥）。技能设置：用户目录与项目目录下各有“打开文件夹”“从文件夹安装…”“从 ZIP 安装…”，“打开文件夹”经新的 invoke 通道 `skill.openDirectory` 由主进程解析并创建目录后用系统文件管理器打开（渲染层不提供路径），安装选择框从“下载”目录开始；项目目标须为已登记项目（`projectStore.assertAllowed`）。

> 2026-12-01 发布准备：版本基线更新为 Space `0.1.47-rc.8`，SDK 不变，仍为 npm Registry `@kodax-ai/kodax@0.7.97-rc.7`，四个 workspace 与 lockfile 统一版本。随发：当前所选模型不支持图片输入时，附加上图片后 composer 立即提示（不禁用发送，`provider.modelContextWindow` 凡是 `session.send` 会拒收图片时都上报 `multimodalSupport: 'none'`，并把共享的当前路由解析抽取为 `useActiveModelRoute`）；向纯文本模型（如 `glm-5.3`）发送图片时，`session.send` 以业务结果 `{ accepted: false, reason: 'image_input_unsupported' }` 拒绝而不是抛错，草稿与图片恢复到输入框且不留下未发送气泡；已加载历史页的会话中因其他原因产生的不确定发送失败也会把隐藏标记写进实时尾部，不再在后续轮次沉到对话底部；未送达的中断消息和已撤回的带图排队消息按发送时间留在原位，本地命令提示（如 `/status`）留在之后排队消息的上方。应用内 `space_manual` 的 `composer`、`image-paste` 主题与用户手册同步（SDK 自有 `kodax_manual` 不被覆盖）。发布门见 [rc.8 发布记录](releases/v0.1.47-rc.8-release-readiness.md)；下方 rc.7 发布准备记录保留原语境。

> 2026-12-01 发布准备：版本基线更新为 Space `0.1.47-rc.7` / npm Registry `@kodax-ai/kodax@0.7.97-rc.7`（自 rc.6 的 SDK rc.6 升级），四个 workspace 与 lockfile 统一版本。SDK rc.7：“完全访问”在无法撤销的命令前询问（递归删除根目录、用户主目录、项目或其上层目录、项目之外的任何位置，`mkfs` / `format`、面向设备的 `dd`、fork 炸弹），`rm -rf node_modules dist` 这类常规清理不弹卡；写入 KodaX 自身状态（凭据、`config.json`、Exec Policy、项目的 `.kodax/`、`extensions/`、`integrations/`）在“接受编辑”与 Auto 下询问，“完全访问”下只对 `extensions/`、`integrations/` 询问；这些卡片显示 KodaX 的询问原因，只放行本次调用，已保存的“总是允许”不适用；A2A 服务启动失败（端口占用、任务存储被占用）不再阻塞 Host 启动，“设置 → 故障排查 → 集成健康度”显示原因与修复方法，Host 自行重试；按用户安装（`%LOCALAPPDATA%\Programs`）的 Windows 沙箱就绪检查改在 shell 自己的目录里运行（SDK Issue 456），可用的沙箱不再报“需要设置”。随发：在文件管理器里复制的文件可以粘贴到 composer 作为文件引用，与拖入相同（项目内文件成为 `@path`，项目外文件成为文件链接，图片成为内联图片，最多 32 个引用；只粘贴图片仍不需要打开项目）；发布文件名写明系统与 CPU（`KodaX-Space-<版本>-windows-x64-Setup.exe` / `-windows-x64-Portable.exe`、`-macos-x64` / `-macos-arm64` 的 `.dmg` 与 `.zip`、`-linux-x86_64.AppImage`、`-linux-amd64.deb`、`-linux-arm64.AppImage` / `.deb`；应用内更新从 `latest*.yml` 读取新文件名，旧版本第一次更新可能回退为下载整包）；沙箱 setup 完成但沙箱账号仍无法启动命令时设置页如实说明，诊断把“账号打不开工作目录（`0x8007010B`）”与其他启动失败分开命名（Issue 263）；Linux AppImage 启动慢时不再停在启动画面（Issue 264）。应用内 `space_manual` 的 `composer`、`image-paste` 主题补上粘贴文件引用，`runtime-host`、`permissions`、`troubleshooting` 主题同步 SDK rc.7 的沙箱原因、状态写入询问与 A2A 说明（SDK 自有 `kodax_manual` 不被覆盖）。发布门见 [rc.7 发布记录](releases/v0.1.47-rc.7-release-readiness.md)；下方 rc.6 发布准备记录保留原语境。

> 2026-11-30 发布准备：版本基线更新为 Space `0.1.47-rc.6`，SDK 不变，仍为 npm Registry `@kodax-ai/kodax@0.7.97-rc.6`，四个 workspace 与 lockfile 统一版本。随发 F152：已归档的项目和任务离开左侧栏，集中到设置的“已归档”页（“任务”组），按项目分组，可搜索、按类型与项目筛选，可打开任务、取消归档、删除或移除（需确认）；侧栏底部 Settings 左侧常驻“已归档”入口，显示数量与需要你处理的提醒，归档提示带“查看”；侧栏不再有“已归档”分组及其折叠状态。对话时间线：运行中的 Run 标记成为左侧时间线的最后一个节点，与头像和步骤图标同线，时间线到它为止；子 Agent 行与其文字对齐，不再有自己的竖线。侧栏底部栏去掉“KodaX Space”文字，“已归档”在左、“设置”在右，很窄时只显示图标；标题栏品牌标题加大；折叠项目的标记与运行数不含置顶任务，“展开显示 / 展示全部”旁的标记汇总被收起的需要你处理的任务。应用内 `space_manual` 的 `sessions`、`settings`、`ui-map`、`runtime-host` 主题与用户手册同步（SDK 自有 `kodax_manual` 不被覆盖）。发布门见 [rc.6 发布记录](releases/v0.1.47-rc.6-release-readiness.md)；下方 rc.5 发布准备记录保留原语境。

> 2026-11-29 发布准备：版本基线更新为 Space `0.1.47-rc.5` / npm Registry `@kodax-ai/kodax@0.7.97-rc.6`（自 rc.4 的 SDK rc.4 升级，含 rc.5 与 rc.6 两个 SDK 版本），四个 workspace 与 lockfile 统一版本。SDK rc.5（SDK Issues 449/450）：边长超过 8000 像素的图片在请求中按比例缩放（文件与记录保留原图）；Provider 以 400/413/422 拒绝且不是账号错误时，模型从未接受过的图片先以 2000 像素重试、再带 Provider 原因省略，不调用模型；同一会话连续两个 Run 被同一 Provider 与模型以相同内容错误拒绝时，失败详情带 `historyRejected`。SDK rc.6（SDK Issues 451–454）：AMA 工作预算改按模型轮次计（Run 与子代理合计，默认 500，450 时询问，每次批准 +500），在该提示上停止时 Run 正常结束并保留结果；图片 token 按实际发送尺寸与模型像素上限估算；超过 8 MiB 的 daemon 响应只让该请求失败（`response_too_large`），不再断开整条连接。Space 侧随发：错误条提供“在新会话中继续”（新通道 `session.recover`，Host 从本会话摘要派生新会话，不调用模型，原会话不变）；长 Run 结束后不再在每个会话反复“正在准备会话”（Issue 262）；“成果”视图列出本会话运行期间变化的文件（F151），文件查看器工具栏对项目文件提供“用系统默认应用打开”和“在文件管理器中显示”；对话左侧时间线用每行自己的图标代替彩色圆点；自定义 Provider 可选填“图片像素上限”；Linux 新增 arm64 的 AppImage 与 deb（F150，glibc 2.28，在 GitHub 原生 arm64 runner 上构建与成品验收，更新清单 `latest-linux-arm64.yml`）；修复 composer 编辑出错后不再接受输入、输入法组合被打断后 Enter 失效（Issue 260）与附件的 `<attached_paths>` 上下文出现在提问里（Issue 261）。应用内 `space_manual` 与用户手册同步补齐上述说明（SDK 自有 `kodax_manual` 不被覆盖）。发布门见 [rc.5 发布记录](releases/v0.1.47-rc.5-release-readiness.md)；下方 rc.4 发布准备记录保留原语境。

> 2026-11-28 发布准备：版本基线更新为 Space `0.1.47-rc.4` / npm Registry `@kodax-ai/kodax@0.7.97-rc.4`（自 rc.2 的 SDK rc.2 升级，含 rc.3 与 rc.4 两个 SDK 版本），四个 workspace 与 lockfile 统一版本。SDK rc.3：server 声明为只读的 MCP 工具在 Plan 和“接受编辑”下直接执行，其余 MCP 工具在“接受编辑”下需要确认，MCP 调用可取消、默认 300 秒超时，server 配置支持 `enabledTools` / `disabledTools`；Windows 沙箱辅助程序不再经 PowerShell 写入，被安全软件移除时一次性失败并由启动横幅提示（Issue 257）；安装 ffmpeg 后 Artifact 工具可审阅视频。SDK rc.4 只改 Windows 沙箱 setup：整个 setup 只弹一次 UAC、最多等 10 分钟，稍后批准不再失败，第二个调用方等待正在进行的 setup；Space 的 setup 改在独立子进程中运行（主窗口不再卡死，子进程最长 90 分钟），启动后的卡片和设置页显示进度阶段与本地化的失败原因，SDK 的进度经新增的 `sandbox.setupProgress` 推送通道到达界面。随发：Windows 沙箱 setup 卡片（“现在设置” / “以后再说” / “完成设置”）、文件查看器“用系统默认应用打开”（`shell.openFile` 白名单通道）与 PDF 上一页修复、长 Run 中途打开实时视图时的“至少运行了 N 个命令”标记、安装包瘦身（不再随包发布 `huashu-design`，排除 pdfjs canvas，Windows 安装器 215 MB → 157 MB）、Linux x64 包原生模块按 glibc 2.28 构建。应用内 `space_manual` 与用户手册同步补齐上述说明。发布门见 [rc.4 发布记录](releases/v0.1.47-rc.4-release-readiness.md)；下方 rc.2 发布准备记录保留原语境。

> 2026-11-24 发布准备：版本基线更新为 Space `0.1.47-rc.2` / npm Registry `@kodax-ai/kodax@0.7.97-rc.2`（自 rc.1 的 SDK rc.1 升级），四个 workspace 与 lockfile 统一版本。SDK rc.2 的 RepoIntel phase 0 让默认 `auto` 模式只提供基于 git 的仓库工具，语义索引需 `repoIntelligenceMode` `full` / `light`，许可证有效时 Repointel 芯片显示 “Git”；跨模型推理不再泄漏为回复文本，新增 `glm-5.4`。随发：压缩与模型切换的时间线标记及进行中文字扫光、悬停显示的消息操作栏（最新回复常显）、待确认 Stop 记录在运行结束后自动清除；应用内 `space_manual` 改写为当前产品参考。发布门见 [rc.2 发布记录](releases/v0.1.47-rc.2-release-readiness.md)；下方 rc.1 发布准备记录保留原语境。

> 2026-11-23 发布准备：版本基线更新为 Space `0.1.47-rc.1` / npm Registry `@kodax-ai/kodax@0.7.97-rc.1`（自 beta.4 的 beta.13 升级，SDK Issue 433 / Space Issue 255），四个 workspace 与 lockfile 统一版本。随发：任务结束后不再残留“正在运行”的工具卡（扩展内部嵌套工具调用不再单独生成 View 工具项，Run 终态结算残留卡片，重开旧会话移除残留）、模型目录刷新（Claude Fable 5.2、GPT-6.x、Qwen3.8、GLM-5.3-highspeed、MiMo v2.6）与灾备默认模型对齐、settled 工具组状态芯片不再裁剪 tally；侧栏归档任务与项目收敛为底部单一 “Archived (N)” 分区（默认折叠、空时隐藏、折叠时带注意力角标，归档任务按项目分组，悬停提供取消归档与删除）；用户查询为紧凑浅蓝气泡左对齐，用户停止显示中性提示。发布门见 [rc.1 发布记录](releases/v0.1.47-rc.1-release-readiness.md)；下方 beta.4 发布准备记录保留原语境。

> 2026-11-22 发布准备：版本基线更新为 Space `0.1.47-beta.4` / npm Registry `@kodax-ai/kodax@0.7.97-beta.13`（与 beta.3 相同，本版无 SDK 变更），四个 workspace 与 lockfile 统一版本。随发 F149 侧栏生命周期（全局“置顶”区置于“项目”之上、`projects.json` 单一手动项目顺序、运行中任务按创建顺序稳定在前、先归档再删除，任务置顶/归档状态保存在 `session-flags.json`）与 composer 增强（`@` 补全列出项目文件夹并以 `@dir/` 引用发送，链接定位与文件列表仍只列文件；技能/命令标签去冗余前缀；历史引用显示与 composer 一致、发送原文逐字保留）。发布门见 [beta.4 发布记录](releases/v0.1.47-beta.4-release-readiness.md)；下方 beta.3 发布准备记录保留原语境。

> 2026-11-21 发布准备：版本基线更新为 Space `0.1.47-beta.3` / npm Registry `@kodax-ai/kodax@0.7.97-beta.13`，四个 workspace 与 lockfile 统一版本。SDK 精确固定到 beta.13（`actorSettlementConvergence` v3：每次 Stop 都到达最终结果，结算未持久化的 Run 以 `actor_settlement_not_persisted` 收尾、Session 自愈期间拒发消息并显示 `session_recovering`；轻量集成健康查询每 2 秒刷新；Session ID 改用 UUIDv7、未命名会话以末 8 位标注；SA 模式退役）；随发侧栏“需要你”的会话不再被隐藏、新打开项目置顶、设置中 ZIP 安装技能上限 32,768 文件（Issue 253）、Partner 产物文件链接可打开、`@` 文件搜索跟随 `.gitignore`、每个子 Agent 显示自己的 token 与稳定 Run 标记。见 [beta.9 适配](releases/kodax-beta9-space-adaptation.md)、[beta.8 适配](releases/kodax-beta8-space-adaptation.md)、[beta.7 适配](releases/kodax-beta7-space-adaptation.md)，发布门见 [beta.3 发布记录](releases/v0.1.47-beta.3-release-readiness.md)；下方 beta.2 发布准备记录保留原语境。

> 2026-11-09 发布准备：版本基线更新为 Space `0.1.47-alpha.5` / npm Registry `@kodax-ai/kodax@0.7.97-beta.4`，四个 workspace 与 lockfile 统一版本。当前公共接口以 [beta.4 适配](releases/kodax-beta4-space-adaptation.md)为准；发布门与验证状态见 [alpha.5 发布记录](releases/v0.1.47-alpha.5-release-readiness.md)。本版为预发布，稳定版仍是 Space v0.1.46 / KodaX 0.7.96；带日期的旧记录保留原语境，本轮不替换公开标签或安装包。

> 2026-11-05 工作树更新：SDK 已锁定正式 Registry `0.7.97-beta.2`，当前实现与验收以 [beta.2 接入记录](releases/kodax-beta2-space-adaptation.md) 为准；下列 alpha.4/beta.1 基线是已发布版本记录，本轮不替换公开标签或安装包。Workflow 作为用户显式单次功能，不再提供保存、修改等管理。

> 更新日期：2026-11-04。版本基线为 Space `0.1.47-alpha.4` / npm Registry `@kodax-ai/kodax@0.7.97-beta.1`。本版为预发布，稳定版仍是 Space v0.1.46 / KodaX 0.7.96；发布门与验证状态见 [alpha.4 发布记录](releases/v0.1.47-alpha.4-release-readiness.md)，SDK 接缝和外部验证限制单独保留。

本轮候选统一 SDK 聊天输出、图片与长正文恢复、未发送草稿、真实消息时间排序和启动进度，移除实时 Verifier 与旧 journal/replay 路径，并接入 Gemini 工具 schema 修复。当前聊天与历史浏览独立；首个有效输入才持久化普通 Coder 草稿；旧记录只经完整历史确认后隐藏，不删除。

Space 产品用法由只读 Host Tool `space_manual` 提供，SDK/CLI 机制仍由内建 `kodax_manual` 提供；组合主题保留当前 SDK 原始正文与来源。真实 Coder 与 Partner 经共享 Host 的 Space 扩展组合产品手册，SDK 内建手册不被覆盖。

当前预发布见 [0.2.0-beta.1 发布记录](releases/v0.2.0-beta.1-release-readiness.md)。上一预发布见 [0.2.0-alpha.8 发布记录](releases/v0.2.0-alpha.8-release-readiness.md)。更早版本见 [0.2.0-alpha.5 发布记录](releases/v0.2.0-alpha.5-release-readiness.md)与[发布验证](releases/v0.2.0-alpha.5-release-verification.md)。正式版见 [0.1.47 发布记录](releases/v0.1.47-release-readiness.md)与[发布验证](releases/v0.1.47-release-verification.md)。

## 我想要……

| 目标                                | 从这里开始                                                                                                                                                                |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 安装、配置、第一次完成任务          | [用户使用手册](USER_MANUAL.zh-CN.md)                                                                                                                                      |
| 快速理解界面和功能                  | [用户使用手册：界面地图](USER_MANUAL.zh-CN.md#5-界面地图)                                                                                                                 |
| 理解上下文窗口与会话 Token 的区别   | [用户使用手册：上下文窗口与会话 Token](USER_MANUAL.zh-CN.md#52-上下文窗口与会话-token-用量)                                                                               |
| 理解当前 Runtime 所有权与安全门     | [用户使用手册：Runtime Host](USER_MANUAL.zh-CN.md#runtime-host)                                                                                                           |
| 理解 Windows 托盘与跨平台退出语义   | [用户使用手册：后台托盘](USER_MANUAL.zh-CN.md#windows-后台托盘与跨平台彻底退出)                                                                                           |
| 配置或迁移 MCP、Extensions、A2A     | [用户使用手册：MCP 与 .mcpb](USER_MANUAL.zh-CN.md#mcp-与-mcpb)                                                                                                            |
| 从源码运行、测试、打包              | [运行与开发指南](USAGE.md)                                                                                                                                                |
| 了解产品目标和边界                  | [PRD](PRD.md)                                                                                                                                                             |
| 理解进程、IPC、Runtime 和数据所有权 | [HLD](HLD.md)                                                                                                                                                             |
| 查看 KodaX 能力是否已接入           | [KodaX 能力台账](KODAX_CAPABILITY_LEDGER.md)                                                                                                                              |
| 查看当前和未来 Feature              | [Feature List](FEATURE_LIST.md)                                                                                                                                           |
| 了解或开发 Partner 产品线           | [Partner 文档中心](partner/README.md)                                                                                                                                     |
| 查看 v0.1.31 的设计与实施           | [版本设计](features/v0.1.31.md) / [实施计划](features/v0.1.31-implementation-plan.md) / [人工测试指导](test-guides/FEATURE_116_v0.1.31_TEST_GUIDE.md)                     |
| 查看 v0.1.32 的设计与发布证据       | [版本设计与实施状态](features/v0.1.32.md) / [发布记录](releases/v0.1.32-release-readiness.md) / [Feature List](FEATURE_LIST.md)                                           |
| 查看 v0.1.33 的设计与发布证据       | [版本设计与实施状态](features/v0.1.33.md) / [发布记录](releases/v0.1.33-release-readiness.md) / [Feature List](FEATURE_LIST.md)                                           |
| 查看修正后 v0.1.33 的设计与人工验收 | [版本设计](features/v0.1.33.md) / [F141 人工测试指导](test-guides/FEATURE_141_v0.1.33_TEST_GUIDE.md) / [F142 人工测试指导](test-guides/FEATURE_142_v0.1.33_TEST_GUIDE.md) |
| 查看 v0.1.34 的设计与发布证据       | [Runtime 安全设计](features/v0.1.34.md) / [发布记录](releases/v0.1.34-release-readiness.md) / [Feature List](FEATURE_LIST.md)                                             |
| 查看 v1.0.0 GA 规划（原 v0.2.0）    | [v1.0.0 索引](features/v1.0.0.md) / [v0.2.0 完整设计](features/v0.2.0.md)                                                                                                  |
| 查看 v1.0.x / v1.5.0 后续规划       | [F094 发布就绪](features/v1.0.1.md) / [F139 动效](features/v1.0.4.md) / [F137 文档 Skill](features/v1.5.0.md)                                                              |
| 查看 post-v1.x OS 沙箱补强规划      | [F138 原生文档/工具 OS 沙箱设计](features/post-v1.x.md)                                                                                                                    |
| 维护或更新 Space builtin skills     | [Builtin skill 维护说明](BUILTIN_SKILLS.md)                                                                                                                               |
| 报告或核对已知问题                  | [Known Issues](KNOWN_ISSUES.md) / [已归档问题](ISSUES_ARCHIVED.md)                                                                                                        |
| 参与贡献                            | [Contributing](../CONTRIBUTING.md)                                                                                                                                        |

## 当前有效文档

扩展架构可从 [Space UI 扩展总体设计](design/space-ui-extensions.md) 进入。后续提案见 [两类扩展的能力绑定与组合交付](design/space-capability-binding.md) 和 [交给 KodaX 的独立设计任务](design/kodax-runtime-capabilities-handoff.md)。F155 已随 `0.2.0-alpha.1` 交付；F156 的 T1–T7 已完成，T8 真实 Host 验收仍在进行。

| 文档                                                 | 性质                             | 更新规则                                                                 |
| ---------------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------ |
| `README.md` / `README_CN.md`                         | 项目入口                         | 只概括公开版本和下一开发基线                                             |
| `USER_MANUAL.zh-CN.md`                               | 面向用户                         | 必须与当前 UI、快捷键和实际能力一致                                      |
| `USAGE.md`                                           | 面向开发/运维                    | 必须与 package scripts、数据路径和验证流程一致                           |
| `PRD.md`                                             | 产品目标与路线                   | 保留长期方向，明确已交付/开发中/观察项                                   |
| `DD.md`                                              | 当前详细设计                     | Product 输入、当前/历史窗口、草稿、排序、手册和退出的实际边界            |
| `HLD.md`                                             | 当前高层架构                     | 反映真实 owner、边界和降级策略                                           |
| `KODAX_CAPABILITY_LEDGER.md`                         | 能力接入事实                     | 每次 SDK/Runtime 接入后更新状态与证据                                    |
| `FEATURE_LIST.md`                                    | 版本路线图                       | 只有可交付、可验证的版本项进入 active list                               |
| `partner/README.md`                                  | Partner 产品线文档中心           | Partner 内部产品、架构、Feature、测试与融合证据从这里进入                |
| `KNOWN_ISSUES.md`                                    | 当前问题                         | 已解决项保留结论，新增问题需有复现和状态                                 |
| `BUILTIN_SKILLS.md`                                  | builtin 分发维护                 | 固定来源、许可、补丁、更新和打包完整性                                   |
| `features/v0.2.0.md`                                | 当前预发布版本设计               | 0.2.0 线设计；F152、F154、F155、F097 随 `0.2.0-alpha.1` 交付，F156 T8 与 F157 留待正式版 |
| `releases/v0.2.0-beta.1-release-readiness.md` | 当前预发布记录 | SDK `0.8.0-beta.1`（rev 13 / ADR-114）、模型重试进度与知识库边界/去重加固 |
| `releases/v0.2.0-alpha.8-release-readiness.md` | 历史预发布记录 | 侧栏筛选、跨项目搜索、消息定位和恢复跟随 |
| `releases/v0.2.0-alpha.7-release-readiness.md` | 历史预发布记录 | v7 扩展、Skill 核验、知识库访问与 PDF 提取 |
| `releases/v0.2.0-alpha.6-release-readiness.md` | 历史预发布记录 | Task Dock、后台日志、压缩阈值和五平台发布门禁 |
| `releases/v0.2.0-alpha.5-release-verification.md` | 历史预发布验证 | 同一提交的 CI、Build、Release，五平台成品验收，21 份下载与 4 份更新清单校验 |
| `releases/v0.2.0-alpha.4-release-readiness.md`       | 历史预发布记录                   | SDK `0.8.0-alpha.4`（`kodax/2` revision 11）接入、四组 Space 性能优化、Issue 269 修复、三平台本地验证与发布门禁 |
| `releases/v0.2.0-alpha.4-release-verification.md`    | 历史预发布验证                   | 同 SHA 源码门（`ci` 一次通过、`build` attempt 2 通过）、五平台成品构建与消费验收（全部 5 平台 33/33 首次零重试通过）、21 个资产与 4 份更新清单校验 |
| `releases/v0.2.0-alpha.2-release-readiness.md`       | 预发布记录                       | 在 `0.2.0-alpha.1` 之上带入其后六个修复；Windows、macOS 与 Linux VM 本地验证及发布门禁 |
| `releases/v0.2.0-alpha.2-release-verification.md`    | 预发布验证                       | 同 SHA 源码门（`ci` 与 `build` 第一次尝试通过）、tag 自第一次尝试失败的 `0c1613d3` 移到 `f47d8a32`、五平台成品构建与消费验收（release 在第二次运行的 attempt 1 成功）、21 个资产的下载校验 |
| `releases/v0.2.0-alpha.1-release-readiness.md`       | 预发布记录                       | SDK `0.8.0-alpha.3`（`kodax/2` revision 10）接入、本地自动化（F097）、Provider 档位与设置重设计、发布门禁 |
| `releases/v0.2.0-alpha.1-release-verification.md`    | 预发布验证                       | 同 SHA 源码门（`ci` 与 `build` 在第二次尝试通过）、五平台成品构建与消费验收（release 在 attempt 1 成功）、21 个资产的下载校验 |
| `test-guides/FEATURE_097_v0.2.0_TEST_GUIDE.md`       | 当前人工验收                     | 本地自动化与触发任务：工作区、触发规则、探针、恢复与确认卡                   |
| `test-guides/FEATURE_156_v0.2.12_TEST_GUIDE.md`      | 开发验收                         | 声明式 UI 扩展与精确 Skill 绑定的真实 Host 复测步骤                         |
| `features/v0.1.47.md`                                | 当前版本设计                     | 0.1.47 系列设计；当前 SDK 依赖与恢复验收见 beta.7 接入                   |
| `releases/v0.1.47-release-readiness.md`              | 当前正式发布记录                 | SDK 0.7.97 正式版接入（自定义 Provider 的 `baseProvider` 继承、循环断路器、`RUNAWAY_STREAM`、状态目录顶层匹配与沙箱凭据隔离）、rc.1–rc.11 全部契约随版、发布门禁 |
| `releases/v0.1.47-release-verification.md`           | 正式发布验证                     | 同 SHA 源码门、五平台成品构建与消费验收（release 在 attempt 6 成功）、21 个资产的下载校验                                                                        |
| `releases/v0.1.47-rc.11-release-readiness.md`        | 上一预发布记录                   | SDK rc.11 接入（Windows 宿主就地运行 `kodax-windows-sandbox.exe`、四个不可重试的原生组件错误码与对应提示、junction 配置目录）、全新配置的凭据基线提前判定、候选门禁 |
| `releases/v0.1.47-rc.10-release-readiness.md`        | 上一预发布记录                   | SDK rc.10 接入（“完全访问”只在删除重要文件夹前询问、直接写入 `extensions/` 与 `integrations/`、审查模型由 Host 读取、MiniMax 目录变更）、候选门禁 |
| `releases/v0.1.47-rc.9-release-readiness.md`         | 上一预发布记录                   | SDK 不变（rc.7）；轮换后的生产 license 公钥 `kai-prod-2026-q4`、技能设置“打开文件夹”与安装选择框从“下载”开始、候选门禁 |
| `releases/v0.1.47-rc.8-release-readiness.md`         | 上一预发布记录                   | SDK 不变（rc.7）；不支持图片输入的模型提前提示、拒收图片不留气泡、已加载历史页不复现未发送气泡、未送达/已撤回排队消息按时间留在原位、候选门禁 |
| `releases/v0.1.47-rc.7-release-readiness.md`         | 已发布预发布记录                 | SDK rc.7 接入（无法撤销命令前的询问、KodaX 状态写入询问、A2A 启动失败不阻塞）、按用户安装的 Windows 沙箱（Issue 263）、粘贴文件引用、写明系统的发布文件名、候选门禁 |
| `releases/v0.1.47-rc.6-release-readiness.md`         | 已发布预发布记录                 | SDK 不变（rc.6）；设置“已归档”页与侧栏入口（F152）、时间线末端的 Run 标记、候选门禁                                          |
| `releases/v0.1.47-rc.5-release-readiness.md`         | 已发布预发布记录                 | SDK rc.5 / rc.6 接入（被拒历史后在新会话中继续、按模型轮次计的工作预算、超大结果不再断连）、成果视图的会话产出文件（F151）、时间线图标、图片像素上限、Linux arm64 包（F150）、候选门禁 |
| `releases/v0.1.47-rc.4-release-readiness.md`         | 已发布预发布记录                 | SDK rc.4 接入（只读 MCP 工具免确认、Windows 沙箱辅助程序与 setup 子进程、视频审阅）、沙箱 setup 卡片、默认应用打开、安装包瘦身、Linux glibc 2.28、候选门禁 |
| `releases/v0.1.47-rc.2-release-readiness.md`         | 已发布预发布记录                 | SDK rc.2 接入（RepoIntel auto 仅 git、芯片 “Git”）、时间线标记、悬停操作栏、Stop 记录结算、候选门禁 |
| `releases/v0.1.47-rc.1-release-readiness.md`         | 已发布预发布记录                 | SDK rc.1 接入与工具卡结算、F149 归档分区、用户气泡与停止提示、候选门禁 |
| `releases/v0.1.47-beta.4-release-readiness.md`       | 已发布预发布记录                 | F149 置顶区与归档生命周期、composer `@` 文件夹补全、候选门禁 |
| `releases/v0.1.47-beta.3-release-readiness.md`       | 已发布预发布记录                 | beta.13 适配（Stop 收敛 v3）、Issue 253 收口、侧栏注意力与 Partner 文件链接、候选门禁 |
| `releases/v0.1.47-beta.2-release-readiness.md`       | 已发布预发布记录                 | beta.11 适配、Issue 252 收口、Run 期间历史与内置 Skill 打包修复、候选门禁 |
| `releases/v0.1.47-beta.1-release-readiness.md`       | 已发布预发布记录                 | beta.5–beta.10 适配、Issues 245–252 修复、对话实时工作显示、候选门禁       |
| `releases/v0.1.47-alpha.4-release-readiness.md`      | 已发布预发布记录                 | beta.1、macOS 通知、候选门禁与实际发布验证                               |
| `features/v0.1.45.md`                                | historical release design        | Inline ask-user conversation cards and exact KodaX 0.7.95 boundary       |
| `releases/v0.1.45-release-readiness.md`              | historical release record        | Gates, GitHub CI, artifact evidence, and regression items                |
| `test-guides/ISSUE_193_v0.1.45_REGRESSION_GUIDE.md`  | historical regression acceptance | Causal conversation order and Ctrl+R sidecar/interrupt recovery          |
| `test-guides/ISSUE_196_v0.1.45_REGRESSION_GUIDE.md`  | historical regression acceptance | Live history, queue ordering, loading, status, and compaction feedback   |
| `test-guides/ISSUE_197_v0.1.45_REGRESSION_GUIDE.md`  | historical regression acceptance | Proxy-aware build gate and shutdown-cancelled startup recovery           |
| `features/v0.1.44.md`                                | 历史 release 设计                | Native attention, background settlement, and exact KodaX 0.7.93 boundary |
| `releases/v0.1.44-release-readiness.md`              | 历史发布记录                     | Gates, GitHub CI, artifact evidence, and regression items                |
| `test-guides/FEATURE_145_v0.1.44_TEST_GUIDE.md`      | 历史回归验收                     | Cross-platform native attention badge                                    |
| `test-guides/ISSUE_189_v0.1.44_REGRESSION_GUIDE.md`  | 历史回归验收                     | Background complete-exit settlement                                      |
| `test-guides/ISSUE_190_v0.1.44_REGRESSION_GUIDE.md`  | 历史回归验收                     | Previous-boot Windows ACL recovery                                       |
| `test-guides/ISSUE_191_v0.1.44_REGRESSION_GUIDE.md`  | 历史回归验收                     | External-task empty and recoverable-error states                         |
| `test-guides/ISSUE_192_v0.1.44_REGRESSION_GUIDE.md`  | 历史回归验收                     | Quiet ordinary safe exit                                                 |
| `features/v0.1.43.md`                                | 历史 release 设计                | Runtime exit, KodaX 0.7.92, sandbox v4, and release boundary             |
| `releases/v0.1.43-release-readiness.md`              | 历史发布记录                     | Gates, GitHub CI, artifact evidence, and regression items                |
| `test-guides/ISSUE_188_v0.1.43_REGRESSION_GUIDE.md`  | 历史回归验收                     | Complete-exit settlement and recovery                                    |
| `test-guides/ISSUE_256_v0.1.43_REGRESSION_GUIDE.md`  | 历史回归验收                     | sandbox v4 / crash-outcome v2 filesystem-effect convergence              |
| `features/v0.1.42.md`                                | 历史 release 设计                | Causal transcript, latest KodaX 0.7.89, and release boundary             |
| `releases/v0.1.42-release-readiness.md`              | 历史发布记录                     | Gates, GitHub CI, artifact evidence, and regression items                |
| `test-guides/ISSUE_182_v0.1.42_REGRESSION_GUIDE.md`  | 历史回归验收                     | Canonical/live ordering and exact owner reconciliation                   |
| `test-guides/ISSUE_183_v0.1.42_REGRESSION_GUIDE.md`  | 历史回归验收                     | Terminal owner reconciliation and exact-once folding                     |
| `test-guides/ISSUE_184_v0.1.42_REGRESSION_GUIDE.md`  | 历史回归验收                     | Continued-Run turn projection and compaction boundary                    |
| `test-guides/ISSUE_185_v0.1.42_REGRESSION_GUIDE.md`  | 历史回归验收                     | Completion notification and Actor settlement v2                          |
| `features/v0.1.40.md`                                | 历史 release 设计                | KodaX 0.7.86、sandbox v3、owner reconciliation 与发布边界                |
| `releases/v0.1.40-release-readiness.md`              | 历史发布记录                     | 门禁、GitHub CI、产物证据和人工项                                        |
| `features/v0.1.39.md`                                | 历史 release 设计                | KodaX 0.7.85、Actor convergence、journal epoch 与发布边界                |
| `releases/v0.1.39-release-readiness.md`              | 历史发布记录                     | 门禁、GitHub CI、产物证据和人工项                                        |
| `features/v0.1.38.md`                                | 历史 release 设计                | KodaX 0.7.84、Session reactivation 与发布边界                            |
| `releases/v0.1.38-release-readiness.md`              | 历史发布记录                     | 门禁、GitHub CI、产物证据和发布资产                                      |
| `releases/v0.1.37-release-readiness.md`              | 历史发布记录                     | 保留 v0.1.37 门禁、GitHub CI、产物证据和人工项                           |
| `releases/v0.1.35-release-readiness.md`              | 历史发布记录                     | 保留已发布版本的门禁、产物哈希和人工项                                   |
| `test-guides/ISSUE_128_v0.1.40_REGRESSION_GUIDE.md`  | 历史回归验收                     | 覆盖 sandbox v3、打包 Windows Shell 和重启链路                           |
| `test-guides/ISSUE_178_v0.1.39_REGRESSION_GUIDE.md`  | 历史回归验收                     | 覆盖 unknown Run、精确 Stop、journal epoch 和输入去重                    |
| `test-guides/ISSUE_176_v0.1.38_REGRESSION_GUIDE.md`  | 历史回归验收                     | 覆盖 Session 重新激活、canonical 去重和跨 Session 隔离                   |
| `test-guides/ISSUE_175_v0.1.37_REGRESSION_GUIDE.md`  | 历史回归验收                     | 覆盖安全退出、daemon 恢复和多 Session 隔离                               |
| `test-guides/FEATURE_141_v0.1.33_TEST_GUIDE.md`      | 当前人工验收                     | 覆盖两种 owner、双向切换、打包闭包和真实启动                             |
| `test-guides/FEATURE_142_v0.1.33_TEST_GUIDE.md`      | 当前人工验收                     | 覆盖会话文件路径的共享文件动作                                           |
| `apps/desktop/electron/kodax/space-manual-topics.ts` | 应用内 AI 自说明                 | 与用户手册同步更新，防止 AI 给出旧操作说明                               |

## 历史文档

以下文档是历史证据，不按当前 UI 重写：

- `CHANGELOG.md`：已发布版本的变更记录；
- `features/v*.md`：对应版本当时的目标、决策和验收；
- `ADR/`：架构决策及其 superseded/rejected 状态；
- `FEATURES_ARCHIVED.md`：已经交付、取消或进入 watchlist 的 Feature；
- `ISSUES_ARCHIVED.md`：超过 30 天且已解决问题的完整调查证据；
- `docs/known-issues/`：具体问题的调查与修复记录。

阅读历史文档时，请以文档日期和版本为准，不要用它判断当前 UI。当前事实优先看用户手册、HLD、能力台账和 Feature List。

## 文档与实现的关系

```mermaid
flowchart LR
    Code["当前代码与测试"] --> Ledger["能力台账"]
    Code --> HLD["HLD"]
    Product["PRD / Feature List"] --> Design["版本设计与实施计划"]
    Design --> Code
    Code --> Manual["用户手册"]
    Manual --> InApp["应用内 space_manual"]
    Release["正式发布"] --> Change["CHANGELOG / README 正式版"]
```

文档不能仅依据计划声称“已支持”。只有代码路径、自动化测试和必要人工验收都满足后，能力台账才能标为 `supported`；只有发布完成后，README/CHANGELOG 才能把它写成公开正式版。

## 更新检查清单

涉及用户可见能力、Runtime/SDK 边界或版本状态的改动，至少检查：

1. 用户手册是否说明入口、效果、限制和风险；
2. `space-manual-topics.ts` 是否给 AI 相同答案；
3. PRD/HLD/能力台账的 owner 和状态是否一致；
4. Feature List、版本设计、测试指导是否能互相链接；
5. README 是否仍准确区分开发版与正式版；
6. Mermaid、相对链接、标题锚点和代码命令是否可用；
7. 发布后是否同步 CHANGELOG、版本号和 release links。
