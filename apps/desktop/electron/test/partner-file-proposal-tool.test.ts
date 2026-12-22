import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PushPayload } from '@kodax-space/space-ipc-schema';
import { makeFileProposalHandler } from '../kodax/partner-file-proposal-tool.js';
import { PartnerFileProposalStore } from '../kodax/partner-file-proposal-store.js';
import { withSessionRunContext } from '../kodax/session-run-context.js';

function harness() {
  const dir = mkdtempSync(join(tmpdir(), 'partner-file-proposal-tool-'));
  const root = join(dir, 'project');
  mkdirSync(join(root, 'docs'), { recursive: true });
  const store = new PartnerFileProposalStore(join(dir, 'proposals.json'));
  return { dir, root, store, create: makeFileProposalHandler(store, 'create') };
}

test('file proposal tool creates a pending proposal in a Partner run context', async () => {
  const { dir, root, store } = harness();
  const changes: PushPayload<'partner.fileProposals.changed'>[] = [];
  const create = makeFileProposalHandler(store, 'create', (payload) => changes.push(payload));
  try {
    const out = await withSessionRunContext(
      { sessionId: 's1', surface: 'partner', projectRoot: root },
      () =>
        create({
          targetPath: 'docs/brief.md',
          content: '# Brief',
          rationale: 'User asked for a persisted brief.',
          sourceRefs: ['src_1'],
        }),
    );
    assert.match(out, /File proposal created: pfp_/);
    assert.match(out, /workspace has not been modified/i);
    const pending = await store.list({ sessionId: 's1', status: 'pending' });
    assert.equal(pending.length, 1);
    assert.deepEqual(changes, [
      {
        sessionId: 's1',
        projectRoot: root,
        id: pending[0]?.id,
        status: 'pending',
        reason: 'created',
      },
    ]);
  } finally {
    store.invalidate();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('file proposal tools refuse non-Partner contexts', async () => {
  const { dir, root, store, create } = harness();
  try {
    assert.match(
      await create({ targetPath: 'docs/x.md', content: 'x' }),
      /outside an active session run/,
    );
    const out = await withSessionRunContext(
      { sessionId: 's1', surface: 'code', projectRoot: root },
      () => create({ targetPath: 'docs/x.md', content: 'x' }),
    );
    assert.match(out, /only available in Partner/);
  } finally {
    store.invalidate();
    rmSync(dir, { recursive: true, force: true });
  }
});
