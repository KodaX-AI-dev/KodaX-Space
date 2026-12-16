import type { HostCallableMethod, HostCallParams, HostCallResult } from '@kodax-ai/kodax/client';
import type { SpaceInstance } from './fixtures.js';
import { runIsolatedSdkProbe } from './sdk-runtime-probe.js';

/** The SDK selects its home at import, so each peer must start in Space's isolated profile. */
export async function callSdkPeer<M extends HostCallableMethod>(
  space: SpaceInstance,
  method: M,
  params: HostCallParams<M>,
): Promise<HostCallResult<M, 'local'>> {
  const { stdout } = await runIsolatedSdkProbe(
    space,
    `const result = await client.call(process.env.SDK_METHOD, JSON.parse(process.env.SDK_PARAMS));
     process.stdout.write(JSON.stringify(result));`,
    { SDK_METHOD: method, SDK_PARAMS: JSON.stringify(params) },
    15_000,
  );
  return JSON.parse(stdout) as HostCallResult<M, 'local'>;
}
