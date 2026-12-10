import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createKodaXHost } from '@kodax-ai/kodax/runtime';
import type { KodaXHostClient } from '@kodax-ai/kodax/client';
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
async function readLiveProjection(client: KodaXHostClient<'local'>, sessionId: string) {
  const runtimeId = client.handshake.host.id;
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
}

async function readFixture(client: KodaXHostClient<'local'>, sessionId: string, file: string) {
  const { run } = await client.call('run.startTool', {
    requestId: randomUUID(),
    sessionId,
    text: 'Read fixture',
    tool: 'read',
    input: { path: file },
  });
  const { run: settled } = await client.call('run.wait', { runId: run.id });
  assert.equal(settled.outcome?.status, 'completed', JSON.stringify(settled));
  return run.id;
}

test(
  'installed SDK recovery reaches Space terminal UI and admits the next message',
  { timeout: 30_000 },
  async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'space-cleanup-recovery-'));
    const options = { home: path.join(root, '.kodax'), defaultProvider: 'anthropic' };
    const clientOptions = {
      client: { name: 'space-cleanup-recovery', version: 'test', instanceId: 'fixture' },
    };
    let host = await createKodaXHost(options);
    try {
      let client = await host.connect(clientOptions);
      const { session } = await client.call('session.create', {
        requestId: randomUUID(),
        projectRoot: root,
      });
      await client.call('session.settings.update', {
        requestId: randomUUID(),
        sessionId: session.id,
        patch: { permissionMode: 'full-access' },
      });
      const file = path.join(root, 'fixture.txt');
      await writeFile(file, 'safe recovery fixture');
      const runId = await readFixture(client, session.id, file);
      await host.close();
      const statusFile = path.join(
        root,
        '.kodax/runtime/profiles/default/runs',
        runId,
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
          runtimeRunId: runId,
          pid: 12345,
          registrationId: '11111111-1111-4111-8111-111111111111',
        },
      ];
      await writeFile(statusFile, JSON.stringify(persisted));
      for (let restart = 0; restart < 2; restart++) {
        host = await createKodaXHost(options);
        client = await host.connect(clientOptions);
        const projection = await readLiveProjection(client, session.id);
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
        await host.close();
      }
      host = await createKodaXHost(options);
      await readFixture(await host.connect(clientOptions), session.id, file);
    } finally {
      await host.close();
      await rm(root, { recursive: true, force: true, maxRetries: 3 });
    }
  },
);
