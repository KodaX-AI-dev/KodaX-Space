import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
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
} from '@kodax-space/space-ipc-schema';
import { kodaxHost } from '../kodax/host.js';
import { SpaceExtensionStore } from '../space-extensions/store.js';
import { registerSpaceExtensionChannels } from './space-extensions.js';
import { setRendererTarget } from './push.js';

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

test('only the scoped session can inspect active, applicable commands and see verified sources', async (t) => {
  const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'space-status-'));
  const { sessionId } = kodaxHost.createSession({ projectRoot, provider: 'test', model: 'test' });
  const scope = { projectRoot, sessionId, surface: 'code' };
  const sender = Object.assign(new EventEmitter(), {
    id: 752,
    mainFrame: { url: 'app://space/index.html' },
    isDestroyed: () => false,
  }) as WebContents;
  setRendererTarget(() => sender);
  t.after(async () => {
    setRendererTarget(() => null);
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
      sender.emit('destroyed');
    },
  );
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
});
