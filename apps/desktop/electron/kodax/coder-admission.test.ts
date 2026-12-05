import assert from 'node:assert/strict';
import test from 'node:test';

import { CoderAdmissionGate, runWithCoderAdmission } from './coder-admission.js';

test('Coder admission helper always releases successful and failed operations', async () => {
  let active = 0;
  const options = {
    beginCoderAdmission: () => {
      active += 1;
      return () => {
        active -= 1;
      };
    },
  };

  assert.equal(await runWithCoderAdmission(options, async () => 'ok'), 'ok');
  assert.equal(active, 0);
  await assert.rejects(
    runWithCoderAdmission(options, async () => {
      throw new Error('operation failed');
    }),
    /operation failed/,
  );
  assert.equal(active, 0);
});

test('application shutdown closes admission, drains admitted work, and can reopen after cancellation', async () => {
  const gate = new CoderAdmissionGate();
  const admit = (operation: () => Promise<void>) =>
    runWithCoderAdmission({ beginCoderAdmission: () => gate.beginCoderAdmission() }, operation);
  let releaseAdmission!: () => void;
  const admissionBlock = new Promise<void>((resolve) => {
    releaseAdmission = resolve;
  });
  let admissionEntered!: () => void;
  const entered = new Promise<void>((resolve) => {
    admissionEntered = resolve;
  });

  const admitted = admit(async () => {
    admissionEntered();
    await admissionBlock;
  });
  await entered;

  const shuttingDown = gate.beginShutdown();
  await assert.rejects(
    admit(async () => undefined),
    /shutting down/i,
  );

  releaseAdmission();
  await admitted;
  const reopen = await shuttingDown;
  await assert.rejects(
    admit(async () => undefined),
    /shutting down/i,
  );

  reopen();
  reopen();
  await admit(async () => undefined);
});

test('application shutdown times out a stuck admission and atomically reopens the gate', async () => {
  const gate = new CoderAdmissionGate();
  const releaseStuckAdmission = gate.beginCoderAdmission();

  await assert.rejects(
    gate.beginShutdown({ drainTimeoutMs: 10 }),
    /did not finish within 10 ms.*remain open/i,
  );
  const releaseAfterTimeout = gate.beginCoderAdmission();
  releaseAfterTimeout();
  releaseStuckAdmission();
});
