import assert from 'node:assert/strict';
import test from 'node:test';
import { readSessionWorkMode, setSessionToolMode, setSessionWorkMode } from './work-mode.js';

type Call = { method: string; params: Record<string, unknown> };

function hostWith(
  settings: { workMode?: string; toolMode?: string },
  workModeLocked: boolean,
  calls: Call[],
  allowUpdate = false,
) {
  return {
    call: async (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      if (method === 'session.settings.get') return { settings, revision: 'r4', workModeLocked };
      if (method === 'session.settings.update' && allowUpdate) {
        Object.assign(settings, params.patch as Record<string, unknown>);
        return { settings, revision: 'r5', workModeLocked };
      }
      throw Object.assign(new Error('Settings changed'), { code: 'conflict' });
    },
  } as unknown as Parameters<typeof readSessionWorkMode>[0];
}

test('work mode uses the v2 settings and their revision, and keeps a revision conflict', async () => {
  const calls: Call[] = [];
  const host = hostWith({}, false, calls);
  assert.deepEqual(await readSessionWorkMode(host, 's'), {
    revision: 'r4',
    workMode: 'coding',
    toolMode: 'script',
    locked: false,
  });
  await assert.rejects(setSessionWorkMode(host, 's', 'agent', 'r3'), { code: 'conflict' });
  const update = calls.find((call) => call.method === 'session.settings.update');
  assert.deepEqual(update?.params.patch, { workMode: 'agent' });
  assert.equal(update?.params.ifRevision, 'r3');
});

test('started sessions expose a fixed work mode while orthogonal toolMode stays switchable', async () => {
  const calls: Call[] = [];
  const host = hostWith({ workMode: 'agent', toolMode: 'script' }, true, calls, true);
  assert.deepEqual(await readSessionWorkMode(host, 'started'), {
    revision: 'r4',
    workMode: 'agent',
    toolMode: 'script',
    locked: true,
  });
  await assert.rejects(setSessionWorkMode(host, 'started', 'coding', 'r4'), { code: 'conflict' });
  assert.equal(calls.filter((call) => call.method === 'session.settings.update').length, 0);

  const toggled = await setSessionToolMode(host, 'started', 'direct', 'r4');
  assert.deepEqual(toggled, {
    revision: 'r4',
    workMode: 'agent',
    toolMode: 'direct',
    locked: true,
  });
  const toolUpdate = calls.find((call) => call.method === 'session.settings.update');
  assert.deepEqual(toolUpdate?.params.patch, { toolMode: 'direct' });
});
