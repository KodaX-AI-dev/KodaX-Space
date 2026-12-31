# F152 — SDK v2 Host 迁移与连续会话 Transcript 测试指南

设计：[F152](../features/v0.2.0.md#feature_152-sdk-v2-host-migration-and-continuous-session-transcript) | 迁移对照：[space-sdk-v2-host-migration.md](../design/space-sdk-v2-host-migration.md) | 连续阅读设计：[session-continuous-transcript-sdk-v2.md](../design/session-continuous-transcript-sdk-v2.md)

## 前置条件

- 使用隔离测试数据根（`KODAX_HOME=<临时目录>` 或设置 → 常规 → 数据位置），避免影响日常真实会话。
- 验证 Space 0.2.0-beta.1 时使用锁文件中的 `@kodax-ai/kodax@0.8.0-beta.1`（kodax/2 revision 13）。下方历史记录保留当时的版本。
- 至少配置 1 个可用 Provider；如需测外部 Agent 场景，准备至少 1 个本地或配置好的外部 Agent。

## SDK 0.8.0-beta.1 与 rev 12/13 回归（0.2.0-beta.1）

1. 在瞬态 Provider 重试场景下，确认对话底部 Spinner 实时显示「正在重试模型请求（X/Y）…」且不被滞后的排队状态或活跃待办文本（如 `Sending` / 空白标签）遮挡。
2. 确认携带不可用瞬态图片或瞬态上下文的排队输入显示明确的中英文准入拒绝提示，且含 emoji / 代理对的长排队消息截断不乱码。
3. 自动化回归运行 `node --test --import tsx apps/desktop/electron/test/kodax-runtime-compat.test.ts apps/desktop/renderer/src/shell/ActivitySpinner.test.ts apps/desktop/electron/kodax/runtime/product-input-intents.test.ts apps/desktop/electron/kodax/runtime/host-transcript.test.ts`。

## 侧栏筛选和跨项目搜索（0.2.0-alpha.8）

1. 在两个项目中准备带有不同标题的会话，置顶一条，折叠一个项目。输入项目名与标题关键词，检查筛选结果。按 Esc 后确认折叠状态和滚动位置恢复。
2. 带筛选词按 Ctrl/Cmd+P，再从单个项目的「展示全部」进入，分别核对跨项目与单项目范围。切换 Coder 和 Partner，检查结果互不混入。
3. 在一条旧消息中写入「语音处理和分段」，另一个会话将两个词分开写入两条消息。等待索引完成，搜索正文「分段 语音」，应只命中前一条。打开结果并用 Ctrl/Cmd+F 继续查找。
4. 归档命中会话后确认它退出搜索，取消归档后确认恢复。回退或删除会话后确认失效内容退出结果。
5. 在旧消息位置发送新消息应回到最新内容。再次向上滚动后，新输出不应强制跳到底部。
6. 在打包版重复上述流程。自动化回归运行 `npm run e2e:run -- session-history-acp-filter.spec.ts sdk-history-navigation.spec.ts`，另检查打包冒烟包含 `session-search-worker.js`。

## 自动化覆盖（2026-12-06 实测基线）

| 范围 | 命令 | 结果 |
| --- | --- | --- |
| 构建与内置 Skill 校验 | `npm run build:smoke` | 通过 |
| 全仓 TypeScript 检查 | `npm run typecheck` | 通过 |
| 发布脚本与原生构件测试 | `npm run test:release` | 164/164 通过（7 skipped） |
| IPC Schema 契约测试 | `npm test -w @kodax-space/space-ipc-schema` | 353/353 通过 |
| Desktop 单元测试（主进程 + 渲染层） | `npm test -w @kodax-space/desktop` | 3814 项中 v2 迁移与核心逻辑全通过（`provider-catalog.test.ts` 22/22 与 `pty-host.test.ts` 10/10 复验通过） |
| 真实 Host v2 端到端集成（Session / Workflow 策略 / 执行事实） | `node --test --import tsx apps/desktop/electron/kodax/runtime-sdk-migration.test.ts` | 3/3 通过 |
| 生产源码 v1 Daemon 门面零残留核对 | 检索 `apps/` 与 `packages/` 非测试 `.ts`/`.tsx` 中 `KodaXDaemonRuntime` / `ensureKodaXRuntime` / `connectKodaXRuntime` | 0 命中 |

## 人工验收场景

### A. 会话主链路与连续 Transcript（Batch 0–5）

1. 打开项目新建 Coder 会话，连续发送多轮含工具调用的提问（使单轮超过 150 项）：确认实时流平滑推进，不再出现旧版“浏览历史消息”模式切换按钮。
2. 向上滚动经过未加载空洞：空洞在原位自动补齐，无重复消息、无滚动跳动；点回到底部按钮回到最新输出。
3. 使用会话内搜索命中旧消息：在当前同一 transcript 中定位并展开该轮，不切入独立历史视图。
4. 对历史轮次执行 Fork 与 Rewind：分支与回退后整份 transcript 干净重建。
5. 触发 `/compact` 或自动压缩：压缩前后已加载项 ID 与阅读位置保持稳定，压缩标记显示前后 token 估算。

### B. Partner 预设与共享 Host（Batch 5，ADR-012）

1. 切换到 Partner 面板，选择专家与资料后发起 Run：确认走同一共享 Host 与 `session.policy.update` 预设，无独立嵌入式路径报错。
2. 触发需要审批的工具调用与提问卡片：审批/拒绝/回答均通过 v2 `interaction.respond` 正常收敛。

### C. 子代理与外部 Agent（Batch 6）

1. 打开设置页外部 Agent 区域：列表展示配置项与实时 `dispatchability.reasons`（版本不符、忙碌、不可用分别给出明确提示）。
2. 在 Workflow 启动器或会话中派发子代理 / 外部 Agent：任务树实时更新、可查看输出、可发送输入与取消（`actor.interrupt` 带 `turnId`）。

### D. Workflow 与 `config.workflow`（Batch 7）

1. 在设置中修改 Workflow 并发数、最大 Agent 数与 Token 预算：确认通过 Host `config.update` 生效，不再读写旧本地 `workflow-policy.json`。
2. 启动一条 Workflow，观察会话视图中 `view.workflows` 实时更新，并验证暂停、恢复、停止与查看最终结果（`workflow.get` `result`）。

### E. 退出、断连恢复与旧消费方清理（Batch 8）

1. 在有后台运行任务时执行完整退出与取消退出：确认经 v2 `client.exit.request`/`get` 结算，不再出现匿名双连接误判 peer client。
2. 模拟 Host 重启后重连 Space：会话列表、活动 Run、待处理交互与凭据/工具租约正常恢复。
3. 核对 UI 与命令面板：确认 `/repair-identity`、`/repointel trace`、Run `stage`（`Finalizing…`/`Verifying…`）与旧缓存诊断 hash 均已移除；上下文用量与 RepoIntel 状态芯片正常显示。

## 失败排查

- 若启动时报 Host 协议或方法缺失：确认已安装包含 `32af71103` 的最新 `@kodax-ai/kodax` 包且无残留旧版 daemon 进程（可先执行 `kodax host stop`）。
- 若 Windows 单独复现 `pty-host.test.ts` 的 `AttachConsole failed` 退出码：以独立进程运行 `node --test --import tsx apps/desktop/electron/test/pty-host.test.ts` 验证。

## Task Dock、后台日志和上下文（0.2.0-alpha.6）

1. 在同一会话中保留进行中和待处理的计划项，并完成至少五项。确认 Task Dock 显示所有未完成事项和最近三项已完成事项。展开更早的已完成事项，再收起，确认未完成事项始终可见。
2. 运行多个子 Agent，保留至少一个运行中并让四个以上结束。确认较早结束的 Agent 可展开，且运行中的 Agent 一直显示。
3. 运行一个逐步输出多行的后台命令并打开日志。确认停在末尾时跟随，向上滚动时阅读位置不跳动，命令结束后可读到最后一行。
4. 在上下文与限制设置中选择低于模型窗口的自动压缩阈值。查看量规的用量和 70%/90% 提示，确认明细分别显示模型窗口和实际阈值。
5. 调用 `space_manual` 的 `task-dock` 和 `context-window-and-session-tokens` 主题查询操作，调用 SDK 自带的 `kodax_manual` 查询压缩和沙箱机制。

## 快速提问与会话保留（0.2.0-alpha.5）

1. 为测试服务商设置不同的主模型和快速档。用 Ctrl/Cmd+K 打开 Quick Ask，确认默认优先快速档。切换到主模型后重新打开，确认选择被记住。
2. 选快速档并提问。生成中与完成后分别点击面板外，确认问答仍在。按 Esc 后取消放弃，回答应保留。
3. 点击「在 Coder 中继续」，核对会话 ID 与历史不变。主模型已知且设置更新成功时，下一次发送应使用主模型。
