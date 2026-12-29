import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchSummaries } from './sessionSearch.js';

test('search projects only known unarchived roots, with message timestamps and no runtime settings', () => {
  const item = {
    kind: 'persisted',
    sessionId: 'id',
    title: 'main',
    msgCount: 1,
    projectRoot: '/work',
    surface: 'code',
    createdAt: '2026-01-01',
    lastMessageAt: '2026-02-01',
  } as const;
  const rows = searchSummaries(
    [
      item,
      { ...item, sessionId: 'no-root', projectRoot: undefined },
      { ...item, sessionId: 'hidden', projectRoot: '/hidden' },
      { ...item, sessionId: 'other', projectRoot: '/other' },
      { ...item, sessionId: 'old', lastMessageAt: 'invalid' },
    ],
    [{ path: '/work' }, { path: '/hidden', archived: true }],
  );
  assert.deepEqual(rows, [
    {
      sessionId: 'id',
      title: 'main',
      projectRoot: '/work',
      surface: 'code',
      lastActivityAt: Date.parse('2026-02-01'),
    },
    {
      sessionId: 'old',
      title: 'main',
      projectRoot: '/work',
      surface: 'code',
      lastActivityAt: Date.parse('2026-01-01'),
    },
  ]);
});
