// Pure helper checks for the main-process read; no Electron launch, so they stay in the default suite.
import { expect, test, type ElectronApplication } from '@playwright/test';
import { readMainProcess } from './mainProcessRead.js';

const collected = new Error(
  'electronApplication.evaluate: Execution context was destroyed, most likely because of a navigation.',
);

function appWithExitCode(exitCode: number | null) {
  return { process: () => ({ exitCode }) } as unknown as Pick<ElectronApplication, 'process'>;
}

test('a read the inspector collected is repeated until it returns', async () => {
  let calls = 0;
  const value = await readMainProcess(appWithExitCode(null), async () => {
    calls += 1;
    if (calls < 3) throw collected;
    return calls;
  });
  expect(value).toBe(3);
  expect(calls).toBe(3);
});

test('a read that returns is not repeated', async () => {
  let calls = 0;
  expect(
    await readMainProcess(appWithExitCode(null), async () => {
      calls += 1;
      return 'ok';
    }),
  ).toBe('ok');
  expect(calls).toBe(1);
});

test('another error is thrown at once', async () => {
  let calls = 0;
  const failure = new Error('electronApplication.evaluate: TypeError: x is not a function');
  await expect(
    readMainProcess(appWithExitCode(null), async () => {
      calls += 1;
      throw failure;
    }),
  ).rejects.toBe(failure);
  expect(calls).toBe(1);
});

test('a collected read is not repeated once the app has exited', async () => {
  let calls = 0;
  await expect(
    readMainProcess(appWithExitCode(0), async () => {
      calls += 1;
      throw collected;
    }),
  ).rejects.toBe(collected);
  expect(calls).toBe(1);
});

test('a read is repeated twice at most and the collected error is then thrown', async () => {
  let calls = 0;
  await expect(
    readMainProcess(appWithExitCode(null), async () => {
      calls += 1;
      throw new Error(
        'Runtime.callFunctionOn: Protocol error (Runtime.callFunctionOn): Promise was collected',
      );
    }),
  ).rejects.toThrow('Promise was collected');
  expect(calls).toBe(3);
});
