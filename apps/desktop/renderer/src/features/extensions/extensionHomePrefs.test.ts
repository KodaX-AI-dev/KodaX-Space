import assert from 'node:assert/strict';
import test from 'node:test';
import type {
  PushPayload,
  SpaceExtensionHomePrefsSnapshotT,
} from '@kodax-space/space-ipc-schema';
import { createHomePrefsStore, EMPTY_HOME_PREFS } from './extensionHomePrefs.js';

test('createHomePrefsStore loads, ignores stale out-of-order push events, applies per surface, and resyncs on conflict', async () => {
  let state: SpaceExtensionHomePrefsSnapshotT = {
    code: { surface: 'code', revision: 0, selectedHomeLayout: null },
    partner: { surface: 'partner', revision: 0, selectedHomeLayout: null },
  };
  let listener: ((payload: PushPayload<'extension.homePrefs.changed'>) => void) | null = null;

  const store = createHomePrefsStore({
    get: async () => state,
    set: async (surface, expectedRevision, selectedHomeLayout) => {
      if (state[surface].revision !== expectedRevision) {
        throw new Error('Home preferences revision conflict');
      }
      const nextSurface = {
        surface,
        revision: expectedRevision + 1,
        selectedHomeLayout,
      };
      state = { ...state, [surface]: nextSurface };
      return { surfacePrefs: nextSurface, prefs: state };
    },
    resetDefault: async (surface, expectedRevision) => {
      if (state[surface].revision !== expectedRevision) {
        throw new Error('Home preferences revision conflict');
      }
      const nextSurface = {
        surface,
        revision: expectedRevision + 1,
        selectedHomeLayout: null,
      };
      state = { ...state, [surface]: nextSurface };
      return { surfacePrefs: nextSurface, prefs: state };
    },
    subscribe: (cb) => {
      listener = cb;
      return () => {
        listener = null;
      };
    },
  });

  const disconnect = store.connect();
  await Promise.resolve();
  assert.deepEqual(store.getSnapshot().prefs, EMPTY_HOME_PREFS);

  const ref = {
    installationId: '11111111-1111-4111-8111-111111111111',
    extensionId: 'example.brand-home',
    layoutId: 'office-centered',
    manifestSha256: 'a'.repeat(64),
  };

  await store.applyLayout('partner', ref);
  assert.equal(store.getSnapshot().prefs.partner.revision, 1);
  assert.deepEqual(store.getSnapshot().prefs.partner.selectedHomeLayout, ref);

  // Stale out-of-order push (revision 0 < 1) MUST NOT clobber newer revision 1
  listener!({
    surface: 'partner',
    revision: 0,
    prefs: EMPTY_HOME_PREFS,
  });
  assert.equal(store.getSnapshot().prefs.partner.revision, 1);
  assert.deepEqual(store.getSnapshot().prefs.partner.selectedHomeLayout, ref);

  // Simulate another window advancing partner to revision 2 without this window knowing yet
  state = {
    ...state,
    partner: { surface: 'partner', revision: 2, selectedHomeLayout: null },
  };
  await assert.rejects(store.resetDefault('partner'), /revision conflict/i);
  // After conflict, store automatically refreshed to revision 2
  assert.equal(store.getSnapshot().prefs.partner.revision, 2);
  assert.equal(store.getSnapshot().prefs.partner.selectedHomeLayout, null);

  disconnect();
});
