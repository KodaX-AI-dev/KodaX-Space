import assert from 'node:assert/strict';
import test from 'node:test';

import {
  answeredInteraction,
  permissionResponse,
  questionResponse,
  type HostPendingInteraction,
} from './host-interactions.js';

const base = { sessionId: 's_1', runId: 'run_1', createdAt: 1 };

const permission = (
  grantSuggestions?: { id: string; kind: 'session' | 'persistent'; label: string }[],
): HostPendingInteraction => ({
  ...base,
  id: 'perm_1',
  kind: 'permission',
  request: { toolName: 'bash', ...(grantSuggestions ? { grantSuggestions } : {}) },
});

test('permission answers map to v2 decisions; allow_always needs a persistent suggestion', () => {
  assert.deepEqual(permissionResponse(permission(), 'allow_once'), {
    kind: 'permission',
    decision: { type: 'allow_once' },
  });
  assert.deepEqual(permissionResponse(permission(), 'deny'), {
    kind: 'permission',
    decision: { type: 'reject' },
  });
  assert.equal(permissionResponse(permission(), 'allow_always'), undefined);
  assert.equal(
    permissionResponse(permission([{ id: 'g_s', kind: 'session', label: 'x' }]), 'allow_always'),
    undefined,
  );
  assert.deepEqual(
    permissionResponse(
      permission([
        { id: 'g_s', kind: 'session', label: 'x' },
        { id: 'g_p', kind: 'persistent', label: 'y' },
      ]),
      'allow_always',
    ),
    { kind: 'permission', decision: { type: 'allow_always', suggestionId: 'g_p' } },
  );
});

test('a question is answered by its own kind, and a skip keeps only non_interactive', () => {
  const question = (kind: 'question' | 'question_multi' | 'question_input') =>
    ({
      ...base,
      id: 'q_1',
      kind,
      request: kind === 'question_multi' ? { questions: [] } : { question: 'Which?', options: [] },
    }) as HostPendingInteraction;
  assert.deepEqual(questionResponse(question('question'), { value: 'a' }), {
    kind: 'question',
    answer: 'a',
  });
  assert.deepEqual(questionResponse(question('question_multi'), { value: { Which: 'b' } }), {
    kind: 'question_multi',
    answers: { Which: 'b' },
  });
  assert.deepEqual(questionResponse(question('question_input'), { value: 'typed' }), {
    kind: 'question_input',
    text: 'typed',
  });
  assert.deepEqual(questionResponse(question('question'), { cancelled: true }), { kind: 'skip' });
  assert.deepEqual(
    questionResponse(question('question'), { cancelled: true, reason: 'non_interactive' }),
    { kind: 'skip', reason: 'non_interactive' },
  );
  assert.throws(() => questionResponse(question('question_input'), { value: 42 }), /typed text/);
  assert.throws(() => questionResponse(question('question_multi'), { value: 'a' }), /answers/);
  assert.equal(questionResponse(permission(), { value: 'a' }), undefined);
  const handoff: HostPendingInteraction = {
    ...base,
    id: 'h_1',
    kind: 'handoff',
    request: { reason: 'Complete CAPTCHA in browser' },
  };
  assert.equal(questionResponse(handoff, { value: 'done' }), undefined);
  assert.deepEqual(
    questionResponse(handoff, {
      handoff: {
        status: 'completed',
        note: 'Verified SSO login',
        localAttachments: [{ kind: 'image', path: 'C:\\tmp\\shot.png', name: 'shot.png' }],
      },
    }),
    {
      kind: 'handoff',
      status: 'completed',
      note: 'Verified SSO login',
      localAttachments: [{ kind: 'image', path: 'C:\\tmp\\shot.png', name: 'shot.png' }],
    },
  );
  assert.deepEqual(questionResponse(handoff, { handoff: { status: 'cancelled' } }), {
    kind: 'handoff',
    status: 'cancelled',
  });
});

test('only an answer that settled the interaction counts as accepted', () => {
  assert.equal(answeredInteraction('answered'), true);
  assert.equal(answeredInteraction('unanswered'), true);
  assert.equal(answeredInteraction('dismissed'), true);
  assert.equal(answeredInteraction('already_resolved'), false);
});
