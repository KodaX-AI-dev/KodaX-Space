// What the home page shows while nobody has asked for anything yet: requests, each of which can be
// sent as it stands, and the work they lead to. The decks are ready-made templates, listed here by
// what someone would ask. The people, places and figures are made up.

const zh = {
  slides: {
    'business-review': '做一份三季度经营复盘，给管理层看',
    portfolio: '把这几年的作品整理成一本作品集',
    'product-launch': '介绍新品咖啡，讲给渠道伙伴听',
    strategy: '写明年的产品战略，说清先做什么',
    'event-plan': '策划一场夜间花展，把流程和预算讲清楚',
    'year-review': '总结我们团队这一年，年会上讲',
    'brand-guide': '把品牌的颜色、字体和语气整理成一本手册',
    training: '给新来的客服做一堂入职培训课',
  },
  small: {
    research: '调研国内的外卖咖啡，看看还有没有机会',
    meeting: '把这次周会的记录整理成纪要，写清谁做什么',
    report: '把这周的进展写成周报，给部门负责人看',
    email: '给供应商写封邮件，商量把交货提前一周',
    writing: '给新品咖啡写一段朋友圈文案',
  },
  document: {
    request: '写一份门店巡检报告，附上要整改的地方',
    topic: '门店巡检报告',
    parts: [
      {
        head: '一、结论',
        lines: [
          '本月巡检 12 家门店，10 家合格，2 家需要整改。',
          '问题集中在灯光和缺货，没有发现安全隐患。',
        ],
      },
      {
        head: '二、需要整改的地方',
        lines: [
          '城北店：橱窗有三盏灯不亮，本周五前更换。',
          '滨江店：主推款断码四天，补货单已经提交。',
          '两家店整改后各复查一次，结果补在本报告后。',
        ],
      },
      {
        head: '三、下个月怎么做',
        lines: ['每家店每周自查一次灯光和缺货，店长签字。', '总部月底抽查四家，不提前通知。'],
      },
    ],
  },
  spreadsheet: {
    request: '把这些报销单整理成一张表，算出合计',
    topic: '九月报销汇总',
    rows: [
      ['日期', '姓名', '类别', '金额'],
      ['9 月 3 日', '林一', '差旅', '1,280'],
      ['9 月 8 日', '周桐', '餐饮', '346'],
      ['9 月 15 日', '何川', '办公用品', '592'],
      ['9 月 22 日', '许诺', '差旅', '2,105'],
      ['合计', '', '', '4,323'],
    ],
  },
  whiteboard: {
    request: '画一张请假审批的流程图，标出谁来批',
    topic: '请假审批流程',
    steps: ['提交申请', '直属上级审批', '超过 3 天？', '人事审批', '登记归档'],
    notes: ['病假要附证明', '至少提前一天', '急事先电话说明'],
  },
  review: {
    request: '比对两版合同，把改过的地方标出来',
    topic: '合同比对',
    lines: [
      ['第四条　甲方在验收合格后 ', '60 日', ' 内付清货款。', '原来是 30 日'],
      ['第七条　逾期付款，按日支付 ', '万分之五', ' 的违约金。', '原来是万分之三'],
      ['第九条　争议提交 ', '乙方所在地', ' 仲裁委员会仲裁。', '原来是甲方所在地'],
    ],
  },
};

type Samples = typeof zh;
const en: Samples = {
  slides: {
    'business-review': 'A third quarter review for the leadership team',
    portfolio: 'Put our work of the last years into a portfolio',
    'product-launch': 'Present our new coffee to the retail partners',
    strategy: 'Next year’s product strategy, and what comes first',
    'event-plan': 'Plan a night flower show, with schedule and budget',
    'year-review': 'Our team’s year in review, for the annual meeting',
    'brand-guide': 'Put our colors, type and tone of voice into a brand guide',
    training: 'A first training session for new support staff',
  },
  small: {
    research: 'Look into coffee delivery and whether there is still room',
    meeting: 'Turn the notes of this meeting into who does what',
    report: 'Write up this week’s progress for the head of department',
    email: 'Ask the supplier by email to deliver a week earlier',
    writing: 'Write a short post about our new coffee',
  },
  document: {
    request: 'Write up the store visits, with what needs fixing',
    topic: 'Store visit report',
    parts: [
      {
        head: '1. In short',
        lines: [
          'We visited 12 stores this month. Ten are fine and two need work.',
          'Most of it is lighting and stock. Nothing is unsafe.',
        ],
      },
      {
        head: '2. What needs fixing',
        lines: [
          'North: three window lights are out. Replace them by Friday.',
          'Riverside: the lead style missed sizes for four days. Reordered.',
          'We will visit both again and add the results to this report.',
        ],
      },
      {
        head: '3. Next month',
        lines: [
          'Every store checks its lights and stock once a week.',
          'We drop in on four of them at the end of the month.',
        ],
      },
    ],
  },
  spreadsheet: {
    request: 'Turn these receipts into one table with a total',
    topic: 'September expenses',
    rows: [
      ['Date', 'Name', 'Type', 'Amount'],
      ['Sep 3', 'Lin', 'Travel', '1,280'],
      ['Sep 8', 'Zhou', 'Meals', '346'],
      ['Sep 15', 'He', 'Supplies', '592'],
      ['Sep 22', 'Xu', 'Travel', '2,105'],
      ['Total', '', '', '4,323'],
    ],
  },
  whiteboard: {
    request: 'Draw how leave is approved, and who approves it',
    topic: 'Asking for leave',
    steps: ['Ask for leave', 'Manager approves', 'Over 3 days?', 'HR approves', 'On record'],
    notes: ['Sick leave needs a note', 'A day ahead', 'Urgent: call first'],
  },
  review: {
    request: 'Compare the two contracts and mark what changed',
    topic: 'Contract changes',
    lines: [
      ['4. The buyer pays within ', '60 days', ' of acceptance.', 'It was 30 days'],
      ['7. A late buyer pays ', '0.05% a day', ' on what is owed.', 'It was 0.03%'],
      ['9. Disputes go to arbitration at ', 'the seller’s seat', '.', 'It was the buyer’s'],
    ],
  },
};

export type PaperSamples = Samples;
export const paperSamples = (locale: string): Samples => (locale.startsWith('zh') ? zh : en);
