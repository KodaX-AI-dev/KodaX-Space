import assert from 'node:assert/strict';
import test from 'node:test';
import { BOARD_TEMPLATES } from '../boards/templates/index.js';
import { DOC_TEMPLATES } from '../docs/templates/index.js';
import { SHEET_TEMPLATES } from '../sheets/templates/index.js';
import { SLIDE_TEMPLATES } from '../slides/templates/index.js';
import { homeExamples } from './homeExamples.js';
import { PARTNER_SMALL_TASKS } from './partnerOfficeTasks.js';

const ids = (all: readonly { readonly id: string }[]): string[] => all.map(({ id }) => id).sort();

test('no two kinds have a template of the same id, so an id alone finds the request', () => {
  const all = [SLIDE_TEMPLATES, DOC_TEMPLATES, SHEET_TEMPLATES, BOARD_TEMPLATES].flatMap(ids);
  assert.equal(new Set(all).size, all.length);
  assert.ok(!all.includes('own'));
});

for (const locale of ['zh-CN', 'en'])
  test(`there is a request for every template, short enough for large letters (${locale})`, () => {
    const { slides, document, spreadsheet, whiteboard, small, review } = homeExamples(locale);
    for (const [requests, all] of [
      [slides, SLIDE_TEMPLATES],
      [document, DOC_TEMPLATES],
      [spreadsheet, SHEET_TEMPLATES],
      [whiteboard, BOARD_TEMPLATES],
      [small, PARTNER_SMALL_TASKS],
    ] as const) {
      assert.deepEqual(Object.keys(requests).sort(), ids(all));
      for (const request of [...Object.values(requests), review])
        assert.ok(request.length <= (locale === 'en' ? 30 : 14), request);
    }
  });
