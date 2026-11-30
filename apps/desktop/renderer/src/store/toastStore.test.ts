import assert from 'node:assert/strict';
import test from 'node:test';

import { pushToast, useToastStore } from './toastStore.js';

test('a toast can carry one action; toasts without one stay unchanged', () => {
  useToastStore.getState().clear();
  let ran = 0;
  pushToast('Archived', 'success', 0, { label: 'View', run: () => (ran += 1) });
  pushToast('Copied', 'info', 0);

  const [archived, copied] = useToastStore.getState().toasts;
  assert.equal(archived?.action?.label, 'View');
  archived?.action?.run();
  assert.equal(ran, 1);
  assert.equal(copied?.action, undefined);
  useToastStore.getState().clear();
});
