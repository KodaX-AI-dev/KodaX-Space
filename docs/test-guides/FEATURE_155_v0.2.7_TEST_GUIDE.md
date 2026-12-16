# F155 — Space 声明式 UI 快捷操作扩展测试指南

设计：[F155](../features/v0.2.7.md#feature_155-space-declarative-quick-action-extensions) | 总体架构：[space-ui-extensions.md](../design/space-ui-extensions.md) | 架构决策：[ADR-013](../ADR/ADR-013-space-ui-extensions.md)

## 2026-12-16 定向回归

F155 在 `3f65aba4` 合入当前分支，计划随 [Space `v0.2.0`](../features/v0.2.0.md) 发布。指南文件名保留原规划版本。

在 `60b7b21b` 工作区复跑 [Electron 用例](../../tests/e2e/space-ui-extensions.spec.ts#L998)，2/2 首次通过。覆盖双样板包动态加载与恢复默认界面，以及 520、380、260 px 三档长标题布局。此次未重跑全仓测试或正式安装包验收。

```powershell
node node_modules/@playwright/test/cli.js test tests/e2e/space-ui-extensions.spec.ts --grep "F155:" --workers=1 --retries=0 --reporter=list
```

## 前置条件

- 使用隔离测试数据根（设置 → 常规 → 数据位置，或启动环境变量 `KODAX_HOME=<临时目录>`），避免影响日常真实配置与已安装扩展。
- 准备两份官方声明式示例安装包（若未生成，可先执行打包命令）：
  - `node scripts/build-declarative-extension.mjs extensions/office-essentials` → `out/extensions/kodax.office-essentials-0.1.0.space-extension`
  - `node scripts/build-declarative-extension.mjs extensions/developer-essentials` → `out/extensions/kodax.developer-essentials-0.1.0.space-extension`
- 无需修改或重启外部 SDK 进程；F155 不依赖模型在线响应即可验证全部界面、插入与生命周期行为。

## 自动化覆盖

| 范围 | 命令 |
| --- | --- |
| 构建与烟雾检查 | `npm run build:smoke` |
| 全仓 TypeScript 类型检查 | `npm run typecheck` |
| ESLint（0 warning） | `npm run lint` |
| IPC Schema 契约与纯协议序列化 | `npm test -w @kodax-space/space-ipc-schema` |
| 归档校验、双轨注册表、冻结 `v0.1.47` 回退兼容、并发替换确认、写盘失败恢复、IPC 解耦与连接器并发隔离 | `node --test --test-timeout=60000 --import tsx apps/desktop/electron/space-extensions/archive.test.ts apps/desktop/electron/space-extensions/store.test.ts apps/desktop/electron/space-extensions/store-v2.test.ts apps/desktop/electron/space-extensions/experts.test.ts apps/desktop/electron/ipc/space-extensions.test.ts apps/desktop/electron/partner-connectors/service.test.ts` |
| 渲染层目录状态、草稿插入、选区与 Slash 保护、窄容器折叠、设置面板与视图策略 | `node --test --test-timeout=60000 --import tsx apps/desktop/renderer/src/features/extensions/extensionCatalog.test.ts apps/desktop/renderer/src/features/extensions/extensionQuickActions.test.ts apps/desktop/renderer/src/features/extensions/ExtensionSettingsPanel.test.ts apps/desktop/renderer/src/features/extensions/extensionViewPolicy.test.ts` |
| 声明式扩展打包工具校验 | `node --test --test-timeout=60000 --import tsx scripts/test/build-declarative-extension.test.mjs` |
| Playwright Electron 全链路 E2E（默认极简、Office/Developer 切换、双装与溢出菜单、命令面板、选区与 Slash 保护、窄窗折叠、禁用/卸载即时清理） | `npx playwright test tests/e2e/space-ui-extensions.spec.ts --reporter=list` |

## 人工验收场景

### A. 默认极简体验（未安装任何 v5 扩展）

1. 在全新隔离数据目录中启动 Space，分别检查 **Coder** 与 **Partner** 界面。
2. 确认输入框上方**不出现**空的快捷操作栏或“更多 ▾”按钮，保持默认极简体验。
3. 打开 **设置 → 能力 → 扩展与连接组件**，确认预置的 `kodax.partner-library`（若存在）状态正常。

### B. 单装办公效率包（Office Essentials）

1. 打开 **设置 → 能力 → 扩展与连接组件**，点击“安装扩展包”，选择 `kodax.office-essentials-0.1.0.space-extension`。
2. 返回 **Coder** 主界面，确认输入框上方立即出现 4 个平铺快捷按钮（如“写文档”“做 PPT”“数据分析”“翻译”）与 **更多 ▾** 按钮（其余 3 个操作收纳在“办公助手”分组内）。
3. 点击“写文档”：
   - 确认输入框中插入对应的可编辑中文提示词草稿，且**不会自动发送**。
   - 用户可以继续自由编辑草稿内容。
4. 按 `Ctrl/Cmd+Shift+P` 打开命令面板，输入“周报”或“润色”：
   - 确认可检索到办公包贡献的命令并带有“扩展”标识；
   - 回车选中后，命令面板关闭并将对应模板插入当前输入框。
5. 切换到 **Partner** 模式：
   - 确认同一套快捷操作栏在 Partner 输入框上方同样可用；
   - 点击 Partner 顶部/左侧的 **Plugins（插件库）**，确认**不会**把纯声明式的 `kodax.office-essentials` 列为可打开的 Partner HTML 视图插件。

### C. 双装体验（Office + Developer）与表面隔离

1. 保持 `kodax.office-essentials` 启用，在设置中继续安装 `kodax.developer-essentials-0.1.0.space-extension`。
2. 返回 **Coder** 主界面：
   - 确认平铺快捷按钮总数仍不超过 **4 个**；
   - 点击 **更多 ▾**，确认菜单中按扩展分组清晰展示“办公助手”与“研发助手”的其余命令。
3. 切换到 **Partner** 模式：
   - 确认仅支持 `surfaces: ['code']` 的研发包命令**不会**出现在 Partner 的快捷操作栏或命令面板中；
   - 若同时已启用带能力的 Partner 专家，确认 `PartnerCapabilityBar` 自动切换为紧凑样式，不与快捷操作栏重叠遮挡。

### D. 草稿选区保护、Slash 保护与窄容器动态折叠

1. **选区末尾插入保护**：
   - 在输入框输入 `AA BB CC`，鼠标选中中间的 `BB`；
   - 点击任意快捷操作按钮（如“翻译”）；
   - 确认原有文字 `AA BB CC` 完整保留，模板插入在 `BB` 之后（选区末尾），未覆盖或删除已选文字。
2. **活跃 Slash 命令草稿保护**：
   - 清空输入框并输入 `/review `（按 `Esc` 收起补全弹窗）；
   - 点击任意快捷操作按钮；
   - 确认界面弹出明确提示且输入框中的 `/review ` 草稿保持原样，未被拼接普通提示词模板。
3. **窄窗口自适应折叠**：
   - 逐步缩窄应用窗口宽度（或同时展开左右侧栏压缩主对话区宽度）；
   - 确认平铺快捷按钮数量自动由 4 个缩减为 3 / 2 / 1 个，被折叠的按钮自动进入 **更多 ▾** 菜单，按钮栏无横向滚动条溢出或裁切。

### E. 同 ID 替换确认、动态启停与卸载清理

1. **同 ID 替换确认**：
   - 在设置中再次选择 `kodax.office-essentials-0.1.0.space-extension` 执行安装；
   - 确认弹出替换确认对话框，明确展示当前已安装版本、待安装版本以及同 ID 覆盖提醒；
   - 点击“取消”：确认原扩展未改动；再次选择并点击“确认替换”：确认安装成功。
2. **即时禁用与命令面板同步**：
   - 保持输入框内保留已插入的一段草稿；
   - 禁用 `kodax.office-essentials`：确认快捷操作栏与 `Ctrl/Cmd+Shift+P` 命令面板中办公命令**立即消失**，输入框内已有草稿与历史消息完整保留。
3. **卸载清理**：
   - 卸载 `kodax.developer-essentials` 与 `kodax.office-essentials`；
   - 确认输入框上方完全恢复默认极简态（无残留空栏），重启 Space 后也不会重新出现。

### F. 隔离与旧版兼容检查（双轨注册表与连接器无副作用）

1. 检查数据目录 `<KODAX_HOME>/space/extensions/`：
   - 确认 `registry.json` 仅包含 v1–v4 扩展记录（如 `kodax.partner-library`），且不含 `commands` / `contributes` 字段；
   - 确认 `registry-v2.json` 仅包含 v5 扩展记录，且不含 `ui` / `experts` / `connectors` 字段。
2. 若在 Partner 中存在正在进行或已配置的连接器账号，安装、禁用或卸载纯声明式快捷操作包时，确认不中断或注销任何 Partner 连接器任务。

## 失败排查

- **示例包未找到**：确认已执行 `node scripts/build-declarative-extension.mjs extensions/office-essentials` 与 `extensions/developer-essentials`，产物位于 `out/extensions/`。
- **安装报协议校验错误**：确认 v5 `manifest.json` 未声明 `ui`、`experts` 或 `connectors`，命令模板不以 `/` 或 `!` 开头，且单个 manifest 不超过 `128 KiB`。
- **同 ID 跨版本冲突告警**：若旧版客户端与新版客户端曾分别安装同 ID 的 v4/v5 包，Space 启动时会将冲突记录隔离为 `invalid`（`duplicate-id`）；在设置 → 扩展列表中直接卸载多余的一条记录即可恢复。
- **Playwright E2E 失败**：先确认已执行 `npm run build:smoke` 更新主进程与渲染层构建产物，且没有残留旧版 Electron / Host 进程占用测试目录。
