// Isolated installed-SDK shared-Host probe. No real account, session or owner is mutated.
// Host-ready, first history read and new-session observation are separate measurements.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { createOwnedHost, createSession, stopOwnedHost } from '../test/owned-runtime-fixture.mjs';
import { createSessionManager } from '@kodax-ai/kodax/session';

const fixture = await mkdtemp(path.join(os.tmpdir(), 'space-history-diagnostic-'));
const configHome = path.join(fixture, '.kodax');
const sessionsDir = path.join(configHome, 'sessions');
const previousHome = process.env.KODAX_HOME;
let runtime;
const report = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
try {
  assert.equal(
    process.argv.length,
    2,
    'This probe uses only the installed SDK; historical repair/version gates are separate.',
  );
  await mkdir(configHome, { recursive: true });
  process.env.KODAX_HOME = configHome;
  // Fixture preparation ends before the Host becomes the sole Session writer.
  const storage = createSessionManager({ sessionsDir, configHome }).storage;
  await storage.save('diagnostic_history', {
    title: 'Synthetic history',
    gitRoot: fixture,
    scope: 'user',
    tag: 'code',
    messages: Array.from({ length: 400 }, (_, index) => ({
      role: index % 2 ? 'assistant' : 'user',
      content: `Fixture ${index} ${'history '.repeat(400)}`,
    })),
  });
  const start = performance.now();
  runtime = await createOwnedHost({ homeDir: fixture });
  report({
    stage: 'host-ready',
    elapsedMs: Math.round(performance.now() - start),
    identity: runtime.handshake.host,
  });
  const historyStart = performance.now();
  const history = await runtime.call('history.read', { sessionId: 'diagnostic_history' });
  assert.ok(history.items.length > 0);
  report({
    stage: 'first-history',
    elapsedMs: Math.round(performance.now() - historyStart),
    items: history.items.length,
    synthetic: true,
  });
  const createStart = performance.now();
  const fresh = await createSession(runtime, fixture);
  let observed;
  const observation = await runtime.observeSession(fresh.id, {
    onView: (view) => {
      observed = view.session.id;
    },
  });
  observation.close();
  assert.equal(observed, fresh.id);
  report({ stage: 'new-session-observed', elapsedMs: Math.round(performance.now() - createStart) });
} finally {
  try {
    if (runtime) {
      await stopOwnedHost(runtime);
      report({ stage: 'shutdown', status: 'succeeded' });
    }
  } finally {
    if (previousHome === undefined) delete process.env.KODAX_HOME;
    else process.env.KODAX_HOME = previousHome;
    assert.equal(path.dirname(fixture), path.resolve(os.tmpdir()));
    await rm(fixture, { recursive: true, force: true });
  }
}
