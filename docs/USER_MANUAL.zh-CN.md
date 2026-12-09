# KodaX Space 用户使用手册

<p align="center">
  <img src="../resources/icon.png" alt="KodaX Space 应用图标" width="96">
</p>

> 本文描述当前工作树（`0.1.47-rc.11` 候选）的 Registry SDK `0.7.97-rc.11` 适配，见 [beta.9 接入记录](releases/kodax-beta9-space-adaptation.md)、[beta.8 接入记录](releases/kodax-beta8-space-adaptation.md)、[beta.7 接入记录](releases/kodax-beta7-space-adaptation.md)、[beta.4 接入记录](releases/kodax-beta4-space-adaptation.md) 与 [beta.3 验收](releases/kodax-beta3-space-adaptation.md)。SDK rc.11：Windows 上启动本地 Coder 服务时直接运行安装目录里的 `kodax-windows-sandbox.exe`，不再向 `%LOCALAPPDATA%` 复制宿主副本，只有开启命令沙箱才准备受保护副本；原生安全组件或缓存失败不会自动重试，启动横幅按具体原因（安装目录缺少文件、写入缓存被拒、缓存路径不支持、文件写完后消失）给出恢复步骤，命令沙箱 setup 的卡片用同样口径说明原因；经 junction 迁移到其他磁盘的配置目录可以正常启动；Windows 更新前需先退出所有运行中的 KodaX。慢机器上首次启动不再把全新配置误判为旧版本升级。SDK rc.10：完全访问只在删除重要文件夹前询问，并直接写入 `extensions/`、`integrations/`；MiniMax Coding 新增 MiniMax-M4，目录不再列出 MiniMax-M3 / M2.7；`config.json` 中设置的 Auto 审查模型生效；很短的 API Key 不再把一条流式回复拆成逐 token 的多条消息。rc.9：设置 → 技能在用户目录和项目目录下各有“打开文件夹”“从文件夹安装…”“从 ZIP 安装…”，“打开文件夹”在目录不存在时先创建再打开，安装选择框从“下载”目录开始；轮换后的生产签发 key 签发的企业 license 可以导入，已有 license 继续有效。rc.8：当前所选模型不支持图片输入时，附加上图片后输入框会立即提示（不禁用发送）；向纯文本模型发送图片会被干净拒绝，草稿与图片恢复到输入框且不留下未发送气泡；未送达的中断消息和已撤回的带图排队消息按发送时间留在原位，本地命令提示（如 `/status`）留在之后排队消息的上方。rc.7：完全访问在无法撤销的命令前先询问，写入 KodaX 自身状态需逐次确认；A2A 服务无法启动时不再卡住助手启动；按用户安装的 Windows 沙箱不再在 setup 完成后仍显示“需要设置”；在文件管理器里复制文件后可以粘贴到 composer 作为文件引用；安装包文件名写明系统与 CPU；Linux AppImage 启动慢时不再停在“需要处理”的启动画面。rc.6：已归档的项目和任务集中到设置的“已归档”页，侧栏底部常驻“已归档”入口；运行中的 Run 标记放在左侧时间线的末端。rc.5 / rc.6：同一会话连续两次被同一 Provider 和模型以相同的内容错误拒绝时，错误条说明原因很可能在会话历史里并提供“在新会话中继续”；边长超过 8000 像素的图片在请求中自动缩放；AMA 工作预算按模型轮次计（默认 500 轮，450 轮时询问，每次批准再加 500 轮），不再在第 50 轮附近询问；长 Run 结束后不再在每个会话反复闪“正在准备会话”。随发：“成果”视图列出本会话运行期间变化的文件，对话左侧时间线用每行自己的图标代替彩色圆点，自定义 Provider 可选填“图片像素上限”，文件查看器工具栏对项目文件提供“用系统默认应用打开”和“在文件管理器中显示”，Linux 新增 arm64 的 AppImage 与 deb。rc.3 / rc.4 让 server 声明为只读的 MCP 工具在 Plan 和“接受编辑”下直接执行，MCP 调用可以取消；Windows 沙箱 setup 在独立进程中运行、整个过程只弹一次 UAC，启动后的卡片显示进度和失败原因；Windows 沙箱辅助程序不再经 PowerShell 写入，被安全软件拦截时启动横幅会给出提示；安装 ffmpeg 后 Artifact 工具可以审阅视频。文件查看器对无法显示的文件提供“用系统默认应用打开”，Linux 包可在 glibc 2.28 系统上运行。rc.2 默认只启用基于 git 的仓库智能工具，语义索引需显式开启（许可证有效时 composer 上方的芯片显示 “Git”）；切换模型后不再把上一个模型的思考写进回复；对话中的压缩与模型切换显示为时间线标记。rc.1 在 beta.13 之上收敛工具卡显示：扩展内部嵌套工具调用不再单独生成工具卡，任务结束不再残留“正在运行”的卡片，重开旧会话移除残留；模型目录刷新（Claude Fable 5.2、GPT-6.x、Qwen3.8、GLM-5.3-highspeed、MiMo v2.6），灾备默认模型随之对齐。beta.13 把每次 Stop 一致收敛到最终结果：结算未持久化的 Run 以 `actor_settlement_not_persisted` 结束并在失败详情里显示 Provider 原文，Session 在后台自愈期间拒发新消息（composer 提示“会话恢复中”）；集成健康每 2 秒走 Host 轻量查询；新会话 ID 改用 UUIDv7，未命名会话以末 8 位标注。已发布 Space `v0.1.47-rc.9` 使用 SDK rc.7 构建。旧截图用于定位，以实际界面为准。

> Coder 默认 Coding，可独立选择 Agent / 实验性 Script；Partner 使用共享 Host 的 Agent 模式并保留正常 shell/write/子 Agent 能力。Provider/稳定客户端凭据默认使用权限受限的 auth.json，不依赖 Keychain。

共享 Coder 当前聊天与历史浏览分开；新建但未发送的会话不会留下新空记录；侧栏按真实消息时间排序。当前版本恢复 SDK 提供的用户图片、长正文、工具与 Artifact 记录，结果检查使用工具证据和 visual-review，旧的 /verifier-log 已移除。Windows 首次迁移如需 Sandbox Setup，应在 Settings → Runtime 显式执行；普通启动和工具调用不会隐式提权。旧会话文件与凭据不会因本轮文档或版本同步被删除。

## 1. 先用一句话理解 KodaX Space

KodaX Space 是运行在你电脑上的 KodaX 桌面工作台：你选择一个本地项目或工作目录，告诉 AI 想完成什么，然后在同一个界面里观察计划、工具调用、文件变化、Workflow、产物和需要你确认的风险操作。

```mermaid
flowchart LR
    A["选择本地项目"] --> B["创建 Coder 或 Partner 会话"]
    B --> C["描述目标并发送"]
    C --> D["KodaX Runtime 执行任务"]
    D --> E{"需要你的决定?"}
    E -->|权限或问题| F["确认、拒绝或补充信息"]
    F --> D
    E -->|不需要| G["查看回复、Diff、Workflow 与产物"]
    G --> H["继续、回退、Fork 或导出"]
```

它不是另一个完整 IDE，也不是云端沙箱。代码编辑仍可回到 VS Code、JetBrains 等 IDE；Space 的价值是让本机 Agent 的执行过程、证据和决定更容易看懂和控制。

## 2. 该选 Coder、Partner 还是 Quick Ask

```mermaid
flowchart TD
    Q["你现在想做什么?"] --> C{"需要修改或理解代码?"}
    C -->|是| Coder["Coder"]
    C -->|否| P{"需要来源、知识库、报告或 Office 产物?"}
    P -->|是| Partner["Partner"]
    P -->|否| T{"只是临时问一句?"}
    T -->|是| Quick["Quick Ask"]
    T -->|否| Coder
```

| 入口          | 适合任务                                                       | 当前边界                                                                   |
| ------------- | -------------------------------------------------------------- | -------------------------------------------------------------------------- |
| **Coder**     | 阅读代码、改文件、运行命令、排查问题、评审 Diff、长任务        | 主要软件研发工作面                                                         |
| **Partner**   | 研究、文档、需求、数据分析、演示、知识库、workspace-first 交付 | 已启用；连接组件按账号授权与服务能力提供读写，通用浏览器与远程自动化未提供 |
| **Quick Ask** | 临时解释、快速确认、短问题                                     | 使用临时 Plan session；确认转为正式会话后保留原 ID 与回答                  |

## 3. 安装与首次启动

从 [GitHub Releases](https://github.com/KodaX-AI-dev/KodaX-Space/releases/latest) 获取安装包。

| 系统    | 推荐包                                 | 说明                                                                                              |
| ------- | -------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Windows | `Setup.exe`；免安装可用 `Portable.exe` | 浏览器拦截时可使用对应 zip                                                                        |
| macOS   | `.dmg`                                 | 首次打开可能需要右键 → 打开                                                                       |
| Linux   | `AppImage` 或 `.deb`                   | x64（文件名 `x86_64` / `amd64`）与 arm64（文件名 `arm64`）各一套；AppImage 可能需要添加可执行权限 |

当前公开安装包可能未签名。只从可信的 KodaX-AI 发布渠道下载安装；SmartScreen 或 Gatekeeper 提示并不等于文件一定安全，仍需核对来源和版本。

0.1.47-rc.7 起文件名写明系统与 CPU：Windows 是 `KodaX-Space-<版本>-windows-x64-Setup.exe` 和 `-windows-x64-Portable.exe`（浏览器拦截 .exe 时下载同名 `.zip`），macOS 是 `-macos-x64`（Intel）或 `-macos-arm64`（Apple Silicon）的 `.dmg`，Linux 是 `-linux-x86_64.AppImage`、`-linux-amd64.deb`、`-linux-arm64.AppImage` 或 `-linux-arm64.deb`。应用内更新按 `latest*.yml` 清单读取新文件名；从旧版本第一次更新时可能回退为下载完整安装包。

Linux 包提供 x64 与 arm64（arm64 自 0.1.47-rc.5 起），包内原生组件按 glibc 2.28 构建，可用于 Anolis OS 8.10 等 RHEL 8 家族系统；这类系统没有 `dpkg`，请使用 AppImage，并先安装 `libX11-xcb` 与 `fuse-libs`。arm64 包在 GitHub Actions 的原生 arm64 runner 上构建并通过成品验收，尚未在 Anolis OS 8 arm64 真机上启动验证。

源码启动面向开发者：

```bash
git clone https://github.com/icetomoyo/KodaX-Space.git
cd KodaX-Space
npm install --include=dev
npm run dev
```

## 4. 十分钟完成第一项任务

### 第一步：打开一个项目

点击启动页或左侧栏的打开文件夹入口，选择项目根目录。建议选择仓库根目录，不要直接选择整个用户主目录。

### 第二步：配置 Provider

打开 Settings → Providers：

1. 选择内置 Provider，或点击 Add custom 添加兼容网关。
2. 填入 API Key；默认写入配置目录旁权限受限的 `auth.json`，新 Key 不写入普通 `config.json`。
3. 点击 Test connection。
4. 需要时设为默认 Provider。

### 第三步：选择权限模式

第一次体验建议选择 **Plan**，确认 AI 能正确理解项目后，再切到 **Accept Edits**。

### 第四步：发送任务

在底部输入：

```text
请阅读 README、package.json 和主要目录，告诉我这个项目如何启动、核心模块在哪里。
```

你会在中央对话区看到回复和工具卡；右侧 Task Dock 会显示运行、计划、变化和上下文。

### 第五步：试一次受控修改

切换为 Accept Edits，然后发送：

```text
请给 README 增加一个“本地开发”小节。先说明计划，修改后展示 Diff，不要提交 Git。
```

出现权限请求时先阅读工具名、目标路径和参数，再选择 Allow once 或 Deny。完成后从 Task Dock → Changes 打开 Diff。

## 5. 界面地图

所有可用按钮现在使用一致的轻扫光、边缘亮起和按下反馈；颜色仍跟随动作语义，危险操作不会伪装成普通信息按钮。键盘操作时会出现稳定焦点环；如果系统启用了“减少动态效果”，扫光移动会停用，但焦点和状态提示仍保留。Windows 窗口控制、编辑器和终端继续使用各自的原生交互。

### 5.1 Coder 主工作台实拍

![KodaX Space Coder 主工作台：左侧为项目与会话导航，中间为欢迎/对话区，底部为任务输入与发送区](assets/user-manual/coder-workspace.png)

_图 1：已打开示例项目但尚未创建会话时的 Coder 工作台。实际项目名、分支名和模型状态会因你的环境而不同。_

按图从左到右、从上到下认识界面：

1. **Coder / Partner 切换**：Coder 面向代码与项目任务；Partner 面向来源、知识库和可交付成果。
2. **左侧栏**：新建或切换会话，打开 Workflow、Files 与 Settings。
3. **中央区域**：新会话显示概览；发送后这里依次显示你的消息、Agent 回复、工具调用和确认请求。
4. **顶部项目栏**：确认当前 workspace、会话和分支；任务前先核对这里是否是目标项目。
5. **底部 Composer**：添加附件、选择 Agent/模型/推理档和权限模式，输入任务后点击右下角发送。首次使用建议保留 **Plan** 或 **Accept Edits**，不要直接开启 Auto。

```text
┌──────────────────────────────────────────────────────────────────────┐
│ 顶部：Environment Hub │ 活动入口 │ Handoff │ Settings               │
├───────────────┬──────────────────────────────────┬───────────────────┤
│ 左侧栏        │ 中央 Transcript                  │ 右侧 Task Dock    │
│               │                                  │                   │
│ Projects      │ 用户消息                         │ Run / Plan        │
│ Sessions      │ AI 回复                          │ Agents / Workflow │
│ 已归档 / 设置 │ 工具卡 / 权限状态 / 产物卡       │ Changes / Sources │
│               │                                  │ Artifacts/Context │
├───────────────┴──────────────────────────────────┴───────────────────┤
│ 底部 Composer：附件 │ Agent │ Model/Effort │ Mode │ 输入框 │ 发送   │
└──────────────────────────────────────────────────────────────────────┘
```

| 区域            | 你通常在这里做什么                                                                                                    |
| --------------- | --------------------------------------------------------------------------------------------------------------------- |
| 左侧栏          | 打开项目、切换会话、重命名、Fork、Rewind、置顶、归档；已归档的会话与项目才可删除或移除；底部可打开“已归档”和 Settings |
| Environment Hub | 看当前目录、Git branch/changes、来源和运行上下文，并跳到对应 Task Dock 分区                                           |
| Transcript      | 阅读对话、工具调用、系统提示、Workflow notice 与 Artifact 卡片                                                        |
| Task Dock       | 快速查看 Run、Plan、Agents、Workflow、Changes、Sources、Artifacts、Context                                            |
| Composer        | 输入任务、添加图片/文件、选择 Provider/Model、Effort、Agent Mode 和权限模式                                           |
| Popout          | 深入查看 Preview、Diff、Terminal、Agents、MCP、Memory、Workflow、Tasks、Artifact                                      |

按 `?` 打开应用内快捷键帮助；按 `Ctrl/Cmd+Shift+P` 打开命令面板。图 1 是定位入口的快速参考；右侧 Task Dock 会在有 Run、Plan、Diff、Artifact 或 Workflow 信息时显示相应的任务分区。标题栏的应用菜单之后是 “KodaX Space” 标题，“Space”用主题强调色，浅色和深色主题下都可读。

当前源码的设置为独立工作面：点击 Settings 后，左侧由分组导航接替项目/文件导航，按应用（常规、外观）、任务（Providers、上下文与限制）、能力（External Agents、MCP、Skills、扩展）、系统（安全与沙箱、诊断）四组直达页面组织，页脚为关于（版本、软件更新、License）。点击“返回工作区”、关闭按钮或按 `Escape` 后恢复原导航模式、宽度、文件搜索和输入草稿；后台运行继续执行。嵌套确认或编辑器会优先处理 `Escape`。页面首次访问时挂载，本次打开期间保留草稿；旧六分类入口仍被快捷方式接受并映射到新页面，主题、视觉质量和中英文偏好仍共用原设置。

如果后台 Session 正在等待权限或 ask_user 回答，左侧栏会显示醒目的等待标记和项目级数量，并在有界列表中优先保留这些 Session。权限 modal 只显示当前可见 Session 的请求；v0.1.45 起 ask_user 问题以该 Session 对话流尾部的聚焦提问卡呈现（v0.1.44 之前的全屏模态已移除），全部待答卡并存可答，composer 上方的召回停靠条显示待答计数并可定位闪光到队首卡。请求仍保存在全局耐久队列中，切换 Session 不会丢失或误消费。

对话流里的每条消息（你的提问与 Agent 回复）在鼠标悬停到这条消息的任意位置，或键盘聚焦到它的按钮时，才显示复制、时间、从这里 Fork / 回退到这里；最新一条回复的操作栏始终显示。悬停时只展开指针所在的那个标签，时间不会左右位移。

压缩、切换模型这类会话边界以居中的时间线标记显示，而不是一张输出卡片：手动 `/compact` 显示压缩前后 Token（如 142k → 31.4k）、保留比例和缩减百分比，悬停可看精确数值；`/model` 或模型选择器的切换显示前后模型（只有跨 Provider 时才带 Provider 名）。连续切换合并为一个标记，切回原模型不显示，第一轮对话之前的切换也不显示。标记随会话保存，重新打开后仍在原位置；压缩进行中，运行末尾先显示带扫光的实时提示。

侧栏没有列出的地方也会提示需要你的 Session（等待确认、出错、完成未读）：未选中的 Coder/Partner 标签和侧栏底部的“已归档”入口，与折叠项目一样显示标记和数量。折叠项目的标记和运行数只算项目下显示的任务，不含置顶任务（它们显示在置顶区）；项目展开时，需要你处理的会话排在首屏行里，放不下时“展开显示 / 展示全部”旁的标记汇总被收起的那些。

归档的会话和项目离开左侧栏，集中在 Settings 的“已归档”页。侧栏底部左侧常驻“已归档”入口，右侧是“设置”；侧栏很窄、放不下两个文字时，它们只显示图标（数量与提醒标记保留）。入口显示已归档数量（已归档项目算一项）；归档成功的提示里也有“查看”直达该页。该页按项目分组：已归档项目带“已归档项目”标记并列出它的全部会话，未归档项目只列出被单独归档的会话。可按项目名或会话标题搜索，按类型（全部 / 项目 / 任务）和项目筛选。点会话标题在中间打开它；“取消归档”让会话回到所属项目、项目回到主列表原位置；红色“删除任务” / “移除”先确认才执行（移除项目不会改动磁盘上的文件夹）。

左侧栏最上方是“置顶”区，位于“项目”标题之上（没有置顶内容时不显示）：置顶的会话在前（最近置顶的在最上），置顶期间不再出现在所属项目中；置顶的项目带着自己的会话列表排在其后，可在置顶区内拖动排序，不影响主列表。取消置顶后，会话按时间回到所属项目，项目回到主列表原来的位置。悬停会话行可直接置顶或归档；项目通过右键菜单置顶。

项目主列表只有一个手动顺序：新加入的项目放在最上方，之后打开或使用项目都不改变顺序；拖动后的顺序保存在 projects.json，由开发版与打包版共享。拖动项目时会预览落点，其他项目让位，`Escape` 取消。项目内运行中的会话排在最前，按开始时间排列，流式输出时位置不变；其余按最近活动排序。Fork 出的会话与其他会话平铺显示。

先归档、再删除：未归档会话与项目的菜单只有“归档”；删除会话或移除项目只在已归档的条目上提供。归档置顶中的会话或项目会取消置顶，取消归档后不会自动恢复。置顶与归档状态在重启后保持。

v0.1.44 还把需要注意的**唯一 Session 数**同步到操作系统原生应用图标：Windows 任务栏与托盘、macOS Dock，以及受桌面环境支持的 Linux launcher。同一 Session 即使同时有未读结果、权限请求和 AskUser，也只计一次。聚焦并查看该 Session 会清除未读结果；权限或 AskUser 只有在实际解决/取消后才退出计数。不支持数字角标的 Linux 桌面会安全忽略，不影响任务。

**系统通知与 Mac 角标**：设置中可以开启“后台会话完成时发送系统通知”。它仅提醒运行至少一分钟、且完成时 Space 不在前台的实时任务；历史重放、取消和前台短任务不新增系统提醒。点击“测试通知”可检查原生通知是否被系统接收，测试不会自动开启完成通知，也不调用模型。系统接收不保证出现横幅或声音，仍由通知权限及专注模式决定。

macOS 请在“系统设置 → 通知 → KodaX Space”允许通知并开启应用角标；首次授权可能需要先点一次“测试通知”。成功授权后，Space 会重新应用已有的待关注数，无需等待下一条任务。alpha.4 的 Mac 安装包使用 ad-hoc 签名支持 Electron 42 通知，仍没有 Apple Developer ID 信任或公证，首次打开按系统提示处理。

### 5.2 上下文窗口与会话 Token 用量

当前发布版在 Composer 右下角提供两个相邻但含义不同的指标：

| 指标                | 回答的问题                                  | 统计范围                                 | 典型变化                                           |
| ------------------- | ------------------------------------------- | ---------------------------------------- | -------------------------------------------------- |
| **上下文窗口**      | 主 Agent 距离自动压缩还有多远？             | 当前主 Agent 下一次模型输入              | 新消息/工具结果会增加；压缩后可下降                |
| **会话 Token 用量** | 这个 Session 到目前为止实际用了多少 Token？ | 根 Agent 与所有子 Agent 的 Provider 调用 | 累计增加；压缩不会把已经发生的 Provider 用量减回去 |

#### 上下文窗口

点击绿色上下文指示器会打开“上下文窗口”：

- 主数字是“当前活动输入 / 自动压缩阈值”，进度百分比也以**当前生效的自动压缩阈值**为分母，而不是以模型物理最大上下文为分母。
- “模型最大上下文”与“自动压缩阈值”是两个独立事实。例如模型允许最大 1M，并不表示当前 320k 阈值一定由 50% 算出；绝对值策略、Provider/Runtime 最终解析结果都可能决定当前阈值。
- “最近一次模型输入构成”固定列出系统提示词、工具定义、Skills / MCP、对话消息、本次请求输入和近期工具结果六项，数值为 0 的类别也会保留。
- “本次请求输入”表示最近一次模型调用发出的当前轮输入，不是仍在等待处理的队列。后续模型调用时，已经完成的用户/助手内容会进入“对话消息”，工具返回会进入“近期工具结果”。
- 各项百分比同样按自动压缩阈值计算。
- 为下一次模型回复保留的输出容量不是活动输入，也不是“自动压缩阈值前剩余空间”，因此不在构成或进度条中强调。Provider 的根上下文计数可用时以它为准；只剩 Runtime budget fallback 时，Space 会先减掉这部分回复预留。
- “距自动压缩还剩”表示当前活动输入到阈值的差值。它不表示模型还能输出多少 Token。
- 压缩只改变后续模型请求的活动输入，不删除 UI 中可回放的完整历史，所以滚动区很长而上下文占用较低是正常现象。

详细构成来自 KodaX 的 context diagnostics，只跨 IPC 传递分类 Token 数量，不包含系统提示词、消息、工具输入或工具输出正文。新的 Session 要在至少一次模型请求后才会出现精确构成。

#### 会话 Token 用量

点击旁边带环形分类图标的 Token 数字，会看到整个 Session 的累计用量：

- **会话总量 = 累计输入 + 累计输出**，来源是 Provider 对每次物理模型调用返回的 usage。
- 当前共享 Host 路径使用 SDK statistics 提供的累计用量，涵盖 SDK 归集的根/子 Agent、重试、fallback、工作流和压缩调用；Space 不再通过显示事件重复累加。
- 根 Agent 和子 Agent 都计入会话总量；弹窗同时给出 root/child Provider 调用次数，便于理解多 Agent 任务为什么比当前主上下文数字大。
- 弹窗先显示输入总量；Provider 有报告时，再分成未缓存输入、缓存命中输入和缓存创建输入。缓存命中与缓存创建都是输入子集，不会在会话总量之外再加一次。
- 不同 Provider 的 tokenizer 与缓存字段口径可能不同。跨模型应比较输入总量和输出；缓存拆分只反映 Provider 实际返回的字段。
- 累计与最近一次缓存命中率是诊断信息，不等于节省金额。不同 Provider 可能不提供全部缓存字段，缺失时显示 `—`。
- `/cost` 使用同一份累计 usage。当前只展示 Token，不根据不稳定的价格表推算货币金额。
- 恢复会话时从 Host 读取累计量，Space 缓存仅是展示副本。它不是 Provider 账单，最终计费仍以 Provider 账单为准。

两个弹窗及其标签已同时配置英文和简体中文，跟随 Settings → Preferences 的界面语言切换。模型输出、Provider 名称和第三方日志不会因此被强制翻译。

## 6. 理解项目、会话和一次运行

普通 Coder 新会话先保留为草稿，首个有效输入进入历史后才持久化。只新建或调整设置而没有发送就退出，不会留下新的空会话。旧空记录只有在完整 SDK 历史确认没有可恢复内容后才隐藏，原文件不删除；有分支、通知、错误、Artifact 或恢复状态的记录保留。空标题使用当前语言的默认名称。

侧栏按真实用户/助手消息时间排序。重命名、改设置、后台元数据保存不会把旧会话推到最前；Fork 保留来源消息时间，新发送的消息继续更新活动时间。每个会话是一份连续的对话：实时输出和已保存的历史按 SDK 给每条消息的固定 ID 接在一起，搜索通过 SDK 覆盖全历史；不按文字或时间猜测拼接，相同文字的两次有意发送也不会被合并。

向上翻阅时，较早的消息接在同一份对话的上方，读过的内容留在原处，向下可直接读回；搜索定位后也在这份对话里继续读前后内容。尚未读取的部分在原位显示“正在加载中间的消息…”，滚动接近时自动补齐。离开底部后新输出照常追加，点击底部“返回最新消息”回到最新并恢复跟随；从搜索结果跳到较早位置后，这个按钮会先读回最新的消息再到底部。两侧消息确实接不上时，该处显示“这里有部分消息暂时无法接入当前对话。”。会话被回退或切换分支后，对话按新内容重新载入。较早页可用时显示“加载更早消息”，失败可重试；只有确认来源完整且已到起点时才显示“已到本会话开头”。“浏览历史消息”切换已删除。

实时视图只保留最近的一部分消息，滑出视图的消息仍留在对话里。一轮的开头还没加载时（例如一次很长的 Run 把本轮提问挤出了实时视图），提问之前的工具组显示“至少运行了 N 个命令”；向上补齐这一轮后显示准确次数。

你的提问是浅蓝背景的气泡，与回复正文同列，左侧时间线上是你的头像（悬停显示“你的消息”），方便在长回答间找到任务起点。长提问仍可展开、收起和复制全文；标签不会进入复制内容。

对话左侧的时间线上，每一行的图标代替了原来的彩色圆点：回复是 KodaX 头像，思考行是紫色大脑，工具行是扳手，正在运行的那一步是转动的弧（行内的工具芯片显示展开箭头）；失败是红色实心圆，Artifact 是强调色实心圆，通知行显示信息或停止图标。压缩、切换模型这类居中标记横穿时间线，不挂图标。

侧栏项目和会话重命名时，Enter 或移开焦点保存一次，Escape 取消；输入法选词确认不会提前保存。保存被拒绝时保留原名称并显示错误提示，右键菜单按 Escape 返回触发位置。

Ctrl/Cmd+F 默认查找“已加载内容”，包含当前已显示的实时文字；零匹配时可显式“搜索已保存会话”。保存检索不包含尚未保存的实时输出，也不将相关结果条数当作全文出现次数。点击保存结果会读回它周围的消息并在同一份对话里定位，无法定位时提供原文；也可单独“查看原文”。“返回搜索结果”恢复原阅读位置、查询和结果焦点，原来在底部时回到最新消息；定位和恢复位置不会被当成用户翻页操作。

Run 工作时，对话流尾部的实时工具组显示正在做什么：按工具族（读、改、运行、其他、失败）在标签上显示图标、调用次数与累计耗时，最近三个操作带目标和时长滚动，模型思考时显示最新一行 thinking；等待审批的工具显示手势图标和“等待审批”，以错误结果结束的工具卡带红色 failed 徽标。Run 结束后工具组保留各族计数、总时间和输出 token。Run 的 spinner 跟在对话流末尾，带 KodaX Run 标记（点阵方块翻滚后压平成像素 K）：实时工具组展示工作期间，spinner 保留 Run 标记，收起文字，只显示已用时间、步骤、活动 todo 与 ↑输入（含缓存）/↓输出 token；发送中、排队、等待回答、等待子 Agent、压缩和停止等阶段恢复文字说明。向上翻看历史时，“返回最新消息”按钮带上 Run 标记、已用时间和运行中的子 Agent 数。主 Agent 等待子 Agent 时，spinner 附加“Agents working: N”和每个运行中子 Agent 的一行实时进度（名称、最新 thinking 或当前工具与目标、该子 Agent 已完成步骤的 ↑输入/↓输出 token 与已运行时长），行随子 Agent 结束消失。动画跟随视觉质量设置和系统减少动态效果偏好。

长会话默认只挂载视口附近的消息（F144 窗口化）：无论加载了多少历史，滚动、加载更早或更新页、跳到最新消息都保持流畅；搜索和问题轨跳转即时定位，展开行与入口提示在重新挂载后保留。

- **Project**：本地工作目录，也是文件工具的主要边界。
- **Session**：围绕一个项目持续进行的对话，保存 transcript 和上下文。
- **Turn**：你发送一条消息，到这一轮完成、失败或取消。
- **Run**：KodaX Runtime 对一轮任务的执行记录；Coder daemon 为运行提供稳定 `runId`、有序事件和多客户端共享状态。
- **Artifact**：独立于项目文件的生成物，例如报告、HTML、SVG、PDF、DOCX、XLSX。
- **Workflow**：由用户显式启动一次、可观察并暂停/恢复/停止的多步骤任务；最终回复保留在会话中。

<a id="runtime-host"></a>

### 共享 Host 与候选升级

Coder 与 Partner 共同使用独立共享 Host 管理会话、Run、队列、交互、历史和恢复。Space 提供桌面界面和通过 lease 授权的工具。原 Embedded 设置已退役；旧偏好由 SDK 安全迁移，连接失败时保留会话并提供重试，不在后台创建第二个写入者，也不删除 owner-policy 或锁。

Coder 可在新会话首条消息前选择 Agent、Coding 或实验性 Script，首轮开始后固定；Partner 默认 Agent。Partner 身份本身不禁止 shell、文件写入或子 Agent；具体操作仍受所选权限、审批、工作区、沙箱、连接器与管理员策略限制。

```mermaid
flowchart LR
    C[Coder] --> M[Space Main 授权与工具 lease]
    P[Partner Agent] --> M
    M --> H[共享 SDK Host
唯一会话执行与历史写入者]
```

Space 工作树锁定 KodaX SDK 0.7.97-rc.4。Partner 与专家由共享 Host 在实际准入和消费时核验 Agent 模式；默认 Skill 由 Host 准备，排队输入采用最后成功保存的专家和连接器配置。显式技能只覆盖本轮方法，专家角色保持。不可用的选择会阻断输入并保留原问题；旧任务无法证明原业务范围时不会自动套用当前选择。验收与限制见 [beta.3 接入记录](releases/kodax-beta3-space-adaptation.md)。

Settings 会区分配置已保存与实际生效时点。正在执行的模式和 requested/sent effort 来自 Host；缺失时显示未知，`verified:false` 表示没有服务端采用强度证明。选择模型时按模型级图片能力判断新附件，不改写已有历史。统计 partial 保留不完整提示，未知费用不显示为零。

### Runtime 失败详情

beta.5 的安装包同时携带 SDK 内置的 Windows WFP 探针端口分配修复。Space 直接复制该运行库及其依赖，构建时跳过安装脚本也不会丢失修复；Windows native protocol/setup generation 和公开能力版本均不变。

当前候选继承已发布 SDK 的凭据安全
`RuntimeFailureDetail`。真实 Run 失败时，错误条优先显示 SDK 固定且有界的
`safeMessage`；展开“Runtime 失败详情”可以查看稳定 KodaX 错误码、失败阶段、
Run/Request ID、HTTP 状态、上游短错误码、建议等待时间和上下文容量数据（仅在
SDK 提供时显示）。Space 根据稳定的 `providerErrorCode` 决定打开 Provider 设置、
切换模型、检查网络或重试；连接旧 daemon 时继续使用 `failureKind` 和通用终态文案。

SDK rc.5 起，同一会话连续两次被同一 Provider、同一模型以相同的 400/413/422
内容错误拒绝（不是账号或额度问题）时，错误条会说明原因很可能在会话历史里，并提供
“在新会话中继续”：Host 从本会话的摘要派生一个新会话（不调用模型），Space 切换过去，
原会话保持不变；不点就什么都不会改变。成功的 Run 会清除该判断，Host 重启后需要再
失败两次才会再次提示。超过 8000 像素边长的图片在请求中自动缩放（文件和记录保留原图），
被拒绝时模型尚未接受过的图片会先缩到 2000 像素重试、再省略并写明原因。

这些详情不会包含 API key、Authorization/Cookie、请求或响应正文、prompt、完整
URL、本地路径、headers、stack 或原始 Error。测试连接成功只证明验证接口可用，
不等于实际模型、对话 endpoint、streaming、tool-call/reasoning 格式及 daemon
Provider catalog 全部兼容；真实 Run 的错误条和诊断导出才是对应 Run 的权威信息。

### Provider recovery 与 Ctrl+R transcript 一致性

当前共享 Coder 的普通聊天由 SDK 当前 view 整份替换。运行中刷新、切换会话、重连和终态显示都保留 SDK 项的身份与顺序；历史浏览与搜索使用独立的 SDK 历史窗口。Space 不从 output.segment、raw journal 或 checkpoint replay 重建第二份正文。

Provider recovery 只补充诊断，不能清空已显示正文或伪造完成。两次有意发送的相同文字保留各自身份；工具、图片、长正文和 Artifact 继续由 SDK 公开显示项恢复。

### 会话结算的 canonical 认证与前台收敛保证（v0.1.46-alpha.4/5）

该章节记录的 Space 端历史/实时正文认证已由当前 SDK view 契约替代，原架构说明见 [ADR-009](ADR/ADR-009-settlement-certification-identity.md)，替代决策见 [ADR-010](ADR/ADR-010-sdk-product-output.md)。

当前版本的回复、思考、工具与 Artifact 按 SDK 显示项身份和顺序呈现；终态与刷新走相同的快照入口，当前聊天不与历史页拼接。完成状态与恢复结果由 SDK 的 Run/lifecycle 事实决定；尚未确认的清理保持可见诊断，不凭回答文字猜测成功。

### Windows 后台托盘与跨平台彻底退出

Windows 上点击右上角关闭时，默认会先询问“最小化到托盘并保留 Runtime”还是
“彻底退出”，并可勾选记住选择。Settings → Preferences → Close button behavior
可随时改为每次询问、最小化到托盘，或彻底退出。取消对话框会保持窗口和偏好不变；
重复点击关闭不会打开多个对话框。任务栏右下角的 KodaX Space 托盘图标就是后台
owner 的可见控制面：

- 单击托盘图标或选择“打开 KodaX Space”会重建主窗口；
- “关闭窗口”只关闭界面并保留托盘/Runtime，不读取主窗口关闭偏好；
- 托盘不再提供会让 daemon 失去可见控制面的“退出 Space，保留 Runtime”；
- “彻底退出”会关闭新的 Coder 操作准入、等待已准入入口结束，再检查 Runtime。
  如果仍有 active/queued 任务、待处理交互或其他客户端，Space 会保持或恢复窗口，
  不会消失也不会强制结束共享工作；
- 菜单只显示有界的任务/连接数量，不展示提示词、项目路径或凭据。

macOS 的 `Cmd+Q`、Linux 的最后窗口退出和 Windows 的“彻底退出”都走同一个安全
退出流程。检查通过后，Space 先断开自身 Runtime 客户端，再调用 KodaX daemon 的
原子安全 stop。只有 daemon 已停止或确认不存在，Electron 才会退出。若停止命令失败、
超时，或状态在检查后发生变化，Space 会自动重开并显示恢复提示，从而继续提供可见
控制面。选择 Windows 最小化到托盘时，轻量 Electron main 仍持有托盘与 Runtime；
BrowserWindow/React renderer 的主要资源已经释放。

Windows 上，完整退出一旦通过可见的 active-work、owner 与 Runtime preflight，就会隐藏主窗口并在托盘继续同一条 SDK settlement，不再让不可交互的前台遮罩长时间占住桌面。托盘会显示已用时；在 settlement 完成前重新打开 Space，会恢复同一条进度而不是新建退出流程。普通安全成功不会弹出 Windows 系统通知；如果 settlement 失败，主窗口会恢复并显示可操作的诊断。previous-boot Windows ACL marker 仍由 KodaX 0.7.95 fail-closed 结算：只有全部 marker 都能证明属于非当前 boot 时才恢复；否则阻断页提供重启、支持信息和“打开诊断目录”，Space 不会自动进入 Setup 或 UAC。

Space 通过 KodaX 的 `daemonOrphanExit:1` 能力为 **Space 新拉起** 的 daemon 设置
30 秒 orphan grace。若 Space
崩溃或被强杀，最后一个逻辑客户端断开后：

1. 仍有其他客户端时，daemon 保持；
2. 没有其他客户端但任务仍在运行时，daemon 等任务进入终态；
3. 没有客户端且 governed work 空闲时，daemon 自行安全退出。

普通用户从 CLI 显式启动的常驻 daemon 不会自动获得这一策略。

旧版 0.1.32/0.1.33 已留下不可见 daemon 时，优先运行：

```bash
kodax host stop --timeout-ms 10000 --json
```

每个 KODAX_HOME 只有一个 Host，新版 CLI 会找到这个旧 daemon。更早的 KodaX CLI 用 `kodax daemon stop`；
0.7.97-beta.5 及更早版本再加 `--profile coder`。

如果 CLI 不可用，状态文件是
`${KODAX_HOME:-~/.kodax}/runtime/daemon/coder/daemon.json`。读取其中 `pid` 后，
在 macOS/Linux 先执行 `ps -p <PID> -o command=`，确认命令行同时包含
`daemon serve` 和 `--profile coder`，再执行 `kill -TERM <PID>`。不要使用
`killall KodaX Space`：应用、helper 与 daemon 可能共享同一个可执行文件名。

## 7. 权限：什么时候该允许

| 模式             | 建议用途                 | 实际含义                                                |
| ---------------- | ------------------------ | ------------------------------------------------------- |
| **Plan**         | 陌生项目、审阅、先分析   | 以只读分析和计划为主                                    |
| **Accept Edits** | 日常开发，推荐默认       | 文件编辑更顺畅；命令和高风险动作仍可能确认              |
| **Auto**         | 你信任项目、规则和工具时 | 由 LLM/rules guardrail 自动判断，仍受策略和安全边界限制 |

切换方式：底部 ModeSelector、`Shift+Tab`、`Ctrl+M` 或 `/mode`。

```mermaid
flowchart TD
    T["Agent 请求工具"] --> R{"只读且策略允许?"}
    R -->|是| X["执行"]
    R -->|否| M{"当前模式/规则允许?"}
    M -->|允许| X
    M -->|需要确认| D["显示权限弹窗"]
    D --> A["Allow once"]
    D --> AA["Allow always（按范围）"]
    D --> N["Deny"]
    A --> X
    AA --> X
    N --> S["返回拒绝，任务可调整"]
```

不要只看按钮颜色。允许前检查：工具名称、命令、目标路径、是否访问网络、是否会删除/覆盖数据。Auto[LLM] 提示会显示经脱敏、限长的 classifier reason，帮助解释本次 allow/ask，但不会显示 classifier prompt、完整响应或凭据。`Allow always` 仅在 Runtime 为当前安全操作给出具体授权建议时显示；它只记住所示的精确命令/工作目录/解释器/后台组合，或精确工具/路径范围，危险或动态 shell 操作仍只能单次确认。Auto 不是 OS 安全沙箱，也不是“允许一切”。

Auto[LLM] 的审查模型（reviewer）没有单独的设置项。在 `~/.kodax/config.json` 的 `autoMode.classifierModel` 中设置（如 `"provider:model"`），Host 把它作为每个会话的默认值，会话里另行选择的优先；未设置时 reviewer 使用会话当前模型（KodaX 0.7.97-rc.10 起）。环境变量 `KODAX_AUTO_MODE_CLASSIFIER_MODEL` 只在 Host 进程自己的环境中生效并优先于 `config.json`，在 Space 的设置或内置终端里另外设置不会影响已在运行的 Host。

Coder 工具活动条会显示结构化沙箱结果：`Sandboxed` 表示本次工具已应用
Runtime containment；`Sandbox degraded` 表示命令仍在沙箱内，但读不到悬停提示里列出的
Windows setup 目录，运行 `kodax sandbox setup` 可恢复；`Sandbox fallback` 表示沙箱未准备好、
正在重置或 backend 失败，本次工具仍按普通权限策略继续执行；`No sandbox` 表示本次没有选择沙箱。该状态只用于解释当前工具，
不会写入对话正文，也不把命令级 containment 夸大为完整应用隔离。

可在 **Settings → 安全与沙箱 → 命令沙箱（ASRT）** 查看机器级 readiness：
`已就绪`、`需要设置` 或 `不可用`，并显示 ASRT 版本、backend、最近检查时间、有界诊断和
SDK 设置指引。刷新只运行 doctor，不会安装任何内容。Windows 仅在 doctor 明确返回
`setup-required` 时显示“设置沙箱”；点击后先在 Space 内确认，随后系统显示一次 UAC
提示（替换旧沙箱账户也只弹一次），最多等待 10 分钟批准。设置完成、取消或失败后都会重新运行
doctor 并更新状态；未完成时这里还会多一行“上次设置：…”说明结果。Windows 需要设置时，启动
几秒后右下角卡片会询问是否设置：“现在设置”直接开始（不再弹应用内确认），“以后再说”之后
不再提示，重启后也记得（上次设置中途停止时仍会提示“完成设置”）。设置在独立进程中进行，
期间可以继续使用 Space，但不要关闭它；卡片显示已用时间和当前阶段：等待另一个设置（例如
`kodax sandbox setup`，最多 45 分钟）、等待 UAC（提示没有弹到前台时点击任务栏上闪烁的
盾牌）、已批准正在完成。未完成时卡片和设置页用界面语言说明原因（UAC 10 分钟内未批准、
另一个设置仍在进行、沙箱账户忙、安装目录缺少原生沙箱文件、原生文件被拦截或隔离、准备缓存
目录被拒绝访问、缓存路径不受支持、批准后某个步骤失败、设置完成但沙箱账户无法启动检查命令、
ACL 清理未确认、设置在完成前中止），并提供重试；原始错误写入诊断日志。macOS/Linux
只显示依赖安装指引，Space 不会自动调用包管理器。启动、普通工具调用和打开诊断包都不会
自动触发 setup。

旧版的“沙箱环境变量透传”已经失效：KodaX 0.7.96 起命令沙箱默认继承宿主环境，同时继续阻止
`NODE_OPTIONS`、`BASH_ENV`、`RIPGREP_CONFIG_PATH` 和导入的 Bash 函数等执行控制变量。Space
不再提供这份变量名列表的编辑入口，`config.json#sandbox.envPass` 只作为迁移遗留读取。

权限和 AskUser 请求按 Session 归属：权限 modal 只代表当前可见 Session；ask_user 提问卡渲染在该 Session 自己的对话流尾部，每个 reqId 独立结算，互不误答。后台 Session 的请求会留在耐久队列并在左侧栏显示等待标记；切换到对应 Session 后再处理。这样可以避免一个后台任务的确认盖住另一个正在阅读的会话。

alpha.10 接入后的普通提问默认无限等待，不自动提交默认答案。点击“跳过”或按 Esc 返回未作答，任务可继续；Stop 才中断对应任务。Host 显式配置的提问期限到达时同样返回未作答。权限拒绝和授权保护仍独立生效。多问题提问中的“跳过 (Esc)”只跳过当前问题：已作答的问题仍会发送给 agent，只有全部问题都未作答时这张卡才算跳过。

扩展（`tool:before`）可以要求确认：审批卡逐条显示“扩展 X 要求确认：原因”，只能允许一次或拒绝；即使 Space 同时判定该操作危险，也不会覆盖扩展给出的原因。

写入 KodaX 自身状态（凭据、`config.json`、执行策略、项目 `.kodax/`；接受编辑与 Auto 下还包括 `extensions/`、`integrations/`，完全访问下这两个目录直接写入），以及完全访问下删除重要文件夹（递归删除文件系统或盘符根、盘符或主目录下的一级文件夹、主目录、项目根或其上级；或用 `rm *`、`rm -rf ./*` 这类通配清空其中之一，带不带 `-r` 都算），由 Runtime 逐次请求确认（KodaX 0.7.97-rc.10 起；rc.7 曾对 `mkfs`、`dd` 写设备、fork 炸弹和项目外的任何递归删除询问，现在不再询问）：审批卡显示 Runtime 给出的原因，只能允许这一次或拒绝，已保存的“始终允许”授权不适用。Memory 和运行中的 Host 状态在任何模式下都拒绝文本工具写入。`rm -rf node_modules dist` 这类日常清理不受影响。

PowerShell 的 `-Path` 支持 `[...]` 通配符。最新版 KodaX 会把这类方括号路径视为不完整并升级确认，防止 `[.]kodax/config.json` 解析到受保护路径后绕过 Auto 审查；如果目标确实是名称中带方括号的普通文件，请使用 `-LiteralPath` 或 `-PSPath`，例如 `build/file[12].txt`，它仍会按精确目标建模。

## 8. Composer、附件与排队

| 操作             | 结果                                      |
| ---------------- | ----------------------------------------- |
| `Enter`          | 发送；运行中按 interrupt 模式排入当前 Run |
| `Shift+Enter`    | 换行                                      |
| `Ctrl/Cmd+Enter` | 排到当前 turn 之后发送                    |
| `Esc` 或停止按钮 | 停止当前运行或关闭最上层浮窗              |
| 输入 `/`         | 打开 slash command 与 Skill 补全          |
| 输入 `@`         | 打开项目文件与文件夹补全                  |

补全浮层有候选时，`Tab` / `Enter` 插入当前候选；命令或末级参数完成后关闭，只有合法下一层参数才继续补全。`/help` 的主题可选，接受命令后可直接按 `Enter` 查看总帮助；主动输入 `/help mo` 时才建议主题。空格不会反复唤回已经完成的主题。候选已加载但无匹配时，`Enter` 走普通提交与参数校验，不替你添加候选；候选仍在加载或加载失败时保持保护，可按 `Esc` 退出。`Ctrl/Cmd+Enter` 保持明确排队发送，中文输入法确认优先交给输入法。`@` 补全同时列出项目文件夹（候选带尾随 `/`，与文件共用同一套 `.gitignore` 排除规则），选中的文件夹成为 `@dir/` 文件夹引用；链接定位与文件列表仍只列文件。

选中的命令、技能和文件显示为行内标签：左右键跨过，紧邻边界的 `Backspace` / `Delete` 完整删除，`Ctrl/Cmd+Z` 撤销；刚插入的自动空格可随标签一次删除。点击标签或在相邻位置按 `Alt+↓` 查看完整引用和移除操作。复制到外部保留完整引用文本，Space 内复制粘贴保留标签。标签样式和补全检索均在本地处理，不展开技能正文、不附加隐藏说明、不增加模型调用。

附件规则：

- PNG/JPEG/WEBP/GIF 可粘贴或拖入（GIF 取首帧，作为静态 PNG 发送）；当前 base64/IPC 路径的临时源文件处理上限为单张 12 MiB（它不是压缩能力阈值）。Space 会调用 KodaX 将最大边压到 2000 px，并要求最终文件不超过 6 MiB。单轮最多 8 张。
- 确认损坏的图片会提示重新提取或替换。旧会话中的坏图在模型请求里改为说明文字，其他正常图片和文字保留，原会话和文件不被改写；替换文件后重新读取即可重新校验。有效 WebP 不会仅因归一化器缺少对应解码支持而被拒绝。
- 当前所选模型不支持图片输入（例如纯文本模型 `glm-5.3`）时，附加上图片后输入框会立即提示该模型不支持图片输入；发送按钮不会被禁用，但发送时仍会被拒绝，草稿与图片会恢复到输入框、不会在对话中留下未发送气泡，移除图片或切换到支持图片输入的模型即可发送。
- 项目内文件优先成为 `@relative/path` 引用；项目内文件夹成为 `@dir/` 文件夹引用。
- 项目外文件以受控文件引用处理，不会自动变成项目文件。
- 在文件管理器（资源管理器、Finder）里复制文件，再到 composer 里粘贴，效果与拖入相同：项目内文件成为 `@relative/path`，项目外文件成为受控文件引用，图片文件成为图片。每份草稿最多 32 个文件引用，需要先打开项目；只粘贴图片（如截图）不需要打开项目。
- PDF、DOCX、XLS/XLSX 和文本/代码文件可在 Preview 查看；大文件受大小和单元格数量限制。
- 运行中普通发送使用 `interruptInput:1`：Runtime 返回公开 `inputId`，并在下一个安全 Runner 边界按 FIFO 把它作为真实用户消息交给当前 Run；`Ctrl/Cmd+Enter` 明确使用 after-turn，在当前 turn 后创建后续执行。
- interrupt 真正进入 transcript 后，黄色排队气泡由 canonical 用户消息替换。排队中的中断消息（steer）在“等待安全插入点”期间可点“取回消息”：文字回到 composer 草稿（已有草稿时空一行分隔），气泡移除；带图片的消息保留撤回气泡，因为图片需要重新添加。安全点已被认领后取回会明确失败。若最终安全窗口已经关闭，发送会被拒绝并恢复原草稿；若极端终态中已接受但仍未交付，Space 会保留红色“未送达”气泡和复制重试提示，而不是永久显示排队中。未送达的中断消息和已撤回的带图排队消息按发送时间留在原位，不会沉到后续轮次底部；`/status` 等本地命令提示同样保留在之后排队消息的上方。
- 一起被回答的多条排队输入显示为一条合并后的用户消息（SDK beta.10，每条原始输入以 `inputIds` 记名）；Host 重启不会把已合并的输入再执行一遍，也不会重新排队。
- 若 Runtime 无法持久化 durable `run.input.delivered` 事件，该 input 仍保持 queued，发送调用返回错误并由 Space 恢复草稿；Runtime 只记录不含用户输入正文的有界 `runtime.warning`，不能把这次失败当作已送达。
- 停止任务会清理不应继续的后续提示；不要把 queue 气泡是否消失当作唯一交付依据，排障时同时记录 `sessionId`、`runId` 和 `inputId`。
- 停止请求未得到确认时，停止按钮变为“重试停止”，可原样重试同一次请求；这次运行一旦结束（界面或 Host 报告它已终止），该入口自动清除，重启后也不会再为已结束的运行显示。

## 9. Provider、Model、Effort 与工作模式

### Agent、Coding 与实验性 Script

Coder 输入框底部的“工作模式”控制本会话向模型提供的工作工具：Coding 是默认模式，保留编程分析能力；Agent 移除编程专用分析工具，适合通用任务；Script（实验性）允许模型通过隔离的 JavaScript 单元串联支持的工具。Script 的每个工具调用仍受现有权限约束，实验性不代表效果或效率保证。

新会话发送第一条消息前可通过滑动分段选择模式。选择会创建一个尚未发送的 Host 草稿并保存设置，保存期间不能发送任务；选择成功后，第一条输入使用该模式。首轮请求被接纳后，选择器收起为只读模式标签；空闲、重启和清理历史都不会解锁，需要其他模式时请新建会话。其他客户端同时修改设置时会提示冲突；旧 Host 缺少锁定状态时会提示升级。尚未发送的草稿不会伪装成已保存对话。

也可输入 `/work-mode` 查询，或在首轮前使用 `/work-mode agent`、`/work-mode coding`、`/work-mode script` 选择。命令与分段选择器使用同一 Host 设置，不会让模型代为切换。工作模式、Provider/Model、权限模式和 AMA 各自独立：选择 Agent 不等于禁止写文件，具体执行仍由权限模式决定。Partner 默认 Agent，不提供此选择器。

### 工具原文与任务报告

工具卡显示的结果可能只是预览。有“读取完整原文”按钮时，可从 Host 分页读取该工具项保存的完整结果；原文文件丢失或读取失败会明确报错，预览不会被当成全文。子任务报告以中性、可展开的 Markdown 展示，各自保留完成、失败、取消或未知状态；子任务失败不等于整个会话的 Provider 失败。

设置采用分组直达导航：应用（常规、外观）、任务（模型与服务商、上下文与限制）、能力（外部 Agent、MCP、技能、扩展与连接组件）、系统（安全与沙箱、故障排查）；关于位于底部，包含版本、更新和许可证。分组标题无需点击；外部 Agent 按实际能力显示。

alpha.4 的 F147 工作区的设置是完整工作页面，设置分类替代左侧项目导航。返回工作区、关闭按钮或 Escape 可回到原会话并恢复项目导航；后台任务和输入草稿保持。设置内编辑器或确认框优先处理 Escape。原有设置项全部保留。

顶部“对话视图”（`Ctrl+Shift+O`）中的“对话字号”提供小、中、大三档，只调整消息正文。菜单内有实时预览，新对话空页也可查看选择效果；选择在刷新或重启后保留。需要调整侧栏及整个界面的大小时，使用同一菜单下方的“缩放”，或 `Ctrl+滚轮`、`Ctrl+=/-/0`。

设置 → 外观可选择浅色、深色、跟随系统，以及极简、均衡、全特效三档视觉质量，与标题栏和 View 菜单同步。极简使用实色；均衡使用静态环境光与局部玻璃；全特效增加通透层次与缓慢环境光，失焦、后台和密集交互时降载，遵循系统减少动态效果偏好。中央正文保持连续画布，玻璃留在侧栏、输入区和局部控件。

当前源码还为输入框聚焦、菜单展开和设置分类切换提供短暂反馈。均衡档在输入区上沿掠光一次，全特效增加局部玻璃光泽；输入文字不会反复触发。全特效聚焦光泽与环境光共用后台、流式输出和密集交互暂停规则；菜单与设置入场结束后停止动画。极简档和系统减少动态效果均关闭这些新增动效。

Coder 标题栏的“对话 / 成果”切换复用已有 Artifact 工作区；完整成果或审查页可切换专注并返回。Activity、Transcript view、Task Dock、终端、文件、审批、通知和全部原有操作继续可用。

### Provider

内置 Provider 和自定义 OpenAI-compatible/Anthropic-compatible Provider 都从“模型与服务商”管理。环境变量也可提供凭据；UI 会尽量说明凭据来源。自定义 Provider 的 Base URL、协议和模型名必须与服务端实际兼容。如果端点模型确实支持视觉输入，可显式勾选“启用图片输入”；KodaX 会据此放行并转发图片 Artifact，但不会替你验证上游模型的真实视觉能力，纯文本模型不要启用。可选的“图片像素上限”决定图片发送前缩小到多少像素，对默认模型和模型列表都生效；留空使用 KodaX 默认（约 115 万像素），GLM 视觉模型可填 6100000。在 KodaX CLI 里为各模型分别设置的上限不会显示在这里，保存表单时也保持不变。

v0.1.46-alpha.10 起，KodaX 目录中的 DeepSeek 默认模型为 `deepseek-flash`（DeepSeek-V4.1-Flash，1M 上下文、384000 最大输出、原生图片输入，走官方 Anthropic 兼容端点），`deepseek-v4-pro` 保持纯文本可选；`zhipu`、`zhipu-coding`、`zai-coding` 三条路由上仍提供多模态 `glm-5.3-flash`。GLM Flash 的目录元数据为 1M 上下文、131072 最大输出且不能关闭思考。除 DeepSeek 的默认模型更名外，已有默认模型不因此改变。

KodaX 0.7.77 会为确认兼容的内置 Provider 建立稳定的提示词缓存路由：同一逻辑 Session 在连续 run、retry、fallback、resume 和 compaction 后保持稳定，子 Agent 按其规范路径隔离。自定义兼容端点默认不启用；只有确认网关接受相应协议字段时，才在 Provider 表单勾选“启用稳定的提示词缓存路由”。严格兼容网关可能拒绝未知字段，因此这个开关不会自动推断。

### Model 与 Reasoning Effort

- 会话可覆盖 Provider 和 Model。
- Effort 选项由当前 Provider/Model 的 KodaX reasoning profile 决定，UI 按 SDK 声明顺序展示可用档位；`quick / balanced / deep` 仅作为旧版兼容别名。
- 未声明能力的兼容 Provider 可尝试关闭、自动及极低到最高的全部标准档位；能力未知不等于明确不支持。自动优先采用模型声明的默认档，否则从 max 开始；明确拒绝后由 SDK 回退并缓存。关闭被拒绝时尝试最低可用思考档。
- 选择器保留你的意图，另行显示上次请求实际发送的档位和回退原因。该记录只适用于对应模型与选择；请求成功或没有可见 Thinking 都不能证明某档位已生效或不受支持。
- `Ctrl+Shift+E` 打开/循环可用 effort；`Ctrl+T` 保留为旧式循环快捷键。
- Thinking 是模型输出行为，不等于 Effort。
- 会话内切换模型（`/model` 或模型选择器）在对话流留下“已切换模型”时间线标记，此后的轮次使用新模型；从其他模型切过来时，上一个模型的思考不会再出现在新模型的回复正文里。

### Agent Mode

- **AMA**：Space 统一使用自适应多 Agent 协作方式。SA 和 AMAW 已退出界面；旧默认值和会话侧设置在后续执行时迁移为 AMA，历史事实不变。

Workflow 只在显式 Workflow 强信号、`/workflow`、命名 Workflow 或 SDK 请求下开放，普通复杂任务、并行或审查等弱信号不会自动启动。`Alt+M` 不再切换形态；`/agent-mode sa` 提示使用 AMA。

### 子 Agent 与 mailbox 协调

- 模型侧 `wait_agent` 是 mailbox yield，只等待当前调用者范围内的 Agent 消息/完成、root 用户输入、中断或超时；它只返回小型唤醒确认，不携带整批进度或重复结果。
- Space 和 SDK 仍通过 Actor event snapshot/replay/long-poll 展示 progress、thinking 和 tool activity。普通进度不会唤醒父模型；`actorControlPlane` 仍是 v1，这是一项语义加固，不是新的 v2 capability。
- `list_agents` 用于读取有界 Actor 树状态；`agent_output` 只读取已知 Actor/Turn 的定向结果或 artifact，不能轮询它模拟等待。
- 在父 Agent 等待子 Agent 时发送的新提示仍是真实用户消息，会在下一安全边界交给当前 Agent并写入 transcript；每条队列消息只出队一次。未确认的 root completion 可在硬重启后恢复一次，同进程重建会按 child turnId 去重。
- 主 transcript 与 root live draft 只显示 root 的正文、thinking、工具和 Todo。Child 活动保留在 Agents/Workflow 专用面；子正文不应看起来像父 Agent 的回复。
- `get_goal`、`create_goal`、`update_goal` 保持完整常驻工具契约。Goal 必须由用户显式请求创建；完成仍需证据验证，blocked 仍要求连续三轮同类 blocker。

`/goal <目标> [--tokens N]` 使用共享 Host 保存目标（会话至少已有一条对话记录，空会话须先发送消息）；`/goal status` 显示 Host 的实际状态和累计用量，重启后保留。可用 `pause`、`resume`、`clear` 管理目标，完成与阻塞由 Host 管理。普通问题没有客户端等待时限；Quick Ask 也会等待真实执行终态，关闭窗口只停止界面观察。`/model default` 清除当前会话的模型覆盖，恢复会话后继续由 Host 解析默认模型。

## 10. 会话历史、Fork、Rewind 与 Compact

中断后，尚未保存的回复、思考和工具回执可从运行日志恢复展示，并标明中断；完整日志不会写回正式对话。继续任务时，SDK 会按需给模型补充临时恢复摘要，其中未确认的回复以引用形式标注，工具操作优先保留，模型需核实操作结果。

rc.14 会根据来源身份和压缩边界证据恢复可证明的旧历史。若较早历史无法确认，页面保留能够恢复的记录和提示，你仍可继续发送消息；原始记录保留，不按文字或时间猜测删除重复项。

| 操作    | 用途                   | 注意                                                            |
| ------- | ---------------------- | --------------------------------------------------------------- |
| Rename  | 给会话一个容易找的名字 | 标题由 Space 兼容层维护                                         |
| Fork    | 从当前分支派生新会话   | 源会话不变，新会话继承运行设置                                  |
| Rewind  | 回到较早的用户轮次     | 会先停止当前运行，再截断活动分支                                |
| Compact | 压缩长会话上下文       | UI 仍回放完整 append-order 历史                                 |
| Delete  | 删除会话               | 先确认没有其他 KodaX 进程占用；删除中会锁定行，成功后再收起移除 |

Compact 只缩减下一次模型请求使用的活动上下文，不等于删除完整历史。0.7.77 保留 compaction v3 的 durable-before-evict 语义：精确历史先写入 lineage/sidecar，再发布精简快照；精确 checkpoint/恢复指引、first-kept pointer 和压缩后附件位于同一活动 lineage，命令式手动压缩也会先从精确 flat Session history 对齐 lineage，旧的无后缀 checkpoint 仍能恢复。Space 通过有界 page/chunk/search 读取，历史搜索结果绑定具体 revision。旧版已经丢弃且从未保存的字节无法凭空恢复。

v0.1.46-alpha.8 的手动 `/compact` 会立即显示命令，等待回显及已在途的失败补写完成后再开始压缩，以避免同一会话的读写锁冲突。自动压缩仍由 Runtime 管理。beta.3 修复了凭据连接被替代后旧连接不退出的问题，Space 可通过现有重连流程恢复；回显持久化失败仍会显示原有提示。`Request timed out` 表示 Provider 请求超时，不能据此判断上下文超容或确定是网关故障，应结合端点状态排查。

v0.1.46-alpha.9 起使用 KodaX 0.7.96-beta.4：手动与自动压缩共用同一条摘要思考策略（与主 turn 的推理强度相互独立，默认在支持的模型上关闭摘要思考）；成功的压缩会记录有界的摘要请求指标与持久化提交耗时，Space 只在上下文量规的最近压缩信息中显示摘要请求次数——map/reduce 展开为多次摘要调用时可见，单次调用不显示。

0.1.47-rc.2 起，手动与自动压缩都在对话流的原位置留下时间线标记（见[界面地图](#5-界面地图)）：手动 `/compact` 显示压缩前后 Token，自动压缩显示“上下文已自动压缩”，以及“下一请求约 N tokens，已在发送前压缩为约 M”。自动压缩在每次模型请求前检查：加入最近一步的工具结果后，下一次请求一旦超过阈值，就在发出前压缩，所以 N 可能比阈值高出最后一步新增的内容，模型收到的是压缩后的上下文。旧版 KodaX 不提供压缩后的大小时只显示前半句。标记只说明边界，历史消息本身不会被删除或折叠。

v0.1.46-alpha.10 起使用 KodaX 0.7.96-beta.6：内置 deepseek 别名改走 DeepSeek 官方 Anthropic 兼容端点（api.deepseek.com/anthropic），默认模型为 `deepseek-flash`（DeepSeek-V4.1-Flash，1M 上下文、384000 最大输出、原生图片输入）；纯文本的 `deepseek-v4-pro` 仍可在 /model 中选择，视觉实验模型 `deepseek-v4-flash-vision-exp` 从目录移除（其图片能力并入 deepseek-flash）。恢复的会话历史重放到严格端点不再报 400：被打断的孤儿工具调用会以显式中断标记补答，而不是悄悄丢弃。Windows 沙箱 setup generation 升到 11，profile 与 SSH 依赖的 ACL 排除对齐 Codex 语义；公开能力版本不变。

v0.1.46-alpha.11 起使用 KodaX 0.7.96-rc.1 并把权限 authority 门禁升到 v6：Runtime 与直接 SDK 的文本写权限对齐，Auto 档经审查允许的工作区外写入会真实生效，Full Access 直写，被拒路径保持隔离，会话内切换权限模式立即生效。停止正在运行的会话时，一次停止只会取消该 owner 既有队列边界内的任务，之后发出的新任务不会被误停；结果未知时会保留原样重试入口（沿用原 Session/Run 标识），该行为自 rc.3 起保留至当前构建：SDK 会原子拒绝绑定已结束 Run 的首次停止请求，已接受的旧请求仍可原样重试，无需新增重放接口。rc.2 daemon 缺能力时曾只停止指定 Run；rc.3 已通过发布包会话队列取消验证，Space 现在要求对应能力并移除该降级。daemon 结构化错误位于 error.data 时，Space 也会正确识别过期首次请求。打包版真实执行、停止、重试与历史显示验收已通过，图片颜色识别仍有不一致样本。转录可靠性修复（FEATURE_275）：同一 Run 内 settle 一条输入不再误删同 Run 的其他输入，已绘制内容不会因为分页/淘汰竞争而消失。SDK 报 `identity_repair_invalid` 时保留可读历史；`local_execution` 失败显示结构化错误，不再误导用户去配置 Provider 或自动重试。

底部“上下文窗口”显示压缩影响的当前主 Agent 活动输入；“会话 Token 用量”是已经发生的根/子 Agent Provider 调用累计值，不会因 Compact 回退。两者的完整区别见[上下文窗口与会话 Token 用量](#52-上下文窗口与会话-token-用量)。

Space 与 KodaX CLI/REPL 共用 `~/.kodax/sessions/`。KodaX CLI 的 `-c`/auto-resume 会在最近 1000 个候选中跳过空 ACP 占位，只选择最近的非空会话；全部为空时不创建虚假的恢复结果，显式 session ID 始终优先。交互式恢复会在下一轮前恢复保存的 workspace runtime、messages、UI history、lineage、artifacts、extensions、title、tag 和 session identity。Space 左侧栏仍使用自己的显式项目/会话选择入口。如果 CLI 改写了正在显示的同一 session，Space 不保证实时文件级同步；切换会话或重启可重新读取。

Quick Ask 的临时 session 会尽力在关闭时清理。点击 Continue in Coder 后，由 Host 把同一个 Session 转为正式会话；确认成功后才切换页面并加入侧栏，保留原 ID、历史和附件。忙碌、冲突或断线时回答保留，可在状态恢复后重试同一操作。旧 Host 需先安全升级。

## 11. Task Dock 与常用 Popout

| 面板           | 主要用途                                   |
| -------------- | ------------------------------------------ |
| Plan           | 当前计划与进度                             |
| Diff / Changes | AI 修改和 Git working tree 差异            |
| Tasks / Agents | 子 Agent、markdown agents 和外部任务       |
| Workflow       | 多步骤 run、历史与保存的流程               |
| Preview        | PDF、DOCX、XLS/XLSX、代码和文本预览        |
| Terminal       | 当前项目下的真实 PTY 多标签终端            |
| MCP            | Server 状态、启停、工具、诊断、`.mcpb`     |
| Memory         | Coder 记忆笔记：确认 candidate、查看、忘掉 |
| Artifact       | 版本、复制、导出、迭代、独立窗口           |

Smart Popout Director 在首次出现 plan、diff 或 task 信号时自动打开一次对应面板。可在 Settings → Preferences 关闭。

v0.1.44 的 Task Dock 以当前 Run 的 live activity 为准：活跃 Agent/Workflow 不会因较旧的 canonical snapshot 消失，结束后也不会被旧状态继续占位。Runtime 的 repo-intelligence trace 会投影到 Repointel 状态芯片，供你确认索引/检索活动；它不创建第二份 Runtime 状态。

0.1.47-rc.2 起，KodaX 默认的 `auto` 仓库智能模式只提供基于 git 的工具（`repo_overview` / `changed_scope` / `changed_diff`）：许可证有效时，composer 上方的 Repointel 芯片显示绿点 “Git”，而不是 “idle”。语义索引、注入的模块/影响上下文和索引预热需要把 `repoIntelligenceMode` 设为 `full` 或 `light`，索引保存在 KodaX 配置目录的 `repo-intelligence/` 下，不再写入项目的 `.agent/` 目录；`/repointel` 与芯片弹窗会说明当前状态和开启方法。

Settings → Preferences → Terminal Shell 可选择 Space PTY 与 Coder 命令工具共同使用的
shell。Space 会从所选 shell 的登录环境解析 `PATH`，再剥离常见 `*_KEY`、`*_TOKEN`
变量；若 shell 不可用会显示诊断，不会静默换成另一个 shell。

## 12. Partner：从来源到可交付成果

Partner 适合把资料整理成可复核的工作成果。推荐流程：

```mermaid
flowchart LR
    S["添加 Sources"] --> K["建立/搜索 Knowledge Base"]
    K --> W["在 Conversation 描述目标"]
    W --> O["生成 Outputs / Artifact"]
    O --> C["Checkpoint + Diff"]
    C --> R{"接受结果?"}
    R -->|继续修改| W
    R -->|需要回退| B["Rollback checkpoint"]
    R -->|完成| E["导出或交付"]
```

Partner 已支持 Sources、KB、workspace-first Outputs、checkpointed writes、基础 Office/PDF 便利写入和本地 policy/audit。它不会自动获得 Coder 的全部工具，也不应被当成浏览器、邮件发送器或远程办公自动化平台。

本地文件提案会出现在左侧任务卡，点击可在详情区查看差异并应用或拒绝；应用前不会写入项目。详情区的“＋”还提供文件审核和交付历史入口。进入交付历史的“历史”页，可查看 checkpoint 差异并回滚；文件若已被后续修改，回滚会拒绝覆盖。主工作区保持现有任务卡与按需详情布局。

### 12.1 使用内置专家

`0.1.46-rc.2` 候选新增随 Space 分发的 Partner 插件库。安装包含本次改动的版本后，首次启动会安装并启用内置库，无需单独下载 `.space-extension`。正式发布状态见 [版本验收记录](releases/v0.1.46-beta.3-release-readiness.md)；稳定版 `v0.1.45` 不包含这一增量。

1. 切换到 **Partner**，从首页任务卡直接选择专家，或通过 **Plugins（插件）** 打开专家库选择。
2. 选择专家，说明目标并添加资料。专家的方法会用于当前 Partner 会话，继续使用 Space 中配置的模型。
3. 专家选择随会话保存；恢复会话后继续使用，也可主动切换或移除。专家被停用或方法不可用时，按界面提示处理，不把目录可见理解为任务已完成。

首页任务卡在专家选择成功后，用该场景提示词替换当前草稿（包括已编辑内容）；切换或重复点击不会叠加提示词，也不会自动发送。选择失败或上下文已切换时保留原草稿。

### 12.2 连接外部资料

若连接弹窗显示已连接，但会话校验报错且“去试试”不可用，可点击“重新检查会话连接”。恢复后继续使用原账号与已保存范围；若仍提示账号身份变化或授权失效，再按提示重新连接。重试不会自动发送消息或操作远端文档。

连接器目录提供已实现服务的入口；每个服务支持的读取、创建或修改范围不同，以连接器详情和当前可用操作为准。先连接自己的账号，再为当前会话选择允许使用的账号与资料范围。安装内置库不会自动登录、授权全部资料或授予远端写入权限。

需要本地运行组件的连接器，可在设置的扩展页面查看组件状态并按需安装或修复。组件安装和账号授权分开；未安装或下载失败不会阻止 Coder、Partner 启动。各组件支持的平台以界面实际状态为准。

Coder 和 Partner 的普通网页链接均由系统浏览器打开。本地文件继续使用现有文件查看器；Partner 已保存的资料快照、成果卡和审核记录仍在 Space 内查看。在线文档或表格的成果卡提供明确的外部打开操作，恢复历史不会自动弹出网页。

当前随包专家库可在专家和连接器管理之间直接切换。已安装的旧版库通过重新初始化页面兼容管理导航；请先保存页面中的编辑。此操作保留已安装的库、已保存专家和连接账号。

远端创建需要明确的任务意图和对应权限，修改已有资源仍遵循该操作的审核流程。连接成功、创建成功与内容回读验证是不同状态；以任务回执及验证结果为准。目录中的连接器尚未全部通过真实账号验收，受服务权限、网络和账号配置影响。Coder 直接复用 Partner 专家、会话绑定和连接器入口留待后续集成。

### 12.3 停用、卸载与升级

可以在插件管理中停用或卸载 Partner 库。Space 会记住该选择，重启不会重新启用或自动装回。已有同 ID 的手动安装包及其启停状态会保留，首次随包注册不会覆盖它。此次交付没有实现随 Space 自动替换已有插件版本的策略。

## 13. Artifact、Preview 与 Workspace 文件

三类对象不要混淆：

- **项目文件**：属于当前 workspace，由文件工具修改，通常在 Diff 中审阅。
- **Artifact**：由 Space 管理的独立生成物，有自己的版本、复制和导出行为。
- **Partner Output**：面向知识工作的 workspace-first 交付物，可带 checkpoint/diff/rollback。

在 Partner 对话中打开产物后，预览占满右侧标签页扣除工具栏后的可用空间。长报告在预览内部滚动；调整窗口大小、切换标签或版本后，预览区域随面板调整。

Coder 的“成果”视图除 Artifact 外，还列出“本会话运行期间变化的文件”：本会话各次运行期间在项目里新建或修改的文件，包括脚本生成或改写的文件（例如用 Python 重新生成的 `.pptx`），每项标注“新建”或“已修改”。在选择框中选中文件即可就地预览，工具栏提供“用系统默认应用打开”和“在文件管理器中显示”。没有 Artifact 时默认显示最近变化的文件。列表来自 Space 在每次运行开始和结束时对项目文件（忽略 `.git`、`node_modules` 和 `.gitignore` 中的路径）的比对，所以同一项目中其他会话、编辑器或构建在运行期间产生的改动也会出现；已删除的文件不列出。项目文件过多（超过 2 万个）时会提示列表可能不完整。只记录本功能上线后的运行，删除会话时一并删除其记录；Partner 会话不使用这份列表。

Coder 对话中的 Artifact 卡片可单击打开目标成果；右侧栏折叠时，同一次点击会展开侧栏并选中该成果。关闭侧栏后可再次单击打开，切换会话或项目不会重新打开旧上下文的待处理目标。

interactive HTML 在沙箱中预览；React artifact 当前不是 LiveCanvas。Office writer 提供的是可靠基础文件，不承诺品牌模板级排版。

文件查看器无法显示某个文件时（超过大小上限、无法读取、解析失败，或视频编码不受支持），会说明原因并提供“用系统默认应用打开”。只有位于已登记项目或 KodaX / Space 数据目录内、扩展名属于文档与媒体白名单的常规文件才能这样打开；可执行文件、快捷方式、脚本、HTML/SVG 和可启用宏的 Office 类型会被拒绝。

Artifact 工具可以审阅 GIF、动态 WebP 和 MP4 / MOV / WebM 视频（按时间点取帧，不算连续播放）。视频需要本机安装 ffmpeg；Space 只从固定安装位置查找（Windows 为 winget、Chocolatey、Scoop 或 `Program Files\ffmpeg\bin`，macOS 为 Homebrew，Linux 为 `/usr/bin` 或 `/usr/local/bin`），没有 ffmpeg 时视频保持未验证。

## 14. Workflow、Memory、MCP、Skills 与 External Agents

### Workflow

Workflow 是用户显式启动的单次多步骤功能。个人 workflow 与 SDK 一致，从 Agent home 读取（设置了 `KODAX_HOME` 时位于其中），不再列出 `~/.kodax/workflows`。使用 `/workflow create <需求>` 或选择已有定义启动；Task Dock 和 Workflow 执行面显示当前会话的进度，支持 pause/resume/stop。最终回复由执行 Host 保存进会话，结果中的交付物引用保留；断开窗口不等于停止。界面不再提供保存、修改、改名、删除、清理或重跑历史的管理操作，旧定义和历史结果保留。Host 负责终态持久化及安全收尾，Space 不直接清理其运行目录。

### Memory 笔记

KodaX 的记忆是一条条笔记，每条是一个 markdown 文件，分 user（所有项目）与 project（本项目）两个范围，类型有 user、feedback、project、reference、procedure。Run 只读入 active 笔记：系统提示里有简短索引，agent 用 `memory` 工具读写正文。

笔记来自两处：你在对话里让 agent“记住 / 更正 / 忘掉”某事；每次 Run 结束后的后台反思。反思会保存你陈述或纠正过的事，把推断出的笔记作为 candidate 留待确认，并归档过时的推断笔记。学到的做法也保存为 procedure 笔记，不再自动生成 Skill。

Memory 面板是 Coder-only 界面，需要当前有 Coder session：

- 待确认：candidate 与 disputed 笔记。确认后变为 active，之后的 Run 才会读入；忘掉则删除该笔记。
- 笔记：全部笔记。选中一条可查看描述、原因（why）、核验方式（check）、正文和被读取次数，也可在文件夹中显示笔记文件。

确认和忘掉都针对你看到的那一版；笔记在此期间被改动时操作会被拒绝，刷新后再试。`/memory [list|candidates|show|approve|forget|open|help]` 提供同样的操作；两个范围有同名笔记时写成 `project:<id>` 或 `user:<id>`。新建或修改笔记请直接在对话里告诉 agent。

Partner Knowledge Base 与 Coder Memory 是两套不同职责，不能互相替代。

### MCP 与 `.mcpb`

MCP 面板展示 server 状态、命令/URL、start/stop、工具、日志/诊断和扩展卸载。Coder 工具目录与 reload 会同步 Runtime；server 进程、状态和日志仍由 Space MCP Manager 负责，不会启动第二套桌面 manager。只安装可信来源的扩展。

Coder 和 Partner 调用 MCP 工具（`mcp_call`）的权限规则相同：server 把工具声明为只读（`readOnlyHint`，且未声明 destructive）时，Plan 和“接受编辑”模式下直接执行；其他工具在“接受编辑”模式下需要确认，Plan 模式下不执行。对某个 MCP 工具选择“始终允许”后，这个工具今后的调用都不再询问，不论参数。server 配置可用 `enabledTools` / `disabledTools` 按工具名限制暴露的工具；`.mcpb` 扩展升级时会保留这两项。MCP 调用默认 300 秒超时，server 有进展时重新计时；停止 Run 会同时取消正在进行的 MCP 调用。显式配置的 `requestTimeoutMs` 仍然生效。

当前 SDK 将集成配置从核心 `config.json` 分离，并为独立配置增加
last-known-good 恢复、revisioned reload、watcher 状态和有界诊断：

| 范围              | 规范路径                                 | 格式与 Space 行为                                                                                             |
| ----------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 用户 MCP          | `~/.kodax/integrations/mcp.json`         | `{ "version": 1, "servers": { ... } }`；CLI/SDK/Space 共用                                                    |
| 项目 MCP          | `<project>/.kodax/integrations/mcp.json` | Space 项目兼容层；同名项目 server 覆盖用户 server                                                             |
| 受管理 Extensions | `~/.kodax/integrations/extensions.json`  | `{ "version": 1, "paths": [ ... ] }`；默认只发现，设置 `KODAX_SPACE_ENABLE_SDK_EXTENSIONS=1` 后才加载可信代码 |
| Runtime A2A       | `~/.kodax/integrations/a2a.json`         | 独立版本化文档，由 KodaX Runtime 持有                                                                         |

Settings → Runtime 会显示 MCP、A2A、Extensions 各自的规范路径、来源、revision、
watcher、最近 reload 和诊断状态。`Dedicated integration file` 表示已读取新文件；
`Legacy config.json compatibility fallback` 表示仍在只读使用旧
`config.json#mcpServers`；`No file` 表示空默认值。旧 `config.json#extensions`
同样只作迁移回退。只要 SDK 计划发现可迁移条目，这里还会显示 MCP/Extension 的
条目数、目标路径、潜在密钥警告和“迁移集成配置”按钮。

应用内按钮直接调用 KodaX SDK 的 `planLegacyIntegrationMigration()` 与 `migrateLegacyIntegrationConfig()`：只创建缺失的独立文件，不覆盖已有目标，默认保留 `config.json` 旧字段，并在成功后重载 MCP。命令行也可先运行 `kodax integrations migrate` 预览计划，再运行 `kodax integrations migrate --apply` 创建独立文件。只有确认新文件有效后才运行 `kodax integrations migrate --apply --cleanup-legacy` 显式清理旧字段。A2A 没有旧 `config.json` 迁移源，始终以 `integrations/a2a.json` 为权威配置。`.mcpb` 安装/卸载通过 SDK MCP CRUD 写入新的 `integrations/mcp.json`。

如果某个独立 integration 文件无效，Runtime 会继续使用 last-known-good 配置并返回
有界诊断；Space 会指明应检查的规范路径，不会删除、重写或静默重置用户配置。Space
会自动刷新 daemon watcher 的健康状态，修复被点名文件后通常会在数秒内恢复 healthy，
无需重启 Coder。自 SDK beta.13 起，自动刷新每 2 秒走 Host 的轻量健康查询，不再触发完整
管理预检；旧 Host 只在连接时读取一次，Host 重启后恢复自动刷新。若迁移期间发现 revision 已被其他客户端更新，Space 会要求 reload 后
重试，不会覆盖新数据；inbound A2A authentication/authority 变化仍可能要求安全重启
Runtime owner。KodaX 0.7.97-rc.7 起，A2A 服务不再决定 Host 能否启动：端口被占用、任务库被另一个服务占用或无法读取、Agent 绑定损坏时，助手照常启动，A2A 一行显示原因和修复方法；Host 在 30 秒、60 秒、120 秒后重试，之后每 5 分钟重试一次，改动 `a2a.json` 后立即重试。

共享 Coder 中，AI 使用只读 Host Tool `space_manual` 回答 Space 操作问题；内建 `kodax_manual` 继续说明 SDK/CLI 机制，不被 Space 覆盖。Partner 同样通过共享 Host 的 Space 工具读取组合主题。Space 以当前安装 SDK 的 `KODAX_UNDERLYING_CAPABILITY_TOPICS` 为基线；若 Space 覆盖同名主题，会把准确的 SDK 原始正文、aliases 和 sources 与桌面操作说明动态合成。这样 Provider、custom Provider、配置、权限、工具、Skills、Extensions、MCP、A2A、仓库智能、Sessions、压缩和 SDK 等原始有价值内容不会因白标说明而丢失。

### Skills 与 Markdown Agents

- 用户 Skill：`~/.kodax/skills/`
- 项目 Skill：`<project>/.kodax/skills/`
- 安装：设置 → 技能，在对应目录下点“打开文件夹”（目录不存在时自动创建），把包含 `SKILL.md` 的技能文件夹复制进去即可，无需重启；也可点“从文件夹安装…”或“从 ZIP 安装…”（选择框从“下载”目录开始），由 Space 校验 `SKILL.md` 和名称后安装，拷错层级或名称不合法会直接报错。
- Space builtin：安装包自带 `frontend-slides`、`feishu-office-suite`、partner-\* 与通用办公/写作类 Skill，应用启动时自动注册，无需复制到用户目录。
- 在 `/` 补全中调用；重名时使用 `/skill:<name>`。
- 每个请求只能激活一个显式 Skill；包含多个已注册 Skill 引用时，Space 会在内容展开、Hook 和任务启动前拒绝，并保留原输入供用户修改。
- 用户/项目 Skill 可按 KodaX 的发现优先级覆盖同名 builtin；覆盖只影响当前发现结果，不会改写安装包内文件。
- builtin 表示 skill 本体随应用提供，不表示所有可选工具都被嵌入。部分 builtin 的扩展流程仍可能需要 Node/Python package、Playwright 浏览器、`ffmpeg`、POSIX-compatible shell 或 API 凭据；不使用这些流程时无需准备。
- 本机可能存在的 `pdf`、`pptx`、`xlsx`、`docx` skill 不随 Space 分发，因为当前来源许可证禁止复制、修改或再分发。Space 仍可预览这些文件格式；这与是否打包同名 skill 是两件事。
- `AGENTS.md` 与 markdown agents 提供项目规则和角色，Agent picker 用 `@agent-name` 插入。
- SDK beta.4 继续将 `~/.kodax/rules/*.md` 和 `<project>/.kodax/rules/*.md` 的 Markdown 片段注入 Host 提示词，规则请在编辑器中修改。Agents → Context 只加载 `AGENTS.md`，并按原路径编辑全局、项目根或 `<project>/.kodax/AGENTS.md`；创建入口不会覆盖已加载的项目根文件，其他来源没有内联写入权限。

### External Agents

Settings → Runtime → External Agents 同时展示 Space Reference Agent 与 Runtime 配置的 External Agent。Reference 项可创建、编辑、启停和删除；Runtime 项由 daemon 的版本化配置持有，Space 只做发现、预检和任务操作。Coder 对 Runtime 项使用统一 Actor/Turn 路径，Task Dock 可查看事件、回复 `input-required`、取消或 reconcile；模型协调走 mailbox，UI 进度走 Actor telemetry，两者不混用。Reference 任务继续使用本地合规执行器。MCP Tasks 和 governed HTTP 仍不是通用产品承诺。

历史持久 Session 没有任何 External Agent task 时，Task Dock 显示正常空态，不把 `session_not_found` 当成主 Run 失败。真正的读取失败会显示不含底层技术细节的可恢复错误与“重试”；已有任务卡仍保留进度、审计、取消和输入操作。

## 15. Quick Ask、Handoff 与 CLI 连续性

- `Ctrl/Cmd+K` 打开 Quick Ask。
- `Ctrl/Cmd+Shift+P` 打开命令面板，两者不是同一个功能。
- Quick Ask 需要项目上下文，当前使用临时 Plan session。Continue in Coder 经 Host 确认后保留原会话继续工作；失败时回答保留在 Quick Ask。
- Handoff inbox 读取 `~/.kodax/handoffs/*.json`；Accept 前会验证目标 session，Dismiss 会移除 descriptor。
- 当前 Space 已实现 handoff receiver；CLI writer 是否可用取决于 KodaX 的公开契约。

## 16. 常用 Slash 命令

以应用内 `/help` 为最终准确信息。高频命令：

| 命令                                        | 作用                          |
| ------------------------------------------- | ----------------------------- |
| `/mode`                                     | 查看或切换权限模式            |
| `/provider`、`/model`                       | 切换 Provider/Model           |
| `/reasoning`、`/thinking`                   | 调整 Effort/Thinking          |
| `/agent-mode`                               | 查看或使用 AMA                |
| `/workflow`                                 | 启动或查看 Workflow           |
| `/compact`                                  | 立即压缩当前持久会话上下文    |
| `/tree`、`/history`                         | 查看 lineage 或用户消息历史   |
| `/fork`、`/rewind`                          | 派生或回退会话                |
| `/memory`、`/skills`、`/mcp`、`/extensions` | 打开对应能力入口              |
| `/doctor`、`/status`、`/repointel`          | 诊断 Provider、会话与仓库智能 |
| `/review`                                   | 插入评审模板和当前未提交 Diff |

## 17. 快捷键速查

`Mod` 表示 macOS 的 `Cmd`、Windows/Linux 的 `Ctrl`。

| 快捷键                    | 作用                |
| ------------------------- | ------------------- |
| `Mod+K`                   | Quick Ask           |
| `Mod+Shift+P`             | 命令面板            |
| `Mod+N`                   | 新建会话            |
| `Mod+O`                   | 打开文件夹          |
| `Mod+,`                   | Settings            |
| `Shift+Tab`               | 循环权限模式        |
| `Ctrl+M`                  | 权限模式选择器      |
| `Ctrl+I`                  | 模型与推理选择器    |
| `Ctrl+Shift+E`            | Reasoning Effort    |
| `Alt+M`                   | Agent Mode          |
| `Mod+F`                   | Transcript 搜索     |
| `Ctrl+Shift+O`            | Transcript 视图菜单 |
| `Ctrl+\`                  | Coder 专注模式      |
| `Ctrl+Shift+V`            | Preview             |
| `Ctrl+Shift+D`            | Diff                |
| Ctrl + 反引号（`）        | Terminal            |
| `Ctrl+Shift+T`            | 循环主题            |
| `Ctrl+滚轮`、`Ctrl+=/-/0` | 全局缩放            |
| `?`                       | 帮助                |

Preview、Diff 和 Terminal 的快捷键在工作面可交互且焦点不在输入框、文本框或可编辑区域时生效；也可从顶部“活动视图”菜单打开，Diff 还可从变更列表打开。

## 18. 数据、安全与隐私

```mermaid
flowchart TD
    Session["~/.kodax/sessions"] --> K["KodaX session truth"]
    Config["~/.kodax/config.json<br/>核心配置"] --> K
    Integrations["~/.kodax/integrations<br/>MCP / Extensions / A2A"] --> K
    Skills["~/.kodax/skills + project .kodax"] --> K
    Runtime["~/.kodax/runtime"] --> Events["Shared Runtime daemon state / run-event journal"]
    Space["~/.kodax/space"] --> UI["Space projects/preferences/metadata"]
    Auth["auth.json / 权限受限的凭证文件"] --> Secret["Provider credentials"]
```

说明：默认 profile 根是 `~/.kodax`；因此 0.1.33 shared daemon 的 Runtime 状态/journal 实际默认位置是 `~/.kodax/runtime`。自定义数据位置时路径随数据根移动（已弃用的 `KODAX_PROFILE_DIR` 等价于 `KODAX_HOME`，将在下一版本移除）。0.1.31 embedded Runtime 可能留下历史的 `~/.kodax/.kodax/runtime`，0.1.32 起不再把它作为当前 daemon 真理源。

### 更换数据位置

在 设置 → 常规 → 数据位置 查看 Space 当前使用的位置及其来源。优先级：测试模式 > 此处的设置 > 环境变量 `KODAX_HOME` > `~/.kodax`。设置只影响 Space；KodaX CLI 继续使用自己的位置，因此两者不再共享会话（Space 内置终端中的 CLI 除外，它继承 Space 的位置）。

1. 点“更换位置…”，选择空目录或已有 KodaX 数据目录。网络位置、当前位置的子目录或父目录、含其他文件的目录会被拒绝。
2. 选择空目录时可勾选“复制当前数据”。复制不修改原位置，文件中的旧绝对路径会改写到新位置；客户端身份等按位置独立的数据不复制。此版本若显示无法复制，只能不复制直接切换。
3. 确认“保存并重启”。Space 会先安全停止后台服务；如果 CLI 等其他 KodaX 客户端仍连接当前数据或仍有任务运行，会提示并且什么都不改。
4. 原位置的数据始终保留，“恢复默认位置”可随时切回。

设置的位置不可用（例如移动硬盘未插）时，启动会提示并临时使用下一优先级的位置，不会自动新建目录；重新连接后重启即可恢复。Linux 上 Partner 连接器密钥保存在系统 keyring，Space 的本机加密密钥由系统保管，二者不随数据位置移动，切换后可能需要重新授权。

- Renderer 不直接执行 LLM、文件工具或 shell。
- Renderer 不读回已保存的 Key，普通 IPC 列表、日志和错误消息不包含 Key。
- 旧 Space Key 迁移保留原应用账号和旧加密副本；CLI 已有不同 Key 时不会互相覆盖。只有显式“采用共享凭证”或“发布为共享凭证”才改变来源；来源不可用或已删除时不会静默换号。
- 上下文构成 IPC 只包含分类 Token 数；Prompt cache 诊断只包含哈希、计数、模型/Provider 和 Provider usage，不包含提示词、消息或工具正文。
- 系统文件管理器定位只允许已登记项目、KodaX 数据目录和 Space 数据目录；授权范围外、文件不存在和系统定位失败会显示不同提示，但不会借此开放任意路径探测。
- “用系统默认应用打开”沿用同一目录范围，并且只放行常规文件和固定的文档/媒体扩展名；可执行文件、快捷方式、脚本、HTML/SVG 与可启用宏的 Office 类型不会交给系统打开。
- Terminal 会剥离常见 `*_KEY`、`*_TOKEN` 环境变量。
- 第三方 Provider 会收到你实际提交给模型的内容；敏感代码仍应遵循组织政策。
- Worker isolation 不是 OS sandbox；本版本的 Coder 由独立 shared daemon 持有，Partner 同样由共享 Host 持有。

## 19. 常见问题

本地 Coder 服务负责会话、模型调用和工具执行。它随应用本地启动，不要求连接公网、配置 Provider 或安装扩展；没有 `extensions` 目录是正常情况。离线环境可先打开设置，再配置可达的内网模型地址、协议、模型名和所需凭据。模型不可达或未配置应在模型调用时提示，不应导致本地服务启动失败。

启动或重连期间，任务摘要显示服务当前状态；只有服务可用时才显示“就绪”。临时启动失败先自动重试三次；仍失败时显示失败原因和“重试启动”，同时转入慢速后台重试（30 秒、1、2、4 分钟，之后每 5 分钟），环境恢复后无需重开 Space；点击“重试启动”会清零计数并立即重来，无需删除运行目录。Windows 宿主侧的 Job 验证、进程辅助与启动由安装目录里经哈希校验的 `kodax-windows-sandbox.exe` 直接执行，不再向 `%LOCALAPPDATA%` 复制宿主副本；仅开启命令沙箱时才会在 `%LOCALAPPDATA%\KodaXNativeArtifactsV3` 准备受保护副本。原生安全组件或缓存失败（安装目录缺文件、缓存写入被拒、缓存路径不支持或文件写完后被移除）均不会自动重试，横幅会按具体原因提示在安全软件中信任安装目录 / `%LOCALAPPDATA%`、恢复或重装、或检查本地 NTFS/ReFS 分区与目录链接，处理后点击“重试启动”。同样的错误也可能出现在工具调用的结果里（服务已启动，但缓存目录仍不可写），按同样方法处理后重试该任务。重试会先处理上次启动遗留的清理，不能确认旧进程退出时不会创建竞争进程。持续失败请通过设置 → 诊断导出 ZIP：包含 Space 日志、Runtime 的 bootstrap/daemon 日志、实际安装 SDK 版本，以及各日志缺失、不可读、截断的原因；即使服务未启动也能导出。不要清空 `.kodax/runtime` 来跳过所有权或恢复检查；如需重启系统，请先导出诊断并记录进程列表。

| 问题                        | 建议检查                                                                                                                                                                                                |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Provider 显示 No key        | Settings → Providers，检查已选来源、auth.json 权限、环境变量名及迁移状态；明确重试原凭证或选择新来源，不静默切换账号                                                                                    |
| Test connection 失败        | Base URL、协议、模型名、网络代理、服务端鉴权                                                                                                                                                            |
| AI 看不到文件               | 是否已打开正确项目、路径是否在 workspace、是否正确使用 `@path`                                                                                                                                          |
| 为什么一直弹权限            | 当前 Mode、工具风险、Allow always 的 scope、项目是否可信                                                                                                                                                |
| 停止后仍看到旧输出          | 等待取消终态；若持续出现，记录 session、时间和日志报告问题                                                                                                                                              |
| 排队气泡一直不消失          | 核对 transcript 是否已有对应用户消息或“未送达”状态；记录 session/run/inputId                                                                                                                            |
| 子 Agent 进度反复唤醒父模型 | 普通 progress 不应结束 `wait_agent`；记录 actorPath/turnId 和 Runtime 日志                                                                                                                              |
| 子 Agent 正文混入父回复     | 检查 Agents/Workflow 活动面；主 transcript 只应显示 root 内容                                                                                                                                           |
| 上下文百分比与 1M 对不上    | 百分比按当前自动压缩阈值计算；弹窗中的模型最大上下文与阈值是两个独立事实                                                                                                                                |
| 上下文构成为空              | 先完成一次模型请求；只有收到当前 Provider/Model 的根上下文诊断后才显示分类                                                                                                                              |
| 会话 Token 与上下文不同     | 正常：会话用量累计根/子 Agent 的全部物理调用，上下文窗口只看当前主 Agent 活动输入                                                                                                                       |
| 历史看起来不完整            | 重开 session；检查是否 compact/rewind；确认 CLI 是否同时改写                                                                                                                                            |
| 文件存在但无法定位          | 若提示“不在 KodaX 已授权目录”，请打开正确项目或先把文件纳入受支持的项目/Delivery 边界；不要把它当成文件丢失                                                                                             |
| PowerShell 方括号路径被确认 | `-Path` 的 `[]` 是通配符；精确文件名改用 `-LiteralPath`/`-PSPath`                                                                                                                                       |
| CLI 自动恢复到了空会话      | 新版会跳过空 ACP 占位；核对实际包 SHA256、版本和是否仍有旧进程                                                                                                                                          |
| 普通 query 会闪出多个 cmd   | 0.7.77 保留非交互子进程隐藏；若仍出现，请记录 Space/KodaX 版本、进程名和触发操作，按回归问题报告                                                                                                        |
| MCP 工具不可见              | MCP 面板 Refresh/Reload、server 状态、PATH、`integrations/mcp.json` 来源和 diagnostics                                                                                                                  |
| 旧 MCP/Extension 配置未生效 | Settings → Runtime 查看 SDK 迁移计划并点击“迁移集成配置”；也可用 CLI dry-run/`--apply` 迁移                                                                                                             |
| 集成配置校验失败            | 只修复错误点名的 `integrations/*.json`；不要删除整个目录，修复后 reload 或安全重启 Runtime owner                                                                                                        |
| Daemon 模式无法使用         | 查看 Runtime 诊断并修复后重试；保留原任务身份，尊重其他客户端与所有权保护                                                                                                                               |
| 关闭按钮行为不符合预期      | Settings → Preferences → Close button behavior；退出仅清理本客户端工作；共享 daemon 可为其他客户端保留，失败时 Space 会恢复界面                                                                         |
| 完整退出长时间进行中        | Windows 可从托盘重开查看同一条已用时；普通成功退出不弹通知，失败会恢复窗口并显示诊断                                                                                                                    |
| 启动被 Windows ACL 阻断     | 先按阻断页重启；仍失败时打开诊断目录并提交脱敏日志，不要删锁、手工改 ACL、触发 Setup 或 UAC                                                                                                             |
| 原生数字角标没有清除        | 打开对应 Session；未读结果会清除，权限/AskUser 必须实际解决或取消；部分 Linux 桌面不支持数字角标                                                                                                        |
| macOS/Linux 留下 daemon     | 先用 `kodax host stop --timeout-ms 10000 --json`（更早的 CLI 用 `kodax daemon stop`，0.7.97-beta.5 及更早再加 `--profile coder`）；无法确认时保留恢复票据，按完整退出指引处理；不要按缓存 PID/PGID 强杀 |
| Terminal 找不到命令         | Settings → Preferences → Terminal Shell；确认所选 shell 的登录环境包含该命令                                                                                                                            |
| Partner 没有浏览器/邮件发送 | 通用浏览器未提供；服务操作需在连接组件中核对支持能力与账号授权                                                                                                                                          |
| External Agent 不可选       | Reference 注册需 enabled 且 preflight 通过；A2A 还需显式配置及 daemon 能力协商                                                                                                                          |
| External Agent 任务区报错   | 无历史任务应显示空态；真正读取失败可点“重试”，主 Run 结果不因此变成失败                                                                                                                                 |
| Quick Ask 不能打开          | 先打开项目；使用 `Mod+K`，不要与命令面板混淆                                                                                                                                                            |
| 语言切换后仍有英文          | 模型输出、工具日志、文件内容和第三方数据不会被强制翻译                                                                                                                                                  |
| UI 白屏或状态异常           | 记录版本、打开 DevTools、查看 `~/.kodax/space/logs`，不要直接删除整个 `~/.kodax`                                                                                                                        |

## 20. 当前限制与诚实边界

- 当前构建默认让 Coder 连接同一数据目录内的共享本地 Host；Partner 同样连接共享 Host，Space 以 lease 提供知识、连接器和交付工具；专家默认方法及排队绑定仍有候选接缝待验收。
- KodaX 不再自动学习 Skill，Task Dock 不再有 Learned Skills 分区，`/learn` 已移除；之前已批准的学到的 Skill 由 Host 一次性转为用户 Skill。桌面端仍未提供完整 Memory Episodes/Activity/纠正/清除界面。
- `daemonOrphanExit:1` 只证明当前 daemon host 启用了 orphan idle-exit，不证明异步 host cleanup 失败后一定重试成功；正式包 macOS/Linux process-level 验收和上游 cleanup retry/verification 缺口继续由 Issue 133 跟踪。
- 当前 sandboxRuntime v11、已打包 helper 与显式 setup/readiness UI 提供受支持命令的隔离；Runtime Shell 在 sandbox 不可用时使用普通权限策略，且不会重放可能已启动的命令。普通权限执行仍取得同一 filesystem-effect fence。其边界未覆盖全部文档 staging、凭据与 native-resource 访问，不能视为整个应用的跨平台 OS 隔离。
- Partner 已提供插件专家库和需单独授权的连接组件。每项服务的读写能力以组件详情和实际授权为准，目录中的服务尚未全部通过真实账号验收；通用浏览器、远程任务、桌面电脑控制和自动化尚未提供。
- External Agent 的本地 Reference Executor 可用；Coder daemon 的 A2A 取决于显式配置与能力协商，MCP Tasks/governed HTTP 尚未作为通用能力开放。
- Quick Ask 不是完全无 session side query。
- React artifact 不是可交互 LiveCanvas。
- Office/PDF writer 是基础可靠输出，不是品牌模板级设计系统。
- Settings → Diagnostics 已提供脱敏诊断导出及诊断目录入口。诊断包包含运行状态、会话生命周期元数据和有界日志，不主动导出 Prompt、对话正文或工具载荷；导出后仍应检查日志中可能由第三方写入的内容。软件更新位于 Settings → Preferences → 软件更新。启动不检查、不下载，退出也不自动安装。先点“检查更新”，确认候选版本后点“下载更新”并确认；下载完成后另行确认“重启并安装”。Windows 上点“重启并安装”前，请先退出其他正在运行的 KodaX（例如共享同一 Host 的 `kodax` 命令行）：运行中的 Host 会占用安装目录里的 `kodax-windows-sandbox.exe`，而 Windows 不替换正在运行的程序。正式版只接收正式版本，预发布版只接收同通道或正式版本，不自动降级。Windows/Linux 的受支持安装方式使用该流程；当前未签名 macOS 构建仍需从 Releases 手动下载。源码与 win-unpacked 构建不等于已发布版本。
- KodaX 0.7.77 保留 Runtime Worker 可达的非交互 Windows 子进程隐藏；显式 editor、terminal 与 PTY 交互保持不变。若普通 Coder query 仍闪出 `cmd.exe`/console 窗口，请记录 Space/KodaX 版本、触发操作与进程名并作为回归报告。

- Kimi Code 订阅默认使用直连 `k3-256k`（256K context），K3 推理默认档为 `high`；模型选择器仍保留 `k3`（1M）、`kimi-for-coding`（K2.7 Code）和 `kimi-for-coding-highspeed`。Space 从 SDK provider catalog 读取这些模型，不在本地改写 wire model。

- MiniMax Coding 可选 `MiniMax-M3.1-Flash`（默认）与 `MiniMax-M4`（1M 上下文，支持图片输入；KodaX 0.7.97-rc.10 起）。`MiniMax-M3`、`MiniMax-M2.7` 和 `MiniMax-M2.7-highspeed` 已不在目录中：会话或 `config.json` 仍指定它们时，请在模型选择器中改选 M4 或 M3.1-Flash。

## 21. 获取帮助与反馈

点击右上角版本与企业版/社区版徽标可查看“运行时诊断”。面板显示当前 Space 构建、已加载 SDK 与许可证状态，并在打开和 Runtime 连接变化时刷新；也可手动刷新。能力说明跟随界面语言，“部分支持”保留实际产品边界，不等于启动失败。“技术详情”保留 SDK 声明依赖、诊断信息版本、平台及各项原始诊断；Memory policy 是策略标识，不是 SDK 包版本。查看面板不会执行沙箱设置或启动任务。

提交问题时尽量提供：

1. Space 与 KodaX 版本；
2. 操作系统和安装方式；
3. Coder/Partner/Quick Ask 与 session 状态；
4. 可重复的步骤；
5. 脱敏后的日志、错误和截图；
6. 设置 → 常规 → 数据位置 显示的位置与来源，是否设置 `KODAX_HOME`、`KODAX_PROFILE_DIR` 或 Runtime rollback 环境变量。

普通问题可使用 GitHub Issues。安全漏洞、凭据泄露或未公开数据请不要提交公开 Issue，应通过私密渠道联系维护者。

更多入口：

- [文档中心](README.md)
- [开发与运行指南](USAGE.md)
- [能力台账](KODAX_CAPABILITY_LEDGER.md)
- [当前路线图](FEATURE_LIST.md)
- [v0.1.31 人工测试指导](test-guides/FEATURE_116_v0.1.31_TEST_GUIDE.md)
