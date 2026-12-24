// What the functions do and what they take, in a few words. In Chinese they can be looked for by
// what they do: "=求和" finds SUM.

import type { MessageKey } from '../../i18n/messages.js';

type Help = readonly [args: string, zh: string, argsEn: string, en: string];
const HELP: Readonly<Record<string, Help>> = {
  SUM: ['区域, …', '求和', 'range, …', 'Adds up numbers'],
  SUMIF: [
    '条件区域, 条件, 求和区域',
    '按一个条件求和',
    'range, criterion, sum range',
    'Adds up where a condition is met',
  ],
  SUMIFS: [
    '求和区域, 条件区域, 条件, …',
    '按多个条件求和',
    'sum range, range, criterion, …',
    'Adds up where every condition is met',
  ],
  SUMPRODUCT: [
    '区域, 区域, …',
    '对应相乘再求和',
    'range, range, …',
    'Multiplies cell by cell and adds up',
  ],
  SUBTOTAL: [
    '方式, 区域',
    '分类汇总，9 是求和，1 是平均',
    'kind, range',
    'Sum (9), average (1) and others',
  ],
  AVERAGE: ['区域, …', '平均值', 'range, …', 'The average'],
  AVERAGEIF: [
    '条件区域, 条件, 平均区域',
    '按一个条件求平均',
    'range, criterion, average range',
    'The average where a condition is met',
  ],
  AVERAGEIFS: [
    '平均区域, 条件区域, 条件, …',
    '按多个条件求平均',
    'average range, range, criterion, …',
    'The average where every condition is met',
  ],
  COUNT: ['区域, …', '数字的个数', 'range, …', 'How many numbers there are'],
  COUNTA: ['区域, …', '非空格子的个数', 'range, …', 'How many cells are not empty'],
  COUNTBLANK: ['区域', '空格子的个数', 'range', 'How many cells are empty'],
  COUNTIF: ['区域, 条件', '按一个条件计数', 'range, criterion', 'How many cells meet a condition'],
  COUNTIFS: [
    '区域, 条件, …',
    '按多个条件计数',
    'range, criterion, …',
    'How many rows meet every condition',
  ],
  MAX: ['区域, …', '最大值', 'range, …', 'The largest'],
  MIN: ['区域, …', '最小值', 'range, …', 'The smallest'],
  MAXIFS: [
    '取值区域, 条件区域, 条件, …',
    '满足条件的最大值',
    'range, range, criterion, …',
    'The largest that meets the conditions',
  ],
  MINIFS: [
    '取值区域, 条件区域, 条件, …',
    '满足条件的最小值',
    'range, range, criterion, …',
    'The smallest that meets the conditions',
  ],
  MEDIAN: ['区域, …', '中位数', 'range, …', 'The middle value'],
  LARGE: ['区域, 第几', '第几大的数', 'range, place', 'The nth largest'],
  SMALL: ['区域, 第几', '第几小的数', 'range, place', 'The nth smallest'],
  RANK: ['数字, 区域, 升序', '排名', 'number, range, rising', 'The place of a number among others'],
  STDEV: ['区域, …', '标准差', 'range, …', 'The standard deviation'],
  PERCENTILE: ['区域, 比例', '百分位数', 'range, share', 'The value at a percentile'],
  IF: [
    '条件, 成立时, 不成立时',
    '判断，如果成立就…否则…',
    'test, then, otherwise',
    'One or the other',
  ],
  IFS: ['条件, 结果, …', '依次判断多个条件', 'test, result, …', 'The first that holds'],
  IFERROR: [
    '算式, 出错时',
    '出错时改为显示别的',
    'value, if it fails',
    'Something else in place of an error',
  ],
  IFNA: [
    '算式, 找不到时',
    '找不到时改为显示别的',
    'value, if not found',
    'Something else when nothing is found',
  ],
  AND: ['条件, …', '全部成立', 'test, …', 'Whether all hold'],
  OR: ['条件, …', '任意一个成立', 'test, …', 'Whether one holds'],
  NOT: ['条件', '反过来', 'test', 'The opposite'],
  SWITCH: ['值, 等于, 结果, …', '按值对应结果', 'value, case, result, …', 'The result for a value'],
  VLOOKUP: [
    '找什么, 表格, 第几列, 近似',
    '按第一列查找，返回同一行',
    'what, table, column, near',
    'Looks down the first column',
  ],
  XLOOKUP: [
    '找什么, 在哪找, 返回哪里, 找不到时',
    '查找，左右都可以',
    'what, where, return, if not found',
    'Looks something up either way',
  ],
  HLOOKUP: [
    '找什么, 表格, 第几行, 近似',
    '按第一行查找',
    'what, table, row, near',
    'Looks along the first row',
  ],
  INDEX: [
    '区域, 第几行, 第几列',
    '取区域里的某一格',
    'range, row, column',
    'The cell at a place in a range',
  ],
  MATCH: ['找什么, 区域, 0', '在第几个位置', 'what, range, 0', 'The place of a value in a range'],
  ROUND: ['数字, 小数位', '四舍五入', 'number, places', 'Rounds'],
  ROUNDUP: ['数字, 小数位', '向上取整', 'number, places', 'Rounds up'],
  ROUNDDOWN: ['数字, 小数位', '向下取整', 'number, places', 'Rounds down'],
  INT: ['数字', '取整', 'number', 'The whole number below'],
  MOD: ['数字, 除数', '余数', 'number, by', 'What is left of a division'],
  ABS: ['数字', '绝对值', 'number', 'Without its sign'],
  PRODUCT: ['数字, …', '相乘', 'number, …', 'Multiplies'],
  POWER: ['数字, 次方', '乘方', 'number, power', 'To a power'],
  SQRT: ['数字', '平方根', 'number', 'The square root'],
  TODAY: ['', '今天的日期', '', 'Today'],
  NOW: ['', '现在的日期和时间', '', 'Now'],
  DATE: ['年, 月, 日', '拼成日期', 'year, month, day', 'A date'],
  YEAR: ['日期', '年份', 'date', 'The year'],
  MONTH: ['日期', '月份', 'date', 'The month'],
  DAY: ['日期', '几号', 'date', 'The day of the month'],
  WEEKDAY: ['日期, 2', '星期几，2 表示周一是 1', 'date, 2', 'The day of the week'],
  DATEDIF: [
    '开始, 结束, "D"',
    '相差多少天、月或年',
    'from, to, "D"',
    'Days, months or years between',
  ],
  DAYS: ['结束, 开始', '相差天数', 'to, from', 'Days between'],
  EDATE: ['日期, 月数', '几个月以后', 'date, months', 'Some months later'],
  EOMONTH: ['日期, 月数', '月末日期', 'date, months', 'The end of a month'],
  NETWORKDAYS: ['开始, 结束, 假期', '工作日天数', 'from, to, holidays', 'Working days between'],
  WORKDAY: [
    '日期, 天数, 假期',
    '几个工作日以后',
    'date, days, holidays',
    'Some working days later',
  ],
  TEXT: ['数字, "格式"', '按格式变成文字', 'number, "format"', 'A number as words in a format'],
  CONCAT: ['内容, …', '连接文字', 'value, …', 'Joins words'],
  TEXTJOIN: [
    '分隔符, 忽略空, 内容, …',
    '用分隔符连接',
    'between, skip empty, value, …',
    'Joins words with something between',
  ],
  LEFT: ['文字, 几个字', '取左边几个字', 'text, count', 'The first letters'],
  RIGHT: ['文字, 几个字', '取右边几个字', 'text, count', 'The last letters'],
  MID: ['文字, 从第几个, 几个字', '取中间几个字', 'text, from, count', 'Letters in the middle'],
  LEN: ['文字', '几个字', 'text', 'How many letters'],
  TRIM: ['文字', '去掉多余空格', 'text', 'Without extra spaces'],
  SUBSTITUTE: ['文字, 原来的, 换成', '替换文字', 'text, old, new', 'Other words in place of some'],
  FIND: ['找什么, 文字', '在文字里的位置', 'what, text', 'The place of some words'],
  VALUE: ['文字', '文字变成数字', 'text', 'Words as a number'],
  ISBLANK: ['格子', '是不是空的', 'cell', 'Whether a cell is empty'],
  ISNUMBER: ['格子', '是不是数字', 'cell', 'Whether it is a number'],
  PMT: ['利率, 期数, 本金', '每期还款', 'rate, periods, principal', 'The payment of a loan'],
  NPV: ['利率, 现金流, …', '净现值', 'rate, flows, …', 'The net present value'],
  IRR: ['现金流', '内部收益率', 'flows', 'The internal rate of return'],
  RANDBETWEEN: ['最小, 最大', '随机整数', 'from, to', 'A random whole number'],
};

/** Those people use most come first when little has been typed. */
const NAMES: readonly string[] = Object.keys(HELP);

/** The functions by what they are for, to be looked through. */
export const SHEET_HELP_GROUPS: readonly (readonly [MessageKey, readonly string[]])[] = [
  ['sheets.functions.usual', ['SUM', 'AVERAGE', 'COUNT', 'COUNTA', 'MAX', 'MIN', 'IF', 'ROUND']],
  [
    'sheets.functions.conditions',
    [
      ...['SUMIF', 'SUMIFS', 'COUNTIF', 'COUNTIFS', 'AVERAGEIF', 'AVERAGEIFS', 'MAXIFS', 'MINIFS'],
      ...['IFS', 'IFERROR', 'IFNA', 'AND', 'OR', 'NOT', 'SWITCH'],
    ],
  ],
  ['sheets.functions.lookup', ['XLOOKUP', 'VLOOKUP', 'HLOOKUP', 'INDEX', 'MATCH']],
  [
    'sheets.functions.days',
    [
      ...['TODAY', 'NOW', 'DATE', 'YEAR', 'MONTH', 'DAY', 'WEEKDAY', 'DATEDIF', 'DAYS', 'EDATE'],
      ...['EOMONTH', 'NETWORKDAYS', 'WORKDAY'],
    ],
  ],
  [
    'sheets.functions.words',
    [
      ...['CONCAT', 'TEXTJOIN', 'LEFT', 'RIGHT', 'MID', 'LEN', 'TRIM', 'SUBSTITUTE', 'FIND'],
      ...['TEXT', 'VALUE'],
    ],
  ],
  [
    'sheets.functions.numbers',
    [
      ...['SUMPRODUCT', 'SUBTOTAL', 'COUNTBLANK', 'MEDIAN', 'LARGE', 'SMALL', 'RANK', 'STDEV'],
      ...['PERCENTILE', 'ROUNDUP', 'ROUNDDOWN', 'INT', 'MOD', 'ABS', 'PRODUCT', 'POWER', 'SQRT'],
      ...['RANDBETWEEN', 'PMT', 'NPV', 'IRR', 'ISBLANK', 'ISNUMBER'],
    ],
  ],
];

export function helpFor(
  name: string,
  locale: string,
): { readonly args: string; readonly what: string } | null {
  const help = HELP[name.toUpperCase()];
  if (!help) return null;
  return locale.startsWith('zh')
    ? { args: help[0], what: help[1] }
    : { args: help[2], what: help[3] };
}

/** The functions someone may mean by what they have typed so far: a name, or what it does. */
export function functionsFor(typed: string, locale = 'zh', most = 12): readonly string[] {
  const wanted = typed.toUpperCase();
  const isChinese = /[\u4e00-\u9fff]/.test(typed);
  if (isChinese) return NAMES.filter((name) => HELP[name]![1].includes(typed)).slice(0, most);
  const starts = NAMES.filter((name) => name.startsWith(wanted));
  const has = NAMES.filter((name) => !name.startsWith(wanted) && name.includes(wanted));
  const says = locale.startsWith('zh')
    ? []
    : NAMES.filter(
        (name) => !name.includes(wanted) && HELP[name]![3].toUpperCase().includes(wanted),
      );
  return [...starts, ...(wanted.length > 1 ? [...has, ...(most > 12 ? says : [])] : [])].slice(
    0,
    most,
  );
}
