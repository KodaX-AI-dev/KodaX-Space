---
target: apps/desktop/renderer/src/
target_hash: 39c3e94a
mode: isolated
contract: .vismith/contract.json
date: 2026-12-23
status: closed
open_p0_p1: []
resolved_p0_p1:
  - P0-01 ProviderCard partial-row click trap (col 2 & 3 dead despite full-row hover)
  - P0-02 Six click-opened shell popovers dismiss on onMouseLeave without click-outside
  - P0-03 Seven Enter handlers missing IME isComposing guard
  - P0-04 NetworkTriggerFields onChange clamp/trim fights user keystrokes
  - P0-05 QuickAskPopover click-outside/Escape unconditionally cancels streaming and deletes session
  - P0-06 PartnerConnectorChips partial-row hover trap
  - P0-07 Unsaved form edits discarded silently (AutomationsWorkspace, ExternalAgentEditor Escape, CustomProviderForm Escape outside form, PartnerConnectorDialog outside click)
  - P0-08 ProviderCard destructive removeKey missing requestConfirm
  - P1-01 Five hand-rolled aria-modal dialogs missing Tab focus trap / focus return (WikiIngestModal also missing Escape)
  - P1-02 AutomationForm & AutomationsWorkspace inputs use focus:outline-none with no visible focus indicator
  - P1-03 Silently disabled buttons with no explanation / unreachable hints (5 sites)
  - P1-04 WikiLintView inconsistent row selection & invalid button-inside-label nesting
  - P1-05 SaveToWikiButton & ExtensionQuickActionsBar role=menu missing Escape/arrow/focus return
  - P1-06 ProviderCard Escape collapse drops focus to document.body
  - P1-07 Vismith floor error CHK-06 img-alt in MediaArtifact.tsx (2 sites)
---

# Vismith Review — KodaX-Space Full UI Interaction Audit (2026-12-23)

> 严格执行去锚定顺序：Assessment A（语义与交互走查，未看脚本输出）独立完成后，再合入 Assessment B（`checks.mjs` 静态检查）。

## 1. 语义与交互层发现（Assessment A）

### P0（高摩擦交互陷阱 / 违背直觉）

| ID | 发现 | 证据（文件:行） | 置信度 | 建议 |
| --- | --- | --- | --- | --- |
| P0-01 | 服务商列表整行 `hover:bg-surface-2/60`，但中间两列（连接状态 + 默认模型/档位芯片，约占 65–70% 宽度）不可点击，仅最左列与最右箭头触发 `toggleExpanded` | `apps/desktop/renderer/src/features/provider/ProviderCard.tsx:363-453` | 高 | 整行头部改为单个语义触发区或行级点击代理（保留右侧独立动作按钮 `stopPropagation`）并统一 `cursor-pointer` |
| P0-02 | 6 处点击打开的弹出菜单/浮层依赖 `onMouseLeave` 自动关闭且无 click-outside 监听，鼠标略微划出边界或穿过间隙即瞬间消失，键盘打开后点空白反而关不掉 | `shell/ModelEffortSelector.tsx:388`, `shell/ModeSelector.tsx:307`, `shell/AttachMenu.tsx:222`, `shell/PartnerAttachMenu.tsx:84`, `shell/SessionMenu.tsx:167`, `shell/ContextWindowIndicator.tsx:437,601` | 高 | 全部移除 `onMouseLeave` 自动关闭，统一改为标准 click-outside（`pointerdown`）+ `Escape` 关闭并归还焦点 |
| P0-03 | 7 处输入框 `Enter` 快捷键未守卫 `e.nativeEvent.isComposing` / `keyCode === 229`，中文/日文 IME 回车选词直接误提交或跳转 | `features/quick-ask/QuickAskPopover.tsx:315-320`, `shell/CommandPalette.tsx:245`, `shell/ProjectSessionPicker.tsx:183`, `shell/ConversationStreamV2.tsx:2698,2706`, `shell/SessionMenu.tsx:131`, `features/session/SessionList.tsx:361`, `shell/RightSidebar.tsx:1213` | 高 | 统一抽取/应用 `isImeComposing(event)` 守卫（对齐 `LeftSidebar.tsx:1461` 与 `AskUserInline.tsx:266`） |
| P0-04 | 自动化网络触发器在 `onChange` 中直接 `clampBoundedInt` 与 `.trim()`，输入数字时首键即跳回下限 `60`、输入多词期望文本时尾随空格被吞 | `features/automations/NetworkTriggerFields.tsx:235-256,441-447,520-531` | 高 | 改为允许原始字符串草稿输入，仅在 `onBlur` / 提交时规范化并展示内联校验提示 |
| P0-05 | Quick Ask 点外部或按 Esc 立即无确认 `session.cancel` + `session.delete`，误触边缘直接销毁流式回答或已生成结果 | `features/quick-ask/QuickAskPopover.tsx:82-108,121-140` | 高 | 生成中或有未晋升回答时，点外部不直接销毁（保留或提示确认）；至少需二次确认或显式关闭按钮才取消/清理 |
| P0-06 | Partner Connector 菜单行整行 `hover:bg-hover-bg`，但点击图标/名称无反应，仅最右小开关或按钮可点（同组 `PartnerExpertMenuContent.tsx:107` 整行可点） | `features/extensions/PartnerConnectorChips.tsx:180-226` | 高 | 让行主体触发切换/连接动作，与 `PartnerExpertMenuContent` 一致 |
| P0-07 | 表单未保存草稿静默丢失：`AutomationsWorkspace` 切左侧卡片、`ExternalAgentEditor` 按 Esc 直接关整个 `SettingsModal`（违背 INV-002）、`CustomProviderForm` 焦点在 `<form>` 外按 Esc 关整个设置、`PartnerConnectorDialog` 误点遮罩取消认证 | `features/automations/AutomationsWorkspace.tsx:441`, `features/settings/SettingsModal.tsx:292-304,2245`, `features/provider/CustomProviderForm.tsx:539-544`, `features/extensions/PartnerConnectorDialog.tsx:24-28,253-270` | 高 | `ExternalAgentEditor` 与 `CustomProviderForm` 在组件级/窗口级捕获 Esc 遵守 INV-002；有脏数据时通过 `requestConfirm` 防误丢；认证进行中的 `PartnerConnectorDialog` 改为 `dismiss: 'explicit'` |
| P0-08 | `ProviderCard` 的「移除 API Key」直接执行无二次确认，违背契约“危险操作需应用内二次确认”及同组件 `handleRemoveCustom` | `features/provider/ProviderCard.tsx:182-199,829-836` | 高 | 接入 `requestConfirm({ danger: true })` |

### P1（弹层焦点三件套 / 键盘可见性 / 一致性缺陷）

| ID | 发现 | 证据（文件:行） | 置信度 | 建议 |
| --- | --- | --- | --- | --- |
| P1-01 | 5 处手写 `role="dialog" aria-modal="true"` 缺弹层焦点三件套（Tab 圈定、初始焦点、关闭归还焦点）；`WikiIngestModal` 连 Esc 也缺失 | `features/wiki/WikiIngestModal.tsx:64-95`, `features/extensions/SpaceExtensionProposalDialog.tsx:53-57,399-424`, `features/automations/AutomationProposalCard.tsx:76-80,321-346`, `features/quick-ask/QuickAskPopover.tsx:331-334`, `shell/ProjectSessionPicker.tsx:214` | 高 | 统一抽取 `useModalFocusTrap` 或接入 `FloatingSurfaceHost` 补齐三件套 |
| P1-02 | `AutomationForm` 与 `AutomationsWorkspace` 的 16 处表单控件使用 `focus:outline-none` 且无替代焦点描边，键盘焦点不可见 | `features/automations/AutomationForm.tsx:242-442`, `features/automations/AutomationsWorkspace.tsx:389,403` | 高 | 替换为 `focus-visible:outline-none focus-visible:border-info focus-visible:ring-2 focus-visible:ring-info/30` |
| P1-03 | 5 处按钮静默禁用且无原因提示，导致已有错误提示文案成为死代码 | `features/provider/CustomProviderForm.tsx:605-614,1484`, `features/settings/SettingsModal.tsx:1425-1431,1665-1690,2306-2310,2514-2517`, `features/wiki/WikiPanel.tsx:1245`, `features/automations/AutomationsWorkspace.tsx:565` | 高 | 补充内联校验原因或 `title` / 邻接 `aria-describedby` 说明禁用原因 |
| P1-04 | `WikiLintView` 语义问题卡片把 `<button>` 嵌套在 `<label>` 内（非法嵌套），而上方确定性问题卡片无 `<label>` 且 checkbox 无 `aria-label` | `features/wiki/WikiLintView.tsx:527-568,654-687` | 高 | 统一改为独立勾选区 + 标题关联 `htmlFor`，芯片按钮移出 `<label>` |
| P1-05 | `role="menu"` 弹出菜单缺 Esc / 方向键 / 焦点归还 | `features/wiki/SaveToWikiButton.tsx:48-57,138-160`, `features/extensions/ExtensionQuickActionsBar.tsx:197-244,283-301` | 高 | 补齐 Esc、方向键与焦点归还触发按钮 |
| P1-06 | `ProviderCard` 展开抽屉内按 Esc 收起时直接卸载输入框，焦点跌落到 `document.body` | `features/provider/ProviderCard.tsx:348-356` | 高 | 收起后调用触发按钮 `ref.current?.focus()` |

### P2（细节打磨与触控/提示）

- `PartnerExpertChip.tsx:38`、`WikiReaderView.tsx:691`、`WikiPanel.tsx:1034`、`AutomationTriggersEditor.tsx:218-226` 删除/关闭图标按钮 `< 24px`；建议补足至 `>= 24px` 或加宽热区。
- `SpaceExtensionProposalDialog.tsx:229-235`、`AutomationProposalCard.tsx:186-191` 的 `<details>` 缺 `group` / `list-none` / `group-open:rotate-90`，出现双箭头且自定义图标不旋转。
- `PermissionModal.tsx:343-355` 危险确认 `<label>` 未关联 `htmlFor`；L506 批量行整行 `hover:bg-hover-bg` 误导不可点击。
- `ProjectPicker.tsx:101`、`SessionList.tsx:385`、`RightSidebar.tsx:2047,2195` 使用 `opacity-0 group-hover:opacity-100` 且缺少 `focus-within:opacity-100`。
- `AutomationTriggersEditor.tsx:108-120` 与 `WikiPanel.tsx:1203-1255` 切换按钮组缺 `aria-pressed`；`WikiPanel.tsx:831` `key={createTemplate}` 切换模板会清空已输入表单草稿。

### 方向特异性声明
- 保持 F054 暖纸/石墨技术克制体系（`INV-003`、`INV-004`），无 AI 霓虹/渐变陈词滥调命中。

## 2. 静态检查摘要（Assessment B：`checks.mjs`）

命令：`node checks.mjs apps/desktop/renderer/src/ --contract .vismith/contract.json --json`
结果：**2 error (floor, certain)** · **43 warning** · **1 info**

- **Floor errors（必须修，不可豁免）**：
  - `CHK-06 img-alt`: `apps/desktop/renderer/src/features/artifact/renderers/MediaArtifact.tsx:3`、`MediaArtifact.tsx:6`（2 处 `<img>` 缺少 `alt`）
- **Reflex warnings 重点**：
  - `CHK-09 heading-order`: `apps/desktop/renderer/src/features/settings/SettingsModal.tsx:3504`（`h1 → h3` 层级跳跃）
  - `CHK-02 hardcoded-color` (13 文件)：主要集中在 Monaco/Terminal/Chart 主题配置与 `styles.css` 令牌定义（如需清理或豁免需逐文件核实，不随本次交互修复盲动）

## 3. 未验证项声明
- 本轮为代码静态 + 源码交互审计，**尚未执行 `capture.mjs` 渲染像素巡检与真机暗/亮色截图复核**；进入实际代码修改后，将针对受影响界面跑 `checks.mjs`、`typecheck`、单元测试及视觉验证（若无独立 HTML 入口则在 Electron / Playwright E2E 中截屏巡检）。
