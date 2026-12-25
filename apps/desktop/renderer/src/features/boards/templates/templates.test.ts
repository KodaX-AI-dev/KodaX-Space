import assert from 'node:assert/strict';
import test from 'node:test';
import {
  boardExtent,
  boardRoute,
  boardThings,
  isBoxed,
  parseBoard,
} from '@kodax-space/space-ipc-schema';
import { boardTemplatePrompt, likelyBoard, splitBoardTemplate } from '../boardTemplateChoice.js';
import { BOARD_TEMPLATES, boardOfTemplate, boardTemplateText } from './index.js';

for (const locale of ['zh-CN', 'en'])
  test(`every template is a whole board in ${locale}, with nothing over anything else`, () => {
    for (const { id, style } of BOARD_TEMPLATES) {
      const board = boardOfTemplate(id, style, locale);
      assert.ok(parseBoard(JSON.stringify(board)), id);
      const things = board.items.filter(isBoxed).filter((item) => item.type !== 'section');
      things.forEach((one, at) =>
        things.slice(at + 1).forEach((other) => {
          const isOver =
            one.x < other.x + other.w &&
            one.x + one.w > other.x &&
            one.y < other.y + other.h &&
            one.y + one.h > other.y;
          assert.ok(!isOver, `${id}: ${JSON.stringify([one, other])}`);
        }),
      );
      const { find, inTheWay } = boardThings(board.items);
      for (const line of board.items)
        if (line.type === 'line') assert.ok(boardRoute(line, find, inTheWay(line)), id);
      const { w, h } = boardExtent(board.items, 0)!;
      assert.ok(w <= 1900 && h <= 1600, `${id} ${w} x ${h}`);
      if (locale === 'en')
        assert.doesNotMatch(JSON.stringify(boardTemplateText(id, locale)), /[㐀-鿿]/, id);
    }
  });

test('the words lead to the template that fits', () => {
  assert.equal(likelyBoard('画一张请假审批的流程图'), 'flow');
  assert.equal(likelyBoard('画一张各部门协作的流程图'), 'lanes');
  assert.equal(likelyBoard('做个思维导图，讲年度计划'), 'mindmap');
  assert.equal(likelyBoard('公司的组织架构图'), 'org');
  assert.equal(likelyBoard('排一下明年的路线图'), 'roadmap');
  assert.equal(likelyBoard('A board for our retrospective'), 'retro');
  assert.equal(likelyBoard('今天天气怎么样'), undefined);
});

test('the agent is told of the parts, and the transcript of the name alone', () => {
  const text = boardTemplateText('retro', 'zh-CN');
  const prompt = boardTemplatePrompt({ id: 'retro', style: 'ink', text });
  assert.match(prompt, /style "ink"/);
  assert.match(prompt, /- 复盘看板: columns: 做得好的 \| 有问题的 \| 下次改进 \| 要表扬的/);
  // The samples are not for the agent to carry over.
  assert.doesNotMatch(prompt, /需求评审提前一周/);
  assert.deepEqual(splitBoardTemplate(`复盘一下\n\n${prompt}`), {
    ...{ text: '复盘一下', template: '项目复盘' },
  });
});
