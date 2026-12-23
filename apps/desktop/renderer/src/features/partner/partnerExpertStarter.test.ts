import assert from 'node:assert/strict';
import test from 'node:test';
import { composeStarter } from './partnerExpertStarter.js';

test("a starting task replaces the one before it, and the user's own words never", () => {
  assert.equal(composeStarter('', null, 'task'), 'task');
  assert.equal(composeStarter(' \n', null, 'task'), 'task');
  assert.equal(composeStarter('task', 'task', 'other'), 'other');
  assert.equal(composeStarter('task', 'task', ''), '');
  assert.equal(composeStarter('mine', 'task', ''), 'mine');
  assert.equal(composeStarter('mine ', 'task', 'other'), 'mine\nother');
});
