import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  createOwnedHost,
  stopOwnedHost,
  createSession,
  startTool,
  command,
  waitForRun,
} from './owned-runtime-fixture.mjs';

const repository = fileURLToPath(new URL('../../', import.meta.url));

async function fixture(t) {
  // rc.3's daemon write policy refuses a workspace that contains the
  // daemon's protected native text state root, which lives under the
  // daemon home. Keep the workspace a sibling of homeDir instead of
  // pointing both at the same directory.
  const scratch = path.join(repository, 'scratch');
  await mkdir(scratch, { recursive: true });
  const root = await realpath(await mkdtemp(path.join(scratch, 'space-daemon-control-')));
  const workspace = path.join(root, 'workspace');
  await mkdir(workspace);
  const runtime = await createOwnedHost({ homeDir: path.join(root, 'home') });
  t.after(async () => {
    await stopOwnedHost(runtime);
    assert.equal(path.dirname(root), await realpath(scratch));
    assert.ok(path.basename(root).startsWith('space-daemon-control-'));
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const session = await createSession(runtime, workspace, { permissionMode: 'full-access' });
  const start = ({ name, input }) => startTool(runtime, session.id, name, input);
  return { runtime, workspace, sessionId: session.id, start };
}

async function waitForFile(file) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    try {
      return await readFile(file, 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out waiting for tool execution: ${path.basename(file)}`);
}

test(
  'published daemon executes explicit tools and cancels only the accepted Session frontier',
  { timeout: 90000 },
  async (t) => {
    const { runtime, workspace, sessionId, start } = await fixture(t);
    const firstFile = path.join(workspace, 'first.txt');
    const first = await start({
      name: 'write',
      input: { path: firstFile, content: 'explicit tool completed' },
    });
    const firstResult = await waitForRun(runtime, first.id);
    assert.equal(firstResult.outcome?.status, 'completed', JSON.stringify(firstResult));
    assert.equal(await readFile(firstFile, 'utf8'), 'explicit tool completed');

    const gateScript = path.join(workspace, 'gate.cjs');
    await writeFile(
      gateScript,
      "require('node:fs').writeFileSync(process.argv[2], 'running'); setTimeout(() => {}, Number(process.argv[3]));\n",
    );
    const launchGate = (marker, delay) =>
      start({
        name: 'bash',
        input: { command: `"${process.execPath}" "${gateScript}" "${marker}" ${delay}` },
      });
    const marker = path.join(workspace, 'active.txt');
    const active = await launchGate(marker, 30000);
    await waitForFile(marker);
    const { input: queued } = await command(runtime, 'input.submit', {
      sessionId,
      text: 'This queued input must never start.',
      delivery: 'after_turn',
    });
    assert.equal(queued.state, 'queued');
    const request = { sessionId, ifRunId: active.id, requestId: 'accepted-frontier' };
    await command(runtime, 'session.cancel', request);
    assert.equal((await waitForRun(runtime, active.id)).outcome?.status, 'interrupted');
    const { input } = await runtime.call('input.get', { sessionId, inputId: queued.id });
    assert.equal(input.state, 'queued');
    assert.equal(input.runId, undefined);
    await command(runtime, 'input.withdraw', { sessionId, inputId: input.id });

    const successorMarker = path.join(workspace, 'successor.txt');
    const successor = await launchGate(successorMarker, 2000);
    await waitForFile(successorMarker);
    await command(runtime, 'session.cancel', request);
    await assert.rejects(
      command(runtime, 'session.cancel', { ...request, requestId: 'never-accepted' }),
      (error) => {
        assert.equal(error.kodaxCode, 'conflict');
        assert.equal(error.retryable, false);
        return true;
      },
    );
    assert.equal((await waitForRun(runtime, successor.id)).outcome?.status, 'completed');
  },
);
