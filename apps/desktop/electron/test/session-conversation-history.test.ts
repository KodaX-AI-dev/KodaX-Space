import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';

import { loadPersistedConversationHistory, setSessionStoreImpl } from '../kodax/session-store.js';

afterEach(() => setSessionStoreImpl(null));

test('persisted conversation history preserves ambiguous candidates', async () => {
  const conversation = {
    sourceRevision: 'sha256:source',
    status: 'ambiguous' as const,
    issues: [
      {
        code: 'legacy_overlap_ambiguous' as const,
        message: 'multiple interpretations remain',
        occurrenceCount: 1,
        entryCount: 2,
        entryIds: ['u0', 'u1'],
      },
    ],
    entries: [
      { boundaryId: 'u0', auditEntryIds: ['u0'], message: { role: 'user', content: 'same' } },
      { boundaryId: 'a0', auditEntryIds: ['a0'], message: { role: 'assistant', content: 'one' } },
      { boundaryId: 'u1', auditEntryIds: ['u1'], message: { role: 'user', content: 'same' } },
      { boundaryId: 'a1', auditEntryIds: ['a1'], message: { role: 'assistant', content: 'two' } },
    ],
  };
  setSessionStoreImpl({
    listSessions: async () => [],
    loadSession: async () => ({ title: 'source', messages: [], gitRoot: 'C:\\repo' }) as never,
    loadFullTranscript: async () => {
      throw new Error('raw transcript must not be used when conversation history is supported');
    },
    readConversationHistory: async () => conversation as never,
    deleteSession: async () => ({ ok: true }),
    watchSessions: () => ({ close() {} }),
  });

  const read = await loadPersistedConversationHistory('s_source');
  assert.equal(read.supported, true);
  assert.equal(read.data?.status, 'ambiguous');
  assert.equal(read.data?.entries.length, 4, 'same-content candidates must remain separate');
});
