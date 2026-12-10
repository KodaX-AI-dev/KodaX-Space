import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  command,
  createOwnedHost,
  stopOwnedHost,
  createSession,
  fixtureCredential,
  waitForRun,
} from './owned-runtime-fixture.mjs';
import { createProviderHttpFixture, saveFixtureProvider } from './provider-http-fixture.mjs';

async function createRecoveryFixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'space-sdk-recovery-'));
  const providerName = 'space-recovery-input';
  const keyName = 'SPACE_RECOVERY_FIXTURE_KEY';
  const requests = [];
  let failStream = true;
  const connection = await createProviderHttpFixture(t, {
    name: providerName,
    keyName,
    stream: async (messages, _tools, _system, _reasoning, streamOptions) => {
      requests.push(structuredClone(messages));
      if (failStream) {
        streamOptions.onTextDelta('UNSAVED_PROGRESS: script drafted, render still pending.');
        throw Object.assign(new TypeError('offline interrupted stream'), {
          code: 'ERR_INVALID_ARG_TYPE',
        });
      }
      return {
        textBlocks: [{ type: 'text', text: 'Resumed normally.' }],
        thinkingBlocks: [],
        toolBlocks: [],
      };
    },
  });
  await saveFixtureProvider(path.join(root, 'home'), connection);

  let runtime;
  t.after(async () => {
    try {
      await stopOwnedHost(runtime);
    } finally {
      assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
      assert.ok(path.basename(root).startsWith('space-sdk-recovery-'));
      await fs.rm(root, { recursive: true, force: true, maxRetries: 3 });
    }
  });
  const workspace = path.join(root, 'workspace');
  await fs.mkdir(workspace);
  runtime = await createOwnedHost({ homeDir: path.join(root, 'home') });
  const leases = await fixtureCredential(runtime, providerName);
  const session = await createSession(runtime, workspace, { provider: providerName });
  return {
    runtime,
    session,
    requests,
    leases,
    resumeProvider: () => {
      failStream = false;
    },
  };
}

// The v2 Host selects the execution engine for Session input.
test('published Host resumes journal replies in requests without rewriting history', async (t) => {
  const { runtime, session, requests, leases, resumeProvider } = await createRecoveryFixture(t);
  const start = async (text) => {
    const { input } = await command(runtime, 'input.submit', {
      sessionId: session.id,
      text,
      leases,
    });
    return waitForRun(runtime, input.runId);
  };
  const interrupted = await start('Draft the script');
  assert.equal(interrupted.outcome?.status, 'failed', JSON.stringify(interrupted));
  const resumeIndex = requests.length;
  resumeProvider();
  const resumed = await start('Continue');
  assert.equal(resumed.outcome?.status, 'completed');
  assert.ok(requests.length > resumeIndex);
  const request = JSON.stringify(requests[resumeIndex]);
  assert.equal(request.split('=== Interrupted Run Recovery ===').length - 1, 1);
  assert.match(request, /UNSAVED_PROGRESS/);
  assert.match(request, /unconfirmed/);
  assert.match(request, /not a request from the user/);
  assert.match(request, new RegExp(interrupted.id));
  const history = await runtime.call('history.read', { sessionId: session.id });
  assert.doesNotMatch(JSON.stringify(history), /UNSAVED_PROGRESS|Interrupted Run Recovery/);
});
