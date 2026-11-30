import assert from 'node:assert/strict';
import test from 'node:test';
import { observeSessionEvents, pushToRenderer } from './push.js';

test('session event observers see every valid session.event, even with no window', () => {
  const seen: string[] = [];
  const off = observeSessionEvents((event) => seen.push(event.kind));
  pushToRenderer('session.event', { kind: 'session_complete', sessionId: 's1' });
  pushToRenderer('artifact.changed', { reason: 'deleted' });
  off();
  pushToRenderer('session.event', { kind: 'session_complete', sessionId: 's1' });
  assert.deepEqual(seen, ['session_complete']);
});

test('a throwing observer does not stop the push or the other observers', () => {
  const seen: string[] = [];
  const offBad = observeSessionEvents(() => {
    throw new Error('boom');
  });
  const offGood = observeSessionEvents((event) => seen.push(event.kind));
  pushToRenderer('session.event', { kind: 'session_complete', sessionId: 's1' });
  offBad();
  offGood();
  assert.deepEqual(seen, ['session_complete']);
});
