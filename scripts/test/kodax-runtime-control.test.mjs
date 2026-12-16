import assert from 'node:assert/strict';
import { mkdtemp, mkdir, realpath, writeFile, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import contract from '@kodax-ai/kodax/protocol/contract.json' with { type: 'json' };
import {
  createOwnedHost,
  stopOwnedHost,
  createSession,
  startTool,
  waitForRun,
  command,
} from './owned-runtime-fixture.mjs';

const gateExtension = `import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
const marker = name => fileURLToPath(new URL(name, import.meta.url));
export default function activate(api) {
 api.registerTool({name:'space_control_gate',description:'Offline owner cancellation gate',
 sideEffect:'readonly',toClassifierInput:()=>'',input_schema:{type:'object',properties:{}},
 handler:async(_input,context)=>new Promise((resolve,reject)=>{
  if(!context.abortSignal) return reject(new Error('missing owner AbortSignal'));
  const finish=value=>{clearInterval(timer);context.abortSignal.removeEventListener('abort',onAbort);resolve(value);};
  const onAbort=()=>{fs.writeFileSync(marker('aborted'),'aborted');finish('[Cancelled] Operation cancelled by user');};
  const timer=setInterval(()=>{if(fs.existsSync(marker('release')))finish('done');},20);
  context.abortSignal.addEventListener('abort',onAbort,{once:true});
  fs.writeFileSync(marker('entered'),'entered');
  if(context.abortSignal.aborted)onAbort();
 })});
}`;

async function waitForGate(workspace) {
  // The deadline only bounds a Host that never reaches the tool, so it leaves room for a
  // loaded runner.
  const deadline = Date.now() + 30_000;
  while (true) {
    try {
      const marker = await readFile(path.join(workspace, 'entered'), 'utf8');
      if (marker === 'entered') return;
      // The other process can expose the newly created file before writing its bytes.
      assert.equal(marker, '', 'unexpected fixture gate marker');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    assert.ok(Date.now() < deadline, 'actual Host did not enter fixture tool');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function fixture(t, extensionSource) {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'space-sdk-control-'));
  // SDK protected writes reject 8.3-style segments and CI runner temp dirs are
  // short paths (C:\Users\RUNNER~1\...), so hand the SDK the resolved long path.
  const root = await realpath(temp);
  const workspace = path.join(root, 'workspace');
  await mkdir(workspace);
  if (extensionSource) {
    const extension = path.join(workspace, 'command.mjs');
    await writeFile(extension, extensionSource);
    await mkdir(path.join(root, 'home', '.kodax'), { recursive: true });
    await writeFile(
      path.join(root, 'home', '.kodax', 'config.json'),
      JSON.stringify({ extensions: [extension] }),
    );
  }
  const runtime = await createOwnedHost({
    homeDir: path.join(root, 'home'),
  });
  t.after(async () => {
    if (extensionSource === gateExtension)
      await writeFile(path.join(workspace, 'release'), 'release');
    await stopOwnedHost(runtime);
    assert.equal(path.dirname(root), await realpath(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('space-sdk-control-'));
    await rm(temp, { recursive: true, force: true, maxRetries: 3 });
  });
  const session = await createSession(runtime, workspace, { permissionMode: 'full-access' });
  return { runtime, sessionId: session.id, workspace };
}

test('the installed SDK starts a local owner Host matching its published protocol', async (t) => {
  const { runtime } = await fixture(t);
  const { handshake } = runtime;
  assert.equal(handshake.role, 'owner');
  assert.equal(handshake.protocol, contract.protocol);
  assert.equal(handshake.revision, contract.revision);

  // Same-package release check only. A running Host from another install may offer less.
  const { roles, roleRefusals } = contract.access;
  const expected = Object.entries(contract.methods)
    .filter(
      ([name, spec]) => roles.owner.includes(spec.plane) && !roleRefusals.owner.includes(name),
    )
    .map(([name]) => name);
  assert.deepEqual(new Set(handshake.methods), new Set(expected));
});

test(
  'published Stop preserves queued input and replay leaves a later Run running',
  // Same budget as the other published-Host suites: a stall on the Windows runner once ran out
  // of the former 20 s, and a hang is still reported, only later.
  { timeout: 60_000 },
  async (t) => {
    const { runtime, sessionId, workspace } = await fixture(t, gateExtension);
    const start = ({ name, input }) => startTool(runtime, sessionId, name, input);
    const active = await start({ name: 'space_control_gate', input: {} });
    await waitForGate(workspace);
    const { input: queued } = await command(runtime, 'input.submit', {
      sessionId,
      text: 'This queued input must never start.',
      delivery: 'after_turn',
    });
    assert.equal(queued.state, 'queued');
    const request = { sessionId, ifRunId: active.id, requestId: 'stop-fixture' };
    await command(runtime, 'session.cancel', request);
    assert.equal((await waitForRun(runtime, active.id)).outcome?.status, 'interrupted');
    const { input } = await runtime.call('input.get', { sessionId, inputId: queued.id });
    assert.equal(input.state, 'queued');
    assert.equal(input.runId, undefined);
    await command(runtime, 'input.withdraw', { sessionId, inputId: input.id });
    const later = path.join(workspace, 'later.txt');
    const next = await start({ name: 'write', input: { path: later, content: 'survives' } });
    await command(runtime, 'session.cancel', request);
    assert.equal((await waitForRun(runtime, next.id)).outcome?.status, 'completed');
    assert.equal(await readFile(later, 'utf8'), 'survives');
  },
);

test('published managed extension command receives its Run scope and joins nested tool effects', async (t) => {
  const { runtime, sessionId, workspace } = await fixture(
    t,
    `export default function activate(api) {
    api.registerCommand({ name: 'space-inspect', description: 'Offline command',
      handler: async (args) => {
        const scope = api.getExecutionScope();
        if (!scope) throw new Error('missing execution scope');
        await scope.invokeTool('write', { path: args[0], content: scope.sessionId + ':' + scope.runId });
        return { success: true, message: 'effect completed' };
      }
    });
  }`,
  );
  const target = path.join(workspace, 'effect.txt');
  const run = await startTool(runtime, sessionId, 'extension_command__space-inspect', {
    args: [target],
  });
  const result = await waitForRun(runtime, run.id);
  assert.equal(result.outcome?.status, 'completed', JSON.stringify(result));
  assert.equal(await readFile(target, 'utf8'), `${sessionId}:${run.id}`);
});

test(
  'published owner rejects a fresh Stop bound to a terminal Run without cancelling its successor',
  { timeout: 60_000 },
  async (t) => {
    const { runtime, sessionId, workspace } = await fixture(t, gateExtension);
    const first = await startTool(runtime, sessionId, 'write', {
      path: path.join(workspace, 'first.txt'),
      content: 'done',
    });
    assert.equal((await waitForRun(runtime, first.id)).outcome?.status, 'completed');
    const next = await startTool(runtime, sessionId, 'space_control_gate', {});
    await waitForGate(workspace);
    await assert.rejects(
      command(runtime, 'session.cancel', {
        sessionId,
        ifRunId: first.id,
        requestId: 'never-accepted-before',
      }),
      { kodaxCode: 'conflict', retryable: false },
    );
    await writeFile(path.join(workspace, 'release'), 'release');
    assert.equal((await waitForRun(runtime, next.id)).outcome?.status, 'completed');
    await assert.rejects(readFile(path.join(workspace, 'aborted')), { code: 'ENOENT' });
  },
);
