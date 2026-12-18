import assert from 'node:assert/strict';
import test from 'node:test';
import type { Project, SessionMeta } from '@kodax-space/space-ipc-schema';

import {
  collectAttentionSessions,
  selectReachableSessions,
  sessionAttentionKind,
  summarizeAttention,
  summarizeSessionAttention,
} from './sessionAttention.js';

test('attention kind follows awaiting > error > done precedence', () => {
  assert.equal(
    sessionAttentionKind({ status: 'awaiting', unread: true, isCurrent: false }),
    'awaiting',
  );
  assert.equal(sessionAttentionKind({ status: 'error', unread: true, isCurrent: false }), 'error');
  assert.equal(sessionAttentionKind({ status: 'idle', unread: true, isCurrent: false }), 'done');
  assert.equal(sessionAttentionKind({ status: 'idle', unread: false, isCurrent: false }), null);
});

test('running Sessions are activity, not attention', () => {
  assert.equal(sessionAttentionKind({ status: 'running', unread: true, isCurrent: false }), null);
});

test('an error in the Session being viewed only counts while it is still unread', () => {
  assert.equal(sessionAttentionKind({ status: 'error', unread: false, isCurrent: true }), null);
  assert.equal(sessionAttentionKind({ status: 'error', unread: true, isCurrent: true }), 'error');
});

test('summary totals attention Sessions and reports the most urgent kind', () => {
  assert.deepEqual(summarizeAttention(['done', null, 'error', 'done']), {
    total: 3,
    top: 'error',
    counts: { awaiting: 0, error: 1, done: 2 },
  });
  assert.deepEqual(summarizeAttention([null]), {
    total: 0,
    top: null,
    counts: { awaiting: 0, error: 0, done: 0 },
  });
});

test('a Session group summary uses the same rule for every Session it holds', () => {
  const statuses: Record<string, 'idle' | 'running' | 'awaiting' | 'error'> = {
    asked: 'awaiting',
    failed: 'error',
    viewedFailure: 'error',
    finished: 'idle',
    busy: 'running',
    quiet: 'idle',
  };
  const summary = summarizeSessionAttention(Object.keys(statuses), {
    statusFor: (sessionId) => statuses[sessionId] ?? 'idle',
    isUnread: (sessionId) => sessionId === 'finished' || sessionId === 'busy',
    currentSessionId: 'viewedFailure',
  });
  assert.deepEqual(summary, {
    total: 3,
    top: 'awaiting',
    counts: { awaiting: 1, error: 1, done: 1 },
  });
});

function meta(sessionId: string, projectRoot: string, lastActivityAt: number): SessionMeta {
  return {
    sessionId,
    projectRoot,
    provider: 'mock',
    reasoningMode: 'auto',
    permissionMode: 'accept-edits',
    agentMode: 'ama',
    surface: 'code',
    createdAt: 1,
    lastActivityAt,
  };
}

test('selectReachableSessions keeps known projects, pinned and current Sessions, excluding drafts and orphans', () => {
  const projects: Project[] = [{ path: '/proj/a', name: 'A', addedAt: 1, lastUsedAt: 1 }];
  const sessions = [
    meta('known', '/proj/a', 10),
    meta('draft', '/proj/a', 20),
    meta('orphan', '/proj/unlisted', 30),
    meta('pinned-orphan', '/proj/unlisted', 40),
    meta('current-orphan', '/proj/unlisted', 50),
  ];
  const reachable = selectReachableSessions({
    sessions,
    projects,
    sessionFlags: { 'pinned-orphan': { pinnedAt: 1 } },
    welcomeDraftSessionId: 'draft',
    currentSessionId: 'current-orphan',
  });
  assert.deepEqual(
    reachable.map((s) => s.sessionId),
    ['known', 'pinned-orphan', 'current-orphan'],
  );
});

test('collectAttentionSessions orders by urgency (awaiting > error > done) then recency', () => {
  const projects: Project[] = [{ path: '/proj/a', name: 'A', addedAt: 1, lastUsedAt: 1 }];
  const sessions = [
    meta('done-old', '/proj/a', 10),
    meta('done-new', '/proj/a', 50),
    meta('err', '/proj/a', 20),
    meta('wait', '/proj/a', 5),
    meta('running', '/proj/a', 99),
    meta('orphan', '/proj/other', 100),
  ];
  const statuses: Record<string, 'idle' | 'running' | 'awaiting' | 'error'> = {
    err: 'error',
    wait: 'awaiting',
    running: 'running',
  };
  const items = collectAttentionSessions({
    sessions,
    projects,
    sessionFlags: {
      'done-old': { unread: true },
      'done-new': { unread: true },
      running: { unread: true },
      orphan: { unread: true },
    },
    welcomeDraftSessionId: null,
    currentSessionId: null,
    statusFor: (id) => statuses[id] ?? 'idle',
  });
  assert.deepEqual(
    items.map((item) => [item.session.sessionId, item.kind]),
    [
      ['wait', 'awaiting'],
      ['err', 'error'],
      ['done-new', 'done'],
      ['done-old', 'done'],
    ],
  );
});
