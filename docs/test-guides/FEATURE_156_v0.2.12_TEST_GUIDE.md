# F156 指定 Skill 快捷操作验收指南

**规划版本** v0.2.12 · **测试日期** 2026-12-16 · **测试人员** 自动化执行，未记录人工签收

## 功能概述

[设计与故事 1–14](../features/v0.2.12.md#feature_156-space-extension-capability-binding) 要求用户能在 Coder 和 Partner 核对真实来源，再将文字交给指定 Skill。模板只填入文字。受理后可在原会话查看运行结果，丢失应答时只能查原请求。操作名称见[中文手册](../USER_MANUAL.zh-CN.md)和应用内 `space_manual` 的 `extensions` 主题。

**F156 仍为 InProgress，T8 未完成。** 本地开发归档仅供预检。生产打包版的绑定状态和准备请求均须返回 `unsupported`。发布仍需公开 Client 及明确的收据保留与清理契约。

## 测试环境

- Windows x64，Electron 42.5.0，Space 0.1.47 开发构建。从仓库根目录运行。归档、安装路径及 SHA-256 见[研发预检](../features/v0.2.12.md#feature_156-space-extension-capability-binding)。SDK 的 rev 8 和 rev 9 都标为 `0.8.0-alpha.1`，以实际握手区分。
- 夹具使用隔离的测试配置和本机模型服务，无需真实业务账号或远程模型密钥。财务助手入口来自 `org.example.finance-actions`，应选中 `org.example.finance / expense-query`。模型输入、独立 Client 读取的 Run 和收据共同证明执行结果。
- [界面用例](../../tests/e2e/space-ui-extensions.spec.ts)（UI）包含可控异常和旧模板。仅[真实 SDK](../../tests/e2e/space-skill-sdk.spec.ts)（SDK）与[生命周期](../../tests/e2e/space-skill-lifecycle.spec.ts)（生命周期）用于核实真实 Host。测试中人为扣留响应或触发健康刷新，Host 仍处理真实请求。

## 复跑命令

### A. 帮助、清单、安装及 IPC

在已安装锁定依赖且工作区包就绪的副本执行，不切换原生模块版本。

```powershell
node --import tsx --test apps/desktop/electron/test/space-manual-topics.test.ts packages/space-ipc-schema/src/channels/space-extension.test.ts apps/desktop/electron/ipc/space-extensions.test.ts apps/desktop/electron/ipc/space-extension-skills.test.ts apps/desktop/electron/space-extensions/store-v2.test.ts
```

### B. 未打包 Electron

在独立副本按锁文件准备依赖并执行 `npm run build:smoke`。全量对照使用 `SPACE_E2E_REV8_SDK` 指向解包且依赖就绪的旧版 SDK 目录，目录含 `package.json`。缺少该变量时 rev 8 用例会跳过，不能计为通过。下列命令按顺序运行。`-g` 可用下表的英文标题片段筛选单项。

```powershell
Remove-Item Env:SPACE_E2E_EXECUTABLE -ErrorAction SilentlyContinue
npm run e2e:run -- tests/e2e/space-ui-extensions.spec.ts tests/e2e/space-skill-sdk.spec.ts tests/e2e/space-skill-lifecycle.spec.ts --grep-invert packaged --workers=1 --global-timeout=600000 --reporter=list
npm run e2e:run -- tests/e2e/space-skill-lifecycle.spec.ts -g restart --repeat-each=3 --workers=1 --global-timeout=180000 --reporter=list
```

### C. 仅本地验证打包门禁

在上述独立 Windows 副本使用已匹配 Electron ABI 的依赖和同一份构建产物。先核对锁文件及本地归档。只生成未签名的解包目录，保留 `electron-builder.yml` 与 `afterPack`，不创建安装器、不发布。每条命令成功后再继续，使用独立 PowerShell 会话避免影响 B。

```powershell
node --input-type=module -e "import {assertKodaxReleaseDependencyState as check} from './scripts/kodax-runtime-release-gate.mjs'; await check(process.cwd(), 'node_modules/@kodax-ai/kodax', {allowLocalTarball:true})"
$env:KODAX_BUILD_TARGET_PLATFORM = 'win32'
$env:npm_config_offline = 'true'
node node_modules/electron-builder/cli.js --win --dir --publish never --config.npmRebuild=false --config.electronDist=node_modules/electron/dist --config.directories.output=out-fixed
$env:SPACE_E2E_EXECUTABLE = (Resolve-Path './out-fixed/win-unpacked/KodaX Space.exe').Path
npm run e2e:run -- tests/e2e/space-skill-lifecycle.spec.ts -g packaged --workers=1 --global-timeout=180000 --reporter=list
```

## 测试用例

步骤由上述命令自动驱动。复核失败时记录用例、提交、平台、握手、首次结果、重跑结果及脱敏日志。零执行指该次操作没有创建 Run，也没有请求模型。

| 编号与故事 | 优先级 | 类型 | 前置条件与用例定位 | 测试步骤 | 预期效果 |
| --- | --- | --- | --- | --- | --- |
| TC-01 · 1–4 | 高 | 兼容性 | A、B，UI `review finance`、`F155` | 安装 v5 样板和 v6 财务包。取消替换、确认前改包，最后确认有效替换。用非法 v5/v6 再预检。 | 原包在取消或拒绝后保留。有效替换显示目标变更并默认禁用。旧模板保护选区和 Slash 草稿。旧读者回退另见下方记录。 |
| TC-02 · 4–6 | 中 | UI 测试 | B，UI `late project checks`、`long-title` | 延迟 North 查询，切到 South 后释放响应。在快捷栏、更多菜单、命令面板核对缺失、歧义、受限、失联和恢复。检查 520、380、260 像素宽度。 | 迟到结果不覆盖当前状态，入口原因一致，不显示受限详情。模板可插入，长标题不导致横向溢出。 |
| TC-03 · 7–9 | 高 | 边界测试 | A、B，UI `protect existing`、`prepare and edit` | 分别带选区、Slash 草稿和附件准备。等待期间输入并清空，测试输入法组合回车。编辑后取消、仅保留文字。IPC 输入空白或 1,048,577 个 x。 | 原内容保留，迟到结果不接管输入框。组合键不提交。仅保留文字回到普通编辑。无效长度被拒，零执行。 |
| TC-04 · 8、13–14 | 高 | 正向测试 | B，SDK `admits only`，项目有同名目标 | 两个界面分别双击发送 `/review`、换行、`!expense-query` 和两个尾空格。检查实际模型输入和 `run.list`。 | 参数原样保留，有 `FINANCE_EXACT` 且无 `PROJECT_SHADOW`。每个会话一次请求、一个 Run。 |
| TC-05 · 10–12 | 高 | 负向测试 | B，SDK `rejects edited`、`clearing a permission`，UI `revoke a prepared`、`reject changed` | 准备后改实现，重新核对后收紧策略。另测权限清空、会话变忙、禁用再启用、替换、过期和卸载。 | 旧确认失效，文字保留。无排队、普通消息或同名回退。清空后生效权限仍为 `accept-edits`，零执行。 |
| TC-06 · 7、11、13 | 高 | 安全测试 | A、B，UI `release the installation lock` | 伪造目标或跨窗口复用草稿。另在受理时重复原请求并卸载，再改正文、操作标识或调用类型重放。 | 越权及篡改请求被拒。卸载可完成，已交接请求只执行一次，相同请求返回原收据。 |
| TC-07 · 10、13 | 中 | 性能测试 | B，生命周期 `integration health`，SDK `reconnecting to the same` | 编辑 `still editing`，只更新同连接的集成信息和时间戳。对照真实断链后重连同一 Host。 | 刷新仍触发只读解析，文字和发送按钮保留，无额外提交。真重连拒绝旧引用，重新核对并确认后仅一次提交。 |
| TC-08 · 13–14 | 高 | 性能测试 | B，生命周期 `restart`，SDK `survives disconnect` | 扣住受理应答，等模型收到请求且会话空闲后断开。完整重启测试连续运行三次。另测只断开连接。 | 每次完整重启均在单测 90 秒上限内完成，daemon PID、runtimeId 都变化。`input.get` 找回原 runId。两类恢复均不重发。超时上限仅用于检测卡住。 |
| TC-09 · 10、13–14 | 高 | 负向测试 | B，UI `freeze on timeout`、`review unknown`、`restore edits`、`track the result` | 模拟收据缺失、迟到和原会话消失，输入新稿。另测恢复未发送的编辑、查看结果和停止运行。 | 未知时仅可查证，迟到应答不清新稿。未发送文字回原会话重新核对。已受理的任务在原会话跟踪和停止。 |
| TC-10 · 4、发布门禁 | 高 | 兼容性 | B 的 SDK `real rev 8` 和 C 的 `packaged` | 核对 rev 8 缺少解析能力。再在真实打包版确认同一 daemon 能解析目标，检查状态、准备、点击绑定和插入同包模板。 | 两组都显示不支持，无参数框，模板可插入，零执行。打包版 `app.isPackaged` 为真，两个 IPC 均返回 `unsupported`。 |

## 实际结果与测试总结

各批次有重叠，用例数不相加。10 组场景未做人工签收。

### F156 专项

| 批次 | 实际结果 | 结论 |
| --- | --- | --- |
| A 及旧版回退 | 51/51 通过。另以冻结的 `ee6a407e` v5 读者打开已启用 v6 的索引，旧版隔离 v6，增删 v5 后升级仍读到原绑定和新增模板。 | 通过。冻结读者使用本地独立脚本，未包含在 A 中。 |
| `534e6696` 的 UI 与 SDK | 23/23 通过，含真实 rev 9 七项、rev 8 一项。 | 通过。该批未含生命周期文件。 |
| `96aa59cf` 的完整重启 | 3/3 通过，合计 52.4 秒。跨重启每次一次 `input.submit`、一个 Run、一次模型请求。 | 通过。未覆盖任务运行中崩溃或长期保留。 |
| `f93bd856` 的刷新修复 | 受控刷新先复现发送按钮消失。修复后刷新、重连、Partner 正反例、策略和安装失效专项 6/6 通过。 | 历史合跑 9/10，Partner 正向在收尾探测时丢失 Electron 上下文。 |
| 全仓 Playwright 中的未打包用例 | UI 15/15、真实 SDK 8/8（rev 9 七项、rev 8 一项）、生命周期 2/2（完整重启、健康刷新）通过。 | 此前失败的 Partner 正向本次通过。 |
| `b0c66492` 的 Windows 解包目录 | 构建、开发归档完整性校验、打包及门禁用例 1/1 均一次通过。`app.asar` SHA-256 为 `992a255e049959b4ae6fdc0e70dd5e392d8f05e32f7622ed4591ca6aa7ce0b72`。 | 绑定仍为 `unsupported`，模板可用，零执行。未签名、未发布。 |

### 全仓回归与独立对照

**Playwright 共 260 项，257 项通过，3 项真实模型视觉验收失败。** 按最终收集清单去重，合并了首轮分片、重建后的复测和单独启用的场景。上游 #265 独立计数。

| 批次 | 结果及范围 |
| --- | --- |
| 静态检查与构建 | `npm run typecheck`、`npm run lint`、`npm run build:smoke` 通过。仓库类型检查不含 E2E，两份共用夹具修复 10 处类型错误后单独通过 `tsc --strict`。 |
| `npm test` | 完整复跑 4531 项，4510 项通过、20 项因平台限制跳过、1 项原有 TODO、0 项失败、0 项取消。首轮有 1 项中断恢复测试失败，单独及全量复跑均通过，原因未确定。 |
| Playwright 首轮分片 | 258 项中 245 项通过、1 项重试后通过、2 项失败、10 项跳过。跳过项为 5 项性能基线、1 项会话回放、3 项真实视觉和 1 项打包门禁。 |
| Playwright 重建复测 | 含新增 2 项视觉取证测试。28 项通过、3 项真实视觉跳过，零重试。按用例覆盖首轮结果后，源码测试共 250 项通过、10 项跳过。 |
| Playwright 单独启用 | 5 项性能基线、1 项合成会话回放和上表 1 项打包门禁通过。另 3 项真实视觉结果见下。 |
| [上游 #265 队列对照](../../tests/upstream/sdk-queue-policy.spec.ts) | 独立于主套。排队后将默认 Skill 改为不可用，无租约时正确阻止提交，带请求私有工具租约时仍送达模型。原开发归档 1 项通过、1 项失败。隔离候选补丁 2/2 通过，未合入或发布。 |
| [真实模型视觉验收](../../tests/e2e/sdk-visual-review-live.spec.ts) | 3 项均失败。自动 AMA、SA 均未调用视觉 Skill。显式对照已调用 Skill，6 个数值均正确，原图未变，但缺少 Host 字节核验。 |

Playwright 首轮失败涉及旧构建的并行工具顺序和隔离环境的 Skill 钩子。`fbefeb4d` 使工具按 Host 顺序显示。隔离环境仅恢复 `SHELL` 即可让钩子对照通过。附件标题曾需重试，`5277e942` 改为等待 Host 标题就绪再打开预览。

三次真实视觉运行均有 PNG 读取记录。旧取证逻辑未正确关联 SDK 的 SHA-256、原始路径与脚本返回的图片，测试环境销毁后无法补验 Host 保存的字节。修正后仅用本地模拟验证三种场景，3/3 通过。未再次发起付费请求，保留三项真实失败。

发布前须在[公开契约](../design/kodax-runtime-capabilities-handoff.md)就绪后核实目标编码、来源、显式资格、错误映射、重放与收据策略，按[能力台账](../KODAX_CAPABILITY_LEDGER.md)登记新证据。上述开发批次不构成发布验收。
