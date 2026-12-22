import { execFile } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import type { SpaceInstance } from './fixtures.js';
import { isolatedProcessEnv } from './helpers/isolatedProcessEnv.js';
import { readMainProcess } from './helpers/mainProcessRead.js';

/** Use the installation that owns the fixture, including its ASAR when running packaged. */
export async function runIsolatedSdkProbe(
  space: Pick<SpaceInstance, 'testDataDir' | 'app'>,
  program: string,
  env: NodeJS.ProcessEnv,
  timeout: number,
) {
  const installation = await readMainProcess(space.app, () =>
    space.app.evaluate(({ app }) => ({
      executable: process.execPath,
      resources: app.isPackaged ? process.resourcesPath : undefined,
    })),
  );
  const sdk = installation.resources
    ? pathToFileURL(
        path.join(
          installation.resources,
          'app.asar',
          'node_modules',
          '@kodax-ai',
          'kodax',
          'dist',
          'sdk-client.js',
        ),
      ).href
    : '@kodax-ai/kodax/client';
  return promisify(execFile)(
    installation.executable,
    [
      '--input-type=module',
      '-e',
      `
    import assert from 'node:assert/strict';
    import path from 'node:path';
    import {readFile,realpath} from 'node:fs/promises';
    import {ensureKodaXHostClient} from ${JSON.stringify(sdk)};
    const root = process.env.KODAX_HOME;
    const descriptor = JSON.parse(await readFile(path.join(root,'runtime','daemon','default','daemon.json'),'utf8'));
    assert.equal(descriptor.profile,'default');
    assert.equal(await realpath(descriptor.configHome), await realpath(root));
    const client = await ensureKodaXHostClient({client: {name: 'Space E2E peer', version: 'fixture'}});
    try {
      assert.equal(client.handshake.host.id, descriptor.runtimeId);
      ${program}
    } finally {
      client.close();
      await client.closed;
    }
  `,
    ],
    {
      windowsHide: true,
      timeout,
      env: {
        ...isolatedProcessEnv(),
        ...env,
        KODAX_HOME: space.testDataDir,
        ELECTRON_RUN_AS_NODE: '1',
        ...(process.platform === 'darwin' ? { TMPDIR: '/tmp' } : {}),
      },
    },
  );
}
