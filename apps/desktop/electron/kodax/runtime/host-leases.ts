/**
 * Space's leases on the v2 Host: the model keys a Run asks for, and the tools Space lends.
 * A lease is registered under a request id derived from what it lends, so a lost answer
 * or a Space restart under the same stable identity finds the lease already held instead
 * of leaving another one behind. After a reconnect every lease is resumed, and registered
 * again under the same id when the Host lost it (it restarted). A lease taken back after a
 * Space restart is only resumed: one the Host no longer holds was revoked and stays gone.
 */
import type {
  HostCallParams,
  HostCredentialRequest,
  HostToolHandler,
  KodaXHostClient,
} from '@kodax-ai/kodax/client';

import { isHostError } from './host-catalog.js';

export type HostCredentialAnswer = (request: HostCredentialRequest) => Promise<string | undefined>;
type HostToolDescriptor = Extract<
  HostCallParams<'lease.register'>,
  { kind: 'host_tool' }
>['tools'][number];
type LeaseClient = Pick<
  KodaXHostClient<'local'>,
  'call' | 'answerLeaseRequests' | 'answerToolCalls' | 'onConnectionChange'
>;

type HeldLease =
  | {
      readonly kind: 'credential';
      readonly params: Extract<HostCallParams<'lease.register'>, { kind: 'credential' }>;
      readonly answer: HostCredentialAnswer;
      id: Promise<string>;
    }
  | {
      readonly kind: 'host_tool';
      readonly params: Extract<HostCallParams<'lease.register'>, { kind: 'host_tool' }>;
      readonly answer: HostToolHandler;
      id: Promise<string>;
    };

export class HostLeaseBook {
  readonly #client: LeaseClient;
  readonly #held = new Map<string, HeldLease>();
  readonly #credentials = new Map<string, HostCredentialAnswer>();
  readonly #tools = new Map<string, HostToolHandler>();

  constructor(client: LeaseClient, onResumeFailed: (error: unknown) => void) {
    this.#client = client;
    client.answerLeaseRequests(async (request) => {
      const answer = this.#credentials.get(request.leaseId);
      return answer === undefined ? undefined : answer(request);
    });
    client.answerToolCalls(async (call, context) => {
      const answer = this.#tools.get(call.leaseId);
      if (answer === undefined) throw new Error('Space lends no tool under this lease.');
      return answer(call, context);
    });
    let connections = 0;
    client.onConnectionChange((state) => {
      if (state.state !== 'connected') return;
      connections += 1;
      if (connections > 1) void this.resume().catch(onResumeFailed);
    });
  }

  /**
   * The id of the credential lease `requestId` names, registered when not yet held, or
   * with `adopt` taken back from the Host (whose lease ids are the request ids).
   */
  credential(
    requestId: string,
    providers: readonly string[],
    answer: HostCredentialAnswer,
    adopt = false,
  ): Promise<string> {
    const params = { requestId, kind: 'credential' as const, providers: [...providers] };
    return this.#hold({ kind: 'credential', params, answer, id: Promise.resolve('') }, adopt);
  }

  /** The id of the host tool lease `requestId` names, as `credential` does. */
  hostTools(
    requestId: string,
    tools: readonly HostToolDescriptor[],
    answer: HostToolHandler,
    adopt = false,
  ): Promise<string> {
    const params = { requestId, kind: 'host_tool' as const, tools: [...tools] };
    return this.#hold({ kind: 'host_tool', params, answer, id: Promise.resolve('') }, adopt);
  }

  /** Gives the lease back; the Host answers the same whether or not it still held it. */
  async release(requestId: string): Promise<void> {
    const held = this.#held.get(requestId);
    if (held === undefined) return;
    this.#held.delete(requestId);
    const leaseId = await held.id;
    this.#credentials.delete(leaseId);
    this.#tools.delete(leaseId);
    await this.#client.call('lease.revoke', {
      requestId: `${requestId}-revoke`,
      kind: held.params.kind,
      leaseId,
    });
  }

  /** After a reconnect: keeps what the Host still holds and registers again what it lost. */
  async resume(): Promise<void> {
    await Promise.all(
      [...this.#held.values()].map(async (held) => {
        const leaseId = await held.id;
        try {
          await this.#client.call('lease.resume', { kind: held.params.kind, leaseId });
        } catch (error: unknown) {
          if (!isHostError(error, 'not_found')) throw error;
          held.id = this.#register(held);
          await held.id;
        }
      }),
    );
  }

  #hold(lease: HeldLease, adopt: boolean): Promise<string> {
    const held = this.#held.get(lease.params.requestId);
    if (held !== undefined) return held.id;
    lease.id = adopt ? this.#adopt(lease) : this.#register(lease);
    this.#held.set(lease.params.requestId, lease);
    lease.id.catch(() => {
      if (this.#held.get(lease.params.requestId) === lease)
        this.#held.delete(lease.params.requestId);
    });
    return lease.id;
  }

  async #adopt(held: HeldLease): Promise<string> {
    const { kind, requestId: leaseId } = held.params;
    return this.#answer(held, (await this.#client.call('lease.resume', { kind, leaseId })).lease);
  }

  async #register(held: HeldLease): Promise<string> {
    return this.#answer(held, (await this.#client.call('lease.register', held.params)).lease);
  }

  #answer(held: HeldLease, lease: { readonly id: string; readonly kind: string }): string {
    if (lease.kind !== held.params.kind)
      throw new Error(
        `The Host answered with a ${lease.kind} lease where a ${held.params.kind} lease was asked for.`,
      );
    if (held.kind === 'credential') this.#credentials.set(lease.id, held.answer);
    else this.#tools.set(lease.id, held.answer);
    return lease.id;
  }
}
