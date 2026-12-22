import assert from 'node:assert/strict';
import test from 'node:test';

import type {
  HostConnectionState,
  HostCredentialRequest,
  HostToolCall,
  HostToolHandler,
} from '@kodax-ai/kodax/client';

import { HostLeaseBook, type HostCredentialAnswer } from './host-leases.js';

function leaseHost() {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const held = new Set<string>();
  let credentialAnswer: HostCredentialAnswer | undefined;
  let toolAnswer: HostToolHandler | undefined;
  let connection: ((state: HostConnectionState) => void) | undefined;
  const client = {
    call: async (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      if (method === 'lease.register') {
        held.add(params.requestId as string);
        const { requestId, ...lease } = params;
        return { lease: { id: requestId, ...lease } };
      }
      if (method === 'lease.resume') {
        if (!held.has(params.leaseId as string))
          throw Object.assign(new Error('gone'), {
            kodaxCode: 'not_found',
            reason: 'lease_not_found',
          });
        return { lease: { id: params.leaseId, kind: params.kind } };
      }
      if (method === 'lease.revoke') {
        held.delete(params.leaseId as string);
        return {};
      }
      throw new Error(`unexpected ${method}`);
    },
    answerLeaseRequests: (answer: HostCredentialAnswer | undefined) => {
      credentialAnswer = answer;
    },
    answerToolCalls: (answer: HostToolHandler | undefined) => {
      toolAnswer = answer;
    },
    onConnectionChange: (listener: (state: HostConnectionState) => void) => {
      connection = listener;
      return () => undefined;
    },
  };
  return {
    client: client as unknown as ConstructorParameters<typeof HostLeaseBook>[0],
    calls,
    held,
    ask: (request: Partial<HostCredentialRequest>) =>
      credentialAnswer!({ kind: 'credential', callId: 'c', ...request } as HostCredentialRequest),
    callTool: (
      call: Partial<HostToolCall>,
      signal: AbortSignal = new AbortController().signal,
    ) => toolAnswer!({ kind: 'host_tool', callId: 'c', ...call } as HostToolCall, { signal }),
    connect: () => connection!({ state: 'connected' } as HostConnectionState),
  };
}

test('a lease is registered once under its request id and answers only its own requests', async () => {
  const host = leaseHost();
  const book = new HostLeaseBook(host.client, () => undefined);
  const answer = async (request: HostCredentialRequest) => `key:${request.provider}`;
  const [first, again] = await Promise.all([
    book.credential('space-credential-a', ['anthropic'], answer),
    book.credential('space-credential-a', ['anthropic'], answer),
  ]);
  assert.equal(first, 'space-credential-a');
  assert.equal(again, first);
  assert.equal(host.calls.filter((call) => call.method === 'lease.register').length, 1);
  assert.equal(await host.ask({ leaseId: first, provider: 'anthropic' }), 'key:anthropic');
  assert.equal(await host.ask({ leaseId: 'other', provider: 'anthropic' }), undefined);

  const seenSignals: AbortSignal[] = [];
  const tools = await book.hostTools('space-tools', [], async (call, context) => {
    seenSignals.push(context.signal);
    return { content: `ran ${call.tool}` };
  });
  const abortController = new AbortController();
  assert.deepEqual(
    await host.callTool({ leaseId: tools, tool: 'x' }, abortController.signal),
    { content: 'ran x' },
  );
  assert.equal(seenSignals[0], abortController.signal);
  await assert.rejects(
    async () => host.callTool({ leaseId: first, tool: 'x' }),
    /no tool under this lease/,
  );
});

test('a reconnect resumes held leases and registers again the ones the Host lost', async () => {
  const host = leaseHost();
  const errors: unknown[] = [];
  const book = new HostLeaseBook(host.client, (error) => errors.push(error));
  host.connect();
  await book.credential('space-credential-a', ['anthropic'], async () => 'k');
  await book.hostTools('space-tools', [], async () => ({ content: '' }));
  host.held.delete('space-tools');
  host.calls.length = 0;
  await book.resume();
  assert.deepEqual(
    host.calls.map((call) => [call.method, call.params.leaseId ?? call.params.requestId]),
    [
      ['lease.resume', 'space-credential-a'],
      ['lease.resume', 'space-tools'],
      ['lease.register', 'space-tools'],
    ],
  );
  assert.ok(host.held.has('space-tools'));
  assert.deepEqual(errors, []);

  await book.release('space-credential-a');
  assert.equal(host.held.has('space-credential-a'), false);
  assert.equal(await host.ask({ leaseId: 'space-credential-a', provider: 'anthropic' }), undefined);
});

test('a lease taken back after a restart is only resumed, so a revoked one stays gone', async () => {
  const host = leaseHost();
  host.held.add('space-credential-a');
  const book = new HostLeaseBook(host.client, () => undefined);
  const answer = async () => 'k';
  assert.equal(
    await book.credential('space-credential-a', ['anthropic'], answer, true),
    'space-credential-a',
  );
  assert.equal(await host.ask({ leaseId: 'space-credential-a', provider: 'anthropic' }), 'k');
  await assert.rejects(book.credential('space-credential-b', ['anthropic'], answer, true), /gone/);
  assert.deepEqual(
    host.calls.map((call) => call.method),
    ['lease.resume', 'lease.resume'],
  );
  assert.equal(host.held.has('space-credential-b'), false);
  assert.equal(await host.ask({ leaseId: 'space-credential-b', provider: 'anthropic' }), undefined);
});
