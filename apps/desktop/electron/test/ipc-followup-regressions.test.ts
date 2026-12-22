import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test, { type TestContext } from 'node:test';
import { build } from 'esbuild';
import type { ChannelOutput } from '@kodax-space/space-ipc-schema';

interface Fixture {
  channels: Record<string, (input: unknown, event?: unknown) => Promise<unknown>>;
  state: {
    failure: boolean;
    localStarts: number;
    removal: string;
    removed: number;
    refreshFailure: boolean;
    directory: string;
  };
}

/** Load the real IPC handlers, replacing their process owners with deterministic fixtures. */
async function loadFixture(
  t: TestContext,
  module: string,
  register: string,
  mocks: Record<string, string>,
): Promise<Fixture> {
  const directory = await mkdtemp(path.join(tmpdir(), 'space-ipc-followup-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const entry = fileURLToPath(new URL(`../ipc/${module}.ts`, import.meta.url));
  const output = path.join(directory, 'fixture.mjs');
  const shared = `export const channels={}; export const state={failure:true,localStarts:0,removal:'error',removed:0,refreshFailure:false,directory:${JSON.stringify(path.join(directory, 'installed'))}};`;
  await build({
    stdin: {
      contents: `import {${register}} from ${JSON.stringify(entry)};export{channels,state}from'fixture:state';${register}();`,
      resolveDir: directory,
    },
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile: output,
    // Bundle the real IPC schema because this fixture runs outside the workspace.
    logLevel: 'silent',
    plugins: [
      {
        name: 'owners',
        setup(builder) {
          builder.onResolve({ filter: /.*/ }, (args) =>
            args.path === 'fixture:state' || args.path in mocks
              ? { path: args.path, namespace: 'fixture' }
              : undefined,
          );
          builder.onLoad({ filter: /.*/, namespace: 'fixture' }, (args) => ({
            contents:
              args.path === 'fixture:state'
                ? shared
                : `import{channels,state}from'fixture:state';${mocks[args.path]}`,
            loader: 'js',
          }));
        },
      },
    ],
  });
  return import(pathToFileURL(output).href) as Promise<Fixture>;
}

const channelRegistration =
  'export const registerChannel=(name,handler)=>channels[name]=handler;export const registerChannelWithEvent=registerChannel;';

test('repo status and explicit warm use the execution Host cache, preserving uninitialized and warning facts', async (t) => {
  const fixture = await loadFixture(t, 'repointel', 'registerRepointelChannels', {
    './register.js': channelRegistration,
    '../kodax/repo-intel-gate.js': 'export const isRepoIntelEntitled=async()=>true;',
    '../kodax/sdk-extensions.js':
      'export const loadSpaceSdkCoding=async()=>{throw Error("must not probe Main")};',
    '../kodax/runtime-host-adapter.js':
      'export const runtimeHostAdapter={inspectRepoIntelligence:async(id,warm)=>{if(state.failure)throw Error("Host unavailable");if(id!=="session")throw Error("Session required");if(warm)state.localStarts++;return{runtimeId:"actual-host",sessionId:id,workspaceRoot:state.directory,configuredMode:"full",requestedMode:"full",effectiveEngine:"light",status:"limited",initialized:!!warm,warnings:["Worker fallback"]}}};',
  });
  fixture.state.failure = false;
  const status = (await fixture.channels['repointel.status']!({
    probe: true,
    sessionId: 'session',
    projectRoot: 'untrusted-project',
  })) as ChannelOutput<'repointel.status'>;
  assert.equal(status.effectiveEngine, 'light');
  assert.equal(status.warmSupported, true);
  assert.equal(status.initialized, false);
  assert.equal(status.runtimeId, 'actual-host');
  assert.equal(status.projectRoot, path.resolve(fixture.state.directory));
  assert.ok(status.diagnostics.some((item) => item.detail === 'Worker fallback'));
  assert.equal(fixture.state.localStarts, 0, 'inspection never initializes the cache');
  assert.deepEqual(
    await fixture.channels['repointel.prewarm']!({
      sessionId: 'session',
      projectRoot: 'untrusted',
    }),
    { started: true, runtimeId: 'actual-host' },
  );
  assert.equal(fixture.state.localStarts, 1);
  fixture.state.failure = true;
  const failed = (await fixture.channels['repointel.status']!({
    sessionId: 'session',
  })) as ChannelOutput<'repointel.status'>;
  assert.equal(failed.engineStatus, null);
  assert.ok(
    failed.diagnostics.some(
      (item) => item.status === 'blocked' && item.detail.includes('Host unavailable'),
    ),
  );
  assert.deepEqual(await fixture.channels['repointel.prewarm']!({ projectRoot: 'ignored' }), {
    started: false,
  });
});

test('repo status under the default auto mode reports git tools on and the semantic index as opt-in', async (t) => {
  const fixture = await loadFixture(t, 'repointel', 'registerRepointelChannels', {
    './register.js': channelRegistration,
    '../kodax/repo-intel-gate.js': 'export const isRepoIntelEntitled=async()=>true;',
    '../kodax/sdk-extensions.js':
      'export const loadSpaceSdkCoding=async()=>{throw Error("must not probe Main")};',
    '../kodax/runtime-host-adapter.js':
      'export const runtimeHostAdapter={inspectRepoIntelligence:async(id)=>({runtimeId:"actual-host",sessionId:id,workspaceRoot:state.directory,configuredMode:"auto",requestedMode:"off",effectiveEngine:"off",status:"ok",initialized:true,warnings:[]})};',
  });
  const status = (await fixture.channels['repointel.status']!({
    probe: false,
    sessionId: 'session',
  })) as ChannelOutput<'repointel.status'>;
  assert.equal(status.configuredMode, 'auto');
  assert.equal(status.warmSupported, false);
  assert.match(status.warmReason, /repo_overview, changed_scope, changed_diff/);
  assert.match(status.warmReason, /repoIntelligenceMode.*full.*light/);
  assert.doesNotMatch(status.warmReason, /disabled/);
});

test('permission.list preserves Host grant failures instead of presenting local rules as the whole list', async (t) => {
  const fixture = await loadFixture(t, 'permission', 'registerPermissionChannels', {
    './register.js': channelRegistration,
    '../permission/broker.js': 'export const permissionBroker={};',
    '../permission/registry.js':
      'export const permissionRegistry={load:async()=>{},list:()=>[{pattern:"local",createdAt:1}]};',
    '../kodax/runtime-host-adapter.js':
      'export const runtimeHostAdapter={listPermissionGrants:async()=>{throw Error("Host grant store failed")}};',
  });
  await assert.rejects(fixture.channels['permission.list']!({}), /Host grant store failed/);
});

test('external task start refuses a failed Host query but retains healthy local Reference routing', async (t) => {
  const fixture = await loadFixture(t, 'agent', 'registerAgentChannels', {
    './register.js': channelRegistration,
    './push.js': 'export const isRendererTarget=()=>true;',
    '../kodax/host.js': 'export const kodaxHost={get:()=>({projectRoot:"project"})};',
    '../kodax/external-agent-gateway.js':
      'export const externalAgentGateway={startTask:async()=>{state.localStarts++;return{taskId:"local"}}};',
    '../kodax/runtime-host-adapter.js':
      'export const runtimeHostAdapter={listRuntimeDispatchableAgents:async()=>{if(state.failure)throw Error("Host catalog failed");return[]}};',
    '../kodax/coder-admission.js':
      'export const runWithCoderAdmission=(_options,operation)=>operation();',
  });
  const start = () =>
    fixture.channels['agent.external.task.start']!(
      { sessionId: 's', agentId: 'reference', objective: 'task', readOnly: true },
      { sender: {} },
    );
  await assert.rejects(start, /Host catalog failed/);
  assert.equal(fixture.state.localStarts, 0);
  fixture.state.failure = false;
  assert.deepEqual(await start(), { taskId: 'local' });
  assert.equal(fixture.state.localStarts, 1);
});

test('bundle uninstall retains registration and files on removal conflict, I/O failure or Host reload failure', async (t) => {
  const fixture = await loadFixture(t, 'mcpb', 'registerMcpbChannels', {
    electron: 'export const BrowserWindow={};export const dialog={};export const Notification={};',
    './register.js': channelRegistration,
    './push.js': 'export const pushToRenderer=()=>{};',
    '../mcpb/installer.js': 'export const installMcpb=()=>{};export const readManifestOnly=()=>{};',
    '../mcpb/registry.js': `const entry=()=>({extensionId:'bundle',installDir:state.directory});export const readRegistry=async()=>({extensions:[entry()]});
      export const removeByExtensionId=async()=>{state.removed++;return{removed:true,installDir:state.directory}};
      export const removeEntryFromKodaxMcp=async()=>({kind:state.removal,message:'config locked'});
      export const isInsideExtractBase=p=>p===state.directory;export const toExternal=x=>x;
      export const addOrReplace=()=>{};export const buildExtensionFromManifest=()=>{};export const syncEntryToKodaxMcp=()=>{};export const getExtractBase=()=>state.directory;export const getTmpBase=getExtractBase;`,
    '../kodax/runtime-host-adapter.js':
      'export const runtimeHostAdapter={reloadRuntimeMcp:async()=>{if(state.refreshFailure)throw Error("Host reload failed")}};',
  });
  await mkdir(fixture.state.directory);
  const uninstall = () => fixture.channels['mcpb.uninstall']!({ extensionId: 'bundle' });
  await assert.rejects(uninstall, /config locked/);
  fixture.state.removal = 'skipped-changed';
  await assert.rejects(uninstall, /files have been preserved/);
  fixture.state.removal = 'removed';
  fixture.state.refreshFailure = true;
  await assert.rejects(uninstall, /Host reload failed/);
  assert.equal(fixture.state.removed, 0);
  assert.ok((await stat(fixture.state.directory)).isDirectory());
  fixture.state.removal = 'not-found';
  fixture.state.refreshFailure = false;
  assert.deepEqual(await uninstall(), { ok: true });
  assert.equal(fixture.state.removed, 1);
  await assert.rejects(stat(fixture.state.directory), { code: 'ENOENT' });
});

test('agent catalogs page after merging local and Host identities, including failed Markdown files', async (t) => {
  const fixture = await loadFixture(t, 'agent', 'registerAgentChannels', {
    './register.js': channelRegistration,
    './push.js': 'export const isRendererTarget=()=>true;',
    '../kodax/host.js': 'export const kodaxHost={};',
    '../kodax/external-agent-gateway.js':
      'export const externalAgentGateway={listRegistrations:async()=>[{agentId:"a1"},{agentId:"local"}],listDispatchable:async()=>[{descriptor:{agentId:"local"}}]};',
    '../kodax/runtime-host-adapter.js':
      'const rows=Array.from({length:256},(_,i)=>({agentId:"a"+i}));export const runtimeHostAdapter={listRuntimeAgentRegistrations:async()=>rows,listRuntimeDispatchableAgents:async()=>rows.map(descriptor=>({descriptor}))};',
    '../kodax/coder-admission.js':
      'export const runWithCoderAdmission=(_options,operation)=>operation();',
    '@kodax-ai/kodax/coding':
      'export const discoverMarkdownAgents=async()=>({agents:Array.from({length:257},(_,i)=>({name:"agent"+i,path:"path"+i,description:"item",source:"markdown:project"})),failed:[{path:"err",reason:"invalid"}]});',
  });
  for (const channel of [
    'agent.external.registration.list',
    'agent.external.dispatchable.list',
    'agent.discover',
  ]) {
    const list = async (cursor?: string) =>
      fixture.channels[channel]!(
        { projectRoot: 'root', readOnly: true, cursor },
        { sender: {} },
      ) as Promise<{
        nextCursor?: string;
        registrations?: unknown[];
        agents?: unknown[];
        failed?: unknown[];
      }>;
    const first = await list();
    assert.equal((first.registrations ?? first.agents)?.length, 256);
    assert.ok(first.nextCursor);
    const tail = await list(first.nextCursor);
    assert.equal(tail.nextCursor, undefined);
    if (channel === 'agent.discover') {
      assert.equal(tail.agents?.length, 1);
      assert.deepEqual(tail.failed, [{ path: 'err', reason: 'invalid' }]);
    } else if (channel === 'agent.external.registration.list')
      assert.deepEqual(tail.registrations, [{ agentId: 'local' }]);
    else assert.deepEqual(tail.agents, [{ descriptor: { agentId: 'local' } }]);
  }
});
