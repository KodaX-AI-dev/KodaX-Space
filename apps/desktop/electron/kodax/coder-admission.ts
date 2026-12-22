export interface CoderAdmissionOptions {
  readonly beginCoderAdmission?: () => () => void;
}

export async function runWithCoderAdmission<T>(
  options: CoderAdmissionOptions,
  operation: () => Promise<T>,
): Promise<T> {
  const release = options.beginCoderAdmission?.() ?? (() => undefined);
  try {
    return await operation();
  } finally {
    release();
  }
}

/**
 * Gates Coder request admission against application shutdown.
 *
 * A caller that can create, send, queue, launch, or resume executable Coder work
 * enters through beginCoderAdmission(). Shutdown closes the gate synchronously
 * and drains already-admitted work before exit preflight.
 */
export class CoderAdmissionGate {
  private shuttingDown = false;
  private activeAdmissions = 0;
  private readonly admissionDrainWaiters = new Set<() => void>();

  beginCoderAdmission(): () => void {
    if (this.shuttingDown) {
      throw new Error('Space is shutting down. Retry after Space restarts.');
    }
    this.activeAdmissions += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.activeAdmissions -= 1;
      if (this.activeAdmissions === 0) {
        for (const resolve of this.admissionDrainWaiters) resolve();
        this.admissionDrainWaiters.clear();
      }
    };
  }

  /**
   * Closes Coder admission before application-exit preflight. The returned
   * callback reopens admission when exit is cancelled or blocked. A committed
   * exit deliberately keeps the gate closed until the process terminates.
   */
  async beginShutdown(options: { readonly drainTimeoutMs?: number } = {}): Promise<() => void> {
    if (this.shuttingDown) throw new Error('Space is already shutting down.');
    this.shuttingDown = true;
    try {
      await this.waitForAdmissionsToDrain(options.drainTimeoutMs);
    } catch (error) {
      this.shuttingDown = false;
      throw error;
    }
    let reopened = false;
    return () => {
      if (reopened) return;
      reopened = true;
      this.shuttingDown = false;
    };
  }

  private waitForAdmissionsToDrain(timeoutMs?: number): Promise<void> {
    if (this.activeAdmissions === 0) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const complete = (): void => {
        this.admissionDrainWaiters.delete(complete);
        if (timer !== undefined) clearTimeout(timer);
        resolve();
      };
      this.admissionDrainWaiters.add(complete);
      if (timeoutMs !== undefined) {
        timer = setTimeout(() => {
          this.admissionDrainWaiters.delete(complete);
          reject(
            new Error(
              `Coder shutdown admission drain did not finish within ${timeoutMs} ms. Space will remain open.`,
            ),
          );
        }, timeoutMs);
      }
    });
  }
}
