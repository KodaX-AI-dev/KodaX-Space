// The skills that come with Space, in words an office reader knows. Their own names are the ones
// the agent calls them by, and some of their descriptions are written for it, in English.

type Words = readonly [name: string, about: string];

const ZH: Readonly<Record<string, Words>> = {
  'call-prep': ['拜访准备', '见客户或开会前，整理背景、目标、议程和要问的问题。'],
  copywriting: ['营销文案', '写或改网站、落地页和产品页的标题、卖点和按钮文字。'],
  'customer-research': ['客户研究', '从访谈、问卷和评论里归纳需求、主题和原话。'],
  'draft-response': ['客户回复', '起草给客户的答复、故障说明和拒绝，不乱许诺。'],
  'feishu-office-suite': ['飞书文档与表格', '读写飞书文档，设计并新建多维表格。需要先连接飞书。'],
  'frontend-slides': ['网页演示', '做能在浏览器里放映的演示。要可编辑的 PPT，直接选“做 PPT”。'],
  'interview-prep': ['面试方案', '按岗位能力设计问题、追问和评分表。'],
  'knowledge-synthesis': ['资料综合', '把多份资料合成一份有出处的答案，保留不同说法。'],
  onboarding: ['入职计划', '列出新同事入职前的准备、第一周安排和阶段目标。'],
  'partner-business-communication': ['邮件与公告', '写邮件、公告和汇报，让收件人清楚下一步。'],
  'partner-data-analysis': ['数据分析', '核对口径和计算，给出可以复核的结论和图表。'],
  'partner-deep-research': ['深度研究', '围绕一个问题找证据、交叉核对，写成研究报告。'],
  'partner-meeting-minutes': ['会议纪要', '从记录或转写里整理出决定、行动项和待定问题。'],
  'partner-product-management': ['产品方案', '把用户问题和证据写成方案、PRD 或路线图。'],
  'partner-project-management': ['项目计划', '拆目标、排依赖，做出能执行的计划，跟进风险。'],
  'process-doc': ['流程与 SOP', '把做事的步骤写成流程图、分工和 SOP。'],
  'skill-creator': ['做一个新技能', '把你常做的一套做法存成技能，以后一句话就能用。'],
  'status-report': ['周报月报', '整理进展、指标、风险和待办，写成汇报。'],
  'visual-craft': ['版面设计', '让文档、海报和页面更好看：字体、配色和排版。'],
  'visual-review': ['版面检查', '检查做好的页面、图表和文件有没有错位、看不清的地方。'],
  wiki: ['知识库', '查询和整理挂在 Space 里的知识库。'],
};

const EN: Readonly<Record<string, Words>> = {
  'call-prep': ['Meeting prep', 'Background, goals, agenda and questions before you see a client.'],
  copywriting: [
    'Marketing copy',
    'Headlines, value and buttons for sites, landing and product pages.',
  ],
  'customer-research': [
    'Customer research',
    'Needs, themes and quotes from interviews and reviews.',
  ],
  'draft-response': [
    'Customer replies',
    'Answers, incident notes and refusals without rash promises.',
  ],
  'feishu-office-suite': [
    'Feishu docs and tables',
    'Reads and writes Feishu docs and Bases. Connect Feishu first.',
  ],
  'frontend-slides': [
    'Web presentation',
    'A show for the browser. For an editable deck, choose Slides instead.',
  ],
  'interview-prep': ['Interview plan', 'Questions, follow-ups and a scorecard for the role.'],
  'knowledge-synthesis': [
    'Synthesis',
    'One sourced answer out of many documents, disagreements kept.',
  ],
  onboarding: [
    'Onboarding plan',
    'What to prepare, the first week, and goals for a new colleague.',
  ],
  'partner-business-communication': [
    'Emails and notices',
    'Mails, announcements and updates with a clear next step.',
  ],
  'partner-data-analysis': [
    'Data analysis',
    'Checks definitions and sums, then gives findings and charts.',
  ],
  'partner-deep-research': [
    'Deep research',
    'Finds and cross-checks evidence, and writes it up as a report.',
  ],
  'partner-meeting-minutes': [
    'Meeting minutes',
    'Decisions, actions and open questions from notes or a transcript.',
  ],
  'partner-product-management': [
    'Product plan',
    'Turns user problems and evidence into a plan, PRD or roadmap.',
  ],
  'partner-project-management': [
    'Project plan',
    'Goals, dependencies and risks as a plan that can be carried out.',
  ],
  'process-doc': ['Processes and SOPs', 'Writes down how work is done: flow, roles and steps.'],
  'skill-creator': [
    'Make a new skill',
    'Keeps a way of working you use often, ready for next time.',
  ],
  'status-report': [
    'Status report',
    'Progress, figures, risks and next steps as a weekly or monthly report.',
  ],
  'visual-craft': [
    'Layout design',
    'Better type, color and layout for documents, posters and pages.',
  ],
  'visual-review': [
    'Layout check',
    'Finds what is misplaced or hard to read in finished pages and files.',
  ],
  wiki: ['Knowledge base', 'Looks things up in, and tidies, the knowledge bases in Space.'],
};

/** Undefined for skills the user added, and for the ones that are about writing code. */
export function skillText(
  skill: string,
  locale: string,
): { readonly name: string; readonly about: string } | undefined {
  const words = (locale.startsWith('zh') ? ZH : EN)[skill];
  return words && { name: words[0], about: words[1] };
}
