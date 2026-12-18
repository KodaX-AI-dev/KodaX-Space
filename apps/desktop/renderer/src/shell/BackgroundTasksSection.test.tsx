import assert from 'node:assert/strict';
import test from 'node:test';
import { formatWakeHeldReason } from './BackgroundTasksSection.js';
import {
  applySessionLiveChange,
  createRuntimeProjectionState,
  replaceRuntimeProfile,
  replaceSessionLiveProjection,
} from '../store/runtimeProjectionState.js';
import { messages } from '../i18n/messages.js';

test('formatWakeHeldReason maps known wake hold reasons and safely falls back for unknown codes', () => {
  const t = (key: keyof (typeof messages)['en-US']) => messages['en-US'][key];
  assert.equal(formatWakeHeldReason('awaiting_user', t), 'Waiting for user');
  assert.equal(formatWakeHeldReason('run_paused', t), 'Run paused');
  assert.equal(formatWakeHeldReason('future_reason', t), 'future_reason');
});

test('applySessionLiveChange updates backgroundShells and wake state cleanly on background domain events', () => {
  const connection = {
    state: 'ready' as const,
    stale: false,
    changedAt: 100,
    runtimeId: 'rt_1',
    protocolVersion: 'kodax/2',
    capabilities: [],
  };
  const withProfile = replaceRuntimeProfile(createRuntimeProjectionState(), {
    projectionRevision: 1,
    connection,
    cursor: { runtimeId: 'rt_1', seq: 1 },
    sessions: [],
    interactions: [],
    notifications: [],
  });
  const installed = replaceSessionLiveProjection(withProfile, {
    sessionId: 's_1',
    projectionRevision: 1,
    cursor: { runtimeId: 'rt_1', seq: 1 },
    transcriptRevision: 'tx_1',
    queuedRuns: [],
    activeTools: [],
    todos: [],
    queuedInputs: [],
    interactions: [],
  });

  const updated = applySessionLiveChange(installed, {
    sessionId: 's_1',
    baseProjectionRevision: 1,
    projectionRevision: 2,
    cursor: { runtimeId: 'rt_1', seq: 2 },
    change: {
      domain: 'background',
      backgroundShells: [
        {
          id: 'sh_1',
          command: 'npm run dev',
          startedAt: 1000,
          status: 'running',
          monitor: true,
        },
      ],
      wake: {
        pending: 1,
        held: { reason: 'awaiting_user' },
      },
    },
  });

  assert.equal(updated.status, 'applied');
  assert.equal(updated.state.liveBySession.s_1?.backgroundShells?.length, 1);
  assert.equal(updated.state.liveBySession.s_1?.wake?.pending, 1);

  const cleared = applySessionLiveChange(updated.state, {
    sessionId: 's_1',
    baseProjectionRevision: 2,
    projectionRevision: 3,
    cursor: { runtimeId: 'rt_1', seq: 3 },
    change: {
      domain: 'background',
      backgroundShells: [],
      wake: null,
    },
  });

  assert.equal(cleared.status, 'applied');
  assert.equal(cleared.state.liveBySession.s_1?.backgroundShells, undefined);
  assert.equal(cleared.state.liveBySession.s_1?.wake, undefined);
});
