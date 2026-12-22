import assert from 'node:assert/strict';
import test from 'node:test';
import { sessionProductViewSchema } from './session.js';

test('a view carries its observation epoch; the v2 Host has no task-report payload', () => {
  const view = {
    sessionId: 's',
    runtimeId: 'r',
    epoch: 'e1',
    revision: 1,
    items: [{ id: 'report', type: 'event', text: '**literal** &quot;' }],
  };
  assert.deepEqual(sessionProductViewSchema.parse(view), view);
  const { epoch: _epoch, ...withoutEpoch } = view;
  assert.equal(sessionProductViewSchema.safeParse(withoutEpoch).success, false);
  assert.equal(
    sessionProductViewSchema.safeParse({
      ...view,
      items: [{ ...view.items[0], taskResult: { type: 'task_result', status: 'unknown' } }],
    }).success,
    false,
  );
});

test('the product display boundary preserves SDK item identity and Host order', () => {
  const view = {
    sessionId: 'session',
    runtimeId: 'runtime',
    epoch: 'e1',
    revision: 1,
    items: [
      { id: 'accepted-input', type: 'user', text: 'same text', inputId: 'input-1' },
      {
        id: 'output-thinking',
        type: 'thinking',
        text: 'reasoning',
        outputState: 'committed',
      },
      {
        id: 'output-text',
        type: 'assistant',
        text: 'answer',
        outputState: 'committed',
      },
      { id: 'another-input', type: 'user', text: 'same text', inputId: 'input-2' },
    ],
  };
  assert.deepEqual(sessionProductViewSchema.parse(view), view);
});

test('one current view cannot contain the same SDK display item twice', () => {
  const item = { id: 'same-id', type: 'assistant', text: 'answer' };
  assert.equal(
    sessionProductViewSchema.safeParse({
      sessionId: 'session',
      runtimeId: 'runtime',
      epoch: 'e1',
      revision: 1,
      items: [item, item],
    }).success,
    false,
  );
});

test('current view preserves actual reasoning even when there is no streaming progress', () => {
  const activity = {
    runId: 'run',
    reasoning: {
      provider: 'test',
      model: 'model',
      requestedEffort: 'high',
      verified: false,
      fallbacks: [{ reason: 'unsupported-parameter' }],
    },
  };
  assert.deepEqual(
    sessionProductViewSchema.parse({
      sessionId: 'session',
      runtimeId: 'host',
      epoch: 'e1',
      revision: 1,
      activity,
      items: [],
    }).activity,
    activity,
  );
  const verifiedActivity = {
    runId: 'run',
    reasoning: {
      provider: 'test',
      model: 'model',
      requestedEffort: 'high',
      sentEffort: 'high',
      verified: true,
      fallbacks: [],
    },
  };
  assert.deepEqual(
    sessionProductViewSchema.parse({
      sessionId: 'session',
      runtimeId: 'host',
      epoch: 'e1',
      revision: 2,
      activity: verifiedActivity,
      items: [],
    }).activity,
    verifiedActivity,
  );
});
