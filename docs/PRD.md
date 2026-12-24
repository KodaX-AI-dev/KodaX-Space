# KodaX Space 产品需求文档（PRD）

> 2026-12-24 · [Space 0.2.0-alpha.5](releases/v0.2.0-alpha.5-release-readiness.md) 使用 KodaX 0.8.0-alpha.5（kodax/2 revision 11）。用户可为内置服务商采用建议的快速模型。批量操作保留已配置的档位。用户可以在 Quick Ask、自动化和知识库中按任务选择，关闭临时问答或丢弃服务商草稿时可取消操作。

> 2026-12-23 预发布：版本基线更新为 Space `0.2.0-alpha.4`（跳过 `0.2.0-alpha.3` 以对齐 KodaX `0.8.0-alpha.4`），锁定 npm Registry `@kodax-ai/kodax@0.8.0-alpha.4`（`kodax/2` revision 11），四个 workspace 与 lockfile 统一为 `0.2.0-alpha.4`。本版升级接入 KodaX `0.8.0-alpha.4`（rev 11 `serialScope` / `haltSerialScope`、类型化 Script `Promise<Leaf<T>>`、会话级预热 QuickJS Worker、Host v2 事件循环与全表重扫消除、Windows supervisor 60 s 启动预算）并带来四项性能优化：Windows 安装包解包文件数由 3,227 降至约 378 显著缩短安装与首次启动耗时、运行时与会话读取避免冗余扫描、Shell 探针通过后缓存 10 分钟、Wiki 快照并发与缓存加速。产品界面与既有功能范围不变，最新正式版仍为 `v0.1.47`（KodaX `0.7.97`）。发布门见 [0.2.0-alpha.4 发布记录](releases/v0.2.0-alpha.4-release-readiness.md)；下方 `0.2.0-alpha.2` 及更早记录保留原语境。

> 2026-12-22 预发布：版本基线更新为 Space `0.2.0-alpha.2`（`0.2.0` 线第二个预发布），SDK 不变，仍为 npm Registry `@kodax-ai/kodax@0.8.0-alpha.3`（`kodax/2` revision 10），四个 workspace 与 lockfile 统一为 `0.2.0-alpha.2`。本版原样携带 `v0.2.0-alpha.1` 的产品范围，只带入其后六个 Space 侧修复：Runtime 被替换（含 Runtime profile 直接替换 `runtimeId`）时清除已应答的权限请求与提问；向下读取中间消息期间，滚轮、键盘、触摸与滚动各路径都保持自动跟随关闭并在读入后恢复读者锚点；读者在读入期间到达最新行时保持跟随；Skill 动态上下文命令在进入自身进程组前被取消时按 PID 终止；Windows 打包探针按不区分大小写比较命令账号并读取含空格的账号名；刚打开的会话尚未跟随到最新行时打开的对话搜索，关闭后回到最新行。最新正式版仍为 `v0.1.47`（KodaX `0.7.97`）。发布门见 [0.2.0-alpha.2 发布记录](releases/v0.2.0-alpha.2-release-readiness.md)；下方 `0.2.0-alpha.1` 及更早记录保留原语境。

> 2026-12-21 预发布准备：版本基线更新为 Space `0.2.0-alpha.1` / npm Registry `@kodax-ai/kodax@0.8.0-alpha.3`（`kodax/2` revision 10），四个 workspace 与 lockfile 统一为 `0.2.0-alpha.1`；本版为 `0.2.0` 线首个预发布，最新正式版仍为 `v0.1.47`（KodaX `0.7.97`）。相对 `0.1.47` 对用户的可见变化：单条连续对话 transcript（不再切换历史浏览模式、重命名同步 Host、思考块耗时、文件审批展示增删行 Diff、Memory 笔记替代旧记忆页签、`/clear` 开启新对话）；Coder 与 Partner 共用的 **LLM Wiki 知识库**全覆盖工作面（4 套模板、已有目录/Obsidian 接入、内联项目选择器与显式挂载标注、只读锁定、`[[wikilink]]` 查看器、入库/Organize、双层 Lint 与快照 Diff 一键撤销）；正交 **Script 工具模式**（输入框开关与 `/script [on|off]`、可折叠 `script_exec` 卡片）；**Run 暂停/恢复、人工接管（Handoff）与后台命令/定时唤醒管理**（顶部状态条、右侧「后台与定时」分区与对话流尾部 Spinner 实时指示运行中的后台命令）；**声明式 UI 扩展与 AI 引导生成**（`space_extension_propose` 实时预览与确认安装、打包版 rev 9 精确 Skill 绑定与收据恢复）；自定义服务商支持 **OpenAI Responses API**、`models[].capabilityPreset` 与 **原生视频输入**，Provider 设置改为单列可展开行与自定义服务商双栏子视图，并可为服务商配置**快速档/深度档模型**（外部 Agent 表单在卡片下方内联编辑）；**本地自动化与触发任务**（左侧栏「自动化」工作区，跨会话持久化，时间与变化触发，0-Token 静默探针，对话内确认创建）；左侧栏**待关注条**与系统角标同口径；`/goal update|resume`、`output_limit` 自动续写保留部分正文及结构化循环断路器终态。发布门见 [0.2.0-alpha.1 发布记录](releases/v0.2.0-alpha.1-release-readiness.md)；下方 `0.1.47` 正式发布及更早记录保留原语境。

> 2026-12-10 正式发布：版本基线更新为 Space `0.1.47` / npm Registry `@kodax-ai/kodax@0.7.97`（自 rc.11 的 SDK rc.11 升级到 0.7.97 正式版），四个 workspace 与 lockfile 统一版本。本版是 0.1.47 线的首个正式发布：rc.1 至 rc.11 候选的全部功能与修复原样随版发布，Space v0.1.47 / KodaX 0.7.97 成为最新的正式版组合；Windows 与 Linux 的正式版安装经应用内更新升级，macOS 仍手动下载 DMG。本版对用户的可见变化：自定义 Provider 可以继承内置服务商——“模型与服务商”里新增或编辑自定义 Provider 时，“继承内置服务商”为可选项，列出各官方端点的预设并自动填入协议、Base URL 与默认模型；为官方端点配置第二个 API Key 并选择对应服务商后，右下角的模型选择器直接提供该内置服务商的模型列表（连同上下文与输出上限、推理设置、缓存能力与费率），不必逐个手填；协议或 Base URL 与官方地址不一致时按普通自定义端点处理，自己填写的字段始终优先。内置 MiMo Coding 改用 OpenAI 兼容协议。随 SDK 正式版带入的行为：重试、恢复、限流与自动压缩的提示稳定显示在对应回复的思考与正文之前；Windows 上的 PowerShell 命令以编码方式传递，`cmd.exe` 的多行命令在启动前被拒绝（以前会被静默截断）；模型反复发起相同的工具调用时循环断路器介入（第 3 次相同调用警告、第 5 次拦截，交替循环同理；同一工具连续失败 8 次或连续三次干预仍无进展即结束本轮运行）；模型输出陷入重复时以 `RUNAWAY_STREAM` 中止而不自动重试；纯文本模型下读图工具拒绝读取本地图片；KodaX 状态目录名只在数据目录顶层受保护，项目里同名的子目录不再被误拦；命令沙箱中的命令读不到 `auth.json` 与 MCP 的令牌、客户端凭据。已知限制：被循环断路器结束的运行显示为正常完成，没有说明拦截原因的提示；SDK 内置清单之外的工具（包括 Space 添加的工具）不重置断路器计数；自动压缩的摘要指令只经由 Provider 的 ephemeral suffix 发送（SDK Issues 480–482）。发布门见 [0.1.47 发布记录](releases/v0.1.47-release-readiness.md)；下方 rc.11 及更早的发布准备记录保留原语境。

> 2026-12-07 发布准备：版本基线更新为 Space `0.1.47-rc.11` / npm Registry `@kodax-ai/kodax@0.7.97-rc.11`（自 rc.10 的 SDK rc.10 升级）。本候选对用户的可见变化在 Windows：启动本地 Coder 服务时，宿主直接运行安装目录里自带的 `kodax-windows-sandbox.exe`，不再向 `%LOCALAPPDATA%\KodaXNativeArtifactsV3` 复制宿主副本；未开启命令沙箱时启动不再经过“复制自身”这一步，针对 rc.10 上另一台 Win10 客户机报告的启动失败（`Cannot provision protected KodaX native artifact`，缓存目录未能创建），是否解决待报告机用本版确认。开启命令沙箱时仍会在该缓存目录准备受保护副本。原生组件或缓存失败不再自动重试，启动横幅按具体原因提示：安装目录缺少文件（在安全软件中信任安装目录并恢复，或重装）、写入缓存被拒绝（放行 `kodax-windows-sandbox.exe` 与 `%LOCALAPPDATA%`，或检查目录权限）、缓存路径不受支持（缓存须位于本地 NTFS/ReFS 分区且目录内不含链接）、文件写完后消失（信任安装目录与缓存目录，或从隔离区恢复），处理后点“重试启动”；命令沙箱 setup 的右下角卡片与设置页用同样口径说明原因。失败详情保留真实的辅助程序错误，安装目录带空格时不再被截断。通过 junction 迁移到其他磁盘的配置目录可以正常启动。Windows 上更新前需先退出所有运行中的 KodaX（包括共享同一 Host 的 `kodax` 命令行），因为运行中的 Host 会占用安装目录里的 `kodax-windows-sandbox.exe`。另随发：慢机器上首次启动不再把全新配置误判为旧版本升级而去读系统钥匙串。发布门见 [rc.11 发布记录](releases/v0.1.47-rc.11-release-readiness.md)；下方 rc.10 发布准备记录保留原语境。

> 2026-12-04 发布准备：版本基线更新为 Space `0.1.47-rc.10` / npm Registry `@kodax-ai/kodax@0.7.97-rc.10`（自 rc.7、rc.8、rc.9 的 SDK rc.7 升级）。本候选对用户的可见变化：“完全访问”只在删除重要文件夹前询问——递归删除整个文件系统或某个盘符的根目录、盘符或用户主目录下的一级文件夹、用户主目录、项目根目录或其上级，或用 `rm *` 这类命令清空其中之一；`mkfs`、面向设备的 `dd`、fork 炸弹，以及项目之外更深层的删除不再弹卡，`rm -rf node_modules dist` 这类常规清理照旧不询问。“完全访问”下写入 `extensions/`、`integrations/` 不再询问，“接受编辑”与 Auto 下仍逐次询问；模型选择器里“完全访问”的模式说明（Coder 与 Partner）相应改为“只在删除重要文件夹前询问”。Auto[LLM] 的审查模型在 `~/.kodax/config.json` 的 `autoMode.classifierModel` 中设置，每个会话默认使用它，会话里另行选择的优先；Space 没有单独的设置项。MiniMax Coding 新增 MiniMax-M4（1M 上下文、支持图片输入），MiniMax-M3、MiniMax-M2.7、MiniMax-M2.7-highspeed 已下线；会话或 `config.json` 仍指定这些模型时，需要在模型选择器里改选 M4 或 M3.1-Flash（默认）。使用很短 API Key（如 `1`）的自定义 Provider 不再把一条流式回复显示成许多条前缀消息。发布门见 [rc.10 发布记录](releases/v0.1.47-rc.10-release-readiness.md)；下方 rc.9 发布准备记录保留原语境。

> 2026-12-02 发布准备：版本基线更新为 Space `0.1.47-rc.9`，SDK 不变（npm Registry `@kodax-ai/kodax@0.7.97-rc.7`）。本候选对用户的可见变化：设置 → 技能在用户目录和项目目录下各有“打开文件夹”“从文件夹安装…”“从 ZIP 安装…”；“打开文件夹”在目录不存在时先创建，再用资源管理器 / Finder 打开，把包含 SKILL.md 的技能文件夹复制进去，无需重启，下次输入 / 即可看到；两个安装选择框从“下载”目录开始，由 Space 校验后安装。企业 license 方面，轮换后的生产签发 key `kai-prod-2026-q4` 签发的 license 可以导入，`kai-prod-2026-q3` 签发的已有 license 继续有效。

> 2026-12-01 发布准备：版本基线更新为 Space `0.1.47-rc.8`，SDK 不变（npm Registry `@kodax-ai/kodax@0.7.97-rc.7`）。本候选对用户的可见变化：当前所选模型不支持图片输入时，在 composer 里附加上图片就会立刻提示（不禁用发送，移除图片或切换模型即可）；向纯文本模型（如 `glm-5.3`）发送图片不再在对话中留下未发送气泡，Space 直接按“当前模型不支持图片输入”拒绝并把草稿与图片恢复到输入框；已加载历史页的会话中因其他原因恢复到输入框的发送也不会重新沉到对话底部；未送达的中断消息和已撤回的带图排队消息按发送时间留在原位，本地命令提示（如 `/status`）留在之后排队消息的上方。发布门见 [rc.8 发布记录](releases/v0.1.47-rc.8-release-readiness.md)；下方 rc.7 发布准备记录保留原语境。

> 2026-12-01 发布准备：版本基线更新为 Space `0.1.47-rc.7` / npm Registry `@kodax-ai/kodax@0.7.97-rc.7`（自 rc.6 的 SDK rc.6 升级）。本候选对用户的可见变化：在文件管理器（资源管理器、Finder）里复制的文件可以粘贴到 composer，效果与拖入相同（项目内文件成为 `@path`，项目外文件成为文件链接，图片成为内联图片，每份草稿最多 32 个引用；只粘贴图片仍不需要打开项目）；“完全访问”在无法撤销的命令前询问（递归删除根目录、用户主目录、项目或其上层目录、项目之外的任何位置，`mkfs` / `format`、面向设备的 `dd`、fork 炸弹），`rm -rf node_modules dist` 这类常规清理不弹卡；写入 KodaX 自身状态（凭据、`config.json`、Exec Policy、项目的 `.kodax/`、`extensions/`、`integrations/`）在“接受编辑”与 Auto 下逐次询问，“完全访问”下只对 `extensions/`、`integrations/` 询问；这类卡片显示 KodaX 的询问原因，只放行本次调用，没有“始终允许”；A2A 服务启动失败不再卡住 Host 启动，“设置 → 故障排查 → 集成健康度”显示原因与修复方法并自动重试；按用户安装的 Windows 版本的命令沙箱不再误报“需要设置”（Issue 263），setup 完成但沙箱账号仍无法启动命令时如实说明原因；发布文件名写明系统与 CPU（`KodaX-Space-<版本>-windows-x64-Setup.exe`、`-macos-arm64.dmg`、`-linux-arm64.AppImage` 等），旧版本第一次应用内更新可能回退为下载整包；Linux AppImage 启动慢时不再停在启动画面（Issue 264）。发布门见 [rc.7 发布记录](releases/v0.1.47-rc.7-release-readiness.md)；下方 rc.6 发布准备记录保留原语境。

> 2026-11-30 发布准备：版本基线更新为 Space `0.1.47-rc.6`，SDK 不变（npm Registry `@kodax-ai/kodax@0.7.97-rc.6`）。本候选对用户的可见变化：已归档的项目和任务不再出现在左侧栏，集中到设置的“已归档”页（“任务”组），按项目分组，可按项目名或任务标题搜索、按类型（全部 / 项目 / 任务）和项目筛选，点任务标题在中间打开，可取消归档，删除任务 / 移除项目需确认；侧栏底部“设置”左侧常驻“已归档”入口，显示数量和需要你处理的提醒，归档成功的提示带“查看”直达该页；侧栏不再有“已归档”分组及其展开 / 折叠状态。对话运行中，进度行的 Run 标记位于左侧时间线的末端，与头像和步骤图标同线，时间线到它为止；子 Agent 行不再有自己的竖线。侧栏底部不再显示“KodaX Space”文字，“已归档”在左、“设置”在右，侧栏很窄时两者只显示图标（数量与提醒保留）；标题栏的“KodaX Space”标题加大，“Space”用主题强调色；折叠项目的标记和运行数不含置顶任务，项目展开时放不下的、需要你处理的任务汇总在“展开显示 / 展示全部”旁的标记里。发布门与验证状态见 [rc.6 发布记录](releases/v0.1.47-rc.6-release-readiness.md)。本版为预发布，稳定版仍是 Space v0.1.46 / KodaX 0.7.96；带日期的旧记录保留原语境。

> 2026-11-29 发布准备：版本基线更新为 Space `0.1.47-rc.5` / npm Registry `@kodax-ai/kodax@0.7.97-rc.6`（自 rc.4 的 SDK rc.4 升级，含 rc.5 与 rc.6 两个 SDK 版本）。本候选对用户的可见变化：同一会话连续两次被同一 Provider 和模型以相同的内容错误拒绝时，“运行出错”条说明原因很可能在会话历史里，并提供“在新会话中继续”（Host 从本会话摘要派生新会话，不调用模型，原会话保持不变，不点不会有任何改变）；长 Run 结束后不再在每个会话反复闪“正在准备会话”（Issue 262）；AMA 工作预算按模型轮次计（默认 500 轮，450 轮时询问，每次批准再加 500 轮），工具调用多的 Run 不再在第 50 轮附近被询问；“成果”视图除 Artifact 外还列出“本会话运行期间变化的文件”（含脚本生成的文件，如重新生成的 `.pptx`），可预览、用系统默认应用打开、在文件管理器中显示（F151）；对话左侧时间线用每行自己的图标代替彩色圆点（你的头像、KodaX 头像、思考、工具、运行中的弧），压缩与切换模型标记横穿时间线；自定义 Provider 可选填“图片像素上限”，超过的图片发送前先缩小；文件查看器工具栏对项目文件提供“用系统默认应用打开”和“在文件管理器中显示”；自动压缩标记显示下一次请求的估算大小和发送前压缩到的大小；超过 8000 像素边长的图片在请求中自动缩放；Linux 新增 arm64 的 AppImage 与 deb（与 x64 同为 glibc 2.28 下限，F150）。修复：composer 编辑出错后不再接受输入、中文输入法组合被打断后 Enter 失效（Issue 260）；带附件的提问不再显示内部 `<attached_paths>` 文本，文件标签保留图标与扩展名（Issue 261）；消息操作改为固定的图标按钮，指针沿行移动时按钮不再位移。发布门与验证状态见 [rc.5 发布记录](releases/v0.1.47-rc.5-release-readiness.md)。本版为预发布，稳定版仍是 Space v0.1.46 / KodaX 0.7.96；带日期的旧记录保留原语境。

> 2026-11-28 发布准备：版本基线更新为 Space `0.1.47-rc.4` / npm Registry `@kodax-ai/kodax@0.7.97-rc.4`（自 rc.2 的 SDK rc.2 升级，含 rc.3 与 rc.4）。本候选对用户的可见变化：Windows 需要命令沙箱 setup 时，启动几秒后右下角卡片提供“现在设置 / 以后再说”，setup 在独立进程中进行、窗口保持响应，整个过程只弹一次 UAC（最多等 10 分钟，稍后批准不再失败），卡片显示已用时间、当前阶段和界面语言的失败原因；文件查看器对无法显示的文件提供“用系统默认应用打开”；长 Run 中途打开实时视图时说明本轮提问在历史消息中；安装包不再带 `huashu-design` 内置 Skill 与 pdfjs canvas（Windows 安装器 215 MB → 157 MB）；Linux x64 包的原生组件按 glibc 2.28 构建；MCP 工具按 server 的只读声明决定是否免确认，MCP 调用可取消；Windows 沙箱辅助程序被安全软件移除时启动横幅给出提示（Issue 257）；安装 ffmpeg 后 Artifact 工具可审阅视频。发布门与验证状态见 [rc.4 发布记录](releases/v0.1.47-rc.4-release-readiness.md)。本版为预发布，稳定版仍是 Space v0.1.46 / KodaX 0.7.96；带日期的旧记录保留原语境。

> 2026-11-21 发布准备：版本基线更新为 Space `0.1.47-beta.3` / npm Registry `@kodax-ai/kodax@0.7.97-beta.13`，四个 workspace 与 lockfile 统一版本。本预发布在 beta.2 之上将 SDK 精确固定到 beta.13 并要求 `actorSettlementConvergence` v3：每次 Stop 都到达最终结果，结算未持久化时 Run 以 `actor_settlement_not_persisted` 结束、失败详情带 Provider 原文 `failureDetail.detail` 行、Session 后台自愈期间拒发消息（composer 显示 `session_recovering`，Stop 提示“会话恢复中”而不再红色失败重试）；集成健康（MCP/Skills/扩展）改为每 2 秒的 Host 轻量查询，不再反复全量预检；Session ID 改用 UUIDv7，未命名会话以末 8 位标注；SA 模式退役（每个根 Run 走托管 Worker）。随发：侧栏未列出的位置也提示“需要你”的会话、新打开项目置顶、Settings 技能 ZIP 安装上限 32,768 文件且超限零写入（Issue 253）、Partner 产物文件链接按唯一最优候选打开且 `@`/文件列表跟随 `.gitignore`（`locate` 可无忽略重扫）、每个子 Agent 行显示自己的 ↑/↓ token、Run 标记稳定显示且跟随不因窗口失焦丢失。当前公共接口以 [beta.9 适配](releases/kodax-beta9-space-adaptation.md)、[beta.8 适配](releases/kodax-beta8-space-adaptation.md)与 [beta.7 适配](releases/kodax-beta7-space-adaptation.md)为准；发布门与验证状态见 [beta.3 发布记录](releases/v0.1.47-beta.3-release-readiness.md)。本版为预发布，稳定版仍是 Space v0.1.46 / KodaX 0.7.96；带日期的旧记录保留原语境，本轮不替换公开标签或安装包。beta.4 历史契约 v2 与 AGENTS.md 精确路径编辑不变。

> 2026-11-08 当前工作树：Registry SDK `0.7.97-beta.3`，见 [完整适配与验收](releases/kodax-beta3-space-adaptation.md)。工作模式仅首轮 Run 接纳前选择；历史定位与整轮操作按实际 Host 能力开放；规则片段保留独立来源。以下带日期的旧版本记录保持历史语境。

> 2026-11-05 工作树更新：SDK 已锁定正式 Registry `0.7.97-beta.2`，当前实现与验收以 [beta.2 接入记录](releases/kodax-beta2-space-adaptation.md) 为准；下列 alpha.4/beta.1 基线是已发布版本记录，本轮不替换公开标签或安装包。Workflow 作为用户显式单次功能，不再提供保存、修改等管理。

> 更新日期：2026-11-04。版本基线为 Space `0.1.47-alpha.4` / npm Registry `@kodax-ai/kodax@0.7.97-beta.1`。本版为预发布，稳定版仍是 Space v0.1.46 / KodaX 0.7.96；发布门与验证状态见 [alpha.4 发布记录](releases/v0.1.47-alpha.4-release-readiness.md)，SDK 接缝和外部验证限制单独保留。
> 当前公共接口以 [beta.1 接入](releases/kodax-0.7.97-beta.1-integration.md)、[完整验收](releases/kodax-beta1-full-acceptance.md)和[补审修复](releases/kodax-beta1-claude-followup.md)为准。带日期的旧版本设计保留历史语境。

Coder 与 Partner 通过 RuntimeHostAdapter 使用 SDK 公开 Product 输入、observeView、历史分页/搜索、statistics 与 lifecycle 契约。当前 view 与历史窗口独立，Main/Renderer 不从普通正文 delta 或 journal/replay 重建第二份聊天。普通 Coder 草稿在首个有效输入保存后持久化；侧栏使用真实消息时间，历史空记录只读确认后隐藏。Space 手册入口为 `space_manual`，内建 `kodax_manual` 保留 SDK/CLI 机制。

SDK 与 Host 分别校验 `productClient:1`、`sessionDrafts:1`、`sandboxRuntime:11`、`runtimeAutoModeGuardrail:6`、`sharedSessionSettings:2` 和 `effectiveConfig:1` 等所需契约；Host 还校验 `providerCredentialBroker:2`，不能以版本号代替能力检查。Windows native bundle 整体解包并校验 manifest hash，沙箱设置需用户显式触发（启动卡片只提供入口，setup 在独立子进程中运行）；保留已有凭据、权限和退出恢复；Partner 经同一共享 Host 使用 Agent 模式、消费时业务绑定和正常 shell/write/子 Agent 能力。Artifact 随主 SDK 包提供四个公共入口；DOCX/PPTX 可使用可信安装位置的 LibreOffice，渲染诊断和 Word/WPS 保真限制仍需保留。

## 0. 中文导读（一页摘要）

2026-10-16 F147（本轮 alpha.4 集成）：用户已批准连续工作区与完整设置页面的融合方向。全部现有 Coder/Partner 功能、多项目并行、深浅/系统主题和三档视觉质量默认保留；任何功能删除须先对齐。正文、代码与长表格保持连续画布，玻璃和动效集中于局部 chrome，兼顾减少动态效果及后台/流式降载。参见 [功能保留清单](design/space-ui-integration.md) 与 [F147 设计](features/v0.1.47.md#feature_147-integrated-workspace-and-full-settings-surface)。

KodaX Space 是 KodaX 生态的**桌面客户端**——不是另一个 IDE，也不是另一个 Chatbot，而是把 KodaX 已有的能力以**桌面级体验**重新组织，并扩展到非终端用户。

- **对标定位**：本地 agent 桌面壳（对标 Claude Desktop / Codex Desktop App）+ **双面板 Code / Partner** + **Quick Ask popover**
- **不做独立 Chat 面板**：浏览器和各 provider 自家产品已覆盖 chat；桌面 app 的独特价值是本机文件 + 工具执行
- **底座复用**：直接复用 KodaX 公开 SDK/Runtime facade；Space 不通过 ACP 接入 KodaX，也不复刻 agent runtime
- **差异化**：
  1. **12+ LLM Provider 自由切换**（Claude Desktop 锁定 Anthropic、Codex Desktop 锁定 OpenAI）
  2. **Repointel 仓库智能前置注入**（专利级核心能力）
  3. **CLI ↔ Desktop session 连续性**（终端开的 session 桌面继续）
  4. **可本地离线/可自托管**（不强制云）
  5. **Skills / Hooks / Permission Mode 与 KodaX 同源**
  6. **可审计的 builtin 分发**：只打包许可证允许再分发且锁定来源/补丁/哈希的 Skill；可选外部 runtime 不伪装成内嵌能力
  7. **后台所有权可控**：Windows 关闭窗口释放 renderer 并保留可见托盘；所有平台真正退出都停止 Runtime，失败则恢复 Space，崩溃后的 Space-owned daemon 空闲自回收
- **不做**：
  - 不做独立 Chat 面板（用 Quick Ask popover 替代"临时问"场景）
  - 不做新的 IDE（不与 VS Code / JetBrains 正面竞争）
  - 不做 Cloud Sandbox VM（与 ChatGPT Agent 这类云沙箱模式划清边界）
  - 不做手机版（Phase 1）
- **当前版本链**：
  - `v0.1.30`：Coder/Partner 双 surface、workspace-first Partner、Reference External Agents 已发布
  - `v0.1.31-v0.1.33`：Runtime contract alignment + `app://space`/structured logging + typed semantic Space control
  - `v0.1.35`：learned Skill 最小安全控制面
  - `v0.1.36`：活动 Session 输入准入、历史/live 对齐与恢复隔离维护发布
  - `v0.1.37`：KodaX 0.7.83、多 Session 恢复、安全退出恢复与发布文档同步
  - `v0.1.38`：KodaX 0.7.84、Agent progress/Stop 收敛、Session 重新激活恢复与全量发布文档同步
  - `v0.1.61-v0.1.73`：仅修 bug（2026-11-29）
  - `v0.2.0`：Space 迁移到 SDK v2 Host + 连续会话 transcript（F152）
  - `v1.0.0`（原 `v0.2.0` 升级）：v2 Host、连续会话流、LLM Wiki、声明式扩展与精确绑定、本地自动化、首页与菜单贡献；`v1.0.1`–`v1.6.0`：发布就绪、侧栏搜索、本地化、语义动效、Coder/Partner 共享能力、受控浏览器、可刷新 Artifact、记忆笔记、原生文档 Skill、原生演示

---

## 1. 产品定位

### 1.1 一句话定位

> **KodaX Space 是面向开发者与代码相关知识工作者的、Provider 中立的、可自托管的 AI 桌面 agent 工作台。**

它在用户机器上做三件事：

1. 提供一个**可视化的 Coding Agent**面板（Code）——基于 KodaX。
2. 提供一个面向非纯编码任务（评审、需求拆解、研究、文档、数据转换与交付）的**Partner 面板**；它已在 `v0.1.30` 作为 workspace-first working agent 发布。
3. 作为本机 MCP / Connector / Skill / Repointel 的**统一宿主**。

辅以**Quick Ask popover**——应用内热键（macOS `⌘K`，Windows/Linux `Ctrl+K`）唤出的浮动小窗，目标语义是**无正式 session、无写工具、关闭后不保留**，用于“临时问 LLM”场景（M1 起）。当前实现需要先打开项目，使用临时 plan-mode session + 关闭时 best-effort 清理 + 显式 Continue in Coder；真正全局唤起和 Runtime `sideQuery` 仍是未来目标。

**为什么不做独立 Chat 面板**：浏览器、各 provider 自家产品（claude.ai、智谱 BigModel、Kimi、深度求索 chat 等）已经把 chat 体验做到 polished；桌面 app 的独特价值是"本机文件 + 工具执行"，做独立 chat 面板会稀释这一价值并增加无回报的工作量。临时问答需求由 Quick Ask 这种 popover 形态精确覆盖。

### 1.2 在 KodaX 生态中的位置

```text
                ┌──────────────────────────┐
                │      KodaX Space         │  ← 本文档主题：桌面 GUI 壳
                │  (Electron + React)      │
                └────────┬─────────────────┘
                         │ SDK / Runtime facade
                         ▼
                  ┌──────────────┐
                  │    KodaX     │
                  │ Runtime/Core │
                  └──────┬───────┘
                         │
       ┌─────────────────┼──────────────────┐
       ▼                 ▼                  ▼
  Coder surface     Partner surface   Repointel / MCP /
  (Space profile)   (Space profile)   External Agents
```

| 层                 | 项目                              | 对标           |
| ------------------ | --------------------------------- | -------------- |
| 内核（CLI/SDK）    | **KodaX**                         | Claude Code    |
| 知识工作 Surface   | **KodaX Space Partner**（已发布） | Claude Cowork  |
| 桌面壳（统一应用） | **KodaX Space**（本文档）         | Claude Desktop |
| 仓库智能内核       | **Repointel**（KodaX-private）    | — (无对标)     |

### 1.3 与现有 KodaX CLI/REPL 的关系

KodaX Space **不取代** CLI/REPL。三者关系：

- CLI：脚本化、CI/CD、批处理
- REPL：终端交互（Ink TUI）
- Space：桌面交互（Electron + React），并且**桌面是 session 的"第一公民展示面"**——同一个 session ID 可以在任意 surface 间漂移（这是 Claude Code 4.6+ 的 `--teleport / /desktop` 模式所验证过的）。

---

## 2. 对标分析（为什么要做、做什么、不做什么）

### 2.1 Claude Desktop 当前能力（2026 Q1 状态）

| 能力                                               | Claude Desktop                                                   | Codex Desktop App            | KodaX Space 立场                                                                            |
| -------------------------------------------------- | ---------------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------- |
| 面板组织                                           | 三 tab（Chat / Cowork / Code，Code 实际埋在 Chat icon hover 下） | 单壳多 agent                 | **双面板（Code / Partner）+ Quick Ask popover**；不做独立 Chat                              |
| MCP server 本地宿主                                | ✅ 原生                                                          | ✅ 通过 plugin/skill         | ✅ 必须对齐                                                                                 |
| 桌面扩展（`.mcpb` 一键安装）                       | ✅                                                               | ❌ 不兼容                    | ✅ 必须兼容 `.mcpb` 标准                                                                    |
| Skills / Plugins 仓库                              | 内建                                                             | 90+ plugins                  | ✅ 复用 KodaX skills + `.mcpb`；F135 随包提供审定的 `frontend-slides` 等 builtin            |
| Connector（GitHub/Slack/Notion 等图形化接入）      | ✅                                                               | ✅ 90+                       | 连接器已交付（PF002、PF004–PF006）；F153 让 Coder 也可使用                                  |
| Quick Entry / 全局热键                             | ✅ macOS only                                                    | —                            | ✅ Quick Ask / floating surfaces 已发布，继续做 Runtime 对齐                                |
| 集成终端（应用内 shell）                           | ✅                                                               | ✅ 多 tab                    | ✅ 已发布                                                                                   |
| 文件面板（diff / PDF / docx 预览）                 | ✅                                                               | ✅ 富预览                    | ✅ diff、artifact 与 Office/PDF 预览已发布                                                  |
| In-app browser plugin（agent 操控本地 dev server） | —                                                                | ✅                           | `v1.2.0` governed Electron browser（F050）；不用 MCP 代替 host policy                      |
| Routines / Automations（定时 / 事件触发）          | ✅ 云                                                            | ✅ 复用 thread               | 不做云；`v0.2.0` 建立本地、可见、可审计的 `1:N` 定时与 0-Token 变化触发器（F097，参考 KBot 同底座设计，并与 Host G02 会话级定时互补） |
| 远端 SSH session / devbox                          | ✅                                                               | ✅ alpha                     | 观察清单；没有版本承诺，先明确权限、所有权与恢复模型                                        |
| Automatic Review Agent（高风险动作经审阅子 agent） | —                                                                | ✅                           | 观察清单；F130 已关闭，不创建第二套 Advisor primitive                                       |
| 多 agent 并行可视化                                | 较新                                                             | ✅ 卖点                      | ✅ Subagent/Workflow/External Agent 投影已发布                                              |
| Cloud Sandbox / VM 执行                            | —                                                                | ✅ Cloud Tasks               | ❌ 与 ChatGPT Agent 划清                                                                    |
| 模型选择                                           | Anthropic only                                                   | OpenAI only                  | **12+ provider + 自定义** ← 关键差异                                                        |
| 自托管                                             | ❌                                                               | ❌                           | ✅ ← 关键差异                                                                               |
| 数据本地化                                         | 部分（经 Anthropic 服务器）                                      | 部分（云 task 上行）         | ✅ 默认 ← 关键差异                                                                          |
| 开源                                               | ❌                                                               | ❌（CLI 开源、Desktop 闭源） | ✅ KodaX 内核 Apache 2.0                                                                    |
| Linux                                              | ❌                                                               | ❌                           | ✅ AppImage + deb release path already ships; channel/signing trust remains F094 (`v1.0.1`) |

### 2.2 与 Cursor / Windsurf / Cline 的差异

KodaX Space **不是 IDE 替代品**。它的设计哲学是：

> "你已经有 VS Code / JetBrains 了。KodaX Space 是一个旁边的桌面助手，它能调用你的代码库，但不会试图取代你的编辑器。"

这意味着：

- 没有大型代码编辑器内核（不内嵌 Monaco 作为主面板）
- 内置的文件查看/diff 面板**为 agent 行为审计而存在**，不是编辑工作流
- 鼓励用户继续用主力 IDE 写代码、用 KodaX Space 跑 agent 与对话

### 2.3 Partner 全场景 / 全功能

> **定位（2026-11-29，[ADR-012](ADR/ADR-012-partner-is-a-session-policy-preset.md)）**：Partner 与 Coder 使用同一引擎。Partner 是一组会话策略预设（agent profile 或专家、提示词、默认 Skill、工具与租约绑定、更保守的默认权限），外加面向非技术用户的简化界面。它在编码方面比 Coder 轻——界面不暴露编码复杂度，但不移除工具——在办公和拓展方面能力更多。连接器、专家、文档 Skill、记忆笔记、知识库、输出文件、资料与证据、浏览器都是通用能力，两个界面都能使用（F153、F154、F117、F137、F050、F129）。分阶段见 §9。

Partner 与 Coder 共用同一引擎，默认侧重不同：

|              | **Coder**                      | **Partner**                                       |
| ------------ | ------------------------------ | ------------------------------------------------- |
| 工作对象     | 代码库（git repo）             | 任意知识源（本地文档 + 网络 + Connector）         |
| 侧重工具     | edit / bash / test / Repointel | read / synthesize / generate / 富格式 IO / 强 web |
| 证据标准     | diff / 测试 / verifier         | **引用与来源核验**（不杜撰、有出处）              |
| 产出物       | 代码变更（落进 repo）          | **Artifact**（报告 / slides / 表格 / 文档）       |
| Harness 目标 | correctness                    | **completeness + faithfulness**                   |

按"一份知识工作从输入到交付"的链路拆成 6 层，每层列全功能：

**1️⃣ 知识输入层（Sources）**

- 本地文件 / 文件夹作用域：任意目录（含非 git 的 Documents / Downloads），多目录混合
- 富格式读取：PDF、docx、pptx、xlsx、csv、md、图片
- 图像 / 扫描件理解：图表解读、UI 截图、OCR
- Web 研究：联网搜索 + 网页抓取 + 引用留存；并向**浏览器引擎级 web 能力**演进（JS 渲染 / 导航 / 交互 / 截图 / 结构化抽取）——由 **Space 自有有头浏览器工具**（Electron Chromium，经 v2 Host Tool 租约绑定，不走 MCP）提供，服务 Coder + Partner 双 surface，见 F050
- Connector 知识源：邮件、Slack、飞书、腾讯文档、GitHub 等；一个连接器目录，Coder 也可使用（F153）
- 知识库：LLM Wiki 形式的 markdown wiki，随时加入资料，跨项目或项目专用（F154）
- 多源汇聚：把上述来源聚成一个带出处的"研究上下文"

**2️⃣ 任务 / 能力层（Skill Packs）—— Partner 的"应用面"**

- 总结类：folder/doc 摘要、会议纪要整理、长文档压缩
- 研究类：deep-research（多源对抗核验报告）、竞品 / 文献调研
- 生成类：draft-RFC、写 PRD、周报 / 状态更新、邮件起草、生成 slides
- 抽取 / 转换类：PDF 抽表、文档格式互转、数据清洗
- 数据分析类：Excel 分析 + 图表 / 数据可视化
- 代码相关知识工作（近场，复用 Repointel）：架构文档、API 文档、changelog、PR 描述、需求拆解、评审摘要 —— **Partner 与 Coder 的天然交界，也是最先吃的差异化场景**

**3️⃣ 产出 / Artifact 层**

- Artifact 一等概念：生成的 docx/pptx/xlsx/md/报告作为可预览、可迭代、可导出的产物
- 富预览（只读渲染 PDF/docx/xlsx/pptx）
- 迭代："再改一版" —— artifact 带版本，不是一次性输出
- 导出：到指定格式 / 目录 / 直接贴进 PR、Issue、Slack

**4️⃣ 执行 / Harness 层（engine concern，依赖 KodaX）**

- Partner verification profile：以 completeness + faithfulness 为验收目标，已通过 KodaX Agent Profile/Verifier contract 接入；不再等待独立 H1-Partner 内核
- 来源核验：deep-research 那套"对抗验证 + 引用"内化进 harness
- 工具：与 Coder 相同，不按界面删减；Partner 默认权限模式更保守
- Oversight：文档写盘 / web 外呼 / Connector 访问各自的权限确认（复用 Space 现有 permission UX）

**5️⃣ 交互 / UI 层（outcome-first doc workspace）**

- 当前布局：对话居中，上下文栏与统一详情工作区（PF003）展示资料、协作、产物和交付；专家与场景模板（PF001、PF012）作为入口
- 界面隐藏编码复杂度（终端、diff、工具细节默认收起），不新增工作模式或权限状态
- 隐式入口（极简且智能）：拖一个 PDF/docx 进来、或在非 git 目录开 session → 自动判定为知识工作并切到 doc-workspace，tab 只作锚点不作唯一入口
- 多步进度（"读 3 个源 → 抽表 → 生成报告"）来自运行事实，不得由 assistant 文本臆造

**6️⃣ 复用层（不重造）**

- 直接复用 Space 已有：provider 切换、permission UX、observability、session lineage、cross-surface 漂移
- 直接复用已存在的 skill / MCP：docx / pdf / pptx / xlsx / deep-research / frontend-slides / web-search / 图像理解 —— Partner 的"引擎"其实已经散落存在，缺的是把它们**组织成一个 surface**

**与 Cowork 的边界**：不使用 "Cowork" 商标；术语用 "Partner" / "Knowledge Work"。Partner 的人群从近场（代码相关知识工作者 P2）起步，向远场（非编码知识工作者 P4）扩展。

---

## 3. 用户与场景

### 3.1 目标用户分层

| 层                                 | 画像                                           | 主要使用                               |
| ---------------------------------- | ---------------------------------------------- | -------------------------------------- |
| **P0 个人开发者**                  | 已经会用 KodaX CLI / Claude Code 的开发者      | Coder 面板 + MCP + Quick Ask           |
| **P1 团队开发者**                  | 小团队，关心 provider 切换、可观测性、可审计性 | Code + Repointel + 审计日志            |
| **P2 代码相关知识工作者**          | TL / 架构师 / 产品 / TPM                       | Code（评审）+ Partner 预览 + Quick Ask |
| **P3 企业管理员**（M3）            | 想把 KodaX 部署给一支团队                      | 策略管理、扩展白名单、provider 网关    |
| **P4 非编码知识工作者**（Phase 2） | 法务、HR、运营                                 | 等 KodaX Partner 成熟                  |

### 3.2 高优先级场景（P0-P1 必须）

| ID  | 场景                     | 现状痛点                        | Space 的解法                    |
| --- | ------------------------ | ------------------------------- | ------------------------------- |
| S1  | 多仓多 session 并行      | CLI 一窗一 session              | 桌面侧栏 + 多窗口/多 tab        |
| S2  | 切换 provider            | 改 config → 重启                | 顶栏下拉切换 + per-session 锁定 |
| S3  | 长任务进度监控           | CLI 滚屏丢失上下文              | Work 仪表盘 + 工具调用时间线    |
| S4  | Diff 审查 + 一次 approve | CLI 多次 y/n                    | 文件级 diff 面板 + 批准/驳回    |
| S5  | MCP 装好不报错           | JSON 手编                       | 一键 `.mcpb` 安装 + 健康检查    |
| S6  | Repointel 状态可见       | CLI 仅 `/status`                | 状态条 + 缓存可视化             |
| S7  | 与终端混用               | CLI 与 desktop 各自一份 session | session 跨 surface 漂移         |

### 3.3 反场景（明确不优化）

- 移动端（Phase 1 不做）
- 浏览器扩展（Phase 1 不做）
- 多人协作实时同编辑（Phase 1 不做，session 仍是单人）
- AI 自主网购、自主转账等高风险事务（永远要求显式人工确认，不做"全自动"宣传）

---

## 4. 产品原则

### 4.1 KodaX Space 五条原则

1. **Shell, not engine** — Space 是壳，不是新引擎。所有 agent 逻辑回到 KodaX 内核。
2. **Provider neutrality is sacred** — provider 切换永远是顶级操作；任何模型功能必须对 ≥ 2 个 provider 验证。
3. **Local first, cloud optional** — 默认全本地。云能力（如 Routines）是可选项，不是默认值。
4. **Oversight by design** — 任何不可逆操作（写文件、跑 bash、调网络）默认进入 review queue；用户可批量批准并配置规则。
5. **One session, many surfaces** — 同一 session 在 CLI / REPL / Space 之间无缝漂移；Space 不囤积自有状态。

### 4.2 与 KodaX 内核 PRD 的一致性

KodaX 内核的核心承诺（[KodaX/docs/PRD.md](../../KodaX/docs/PRD.md)）继续生效：

- Single-Agent First
- Harness On Demand（H0/H1/H2）
- Evidence Before Confidence
- Work-First UX

Space 仅在 UI/UX 层把这些概念**可视化**，不引入新的执行语义。

### 4.3 与 KodaX-private 的一致性

Repointel 的核心调用契约（`status / warm / preturn / context-pack / impact / symbol / process`）继续仅经本地 daemon，Space 仅作为 status 查看 + 一键 warm 的图形入口，**不直接读取 Repointel 内部数据结构**——这点对 KodaX-private 的专利布局至关重要。

---

## 5. 核心能力清单

### 5.1 核心能力（已发布基线与剩余加固）

#### 5.1.1 Code Workspace（核心面板）

- 项目选择器：列出打开过的项目（git root + 工作区目录；F149 起为一个手动顺序，新加入项目置顶一次，使用不再重排）
- 多 session 抽屉：每个 session 一行卡片（标题 / provider / 当前模式 / 最后活动）
- 主交互区：
  - 对话流（含 tool call 折叠卡片）
  - 任务状态 + AMA 模式徽标；Space 隐藏已退役的 SA 入口，旧配置在后续执行前归一为 AMA
  - 当前 reasoning effort（由 KodaX reasoning profile 提供，UI 按模型声明展示）
- 工具调用面板（右抽屉）：
  - bash：完整命令 + 输出 + 退出码
  - read/write/edit：路径 + diff
  - grep/glob：pattern + scope
  - dispatch_child_task：子 agent 树状嵌套
- 文件面板（右抽屉）：
  - 点击 diff 文件名打开
  - 内置 Monaco 只读模式 + diff 模式
  - 不做主编辑工作流（教育用户回 IDE 编辑）
- 内置终端（底部抽屉）：复用系统 shell，与 KodaX bash tool **共享 cwd**

#### 5.1.2 Quick Ask（全局轻量入口，M1 起）

替代“独立 Chat 面板”。长期设计目标是全局唤起；当前已交付的是 KodaX Space 应用内浮动小窗，问一个临时问题，发完即关。

**形态**：

- 当前应用内热键：macOS `⌘K`，Windows / Linux `Ctrl+K`；全局系统热键与自定义映射尚未交付
- 单输入框 + 单回答区，**无 session 抽屉、无 tool 调用面板、无文件抽屉**
- 顶部展示当前 provider；可临时切换且**不影响 Coder 面板**正在用的 provider
- 失焦自动收起；Esc 关闭并丢弃；窗口尺寸约 480 × 360 px

**行为**：

- 通过现有 Space session bridge 创建受限临时会话：固定 `mode='plan'`；不提供写操作入口。它当前不是 v0.1.31 RuntimeHostAdapter 的正式 managed-run surface
- 流式回答；用户回车连发可累积一次性对话上下文，但**关闭即销毁**
- 临时 session 可能短暂写入共享 session store；关闭时 best-effort 清理。只有未来公开 `sideQuery` contract 才能承诺严格不落盘
- 想多聊？提供 "Continue in Coder panel as new session" 按钮：转换为正式 Coder session（此时才落盘）

**为什么不做独立 Chat 面板**：

- 任何浏览器都能拿到 polished LLM chat（claude.ai、chatgpt.com、智谱 BigModel、Kimi、深度求索 chat、通义、豆包 等）；桌面 app 重新做 chat 没有差异化
- 桌面 app 的独特价值 = **本机文件 + 工具执行**；独立 Chat 面板把这个价值稀释，且增加后端逻辑（HLD 之前埋的"Chat 不共享 Code 后端"复杂度由此移除）
- Quick Ask 的"临时问、不持久"语义已经覆盖 Chat 面板的真实使用场景
- 国内开发者的 chat UI 习惯已被 provider 自家产品满足（智谱 / Kimi / 通义 / 豆包），桌面 app 再做一份是负产出

#### 5.1.3 Permission UX

| 模式         | UI 表现                             | KodaX 对应     |
| ------------ | ----------------------------------- | -------------- |
| Plan         | 灰底顶栏 "Read-only planning"       | `plan`         |
| Accept Edits | 蓝底顶栏 + "Auto-accept file edits" | `accept-edits` |
| Auto         | 绿底顶栏 + 项目根目录提示           | `auto`         |

权限确认弹窗组件：

```
┌────────────────────────────────────────┐
│  ⚠ Agent requests permission           │
│                                        │
│  Tool: bash                            │
│  Command: npm install -D vitest        │
│  Risk: low (project-local install)     │
│                                        │
│  ▢ Always allow `npm install`          │
│                                        │
│  [Deny]  [Allow once]  [Allow]         │
└────────────────────────────────────────┘
```

行为对齐 KodaX REPL 的 `confirmTools` / `Allow patterns`，规则写入 `~/.kodax/permissions.json`。

#### 5.1.4 Provider 管理

- 内置 12 provider 的开箱可用展示（已配 key 才亮起）
- 自定义 provider（OpenAI/Anthropic-compatible）的图形化表单
- 模型 API Key 使用 SDK 权限保护的 `auth.json`（明文、原子写入），来源由用户明确选择；普通 settings/config、Renderer 和日志不保存秘密。OS 加密存储保留用于旧凭证迁移和仍依赖它的连接器。
- 每 provider 卡片显示：模型清单 / capability matrix / 最近一次延迟
- 一键"测试连接"

#### 5.1.5 MCP 管理

- MCP server 列表 + 状态灯
- `.mcpb` 一键安装（与 Claude Desktop 兼容的扩展格式）
- 手动 JSON 模式（不强制 GUI）
- 进程崩溃自动重启 + 最近日志查看
- 工具级开关：在 session 内禁用某 MCP server 的某个 tool

#### 5.1.6 Repointel 集成

- 状态条（顶栏右侧）只展示 Runtime 已公开的 repository-intelligence 状态/诊断
- 默认 `auto` 模式只提供基于 git 的仓库工具（`repo_overview` / `changed_scope` / `changed_diff`），许可证有效时芯片显示 “Git” 而非 “idle”；语义索引、注入上下文与预热需要用户在 KodaX 配置中把 `repoIntelligenceMode` 设为 `full` 或 `light`
- warm/trace 操作仅在 Runtime capability 明确提供时出现；不把内部 hook 包装成稳定的“一键 warm”合同
- 不暴露 Repointel 内部结果对象；只展示 KodaX 内核已公开的状态字段
- 安装/未安装的引导：未安装时给一键安装指引（指向 KodaX-private 官方 release artifact）

#### 5.1.7 Session Lineage 可视化

- 把 KodaX 的 `branchable session tree` 画成图（节点 = checkpoint，边 = continuation）
- 支持回放到某 checkpoint、从某节点分叉新 session
- 与 CLI session ID 完全互通

#### 5.1.8 Cross-Surface Continuity

- "Continue in terminal" 按钮：把当前桌面 session 推到一个新 terminal 窗口
- "Pull from terminal" 命令：在 CLI 跑 `kodax --teleport-to-desktop`，桌面接收
- 协议：使用 KodaX 已发布的文件级 session/handoff 数据；CLI writer 只有在公开契约交付并通过 capability negotiation 后启用，不扩展 Space 私有 ACP 消息

#### 5.1.9 Observability 抽屉

- **当前已落地的紧凑入口**：
  - 上下文窗口按最终自动压缩阈值展示主 Agent 活动输入和分类构成；模型最大上下文与阈值分别陈述，输出容量预留不作为活动输入。
  - 会话 Token 用量累计根/子 Agent 的 Provider-reported input/output，并在可用时展示 cache read/write 与调用范围；Compact 不回退已发生用量。
  - 诊断只投影分类计数、哈希和 usage，不投影 Prompt、消息或工具正文。
- **完整抽屉仍保留的后续范围**：
  - 按 provider/模型/时间范围聚合，而不是把当前单 Session 紧凑入口冒充完整账单面板。
- 时间线视图：每一步 tool call 的开始/结束时刻
- 导出 JSON / Markdown 报告（粘到 PR/Issue）

#### 5.1.10 全局按钮反馈

- 所有 enabled 应用按钮使用同一套柔和扫光、边缘亮起、active 与键盘焦点语言，视觉基准来自 Session Token usage 控件。
- 反馈不改变动作语义：主操作、成功、警告、推理和危险操作分别使用既有语义色；全宽菜单/列表降低强度。
- Settings、Quick Ask、确认弹层等 portal surface 也必须覆盖；Windows 窗口控件、Monaco、xterm、disabled 与显式 opt-out 不被全局层接管。
- hover 只提供瞬时 sweep，键盘焦点必须稳定可见；`prefers-reduced-motion` 关闭位移动画但不移除状态提示。

### 5.2 近中期扩展（以 Feature List 为准）

- 主题（明 / 暗 / 跟随系统）
- 多窗口（不同窗口 = 不同 session）
- macOS Stage Manager / Mission Control 友好
- 设置内手动检查软件更新，确认下载与重启安装；正式版只接收正式版本，运行任务及其他客户端占用时阻止安装。未签名 macOS 构建手动下载安装包。
- 桌面通知（长任务完成、需要审批时）
- 内置终端多 tab（对标 Codex Desktop）
- 文件富预览：PDF / docx / xlsx / pptx 只读渲染（对标 Codex Desktop）
- 共享能力（F153，`v1.1.0`）：连接器目录、专家、输出文件与交付、资料与证据对 Coder 与 Partner 通用；连接器写动作另行建项和威胁建模
- LLM Wiki 知识库（F154，`v1.0.0`，已随 `0.2.0-alpha.1` 交付）：markdown wiki，随时加入资料，ingest/query/lint，无向量检索
- 记忆笔记（F117，`v1.4.0`）：两个界面共用，运行提出、用户审阅、自动召回
- **Partner（当前已发布，继续扩展）** —— 见 [ADR-012](ADR/ADR-012-partner-is-a-session-policy-preset.md)：
  - _会话策略预设与工作区_（已交付）：专家库、场景模板、统一详情工作区（PF001、PF003、PF012），非 git 作用域与隐式入口；F152 第 5 批把 Partner 执行改为 `session.policy.update` 预设
  - _Browser + Artifact 层_（`v1.2.0` 起）：governed browser 与可引用网页证据（F050），可刷新产物（F110，`v1.3.0`）。文档与研究能力由 Partner 专家库与 Skill 承担（2026-11-29 起 F051/F052 移出）
  - _Partner verification contract_（已交付）：Agent Profile、工具可见性、source-faithfulness/citation-completeness 规则；后续只按真实 eval 缺口增强，不再保留 SDK R1/R2 Blocked 占位
  - 全场景全功能见 [§2.3](#23-partner-全场景--全功能)

### 5.3 观察清单（没有版本承诺）

- 远端 KodaX runner / workspace isolation（必须先有明确执行所有权、权限和恢复模型；worktree 不作为安全沙箱）
- 社区 Skill 市场（正式 skill catalog 与 Learning Center 生命周期稳定后再评估）
- Hooks 编辑器（PreToolUse / PostToolUse）
- 更强自动审阅（仅在出现可测量的重复用户需求后扩展现有审阅路径，不创建第二套 Advisor/Review Agent primitive）
- 外部事件触发器（GitHub / Slack / Linear webhook）；本地显式 scheduler 由 F097 先建立可见、可审计的基线
- Enterprise 策略（团队 provider 网关、扩展白名单、审计日志中央化）

### 5.4 Won't-have（Phase 1 - 2 内）

- 独立 Chat 面板（由 Quick Ask popover 替代）
- 内置代码编辑器作为主工作流（不与 IDE 竞争）
- Cloud Sandbox VM / 云端 agent 执行（与 ChatGPT Agent / Codex Cloud Tasks 划清边界）
- 实时多人协作
- 移动端
- 任何把"用户全自动信任 AI 跑 1 小时无人介入"作为卖点的演示

---

## 6. 用户旅程

### 6.1 首次启动（P0 个人开发者）

```
启动应用
  → Welcome 屏：选择主语言（英 / 中）+ 主题
  → Provider 配置向导（最少配 1 个）
       展示 12 provider 卡片 + "Skip if you'll use env vars"
       env var 检测：已设的 provider 自动亮起
  → 项目选择：当前工作目录 / 浏览 / 跳过
  → Repointel 引导：已安装则一键 warm；未安装则给安装指引
  → 第一条消息引导："试试问：分析本项目结构"
```

### 6.2 日常开发（多 session 并行）

```
开窗 → 左侧抽屉点 "+ New session"
  → 选择项目根目录 / provider / reasoning mode
  → 在对话框写任务
  → 状态区展示可证实的 Runtime / Harness / Agent / approval 状态
  → 中等任务进入 Team 协作，任务卡展示实时运行状态
  → 复杂改动进入 Plan 或 Team，侧栏任务卡同步状态变化
  → 期间打开第二个 session，跑另一个仓库的评审
```

### 6.3 Code Review 旅程

```
File panel 内点击 git diff
  → KodaX agent 看到 dirty workspace，自动跑 Repointel preturn
  → 桌面端展示推荐先看的 8 个文件 + 影响面胶囊
  → 用户在文件面板批量浏览 diff
  → 在对话区问"对 packages/llm 的改动给出风险点"
  → agent 用 Repointel impact 工具补全
```

### 6.4 Quick Ask 旅程（M1）

```
用户在 VS Code 写代码遇到陌生 shell 命令
  → 在 Space 内按 ⌘K / Ctrl+K 唤出 Quick Ask 浮窗
  → 输入 "what does `tar xzf -C` do?"
  → 流式回答 3 秒返回
  → Esc 关闭，临时 session best-effort 清理
  → 不打扰当前 Coder session；严格不落盘仍等待 sideQuery contract
```

进阶：

```
用户问着问着想动手实现
  → 点击回答下方 "Continue in Coder panel as new session"
  → Quick Ask 浮窗关闭，Coder 面板新建 session 并自动注入刚才对话作为 context
  → 生成可长期保留的正式 Coder session；临时 Quick Ask session 继续 best-effort 清理
```

### 6.5 Partner 预览（M2，对标 Cowork 入口）

```
顶部使用已发布的 `[Coder] [Partner]` surface switcher；每个 surface 保持独立 session scope，Task Dock/Artifact/Sources 按 surface 语义投影。
  → 切到 Partner
  → 提示：这是 preview；适合非编码、文档/分析类任务
  → 选择工作区目录（默认排除 .git）
  → 内置 skill：summarize-folder / draft-rfc / extract-table-from-pdf
  → 任务使用 Partner 会话策略预设（专家 profile、默认 Skill、更保守的默认权限）：
       - 工具与 Coder 相同，由权限模式门控
       - 界面默认收起终端与工具细节
```

---

## 7. 信任与安全

### 7.1 数据流约束

- 所有用户文件读取**默认本地**，不上传任何 LLM provider 之外的服务
- LLM provider 流量受 KodaX 内核已有的 redact-pii 规则（如 provider 配置启用）
- API key 永不进入日志 / Span / 报错堆栈
- 桌面 telemetry 默认关闭；开启需用户显式 opt-in，仅含错误堆栈与崩溃信号，无任务内容

### 7.2 权限模型

继承 KodaX 内核三模式（`plan` / `accept-edits` / `auto`），桌面侧追加：

- **Auto[LLM]**：KodaX classifier 是单次工具调用的唯一权限决策者；合法 `allow` 不再由
  Space 的静态风险规则二次审批。只有读取明确的密钥/令牌/凭据存储，或正常工作区域外有
  具体证据会破坏系统稳定性、导致其他软件不可用的异常写操作，才应返回 `ask`。
- **正常自动化**：项目内编辑/删除/移动、Git stash，以及正常的全局依赖安装、卸载、升级、
  重装，不得仅因“属于写操作”请求确认。命令复杂、一般不确定性、网络或提权语法也不能单独
  构成 `ask`。
- **静态模式与降级**：`accept-edits`、Auto[Rules] 及 Auto guardrail 初始化失败时仍使用各自
  的确定性边界；这些规则不覆盖一个已完成的 Auto[LLM] 决策。
- **网络**：MCP server 的网络外呼按 server 粒度展示，可按 session 关闭
- **显示与录入**：Space 展示 KodaX 的 `ask` 依据并收集确认，不扩张或缩窄 Runtime 给出的权限范围。

### 7.3 Agent 工作区隔离（参考 Windows Agent Workspace）

- 默认 session 工作目录是项目 root
- "Agent sandbox" 可选模式：把工作区复制到 `.kodax/sandbox-<id>/`，agent 在副本中执行，结果用 diff 合并回主仓库（适合 untrusted skill / 实验任务）
- 与 KodaX 现有 `worktree_create` 工具集成（同一底层机制）

### 7.4 审计

- 每个 session 自动落地完整 transcript（JSONL）至 `~/.kodax/sessions/<id>.jsonl`
- "Audit view" 抽屉：按 tool 类型筛选、按时间窗筛选、导出
- 企业版（M3）：日志可远程汇集到内部 SIEM

### 7.5 内容真实性

- **不夸大自主性**：UI 文案禁止使用 "fully autonomous" / "no oversight needed" 等措辞
- 长任务只显示可证实的 Runtime 状态、Agent 活动和审批需求；内部 work-unit 兼容遥测不作为进度条或用户上限展示

---

## 8. 差异化竞争力（vs Claude Desktop）

| 维度          | Claude Desktop      | KodaX Space                        | 价值主张                                 |
| ------------- | ------------------- | ---------------------------------- | ---------------------------------------- |
| Provider 选择 | Anthropic only      | 12+ + 自定义                       | 抵抗 vendor lock-in；本地/合规模型可接入 |
| 数据驻留      | 经 Anthropic 服务器 | 本地默认                           | 国内/合规场景可用                        |
| 代码理解      | 通用                | **Repointel 仓库智能**前置         | 减少试探性阅读、降低 token、提升精度     |
| 桌面扩展      | `.mcpb`             | `.mcpb` 兼容 + KodaX skill         | 双格式                                   |
| 与 CLI 联动   | 单向 `/desktop`     | 双向 teleport，同一 session 持久化 | 终端 + 桌面无缝                          |
| 开源          | 闭源                | KodaX 内核开源（Apache 2.0）       | 可审计、可 fork、可自托管                |
| 模型成本控制  | 单一定价            | provider 切换 + token 预算面板     | 成本可见、可压                           |

---

## 9. 发布节奏与里程碑

### 9.1 已完成基线

`v0.1.30` 已超过旧 M0/M1/M2 的大量目标：Coder/Partner、Quick Ask、权限、MCP/.mcpb、Workflow、Task Dock、终端、富预览、主题、Windows/macOS/Linux 包、自动更新清单、Partner workspace-first delivery、Memory Governance 和 Reference External Agents 均已存在。旧里程碑表已归档到 Git 历史，不再作为当前 backlog。

### 9.2 当前 0.1.x 版本链

| Version lane      | Outcome                                                                                                                                                  |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v0.1.31`         | 已交付 Runtime/platform trust、`app://space`、redacted diagnostics 与 typed semantic actions                                                             |
| `v0.1.32`         | Shared Coder daemon/live state，以及 Space-owned Partner 本地 Sources、稳定引用、自动 grounded recall                                                    |
| `v0.1.33`         | KodaX 0.7.77 Runtime/Actor/history/usage 稳定化、Shell 控制与 F140 可配置关闭行为（已发布）                                                              |
| `v0.1.34`         | KodaX 0.7.78 Runtime 安全、integration resilience、Auto v4、可见彻底退出/orphan recovery、sandbox helper 打包、启动与历史回放加固                        |
| `v0.1.35`         | Learned Skill Safety Surface；复用已发布 `learningCenter:1` + `skillLearningLoop:1`，不建设超出契约的多 carrier Learning Center                          |
| `v0.1.36`         | KodaX 0.7.82、活动 Session 输入准入、history/live 对齐、跨 Session 恢复隔离与发布文档收口                                                                |
| `v0.1.37`         | KodaX 0.7.83、多 Session 恢复、安全退出恢复与发布文档同步                                                                                                |
| `v0.1.38`         | KodaX 0.7.84、Agent progress/同 owner Stop 收敛、Session 重新激活恢复、图标打包与发布文档同步                                                            |
| `v0.1.39`         | KodaX 0.7.85、Actor settlement 自动收敛、unknown after-turn、精确 Stop、输入/历史保留与 Session journal epoch 隔离                                       |
| `v0.1.40`         | KodaX 0.7.86、sandboxRuntime v3、Issue 128 打包 Shell、Issue 180 stale owner 恢复与完整发布文档同步                                                      |
| `v0.1.41`         | Latest KodaX 0.7.87 alignment, provider recovery transcript reconciliation, GLM-5.3 defaults, and complete release/manual documentation synchronization  |
| `v0.1.42`         | Latest KodaX 0.7.89 alignment, Actor settlement convergence v2, causal transcript ownership, and complete release/manual documentation synchronization   |
| `v0.1.43`         | Latest KodaX 0.7.92 alignment, SDK-owned complete-exit settlement, sandboxRuntime v4, crashOutcomeModel v2, live output segments, and documentation sync |
| `v0.1.44`         | F145 跨平台原生提醒、后台完整退出、Task Dock/Repointel/历史页头对齐、外部任务恢复态与 KodaX 0.7.93                                                       |
| `v0.1.45`         | FEATURE_032 v2 流内提问卡、KodaX 0.7.95（conversationHistory:2/runtimeExitSettlement:2/sandboxRuntime:5）、准入 Run 重连恢复与幂等发送单一气泡           |
| `v0.1.46-v0.1.60` | 维护与稳定化预留；`v0.1.45` 之后无 feature 分配                                                                                                          |
| `v0.1.61-v0.1.73` | 仅修 bug（2026-11-29）；原 feature lane 移到 `v0.2.x`，见 §9.3                                                                                           |

2026-11-29 复核：F130 已由 PF001/PF003/PF012 交付并关闭；F125/F127/F128 删除；F126 并入 F154；F101 并入 F094。

### 9.3 1.0 GA & 1.x Desktop-native expansion

> 2026-12-24 路线图重排：原 `v0.2.0` 升级为 `v1.0.0` GA，F094 移至 `v1.0.1`，小增强按 `v1.0.x` 顺延，大特性按中版本号 `v1.x.0` 递增。

| Version lane | Outcome                                                                                                                                         |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `v1.0.0`     | **1.0 GA**（原 `v0.2.0`）：SDK v2 Host + continuous transcript (F152) + LLM Wiki (F154) + UI extensions (F155/F156/F157) + local automations (F097) |
| `v1.0.1`     | Release readiness, diagnostics, channels and signing policy (F094, absorbs F101)                                                                |
| `v1.0.2`     | Sidebar search for projects and tasks (F158, renumbered from `v0.1.47` F153)                                                                    |
| `v1.0.3`     | Localization completion gate (F076)                                                                                                             |
| `v1.0.4`     | Semantic motion, scroll affordance and state emphasis (F139)                                                                                    |
| `v1.1.0`     | Shared capabilities for Coder and Partner (F153, ADR-012)                                                                                       |
| `v1.2.0`     | Governed browser and web evidence capture (F050)                                                                                                |
| `v1.3.0`     | Refreshable/versioned Partner artifacts (F110; scheduled refresh via F097)                                                                      |
| `v1.4.0`     | Memory notes for Coder and Partner (F117)                                                                                                       |
| `v1.5.0`     | Native DOCX/PDF/XLSX/PPTX Skills for Coder and Partner (F137)                                                                                   |
| `v1.6.0`     | Verified native presentations for Coder and Partner (F129)                                                                                      |

Remote runner、Notebook、knowledge graph、向量检索、desktop screen automation、`zh-Hant`、local workspace isolation 和 Connector 写操作均有价值，但在满足 [FEATURES_ARCHIVED.md](FEATURES_ARCHIVED.md#watchlist-and-reopen-gates) 的 reopen gate 前不是版本承诺。

### 9.4 post-v1.x security hardening

F138 在 `v1.x` 核心产品线（F137/F129）完成后，为已成熟的文档、Presentation 和 native adapter 执行面增加
OS 强制的文件系统、网络、进程树、凭据和 native-resource 隔离。F137/F129 先使用有界
Worker/独立子进程、私有 staging、超时取消、禁宏/链接更新和整树清理完成功能；F138 不回溯
阻塞这些功能。KodaX 0.7.78 的公开 command-sandbox facade 可作为命令 containment 原语复用，
但不替代 Space-owned 文档 staging、凭据/native-resource、打包和平台验收。

---

## 10. 成功指标

### 10.1 北极星指标

> **"过去 30 天有完成 ≥ 3 个 session 的本地用户数"**

它衡量了：装得上 + 装完真用 + 用得满意会再开 session。

### 10.2 体验指标

| 指标                                               | 目标（M1 GA） |
| -------------------------------------------------- | ------------- |
| 冷启动时间（点击图标到能输入）                     | < 3.0 s       |
| 首条 tool 调用渲染延迟（从内核 stream 到 UI 可见） | < 200 ms      |
| MCP 安装失败率                                     | < 5%          |
| Permission 弹窗 P95 处理耗时（用户决策时间不算）   | < 50 ms       |
| Provider 切换需重启次数                            | 0             |

### 10.3 业务/生态指标

| 指标                                                  | 目标（M1 GA） |
| ----------------------------------------------------- | ------------- |
| Repointel 启用率（已安装用户中默认开 premium-native） | > 60%         |
| CLI ↔ Space teleport 使用率（活跃用户）               | > 25%         |
| 12 provider 中至少 2 个被使用的用户占比               | > 35%         |
| `.mcpb` 安装的扩展数（平均每用户）                    | > 2           |

### 10.4 可信任度指标

| 指标                         | 目标 |
| ---------------------------- | ---- |
| 危险操作（黑名单命令）误漏率 | 0    |
| API key 泄露事件             | 0    |
| 静默上传任何用户文件         | 0    |

---

## 11. 非目标 / 反向声明

明确不做、不承诺：

1. **不做 IDE**：编辑器只在 review 流读取使用，不与 VS Code / JetBrains 竞争编辑工作流。
2. **不做云服务**：M3 之前不上线托管 SaaS；M3 后任何托管模块必须可关闭、可自部。
3. **不做 LLM 转发代理**：用户 key 直接打到 provider，KodaX Space 不代理（除非未来企业网关）。
4. **不做手机端**。
5. **不做"全自动 1 小时无人值守"宣传**：所有市场材料须如实体现 oversight queue。
6. **不实现** Anthropic-only 的功能为"独占卖点"：所有跨 provider 兼容是底线。

---

## 12. 风险与缓解

| 风险                               | 影响                                   | 缓解                                                                                               |
| ---------------------------------- | -------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Electron RAM/启动慢                | 用户体验差                             | 紧凑首屏 + KodaX 内核懒加载（见 [ADR-001](ADR/ADR-001-shell-electron.md) 重审条件）                |
| KodaX runtime 崩溃拖累 Space       | 用户丢失未保存对话                     | 监控崩溃工单，>5% 时切 utilityProcess（见 [ADR-003](ADR/ADR-003-kodax-integration-in-process.md)） |
| Repointel 安装失败                 | "premium-native" 永远 fallback OSS     | 安装引导带 doctor 自检；trace 显式                                                                 |
| Provider key 泄露或错误切换账号    | 安全事故                               | Key 仅存权限保护的 auth.json，固定已批准来源、绑定与 CAS；不得进入普通配置、Renderer 或日志        |
| MCP 第三方扩展恶意行为             | 用户机器被破坏                         | 默认拒绝、显式 allow-list、扩展签名验证（M2）                                                      |
| 与 Claude Desktop `.mcpb` 标准漂移 | 生态隔离                               | 紧跟上游格式；不为"差异化"而魔改                                                                   |
| Anthropic 法务对"Cowork-like"宣传  | 合规风险                               | 不使用 "Cowork" 商标；术语用 "Partner" 或 "Knowledge Work"                                         |
| KodaX-private 专利保护             | 不能在 Space 中暴露 Repointel 内部对象 | Space 严格只调用 KodaX 已暴露的 status/控制接口                                                    |

---

## 13. 开放问题（需要早期决策）

| #       | 问题                                                       | 决策                                                                                                    |
| ------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| ~~Q1~~  | ~~Electron vs Tauri？~~                                    | **Electron**，见 [ADR-001](ADR/ADR-001-shell-electron.md)                                               |
| Q2      | 是否在 Space 内置 Node runtime？                           | 是，与 KodaX bundle 同源                                                                                |
| Q3      | Linux 当前状态？                                           | AppImage/deb 与 release staging 已存在；签名、channel policy 和持续平台 smoke 由 F094（`v1.0.1`）完成。 |
| ~~Q4~~  | ~~Chat 面板是否复用 Coder session 后端？~~                 | **作废**：用 Quick Ask popover 替代独立 Chat 面板，见 [ADR-004](ADR/ADR-004-panel-model.md)             |
| Q5      | 是否提供官方"Anthropic 兼容" connectors（GitHub、Slack）？ | 是，M2，作为可选                                                                                        |
| Q6      | 名称 "Partner" 是否最终化？                                | 暂定；M2 前与法务/品牌确认                                                                              |
| Q7      | 与 Claude Desktop 的 `.mcpb` 是否做到 100% 二进制兼容？    | 是；不兼容时降级为半自动安装                                                                            |
| Q8      | Session 持久化路径是否复用 `~/.kodax/sessions/`？          | 是；Space 不引入新目录                                                                                  |
| ~~Q9~~  | ~~KodaX 集成是 in-process 还是 ACP？~~                     | **in-process**，见 [ADR-003](ADR/ADR-003-kodax-integration-in-process.md)                               |
| ~~Q10~~ | ~~是否引入 Rust？~~                                        | **按需 NAPI-RS 热路径**，见 [ADR-002](ADR/ADR-002-rust-integration-napi.md)                             |

---

## 14. 与 KodaX 内核 PRD 的对照表

| KodaX 内核 PRD 概念             | KodaX Space 中的体现                                                      |
| ------------------------------- | ------------------------------------------------------------------------- |
| Agent mode                      | Space 统一 AMA；SA 不再作为可选模式，不渲染内部多角色图                   |
| Harness On Demand（H0/H1/H2）   | Task Dock 显示真实 Harness/Agent 状态，仅在升级时显示 Round               |
| Evidence Before Confidence      | 任务完成展示 contract / handoff / verdict 摘要卡片（可折叠）              |
| Work-First UX                   | 用计划、Agent 与 Runtime 状态表达进度；不把内部 work units 伪装成轮数上限 |
| Scout-first AMA                 | UI 仅在 "Scout escalated" 时短暂高亮，不暴露 Scout/Planner 等内部角色     |
| Skill as Progressive Disclosure | Skill 显示为 "skill-active" 标签，不渲染 workflow tree                    |

---

## 15. 相关参考

- [KodaX Space HLD](HLD.md)
- [ADR 索引](ADR/README.md)
- [KodaX PRD](../../KodaX/docs/PRD.md)
- [KodaX HLD](../../KodaX/docs/HLD.md)
- [KodaX ADR](../../KodaX/docs/ADR.md)
- 公开架构与接入边界见 [ADR](ADR/README.md) 和 [KodaX 能力台账](KODAX_CAPABILITY_LEDGER.md)；内部 Repointel 设计资料未随本仓库公开。
- Claude Desktop 桌面扩展规范（`.mcpb`，参 Anthropic 公开文档）

---

## 附录 A：术语对齐

| Space 术语                   | KodaX 内核术语               | Anthropic 对应    |
| ---------------------------- | ---------------------------- | ----------------- |
| Session                      | Session / Task               | Conversation      |
| Project                      | Working directory / git root | Workspace         |
| Permission Mode              | PermissionMode               | Operating mode    |
| Provider                     | LLM Provider                 | Model             |
| Skill                        | Skill                        | Skill             |
| Connector                    | MCP server with OAuth UI     | Connector         |
| Desktop Extension（`.mcpb`） | MCP package                  | Desktop Extension |
| Agent activity               | Managed task / Actor status  | Agent activity    |
| Repointel premium-native     | Repo intelligence engine     | （无对应）        |

---

## 附录 B：UI 草图（ASCII）

### B.1 主窗口（M0：仅 Code，无 tab 切换器）

M0 状态——Partner 还没上线，所以不显示 tab，直接是 Coder workspace：

```
┌──────────────────────────────────────────────────────────────────────┐
│  KodaX Space · Code                              Provider:[zhipu▼]   │
│                                                  Mode:[auto-in-proj▼]│
├────────────┬──────────────────────────────────────────┬──────────────┤
│ Sessions   │  Session: review-auth                     │  Files       │
│            │  Repo: ~/work/myapp                       │              │
│ ● review-  │  Repointel ● premium-native               │  ▾ src/      │
│   auth     │                                           │    auth.ts   │
│ ○ refactor │  > Find security issues in src/auth.ts    │    middle.ts │
│   db       │                                           │              │
│ ○ todo-app │  ▸ read src/auth.ts (offset=0, limit=200) │  ▾ tests/    │
│            │  ▸ grep "password" src/                   │    auth.test │
│ + New      │  ▸ semantic_lookup "session token"        │              │
│            │                                           │  [open diff] │
│ Token use: │  Found 3 issues:                          │              │
│ in   12.4k │  1) Token stored in localStorage…         ├──────────────┤
│ out   3.1k │  2) Missing CSRF on /login…               │  Subagents   │
│ cache 41%  │  3) Plain-text password log…              │  · child-1   │
│            │                                           │    grep ✓    │
│ Harness H1 │  > Fix issue 1 with httpOnly cookie       │  · child-2   │
│ Round —    │                                           │    read ⟳    │
├────────────┴──────────────────────────────────────────┴──────────────┤
│  Terminal: ~/work/myapp $ ▮                                          │
└──────────────────────────────────────────────────────────────────────┘
```

M2+ 状态——Partner 上线后顶部出现 tab 切换器：

```
┌──────────────────────────────────────────────────────────────────────┐
│  KodaX Space    [Code●] [Partner]                Provider:[zhipu▼]   │
│                                                  Mode:[auto-in-proj▼]│
│  ...（其余布局同上）                                                  │
```

### B.2 权限确认弹窗

```
┌──────────────────────────────────────┐
│  ⚠ Permission requested              │
│                                      │
│  Tool      bash                      │
│  Command   npm test                  │
│  Risk      low                       │
│  Reason    Run after editing auth.ts │
│                                      │
│  ▢ Always allow `npm test`           │
│  ▢ Always allow `npm` (any args)     │
│                                      │
│         [Deny]    [Allow]            │
└──────────────────────────────────────┘
```

### B.3 Repointel 状态条

```
┌──────────────────────────────────────────────────────────┐
│ Repointel ● premium-native  warm  cache 73%  daemon ✓   │
│   [mode▼]  [warm]  [open trace]                          │
└──────────────────────────────────────────────────────────┘
```

### B.4 Quick Ask popover（M1）

当前在 Space 内按 ⌘K / Ctrl+K 唤出；系统级全局唤起是未来目标：

```
                                    ┌───────────────────────────────────┐
                                    │  Quick Ask          provider: zhipu│
                                    ├───────────────────────────────────┤
                                    │  > what does `tar xzf -C` do?     │
                                    │                                   │
                                    │  -x  extract                       │
                                    │  -z  gzip-compressed               │
                                    │  -f  read from archive file        │
                                    │  -C  change to directory before    │
                                    │      extracting                    │
                                    │                                   │
                                    │  Example:                          │
                                    │  tar xzf app.tgz -C /opt/app       │
                                    │                                   │
                                    ├───────────────────────────────────┤
                                    │  [Continue in Coder panel]  [Esc ✕]│
                                    └───────────────────────────────────┘

特性：
- 无 session 抽屉、无 tool 调用面板、无文件抽屉
- 失焦自动收起；Esc 销毁记录
- 不写入 ~/.kodax/sessions/
- 想多聊点击 "Continue in Coder panel" → 转 Coder session（此时才落盘）
```

---

> 文档结束。工程边界见 [HLD](HLD.md)，当前实施顺序与 capability gate 见 [FEATURE_LIST.md](FEATURE_LIST.md) 和 [KODAX_CAPABILITY_LEDGER.md](KODAX_CAPABILITY_LEDGER.md)。
