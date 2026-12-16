import type { SkillHost } from '../../apps/desktop/electron/kodax/skill-host.js';

export interface SkillScenario {
  state: string;
  ttl: number;
  held?: string;
  pending: number;
  release?: () => void;
  requests: Parameters<SkillHost['resolve']>[0][];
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
} as SkillScenario);

const host: SkillHost = {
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
