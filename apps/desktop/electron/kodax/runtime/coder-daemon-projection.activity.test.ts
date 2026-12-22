import assert from 'node:assert/strict';
import test from 'node:test';
import type { SessionMeta } from '@kodax-space/space-ipc-schema';
import { projectRuntimeProfile, type HostDocumentSession } from './coder-daemon-projection.js';
import { useAppStore } from '../../../renderer/src/store/appStore.js';
import { runtimeSessionNeedsObservation } from '../../../renderer/src/store/runtimeProjectionState.js';

const createdAt = Date.parse('2026-07-28T07:44:04.795Z');
const endedAt = Date.parse('2026-09-28T10:31:08.200Z');
const historical: SessionMeta = {
  sessionId: 's_old',
  projectRoot: '/repo',
  provider: 'mock',
  surface: 'code',
  reasoningMode: 'auto',
  permissionMode: 'accept-edits',
  agentMode: 'ama',
  createdAt,
  lastActivityAt: createdAt,
};

const docSession = (
  fields: Partial<HostDocumentSession> & Pick<HostDocumentSession, 'id'>,
): HostDocumentSession => ({
  title: 'Session',
  archived: false,
  messageCount: 0,
  createdAt: 0,
  ...fields,
});

test('Runtime profile retains SDK message time independently of Session creation', () => {
  const projection = projectRuntimeProfile({
    runtimeId: 'rt_message_time',
    profile: 'coder',
    document: {
      sessions: [
        docSession({
          id: 'derived',
          title: 'Derived',
          messageCount: 2,
          createdAt: 2000,
          lastMessageAt: 100,
        }),
      ],
      runs: [],
      interactions: [],
    },
    cursor: 1,
    projectionRevision: 1,
    changedAt: 1,
    capabilities: [],
  });
  assert.equal(projection.sessions[0]?.lastMessageAt, 100);
  assert.equal(projection.sessions[0]?.createdAt, 2000);
});

test('completed out-of-page activity repairs sidebar recency without activating or loading the Session', () => {
  const recentCreated = Date.parse('2026-09-27T00:00:00.000Z');
  const profile = projectRuntimeProfile({
    runtimeId: 'rt_activity',
    profile: 'coder',
    document: {
      sessions: Array.from({ length: 50 }, (_, i) =>
        docSession({
          id: `s_recent_${i}`,
          title: 'Recent',
          createdAt: recentCreated,
        }),
      ),
      runs: [],
      interactions: [],
    },
    extraActivity: new Map([[historical.sessionId, endedAt]]),
    cursor: 1,
    projectionRevision: 1,
    changedAt: 1,
    capabilities: [],
  });
  assert.equal(profile.sessions.length, 50);
  assert.equal(
    profile.sessions.some((s) => s.sessionId === historical.sessionId),
    false,
  );
  useAppStore.setState({ sessions: [historical], runtimeProfile: null });
  useAppStore.getState().replaceRuntimeProfileProjection(profile);
  assert.equal(useAppStore.getState().sessions[0]?.lastActivityAt, endedAt);
  assert.equal(
    runtimeSessionNeedsObservation(
      {
        profile,
        liveBySession: {},
        snapshotRequiredBySession: {},
      },
      historical.sessionId,
    ),
    false,
  );
});

test('activity uses the latest valid Run or message boundary including Partner Sessions', () => {
  const projection = projectRuntimeProfile({
    runtimeId: 'rt_activity',
    profile: 'coder',
    document: {
      sessions: [
        docSession({
          id: 's_partner',
          title: 'Partner',
          tag: 'partner',
          lastRun: { id: 'run_partner', status: 'completed', endedAt: 900 },
        }),
      ],
      runs: [],
      interactions: [],
    },
    extraActivity: new Map([
      ['s_old', 700],
      ['s_invalid', -1],
    ]),
    cursor: 1,
    projectionRevision: 1,
    changedAt: 1,
    capabilities: [],
  });
  assert.deepEqual(projection.sessionActivity, [
    { sessionId: 's_partner', lastActivityAt: 900 },
    { sessionId: 's_old', lastActivityAt: 700 },
  ]);
  assert.deepEqual(
    projection.sessions.map((session) => session.sessionId),
    ['s_partner'],
  );
});

test('activity transport stays bounded and keeps the most recent timestamps', () => {
  const extraActivity = new Map<string, number>();
  for (let i = 0; i < 1_001; i += 1) {
    extraActivity.set(`s_${i}`, i + 1);
  }
  const projection = projectRuntimeProfile({
    runtimeId: 'rt_activity',
    profile: 'coder',
    document: {
      sessions: [],
      runs: [],
      interactions: [],
    },
    extraActivity,
    cursor: 1,
    projectionRevision: 1,
    changedAt: 1,
    capabilities: [],
  });
  assert.equal(projection.sessionActivity?.length, 1_000);
  assert.deepEqual(projection.sessionActivity?.[0], { sessionId: 's_1000', lastActivityAt: 1001 });
  assert.equal(
    projection.sessionActivity?.some((activity) => activity.sessionId === 's_0'),
    false,
  );
  assert.deepEqual(projection.sessions, []);
});
