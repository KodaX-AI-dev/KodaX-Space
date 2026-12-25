// What someone could ask for: one request for every ready-made template, short enough to stand on
// the home page in large letters, and one for each of the smaller tasks. Any of them can be sent.

import type { BoardTemplateId } from '../boards/templates/index.js';
import type { DocTemplateId } from '../docs/templates/index.js';
import type { SheetTemplateId } from '../sheets/templates/index.js';
import type { SlideTemplateId } from '../slides/templates/index.js';
import type { PartnerSmallTaskId } from './partnerOfficeTasks.js';

export interface HomeExamples {
  readonly slides: Readonly<Record<SlideTemplateId, string>>;
  readonly document: Readonly<Record<DocTemplateId, string>>;
  readonly spreadsheet: Readonly<Record<SheetTemplateId, string>>;
  readonly whiteboard: Readonly<Record<BoardTemplateId, string>>;
  readonly small: Readonly<Record<PartnerSmallTaskId, string>>;
  readonly review: string;
}

const zh: HomeExamples = {
  slides: {
    'business-review': '做一份三季度经营复盘',
    'product-launch': '给新品咖啡做发布会',
    strategy: '讲清明年的产品战略',
    portfolio: '把作品整理成一本作品集',
    'brand-guide': '整理一本品牌手册',
    'event-plan': '策划一场夜间花展',
    'year-review': '总结团队走过的这一年',
    training: '给新同事上一堂培训课',
  },
  document: {
    report: '写一份三季度工作汇报',
    proposal: '写一份小程序改版方案',
    minutes: '整理新品筹备会的纪要',
    notice: '起草元旦营业时间通知',
    contract: '拟一份推广合作协议',
    research: '写一份咖啡店调研报告',
    plan: '写一份会员日活动计划',
    guide: '写一本开店操作手册',
  },
  spreadsheet: {
    budget: '做一张推广预算表',
    sales: '做一张客户跟进表',
    project: '排一张项目进度表',
    monthly: '整理每个月的经营数据',
    stock: '做一张库存盘点表',
    expense: '填一张差旅报销单',
    roster: '排好下周的班',
    event: '列一张活动筹备清单',
  },
  whiteboard: {
    flow: '画一张报销流程图',
    lanes: '画一张新品上线流程',
    mindmap: '画一张培训计划导图',
    ideas: '想想怎样让老客多回来',
    retro: '复盘二季度的项目',
    roadmap: '排一张新店开业路线图',
    matrix: '给本季度的事排优先级',
    org: '画一张公司组织架构图',
  },
  small: {
    research: '调研国内的外卖咖啡',
    meeting: '把周会的记录整理成纪要',
    report: '把这周的进展写成周报',
    email: '写封邮件，请供应商提前交货',
    writing: '给新品咖啡写一段文案',
  },
  review: '比对两版合同改了哪里',
};

const en: HomeExamples = {
  slides: {
    'business-review': 'Review the third quarter',
    'product-launch': 'Launch our new coffee',
    strategy: 'Explain next year’s strategy',
    portfolio: 'Put our work in a portfolio',
    'brand-guide': 'Make a brand guide',
    'event-plan': 'Plan a night flower show',
    'year-review': 'Look back on our year',
    training: 'Train the new colleagues',
  },
  document: {
    report: 'Report on the third quarter',
    proposal: 'Propose a new app design',
    minutes: 'Write up the launch meeting',
    notice: 'Announce the holiday hours',
    contract: 'Draft a marketing contract',
    research: 'Report on our café research',
    plan: 'Plan a members’ day',
    guide: 'Write a store opening guide',
  },
  spreadsheet: {
    budget: 'Make a launch budget',
    sales: 'Keep track of our customers',
    project: 'Schedule the project',
    monthly: 'Sum up the monthly numbers',
    stock: 'Make a stock list',
    expense: 'Fill in my travel expenses',
    roster: 'Plan next week’s shifts',
    event: 'List what the event needs',
  },
  whiteboard: {
    flow: 'Draw how expenses are paid',
    lanes: 'Draw how a product goes live',
    mindmap: 'Map out the training plan',
    ideas: 'Find ways to win guests back',
    retro: 'Look back on our project',
    roadmap: 'Draw a store opening roadmap',
    matrix: 'Sort out what comes first',
    org: 'Draw our organization chart',
  },
  small: {
    research: 'Look into coffee delivery',
    meeting: 'Turn my notes into minutes',
    report: 'Write up this week',
    email: 'Ask for an earlier delivery',
    writing: 'Write a post on our coffee',
  },
  review: 'Compare the two contracts',
};

export const homeExamples = (locale: string): HomeExamples => (locale.startsWith('zh') ? zh : en);
