# F156 指定 Skill 快捷操作验收指南

**规划版本** v1.0.0（保留原指南文件名） · **测试日期** 2026-12-26 · **测试人员** 自动化执行，未记录人工签收

## 功能概述

[设计与故事 1–14](../features/v0.2.0.md#feature_156-space-extension-capability-binding) 要求用户能在 Coder 和 Partner 核对真实来源，再将文字交给指定 Skill。模板只填入文字。受理后可在原会话查看运行结果，丢失应答时只能查原请求。操作名称见[中文手册](../USER_MANUAL.zh-CN.md)和应用内 `space_manual` 的 `extensions` 主题。

**F156 已完成 T1–T8，已在公开 npm Registry 包 `@kodax-ai/kodax@0.8.0-alpha.6`（`kodax/2` rev 11）上完成未打包与 Windows x64 打包真实 Host 验收。** 两种构建使用相同的 Host 能力与状态检查。待 KodaX `0.8.0` GA 正式发布时，将随标准 GA 发布门禁例行复验。

## 2026-12-26 发布版 Registry SDK `0.8.0-alpha.6`（`kodax/2` rev 11）T8 验收

在 Space `0.2.0-alpha.6`（`main`）与已锁定发布的 npm Registry SDK `@kodax-ai/kodax@0.8.0-alpha.6`（`kodax/2` revision 11，包内 `dist/host-protocol.contract.json` SHA-256 `445ce509b7157132aac38c542eb4d14245347e898164ff8a92f468720d06762f`）上完成 F156 T8 闭环验收：

- **契约逐项核对**：对照 `host-protocol.contract.json` 与已安装 SDK 运行时实现，确认 `skill.resolve` 的 `provenance.verification`（拒绝 `local_unverified`）、`eligibility.explicit`、`revision` 摘要校验、`HostProtocolError` 全部 9 项 Skill 错误码与 `session_busy`/`request_id_reused` 映射、`input.submit` 断链中止防止自动重放以及 `input.get` 收据查证与本地保留策略全部一致。
- **构建与静态检查**：`npm run typecheck`、`npm run lint`（`--max-warnings 0`）与 `npm run build:smoke` 均一次通过。
- **核心模块覆盖率（Node 专项 361 通过、3 项 Windows 平台条件跳过、0 失败）**：覆盖 11 个 F156 核心逻辑/Schema/IPC/存储模块（`skill-admission.ts`、`skill-host.ts`、`skill-receipts.ts`、`skill-drafts.ts`、`skill-status.ts`、`store.ts`、`archive.ts`、`space-extensions.ts`、`space-extension.ts`、`extensionCatalog.ts`、`extensionQuickActions.ts`），合计 **行 95.85%、分支 88.57%、函数 92.20%**；其中 `skill-admission.ts` 100%/90.00%/100%、`skill-host.ts` 95.41%/85.19%/90.91%、`skill-receipts.ts` 92.59%/84.00%/90.91%、`skill-status.ts` 97.41%/84.06%/86.67%、`skill-drafts.ts` 88.26%/88.42%/90.00%、`extensionCatalog.ts` 100%/83.05%/95.65%。
- **未打包 Electron 真实 Host E2E**：运行 `space-ui-extensions.spec.ts`、`space-skill-sdk.spec.ts`、`space-skill-lifecycle.spec.ts`、`sdk-catalog-alignment.spec.ts`（`--grep-invert "packaged|real rev 8" --workers=1 --retries=0`），**30/30 一次通过**（6.0 分钟）；`space-skill-lifecycle.spec.ts -g "real Host and Space restart" --repeat-each=3` **3/3 通过**（59.7 秒）。
- **Windows x64 打包版真实 Host E2E**：以 `--win --x64 --dir` 构建未签名目录版（`app.asar` SHA-256 `b43ee7c7c19d00991ff1c34d4d8857b7baf3ccdbe8b8f8a1a5de35129da95698`），设置 `SPACE_E2E_EXECUTABLE` 串行运行 `space-skill-sdk.spec.ts`、`space-skill-lifecycle.spec.ts`、`sdk-catalog-alignment.spec.ts`（`--workers=1 --retries=0 --grep-invert "real rev 8|checking a restored receipt while stale|health refresh during"`），**14/14 一次通过**（2.6 分钟）。验收后已清理临时打包目录并恢复 Node ABI 的 `better-sqlite3`。
- **手册同步**：更新 [中文用户手册](../USER_MANUAL.zh-CN.md) 移除过时的“候选 v6，仅开发验证”标题后缀，并确认应用内 `space_manual` `extensions` 主题与 `space-manual-topics.test.ts` 通过。

## 2026-12-16 排期调整时的定向复测

Space `60b7b21b` 工作区使用已安装的本地 KodaX `0.8.0-alpha.1`，在未打包的 Electron 上运行[真实 Host 用例](../../tests/e2e/space-skill-sdk.spec.ts)。7/7 首次通过，覆盖权限恢复、Coder 与 Partner 分别精确执行一次、内容或策略变化后拒绝、重连后重新确认、丢失回执后查证且不重发。使用隔离测试配置和本地模型服务。本轮未复跑 rev 8 对照、打包客户端或全仓测试。

```powershell
node node_modules/@playwright/test/cli.js test tests/e2e/space-skill-sdk.spec.ts --grep-invert "real rev 8" --workers=1 --retries=0 --reporter=list
```

## 测试环境

- Windows x64，Electron 42.5.0，Space 0.1.47 开发构建。从仓库根目录运行。新归档路径及 SHA-256 见[本次复测](#main-sdk)，旧归档见[首轮研发预检](../features/v0.2.0.md#feature_156-space-extension-capability-binding)。多份归档同为 `0.8.0-alpha.1`，须同时核对归档摘要和握手。
- 夹具使用隔离的测试配置和本机模型服务，无需真实业务账号或远程模型密钥。财务助手入口来自 `org.example.finance-actions`，应选中 `org.example.finance / expense-query`。模型输入、独立 Client 读取的 Run 和收据共同证明执行结果。
- [界面用例](../../tests/e2e/space-ui-extensions.spec.ts)（UI）包含可控异常和旧模板。仅[真实 SDK](../../tests/e2e/space-skill-sdk.spec.ts)（SDK）与[生命周期](../../tests/e2e/space-skill-lifecycle.spec.ts)（生命周期）用于核实真实 Host。测试中人为扣留响应或触发健康刷新，Host 仍处理真实请求。

## 复跑命令

### A. 帮助、清单、安装及 IPC

在已安装锁定依赖且工作区包就绪的副本执行，不切换原生模块版本。

```powershell
node --import ./scripts/test/isolated-credential-profile.mjs --import tsx --test --test-force-exit apps/desktop/electron/test/space-manual-topics.test.ts packages/space-ipc-schema/src/channels/space-extension.test.ts apps/desktop/electron/ipc/space-extensions.test.ts apps/desktop/electron/ipc/space-extension-skills.test.ts apps/desktop/electron/space-extensions/store-v2.test.ts
node --import ./scripts/test/isolated-credential-profile.mjs --import tsx --test --test-force-exit --test-name-pattern='exact Skill|draining' apps/desktop/electron/test/runtime-host-adapter.test.ts
```

### B. 未打包 Electron

在独立副本按锁文件准备依赖并执行 `npm run build:smoke`。将 `SPACE_E2E_REV8_SDK` 指向已解包、依赖就绪且含 `package.json` 的旧 SDK 目录。先核对 `dist/host-protocol.contract.json` 的 `revision` 为 8，本次对照文件的 SHA-256 为 `144eb3b2c6d65807487bc391b502b10599e066a3d60ed88f33a533bf26ce68a0`。实测旧目录 `previous` 已是 rev 9。用例还须核实实际握手，未设变量时跳过，不能计为通过。下列命令按顺序运行。`-g` 可用下表的英文标题片段筛选单项。

```powershell
Remove-Item Env:SPACE_E2E_EXECUTABLE -ErrorAction SilentlyContinue
npm run e2e:run -- tests/e2e/space-ui-extensions.spec.ts tests/e2e/space-skill-sdk.spec.ts tests/e2e/space-skill-lifecycle.spec.ts tests/e2e/sdk-catalog-alignment.spec.ts --grep-invert packaged --workers=1 --global-timeout=600000 --reporter=list
npm run e2e:run -- tests/e2e/space-skill-lifecycle.spec.ts -g "real Host and Space restart" --repeat-each=3 --workers=1 --global-timeout=180000 --reporter=list
```

### C. Windows x64 打包版真实 Host 验收

在上述独立 Windows 副本使用同一份构建产物。离线时按 [Feishu CLI 锁文件](../../resources/partner-connectors/feishu-cli.lock.json)预置 `.managed-components/feishu-cli/<version>/win32-x64/lark-cli.zip`，核对大小和 SHA-256。只生成未签名的解包目录，保留 `electron-builder.yml` 与 `afterPack`，不创建安装器、不发布。每条命令成功后再继续，使用独立 PowerShell 会话避免影响 B。

```powershell
node scripts/ensure-sqlite-native.mjs electron
node scripts/prepare-feishu-cli.mjs win32-x64
node --input-type=module -e "import {resolveFeishuCliBuildPlan as plan} from './scripts/feishu-cli-build-plan.mjs'; import {assertKodaxReleaseDependencyState as check} from './scripts/kodax-runtime-release-gate.mjs'; await check(process.cwd(), 'node_modules/@kodax-ai/kodax', {allowLocalTarball:true, targets:plan(['--win','--x64','--dir']).targets})"
$env:KODAX_BUILD_TARGET_PLATFORM = 'win32'
$env:npm_config_offline = 'true'
$env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'
node node_modules/electron-builder/cli.js --win --x64 --dir --publish never --config.npmRebuild=false --config.electronDist=node_modules/electron/dist --config.directories.output=out-fixed
$env:SPACE_E2E_EXECUTABLE = (Resolve-Path './out-fixed/win-unpacked/KodaX Space.exe').Path
node node_modules/@playwright/test/cli.js test tests/e2e/space-skill-sdk.spec.ts tests/e2e/space-skill-lifecycle.spec.ts tests/e2e/sdk-catalog-alignment.spec.ts --workers=1 --retries=0 --reporter=list --grep-invert "real rev 8|checking a restored receipt while stale|health refresh during"
```

### D. 冻结 v5 读者与 Node 覆盖率

在 A 的环境中使用 PowerShell 7 和 Node 22.23.1，Git 历史须包含 `ee6a407e` 及其父提交至 `8b081e19`。两项可分开运行。

<details>
<summary>D1 · 回退后增删模板，再用新版核对目录（TC-01）</summary>

从 Git 读取旧版 Store 及其依赖的仓库源码，包含旧清单校验。使用[财务夹具](../../tests/e2e/skill-binding-fixture.ts)和两个 v5 样板。只操作新建的临时扩展目录，成功时输出 `PASS` 和保留的目录路径。

```powershell
@'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { build } from 'esbuild'
import JSZip from 'jszip'
import { SpaceExtensionStore } from './apps/desktop/electron/space-extensions/store.ts'
import { writeFinanceArchive } from './tests/e2e/skill-binding-fixture.ts'

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'f156-rollback-'))
const root = path.join(dir, 'extensions')
const oldFile = path.join(dir, 'v5.cjs')
await build({
  entryPoints: ['apps/desktop/electron/space-extensions/store.ts'],
  bundle: true, platform: 'node', outfile: oldFile,
  alias: { '@kodax-space/space-ipc-schema': './packages/space-ipc-schema/src/channels/space-extension.ts' },
  plugins: [{ name: 'v5', setup(b) {
    b.onLoad({ filter: /\.ts$/ }, ({ path: file }) => {
      if (file.includes('node_modules')) return
      const key = path.relative('.', file).split(path.sep).join('/')
      return { loader: 'ts', contents: execFileSync('git', ['show', 'ee6a407e:' + key]) }
    })
  }}]
})
const { SpaceExtensionStore: Old } = createRequire(import.meta.url)(oldFile)
const current = new SpaceExtensionStore(root)
const finance = path.join(dir, 'finance.space-extension')
await writeFinanceArchive(finance, '1.0.0', 'org.example.finance')
await current.install(finance)
await current.setEnabled('org.example.finance-actions', true)
const [before] = await current.listUiCatalog()
assert.equal(before.commands[1].action.type, 'composer.prepareSkill')

const old = new Old(root)
assert.equal((await old.list())[0].status, 'incompatible')
assert.deepEqual(await old.listUiCatalog(), [])
await assert.rejects(old.inspectArchive(finance))
for (const name of ['office-essentials', 'developer-essentials']) {
  const file = path.join(dir, name + '.space-extension')
  const zip = new JSZip().file('manifest.json', await fs.readFile('extensions/' + name + '/manifest.json'))
  await fs.writeFile(file, await zip.generateAsync({ type: 'nodebuffer' }))
  await old.install(file)
}
await old.setEnabled('kodax.office-essentials', true)
await old.uninstall('kodax.developer-essentials')
const [office] = await old.listUiCatalog()
assert.equal(office.extensionId, 'kodax.office-essentials')
const upgraded = new SpaceExtensionStore(root)
assert.deepEqual(await upgraded.listUiCatalog(), [before, office])
assert.equal((await upgraded.list()).length, 2)
process.stdout.write('PASS ' + dir + '\n')
'@ | node --import ./scripts/test/isolated-credential-profile.mjs --import tsx --input-type=module -
```

</details>

<details>
<summary>D2 · 对 T1–T8 涉及的源码执行扩展、会话和 IPC 回归</summary>

取提交说明含 `(extensions)` 的提交改动过的 TS/TSX 文件，排除测试、Wiki 测试夹具和翻译表。用 `$source` 核对候选清单。按文件全文统计，包含共享模块的其他逻辑。终端显示汇总，LCOV 文件按 `SF` 路径列出实际计入的文件。

```powershell
$source = git log --format= --name-only 'ee6a407e^..8b081e19' --grep='(extensions)' -- apps/desktop packages |
  Where-Object { $_ -match '\.tsx?$' -and $_ -notmatch '\.test\.ts$|wiki-input-test-fixture|/i18n/messages\.ts$' } | Sort-Object -Unique
if (@($source).Count -ne 30) { throw 'Check F156 Git history' }
$include = $source | ForEach-Object { "--test-coverage-include=**/$_" }
$cases = @(
  'packages/space-ipc-schema/src/channels/*.test.ts'
  'apps/desktop/electron/ipc/{session*,space-extension*,partner-*-session}.test.ts'
  'apps/desktop/electron/space-extensions/*.test.ts'
  'apps/desktop/electron/kodax/{coder-admission,skill-*,runtime-command-send,runtime-sdk-migration,host-partner-*}.test.ts'
  'apps/desktop/electron/test/{space-manual-topics,session-*,host,host-try-resume,coder-daemon-projection,explicit-skill-send-contract,real-session-*,runtime-host-adapter}.test.ts'
  'apps/desktop/renderer/src/features/extensions/*.test.ts'
  'apps/desktop/renderer/src/shell/{BottomBar*,ComposerEditor,newConversationEntrypoints}.test.ts'
)
$lcov = Join-Path $env:TEMP "f156-$([guid]::NewGuid()).lcov"
node --test --test-timeout=90000 --test-force-exit --test-concurrency=2 `
  --import ./scripts/test/isolated-credential-profile.mjs --import tsx --experimental-test-coverage `
  --test-reporter=tap --test-reporter-destination=stdout --test-reporter=lcov "--test-reporter-destination=$lcov" `
  @include @cases
if ($LASTEXITCODE) { throw 'F156 tests failed' }
$lcov
```

</details>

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
| TC-07 · 10、13 | 中 | 性能测试 | B，生命周期 `health refresh`、`integration health`，SDK `reconnecting to the same` | 按下已核实入口后触发同连接健康刷新，暂扣解析结果，松开鼠标后释放。另在编辑 `still editing` 时刷新。对照真实断链后重连同一 Host。 | 首次点击打开参数框，零模型请求。编辑中刷新保留文字和发送按钮，无额外提交。真重连拒绝旧引用，重新核对并确认后仅一次提交。 |
| TC-08 · 13–14 | 高 | 性能测试 | B，生命周期 `restart`，SDK `survives disconnect` | 扣住受理应答，等模型收到请求且会话空闲后断开。连续三次完整重启，打开原会话，不点击「Check receipt」。另测只断开连接，以及受理后删除会话再重启（`a deleted session`）。 | 每次完整重启均在单测 90 秒上限内完成，daemon PID、runtimeId 都变化。连接就绪后 Space 自动按原操作标识调用一次 `input.get`，找回原 runId。会话已删除时原作用域仍能查回收据，不能恢复正文。三种情况均不重发。超时上限仅用于检测卡住。 |
| TC-09 · 10、13–14 | 高 | 负向测试 | B，UI `freeze on timeout`、`review unknown`、`restore edits`、`track the result` | 模拟收据缺失、迟到和原会话消失，输入新稿。另测恢复未发送的编辑、查看结果和停止运行。 | 未知时仅可查证，迟到应答不清新稿。未发送文字回原会话重新核对。已受理的任务在原会话跟踪和停止。 |
| TC-10 · 4、发布门禁 | 高 | 兼容性 | B 的 `real rev 8` 和 C 的 `packaged` | 在旧 Host 上检查绑定和模板。在打包版上核实 `app.isPackaged`、同一 daemon 的解析、状态、准备、打开并取消参数框、使用模板。 | rev 8 拒绝绑定。受支持的打包版状态和准备均为 `ready`，参数可编辑。两组模板可用，取消后零执行。实际发送和拒绝分别由 C 的真实 Host 用例覆盖。 |
| TC-11 · 13–14 | 高 | 收据查证 | A 的 `draining IPC`、`recover an exact Skill`、`after session removal` | 在排空期间准备、发送旧草稿，查询已保留的待核实操作。对照陌生标识、不同作用域、会话已删除和收据不匹配。 | 禁止准备和发送。仅原作用域的待核实操作可向已核实连接发出 `input.get`。查无结论时不提交，已确认的结果可复用，删除会话后不恢复正文。 |
| TC-12 · 13–14 | 高 | 收据查证 | B，生命周期 `checking a restored receipt` | 刷新连接后确认目标仍已核实、发送可用，仅在提交时模拟断线。切回原会话，在连接状态过期时手动查证，再模拟两次恢复连接。 | 手动查证仍未知，第一次恢复连接自动查一次，第二次不再自动查。共两次 `input.get`，均查原操作，无重投。 |

## v0.2.0 目录与能力契约回归

1. 使用 [SDK 归档](#main-sdk) 和本地测试 Provider，在开发版与 Windows 打包版各运行一次 [目录端到端用例](../../tests/e2e/sdk-catalog-alignment.spec.ts)。同一项目存在同名命令和 Skill 时，选择 Skill 后检查 Provider 收到 Skill 正文且命令准备次数为零。再核对带点命令只执行一次、带下划线命令可发现、隐藏项不可见、新增命令重开即出现。
2. 创建 261 个项目命令和 261 个项目 Skill。搜索末尾项，分别验证命令和 Skill 续页。通过 [列表读取测试](../../apps/desktop/renderer/src/shell/readCatalog.test.ts) 核对变化时只重读一次、无效游标和失败页不拼接、Markdown 诊断不丢失。
3. 通过 [Skill IPC 测试](../../apps/desktop/electron/ipc/space-extension-skills.test.ts) 模拟连接变化。已连接的 rev 9 Host 只公布 `input.get` 时，核实同一作用域的已知待定操作。排空时新提交零调用。rev 8、错误作用域、连接不一致和缺少查询方法时不发起查询。
4. 按上述 B、C 步骤复测绑定、断线、删除会话后重启、精确查证与防重。核对打包版使用当前 Space 产物，避免只测试源码 Electron。
5. 用[目录故障界面测试](../../apps/desktop/renderer/src/shell/CatalogFailures.browser.test.ts)模拟重读仍失败。Agent 选择、MCP 配置与外部 Agent 派发状态须明确提示失败。命令面板保留本地操作，加号菜单仍可插入完整的 `/skill:org:review`。再用[补全测试](../../apps/desktop/renderer/src/shell/SlashCommandCompletion.browser.test.ts)核实 Skill 失败时仍能选择命令。
6. 在[共享 Host 工作流测试](../../tests/e2e/sdk-migration-gaps.spec.ts)中，先以旧客户端参数提交 `agentTarget`，从另一客户端核对没有新增运行。去掉目标后正常启动，核对同一运行完成且只有一份报告。
7. 核对 [Partner 任务](../../apps/desktop/renderer/src/features/partner/partnerTaskCollaboration.test.ts)和[消息气泡](../../apps/desktop/renderer/src/features/session/messages/userBubble.test.tsx)中的完整引用。覆盖 65、256 和超限名称、命令别名、命名空间、网址与路径，复制时保留原文。

## 实际结果与测试总结

### 2026-12-16 目录失败、引用与工作流复审

使用 [main 本地归档](#main-sdk)和本地测试 Provider。以下各组有重叠，分别统计。

- 类型检查、E2E 严格类型检查、lint、`build:smoke`、Windows x64 目录打包通过。IPC Schema 378/378。桌面专项 763 项通过，6 项因 Windows 文件符号链接权限或 POSIX 环境要求跳过。下节所列五个核心文件行覆盖率合计 97.10%。
- 开发版第一次运行 4/6，两个测试夹具构建失败。让测试替身复用正式的 `isSkillHost` 后，原组 6/6 通过。打包版真实 Host 15/15 通过，含旧工作流请求拒绝、重启查证、断线不重发与 Coder、Partner 精确提交。
- 随后修正应用内帮助中旧启动器的默认子 Agent 说明，帮助测试 17/17 通过。
- 最终未签名 Windows x64 目录版 `app.asar` SHA-256 为 `7b2e46597f5eea3a2312bd0accb6840e39daa6684eb8ea4e4108b6b56e008860`。按 C 的用例加上 `tests/e2e/sdk-migration-gaps.spec.ts:20` 与 `tests/e2e/sdk-unified-contract.spec.ts:51`，串行、零重试通过 16/16，含工具调用、统计、重载及分叉后的历史。该记录仅覆盖本地研发构建。

### 2026-12-16 目录、路由和收据复测

基于 Space `68769fde5f` 及本轮工作区改动。使用本地 KodaX main `d9deef7fea3f` 对应的 [SDK 归档](#main-sdk)，通过本地测试 Provider 驱动真实 Host。Windows x64 未签名目录版的 `app.asar` SHA-256 为 `a5cc36279eea089e1aa10fee56932ad1ec8e05a497ee3dfdcc69201bfcf14417`。本次只验研发构建。

- 类型检查、lint、`build:smoke`、E2E 文件严格类型检查、SDK 本地归档校验及 Windows 打包通过。
- IPC Schema 378/378，Host 生命周期与发布校验脚本 21/21。桌面专项 657 通过、6 项因 Windows 符号链接或 POSIX 行为跳过。新增目录读者用例另跑 3/3，包含仅剩诊断的最后一页。五个核心文件合计行覆盖率 97.84%，统计范围为 `catalog-page.ts`、`runtime-command.ts`、`skill-host.ts`、`readCatalog.ts` 和 `skillSlash.ts`。
- 开发版分批覆盖 43 项。40 项首轮中 38 项通过，2 项匹配旧的临时不可用提示。更新断言后，与新增 3 项目录测试一起复测 5/5。开发版覆盖真实 rev 8 降级、操作归属与恢复。排空查证和仅剩查询方法的握手由 IPC 测试模拟。
- 最终打包版首次运行 13/14。模拟丢回执时，Playwright 在 `loseReceipt` 轮询中报告 Electron 执行上下文已销毁。使用同一份产物单跑删除会话用例 3/3，随后按原顺序串行重跑完整 14 项，零重试通过 14/14。中断未复现，原因未确定。

<a id="packaged-host"></a>

### 2026-12-16 打包版接通复测

Space `60b7b21b` 加本轮工作区修改。用 [KodaX main 本地归档](#main-sdk) 打成 Windows x64 未签名目录版，`app.asar` SHA-256 为 `657f9225611dd37492f8d047024d993dc35b53402373d684705fff06ecbbbcfb`。运行 C，执行目录改用 `out/f156-host-verify`。旧版对照和需替身的两个竞态走 B。

- 先用打包环境的 IPC 测试复现准备返回 `unsupported` 和排空时无法核实已有收据。类型检查、lint、`build:smoke`、本地 SDK 摘要校验和打包通过。两份调整的 E2E 文件另用 ES2023 严格类型检查通过。安装目录与包内 Host 协议文件均为 `kodax/2` rev 9，SHA-256 均为 `3961fced985a86c072d44ed2ade75fc498e44c7813cf326afbaaab7d70762e2e`。
- **打包版 11/11，零重试。** 核实真实打包状态及准备后取消零执行。Coder 与 Partner 各只执行一次指定来源，保留字面参数，均拒绝内容被替换或权限收紧的目标。清除权限覆盖不恢复旧授权，健康刷新保留草稿，重连要求重新确认。丢回执、完整重启、删除会话后重启均查回原收据，无重投。
- **未打包 28/28，零重试。** 运行 B 的三份文件，含真实 rev 8 对照、两端绑定、收据竞态和 F155 原模板。旧 Host 拒绝精确发送，模板可编辑。
- **Node 专项** 扩展安装与 IPC、Skill 准入和帮助共 106 项通过，5 项按平台条件跳过（2 项文件符号链接、3 项 POSIX 目录权限）。仅统计 `skill-host.ts` 的行覆盖率 92.00%、分支 83.33%、函数 90.00%，不代表 F156 全部模块。
- 本节更新旧的打包禁用结论。下方按提交保留的 `unsupported` 结果只描述当时的构建。当前验证未使用正式发布 SDK，不替代最终发行验收。

各批次有重叠，用例数不相加。以下场景未做人工签收。

<a id="main-sdk"></a>

### KodaX main 工作树复测（2026-12-16）

#### 当前开发快照 `aa29a231`

Space `47d231a0` 使用 `../KodaX` main 干净提交 `d9deef7fea3f1dcc0e57b940229139377523c52b` 的本地 `0.8.0-alpha.1`，包内契约为 `kodax/2` rev 9。归档路径为 `artifacts/kodax-sdk/aa29a231b0b1e8a4fd4e5de1d836fbb3e0bb540535309d69d44bbc4a4c0a9d79/kodax-ai-kodax-0.8.0-alpha.1.tgz`，父目录名为完整 SHA-256。

- **安装核对** 在独立副本按[本地 SDK 快照开发](../USAGE.md#本地-sdk-快照开发)运行 `node scripts/prepare-local-kodax.mjs`、`npm ci`、`npm run build:packages`。同版本号换包时，本次根目录 `npm install --offline --ignore-scripts` 更新了隐藏锁文件，却留下 9 个内容不符、3 个缺失和 3 个过时文件。从隔离的离线 `npm ci` 副本替换 SDK 后，1,174 个归档文件、932 个嵌套依赖文件及隐藏锁文件全部匹配。
- **本地定向检查** `47d231a0` 加本次应用内帮助与测试改动，A 两组分别 55/55 和 9/9，含 `6e6fcdff` 排空期间查证与拒绝新工作。类型检查与两份改动 TS 文件的 ESLint 通过。A 使用受控的 Host 响应，真实重启和执行次数另按 B 核实。
- **证据边界** TC-08、TC-09、TC-11、TC-12 覆盖同一存储内的查证路径。它们未验证同路径更换存储、回滚或永久保留。不得为复测清理用户数据。本地防重记录不自动清理，新存储使用独立 `KODAX_HOME`，原记录留在原存储。Space 无法识别同路径替换，旧备份可能缺少后续收据。丢失 Run 记录后，两次执行可能使用同一 `runId`。核对提交和模型请求次数，不能只数不同的 Run 标识。未知结果仅查证，禁止重投。

**Playwright 跨提交去重后 268/269 通过**。非付费 267/267，取 `52c3d0e8` 的 239 项和 `51310e35` 的 28 项。两项付费测试沿用 `47d231a0` 的结果，显式对照通过，**自动视觉任务未调用 Skill，验收失败**。未再次发起付费测试。上游 #265 另计。

##### 未打包专项 `51310e35`

TC-07 增加点击中途刷新，修复前两次均未打开参数框。现在同一连接刷新时保留仍有效的入口，准备时重新核对目标。B 首条命令未插桩 28/28，零跳过、零重试。Node 定向 161/161，`typecheck`、`lint`、`build:smoke` 通过，根目录与独立副本的 354 个构建文件一致。

**Chromium 覆盖率** 另跑 B，首轮 27/28。TC-12 在发送前已模拟离线，点击发送超时，原构建单跑 1/1 通过。只取 28 项成功运行的 33 个页面，不重复计入上方汇总。

| D2 的 Renderer 范围 | 行 | 分支 | 函数 |
| --- | ---: | ---: | ---: |
| 全部 11 个文件 | 49.10% | 42.17% | 64.52% |
| 其中 7 个扩展文件 | 89.76% | 81.14% | 88.02% |
| 其余 4 个共享文件 | 31.57% | 26.21% | 48.06% |
| 11 个文件中 `ee6a407e^..51310e35` 的变更部分 | 90.82% | 87.35% | 92.37% |

按 V8 执行范围和 Vite 源映射统计，变更只计有映射的新增或修改行，可能漏掉启动早期执行。与 Node LCOV 分母不同，不能合并。**尚无全面达到 80% 的证据，T8 仍未完成。**

**夹具复测 `201418e2`** 两项收据用例改为仅在提交时模拟断线，保留目标解析。TC-12 在发送前触发刷新，确认目标已核实且发送可用。修复前复现 1/1，修复后收据与健康刷新 4/4，另跑收据 2/2，均关闭重试。仅改测试，未重算覆盖率。

**类型复核 `54a786ea`** 已修复 `space-ui-extensions.spec.ts` 自 `51310e35` 起记录的 24 条类型诊断。三份改动的 E2E 文件均通过 TypeScript 严格检查和 `eslint --max-warnings 0`。普通 `session.send` 的三个场景关闭重试后 3/3 通过。显式传入默认值 `queueMode: 'interrupt'` 与省略该字段的解析结果一致，Skill 排队行为未变。

##### 最近一次全量非付费回归 `52c3d0e8`

已包含 `b167f923` 的工具进度 IPC 长度修复、`5750a3ed` 的自动查证帮助和 TC-12。手动查证仍未知时，保留连接恢复后的一次自动查询。

- **Node** `npm test` 共 4,582 项，4,562 通过、20 项因平台或权限跳过，零失败、取消或 TODO。`typecheck`、`lint`、`build:smoke` 通过。
- **Playwright** 同一提交按文件和标题去重，首次 262 通过、4 失败。断线收据与绑定不可用两项点击场景、历史滚动条用例另跑通过，Coder 30k 性能用例自动重试一次通过。最终 266/266，含 B 的 27 项。TC-08 完整重启 3/3，只计一项。
- **Windows x64 解包版** 打包门禁 1/1、SDK 7/7、打包冒烟及冷启动通过。状态和准备均返回 `unsupported`，模板可用，零执行。

<details>
<summary>同一归档较早批次（2026-12-16，Space 47d231a0 至 a9be6472）</summary>

**T7 恢复复测** `c55b3801` 卸载扩展再重启后，两次未见受理提示。恢复草稿在 Host 就绪前用掉了唯一一次自动查询。`a9be6472` 等待有效连接后再查，保留手动查证。独立干净副本按 B 完整重启 3/3 通过，每次 Space 自动查原操作一次，找回同一 Run，重启后零提交，全程一次模型请求。

**Playwright 分批去重后 266/267 通过**。按文件和用例标题取复测结果，多次重启只计一项。没有在单个提交跑完全部用例。

| 批次 | 实测与复测 |
| --- | --- |
| `c55b3801` 非付费首轮 | 255 通过、7 跳过、3 失败。另启用性能 5 项、合成会话回放和打包门禁，全部通过，其中 Partner 10k 首次超时，单跑通过。D1 旧读者回退另测通过。 |
| 三项失败 | 换回真实 rev 8 后旧 Host 对照通过，Partner 策略拒绝复测通过，卸载后重启仍失败。`a9be6472` 修复恢复时机，SDK 用例点击时也核对目标状态，三项复测均通过。 |
| Windows x64 解包版 | `c55b3801` 冒烟先后遇到缺少飞书 CLI、继承的 Git 配置不符。按 C 补齐组件，在干净会话复测通过。`a9be6472` 重建后打包门禁 1/1、SDK 7/7、打包冒烟及冷启动通过。绑定状态和准备均为 `unsupported`，模板可用，零执行。 |
| 非付费汇总 | 未插桩 265/265，取 `c55b3801` 的 253 项及 `a9be6472` 的 12 项。后者含三项复测、一次重启用例及解包版八项。下方 Chromium 专项与此重叠。 |
| [真实模型视觉验收](../../tests/e2e/sdk-visual-review-live.spec.ts) | `47d231a0` 使用 `deepseek-flash`，两项各执行一次，无付费重试。**自动任务失败**，Run 已完成但未调用视觉 Skill。显式对照通过，原图未变，六个数值正确。两项均核过 Host 图片字节，未验证模型请求中的图片或 Skill 正文。 |

上游 #265 单列，`47d231a0` 普通队列 4/4，工具和凭证租约替换后的合批对照 2/2。精确 Skill 仍只允许空闲即时执行。

**全仓 Node 回归** `c55b3801` 首次 `npm test` 因 Windows 子进程退出码 `0xc0000142` 提前结束。完整复跑退出码 0，共 4,581 项，4,561 通过、20 跳过，零失败、取消或 TODO。发布检查 179/186，桌面应用 4,004/4,017，IPC schema 378/378。

**构建与覆盖率** `a9be6472` 的 `typecheck`、`lint`、`build:smoke` 及 Renderer 定向测试 39/39 通过。B 的 Chromium 插桩首轮 26/26，31 个页面，零跳过、零重试。

| 统计范围 | 行 | 分支 | 函数 |
| --- | ---: | ---: | ---: |
| Node D2，30 个候选文件载入 26 个，914 通过、5 跳过 | 84.07% | 82.62% | 69.39% |
| Chromium，D2 的 11 个 Renderer 文件 | 49.07% | 41.98% | 64.52% |
| 其中 7 个扩展文件 | 89.75% | 80.81% | 88.02% |
| 11 个文件中 `ee6a407e^..a9be6472` 的变更部分 | 90.80% | 86.96% | 92.37% |

Chromium 按 V8 执行范围和 Vite 源映射统计，变更只计新侧有映射的语句、分支和函数，可能漏掉启动早期执行。与 Node LCOV 分母不同，不能合并。**尚无全面达到 80% 的证据，T8 仍未完成。**

</details>

#### 历史开发快照 `cdb615f9`

按指定的 `../KodaX` main 工作树多次打包，同名 `0.8.0-alpha.1` 均报告 `kodax/2` rev 9，队列行为却有差异。Space `af2c3edb` 将根目录、桌面应用及锁文件统一指向 `artifacts/kodax-sdk/<SHA-256>/kodax-ai-kodax-0.8.0-alpha.1.tgz`。本次取自 KodaX `47902bfb5` 加当时未提交的改动，单凭提交号无法还原。

- 归档 SHA-256 为 `cdb615f97896bfc0179acefce16036056c138b7f0c036f6d64b158f0da4b39b5`。
- 开发目录与 Windows x64 解包版的 Host 构建指纹均为 `39b3f6b66de432f0605934d9557d8b01c54c1dcf219e64947b79c4dc604d42c7`。

**依赖恢复** Git 忽略根目录的 `artifacts/`。按[本地 SDK 快照开发](../USAGE.md#本地-sdk-快照开发)先运行 `node scripts/prepare-local-kodax.mjs`，成功后运行 `npm ci` 和 `npm run build:packages`。脚本仅在快照缺失时读取相邻仓库的同名包，同时核对 SHA-256 与锁文件 SHA-512。若上游已换包且无本地快照，须另行找回原始 tgz。

在 `7696e5ed` 干净源码副本恢复快照并执行 `npm ci --offline --ignore-scripts --no-audit --no-fund`。该副本和本机根目录各有 1,174/1,174 个 SDK 文件与归档逐字节一致，无额外文件。新副本直接运行发布测试会缺少 IPC 构建产物。先运行 `npm run build:packages` 再运行 `npm run test:release`，179 项通过、7 项跳过。

**工作区验证** 下列结果包含 Space 原有未提交改动。单独检出上述提交，探针及兼容测试仍引用 SDK 已移除的 `migrateA2ALegacyTaskOwners`。Goal 命令、数值进度、开发链接与打包检查也包含工作区改动，集成后须从干净副本复验。

- **Node 与构建** 根目录 `npm test` 共 4,574 项，4,554 项通过、20 项跳过，零失败、取消或 TODO。发布检查 179 项通过、7 项跳过，桌面应用 3,998 项通过、13 项跳过，IPC schema 377 项通过。`466a91a4` 加工作区改动的 `typecheck`、`lint`、`build:smoke` 均通过。
- **Playwright 定向复测去重后 53/53**，零跳过、零重试。未打包 39 项，包括 SDK 与生命周期 11 项（含旧 rev 8 对照）、模式切换与扩展 UI 17 项、完全访问与 SDK 适配及共享 Host 11 项。另有 Windows 解包版 8 项（SDK 7 项及 F156 门禁 1 项）、[#265 队列对照](../KNOWN_ISSUES.md#issue-265--a-queued-input-with-a-lease-can-reach-the-model-under-a-stale-default-skill) 6 项。Windows 解包冒烟及冷启动通过。未重跑全部 267 项。
- **队列** 普通队列 4/4，替换工具和凭证租约后的合批对照 2/2。只重交第一条，第二条仍排队，可撤回原文，未送达模型。初稿在首条 Run 标识可见前就检查结果，两项过早失败。`466a91a4` 等待首条 Run 和第二条阻断收据均可见后重跑六项，计数只取最终一轮。

**发布门禁** 本地单平台包仅供 Windows x64 测试。正式发布须改锁 Registry 包，复跑普通队列与合批对照、跨平台打包及 T8 验收。精确 Skill 仍限未打包、空闲即时执行，打包版保持 `unsupported`。

#### 中间归档 `e5ed33ba`（历史）

相邻目录的同名文件变为 `e5ed33ba9d9a9437cf8f24ac9911ef9f20155404adb2783252965cbbc62b4471` 后，原锁文件完整性检查失败。隔离副本按新摘要重装，普通队列 4/4，临时合批对照在源码及 Windows 解包版各 2/2。该批结果单独保留，不计入当前快照。

#### 早期归档 `f84e1cc4`（历史）

Space `4b09c9cd` 直接依赖 `../KodaX/kodax-ai-kodax-0.8.0-alpha.1.tgz`，来自 KodaX main `b27940968` 加当时未提交的改动，SHA-256 为 `f84e1cc47a73ee8d72202828370710410b998eee40d3317220168a64644bd73b`。以下退役核对及主套回归仅适用于该批次。

##### Space 退役与重构核对

以下按 Space `a57eeb26..5eaa2b8d` 核对 Coder、Partner 及共享 Host。该批使用 `f84e1cc4`，早期 `KodaX-next-dev` 扫描与下文首轮结果仅作历史对照。

| 范围 | 已改及保留的兼容行为 |
| --- | --- |
| 会话与模式 | 移除待建会话及测试中的旧 Agent 覆盖，创建、派生和恢复不再沿用 SA。旧 IPC 值仍可读，归一为 AMA，保留源会话历史。工作模式只推荐 Agent、Coding，Script 独立开关。旧 `/work-mode script` 仍映射为 Coding 加 Script。 |
| 命令与帮助 | 输入框和菜单共用参数解析与候选，移除失效的 Workflow、Goal、RepoIntel 选项，清理 Review、Tree 未使用的参数及轮次选择中的会话 ID。保留只读兼容提示。 |
| [Host 调用](../../apps/desktop/electron/kodax/runtime-host-adapter.ts) | `run_waiting` 超时继续跟踪原 Run。排空时拒绝新执行，仍可等待、查收据和取消。Wiki 维护在快照采集后再核对原 Client、Host 和排空状态。Workflow 先查已知归属，再分页、去重，列表仍限 500 项。显式切换权限时重读 Host 设置，有变化才按 `ifRevision` 更新，避免快速切回 Plan 时沿用完全访问。 |
| 展示与历史 | `script_exec`、`script_wait` 展示返回值、输出、失败和进行中调用，未知格式和 `script_read` 保留原文。区分熔断、收尾、时间及 Token 到限，保留任务信号，未知终态码仍保留阶段和影响。后续 Run 开始后，只给匹配的已有通知补上最近一次确认的终态，未回填全部历史。 |
| SDK 与扩展 | 测试按同包契约核对本地 owner 握手和可用方法，未扩大既有 Host 的启动要求。区分调用前取消与运行中中断。精确 Skill 仅限未打包的 Space，要求会话空闲、Host 满足协议和方法条件。重查收据和发布限制见下。 |

**集成注意** 该批也包含工作区改动。开发手册中的 `/goal update`、清除预算和 `/goal resume --tokens N` 依赖未提交的 Host 适配、命令处理、帮助、补全与测试。

**未覆盖的产品能力** 本轮未新增通用 Run 暂停与恢复、人工接管、后台任务停止与计划管理、工具图文回传，亦未全面补齐会话、用量和策略字段展示。停止当前轮不保证后台工作结束。尚无跨平台正式包或全部协议夹具的验收结论。

##### 主套回归（仅 `f84e1cc4`）

**Playwright 主套共 267 项，分批去重后 265 项通过，2 项未运行。** 首轮双分片 255 项直接通过、1 项权限切换重试通过、2 项旧 Host 失败、9 项跳过。修复后关闭重试，旧 Host 专项 5/5，权限及关联场景 18/18（含 Partner 未读角标对照）。另启用性能基线 5 项、合成会话回放 1 项及 Windows 打包门禁 1 项，均通过。两项真实模型视觉测试未获本轮授权，未重跑。各批次构建不同，未在最终构建重跑全部 267 项。上游 #265 独立计数。

| 范围 | 实测结果与限制 |
| --- | --- |
| Node 与构建 | `f71a27ae` 的 `npm test` 共 4,561 项，4,541 项通过、20 项因环境跳过，零失败、取消或 TODO。类型检查、lint 和 `build:smoke` 通过。`d97c0f10` 后发布检查复跑 180 项，173 项通过、7 项跳过，替换首轮同组后合计 4,544 项通过、20 项跳过。后续 Wiki、权限及终态等专项 268/268，未计入全量。 |
| [共享 Host](../../tests/e2e/shared-host-history-recovery.spec.ts) | `45e710da` 复测 5/5。遇到仍存活的旧版 Host 时显示不兼容，保留空闲或忙碌的原进程。原进程退出后重试启动并恢复历史。 |
| B 的真实 SDK 与生命周期 | SDK 8/8（rev 9 七项、旧 rev 8 一项），未打包生命周期 3/3。新增删除普通会话后重启 Space 和 daemon 的用例。原作用域按原标识查到相同 runId，正文恢复被拒，重启后零提交，全程一次本机模型请求。 |
| [#265 队列对照](../KNOWN_ISSUES.md#issue-265--a-queued-input-with-a-lease-can-reach-the-model-under-a-stale-default-skill) | 普通队列 4/4。无租约及有效工具、凭证租约均因默认 Skill 不可用而保留排队。断开租约所有者后，单条输入报 `execution_binding_unavailable`。四项均可撤回，排队正文未到模型。后补的合批对照 0/2，同 ID 换租约后仅重交首条，第二条也误入 `submitted`。此处未证实第二条到达模型。 |
| Windows x64 解包版 | 打包相关 Node 测试 31/31，C 的门禁 1/1，独立 Client 可解析，Space 仍为 `unsupported`，模板可用，零执行。解包冒烟和冷启动通过，另有 `complete-exit-packaged` 的 SDK 用例 7/7 通过。仅显式本地测试允许匹配本机单一目标的私有归档。跨平台目标和正式发布均拒绝该归档。 |
| [视觉取证](../../tests/e2e/helpers/visualReview.test.ts) | 离线辅助测试 8/8。分别检查 Skill 调用及返回的内置正文、成功读取成品与 PNG 字节、对应 Run 的请求发出记录。请求统计不能证明实际载荷含图片或 Skill 正文。自动任务和显式对照两项真实模型用例本次未运行，历史三次失败仍保留。 |

**上游依据** 见相邻 KodaX 工作树的 `public_docs/sdk/host-protocol-spec.zh-CN.md`「精确 Skill 的收据与防重」「带私有租约的排队输入」及 `host-client.zh-CN.md`「核对视觉交付」。

**收据边界** 同一 Host 存储内，`input.get` 使用原 sessionId 和作为 inputId 的原 requestId。收据依赖 Run 记录，无固定期限。Space 按 `KODAX_HOME` 保存操作记录，尚无公开的稳定 `storageId` 可识别同路径存储替换。恢复旧备份或丢失 Run 记录后，重投相同 ID 也可能重复执行。查无记录、无权查询、超时或断线都保留未知状态，只重查。受理与业务完成分开核实。

### 首轮 F156 专项（历史归档）

| 批次 | 实际结果 | 结论 |
| --- | --- | --- |
| A 及 D1 旧版回退 | A 通过 51/51。D1 独立通过。冻结的 `ee6a407e` v5 读者隔离已启用的 v6，拒绝重新预检。安装两个 v5 包，启用 Office、卸载 Developer，升级后原绑定和 Office 模板均完整保留。 | 覆盖 Store 回退。旧 Host 另见 TC-10。 |
| `534e6696` 的 UI 与 SDK | 23/23 通过，含真实 rev 9 七项、rev 8 一项。 | 通过。该批未含生命周期文件。 |
| `96aa59cf` 的完整重启 | 3/3 通过，合计 52.4 秒。跨重启每次一次 `input.submit`、一个 Run、一次模型请求。 | 通过。未覆盖任务运行中崩溃或长期保留。 |
| `f93bd856` 的刷新修复 | 受控刷新先复现发送按钮消失。修复后刷新、重连、Partner 正反例、策略和安装失效专项 6/6 通过。 | 历史合跑 9/10，Partner 正向在收尾探测时丢失 Electron 上下文。 |
| 全仓 Playwright 中的未打包用例 | UI 15/15、真实 SDK 8/8（rev 9 七项、rev 8 一项）、生命周期 2/2（完整重启、健康刷新）通过。 | 此前失败的 Partner 正向本次通过。 |
| `b0c66492` 的 Windows 解包目录 | 构建、开发归档完整性校验、打包及门禁用例 1/1 均一次通过。`app.asar` SHA-256 为 `992a255e049959b4ae6fdc0e70dd5e392d8f05e32f7622ed4591ca6aa7ce0b72`。 | 绑定仍为 `unsupported`，模板可用，零执行。未签名、未发布。 |

### D2 覆盖率

在 `1565b3b2` 的独立源码副本运行，906 项中 901 项通过，5 项因 Windows 符号链接或 POSIX 目录权限跳过，0 项失败。Node 只采集实际加载的 26 个文件。按 LCOV 分组加总命中数和总数后计算比例。

| 范围 | 文件数 | 行 | 分支 | 函数 |
| --- | ---: | ---: | ---: | ---: |
| 主进程 | 13 | 92.22% | 83.39% | 82.60% |
| Renderer | 9 | 50.34% | 67.09% | 32.96% |
| IPC schema | 4 | 99.33% | 98.59% | 94.29% |
| 合计 | 26 | 83.11%（18,364/22,097） | 82.20%（2,803/3,410） | 68.58%（849/1,238） |

**尚不能确认达到 80% 的验收要求。** 总体函数覆盖率及 Renderer 三项均低于 80%。只看扩展目录、扩展 IPC 与清单、`kodax/skill-*.ts` 共 16 个文件，行、分支、函数分别为 78.79%、85.25%、67.44%。Node 未采集 Electron 和 Chromium 内的执行，报告缺少 `main.ts`、纯类型的 `session-adapter.ts`、`CommandPalette.tsx` 和 `ConfirmDialog.tsx`。B、C 单列行为验收结果。

**Chromium 补测（历史归档 `329b89513`）** B 的未打包用例 25/25，采集 29 份页面记录。加强两例后，额外插桩运行有一例等待初始参数框超时，复跑两例均通过，以两例新记录替换原记录。按源码映射汇总 `renderer/src/features/extensions/` 下 7 个文件，行 567/633、分支 474/588、函数 189/216。该范围不含共享界面，V8 映射结果与 Node LCOV 不相加，整体达标仍未证实。

### 历史全仓回归与独立对照

**当时 Playwright 清单共 94 个文件、261 项。** 按需运行的真实模型视觉验收从 3 项合并为 2 项（自动任务、显式对照），其余 259 项中新增 1 项无需模型的 Electron 旧设置兼容回归。用 `node node_modules/@playwright/test/cli.js test --list --reporter=list` 核对收集清单，该批未重跑全套。

**下表记录截至 `fbc3c90f` 的分批结果。** 当时 Playwright 共收集 261 项，去重后 258 项通过，三次真实模型视觉运行均失败。首轮分片、重建复测和单独启用的场景原有 260 项，其中 257 项通过。`fbc3c90f` 增加 1 项 PNG 分块校验，原有场景复跑不重复计数。上游 #265 独立计数。

| 批次 | 结果及范围 |
| --- | --- |
| 静态检查与构建 | `npm run typecheck`、`npm run lint`、`npm run build:smoke` 通过。仓库类型检查不含 E2E，两份共用夹具修复 10 处类型错误后单独通过 `tsc --strict`。 |
| `npm test` | 完整复跑 4531 项，4510 项通过、20 项因平台限制跳过、1 项原有 TODO、0 项失败、0 项取消。首轮有 1 项中断恢复测试失败，单独及全量复跑均通过，原因未确定。 |
| Playwright 首轮分片 | 258 项中 245 项通过、1 项重试后通过、2 项失败、10 项跳过。跳过项为 5 项性能基线、1 项会话回放、3 项真实视觉和 1 项打包门禁。 |
| Playwright 重建复测 | 含新增 2 项视觉取证测试。28 项通过、3 项真实视觉跳过，零重试。按用例覆盖首轮结果后，源码测试共 250 项通过、10 项跳过。 |
| Playwright 单独启用 | 5 项性能基线、1 项合成会话回放和上表 1 项打包门禁通过。另 3 项真实视觉结果见下。 |
| 凭据隔离与 PNG 分块校验复测 | [视觉取证辅助测试](../../tests/e2e/helpers/visualReview.test.ts) 3/3、SDK 8/8、未打包生命周期 2/2 通过。新增用例核对 Host 各分块解码后的完整 PNG 与最终文件的 SHA-256。 |
| [上游 #265 队列对照](../../tests/upstream/sdk-queue-policy.spec.ts) | 独立于主套。排队后将默认 Skill 改为不可用，无租约时正确阻止提交，带请求私有工具租约时仍送达模型。原开发归档 1 项通过、1 项失败。当时隔离候选补丁 2/2 通过，未合入或发布。新归档见[本次复测](#main-sdk)。 |
| [真实模型视觉验收](../../tests/e2e/sdk-visual-review-live.spec.ts) | 三次均失败。同一自动任务运行两次，均未调用视觉 Skill。显式对照运行一次，已调用 Skill，6 个数值均正确，原图未变，但缺少 Host 字节核验。 |

Playwright 首轮失败涉及旧构建的并行工具顺序和隔离环境的 Skill 钩子。`fbefeb4d` 使工具按 Host 顺序显示。隔离环境仅恢复 `SHELL` 即可让钩子对照通过。附件标题曾需重试，`5277e942` 改为等待 Host 标题就绪再打开预览。

旧脚本的 `mode` 标签来自测试入参，三份记录均缺少 `terminal.effectiveConfig.agentMode`。两次自动任务只能作为重复运行记录，不能据此推断历史 Run 的编排过程。

Space 统一使用 [AMA](../USER_MANUAL.zh-CN.md#agent-mode)。[解析运行设置](../../apps/desktop/electron/kodax/runtime-defaults.ts)和[创建会话](../../apps/desktop/electron/kodax/host.ts)时均将旧设置归一为 `ama`。[Electron 兼容性对照](../../tests/e2e/mode-toggle.spec.ts)让 `settings.setRuntimeDefaults` 与 `session.create` 同时传入旧值 `sa` 或同时省略该字段。两组的创建结果和 `session.list` 中同一会话的 `agentMode` 均为 `ama`。新版视觉测试只保留自动任务和显式对照，`spaceSessionAgentMode` 只记录 Space 会话元数据。

三次真实视觉运行均有 PNG 读取记录。旧取证逻辑未正确关联 SDK 的 SHA-256、原始路径与脚本返回的图片，测试环境销毁后无法补验 Host 保存的字节。修正后仅做本地模拟，3/3 通过。即使显式启用真实视觉测试，夹具也不再转发 Shell 中的 API 密钥。内置 API 提供方改用每个用例独立的 CLI 授权配置，仅以合成凭据在本机验证。未再次发起付费请求，保留三次真实运行的失败结果。

发布前须在[公开契约](../design/kodax-runtime-capabilities-handoff.md)就绪后核实目标编码、来源、显式资格、错误映射、重放与收据策略，按[能力台账](../KODAX_CAPABILITY_LEDGER.md)登记新证据。上述开发批次不构成发布验收。
