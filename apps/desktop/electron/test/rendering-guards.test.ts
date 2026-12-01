import test from 'node:test';
import assert from 'node:assert/strict';

import { chromiumRenderingGuards } from '../window/rendering-guards.js';

const OCCLUSION_SWITCH = 'disable-backgrounding-occluded-windows';

test('Linux keeps the Shell painting under the boot overlay (Issue 264)', () => {
  const guards = chromiumRenderingGuards('linux');
  assert.deepEqual(guards.switches, [OCCLUSION_SWITCH]);
  assert.deepEqual(guards.disabledFeatures, []);
});

test('Windows also disables native window occlusion', () => {
  const guards = chromiumRenderingGuards('win32');
  assert.deepEqual(guards.switches, [OCCLUSION_SWITCH]);
  assert.deepEqual(guards.disabledFeatures, ['CalculateNativeWinOcclusion']);
});

test('macOS keeps Chromium occlusion defaults', () => {
  assert.deepEqual(chromiumRenderingGuards('darwin'), { switches: [], disabledFeatures: [] });
});
