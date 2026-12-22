import assert from 'node:assert/strict';
import test from 'node:test';

import { MAX_RUNTIME_REASON, spaceRuntimeRunProjectionSchema } from '../index.js';

test('the runtime reason limit bounds both terminal messages and tool signals', () => {
  assert.equal(MAX_RUNTIME_REASON, 512);
  const run = { runId: 'run', sessionId: 'session', phase: 'failed' };
  const terminal = { revision: 0, kind: 'failed', code: 'unknown', effectOutcome: 'none' };
  const reason = 'x'.repeat(MAX_RUNTIME_REASON);
  for (const [text, valid] of [
    [reason, true],
    [reason + 'x', false],
  ] as const) {
    assert.equal(
      spaceRuntimeRunProjectionSchema.safeParse({ ...run, terminalReason: text }).success,
      valid,
    );
    assert.equal(
      spaceRuntimeRunProjectionSchema.safeParse({
        ...run,
        terminal: { ...terminal, signalReason: text },
      }).success,
      valid,
    );
  }
});
