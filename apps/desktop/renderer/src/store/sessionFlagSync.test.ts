import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const { useAppStore } = await import('./appStore.js');
const { loadSessionFlags, subscribeSessionFlagChanges } = await import('./sessionFlagSync.js');

function fakeBridge(result: unknown) {
  return {
    invoke: async (channel: string) => {
      assert.equal(channel, 'session.flags.list');
      return result;
    },
  } as unknown as NonNullable<Window['kodaxSpace']>;
}

beforeEach(() => {
  useAppStore.setState({ sessionFlags: {} });
});

test('saved pin / archive flags load at startup and keep unread marks', async () => {
  useAppStore.setState({ sessionFlags: { a: { unread: true }, gone: { pinnedAt: 5 } } });
  await loadSessionFlags(
    fakeBridge({ ok: true, data: { flags: { a: { pinnedAt: 7 }, b: { archivedAt: 9 } } } }),
  );
  assert.deepEqual(useAppStore.getState().sessionFlags, {
    a: { pinnedAt: 7, unread: true },
    b: { archivedAt: 9 },
  });
});

test('a failed load keeps the current flags', async () => {
  useAppStore.setState({ sessionFlags: { a: { unread: true } } });
  const ok = await loadSessionFlags(fakeBridge({ ok: false, error: { message: 'x' } }));
  assert.equal(ok, false);
  assert.deepEqual(useAppStore.getState().sessionFlags, { a: { unread: true } });
});

test('session.flags.changed push immediately syncs main-process auto-archive and clears targeted unread', () => {
  useAppStore.setState({ sessionFlags: { quietAuto: { unread: true }, other: { unread: true } } });
  const listeners: Array<(payload: unknown) => void> = [];
  const bridge = {
    on: (channel: string, fn: (payload: unknown) => void) => {
      assert.equal(channel, 'session.flags.changed');
      listeners.push(fn);
      return () => {
        const idx = listeners.indexOf(fn);
        if (idx >= 0) listeners.splice(idx, 1);
      };
    },
  } as unknown as NonNullable<Window['kodaxSpace']>;

  const unsub = subscribeSessionFlagChanges(bridge);
  assert.equal(listeners.length, 1);
  listeners[0]!({
    flags: { quietAuto: { archivedAt: 1700000005000 } },
    clearUnreadSessionIds: ['quietAuto'],
  });
  assert.deepEqual(useAppStore.getState().sessionFlags, {
    quietAuto: { archivedAt: 1700000005000 },
    other: { unread: true },
  });
  unsub();
});
