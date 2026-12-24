import assert from 'node:assert/strict';
import test from 'node:test';
import { draftKind, draftTopic, wantsDeck, wantsDocument } from './homeTopic.js';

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
});
