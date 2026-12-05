// MCP config projection tests: SDK server entries become IPC-safe McpServerMeta.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { projectSdkServerEntry } from '../mcp/config-reader.js';

test('stdio server keeps command and string args', () => {
  assert.deepEqual(
    projectSdkServerEntry('filesystem', { command: 'npx', args: ['-y', 'server', 3] }, 'global'),
    {
      name: 'filesystem',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', 'server'],
      envCount: 0,
      source: 'global',
    },
  );
});

test('http server projects its url', () => {
  assert.deepEqual(projectSdkServerEntry('remote', { url: 'https://example.com/mcp' }, 'project'), {
    name: 'remote',
    transport: 'http',
    url: 'https://example.com/mcp',
    envCount: 0,
    source: 'project',
  });
});

test('env count is reported, env values are NOT exposed', () => {
  const server = projectSdkServerEntry(
    'with-env',
    { command: 'python', env: { SECRET_KEY: 'shh', API_TOKEN: 'also-secret', LOG_LEVEL: 'debug' } },
    'global',
  );
  assert.equal(server?.envCount, 3);
  const serialized = JSON.stringify(server);
  assert.equal(serialized.includes('SECRET_KEY'), false);
  assert.equal(serialized.includes('shh'), false);
});

test('server without command or url is rejected', () => {
  assert.equal(projectSdkServerEntry('broken', { args: ['x'] }, 'global'), null);
});
