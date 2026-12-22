import assert from 'node:assert/strict';
import test from 'node:test';
import { mock } from 'node:test';
import { runtimeHostAdapter } from '../kodax/runtime-host-adapter.js';
import { readMcpServers, readMcpTools, stopMcpServer } from '../ipc/mcp.js';

test('Coder MCP status and tools use the shared Host and errors never fall back to a local owner', async () => {
  const status = mock.method(runtimeHostAdapter, 'listRuntimeMcpStatus', async () => [
    {
      serverId: 'host-server',
      connect: 'lazy',
      status: 'ready',
      tools: 1,
      resources: 0,
      prompts: 0,
      dirty: false,
    },
  ]);
  const tools = mock.method(runtimeHostAdapter, 'listRuntimeMcpTools', async () => {
    throw new Error('Host unavailable');
  });
  try {
    const result = await readMcpServers();
    assert.equal(result.canStop, false);
    assert.equal(result.servers[0]?.serverId, 'host-server');
    await assert.rejects(readMcpTools({ serverId: 'host-server' }), /Host unavailable/);
    await assert.rejects(stopMcpServer(), /shared Host.*stop/i);
  } finally {
    status.mock.restore();
    tools.mock.restore();
  }
});

test('Host catalogs keep the tail and reject a continuation after reordering', async (t) => {
  const servers = Array.from({ length: 129 }, (_, i) => ({
    serverId: 's' + i,
    connect: 'lazy',
    status: 'ready',
    tools: 0,
    resources: 0,
    prompts: 0,
    dirty: false,
  }));
  t.mock.method(runtimeHostAdapter, 'listRuntimeMcpStatus', async () => servers);
  const first = await readMcpServers();
  assert.equal(first.servers.length, 128);
  assert.ok(first.nextCursor);
  assert.deepEqual(
    (await readMcpServers(first.nextCursor)).servers.map((s) => s.serverId),
    ['s128'],
  );
  servers.reverse();
  await assert.rejects(readMcpServers(first.nextCursor), /catalog changed/i);
  const refreshes: (boolean | undefined)[] = [];
  t.mock.method(
    runtimeHostAdapter,
    'listRuntimeMcpTools',
    async (_id: string, refresh?: boolean) => {
      refreshes.push(refresh);
      return {
        tools: Array.from({ length: 1025 }, (_, i) => ({ id: 'id' + i, name: 'tool' + i })),
      };
    },
  );
  const input = { serverId: 's0', forceRefresh: true };
  const tools = await readMcpTools(input);
  assert.equal(tools.tools.length, 1024);
  assert.ok(tools.nextCursor);
  const tail = await readMcpTools({ ...input, cursor: tools.nextCursor });
  assert.equal(tail.tools[0]?.id, 'id1024');
  assert.equal(tail.nextCursor, undefined);
  assert.deepEqual(refreshes, [true, false]);
});
