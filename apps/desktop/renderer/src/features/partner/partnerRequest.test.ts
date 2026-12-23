import assert from 'node:assert/strict';
import test from 'node:test';
import { partnerTaskPrompt, withoutTaskPrompt } from './partnerRequest.js';

test('the agent is told what was chosen, and the transcript shows only the words', () => {
  const prompt = partnerTaskPrompt('slides')!;
  assert.match(prompt, /a slide deck/);
  assert.equal(
    withoutTaskPrompt(`三季度经营复盘\n\n${prompt}\n\n[a.md]`),
    '三季度经营复盘\n\n[a.md]',
  );
  assert.equal(withoutTaskPrompt('什么是 <requested_work>'), '什么是 <requested_work>');
});

test('a task whose expert knows what to deliver needs no such note', () => {
  assert.equal(partnerTaskPrompt('meeting'), null);
  assert.equal(partnerTaskPrompt(null), null);
});
