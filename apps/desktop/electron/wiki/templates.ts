import type { WikiTemplateDefinition, WikiTemplateId } from './types.js';

const GENERAL_SCHEMA = `# Wiki Schema (General)

本文件定义当前知识库的领域组织约定，可随知识积累由用户与 Agent 共同演进。通用写作、防注入、查询与整理纪律遵循内置 \`wiki\` Skill。

## Directory & Page Scope

- \`raw/\`：不可变原始资料，只读不改。
- \`wiki/\`：维护中的 Markdown 页面（概念、实体、主题汇总、来源摘要等）。
- \`index.md\`：全库目录，顶部保留高频入口分组，每页一行链接与简短摘要。
- \`log.md\`：按时间追加的操作日志（由宿主维护）。

## Conventions

- 页面标题与文件名可直接采用中文或自然英文标题，不要求强制 YAML frontmatter。
- 页面间优先使用裸 \`[[页面名]]\` 互链，避免在 wikilink 中写入路径或 \`.md\` 后缀。
- 较长页面在开头给一段简短现状摘要，方便按需查阅。
- 当 \`index.md\` 规模接近上限（约 8k tokens）时，按主题拆分子索引并在根 \`index.md\` 挂接。
`;

const PROJECT_SCHEMA = `# Wiki Schema (Project)

本项目知识库用于沉淀架构设计、模块边界、接口契约、运维/排障记录与关键业务决议（默认位于 \`<项目>/.agent/wiki/\`，可随 Git 共享）。

## Recommended Sections

- **Architecture & Decisions**：系统边界、模块职责、关键 ADR 与权衡背景。
- **Modules & Contracts**：核心模块说明、数据契约、命令与配置约定。
- **Operations & Pitfalls**：已知坑位、排障步骤、环境依赖与发布清单。
- **Meeting & Requirement Notes**：经确认的产品/需求决议，注明日期与依据。

## Project-Specific Rules

- 严禁写入任何 API Key、密码、访问 Token 或私密凭据（只能按环境变量名提及）。
- 保留精确命令、路径、端口、版本号与约束条件，不改写为模糊散文。
- 代码或决议变更覆盖旧事实时，保留关键演进说明与生效时间，避免静默丢失上下文。
`;

const RESEARCH_SCHEMA = `# Wiki Schema (Research)

本知识库用于长期专题研究——持续沉淀文献笔记、核心概念、方法对比、演化论点与待验证问题。

## Recommended Structure

- **Literature / Source Notes**：每篇论文、报告或一手资料的要点、实验条件、数据口径与局限。
- **Concepts & Methods**：跨文献综合的概念页与方法对比表。
- **Synthesis & Thesis**：当前阶段的主线结论与反例。
- \`wiki/open_questions.md\`：记录尚未解决的前沿问题与待补资料（允许使用未建页红链 \`[[待调研主题]]\`）。

## Research Rules

- 每条关键数据与论断注明来源与时间口径；不同实验设置或统计口径的结果分开记录，不强行合并。
- 文献间结论存在分歧时，显式并列双方观点与出处，等待后续一手资料裁决。
- 区分“一手实测结论”与“个人假设/推论”，避免未证实推论污染已验证事实。
`;

const DOSSIER_SCHEMA = `# Wiki Schema (Dossier — Due Diligence & Review)

本知识库为高保真专题资料室（尽调、合规审查、财报/合同核验等场景），强调严密溯源、口径一致与冲突显式暴露。

## Recommended Structure

- **Entities & Counterparties**：主体、关联方、股权/组织关系及生效时间区间。
- **Metrics & Disclosures**：关键指标、财务/业务数据，逐项标明统计口径（basis）与截止日期（as-of）。
- **Risks & Red Flags**：异常条款、口径变更、待核查红旗与升级事项。
- \`wiki/open_questions.md\`：未闭合的核验缺口与缺失文件清单（允许使用红链标记待补对象）。

## High-Fidelity Verification Rules

- **现状置顶**：超过约 8 KB 的长页在开头提供简明现状摘要（当前结论、来源日期、冲突/覆盖条目与分节导览）。
- **严禁静默覆盖**：旧值被新披露更新时保留历史值与时间界限；无法判定覆盖的真矛盾必须以 \`CONFLICT:\` 显式并列双方与原始出处。
- **禁止“搜不到即未披露”**：未查到记录时只能说明“在当前已入库资料中未找到”，并列明缺口文档。
- **二进制原件核验**：PDF/Office 资料保留原件在 \`raw/\`，优先阅读 \`.wiki/extracted/\` 纯文本切片并对照 \`[SOURCE: ... | part n of N]\` 出处头。
`;

export const WIKI_TEMPLATE_SCHEMAS: Readonly<Record<WikiTemplateId, WikiTemplateDefinition>> = {
  general: {
    id: 'general',
    label: '通用',
    summary: '个人与团队通用知识库，轻结构、易演进，兼容中文与 Obsidian 笔记。',
    schemaMarkdown: GENERAL_SCHEMA,
  },
  project: {
    id: 'project',
    label: '项目',
    summary: '面向代码库与团队项目的架构、契约、排障与决议沉淀，适合随 Git 共享。',
    schemaMarkdown: PROJECT_SCHEMA,
  },
  research: {
    id: 'research',
    label: '研究',
    summary: '面向论文/资料长期调研的文献笔记、方法对比、演化论点与未解问题跟踪。',
    schemaMarkdown: RESEARCH_SCHEMA,
  },
  dossier: {
    id: 'dossier',
    label: '专题资料室（尽调与审查）',
    summary: '面向高保真核验场景的强溯源资料室，强调口径区分、历史保留与冲突并列。',
    schemaMarkdown: DOSSIER_SCHEMA,
  },
};

export function getWikiTemplateSchema(template: WikiTemplateId): string {
  return WIKI_TEMPLATE_SCHEMAS[template].schemaMarkdown;
}

export function buildInitialIndexMarkdown(name: string, description: string): string {
  const safeName = name.trim() || 'Wiki';
  const safeDesc = description.trim();
  const intro = safeDesc ? `\n${safeDesc}\n` : '\n';
  return `# ${safeName}\n${intro}\n## Where to start\n\n_暂无页面。加入第一份资料后将在此按主题维护目录。_\n`;
}

export function buildInitialLogMarkdown(name: string, createdAt: string): string {
  const safeName = name.trim() || 'Wiki';
  const stamp = createdAt.replace('T', ' ').slice(0, 19);
  return `# ${safeName} — Operation Log\n\n## [${stamp}] init | Initialized wiki\n`;
}
