/**
 * A session.send failure raised before any Runtime admission call. Retrying the same operation is
 * safe because nothing was submitted, so the send cache must not replay it.
 */
export class SendNotAdmittedError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = 'SendNotAdmittedError';
  }
}

export function notAdmitted(error: unknown): SendNotAdmittedError {
  return error instanceof SendNotAdmittedError ? error : new SendNotAdmittedError(error);
}

interface SessionSendOperationRecord {
  readonly fingerprint: string;
  readonly result: Promise<unknown>;
  state: 'pending' | 'settled';
}

const MAX_SESSION_SEND_OPERATIONS = 256;
const sessionSendOperations = new Map<string, SessionSendOperationRecord>();

/** Keep admission idempotency ahead of attachment validation and draft cleanup. */
export function runIdempotentSessionSend<T>(
  operationId: string | undefined,
  fingerprint: string,
  operation: () => Promise<T>,
): Promise<T> {
  if (operationId === undefined) return operation();
  const existing = sessionSendOperations.get(operationId);
  if (existing) {
    if (existing.fingerprint !== fingerprint) {
      return Promise.reject(
        new Error(`session.send operation ${operationId} reused for a different request`),
      );
    }
    sessionSendOperations.delete(operationId);
    sessionSendOperations.set(operationId, existing);
    return existing.result as Promise<T>;
  }

  while (sessionSendOperations.size >= MAX_SESSION_SEND_OPERATIONS) {
    const settled = [...sessionSendOperations].find(([, record]) => record.state === 'settled');
    if (!settled) {
      return Promise.reject(new Error('session.send in-flight capacity reached'));
    }
    sessionSendOperations.delete(settled[0]);
  }
  const result = Promise.resolve().then(operation);
  const record: SessionSendOperationRecord = { fingerprint, result, state: 'pending' };
  sessionSendOperations.set(operationId, record);
  void result.then(
    () => {
      record.state = 'settled';
    },
    (error: unknown) => {
      record.state = 'settled';
      // Nothing reached the Runtime, so an exact retry must run again rather than replay this.
      if (
        error instanceof SendNotAdmittedError &&
        sessionSendOperations.get(operationId) === record
      )
        sessionSendOperations.delete(operationId);
    },
  );
  return result;
}
