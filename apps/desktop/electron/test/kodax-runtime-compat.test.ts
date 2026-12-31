import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const EXPECTED_KODAX_VERSION = (
  require('../../../../package-lock.json') as {
    readonly packages: { readonly 'node_modules/@kodax-ai/kodax': { readonly version: string } };
  }
).packages['node_modules/@kodax-ai/kodax'].version;
const INSTALLED_KODAX_VERSION = (
  require('@kodax-ai/kodax/package.json') as { readonly version: string }
).version;
const SHARED_DAEMON_TIMEOUT_MS = 45_000;
const SHARED_DAEMON_MARKER = 'KODAX_SHARED_DAEMON_HOST=';
const SHARED_DAEMON_CONTEXT_MARKER = 'KODAX_SHARED_DAEMON_CONTEXT=';
const SHARED_DAEMON_OWNER_MARKER = 'KODAX_SHARED_DAEMON_OWNER=';
const CLEANUP_COMMAND_TIMEOUT_MS = 15_000;
const KODAX_CLI_PATH = path.join(
  path.dirname(require.resolve('@kodax-ai/kodax/package.json')),
  'dist',
  'kodax_cli.js',
);

/** The isolated temp home alone names the probe Host (ADR-075). */
interface SharedDaemonProbeContext {
  readonly homeDir: string;
}

interface SharedDaemonOwnerMarker extends SharedDaemonProbeContext {
  readonly pid: number;
}

function processIsAlive(pid: number): boolean {
  if (process.platform === 'win32') {
    try {
      const output = execFileSync('tasklist.exe', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], {
        encoding: 'utf8',
        windowsHide: true,
      });
      return output
        .split(/\r?\n/)
        .some((line) => line.match(/^"[^"]*","(\d+)"/)?.[1] === String(pid));
    } catch {
      // Fall back to Node's cross-platform probe if tasklist itself is unavailable.
    }
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function removeSharedDaemonHome(homeDir: string): Promise<void> {
  await rm(homeDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

async function waitForProcessExit(pid: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!processIsAlive(pid)) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return !processIsAlive(pid);
}

function parseMarkerLine<T>(stdout: string, marker: string): T | undefined {
  const markerIndex = stdout.lastIndexOf(marker);
  if (markerIndex < 0) return undefined;
  const lineStart = markerIndex + marker.length;
  const lineEnd = stdout.indexOf('\n', lineStart);
  if (lineEnd < 0) return undefined;
  try {
    return JSON.parse(stdout.slice(lineStart, lineEnd)) as T;
  } catch {
    return undefined;
  }
}

function isSharedDaemonProbeContext(
  parsed: Partial<SharedDaemonProbeContext> | undefined,
): parsed is SharedDaemonProbeContext {
  const resolvedHome =
    typeof parsed?.homeDir === 'string' && parsed.homeDir.length > 0
      ? path.resolve(parsed.homeDir)
      : '';
  const relativeToTemp = resolvedHome ? path.relative(path.resolve(tmpdir()), resolvedHome) : '';
  return (
    resolvedHome.length > 0 &&
    relativeToTemp.length > 0 &&
    !relativeToTemp.startsWith('..') &&
    !path.isAbsolute(relativeToTemp) &&
    path.basename(resolvedHome).startsWith('kodax-space-shared-daemon-')
  );
}

function parseSharedDaemonContext(stdout: string): SharedDaemonProbeContext | undefined {
  const parsed = parseMarkerLine<Partial<SharedDaemonProbeContext>>(
    stdout,
    SHARED_DAEMON_CONTEXT_MARKER,
  );
  return isSharedDaemonProbeContext(parsed) ? parsed : undefined;
}

function parseSharedDaemonOwner(stdout: string): SharedDaemonOwnerMarker | undefined {
  const parsed = parseMarkerLine<Partial<SharedDaemonOwnerMarker>>(
    stdout,
    SHARED_DAEMON_OWNER_MARKER,
  );
  const pid = parsed?.pid;
  if (
    !isSharedDaemonProbeContext(parsed) ||
    typeof pid !== 'number' ||
    !Number.isInteger(pid) ||
    pid <= 0
  ) {
    return undefined;
  }
  return { ...parsed, pid };
}

function runCaptured(
  command: string,
  args: readonly string[],
  timeoutMs = CLEANUP_COMMAND_TIMEOUT_MS,
): Promise<{ readonly code: number | null; readonly stdout: string; readonly stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (callback: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      callback();
    };
    const timeout = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // The process may have exited between the timer and kill.
      }
      finish(() => reject(new Error(`${command} exceeded ${timeoutMs} ms`)));
    }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.once('error', (error) => finish(() => reject(error)));
    child.once('close', (code) => finish(() => resolve({ code, stdout, stderr })));
  });
}

async function readProcessCommandLine(pid: number): Promise<string | undefined> {
  if (!processIsAlive(pid)) return undefined;
  if (process.platform === 'win32') {
    const script =
      `(Get-CimInstance Win32_Process -Filter "ProcessId = ${pid}" | ` +
      'Select-Object -ExpandProperty CommandLine)';
    const result = await runCaptured('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      script,
    ]);
    return result.code === 0 ? result.stdout.trim() || undefined : undefined;
  }
  const result = await runCaptured('ps', ['-p', String(pid), '-o', 'args=']);
  return result.code === 0 ? result.stdout.trim() || undefined : undefined;
}

function parseCommandLineArguments(commandLine: string): string[] {
  const args: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  for (const character of commandLine) {
    if (quote !== null) {
      if (character === quote) quote = null;
      else current += character;
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      continue;
    }
    if (/\s/.test(character)) {
      if (current.length > 0) {
        args.push(current);
        current = '';
      }
      continue;
    }
    current += character;
  }
  if (current.length > 0) args.push(current);
  return args;
}

function commandLineMatchesProbeOwner(
  commandLine: string,
  owner: SharedDaemonOwnerMarker,
): boolean {
  const args = parseCommandLineArguments(commandLine);
  const normalizePath = (value: string): string =>
    path.resolve(value).replaceAll('\\', '/').toLowerCase();
  const normalizedArgs = args.map((arg) => arg.replaceAll('\\', '/').toLowerCase());
  const daemonIndex = normalizedArgs.findIndex(
    (arg, index) => arg === 'host' && normalizedArgs[index + 1] === 'serve',
  );
  const homeIndex = normalizedArgs.indexOf('--home');
  return (
    args.some((arg) => normalizePath(arg) === normalizePath(KODAX_CLI_PATH)) &&
    daemonIndex >= 0 &&
    homeIndex >= 0 &&
    args[homeIndex + 1] !== undefined &&
    normalizePath(args[homeIndex + 1]!) === normalizePath(owner.homeDir)
  );
}

async function stopOwnedSharedDaemon(
  owner: SharedDaemonOwnerMarker,
  options: { readonly skipGracefulStop?: boolean } = {},
): Promise<void> {
  if (!processIsAlive(owner.pid)) {
    await removeSharedDaemonHome(owner.homeDir);
    return;
  }

  const stopResult =
    options.skipGracefulStop === true
      ? { code: null, stdout: '', stderr: 'graceful stop skipped by cleanup regression' }
      : await runCaptured(process.execPath, [
          KODAX_CLI_PATH,
          'host',
          'stop',
          '--home',
          owner.homeDir,
          '--timeout-ms',
          '10000',
          '--force',
          '--json',
        ]).catch((error: unknown) => ({
          code: null,
          stdout: '',
          stderr: error instanceof Error ? error.message : String(error),
        }));
  if (options.skipGracefulStop !== true && (await waitForProcessExit(owner.pid, 10_000))) {
    await removeSharedDaemonHome(owner.homeDir);
    return;
  }

  if (!processIsAlive(owner.pid)) {
    await removeSharedDaemonHome(owner.homeDir);
    return;
  }

  const commandLine = await readProcessCommandLine(owner.pid);
  if (commandLine === undefined && !processIsAlive(owner.pid)) {
    await removeSharedDaemonHome(owner.homeDir);
    return;
  }
  if (commandLine === undefined || !commandLineMatchesProbeOwner(commandLine, owner)) {
    throw new Error(
      `Refused to terminate PID ${owner.pid}: compatibility daemon identity no longer matches ` +
        `${owner.homeDir}. daemon stop: ${stopResult.stderr || stopResult.stdout}`,
    );
  }

  if (process.platform === 'win32') {
    await runCaptured('taskkill.exe', ['/PID', String(owner.pid), '/T', '/F']);
  } else {
    process.kill(owner.pid, 'SIGTERM');
  }
  if (!(await waitForProcessExit(owner.pid, 5_000))) {
    throw new Error(`Owned compatibility daemon PID ${owner.pid} did not exit after termination.`);
  }
  await removeSharedDaemonHome(owner.homeDir);
}

async function stopSharedDaemonContext(context: SharedDaemonProbeContext): Promise<void> {
  const result = await runCaptured(process.execPath, [
    KODAX_CLI_PATH,
    'host',
    'stop',
    '--home',
    context.homeDir,
    '--timeout-ms',
    '10000',
    '--force',
    '--json',
  ]);
  if (result.code !== 0) {
    throw new Error(
      `Could not stop compatibility daemon at ${context.homeDir}: ${result.stderr || result.stdout}`,
    );
  }
  await removeSharedDaemonHome(context.homeDir);
}

const PUBLISHED_SHARED_DAEMON_PEER_PROBE = String.raw`
import assert from 'node:assert/strict';
import path from 'node:path';
import { ensureKodaXHostClient } from '@kodax-ai/kodax/client';
const client = await ensureKodaXHostClient({
  homeDir: process.env.KODAX_PROBE_HOME,
  client: { name: 'kodax-cli', version: 'test', instanceId: process.env.KODAX_PROBE_INSTANCE_ID,
    instanceSecret: process.env.KODAX_PROBE_INSTANCE_SECRET },
});
try {
  const sessionId = process.env.KODAX_PROBE_SESSION_ID;
  let view;
  const observation = await client.observeSession(sessionId, { onView: next => { view = next; }, onClosed() {} });
  assert.equal(view.session.id, sessionId);
  assert.ok(Array.isArray(view.queue));
  assert.ok(Array.isArray(view.workflows));
  await observation.close();
  const current = await client.call('session.settings.get', { sessionId });
  const shellExecution = {
    version: 1,
    shell: process.platform === 'win32'
      ? {
          kind: 'powershell',
          executable: path.join(
            process.env.SystemRoot ?? 'C:\\Windows',
            'System32',
            'WindowsPowerShell',
            'v1.0',
            'powershell.exe',
          ),
          profile: 'default',
        }
      : { kind: 'bash', executable: '/bin/bash', profile: 'login-interactive' },
    environment: {
      inherit: 'filtered',
      ...(process.platform === 'win32' ? { windowsPath: 'registry' } : {}),
    },
    cache: { ttlMs: 30000, refreshToken: 'space-compatibility-probe' },
    probeTimeoutMs: 10000,
  };
  const updated = await client.call('session.settings.update', { requestId: 'peer-settings', sessionId,
    patch: { provider: 'published-probe', workMode: 'agent', shellExecution }, ifRevision: current.revision });
  assert.deepEqual(updated.settings.shellExecution, shellExecution);
  const preflight = await client.call('host.preflight');
  assert.equal(preflight.clients.length, 2);
  assert.deepEqual(preflight.activeWorkflowIds, []);
  assert.deepEqual(preflight.activeAgentTurns, []);
  const { session: partner } = await client.call('session.create', { requestId: 'peer-partner', projectRoot: process.env.KODAX_PROBE_HOME,
    surface: 'partner', profileId: 'kodax-space.partner', tag: 'partner' });
  assert.equal(partner.surface, 'partner');
  await assert.rejects(client.call('session.create', { requestId: 'unknown', surface: 'unsupported-compatibility-probe',
    projectRoot: process.env.KODAX_PROBE_HOME }));
  process.stdout.write('KODAX_SHARED_DAEMON_PEER=' + JSON.stringify({ hostId: client.handshake.host.id, updated, partner }));
} finally {
  client.close();
  await client.closed;
}
`;

const PUBLISHED_SHARED_DAEMON_HOST_PROBE = String.raw`
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { ensureKodaXHostClient } from '@kodax-ai/kodax/client';

const homeDir = await mkdtemp(path.join(tmpdir(), 'kodax-space-shared-daemon-'));
process.stdout.write(
  'KODAX_SHARED_DAEMON_CONTEXT=' + JSON.stringify({ homeDir }) + '\n',
);
process.env.KODAX_INTERNAL_DAEMON_TEST_PARENT_PID = String(process.pid);

function runPeer(sessionId) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-'], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        KODAX_PROBE_HOME: homeDir,
        KODAX_PROBE_SESSION_ID: sessionId,
        KODAX_PROBE_INSTANCE_ID: randomUUID(),
        KODAX_PROBE_INSTANCE_SECRET: randomBytes(32).toString('base64url'),
      },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error('Shared daemon peer timed out.'));
    }, 30000);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.once('error', reject);
    child.once('close', (code) => {
      clearTimeout(timeout);
      if (code !== 0) {
        reject(new Error('Shared daemon peer exited ' + code + ': ' + (stderr || stdout)));
        return;
      }
      const marker = 'KODAX_SHARED_DAEMON_PEER=';
      const markerIndex = stdout.lastIndexOf(marker);
      if (markerIndex < 0) {
        reject(new Error('Shared daemon peer returned no result marker: ' + stdout));
        return;
      }
      resolve(JSON.parse(stdout.slice(markerIndex + marker.length)));
    });
    child.stdin.end(process.env.KODAX_PEER_PROBE);
  });
}

const client = await ensureKodaXHostClient({ homeDir, exitWhenIdle: true, client: {
  name: 'kodax-space', version: 'test', instanceId: randomUUID(), instanceSecret: randomBytes(32).toString('base64url'),
} });
try {
  const before = await client.call('host.preflight');
  const daemonPid = before.owner.pid;
  process.stdout.write('KODAX_SHARED_DAEMON_OWNER=' + JSON.stringify({ pid: daemonPid, homeDir }) + '\n');
  if (process.env.KODAX_SHARED_DAEMON_FAILURE_MODE === 'hang-after-owner') await new Promise(() => {});
  assert.equal(before.clients.length, 1);
  const { session } = await client.call('session.create', { requestId: 'session', projectRoot: homeDir, surface: 'code' });
  let view;
  const observation = await client.observeSession(session.id, { onView: next => { view = next; }, onClosed() {} });
  const peer = await runPeer(session.id);
  const { host, integrations } = await client.call('host.get');
  assert.equal(host.id, peer.hostId);
  assert.equal(host.id, client.handshake.host.id);
  assert.notEqual(daemonPid, process.pid);
  assert.equal(integrations.state, 'healthy');
  assert.deepEqual(integrations.domains.map(domain => domain.domain).sort(), ['a2a', 'extensions', 'mcp']);
  const updated = await client.call('session.settings.get', { sessionId: session.id });
  assert.deepEqual(updated, peer.updated);
  assert.equal(updated.settings.provider, 'published-probe');
  assert.equal(updated.settings.workMode, 'agent');
  const deadline = Date.now() + 5000;
  while (view.settings.provider !== 'published-probe' && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(view.settings.provider, 'published-probe');
  await observation.close();
  const { session: partner } = await client.call('session.get', { sessionId: peer.partner.id });
  assert.deepEqual(partner, peer.partner);
  const { diagnostics } = await client.call('session.diagnostics', { sessionId: session.id });
  assert.equal(diagnostics.schemaVersion, 1);
  assert.equal(diagnostics.runtimeId, host.id);
  assert.equal(diagnostics.sessionId, session.id);
  assert.deepEqual(diagnostics.run.errors.map(error => error.code), ['run_control_unknown']);
  let after = await client.call('host.preflight');
  while (after.clients.length !== 1 && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 20)); after = await client.call('host.preflight');
  }
  assert.equal(after.clients.length, 1);
  assert.equal(after.canStop, true);
  assert.deepEqual(after.owner, before.owner);
  process.stdout.write('KODAX_SHARED_DAEMON_HOST=' + JSON.stringify({ daemonPid, version: host.version }));
} finally {
  client.close();
  await client.closed;
}
`;

interface SharedDaemonHostResult {
  readonly daemonPid: number;
  readonly version: string;
}

interface SharedDaemonProbeRunOptions {
  readonly expectedFailure?: boolean;
  readonly failureMode?: 'hang-after-owner';
  readonly forceCleanupFallback?: boolean;
  readonly timeoutMs?: number;
}

function runPublishedSharedDaemonHost(
  options: SharedDaemonProbeRunOptions = {},
): Promise<SharedDaemonHostResult | SharedDaemonOwnerMarker> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-'], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        KODAX_PEER_PROBE: PUBLISHED_SHARED_DAEMON_PEER_PROBE,
        ...(options.failureMode ? { KODAX_SHARED_DAEMON_FAILURE_MODE: options.failureMode } : {}),
      },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let context: SharedDaemonProbeContext | undefined;
    let owner: SharedDaemonOwnerMarker | undefined;
    let settled = false;
    let timeout: ReturnType<typeof setTimeout>;
    const fail = (error: Error): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      const cleanup = (async (): Promise<void> => {
        if (child.exitCode === null) {
          const closed = new Promise<void>((resolve) => child.once('close', () => resolve()));
          child.kill();
          await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, 5_000))]);
        }
        owner ??= parseSharedDaemonOwner(stdout);
        context ??= parseSharedDaemonContext(stdout);
        if (owner) {
          await stopOwnedSharedDaemon(owner, {
            skipGracefulStop: options.forceCleanupFallback,
          });
          return;
        }
        if (context) await stopSharedDaemonContext(context);
      })();
      void cleanup.then(
        () => {
          if (options.expectedFailure && owner) {
            resolve(owner);
            return;
          }
          reject(error);
        },
        (cleanupError: unknown) => {
          const cleanupMessage =
            cleanupError instanceof Error ? cleanupError.message : String(cleanupError);
          reject(
            new Error(
              `${error.message} Compatibility daemon cleanup also failed: ${cleanupMessage}`,
              {
                cause: cleanupError,
              },
            ),
          );
        },
      );
    };
    timeout = setTimeout(() => {
      fail(
        new Error(
          `Shared daemon host exceeded ${options.timeoutMs ?? SHARED_DAEMON_TIMEOUT_MS} ms`,
        ),
      );
    }, options.timeoutMs ?? SHARED_DAEMON_TIMEOUT_MS);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
      context ??= parseSharedDaemonContext(stdout);
      owner ??= parseSharedDaemonOwner(stdout);
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.once('error', fail);
    child.stdin.once('error', fail);
    child.once('close', (code) => {
      if (settled) return;
      if (code !== 0) {
        fail(new Error(`Shared daemon host exited ${code}: ${stderr || stdout}`));
        return;
      }
      const markerIndex = stdout.lastIndexOf(SHARED_DAEMON_MARKER);
      if (markerIndex < 0) {
        fail(new Error(`Shared daemon host returned no result marker: ${stdout}`));
        return;
      }
      try {
        const result = JSON.parse(
          stdout.slice(markerIndex + SHARED_DAEMON_MARKER.length),
        ) as SharedDaemonHostResult;
        if (options.expectedFailure) {
          settled = true;
          clearTimeout(timeout);
          reject(new Error('Shared daemon failure probe unexpectedly completed successfully.'));
          return;
        }
        settled = true;
        clearTimeout(timeout);
        void (async (): Promise<void> => {
          try {
            if (owner) await stopOwnedSharedDaemon(owner);
            else if (context) await stopSharedDaemonContext(context);
            if (processIsAlive(result.daemonPid)) {
              throw new Error(
                `Owned compatibility daemon PID ${result.daemonPid} remained alive after cleanup.`,
              );
            }
            resolve(result);
          } catch (cleanupError: unknown) {
            reject(cleanupError instanceof Error ? cleanupError : new Error(String(cleanupError)));
          }
        })();
      } catch (error) {
        fail(new Error(`Shared daemon host returned invalid JSON: ${stdout}`, { cause: error }));
      }
    });
    child.stdin.end(PUBLISHED_SHARED_DAEMON_HOST_PROBE);
  });
}

async function runPublishedSharedDaemonProbe(): Promise<SharedDaemonHostResult> {
  const result = await runPublishedSharedDaemonHost();
  if (!('version' in result)) {
    throw new Error('Shared daemon compatibility probe returned an owner marker without a result.');
  }
  return result;
}

async function runPublishedSharedDaemonFailureProbe(): Promise<SharedDaemonOwnerMarker> {
  const result = await runPublishedSharedDaemonHost({
    expectedFailure: true,
    failureMode: 'hang-after-owner',
    forceCleanupFallback: true,
    timeoutMs: 20_000,
  });
  if ('version' in result) {
    throw new Error('Shared daemon failure probe returned a successful host result.');
  }
  return result;
}

test('installed KodaX version matches the exact Space dependency pin', () => {
  assert.equal(INSTALLED_KODAX_VERSION, EXPECTED_KODAX_VERSION);
});

test('installed KodaX ships the Host v2 rev 13+ contract and matching conformance fixtures', () => {
  const contract = require('@kodax-ai/kodax/protocol/contract.json') as {
    protocol?: string;
    revision?: number;
    limits?: Record<string, unknown>;
    methods?: Record<string, { params?: unknown; result?: unknown }>;
  };
  const conformance = require('@kodax-ai/kodax/protocol/conformance.json') as {
    protocol?: string;
    revision?: number;
    codec?: unknown[];
    viewSync?: unknown[];
    wireSamples?: unknown[];
  };
  assert.equal(contract.protocol, 'kodax/2');
  assert.ok(typeof contract.revision === 'number' && contract.revision >= 13);
  assert.equal(conformance.protocol, 'kodax/2');
  assert.equal(conformance.revision, contract.revision);
  assert.ok(Array.isArray(conformance.codec) && conformance.codec.length > 0);
  assert.ok(Array.isArray(conformance.viewSync) && conformance.viewSync.length > 0);
  assert.ok(Array.isArray(conformance.wireSamples) && conformance.wireSamples.length > 0);

  // Verify rev 10 contract schemas: input.submit prompt.ephemeral & config.update providerModelTiers.
  const inputSubmitSchema = JSON.stringify(contract.methods?.['input.submit']?.params ?? {});
  assert.ok(
    inputSubmitSchema.includes('"ephemeral"'),
    'Host v2 rev 10+ input.submit contract must declare prompt.ephemeral',
  );
  const configUpdateSchema = JSON.stringify(contract.methods?.['config.update']?.params ?? {});
  assert.ok(
    configUpdateSchema.includes('"providerModelTiers"'),
    'Host v2 rev 10+ config.update contract must declare patch.providerModelTiers',
  );

  // Verify rev 11 contract schemas: HostTool serialScope/outputSchema & HostToolResult haltSerialScope.
  const leaseRegisterSchema = JSON.stringify(contract.methods?.['lease.register']?.params ?? {});
  assert.ok(
    leaseRegisterSchema.includes('"serialScope"'),
    'Host v2 rev 11 lease.register contract must declare HostTool.serialScope',
  );
  assert.ok(
    leaseRegisterSchema.includes('"outputSchema"'),
    'Host v2 rev 11 lease.register contract must declare HostTool.outputSchema',
  );
  const leaseCompleteSchema = JSON.stringify(contract.methods?.['lease.complete']?.params ?? {});
  assert.ok(
    leaseCompleteSchema.includes('"haltSerialScope"'),
    'Host v2 rev 11 lease.complete contract must declare HostToolResult.haltSerialScope',
  );

  // Verify rev 12 contract schemas: ephemeral media blobs & prompt.ephemeral[].images.
  assert.equal(typeof contract.limits?.unusedEphemeralBlobMs, 'number');
  assert.equal(typeof contract.limits?.maxEphemeralImagesPerRun, 'number');
  const blobBeginSchema = JSON.stringify(contract.methods?.['blob.begin']?.params ?? {});
  assert.ok(
    blobBeginSchema.includes('"ephemeral"'),
    'Host v2 rev 12 blob.begin contract must declare ephemeral',
  );
  assert.ok(
    inputSubmitSchema.includes('"images"'),
    'Host v2 rev 12 input.submit contract must declare prompt.ephemeral[].images',
  );

  // Verify rev 13 contract schemas: budget.maxProviderAttempts & activity.providerRetry.
  const sessionCreateSchema = JSON.stringify(contract.methods?.['session.create']?.params ?? {});
  assert.ok(
    sessionCreateSchema.includes('"maxProviderAttempts"'),
    'Host v2 rev 13 session.create contract must declare policy.budget.maxProviderAttempts',
  );
  assert.ok(
    inputSubmitSchema.includes('"maxProviderAttempts"'),
    'Host v2 rev 13 input.submit contract must declare budget.maxProviderAttempts',
  );
  const viewSubscribeSchema = JSON.stringify(contract.methods?.['view.subscribe']?.result ?? {});
  assert.ok(
    viewSubscribeSchema.includes('"providerRetry"'),
    'Host v2 rev 13 view.subscribe contract must declare activity.providerRetry',
  );
});

test('the installed Host contract declares the core methods used by Space', () => {
  const contract = require('@kodax-ai/kodax/protocol/contract.json') as {
    methods?: Record<string, unknown>;
  };
  const methods = contract.methods ?? {};
  for (const method of [
    'host.get',
    'host.preflight',
    'client.exit.request',
    'client.exit.get',
    'session.create',
    'session.get',
    'session.list',
    'session.rename',
    'session.recover',
    'session.settings.get',
    'session.settings.update',
    'session.mcpServers.update',
    'session.goal.get',
    'session.goal.create',
    'session.goal.update',
    'session.goal.pause',
    'session.goal.resume',
    'session.goal.clear',
    'session.cancel',
    'session.background.stop',
    'schedule.list',
    'schedule.delete',
    'history.read',
    'item.read',
    'input.submit',
    'input.get',
    'run.get',
    'run.wait',
    'run.pause',
    'run.resume',
    'interaction.respond',
    'lease.register',
    'command.list',
    'skill.list',
    'skill.resolve',
    'agent.registration.list',
    'actor.agents',
    'actor.tree',
    'actor.wait',
    'stats.get',
    'workflow.start',
    'workflow.list',
    'workflow.get',
    'mcp.server.list',
    'mcp.server.reload',
    'mcp.tool.list',
    'mcp.tool.refresh',
    'extension.list',
    'blob.begin',
    'blob.write',
    'blob.commit',
    'blob.read',
    'memory.list',
    'memory.get',
    'memory.approve',
    'memory.forget',
  ]) {
    assert.ok(method in methods, `Host v2 contract missing Space-used method: ${method}`);
  }
});

test('Space pins the same SDK in both manifests and verifies Registry or local candidate integrity', () => {
  const root = require('../../../../package.json') as { dependencies: Record<string, string> };
  const desktop = require('../../package.json') as { dependencies: Record<string, string> };
  const lock = require('../../../../package-lock.json') as {
    packages: Record<string, { version?: string; resolved?: string; integrity?: string }>;
  };
  const expected = '0.8.0-beta.1';
  const rootPin = root.dependencies['@kodax-ai/kodax']!;
  const desktopPin = desktop.dependencies['@kodax-ai/kodax']!;
  assert.equal(INSTALLED_KODAX_VERSION, expected);
  assert.equal(lock.packages['apps/desktop/node_modules/@kodax-ai/kodax'], undefined);
  if (rootPin.startsWith('file:')) {
    const rootPath = path.dirname(require.resolve('../../../../package.json'));
    const candidate = path.resolve(rootPath, rootPin.slice(5));
    assert.equal(path.basename(candidate), `kodax-ai-kodax-${expected}.tgz`);
    assert.equal(path.resolve(rootPath, 'apps/desktop', desktopPin.slice(5)), candidate);
    assert.equal(desktopPin.startsWith('file:'), true);
    assert.equal(
      path.resolve(rootPath, lock.packages['node_modules/@kodax-ai/kodax']!.resolved!.slice(5)),
      candidate,
    );
    assert.equal(
      lock.packages['node_modules/@kodax-ai/kodax']?.integrity,
      `sha512-${createHash('sha512').update(readFileSync(candidate)).digest('base64')}`,
    );
    return;
  }
  assert.equal(rootPin, expected);
  assert.equal(desktopPin, expected);
  assert.equal(
    lock.packages['node_modules/@kodax-ai/kodax']?.resolved,
    `https://registry.npmjs.org/@kodax-ai/kodax/-/kodax-${expected}.tgz`,
  );
});

test(
  `KodaX ${EXPECTED_KODAX_VERSION} persists raw explicit-Skill input instead of its execution overlay`,
  { timeout: SHARED_DAEMON_TIMEOUT_MS + 5_000 },
  async () => {
    const homeDir = await mkdtemp(path.join(tmpdir(), 'kodax-space-raw-skill-'));
    const projectPath = path.join(homeDir, 'workspace');
    await mkdir(projectPath);
    const credentialName = 'KODAX_SPACE_RAW_SKILL_PROBE_KEY';
    const previousCredential = process.env[credentialName];
    const providerBodies: string[] = [];
    const server = createServer((request, response) => {
      let body = '';
      request.setEncoding('utf8');
      request.on('data', (chunk: string) => (body += chunk));
      request.once('end', () => {
        providerBodies.push(body);
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        response.end(
          `data: ${JSON.stringify({
            id: 'chatcmpl-space-raw-skill',
            object: 'chat.completion.chunk',
            created: 0,
            model: 'space-probe-model',
            choices: [
              {
                index: 0,
                delta: { role: 'assistant', content: 'done' },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          })}\n\ndata: [DONE]\n\n`,
        );
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    assert.ok(address !== null && typeof address === 'object');
    process.env[credentialName] = 'test-only';
    await mkdir(path.join(homeDir, '.kodax'), { recursive: true });
    await writeFile(
      path.join(homeDir, '.kodax', 'config.json'),
      JSON.stringify({
        provider: 'space-raw-skill-probe',
        model: 'space-probe-model',
        repoIntelligenceMode: 'off',
        customProviders: [
          {
            name: 'space-raw-skill-probe',
            protocol: 'openai',
            baseUrl: `http://127.0.0.1:${address.port}/v1`,
            apiKeyEnv: credentialName,
            model: 'space-probe-model',
            reasoning: 'none',
          },
        ],
      }),
    );

    const { createKodaXHost } = await import('@kodax-ai/kodax/runtime');
    const host = await createKodaXHost({ home: path.join(homeDir, '.kodax') });
    try {
      const client = await host.connect({ client: { name: 'space-skill-probe', version: 'test' } });
      const { session } = await client.call('session.create', {
        requestId: 'session',
        projectRoot: projectPath,
        title: 'Raw explicit Skill probe',
      });
      const skillMarker = 'PRIVATE-SKILL-BODY-MARKER';
      const skillDir = path.join(projectPath, '.kodax', 'skills', 'probe-review');
      await mkdir(skillDir, { recursive: true });
      await writeFile(
        path.join(skillDir, 'SKILL.md'),
        `---
name: probe-review
description: raw input probe
---
${skillMarker}
`,
      );
      const rawUserInput = '/probe-review src/a.ts';
      client.answerLeaseRequests(async () => 'test-only');
      const { lease } = await client.call('lease.register', {
        requestId: 'fixture-credential',
        kind: 'credential',
        providers: ['space-raw-skill-probe'],
      });
      const { input } = await client.call('input.submit', {
        requestId: 'space-input-raw-skill',
        sessionId: session.id,
        text: rawUserInput,
        leases: { credential: lease.id },
      });
      assert.ok(input.runId);
      const { run } = await client.call('run.wait', { runId: input.runId });
      assert.equal(run.outcome?.status, 'completed', JSON.stringify(run));
      const { items } = await client.call('history.read', { sessionId: session.id });
      assert.deepEqual(
        items.filter((item) => item.type === 'user').map((item) => item.text),
        [rawUserInput],
      );
      assert.equal(JSON.stringify(items).includes(skillMarker), false);
      assert.ok(
        providerBodies.some((body) => body.includes(skillMarker)),
        'the Host must still expand the Skill for the model',
      );
    } finally {
      await host.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      // The owner is verified stopped before deleting its isolated home.
      await rm(homeDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      if (previousCredential === undefined) delete process.env[credentialName];
      else process.env[credentialName] = previousCredential;
    }
  },
);

test('the installed v2 worker exposes Space history, control and external Agent operations', async () => {
  const a2a = await import('@kodax-ai/kodax/a2a');
  for (const fn of [
    a2a.createBearerEnvA2AAuthentication,
    a2a.createOAuth2JwtA2AAuthentication,
    a2a.inspectA2AIntegration,
  ]) {
    assert.equal(typeof fn, 'function');
  }
  const { spawnKodaXHostClient } = await import('@kodax-ai/kodax/client');
  const home = await mkdtemp(path.join(tmpdir(), 'space-v2-worker-'));
  const client = await spawnKodaXHostClient({
    home: path.join(home, '.kodax'),
    defaultProvider: 'anthropic',
    client: { name: 'space-worker', version: 'test' },
  });
  try {
    const { host } = await client.call('host.get');
    assert.equal(host.version, INSTALLED_KODAX_VERSION);
    assert.equal(host.id, client.handshake.host.id);
    assert.notEqual((await client.call('host.preflight')).owner.pid, process.pid);
    for (const method of [
      'history.read',
      'history.search',
      'run.wait',
      'input.submit',
      'session.settings.update',
      'session.diagnostics',
      'actor.tree',
      'actor.agents',
      'agent.registration.list',
      'permission.grant.list',
      'lease.register',
    ] as const) {
      assert.ok(client.handshake.methods.includes(method), method);
    }
    const { session } = await client.call('session.create', {
      requestId: 'session',
      projectRoot: home,
    });
    assert.equal(
      (await client.call('session.get', { sessionId: session.id })).session.id,
      session.id,
    );
    await writeFile(path.join(home, 'fixture.txt'), 'History fixture.');
    await client.call('session.settings.update', {
      requestId: 'read-settings',
      sessionId: session.id,
      patch: { permissionMode: 'full-access' },
    });
    const { run } = await client.call('run.startTool', {
      requestId: 'read',
      sessionId: session.id,
      text: 'Read the fixture',
      tool: 'read',
      input: { path: 'fixture.txt' },
    });
    assert.equal(
      (await client.call('run.wait', { runId: run.id })).run.outcome?.status,
      'completed',
    );
    const { items } = await client.call('history.read', { sessionId: session.id });
    assert.ok(items.some((item) => item.type === 'user' && item.text === 'Read the fixture'));
    const { settings } = await client.call('session.settings.update', {
      requestId: 'settings',
      sessionId: session.id,
      patch: { provider: 'space-probe-missing', permissionMode: 'accept-edits' },
    });
    assert.equal(settings.provider, 'space-probe-missing');
    assert.equal(settings.permissionMode, 'accept-edits');
    const { input } = await client.call('input.submit', {
      requestId: 'missing-provider',
      sessionId: session.id,
      text: 'Offline failure',
    });
    assert.ok(input.runId);
    const { run: failed } = await client.call('run.wait', { runId: input.runId });
    assert.equal(failed.outcome?.status, 'failed', JSON.stringify(failed));
    assert.match(JSON.stringify(failed.outcome), /provider/i);
  } finally {
    client.close();
    await client.closed;
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test(`KodaX ${EXPECTED_KODAX_VERSION} exposes fail-closed standalone command containment`, async () => {
  const { KODAX_ASRT_VERSION, doctorKodaXSandbox, getKodaXSandboxCapability, runKodaXSandboxed } =
    await import('@kodax-ai/kodax/sandbox');
  const capability = getKodaXSandboxCapability();
  assert.equal(capability.version, 11);
  assert.equal(capability.asrtVersion, KODAX_ASRT_VERSION);
  assert.equal(capability.genericCommandExecution, true);
  assert.deepEqual(capability.controls, [
    'filesystem',
    'network',
    'environment',
    'timeout',
    'output',
  ]);
  assert.equal(capability.ordinaryCallsTriggerSetup, false);
  assert.equal(capability.unavailableBehavior, 'structured-no-execution');
  assert.equal(capability.permissionFallback, 'normal-permission-policy');
  assert.equal(capability.trustedTextAuthority, 'host-transaction');
  assert.equal(capability.windowsShellAuthority, 'native-token-job-v2');
  assert.equal(capability.commandLifetimeFilesystemLease, false);
  assert.equal(typeof runKodaXSandboxed, 'function');

  const doctor = await doctorKodaXSandbox();
  assert.equal(doctor.version, KODAX_ASRT_VERSION);
  assert.equal(doctor.platform, process.platform);
  assert.equal(typeof doctor.ready, 'boolean');
  assert.equal(Array.isArray(doctor.diagnostics), true);
});

test(`KodaX ${EXPECTED_KODAX_VERSION} exports a bounded non-empty auto-resume selector`, async () => {
  const { findMostRecentResumableSession } = await import('@kodax-ai/kodax/repl');
  let requestedRoot: string | undefined;
  let requestedLimit: number | undefined;
  const found = await findMostRecentResumableSession(
    {
      async list(root?: string, options?: { limit?: number }) {
        requestedRoot = root;
        requestedLimit = options?.limit;
        return [
          { id: 'empty-acp-placeholder', msgCount: 0 },
          { id: 'latest-real-conversation', msgCount: 3 },
        ];
      },
    },
    'C:\\workspace',
  );

  assert.deepEqual(found, { id: 'latest-real-conversation', msgCount: 3 });
  assert.equal(requestedRoot, 'C:\\workspace');
  assert.equal(requestedLimit, 1000);
});

test('shared daemon cleanup accepts only complete, scoped compatibility ownership markers', () => {
  const owner: SharedDaemonOwnerMarker = {
    pid: 12345,
    homeDir: path.join(tmpdir(), 'kodax-space-shared-daemon-test-owner'),
  };
  const prefix = `${SHARED_DAEMON_OWNER_MARKER}${JSON.stringify(owner)}`;

  assert.equal(parseSharedDaemonOwner(prefix), undefined, 'partial stdout lines are not ownership');
  assert.deepEqual(parseSharedDaemonOwner(`${prefix}\n`), owner);
  assert.equal(
    parseSharedDaemonOwner(
      `${SHARED_DAEMON_OWNER_MARKER}${JSON.stringify({
        ...owner,
        homeDir: path.join(tmpdir(), 'kodax-user-home'),
      })}\n`,
    ),
    undefined,
  );
  assert.equal(
    commandLineMatchesProbeOwner(
      `"node" "${KODAX_CLI_PATH}" host serve --home "${owner.homeDir}" --config-home "${owner.homeDir}/.kodax"`,
      owner,
    ),
    true,
  );
  assert.equal(
    commandLineMatchesProbeOwner(
      `"node" "${KODAX_CLI_PATH}" host serve --home "${owner.homeDir}-other"`,
      owner,
    ),
    false,
  );
  assert.equal(
    commandLineMatchesProbeOwner(
      `"node" "other-cli.js" host serve --home "${owner.homeDir}"`,
      owner,
    ),
    false,
  );
  assert.equal(
    commandLineMatchesProbeOwner(
      `"node" "${KODAX_CLI_PATH}" host serve --home="${owner.homeDir}"`,
      owner,
    ),
    false,
  );
});

test(
  'shared daemon outer timeout reclaims only the exact marked compatibility daemon',
  { timeout: 30_000 },
  async () => {
    const owner = await runPublishedSharedDaemonFailureProbe();
    assert.equal(processIsAlive(owner.pid), false);
    await assert.rejects(access(owner.homeDir));
  },
);

test(
  `KodaX ${INSTALLED_KODAX_VERSION} Host v2 rev 10 supports providerModelTiers, custom tiers, and ephemeral context`,
  { timeout: SHARED_DAEMON_TIMEOUT_MS + 5_000 },
  async () => {
    const homeDir = await mkdtemp(path.join(tmpdir(), 'kodax-space-rev10-'));
    const projectPath = path.join(homeDir, 'workspace');
    await mkdir(projectPath);
    const credentialName = 'KODAX_SPACE_REV10_PROBE_KEY';
    const previousCredential = process.env[credentialName];
    const providerBodies: string[] = [];
    const server = createServer((request, response) => {
      let body = '';
      request.setEncoding('utf8');
      request.on('data', (chunk: string) => (body += chunk));
      request.once('end', () => {
        providerBodies.push(body);
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        response.end(
          `data: ${JSON.stringify({
            id: 'chatcmpl-space-rev10',
            object: 'chat.completion.chunk',
            created: 0,
            model: 'space-rev10-model',
            choices: [
              {
                index: 0,
                delta: { role: 'assistant', content: 'rev10 ok' },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          })}\n\ndata: [DONE]\n\n`,
        );
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    assert.ok(address !== null && typeof address === 'object');
    process.env[credentialName] = 'test-only';
    await mkdir(path.join(homeDir, '.kodax'), { recursive: true });
    await writeFile(
      path.join(homeDir, '.kodax', 'config.json'),
      JSON.stringify({
        provider: 'space-rev10-probe',
        model: 'space-rev10-model',
        repoIntelligenceMode: 'off',
        customProviders: [
          {
            name: 'space-rev10-probe',
            protocol: 'openai',
            baseUrl: `http://127.0.0.1:${address.port}/v1`,
            apiKeyEnv: credentialName,
            model: 'space-rev10-model',
            fastModel: 'space-rev10-fast',
            deepModel: 'space-rev10-deep',
            reasoning: 'none',
          },
        ],
      }),
    );

    const { createKodaXHost } = await import('@kodax-ai/kodax/runtime');
    const host = await createKodaXHost({ home: path.join(homeDir, '.kodax') });
    try {
      const client = await host.connect({ client: { name: 'space-rev10-probe', version: 'test' } });
      assert.equal(client.handshake.protocol, 'kodax/2');
      assert.ok(client.handshake.revision >= 10);

      // 1. config.update accepts providerModelTiers and clears with null
      await client.call('config.update', {
        requestId: 'rev10-tiers-set',
        patch: { providerModelTiers: { openai: { fast: 'gpt-5-mini', deep: 'gpt-6.2-sol' } } },
      });
      const cfgAfterSet = await client.call('config.get');
      assert.deepEqual(cfgAfterSet.config.providerModelTiers, {
        openai: { fast: 'gpt-5-mini', deep: 'gpt-6.2-sol' },
      });
      await client.call('config.update', {
        requestId: 'rev10-tiers-clear',
        patch: { providerModelTiers: null },
      });
      const cfgAfterClear = await client.call('config.get');
      assert.equal(cfgAfterClear.config.providerModelTiers, undefined);

      // 2. Custom provider fastModel/deepModel round-trip through provider.custom.list
      const listed = await client.call('provider.custom.list');
      const custom = listed.items.find((item) => item.name === 'space-rev10-probe');
      assert.equal(custom?.fastModel, 'space-rev10-fast');
      assert.equal(custom?.deepModel, 'space-rev10-deep');

      // 3. input.submit prompt.ephemeral reaches the provider but is never written to history.read
      const { session } = await client.call('session.create', {
        requestId: 'rev10-session',
        projectRoot: projectPath,
        title: 'Rev 10 ephemeral probe',
      });
      client.answerLeaseRequests(async () => 'test-only');
      const { lease } = await client.call('lease.register', {
        requestId: 'rev10-cred',
        kind: 'credential',
        providers: ['space-rev10-probe'],
      });
      const ephemeralMarker = 'EPHEMERAL-VIEWPORT-SNAPSHOT-ONLY';
      const { input } = await client.call('input.submit', {
        requestId: 'rev10-input',
        sessionId: session.id,
        text: 'Summarize current state',
        prompt: {
          ephemeral: [{ key: 'editor-viewport', text: ephemeralMarker }],
        },
        leases: { credential: lease.id },
      });
      assert.ok(input.runId);
      const { run } = await client.call('run.wait', {
        runId: input.runId,
        timeoutMs: 20_000,
      });
      assert.equal(run.outcome?.status, 'completed', JSON.stringify(run));
      assert.ok(
        providerBodies.some((body) => body.includes(ephemeralMarker)),
        'prompt.ephemeral must reach the provider request',
      );
      const history = await client.call('history.read', { sessionId: session.id, limit: 20 });
      assert.equal(
        JSON.stringify(history).includes(ephemeralMarker),
        false,
        'prompt.ephemeral must never be persisted into canonical history',
      );
      await client.close();
    } finally {
      await host.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (previousCredential === undefined) delete process.env[credentialName];
      else process.env[credentialName] = previousCredential;
      await removeSharedDaemonHome(homeDir);
    }
  },
);

test(
  `KodaX ${INSTALLED_KODAX_VERSION} Host v2 rev 11 enforces serialScope ordering and haltSerialScope`,
  { timeout: SHARED_DAEMON_TIMEOUT_MS + 5_000 },
  async () => {
    const homeDir = await mkdtemp(path.join(tmpdir(), 'kodax-space-rev11-'));
    const projectPath = path.join(homeDir, 'workspace');
    await mkdir(projectPath);
    const credentialName = 'KODAX_SPACE_REV11_PROBE_KEY';
    const previousCredential = process.env[credentialName];
    let turn = 0;
    const providerBodies: string[] = [];
    const server = createServer((request, response) => {
      let body = '';
      request.setEncoding('utf8');
      request.on('data', (chunk: string) => (body += chunk));
      request.once('end', () => {
        providerBodies.push(body);
        turn += 1;
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        if (turn === 1) {
          response.end(
            `data: ${JSON.stringify({
              id: 'chatcmpl-space-rev11-1',
              object: 'chat.completion.chunk',
              created: 0,
              model: 'space-rev11-model',
              choices: [
                {
                  index: 0,
                  delta: {
                    role: 'assistant',
                    tool_calls: [
                      {
                        index: 0,
                        id: 'call_serial_1',
                        type: 'function',
                        function: {
                          name: 'probe_stateful_step',
                          arguments: JSON.stringify({ step: 1 }),
                        },
                      },
                      {
                        index: 1,
                        id: 'call_serial_2',
                        type: 'function',
                        function: {
                          name: 'probe_stateful_step',
                          arguments: JSON.stringify({ step: 2 }),
                        },
                      },
                    ],
                  },
                  finish_reason: 'tool_calls',
                },
              ],
              usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
            })}\n\ndata: [DONE]\n\n`,
          );
          return;
        }
        response.end(
          `data: ${JSON.stringify({
            id: 'chatcmpl-space-rev11-2',
            object: 'chat.completion.chunk',
            created: 0,
            model: 'space-rev11-model',
            choices: [
              {
                index: 0,
                delta: { role: 'assistant', content: 'rev11 halted cleanly' },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          })}\n\ndata: [DONE]\n\n`,
        );
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    assert.ok(address !== null && typeof address === 'object');
    process.env[credentialName] = 'test-only';
    await mkdir(path.join(homeDir, '.kodax'), { recursive: true });
    await writeFile(
      path.join(homeDir, '.kodax', 'config.json'),
      JSON.stringify({
        provider: 'space-rev11-probe',
        model: 'space-rev11-model',
        repoIntelligenceMode: 'off',
        customProviders: [
          {
            name: 'space-rev11-probe',
            protocol: 'openai',
            baseUrl: `http://127.0.0.1:${address.port}/v1`,
            apiKeyEnv: credentialName,
            model: 'space-rev11-model',
            reasoning: 'none',
          },
        ],
      }),
    );

    const { createKodaXHost } = await import('@kodax-ai/kodax/runtime');
    const host = await createKodaXHost({ home: path.join(homeDir, '.kodax') });
    const invokedSteps: number[] = [];
    try {
      const client = await host.connect({ client: { name: 'space-rev11-probe', version: 'test' } });
      assert.equal(client.handshake.protocol, 'kodax/2');
      assert.ok(client.handshake.revision >= 11);

      const { session } = await client.call('session.create', {
        requestId: 'rev11-session',
        projectRoot: projectPath,
        title: 'Rev 11 serialScope probe',
      });
      await client.call('session.settings.update', {
        requestId: 'rev11-settings',
        sessionId: session.id,
        patch: { toolMode: 'direct', permissionMode: 'full-access' },
      });
      client.answerLeaseRequests(async () => 'test-only');
      client.answerToolCalls(async (call) => {
        const step = Number((call.input as { step?: unknown }).step);
        invokedSteps.push(step);
        return {
          content: `step ${step} halted`,
          isError: true,
          haltSerialScope: true,
        };
      });
      const { lease: credLease } = await client.call('lease.register', {
        requestId: 'rev11-cred',
        kind: 'credential',
        providers: ['space-rev11-probe'],
      });
      const { lease: toolLease } = await client.call('lease.register', {
        requestId: 'rev11-tools',
        kind: 'host_tool',
        tools: [
          {
            name: 'probe_stateful_step',
            description: 'Probe serialized host tool',
            sideEffect: 'none',
            serialScope: 'space.probe',
            inputSchema: {
              type: 'object',
              properties: { step: { type: 'number' } },
              required: ['step'],
            },
            outputSchema: {
              type: 'object',
              properties: { ok: { type: 'boolean' } },
              required: ['ok'],
            },
          },
        ],
      });
      const { input } = await client.call('input.submit', {
        requestId: 'rev11-input',
        sessionId: session.id,
        text: 'Run both stateful steps',
        leases: { credential: credLease.id, hostTools: toolLease.id },
      });
      assert.ok(input.runId);
      const { run } = await client.call('run.wait', {
        runId: input.runId,
        timeoutMs: 20_000,
      });
      assert.equal(run.outcome?.status, 'completed', JSON.stringify(run));
      assert.deepEqual(
        invokedSteps,
        [1],
        'haltSerialScope must prevent the second same-scope call',
      );
      assert.ok(
        providerBodies.some((body) => body.includes('SERIAL_SCOPE_HALTED')),
        'the halted same-scope call must report SERIAL_SCOPE_HALTED back to the model',
      );
      await client.close();
    } finally {
      await host.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (previousCredential === undefined) delete process.env[credentialName];
      else process.env[credentialName] = previousCredential;
      await removeSharedDaemonHome(homeDir);
    }
  },
);

test(
  `KodaX ${INSTALLED_KODAX_VERSION} exposes 43 provider presets and Host v2 settings fast path`,
  { timeout: SHARED_DAEMON_TIMEOUT_MS + 5_000 },
  async () => {
    const llm = await import('@kodax-ai/kodax/llm');
    const presets = llm.listProviderPresets();
    assert.ok(presets.length >= 43, `expected at least 43 presets, got ${presets.length}`);
    const qwenIndividualCn = presets.find((p) => p.id === 'qwen-token-plan-individual-cn');
    assert.equal(
      qwenIndividualCn?.baseUrl,
      'https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1',
    );
    const qwenGlobal = presets.find((p) => p.id === 'qwen-token-plan');
    assert.equal(
      qwenGlobal?.baseUrl,
      'https://token-plan.maas.qwencloudapi.com/compatible-mode/v1',
    );

    const homeDir = await mkdtemp(path.join(tmpdir(), 'kodax-space-alpha5-'));
    const projectPath = path.join(homeDir, 'workspace');
    await mkdir(projectPath);
    await mkdir(path.join(homeDir, '.kodax'), { recursive: true });
    const { createKodaXHost } = await import('@kodax-ai/kodax/runtime');
    const host = await createKodaXHost({ home: path.join(homeDir, '.kodax') });
    try {
      const client = await host.connect({
        client: { name: 'space-alpha5-probe', version: 'test' },
      });
      assert.equal(client.handshake.protocol, 'kodax/2');
      assert.ok(client.handshake.revision >= 11);

      const { session } = await client.call('session.create', {
        requestId: 'alpha5-session',
        projectRoot: projectPath,
        title: 'Alpha 5 settings fastpath probe',
      });
      const initial = await client.call('session.settings.get', { sessionId: session.id });
      assert.equal(typeof initial.revision, 'string');
      const updated = await client.call('session.settings.update', {
        requestId: 'alpha5-settings-update',
        sessionId: session.id,
        ifRevision: initial.revision,
        patch: { provider: 'anthropic', model: 'claude-sonnet-5-6' },
      });
      assert.equal(updated.settings.model, 'claude-sonnet-5-6');
      assert.notEqual(updated.revision, initial.revision);

      const reread = await client.call('session.settings.get', { sessionId: session.id });
      assert.equal(reread.settings.model, 'claude-sonnet-5-6');
      assert.equal(reread.revision, updated.revision);

      const listed = await client.call('session.list', { projectRoot: projectPath });
      assert.equal(Array.isArray(listed.items), true);
      await client.close();
    } finally {
      await host.close();
      await removeSharedDaemonHome(homeDir);
    }
  },
);

test(
  `KodaX ${INSTALLED_KODAX_VERSION} Host v2 rev 12/13 supports ephemeral blobs, maxProviderAttempts, and ADR-114 temporary session settlement`,
  { timeout: SHARED_DAEMON_TIMEOUT_MS + 5_000 },
  async () => {
    const homeDir = await mkdtemp(path.join(tmpdir(), 'kodax-space-beta1-'));
    const projectPath = path.join(homeDir, 'workspace');
    await mkdir(projectPath);
    const credentialName = 'KODAX_SPACE_BETA1_PROBE_KEY';
    const previousCredential = process.env[credentialName];

    const server = createServer((request, response) => {
      let body = '';
      request.setEncoding('utf8');
      request.on('data', (chunk: string) => (body += chunk));
      request.on('end', () => {
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        response.end(
          `data: ${JSON.stringify({
            id: 'chatcmpl-beta1',
            object: 'chat.completion.chunk',
            choices: [{ index: 0, delta: { role: 'assistant', content: 'beta1-ok' }, finish_reason: null }],
          })}\n\n` +
            `data: ${JSON.stringify({
              id: 'chatcmpl-beta1',
              object: 'chat.completion.chunk',
              choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
              usage: { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 },
            })}\n\n` +
            'data: [DONE]\n\n',
        );
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    assert.ok(address && typeof address === 'object');

    process.env[credentialName] = 'test-only';
    await mkdir(path.join(homeDir, '.kodax'), { recursive: true });
    await writeFile(
      path.join(homeDir, '.kodax', 'config.json'),
      JSON.stringify({
        provider: 'space-beta1-probe',
        model: 'space-beta1-model',
        repoIntelligenceMode: 'off',
        customProviders: [
          {
            name: 'space-beta1-probe',
            protocol: 'openai',
            baseUrl: `http://127.0.0.1:${address.port}/v1`,
            apiKeyEnv: credentialName,
            model: 'space-beta1-model',
            reasoning: 'none',
          },
        ],
      }),
    );

    const { createKodaXHost } = await import('@kodax-ai/kodax/runtime');
    const host = await createKodaXHost({ home: path.join(homeDir, '.kodax') });
    try {
      const client = await host.connect({ client: { name: 'space-beta1-probe', version: 'test' } });
      assert.equal(client.handshake.protocol, 'kodax/2');
      assert.ok(client.handshake.revision >= 13);

      // 1. Rev 13 budget.maxProviderAttempts round-trips via session.create & session.policy.get/update
      const { session } = await client.call('session.create', {
        requestId: 'beta1-session',
        projectRoot: projectPath,
        title: 'Beta 1 rev 12/13 probe',
        policy: { budget: { maxProviderAttempts: 3 } },
      });
      const fetched = await client.call('session.policy.get', { sessionId: session.id });
      assert.equal(fetched.policy?.budget?.maxProviderAttempts, 3);
      await client.call('session.policy.update', {
        requestId: 'beta1-policy-update',
        sessionId: session.id,
        policy: { budget: { maxProviderAttempts: 2 } },
      });
      const updated = await client.call('session.policy.get', { sessionId: session.id });
      assert.equal(updated.policy?.budget?.maxProviderAttempts, 2);

      // 2. Rev 12 ephemeral image blob upload via blob.begin({ ephemeral: true })
      const tinyPng = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==',
        'base64',
      );
      const began = await client.call('blob.begin', {
        requestId: 'beta1-eph-blob',
        sessionId: session.id,
        mediaType: 'image/png',
        byteLength: tinyPng.byteLength,
        sha256: createHash('sha256').update(tinyPng).digest('hex'),
        ephemeral: true,
      });
      assert.ok(began.blobId);

      // 3. ADR-114: unobserved temporary: true session completes run.wait cleanly alongside concurrent status queries
      client.answerLeaseRequests(async () => 'test-only');
      const { lease: credLease } = await client.call('lease.register', {
        requestId: 'beta1-cred',
        kind: 'credential',
        providers: ['space-beta1-probe'],
      });
      const { session: tempSession } = await client.call('session.create', {
        requestId: 'beta1-temp-session',
        projectRoot: projectPath,
        temporary: true,
        policy: { interactions: 'reject', budget: { maxProviderAttempts: 2 } },
      });
      const { input } = await client.call('input.submit', {
        requestId: 'beta1-temp-input',
        sessionId: tempSession.id,
        text: 'Reply beta1-ok',
        delivery: 'immediate',
        leases: { credential: credLease.id },
      });
      assert.ok(input.runId);
      const [waited] = await Promise.all([
        client.call('run.wait', { runId: input.runId, timeoutMs: 20_000 }),
        client.call('session.list', { projectRoot: projectPath }),
      ]);
      assert.equal(waited.run.outcome?.status, 'completed', JSON.stringify(waited.run));
      await client.close();
    } finally {
      await host.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (previousCredential === undefined) delete process.env[credentialName];
      else process.env[credentialName] = previousCredential;
      await removeSharedDaemonHome(homeDir);
    }
  },
);

test(
  `tarball KodaX ${INSTALLED_KODAX_VERSION} daemon shares one Coder session across processes`,
  { timeout: SHARED_DAEMON_TIMEOUT_MS + 30_000 },
  async () => {
    const result = await runPublishedSharedDaemonProbe();
    assert.equal(processIsAlive(result.daemonPid), false);
    assert.equal(result.version, INSTALLED_KODAX_VERSION);
  },
);
