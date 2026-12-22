import assert from 'node:assert/strict';
import test from 'node:test';
import { readCatalog } from './readCatalog.js';

function withBridge(
  t: import('node:test').TestContext,
  invoke: (channel: string, input: unknown) => Promise<unknown>,
) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { kodaxSpace: { invoke }, setTimeout, clearTimeout },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'window', original);
    else Reflect.deleteProperty(globalThis, 'window');
  });
}

test('a changing directory restarts once and discards the stale first page', async (t) => {
  const seen: unknown[] = [];
  const input = { serverId: 'example', forceRefresh: true };
  const cursor = '1:' + 'a'.repeat(64);
  const replies = [
    { ok: true, data: { tools: [{ id: 'stale' }], nextCursor: cursor } },
    { ok: false, error: { code: 'CATALOG_CHANGED', message: 'changed' } },
    { ok: true, data: { tools: [{ id: 'new' }], nextCursor: cursor } },
    { ok: true, data: { tools: [{ id: 'tail' }] } },
  ];
  withBridge(t, async (_, request) => {
    seen.push(request);
    return replies.shift();
  });
  assert.deepEqual(await readCatalog('mcp.tools', input), {
    ok: true,
    data: { tools: [{ id: 'new' }, { id: 'tail' }] },
  });
  assert.deepEqual(seen, [
    input,
    { ...input, cursor },
    { ...input, forceRefresh: false },
    { ...input, forceRefresh: false, cursor },
  ]);
});

test('unstable and broken pages fail closed without looping or returning partial data', async (t) => {
  let calls = 0;
  const first = {
    ok: true,
    data: { servers: [{ serverId: 'one' }], nextCursor: '1:' + 'a'.repeat(64) },
  };
  const changed = { ok: false, error: { code: 'CATALOG_CHANGED', message: 'changed' } };
  withBridge(t, async () => (++calls % 2 === 1 ? first : changed));
  assert.deepEqual(await readCatalog('mcp.servers', undefined), changed);
  assert.equal(calls, 4);
  first.data.nextCursor = '2:' + 'b'.repeat(64);
  assert.equal((await readCatalog('mcp.servers', undefined)).ok, false);
  assert.equal(calls, 5);
});

test('all picker catalogs merge their pages, including a final diagnostics-only page', async (t) => {
  const cursor = '1:' + 'c'.repeat(64);
  const replies: unknown[] = [];
  withBridge(t, async () => ({ ok: true, data: replies.shift() }));
  const projectRoot = 'demo';
  const agent = { name: 'review' };
  const issue = { path: 'broken.md', reason: 'invalid' };
  replies.push(
    { agents: [agent], failed: [], nextCursor: cursor },
    { agents: [], failed: [issue] },
  );
  assert.deepEqual(await readCatalog('agent.discover', { projectRoot }), {
    ok: true,
    data: { agents: [agent], failed: [issue] },
  });
  for (const [channel, key] of [
    ['slash.discover', 'commands'],
    ['skill.discover', 'skills'],
    ['agent.external.registration.list', 'registrations'],
  ] as const) {
    replies.push({ [key]: ['one'], nextCursor: cursor }, { [key]: ['two'] });
    assert.deepEqual(
      await readCatalog(
        channel,
        channel === 'agent.external.registration.list' ? {} : { projectRoot },
      ),
      { ok: true, data: { [key]: ['one', 'two'] } },
    );
  }
  replies.push({ agents: [agent], nextCursor: cursor }, { agents: [] });
  const broken = await readCatalog('agent.external.dispatchable.list', { readOnly: true });
  assert.equal(broken.ok, false);
  replies.push({ skills: [agent] });
  assert.deepEqual(await readCatalog('skill.discover', { projectRoot }), {
    ok: true,
    data: { skills: [agent] },
  });
});

test('a malformed continuation with the right offset never requests a second page', async (t) => {
  let requests = 0;
  withBridge(t, async () => {
    requests++;
    return {
      ok: true,
      data: { commands: ['one'], ...(requests === 1 ? { nextCursor: '1:bad' } : {}) },
    };
  });
  const result = await readCatalog('slash.discover', undefined);
  assert.equal(result.ok, false);
  assert.equal(requests, 1);
});
