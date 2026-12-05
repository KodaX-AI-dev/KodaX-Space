// Session setters tests — FEATURE_008
//
// 验证：
//   - host.setReasoningMode / setProvider 修改字段而不重启 session

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { kodaxHost } from '../kodax/host.js';
import { getBuiltin } from '../providers/catalog.js';
import { setRendererTarget } from '../ipc/push.js';
import { permissionBroker } from '../permission/broker.js';
import {
  SessionRuntimeStore,
  setSessionRuntimeStoreForTesting,
} from '../kodax/session-runtime-store.js';

const captured: Array<{ channel: string; payload: unknown }> = [];

beforeEach(async () => {
  captured.length = 0;
  await kodaxHost.disposeAll();
  setRendererTarget(
    () =>
      ({
        send: (channel: string, payload: unknown) => {
          captured.push({ channel, payload });
          if (channel === 'permission.request') {
            const p = payload as { reqId: string };
            setImmediate(() => permissionBroker.resolve(p.reqId, 'allow_once'));
          }
        },
        isDestroyed: () => false,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any,
  );
});

afterEach(async () => {
  setSessionRuntimeStoreForTesting(null);
  await kodaxHost.disposeAll();
  setRendererTarget(() => null);
});

test('setReasoningMode updates field; returns true', () => {
  const { sessionId } = kodaxHost.createSession({ projectRoot: '/r', provider: 'anthropic' });
  assert.equal(kodaxHost.get(sessionId)?.reasoningMode, 'auto');
  assert.equal(kodaxHost.setReasoningMode(sessionId, 'deep'), true);
  assert.equal(kodaxHost.get(sessionId)?.reasoningMode, 'deep');
});

test('setReasoningMode returns false for unknown session', () => {
  assert.equal(kodaxHost.setReasoningMode('no-such-session', 'deep'), false);
});

test('setProvider updates field; returns true', () => {
  const { sessionId } = kodaxHost.createSession({ projectRoot: '/r', provider: 'anthropic' });
  assert.equal(kodaxHost.get(sessionId)?.provider, 'anthropic');
  assert.equal(kodaxHost.setProvider(sessionId, 'anthropic'), true);
  assert.equal(kodaxHost.get(sessionId)?.provider, 'anthropic');
});

test('setProvider replaces a stale override with the new provider default model', () => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: '/r',
    provider: 'openai',
    model: 'gpt-5.3-codex',
  });
  assert.equal(kodaxHost.setProvider(sessionId, 'anthropic'), true);
  assert.equal(kodaxHost.get(sessionId)?.model, getBuiltin('anthropic')?.defaultModel);
});

test('setProvider preserves a model override when the provider is unchanged', () => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: '/r',
    provider: 'openai',
    model: 'gpt-5.3-codex',
  });
  assert.equal(kodaxHost.setProvider(sessionId, 'openai'), true);
  assert.equal(kodaxHost.get(sessionId)?.model, 'gpt-5.3-codex');
});

test('setModel retains inheritance when an override is cleared', () => {
  const { sessionId } = kodaxHost.createSession({
    projectRoot: '/r',
    provider: 'anthropic',
    model: 'claude-opus-4-7',
  });
  assert.equal(kodaxHost.setModel(sessionId, undefined), true);
  assert.equal(kodaxHost.get(sessionId)?.model, undefined);
});

test('setProvider returns false for unknown session', () => {
  assert.equal(kodaxHost.setProvider('no-such', 'openai'), false);
});

test('runtime mutations serialize and a failed write rolls back only its own change', async () => {
  let releaseFirstWrite: (() => void) | undefined;
  let signalFirstWrite: (() => void) | undefined;
  const firstWriteEntered = new Promise<void>((resolve) => {
    signalFirstWrite = resolve;
  });
  const firstWriteGate = new Promise<void>((resolve) => {
    releaseFirstWrite = resolve;
  });
  let writes = 0;

  class ControlledRuntimeStore extends SessionRuntimeStore {
    override async set(): Promise<boolean> {
      writes += 1;
      if (writes === 1) {
        signalFirstWrite?.();
        await firstWriteGate;
        return false;
      }
      return true;
    }
  }

  setSessionRuntimeStoreForTesting(new ControlledRuntimeStore('/unused'));
  const { sessionId } = kodaxHost.createSession({ projectRoot: '/r', provider: 'anthropic' });
  const first = kodaxHost.commitRuntimeMutation(sessionId, () =>
    kodaxHost.setPermissionMode(sessionId, 'plan'),
  );
  await firstWriteEntered;
  const second = kodaxHost.commitRuntimeMutation(sessionId, () =>
    kodaxHost.setReasoningMode(sessionId, 'deep'),
  );

  releaseFirstWrite?.();

  assert.equal(await first, 'persist-failed');
  assert.equal(await second, 'ok');
  assert.equal(kodaxHost.get(sessionId)?.permissionMode, 'accept-edits');
  assert.equal(kodaxHost.get(sessionId)?.reasoningMode, 'deep');
  assert.equal(writes, 2);
});
