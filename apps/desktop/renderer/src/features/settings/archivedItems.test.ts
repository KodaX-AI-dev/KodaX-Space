import assert from 'node:assert/strict';
import test from 'node:test';

import type { Project, SessionMeta } from '@kodax-space/space-ipc-schema';

import {
  buildArchivedGroups,
  countArchived,
  filterArchivedGroups,
  type ArchivedGroup,
} from './archivedItems.js';

const project = (path: string, name: string, archived = false): Project => ({
  path,
  name,
  addedAt: 1,
  lastUsedAt: 1,
  ...(archived ? { archived: true } : {}),
});

const session = (sessionId: string, projectRoot: string, title: string, at = 1): SessionMeta =>
  ({ sessionId, projectRoot, title, lastActivityAt: at, createdAt: at }) as SessionMeta;

const projects = [
  project('/p/alpha', 'Alpha'),
  project('/p/old', 'Old Client', true),
  project('/p/beta', 'Beta'),
];
const sessions = [
  session('a-live', '/p/alpha', 'Live work', 5),
  session('a-shelved', '/p/alpha', 'Shelved draft', 3),
  session('a-shelved-2', '/p/alpha/', 'Second draft', 4),
  session('old-1', '/p/old', 'Contract review', 2),
  session('old-2', '/p/old', 'Letter', 6),
  session('b-live', '/p/beta', 'Beta live', 1),
];
const flags = {
  'a-shelved': { archivedAt: 10 },
  'a-shelved-2': { archivedAt: 11 },
  'old-1': { archivedAt: 12 },
  'b-live': { pinnedAt: 3 },
};

const groupIds = (groups: readonly ArchivedGroup[]) =>
  groups.map((g) => [g.project.path, g.projectArchived, g.sessions.map((s) => s.sessionId)]);

test('archived projects list all their tasks; active projects list only archived tasks', () => {
  assert.deepEqual(groupIds(buildArchivedGroups(projects, sessions, flags)), [
    ['/p/alpha', false, ['a-shelved-2', 'a-shelved']],
    ['/p/old', true, ['old-2', 'old-1']],
  ]);
});

test('a task loaded twice (store and by-id lookup) is listed once', () => {
  const groups = buildArchivedGroups(projects, [...sessions, sessions[1]!], flags);
  assert.deepEqual(
    groups[0]!.sessions.map((s) => s.sessionId),
    ['a-shelved-2', 'a-shelved'],
  );
});

test('pinned archived tasks stay in the pinned area and are not listed', () => {
  const groups = buildArchivedGroups(projects, sessions, {
    ...flags,
    'b-live': { pinnedAt: 3, archivedAt: 4 },
  });
  assert.equal(
    groups.some((g) => g.project.path === '/p/beta'),
    false,
  );
});

test('the count is archived projects plus archived tasks of active projects', () => {
  assert.equal(countArchived(buildArchivedGroups(projects, sessions, flags)), 3);
  // An archived project with no loaded tasks still counts.
  assert.equal(countArchived(buildArchivedGroups(projects, [], {})), 1);
});

test('search matches project names (whole group) and task titles, ignoring case', () => {
  const groups = buildArchivedGroups(projects, sessions, flags);
  const all = { kind: 'all', projectPath: null } as const;
  assert.deepEqual(groupIds(filterArchivedGroups(groups, { ...all, query: 'CLIENT' })), [
    ['/p/old', true, ['old-2', 'old-1']],
  ]);
  assert.deepEqual(groupIds(filterArchivedGroups(groups, { ...all, query: 'draft' })), [
    ['/p/alpha', false, ['a-shelved-2', 'a-shelved']],
  ]);
  assert.deepEqual(groupIds(filterArchivedGroups(groups, { ...all, query: '  letter ' })), [
    ['/p/old', true, ['old-2']],
  ]);
  assert.deepEqual(filterArchivedGroups(groups, { ...all, query: 'nothing' }), []);
});

test('type and project filters narrow the groups', () => {
  const groups = buildArchivedGroups(projects, sessions, flags);
  assert.deepEqual(
    filterArchivedGroups(groups, { query: '', kind: 'projects', projectPath: null }).map(
      (g) => g.project.path,
    ),
    ['/p/old'],
  );
  assert.deepEqual(
    filterArchivedGroups(groups, { query: '', kind: 'tasks', projectPath: null }).map(
      (g) => g.project.path,
    ),
    ['/p/alpha'],
  );
  assert.deepEqual(
    filterArchivedGroups(groups, { query: '', kind: 'all', projectPath: '/p/old' }).map(
      (g) => g.project.path,
    ),
    ['/p/old'],
  );
});
