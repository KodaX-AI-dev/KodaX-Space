import assert from 'node:assert/strict';
import test from 'node:test';
import { pageInStyle } from '@kodax-space/space-ipc-schema';
import { slideTemplateDeck } from '../slides/templates/index.js';
import { styledPages } from './styledPages.js';

test('a template is shown in the chosen style, under their title once there is one', () => {
  const choice = { id: 'training', style: 'noir' } as const;
  const deck = slideTemplateDeck('training', 'zh-CN');
  const plain = deck.pages.map((page) => pageInStyle(page, 'noir'));
  assert.deepEqual(styledPages(choice, null, 'zh-CN'), plain);
  const [first, ...rest] = styledPages(choice, '新人培训', 'zh-CN');
  // Nothing made up stands under the title someone has given.
  const words = first!.elements.flatMap((element) => ('text' in element ? element.text : []));
  assert.deepEqual(words, ['新人培训']);
  assert.deepEqual(rest, plain.slice(1));
});
