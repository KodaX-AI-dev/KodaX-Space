import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createEmptyHomePrefsSnapshot,
  type PushPayload,
  type SpaceExtensionHomePrefsSnapshotT,
} from '@kodax-space/space-ipc-schema';
import {
  createHomePrefsStore,
  EMPTY_HOME_PREFS,
  isHomePrefsConflictError,
} from './extensionHomePrefs.js';

test('createHomePrefsStore loads, ignores stale out-of-order push events, applies per surface, updates hide/order/minimalMode, and resyncs on conflict', async () => {
  let state: SpaceExtensionHomePrefsSnapshotT = createEmptyHomePrefsSnapshot();
  let listener: ((payload: PushPayload<'extension.homePrefs.changed'>) => void) | null = null;

  const store = createHomePrefsStore({
    get: async () => state,
    set: async (surface, expectedRevision, selectedHomeLayout) => {
      if (state[surface].revision !== expectedRevision) {
        throw new Error('Home preferences revision conflict');
      }
      const nextSurface = {
        ...state[surface],
        revision: expectedRevision + 1,
        selectedHomeLayout,
      };
      state = { ...state, [surface]: nextSurface };
      return { surfacePrefs: nextSurface, prefs: state };
    },
    update: async (surface, expectedRevision, patch) => {
      if (state[surface].revision !== expectedRevision) {
        throw new Error('Home preferences revision conflict');
      }
      const current = state[surface];
      const nextMinimal = patch.minimalMode ?? current.minimalMode;
      const nextSurface = {
        ...current,
        revision: expectedRevision + 1,
        selectedHomeLayout: nextMinimal
          ? null
          : patch.selectedHomeLayout !== undefined
            ? patch.selectedHomeLayout
            : current.selectedHomeLayout,
        minimalMode: nextMinimal,
        hiddenEntries: patch.hiddenEntries ?? current.hiddenEntries,
        sectionOrder: patch.sectionOrder ?? current.sectionOrder,
        itemOrder: patch.itemOrder ?? current.itemOrder,
      };
      state = { ...state, [surface]: nextSurface };
      return { surfacePrefs: nextSurface, prefs: state };
    },
    setMinimalMode: async (surface, expectedRevision, minimalMode) => {
      if (state[surface].revision !== expectedRevision) {
        throw new Error('Home preferences revision conflict');
      }
      const current = state[surface];
      const nextSurface = {
        ...current,
        revision: expectedRevision + 1,
        minimalMode,
        selectedHomeLayout: minimalMode ? null : current.selectedHomeLayout,
      };
      state = { ...state, [surface]: nextSurface };
      return { surfacePrefs: nextSurface, prefs: state };
    },
    resetDefault: async (surface, expectedRevision) => {
      if (state[surface].revision !== expectedRevision) {
        throw new Error('Home preferences revision conflict');
      }
      const nextSurface = {
        ...state[surface],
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

  // Update hiddenEntries -> rev 2
  const hiddenEntry = {
    placement: 'homeSections' as const,
    installationId: ref.installationId,
    contributionKind: 'card' as const,
    localId: 'leads',
    commandId: 'follow-up',
  };
  await store.updateSurface('partner', { hiddenEntries: [hiddenEntry] });
  assert.equal(store.getSnapshot().prefs.partner.revision, 2);
  assert.deepEqual(store.getSnapshot().prefs.partner.hiddenEntries, [hiddenEntry]);

  // Enable minimalMode -> rev 3, clears selectedHomeLayout, preserves hiddenEntries
  await store.setMinimalMode('partner', true);
  assert.equal(store.getSnapshot().prefs.partner.revision, 3);
  assert.equal(store.getSnapshot().prefs.partner.minimalMode, true);
  assert.equal(store.getSnapshot().prefs.partner.selectedHomeLayout, null);
  assert.deepEqual(store.getSnapshot().prefs.partner.hiddenEntries, [hiddenEntry]);

  // Simulate another window advancing partner to revision 4 without this window knowing yet
  state = {
    ...state,
    partner: { ...state.partner, revision: 4, minimalMode: false },
  };
  let caught: unknown;
  try {
    await store.resetDefault('partner');
  } catch (err) {
    caught = err;
  }
  assert.equal(isHomePrefsConflictError(caught), true);
  // After conflict, store automatically refreshed to revision 4
  assert.equal(store.getSnapshot().prefs.partner.revision, 4);
  assert.equal(store.getSnapshot().prefs.partner.minimalMode, false);

  disconnect();
});
