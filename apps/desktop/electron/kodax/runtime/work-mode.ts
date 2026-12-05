import { randomUUID } from 'node:crypto';
import type { KodaXHostClient } from '@kodax-ai/kodax/client';

type WorkModeHost = Pick<KodaXHostClient<'local'>, 'call'>;
type WorkMode = 'agent' | 'coding' | 'script';

/** The Session's work mode and the opaque settings revision a change is made against. */
export async function readSessionWorkMode(host: WorkModeHost, sessionId: string) {
  const { settings, revision, workModeLocked } = await host.call('session.settings.get', {
    sessionId,
  });
  return { revision, workMode: settings.workMode ?? 'coding', locked: workModeLocked };
}

export async function setSessionWorkMode(
  host: WorkModeHost,
  sessionId: string,
  workMode: WorkMode,
  expectedRevision: string,
) {
  const current = await readSessionWorkMode(host, sessionId);
  if (current.locked && current.workMode !== workMode)
    throw Object.assign(
      new Error(
        'Work mode is fixed after the first run. Start a new session to choose another mode.',
      ),
      { code: 'conflict' },
    );
  // The Host atomically enforces the first-run boundary and the expected revision.
  await host.call('session.settings.update', {
    requestId: randomUUID(),
    sessionId,
    patch: { workMode },
    ifRevision: expectedRevision,
  });
  return readSessionWorkMode(host, sessionId);
}
