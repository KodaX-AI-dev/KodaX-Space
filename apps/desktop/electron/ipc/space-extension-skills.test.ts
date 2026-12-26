import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire, Module } from 'node:module';
import { test } from 'node:test';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import {
  spaceExtensionsSkillStatusChannel,
  spaceExtensionsPrepareSkillChannel,
  spaceExtensionsDiscardSkillChannel,
  spaceExtensionsSendSkillChannel,
  invokeChannels,
  type IpcResult,
} from '@kodax-space/space-ipc-schema';

const require = createRequire(import.meta.url);
const electronModule = new Module(require.resolve('electron'));
require.cache[electronModule.id] = electronModule;
electronModule.loaded = true;
type Invoke = (event: IpcMainInvokeEvent, input: unknown) => Promise<IpcResult<unknown>>;
const ipc = new Map<string, Invoke>();
const app = { isPackaged: true };
electronModule.exports = {
  app,
  ipcMain: { handle: (name: string, handler: Invoke) => ipc.set(name, handler) },
};
const { kodaxHost } = await import('../kodax/host.js');
const { runtimeHostAdapter } = await import('../kodax/runtime-host-adapter.js');
const { reserveSkillOperation } = await import('../kodax/skill-receipts.js');
const { setSessionStoreImpl } = await import('../kodax/session-store.js');
const { SpaceExtensionStore } = await import('../space-extensions/store.js');
const { registerSpaceExtensionChannels } = await import('./space-extensions.js');
const { setRendererTarget } = await import('./push.js');

const target = { kind: 'skill', provider: 'org.finance', key: 'Expense-query' };
const exact = { ...target, origin: 'extension' };
const expiresAt = Date.now() + 60_000;
const resolved = {
  target: exact,
  provenance: { origin: 'extension', provider: target.provider, verification: 'verified' },
  revision: 'sha256:' + 'a'.repeat(64),
  eligibility: { explicit: true, model: false },
  path: 'private',
};
const ready = { state: 'ready', scope: 'session', resolved, evidence: 'secret', expiresAt };

function receiptClient(sessionId: string, id: string) {
  const calls: unknown[] = [];
  const handshake = {
    protocol: 'kodax/2',
    revision: 9,
    methods: ['skill.resolve', 'input.submit', 'input.get'],
  };
  const state = { state: 'connected', draining: false, handshake };
  const client = {
    handshake,
    onConnectionChange(listener: (next: typeof state) => void) {
      listener(state);
      return () => {};
    },
    async call(method: string, params: unknown) {
      calls.push({ method, params });
      if (method === 'skill.resolve') return ready;
      return { input: { id, sessionId, state: 'submitted', runId: 'run_1' } };
    },
  };
  return { client, state, calls };
}

test('only the scoped session can inspect active, applicable commands and see verified sources', async (t) => {
  const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'space-status-'));
  const { sessionId } = kodaxHost.createSession({ projectRoot, provider: 'test', model: 'test' });
  const scope = { projectRoot, sessionId, surface: 'code' };
  let readFailure = false;
  setSessionStoreImpl({
    listSessions: async () => [],
    loadSession: async () => {
      if (readFailure) throw new Error('Session storage unreadable');
      return null;
    },
    deleteSession: async () => ({ ok: true }),
    watchSessions: () => ({ close() {} }),
  });
  const sender = Object.assign(new EventEmitter(), {
    id: 752,
    mainFrame: { url: 'app://space/index.html' },
    isDestroyed: () => false,
  }) as WebContents;
  setRendererTarget(() => sender);
  t.after(async () => {
    setRendererTarget(() => null);
    setSessionStoreImpl(null);
    await kodaxHost.disposeAll();
    await fs.rm(projectRoot, { recursive: true, force: true });
  });
  const store = new SpaceExtensionStore(path.join(projectRoot, 'ext'));
  const archive = path.join(projectRoot, 'test.space-extension');
  const id = 'org.finance.actions';
  const command = {
    title: 'Expense',
    action: { type: 'composer.prepareSkill', text: 'query', target },
  };
  const zip = new JSZip().file(
    'manifest.json',
    JSON.stringify({
      formatVersion: 1,
      hostApiVersion: 6,
      id,
      name: 'Finance',
      version: '1.0.0',
      requiredHostCapabilities: ['spaceUiQuickActionsV1', 'spaceSkillDraftV1'],
      commands: [
        { ...command, id: 'one' },
        { ...command, id: 'two' },
        { ...command, id: 'other', surfaces: ['partner'] },
      ],
      contributes: {
        commandPalette: [{ command: 'one' }, { command: 'two' }, { command: 'other' }],
      },
    }),
  );
  await fs.writeFile(archive, await zip.generateAsync({ type: 'nodebuffer' }));
  const installed = await store.install(archive);
  assert.ok('extension' in installed);
  const requests: unknown[] = [];
  let signalStart!: () => void;
  let release!: (value: unknown) => void;
  const started = new Promise<void>((resolve) => {
    signalStart = resolve;
  });
  const delayed = new Promise<unknown>((resolve) => {
    release = resolve;
  });
  let result: unknown = ready;
  let connection = {};
  const handlers = new Map<
    string,
    (input: unknown, event: IpcMainInvokeEvent) => Promise<unknown>
  >();
  registerSpaceExtensionChannels(
    ((channel: string, handler: (input: unknown, event: IpcMainInvokeEvent) => Promise<unknown>) =>
      handlers.set(channel, handler)) as never,
    {
      store,
      skillHost: {
        get connection() {
          return connection;
        },
        submit: async () => assert.fail('no admission'),
        resolve: async (request) => {
          requests.push(request);
          if (result === delayed) signalStart();
          if (result instanceof Error) throw result;
          return result;
        },
      },
    },
  );
  const check = async (input = scope) => {
    const output = await handlers.get(spaceExtensionsSkillStatusChannel.name)!(input, {
      sender,
      senderFrame: sender.mainFrame,
    } as IpcMainInvokeEvent);
    return spaceExtensionsSkillStatusChannel.output.parse(output).bindings;
  };
  assert.deepEqual(await check(), []);
  await store.setEnabled(id, true);
  for (const patch of [
    { projectRoot: os.tmpdir() },
    { surface: 'partner' },
    { sessionId: 'unloaded' },
  ]) {
    await assert.rejects(check({ ...scope, ...patch }), /scope/);
  }
  assert.deepEqual(requests, []);
  assert.deepEqual(
    await check(),
    ['one', 'two'].map((commandId) => ({
      installationId: installed.extension.installationId,
      commandId,
      status: { state: 'ready', target, expiresAt },
    })),
  );
  assert.deepEqual(requests, [{ sessionId, target: exact }]);
  // A packaged client must use the verified Host, including receipt-only draining.
  registerSpaceExtensionChannels(undefined, { store });
  await t.test(
    'packaged IPC distinguishes missing capability from temporary loss and draining',
    async (t) => {
      const event = { sender, senderFrame: sender.mainFrame } as IpcMainInvokeEvent;
      const operationId = crypto.randomUUID();
      const { client, state, calls } = receiptClient(sessionId, operationId);
      t.mock.method(runtimeHostAdapter, 'readyClient', () => client);
      const prepare = ipc.get('space.extensions.prepareSkill')!;
      const input = {
        ...scope,
        installationId: installed.extension.installationId,
        commandId: 'one',
      };
      state.state = 'reconnecting';
      assert.deepEqual(await prepare(event, input), { ok: true, data: { state: 'unavailable' } });
      state.state = 'connected';
      client.handshake.methods = ['input.get'];
      assert.deepEqual(await prepare(event, input), { ok: true, data: { state: 'unsupported' } });
      assert.deepEqual(calls, []);
      client.handshake.methods = ['skill.resolve', 'input.submit', 'input.get'];
      const prepared = await prepare(event, input);
      assert.ok(prepared.ok);
      const draft = spaceExtensionsPrepareSkillChannel.output.parse(prepared.data);
      assert.equal(draft.state, 'ready');
      calls.length = 0;
      state.draining = true;
      assert.deepEqual(await prepare(event, input), { ok: true, data: { state: 'unavailable' } });
      const send = ipc.get('space.extensions.sendSkill')!;
      const request = {
        ...scope,
        operationId,
        draftId: draft.draftId,
        text: 'query',
      };
      assert.deepEqual(await send(event, request), {
        ok: true,
        data: { state: 'rejected', reason: 'unavailable' },
      });
      assert.deepEqual(calls, []);
    },
  );
  await t.test(
    'draining IPC confirms only a locally pending Skill on the verified connection',
    async (t) => {
      const event = { sender, senderFrame: sender.mainFrame } as IpcMainInvokeEvent;
      const query = { ...scope, surface: 'code' as const, operationId: crypto.randomUUID() };
      const unknown = { state: 'unknown' };
      assert.deepEqual(await reserveSkillOperation(query, 'pending'), unknown);
      const recover = ipc.get('space.extensions.recoverSkill')!;
      const { client, state, calls } = receiptClient(sessionId, query.operationId);
      state.draining = true;
      t.mock.method(runtimeHostAdapter, 'readyClient', () => client);
      const check = () => recover(event, query);
      const unresolved = { ok: true, data: unknown };
      client.handshake.revision = 8;
      assert.deepEqual(await check(), unresolved);
      client.handshake.revision = 9;
      client.handshake.methods.pop();
      assert.deepEqual(await check(), unresolved);
      client.handshake.methods = ['input.get'];
      state.handshake = { ...client.handshake };
      assert.deepEqual(await check(), unresolved);
      state.handshake = client.handshake;
      state.state = 'reconnecting';
      assert.deepEqual(await check(), unresolved);
      state.state = 'connected';
      assert.deepEqual(
        await recover(event, { ...query, operationId: crypto.randomUUID() }),
        unresolved,
      );
      assert.equal((await recover(event, { ...query, surface: 'partner' })).ok, false);
      assert.deepEqual(calls, []);
      const accepted = { ok: true, data: { state: 'accepted', runId: 'run_1' } };
      assert.deepEqual(await check(), accepted);
      assert.deepEqual(await check(), accepted);
      assert.deepEqual(calls, [
        { method: 'input.get', params: { sessionId, inputId: query.operationId } },
      ]);
    },
  );
  await t.test(
    'recovery checks the original scope and never probes arbitrary Host inputs',
    async () => {
      const channel = 'space.extensions.recoverSkill';
      const recover = handlers.get(channel);
      assert.ok(recover);
      const event = { sender, senderFrame: sender.mainFrame } as IpcMainInvokeEvent;
      const input = { ...scope, operationId: crypto.randomUUID() };
      const schema = invokeChannels[channel].input;
      assert.deepEqual(schema.parse(input), input);
      for (const patch of [{ operationId: 'a/b' }, { runId: 'run' }, { text: 'replay' }])
        assert.equal(schema.safeParse({ ...input, ...patch }).success, false);
      await assert.rejects(recover(input, { ...event, senderFrame: null }), /main frame/);
      await assert.rejects(recover({ ...input, surface: 'partner' }, event), /scope/);
      assert.deepEqual(await recover(input, event), { state: 'unknown' });
    },
  );
  await t.test(
    'preparation checks the frame and installed declaration, then releases a private reference',
    async () => {
      const input = {
        ...scope,
        installationId: installed.extension.installationId,
        commandId: 'one',
      };
      const event = { sender, senderFrame: sender.mainFrame } as IpcMainInvokeEvent;
      const prepare = handlers.get(spaceExtensionsPrepareSkillChannel.name);
      const discard = handlers.get(spaceExtensionsDiscardSkillChannel.name);
      assert.ok(prepare && discard);
      for (const extra of [
        { target },
        { evidence: 'forged' },
        { text: '/review' },
        { policy: 'allow' },
      ])
        assert.equal(
          spaceExtensionsPrepareSkillChannel.input.safeParse({ ...input, ...extra }).success,
          false,
        );
      await assert.rejects(prepare(input, { ...event, senderFrame: null }), /main frame/);
      await assert.rejects(prepare({ ...input, surface: 'partner' }, event), /scope/);
      for (const patch of [{ installationId: crypto.randomUUID() }, { commandId: 'other' }]) {
        assert.deepEqual(await prepare({ ...input, ...patch }, event), { state: 'unavailable' });
      }
      result = { ...ready, state: 'policy_blocked' };
      assert.deepEqual(await prepare(input, event), { state: 'blocked' });
      result = ready;
      const output = spaceExtensionsPrepareSkillChannel.output.parse(await prepare(input, event));
      assert.equal(output.state, 'ready');
      const { draftId } = output;
      assert.equal(typeof draftId, 'string');
      assert.deepEqual(output, {
        state: 'ready',
        draftId,
        target,
        expiresAt,
        text: 'query',
        unsavedSession: true,
        extensionId: id,
        extensionName: 'Finance',
      });
      assert.deepEqual(requests, Array(3).fill({ sessionId, target: exact }));
      await assert.rejects(
        discard({ ...scope, draftId }, { ...event, senderFrame: null }),
        /main frame/,
      );
      assert.deepEqual(await discard({ ...scope, draftId }, event), { discarded: true });
      assert.deepEqual(await discard({ ...scope, draftId }, event), { discarded: false });
      const draft = spaceExtensionsPrepareSkillChannel.output.parse(await prepare(input, event));
      assert.equal(draft.state, 'ready');
      await store.setEnabled(id, false);
      await store.setEnabled(id, true);
      assert.deepEqual(await discard({ ...scope, draftId: draft.draftId }, event), {
        discarded: false,
      });
    },
  );
  await t.test(
    'only the preparing frame and scope may send, and a disable wins before handoff',
    async () => {
      const prepare = handlers.get(spaceExtensionsPrepareSkillChannel.name)!;
      const send = handlers.get(spaceExtensionsSendSkillChannel.name);
      assert.ok(send);
      const event = { sender, senderFrame: sender.mainFrame } as IpcMainInvokeEvent;
      const input = {
        ...scope,
        installationId: installed.extension.installationId,
        commandId: 'one',
      };
      const draft = spaceExtensionsPrepareSkillChannel.output.parse(await prepare(input, event));
      assert.equal(draft.state, 'ready');
      const request = {
        ...scope,
        draftId: draft.draftId,
        text: '!audit',
        operationId: crypto.randomUUID(),
      };
      await assert.rejects(send(request, { ...event, senderFrame: null }), /main frame/);
      await assert.rejects(send({ ...request, surface: 'partner' }, event), /scope/);
      const disable = store.setEnabled(id, false);
      const rejected = { state: 'rejected', reason: 'stale' };
      assert.deepEqual(await send(request, event), rejected);
      await disable;
      const recover = handlers.get('space.extensions.recoverSkill')!;
      const query = { ...scope, operationId: request.operationId };
      assert.deepEqual(await recover(query, event), rejected);
      await store.setEnabled(id, true);
      assert.deepEqual(await send(request, event), rejected);
      assert.deepEqual(
        await send({ ...request, operationId: crypto.randomUUID() }, event),
        rejected,
      );
      await assert.rejects(send({ ...request, text: 'changed' }, event), /different request/);
      const restricted = spaceExtensionsPrepareSkillChannel.output.parse(
        await prepare(input, event),
      );
      assert.equal(restricted.state, 'ready');
      assert.ok(kodaxHost.setPermissionMode(sessionId, 'plan'));
      const operationId = crypto.randomUUID();
      assert.deepEqual(
        await send({ ...request, operationId, draftId: restricted.draftId }, event),
        { state: 'rejected', reason: 'denied' },
      );
      assert.deepEqual(await recover({ ...scope, operationId }, event), {
        state: 'rejected',
        reason: 'denied',
      });
      assert.ok(kodaxHost.setPermissionMode(sessionId, 'accept-edits'));
      assert.deepEqual(
        await send(
          { ...request, operationId: crypto.randomUUID(), draftId: restricted.draftId },
          event,
        ),
        rejected,
      );
    },
  );
  await t.test('reconnecting to the same Host invalidates unexpired evidence', async () => {
    const event = { sender, senderFrame: sender.mainFrame } as IpcMainInvokeEvent;
    const input = {
      ...scope,
      installationId: installed.extension.installationId,
      commandId: 'one',
    };
    const prepare = handlers.get(spaceExtensionsPrepareSkillChannel.name)!;
    const send = handlers.get(spaceExtensionsSendSkillChannel.name)!;
    const draft = spaceExtensionsPrepareSkillChannel.output.parse(await prepare(input, event));
    assert.equal(draft.state, 'ready');
    connection = {};
    const query = { ...scope, operationId: crypto.randomUUID() };
    const refused = { state: 'rejected', reason: 'stale' };
    assert.deepEqual(
      await send({ ...query, draftId: draft.draftId, text: 'audit' }, event),
      refused,
    );
    connection = {};
    assert.deepEqual(await handlers.get('space.extensions.recoverSkill')!(query, event), refused);
  });
  await t.test('switching sessions or primary windows revokes the original draft', async () => {
    const other = kodaxHost.createSession({ projectRoot, provider: 'test', model: 'test' });
    const window = Object.assign(new EventEmitter(), {
      id: 753,
      mainFrame: { url: 'app://space/index.html' },
      isDestroyed: () => false,
    }) as WebContents;
    const event = { sender, senderFrame: sender.mainFrame } as IpcMainInvokeEvent;
    const prepare = handlers.get(spaceExtensionsPrepareSkillChannel.name)!;
    const discard = handlers.get(spaceExtensionsDiscardSkillChannel.name)!;
    const input = {
      ...scope,
      installationId: installed.extension.installationId,
      commandId: 'one',
    };
    const fresh = async () => {
      const draft = spaceExtensionsPrepareSkillChannel.output.parse(await prepare(input, event));
      assert.equal(draft.state, 'ready');
      return { ...scope, draftId: draft.draftId };
    };
    const first = await fresh();
    await check({ ...scope, sessionId: other.sessionId });
    await check();
    assert.deepEqual(await discard(first, event), { discarded: false });
    const second = await fresh();
    setRendererTarget(() => window);
    const next = { sender: window, senderFrame: window.mainFrame } as IpcMainInvokeEvent;
    assert.deepEqual(await discard(second, next), { discarded: false });
    await handlers.get(spaceExtensionsSkillStatusChannel.name)!(scope, next);
    setRendererTarget(() => sender);
    assert.deepEqual(await discard(second, event), { discarded: false });
    const third = await fresh();
    sender.emit('did-navigate');
    assert.deepEqual(await discard(third, event), { discarded: false });
    const fourth = await fresh();
    sender.emit('destroyed');
    assert.deepEqual(await discard(fourth, event), { discarded: false });
  });
  for (const [response, state] of [
    [{ ...ready, state: 'not_found' }, 'missing'],
    [{ ...ready, state: 'ambiguous' }, 'ambiguous'],
    [{ ...ready, state: 'policy_blocked' }, 'blocked'],
    [{ ...ready, state: 'invocation_not_allowed' }, 'blocked'],
    [{ ...ready, state: 'unsupported_in_scope' }, 'blocked'],
    [{ ...ready, scope: 'project' }, 'needs-context'],
    [
      { ...ready, resolved: { ...resolved, eligibility: { explicit: false, model: true } } },
      'blocked',
    ],
    [
      { ...ready, resolved: { ...resolved, target: { ...exact, key: 'expense-query' } } },
      'unverified',
    ],
    [
      { ...ready, resolved: { ...resolved, provenance: { verification: 'local_unverified' } } },
      'unverified',
    ],
    [{ ...ready, resolved: { ...resolved, revision: '' } }, 'unverified'],
    [{ ...ready, expiresAt: Date.now() - 1000 }, 'unavailable'],
    [{ ...ready, evidence: '' }, 'unavailable'],
    [{ ...ready, state: 'unavailable' }, 'unavailable'],
    [new Error('private denial'), 'unavailable'],
    [null, 'unavailable'],
  ] as const) {
    result = response;
    assert.deepEqual(
      (await check()).map((row) => row.status),
      [{ state }, { state }],
    );
  }
  result = delayed;
  const pending = check();
  await started;
  await store.setEnabled(id, false);
  await store.setEnabled(id, true);
  release(ready);
  assert.deepEqual(await pending, []);

  await t.test(
    'old references survive unrelated installs but not replacement or removal',
    async () => {
      result = ready;
      const event = { sender, senderFrame: sender.mainFrame } as IpcMainInvokeEvent;
      const prepare = handlers.get(spaceExtensionsPrepareSkillChannel.name)!;
      const discard = handlers.get(spaceExtensionsDiscardSkillChannel.name)!;
      const fresh = async (installationId: string) => {
        const input = { ...scope, installationId, commandId: 'one' };
        const draft = spaceExtensionsPrepareSkillChannel.output.parse(await prepare(input, event));
        assert.equal(draft.state, 'ready');
        return { ...scope, draftId: draft.draftId };
      };
      const oldId = installed.extension.installationId!;
      const original = await fresh(oldId);
      const other = path.join(projectRoot, 'other.space-extension');
      const manifest = await zip.file('manifest.json')!.async('string');
      const unrelated = new JSZip().file(
        'manifest.json',
        manifest.replace(id, 'org.finance.other'),
      );
      await fs.writeFile(other, await unrelated.generateAsync({ type: 'nodebuffer' }));
      await store.install(other);
      assert.deepEqual(await discard(original, event), { discarded: true });
      const replaced = await fresh(oldId);
      const inspection = await store.inspectArchive(archive);
      const updated = await store.install(archive, {
        replaceConfirmation: {
          expectedArchiveSha256: inspection.archiveSha256,
          expectedInstallationId: oldId,
          expectedInstalledAt: installed.extension.installedAt,
          expectedVersion: '1.0.0',
        },
      });
      assert.ok('extension' in updated);
      await store.setEnabled(id, true);
      assert.deepEqual(await discard(replaced, event), { discarded: false });
      const removed = await fresh(updated.extension.installationId!);
      await store.uninstall(id);
      assert.deepEqual(await discard(removed, event), { discarded: false });
    },
  );
  await t.test(
    'only the original scope can recover a refusal after an empty session vanishes',
    async () => {
      const event = { sender, senderFrame: sender.mainFrame } as IpcMainInvokeEvent;
      const query = { ...scope, operationId: crypto.randomUUID() };
      const send = handlers.get(spaceExtensionsSendSkillChannel.name)!;
      const recover = handlers.get('space.extensions.recoverSkill')!;
      const request = { ...query, draftId: crypto.randomUUID(), text: 'expired' };
      const refusal = { state: 'rejected', reason: 'stale' };
      assert.ok(await kodaxHost.persistRuntime(sessionId));
      assert.deepEqual(await send(request, event), refusal);
      sender.emit('destroyed');
      await kodaxHost.disposeAll();
      assert.deepEqual(await recover(query, event), refusal);
      await assert.rejects(recover({ ...query, surface: 'partner' }, event));
      await assert.rejects(recover({ ...query, projectRoot: os.tmpdir() }, event));
      await assert.rejects(send(request, event), /scope/);
    },
  );
  await t.test(
    'after session removal only the original receipt survives, never text or send',
    async () => {
      const { sessionId } = kodaxHost.createSession({
        projectRoot,
        provider: 'test',
        model: 'test',
      });
      const event = { sender, senderFrame: sender.mainFrame } as IpcMainInvokeEvent;
      const query = { ...scope, sessionId, operationId: crypto.randomUUID() };
      const request = { ...query, draftId: crypto.randomUUID(), text: 'expired' };
      const send = handlers.get('space.extensions.sendSkill')!;
      const recover = handlers.get('space.extensions.recoverSkill')!;
      const refusal = { state: 'rejected', reason: 'stale' };
      assert.deepEqual(await send(request, event), refusal);
      await kodaxHost.disposeAll();
      readFailure = true;
      await assert.rejects(recover(query, event), /unreadable/);
      readFailure = false;
      const text = handlers.get('space.extensions.recoverSkillText')!;
      assert.deepEqual(await text({ sessionId }, event), { allowed: false });
      assert.deepEqual(await recover(query, event), refusal);
      await assert.rejects(recover({ ...query, surface: 'partner' }, event));
      await assert.rejects(recover({ ...query, operationId: crypto.randomUUID() }, event));
      await assert.rejects(send(request, event), /scope/);
    },
  );
});

test('v7 homeSections and applicationMenus Skill commands resolve with surface intersection and preserve receipts after disable or uninstall', async (t) => {
  const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'space-v7-skill-'));
  const codeSession = kodaxHost.createSession({ projectRoot, provider: 'test', model: 'test' });
  const partnerSession = kodaxHost.createSession({
    projectRoot,
    provider: 'test',
    model: 'test',
    surface: 'partner',
  });
  const codeScope = { projectRoot, sessionId: codeSession.sessionId, surface: 'code' as const };
  const partnerScope = {
    projectRoot,
    sessionId: partnerSession.sessionId,
    surface: 'partner' as const,
  };
  setSessionStoreImpl({
    listSessions: async () => [],
    loadSession: async () => null,
    deleteSession: async () => ({ ok: true }),
    watchSessions: () => ({ close() {} }),
  });
  const sender = Object.assign(new EventEmitter(), {
    id: 754,
    mainFrame: { url: 'app://space/index.html' },
    isDestroyed: () => false,
  }) as WebContents;
  setRendererTarget(() => sender);
  t.after(async () => {
    setRendererTarget(() => null);
    setSessionStoreImpl(null);
    await kodaxHost.disposeAll();
    await fs.rm(projectRoot, { recursive: true, force: true });
  });

  const store = new SpaceExtensionStore(path.join(projectRoot, 'ext'));
  const archive = path.join(projectRoot, 'v7-finance.space-extension');
  const id = 'org.finance.v7-home-menu';
  const v7Manifest = {
    formatVersion: 1,
    hostApiVersion: 7,
    id,
    name: 'Finance V7',
    version: '1.0.0',
    requiredHostCapabilities: [
      'spaceUiQuickActionsV1',
      'spaceHomeV1',
      'spaceApplicationMenuV1',
      'spaceSkillDraftV1',
    ],
    commands: [
      {
        id: 'tmpl-note',
        title: 'Insert Expense Note',
        action: { type: 'composer.insertText', text: 'Expense summary:\n' },
      },
      {
        id: 'home-code-skill',
        title: 'Home Code Skill',
        surfaces: ['code'],
        action: { type: 'composer.prepareSkill', text: 'audit code', target },
      },
      {
        id: 'menu-both-skill',
        title: 'Menu Both Skill',
        action: { type: 'composer.prepareSkill', text: 'audit both', target },
      },
      {
        id: 'partner-card-skill',
        title: 'Partner Card Skill',
        surfaces: ['partner'],
        action: { type: 'composer.prepareSkill', text: 'audit partner', target },
      },
      {
        id: 'section-surface-mismatch',
        title: 'Section Restricted Skill',
        action: { type: 'composer.prepareSkill', text: 'partner section only', target },
      },
    ],
    contributes: {
      homeSections: [
        {
          id: 'code-cards',
          title: 'Code Cards',
          surfaces: ['code'],
          commands: ['tmpl-note', 'home-code-skill'],
        },
        {
          id: 'partner-cards',
          title: 'Partner Cards',
          surfaces: ['partner'],
          commands: ['partner-card-skill', 'section-surface-mismatch'],
        },
      ],
      applicationMenus: [
        {
          id: 'finance-menu',
          title: 'Finance',
          commands: ['tmpl-note', 'menu-both-skill'],
        },
      ],
    },
  };
  const zip = new JSZip().file('manifest.json', JSON.stringify(v7Manifest));
  await fs.writeFile(archive, await zip.generateAsync({ type: 'nodebuffer' }));
  const installed = await store.install(archive);
  assert.ok('extension' in installed);
  assert.equal(installed.extension.skillBindings?.length, 1);
  assert.deepEqual(installed.extension.skillBindings?.[0]?.commandIds, [
    'home-code-skill',
    'menu-both-skill',
    'partner-card-skill',
    'section-surface-mismatch',
  ]);
  await store.setEnabled(id, true);

  const handlers = new Map<
    string,
    (input: unknown, event: IpcMainInvokeEvent) => Promise<unknown>
  >();
  const connection = {};
  registerSpaceExtensionChannels(
    ((channel: string, handler: (input: unknown, event: IpcMainInvokeEvent) => Promise<unknown>) =>
      handlers.set(channel, handler)) as never,
    {
      store,
      skillHost: {
        connection,
        submit: async () => assert.fail('submit must not run during status/prepare'),
        resolve: async () => ready,
      },
    },
  );
  const event = { sender, senderFrame: sender.mainFrame } as IpcMainInvokeEvent;
  const skillStatus = handlers.get(spaceExtensionsSkillStatusChannel.name)!;
  const prepare = handlers.get(spaceExtensionsPrepareSkillChannel.name)!;
  const send = handlers.get(spaceExtensionsSendSkillChannel.name)!;
  const recover = handlers.get('space.extensions.recoverSkill')!;

  // Code surface sees only home-code-skill + menu-both-skill (not partner-only or template)
  const codeStatus = spaceExtensionsSkillStatusChannel.output.parse(
    await skillStatus(codeScope, event),
  );
  assert.deepEqual(
    codeStatus.bindings.map((b) => b.commandId),
    ['home-code-skill', 'menu-both-skill'],
  );

  // Partner surface sees menu-both-skill + partner-card-skill + section-surface-mismatch
  const partnerStatus = spaceExtensionsSkillStatusChannel.output.parse(
    await skillStatus(partnerScope, event),
  );
  assert.deepEqual(
    partnerStatus.bindings.map((b) => b.commandId),
    ['menu-both-skill', 'partner-card-skill', 'section-surface-mismatch'],
  );

  // Prepare succeeds for v7 homeSections & applicationMenus commands on matching surface
  const instId = installed.extension.installationId;
  const codeHomeDraft = spaceExtensionsPrepareSkillChannel.output.parse(
    await prepare({ ...codeScope, installationId: instId, commandId: 'home-code-skill' }, event),
  );
  assert.equal(codeHomeDraft.state, 'ready');
  assert.equal(codeHomeDraft.extensionId, id);
  assert.equal(codeHomeDraft.text, 'audit code');

  const codeMenuDraft = spaceExtensionsPrepareSkillChannel.output.parse(
    await prepare({ ...codeScope, installationId: instId, commandId: 'menu-both-skill' }, event),
  );
  assert.equal(codeMenuDraft.state, 'ready');
  assert.equal(codeMenuDraft.text, 'audit both');

  // Surface-mismatched commands fail closed with unavailable
  assert.deepEqual(
    await prepare({ ...codeScope, installationId: instId, commandId: 'partner-card-skill' }, event),
    { state: 'unavailable' },
  );
  assert.deepEqual(
    await prepare(
      { ...codeScope, installationId: instId, commandId: 'section-surface-mismatch' },
      event,
    ),
    { state: 'unavailable' },
  );
  // Template command is never accepted by prepareSkill
  assert.deepEqual(
    await prepare({ ...codeScope, installationId: instId, commandId: 'tmpl-note' }, event),
    { state: 'unavailable' },
  );

  // Record a pending/accepted receipt for this session, then disable & uninstall the v7 pack:
  // 1) Unsubmitted prepared draft is revoked as stale (zero fallback)
  // 2) Previously recorded F156 receipt remains intact and queryable in the original session (US24)
  const opId = crypto.randomUUID();
  assert.deepEqual(
    await reserveSkillOperation({ ...codeScope, operationId: opId }, 'v7-op-fp'),
    { state: 'unknown' },
  );
  const { client } = receiptClient(codeSession.sessionId, opId);
  t.mock.method(runtimeHostAdapter, 'readyClient', () => client);

  await store.setEnabled(id, false);
  assert.deepEqual(
    await send(
      {
        ...codeScope,
        draftId: codeMenuDraft.draftId,
        text: 'audit both',
        operationId: crypto.randomUUID(),
      },
      event,
    ),
    { state: 'rejected', reason: 'stale' },
  );
  assert.deepEqual(await recover({ ...codeScope, operationId: opId }, event), {
    state: 'accepted',
    runId: 'run_1',
  });

  await store.uninstall(id);
  assert.deepEqual(await recover({ ...codeScope, operationId: opId }, event), {
    state: 'accepted',
    runId: 'run_1',
  });
});
