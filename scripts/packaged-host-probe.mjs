// Electron runs this module in Node mode so every SDK import resolves inside the installer.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import {
  createPackagedProbeRoot,
  resolvePackagedLifecycleHome,
} from './packaged-lifecycle-home.mjs';
import {
  createPackagedShellProbeScript,
  createPackagedShellProbeToolInput,
  getPackagedShellProbeAccountBackend,
  getPackagedShellProbeBackend,
  readPackagedShellProbeOutput,
} from './packaged-shell-probe.mjs';

const [sdkDist, sdkVersion, spaceVersion, ...facades] = process.argv.slice(2);
assert.ok(path.isAbsolute(sdkDist));
const sdk = (file) => import(pathToFileURL(path.join(sdkDist, file)).href);
if (process.platform === 'win32') {
  for (const name of Object.keys(process.env)) {
    if (name.toLowerCase() === 'psmodulepath') delete process.env[name];
  }
}
const isolatedHome = await resolvePackagedLifecycleHome({
  platform: process.platform,
  configuredKodaXHome: process.env.KODAX_HOME?.trim(),
  tmpdir,
  mkdtemp,
  realpath,
  join: path.join,
  dirname: path.dirname,
  resolve: path.resolve,
});
if (isolatedHome.tmpdir !== undefined) process.env.TMPDIR = isolatedHome.tmpdir;
process.env.KODAX_HOME = isolatedHome.kodaxHome;

// Only the sandbox doctor uses a CI-provisioned home. Both Host generations and all
// sessions, notes and workspaces belong to this unique disposable directory.
const root = await createPackagedProbeRoot(isolatedHome, {
  mkdir,
  mkdtemp,
  realpath,
  join: path.join,
});
const homeDir = path.join(root, 'host');
const projectRoot = path.join(root, 'work');
await mkdir(projectRoot);
const clientInfo = {
  name: 'kodax-space-pack-smoke',
  version: spaceVersion,
  instanceId: randomUUID(),
  instanceSecret: randomUUID() + randomUUID(),
};
await Promise.all(facades.map(sdk));
const { ensureKodaXHostClient, readKodaXClientExits } = await sdk('sdk-client.js');
const { getKodaXRuntimeOwnerState, waitForRuntimeDaemonShutdown } = await sdk('sdk-runtime.js');
const { loadHandler, noteStoresFor, resolveNotePlace } = await sdk('sdk-coding.js');
const { validateImageBytes } = await sdk('sdk-media.js');
const {
  KODAX_ASRT_VERSION,
  doctorKodaXSandbox,
  getKodaXSandboxCapability,
  runKodaXSandboxed,
  setupKodaXSandbox,
} = await sdk('sdk-sandbox.js');

function command(client, method, params = {}) {
  return client.call(method, { ...params, requestId: randomUUID() });
}
function shellExecutionContract() {
  return {
    version: 1,
    shell:
      process.platform === 'win32'
        ? {
            kind: 'powershell',
            executable: path.join(
              process.env.SystemRoot ?? path.join(path.parse(process.execPath).root, 'Windows'),
              'System32',
              'WindowsPowerShell',
              'v1.0',
              'powershell.exe',
            ),
            profile: 'none',
          }
        : { kind: 'bash', executable: '/bin/bash', profile: 'none' },
    environment: {
      inherit: 'filtered',
      ...(process.platform === 'win32' ? { windowsPath: 'registry' } : {}),
    },
    cache: { ttlMs: 30_000, refreshToken: 'space-pack-shell-probe' },
    probeTimeoutMs: 60_000,
  };
}

async function checkWorkers() {
  // Exercise the lazy decoder Worker and its WASM from the actual archive.
  // An unavailable decoder returns unverified, which must fail this release probe.
  const validImage = await validateImageBytes(
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
      'base64',
    ),
  );
  const corruptImage = await validateImageBytes(
    Buffer.from('ffd8ffe000104a46494600010100000100010000ffe10008457869660000ffd9', 'hex'),
  );
  if (
    validImage.status !== 'valid' ||
    validImage.mediaType !== 'image/png' ||
    corruptImage.status !== 'invalid'
  ) {
    throw new Error(
      'packaged image decoder failed: ' + JSON.stringify({ validImage, corruptImage }),
    );
  }
  const handler = await loadHandler(
    { name: 'pack-worker-check', version: '1.0.0', cwd: projectRoot },
    {
      kind: 'script',
      language: 'javascript',
      code: "import { isMainThread } from 'node:worker_threads'; export async function handler() { return String(isMainThread); }",
    },
    { tools: [] },
    { timeoutMs: 5_000 },
  );
  const handlerResult = await handler(
    {},
    {
      backups: new Map(),
      executionCwd: projectRoot,
    },
  );
  assert.equal(handlerResult, 'false', 'constructed handler must run in a Worker');
}

async function checkSandbox() {
  const sandboxCapability = getKodaXSandboxCapability();
  if (
    sandboxCapability.version !== 11 ||
    sandboxCapability.asrtVersion !== KODAX_ASRT_VERSION ||
    sandboxCapability.unavailableBehavior !== 'structured-no-execution' ||
    sandboxCapability.ordinaryCallsTriggerSetup !== false ||
    sandboxCapability.permissionFallback !== 'normal-permission-policy' ||
    sandboxCapability.trustedTextAuthority !== 'host-transaction' ||
    sandboxCapability.windowsShellAuthority !== 'native-token-job-v2' ||
    sandboxCapability.commandLifetimeFilesystemLease !== false
  ) {
    throw new Error(
      'packaged sandbox facade is not fail-closed: ' + JSON.stringify(sandboxCapability),
    );
  }
  const sandboxDoctor =
    process.platform === 'win32' && isolatedHome.ownsHomeDir
      ? await setupKodaXSandbox()
      : await doctorKodaXSandbox({ refresh: true });
  const sandboxPathFailure = sandboxDoctor.diagnostics.find((diagnostic) =>
    /(?:(?:ENOENT|EACCES|EPERM).*(?:srt-win|apply-seccomp)|(?:srt-win|apply-seccomp).*(?:ENOENT|EACCES|EPERM)|app\.asar.*(?:srt-win|apply-seccomp|vendor)|(?:srt-win|apply-seccomp|vendor).*app\.asar)/i.test(
      diagnostic,
    ),
  );
  if (sandboxPathFailure) {
    throw new Error(
      'packaged sandbox runtime resolved a non-physical helper path: ' + sandboxPathFailure,
    );
  }
  if (process.platform === 'win32' && !sandboxDoctor.ready) {
    throw new Error(
      'packaged Windows sandbox is not ready: ' + JSON.stringify(sandboxDoctor.diagnostics),
    );
  }
  let directSandboxProbe;
  if (sandboxDoctor.ready) {
    const sandboxMarker = 'KODAX_ASAR_SANDBOX_PROBE=ok';
    // Scope the explicit policy to a dedicated work directory that is disjoint
    // from the Runtime home: a read policy targeting the home itself also
    // targets the SDK's protected native text state, which darwin refuses.
    const command =
      process.platform === 'win32'
        ? path.join(
            process.env.SystemRoot ?? path.join(path.parse(process.execPath).root, 'Windows'),
            'System32',
            'WindowsPowerShell',
            'v1.0',
            'powershell.exe',
          )
        : '/bin/sh';
    const args =
      process.platform === 'win32'
        ? [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            "[Console]::Out.Write('" + sandboxMarker + "')",
          ]
        : ['-c', 'printf ' + sandboxMarker];
    directSandboxProbe = await runKodaXSandboxed({
      command,
      args,
      cwd: projectRoot,
      filesystem: { allowRead: [projectRoot], allowWrite: [projectRoot] },
      network: { mode: 'deny' },
      inheritEnvironment: true,
      timeoutMs: 30_000,
    });
    if (
      directSandboxProbe.status !== 'completed' ||
      directSandboxProbe.exitCode !== 0 ||
      directSandboxProbe.sandboxed !== true ||
      directSandboxProbe.stdout !== sandboxMarker ||
      directSandboxProbe.stderr !== ''
    ) {
      throw new Error(
        'packaged sandbox command probe failed: ' + JSON.stringify(directSandboxProbe),
      );
    }
  }
  return {
    sandboxVersion: sandboxCapability.version,
    sandboxDoctorReady: sandboxDoctor.ready,
    sandboxCommandExecuted: directSandboxProbe?.status === 'completed',
  };
}

async function verifyNotes(client, target) {
  const { items } = await client.call('memory.list', { projectRoot });
  assert.ok(items.some((note) => note.id === target.id && note.status === 'candidate'));
  const { note } = await client.call('memory.get', target);
  assert.equal(note.body.trim(), 'Run the package smoke.');
  const { note: approved } = await command(client, 'memory.approve', {
    ...target,
    ifRevision: note.revision,
  });
  assert.equal(approved.status, 'active');
  assert.equal(approved.source, 'user');
  await command(client, 'memory.forget', { ...target, ifRevision: approved.revision });
  assert.ok(
    !(await client.call('memory.list', { projectRoot })).items.some(
      (item) => item.id === target.id,
    ),
  );
}

async function checkShell(client, sessionId) {
  const marker = 'KODAX_PACK_SHELL_' + randomUUID();
  const script = createPackagedShellProbeScript(marker);
  await command(client, 'session.settings.update', {
    sessionId,
    patch: {
      provider: 'anthropic',
      permissionMode: 'accept-edits',
      shellExecution: shellExecutionContract(),
    },
  });
  const answered = new Set();
  let responseError;
  const observation = await client.observeSession(sessionId, {
    onView(view) {
      for (const item of view.interactions) {
        if (item.kind !== 'permission' || answered.has(item.id)) continue;
        answered.add(item.id);
        command(client, 'interaction.respond', {
          interactionId: item.id,
          response: { kind: 'permission', decision: { type: 'allow_once' } },
        }).catch((error) => {
          responseError = error;
        });
      }
    },
  });
  try {
    const { run } = await command(client, 'run.startTool', {
      sessionId,
      tool: 'bash',
      input: createPackagedShellProbeToolInput(script),
      text: 'Execute the package marker.',
    });
    const deadline = Date.now() + 240_000;
    let result;
    while (!result) {
      if (responseError) throw responseError;
      try {
        result = (await client.call('run.wait', { runId: run.id, timeoutMs: 30_000 })).run;
      } catch (error) {
        if (error.kodaxCode !== 'timeout' || Date.now() >= deadline) throw error;
      }
    }
    assert.equal(result.outcome?.status, 'completed', JSON.stringify(result.outcome));
    const facts = await client.call('stats.tools', { sessionId });
    const tool = facts.items.find((item) => item.target.runId === run.id && item.name === 'bash');
    assert.equal(tool?.result, 'succeeded', JSON.stringify(tool));
    const history = await client.call('history.read', { sessionId });
    const output = readPackagedShellProbeOutput(
      (result.outcome.finalText ?? '').trimEnd().split(/\r?\n/),
      marker,
    );
    assert.ok(output, JSON.stringify(result.outcome.finalText));
    assert.ok(
      history.items.some(
        (item) => item.tool?.name === 'bash' && item.text.trimEnd().endsWith(marker),
      ),
      'shell result is missing from the Session history',
    );
    let backend = getPackagedShellProbeBackend(tool.sandbox);
    let sandboxEvidence = 'statistics';
    if (!backend) {
      const { stats } = await client.call('stats.get', { sessionId });
      backend = getPackagedShellProbeAccountBackend({
        platform: process.platform,
        observations: tool.sandbox,
        issues: stats.issues,
        account: output.account,
        user: process.env.USERNAME,
      });
      assert.ok(
        backend,
        JSON.stringify({ sandbox: tool.sandbox, coverage: stats.coverage, issues: stats.issues }),
      );
      sandboxEvidence = 'command-account';
    }
    assert.ok(
      [getKodaXSandboxCapability().backend, 'normal-permission-policy'].includes(backend),
      JSON.stringify(tool.sandbox),
    );
    return { backend, sandboxEvidence };
  } finally {
    await observation.close();
  }
}

async function exitOwnedHost(client, owner) {
  try {
    const current = getKodaXRuntimeOwnerState({ homeDir }).owner;
    assert.equal(current?.runtimeId, owner.runtimeId);
    assert.equal(current.pid, owner.pid);
    const preflight = await client.call('host.preflight');
    assert.equal(preflight.owner.pid, owner.pid);
    assert.equal(preflight.canStop, true, JSON.stringify(preflight.blockers));
    const requestId = randomUUID();
    const { exit } = await client.call('client.exit.request', { requestId, shutdownHost: true });
    assert.equal(exit.runtimeId, owner.runtimeId);
    assert.equal(exit.id, requestId);
    // The v2 client reconnects automatically. Close after its acknowledgement and
    // read the durable receipt offline so this check cannot start a replacement.
    client.close();
    await client.closed;
    const stopped = await waitForRuntimeDaemonShutdown({
      owner,
      configHome: path.join(homeDir, '.kodax'),
      timeoutMs: 20_000,
    });
    assert.equal(stopped.status, 'succeeded', JSON.stringify(stopped));
    const deadline = Date.now() + 20_000;
    let receipt;
    do {
      receipt = (await readKodaXClientExits({ homeDir, clientInfo })).find(
        (row) => row.requestId === requestId,
      );
      if (receipt?.host.state === 'succeeded' && receipt.recovery?.state === 'ready') break;
      await delay(100);
    } while (Date.now() < deadline);
    assert.equal(receipt?.cleanup.state, 'succeeded', JSON.stringify(receipt));
    assert.equal(receipt.runtimeId, owner.runtimeId);
    assert.equal(receipt.host.owner?.runtimeId, owner.runtimeId);
    assert.equal(receipt.host.owner.pid, owner.pid);
    assert.equal(receipt.host.state, 'succeeded');
    assert.notEqual(receipt.host.replacementRunning, true);
    assert.equal(receipt.recovery?.reason, 'host_shutdown_verified');
  } finally {
    client.close();
    await client.closed;
  }
}

async function checkHost(previous) {
  assert.equal(getKodaXRuntimeOwnerState({ homeDir }).ownerStatus, 'unowned');
  const client = await ensureKodaXHostClient({
    client: clientInfo,
    homeDir,
    exitWhenIdle: true,
    userInputTimeoutMs: 30_000,
  });
  const owner = getKodaXRuntimeOwnerState({ homeDir }).owner;
  try {
    assert.equal(owner?.runtimeId, client.handshake.host.id);
    assert.notEqual(owner.pid, process.pid);
    const { host, integrations } = await client.call('host.get');
    const cli = await realpath(path.join(sdkDist, 'kodax_cli.js'));
    assert.equal(host.build?.origin, process.platform === 'win32' ? cli.toLowerCase() : cli);
    assert.equal(client.handshake.protocol, 'kodax/2');
    assert.equal(host.id, owner.runtimeId);
    assert.equal(host.version, sdkVersion);
    assert.equal(integrations.state, 'healthy');
    assert.deepEqual(integrations.domains.map((item) => item.domain).sort(), [
      'a2a',
      'extensions',
      'mcp',
    ]);
    let session;
    if (previous) {
      assert.notEqual(host.id, previous.hostId);
      ({ session } = await client.call('session.get', { sessionId: previous.sessionId }));
      assert.equal(session.id, previous.sessionId);
    } else {
      ({ session } = await command(client, 'session.create', {
        projectRoot,
        surface: 'code',
        title: 'Packaged Host probe',
      }));
      await verifyNotes(client, { projectRoot, scope: 'project', id: 'pack-smoke' });
    }
    const shell = await checkShell(client, session.id);
    return {
      protocol: client.handshake.protocol,
      version: host.version,
      hostId: host.id,
      sessionId: session.id,
      shellBackend: shell.backend,
      sandboxEvidence: shell.sandboxEvidence,
    };
  } finally {
    if (owner && owner.runtimeId === client.handshake.host.id) await exitOwnedHost(client, owner);
    else {
      client.close();
      await client.closed;
    }
  }
}

try {
  await checkWorkers();
  const sandbox = await checkSandbox();
  const notes = noteStoresFor(
    resolveNotePlace(
      { provider: '', context: { configHome: path.join(homeDir, '.kodax') } },
      projectRoot,
    ),
  );
  await notes.project.write({
    id: 'pack-smoke',
    type: 'project',
    status: 'candidate',
    source: 'inferred',
    description: 'Package acceptance',
    body: 'Run the package smoke.',
  });
  const first = await checkHost();
  const restart = await checkHost(first);
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  const proof = { first, restart, ...sandbox };
  await new Promise((resolve) =>
    process.stdout.write('KODAX_ASAR_WORKER_PROBE=' + JSON.stringify(proof), resolve),
  );
  // The constructed handler keeps its Worker cached until the process exits.
  process.exit(0);
} catch (error) {
  console.error('Packaged Host fixture retained at ' + root, error);
  process.exit(1);
}
