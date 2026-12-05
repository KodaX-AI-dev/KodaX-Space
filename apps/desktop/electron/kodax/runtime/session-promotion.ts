import { randomUUID } from 'node:crypto';
import type { KodaXHostClient } from '@kodax-ai/kodax/client';
import { getSessionRuntimeStore } from '../session-runtime-store.js';
import { isHostError, type HostSession } from './host-catalog.js';

type HostSessionCaller = Pick<KodaXHostClient<'local'>, 'call'>;

const pending = new Map<string, Promise<HostSession>>();

export function promoteHostSession(
  host: HostSessionCaller,
  sessionId: string,
  tag: 'code' | 'partner',
) {
  const key = `${sessionId}:${tag}`;
  const current = pending.get(key);
  if (current) return current;
  const operation = promote(host, sessionId, tag).finally(() => pending.delete(key));
  pending.set(key, operation);
  return operation;
}

async function promote(host: HostSessionCaller, sessionId: string, tag: 'code' | 'partner') {
  const store = getSessionRuntimeStore();
  let intent = (await store.read(sessionId))?.promotion;
  if (intent && intent.tag !== tag) throw new Error('Quick Ask promotion destination changed.');
  if (!intent) {
    const { session } = await host.call('session.get', { sessionId });
    if (!session.revision) throw new Error('Host did not provide a Session metadata revision.');
    intent = {
      requestId: `space-promotion-${randomUUID()}`,
      expectedRevision: session.revision,
      tag,
    };
    if (!(await store.set(sessionId, { promotion: intent })))
      throw new Error('Quick Ask promotion intent could not be saved.');
  }
  const { requestId } = intent;
  const verify = (session: HostSession) => {
    if (session.id !== sessionId || session.tag !== tag)
      throw new Error('Host returned a different Quick Ask promotion.');
    return session;
  };
  // A lost response may follow a committed mutation. Query the original operation only.
  const committed = () =>
    host.call('session.promotion.get', { sessionId, promotionId: requestId }).then(
      ({ session }) => verify(session),
      (error: unknown) => {
        if (isHostError(error, 'not_found', 'promotion_not_found')) return null;
        throw error;
      },
    );
  const previous = await committed();
  if (previous) return previous;
  try {
    const { session } = await host.call('session.promote', {
      requestId,
      sessionId,
      ifRevision: intent.expectedRevision,
      tag,
    });
    return verify(session);
  } catch (error) {
    const promoted = await committed();
    if (promoted) return promoted;
    throw error;
  }
}
