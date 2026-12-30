import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { HostCallParams, HostCallResult } from '@kodax-ai/kodax/client';
import { canonProjectRoot } from '@kodax-space/space-ipc-schema';
import { readWikiManifest, readWikiLog, listWikiSnapshots, undoWikiSnapshot } from './index.js';
import { WikiRegistryStore } from './registry-store.js';
import {
  _resetWikiSessionAccessCacheForTests,
  resolveWikiSessionAccessPath,
  setWikiSessionAllowedRoots,
} from './session-access-store.js';
import {
  WIKI_MOUNTS_PROMPT_KEY,
  WikiSessionSyncCoordinator,
  buildSaveToWikiPrompt,
  evaluateProjectMounts,
  type WikiSessionPolicy,
  type WikiSyncHostClient,
} from './session-sync.js';

interface FakeSessionState {
  id: string;
  projectRoot: string;
  provider?: string;
  writableRoots?: readonly string[];
  readOnlyRoots?: readonly string[];
  settingsRevision: number;
  policy?: WikiSessionPolicy;
}

class FakeV2HostClient implements WikiSyncHostClient {
  readonly sessions = new Map<string, FakeSessionState>();
  readonly calls: Array<{ method: string; params: unknown }> = [];
  failNextSettingsUpdateConflicts = 0;
  failNextPromptUpdateConflicts = 0;
  readonly staleLeaseIds = new Set<string>();

  addSession(init: {
    id: string;
    projectRoot: string;
    provider?: string;
    policy?: WikiSessionPolicy;
  }): void {
    this.sessions.set(init.id, {
      id: init.id,
      projectRoot: init.projectRoot,
      provider: init.provider,
      settingsRevision: 1,
      policy: init.policy,
    });
  }

  async call<
    M extends
      | 'session.policy.get'
      | 'session.settings.get'
      | 'session.settings.update'
      | 'session.policy.update',
  >(method: M, params: HostCallParams<M>): Promise<HostCallResult<M, 'local'>> {
    this.calls.push({ method, params });
    const sessionId = (params as { sessionId: string }).sessionId;
    const state = this.sessions.get(sessionId);
    if (!state) {
      throw Object.assign(new Error(`Session not found: ${sessionId}`), { kodaxCode: 'not_found' });
    }

    if (method === 'session.policy.get') {
      return {
        policy: state.policy ? structuredClone(state.policy) : {},
      } as unknown as HostCallResult<M, 'local'>;
    }

    if (method === 'session.settings.get') {
      return {
        settings: {
          ...(state.provider !== undefined ? { provider: state.provider } : {}),
          ...(state.writableRoots !== undefined ? { writableRoots: [...state.writableRoots] } : {}),
          ...(state.readOnlyRoots !== undefined ? { readOnlyRoots: [...state.readOnlyRoots] } : {}),
        },
        revision: String(state.settingsRevision),
        workModeLocked: false,
      } as unknown as HostCallResult<M, 'local'>;
    }

    if (method === 'session.settings.update') {
      const updateParams = params as HostCallParams<'session.settings.update'>;
      if (this.failNextSettingsUpdateConflicts > 0) {
        this.failNextSettingsUpdateConflicts -= 1;
        state.settingsRevision += 1;
        throw Object.assign(new Error('Revision mismatch'), {
          kodaxCode: 'conflict',
          reason: 'revision_mismatch',
        });
      }
      if (
        updateParams.ifRevision !== undefined &&
        updateParams.ifRevision !== String(state.settingsRevision)
      ) {
        throw Object.assign(new Error('Revision mismatch'), {
          kodaxCode: 'conflict',
          reason: 'revision_mismatch',
        });
      }
      const patch = updateParams.patch;
      if ('provider' in patch) {
        state.provider = patch.provider ?? undefined;
      }
      if ('writableRoots' in patch) {
        state.writableRoots =
          patch.writableRoots === null ? undefined : [...(patch.writableRoots ?? [])];
      }
      if ('readOnlyRoots' in patch) {
        state.readOnlyRoots =
          patch.readOnlyRoots === null ? undefined : [...(patch.readOnlyRoots ?? [])];
      }
      state.settingsRevision += 1;
      return {
        settings: {
          ...(state.provider !== undefined ? { provider: state.provider } : {}),
          ...(state.writableRoots !== undefined ? { writableRoots: [...state.writableRoots] } : {}),
          ...(state.readOnlyRoots !== undefined ? { readOnlyRoots: [...state.readOnlyRoots] } : {}),
        },
        revision: String(state.settingsRevision),
        workModeLocked: false,
      } as unknown as HostCallResult<M, 'local'>;
    }

    if (method === 'session.policy.update') {
      const policyParams = params as HostCallParams<'session.policy.update'>;
      if (policyParams.ifPrompt !== undefined) {
        if (Object.keys(policyParams.policy).some((key) => key !== 'prompt')) {
          throw Object.assign(
            new Error('A conditional prompt update may change only policy.prompt.'),
            { kodaxCode: 'invalid_params' },
          );
        }
        if (this.failNextPromptUpdateConflicts > 0) {
          this.failNextPromptUpdateConflicts -= 1;
          throw Object.assign(new Error('Session prompt changed before the update.'), {
            kodaxCode: 'conflict',
          });
        }
        const currentPrompt = state.policy?.prompt ?? null;
        if (JSON.stringify(policyParams.ifPrompt) !== JSON.stringify(currentPrompt)) {
          throw Object.assign(new Error('Session prompt changed before the update.'), {
            kodaxCode: 'conflict',
          });
        }
        const nextBase: WikiSessionPolicy = state.policy ? structuredClone(state.policy) : {};
        if (policyParams.policy.prompt !== undefined) {
          state.policy = { ...nextBase, prompt: structuredClone(policyParams.policy.prompt) };
        } else {
          const { prompt: _dropped, ...rest } = nextBase;
          state.policy = rest;
        }
      } else {
        const leases = policyParams.policy.leases as
          | { readonly credential?: string; readonly hostTools?: string }
          | undefined;
        if (
          (leases?.credential && this.staleLeaseIds.has(leases.credential)) ||
          (leases?.hostTools && this.staleLeaseIds.has(leases.hostTools))
        ) {
          throw Object.assign(new Error('This client instance holds no such lease.'), {
            kodaxCode: 'not_found',
            reason: 'lease_not_found',
          });
        }
        state.policy = structuredClone(policyParams.policy);
      }
      return {
        policy: state.policy ? structuredClone(state.policy) : {},
      } as unknown as HostCallResult<M, 'local'>;
    }

    throw new Error(`Unexpected method: ${String(method)}`);
  }
}

async function withSyncHarness(
  run: (ctx: {
    readonly root: string;
    readonly kodaxHome: string;
    readonly projectRoot: string;
    readonly store: WikiRegistryStore;
    readonly client: FakeV2HostClient;
    readonly coordinator: WikiSessionSyncCoordinator;
  }) => Promise<void>,
): Promise<void> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-wiki-sync-'));
  const kodaxHome = path.join(root, '.kodax');
  const projectRoot = path.join(root, 'workspace', 'demo');
  await fs.mkdir(projectRoot, { recursive: true });

  const store = new WikiRegistryStore({
    filePath: path.join(kodaxHome, 'space', 'wikis.json'),
    kodaxHome,
    wikisBaseDir: path.join(kodaxHome, 'wikis'),
  });
  const client = new FakeV2HostClient();
  const coordinator = new WikiSessionSyncCoordinator({ store, kodaxHome });

  try {
    await run({ root, kodaxHome, projectRoot, store, client, coordinator });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

test('Seam 2: syncs writableRoots, readOnlyRoots, and PromptSpec.context on open, mount toggle, readOnly switch, and skips no-ops with CAS retry', async () => {
  await withSyncHarness(async ({ projectRoot, store, client, coordinator }) => {
    const rwWiki = await store.createWiki({
      name: 'Engineering Notes',
      description: 'Core design docs and decisions',
      template: 'project',
      scope: 'user',
    });
    const roWiki = await store.createWiki({
      name: 'Compliance Reference',
      description: 'Immutable regulatory dossier',
      template: 'dossier',
      scope: 'user',
    });

    await store.setProjectMounts(projectRoot, [
      { wikiId: rwWiki.wiki.id, readOnly: false },
      { wikiId: roWiki.wiki.id, readOnly: true },
    ]);

    client.addSession({ id: 'sess-coder', projectRoot, provider: 'anthropic' });
    client.failNextSettingsUpdateConflicts = 1;

    const prepared = await coordinator.syncSession({
      client,
      sessionId: 'sess-coder',
      projectRoot,
      activeProvider: 'anthropic',
    });

    assert.deepEqual(prepared.writableRoots, [rwWiki.wiki.rootDir]);
    assert.deepEqual(prepared.readOnlyRoots, [roWiki.wiki.rootDir]);

    const session = client.sessions.get('sess-coder')!;
    assert.deepEqual(session.writableRoots, [rwWiki.wiki.rootDir]);
    assert.deepEqual(session.readOnlyRoots, [roWiki.wiki.rootDir]);
    const wikiEntry = session.policy?.prompt?.context?.find(
      (entry) => entry.key === WIKI_MOUNTS_PROMPT_KEY,
    );
    assert.ok(wikiEntry, 'wiki-mounts context entry should be injected into session policy');
    assert.match(wikiEntry.text, /Engineering Notes.*writable/);
    assert.match(wikiEntry.text, /Compliance Reference.*read-only/);
    assert.match(wikiEntry.text, /index\.md/);
    assert.match(wikiEntry.text, /schema\.md/);
    assert.match(wikiEntry.text, /\.wiki[/\\]extracted/);

    // Second sync with identical state must skip both settings.update and policy.update (no-op)
    const callsBeforeNoop = client.calls.length;
    await coordinator.syncSession({
      client,
      sessionId: 'sess-coder',
      projectRoot,
      activeProvider: 'anthropic',
    });
    const newMethods = client.calls.slice(callsBeforeNoop).map((c) => c.method);
    assert.equal(newMethods.includes('session.settings.update'), false);
    assert.equal(newMethods.includes('session.policy.update'), false);

    // Flip rwWiki to read-only and unmount roWiki
    await store.setProjectMounts(projectRoot, [{ wikiId: rwWiki.wiki.id, readOnly: true }]);
    await coordinator.syncSession({
      client,
      sessionId: 'sess-coder',
      projectRoot,
      activeProvider: 'anthropic',
    });

    assert.equal(session.writableRoots, undefined);
    assert.deepEqual(session.readOnlyRoots, [rwWiki.wiki.rootDir]);
    const updatedEntry = session.policy?.prompt?.context?.find(
      (entry) => entry.key === WIKI_MOUNTS_PROMPT_KEY,
    );
    assert.ok(updatedEntry);
    assert.match(updatedEntry.text, /Engineering Notes.*read-only/);
    assert.doesNotMatch(updatedEntry.text, /Compliance Reference/);
  });
});

test('Seam 2: provider switch to disallowed provider omits wiki from prompt, writableRoots, and readOnlyRoots and preserves Partner policy', async () => {
  await withSyncHarness(async ({ projectRoot, kodaxHome, store, client, coordinator }) => {
    const restricted = await store.createWiki({
      name: 'Private Dossier',
      description: 'Anthropic-only confidential research',
      template: 'dossier',
      scope: 'user',
    });
    await store.updateWikiPolicy(restricted.wiki.id, {
      allowedProviders: ['anthropic'],
    });
    await store.setProjectMounts(projectRoot, [{ wikiId: restricted.wiki.id, readOnly: false }]);

    const partnerBasePolicy: WikiSessionPolicy = {
      agentProfile: {
        id: 'kodax-space.partner',
        name: 'Partner',
        version: '1',
        surface: 'partner',
        instructions: 'Be a helpful partner.',
      },
      interactions: 'wait',
    };
    client.addSession({
      id: 'sess-partner',
      projectRoot,
      provider: 'anthropic',
      policy: partnerBasePolicy,
    });

    // Allowed provider: mounted writable + included in prompt while keeping Partner agentProfile
    await coordinator.syncSession({
      client,
      sessionId: 'sess-partner',
      projectRoot,
      activeProvider: 'anthropic',
      basePolicy: partnerBasePolicy,
    });
    const session = client.sessions.get('sess-partner')!;
    assert.deepEqual(session.writableRoots, [restricted.wiki.rootDir]);
    assert.equal(session.policy?.agentProfile?.id, 'kodax-space.partner');
    assert.equal(session.policy?.interactions, 'wait');
    assert.ok(
      session.policy?.prompt?.context?.some(
        (entry) => entry.key === WIKI_MOUNTS_PROMPT_KEY && entry.text.includes('Private Dossier'),
      ),
    );

    // Switch provider to disallowed 'openai': must remove from writableRoots, readOnlyRoots, and prompt!
    await coordinator.syncSession({
      client,
      sessionId: 'sess-partner',
      projectRoot,
      activeProvider: 'openai',
      basePolicy: partnerBasePolicy,
    });
    assert.equal(session.writableRoots, undefined);
    assert.equal(session.readOnlyRoots, undefined);
    assert.equal(session.policy?.agentProfile?.id, 'kodax-space.partner');
    assert.equal(
      Boolean(
        session.policy?.prompt?.context?.some((entry) => entry.key === WIKI_MOUNTS_PROMPT_KEY),
      ),
      false,
    );

    // evaluateProjectMounts reports provider_disallowed for UI badges
    const evaluated = await evaluateProjectMounts(store, projectRoot, {
      activeProvider: 'openai',
      kodaxHome,
    });
    assert.equal(evaluated.evaluations.length, 1);
    assert.equal(evaluated.evaluations[0]?.status, 'provider_disallowed');
    assert.equal(evaluated.evaluations[0]?.active, false);
    assert.match(evaluated.evaluations[0]?.reason ?? '', /openai/i);
  });
});

test('Seam 2: Run-start/end snapshots skip no-op Q&A runs, commit mutations + Q27 raw/ auto-register + Q8 save kind, and undo restores exact files', async () => {
  await withSyncHarness(async ({ projectRoot, store, coordinator }) => {
    const wiki = await store.createWiki({
      name: 'Research Wiki',
      description: 'Benchmarks and architecture notes',
      template: 'research',
      scope: 'user',
    });
    await store.setProjectMounts(projectRoot, [{ wikiId: wiki.wiki.id, readOnly: false }]);

    const initialLog = await readWikiLog(wiki.wiki.rootDir);

    // 1. Pure Q&A Run (no file edits) -> zero snapshot, log.md untouched
    const qaPending = await coordinator.beginRunSnapshots({
      sessionId: 'sess-1',
      projectRoot,
      activeProvider: 'anthropic',
      inputId: 'inp-qa',
      promptSummary: 'What does the index say?',
    });
    assert.ok(qaPending);
    coordinator.attachRunSnapshot('run-qa', qaPending);
    const qaCommitted = await coordinator.finishRunSnapshots('run-qa', {
      usage: { inputTokens: 120, outputTokens: 45, totalTokens: 165 },
      phase: 'completed',
    });
    assert.deepEqual(qaCommitted, []);
    assert.deepEqual(await listWikiSnapshots(wiki.wiki.rootDir), []);
    assert.equal((await readWikiLog(wiki.wiki.rootDir)).content, initialLog.content);

    // 2. Chat Run that edits a page AND adds a raw/ file (Q27) -> commits ingest snapshot & auto-registers raw/
    const ingestPending = await coordinator.beginRunSnapshots({
      sessionId: 'sess-1',
      projectRoot,
      activeProvider: 'anthropic',
      inputId: 'inp-ingest',
      promptSummary: 'Add latency benchmark notes to wiki',
    });
    assert.ok(ingestPending);
    coordinator.attachRunSnapshot('run-ingest', ingestPending);

    const pagePath = path.join(wiki.wiki.rootDir, 'wiki', 'Latency.md');
    const rawPath = path.join(wiki.wiki.rootDir, 'raw', 'bench-2026.txt');
    await fs.writeFile(pagePath, '# Latency\n\nP99 is 42ms.\n', 'utf8');
    await fs.writeFile(rawPath, 'p99=42ms\n', 'utf8');

    const ingestCommitted = await coordinator.finishRunSnapshots('run-ingest', {
      usage: { inputTokens: 500, outputTokens: 210, totalTokens: 710 },
      phase: 'completed',
    });
    assert.equal(ingestCommitted.length, 1);
    assert.equal(ingestCommitted[0]?.result.kind, 'ingest');
    assert.deepEqual(ingestCommitted[0]?.result.autoRegisteredRaw, ['raw/bench-2026.txt']);
    assert.deepEqual(ingestCommitted[0]?.result.usage, {
      inputTokens: 500,
      outputTokens: 210,
      totalTokens: 710,
    });
    const manifestAfterIngest = await readWikiManifest(wiki.wiki.rootDir);
    assert.ok(
      manifestAfterIngest.sources.some(
        (src) => src.relPath === 'raw/bench-2026.txt' && src.origin === 'chat-raw',
      ),
    );

    // 3. Q8 saveFromMessage intent -> Run commits with kind: 'save'
    const savePrompt = buildSaveToWikiPrompt({
      wikiName: wiki.wiki.name,
      rootDir: wiki.wiki.rootDir,
      indexPath: path.join(wiki.wiki.rootDir, 'index.md'),
      schemaPath: path.join(wiki.wiki.rootDir, 'schema.md'),
      messageContent: 'Decision: keep cache TTL at 300s.',
    });
    assert.match(savePrompt, /Research Wiki/);
    assert.match(savePrompt, /Decision: keep cache TTL at 300s\./);

    coordinator.markPendingSaveIntent('sess-1', {
      inputId: 'inp-save',
      wikiId: wiki.wiki.id,
      wikiName: wiki.wiki.name,
      summary: 'Save assistant message to Research Wiki',
    });
    const savePending = await coordinator.beginRunSnapshots({
      sessionId: 'sess-1',
      projectRoot,
      activeProvider: 'anthropic',
      inputId: 'inp-save',
      promptSummary: savePrompt,
    });
    assert.ok(savePending);
    coordinator.attachRunSnapshot('run-save', savePending);

    await fs.writeFile(pagePath, '# Latency\n\nP99 is 42ms.\nCache TTL is 300s.\n', 'utf8');

    const saveCommitted = await coordinator.finishRunSnapshots('run-save', {
      usage: { inputTokens: 300, outputTokens: 90, totalTokens: 390 },
      phase: 'completed',
    });
    assert.equal(saveCommitted.length, 1);
    assert.equal(saveCommitted[0]?.result.kind, 'save');
    const saveSnapId = saveCommitted[0]!.result.snapshotId;

    // 4. Undo the Q8 save snapshot -> restores Latency.md to pre-save exact bytes
    const undoSave = await undoWikiSnapshot(wiki.wiki.rootDir, saveSnapId);
    assert.deepEqual(undoSave.restoredFiles, ['wiki/Latency.md']);
    assert.equal(await fs.readFile(pagePath, 'utf8'), '# Latency\n\nP99 is 42ms.\n');

    // 5. Undo the ingest snapshot -> removes Latency.md & bench-2026.txt and restores manifest
    const ingestSnapId = ingestCommitted[0]!.result.snapshotId;
    const undoIngest = await undoWikiSnapshot(wiki.wiki.rootDir, ingestSnapId);
    assert.deepEqual([...undoIngest.deletedFiles].sort(), [
      'raw/bench-2026.txt',
      'wiki/Latency.md',
    ]);
    const manifestAfterUndo = await readWikiManifest(wiki.wiki.rootDir);
    assert.equal(
      manifestAfterUndo.sources.some((src) => src.relPath === 'raw/bench-2026.txt'),
      false,
    );
  });
});

test('Seam 2: subscribeMountsChanged automatically re-syncs session on mount toggle and policy provider restriction update', async () => {
  await withSyncHarness(async ({ projectRoot, store, client, coordinator }) => {
    const wiki = await store.createWiki({
      name: 'Live Sync Wiki',
      description: 'Updated dynamically',
      template: 'general',
      scope: 'user',
    });
    client.addSession({ id: 'sess-live', projectRoot, provider: 'openai' });

    const isWin = process.platform === 'win32';
    const expectedKey = canonProjectRoot(path.resolve(projectRoot), isWin);
    const unsubscribe = store.subscribeMountsChanged(async (event) => {
      if (canonProjectRoot(path.resolve(event.projectRoot), isWin) !== expectedKey) return;
      await coordinator.syncSession({
        client,
        sessionId: 'sess-live',
        projectRoot,
        activeProvider: 'openai',
      });
    });

    try {
      await store.setProjectMounts(projectRoot, [{ wikiId: wiki.wiki.id, readOnly: false }]);
      const session = client.sessions.get('sess-live')!;
      assert.deepEqual(session.writableRoots, [wiki.wiki.rootDir]);
      assert.ok(
        session.policy?.prompt?.context?.some(
          (entry) => entry.key === WIKI_MOUNTS_PROMPT_KEY && entry.text.includes('Live Sync Wiki'),
        ),
      );

      // Restricting wiki to anthropic via policy update fires subscribeMountsChanged and strips it immediately
      await store.updateWikiPolicy(wiki.wiki.id, { allowedProviders: ['anthropic'] });
      assert.equal(session.writableRoots, undefined);
      assert.equal(session.readOnlyRoots, undefined);
      assert.equal(
        Boolean(
          session.policy?.prompt?.context?.some((entry) => entry.key === WIKI_MOUNTS_PROMPT_KEY),
        ),
        false,
      );
    } finally {
      unsubscribe();
    }
  });
});

test('Spec #1: queued after-turn Q8 save and Q27 chat runs retain intent, capture fresh baseline on run start, record snapshot, and undo cleanly', async () => {
  await withSyncHarness(async ({ projectRoot, store, coordinator }) => {
    const wiki = await store.createWiki({
      name: 'Queued Wiki',
      description: 'Tests after-turn queued runs',
      template: 'general',
      scope: 'user',
    });
    await store.setProjectMounts(projectRoot, [{ wikiId: wiki.wiki.id, readOnly: false }]);

    const pageA = path.join(wiki.wiki.rootDir, 'wiki', 'Turn1.md');
    const pageB = path.join(wiki.wiki.rootDir, 'wiki', 'SavedNote.md');

    // Run 1 starts immediately
    const run1Pending = await coordinator.beginRunSnapshots({
      sessionId: 'sess-queue',
      projectRoot,
      activeProvider: 'anthropic',
      inputId: 'inp-1',
      promptSummary: 'Write Turn1 note',
    });
    assert.ok(run1Pending);
    coordinator.attachRunSnapshot('run-1', run1Pending);

    // While Run 1 is active, Q8 saveFromMessage arrives with after-turn (no runId yet)
    coordinator.markPendingSaveIntent('sess-queue', {
      inputId: 'inp-save-queued',
      wikiId: wiki.wiki.id,
      wikiName: wiki.wiki.name,
      summary: 'Save assistant reply to Queued Wiki',
    });
    const queuedPending = await coordinator.beginRunSnapshots({
      sessionId: 'sess-queue',
      projectRoot,
      activeProvider: 'anthropic',
      inputId: 'inp-save-queued',
      promptSummary: 'Save assistant reply',
    });
    assert.ok(queuedPending);
    coordinator.enqueueQueuedRunIntent({
      sessionId: 'sess-queue',
      inputId: 'inp-save-queued',
      projectRoot,
      activeProvider: 'anthropic',
      pending: queuedPending,
    });
    assert.equal(coordinator.hasQueuedRunIntents('sess-queue'), true);

    // Run 1 mutates wiki/Turn1.md and settles
    await fs.writeFile(pageA, '# Turn 1\n\nInitial turn.\n', 'utf8');
    const run1Committed = await coordinator.finishRunSnapshots('run-1', {
      usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120 },
      phase: 'completed',
    });
    assert.equal(run1Committed.length, 1);
    assert.deepEqual(
      run1Committed[0]?.result.changes.map((c) => c.relPath),
      ['wiki/Turn1.md'],
    );
    await coordinator.refreshNextQueuedBaseline('sess-queue');

    // Queued Q8 input now starts as run-2 -> activates with fresh baseline (so Turn1.md is NOT attributed to run-2)
    const activated = await coordinator.activateQueuedRunSnapshot({
      sessionId: 'sess-queue',
      runId: 'run-2',
      inputId: 'inp-save-queued',
    });
    assert.ok(activated);
    assert.equal(activated.kind, 'save');
    assert.equal(activated.summary, 'Save assistant reply to Queued Wiki');
    assert.equal(coordinator.hasQueuedRunIntents('sess-queue'), false);

    // Run 2 writes SavedNote.md and settles
    await fs.writeFile(pageB, '# Saved Note\n\nVerified takeaway.\n', 'utf8');
    const run2Committed = await coordinator.finishRunSnapshots('run-2', {
      usage: { inputTokens: 210, outputTokens: 60, totalTokens: 270 },
      phase: 'completed',
    });
    assert.equal(run2Committed.length, 1);
    assert.equal(run2Committed[0]?.result.kind, 'save');
    assert.deepEqual(
      run2Committed[0]?.result.changes.map((c) => c.relPath),
      ['wiki/SavedNote.md'],
    );

    // Undo run-2 removes SavedNote.md while keeping Turn1.md intact
    await undoWikiSnapshot(wiki.wiki.rootDir, run2Committed[0]!.result.snapshotId);
    await assert.rejects(() => fs.stat(pageB));
    assert.equal(await fs.readFile(pageA, 'utf8'), '# Turn 1\n\nInitial turn.\n');

    // Queued input withdrawal cleans up pending entry cleanly
    const withdrawnPending = await coordinator.beginRunSnapshots({
      sessionId: 'sess-queue',
      projectRoot,
      activeProvider: 'anthropic',
      inputId: 'inp-withdraw',
      promptSummary: 'Will be cancelled',
    });
    assert.ok(withdrawnPending);
    coordinator.enqueueQueuedRunIntent({
      sessionId: 'sess-queue',
      inputId: 'inp-withdraw',
      projectRoot,
      activeProvider: 'anthropic',
      pending: withdrawnPending,
    });
    assert.equal(coordinator.cancelQueuedRunIntent('sess-queue', 'inp-withdraw'), true);
    assert.equal(coordinator.hasQueuedRunIntents('sess-queue'), false);
  });
});

test('Regression: unmounting all wikis on a Coder session clears wiki-mounts via session.policy.get while preserving other policy fields', async () => {
  await withSyncHarness(async ({ projectRoot, kodaxHome, store, client, coordinator }) => {
    const wiki = await store.createWiki({
      name: 'Product Wiki',
      description: 'Business rules',
      template: 'general',
      scope: 'user',
    });
    await store.setProjectMounts(projectRoot, [{ wikiId: wiki.wiki.id, readOnly: false }]);
    client.addSession({
      id: 'sess-unmount',
      projectRoot,
      provider: 'anthropic',
      policy: {
        interactions: 'wait',
        prompt: {
          context: [{ key: 'custom-rule', kind: 'rule', text: 'Keep this rule.' }],
        },
      },
    });

    await coordinator.syncSession({
      client,
      sessionId: 'sess-unmount',
      projectRoot,
      activeProvider: 'anthropic',
    });
    const session = client.sessions.get('sess-unmount')!;
    assert.ok(
      session.policy?.prompt?.context?.some((entry) => entry.key === WIKI_MOUNTS_PROMPT_KEY),
    );
    assert.ok(session.policy?.prompt?.context?.some((entry) => entry.key === 'custom-rule'));
    const accessAfterMount = JSON.parse(
      await fs.readFile(resolveWikiSessionAccessPath(kodaxHome), 'utf8'),
    ) as { sessions: Record<string, { allowedRoots: string[]; readOnlyRoots?: string[] }> };
    assert.deepEqual(accessAfterMount.sessions['sess-unmount']?.allowedRoots, [wiki.wiki.rootDir]);
    assert.equal(accessAfterMount.sessions['sess-unmount']?.readOnlyRoots, undefined);

    // Toggle mount to read-only -> readOnlyRoots must be recorded in wiki-session-access.json
    await store.setProjectMounts(projectRoot, [{ wikiId: wiki.wiki.id, readOnly: true }]);
    await coordinator.syncSession({
      client,
      sessionId: 'sess-unmount',
      projectRoot,
      activeProvider: 'anthropic',
    });
    const accessAfterReadOnly = JSON.parse(
      await fs.readFile(resolveWikiSessionAccessPath(kodaxHome), 'utf8'),
    ) as { sessions: Record<string, { allowedRoots: string[]; readOnlyRoots?: string[] }> };
    assert.deepEqual(accessAfterReadOnly.sessions['sess-unmount']?.readOnlyRoots, [
      wiki.wiki.rootDir,
    ]);

    // Unmount all wikis -> must remove wiki-mounts while keeping custom-rule and interactions
    await store.setProjectMounts(projectRoot, []);
    await coordinator.syncSession({
      client,
      sessionId: 'sess-unmount',
      projectRoot,
      activeProvider: 'anthropic',
    });
    assert.equal(session.writableRoots, undefined);
    assert.equal(session.readOnlyRoots, undefined);
    assert.equal(
      Boolean(
        session.policy?.prompt?.context?.some((entry) => entry.key === WIKI_MOUNTS_PROMPT_KEY),
      ),
      false,
    );
    assert.equal(session.policy?.interactions, 'wait');
    assert.ok(session.policy?.prompt?.context?.some((entry) => entry.key === 'custom-rule'));
    const accessAfterUnmount = JSON.parse(
      await fs.readFile(resolveWikiSessionAccessPath(kodaxHome), 'utf8'),
    ) as { sessions: Record<string, { allowedRoots: string[] }> };
    assert.deepEqual(accessAfterUnmount.sessions['sess-unmount']?.allowedRoots, []);
  });
});

test('Regression: fresh coordinator after restart clears persisted wiki-mounts when project has 0 mounts, then skips steady-state RPCs', async () => {
  await withSyncHarness(async ({ projectRoot, kodaxHome, store, client }) => {
    client.addSession({
      id: 'sess-restarted',
      projectRoot,
      provider: 'anthropic',
      policy: {
        prompt: {
          context: [
            {
              key: WIKI_MOUNTS_PROMPT_KEY,
              kind: 'reference',
              text: '## Mounted Knowledge Wikis\n- Stale Wiki',
            },
          ],
        },
      },
    });

    // Fresh coordinator has empty in-memory lastPromptBySession cache (simulating app restart)
    const restartedCoordinator = new WikiSessionSyncCoordinator({ store, kodaxHome });
    await restartedCoordinator.syncSession({
      client,
      sessionId: 'sess-restarted',
      projectRoot,
      activeProvider: 'anthropic',
    });

    const session = client.sessions.get('sess-restarted')!;
    assert.equal(
      Boolean(
        session.policy?.prompt?.context?.some((entry) => entry.key === WIKI_MOUNTS_PROMPT_KEY),
      ),
      false,
      'stale wiki-mounts persisted before restart must be cleared',
    );

    // Steady-state second sync with 0 mounts must skip both session.policy.get and session.policy.update
    const callsBefore = client.calls.length;
    await restartedCoordinator.syncSession({
      client,
      sessionId: 'sess-restarted',
      projectRoot,
      activeProvider: 'anthropic',
    });
    const steadyMethods = client.calls.slice(callsBefore).map((c) => c.method);
    assert.equal(steadyMethods.includes('session.policy.get'), false);
    assert.equal(steadyMethods.includes('session.policy.update'), false);
  });
});

test('Regression: regular session wiki sync uses ifPrompt prompt-only update so stale leases are never rebound, and retries on prompt CAS conflict', async () => {
  await withSyncHarness(async ({ projectRoot, store, client, coordinator }) => {
    const wiki = await store.createWiki({
      name: 'Automation Wiki',
      description: 'Runbook facts',
      template: 'general',
      scope: 'user',
    });
    await store.setProjectMounts(projectRoot, [{ wikiId: wiki.wiki.id, readOnly: false }]);

    client.staleLeaseIds.add('lease-expired-cred');
    client.failNextPromptUpdateConflicts = 1;
    client.addSession({
      id: 'sess-auto-reused',
      projectRoot,
      provider: 'anthropic',
      policy: {
        interactions: 'reject',
        leases: { credential: 'lease-expired-cred' },
      },
    });

    await coordinator.syncSession({
      client,
      sessionId: 'sess-auto-reused',
      projectRoot,
      activeProvider: 'anthropic',
    });

    const session = client.sessions.get('sess-auto-reused')!;
    assert.ok(
      session.policy?.prompt?.context?.some(
        (entry) => entry.key === WIKI_MOUNTS_PROMPT_KEY && entry.text.includes('Automation Wiki'),
      ),
    );
    assert.deepEqual(session.policy?.leases, { credential: 'lease-expired-cred' });
    assert.equal(session.policy?.interactions, 'reject');

    const policyUpdates = client.calls.filter((c) => c.method === 'session.policy.update');
    assert.equal(policyUpdates.length, 2, 'should retry once after prompt CAS conflict');
    for (const update of policyUpdates) {
      const params = update.params as HostCallParams<'session.policy.update'>;
      assert.equal(params.ifPrompt, null);
      assert.deepEqual(Object.keys(params.policy), ['prompt']);
    }

    // Unmounting clears prompt via ifPrompt while still preserving expired leases untouched
    await store.setProjectMounts(projectRoot, []);
    await coordinator.syncSession({
      client,
      sessionId: 'sess-auto-reused',
      projectRoot,
      activeProvider: 'anthropic',
    });
    assert.equal(session.policy?.prompt, undefined);
    assert.deepEqual(session.policy?.leases, { credential: 'lease-expired-cred' });
  });
});

test('Regression: session-access-store propagates non-ENOENT read errors instead of overwriting existing snapshot with empty data', async () => {
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-wiki-access-err-'));
  const kodaxHome = path.join(scratch, '.kodax');
  const accessPath = resolveWikiSessionAccessPath(kodaxHome);
  try {
    _resetWikiSessionAccessCacheForTests();
    // Place a directory at the snapshot path so fs.readFile fails with EISDIR (non-ENOENT)
    await fs.mkdir(accessPath, { recursive: true });
    await assert.rejects(
      () => setWikiSessionAllowedRoots(kodaxHome, 'sess-1', []),
      (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'EISDIR',
    );
    // The path must remain untouched (not replaced with an empty snapshot)
    assert.equal((await fs.stat(accessPath)).isDirectory(), true);
  } finally {
    _resetWikiSessionAccessCacheForTests();
    await fs.rm(scratch, { recursive: true, force: true });
  }
});
