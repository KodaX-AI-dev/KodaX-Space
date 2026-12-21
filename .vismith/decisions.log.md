# Vismith Design Decisions Log

| 日期 | 决策 | 理由 / 依据 | 替代方案 |
| --- | --- | --- | --- |
| 2026-12-21 | 基于 F054 语义令牌转正 `.vismith/contract.json`（admin-console / clean-layered / 4px 基线 / 暖纸 `#FCFBF8` & 石墨 `#181817` + 琥珀金 `#E2B66D`） | 用户确认沿用现有 F054 设计体系并保持设置页骨架不变（INV-001~INV-004） | 全新 Redesign 独立区块 |
| 2026-12-21 | ProviderCard 档位行收口至元数据块底部，内联档位编辑器改用 `bg-surface` + `border-info/45` + `btn-accent` 主钮与「恢复默认」快捷操作 | `forms-ux` / `uu-forms-errors`；消除底部按钮行拥挤，修复 Round 1 截图检出的浅色模式「保存档位」V-01 对比度不足（3.37:1 -> 琥珀金高对比） | 在卡片底部操作栏新增第 5 个按钮并嵌套双层 `bg-info` |
| 2026-12-21 | CustomProviderForm 将 `models` 设为通栏（`lg:col-span-2`），将 `fastModel` / `deepModel` 收拢至「模型档位（可选）」分组块并接入 `<datalist>` 模型联想 | `forms-ux` / `uu-forms-efficiency`；消除半列空洞并减少手打错误 | 两个独立文本输入散落于双列网格 |
| 2026-12-21 | 授权重设计 `Settings -> 模型与服务商`（参考 KBot Visual Refresh v2 布局，沿用 Space F054 暖纸/石墨色板）：顶部单条沉降统计带 + 单列低噪手风琴服务商行（展开即一站编辑密钥/档位/测试/默认）+ 自定义服务商独立面包屑两栏子视图与折叠高级区（更新 `INV-004`） | 用户明确授权按 KBot 范式重构 Provider 界面，消除 box-in-box 巨型卡片与长表单瀑布 | 保留旧 2 列巨型卡片网格与行内插入表单 |
| 2026-12-21 | Redesign Round 1 -> Round 2 视觉精修：重排服务商行三列比例（`1.05fr / 0.6fr / 2.35fr / auto`）消除 `claude-sonnet-5-5` 截断；折叠行改平直 `border-b` 消除 `divide-y` + `rounded-xl` 顶线弯曲；`surface-2` 次级文本升级至 `text-fg-secondary`（5.48:1）并将输入框/选择框边框升级至 `border-border-strong` | `visual-check.md` Round 1 实机像素审校与 `capture.mjs` `V-01`/`V-07` 自动检测，Round 2 复检列表 Light/Dark 实现 0 error / 0px overflow / 0 hover shift | 保留旧比例与低对比边框 |
