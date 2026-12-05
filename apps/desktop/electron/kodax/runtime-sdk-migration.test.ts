import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import path from 'node:path';
import os from 'node:os';
import type { KodaXHostClient } from '@kodax-ai/kodax/client';
import {
  RuntimeHostAdapter,
  assertSpaceRuntimeSdkRequiredCapabilities,
} from './runtime-host-adapter.js';
import type { HostView } from './runtime/host-transcript.js';
import { readHostImage } from './runtime/host-image.js';
import { RuntimeClientIdentityStore } from './runtime/runtime-client-identity.js';
import { settleRuntimeClientExit } from './runtime/runtime-client-exit.js';
import { RuntimeInputAuthorizationStore } from './runtime/runtime-input-authorization-store.js';
import { getKodaxDir } from './data-paths.js';

test('Space accepts the installed unified SDK capability contract', async () => {
  const sdk = await import('@kodax-ai/kodax/client');
  assert.doesNotThrow(() => assertSpaceRuntimeSdkRequiredCapabilities(sdk));
});

for (const revokeQueuedLease of [false, true])
  test(
    `Space retains input identity across Main reconstruction (queued lease revoked=${revokeQueuedLease})`,
    { timeout: 60_000 },
    async () => {
      const homeDir = await mkdtemp(path.join(os.tmpdir(), 'space-product-input-'));
      const projectRoot = path.join(homeDir, 'project');
      await mkdir(projectRoot);
      let release!: () => void;
      let entered!: () => void;
      const hold = new Promise<void>((resolve) => {
        release = resolve;
      });
      const held = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const wire = createServer(async (request, response) => {
        let body = '';
        for await (const chunk of request) body += String(chunk);
        assert.equal(request.headers.authorization, 'Bearer offline-fixture');
        if (body.includes('HOLD_SPACE_INPUT')) {
          entered();
          await hold;
        }
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        response.end(
          'data: ' +
            JSON.stringify({
              id: 'fixture',
              object: 'chat.completion.chunk',
              model: 'fixture',
              choices: [
                { index: 0, delta: { content: 'Offline Space reply' }, finish_reason: 'stop' },
              ],
            }) +
            '\n\ndata: [DONE]\n\n',
        );
      });
      await new Promise<void>((resolve) => wire.listen(0, '127.0.0.1', resolve));
      const address = wire.address();
      assert.ok(address && typeof address !== 'string');
      const clientSdk = await import('@kodax-ai/kodax/client');
      const startupStages: string[] = [];
      const secrets = new Map<string, string>();
      const identityStore = new RuntimeClientIdentityStore(
        path.join(homeDir, '.kodax', 'space', 'identity.json'),
        undefined,
        undefined,
        {
          read: async (account) => secrets.get(account),
          write: async (account, secret) => {
            secrets.set(account, secret);
          },
        },
      );
      let extraProvider = false;
      let hostClient: KodaXHostClient<'local'> | undefined;
      let dropNextExitAck = false;
      const inputCredentialLeases = new Map<string, string>();
      const pushed: { channel: string; payload: unknown }[] = [];
      const createAdapter = () =>
        new RuntimeHostAdapter({
          push: (channel, payload) => {
            pushed.push({ channel, payload });
          },
          profileRoot: path.join(homeDir, '.kodax'),
          runtimeHomeDir: homeDir,
          identityStore,
          inputAuthorizationStore: new RuntimeInputAuthorizationStore(
            path.join(homeDir, '.kodax', 'space', 'input-authorizations'),
          ),
          credentialResolver: async () => 'offline-fixture',
          credentialProvidersResolver: async () => (extraProvider ? ['openai'] : []),
          hostClientFactory: async ({ autoStart: _autoStart, signal: _signal, ...options }) => {
            const client = await clientSdk.ensureKodaXHostClient({
              ...options,
              homeDir,
              onStartupProgress: (progress) => {
                startupStages.push(progress.stage);
                options.onStartupProgress?.(progress);
              },
            });
            await client.call('provider.custom.upsert', {
              requestId: randomUUID(),
              provider: {
                name: 'space-offline',
                protocol: 'openai',
                model: 'fixture',
                apiKeyEnv: 'SPACE_NO_AMBIENT_TEST_KEY',
                imageInput: true,
                baseUrl: `http://127.0.0.1:${address.port}/v1`,
              },
            });
            const call = client.call.bind(client);
            client.call = (async (method: string, params?: Record<string, unknown>) => {
              const leases = params?.leases as { credential?: string } | undefined;
              if (method === 'input.submit' && leases?.credential) {
                inputCredentialLeases.set(params!.requestId as string, leases.credential);
              }
              if (method === 'client.exit.request' && dropNextExitAck) {
                dropNextExitAck = false;
                await call(method as never, params as never);
                throw new Error('Exit acknowledgement lost after Host acceptance.');
              }
              return call(method as never, params as never);
            }) as typeof client.call;
            hostClient = client;
            return client;
          },
        });
      let adapter = createAdapter();
      try {
        await adapter.initialize();
        assert.ok(startupStages.includes('checking'));
        assert.ok(startupStages.includes('connecting'));
        assert.equal(startupStages.at(-1), 'ready');
        const { items: skills } = await hostClient!.call('skill.list', { projectRoot });
        assert.ok(skills.some((skill) => skill.name === 'visual-review'));
        assert.equal('verifierLog' in (await hostClient!.call('config.get')).effective.entries, false);
        const sessionId = await adapter.createSession(
          {
            projectRoot,
            surface: 'code',
            ephemeral: false,
          },
          'agent',
        );
        const initialMode = await adapter.readWorkMode(sessionId);
        assert.equal(
          initialMode.workMode,
          'agent',
          'new drafts receive the requested default before their first input',
        );
        await adapter.updateWorkMode({
          sessionId,
          workMode: 'coding',
          expectedRevision: initialMode.revision,
        });
        await adapter.updateSessionSettings(sessionId, {
          provider: 'space-offline',
          model: 'fixture',
          permissionMode: 'full-access',
        });
        assert.equal(
          (await hostClient!.call('session.list', { projectRoot })).items.length,
          0,
          'unsubmitted Coder drafts and their settings must not appear in persisted history',
        );
        assert.equal(
          (await hostClient!.call('session.get', { sessionId })).session.id,
          sessionId,
          'the unsubmitted draft remains observable through the Host',
        );
        assert.deepEqual(await adapter.readProductHistory(sessionId), {
          outcome: 'ready',
          page: null,
        });
        const input = {
          sessionId,
          inputId: 'stable-space-input',
          prompt: 'Offline query',
          options: { provider: 'space-offline', agentMode: 'sa' as const },
        };
        const handle = await adapter.startManagedRun(input);
        assert.equal((await handle.result).phase, 'completed');
        const updatedPolicy = await adapter.updateWorkflowPolicy({
          maxConcurrency: 5,
          maxAgents: 12,
          tokenBudget: 0,
        });
        assert.deepEqual(updatedPolicy, { maxConcurrency: 5, maxAgents: 12, tokenBudget: 0 });
        assert.deepEqual(await adapter.readWorkflowPolicy(), updatedPolicy);
        const history = await adapter.readProductHistory(sessionId);
        assert.equal(history.outcome, 'ready');
        assert.ok(history.outcome === 'ready' && history.page);
        const page = history.page;
        assert.deepEqual(
          page.items
            .filter((item) => item.type === 'user')
            .map((item) => [item.inputId, item.text]),
          [['stable-space-input', 'Offline query']],
        );
        const statistics = await adapter.readSessionStatistics(sessionId);
        assert.ok(statistics.physicalRequestCount >= 1);
        assert.ok(statistics.requestsWithoutUsage >= 1, 'missing Provider usage stays explicit');
        const requests = await adapter.readSessionExecutionFacts({ sessionId, kind: 'requests' });
        assert.ok(
          requests.items.some(
            (item) => item.target.kind === 'run' && item.target.runId === handle.runId,
          ),
        );
        const manual = await adapter.startManagedRun({
          sessionId,
          inputId: 'space-manual-input',
          prompt: 'Space manual',
          options: { toolInvocation: { name: 'space_manual', input: { topic: 'overview' } } },
        });
        assert.equal((await manual.result).phase, 'completed');
        const manualView = await readCurrentView(hostClient!, sessionId);
        assert.ok(
          manualView.items.some(
            (item) =>
              item.runId === manual.runId &&
              item.type === 'tool' &&
              item.text.includes('KodaX Space'),
          ),
        );
        await verifyRuntimePngAttachment(hostClient!, adapter, sessionId, projectRoot);
        await verifyRuntimeUserImage(adapter, sessionId);
        const active = await adapter.startManagedRun({
          ...input,
          inputId: 'active-space-input',
          prompt: 'HOLD_SPACE_INPUT',
        });
        void active.result.catch(() => undefined); // Cleanup may detach after an earlier assertion fails.
        await held;
        const steering = await adapter.submitInput({
          sessionId,
          afterRunId: active.runId,
          inputId: 'steer-space-input',
          delivery: 'interrupt',
          input: { type: 'text', text: 'Steer this Run' },
        });
        assert.equal(steering.accepted, true);
        assert.equal(steering.runId, active.runId);
        extraProvider = true; // The queued input owns a different captured lease from the active Run.
        const queued = await adapter.submitInput({
          sessionId,
          afterRunId: active.runId,
          inputId: 'queued-space-input',
          delivery: 'after_turn',
          input: { type: 'text', text: 'Queued query' },
        });
        assert.equal(queued.accepted, true);
        assert.equal(queued.inputId, 'queued-space-input');
        assert.equal(queued.runId, undefined, 'queue acceptance must not invent a future Run');
        // The Host's view shows the accepted input on its next push, not inside the accept reply.
        const showsQueued = (
          snapshot: Awaited<ReturnType<typeof adapter.readSessionLiveSnapshot>>,
        ) => snapshot.queuedInputs.some((item) => item.inputId === 'queued-space-input');
        let live = await adapter.readSessionLiveSnapshot(sessionId);
        for (let wait = 0; wait < 100 && !showsQueued(live); wait += 1) {
          await new Promise<void>((resolve) => setTimeout(resolve, 50));
          live = await adapter.readSessionLiveSnapshot(sessionId);
        }
        assert.ok(
          showsQueued(live),
          JSON.stringify({
            queue: (await readCurrentView(hostClient!, sessionId)).queue,
            live: live.queuedInputs,
            active: live.activeRun,
            acceptance: queued,
          }),
        );
        if (revokeQueuedLease) {
          const leaseId = inputCredentialLeases.get('queued-space-input');
          assert.ok(leaseId, 'the queued input names its credential lease');
          await hostClient!.call('lease.revoke', {
            requestId: 'revoke-queued-lease',
            kind: 'credential',
            leaseId,
          });
        }
        await adapter.close();
        extraProvider = true;
        adapter = createAdapter();
        await adapter.initialize(undefined, false);
        if (!revokeQueuedLease) {
          const duplicate = await adapter.startManagedRun(input);
          assert.equal(
            duplicate.runId,
            handle.runId,
            'reattachment must not submit an accepted input again',
          );
          assert.equal((await duplicate.result).phase, 'completed');
          const restoredSteer = await adapter.submitInput({
            sessionId,
            afterRunId: active.runId,
            inputId: 'reattached-steer',
            delivery: 'interrupt',
            input: { type: 'text', text: 'Continue with the captured authority' },
          });
          assert.ok(restoredSteer.accepted);
          assert.equal(
            restoredSteer.runId,
            active.runId,
            'original allowlist survives Main reconstruction',
          );
        } else await adapter.readSessionProductView(sessionId);
        release();
        assert.equal(
          (await hostClient!.call('run.wait', { runId: active.runId, timeoutMs: 30_000 })).run
            .phase,
          'completed',
          'an expired queued lease must not prevent the unrelated active Run from recovering',
        );
        const queuedDeadline = Date.now() + 5_000;
        let queuedRun;
        let queuedFact = (
          await hostClient!.call('input.get', { sessionId, inputId: 'queued-space-input' })
        ).input;
        do {
          queuedFact = (
            await hostClient!.call('input.get', { sessionId, inputId: 'queued-space-input' })
          ).input;
          queuedRun = queuedFact?.runId
            ? (await hostClient!.call('run.get', { runId: queuedFact.runId })).run
            : undefined;
          if (
            revokeQueuedLease
              ? queuedFact?.state === 'queued' && !queuedRun
              : queuedRun?.phase === 'completed'
          )
            break;
          await new Promise((resolve) => setTimeout(resolve, 50));
        } while (Date.now() < queuedDeadline);
        assert.equal(
          revokeQueuedLease ? queuedFact?.state : queuedRun?.phase,
          revokeQueuedLease ? 'queued' : 'completed',
          `queued authority must not be regenerated or resubmitted: ${JSON.stringify({ queuedFact, queuedRun })}`,
        );
        assert.equal(
          (await hostClient!.call('history.read', { sessionId })).items.filter(
            (item) => item.type === 'user' && item.inputIds?.includes('queued-space-input'),
          ).length,
          revokeQueuedLease ? 0 : 1,
        );
        if (revokeQueuedLease) {
          assert.equal(
            queuedFact?.runId,
            undefined,
            'revoked queue never acquires replacement authority',
          );
          const original = await adapter.withdrawProductInput({
            sessionId,
            inputId: 'queued-space-input',
          });
          assert.equal(original.text, 'Queued query');
          assert.equal(
            (await hostClient!.call('input.get', { sessionId, inputId: 'queued-space-input' }))
              .input?.state,
            'withdrawn',
            'only the explicit user take-back removes a blocked intent',
          );
        }
        const peerInfo = {
          name: 'space-peer-fixture',
          version: '0.0.0-test',
          instanceId: 'peer-stable-fixture',
          instanceSecret: 'peer-stable-secret-fixture-0123456789',
        };
        const peer = await clientSdk.ensureKodaXHostClient({
          homeDir,
          client: peerInfo,
        });
        try {
          const oldIdentity = await identityStore.openInstance({
            name: 'Space',
            version: 'fixture',
          });
          dropNextExitAck = true;
          await assert.rejects(adapter.stopDaemonForCompleteExit(), /recovery relaunch required/);
          await adapter.close(); // Simulate the Main process dying before its lost ACK can be handled.
          assert.equal(
            (await identityStore.openInstance({ name: 'Space', version: 'fixture' })).instanceId,
            oldIdentity.instanceId,
            'response loss delays Main identity rotation until offline evidence',
          );
          const peerObservation = await peer.observeSession(sessionId, {
            onView: (view) => {
              assert.equal(view.session.id, sessionId, 'Space exit protects an online peer');
            },
          });
          peerObservation.close();
          let recovered = await adapter.resumePendingRuntimeExitSettlement();
          const recoveryDeadline = Date.now() + 15_000;
          while (recovered.status === 'blocked' && Date.now() < recoveryDeadline) {
            await new Promise((resolve) => setTimeout(resolve, 100));
            recovered = await adapter.resumePendingRuntimeExitSettlement();
          }
          assert.equal(recovered.status, 'recovered', JSON.stringify(recovered));
          const nextIdentity = await identityStore.openInstance({
            name: 'Space',
            version: 'fixture',
          });
          assert.notEqual(
            nextIdentity.instanceId,
            oldIdentity.instanceId,
            'exit-fenced identity must not start new work',
          );
          assert.equal(
            await identityStore.openExitRecovery({ name: 'Space', version: 'fixture' }),
            undefined,
          );
        } finally {
          const lastExit = await settleRuntimeClientExit({
            configHome: path.join(homeDir, '.kodax'),
            homeDir,
            client: peer,
            clientInfo: peerInfo,
          });
          assert.equal(lastExit.status, 'clean', JSON.stringify(lastExit));
          assert.equal(
            lastExit.receipt?.host.state,
            'succeeded',
            'last peer proves exact Host exit',
          );
          peer.close();
          await peer.closed;
        }
      } catch (error) {
        throw new Error(
          `${error instanceof Error ? error.message : String(error)}; host ${JSON.stringify(adapter.snapshot())}`,
          { cause: error },
        );
      } finally {
        release();
        await adapter.close();
        await new Promise<void>((resolve, reject) =>
          wire.close((error) => (error ? reject(error) : resolve())),
        );
      }
    },
  );

async function readCurrentView(
  client: KodaXHostClient<'local'>,
  sessionId: string,
): Promise<HostView> {
  let view: HostView | undefined;
  const observation = await client.observeSession(sessionId, {
    onView: (current) => {
      view = current;
    },
  });
  observation.close();
  assert.ok(view, 'Host delivers the current Session view');
  return view;
}

async function verifyRuntimePngAttachment(
  client: KodaXHostClient<'local'>,
  adapter: RuntimeHostAdapter,
  sessionId: string,
  projectRoot: string,
): Promise<void> {
  const bytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64',
  );
  const imagePath = path.join(projectRoot, 'host-evidence.png');
  await writeFile(imagePath, bytes);
  const handle = await adapter.startManagedRun({
    sessionId,
    inputId: 'space-png-evidence',
    prompt: 'Read current PNG evidence',
    options: { toolInvocation: { name: 'read', input: { path: imagePath } } },
  });
  assert.equal((await handle.result).phase, 'completed');
  const view = await readCurrentView(client, sessionId);
  const expectedImageSha256 = createHash('sha256').update(bytes).digest('hex');
  const item = view.items.find(
    (candidate) =>
      candidate.runId === handle.runId &&
      candidate.attachments?.some((attachment) => attachment.blobId !== undefined),
  );
  assert.ok(item, 'the actual tool result must retain its pinned PNG attachment');
  const blobId = item.attachments?.find((attachment) => attachment.blobId !== undefined)?.blobId;
  assert.ok(blobId);
  const image = await readHostImage(
    (id, cursor) =>
      client.call('blob.read', {
        sessionId,
        blobId: id,
        ...(cursor !== undefined ? { cursor } : {}),
      }),
    blobId,
  );
  assert.equal(image.mediaType, 'image/png');
  assert.equal(createHash('sha256').update(image.bytes).digest('hex'), expectedImageSha256);
  assert.deepEqual(Buffer.from(image.bytes), bytes);
}

/** KodaX 0.7.97-beta.5+ pins input images into `<sessions>/.media`; Space must still show them. */
async function verifyRuntimeUserImage(
  adapter: RuntimeHostAdapter,
  sessionId: string,
): Promise<void> {
  const bytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64',
  );
  const dir = path.join(getKodaxDir(), 'space', 'session-attachments', sessionId);
  await mkdir(dir, { recursive: true });
  const imagePath = path.join(dir, 'pasted.png');
  await writeFile(imagePath, bytes);
  const handle = await adapter.startManagedRun({
    sessionId,
    inputId: 'space-user-image',
    prompt: 'Describe this image',
    input: [
      { type: 'text', text: 'Describe this image' },
      { type: 'image', path: imagePath, mediaType: 'image/png' },
    ],
  });
  const result = await handle.result;
  assert.equal(result.phase, 'completed', JSON.stringify(result));
  const history = await adapter.readProductHistory(sessionId);
  assert.ok(history.outcome === 'ready' && history.page);
  const item = history.page.items.find((candidate) => candidate.inputId === 'space-user-image');
  const shown = JSON.stringify({ text: item?.text, imageAttachments: item?.imageAttachments });
  assert.equal(item?.text, 'Describe this image', shown);
  assert.equal(item?.imageAttachments?.length, 1, shown);
  assert.equal(item?.imageAttachments?.[0]?.status, 'available', shown);
}
