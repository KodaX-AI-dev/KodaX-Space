import type { BoardTemplateId, BoardTemplateText } from './index.js';

export const ZH: Readonly<Record<BoardTemplateId, BoardTemplateText>> = {
  flow: {
    name: '业务流程',
    about: '一件事从开始到办完，在哪里判断、走哪条路',
    title: '费用报销流程',
    subtitle: '从提交到打款，5 个工作日内办完',
    parts: [
      {
        kind: 'flow',
        title: '主流程',
        direction: 'right',
        steps: [
          { id: 'a', text: '提交报销单', role: 'start' },
          { id: 'b', text: '票据齐全？', role: 'decision' },
          { id: 'c', text: '补齐票据' },
          { id: 'd', text: '直属上级审批' },
          { id: 'e', text: '超过 5000 元？', role: 'decision' },
          { id: 'f', text: '部门负责人审批' },
          { id: 'g', text: '财务复核' },
          { id: 'h', text: '打款完成', role: 'end' },
        ],
        links: [
          { from: 'a', to: 'b' },
          { from: 'b', to: 'c', text: '否' },
          { from: 'c', to: 'b' },
          { from: 'b', to: 'd', text: '是' },
          { from: 'd', to: 'e' },
          { from: 'e', to: 'f', text: '是' },
          { from: 'e', to: 'g', text: '否' },
          { from: 'f', to: 'g' },
          { from: 'g', to: 'h' },
        ],
      },
      {
        kind: 'columns',
        title: '办理要点',
        columns: [
          { name: '要准备什么', color: 'blue', notes: ['发票原件或电子发票', '行程单与付款记录'] },
          { name: '时限', color: 'green', notes: ['每一级审批 1 个工作日', '每周四统一打款'] },
          { name: '常见退回原因', color: 'red', notes: ['抬头或税号写错', '超出标准没有说明'] },
        ],
      },
    ],
  },
  lanes: {
    name: '跨部门协作',
    about: '几个部门接力办一件事，每一步归谁一眼看清',
    title: '新品上线协作流程',
    subtitle: '每一步归哪个部门，交给下一个部门的是什么',
    parts: [
      {
        kind: 'flow',
        title: '协作流程',
        direction: 'right',
        steps: [
          { id: 'a', text: '提出需求', role: 'start', lane: '市场部' },
          { id: 'b', text: '评估可行性', lane: '产品部' },
          { id: 'c', text: '通过？', role: 'decision', lane: '产品部' },
          { id: 'd', text: '开发与测试', lane: '技术部' },
          { id: 'e', text: '验收', lane: '产品部' },
          { id: 'f', text: '准备上线物料', lane: '市场部' },
          { id: 'g', text: '培训客服话术', lane: '客服部' },
          { id: 'h', text: '正式上线', role: 'end', lane: '市场部' },
        ],
        links: [
          { from: 'a', to: 'b' },
          { from: 'b', to: 'c' },
          { from: 'c', to: 'd', text: '是' },
          { from: 'd', to: 'e' },
          { from: 'e', to: 'f' },
          { from: 'e', to: 'g' },
          { from: 'f', to: 'h' },
          { from: 'g', to: 'h' },
        ],
      },
      {
        kind: 'table',
        title: '交接清单',
        rows: [
          ['环节', '负责部门', '交付物', '时限'],
          ['需求', '市场部', '需求说明', '第 1 周'],
          ['开发', '技术部', '可测试版本', '第 4 周'],
          ['验收', '产品部', '验收记录', '第 5 周'],
          ['上线', '市场部', '上线公告', '第 6 周'],
        ],
      },
    ],
  },
  mindmap: {
    name: '思维导图',
    about: '一个主题分几支展开，理清有哪些方面',
    title: '年度培训计划',
    subtitle: '从四个方面展开，每一支都可以继续往下加',
    parts: [
      {
        kind: 'mindmap',
        title: '整体思路',
        center: '年度培训计划',
        branches: [
          {
            text: '培训对象',
            children: [{ text: '新员工' }, { text: '一线主管' }, { text: '核心骨干' }],
          },
          {
            text: '课程内容',
            children: [
              { text: '岗位技能', children: [{ text: '工具使用' }, { text: '业务规范' }] },
              { text: '沟通协作' },
              { text: '项目管理' },
            ],
          },
          {
            text: '开展方式',
            children: [{ text: '线下集中授课' }, { text: '线上自学' }, { text: '导师带教' }],
          },
          {
            text: '效果评估',
            children: [{ text: '课后测验' }, { text: '三个月后回访' }],
          },
          {
            text: '资源保障',
            children: [{ text: '讲师与场地' }, { text: '年度预算' }],
          },
        ],
      },
    ],
  },
  ideas: {
    name: '头脑风暴',
    about: '先把想法都摆出来，归类，再挑出要做的',
    title: '怎样让老客户多回来',
    subtitle: '先不评价，写得越多越好；再归类，最后挑三个先试',
    parts: [
      {
        kind: 'notes',
        title: '所有想法',
        notes: [
          '生日当月送券',
          '老客户专属客服',
          '积分能换实物',
          '每月一次会员日',
          '推荐朋友双方都有礼',
          '用完前一周提醒补货',
          '新品先给老客户试',
          '售后三天回访',
        ],
      },
      {
        kind: 'columns',
        title: '归类',
        columns: [
          { name: '给优惠', color: 'orange', notes: ['生日当月送券', '每月一次会员日'] },
          { name: '给服务', color: 'blue', notes: ['老客户专属客服', '售后三天回访'] },
          { name: '给参与感', color: 'purple', notes: ['新品先试用', '推荐有礼'] },
        ],
      },
      {
        kind: 'matrix',
        title: '先做哪几个',
        across: { name: '投入', low: '省力', high: '费力' },
        up: { name: '效果', low: '一般', high: '明显' },
        quarters: ['马上做', '排计划做', '顺手做', '先不做'],
        notes: [
          { text: '补货提醒', in: 1 },
          { text: '售后回访', in: 1 },
          { text: '会员日', in: 2 },
          { text: '生日券', in: 3 },
          { text: '积分换实物', in: 4 },
        ],
      },
    ],
  },
  retro: {
    name: '项目复盘',
    about: '做得好的、有问题的、下次怎么改，一起贴出来',
    title: '二季度项目复盘',
    subtitle: '每人写两三张，只说事情，不说人',
    parts: [
      {
        kind: 'columns',
        title: '复盘看板',
        columns: [
          {
            name: '做得好的',
            color: 'green',
            notes: ['需求评审提前一周', '每日站会不超过 15 分钟', '测试用例覆盖主要流程'],
          },
          {
            name: '有问题的',
            color: 'red',
            notes: ['中途换了两次方案', '联调时间不够', '上线当晚才发现漏配'],
          },
          {
            name: '下次改进',
            color: 'blue',
            notes: ['方案定稿后变更要评估影响', '联调至少留一周'],
          },
          { name: '要表扬的', color: 'yellow', notes: ['客服连夜整理常见问题'] },
        ],
      },
      {
        kind: 'table',
        title: '行动项',
        rows: [
          ['要做的事', '负责人', '完成时间'],
          ['写一份变更流程', '待定', '7 月 5 日'],
          ['上线检查清单', '待定', '7 月 10 日'],
        ],
      },
    ],
  },
  roadmap: {
    name: '计划路线图',
    about: '按时间排出阶段和里程碑，谁在什么时候做什么',
    title: '新门店开业计划',
    subtitle: '四个月，从选址到开业',
    parts: [
      {
        kind: 'timeline',
        title: '里程碑',
        items: [
          { when: '3 月上旬', text: '选址确定', about: '签订租赁合同' },
          { when: '4 月上旬', text: '设计定稿', about: '通过消防审核' },
          { when: '5 月中旬', text: '装修完工', about: '设备进场' },
          { when: '6 月上旬', text: '试营业', about: '收集一周反馈' },
          { when: '6 月下旬', text: '正式开业', about: '开业活动三天' },
        ],
      },
      {
        kind: 'grid',
        title: '分工安排',
        columns: ['3 月', '4 月', '5 月', '6 月'],
        rows: [
          { name: '选址装修', color: 'blue', cells: ['比选三处', '出图报审', '施工', '验收'] },
          { name: '人员', color: 'green', cells: ['', '发布招聘', '面试录用', '岗前培训'] },
          { name: '采购', color: 'orange', cells: ['', '设备比价', '设备下单', '首批备货'] },
          { name: '推广', color: 'purple', cells: ['', '', '预热内容', '开业活动'] },
        ],
      },
    ],
  },
  matrix: {
    name: '四象限分析',
    about: '按两个标准把事情分成四类，定下先后',
    title: '本季度工作排序',
    subtitle: '按重要和紧急来分，左上角先排时间',
    parts: [
      {
        kind: 'matrix',
        title: '重要与紧急',
        across: { name: '紧急程度', low: '不急', high: '很急' },
        up: { name: '重要程度', low: '一般', high: '重要' },
        quarters: ['排进计划', '马上处理', '有空再说', '交给别人'],
        notes: [
          { text: '梳理核心客户名单', in: 1 },
          { text: '搭建新人培训材料', in: 1 },
          { text: '客户投诉回复', in: 2 },
          { text: '月底报税资料', in: 2 },
          { text: '整理旧文件', in: 3 },
          { text: '会议室预订', in: 4 },
          { text: '日常报表汇总', in: 4 },
        ],
      },
      {
        kind: 'columns',
        title: '接下来怎么做',
        columns: [
          { name: '这周', color: 'red', notes: ['回复投诉', '交报税资料'] },
          { name: '这个月', color: 'blue', notes: ['核心客户名单', '培训材料初稿'] },
          { name: '不做了', color: 'gray', notes: ['重复的日报'] },
        ],
      },
    ],
  },
  org: {
    name: '组织架构',
    about: '部门和岗位的上下级关系，谁归谁管',
    title: '公司组织架构',
    subtitle: '部门与岗位示例，换成你们自己的即可',
    parts: [
      {
        kind: 'tree',
        title: '架构图',
        root: {
          text: '总经理',
          children: [
            {
              text: '市场部',
              children: [{ text: '品牌组' }, { text: '渠道组' }],
            },
            {
              text: '产品技术部',
              children: [{ text: '产品组' }, { text: '开发组' }, { text: '测试组' }],
            },
            {
              text: '运营部',
              children: [{ text: '客服组' }, { text: '仓储组' }],
            },
            {
              text: '职能部',
              children: [{ text: '人事' }, { text: '财务' }],
            },
          ],
        },
      },
    ],
  },
};
