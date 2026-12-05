import assert from 'node:assert/strict';
import test from 'node:test';
import { useAppStore } from './appStore.js';

test("the product view's root context reading drives the Session's context gauge", () => {
  useAppStore.setState({ tokensBySession: {} });
  const observe = useAppStore.getState().observeProductContext;
  observe('s', { runId: 'r', context: { tokenCount: 900, tokenSource: 'api' } });
  assert.deepEqual(useAppStore.getState().tokensBySession.s, {
    tokens: 900,
    source: 'run',
    tokenSource: 'api',
  });
  const reading = useAppStore.getState().tokensBySession;
  observe('s', { runId: 'r', context: { tokenCount: 900, tokenSource: 'api' } });
  assert.equal(useAppStore.getState().tokensBySession, reading, 'an unchanged reading is kept');
  observe('s', undefined);
  assert.equal(useAppStore.getState().tokensBySession.s?.tokens, 900, 'a finished Run keeps it');
});
