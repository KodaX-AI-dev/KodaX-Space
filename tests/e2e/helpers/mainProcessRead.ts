import type { ElectronApplication } from '@playwright/test';

/**
 * Playwright #33737: the main-process inspector can collect an awaited evaluation ("Promise
 * was collected", reported as a destroyed context) when a GC lands while the app allocates.
 * The app keeps running, so a call without side effects may repeat; an app that exited or any
 * other error is thrown as it is.
 */
export async function readMainProcess<T>(
  app: Pick<ElectronApplication, 'process'>,
  read: () => Promise<T>,
  attempts = 3,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await read();
    } catch (error) {
      const collected =
        error instanceof Error &&
        /Execution context was destroyed|Promise was collected/.test(error.message);
      if (attempt >= attempts || app.process().exitCode !== null || !collected) throw error;
    }
  }
}
