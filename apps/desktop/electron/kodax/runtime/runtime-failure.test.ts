import assert from 'node:assert/strict';
import test from 'node:test';
import { runtimeFailurePresentation } from './runtime-failure.js';

test('runtimeFailurePresentation classifies rev 12 ephemeral capability errors as bad_request', () => {
  assert.deepEqual(runtimeFailurePresentation('request', 'ephemeral_media_unsupported'), {
    category: 'bad_request',
    retriable: false,
    action: 'change_model',
  });
  assert.deepEqual(runtimeFailurePresentation('request', 'ephemeral_context_unsupported'), {
    category: 'bad_request',
    retriable: false,
  });
});
