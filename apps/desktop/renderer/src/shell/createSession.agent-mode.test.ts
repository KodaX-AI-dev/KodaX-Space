import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveSessionCreateInputs } from './createSession.js';

test('new sessions ignore a retired SA default and leave agent selection to the Host', () => {
  const resolved = resolveSessionCreateInputs({
    projectRoot: '/repo',
    providers: [],
    defaultProviderId: null,
    kodaxDefaults: null,
    pendingProviderId: null,
    pendingReasoningMode: null,
    spaceRuntimeDefaults: { agentMode: 'sa' },
  });
  assert.equal(resolved.agentMode, 'ama');
  assert.deepEqual(resolved.runtimeOverrides, {});
});
