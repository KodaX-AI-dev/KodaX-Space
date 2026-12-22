import { test } from 'node:test';
import assert from 'node:assert/strict';
import type {
  SpaceRuntimeProfileProjectionT,
  SpaceSessionLiveProjectionT,
} from '@kodax-space/space-ipc-schema';
import {
  presentRuntimeSandbox,
  selectEffectiveRuntimeActiveRun,
  selectLiveWork,
  selectActivitySnapshot,
  selectRuntimeStopIdentity,
  selectRuntimeDisplayPhase,
  snapshotFromRuntimeProfileSession,
  snapshotFromRuntimeProjection,
} from '../../renderer/src/shell/ActivitySpinner.js';

const sid = 's_activity_spinner';

test('display phase selects the newest terminal snapshot without hiding a successor', () => {
  const live = {
    ...idleProjection(),
    lastTerminalRun: { runId: 'old', sessionId: sid, phase: 'completed' as const, completedAt: 10 },
  };
  const profile = {
    sessionId: sid,
    surface: 'code' as const,
    createdAt: 1,
    lastActivityAt: 20,
    queuedRuns: [],
    lastTerminalRun: {
      runId: 'recovered',
      sessionId: sid,
      phase: 'interrupted' as const,
      completedAt: 20,
    },
  };
  assert.equal(selectRuntimeDisplayPhase(undefined, false, live, profile, true), 'interrupted');
  assert.equal(
    selectRuntimeDisplayPhase(
      undefined,
      false,
      { ...live, lastTerminalRun: profile.lastTerminalRun },
      { ...profile, lastTerminalRun: live.lastTerminalRun },
      true,
    ),
    'interrupted',
  );
  // Optimistic send/events must not inherit the preceding Run's terminal state.
  assert.equal(selectRuntimeDisplayPhase(undefined, true, live, profile, true), undefined);
  assert.equal(selectRuntimeDisplayPhase(undefined, false, live, profile, false), undefined);
  assert.equal(
    selectRuntimeDisplayPhase(
      { runId: 'next', sessionId: sid, phase: 'running' },
      true,
      live,
      profile,
      true,
    ),
    'running',
  );
});

test('restart recovery clears stale unknown activity regardless of IPC delivery order', () => {
  const unknown = {
    runId: 'run-crashed',
    sessionId: sid,
    phase: 'unknown' as const,
    startedAt: 10,
    stop: {
      requestedAt: 20,
      state: 'unknown' as const,
      outcome: 'unknown' as const,
      reason: 'stop',
    },
  };
  const terminal = {
    runId: unknown.runId,
    sessionId: sid,
    phase: 'interrupted' as const,
    completedAt: 30,
  };
  for (const terminalSource of ['live', 'profile']) {
    const live = {
      ...idleProjection(),
      cursor: { runtimeId: 'restarted-runtime', seq: 1 },
      ...(terminalSource === 'live' ? { lastTerminalRun: terminal } : { activeRun: unknown }),
    };
    const profile = {
      sessionId: sid,
      surface: 'code' as const,
      createdAt: 10,
      lastActivityAt: 30,
      queuedRuns: [],
      ...(terminalSource === 'profile' ? { lastTerminalRun: terminal } : { activeRun: unknown }),
    };
    assert.equal(selectEffectiveRuntimeActiveRun(live, profile, true), undefined);
    assert.equal(
      selectActivitySnapshot(live, false, profile, true, {
        runtimeId: 'restarted-runtime',
        seq: 2,
      }).streaming,
      false,
    );
    const successor = {
      runId: 'run-successor',
      sessionId: sid,
      phase: 'running' as const,
      startedAt: 40,
    };
    assert.equal(
      selectActivitySnapshot({ ...live, activeRun: successor }, false, profile, true, {
        runtimeId: 'restarted-runtime',
        seq: 2,
      }).streaming,
      true,
    );
  }
});

test('same-Run unknown state cannot be hidden by the other IPC snapshot', () => {
  const run = { runId: 'run-race', sessionId: sid, phase: 'running' as const };
  for (const unknownSource of ['live', 'profile']) {
    const unknown = { ...run, phase: 'unknown' as const };
    const live = { ...idleProjection(), activeRun: unknownSource === 'live' ? unknown : run };
    const profile = {
      sessionId: sid,
      surface: 'code' as const,
      createdAt: 1,
      lastActivityAt: 20,
      activeRun: unknownSource === 'profile' ? unknown : run,
      queuedRuns: [],
    };
    assert.equal(selectEffectiveRuntimeActiveRun(live, profile, true)?.phase, 'unknown');
    assert.match(selectActivitySnapshot(live, false, profile).status, /unknown/i);
  }
});

function idleProjection(): SpaceSessionLiveProjectionT {
  return {
    sessionId: sid,
    projectionRevision: 2,
    cursor: { runtimeId: 'rt_1', seq: 9 },
    transcriptRevision: 'transcript_9',
    activeRun: undefined,
    queuedRuns: [],
    activeTools: [],
    todos: [],
    queuedInputs: [],
    interactions: [],
  };
}

test('compaction after a completed run spins until the live projection clears it', () => {
  const completed: SpaceSessionLiveProjectionT = {
    ...idleProjection(),
    lastTerminalRun: { runId: 'run_done', sessionId: sid, phase: 'completed', completedAt: 10 },
  };

  const active = selectActivitySnapshot({ ...completed, compacting: true }, false);
  assert.equal(active.streaming, true);
  assert.equal(active.status, 'Compacting context…');
  assert.equal(active.compacting, true);

  assert.equal(selectActivitySnapshot(completed, false).streaming, false);
});

test('managed verification cannot hide an active root compaction', () => {
  const projection: SpaceSessionLiveProjectionT = {
    ...idleProjection(),
    activeRun: { runId: 'run_1', sessionId: sid, phase: 'running', startedAt: 10 },
    managedTask: { idleWaiting: false, phase: 'verifying' },
    compacting: true,
  };
  const snapshot = selectActivitySnapshot(projection, false);

  assert.equal(snapshot.streaming, true);
  assert.equal(snapshot.compacting, true);
  assert.equal(snapshot.status, 'Compacting context…');
});

test('active compaction status overrides an ordinary daemon running projection', () => {
  const projection: SpaceSessionLiveProjectionT = {
    sessionId: sid,
    projectionRevision: 1,
    cursor: { runtimeId: 'rt_1', seq: 3 },
    transcriptRevision: 'transcript_3',
    activeRun: {
      runId: 'run_1',
      sessionId: sid,
      phase: 'running',
      startedAt: 10,
    },
    queuedRuns: [],
    activeTools: [],
    todos: [],
    queuedInputs: [],
    interactions: [],
    compacting: true,
  };

  const snapshot = selectActivitySnapshot(projection, false);

  assert.equal(snapshot.streaming, true);
  assert.equal(snapshot.status, 'Compacting context…');
});

test('a terminal-fenced old live snapshot falls through to a newer profile Run', () => {
  const staleActive: SpaceSessionLiveProjectionT = {
    ...idleProjection(),
    projectionRevision: 3,
    cursor: { runtimeId: 'rt_1', seq: 10 },
    activeRun: {
      runId: 'run_done',
      sessionId: sid,
      phase: 'running',
      startedAt: 10,
    },
  };
  const newerProfileRun: SpaceRuntimeProfileProjectionT['sessions'][number] = {
    sessionId: sid,
    surface: 'code',
    createdAt: 10,
    lastActivityAt: 20,
    activeRun: {
      runId: 'run_new',
      sessionId: sid,
      phase: 'running',
      startedAt: 20,
    },
    queuedRuns: [],
    lastTerminalRun: { runId: 'run_done', sessionId: sid, phase: 'completed', completedAt: 15 },
  };

  const snapshot = selectActivitySnapshot(staleActive, false, newerProfileRun);

  assert.equal(snapshot.streaming, true);
  assert.equal(snapshot.status, 'Working…');
  assert.equal(snapshot.startedAt, 20);
});

test('a previous Run terminal cannot hide a newer active Runtime Run', () => {
  const active: SpaceSessionLiveProjectionT = {
    ...idleProjection(),
    projectionRevision: 4,
    cursor: { runtimeId: 'rt_1', seq: 20 },
    activeRun: {
      runId: 'run_new',
      sessionId: sid,
      phase: 'running',
      startedAt: 20,
    },
    thinkingDraft: { text: 'new work', startedAt: 20 },
    lastTerminalRun: { runId: 'run_old', sessionId: sid, phase: 'completed', completedAt: 11 },
  };

  const snapshot = selectActivitySnapshot(active, false);

  assert.equal(snapshot.streaming, true);
  assert.equal(snapshot.status, 'Thinking…');
});

test('a stale connection cannot keep a detailed live projection spinning', () => {
  const active: SpaceSessionLiveProjectionT = {
    ...idleProjection(),
    activeRun: {
      runId: 'run_stale',
      sessionId: sid,
      phase: 'running',
      startedAt: 10,
    },
    thinkingDraft: { text: 'stale work', startedAt: 10 },
  };

  const snapshot = selectActivitySnapshot(active, false, undefined, false);

  assert.deepEqual(snapshot, { streaming: false, status: '', startedAt: null });
});

test('pending admission still renders while the last Runtime projection is idle', () => {
  const snapshot = selectActivitySnapshot(idleProjection(), true);

  assert.equal(snapshot.streaming, true);
  assert.notEqual(snapshot.status, '');
});

test('an admitted Runtime run outranks a stale pending-send marker', () => {
  const projection: SpaceSessionLiveProjectionT = {
    ...idleProjection(),
    projectionRevision: 3,
    cursor: { runtimeId: 'rt_1', seq: 10 },
    activeRun: {
      runId: 'run_admitted',
      sessionId: sid,
      phase: 'running',
      startedAt: 10,
    },
  };

  const snapshot = selectActivitySnapshot(projection, true);

  assert.equal(snapshot.streaming, true);
  assert.notEqual(snapshot.status, 'Sending…');
});

test('Runtime profile keeps spinner and Stop active while the session observation is rebuilding', () => {
  const profileSession: SpaceRuntimeProfileProjectionT['sessions'][number] = {
    sessionId: sid,
    surface: 'code',
    createdAt: 10,
    lastActivityAt: 20,
    activeRun: {
      runId: 'run_recovering',
      sessionId: sid,
      phase: 'recovering',
      startedAt: 10,
    },
    queuedRuns: [],
  };

  const direct = snapshotFromRuntimeProfileSession(profileSession);
  const selected = selectActivitySnapshot(undefined, false, profileSession);

  assert.equal(direct?.streaming, true);
  assert.equal(direct?.status, 'Recovering…');
  assert.deepEqual(selected, direct);
});

test('capacity recovery stays active and carries the model-selection hint facts', () => {
  const snapshot = snapshotFromRuntimeProfileSession({
    sessionId: sid,
    surface: 'code',
    createdAt: 10,
    lastActivityAt: 20,
    activeRun: {
      runId: 'run_capacity_wait',
      sessionId: sid,
      phase: 'recovering',
      contextRecovery: { waitingSince: 10, requiredTokens: 150_000, availableTokens: 128_000 },
    },
    queuedRuns: [],
  });
  assert.equal(snapshot?.streaming, true);
  assert.equal(snapshot?.status, 'Waiting for context capacity…');
  assert.deepEqual(snapshot?.contextCapacity, { required: 150_000, available: 128_000 });
});

test('profile-only unknown state exposes the exact effective active Run to composer controls', () => {
  const profileSession: SpaceRuntimeProfileProjectionT['sessions'][number] = {
    sessionId: sid,
    surface: 'code',
    createdAt: 10,
    lastActivityAt: 20,
    activeRun: {
      runId: 'run_unknown_profile',
      sessionId: sid,
      phase: 'unknown',
      startedAt: 10,
    },
    queuedRuns: [],
  };

  const selected = selectEffectiveRuntimeActiveRun(undefined, profileSession, true);

  assert.equal(selected?.runId, 'run_unknown_profile');
  assert.equal(selected?.phase, 'unknown');
});

test('stale Runtime activity retains its exact Stop identity while connection authority rebuilds', () => {
  const profileSession: SpaceRuntimeProfileProjectionT['sessions'][number] = {
    sessionId: sid,
    surface: 'code',
    createdAt: 10,
    lastActivityAt: 12,
    activeRun: { runId: 'run_visible_old', sessionId: sid, phase: 'running', startedAt: 10 },
    queuedRuns: [],
  };
  const identity = selectRuntimeStopIdentity(undefined, profileSession, false, {
    runtimeId: 'rt_1',
    seq: 12,
  });

  assert.deepEqual(identity, { requiresExactRunId: true, runId: 'run_visible_old' });
});

test('a replacement Runtime cannot inherit spinner or Stop state from the previous Runtime', () => {
  const profileSession: SpaceRuntimeProfileProjectionT['sessions'][number] = {
    sessionId: sid,
    surface: 'code',
    createdAt: 10,
    lastActivityAt: 20,
    activeRun: {
      runId: 'run_previous_runtime',
      sessionId: sid,
      phase: 'running',
      startedAt: 10,
    },
    queuedRuns: [],
  };
  const scope = { currentRuntimeId: 'rt_replacement' };

  const snapshot = selectActivitySnapshot(
    undefined,
    false,
    profileSession,
    true,
    { runtimeId: 'rt_previous', seq: 12 },
    scope,
  );
  const stop = selectRuntimeStopIdentity(
    undefined,
    profileSession,
    true,
    { runtimeId: 'rt_previous', seq: 12 },
    scope,
  );

  assert.equal(snapshot.streaming, false);
  assert.deepEqual(stop, { requiresExactRunId: false });
});

test('a stale Runtime connection cannot keep an orphaned profile Stop active', () => {
  const profileSession: SpaceRuntimeProfileProjectionT['sessions'][number] = {
    sessionId: sid,
    surface: 'code',
    createdAt: 10,
    lastActivityAt: 20,
    activeRun: {
      runId: 'run_stale',
      sessionId: sid,
      phase: 'recovering',
      startedAt: 10,
    },
    queuedRuns: [],
  };

  const selected = selectActivitySnapshot(undefined, false, profileSession, false);

  assert.deepEqual(selected, { streaming: false, status: '', startedAt: null });
});

test('an explicit terminal session projection fences the same stale active profile Run', () => {
  const profileSession: SpaceRuntimeProfileProjectionT['sessions'][number] = {
    sessionId: sid,
    surface: 'code',
    createdAt: 10,
    lastActivityAt: 20,
    activeRun: {
      runId: 'run_stale',
      sessionId: sid,
      phase: 'running',
      startedAt: 10,
    },
    queuedRuns: [],
  };

  const selected = selectActivitySnapshot(
    {
      ...idleProjection(),
      lastTerminalRun: {
        runId: 'run_stale',
        sessionId: sid,
        phase: 'completed',
        completedAt: 30,
      },
    },
    false,
    profileSession,
  );

  assert.deepEqual(selected, { streaming: false, status: '', startedAt: null });
});

test('a causally newer active profile boundary outranks an older idle live projection', () => {
  const profileSession: SpaceRuntimeProfileProjectionT['sessions'][number] = {
    sessionId: sid,
    surface: 'code',
    createdAt: 10,
    lastActivityAt: 20,
    activeRun: {
      runId: 'run_resumed',
      sessionId: sid,
      phase: 'running',
      startedAt: 20,
    },
    queuedRuns: [],
  };

  const selected = selectActivitySnapshot(idleProjection(), false, profileSession, true, {
    runtimeId: 'rt_1',
    seq: 10,
  });

  assert.equal(selected.streaming, true);
  assert.equal(selected.status, 'Working…');
  assert.equal(selected.startedAt, 20);
});

test('positive profile activity survives a newer idle live snapshot without terminal proof', () => {
  const profileSession: SpaceRuntimeProfileProjectionT['sessions'][number] = {
    sessionId: sid,
    surface: 'code',
    createdAt: 10,
    lastActivityAt: 20,
    activeRun: {
      runId: 'run_stale',
      sessionId: sid,
      phase: 'running',
      startedAt: 10,
    },
    queuedRuns: [],
  };

  const selected = selectActivitySnapshot(idleProjection(), false, profileSession, true, {
    runtimeId: 'rt_1',
    seq: 8,
  });

  assert.equal(selected.streaming, true);
  assert.equal(selected.status, 'Working…');
});

test('an explicit terminal profile boundary clears an older active live projection', () => {
  const staleActive: SpaceSessionLiveProjectionT = {
    ...idleProjection(),
    activeRun: {
      runId: 'run_done',
      sessionId: sid,
      phase: 'running',
      startedAt: 10,
    },
  };
  const idleProfileSession: SpaceRuntimeProfileProjectionT['sessions'][number] = {
    sessionId: sid,
    surface: 'code',
    createdAt: 10,
    lastActivityAt: 30,
    activeRun: undefined,
    queuedRuns: [],
    lastTerminalRun: {
      runId: 'run_done',
      sessionId: sid,
      phase: 'completed',
      completedAt: 30,
    },
  };

  const selected = selectActivitySnapshot(staleActive, false, idleProfileSession, true, {
    runtimeId: 'rt_1',
    seq: 10,
  });

  assert.deepEqual(selected, { streaming: false, status: '', startedAt: null });
});

test('Runtime host-tool wait is rendered from daemon requirements', () => {
  const snapshot = snapshotFromRuntimeProjection({
    sessionId: sid,
    projectionRevision: 1,
    cursor: { runtimeId: 'rt_1', seq: 3 },
    transcriptRevision: 'transcript_3',
    activeRun: {
      runId: 'run_1',
      sessionId: sid,
      phase: 'running',
      startedAt: 10,
      requirements: { hostTools: 'waiting_host' },
    },
    queuedRuns: [],
    activeTools: [],
    todos: [],
    queuedInputs: [],
    interactions: [],
  } satisfies SpaceSessionLiveProjectionT);

  assert.equal(snapshot?.status, 'Waiting for Space…');
});

test('Runtime recovery phases never fall back to Thinking', () => {
  const statusFor = (
    phase: 'running' | 'waiting_agent' | 'recovering' | 'unknown',
    settlementNotPersisted = false,
  ) =>
    snapshotFromRuntimeProjection({
      sessionId: sid,
      projectionRevision: 1,
      cursor: { runtimeId: 'rt_1', seq: 3 },
      transcriptRevision: 'transcript_3',
      activeRun: {
        runId: `run_${phase}`,
        sessionId: sid,
        phase,
        ...(phase === 'waiting_agent' ? { activeSubtaskCount: 2 } : {}),
        ...(phase === 'unknown'
          ? {
              ...(settlementNotPersisted
                ? {
                    lifecycleError: {
                      code: 'actor_settlement_not_persisted' as const,
                      message: 'Actor state could not be persisted.',
                      retryable: false,
                    },
                  }
                : {}),
              stop: {
                requestedAt: 12,
                state: 'unknown',
                outcome: 'unknown',
                reason: 'Host outcome could not be confirmed.',
              },
            }
          : {}),
        startedAt: 10,
      },
      queuedRuns: [],
      activeTools: [],
      todos: [],
      queuedInputs: [],
      interactions: [],
    } satisfies SpaceSessionLiveProjectionT)?.status;

  assert.equal(statusFor('waiting_agent'), 'Waiting for 2 agents…');
  assert.equal(statusFor('recovering'), 'Recovering…');
  assert.equal(statusFor('unknown'), 'Stop status unknown…');
  assert.equal(statusFor('unknown', true), 'Stopping and repairing run state…');
});

test('Runtime sandbox observation is visible without changing tool execution state', () => {
  const snapshot = snapshotFromRuntimeProjection({
    sessionId: sid,
    projectionRevision: 2,
    cursor: { runtimeId: 'rt_1', seq: 4 },
    transcriptRevision: 'transcript_4',
    activeRun: {
      runId: 'run_1',
      sessionId: sid,
      phase: 'running',
      startedAt: 10,
    },
    queuedRuns: [],
    activeTools: [
      {
        toolCallId: 'tool_1',
        name: 'bash',
        startedAt: 11,
        sandbox: {
          version: 1,
          state: 'fallback',
          reason: 'backend_failed',
          execution: 'normal_permission_policy',
        },
      },
    ],
    todos: [],
    queuedInputs: [],
    interactions: [],
  } satisfies SpaceSessionLiveProjectionT);

  assert.equal(snapshot?.status, 'Running bash…');
  assert.deepEqual(snapshot?.sandbox, {
    label: 'Sandbox fallback',
    title: 'sandbox backend failed; this tool continues under the normal permission policy.',
    tone: 'warning',
  });
});

test('Runtime sandbox presentation distinguishes applied and unselected decisions', () => {
  assert.deepEqual(
    presentRuntimeSandbox({
      version: 1,
      state: 'applied',
      backend: 'windows-restricted-user',
      policyId: 'kodax-workspace-shell-v1',
    }),
    {
      label: 'Sandboxed',
      title: 'Sandbox active (windows-restricted-user).',
      tone: 'safe',
    },
  );
  assert.deepEqual(presentRuntimeSandbox({ version: 1, state: 'not_selected' }), {
    label: 'No sandbox',
    title: 'Sandboxing was not selected for this tool.',
    tone: 'muted',
  });
});

test('Runtime sandbox presentation warns about unreadable setup roots and pending fallbacks', () => {
  assert.deepEqual(
    presentRuntimeSandbox({
      version: 1,
      state: 'applied',
      backend: 'windows-restricted-user',
      policyId: 'kodax-workspace-shell-v1',
      degradedReadRoots: ['C:\\Users\\me\\.cargo', 'C:\\Users\\me\\.rustup'],
    }),
    {
      label: 'Sandbox degraded',
      title:
        'Sandbox active (windows-restricted-user) but cannot read C:\\Users\\me\\.cargo, C:\\Users\\me\\.rustup; run `kodax sandbox setup`.',
      tone: 'warning',
    },
  );
  for (const [reason, text] of [
    ['session_reset_pending', 'sandbox session is resetting'],
    ['acl_transition_pending', 'sandbox access is being updated'],
  ] as const) {
    assert.equal(
      presentRuntimeSandbox({
        version: 1,
        state: 'fallback',
        reason,
        execution: 'normal_permission_policy',
      }).title,
      `${text}; this tool continues under the normal permission policy.`,
    );
  }
});

test('runtime activity preserves actual root iteration and excludes another run', () => {
  const projection = {
    ...idleProjection(),
    activeRun: { runId: 'root_run', sessionId: sid, phase: 'running' as const, startedAt: 1 },
    iteration: { runId: 'root_run', current: 17, max: 500 },
  };
  assert.deepEqual(snapshotFromRuntimeProjection(projection)?.iter, { current: 17, max: 500 });
  assert.deepEqual(selectActivitySnapshot(projection, false).iter, { current: 17, max: 500 });
  const compacting = selectActivitySnapshot({ ...projection, compacting: true }, false);
  assert.equal(compacting.compacting, true);
  assert.deepEqual(compacting.iter, { current: 17, max: 500 });
  assert.equal(
    snapshotFromRuntimeProjection({
      ...projection,
      iteration: { ...projection.iteration, runId: 'old_run' },
    })?.iter,
    undefined,
  );
});

test('saved recovery without reliable token counts gives an actionable non-numeric status', () => {
  const snapshot = snapshotFromRuntimeProfileSession({
    sessionId: sid,
    surface: 'code',
    createdAt: 10,
    lastActivityAt: 20,
    activeRun: {
      runId: 'capacity_unknown',
      sessionId: sid,
      phase: 'recovering',
      contextRecovery: { waitingSince: 10 },
    },
    queuedRuns: [],
  });
  assert.equal(snapshot?.streaming, true);
  assert.equal(snapshot?.status, 'Recovering saved progress…');
  assert.equal(snapshot?.contextCapacity, undefined);
});

test('a requested stop reads as Stopping until the Run ends', () => {
  const run = (phase: 'running' | 'cancelling', stop: boolean) =>
    snapshotFromRuntimeProjection({
      ...idleProjection(),
      activeRun: {
        runId: 'run_stop',
        sessionId: sid,
        phase,
        startedAt: 10,
        ...(stop
          ? {
              stop: {
                requestedAt: 12,
                state: 'confirmed',
                outcome: 'unknown',
                reason: 'User stop.',
              },
            }
          : {}),
      },
    } satisfies SpaceSessionLiveProjectionT)?.status;
  assert.equal(run('cancelling', false), 'Stopping…');
  assert.equal(run('running', true), 'Stopping…');
  assert.notEqual(run('running', false), 'Stopping…');
});

test('the live group works only while the Run is running, and a queued-only Run has no tail', () => {
  const active = (phase: 'running' | 'waiting_permission' | 'cancelling', stop = false) =>
    ({
      runId: 'run_live',
      sessionId: sid,
      phase,
      startedAt: 10,
      ...(stop
        ? {
            stop: {
              requestedAt: 12,
              state: 'confirmed' as const,
              outcome: 'unknown' as const,
              reason: 'User stop.',
            },
          }
        : {}),
    }) as const;
  const streaming = { streaming: true, status: 'Working…', startedAt: 10 };
  assert.deepEqual(selectLiveWork(streaming, active('running')), { tailLive: true, working: true });
  assert.deepEqual(selectLiveWork(streaming, active('waiting_permission')), {
    tailLive: true,
    working: false,
  });
  assert.deepEqual(selectLiveWork(streaming, active('running', true)), {
    tailLive: true,
    working: false,
  });
  assert.deepEqual(selectLiveWork({ ...streaming, compacting: true }, active('running')), {
    tailLive: true,
    working: false,
  });
  // Legacy and pending streams have no Runtime Run to consult.
  assert.deepEqual(selectLiveWork(streaming, undefined), { tailLive: true, working: true });
  assert.deepEqual(selectLiveWork({ streaming: false, status: '', startedAt: null }, undefined), {
    tailLive: false,
    working: false,
  });

  const queued = snapshotFromRuntimeProjection({
    ...idleProjection(),
    queuedRuns: [{ runId: 'run_next', sessionId: sid, phase: 'queued', queuedAt: 10 }],
  } satisfies SpaceSessionLiveProjectionT)!;
  assert.equal(queued.queuedOnly, true);
  assert.deepEqual(selectLiveWork(queued, undefined), { tailLive: false, working: false });
});
