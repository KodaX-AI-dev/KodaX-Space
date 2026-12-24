// What a slash finds, and the dates and labels in the text that can be pressed.
import assert from 'node:assert/strict';
import test from 'node:test';
import { DOC_MARKER, DOC_MARKS, type DocBlock } from '@kodax-space/space-ipc-schema';
import { messages } from '../../i18n/messages.js';
import { dateAt, fullDate, weeksOf } from './docDates.js';
import { DOC_INSERTS, fitsAt, isMeant } from './docInserts.js';
import { docLabels, isLabel, ownLabels } from './docLabels.js';

const found = (typed: string, spot = { inWords: false, behindWords: true }): string[] =>
  DOC_INSERTS.flat()
    .map((item) => ({ item, name: messages['zh-CN'][item.name] }))
    .filter(({ item, name }) => fitsAt(item, spot) && isMeant(item, name, typed))
    .map(({ name }) => name);

test('a thing is found by its name, by its syllables and in English', () => {
  assert.deepEqual(found('表'), ['表格', '图表']);
  assert.deepEqual(found('biaoge'), ['表格']);
  assert.deepEqual(found('BG'), ['表格']);
  assert.deepEqual(found('foot'), ['脚注']);
  assert.deepEqual(found('zzz'), []);
  assert.equal(found('').length, DOC_INSERTS.flat().length);
});

test('inside a sentence there is only what fits into one', () => {
  assert.deepEqual(found('', { inWords: true, behindWords: true }), ['状态标签', '日期', '脚注']);
  assert.deepEqual(found('脚', { inWords: false, behindWords: false }), []);
});

test('another day is written the way the first one was', () => {
  const write = (text: string, at: number): string | undefined =>
    dateAt(text, at)?.write(new Date(2027, 0, 5));
  assert.equal(write('截止 2026 年 10 月 12 日前', 8), '2027 年 1 月 5 日');
  assert.equal(write('截止2026年10月12日前', 8), '2027年1月5日');
  assert.equal(write('2026-10-12', 3), '2027-01-05');
  assert.equal(write('2026/9/8', 3), '2027/1/5');
  assert.equal(write('by October 12, 2026.', 6), 'January 5, 2027');
  assert.equal(fullDate(new Date(2027, 0, 5), true), '2027 年 1 月 5 日');
});

test('what only looks like a date is left alone', () => {
  assert.equal(dateAt('2026-13-40', 3), null);
  assert.equal(dateAt('2026-02-30', 3), null);
  assert.equal(dateAt('电话 010-2026-10-12-3', 10), null);
  // Next to one, whoever presses means to write there.
  assert.equal(dateAt('2026-10-12', 10), null);
});

test('a month begins on the first day of its week', () => {
  const [monday, sunday] = [weeksOf(new Date(2026, 10, 1), 1), weeksOf(new Date(2026, 10, 1), 0)];
  assert.equal(monday[0]!.toDateString(), new Date(2026, 9, 26).toDateString());
  assert.equal(sunday[0]!.toDateString(), new Date(2026, 10, 1).toDateString());
  assert.equal(monday.length, 42);
});

test('a label is a few words on a color, and not what a marker pen left', () => {
  assert.ok(isLabel('进行中', DOC_MARKS.blue));
  assert.ok(!isLabel('重点', DOC_MARKER));
  assert.ok(!isLabel('这一整句话是有人自己标出来的', DOC_MARKS.blue));
  assert.ok(!isLabel('x', '#123456'));
  assert.equal(docLabels('zh-CN').length, docLabels('en-US').length);
  const blocks: DocBlock[] = [
    { type: 'text', id: 'b1', runs: [{ text: '等拍板', highlight: DOC_MARKS.pink }] },
    { type: 'table', id: 'b2', rows: [[[{ text: '进行中', highlight: DOC_MARKS.blue }]]] },
  ];
  assert.deepEqual(ownLabels(blocks, 'zh-CN'), [{ text: '等拍板', color: DOC_MARKS.pink }]);
});
