import assert from 'node:assert/strict';
import test from 'node:test';

import type { SpaceRuntimeProfileProjectionT } from '@kodax-space/space-ipc-schema';
import {
  completionStartedAt,
  formatElapsed,
  shouldNotifyForCompletion,
} from '../../renderer/src/features/notifications/sessionCompleteNotificationModel.js';
import { newlyEndedRuns } from '../../renderer/src/store/runtimeProjectionState.js';

test('completion recovers v2 run timing on either side of the live terminal update', () => {
  const run = { sessionId: 's', runId: 'r', phase: 'completed' } as const;
  const activeRun = { ...run, phase: 'running', startedAt: 100 } as const;
  const live = { cursor: { runtimeId: 'rt', seq: 1 }, activeRun };
  assert.equal(completionStartedAt(run, 'rt', live), 100);
  assert.equal(
    completionStartedAt(run, 'rt', {
      ...live,
      activeRun: { ...activeRun, runId: 'next', startedAt: 200 },
      lastTerminalRun: { ...run, startedAt: 100 },
    }),
    100,
  );
  assert.equal(completionStartedAt({ ...run, startedAt: 50 }, 'rt', live), 50);
  assert.equal(completionStartedAt(run, 'rt', undefined), undefined);
  assert.equal(completionStartedAt(run, 'other', live), undefined);
  assert.equal(completionStartedAt({ ...run, sessionId: 'other' }, 'rt', live), undefined);
  assert.equal(completionStartedAt({ ...run, runId: 'other' }, 'rt', live), undefined);
});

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
