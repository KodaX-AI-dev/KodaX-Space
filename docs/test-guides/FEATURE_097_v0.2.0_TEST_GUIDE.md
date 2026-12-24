# F097 — 本地自动化与触发任务（Local Automations and Triggered Tasks）验收指南

设计：[F097 规格](../features/v0.2.0.md#feature_097-local-automations-and-triggered-tasks) | 数据根架构：[ADR-011](../ADR/ADR-011-settings-data-root.md) | 共享 Host 策略：[ADR-012](../ADR/ADR-012-partner-is-a-session-policy-preset.md) | 受控提案范式：[ADR-013](../ADR/ADR-013-space-ui-extensions.md)

## 前置条件

- 使用隔离测试数据根（设置 `KODAX_HOME=<临时目录>` 或经「设置 → 常规 → 数据位置」切换），避免影响日常真实会话与自动化账本。
- 至少配置 1 个可用 Provider 与 1 个本地项目目录（同时在 Coder 与 Partner 工作面可见）。
- 涉及网络探针验收（场景 E/F）时，可在本地起一个轻量 HTTP 服务（例如 `http://127.0.0.1:3000/metrics` 返回 JSON `{"queue":{"depth":42}}`）以便验证局域网放行、条件阈值与 Liveness 哨兵。

## 模型档位回归（0.2.0-alpha.5）

1. 为测试服务商保存不同的快速档和深度档。新建自动化时确认默认选择快速档，保存并重开，检查选择仍在。
2. 让任务在隔离会话中执行，核对实际模型。切换深度档并再次执行，确认使用新的档位。
3. 清除对应档位后再次执行，确认沿用会话模型。检查旧任务未被自动改成快速档。

## 自动化覆盖基线（2026-12-20）

| 范围 | 命令 | 结果 |
| --- | --- | --- |
| Workspace 公共包构建 | `npm run build:packages` | 通过 |
| IPC Schema 契约测试（含 F097 全通道与网络分段校验） | `npm run test -w @kodax-space/space-ipc-schema` | 394/394 通过 |
| Seam 1 主进程自动化全套单测 + 故障注入矩阵（FI-01–FI-06）+ 数据根切换测试 | `node --test --test-timeout=60000 --import tsx apps/desktop/electron/automation/*.test.ts apps/desktop/electron/kodax/data-root*.test.ts` | 79/79 通过 |
| Seam 2 渲染层工作区 / 对话确认卡 / Task Dock G02 / 侧栏角标 Playwright 与单测 | `node --test --test-timeout=60000 --import tsx apps/desktop/renderer/src/features/automations/AutomationsWorkspace.browser.test.ts apps/desktop/renderer/src/features/automations/AutomationProposalCard.browser.test.ts apps/desktop/renderer/src/shell/BackgroundTasksSection.test.tsx apps/desktop/renderer/src/shell/projectAttentionSummary.browser.test.ts` | 16/16 通过 |
| 类型检查与构建 | `npm run typecheck`、`npm run build:renderer`、`npm run build:main` | 通过 |

## 人工验收场景（覆盖故事 1–8 与完整验收矩阵）

### A. 左侧栏「自动化」工作区、手动立即运行与无人值守审批底线（故事 1、6）

1. 在左侧栏找到与「知识库」并列的 **「自动化」** 入口并打开全覆盖工作区；核对页眉有与右侧 Task Dock G02「当前会话临时后台/定时」的清晰区分提示。
2. 新建一条 Coder 自动化：选择目标项目、工具分档（`monitor_readonly` / `report_writer` / `full_automation`）与权限档位（如 `accept-edits`），保存后核对卡片列表、筛选（按工作面 / 项目 / 状态）及编辑 / 启停 / 删除确认交互正常。
3. 点击 **「立即运行」**：确认运行时间线实时出现记录并可点击 **「打开会话」** 一键深链到对应隔离会话。
4. 构造一条会触发写文件或执行命令权限审批的无人值守自动化（`full_automation` + `accept-edits`）：触发后确认**绝不会自动批准**，运行记录停在 `waiting_interaction`，同时触发系统原生通知与 F145 任务栏角标 / 侧栏待关注条，点击直达对应会话完成人工审批后收敛为 `completed`。

### B. `1:N` 时间触发并集、未来 3 次预览与休眠/错过/重叠策略（故事 1、7）

1. 在同一条自动化中组合多条时间规则（例如：每日 `10:00 / 14:00 / 18:00` 的 `schedule` + 工作日 `09:00–18:00` 每 2 小时的 `timer` + 一条 `once` 单次定时），核对表单底部实时展示自然语言摘要与 **未来 3 次本机墙钟触发时间**。
2. 保存后核对卡片显示最早下次触发时间；仅含 `once` 的自动化执行完后自动转为 `completed` 并停用；手动停用任意自动化后，确认零后台派发。
3. 验证休眠与错过/重叠保护（由 Seam 1 `FI-02` 全覆盖，人工可抽测）：电脑休眠跨过计划时间唤醒后，30s 防洪缓冲窗内不瞬时扎堆派发；`missedRun = skip` 超宽限折叠记 `skipped_missed`，`missedRun = run-once` 在补跑窗内仅补跑 1 次；前一次运行未结束时再次到期按 `overlap`（`skip` 记 `skipped_overlap` 或 `serialize` 最多排队 1 次）生效。

### C. 隔离会话摘要续接、LLM 静默自动归档与 `reuse_dedicated`（故事 4、6）

1. 保持默认会话模式 **`isolated`**（摘要续接 `continuityRuns = 3`）：连续执行 2 次实质交付后执行第 3 次，确认新建独立会话能参考此前 1–3 次交付摘要，避免重复汇报相同内容。
2. 构造一条明确指示“若无异常则调用 `space_automation_mark_quiet` 静默结案”的自动化并运行：
   - 确认运行记录标记为静默（`quiet`）并记录静默原因与 Token 统计；
   - 确认该隔离会话被 **自动归档**，不出现在左侧栏主列表、不弹原生通知、不增加 F145 任务栏角标与侧栏待关注条；
   - 确认仍可在「自动化 → 运行历史」或「设置 → 已归档」打开该会话审计。
3. 将会话模式切换为 **`reuse_dedicated`**：确认表单隐藏 `continuityRuns`；连续触发两次复用同一专属会话；手动删除该专属会话后再次触发，确认自动重建新会话并更新绑定。

### D. 本地 `watch` 0-Token 探针、试运行与 2PC `needs_review` 恢复（故事 1、3、7）

1. 为自动化添加 `watch` 触发器（支持目录指纹 `directory` 或日志增量 `file_tail`，并可配置 `debounceSeconds` / `cooldownSeconds`）。
2. 在表单中输入敏感路径（如 `.env`）点击 **「试运行」**：确认 `dryRunTrigger` 直接返回 `policy` 拦截错误，不落库、不消耗 Token。
3. 改为合法日志路径（如 `logs/build.log`）点击试运行：确认展示脱敏围栏预览（`<<<EXTERNAL_REFERENCE_DATA>>>`）。
4. 保存启用后，日志无新增内容期间：确认工作区累计 **0-Token 静默跳过次数**，侧栏无新建空白会话、无通知与角标。
5. 向日志追加新内容后，确认唤醒 LLM 并注入增量 `delta`；若写权限自动化（`report_writer` / `full_automation`）在运行中途因异常退出中断，重启后该自动化进入 **`needs_review`** 并显示核对横幅，分别验证 **「核对后提交并继续」**（推进游标不再重放）与 **「跳过本次恢复」**（回滚临时游标并重新检测）。

### E. `feed` / `data_watch` 网络探针、局域网温和标识与安全熔断（故事 3、5、7）

1. 添加 `feed`（RSS/Atom）或 `data_watch`（HTTP + `json_path` / `regex` / `text_lines` 条件）触发器：
   - 填入公网地址时，无局域网提示，支持 ETag / Last-Modified `304` 零解析跳过与已汇报条目去重；
   - 手动填入本机或局域网地址（如 `http://192.168.1.10:3000/metrics` 或 `http://localhost:3000/metrics`）时，表单展示温和的 **「本机/局域网目标」** 标识（无额外拦截开关），点击试运行与正式执行均直接放行。
2. 输入云元数据 Tier 0 地址（如 `http://169.254.169.254/latest/meta-data/`）试运行：确认立即以 `policy` 永久拦截。
3. 验证安全与活性哨兵（由 Seam 1 `FI-05` 全覆盖，人工可用本地 mock 抽测）：
   - 公网 URL 返回 302 跳转至 `127.0.0.1` / `192.168.x.x` 或 DNS 重绑定到内网 IP：立即 `policy` 拦截并暂停转 `needs_review`；
   - 目标返回 HTTP 200 登录表单或 WAF 人机验证页：判 `auth` 暂停转 `needs_review`，绝不静默跳过；
   - HTTP 200 合法 JSON 但连续 2 次提取不到目标字段：60s 复核确认漂移后以 `schema_drift` 暂停转 `needs_review`。

### F. 对话内自然语言提案 `space_automation_propose` 与防 TOCTOU 确认（故事 2、5）

1. 在 Coder 或 Partner 普通对话中输入：“帮我建一个每天 09:00 检查项目 TODO 的只读自动化”：
   - 确认 AI 调用 `space_automation_propose` 后，对话中弹出可信预览与确认卡片，清晰展示触发规则、未来 3 次时间、目标项目/工作面、工具分档与权限档位；
   - 未点击「确认」前，打开左侧栏「自动化」确认零静默落库；点击「确认」后落库生效；点击「取消/驳回」则不写入。
2. 要求 AI 监控本机/局域网地址（如 `http://192.168.1.10:3000/metrics`）：确认提案卡片以 **醒目内网警示** 高亮列出该 URL，等待用户显式确认。
3. 在 **Plan Mode** 下发起同等请求，或尝试在草案中夹带 `Authorization` / `apiKey` / `headers` / `token` 等凭据字段：确认分别被 Plan Mode 规则与 `E_NOAI_CREDENTIAL_BOUNDARY` 硬拒绝，零草案暂存。

### G. Coder / Partner 双工作面深链与 Task Dock G02 共存（故事 8）

1. 在 Coder 对话中创建一条会话级 G02 临时定时（右侧 Task Dock「后台与定时」可见，且底部有与左侧栏 F097 区分的提示）。
2. 在左侧栏打开「自动化」，筛选并运行一条 **Partner** 自动化，随后在运行时间线点击该 Partner 运行的 **「打开会话」**：
   - 确认「自动化」工作区自动关闭；
   - 确认顶部/左侧工作面自动切换至 **Partner** 并打开对应会话。
3. 切回 Coder 原会话：确认右侧 Task Dock 的 G02 临时定时仍正常显示且可独立撤销，撤销后不影响左侧栏 F097 持久化自动化。

### H. ADR-011 数据根切换复制卫生（实现决策 #1–#2）

1. 在当前数据根中保留至少 1 条处于 `ready` 的自动化与 1 条运行中（或带待审批运行记录）的自动化，进入「设置 → 常规 → 数据位置」选择新的空目录并勾选 **复制现有数据** 触发重启切换。
2. 重启进入新数据根后核对：
   - 新数据根 `<新根>/space/automations.sqlite` 完整保留自动化定义与已提交游标，且不存在残留 `-wal` / `-shm` 临时文件；
   - 原先 `running` 的自动化已自动安全置为 `paused`（停用），原在途 `dispatched`/`waiting_interaction` 运行记录已标记 `stopped`（摘要 `Sanitized during data-root copy`），所有未提交的 2PC `pending` 游标与退避计时已清理；
   - 启动后不会自动复活历史在途运行；旧数据根保持只读完整不受影响。

## 失败排查

- **工作区无数据或提示修订冲突（`AUTOMATION_REVISION_CONFLICT`）**：刷新当前自动化详情以获取最新 `revisionId` 后重试编辑；确认 `<KODAX_HOME>/space/automations.sqlite` 所在目录可写。
- **网络探针频繁进入 `needs_review`**：查看运行历史或横幅错误分类——`auth` 表示目标需要登录或触发 WAF；`policy` 表示命中 Tier 0、跨网段重定向或超体量上限；`schema_drift` 表示提取表达式与响应结构不匹配，可用表单「试运行」现场验证。
- **Windows 下测试目录清理报 `EBUSY`**：确保所有 `AutomationStore` / `AutomationController` 实例已在 `after` / `finally` 中调用 `close()` / `checkpointAndClose()` 后再删除临时目录。
