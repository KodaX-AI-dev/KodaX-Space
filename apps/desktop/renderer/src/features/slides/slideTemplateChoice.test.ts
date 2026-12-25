import assert from 'node:assert/strict';
import test from 'node:test';
import { slideTemplatePrompt, splitSlideTemplate } from './slideTemplateChoice.js';
import { slideTemplateText } from './templates/index.js';

test('the agent gets the page order and the style; the transcript gets the name', () => {
  const text = slideTemplateText('business-review', 'zh-CN');
  const { pages } = text;
  const prompt = slideTemplatePrompt({ id: 'business-review', style: 'noir', text });
  assert.match(prompt, /style "noir"/);
  assert.equal(prompt.match(/^\d+\. /gm)?.length, pages.length);
  assert.match(prompt, /^1\. cover \(eyebrow, subtitle, meta\): "三季度经营复盘"$/m);
  assert.match(
    prompt,
    /^3\. chart "area" \(eyebrow, categories, series, mark, figure, points, source\)/m,
  );
  assert.match(prompt, /cards \(eyebrow, items \{heading, body, tags\}, mark\)/);
  // The sample's figures stay behind: only its titles say what a page is for.
  assert.doesNotMatch(prompt, /1,186|402/);
  assert.deepEqual(splitSlideTemplate(`做一份十月的复盘\n\n${prompt}\n\n[a.md]`), {
    text: '做一份十月的复盘\n\n[a.md]',
    template: '经营复盘',
  });
  assert.deepEqual(splitSlideTemplate('什么是 <slide_template>'), {
    text: '什么是 <slide_template>',
  });
});
