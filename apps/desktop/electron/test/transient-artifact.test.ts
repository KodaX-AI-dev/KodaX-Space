import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ProductToolCall } from '../../renderer/src/features/session/productTools.js';
import {
  clearLastOpenedFileViewerSnapshotForSession,
  collectTransientArtifacts,
  dispatchOpenFileViewer,
  getLastOpenedFileViewerSnapshot,
  isFileViewerSnapshot,
  mergeTransientArtifactSnapshots,
} from '../../renderer/src/features/artifact/transientArtifact.js';

test('Session attachment File Viewer snapshot is scoped to both project and Session', () => {
  const globalWithWindow = globalThis as unknown as {
    window?: { dispatchEvent(event: Event): boolean };
  };
  const previousWindow = globalWithWindow.window;
  globalWithWindow.window = { dispatchEvent: () => true };
  try {
    dispatchOpenFileViewer({
      id: 'session-image-scoped',
      kind: 'image',
      title: 'Image 1',
      source: 'session-attachment-preview',
      content: 'app://space/session-attachment/token?variant=original',
      projectRoot: 'C:/project-a',
      sessionId: 'session-a',
    });
    assert.equal(
      getLastOpenedFileViewerSnapshot('C:/project-a', 'session-a')?.id,
      'session-image-scoped',
    );
    assert.equal(getLastOpenedFileViewerSnapshot('C:/project-b', 'session-a'), null);
    assert.equal(getLastOpenedFileViewerSnapshot('C:/project-a', 'session-b'), null);
    clearLastOpenedFileViewerSnapshotForSession('session-a');
    assert.equal(getLastOpenedFileViewerSnapshot('C:/project-a', 'session-a'), null);
  } finally {
    if (previousWindow === undefined) delete globalWithWindow.window;
    else globalWithWindow.window = previousWindow;
  }
});

test('file and Delivery previews belong to File Viewer, not Artifacts', () => {
  assert.equal(
    isFileViewerSnapshot({
      id: 'file-preview-readme',
      kind: 'markdown',
      title: 'README.md',
      source: 'file-preview',
      content: '# Readme',
    }),
    true,
  );
  assert.equal(
    isFileViewerSnapshot({
      id: 'delivery-preview-report',
      kind: 'pdf',
      title: 'Report.pdf',
      source: 'delivery-preview',
      path: 'Report.pdf',
    }),
    true,
  );
  assert.equal(
    isFileViewerSnapshot({
      id: 'session-image',
      kind: 'image',
      title: 'Image 1',
      source: 'session-attachment-preview',
      content: 'app://space/session-attachment/token?variant=original',
    }),
    true,
  );
  assert.equal(
    isFileViewerSnapshot({
      id: 'artifact-report',
      kind: 'markdown',
      title: 'Report',
      source: 'artifact',
      content: '# Report',
    }),
    false,
  );
});

function createArtifact(
  id: string,
  content: string,
  summary: string,
  version: number,
): ProductToolCall {
  return {
    id,
    name: 'create_artifact',
    inputText: JSON.stringify({ kind: 'html', title: 'Launch Film', summary, content }),
    ended: true,
    result: `Created artifact Launch Film (id=a1, v${version})`,
  };
}

test('collectTransientArtifacts groups create_artifact versions from the transcript tools', () => {
  const artifacts = collectTransientArtifacts([
    createArtifact('t1', '<h1>v1</h1>', 'first', 1),
    createArtifact('t2', '<h1>v2</h1>', 'second', 2),
    createArtifact('t3', '<canvas></canvas><script>draw()</script>', 'third', 3),
  ]);

  assert.equal(artifacts.length, 1);
  assert.equal(artifacts[0]?.id, 'a1');
  assert.equal(artifacts[0]?.version, 3);
  assert.equal(artifacts[0]?.kind, 'interactive-html');
  assert.deepEqual(
    artifacts[0]?.versions?.map((version) => ({
      v: version.v,
      summary: version.summary,
      content: version.content,
    })),
    [
      { v: 1, summary: 'first', content: '<h1>v1</h1>' },
      { v: 2, summary: 'second', content: '<h1>v2</h1>' },
      { v: 3, summary: 'third', content: '<canvas></canvas><script>draw()</script>' },
    ],
  );
});

test('a create_artifact call still running mints nothing', () => {
  const { result: _result, ...started } = createArtifact('t1', '<h1>v1</h1>', 'first', 1);
  assert.deepEqual(collectTransientArtifacts([{ ...started, ended: false }]), []);
});

test('mergeTransientArtifactSnapshots preserves transcript versions when focusing one card', () => {
  const grouped = collectTransientArtifacts([
    createArtifact('t1', '<h1>v1</h1>', 'first', 1),
    createArtifact('t2', '<h1>v2</h1>', 'second', 2),
    createArtifact('t3', '<h1>v3</h1>', 'third', 3),
  ])[0];
  assert.ok(grouped);

  const focused = collectTransientArtifacts([
    createArtifact('t3-focus', '<h1>v3</h1>', 'third', 3),
  ])[0];
  assert.ok(focused);

  const merged = mergeTransientArtifactSnapshots(grouped, focused);

  assert.equal(merged.version, 3);
  assert.deepEqual(
    merged.versions?.map((version) => version.v),
    [1, 2, 3],
  );
});
