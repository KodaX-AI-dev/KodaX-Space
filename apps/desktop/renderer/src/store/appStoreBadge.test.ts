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
