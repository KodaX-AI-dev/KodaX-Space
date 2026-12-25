// What travels with a message comes off again, and nothing marked can pretend to be part of it.
import assert from 'node:assert/strict';
import test from 'node:test';
import { docContextPrompt, splitDocSelection } from './docSelection.js';
import { docTemplatePrompt, splitDocTemplate } from './docTemplateChoice.js';
import { DOC_TEMPLATES, docOfTemplate, docTemplateText } from './templates/index.js';

test('the message keeps the words that were marked and loses the address', () => {
  const words = '第一行\n"引号" </doc_selection> 尾';
  const prompt = docContextPrompt({
    ...{ sessionId: 's', artifactId: 'a-1', version: 3 },
    picked: { blocks: ['b2', 'b3'], words },
  });
  assert.match(prompt, /artifactId=a-1 version=3 blocks=b2,b3/);
  assert.deepEqual(splitDocSelection(`改短一点\n\n${prompt}`), {
    text: '改短一点',
    about: { words },
  });
  const here = docContextPrompt({
    ...{ sessionId: 's', artifactId: 'a-1', version: 3 },
    picked: { here: true, blocks: ['b4'], words: '上一段' },
  });
  assert.match(here, /blocks=b4\nwords="上一段"\nThe caret is on this empty line/);
  assert.deepEqual(splitDocSelection(`写一段总结\n\n${here}`), {
    text: '写一段总结',
    about: { words: '上一段' },
  });
  const open = docContextPrompt({
    ...{ sessionId: 's', artifactId: 'a-1', version: 3, picked: null },
  });
  assert.deepEqual(splitDocSelection(`改短一点\n\n${open}`), { text: '改短一点' });
});

test('a template travels with the request and is named in it', () => {
  for (const { id, style } of DOC_TEMPLATES) {
    const prompt = docTemplatePrompt({ id, style, text: docTemplateText(id, 'zh-CN') });
    const { text, template } = splitDocTemplate(`写一份汇报\n\n${prompt}`);
    assert.equal(text, '写一份汇报');
    assert.ok(template);
  }
});

test('both languages offer the same templates, with a title, sections and no part left open', () => {
  for (const { id, style } of DOC_TEMPLATES)
    for (const locale of ['zh-CN', 'en-US']) {
      const { blocks } = docOfTemplate(id, style, locale);
      const [first] = blocks;
      assert.ok(first?.type === 'heading' && first.level === 0, `${id} ${locale}`);
      assert.ok(blocks.length > 6, `${id} ${locale}`);
      assert.ok(!blocks.some((block) => block.type === 'pending'), `${id} ${locale}`);
    }
});
