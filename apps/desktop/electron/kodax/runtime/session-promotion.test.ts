import assert from 'node:assert/strict';
import test from 'node:test';
import { HostProtocolError } from '@kodax-ai/kodax/client';
import { promoteHostSession } from './session-promotion.js';

type Call = { readonly method: string; readonly params: Record<string, unknown> };
type Host = Parameters<typeof promoteHostSession>[0];

function fakeHost(answer: (call: Call) => unknown, calls: Call[] = []): Host {
  return {
    call: async (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      return answer({ method, params });
    },
  } as unknown as Host;
}

const promotionNotFound = () =>
  new HostProtocolError('not_found', 'That request did not promote the Session.', {
    reason: 'promotion_not_found',
  });

test('Quick Ask recovers a committed promotion after response loss with the original operation and Session', async () => {
  let promoted: { id: string; title: string; tag: string; archived: false } | null = null;
  const calls: Call[] = [];
  const host = fakeHost(({ method, params }) => {
    if (method === 'session.get')
      return {
        session: { id: params.sessionId, revision: 'before', tag: 'space-ephemeral' },
        phase: 'idle',
      };
    if (method === 'session.promotion.get') {
      if (!promoted) throw promotionNotFound();
      return { session: promoted };
    }
    assert.equal(method, 'session.promote');
    assert.equal(params.ifRevision, 'before');
    promoted = {
      id: params.sessionId as string,
      title: 'Answer',
      tag: params.tag as string,
      archived: false,
    };
    throw new HostProtocolError('unknown_outcome', 'Response lost');
  }, calls);
  const first = await promoteHostSession(host, 'promotion-lost', 'code');
  assert.equal(first.id, 'promotion-lost');
  assert.equal(first.tag, 'code');
  assert.deepEqual(await promoteHostSession(host, 'promotion-lost', 'code'), first);
  const promotes = calls.filter(({ method }) => method === 'session.promote');
  assert.equal(promotes.length, 1);
  const lookups = calls.filter(({ method }) => method === 'session.promotion.get');
  assert.ok(lookups.every(({ params }) => params.promotionId === promotes[0]!.params.requestId));
  await assert.rejects(promoteHostSession(host, 'promotion-lost', 'partner'));
});

test('Quick Ask keeps the original intent on busy/conflict and never trusts another Session', async () => {
  let request: unknown;
  const busy = fakeHost(({ method, params }) => {
    if (method === 'session.get')
      return {
        session: { id: params.sessionId, revision: 'original', tag: 'space-ephemeral' },
        phase: 'idle',
      };
    if (method === 'session.promotion.get') throw promotionNotFound();
    if (request) assert.deepEqual(params, request);
    request = params;
    throw new HostProtocolError('conflict', 'Busy', { reason: 'session_busy' });
  });
  await assert.rejects(promoteHostSession(busy, 'promotion-busy', 'code'), {
    kodaxCode: 'conflict',
  });
  await assert.rejects(promoteHostSession(busy, 'promotion-busy', 'code'), {
    kodaxCode: 'conflict',
  });

  const crossed = fakeHost(({ method, params }) => {
    if (method === 'session.get')
      return { session: { id: params.sessionId, revision: 'r', tag: 'space-ephemeral' } };
    if (method === 'session.promotion.get') throw promotionNotFound();
    return { session: { id: 'another-session', tag: 'code', title: '', archived: false } };
  });
  await assert.rejects(
    promoteHostSession(crossed, 'promotion-crossed', 'code'),
    /different Quick Ask promotion/,
  );
});
