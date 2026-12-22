import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export async function startConflictingHistoryHost(
  root: string,
  options: {
    readonly providerUrl?: string;
    readonly sdkDirectory?: string;
    readonly persistent?: boolean;
  } = {},
) {
  const { providerUrl } = options;
  const source = `
    import assert from 'node:assert/strict';
    import { once } from 'node:events';
    import { promises as fs } from 'node:fs';
    import path from 'node:path';
    const root = process.argv[1];
    assert.equal(process.env.KODAX_HOME, root);
    const { createSessionManager } = await import(process.argv[3]);
    const sdk = await import(process.argv[4]);
    assert.equal(sdk.getKodaXRuntimeOwnerState().ownerStatus, 'unowned');
    const project = path.join(root, 'workspace');
    await fs.mkdir(project, { recursive: true });
    const manager = createSessionManager({ sessionsDir: path.join(root, 'sessions') });
    for (const label of ['first', 'second']) await manager.storage.save('issue222-' + label, {
      title: 'ISSUE222 ' + label + ' history', gitRoot: project, scope: 'user',
      runtimeInfo: { workspaceRoot: project, surface: 'repl' },
      messages: [
        { role: 'user', content: 'saved question ' + label },
        { role: 'assistant', content: [{ type: 'text', text: 'saved answer ' + label }] },
      ],
    });
    if (process.argv[5]) {
      const { ensureKodaXHostClient } = await import(process.argv[5]);
      const client = await ensureKodaXHostClient({
        client: { name: 'Space E2E peer', version: 'fixture' },
        exitWhenIdle: process.argv[6] !== 'persistent',
      });
      const { owner, profile } = sdk.getKodaXRuntimeOwnerState();
      assert.equal(profile, 'default');
      assert.equal(owner.runtimeId, client.handshake.host.id);
      client.close();
      await client.closed;
      process.send({ pid: owner.pid, runtimeId: owner.runtimeId });
    } else {
      await holdLegacyOwner();
    }
    process.disconnect();

    async function holdLegacyOwner() {
      // Only the pinned alpha.6 fixture speaks v1. v2 cannot authenticate or stop it.
      const options = { sessionsDir: path.join(root, 'sessions') };
      const runtime = await sdk.ensureKodaXRuntime(options);
      const run = process.argv[2] ? await startHeldRun(runtime) : undefined;
      const { owner, preflight } = await runtime.daemon.inspect();
      assert.equal(runtime.identity.profile, 'default');
      assert.equal(preflight.blockers.includes('active_runs'), Boolean(run));
      if (!run) await runtime.close();
      process.send({ pid: owner.pid, runtimeId: owner.runtimeId });
      const [message] = await once(process, 'message');
      assert.equal(message, 'release');
      if (run) {
        const result = await run.result;
        assert.equal(result.phase, 'completed', JSON.stringify(result));
      }
      const peer = run ? runtime : await sdk.connectKodaXRuntime(options);
      try {
        const current = await peer.daemon.inspect();
        assert.equal(current.owner.runtimeId, owner.runtimeId);
        assert.equal(current.owner.pid, owner.pid);
        assert.equal(current.preflight.clientCount, 1);
        assert.deepEqual(current.preflight.activeRuns, []);
        assert.equal((await peer.daemon.shutdown()).accepted, true);
      } finally {
        await peer.close();
      }
      const stopped = await sdk.waitForRuntimeDaemonShutdown({
        configHome: root, profile: 'default', owner, timeoutMs: 15000,
      });
      assert.equal(stopped.status, 'succeeded', JSON.stringify(stopped));
    }

    async function startHeldRun(runtime) {
      const session = await runtime.sessions.create({ projectPath: project });
      const lease = await runtime.credentials.registerScoped({ providers: ['issue222-local'] }, async () => 'space-e2e-fixture');
      return runtime.runs.start({
        sessionId: session.id, prompt: 'HOLD_QUEUE', mode: 'coding',
        options: { provider: 'issue222-local', model: 'space-e2e-model' },
        credential: { leaseId: lease.id, mode: 'scoped', providers: ['issue222-local'] },
      });
    }
  `;
  if (providerUrl) {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(
      path.join(root, 'config.json'),
      JSON.stringify({
        customProviders: [
          {
            name: 'issue222-local',
            protocol: 'openai',
            baseUrl: providerUrl,
            apiKeyEnv: 'ISSUE222_UNUSED_KEY',
            model: 'space-e2e-model',
            contextWindow: 32768,
            maxOutputTokens: 1024,
          },
        ],
      }),
    );
  }
  const executable = process.env.SPACE_E2E_EXECUTABLE;
  const modulePath = (name: string) =>
    options.sdkDirectory
      ? pathToFileURL(path.join(options.sdkDirectory, 'dist', `sdk-${name}.js`)).href
      : executable
        ? pathToFileURL(
            path.resolve(
              path.dirname(executable),
              process.platform === 'darwin' ? '../Resources' : 'resources',
              'app.asar/node_modules/@kodax-ai/kodax/dist',
              `sdk-${name}.js`,
            ),
          ).href
        : `@kodax-ai/kodax/${name}`;
  const child = spawn(
    executable ?? process.execPath,
    [
      '--input-type=module',
      '-e',
      source,
      root,
      providerUrl ?? '',
      modulePath('session'),
      modulePath('runtime'),
      options.sdkDirectory ? '' : modulePath('client'),
      options.persistent ? 'persistent' : '',
    ],
    {
      env: {
        ...process.env,
        KODAX_HOME: root,
        ...(executable ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
      },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    },
  );
  let stderr = '';
  if (!child.stderr) throw new Error('Shared Host fixture requires a stderr pipe');
  child.stderr.on('data', (chunk: Buffer) => {
    stderr = `${stderr}${chunk}`.slice(-4096);
  });
  const exited = once(child, 'exit');
  let timer: ReturnType<typeof setTimeout> | undefined;
  const owner = await new Promise<{ pid: number; runtimeId: string }>((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('Isolated shared Host did not start')), 20_000);
    child.once('error', reject);
    child.once('exit', (code) => {
      if (code !== 0) reject(new Error(`Shared Host fixture exited: ${stderr}`));
    });
    child.once('message', (message: unknown) => {
      if (
        !message ||
        typeof message !== 'object' ||
        !('pid' in message) ||
        typeof message.pid !== 'number' ||
        !('runtimeId' in message) ||
        typeof message.runtimeId !== 'string'
      )
        return reject(new Error('Shared Host fixture returned no owner identity'));
      resolve({ pid: message.pid, runtimeId: message.runtimeId });
    });
  }).finally(() => clearTimeout(timer));
  return {
    ...owner,
    async release() {
      if (child.connected) child.send('release');
      const [code, signal] = await exited;
      if (code !== 0)
        throw new Error(`Protected shared Host client failed (${code ?? signal}): ${stderr}`);
    },
  };
}
