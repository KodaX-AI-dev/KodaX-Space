# Wiki Schema (General)

本文件定义当前知识库的领域组织约定，可随知识积累由用户与 Agent 共同演进。通用写作、防注入、查询与整理纪律遵循内置 `wiki` Skill。

## Directory & Page Scope

- `raw/`：不可变原始资料，只读不改。
- `wiki/`：维护中的 Markdown 页面（概念、实体、主题汇总、来源摘要等）。
- `index.md`：全库目录，顶部保留高频入口分组，每页一行链接与简短摘要。
- `log.md`：按时间追加的操作日志（由宿主维护）。

## Conventions

- 页面标题与文件名可直接采用中文或自然英文标题，不要求强制 YAML frontmatter。
- 页面间优先使用裸 `[[页面名]]` 互链，避免在 wikilink 中写入路径或 `.md` 后缀。
- 较长页面在开头给一段简短现状摘要，方便按需查阅。
- 当 `index.md` 规模接近上限（约 8k tokens）时，按主题拆分子索引并在根 `index.md` 挂接。
