import assert from 'node:assert/strict';
import test from 'node:test';

import {
  activeHostRunId,
  activeViewRunId,
  hostRunResult,
  projectHostStopReceipt,
  type HostRun,
} from './host-run-control.js';

const run = (fields: Partial<HostRun> = {}): HostRun => ({
  id: 'run_1',
  sessionId: 's_1',
  phase: 'running',
  provider: 'anthropic',
  ...fields,
});

test('a Stop is confirmed once the Run has an outcome, which also names how it ended', () => {
  assert.deepEqual(projectHostStopReceipt('stop_1', run({ stop: { confirmed: false } })), {
    runId: 'run_1',
    sessionId: 's_1',
    accepted: true,
    state: 'unknown',
    outcome: 'unknown',
    phase: 'running',
    revision: 0,
    sessionCancellation: {
      requestId: 'stop_1',
      frontier: 0,
      receipts: [
        {
          runId: 'run_1',
          sessionId: 's_1',
          accepted: true,
          state: 'unknown',
          outcome: 'unknown',
          phase: 'running',
          revision: 0,
        },
      ],
    },
  });
  const ended = projectHostStopReceipt(
    'stop_1',
    run({
      phase: 'cancelled',
      stop: { confirmed: true },
      outcome: { status: 'cancelled', effects: 'none', code: 'stopped' },
    }),
  );
  assert.equal(ended.state, 'confirmed');
  assert.equal(ended.outcome, 'cancelled');
  assert.equal(ended.phase, 'cancelled');
  assert.equal(projectHostStopReceipt('s', run({ phase: 'finalizing' })).phase, 'unknown');
});

test('the oldest Run in progress that is not queued is the active one', () => {
  const done = { status: 'completed' as const, effects: 'none' as const, code: 'done' };
  assert.equal(
    activeHostRunId('s_1', [
      run({ id: 'run_q', phase: 'queued' }),
      run({ id: 'run_2', phase: 'waiting_permission' }),
      run({ id: 'run_1', phase: 'running' }),
      run({ id: 'run_0', phase: 'completed', outcome: done }),
    ]),
    'run_1',
  );
  assert.equal(activeHostRunId('s_1', [run({ phase: 'queued' })]), undefined);
  assert.equal(activeHostRunId('s_1', []), undefined);
  assert.throws(() => activeHostRunId('s_2', [run()]), /different Session identity/);
});

test('a Run outcome reads as the result RealSession knows: its phase, and a failure message', () => {
  assert.deepEqual(
    hostRunResult(
      run({
        phase: 'completed',
        outcome: { status: 'completed', effects: 'known', code: 'completed', message: 'Done.' },
      }),
    ),
    { runId: 'run_1', sessionId: 's_1', phase: 'completed' },
  );
  const failed = hostRunResult(
    run({
      phase: 'failed',
      outcome: { status: 'failed', effects: 'unknown', code: 'provider_error', message: 'No key.' },
    }),
  );
  assert.equal(failed.phase, 'failed');
  assert.equal(failed.error?.message, 'No key.');
  assert.equal(hostRunResult(run({ phase: 'failed' })).phase, 'unknown');
});

test('a blocked Run without a message uses its bounded, redacted signal reason', () => {
  const blocked = hostRunResult(
    run({
      phase: 'failed',
      outcome: {
        status: 'failed',
        effects: 'known',
        code: 'blocked',
        signal: 'blocked',
        signalReason: 'Blocked: Bearer example-token ' + 'x'.repeat(600),
      },
    }),
  );
  assert.match(blocked.error?.message ?? '', /^Blocked: Bearer \[REDACTED\]/);
  assert.equal(blocked.error?.message.length, 512);
});

test('the Session view names its working Run: the oldest one neither queued nor ended', () => {
  assert.equal(
    activeViewRunId([
      { id: 'run_done', phase: 'completed' },
      { id: 'run_working', phase: 'waiting_permission' },
      { id: 'run_queued', phase: 'queued' },
    ]),
    'run_working',
  );
  assert.equal(
    activeViewRunId([
      { id: 'run_queued', phase: 'queued' },
      { id: 'run_failed', phase: 'failed' },
    ]),
    undefined,
  );
  assert.equal(activeViewRunId([]), undefined);
});
