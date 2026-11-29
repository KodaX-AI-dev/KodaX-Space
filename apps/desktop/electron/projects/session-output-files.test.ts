import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  SessionOutputTracker,
  createSessionOutputFileStore,
  diffSnapshots,
  snapshotProject,
  type ProjectSnapshot,
} from './session-output-files.js';

async function tempDir(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), 'space-output-files-'));
}

function snap(entries: Record<string, number>, capped = false): ProjectSnapshot {
  return {
    files: new Map(Object.entries(entries).map(([p, mtimeMs]) => [p, { size: 1, mtimeMs }])),
    capped,
  };
}

test('diff reports created and modified files and the files that disappeared', () => {
  const diff = diffSnapshots(
    snap({ 'a.md': 1, 'b.md': 1, 'gone.md': 1 }),
    snap({ 'a.md': 1, 'b.md': 2, 'deck.pptx': 5 }),
  );
  assert.deepEqual(diff.changed, [
    { path: 'b.md', change: 'modified' },
    { path: 'deck.pptx', change: 'created' },
  ]);
  assert.deepEqual(diff.deleted, ['gone.md']);
});

test('a capped snapshot never reports deletions, since a missing file may only be past the cap', () => {
  const diff = diffSnapshots(snap({ 'a.md': 1 }, true), snap({ 'b.md': 1 }));
  assert.deepEqual(diff.deleted, []);
});

test('snapshot skips ignored folders and marks a walk that hit the cap', async () => {
  const root = await tempDir();
  await fs.mkdir(path.join(root, 'node_modules', 'x'), { recursive: true });
  await fs.writeFile(path.join(root, 'node_modules', 'x', 'i.js'), 'x');
  await fs.mkdir(path.join(root, 'out'));
  await fs.writeFile(path.join(root, 'out', 'deck.pptx'), 'pptx');
  await fs.writeFile(path.join(root, 'notes.md'), 'n');

  const full = await snapshotProject(root);
  assert.deepEqual([...full.files.keys()].sort(), ['notes.md', 'out/deck.pptx']);
  assert.equal(full.capped, false);
  assert.equal(full.files.get('out/deck.pptx')?.size, 4);

  assert.equal((await snapshotProject(root, 1)).capped, true);
});

test('store keeps a file "created" across later edits, drops deleted files and survives a restart', async () => {
  const dir = await tempDir();
  const file = path.join(dir, 'session-output-files.json');
  const store = createSessionOutputFileStore(file, dir);
  await store.record('s1', {
    projectRoot: dir,
    runId: 'r1',
    changedAt: 10,
    changed: [
      { path: 'deck.pptx', change: 'created' },
      { path: 'tmp.txt', change: 'created' },
    ],
    deleted: [],
    incomplete: false,
  });
  await store.record('s1', {
    projectRoot: dir,
    runId: 'r2',
    changedAt: 20,
    changed: [
      { path: 'deck.pptx', change: 'modified' },
      { path: 'README.md', change: 'modified' },
    ],
    deleted: ['tmp.txt'],
    incomplete: false,
  });

  const listed = await createSessionOutputFileStore(file, dir).list('s1');
  assert.equal(listed.incomplete, false);
  assert.deepEqual(
    listed.files.map((f) => [f.relPath, f.change, f.runId, f.changedAt]),
    [
      ['deck.pptx', 'created', 'r2', 20],
      ['README.md', 'modified', 'r2', 20],
    ],
  );
  assert.equal(listed.files[0]?.path, path.join(dir, 'deck.pptx'));

  await store.remove('s1');
  assert.deepEqual(await store.list('s1'), { files: [], incomplete: false });
});

test('a run whose snapshot hit the cap marks the session list as possibly incomplete', async () => {
  const dir = await tempDir();
  const store = createSessionOutputFileStore(path.join(dir, 'f.json'), dir);
  await store.record('s1', {
    projectRoot: dir,
    changedAt: 1,
    changed: [],
    deleted: [],
    incomplete: true,
  });
  assert.equal((await store.list('s1')).incomplete, true);
});

function trackerHarness(roots: Record<string, string | null>) {
  const snapshots: ProjectSnapshot[] = [snap({ 'a.md': 1 }), snap({ 'a.md': 2, 'new.md': 1 })];
  const recorded: { sessionId: string; changed: readonly unknown[]; runId?: string }[] = [];
  const notified: string[] = [];
  const tracker = new SessionOutputTracker({
    resolveProjectRoot: (id) => roots[id] ?? null,
    snapshot: async () => snapshots.shift() ?? snap({}),
    store: {
      record: async (sessionId, run) => {
        recorded.push({
          sessionId,
          changed: run.changed,
          ...(run.runId ? { runId: run.runId } : {}),
        });
      },
    },
    notify: (id) => notified.push(id),
    now: () => 5,
  });
  return { tracker, recorded, notified };
}

test('tracker diffs the project between a run start and its terminal event, then notifies', async () => {
  const { tracker, recorded, notified } = trackerHarness({ s1: '/proj' });
  tracker.observe({ kind: 'session_start', sessionId: 's1', runtimeEvent: { runId: 'r1' } });
  // A second start inside the same run (turn.started) keeps the first snapshot.
  tracker.observe({ kind: 'session_start', sessionId: 's1' });
  await tracker.observe({ kind: 'session_complete', sessionId: 's1' });
  // A duplicate terminal is ignored.
  await tracker.observe({ kind: 'session_error', sessionId: 's1' });

  assert.deepEqual(recorded, [
    {
      sessionId: 's1',
      runId: 'r1',
      changed: [
        { path: 'a.md', change: 'modified' },
        { path: 'new.md', change: 'created' },
      ],
    },
  ]);
  assert.deepEqual(notified, ['s1']);
});

test('tracker ignores sessions without a project root (e.g. Partner) and other events', async () => {
  const { tracker, recorded, notified } = trackerHarness({ p1: null });
  tracker.observe({ kind: 'session_start', sessionId: 'p1' });
  await tracker.observe({ kind: 'session_complete', sessionId: 'p1' });
  await tracker.observe({ kind: 'text_delta', sessionId: 'p1', text: 'x' });
  assert.deepEqual(recorded, []);
  assert.deepEqual(notified, []);
});
