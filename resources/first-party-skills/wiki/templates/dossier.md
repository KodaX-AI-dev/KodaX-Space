# Wiki Schema (Dossier — Due Diligence & Review)

本知识库为高保真专题资料室（尽调、合规审查、财报/合同核验等场景），强调严密溯源、口径一致与冲突显式暴露。

## Recommended Structure

- **Entities & Counterparties**：主体、关联方、股权/组织关系及生效时间区间。
- **Metrics & Disclosures**：关键指标、财务/业务数据，逐项标明统计口径（basis）与截止日期（as-of）。
- **Risks & Red Flags**：异常条款、口径变更、待核查红旗与升级事项。
- `wiki/open_questions.md`：未闭合的核验缺口与缺失文件清单（允许使用红链标记待补对象）。

## High-Fidelity Verification Rules

- **现状置顶**：超过约 8 KB 的长页在开头提供简明现状摘要（当前结论、来源日期、冲突/覆盖条目与分节导览）。
- **严禁静默覆盖**：旧值被新披露更新时保留历史值与时间界限；无法判定覆盖的真矛盾必须以 `CONFLICT:` 显式并列双方与原始出处。
- **禁止“搜不到即未披露”**：未查到记录时只能说明“在当前已入库资料中未找到”，并列明缺口文档。
- **二进制原件核验**：PDF/Office 资料保留原件在 `raw/`，优先阅读 `.wiki/extracted/` 纯文本切片并对照 `[SOURCE: ... | part n of N]` 出处头。
