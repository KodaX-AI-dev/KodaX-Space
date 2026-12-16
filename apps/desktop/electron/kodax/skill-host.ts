import type { SpaceExtensionCommandActionT } from '@kodax-space/space-ipc-schema';
import type { KodaXHostClient, HostCallParams } from '@kodax-ai/kodax/client';
import electron from 'electron';
import { runtimeHostAdapter } from './runtime-host-adapter.js';
import { SkillRejected } from './skill-admission.js';

export type SkillTarget = Extract<
  SpaceExtensionCommandActionT,
  { type: 'composer.prepareSkill' }
>['target'];

type ExactTarget = SkillTarget & { origin: 'extension' | 'builtin' };

export interface SkillHandoff {
  host: SkillHost;
  skill: { target: ExactTarget; evidence: string };
  current: () => boolean;
  onSubmit?: () => void;
}

export interface SkillHost {
  /** Opaque identity of this link, even when the daemon stays the same. */
  readonly connection: object;
  resolve(input: { sessionId: string; target: ExactTarget }): Promise<unknown>;
  submit(
    client: KodaXHostClient<'local'>,
    request: {
      requestId: string;
      sessionId: string;
      text: string;
      delivery: 'immediate';
      leases: NonNullable<HostCallParams<'input.submit'>['leases']>;
      skill: SkillHandoff['skill'];
    },
  ): Promise<unknown>;
}

// Development builds only, pending publication of the verified SDK.
function readySkillClient(purpose: 'admission' | 'receipt') {
  if (electron.app?.isPackaged !== false) return;
  const client = runtimeHostAdapter.readyClient();
  if (!client) return;
  const { handshake } = client;
  const methods = new Set(handshake.methods);
  if (
    handshake.protocol !== 'kodax/2' ||
    !Number.isInteger(handshake.revision) ||
    handshake.revision < 9 ||
    !methods.has('skill.resolve') ||
    !methods.has('input.submit') ||
    !methods.has('input.get')
  )
    return;
  let ready = false;
  const stop = client.onConnectionChange((next) => {
    ready =
      next.state === 'connected' &&
      next.handshake === handshake &&
      (purpose === 'receipt' || !next.draining);
  });
  stop();
  return ready ? client : undefined;
}

export function canReadSkillReceipt() {
  return !!readySkillClient('receipt');
}

export function getSkillHost(): SkillHost | undefined {
  const client = readySkillClient('admission');
  if (!client) return;
  const { handshake } = client;

  // onConnectionChange reports synchronously, including the initial state.
  // Cancel before the SDK's automatic replay on the next link. Only input.get
  // may settle a submission whose reply was lost.
  async function onCurrentLink(call: (signal: AbortSignal) => Promise<unknown>) {
    if (!client || runtimeHostAdapter.readyClient() !== client) throw new SkillRejected('stale');
    const attempt = new AbortController();
    const unsubscribe = client.onConnectionChange((state) => {
      if (state.state !== 'connected' || state.draining || state.handshake !== handshake)
        attempt.abort();
    });
    try {
      if (attempt.signal.aborted) throw new SkillRejected('stale');
      return await call(attempt.signal);
    } finally {
      unsubscribe();
    }
  }

  return {
    connection: handshake,
    resolve(input) {
      return onCurrentLink((signal) => client.call('skill.resolve', input, { signal }));
    },
    async submit(current, input) {
      if (current !== client) throw new SkillRejected('stale');
      return onCurrentLink((signal) => current.call('input.submit', input, { signal }));
    },
  };
}
