# ADR-010: 共享 Coder 的聊天正文由 SDK 输出面统一负责

- **Status**: Accepted
- **Date**: 2026-10-14
- **Companion**: [迁移验收标准](../features/SDK_0.7.97_MIGRATION.md)、[输出面词汇](../../CONTEXT.md)

## Context

Session `20261014_140626_nub2876ee9a86e` 在落盘与 SDK view 中只有一份首个输入和回答。Space 同时重建实时 delta 与 canonical history，输入缺 turnId、附件补充文本不同，使整轮显示重复；刷新只读历史后正常。统一输入契约并没有自动迁移显示权威。

## Decision

共享 Coder 的普通聊天只显示 SDK `sessions.observeView` 的有序 items，整份替换；历史浏览与搜索使用 `readHistory/readHistoryEntry/searchHistory`。Renderer 保留 item ID 与 SDK 顺序，只负责布局、折叠和安全图片预览。长正文补读按 SDK 项身份、版本和偏移校验；历史 opaque 引用不与 view ID 混用。

当前窗口与较早历史窗口分开选择显示，不能拼成第二份会话。inputId 仅用来确认发送占位；inputId/outputId 可连接 SDK 提供的 action boundary 元数据，不能合并正文或折叠同一 outputId 下的多个块。历史变更仍由 Host 校验 entryId/sourceRevision。

可信 Main Runtime 连接继续承接授权、凭据、工具和非正文诊断；Space 自己的命令/工作流通知可以显示。Mock、Partner 和临时 Quick Ask 保留独立执行范围。这一决策替代 ADR-009 在共享 Coder 正文上的客户端结算认证，ADR-009 的其他既有路径继续适用。

快照读取和 observer 帧的替换共用同一写入队列，终态采用同一入口，避免旧快照以更高 Space revision 覆盖新帧。失败诊断优先附着 SDK error item；SDK 只提供 failed Run 事实而没有 error item 时，显示单独的诊断通知，不生成第二份 assistant 正文。

## 被否决方案

- 给缺失输入补 turnId，再按正文或时间拼接：只能修一个数据形状，仍让 Space 承担 SDK 已负责的身份与收敛。
- 同时显示 live 与 history 后按 outputId 去重：同一 outputId 可以含独立思考、正文、工具块，且 history/view item ID 属于不同引用范围。
- 在 Renderer 恢复 SDK 私有日志：重连和历史失效语义应由 SDK 公共输出面负责。

## 后果与重审条件

当前 view 是 SDK 有界窗口；较早内容通过历史页浏览、全历史通过 SDK 搜索访问。冻结历史页期间当前 view 可以推进，但不覆盖用户正在读的窗口。变更后需要通过真实发布 SDK 的流式、刷新、队列、长正文、Artifact 和历史边界回归。

若 SDK 不再提供上述公开替换语义或安全分页引用，先以公开契约反例推动 SDK 修复，再重审此决策，不恢复客户端正文拼接。

## 2026-11-09 补充：连续保存页

沿用 Registry beta.4 的公开阅读契约。同一 revision/sourceRevision 内，较早页前插、较新页后接；重叠项只按 SDK opaque item ID 保留一份，已经补齐的正文仍可读。两端仅保存尚未读取的 nextCursor/newerCursor。普通向下滚动经过已读内容，不重新取页，也不自动切到推进中的 view。

这调整了保存历史内部的窗口策略，没有改变 view 与保存来源的分离。跨来源接缝仍只接受唯一的 SDK entryId/sourceRevision 与显示类型，无法证明时显式打开保存页；点击已有底部按钮才选择实时来源。搜索 around 打开独立定位窗口，返回恢复原集合、游标与阅读位置。读取失败保留集合；修订变化保留已读内容并要求重新定位，不混入新修订。

取舍是连续阅读需要保留更多 DOM 与正文缓存。首屏仍按页读取；F144 虚拟化 2026-11-09 起排入 v0.1.47 两段推进，以万行样本的挂载数量、布局耗时和锚点漂移单独决定实现，不恢复旧分页代码的身份推测。

## 2026-11-30 补充：同一 epoch 内的连续 transcript（SDK v2 Host）

Space 改用 v2 Host 的 `observeSession` 和 `history.read` 后，一个 item ID 在 view、保存历史和压缩后都指同一项（KodaX FEATURE_312），view 也带 `epoch`。因此放宽上文“当前窗口与较早历史窗口分开选择显示”：同一 `epoch` 内，实时 view 与保存历史页按 SDK 稳定 item ID 合并为每个 Session 一份 transcript。仍然禁止按正文、时间或 outputId 推测拼接。

- **合并**：view 中的项以最新帧为准，是最后一段的尾部；同一 `epoch` 内从 view 顶部滑出的 settled 项保留。从 view 第一项起只显示 view 中的项：已加载但 view 不含的项是被撤回的，或是 SDK 按保存修订号命名的同一条消息（没有 inputId/outputId 的项，例如子 Agent 报告），因此不会重复显示。历史页与已有段有 ID 重叠就连成一段，没有重叠就作为新段插入，段间记一个空洞。
- **空洞**：空洞在原位显示为加载行，读者接近时按位置补齐：从上方到达时用上一段末项向下读，从下方到达时用下一段首项向上读，直到 ID 重叠。两侧都声明已到边界却仍接不上时，显示说明，不再自动读取。“浏览历史消息”切换和冻结的历史窗口删除。
- **搜索定位**：`around` 读回的页并入同一份 transcript 并跳到 `locatedItemId`，不再打开独立定位窗口。定位页与已加载内容不重叠时替换已保存的段；底部按钮在 transcript 以空洞结尾时先读最新页再到底。
- **失效**：`epoch` 变化时丢弃整份 transcript 并重读最新页；游标过期（`data_changed`）时按边缘项 ID 重读，保留已读内容。
- **计数**：一轮的起点尚未加载时，工具组显示“至少 N 个”，补齐后显示准确数字。

F144 的渲染窗口随之覆盖整份 transcript，包括实时尾段。数据层上限尚未设定：万行样本（10 034 行含 20 行实时尾段）在 Chromium 中约 54 MB JS 堆，挂载行数始终 ≤500。是否卸载远端段改回空洞，等真实长会话数据再定。设计见 [连续 transcript 设计](../design/session-continuous-transcript-sdk-v2.md)。
