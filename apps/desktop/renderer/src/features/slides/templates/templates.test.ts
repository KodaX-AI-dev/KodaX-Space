import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  slideContentSchema,
  slideDeckSchema,
  slidePageProblems,
  SLIDE_PICTURES,
  SLIDE_STYLES,
} from '@kodax-space/space-ipc-schema';
import { SLIDE_STYLE_LABELS } from '../slideLabels.js';
import { SLIDE_TEMPLATES, slideTemplateDeck, slideTemplateText } from './index.js';

test('every template is a deck that can be made, in both languages, with nothing cut off', () => {
  for (const { id } of SLIDE_TEMPLATES) {
    const layouts = ['zh-CN', 'en'].map((locale) => {
      const { pages } = slideTemplateText(id, locale);
      for (const content of pages) slideContentSchema.parse(content);
      const deck = slideTemplateDeck(id, locale);
      slideDeckSchema.parse(deck);
      assert.deepEqual(deck.pages.flatMap(slidePageProblems), [], `${id} ${locale}`);
      return pages.map((content) => content.layout);
    });
    assert.deepEqual(layouts[0], layouts[1], `${id} has the same pages in both languages`);
    assert.deepEqual([layouts[0]![0], layouts[0]!.at(-1)], ['cover', 'closing']);
  }
});

test('every style has a name, and every picture of its own a file of the size it says', () => {
  assert.deepEqual(
    Object.keys(SLIDE_STYLE_LABELS),
    SLIDE_STYLES.map((style) => style.id),
  );
  for (const [id, { width, height }] of Object.entries(SLIDE_PICTURES)) {
    const file = readFileSync(
      new URL(`../../../../../public/slide-pictures/${id}.jpg`, import.meta.url),
    );
    // The frame header of a JPEG holds its height and width.
    let at = 2;
    while (![0xc0, 0xc2].includes(file[at + 1]!)) at += 2 + file.readUInt16BE(at + 2);
    assert.deepEqual([file.readUInt16BE(at + 7), file.readUInt16BE(at + 5)], [width, height], id);
  }
});

test('the gallery shows every style once', () => {
  assert.deepEqual(
    SLIDE_TEMPLATES.map((template) => template.style).sort(),
    SLIDE_STYLES.map((style) => style.id).sort(),
  );
});
