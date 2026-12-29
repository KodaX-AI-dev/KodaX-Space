import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterProjectSessions, searchSessions, visibleProjects } from './sessionSearchModel.js';
const projects = visibleProjects(
  ['alpha', 'beta', 'old'].map((name, i) => ({
    name,
    path: '/' + name,
    archived: i === 2,
    addedAt: 1,
    lastUsedAt: 1,
  })),
);
const rows = ['语音输入', '语音播放', '会议', 'hidden'].map((title, i) => ({
  sessionId: String(i),
  title,
  projectRoot: ['/alpha', '/beta', '/beta', '/old'][i]!,
  surface: 'code' as const,
  lastActivityAt: i,
}));
test('matches all titles of a matching project and individual matching titles elsewhere', () => {
  assert.deepEqual(
    filterProjectSessions(rows, projects, 'BeTa').map((r) => r.title),
    ['语音播放', '会议'],
  );
  assert.deepEqual(
    filterProjectSessions(rows, projects, '语音').map((r) => r.sessionId),
    ['0', '1'],
  );
  assert.deepEqual(filterProjectSessions(rows, projects, 'old'), []);
});
test('orders equal title hits by activity, falls back to fuzzy and respects project scope', () => {
  assert.deepEqual(
    searchSessions(rows, projects, '语音').map((r) => r.sessionId),
    ['1', '0'],
  );
  assert.deepEqual(
    searchSessions(rows, projects, '语放').map((r) => r.sessionId),
    ['1'],
  );
  assert.deepEqual(
    searchSessions(rows, projects, '语音', '/alpha').map((r) => r.sessionId),
    ['0'],
  );
  assert.deepEqual(
    searchSessions(rows, projects, '').map((r) => r.sessionId),
    ['2', '1', '0'],
  );
});

test('tokens can span fields and title relevance outranks a recent project match', () => {
  const data = [...rows, { ...rows[0]!, title: 'beta 语音策略', sessionId: 'title' }];
  assert.deepEqual(
    filterProjectSessions(data, projects, 'beta 播放').map((r) => r.sessionId),
    ['1'],
  );
  assert.deepEqual(
    searchSessions(data, projects, 'beta 播放').map((r) => r.sessionId),
    ['1'],
  );
  assert.deepEqual(
    searchSessions(data, projects, 'beta').map((r) => r.sessionId),
    ['title', '2', '1'],
  );
  assert.equal(searchSessions(data, projects, '语音 策略')[0]?.sessionId, 'title');
});

test('body navigation accepts only a unique matching excerpt', async () => {
  const { resolveMessagePosition } = await import('./sessionSearchModel.js');
  const hit = { role: 'user' as const, snippet: 'A 语音 问题' };
  const match = { ...hit, itemId: 'right', snippet: 'line A 语音\n问题' };
  const other = { ...hit, itemId: 'wrong', snippet: 'another 语音' };
  assert.equal(resolveMessagePosition(hit, [other, match]), 'right');
  assert.equal(resolveMessagePosition(hit, [other]), undefined);
  assert.equal(resolveMessagePosition(hit, [match, { ...match, itemId: 'duplicate' }]), undefined);
});
