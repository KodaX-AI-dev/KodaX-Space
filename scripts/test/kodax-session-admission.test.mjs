import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { command, createOwnedHost, stopOwnedHost } from './owned-runtime-fixture.mjs';

function historicalMetadata(root, sessionId, phase) {
  return {
    _type: 'meta',
    id: sessionId,
    title: sessionId,
    gitRoot: root,
    createdAt: '2026-10-01T00:00:00.000Z',
    activeMessageCount: 1,
    runtimeInfo: { surface: 'cli' },
    ...(phase === 'running'
      ? {
          actorSnapshot: {
            schemaVersion: 1,
            revision: 1,
            maxConcurrentThreads: 4,
            actors: [{ path: '/root/worker', currentTurnId: 'active-turn', kind: 'native' }],
            turns: [],
            mailboxes: {},
            events: [],
          },
        }
      : {}),
  };
}

async function createHistoricalRun(t, phase) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'space-admission-')));
  const sessionId = 'body-eio';
  const sessionsDir = path.join(root, '.kodax', 'sessions');
  const sessionFile = path.join(sessionsDir, `${sessionId}.jsonl`);
  await fs.mkdir(sessionsDir, { recursive: true });
  const metadata = historicalMetadata(root, sessionId, phase);
  const content = `${JSON.stringify(metadata)}\n${JSON.stringify({ role: 'user', content: 'x'.repeat(600_000) })}\n`;
  await fs.writeFile(sessionFile, content);
  const runDir = path.join(
    root,
    '.kodax',
    'runtime',
    'profiles',
    'default',
    'runs',
    'historical-run',
  );
  await fs.mkdir(runDir, { recursive: true });
  await fs.writeFile(
    path.join(runDir, 'status.json'),
    JSON.stringify({
      runId: 'historical-run',
      sessionId,
      phase,
      provider: 'fixture',
      startedAt: '2026-10-01T00:00:00.000Z',
      ...(phase === 'completed' ? { endedAt: '2026-10-01T00:01:00.000Z' } : {}),
    }),
  );
  t.after(async () => {
    assert.equal(path.dirname(root), await fs.realpath(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('space-admission-'));
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const releaseFile = path.join(root, 'allow-history-body');
  const counterFile = path.join(root, 'history-body-read');
  const extension = path.join(root, 'fail-history-body.mjs');
  await fs.writeFile(
    extension,
    `import fs from 'node:fs/promises';import {existsSync,writeFileSync} from 'node:fs';import {syncBuiltinESMExports} from 'node:module';export default function activate(){const original=fs.readFile;fs.readFile=(...args)=>{if(String(args[0])===${JSON.stringify(sessionFile)}&&!existsSync(${JSON.stringify(releaseFile)})){writeFileSync(${JSON.stringify(counterFile)},'body');return Promise.reject(Object.assign(new Error('EIO: fixture history body unavailable'),{code:'EIO'}));}return original(...args);};syncBuiltinESMExports();}`,
  );
  await fs.writeFile(
    path.join(root, '.kodax', 'config.json'),
    JSON.stringify({ extensions: [extension] }),
  );

  return { root, sessionId, sessionFile, content, releaseFile, counterFile };
}

for (const phase of ['completed', 'running']) {
  test(`Host preserves exit protection for a ${phase} Run when its Session body cannot be read`, async (t) => {
    const { root, sessionId, sessionFile, content, releaseFile, counterFile } =
      await createHistoricalRun(t, phase);
    const runtime = await createOwnedHost({
      homeDir: root,
    });

    try {
      const preflight = await runtime.call('host.preflight');
      assert.equal(preflight.canStop, phase === 'completed');
      if (phase === 'running') {
        assert.ok(preflight.blockers.includes('active_runs'));
        assert.ok(preflight.blockers.includes('active_agent_turns'));
        assert.equal(preflight.activeAgentTurns[0]?.turnId, 'active-turn');
      }
      await assert.rejects(fs.access(counterFile), { code: 'ENOENT' });
      await assert.rejects(runtime.call('run.list', { sessionId }), { kodaxCode: 'internal' });
      assert.equal(await fs.readFile(counterFile, 'utf8'), 'body');
      await fs.writeFile(releaseFile, 'allow');
      const {
        items: [run],
      } = await runtime.call('run.list', { sessionId });
      assert.equal(run.id, 'historical-run');
      assert.equal(run.phase, phase === 'completed' ? 'completed' : 'unknown');
      assert.equal(await fs.readFile(sessionFile, 'utf8'), content);
      await fs.writeFile(sessionFile, '{broken\n');
      await assert.rejects(runtime.call('run.list', { sessionId }), { kodaxCode: 'internal' });
    } finally {
      await fs.writeFile(releaseFile, 'allow');
      await fs.writeFile(sessionFile, content);
      if (phase === 'running') {
        await assert.rejects(command(runtime, 'host.stop'), { kodaxCode: 'conflict' });
        await stopOwnedHost(runtime, { syntheticCrash: true });
      } else await stopOwnedHost(runtime);
    }
  });
}
