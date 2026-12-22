import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  command,
  createOwnedHost,
  createSession,
  startTool,
  stopOwnedHost,
} from './owned-runtime-fixture.mjs';

async function fixture(t, userInputTimeoutMs) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'space-sdk-questions-')));
  const client = await createOwnedHost({ homeDir: root, userInputTimeoutMs });
  t.after(async () => {
    await stopOwnedHost(client);
    assert.equal(path.dirname(root), await realpath(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('space-sdk-questions-'));
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const session = await createSession(client, root, { permissionMode: 'full-access' });
  let resolveQuestion;
  const pending = new Promise((resolve) => {
    resolveQuestion = resolve;
  });
  const observation = await client.observeSession(session.id, {
    onView(view) {
      const question = view.interactions.find((item) => item.kind === 'question');
      if (question) resolveQuestion(question);
    },
  });
  t.after(() => observation.close());
  const run = await startTool(client, session.id, 'ask_user_question', {
    question: 'Choose a direction',
    default: 'first',
    options: [
      { label: 'First', value: 'first' },
      { label: 'Second', value: 'second' },
    ],
  });
  let timer;
  try {
    const question = await Promise.race([
      pending,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Host did not expose the question')), 8000);
      }),
    ]);
    assert.equal(question.runId, run.id);
    return { client, session, run, question };
  } finally {
    clearTimeout(timer);
  }
}

function answer(client, question, response) {
  return command(client, 'interaction.respond', { interactionId: question.id, response });
}

async function completedOutput(client, question) {
  const { run } = await client.call('run.wait', { runId: question.runId, timeoutMs: 5000 });
  assert.equal(run.outcome?.status, 'completed', JSON.stringify(run));
  const { items } = await client.call('history.read', { sessionId: question.sessionId });
  const item = items.find((item) => item.tool?.name === 'ask_user_question');
  assert.ok(item, 'question tool must have a history item');
  const { text } = await client.call('item.read', {
    sessionId: question.sessionId,
    itemId: item.id,
    part: 'output',
  });
  return JSON.parse(text);
}

test('published questions have no default deadline and skip completes without choosing the default', async (t) => {
  const { client, question } = await fixture(t);
  assert.equal(question.expiresAt, undefined);
  assert.equal((await answer(client, question, { kind: 'skip' })).status, 'unanswered');
  const output = await completedOutput(client, question);
  assert.equal(output.status, 'unanswered');
  assert.equal(output.reason, 'skipped');
  assert.notDeepEqual(output.choices, ['first']);
  assert.equal(
    (await answer(client, question, { kind: 'question', answer: 'first' })).status,
    'already_resolved',
  );
});

test('published question timeout is unanswered and does not interrupt its Run', async (t) => {
  const { client, question } = await fixture(t, 500);
  assert.ok(question.expiresAt);
  assert.equal((await completedOutput(client, question)).reason, 'timeout');
});

test('Stop interrupts the exact question Run and rejects its late answer', async (t) => {
  const { client, session, run, question } = await fixture(t);
  await command(client, 'session.cancel', { sessionId: session.id, ifRunId: run.id });
  const result = await client.call('run.wait', { runId: run.id, timeoutMs: 5000 });
  assert.equal(result.run.outcome?.status, 'interrupted');
  assert.equal(
    (await answer(client, question, { kind: 'question', answer: 'first' })).status,
    'already_resolved',
  );
});

test('published Host rejects client timeout and preserves non-interactive unanswered reason', async (t) => {
  const { client, question } = await fixture(t);
  await assert.rejects(answer(client, question, { kind: 'skip', reason: 'timeout' }), {
    kodaxCode: 'invalid_params',
  });
  assert.equal(
    (await client.call('interaction.list', { sessionId: question.sessionId })).items.length,
    1,
  );
  await answer(client, question, { kind: 'skip', reason: 'non_interactive' });
  assert.equal((await completedOutput(client, question)).reason, 'non_interactive');
});
