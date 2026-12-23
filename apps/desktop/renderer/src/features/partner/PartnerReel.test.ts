import assert from 'node:assert/strict';
import test from 'node:test';
import { pageInStyle } from '@kodax-space/space-ipc-schema';
import { SLIDE_TEMPLATES, slideTemplateDeck } from '../slides/templates/index.js';
import { paperSamples } from './paperSamples.js';
import { reelFrames } from './PartnerReel.js';

for (const locale of ['zh-CN', 'en-US']) {
  test(`what plays by itself is whole pages, each deck with the request for it (${locale})`, () => {
    const frames = reelFrames(null, null, locale);
    const requests: Readonly<Record<string, string>> = paperSamples(locale).slides;
    const decks = [...new Set(frames.map((frame) => frame.deck))];
    assert.ok(decks.length > 1);
    // A template chosen on its own page has one as well.
    assert.deepEqual(Object.keys(requests).sort(), SLIDE_TEMPLATES.map(({ id }) => id).sort());
    for (const { deck, at, of, page } of frames) {
      assert.ok(page.elements.length > 0 && at < of, `${deck} ${at}`);
      if (at === 0) assert.equal(page.layout, 'cover');
    }
  });
}

test('nothing made up stands under the title someone is typing', () => {
  const own = reelFrames(null, '新品发布会', 'zh-CN');
  assert.equal(new Set(own.map((frame) => frame.style)).size, 8);
  for (const { page } of own) {
    const words = page.elements.flatMap((element) => ('text' in element ? element.text : []));
    assert.deepEqual(words, ['新品发布会']);
  }
});

test('a chosen template plays through, under their title once there is one', () => {
  const choice = { id: 'training', style: 'noir' } as const;
  const deck = slideTemplateDeck('training', 'zh-CN');
  const plain = reelFrames(choice, null, 'zh-CN');
  assert.deepEqual(
    plain.map((frame) => frame.page),
    deck.pages.map((page) => pageInStyle(page, 'noir')),
  );
  assert.ok(plain.every((frame) => frame.style === 'noir'));
  const [first, ...rest] = reelFrames(choice, '新人培训', 'zh-CN');
  assert.match(JSON.stringify(first!.page), /新人培训/);
  assert.deepEqual(
    rest.map((frame) => frame.page),
    deck.pages.slice(1).map((page) => pageInStyle(page, 'noir')),
  );
});
