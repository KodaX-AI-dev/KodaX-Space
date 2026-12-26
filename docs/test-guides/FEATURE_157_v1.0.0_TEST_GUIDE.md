# F157 — Space 首页与菜单声明式扩展测试指南

**规划版本** `v1.0.0`（保留原规划指南命名，随 [Space `v0.2.0`](../features/v0.2.0.md#feature_157-space-home-and-menu-contributions) 交付） · **测试日期** 2026-12-26 · **设计文档** [F157 规格与故事 1–24](../features/v0.2.0.md#feature_157-space-home-and-menu-contributions) · [ADR-015](../ADR/ADR-015-space-home-composition.md) · [整体设计](../design/space-ui-composition.md)

## 交付与验收状态摘要

- **F157 已完成 T1–T11**：在 Space `0.2.0-alpha.6`（分支 `feature/f157-home-and-menus`）与已锁定发布的 npm Registry SDK `@kodax-ai/kodax@0.8.0-alpha.6`（`kodax/2` revision 11，包内 `dist/host-protocol.contract.json` SHA-256 `445ce509b7157132aac38c542eb4d14245347e898164ff8a92f468720d06762f`）上，已完成 **Windows x64** 未打包与打包版（`--win --x64 --dir`）的静态首页/菜单（T10）及真实共享 Host 精确 Skill 联验（T11）。
- **静态首页、离线品牌图、应用菜单与多包整理（T1–T7、T10）**：使用三套独立 v7 示例包完成未打包（2/2）与 Windows x64 打包版（2/2）静态交付验收（完全独立于 F156/Skill 运行时）。
- **正式包精确 Skill 联验（T8–T9、T11）**：在未打包（7/7）与 Windows x64 打包版（7/7，`app.asar` SHA-256 `5f2085bca1c7542d0e63160511213d7f0d3fd243fb3d7e56022e8b166d84197e`）的真实共享 Host 上通过 Coder 与 Partner 已有会话、无会话“新建并核对”、目标替换与策略拒绝（零执行且同包模板可用），以及禁用并卸载 v7 包后跨 Space + Host 完整重启的只查证收据恢复（US24）。
- **标准发布门禁留待补齐项（明确标注）**：
  - **macOS 原生应用菜单打包实机验收**：Windows 运行器无法执行 macOS 原生顶层“扩展”菜单、系统编辑快捷键保留与多窗口焦点切换实机检查；随标准发布门禁在 macOS 原生 runner / CI 补验。
  - **Linux（AppImage / deb）打包实机验收**：随标准发布门禁在 Linux 原生 runner 验证隐藏原生栏下的标题栏“扩展”菜单、窄窗、200% 缩放与读屏可访问性。
  - **KodaX `0.8.0` GA 发布门禁例行复验**：待 KodaX `0.8.0` GA 正式发布时，随标准 GA 发布门禁例行复验 T10/T11。
  - **人工屏幕阅读器（NVDA / VoiceOver / Orca）人工签收**：自动化已核对 `role`、`aria-label`、`aria-expanded`、`aria-labelledby` 与装饰图 `alt="" aria-hidden="true"`；真实读屏朗读需人工签收。

## 前置条件与三套独立 v7 示例包

三套示例包源码位于仓库 `extensions/`（**均不默认内置到安装包**，与原有 v5 示例包 `extensions/office-essentials`、`extensions/developer-essentials` 互相独立）：

| 示例包目录 | 扩展 ID | 贡献内容 | 用途 |
| --- | --- | --- | --- |
| `extensions/office-home-sample` | `kodax.office-home-sample` | `homeLayouts`（`centered` + 离线 `assets/brand.png` + `featured` + `builtIn`）、`homeSections`、`applicationMenus`（纯模板） | 办公居中首页、离线品牌图与推荐分组去重 |
| `extensions/developer-home-sample` | `kodax.developer-home-sample` | `homeLayouts`（`compact`，`featured` 在输入框上方）、`homeSections`、`applicationMenus`（纯模板） | 研发紧凑工作台与独立工作面布局切换 |
| `extensions/team-cards-sample` | `kodax.team-cards-sample` | `homeSections`、`applicationMenus`（零 `homeLayouts`，含与办公包同名的“每日同步”命令） | 第三方卡片共存、来源区分不按标题合并与多包整理 |

手动打包命令（产物输出到 `out/extensions/`）：

```powershell
npm run build -w @kodax-space/space-ipc-schema
node scripts/build-declarative-extension.mjs extensions/office-home-sample
node scripts/build-declarative-extension.mjs extensions/developer-home-sample
node scripts/build-declarative-extension.mjs extensions/team-cards-sample
```

## 自动化验证命令

### A. 静态检查、Schema、主进程、回退与渲染层单元/浏览器测试

```powershell
npm run skills:check
npm run typecheck
npx eslint scripts/build-declarative-extension.mjs scripts/test/build-declarative-extension.test.mjs apps/desktop/electron/kodax/space-manual-topics.ts apps/desktop/electron/test/space-manual-topics.test.ts tests/e2e/f157-static-home-menus.spec.ts --max-warnings 0

# IPC Schema v7 清单与偏好契约
npm test -w @kodax-space/space-ipc-schema

# 打包工具（含 v5 + v7 三示例包与品牌图校验）及应用内帮助
node --test --test-timeout=60000 --import tsx scripts/test/build-declarative-extension.test.mjs apps/desktop/electron/test/space-manual-topics.test.ts

# 主进程归档、品牌图校验、双轨存储、v5/v6 冻结读者回退往返、偏好修订并发与菜单分发
node --import ./scripts/test/isolated-credential-profile.mjs --import tsx --test --test-timeout=60000 `
  apps/desktop/electron/space-extensions/archive.test.ts `
  apps/desktop/electron/space-extensions/brand-image.test.ts `
  apps/desktop/electron/space-extensions/store-v2.test.ts `
  apps/desktop/electron/space-extensions/f157-lifecycle-rollback.test.ts `
  apps/desktop/electron/space-extensions/home-prefs.test.ts `
  apps/desktop/electron/space-extensions/application-menu.test.ts `
  apps/desktop/electron/ipc/space-extensions.test.ts

# 渲染层首页组合、多包整理、标题栏菜单、生命周期回退与无会话 Skill
node --test --test-timeout=60000 --import tsx `
  apps/desktop/renderer/src/features/extensions/extensionCommands.test.ts `
  apps/desktop/renderer/src/features/extensions/extensionHome.test.ts `
  apps/desktop/renderer/src/features/extensions/extensionHomePrefs.test.ts `
  apps/desktop/renderer/src/features/extensions/extensionHomeOrganize.test.ts `
  apps/desktop/renderer/src/features/extensions/extensionMenus.test.ts `
  apps/desktop/renderer/src/features/extensions/extensionNoSessionSkill.test.ts `
  apps/desktop/renderer/src/features/extensions/ExtensionHomeSections.test.ts `
  apps/desktop/renderer/src/features/extensions/ExtensionLifecycleRecovery.test.ts
```

### B. Electron 端到端验收（构建 + 静态三包 + 真实 Host Skill）

```powershell
# 1. 构建渲染层与主进程
npm run build:smoke

# 2. T10 三包静态交付验收（完全独立于 F156/Skill 运行时）
npm run e2e:run -- tests/e2e/f157-static-home-menus.spec.ts --workers=1 --retries=0 --global-timeout=300000 --reporter=list

# 3. T8–T9 真实共享 Host 精确 Skill（已有会话 + 无会话新建并核对）
npm run e2e:run -- tests/e2e/f157-home-menu-skill.spec.ts --workers=1 --retries=0 --global-timeout=300000 --reporter=list

# 4. 恢复 Node ABI 的 better-sqlite3（供后续 Node 单元测试使用）
node scripts/ensure-sqlite-native.mjs node
```

### C. Windows x64 打包版静态与 Skill 联验（T10 + T11）

在 `npm run build:smoke` 完成后生成未签名 Windows x64 解包目录（`out-f157-verify`），将 `SPACE_E2E_EXECUTABLE` 指向产物可执行文件串行运行 T10 与 T11，验收后清理临时打包目录并恢复 Node ABI：

```powershell
node scripts/ensure-sqlite-native.mjs electron
node scripts/prepare-feishu-cli.mjs win32-x64
$env:KODAX_BUILD_TARGET_PLATFORM = 'win32'
$env:npm_config_offline = 'true'
$env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'
node node_modules/electron-builder/cli.js --win --x64 --dir --publish never --config.npmRebuild=false --config.electronDist=node_modules/electron/dist --config.directories.output=out-f157-verify
$env:SPACE_E2E_EXECUTABLE = (Resolve-Path './out-f157-verify/win-unpacked/KodaX Space.exe').Path
npm run e2e:run -- tests/e2e/f157-static-home-menus.spec.ts tests/e2e/f157-home-menu-skill.spec.ts --workers=1 --retries=0 --global-timeout=420000 --reporter=list
Remove-Item -Recurse -Force out-f157-verify
node scripts/ensure-sqlite-native.mjs node
```

## 故事 1–24 验收矩阵

| 编号与故事 | 场景 | 自动化 / 人工入口 | 期望结果 |
| --- | --- | --- | --- |
| US1 | 零扩展 / 仅 v5 / 仅 v6 兼容 | `f157-static-home-menus.spec.ts`、`space-ui-extensions.spec.ts` | 未安装 v7 时 Coder/Partner 保持原首页无新占位；v5/v6 原有入口与行为不变 |
| US2 | 独立交付卡片、菜单或零命令品牌布局 | `build-declarative-extension.test.mjs`、`archive.test.ts` | 仅卡片、仅菜单、零命令布局包均可独立通过校验与打包 |
| US3 | 安装预检、来源/影响展示与篡改拒绝 | `archive.test.ts`、`brand-image.test.ts`、`store-v2.test.ts` | 未知字段、超限、缺失/伪造品牌图、确认期间归档变化均拒绝且不影响其他包 |
| US4 | 新会话输入框下方卡片起草 | `f157-static-home-menus.spec.ts`、`ExtensionHomeSections.test.ts` | Coder 与 Partner 点击模板卡片仅插入草稿，零会话创建、零模型请求 |
| US5 | 会话与新对话首页判定边界 | `extensionHome.test.ts`、`ExtensionHomeSections.test.ts` | 加载、恢复空会话、切换或清空会话不误入新对话首页 |
| US6 | 单命令多入口一致插入与选区/Slash 保护 | `f157-static-home-menus.spec.ts`、`extensionCommands.test.ts` | 卡片、应用菜单与既有入口插入相同模板；选中文本保留在原位；`/review ` 草稿不被覆盖 |
| US7 | 设置静态占位预览 | `f157-static-home-menus.spec.ts`、`ExtensionHomeSections.test.ts` | 仅用占位数据展示布局、品牌图与菜单位置，不读真实草稿、不切换当前首页、零网络请求 |
| US8 | 双工作面独立选用 `centered` / `compact` 并重启保留 | `f157-static-home-menus.spec.ts` | Partner 选 `office-centered`、Coder 选 `dev-compact` 互相独立，完整重启 Electron 后均保留 |
| US9 | 离线品牌图、标题与 Space 身份可辨 | `f157-static-home-menus.spec.ts`、`brand-image.test.ts` | 经宿主重编码 `data:image/png;base64,...` 离线渲染，零外网请求，标题栏 Space 身份不变 |
| US10 | 推荐组提升去重与第三方共享卡片共存 | `f157-static-home-menus.spec.ts`、`extensionHome.test.ts` | `featured` 仅展示一次并从 `sharedCards` 去重；`team-cards-sample` 在共享卡片区可见 |
| US11 | Partner 自定义首页保留内置专家与入口 | `f157-static-home-menus.spec.ts`、`ExtensionHomeLayout.tsx` | 声明 `builtIn` 直接显示内置推荐；未声明时页脚提供“查看内置首页内容”与“内置专家与工具” |
| US12 | 切换/失效保持单输入框与编辑态 | `f157-static-home-menus.spec.ts`、`ExtensionLifecycleRecovery.test.ts` | 同一 `BottomBar` DOM 实例不重建，IME 组合期推迟结构重排，草稿、选区、附件与待核实态保留 |
| US13 | 原生菜单 / 标题栏按来源分组与溢出 | `f157-static-home-menus.spec.ts`、`extensionMenus.test.ts`、`application-menu.test.ts` | Windows/Linux 标题栏“扩展”菜单按来源分组（顶层最多 8 来源其余入“更多扩展”）；macOS 原生菜单待实机补验 |
| US14 | 多窗口/失焦/模态框/旧回调零错投 | `application-menu.test.ts`、`extensionMenus.test.ts` | 窗口切换、焦点不合格、权限框打开、安装失效或旧 `dispatchId` 重放均零写入、零提交 |
| US15 | 重名来源区分、按位置独立隐藏与排序 | `f157-static-home-menus.spec.ts`、`extensionHomeOrganize.test.ts` | 两包同名“每日同步”以来源区分不合并；首页隐藏卡片不影响应用菜单中的同一命令；排序持久化 |
| US16 | 多窗口偏好修订号并发冲突保护 | `home-prefs.test.ts`、`ExtensionSettingsPanel.test.ts` | 过期 `expectedRevision` 写入返回冲突提示并重载最新偏好，不覆盖另一窗口新选择 |
| US17 | 恢复默认首页 vs 恢复极简与显示扩展入口 | `f157-static-home-menus.spec.ts`、`extensionHomePrefs.test.ts` | 恢复默认仅撤销布局；恢复极简隐藏入口但保留隐藏/排序偏好且不停用插件；显示扩展入口回到默认首页并恢复偏好 |
| US18 | 停用、损坏、替换、卸载重装安全回退 | `ExtensionLifecycleRecovery.test.ts`、`store-v2.test.ts` | 失效后立即回退内置首页且保留草稿与其他来源；替换/重装后旧选择与旧授权不自动复活 |
| US19 | 冻结 v5/v6 读者隔离 v7 与升级往返 | `f157-lifecycle-rollback.test.ts` | 冻结 v5/v6 读者将 v7（含零命令布局包）隔离为 `incompatible`，正常管理其他包后再升级无损恢复 |
| US20 | 窄窗、200% 缩放、键盘与无障碍语义 | `f157-static-home-menus.spec.ts`、`ExtensionHomeSections.test.ts` | 520px/380px 窄窗与 200% 缩放无横向溢出；Tab/Enter/Arrow/Escape 可达卡片、“查看全部”与菜单；具备 `aria-label`/`role`/`aria-expanded` 与装饰图 `alt="" aria-hidden="true"` |
| US21 | 已有会话从 v7 菜单/卡片核实并执行精确 Skill | `f157-home-menu-skill.spec.ts` | 核实当前会话目标、字面参数提交一次、内容修改或策略收紧即拒绝且同包模板可用 |
| US22 | 无会话“新建并核对”两步确认与竞态保护 | `f157-home-menu-skill.spec.ts`、`extensionNoSessionSkill.test.ts` | 预览/取消零创建；双击“新建并核对”至多建 1 个空会话并核实，二次确认才发送；切项目/改稿/不可用时绝不借用最近会话 |
| US23 | 运行时受限时说明原因并保留静态模板可用 | `f157-static-home-menus.spec.ts`、`f157-home-menu-skill.spec.ts` | 静态模板完全不依赖精确 Skill 运行时；绑定不可用时明确说明原因且不降级为普通发送 |
| US24 | 禁用/卸载 v7 包后跨完整重启仍可只查证恢复原收据 | `f157-home-menu-skill.spec.ts` | 禁用并卸载 v7 扩展后，原会话同进程与跨 Space + Host 完整重启均自动按原 `operationId` 发起单次 `input.get` 查回原 `runId`，零重复提交、全程 1 个 Run |

## T11 正式包 Skill 联验与 T10 打包版验收记录（2026-12-26）

- **配套版本与构建指纹**：
  - Space：`0.2.0-alpha.6`（`feature/f157-home-and-menus`），Windows 11 x64，Node.js 22.23.1，Electron 42.5.0。
  - 已锁定 npm Registry SDK：`@kodax-ai/kodax@0.8.0-alpha.6`（`kodax/2` revision 11），包内 `dist/host-protocol.contract.json` SHA-256：`445ce509b7157132aac38c542eb4d14245347e898164ff8a92f468720d06762f`。
  - Windows x64 未签名目录打包版（`--win --x64 --dir`，输出目录 `out-f157-verify`，验收后已删除）：`app.asar` SHA-256：`5f2085bca1c7542d0e63160511213d7f0d3fd243fb3d7e56022e8b166d84197e`。
- **静态检查与构建**：`npm run typecheck`、`npx eslint tests/e2e/f157-home-menu-skill.spec.ts --max-warnings 0` 与 `npm run build:smoke` 均一次通过。
- **未打包 Electron 真实 Host E2E（`tests/e2e/f157-home-menu-skill.spec.ts --workers=1 --retries=0 --global-timeout=300000`）**：**7/7 一次通过（1.3m）**。
- **Windows x64 打包版真实 Host E2E（`SPACE_E2E_EXECUTABLE=out-f157-verify/win-unpacked/KodaX Space.exe`，`f157-static-home-menus.spec.ts` + `f157-home-menu-skill.spec.ts --workers=1 --retries=0 --global-timeout=420000`）**：**9/9 一次通过（1.8m，零重试）**：
  - **T10 静态交付（2/2）**：三包组合、离线 `assets/brand.png` 预览、双工作面重启持久化、模板插入与选区/Slash 保护、重名来源区分与多包整理、恢复默认 vs 恢复极简、520px/380px 窄窗、200% 缩放、键盘与无障碍属性在打包版全部通过（零会话、零外网请求）。
  - **T11 精确 Skill 联验（7/7）**：
    - **打包身份与握手**：核实 `app.isPackaged === true`，独立探针校验真实 Host 握手 `protocol === 'kodax/2'`、`revision >= 11` 且公布 `skill.resolve`、`input.submit`、`input.get`。
    - **Coder / Partner 精确执行一次**：已有会话从 v7 `applicationMenus` 入口、无会话从 v7 首页卡片（Coder）与 v7 应用菜单（Partner）走“新建并核对”两步确认，均只执行一次指定目标（`FINANCE_EXACT[...]` 且不含 `PROJECT_SHADOW`，每会话 1 次模型请求、1 个 Run），取消/Escape 零创建。
    - **目标替换与策略拒绝**：准备后修改 `SKILL.md` 触发过期拒绝并保留草稿；重新核对后收紧会话策略（`policy: { skills: [] }`）触发拒绝并保留草稿，零 Run、零模型请求；关闭参数框后同包模板命令（`checklist`）仍正常插入草稿。
    - **禁用/卸载 v7 包后跨 Space + Host 完整重启只查证收据（US24）**：从 v7 首页卡片提交并拦截丢弃受理应答进入 `Acceptance unknown`，先禁用并卸载 `org.example.finance-v7`，再关闭 Space 与测试 daemon 执行完整重启；核实重启后 daemon `pid` 与 `runtimeId` 均变更、握手仍为 `kodax/2` rev 11，打开原会话后 Space 自动向新 Host 发起单次 `input.get`（`wire.reads === [operationId]`）查回原 `runId`，`wire.submits === 0`，`run.list` 仍仅含原始 1 个 Run，模型总请求数保持 1 次。
- **验收后清理与 Node ABI 复核**：已删除临时打包目录 `out-f157-verify`，执行 `node scripts/ensure-sqlite-native.mjs node` 恢复 Node ABI，并复跑 `apps/desktop/electron/space-extensions/f157-lifecycle-rollback.test.ts` **8/8 通过**。
- **标准发布门禁留待项**：macOS 原生菜单打包实机验收、Linux AppImage/deb 打包实机验收、真实屏幕阅读器人工签收，以及 KodaX `0.8.0` GA 正式发布时的例行 GA 发布门禁复验。

## T10 静态交付验收记录（2026-12-26，未打包基线）

- **执行环境**：Windows 11 x64，Node.js 22.23.1，Electron 42.5.0（`npm run build:smoke` 源码构建，隔离测试桌面）。
- **三包静态 Electron E2E（`tests/e2e/f157-static-home-menus.spec.ts --workers=1 --retries=0 --global-timeout=300000`）**：**2/2 一次通过（25.9s）**：
  1. `3-pack static composition, offline preview, per-surface restart persistence, template insertion, organize, reset vs minimal`（17.2s）：验证零扩展默认态、三包安装启用零自动切换、设置离线静态预览（`assets/brand.png` 加载成功、零外网请求、零会话）、Partner 居中 + Coder 紧凑独立应用并跨完整重启保持、单持久输入框模板插入 + 选区/Slash 保护、重名“每日同步”来源区分、首页隐藏不影响菜单、分组上移排序、恢复默认首页 vs 恢复极简与显示扩展入口偏好保留。
  2. `narrow window (520px/380px), 200% zoom, keyboard navigation, and accessible roles/labels`（7.8s）：验证区域/分组/展开无障碍属性与装饰图 `alt="" aria-hidden="true"`、键盘操作“查看全部”/任务卡片/标题栏扩展菜单（`Enter` / `ArrowDown` / `Escape` 焦点回收）、520px 与 380px 窄窗零横向溢出，以及 Electron 200% 缩放（`setZoomFactor(2)`）下输入框与卡片完整可用。
- **打包器与帮助单元测试（`build-declarative-extension.test.mjs` + `space-manual-topics.test.ts`）**：**28/28 通过**（含三套 v7 样板包打包与 `assets/brand.png` SHA-256/尺寸校验、以及 v7 应用内 `space_manual` 覆盖断言）。
- **双语 i18n 一致性审计**：`apps/desktop/renderer/src/i18n/messages.ts` 全部 236 条 `extensions.*` 键在 `en-US` 与 `zh-CN` 中完全对齐，插值变量 0 偏差，代码引用 0 缺失键。
- **平台未执行缺项**：macOS 原生菜单实机验证、Linux AppImage/deb 实机验证、真实读屏软件人工朗读签收，以及 T11 正式配套构建 Skill 联验均尚未在本机 Windows 环境执行，待对应平台 runner 与正式构建补齐。
