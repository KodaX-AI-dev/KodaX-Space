import assert from 'node:assert/strict';
import test from 'node:test';
import { isImeComposing } from './uiInteraction.js';

test('isImeComposing detects native and React IME composition events', () => {
  assert.equal(isImeComposing({ isComposing: true }), true);
  assert.equal(isImeComposing({ keyCode: 229 }), true);
  assert.equal(isImeComposing({ nativeEvent: { isComposing: true } }), true);
  assert.equal(isImeComposing({ nativeEvent: { keyCode: 229 } }), true);
  assert.equal(isImeComposing({ isComposing: false, keyCode: 13 }), false);
  assert.equal(isImeComposing({ nativeEvent: { isComposing: false, keyCode: 13 } }), false);
});
