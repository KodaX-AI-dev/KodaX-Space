import type { SpaceExtensionCommandActionT } from '@kodax-space/space-ipc-schema';
import type { KodaXHostClient, HostCallParams } from '@kodax-ai/kodax/client';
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

export type SkillAccess = SkillHost | 'unavailable' | 'unsupported';

export function isSkillHost(access: SkillAccess): access is SkillHost {
  return typeof access !== 'string';
}

// Admission and receipt recovery depend on the current Host link in every build.
function readySkillClient(
  purpose: 'admission' | 'receipt',
): KodaXHostClient<'local'> | 'unavailable' | 'unsupported' {
  const client = runtimeHostAdapter.readyClient();
  if (!client) return 'unavailable';
  const { handshake } = client;
  let ready = false;
  const stop = client.onConnectionChange((next) => {
    ready =
      next.state === 'connected' &&
      next.handshake === handshake &&
      (purpose === 'receipt' || !next.draining);
  });
  stop();
  if (!ready) return 'unavailable';
  const methods = new Set(handshake.methods);
  if (
    handshake.protocol !== 'kodax/2' ||
    !Number.isInteger(handshake.revision) ||
    handshake.revision < 9 ||
    !methods.has('input.get') ||
    (purpose === 'admission' && (!methods.has('skill.resolve') || !methods.has('input.submit')))
  )
    return 'unsupported';
  return client;
}

export function canReadSkillReceipt() {
  return typeof readySkillClient('receipt') !== 'string';
}

export function getSkillHost(): SkillAccess {
  const access = readySkillClient('admission');
  if (typeof access === 'string') return access;
  const client = access;
  const { handshake } = client;

  // onConnectionChange reports synchronously, including the initial state.
  // Cancel before the SDK's automatic replay on the next link. Only input.get
  // may settle a submission whose reply was lost.
  async function onCurrentLink(call: (signal: AbortSignal) => Promise<unknown>) {
    if (runtimeHostAdapter.readyClient() !== client) throw new SkillRejected('stale');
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
