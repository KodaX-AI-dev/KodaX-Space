import type { SheetTemplateText } from './index.js';

const STATES = ['未开始', '进行中', '已完成', '已延期'];

export const ZH: Readonly<Record<string, SheetTemplateText>> = {
  budget: {
    name: '预算与实际',
    about: '每项花费的计划和实际，超支自动标红，按渠道汇总',
    title: '春季推广预算',
    tabs: [
      {
        name: '明细',
        changes: [
          {
            op: 'table',
            columns: [
              { name: '项目', width: 150 },
              { name: '渠道', options: ['线上投放', '活动', '内容', '物料'], width: 112 },
              { name: '计划', format: 'money0', width: 96 },
              { name: '实际', format: 'money0', width: 96 },
              { name: '差额', format: 'change', width: 88 },
              { name: '负责人', width: 84 },
            ],
            rows: [
              ['社交媒体投放', '线上投放', 90000, 84000, '=C2-D2', '林晓'],
              ['达人合作', '线上投放', 60000, 67500, '=C3-D3', '林晓'],
              ['发布会场地', '活动', 50000, 42000, '=C4-D4', '陈默'],
              ['城市快闪店', '活动', 35000, 33000, '=C5-D5', '陈默'],
              ['品牌短片', '内容', 75000, 79000, '=C6-D6', '周然'],
              ['图文与海报', '内容', 18000, 16500, '=C7-D7', '周然'],
              ['试用装', '物料', 48000, 43500, '=C8-D8', '何琳'],
              ['门店陈列', '物料', 26000, 27200, '=C9-D9', '何琳'],
            ],
            total: ['合计', '', '=SUM(C2:C9)', '=SUM(D2:D9)', '=C10-D10'],
          },
          {
            op: 'rule',
            rule: {
              range: 'E2:E10',
              when: { is: 'lt', value: 0 },
              look: { fill: '#F8D0CB', color: '#9C2A20' },
            },
          },
        ],
      },
      {
        name: '按渠道',
        changes: [
          {
            op: 'table',
            columns: [
              { name: '渠道', width: 112 },
              { name: '计划', format: 'money0', width: 96 },
              { name: '实际', format: 'money0', width: 96 },
              { name: '用掉', format: 'percent', width: 80 },
            ],
            rows: ['线上投放', '活动', '内容', '物料'].map((name, at) => [
              name,
              `=SUMIFS(明细!C$2:C$9,明细!$B$2:$B$9,A${at + 2})`,
              `=SUMIFS(明细!D$2:D$9,明细!$B$2:$B$9,A${at + 2})`,
              `=IFERROR(C${at + 2}/B${at + 2},0)`,
            ]),
            total: ['合计', '=SUM(B2:B5)', '=SUM(C2:C5)', '=IFERROR(C6/B6,0)'],
          },
          {
            op: 'rule',
            rule: {
              range: 'D2:D5',
              when: { is: 'gt', value: 1 },
              look: { fill: '#F8D0CB', color: '#9C2A20' },
            },
          },
          {
            op: 'chart',
            chart: {
              ...{
                kind: 'bar',
                title: '各渠道计划和实际',
                names: 'A2:A5',
                at: 'F2',
                w: 420,
                h: 260,
              },
              series: [
                { name: '=B1', values: 'B2:B5' },
                { name: '=C1', values: 'C2:C5' },
              ],
            },
          },
        ],
      },
    ],
  },
  sales: {
    name: '销售跟进',
    about: '客户、阶段、金额和下一步，漏斗自动统计',
    title: '四季度销售跟进',
    tabs: [
      {
        name: '客户',
        changes: [
          {
            op: 'table',
            columns: [
              { name: '客户', width: 128 },
              {
                name: '阶段',
                options: ['初步接触', '需求确认', '报价中', '已成交', '已流失'],
                width: 108,
              },
              { name: '预计金额', format: 'money0', width: 104 },
              { name: '把握', format: 'percent', width: 72 },
              { name: '加权金额', format: 'money0', width: 104 },
              { name: '下次跟进', format: 'date', width: 108 },
              { name: '下一步', width: 168 },
            ],
            rows: [
              ['云桥科技', '报价中', 280000, 0.6, '=C2*D2', '2026-12-28', '确认付款方式'],
              ['南山医疗', '需求确认', 460000, 0.4, '=C3*D3', '2026-12-29', '安排产品演示'],
              ['知行教育', '已成交', 150000, 1, '=C4*D4', '2027-01-04', '移交实施'],
              ['远航物流', '初步接触', 320000, 0.2, '=C5*D5', '2027-01-06', '约见负责人'],
              ['青禾食品', '报价中', 210000, 0.5, '=C6*D6', '2026-12-26', '补充案例'],
              ['海图设计', '已流失', 90000, 0, '=C7*D7', '', '半年后回访'],
              ['星野酒店', '需求确认', 380000, 0.4, '=C8*D8', '2026-12-30', '梳理需求清单'],
            ],
            total: ['合计', '', '=SUM(C2:C8)', '', '=SUM(E2:E8)'],
          },
          {
            op: 'rule',
            rule: {
              range: 'F2:F8',
              when: { is: 'lt', value: '=TODAY()' },
              look: { color: '#B3261E', bold: true },
            },
          },
        ],
      },
      {
        name: '漏斗',
        changes: [
          {
            op: 'table',
            columns: [
              { name: '阶段', width: 112 },
              { name: '客户数', format: 'integer', width: 80 },
              { name: '金额', format: 'money0', width: 112 },
            ],
            rows: ['初步接触', '需求确认', '报价中', '已成交', '已流失'].map((name, at) => [
              name,
              `=COUNTIF(客户!$B$2:$B$8,A${at + 2})`,
              `=SUMIFS(客户!$C$2:$C$8,客户!$B$2:$B$8,A${at + 2})`,
            ]),
          },
          {
            op: 'chart',
            chart: {
              ...{ kind: 'row', title: '各阶段金额', names: 'A2:A6', at: 'E2', w: 420, h: 250 },
              series: [{ name: '=C1', values: 'C2:C6' }],
            },
          },
        ],
      },
    ],
  },
  project: {
    name: '项目排期',
    about: '任务、负责人、起止日期和进度，延期自动标出',
    title: '会员小程序上线排期',
    tabs: [
      {
        name: '任务',
        changes: [
          {
            op: 'table',
            columns: [
              { name: '任务', width: 176 },
              { name: '负责人', width: 80 },
              { name: '开始', format: 'day', width: 88 },
              { name: '结束', format: 'day', width: 88 },
              { name: '工作日', format: 'integer', width: 72 },
              { name: '状态', options: STATES, width: 96 },
              { name: '进度', format: 'percent', width: 120 },
            ],
            rows: [
              ['需求确认', '周然', '2026-12-01', '2026-12-05', '=NETWORKDAYS(C2,D2)', '已完成', 1],
              [
                '交互与视觉',
                '何琳',
                '2026-12-06',
                '2026-12-16',
                '=NETWORKDAYS(C3,D3)',
                '已完成',
                1,
              ],
              [
                '前端开发',
                '陈默',
                '2026-12-14',
                '2026-12-31',
                '=NETWORKDAYS(C4,D4)',
                '进行中',
                0.55,
              ],
              [
                '接口联调',
                '林晓',
                '2026-12-21',
                '2027-01-08',
                '=NETWORKDAYS(C5,D5)',
                '进行中',
                0.3,
              ],
              [
                '历史会员导入',
                '林晓',
                '2026-12-18',
                '2026-12-23',
                '=NETWORKDAYS(C6,D6)',
                '已延期',
                0.7,
              ],
              [
                '测试与修复',
                '吴桐',
                '2027-01-06',
                '2027-01-15',
                '=NETWORKDAYS(C7,D7)',
                '未开始',
                0,
              ],
              ['灰度发布', '周然', '2027-01-18', '2027-01-20', '=NETWORKDAYS(C8,D8)', '未开始', 0],
            ],
          },
          { op: 'rule', rule: { range: 'G2:G8', bar: '#9DC1EA' } },
          {
            op: 'write',
            at: 'I1',
            rows: [
              ['整体进度', '=SUMPRODUCT(E2:E8,G2:G8)/SUM(E2:E8)'],
              ['已完成', '=COUNTIF(F2:F8,"已完成")'],
              ['已延期', '=COUNTIF(F2:F8,"已延期")'],
            ],
          },
          { op: 'format', range: 'I1:I3', color: 'muted' },
          { op: 'format', range: 'J1:J3', bold: true, align: 'right' },
          { op: 'format', range: 'J1', format: '0%' },
        ],
      },
    ],
  },
  monthly: {
    name: '月度经营数据',
    about: '收入、成本、毛利和环比，带趋势图',
    title: '2026 年经营数据',
    tabs: [
      {
        name: '经营数据',
        changes: [
          {
            op: 'table',
            columns: [
              { name: '月份', width: 72 },
              { name: '收入', format: 'money0', width: 104 },
              { name: '成本', format: 'money0', width: 104 },
              { name: '毛利', format: 'money0', width: 104 },
              { name: '毛利率', format: 'percent1', width: 84 },
              { name: '收入环比', format: '+0.0%;-0.0%;0.0%', width: 92 },
            ],
            rows: [
              [820000, 531000],
              [764000, 502000],
              [905000, 566000],
              [942000, 580000],
              [988000, 612000],
              [1035000, 629000],
              [1012000, 634000],
              [1096000, 665000],
              [1158000, 690000],
              [1204000, 712000],
              [1321000, 779000],
              [1286000, 748000],
            ].map(([income, cost], at) => [
              `${at + 1}月`,
              income!,
              cost!,
              `=B${at + 2}-C${at + 2}`,
              `=D${at + 2}/B${at + 2}`,
              at === 0 ? '' : `=B${at + 2}/B${at + 1}-1`,
            ]),
            total: ['全年', '=SUM(B2:B13)', '=SUM(C2:C13)', '=SUM(D2:D13)', '=D14/B14'],
          },
          {
            op: 'rule',
            rule: { range: 'F3:F13', when: { is: 'lt', value: 0 }, look: { color: '#B3261E' } },
          },
          {
            op: 'chart',
            chart: {
              ...{ kind: 'line', title: '收入和毛利', names: 'A2:A13', at: 'H2', w: 480, h: 280 },
              series: [
                { name: '=B1', values: 'B2:B13' },
                { name: '=D1', values: 'D2:D13' },
              ],
            },
          },
        ],
      },
    ],
  },
  stock: {
    name: '库存盘点',
    about: '入库、出库和结存，低于安全库存自动提醒',
    title: '门店库存盘点',
    tabs: [
      {
        name: '库存',
        changes: [
          {
            op: 'table',
            columns: [
              { name: '编号', format: 'text', width: 76 },
              { name: '商品', width: 136 },
              { name: '分类', options: ['咖啡豆', '乳制品', '杯具', '周边'], width: 92 },
              { name: '期初', format: 'integer', width: 72 },
              { name: '入库', format: 'integer', width: 72 },
              { name: '出库', format: 'integer', width: 72 },
              { name: '结存', format: 'integer', width: 72 },
              { name: '安全库存', format: 'integer', width: 84 },
              { name: '提醒', width: 76, align: 'center' },
            ],
            rows: [
              ['001', '哥伦比亚豆 1kg', '咖啡豆', 42, 60, 71],
              ['002', '埃塞俄比亚豆 1kg', '咖啡豆', 30, 20, 38],
              ['003', '鲜牛奶 1L', '乳制品', 80, 240, 266],
              ['004', '燕麦奶 1L', '乳制品', 36, 48, 70],
              ['005', '热饮纸杯 12oz', '杯具', 1200, 2000, 2650],
              ['006', '随行杯', '周边', 25, 30, 18],
            ].map((row, at) => [
              ...row,
              `=D${at + 2}+E${at + 2}-F${at + 2}`,
              [20, 15, 60, 24, 500, 10][at]!,
              `=IF(G${at + 2}<H${at + 2},"该补货","充足")`,
            ]),
          },
          {
            op: 'rule',
            rule: {
              range: 'I2:I7',
              when: { is: 'eq', value: '该补货' },
              look: { fill: '#F8D0CB', color: '#9C2A20', bold: true },
            },
          },
        ],
      },
    ],
  },
  expense: {
    name: '费用报销单',
    about: '带边框的表单，金额自动合计，可打印签字',
    title: '差旅费用报销单',
    tabs: [
      {
        name: '报销单',
        changes: [
          {
            op: 'write',
            at: 'A1',
            rows: [['差旅费用报销单'], ['报销人', '', '部门', '', '日期', '']],
          },
          { op: 'merge', range: 'A1:F1' },
          { op: 'format', range: 'A1', size: 16, bold: true, align: 'center' },
          { op: 'size', sizes: { '1': 44, A: 104, B: 104, C: 200, D: 92, E: 84, F: 92 } },
          { op: 'format', range: 'A2:E2', align: 'center' },
          { op: 'border', range: 'A2:F2', sides: 'all', color: 'line' },
          {
            op: 'table',
            at: 'A3',
            columns: [
              { name: '日期', format: 'date' },
              { name: '类别', options: ['交通', '住宿', '餐饮', '其他'] },
              { name: '说明' },
              { name: '单价', format: 'money' },
              { name: '数量', format: '0' },
              { name: '金额', format: 'money' },
            ],
            rows: [
              ['2026-12-08', '交通', '高铁 上海—杭州', 73, 2],
              ['2026-12-08', '住宿', '西湖边酒店', 468, 1],
              ['2026-12-09', '餐饮', '客户午餐', 326, 1],
              ['2026-12-09', '交通', '市内打车', 58, 3],
              ['', '', '', '', ''],
              ['', '', '', '', ''],
            ].map((row, at) => [...row, `=IF(D${at + 4}="","",D${at + 4}*E${at + 4})`]),
            total: ['合计', '', '', '', '', '=SUM(F4:F9)'],
          },
          { op: 'write', at: 'A12', rows: [['报销人签字：', '', '主管签字：', '', '财务签字：']] },
          { op: 'freeze' },
          { op: 'filter', range: null },
          { op: 'gridlines', on: false },
        ],
      },
    ],
  },
  roster: {
    name: '排班表',
    about: '一周早中晚班，工时和每天人数自动统计',
    title: '门店一周排班',
    tabs: [
      {
        name: '排班',
        changes: [
          {
            op: 'table',
            columns: [
              { name: '员工', width: 80 },
              ...['周一', '周二', '周三', '周四', '周五', '周六', '周日'].map((name) => ({
                name,
                options: [
                  { text: '早班', color: '#FBE3B8' },
                  { text: '中班', color: '#CFE0F5' },
                  { text: '晚班', color: '#E2D8F3' },
                  { text: '休', color: '#E3E6EA' },
                ],
                width: 80,
              })),
              { name: '工时', format: 'integer', width: 72 },
            ],
            rows: [
              ['林晓', '早班', '早班', '中班', '休', '早班', '晚班', '休'],
              ['陈默', '晚班', '休', '早班', '早班', '中班', '中班', '早班'],
              ['周然', '中班', '中班', '晚班', '晚班', '休', '早班', '中班'],
              ['何琳', '休', '晚班', '休', '中班', '晚班', '早班', '晚班'],
              ['吴桐', '早班', '中班', '早班', '休', '早班', '休', '早班'],
            ].map((row, at) => [...row, `=COUNTIF(B${at + 2}:H${at + 2},"*班")*8`]),
          },
          {
            op: 'write',
            at: 'A8',
            rows: [
              [
                '上班人数',
                ...['B', 'C', 'D', 'E', 'F', 'G', 'H'].map((c) => `=COUNTIF(${c}2:${c}6,"*班")`),
              ],
            ],
          },
          { op: 'format', range: 'A8:H8', bold: true, fill: 'soft' },
          { op: 'format', range: 'B8:H8', align: 'center' },
          {
            op: 'rule',
            rule: { range: 'B8:H8', when: { is: 'lt', value: 4 }, look: { color: '#B3261E' } },
          },
        ],
      },
    ],
  },
  event: {
    name: '活动筹备清单',
    about: '事项、截止日、预算和完成情况，打勾即可',
    title: '新品发布会筹备清单',
    tabs: [
      {
        name: '清单',
        changes: [
          {
            op: 'table',
            columns: [
              { name: '完成', check: true, width: 64 },
              { name: '事项', width: 200 },
              { name: '类别', options: ['场地', '物料', '嘉宾', '传播'], width: 88 },
              { name: '负责人', width: 80 },
              { name: '截止', format: 'day', width: 92 },
              { name: '预算', format: 'money0', width: 96 },
            ],
            rows: [
              [true, '确定场地并付定金', '场地', '陈默', '2026-12-10', 30000],
              [true, '嘉宾邀请函', '嘉宾', '林晓', '2026-12-15', 2000],
              [false, '舞台与灯光方案', '场地', '陈默', '2026-12-28', 45000],
              [false, '签到物料与指引牌', '物料', '何琳', '2027-01-05', 8000],
              [false, '媒体名单与新闻稿', '传播', '周然', '2027-01-08', 0],
              [false, '直播链路测试', '传播', '吴桐', '2027-01-12', 12000],
              [false, '伴手礼', '物料', '何琳', '2027-01-12', 26000],
            ],
            total: ['', '合计', '', '', '', '=SUM(F2:F8)'],
          },
          {
            op: 'write',
            at: 'H1',
            rows: [
              ['已完成', '=COUNTIF(A2:A8,TRUE)&" / "&COUNTA(B2:B8)'],
              ['还要花', '=SUMIFS(F2:F8,A2:A8,FALSE)'],
            ],
          },
          { op: 'format', range: 'H1:H2', color: 'muted' },
          { op: 'format', range: 'I1:I2', bold: true, align: 'right' },
        ],
      },
    ],
  },
};
