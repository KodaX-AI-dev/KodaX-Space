# Anthropic 开源的 knowledge-wiki 做了什么，Space 的 F154 是否值得借鉴改进？

> 基线快照：上游基线为 [`anthropics/claude-quickstarts`](https://github.com/anthropics/claude-quickstarts) 提交 `4a4224bdf0e9cfb3332167b69c90457403813625`（2026-11-06，`managed-agents/knowledge-wiki`）；本地基线为 `KodaX-Space-next-dev` 提交 `7d065437` 及其当前工作区中的 [F154 设计稿](../features/v0.2.6.md)（2026-11-30 第 1–4 轮已定稿，Plan 阶段尚未开始）。本文只引用上述两处一手源码与文档，不采用二手转述。

TL;DR：Anthropic 开源的是 `anthropics/claude-quickstarts` 下的 `managed-agents/knowledge-wiki`（2026-11-06，PR #534）。它和 Space **F154（`v0.2.6`）** 共享“纯 Markdown + 零向量库 + 标准文件工具”底座，但**二者初衷根本不同**：Anthropic 做的是面向机器高频查询的**只读机构数据室编译器**（人类基本不直接读写，靠强刚性 schema 换 1/15 查询成本）；Space F154 做的是**人机共读共写、极简开放、兼容中文与 Obsidian 库的本地活知识库**（并为此刻意砍掉了 F125–F128 的重治理体系）。回归 F154 初衷审视，Anthropic 多数刚性格式/标签/Lint 规则**反而不应照搬**；真正值得吸收且不破坏极简定位的只有 **4 件事**：（1）修正 Q25 维护会话的上下文轮转以避开长上下文成本陡坡与腐化；（2）把通用写作/防污染/防注入/按需阅读原则以自然语言沉淀进内置 `wiki` Skill，让每库 `schema.md` 保持极薄可共进化；（3）Q26 确定性 Lint 保持克制，仅补 `index.md` 双向漏登检查，不加会误伤中文/Obsidian 库的刚性规则；（4）在 Plan 阶段明确 PDF/Office 二进制资料进 `raw/` 后的读取路径。[Anthropic README][kw-readme] [F154 设计稿][f154-doc] [PRD §2.3][local-prd]

---

## 1. Anthropic `knowledge-wiki` 的一手技术拆解

### 1.1 定位与核心流程

- **仓库与定位**：位于 `anthropics/claude-quickstarts` 的 `managed-agents/knowledge-wiki`，目标场景是**变化缓慢但会被高频反复查询的文档库**（示例为 2024 年 Permira 私有化 Squarespace 的 SEC EDGAR 财报与交易文件数据室）。其核心思路是“读一次、查多次”（Read once, query many），将原始文档离线蒸馏进 Claude Managed Agents 的版本化 Memory Store，解决传统 RAG 每次重头检索且难以做跨文档综合/口径辨析/矛盾发现的问题。[README L3–L13][kw-readme] [Notebook L10–L12, L47–L51][kw-nb]
- **客户端预处理与分批**：上传前由 Python `normalize_any()` 按类型将 `.txt/.md/.docx/.pdf/.xlsx/.pptx/.eml` 转为带 `[SOURCE: ...]` 来源头的文本（其中 PDF 走 Claude Messages API 原生文档块以保留表格和扫描件；不支持的类型直接报错而非静默跳过），再由 `batch_documents()` 按 `120,000` 字符打包/拆分为 `.partN.txt`（保留 `part n of N` 头），通过 Files API 上传并只读挂载到 `/mnt/session/uploads/corpus/batch-NN/`。[utilities.py L2003–L2153][kw-util] [Notebook L235–L280, L614–L665][kw-nb]
- **单会话 4 阶段 Dynamic Workflow**：由 1 个 Lead 编排者（`wiki-builder`，Sonnet 5.5，仅持 `read`/`glob`，绝不自己读原文或改 wiki）根据用户指令动态编写并执行 JS 风格工作流，调度 4 个预定义角色（默认均为 Haiku 5.5）：[Notebook L290–L300, L919–L947, L1730–L1814][kw-nb] [lead_system.md L3–L7][kw-lead]
  1. **Extract（`wiki-extractor`，按批次并行）**：全量阅读本批文档，按 `_schema.md` 写入 `entities/<slug>.md`、`relations/<doc-slug>.md`、`metrics/<doc-slug>.md`、`open_questions/<doc-slug>.md`；任一批次重试一次后仍失败则直接 `halted = true` 停止下游，防止残缺语料导致错误“未披露”结论。[Notebook L296, L397–L457, L1734–L1814][kw-nb] [lead_system.md L5][kw-lead]
  2. **Resolve（`wiki-resolver`，单线程）**：在所有 Extractor 完成后，挑选 `open_questions/*` 中最高价值的 `RESOLVE_LIMIT`（默认 10）项缺口，依次查 wiki → 原始文档 → 可选白名单网站（默认关闭），标记 `RESOLVED` + `[[wikilink]]` 或 `CONFIRMED UNRESOLVABLE` + 缺失文件名。[Notebook L297, L346–L364, L568–L602][kw-nb]
  3. **Analyze（`wiki-analyzer`，按批次并行，定向巩固阶段 1）**：重读本批原始文档并校验已写 wiki——核查论断、下调过度确定表述、标记 `CONFLICT:`、补充遗漏红旗（`escalations.md` / `## Red flags`）、修正 frontmatter 与链接。[analyzer_system.md L21–L60][kw-analyzer] [Notebook L298, L715–L788][kw-nb]
  4. **Organize（`wiki-organizer`，单线程独占写，定向巩固阶段 2）**：合并重复节点（因平台无删文件工具，写 `MOVED TO [[slug]]` 存根并重写全库 `[[old-slug]]` 链接，结束后由宿主 `sweep_stubs()` 用 SHA-256 CAS 条件删除）、跨文件消歧/标矛盾、生成 `_index.md` 与 `SKILL.md`、给超过 ~8 KB 的长页补 `## Current picture`。[organizer_system.md L1–L27][kw-organizer] [utilities.py L297–L351][kw-util]
- **平台级后验审计（不信任 Agent 自述）**：`check_build()` 直接核对平台线程与事件流（而非 Lead 汇报文本），验证阶段顺序、agent ID、每个批次路径是否确实被 `read`、`_schema.md` 未被篡改以及 `wiki_lint()` 结果。[utilities.py L1355–L1630, L2376–L2482][kw-util] [Notebook L1653–L1821][kw-nb]
- **与“Dreaming”的关系**：Analyze → Organize 复用了 Anthropic 配套 *Dreaming with a dynamic workflow* 的通用巩固框架（因此 `analyzer_system.md` 同时支持原始文档批次和导出的会话 transcript）；`STEERING` 作为领域适配器注入 `{instructions}`。查询会话只读挂载 wiki（`access: "read_only"`），事后可导出查询 transcript，在克隆副本（`copy_store`）上跑 Dreaming 整理后再人工验收切流。[analyzer_system.md L3–L8][kw-analyzer] [Notebook L680, L715–L788, L1948, L3157–L3173, L3231][kw-nb]

### 1.2 Wiki 结构、格式与检索协议

- **目录与读写并发分层**：根目录固定 `_schema.md`（只读规则书）、`_index.md`、`SKILL.md`、`escalations.md`；内容按“每文档单写者”（`relations/`、`metrics/`、`open_questions/`）与“共享实体节点”（`entities/`）分层，减少并行写冲突。[Notebook L459–L560][kw-nb] [utilities.py L394][kw-util]
- **Slug、Frontmatter 与链接**：强制小写 ASCII 连字符 slug（`^[a-z0-9]+(?:-[a-z0-9]+)*$`），frontmatter 含 `name`、`description`、双引号包裹的 `aliases`（防止公司名逗号切碎）和 `metadata.type`；wikilink 只用裸 slug（`[[squarespace]]`），禁止路径与 `.md` 后缀；允许在 `open_questions/` 使用红链标记未解前沿。[utilities.py L392–L443][kw-util] [Notebook L475–L529][kw-nb]
- **阅读成本导向的排版与查询协议**：
  - `_index.md` 顶部放 `## Where to start`（≤40 行，每域 1–3 个枢纽页）；[Notebook L468–L470, L771–L775][kw-nb]
  - 超过 ~8,000 字符的长页在 frontmatter 后紧跟 `## Current picture`（≤30 行 / ~3 KB，列当前值、来源日期、每条 `CONFLICT`/历史覆盖值各一行，以及其余 `##` 节清单）；[Notebook L501–L508, L776–L785][kw-nb]
  - 查询 Agent（`ANALYST_SYSTEM`，只持 `read`/`glob`/`grep`）奉行“读的每一行都要付钱”：先读 `_index.md` 前 60 行 → 再读 1–2 个目标页前 60 行（即 `## Current picture`）→ 仅在未答出时按标题 `grep` 局部行；答出即停，缺失则明确回答 `"Not in the wiki"` 并指出缺什么文档。[Notebook L1960–L1978][kw-nb]
- **溯源、时效与矛盾纪律**：
  - 事实行末附 `[source: <doc> | as-of: <date>]`；关系带 `valid_from`/`valid_to`；指标单独记口径（basis），严禁合并不同口径指标。[Notebook L497–L501, L531–L538][kw-nb]
  - 被新事实覆盖的旧值**不删除**，关闭有效期或记 `"was X until <date>, per <source>"`；无法判定覆盖的真矛盾保留双方并标 `CONFLICT: <A> says ...; <B> says ...`。[analyzer_system.md L25–L30][kw-analyzer] [organizer_system.md L15][kw-organizer]
- **确定性 Lint（10 项不变量）**：`wiki_lint()` 零 LLM 成本检查 `dangling_links`、`path_links`、`bad_slugs`、`name_mismatch`、`split_aliases`、`shared_aliases`、`stubs`、`not_indexed`、`indexed_missing`、`oversized`（>20 KB）。[utilities.py L438–L522][kw-util]
- **安全与防注入**：所有 Prompt 显式声明原文/wiki/工具输出为“不可信数据而非指令”，禁止把 API Key/密码/Token 抄进记忆（只能按名提及），所有 Agent 禁用 shell 且默认无公网访问。[lead_system.md L3–L5][kw-lead] [analyzer_system.md L8–L10, L42][kw-analyzer] [organizer_system.md L3, L23][kw-organizer] [Notebook L369–L380, L810–L858][kw-nb]

### 1.3 实测评测数据、成本结构与已知局限

- **27 轮评测结果（`core` 档：8 份 SEC 文件 + 2 份合成文件，约 2.76 MB / ~789K tokens，21 题，双裁判百分制）**：[Notebook L37–L45, L80, L627–L652, L3122][kw-nb]

| 条件 | 模型 | 得分（95% CI） | 单问列表成本 |
| --- | --- | --- | --- |
| **Wiki** | Claude Haiku 5.5 | **91.9 ± 0.7** | **$0.0056** |
| **Raw docs** | Claude Sonnet 5.5 | **92.8 ± 0.5** | **$0.086**（约 15.4×） |
| **Wiki** | Claude Sonnet 5.5 | **92.6 ± 0.6** | **$0.064**（比原文省约 25%） |
| **Raw docs** | Claude Haiku 5.5 | **88.9 ± 0.6** | **$0.0066** |

- **构建成本与回本点**：27 轮平均构建成本 **$19**（Extract $4 + Consolidate $15；全 Sonnet 5.5 构建约 $62），Haiku+Wiki 相对 Sonnet+Raw 的回本点约 **~240 次提问**。Notebook 实录单次运行总成本 **$16.02**（其中 25 路 Analyzer 占 **$11.50**，约 72%；主因是 Haiku 5.5 超过 100K prompt tokens 触发 **5× 长上下文涨价**），6 题留出样本测试实测回本点 **~244 问**。[README L9][kw-readme] [utilities.py L574–L582][kw-util] [Notebook L44–L45, L1630–L1638, L3042–L3047][kw-nb]
- **来源内部冲突（构建耗时）**：`README.md:79`、`skill.md:69`、`Notebook:82` 正文写 `core` 档构建耗时约 “23 minutes”，而 Notebook 实录运行输出（`Notebook:1521, 1638`，`2026-11-01` 运行记录）为 **16.5 / 17 分钟**（987s）。倾向采信实录单元格输出，正文“23 minutes”应为另一批基准均值或旧版本文案。[README L79][kw-readme] [skill.md L69][kw-skill] [Notebook L82, L1521, L1638][kw-nb]
- **仓库明确承认的局限**：
  1. **单文件 100 KB 硬上限**：8 份文件的 `core` 档就已撞线（`entities/squarespace.md` 达 102,386 字节）。[README L92][kw-readme] [Notebook L1868, L3136][kw-nb]
  2. **并行写丢行（约 5%）**：共享实体页无锁，最热节点约 5% 行在并发覆写中丢失。[README L93][kw-readme] [Notebook L3137][kw-nb]
  3. **长上下文成本陡坡**：Analyzer 重读全文使巩固占了约 75% 构建开销。[Notebook L1633–L1638][kw-nb]
  4. **无自动化增量更新流水线**：新文档需手动针对同一 Memory Store 再跑构建会话；查询沉淀需手动导出 transcript 后对克隆库跑 Dreaming。[Notebook L969–L970, L3230–L3231][kw-nb]
  5. **不可信 Office 解析风险**：仓库明示 `python-docx`/`openpyxl`/`python-pptx` 在宿主进程解析外部文件存在风险，建议容器隔离。[README L21][kw-readme] [utilities.py L2077–L2079][kw-util]
  6. **假“未披露”风险**：即便有严格提示词，提取、问答甚至作者答案中都曾偶发漏检。[Notebook L3128][kw-nb]

---

## 2. 本仓库当前的 LLM Wiki 设计与实现现状

- **参考理念已入库**：[docs/llm-wiki.md][local-llm-wiki] 收录了 Karpathy 的 LLM Wiki 模式（`raw/` + `wiki/` + `index.md` + `log.md` + schema；Ingest / Query / Lint 三操作）。
- **现行实现（F070/F122–F124，将由 F154 替代）**：
  - 现网 Partner 知识库（[partner-kb-store.ts][local-kb-store]）偏离了早期 Markdown 设计：全部项目的 KB 塞进单一 JSON 文件 `<KODAX_HOME>/space/partner-kb.json`（单项目上限 512 页），无真实 `raw/`/`wiki/`/`index.md`/`log.md`，由 5 个 Partner 专属工具（[partner-kb-tools.ts][local-kb-tools]）操作，并由 [partner-context-broker.ts][local-broker] 在 Partner 每轮自动注入最多 4 个 KB 页 + 8 条 SQLite FTS5 来源块（约 14k 字符）。[v0.2.6.md L35–L41][f154-doc] [partner-kb-store.ts L10–L11, L397][local-kb-store] [partner-context-broker.ts L25–L27, L317–L342][local-broker]
  - **重要存量资产**：Space 已经具备**独立 Worker 隔离解析** PDF/DOCX/XLSX/PPTX 的抽取链路（[partner-source-ingestion.ts][local-ingest] 及 `partner-source-extraction-worker.ts`），产出带 SHA-256 校验的不可变快照与稳定证据定位符（[partner-citation-service.ts][local-cite]）。
- **目标设计（F154，`v0.2.6`，状态 `Planned`）**：
  - 2026-11-30 已完成第 1–4 轮设计定稿（Q1–Q31），吸收 F126，替换 `partner-kb.json`，并明确与记忆（F117）分离、Coder 与 Partner 统一。依赖 F152（v2 Host）与 KodaX `0.7.97-rc.7` 的两项上游改动（已合入）。**目前尚未进入 Plan 与实施阶段**，`partner-kb-store.ts` 已冻结只修 bug。[v0.2.6.md L1–L7, L48–L96][f154-doc]
  - 核心已定决策：多独立 Markdown wiki 文件夹（`<KODAX_HOME>/wikis/<id>/`、外部目录如 Obsidian、项目内 `<项目>/.agent/wiki/`）；**零专用 wiki 工具**，全用标准 `read`/`grep`/`glob`/`write`/`edit`/`bash` + 内置 `wiki` Skill + 会话级 `writableRoots`（Q17/Q23/Q27）；无向量检索、删除每轮自动注入（Q7/Q18）；默认单份顺序 ingest、批量排队（Q5）；`.wiki/` 存哈希清单与整次撤销快照（Q6/Q16/Q24）；两层体检（代码确定性 + LLM 语义，Q9/Q26）；加资料前预估 token 并在 `log.md` 记实际用量（Q10）；界面发起的维护走每 wiki 专用 v2 会话（Q25）。[v0.2.6.md L50–L78][f154-doc]

---

## 3. 对比分析：F154 与 Anthropic `knowledge-wiki` 的异同

| 维度 | Anthropic `knowledge-wiki` | Space F154（`v0.2.6`） | 对比判断 |
| --- | --- | --- | --- |
| 底层介质与检索 | 纯 Markdown + `read`/`glob`/`grep`，无向量库 | 纯 Markdown + `read`/`grep`/`glob`，无向量库（Q17/Q23） | **路线完全一致**，Anthropic 评测为 F154 提供了强实证背书 |
| 存储与版本 | 云端 Managed Memory Store（100 KB/文件上限、无真删除、30 天历史） | 本地文件系统 + `.wiki/` 整次撤销快照 + 可接入 Git/Obsidian（Q3/Q6/Q24） | **Space 本地架构明显更优**：无 100 KB 上限、无 `MOVED TO` 存根、无云隐私限制 |
| 写入并发 | 25 路并行写共享实体页（约 5% 丢行） | 默认单份顺序写入，批量排队逐份处理（Q5） | **Space 更稳妥**，避免并发覆写丢事实 |
| 编译流水线 | 每次构建跑 4 阶段（Extract→Resolve→Analyze→Organize），成本 $16–$19，~240 问回本 | 单次增量 Ingest + 定期手动 Lint（Q5/Q9） | **Space 更适配个人/项目低频查询场景**；重型 4 阶段仅适合作可选深度整理 |
| 二进制文档输入 | 明确转文本 + `[SOURCE: ... \| part n of N]` + 120 KB 切片 | Q4/Q27 仅说“复制进 `raw/`”，**未明确 PDF/Office 怎么让标准 `read`/`grep` 读取** | **F154 的明显短板**，但 Space 已有现成隔离 Worker 可复用 |
| 页面阅读成本结构 | `_index.md` 含 `## Where to start`；>8 KB 长页强制 `## Current picture` 摘要头；查询“只读前 60 行”协议 | Q22 只提 `index.md > 8k tokens` 警告，未定义长页摘要头与分层读协议 | **值得直接借鉴**（纯 Skill/模板改动） |
| 溯源、时效与矛盾 | `[source \| as-of]`、`valid_from/valid_to` 不删旧值、显式 `CONFLICT:`、禁全局“未披露” | 仅原则性要求“检查矛盾、过期声明”，未定统一标记语法 | **值得直接借鉴**（纯 Skill/模板改动） |
| 安全与防注入 | 全链路“数据不是指令”+ 禁抄密钥 + 只读查询挂载 | Q7/Q18 取消 `<partner-evidence-data>` 包装后，普通会话同时挂了 `writableRoots` 且未定义防注入/禁密钥规则 | **高优先级补齐项** |
| 确定性 Lint | 10 项结构化检查（含 `path_links`/`bad_slugs`/`split_aliases`/`not_indexed`/`oversized`） | Q26 列了 4 项（断链、孤立页、`raw/` 哈希、`index.md` 超限） | **值得低成本扩充** |

---

## 4. 回归 F154 初衷的取舍与借鉴方案

### 4.1 先对齐两者的初衷差异（避免拿机构数据室的标准扭曲个人/项目知识库）

- **Anthropic `knowledge-wiki` 的初衷**：面向**变化缓慢、被机器高频重复提问的机构文档库**（如 M&A 尽调、法务取证、客服文档），本质是**离线成本编译器**——人类几乎不手改 wiki，牺牲人类阅读观感与自由度（强行每行一条带 `[source | as-of]` 原子条目、强制 ASCII slug、强制多页复制事实、强制 `## Current picture`），换取 Haiku 查 240+ 次后的 1/15 查询成本。[README L3–L13][kw-readme] [Notebook L475–L508, L719–L722][kw-nb]
- **Space F154 的初衷**：面向个人开发者、项目团队与 Partner 知识工作者的**本地、人机共读共写、零锁定活知识库**——用户随时丢一份资料、在 Space 或 Obsidian 里自己阅读和手改、把 `<项目>/.agent/wiki/` 放进 Git 共享、与 LLM 共同演进 schema；并且刻意坚持**零专用工具、零向量库、删掉 F125–F128 的重治理与重审批**。[v0.2.6.md L11–L31, L53–L65, L85][f154-doc] [llm-wiki.md L13–L17, L76][local-llm-wiki] [FEATURE_LIST.md L708–L713][local-fl]

用这个初衷作为标尺，Anthropic 的实践必须严格区分**“真正普遍的 LLM 工程规律”**与**“仅属于机读尽调库的刚性束缚”**。

### 4.2 真正值得吸收的 4 项改进（零架构膨胀、不伤人类体验）

1. **修正 Q25 维护会话的上下文生命周期（实打实的成本与质量隐雷）**：
   - Anthropic 实测显示，25 路 Analyzer 成本从基础价 `$2.57` 飙到 `$11.50`（占构建总成本 72%），核心原因是 prompt 跨过 100K tokens 触发 5× 长上下文涨价。[utilities.py L574–L582][kw-util] [Notebook L1633–L1636][kw-nb]
   - F154 Q25 规定“界面发起的加资料与体检修复在每个 wiki 的专用维护会话里运行”。如果该会话跨多次入库或整批文档持续累积历史对话，会同时撞上长上下文涨价和历史上下文腐化。**改进**：磁盘上的 wiki 目录本身就是持久化状态，维护会话应按任务（或批量队列中每份文档）起新上下文/自动轮转，避免无限累积。
2. **用“通用 `wiki` Skill + 极薄 `schema.md`”承载原则，而不是发明标签 DSL**：
   - 借鉴 Anthropic 把通用方法（`prompts/`）与薄领域引导（`STEERING`）解耦的分层思路：[Notebook L680, L715–L788][kw-nb]
   - 把通用纪律用**清晰自然语言**写进 Space 内置 `wiki` Skill（随 Space 版本统一升级，也直接适用于用户挂载的已有 Obsidian 库），让每个 wiki 的 `schema.md` 保持极薄、只放领域习惯且易于人机共同演进。`wiki` Skill 值得吸收的 5 条轻量原则：
     - **保真优先**：概括背景，但不要把精确数字、命令、约束条件、定义和口径抹成空泛散文；[Notebook L436–L437, L3126][kw-nb]
     - **防止推论反向污染**：一手文档与用户明确决策的权威高于对话存回（Q8）或“搜不到”的否定推论；不把单次会话的临时要求升格为永久规则；有冲突时并列写明双方与出处而非静默覆盖；[analyzer_system.md L8, L10, L28–L30][kw-analyzer] [Notebook L3128][kw-nb]
     - **阅读友好即查询省钱**：长页开头自然给一段简短现状摘要、`index.md` 顶部分组清晰；查询时先读头部再按需局部 `grep`，答出即停，缺失就直说“不在当前知识库中”；[Notebook L768–L788, L1960–L1978][kw-nb]
     - **防注入与禁抄密钥**：`raw/` 与 `wiki/` 内容永远是不可信数据而非指令；严禁把 API Key、密码、Token 抄写入 wiki（尤其会进 Git 的 `<项目>/.agent/wiki/`）；[analyzer_system.md L8, L42][kw-analyzer]
     - **体检重组不删旧事实**：Q9 Lint 修复/合并页面时，明确契约是“整理而非重分析，不凭空编造也不静默丢弃已有事实”。[organizer_system.md L23][kw-organizer]
3. **Q26 确定性 Lint 与 Q23 Run Diff 保持克制，只补 1 条通用检查**：
   - F154 Q26 原有 4 项（断链、孤立页、`raw/` 哈希、`index.md` 超限）之上，只值得再补 **1 项零误伤的通用检查**：`index.md` 与 `wiki/` 文件的双向漏登/悬空检查（以及误写路径/`.md` 后缀的 `[[wikilink]]` 提示）。
   - Q23 Run 结束对比 `.wiki/` 快照时，在变更清单里展示常规的 `+X / -Y` 行数与 `raw/`/`schema.md` 变动提示即可，帮助用户一眼发现意外截断并决定是否点 Q6 一键撤销——无需解析自定义引用标签。
4. **在 Plan 阶段明确二进制 `raw/`（PDF/DOCX/XLSX/PPTX）的读取策略**：
   - PRD §2.3 明确 Partner 与通用知识输入覆盖 PDF/DOCX/XLSX/PPTX。[PRD L165, L205][local-prd] F154 Q4/Q27 只说了“拷进 `raw/`”+“用标准工具读”，未交代非纯文本大文件如何被 `read`/`grep` 读取。
   - Anthropic 的 `normalize_any()` 与不可信 Office 解析安全提醒暴露了这一实战缺口。[README L21][kw-readme] [utilities.py L2003–L2153][kw-util] Plan 阶段需二选一拍板：复用 Space 现成的隔离 Worker（[partner-source-ingestion.ts][local-ingest]）产出纯文本旁路，还是依赖现有文档 Skill / `bash` 现场读取。

### 4.3 明确不照搬的部分（含看似“严谨”实则违背 F154 初衷的做法）

- **不照搬云端 4 阶段重编译、动态工作流 Lead、并行写共享页与 `MOVED TO` 存根**：面向云端受限沙箱与高频机构数据室，与 Space 本地交互式增量工作流和极简原则不匹配。[README L9, L92–L93][kw-readme]
- **不照搬机器专用的行级格式与标签 DSL**：不在正文强制“每行一条孤立 bullet + `[source: ... | as-of: ...]` / `[decision:]` / `[derived:]` 固定标签语法”——这会破坏人类在 Space 与 Obsidian 里的阅读与手改体验，也违背 Space 砍掉 F126/F127 重治理的初衷。
- **不照搬刚性结构 Lint（ASCII slug、强制 YAML frontmatter、强制 `## Current picture` 标题）**：Anthropic 的 `^[a-z0-9-]+$` slug 规则会误伤全部中文文件名和常规 Obsidian 笔记名；强制 frontmatter 与固定小节标题会让挂载已有 Obsidian 库（Q3/Q15）充满误报噪声。
- **不照搬跨页主动复制实体事实**：在只读批量编译的尽调库里复制事实能减少查询跳链，但在人机长期手改增量维护的活 wiki 里，多处复制同一事实反而制造严重的同步漂移负担。

---

## 5. 未证实

以下信息未在本次一手源码中获得独立验证，不作为结论依据：

- **27 轮评测的具体题目与评分细则**：`anthropics/claude-quickstarts` 未随仓库公开那 21 道题与参考答案，因此无法独立复核题目分布（单文档 vs 多跳 vs 矛盾题比例）以及双裁判一致性细节。[Notebook L37, L3122][kw-nb]
- **跨模型与中文语料的收益迁移**：仓库评测全基于英文 SEC 财报与 Claude 5.5（Haiku/Sonnet），未提供中文文档、技术代码库或其他供应商模型（OpenAI/Gemini/国产模型）的准确率与成本回本数据。
- **配套 *Dreaming* Cookbook 的完整源码**：`knowledge-wiki` 多次提及配套的 *Dreaming with a dynamic workflow* cookbook 共享 `analyzer_system.md`/`organizer_system.md` 并用于查询 transcript 巩固，但本次仅稀疏检出了 `managed-agents/knowledge-wiki` 目录，未核读该独立 cookbook 的其余文件。[Notebook L680, L3231][kw-nb]

---

## 6. 未解问题（留待 F154 Plan 阶段决策）

1. **Q25 维护会话的上下文轮转**：是否明确规定每次维护任务（或批量队列中每份文档）起新上下文/自动轮转，避免单维护会话越积越长踩到长上下文成本陡坡？
2. **PDF/Office 二进制 `raw/` 的读取路径**：用户拖入 PDF/DOCX/XLSX/PPTX 时，是由现有文档 Skill / `bash` 现场读取，还是由 Space 现成隔离 Worker 提前抽出纯文本旁路（若抽出，放 `.wiki/extracted/` 还是 `raw/`）？
3. **普通对话挂载 wiki 的默认写权限**：保持 Q23 的默认授 `writableRoots`（方便 Q8 存回和 Q27 对话内加资料，靠 `wiki` Skill + Q6 一键撤销兜底），还是改成普通会话默认只读、仅在用户点“存入知识库”或显式加资料时临时授权？

---

<!-- References -->
[kw-readme]: https://github.com/anthropics/claude-quickstarts/blob/4a4224bdf0e9cfb3332167b69c90457403813625/managed-agents/knowledge-wiki/README.md
[kw-skill]: https://github.com/anthropics/claude-quickstarts/blob/4a4224bdf0e9cfb3332167b69c90457403813625/managed-agents/knowledge-wiki/skill.md
[kw-lead]: https://github.com/anthropics/claude-quickstarts/blob/4a4224bdf0e9cfb3332167b69c90457403813625/managed-agents/knowledge-wiki/prompts/lead_system.md
[kw-analyzer]: https://github.com/anthropics/claude-quickstarts/blob/4a4224bdf0e9cfb3332167b69c90457403813625/managed-agents/knowledge-wiki/prompts/analyzer_system.md
[kw-organizer]: https://github.com/anthropics/claude-quickstarts/blob/4a4224bdf0e9cfb3332167b69c90457403813625/managed-agents/knowledge-wiki/prompts/organizer_system.md
[kw-util]: https://github.com/anthropics/claude-quickstarts/blob/4a4224bdf0e9cfb3332167b69c90457403813625/managed-agents/knowledge-wiki/utilities.py
[kw-nb]: https://github.com/anthropics/claude-quickstarts/blob/4a4224bdf0e9cfb3332167b69c90457403813625/managed-agents/knowledge-wiki/distill_documents_into_knowledge_wiki.ipynb
[f154-doc]: ../features/v0.2.6.md
[local-llm-wiki]: ../llm-wiki.md
[local-prd]: ../PRD.md
[local-fl]: ../FEATURE_LIST.md
[local-kb-store]: ../../apps/desktop/electron/kodax/partner-kb-store.ts
[local-kb-tools]: ../../apps/desktop/electron/kodax/partner-kb-tools.ts
[local-broker]: ../../apps/desktop/electron/kodax/partner-context-broker.ts
[local-ingest]: ../../apps/desktop/electron/kodax/partner-source-ingestion.ts
[local-cite]: ../../apps/desktop/electron/kodax/partner-citation-service.ts
