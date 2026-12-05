import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryNotesService, type MemoryNotesHost } from '../memory/memory-service.js';

const note = {
  id: 'build-cmd',
  scope: 'project',
  type: 'project',
  status: 'candidate',
  source: 'inferred',
  description: 'Build before e2e',
  used: 0,
  revision: 'r1',
  _meta: { traceId: 'x' },
} as const;

function harness(surface: 'code' | 'partner' = 'code') {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const call = async (method: string, params: Record<string, unknown>) => {
    calls.push({ method, params });
    if (method === 'memory.list') return { items: [note] };
    if (method === 'memory.forget') return {};
    return { note: { ...note, body: 'Run npm run build:smoke.', path: 'C:/n/build-cmd.md' } };
  };
  const host = { call: call as MemoryNotesHost['call'] };
  const service = new MemoryNotesService({
    hostClient: async () => host,
    resolveSession: async (sessionId) =>
      sessionId === 'gone' ? null : { sessionId, projectRoot: 'C:/project', surface },
  });
  return { service, calls };
}

test('list asks the Host for the notes of the session project', async () => {
  const { service, calls } = harness();
  const result = await service.list({ sessionId: 's1' });
  assert.deepEqual(calls, [{ method: 'memory.list', params: { projectRoot: 'C:/project' } }]);
  assert.equal(result.notes[0]?.id, 'build-cmd');
  assert.equal('_meta' in result.notes[0]!, false);
});

test('get returns the body and path of one note', async () => {
  const { service, calls } = harness();
  const result = await service.get({ sessionId: 's1', scope: 'project', id: 'build-cmd' });
  assert.deepEqual(calls[0]?.params, {
    projectRoot: 'C:/project',
    scope: 'project',
    id: 'build-cmd',
  });
  assert.equal(result.note.body, 'Run npm run build:smoke.');
  assert.equal(result.note.path, 'C:/n/build-cmd.md');
});

test('approve and forget are Host commands guarded by the reviewed revision', async () => {
  const { service, calls } = harness();
  await service.approve({ sessionId: 's1', scope: 'project', id: 'build-cmd', ifRevision: 'r1' });
  await service.forget({ sessionId: 's1', scope: 'user', id: 'tone' });
  assert.equal(calls[0]?.method, 'memory.approve');
  assert.equal(calls[0]?.params.ifRevision, 'r1');
  assert.match(String(calls[0]?.params.requestId), /^[A-Za-z0-9_-]{1,128}$/);
  assert.equal(calls[1]?.method, 'memory.forget');
  assert.equal('ifRevision' in calls[1]!.params, false);
  assert.notEqual(calls[0]?.params.requestId, calls[1]?.params.requestId);
});

test('Partner sessions and unknown sessions do not reach Coder memory', async () => {
  await assert.rejects(harness('partner').service.list({ sessionId: 's1' }), /Coder surface/);
  await assert.rejects(harness().service.list({ sessionId: 'gone' }), /session not found/);
});
