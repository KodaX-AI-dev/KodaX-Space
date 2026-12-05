# KodaX Space 文档中心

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

当前发布范围、跨平台门禁和 SDK/真机边界见 [rc.5 发布记录](releases/v0.1.47-rc.5-release-readiness.md)。旧 alpha.2–rc.4 发布资料保留原版本指纹；rc.3 未发布，其准备内容并入 rc.4。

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
| 查看 v0.2.15 文档 Skill 规划        | [F137 设计](features/v0.2.15.md) / [F139 设计](features/v0.2.16.md)                                                                                                       |
| 查看 post-v0.5.x OS 沙箱补强规划    | [F138 原生文档/工具 OS 沙箱设计](features/v0.5.x-plus.md)                                                                                                                 |
| 维护或更新 Space builtin skills     | [Builtin skill 维护说明](BUILTIN_SKILLS.md)                                                                                                                               |
| 报告或核对已知问题                  | [Known Issues](KNOWN_ISSUES.md) / [已归档问题](ISSUES_ARCHIVED.md)                                                                                                        |
| 参与贡献                            | [Contributing](../CONTRIBUTING.md)                                                                                                                                        |

## 当前有效文档

| 文档                                                 | 性质                             | 更新规则                                                                                                                                                                               |
| ---------------------------------------------------- | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `README.md` / `README_CN.md`                         | 项目入口                         | 只概括公开版本和下一开发基线                                                                                                                                                           |
| `USER_MANUAL.zh-CN.md`                               | 面向用户                         | 必须与当前 UI、快捷键和实际能力一致                                                                                                                                                    |
| `USAGE.md`                                           | 面向开发/运维                    | 必须与 package scripts、数据路径和验证流程一致                                                                                                                                         |
| `PRD.md`                                             | 产品目标与路线                   | 保留长期方向，明确已交付/开发中/观察项                                                                                                                                                 |
| `DD.md`                                              | 当前详细设计                     | Product 输入、当前/历史窗口、草稿、排序、手册和退出的实际边界                                                                                                                          |
| `HLD.md`                                             | 当前高层架构                     | 反映真实 owner、边界和降级策略                                                                                                                                                         |
| `KODAX_CAPABILITY_LEDGER.md`                         | 能力接入事实                     | 每次 SDK/Runtime 接入后更新状态与证据                                                                                                                                                  |
| `FEATURE_LIST.md`                                    | 版本路线图                       | 只有可交付、可验证的版本项进入 active list                                                                                                                                             |
| `partner/README.md`                                  | Partner 产品线文档中心           | Partner 内部产品、架构、Feature、测试与融合证据从这里进入                                                                                                                              |
| `KNOWN_ISSUES.md`                                    | 当前问题                         | 已解决项保留结论，新增问题需有复现和状态                                                                                                                                               |
| `BUILTIN_SKILLS.md`                                  | builtin 分发维护                 | 固定来源、许可、补丁、更新和打包完整性                                                                                                                                                 |
| `features/v0.1.47.md`                                | 当前候选设计                     | 0.1.47 系列设计；当前 SDK 依赖与恢复验收见 beta.7 接入                                                                                                                                 |
| `releases/v0.1.47-rc.5-release-readiness.md`         | 当前预发布记录                   | SDK rc.5 / rc.6 接入（被拒历史后在新会话中继续、按模型轮次计的工作预算、超大结果不再断连）、成果视图的会话产出文件（F151）、时间线图标、图片像素上限、Linux arm64 包（F150）、候选门禁 |
| `releases/v0.1.47-rc.4-release-readiness.md`         | 上一预发布记录                   | SDK rc.4 接入（只读 MCP 工具免确认、Windows 沙箱辅助程序与 setup 子进程、视频审阅）、沙箱 setup 卡片、默认应用打开、安装包瘦身、Linux glibc 2.28、候选门禁                             |
| `releases/v0.1.47-rc.2-release-readiness.md`         | 已发布预发布记录                 | SDK rc.2 接入（RepoIntel auto 仅 git、芯片 “Git”）、时间线标记、悬停操作栏、Stop 记录结算、候选门禁                                                                                    |
| `releases/v0.1.47-rc.1-release-readiness.md`         | 已发布预发布记录                 | SDK rc.1 接入与工具卡结算、F149 归档分区、用户气泡与停止提示、候选门禁                                                                                                                 |
| `releases/v0.1.47-beta.4-release-readiness.md`       | 已发布预发布记录                 | F149 置顶区与归档生命周期、composer `@` 文件夹补全、候选门禁                                                                                                                           |
| `releases/v0.1.47-beta.3-release-readiness.md`       | 已发布预发布记录                 | beta.13 适配（Stop 收敛 v3）、Issue 253 收口、侧栏注意力与 Partner 文件链接、候选门禁                                                                                                  |
| `releases/v0.1.47-beta.2-release-readiness.md`       | 已发布预发布记录                 | beta.11 适配、Issue 252 收口、Run 期间历史与内置 Skill 打包修复、候选门禁                                                                                                              |
| `releases/v0.1.47-beta.1-release-readiness.md`       | 已发布预发布记录                 | beta.5–beta.10 适配、Issues 245–252 修复、对话实时工作显示、候选门禁                                                                                                                   |
| `releases/v0.1.47-alpha.4-release-readiness.md`      | 已发布预发布记录                 | beta.1、macOS 通知、候选门禁与实际发布验证                                                                                                                                             |
| `features/v0.1.45.md`                                | historical release design        | Inline ask-user conversation cards and exact KodaX 0.7.95 boundary                                                                                                                     |
| `releases/v0.1.45-release-readiness.md`              | historical release record        | Gates, GitHub CI, artifact evidence, and regression items                                                                                                                              |
| `test-guides/ISSUE_193_v0.1.45_REGRESSION_GUIDE.md`  | historical regression acceptance | Causal conversation order and Ctrl+R sidecar/interrupt recovery                                                                                                                        |
| `test-guides/ISSUE_196_v0.1.45_REGRESSION_GUIDE.md`  | historical regression acceptance | Live history, queue ordering, loading, status, and compaction feedback                                                                                                                 |
| `test-guides/ISSUE_197_v0.1.45_REGRESSION_GUIDE.md`  | historical regression acceptance | Proxy-aware build gate and shutdown-cancelled startup recovery                                                                                                                         |
| `features/v0.1.44.md`                                | 历史 release 设计                | Native attention, background settlement, and exact KodaX 0.7.93 boundary                                                                                                               |
| `releases/v0.1.44-release-readiness.md`              | 历史发布记录                     | Gates, GitHub CI, artifact evidence, and regression items                                                                                                                              |
| `test-guides/FEATURE_145_v0.1.44_TEST_GUIDE.md`      | 历史回归验收                     | Cross-platform native attention badge                                                                                                                                                  |
| `test-guides/ISSUE_189_v0.1.44_REGRESSION_GUIDE.md`  | 历史回归验收                     | Background complete-exit settlement                                                                                                                                                    |
| `test-guides/ISSUE_190_v0.1.44_REGRESSION_GUIDE.md`  | 历史回归验收                     | Previous-boot Windows ACL recovery                                                                                                                                                     |
| `test-guides/ISSUE_191_v0.1.44_REGRESSION_GUIDE.md`  | 历史回归验收                     | External-task empty and recoverable-error states                                                                                                                                       |
| `test-guides/ISSUE_192_v0.1.44_REGRESSION_GUIDE.md`  | 历史回归验收                     | Quiet ordinary safe exit                                                                                                                                                               |
| `features/v0.1.43.md`                                | 历史 release 设计                | Runtime exit, KodaX 0.7.92, sandbox v4, and release boundary                                                                                                                           |
| `releases/v0.1.43-release-readiness.md`              | 历史发布记录                     | Gates, GitHub CI, artifact evidence, and regression items                                                                                                                              |
| `test-guides/ISSUE_188_v0.1.43_REGRESSION_GUIDE.md`  | 历史回归验收                     | Complete-exit settlement and recovery                                                                                                                                                  |
| `test-guides/ISSUE_256_v0.1.43_REGRESSION_GUIDE.md`  | 历史回归验收                     | sandbox v4 / crash-outcome v2 filesystem-effect convergence                                                                                                                            |
| `features/v0.1.42.md`                                | 历史 release 设计                | Causal transcript, latest KodaX 0.7.89, and release boundary                                                                                                                           |
| `releases/v0.1.42-release-readiness.md`              | 历史发布记录                     | Gates, GitHub CI, artifact evidence, and regression items                                                                                                                              |
| `test-guides/ISSUE_182_v0.1.42_REGRESSION_GUIDE.md`  | 历史回归验收                     | Canonical/live ordering and exact owner reconciliation                                                                                                                                 |
| `test-guides/ISSUE_183_v0.1.42_REGRESSION_GUIDE.md`  | 历史回归验收                     | Terminal owner reconciliation and exact-once folding                                                                                                                                   |
| `test-guides/ISSUE_184_v0.1.42_REGRESSION_GUIDE.md`  | 历史回归验收                     | Continued-Run turn projection and compaction boundary                                                                                                                                  |
| `test-guides/ISSUE_185_v0.1.42_REGRESSION_GUIDE.md`  | 历史回归验收                     | Completion notification and Actor settlement v2                                                                                                                                        |
| `features/v0.1.40.md`                                | 历史 release 设计                | KodaX 0.7.86、sandbox v3、owner reconciliation 与发布边界                                                                                                                              |
| `releases/v0.1.40-release-readiness.md`              | 历史发布记录                     | 门禁、GitHub CI、产物证据和人工项                                                                                                                                                      |
| `features/v0.1.39.md`                                | 历史 release 设计                | KodaX 0.7.85、Actor convergence、journal epoch 与发布边界                                                                                                                              |
| `releases/v0.1.39-release-readiness.md`              | 历史发布记录                     | 门禁、GitHub CI、产物证据和人工项                                                                                                                                                      |
| `features/v0.1.38.md`                                | 历史 release 设计                | KodaX 0.7.84、Session reactivation 与发布边界                                                                                                                                          |
| `releases/v0.1.38-release-readiness.md`              | 历史发布记录                     | 门禁、GitHub CI、产物证据和发布资产                                                                                                                                                    |
| `releases/v0.1.37-release-readiness.md`              | 历史发布记录                     | 保留 v0.1.37 门禁、GitHub CI、产物证据和人工项                                                                                                                                         |
| `releases/v0.1.35-release-readiness.md`              | 历史发布记录                     | 保留已发布版本的门禁、产物哈希和人工项                                                                                                                                                 |
| `test-guides/ISSUE_128_v0.1.40_REGRESSION_GUIDE.md`  | 历史回归验收                     | 覆盖 sandbox v3、打包 Windows Shell 和重启链路                                                                                                                                         |
| `test-guides/ISSUE_178_v0.1.39_REGRESSION_GUIDE.md`  | 历史回归验收                     | 覆盖 unknown Run、精确 Stop、journal epoch 和输入去重                                                                                                                                  |
| `test-guides/ISSUE_176_v0.1.38_REGRESSION_GUIDE.md`  | 历史回归验收                     | 覆盖 Session 重新激活、canonical 去重和跨 Session 隔离                                                                                                                                 |
| `test-guides/ISSUE_175_v0.1.37_REGRESSION_GUIDE.md`  | 历史回归验收                     | 覆盖安全退出、daemon 恢复和多 Session 隔离                                                                                                                                             |
| `test-guides/FEATURE_141_v0.1.33_TEST_GUIDE.md`      | 当前人工验收                     | 覆盖两种 owner、双向切换、打包闭包和真实启动                                                                                                                                           |
| `test-guides/FEATURE_142_v0.1.33_TEST_GUIDE.md`      | 当前人工验收                     | 覆盖会话文件路径的共享文件动作                                                                                                                                                         |
| `apps/desktop/electron/kodax/space-manual-topics.ts` | 应用内 AI 自说明                 | 与用户手册同步更新，防止 AI 给出旧操作说明                                                                                                                                             |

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
