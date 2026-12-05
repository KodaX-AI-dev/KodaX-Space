import assert from 'node:assert/strict';
import test from 'node:test';

import type { SpaceRuntimeProfileProjectionT } from '@kodax-space/space-ipc-schema';
import {
  formatElapsed,
  shouldNotifyForCompletion,
} from '../../renderer/src/features/notifications/sessionCompleteNotificationModel.js';
import { newlyEndedRuns } from '../../renderer/src/store/runtimeProjectionState.js';

test('session completion notification waits for long tasks', () => {
  assert.equal(
    shouldNotifyForCompletion({
      startedAt: 1_000,
      now: 60_999,
      focus: { hidden: true, focused: false },
    }),
    false,
  );
  assert.equal(
    shouldNotifyForCompletion({
      startedAt: 1_000,
      now: 61_000,
      focus: { hidden: true, focused: false },
    }),
    true,
  );
});

test('session completion notification stays quiet while Space is active', () => {
  assert.equal(
    shouldNotifyForCompletion({
      startedAt: 0,
      now: 120_000,
      focus: { hidden: false, focused: true },
    }),
    false,
  );
  assert.equal(
    shouldNotifyForCompletion({
      startedAt: 0,
      now: 120_000,
      focus: { hidden: false, focused: false },
    }),
    true,
  );
});

test('formatElapsed keeps compact duration labels', () => {
  assert.equal(formatElapsed(26_000), '26s');
  assert.equal(formatElapsed(86_000), '1m 26s');
  assert.equal(formatElapsed(3_660_000), '1h 1m');
});

function profileEnding(runtimeId: string, runId: string): SpaceRuntimeProfileProjectionT {
  return {
    connection: { state: 'ready', changedAt: 1, stale: false, runtimeId, capabilities: [] },
    projectionRevision: 1,
    sessions: [
      {
        sessionId: 's',
        surface: 'code',
        createdAt: 1,
        lastActivityAt: 1,
        queuedRuns: [],
        lastTerminalRun: { runId, sessionId: 's', phase: 'completed', startedAt: 1 },
      },
    ],
    interactions: [],
    notifications: [],
  };
}

test('only a Run that ended under the watched Runtime is news', () => {
  const ended = profileEnding('rt_1', 'run_1');
  assert.deepEqual(newlyEndedRuns(null, ended), []);
  assert.deepEqual(newlyEndedRuns(ended, ended), []);
  assert.deepEqual(newlyEndedRuns(profileEnding('rt_0', 'run_0'), ended), []);
  assert.deepEqual(
    newlyEndedRuns(profileEnding('rt_1', 'run_0'), ended).map((run) => run.runId),
    ['run_1'],
  );
});
