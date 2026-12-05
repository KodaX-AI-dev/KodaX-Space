import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  createKodaXRuntime,
  getKodaXRuntimeOwnerState,
  waitForRuntimeDaemonShutdown,
} from '@kodax-ai/kodax/runtime';
import { ensureKodaXHostClient } from '@kodax-ai/kodax/client';
import { projectLiveView } from '../kodax/runtime/host-live.js';
import type { HostView } from '../kodax/runtime/host-transcript.js';
import {
  selectActivitySnapshot,
  selectEffectiveRuntimeActiveRun,
  selectRuntimeDisplayPhase,
} from '../../renderer/src/shell/ActivitySpinner.js';
import { buildTaskDockRunView } from '../../renderer/src/shell/taskDockProjection.js';
import { composerRunControls } from '../../renderer/src/shell/composerInvoke.js';

/** What Space shows for a Session, read the way the adapter reads it: the v2 view and its last Run. */
async function readLiveProjection(root: string, runtimeId: string, sessionId: string) {
  const client = await ensureKodaXHostClient({
    client: {
      name: 'kodax-space',
      version: '0.0.0-test',
      instanceId: 'space-cleanup-recovery-test',
      instanceSecret: 'space-cleanup-recovery-test-secret-0123456789',
    },
    homeDir: root,
  });
  try {
    assert.equal(client.handshake.host.id, runtimeId);
    let view: HostView | undefined;
    const observation = await client.observeSession(sessionId, {
      onView: (next) => {
        view = next;
      },
      onClosed: () => undefined,
    });
    await observation.close();
    assert.ok(view, 'the first view arrives before the observation opens');
    const lastRunId = view.session.lastRun?.id;
    const runs = new Map(
      lastRunId === undefined
        ? []
        : [[lastRunId, (await client.call('run.get', { runId: lastRunId })).run]],
    );
    const live = projectLiveView({ sessionId, view, runs, queue: [], settingsRevision: 1 });
    return {
      sessionId,
      projectionRevision: 1,
      cursor: { runtimeId, seq: 1, sessionId },
      transcriptRevision: 'test',
      ...live,
    };
  } finally {
    client.close();
    await client.closed;
  }
}

async function shutdownOwner(
  runtime: Awaited<ReturnType<typeof createKodaXRuntime>>,
  root: string,
): Promise<void> {
  const state = await getKodaXRuntimeOwnerState({ homeDir: root });
  assert.ok(state.owner);
  assert.equal(state.owner.runtimeId, runtime.identity.runtimeId, 'never stop a replacement Host');
  await runtime.daemon.shutdown();
  await runtime.close();
  const verified = await waitForRuntimeDaemonShutdown({
    configHome: path.join(root, '.kodax'),
    owner: state.owner,
    timeoutMs: 15000,
  });
  assert.equal(verified.status, 'succeeded');
}

test(
  'installed SDK recovery reaches Space terminal UI and admits the next message',
  { timeout: 30_000 },
  async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'space-cleanup-recovery-'));
    const oldHome = process.env.KODAX_HOME;
    process.env.KODAX_HOME = path.join(root, '.kodax');
    const options = {
      mode: 'daemon' as const,
      homeDir: root,

      defaultProvider: 'unconfigured-provider',
    };
    let runtime: Awaited<ReturnType<typeof createKodaXRuntime>> | undefined;
    try {
      runtime = await createKodaXRuntime(options);
      const session = await runtime.sessions.create({ projectPath: root });
      await runtime.sessions.updateSettings(session.id, { permissionMode: 'full-access' });
      const file = path.join(root, 'fixture.txt');
      await writeFile(file, 'safe recovery fixture');
      const run = await runtime.runs.start({
        sessionId: session.id,
        prompt: 'read fixture',
        options: {
          lsp: false,
          toolInvocation: { name: 'read', input: { path: file } },
        },
      });
      assert.equal((await run.result).phase, 'completed');
      await shutdownOwner(runtime, root);
      runtime = undefined;
      const statusFile = path.join(
        root,
        '.kodax/runtime/profiles/default/runs',
        run.runId,
        'status.json',
      );
      const persisted = JSON.parse(await readFile(statusFile, 'utf8')) as {
        [key: string]: unknown;
        _runtime: { shellCleanups?: unknown[] };
      };
      persisted.phase = 'unknown';
      persisted.stage = 'unknown';
      delete persisted.terminal;
      delete persisted.endedAt;
      persisted.stop = {
        requestedAt: new Date().toISOString(),
        state: 'unknown',
        outcome: 'unknown',
        reason: 'stop',
      };
      persisted._runtime.shellCleanups = [
        {
          runtimeRunId: run.runId,
          pid: 12345,
          registrationId: '11111111-1111-4111-8111-111111111111',
        },
      ];
      await writeFile(statusFile, JSON.stringify(persisted));
      for (let restart = 0; restart < 2; restart++) {
        runtime = await createKodaXRuntime(options);
        const projection = await readLiveProjection(root, runtime.identity.runtimeId, session.id);
        assert.equal(projection.activeRun, undefined);
        assert.equal(projection.lastTerminalRun?.phase, 'interrupted');
        const activity = selectActivitySnapshot(projection, false);
        const phase = selectRuntimeDisplayPhase(
          selectEffectiveRuntimeActiveRun(projection, undefined, true),
          activity.streaming,
          projection,
          undefined,
          true,
        );
        assert.equal(phase, 'interrupted');
        assert.equal(activity.streaming, false);
        assert.equal(
          composerRunControls(activity.streaming, false, phase).canSendDuringActivity,
          true,
        );
        const dock = buildTaskDockRunView({
          hasProject: true,
          hasSession: true,
          pendingSend: false,
          isStreaming: activity.streaming,
          runtimePhase: phase,
          todos: [{ id: 'old', content: 'Old unfinished plan', status: 'in_progress' }],
        });
        assert.equal(dock.mode, 'idle');
        await shutdownOwner(runtime, root);
        runtime = undefined;
      }
      runtime = await createKodaXRuntime(options);
      const next = await runtime.runs.start({
        sessionId: session.id,
        prompt: 'continue',
        options: {
          lsp: false,
          toolInvocation: { name: 'read', input: { path: file } },
        },
      });
      assert.equal((await next.result).phase, 'completed');
    } finally {
      if (runtime) await shutdownOwner(runtime, root);
      if (oldHome === undefined) delete process.env.KODAX_HOME;
      else process.env.KODAX_HOME = oldHome;
      await rm(root, { recursive: true, force: true, maxRetries: 3 });
    }
  },
);
