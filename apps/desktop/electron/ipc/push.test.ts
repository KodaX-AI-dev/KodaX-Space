import assert from 'node:assert/strict';
import test from 'node:test';
import type { PushPayload } from '@kodax-space/space-ipc-schema';
import { observeLiveChanges, pushToRenderer } from './push.js';

function compacting(sessionId: string): PushPayload<'session.liveChanged'> {
  return {
    sessionId,
    baseProjectionRevision: 0,
    projectionRevision: 1,
    cursor: { runtimeId: 'rt', seq: 1, sessionId },
    change: { domain: 'compaction', compacting: true },
  };
}

test('live change observers see every valid session.liveChanged, even with no window', () => {
  const seen: string[] = [];
  const off = observeLiveChanges((update) => seen.push(update.sessionId));
  pushToRenderer('session.liveChanged', compacting('s1'));
  pushToRenderer('artifact.changed', { reason: 'deleted' });
  off();
  pushToRenderer('session.liveChanged', compacting('s2'));
  assert.deepEqual(seen, ['s1']);
});

test('a throwing observer does not stop the push or the other observers', () => {
  const seen: string[] = [];
  const offBad = observeLiveChanges(() => {
    throw new Error('boom');
  });
  const offGood = observeLiveChanges((update) => seen.push(update.sessionId));
  pushToRenderer('session.liveChanged', compacting('s1'));
  offBad();
  offGood();
  assert.deepEqual(seen, ['s1']);
});
