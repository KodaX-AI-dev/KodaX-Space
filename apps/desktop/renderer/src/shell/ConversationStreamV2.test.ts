import assert from 'node:assert/strict';
import test from 'node:test';
import { retainStableViewMessages } from './ConversationStreamV2.js';

test('retainStableViewMessages propagates queued_user recovery and withdrawn state transitions', () => {
  const restoring = {
    kind: 'queued_user' as const,
    id: 'q1',
    queueId: 'host-q1',
    content: 'Analyze screenshot',
    queueMode: 'after-turn' as const,
    status: 'queued' as const,
    admissionError: {
      code: 'ephemeral_media_unsupported' as const,
      message: 'Model does not support ephemeral media.',
    },
    recovery: 'restoring' as const,
    sentAt: 100,
  };
  const blocked = { ...restoring, recovery: 'blocked' as const };
  const afterBlocked = retainStableViewMessages([restoring], [blocked]);
  assert.equal(afterBlocked[0], blocked);
  assert.equal(afterBlocked[0]?.kind === 'queued_user' ? afterBlocked[0].recovery : undefined, 'blocked');

  const withdrawn = { ...blocked, withdrawn: true as const };
  const afterWithdrawn = retainStableViewMessages([blocked], [withdrawn]);
  assert.equal(afterWithdrawn[0], withdrawn);
  assert.equal(afterWithdrawn[0]?.kind === 'queued_user' ? afterWithdrawn[0].withdrawn : undefined, true);
});
