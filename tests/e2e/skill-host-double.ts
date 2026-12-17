import type { SkillHost } from '../../apps/desktop/electron/kodax/skill-host.js';
export { isSkillHost } from '../../apps/desktop/electron/kodax/skill-host.js';

export interface SkillScenario {
  state: string;
  ttl: number;
  held?: string;
  pending: number;
  release?: () => void;
  requests: Parameters<SkillHost['resolve']>[0][];
  holdRun?: boolean;
  holdSubmit?: boolean;
  disconnectOnSubmit?: boolean;
  loseReceipt?: boolean;
  runId?: string;
  rejection?: 'stale' | 'denied' | 'busy';
  submitted: Omit<Parameters<SkillHost['submit']>[1], 'leases'>[];
}

declare global {
  var skillScenario: SkillScenario;
}

// Bundled exclusively into the temporary Electron test app.
const scenario = (globalThis.skillScenario = {
  state: 'ready',
  ttl: 60_000,
  pending: 0,
  requests: [],
  submitted: [],
} as SkillScenario);

const host: SkillHost = {
  connection: {},
  async submit(client, { leases, ...request }) {
    scenario.submitted.push(request);
    if (scenario.state === 'offline' || scenario.disconnectOnSubmit)
      throw new Error('fixture disconnected during submit');
    if (scenario.holdSubmit)
      await new Promise<void>((resolve) => {
        scenario.release = resolve;
      });
    if (scenario.rejection) return { state: 'rejected', reason: scenario.rejection };
    // A fixture-only Run marker exercises the real leases, projection and Stop on rev 8.
    // The original arguments and evidence never enter its free-text parser.
    const receipt = await client.call('input.submit', {
      requestId: request.requestId,
      sessionId: request.sessionId,
      text: scenario.holdRun ? 'HOLD_CANCEL' : 'EXPENSE_RESULT',
      delivery: 'immediate',
      leases,
    });
    scenario.runId = receipt.input.runId;
    if (scenario.loseReceipt) throw new Error('fixture disconnected after acceptance');
    return receipt;
  },
  async resolve(request) {
    scenario.requests.push(request);
    const { state, held } = scenario;
    if (held === request.sessionId) {
      scenario.pending++;
      await new Promise<void>((resolve) => {
        const previous = scenario.release;
        scenario.release = () => {
          previous?.();
          resolve();
        };
      });
      scenario.pending--;
    }
    if (state === 'offline') throw new Error('private transport diagnostic');
    const { target } = request;
    return {
      state: state === 'unverified' ? 'ready' : state,
      scope: 'session',
      resolved: {
        target,
        provenance: {
          origin: target.origin,
          provider: target.provider,
          verification: state === 'unverified' ? 'local_unverified' : 'verified',
          label: 'private label',
        },
        revision: 'sha256:' + 'a'.repeat(64),
        eligibility: { explicit: true, model: false },
        path: '/private/root',
      },
      evidence: 'secret',
      expiresAt: Date.now() + scenario.ttl,
    };
  },
};

export function getSkillHost(): SkillHost {
  return host;
}

export function canReadSkillReceipt() {
  return true;
}
