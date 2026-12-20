import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import type {
  SpaceRuntimeProfileProjectionT,
  SpaceRuntimeRunProjectionT,
} from '@kodax-space/space-ipc-schema';
import { useAppStore } from './appStore.js';

const session = (sessionId: string) => ({
  sessionId,
  projectRoot: 'C:\\project',
  provider: 'mock',
  reasoningMode: 'auto' as const,
  permissionMode: 'accept-edits' as const,
  agentMode: 'ama' as const,
  surface: 'code' as const,
  createdAt: 1,
  lastActivityAt: 1,
});

beforeEach(() => {
  useAppStore.setState({
    projects: [{ path: 'C:\\project', name: 'project', addedAt: 1, lastUsedAt: 1 }],
    currentSessionId: 'visible',
    sessions: [
      'visible',
      'completed',
      'failed',
      'cancelled',
      'structured-cancelled',
      'provider-aborted',
    ].map(session),
    sessionFlags: {},
    errorSeenRunIdBySession: {},
    errorSeenRunIdsBySession: {},
    liveProjectionBySession: {},
    runtimeProfile: null,
  });
});

type EndedRun = Pick<SpaceRuntimeRunProjectionT, 'phase' | 'failureKind'>;
let revision = 0;

/** Publishes a profile where each named Session's last Run has ended as given. */
function endRuns(ended: Record<string, EndedRun>): void {
  revision += 1;
  const profile: SpaceRuntimeProfileProjectionT = {
    connection: { state: 'ready', changedAt: 1, stale: false, runtimeId: 'rt', capabilities: [] },
    projectionRevision: revision,
    cursor: { runtimeId: 'rt', seq: revision },
    sessions: Object.entries(ended).map(([sessionId, run]) => ({
      sessionId,
      surface: 'code',
      createdAt: 1,
      lastActivityAt: revision,
      queuedRuns: [],
      lastTerminalRun: { runId: `run_${revision}`, sessionId, completedAt: revision, ...run },
    })),
    interactions: [],
    notifications: [],
  };
  useAppStore.getState().replaceRuntimeProfileProjection(profile);
}

/** The first profile only hydrates Runs that ended before Space was watching. */
function hydrateProfile(): void {
  useAppStore.setState({ runtimeProfile: null });
  endRuns({});
}

test('a newly ended background Run marks its Session unread, but a user cancel does not', () => {
  hydrateProfile();
  endRuns({
    completed: { phase: 'completed' },
    failed: { phase: 'failed' },
    cancelled: { phase: 'cancelled' },
    'provider-aborted': { phase: 'cancelled', failureKind: 'provider_aborted' },
  });

  const flags = useAppStore.getState().sessionFlags;
  assert.equal(flags.completed?.unread, true);
  assert.equal(flags.failed?.unread, true);
  assert.equal(flags.cancelled?.unread, undefined);
  assert.equal(flags['provider-aborted']?.unread, true);
});

test('a terminal result in the focused Session remains read', () => {
  hydrateProfile();
  endRuns({ visible: { phase: 'failed' } });
  assert.equal(useAppStore.getState().sessionFlags.visible?.unread, undefined);
});

test('opening a background Session clears its terminal-result attention state', () => {
  hydrateProfile();
  endRuns({ completed: { phase: 'completed' } });
  assert.equal(useAppStore.getState().sessionFlags.completed?.unread, true);

  useAppStore.getState().setCurrentSession('completed');
  assert.equal(useAppStore.getState().sessionFlags.completed?.unread, undefined);
});

test('a failure in the visibly open Session stays acknowledged after switching away', () => {
  hydrateProfile();
  endRuns({ visible: { phase: 'failed' } });
  const failedRunId = useAppStore.getState().runtimeProfile?.sessions[0]?.lastTerminalRun?.runId;
  assert.ok(failedRunId);
  assert.equal(useAppStore.getState().sessionFlags.visible?.unread, undefined);
  assert.ok(useAppStore.getState().errorSeenRunIdsBySession.visible?.includes(failedRunId));

  // Switching to another Session must not resurrect the already-viewed error.
  useAppStore.getState().setCurrentSession('completed');
  assert.ok(useAppStore.getState().errorSeenRunIdsBySession.visible?.includes(failedRunId));
});

test('a live failure arriving for the visibly open Session is acknowledged immediately', () => {
  hydrateProfile();
  useAppStore.getState().replaceSessionLiveProjection({
    sessionId: 'visible',
    projectionRevision: 1,
    cursor: { runtimeId: 'rt', seq: 1 },
    transcriptRevision: 'tx_1',
    queuedRuns: [],
    activeTools: [],
    todos: [],
    queuedInputs: [],
    interactions: [],
    lastTerminalRun: {
      runId: 'live_fail_1',
      sessionId: 'visible',
      phase: 'failed',
      completedAt: 2,
    },
  });
  assert.ok(useAppStore.getState().errorSeenRunIdsBySession.visible?.includes('live_fail_1'));

  useAppStore.getState().applySessionLiveProjectionChange({
    sessionId: 'visible',
    baseProjectionRevision: 1,
    projectionRevision: 2,
    cursor: { runtimeId: 'rt', seq: 2 },
    change: {
      domain: 'terminal',
      lastTerminalRun: {
        runId: 'live_fail_2',
        sessionId: 'visible',
        phase: 'interrupted',
        completedAt: 3,
      },
    },
  });
  assert.ok(useAppStore.getState().errorSeenRunIdsBySession.visible?.includes('live_fail_2'));
});

test('newly ended Runs outside Space reachable Sessions never create ghost unread marks', () => {
  useAppStore.setState({
    sessions: [
      ...useAppStore.getState().sessions,
      { ...session('orphan-project'), projectRoot: 'C:\\unlisted-project' },
    ],
  });
  hydrateProfile();
  endRuns({
    'external-cli-run': { phase: 'completed' },
    'orphan-project': { phase: 'completed' },
    completed: { phase: 'completed' },
  });

  const flags = useAppStore.getState().sessionFlags;
  assert.equal(flags['external-cli-run']?.unread, undefined);
  assert.equal(flags['orphan-project']?.unread, undefined);
  assert.equal(flags.completed?.unread, true);
});

test('acknowledgeSessionAttention clears unread flags and unseen errors for targeted Sessions', () => {
  hydrateProfile();
  endRuns({ completed: { phase: 'completed' }, failed: { phase: 'failed' } });
  const failedRunId = useAppStore
    .getState()
    .runtimeProfile?.sessions.find((s) => s.sessionId === 'failed')?.lastTerminalRun?.runId;
  assert.ok(failedRunId);

  useAppStore.getState().acknowledgeSessionAttention(['completed', 'failed']);
  const state = useAppStore.getState();
  assert.equal(state.sessionFlags.completed?.unread, undefined);
  assert.equal(state.sessionFlags.failed?.unread, undefined);
  assert.ok(state.errorSeenRunIdsBySession.failed?.includes(failedRunId));
});

test('archived sessions (e.g. auto-archived quiet automation runs) are never marked unread when a Run ends', () => {
  useAppStore.setState({
    sessionFlags: {
      completed: { archivedAt: 1700000000000 },
    },
  });
  hydrateProfile();
  endRuns({ completed: { phase: 'completed' } });

  const flags = useAppStore.getState().sessionFlags;
  assert.equal(flags.completed?.archivedAt, 1700000000000);
  assert.equal(flags.completed?.unread, undefined);
});

test('replacePersistedSessionFlags clears transient unread when clearUnreadSessionIds is supplied', () => {
  hydrateProfile();
  endRuns({ completed: { phase: 'completed' } });
  assert.equal(useAppStore.getState().sessionFlags.completed?.unread, true);

  useAppStore
    .getState()
    .replacePersistedSessionFlags({ completed: { archivedAt: 1700000001000 } }, ['completed']);
  const flags = useAppStore.getState().sessionFlags;
  assert.equal(flags.completed?.archivedAt, 1700000001000);
  assert.equal(flags.completed?.unread, undefined);
});
