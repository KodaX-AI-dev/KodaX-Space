import assert from 'node:assert/strict';
import test from 'node:test';
import type { WebContents } from 'electron';
import type { PushPayload } from '@kodax-space/space-ipc-schema';
import {
  observeLiveChanges,
  pushToAllWindows,
  pushToRenderer,
  setAllWindowsProvider,
  setRendererTarget,
} from './push.js';

function compacting(sessionId: string): PushPayload<'session.liveChanged'> {
  return {
    sessionId,
    baseProjectionRevision: 0,
    projectionRevision: 1,
    cursor: { runtimeId: 'rt', seq: 1, sessionId },
    change: { domain: 'compaction', compacting: true },
  };
}

test('live change observers see every valid session.liveChanged, even with no window', () => {
  const seen: string[] = [];
  const off = observeLiveChanges((update) => seen.push(update.sessionId));
  pushToRenderer('session.liveChanged', compacting('s1'));
  pushToRenderer('artifact.changed', { reason: 'deleted' });
  off();
  pushToRenderer('session.liveChanged', compacting('s2'));
  assert.deepEqual(seen, ['s1']);
});

test('a throwing observer does not stop the push or the other observers', () => {
  const seen: string[] = [];
  const offBad = observeLiveChanges(() => {
    throw new Error('boom');
  });
  const offGood = observeLiveChanges((update) => seen.push(update.sessionId));
  pushToRenderer('session.liveChanged', compacting('s1'));
  offBad();
  offGood();
  assert.deepEqual(seen, ['s1']);
});

test('pushToAllWindows broadcasts through injected provider, skips destroyed windows, survives send errors, and falls back to pushToRenderer', (t) => {
  const received: Array<{ readonly target: string; readonly channel: string }> = [];
  const makeWc = (label: string, opts?: { destroyed?: boolean; throws?: boolean }): WebContents =>
    ({
      isDestroyed: () => opts?.destroyed === true,
      send: (channel: string) => {
        if (opts?.throws) throw new Error(`send failed on ${label}`);
        received.push({ target: label, channel });
      },
    }) as unknown as WebContents;

  const fallbackWc = makeWc('primary');
  setRendererTarget(() => fallbackWc);
  t.after(() => {
    setAllWindowsProvider(null);
    setRendererTarget(() => null);
  });

  // 1. Broadcasts to all non-destroyed windows and survives a throwing window
  setAllWindowsProvider(() => [
    { isDestroyed: () => false, webContents: makeWc('win-1') },
    { isDestroyed: () => true, webContents: makeWc('win-destroyed') },
    { isDestroyed: () => false, webContents: makeWc('win-throws', { throws: true }) },
    { isDestroyed: () => false, webContents: makeWc('win-2') },
  ]);
  pushToAllWindows('artifact.changed', { reason: 'deleted' });
  assert.deepEqual(received, [
    { target: 'win-1', channel: 'artifact.changed' },
    { target: 'win-2', channel: 'artifact.changed' },
  ]);

  // 2. Empty window list or throwing provider falls back cleanly to pushToRenderer
  received.length = 0;
  setAllWindowsProvider(() => []);
  pushToAllWindows('artifact.changed', { reason: 'created' });
  assert.deepEqual(received, [{ target: 'primary', channel: 'artifact.changed' }]);

  received.length = 0;
  setAllWindowsProvider(() => {
    throw new Error('window enumeration unavailable');
  });
  pushToAllWindows('artifact.changed', { reason: 'deleted' });
  assert.deepEqual(received, [{ target: 'primary', channel: 'artifact.changed' }]);
});
