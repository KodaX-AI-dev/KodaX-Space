# KodaX Space 详细设计

> 2026-12-02 发布准备：版本基线更新为 Space `0.1.47-rc.9`，SDK 不变（npm Registry `@kodax-ai/kodax@0.7.97-rc.7`），四个 workspace 与 lockfile 统一版本。License：`apps/desktop/electron/license/keys.ts` 由 `scripts/sync-license-public-key.mjs` 生成，新增 `kai-prod-2026-q4`（Ed25519，`production: true`），保留 `kai-prod-2026-q3`；`license-manager.test.ts` 断言内置 kid 列表恰为这两把、均为生产 key、均可解析为 Ed25519 公钥。技能：`space-ipc-schema` 新增 `skillOpenDirectoryChannel`（输入 `{ target: 'user' | 'project', projectRoot? }` strict，输出 `{ path }`），与 `skill.install` 共用 `skillTarget` 字段；`skill/install.ts` 抽出 `ensureSkillTargetDir(target, projectRoot?)`（递归 `mkdir`、`0o700`）；`ipc/skill.ts` 的 `allowedSkillProjectRoot` 对项目目标调用 `projectStore.assertAllowed`（替代 `validateProjectRoot`），安装对话框 `defaultPath` 为 `app.getPath('downloads')`；`skill.openDirectory` 加入 `FROZEN_V0131_CODER_ENTRYPOINTS`。

> 2026-12-01 发布准备：版本基线更新为 Space `0.1.47-rc.8`，SDK 不变（npm Registry `@kodax-ai/kodax@0.7.97-rc.7`），四个 workspace 与 lockfile 统一版本。发送与图片边界：`sessionSendRejectionReasonSchema` 新增 `'image_input_unsupported'`；`modelRejectsImageInput(artifacts, providerId, model)` 依次核对 `readModelImageSupport === 'none'` 与 `@kodax-ai/kodax/media` 的 `getModelInputCapabilities`（`!image.nativeSupported || !image.sdkSupported`），mock 路由或 `KODAX_FORCE_MOCK=1` 下返回 `false`；`session.send` 在 `validateInputArtifactsForSession` 之前调用它，命中时返回 `{ accepted: false, reason: 'image_input_unsupported', queueMode }`，渲染层经 `rejectedSessionSendText`（`bottom.sendRejected.imageInputUnsupported`）走确定性拒收路径，移除临时气泡并恢复草稿与图片。提前提示边界：`provider.modelContextWindow` 用 `modelRejectsImageInput([{ kind: 'image' }], providerId, model)` 决定是否返回 `multimodalSupport: 'none'`；`activeModelRoute.ts` 提供 `useActiveModelRoute()`（统一 `ContextWindowIndicator`、`ModelEffortSelector`、`BottomBar` 的当前路由解析）与 `useActiveModelRejectsImages(enabled)`，有待发送图片且模型不支持时显示 `bottom.imageInputUnsupported`，不阻断发送。对话排序边界：`ambiguousSendFailurePatch` 在更新可见列表的同时调用 `rememberHistoryLiveUsers(sessionId, [{ ...provisional, sendFailedAmbiguously: true }])`，防止已安装历史页的会话重绘时丢失隐藏标记；`provisionalProductMessages` 将 `status === 'failed'` 的排队行拆到 `settled`，交由 `insertProductNotices` 按 `sentAt` 插在更晚的 `user` 或 `queued_user` 行之前，本地命令通知（如 `/status`）同样可插在更晚的 `queued_user` 行之前。应用内 `space_manual`（`composer`、`image-paste` 主题）与用户手册同步，SDK 自有 `kodax_manual` 不被覆盖。发布门见 [rc.8 发布记录](releases/v0.1.47-rc.8-release-readiness.md)；下方 rc.7 发布准备记录保留原语境。

> 2026-12-01 发布准备：版本基线更新为 Space `0.1.47-rc.7` / npm Registry `@kodax-ai/kodax@0.7.97-rc.7`（自 rc.6 的 SDK rc.6 升级），四个 workspace 与 lockfile 统一版本。权限边界：“完全访问”下 SDK 对无法撤销的 Shell 命令发起询问（ADR-092），请求带 `reason`、无授权建议、已有授权不匹配，回答只覆盖这一次调用；KodaX 状态的文本工具写入分三级（ADR-091）：Memory 与运行中的 Host 状态任何模式都拒绝，凭据 / `config.json` / `exec-policy.jsonc` / 项目 `.kodax/` / `extensions/` / `integrations/` 需用户逐次批准（“接受编辑”与 Auto 询问且不给授权建议，“完全访问”只对 `extensions/`、`integrations/` 询问，Plan 拒绝）。Space 侧 `permissionInteraction` 的原因来源：`runtimeReason = text(request.reason, 512)`；当 `assessment.dangerous` 且（无 `runtimeReason` 或有 `extensionAsks`）时用 `assessment.reason`，否则 `runtimeReason ?? description ?? assessment.reason`；卡片截断长度 256 → 512。沙箱边界：`SETUP_FAILURES` 新增 `launch_probe_failed → launch-failed`，`safeDiagnostic` 识别 `sandbox launch probe failed`，含 `0x8007010b` 时说明沙箱账号打不开启动检查的工作目录，否则说明无法启动测试命令。沙箱路径边界：SDK 的 `resolveToolTargetPath` 对 Windows 路径中已有的 `~数字` 短名段逐段换成长名（非链接项），`~` 与临时目录别名对权限检查和文件工具一次解析。启动边界：Linux 慢启动时窗口先于首帧显示，被不透明的启动遮盖层盖住后 Chromium 视其为被遮挡并停止绘制，`boot.rendererReady` 不再到达；Linux 现与 Windows 一样保持绘制被遮挡内容。发布资产边界：`prepare-release-files.mjs` 要求 21 个资产，文件名写明系统与 CPU。发布门见 [rc.7 发布记录](releases/v0.1.47-rc.7-release-readiness.md)；下方 rc.6 发布准备记录保留原语境。

> 2026-11-30 发布准备：版本基线更新为 Space `0.1.47-rc.6`，SDK 不变（npm Registry `@kodax-ai/kodax@0.7.97-rc.6`），四个 workspace 与 lockfile 统一版本。侧栏与归档边界：已归档的项目和任务不再进入侧栏的项目列表、置顶区或“+N 更多”弹窗；设置页 `archived` 按 F149 的口径计数（已归档项目整体算一项，未归档项目中被单独归档的任务各算一项），已归档项目的组标题提供取消归档与移除并列出它的全部任务，只含归档任务的组提供打开、取消归档与删除，删除与移除沿用现有确认弹窗；只显示当前工作面（Coder / Partner）的任务，找不到元数据的归档标记不显示、不计数；窗口外的归档任务与置顶区共用同一个按 id 补齐的 hook。打开任务先切到所属项目再切当前任务，设置页按现有逻辑关闭。旧的 `localStorage` 键 `kodax-space.archivedProjectsExpanded` 不再读写。对话边界：运行中的进度行把 Run 标记渲染为时间线轨道的最后一个节点，轨道在它处结束；子 Agent 行与进度行文字对齐，不再绘制自己的竖线；数据、IPC 与 SDK 不变。侧栏与提醒边界：折叠项目的运行数和提醒标记只统计项目下未置顶的任务；项目展开时首屏行仍优先当前任务和需要你处理的任务，`overflowCount` 大于 0 时被收起行的提醒用 `summarizeAttention` 汇总，显示在展开按钮旁；底部栏的标签只在两项带标签能并排放进内容盒时显示（`SidebarFooter` 测量自身两项的宽度，`data-labels="hidden"` 时 `.sidebar-footer-label` 不显示；所需的宽度随平台字体而异，所以不按侧栏宽度设阈值），可访问名称不变；标题栏品牌标题只改样式。应用内 `space_manual`（`sessions`、`settings`、`ui-map`、`runtime-host` 主题）与用户手册同步，SDK 自有 `kodax_manual` 不被覆盖。发布门与验证状态见 [rc.6 发布记录](releases/v0.1.47-rc.6-release-readiness.md)；本版为预发布，稳定版仍是 Space v0.1.46 / KodaX 0.7.96，带日期旧记录保留原语境。

> 2026-11-29 发布准备：版本基线更新为 Space `0.1.47-rc.5` / npm Registry `@kodax-ai/kodax@0.7.97-rc.6`（自 rc.4 的 SDK rc.4 升级，含 rc.5 与 rc.6 两个 SDK 版本），四个 workspace 与 lockfile 统一版本。失败边界：`spaceRuntimeFailureDetailSchema` 新增可选的 `historyRejected: true`，`parseRuntimeFailureDetail` 对其他取值按既有可选字段的方式净化；`ErrorNotice` 对带该标记且非取消的失败显示历史提示与“在新会话中继续”，调用新增的 Invoke 通道 `session.recover`（输入 `{ sessionId }`，输出 `{ newSessionId, createdAt, title }`，Coder daemon 路由）。Main 对只有持久化记录的源会话先恢复，再调用 Runtime `sessions.recover`（确定性的摘要种子，不调用模型，源会话不变），用 `adoptDerivedSession` 以源会话的 Runtime 设置登记派生会话，登记失败时回滚；渲染层（`lib/recoverSession.ts`）把派生会话以 `parentSessionId` 挂在源会话下并切换过去。Space 从不自动恢复。结果边界：`awaitRunResultAcrossReconnects` 在 `runs.await` 以 `response_too_large` 失败且 `runs.get` 已有终态时按状态（phase 与 terminal）收尾，不重连；没有终态则抛出。旧 Host 断连的 `invalid_frame` 分支保留，重连一次后收尾（Issue 262）。Space 不读取 `limitReached` 与 `runtimeSessionSnapshot`，预算上的停止显示为已结束的 Run，不是失败。产出文件边界（F151）：`SessionOutputTracker` 在 `session_start` 做项目快照，在 `session_complete` / `session_error` 再做一次并比对，同一 Run 内重复的 `session_start` 保留第一次快照；遍历复用 `walkProjectFiles` 的忽略规则，上限 20000 个文件，超过时只记录上限内的变化并标记 `incomplete`；只跟踪 Coder 会话，项目根由 `kodaxHost` 解析。只读通道 `session.outputFiles.list`（输出 `{ files, incomplete }`，每项含 `path`、`relPath`、`change`、`runId`、`changedAt`，最新的在前，每会话最多 500 项）与推送 `session.outputFiles.changed { sessionId }`；记录存于 `<数据根>/space/session-output-files.json`，随会话删除。“成果”视图的文件分组经 `OutputFileViewer` 复用 `FileViewer` 预览，工具栏的“用系统默认应用打开 / 在文件管理器中显示”走 `lib/openPath.ts` 的 `openFileWithSystem` / `revealPath`，`FileViewer` 对 `file-preview` 来源的项目文件提供同样的两个按钮。Provider 边界：自定义 Provider 配置新增可选 `imagePixelCap`，对默认模型与模型列表统一生效，CLI 中按模型设置的上限不显示也不改写；SDK 在请求前按该上限缩小图片。附件边界：`stripAttachmentPathOverlay` 从历史投影与已送达输入事件中去掉尾随的 `<attached_paths>` 覆盖文本，模型仍收到覆盖文本，旧会话在加载时清理（Issue 261）。Composer 边界：Lexical `onError` 把错误写入诊断日志（`composer.update_failed`）后返回，让 Lexical 恢复已提交的状态；浏览器不再报告的组合键会被清除；外部草稿恢复后把光标放到末尾（Issue 260）。对话边界：`TimelineRail` 为每行渲染自己的图标（头像、大脑、扳手、转动的弧、实心徽标），边界标记横穿时间线；自动压缩标记读取 SDK rc.6 的压缩后大小，旧 SDK 只显示前半句。打包边界：Linux arm64 与 x64 同为 glibc 2.28 下限，发布工作流在原生 `ubuntu-24.04-arm` runner 的 `quay.io/pypa/manylinux_2_28_aarch64` 容器内重编译原生模块并审计全部 ELF（F150）。应用内 `space_manual` 与用户手册补齐上述说明，SDK 自有 `kodax_manual` 不被覆盖。发布门与验证状态见 [rc.5 发布记录](releases/v0.1.47-rc.5-release-readiness.md)；本版为预发布，稳定版仍是 Space v0.1.46 / KodaX 0.7.96，带日期旧记录保留原语境。

> 2026-11-28 发布准备：版本基线更新为 Space `0.1.47-rc.4` / npm Registry `@kodax-ai/kodax@0.7.97-rc.4`（自 rc.2 的 SDK rc.2 升级，含 rc.3 与 rc.4 两个 SDK 版本），四个 workspace 与 lockfile 统一版本。沙箱边界：Windows 命令沙箱 setup 经 `sandbox-setup-process.ts` 在独立子进程中执行，主进程与窗口不再阻塞；子进程超时 90 分钟，覆盖 SDK 最长 45 分钟的锁等待与 10 分钟的 UAC 等待。SDK rc.4（SDK Issue 448）的 setup 整个过程只弹一次 UAC，稍后批准不再失败，第二个调用方等待正在进行的 setup，中途停止的 setup 会被如实报告；失败按 SDK 稳定的 setup code 映射为本地化原因（新增 `step-failed`），原始 SDK 错误与警告写入诊断日志；等待正在进行的 setup 和 UAC 提示由 SDK 负责，Space 只调用一次 setup。SDK `onProgress` 的阶段经新增的推送通道 `sandbox.setupProgress` 到达渲染层，启动卡片与设置页显示已用时间和当前阶段；中途停止的 setup 记为 `setup.interrupted`，启动卡片在“以后再说”之后仍提供“完成设置”；Windows 需要设置时启动卡片直接提供 setup。SDK rc.3 的 `mcp_call` 按目标工具注解执行：声明 `readOnlyHint` 且非 destructive 的 MCP 工具在 Plan 与“接受编辑”下直接运行，Coder 与 Partner 规则相同，其余 MCP 工具在“接受编辑”下询问、Plan 下阻断，一次会话授权覆盖该工具的任意参数；MCP 调用默认 300 秒超时（server 有进展时重新计时），停止 Run 时在 server 上取消；`ClientMcpServerConfig` 新增可选 `enabledTools` / `disabledTools`，Space 的 `.mcpb` 升级保留用户设置（`mcpb/registry.ts` `userToolFilters`），Partner 连接器运行时把 `CapabilityExecuteOptions`（abort signal）转发给基础 MCP `executeCapability`。`space-artifacts` 通过 `resolveFfmpeg` 只从固定安装位置向 SDK 传入 `ffmpegExecutable`，没有 ffmpeg 时视频审阅保持未验证。Windows 原生沙箱辅助程序由随包的 `kodax-windows-sandbox.exe` 自行写入受保护副本，写入后被移除则以 `native_artifact_removed_after_provision`（`retryable: false`）失败；启动失败原因匹配 native artifact 时，`RuntimeStartupStatus` 显示 `runtime.startup.nativeArtifactBlocked` 提示。IPC 边界：新增 Invoke 通道 `shell.openFile`（输入 `{ path, projectRoot? }`，输出 `{ opened, reason?: not-found | not-allowed | unsupported-type | failed }`），渲染层与主进程共用 `isSystemOpenableFilePath`（固定的文档/媒体扩展名白名单），路径沿用 `shell.revealPath` 的允许列表（已登记项目、KodaX 与 Space 数据目录，拒绝网络路径），主进程对符号链接解析后的真实路径再校验一次并要求常规文件；`openPath` 仍不对任意文件开放。对话边界：实时窗口在某轮中间打开时（首个内容行不是提问），历史边界显示 `conversation.savedPageTurnStart`，首个提问之前的工具组带 `partial` 标记并显示“至少运行了 N 个命令”，该标记属于工具组投影身份的一部分。打包边界：不再随包发布 `huashu-design`，排除 `@napi-rs/canvas` 与 `pdfjs-dist/legacy`，安装包排除规则作用于 `dist-electron` 与 `apps/desktop/dist`，渲染层生产构建不再输出 source map；发布工作流在 manylinux_2_28 容器中重编译 `better-sqlite3` 与 `node-pty`，并用 `scripts/check-linux-glibc.mjs` 校验包内全部 ELF 的 glibc / libstdc++ 符号版本。应用内 `space_manual` 与用户手册补齐上述说明，SDK 自有 `kodax_manual` 不被覆盖。发布门与验证状态见 [rc.4 发布记录](releases/v0.1.47-rc.4-release-readiness.md)；本版为预发布，稳定版仍是 Space v0.1.46 / KodaX 0.7.96，带日期旧记录保留原语境。

> 2026-11-24 发布准备：版本基线更新为 Space `0.1.47-rc.2` / npm Registry `@kodax-ai/kodax@0.7.97-rc.2`（自 rc.1 的 SDK rc.1 升级），四个 workspace 与 lockfile 统一版本。SDK rc.2 的 RepoIntel phase 0 把默认 `auto` 模式收敛为基于 git 的 `repo_overview` / `changed_scope` / `changed_diff`，语义工具、注入上下文与索引预热需要 `repoIntelligenceMode` `full` / `light`，索引从工作区 `.agent/repo-intelligence/` 移到 `<config home>/repo-intelligence/`；`repointel.status` 输出新增 `configuredMode`，许可证有效且处于 `auto` 时 Repointel 芯片显示 “Git”（绿点）而不是 “idle”。跨模型推理只经目标的 reasoning 通道重放、不再成为回复文本（SDK Issue 441），Gemini 把他模型的工具调用重放为真实调用（SDK Issue 442），`zhipu-coding` 新增 `glm-5.4`。对话边界：本地通知与 `slashExec` 结果新增可选 `marker`（`compaction` 带 `tokensBefore` / `tokensAfter`，`model_change` 带 `from` / `to`），随本地通知持久化并经历史窗口读回，`content` 保留纯文本供复制与查找；`/compact`、`/model` 与模型选择器以居中的时间线标记呈现，连续的模型切换在渲染层合并；进行中的状态标签带文字扫光，压缩中在标记落点显示实时胶囊；消息脚注（复制 / fork / 回退 / 时间）在悬停整条消息或键盘聚焦时显示，最新一条回复常显；当前 Session 的待确认 Stop 记录在其 Run 被报告为 `lastTerminalRun` 后自动清除。应用内 `space_manual` 改写为当前产品参考（去掉版本与 Issue 历史），SDK 自有 `kodax_manual` 不被覆盖。发布门与验证状态见 [rc.2 发布记录](releases/v0.1.47-rc.2-release-readiness.md)；本版为预发布，稳定版仍是 Space v0.1.46 / KodaX 0.7.96，带日期旧记录保留原语境。

> 2026-11-23 发布准备：版本基线更新为 Space `0.1.47-rc.1` / npm Registry `@kodax-ai/kodax@0.7.97-rc.1`（自 beta.4 的 beta.13 升级，SDK Issue 433 / Space Issue 255），四个 workspace 与 lockfile 统一版本。本候选在 beta.13 契约之上收敛工具卡显示：扩展处理器经 `scope.invokeTool` / `executeProcess` 发起的嵌套工具调用不再生成 View 工具项（仍经权限、沙箱与审批，审批卡按工具名与输入显示），Run 终态把残留 `running` / `awaiting_approval` 项结算为 `cancelled`，重开旧会话移除无结果且无对应 `tool_use` 的旧记录；模型目录与灾备默认模型随之刷新（Claude Sonnet 5.5、GPT-6.2 Sol、Qwen3.8 Max、MiMo v2.6 Pro），settled 工具组状态芯片不再裁剪 tally。随发：F149 归档分区收敛为底部单一 “Archived (N)”（默认折叠、空时隐藏、注意力角标、按项目分组、悬停取消归档/删除）、用户查询紧凑浅蓝气泡与中性“已停止”提示、跳转按钮居中。发布门与验证状态见 [rc.1 发布记录](releases/v0.1.47-rc.1-release-readiness.md)；本版为预发布，稳定版仍是 Space v0.1.46 / KodaX 0.7.96，带日期旧记录保留原语境。

> 2026-11-21 发布准备：版本基线更新为 Space `0.1.47-beta.3` / npm Registry `@kodax-ai/kodax@0.7.97-beta.13`，四个 workspace 与 lockfile 统一版本。本预发布在 beta.2 之上将 SDK 精确固定到 beta.13 并要求 `actorSettlementConvergence` v3：每次 Stop 都到达最终结果，结算未持久化时 Run 以 `actor_settlement_not_persisted` 结束、失败详情带 Provider 原文 `failureDetail.detail` 行、Session 后台自愈期间拒发消息（composer 显示 `session_recovering`，Stop 提示“会话恢复中”而不再红色失败重试）；集成健康（MCP/Skills/扩展）改为每 2 秒的 Host 轻量查询，不再反复全量预检；Session ID 改用 UUIDv7，未命名会话以末 8 位标注；SA 模式退役（每个根 Run 走托管 Worker）。随发：侧栏未列出的位置也提示“需要你”的会话、新打开项目置顶、Settings 技能 ZIP 安装上限 32,768 文件且超限零写入（Issue 253）、Partner 产物文件链接按唯一最优候选打开且 `@`/文件列表跟随 `.gitignore`（`locate` 可无忽略重扫）、每个子 Agent 行显示自己的 ↑/↓ token、Run 标记稳定显示且跟随不因窗口失焦丢失。当前公共接口以 [beta.9 适配](releases/kodax-beta9-space-adaptation.md)、[beta.8 适配](releases/kodax-beta8-space-adaptation.md)与 [beta.7 适配](releases/kodax-beta7-space-adaptation.md)为准；发布门与验证状态见 [beta.3 发布记录](releases/v0.1.47-beta.3-release-readiness.md)。本版为预发布，稳定版仍是 Space v0.1.46 / KodaX 0.7.96；带日期的旧记录保留原语境，本轮不替换公开标签或安装包。beta.4 历史契约 v2 与 AGENTS.md 精确路径编辑不变。

> 2026-11-08 当前工作树：Registry SDK `0.7.97-beta.3`，见 [完整适配与验收](releases/kodax-beta3-space-adaptation.md)。工作模式仅首轮 Run 接纳前选择；历史定位与整轮操作按实际 Host 能力开放；规则片段保留独立来源。以下带日期的旧版本记录保持历史语境。

> 2026-11-05 工作树更新：SDK 已锁定正式 Registry `0.7.97-beta.2`，当前实现与验收以 [beta.2 接入记录](releases/kodax-beta2-space-adaptation.md) 为准；下列 alpha.4/beta.1 基线是已发布版本记录，本轮不替换公开标签或安装包。Workflow 作为用户显式单次功能，不再提供保存、修改等管理。

2026-11-07 设置导航源码优化：F147 改为分组直达页面，MCP/技能/外部 Agent 独立可见，外观独立，压缩与 Workflow 限制同页，健康/迁移/诊断归排障，版本/更新/授权归关于。六个旧设置输入在边界映射，内部页面状态不复用旧 runtime 类别；面板首访挂载、访问后保留本次打开期间的草稿，共享读取不重置表单。配置写入与会话语义不变，不增加模型调用。设计与证据见 [实施记录](research/settings-navigation-implementation-2026-11-07.md)。下方六分类描述保留为已发布 alpha.4 的历史基线。

Issues 230/232（纳入 alpha.4）：Linux 与 Windows 共用自绘窗口操作按钮。更新设置通过只读 `updater.getState` 获取本地状态；`updater.check` 才联网，`updater.download` 与 `updater.install` 各携带用户确认的版本。Main 关闭自动下载/退出安装，独立校验稳定及预发布通道。安装回调在现有完全退出链路确认 Runtime 停止、本地清理及诊断刷新完成后执行；任务、对等客户端、超时或恢复不能绕过该屏障。详见 [排查与验证记录](research/kylin-window-sandbox-and-manual-updates-2026-10-28.md)。

F147（工作区与设置集成纳入 alpha.4）：Shell 内设置工作面复用全部六分类面板，保留面板 tab ID 与语义控制接口；后台 workspace 保持挂载并隐藏/inert，Portal 详情通过 `FloatingSurfaceHost.suspended` 暂停可见性、焦点与键盘捕获而保留子组件。外观直接共用原 appStore 主题/质量键；正文连续实色、局部 chrome 玻璃。功能映射与回归边界见 [实施清单](design/space-ui-integration.md)。

更新日期：2026-11-04。版本基线为 Space `0.1.47-alpha.4` / npm Registry `@kodax-ai/kodax@0.7.97-beta.1`。本版为预发布，稳定版仍是 Space v0.1.46 / KodaX 0.7.96；发布门与验证状态见 [alpha.4 发布记录](releases/v0.1.47-alpha.4-release-readiness.md)，SDK 接缝和外部验证限制单独保留。

本文描述当前公共边界。高层结构见 [HLD](HLD.md)，共享输出的决策见 [ADR-010](ADR/ADR-010-sdk-product-output.md)，完整迁移清单见 [SDK 迁移](features/SDK_0.7.97_MIGRATION.md)。

## alpha.4 产品边界

真实 Coder 与 Partner 使用同一 SDK Host；Partner 使用 Agent 画像与消费时业务绑定，正常 shell/write/子 Agent 能力保留。工作模式、模型、权限独立；Host 的首轮前锁定事实与 revision/CAS 控制模式选择，首轮接纳后保持原模式。

Provider 与稳定客户端凭据使用 SDK 权限受限的 auth.json，不依赖系统 Keychain；显式来源、迁移和连接身份校验保留。Mac 使用 ad-hoc 应用签名支持 Electron 42 通知，SDK 原生资源不重签以保留哈希；OS 接收事件与系统横幅/声音分开。

## 输入与执行

Renderer 经 Zod IPC 提交用户输入。可信 Main 捕获稳定 `inputId`、Provider allowlist、凭据和 Host Tool lease、Workflow policy，再由 `RuntimeHostAdapter` 提交 SDK Product 输入。重试、排队和 steer 沿用 SDK 接受的输入身份与原授权；队列接受不虚构未来 `runId`。密钥不经过 Renderer 或普通 IPC。

SDK 决定执行、权限协商、队列交付、工具调用与 canonical 历史写入。Space 不修改 Registry 包，也不为特定模型重写内置工具 schema。alpha.6 已将 `relationship_scan.depth` 定义为整数范围 1–3，保持数字输入。

普通 Coder 创建时明确声明草稿，并要求 SDK 与 Host `sessionDrafts:1`。SDK 在首个有效输入保存时持久化会话；未发送草稿只保留在 Host 内存。Partner 与 Quick Ask 保留各自执行和临时会话边界。

## 当前输出与历史

共享 Coder/Partner 的正文入口是 SDK `sessions.observeView` 的完整有序快照。Main 将公开显示项投影为 IPC 数据，Renderer 按 opaque item ID 和 SDK 顺序显示正文、思考、工具、用户图片与 Artifact；不从普通 delta 或私有 journal 重建正文。

初始读取、实时 observer 帧及终态刷新共用有序写入队列。长正文补读校验 item 身份、revision、offset、长度与期限，过期结果不能覆盖更新快照。

历史浏览窗口使用 `readHistory`，正文与搜索使用 SDK 公共读取接口。它与当前 view 分开选择，不拼成第二份聊天。Fork/Retry/Rewind 使用 SDK 提供的 `entryId/sourceRevision` 边界；不得将显示项 ID 猜成历史 entry ID，也不得按内容去重。

## 会话列表

SDK 提供真实用户/助手消息时间 `lastMessageAt`；Main 转为 IPC 毫秒值。设置、名称、Actor 与元数据保存不能覆盖它。Fork 保留来源消息时间，Renderer 单独保留新发送输入的本地活动时间，兼容缺失该事实的旧记录。

旧的无标题、零消息记录只有在完整 SDK 历史确认没有可恢复内容后才隐藏；原文件不删除。有旧分支、通知、错误、Artifact、扩展或恢复状态的记录继续显示。过滤后再应用侧栏数量限制，空标题显示本地化名称。

## 产品手册与宿主工具

共享 Coder/Partner 通过只读 Host Tool `space_manual` 获取 Space UI、Provider、Settings、Workflow 和快捷键说明。`buildSpaceManual` 保留安装 SDK 的原始机制主题、aliases 和 sources，再合成 Space 操作说明。

SDK 内建 `kodax_manual` 保持 SDK/CLI 机制职责；共享 Host 不覆盖该工具。Coder/Partner 通过同一 Space 扩展使用组合主题；真实产品路径不依赖历史 inline owner。Artifact 和其他 Host Tools 继续使用按 Run 绑定的 lease 与权限作用域。

## 失败、统计与退出

Space 保留 SDK 的结构化失败分类、原显示项身份与重试信息；仅有 failed Run 事实时补诊断通知，不伪造助手正文或成功终态。Provider 空流缺少完成标记仍是错误，不放宽流完整性校验。

上下文压力与累计 Session Token 是两个独立事实，均消费 SDK statistics/execution facts。启动进度只表示本地连接阶段，SDK ready 不等于 Space 当前会话就绪。实时 Sidecar Verifier 和 `/verifier-log` 已移除；Stall logging 与旧历史保留，结果检查通过工具证据和 `visual-review` 完成。

客户端退出沿用同一 requestId 的 SDK lifecycle 回执与持久恢复身份，只取消本客户端工作并保护其他在线客户端。接受、工作清理和精确退出分别处理；unknown 不当作成功，不按缓存 PID/PGID 强杀进程。

## 发布边界

根目录、Desktop、共享 IPC 和 UI 包统一版本，root/Desktop/lockfile 与安装包必须包含相同 Registry SDK。依赖门校验 tarball integrity、公开能力及完整 native bundle，安装包 smoke 校验解包字节并启动真实应用。

alpha.4 候选的验证和完成门见 [alpha.4 发布记录](releases/v0.1.47-alpha.4-release-readiness.md)；当前候选见文首 [beta.3 发布记录](releases/v0.1.47-beta.3-release-readiness.md)。历史 release/research 记录保留原版本和文件指纹；局部测试或 Windows 构建不代表跨平台、外部账号或完整 F121/F141 人工验收完成。

## 共享 Host 恢复（Issue 222 / SDK alpha.7）

首次连接及可恢复断线后的 ensure 使用 `daemonLifecycle: interactive`，仅为 SDK 新建 Host 请求默认 30 秒空闲回收；不向已有 Host 强加 `daemonOrphanExit` 要求。SDK 静态能力仍检查 orphan 支持，动态 Host 保留其他 Product/权限/凭据契约、安装 build 和 owner 校验。被动 reconnect 不改变生命周期，保留实际连接的 profile。旧 Host 的替换由 SDK preflight 与精确退出证明决定；活动工作、未验证 owner 和永久不兼容不会变成强制终止授权。

每次初始化持有独立 AbortController 并传入 `daemonStartupSignal`。close 先关闭接纳再取消启动；身份存储迟到返回必须先检查 signal，禁止之后创建 Host。可恢复错误继续等待并重连所选 SDK view；Run 只重新观察既有身份，不重提输入或执行工具。退出仍使用 SDK 显式完整退出契约，包括已复用的 retained Host。验证与已知边界见[当前证据](releases/kodax-0.7.97-alpha.7-integration.md)。
