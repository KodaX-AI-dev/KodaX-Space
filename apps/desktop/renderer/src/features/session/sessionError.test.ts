import assert from 'node:assert/strict';
import test from 'node:test';

import { isCancelledNotice } from './sessionError.js';

test('a notice for a run the user stopped is a cancellation, not a failure', () => {
  const base = { kind: 'system_notice', id: 'n', variant: 'error', text: 'x' } as const;
  assert.equal(isCancelledNotice({ ...base, failureKind: 'cancelled' }), true);
  assert.equal(
    isCancelledNotice({
      ...base,
      terminal: {
        revision: 1,
        kind: 'interrupted',
        code: 'interrupted',
        effectOutcome: 'unknown',
        failureKind: 'cancelled',
      },
    }),
    true,
  );
  assert.equal(isCancelledNotice({ ...base, failureKind: 'provider_aborted' }), false);
  assert.equal(isCancelledNotice({ ...base, failureKind: 'network' }), false);
});
