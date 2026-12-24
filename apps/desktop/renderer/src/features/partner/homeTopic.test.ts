import assert from 'node:assert/strict';
import test from 'node:test';
import {
  draftKind,
  draftTopic,
  templateNamed,
  wantsBoard,
  wantsDeck,
  wantsDocument,
  wantsSheet,
} from './homeTopic.js';

test('the sample takes the name of what is being asked for', () => {
  for (const [draft, topic] of [
    ['做一份三季度经营复盘 PPT，给管理层看', '三季度经营复盘'],
    ['做一份关于新品上市的 PPT，给【受众】看', '新品上市'],
    ['帮我写一篇年会通知', '年会通知'],
    ['季度汇报', '季度汇报'],
    ['请根据附件，整理一份门店巡检总结。要简短', '门店巡检总结'],
    ['Slides about the spring launch for investors', 'the spring launch'],
  ] as const)
    assert.equal(draftTopic(draft), topic, draft);
});

test('blanks, commands and single characters leave the sample as it is', () => {
  for (const draft of ['', '  ', '/clear', '做', '做一份关于【主题】的 PPT，给【受众】看'])
    assert.equal(draftTopic(draft), null, draft);
});

test('a long sentence is cut to what a cover can hold', () => {
  const topic = draftTopic('做一份我们公司明年在华东地区拓展二十家直营门店的可行性分析')!;
  assert.equal(topic.length, 23);
  assert.ok(topic.endsWith('…'));
});

test('the stage shows the kind of work the words ask for', () => {
  assert.equal(draftKind('根据这份报告做个 PPT'), 'slides');
  assert.equal(draftKind('把销售数据整理成表格'), 'spreadsheet');
  assert.equal(draftKind('帮我起草一封邮件'), 'document');
  assert.equal(draftKind('画个请假的流程图'), 'whiteboard');
  assert.equal(draftKind('给董事会看三季度情况'), null);
});

test('only a request for a new deck has its look chosen', () => {
  for (const request of [
    '做一份三季度经营复盘 PPT，给管理层看',
    '三季度经营复盘PPT',
    '把这篇文章改成 PPT',
    '写一份介绍这款新品的幻灯片',
    'Slides about the spring launch for investors',
    'Make a deck for the board',
  ])
    assert.equal(wantsDeck(request), true, request);
  for (const request of [
    '把这份 PPT 翻译成英文',
    '帮我检查 PPT',
    'PPT 的第三页字太小',
    '写一份门店巡检报告',
    'Summarize this presentation',
    'SLIDES_CREATE',
    '',
  ])
    assert.equal(wantsDeck(request), false, request);
});

test('only a request for a new document has its form chosen', () => {
  for (const request of [
    '写一份三季度市场工作汇报，给管理层看',
    '帮我起草一份放假通知',
    '根据会议录音整理会议纪要',
    'Write a proposal for the members app',
  ])
    assert.equal(wantsDocument(request), true, request);
  for (const request of [
    '把这份合同翻译成英文',
    '检查一下这份报告',
    '根据这份报告做个 PPT',
    '写一份介绍这款新品的幻灯片',
    '把销售数据整理成表格',
    '今天天气怎么样',
    'Summarize this report',
    '',
  ])
    assert.equal(wantsDocument(request), false, request);
});

test('a document keeps the word for what it is in its name', () => {
  assert.equal(draftTopic('写一份三季度市场工作汇报，给管理层看', true), '三季度市场工作汇报');
  assert.equal(draftTopic('排一下下周的班，做成排班表', true), '下周的班');
  assert.equal(draftTopic('建一张客户台账', true), '客户台账');
  assert.equal(draftTopic('排名统计表', true), '排名统计表');
});

test('only a request for something drawn has its board chosen', () => {
  for (const request of [
    '画一张请假审批的流程图',
    '做一个新品上市的思维导图',
    '帮我画一下报销流程',
    '开个白板，整理一次头脑风暴',
    '整理一份公司组织架构图',
    'Draw a flowchart of how we hire',
    'Make a mind map about the spring launch',
  ])
    assert.equal(wantsBoard(request), true, request);
  for (const request of [
    '看看这张流程图哪里不对',
    '做一份讲报销流程的 PPT',
    '写一份流程图的说明文档',
    '写一份报销流程的通知',
    '整理一份头脑风暴会议纪要',
    '做一份包含路线图的产品方案',
    '准备一份头脑风暴活动通知',
    '做一份带时间线的项目计划表',
    '做一个项目时间线表格',
    '做一份头脑风暴的活动预算表',
    'Create a budget with a timeline for the launch',
    'Make a tracker for our roadmap items',
    'Prepare a memo about the product roadmap',
    '画龙点睛是什么意思',
    '',
  ])
    assert.equal(wantsBoard(request), false, request);
  assert.equal(draftTopic('画一张请假审批的流程图', true), '请假审批的流程图');
  assert.equal(draftTopic('画一张请假审批的流程图'), '请假审批');
  assert.equal(draftTopic('画册印刷预算表', true), '画册印刷预算表');
});

test('only a request for a new table has its template chosen', () => {
  for (const request of [
    '做一份春季推广预算表，按渠道汇总',
    '帮我排一下下周的排班表',
    '把销售数据整理成表格',
    '建一个客户台账',
    '做个 Excel，统计每月支出',
    'Make a budget for the spring launch',
  ])
    assert.equal(wantsSheet(request), true, request);
  for (const request of [
    '写一份三季度市场工作汇报',
    '做一份代表大会的方案',
    '整理一下客户表达的意见',
    '看看这张预算表有没有问题',
    '根据这张表做个 PPT',
    '今天天气怎么样',
    'Write a report about the budget',
    '',
  ])
    assert.equal(wantsSheet(request), false, request);
});

test('a template of one’s own is found by its name', () => {
  const all = ['应聘登记表', '登记表模版', '周报', 'Q3 Review template', '1'].map((name) => ({
    name,
  }));
  const found = (request: string): string | undefined => templateNamed(request, all)?.name;
  assert.equal(found('写一份林一的应聘登记表'), '应聘登记表');
  assert.equal(found('做一张访客登记表'), '登记表模版');
  assert.equal(found('按周报写本周的进展'), '周报');
  assert.equal(found('Make a q3 review for the board'), 'Q3 Review template');
  assert.equal(found('做 1 份新品介绍'), undefined);
  // What the text is about, or only mentions, is not what is to be made.
  for (const request of [
    '写一封邮件给张总，说周报明天发他',
    '写一份应聘登记表的填写说明',
    '写一份周报，不要用周报模板',
    'make a budget for the newsletter launch',
  ])
    assert.equal(found(request), undefined, request);
  // About one there already is.
  assert.equal(found('看看这份周报哪里不对，修改一下'), undefined);
});
