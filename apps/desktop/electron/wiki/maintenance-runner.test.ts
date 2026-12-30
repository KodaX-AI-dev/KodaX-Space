import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { HostCallParams, HostCallResult } from '@kodax-ai/kodax/client';
import { initWiki } from './init.js';
import { assertWikiInput, type WikiInput } from './wiki-input-test-fixture.js';
import { readWikiManifest, writeWikiPolicy, readWikiPolicy } from './manifest.js';
import { listWikiSnapshots, undoWikiSnapshot } from './snapshots.js';
import { readWikiLog } from './pages.js';
import {
  ORGANIZE_RECOMMEND_MIN_FILES,
  WikiProviderDisallowedError,
  buildSingleDocIngestPrompt,
  checkWikiSourceUpdates,
  estimateWikiIngest,
  runMaintenanceTask,
  runWikiIngest,
  type WikiMaintenanceHostClient,
  type WikiMaintenanceProgressEvent,
} from './maintenance-runner.js';

interface RecordedSession {
  readonly id: string;
  readonly createParams: HostCallParams<'session.create'>;
  settings: {
    provider?: string;
    model?: string;
    permissionMode?: string;
    writableRoots?: readonly string[];
    readOnlyRoots?: readonly string[];
  };
  settingsRevision: number;
  readonly submittedInputs: WikiInput[];
}

class FakeMaintenanceHostClient implements WikiMaintenanceHostClient {
  readonly sessions = new Map<string, RecordedSession>();
  readonly calls: Array<{ method: string; params: unknown }> = [];
  readonly stoppedRunIds: string[] = [];
  private seq = 0;

  constructor(
    private readonly onRun?: (ctx: {
      readonly session: RecordedSession;
      readonly runId: string;
      readonly text: string;
      readonly signal?: AbortSignal;
    }) => Promise<{
      readonly status?: 'completed' | 'failed' | 'cancelled' | 'interrupted';
      readonly code?: string;
      readonly message?: string;
      readonly finalText?: string;
      readonly usage?: { inputTokens: number; outputTokens: number; totalTokens: number };
    }>,
  ) {}

  async call<
    M extends
      | 'session.create'
      | 'session.settings.get'
      | 'session.settings.update'
      | 'input.submit'
      | 'run.wait'
      | 'run.stop'
      | 'session.delete',
  >(
    method: M,
    params: HostCallParams<M>,
    options?: { readonly signal?: AbortSignal },
  ): Promise<HostCallResult<M, 'local'>> {
    this.calls.push({ method, params });

    if (method === 'session.create') {
      const createParams = params as HostCallParams<'session.create'>;
      this.seq += 1;
      const id = `maint-sess-${this.seq}`;
      const recorded: RecordedSession = {
        id,
        createParams,
        settings: {},
        settingsRevision: 1,
        submittedInputs: [],
      };
      this.sessions.set(id, recorded);
      return {
        session: {
          id,
          title: createParams.title ?? '',
          archived: false,
        },
      } as unknown as HostCallResult<M, 'local'>;
    }

    if (method === 'session.settings.get') {
      const { sessionId } = params as HostCallParams<'session.settings.get'>;
      const session = this.sessions.get(sessionId);
      if (!session) throw new Error(`Unknown session: ${sessionId}`);
      return {
        settings: { ...session.settings },
        revision: String(session.settingsRevision),
        workModeLocked: false,
      } as unknown as HostCallResult<M, 'local'>;
    }

    if (method === 'session.settings.update') {
      const update = params as HostCallParams<'session.settings.update'>;
      const session = this.sessions.get(update.sessionId);
      if (!session) throw new Error(`Unknown session: ${update.sessionId}`);
      const patch = update.patch;
      if ('provider' in patch) session.settings.provider = patch.provider ?? undefined;
      if ('model' in patch) session.settings.model = patch.model ?? undefined;
      if ('permissionMode' in patch) {
        session.settings.permissionMode = patch.permissionMode ?? undefined;
      }
      if ('writableRoots' in patch) {
        session.settings.writableRoots =
          patch.writableRoots === null ? undefined : [...(patch.writableRoots ?? [])];
      }
      if ('readOnlyRoots' in patch) {
        session.settings.readOnlyRoots =
          patch.readOnlyRoots === null ? undefined : [...(patch.readOnlyRoots ?? [])];
      }
      session.settingsRevision += 1;
      return {
        settings: { ...session.settings },
        revision: String(session.settingsRevision),
        workModeLocked: false,
      } as unknown as HostCallResult<M, 'local'>;
    }

    if (method === 'input.submit') {
      const submit = params as HostCallParams<'input.submit'>;
      const session = this.sessions.get(submit.sessionId);
      if (!session) throw new Error(`Unknown session: ${submit.sessionId}`);
      assertWikiInput(submit);
      session.submittedInputs.push(submit);
      const runId = `run-${session.id}-${session.submittedInputs.length}`;
      return {
        input: {
          id: submit.requestId,
          sessionId: submit.sessionId,
          runId,
          phase: 'submitted',
        },
      } as unknown as HostCallResult<M, 'local'>;
    }

    if (method === 'run.wait') {
      const wait = params as HostCallParams<'run.wait'>;
      const match = [...this.sessions.values()].find((s) => wait.runId.startsWith(`run-${s.id}-`));
      if (!match) throw new Error(`Unknown run: ${wait.runId}`);
      const lastInput = match.submittedInputs[match.submittedInputs.length - 1]!;
      const outcome = this.onRun
        ? await this.onRun({
            session: match,
            runId: wait.runId,
            text: lastInput.text,
            signal: options?.signal,
          })
        : {
            status: 'completed' as const,
            usage: { inputTokens: 200, outputTokens: 80, totalTokens: 280 },
          };
      const status = outcome.status ?? 'completed';
      return {
        run: {
          id: wait.runId,
          sessionId: match.id,
          phase: status,
          provider: match.settings.provider ?? 'anthropic',
          outcome: {
            status,
            effects: 'known',
            code: outcome.code ?? (status === 'completed' ? 'ok' : status),
            ...(outcome.message ? { message: outcome.message } : {}),
            ...(outcome.finalText ? { finalText: outcome.finalText } : {}),
            ...(outcome.usage ? { usage: outcome.usage } : {}),
          },
        },
      } as unknown as HostCallResult<M, 'local'>;
    }

    if (method === 'run.stop') {
      const { runId } = params as HostCallParams<'run.stop'>;
      this.stoppedRunIds.push(runId);
      return {} as unknown as HostCallResult<M, 'local'>;
    }

    if (method === 'session.delete') {
      return {} as unknown as HostCallResult<M, 'local'>;
    }

    throw new Error(`Unexpected host method: ${String(method)}`);
  }
}

async function withHarness(
  run: (ctx: {
    readonly base: string;
    readonly kodaxHome: string;
    readonly wikiRoot: string;
    readonly docsDir: string;
  }) => Promise<void>,
): Promise<void> {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-wiki-maint-'));
  const kodaxHome = path.join(base, '.kodax');
  const wikiRoot = path.join(kodaxHome, 'wikis', 'research');
  const docsDir = path.join(base, 'sources');
  await fs.mkdir(docsDir, { recursive: true });
  await initWiki(wikiRoot, {
    template: 'research',
    name: 'Research Wiki',
    description: 'Benchmarks and papers',
    kodaxHome,
  });
  try {
    await run({ base, kodaxHome, wikiRoot, docsDir });
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
}

test('estimateWikiIngest computes bytes, binary flags, token estimates, Organize recommendation at >=3 files, and ADR-091 reserved warnings', async () => {
  await withHarness(async ({ kodaxHome, wikiRoot, docsDir }) => {
    const md1 = path.join(docsDir, 'paper-1.md');
    const pdf2 = path.join(docsDir, 'deck-2.pdf');
    const env3 = path.join(docsDir, '.env');
    await fs.writeFile(md1, '# Paper 1\n\nContent '.repeat(200), 'utf8');
    await fs.writeFile(pdf2, Buffer.alloc(24_000, 0x25));
    await fs.writeFile(env3, 'FOO=bar\n', 'utf8');

    const smallEstimate = await estimateWikiIngest({
      wiki: { id: 'research', name: 'Research Wiki', rootDir: wikiRoot },
      filePaths: [md1, pdf2],
      kodaxHome,
    });
    assert.equal(smallEstimate.files.length, 2);
    assert.equal(smallEstimate.organizeRecommended, false);
    assert.equal(smallEstimate.files[0]?.needsBinaryExtraction, false);
    assert.equal(smallEstimate.files[1]?.needsBinaryExtraction, true);
    assert.equal(smallEstimate.files[1]?.binaryFormat, 'PDF');
    assert.ok(smallEstimate.ingestEstimatedTotalTokens > 0);
    assert.equal(smallEstimate.totalEstimatedTokens, smallEstimate.ingestEstimatedTotalTokens);

    const batchEstimate = await estimateWikiIngest({
      wiki: { id: 'research', name: 'Research Wiki', rootDir: wikiRoot },
      filePaths: [md1, pdf2, env3],
      kodaxHome,
    });
    assert.equal(ORGANIZE_RECOMMEND_MIN_FILES, 3);
    assert.equal(batchEstimate.organizeRecommended, true);
    assert.ok(batchEstimate.organizeEstimatedTotalTokens > 0);
    assert.equal(
      batchEstimate.totalEstimatedTokens,
      batchEstimate.ingestEstimatedTotalTokens + batchEstimate.organizeEstimatedTotalTokens,
    );
    assert.ok(batchEstimate.reservedNameWarnings.some((w) => w.relPath === 'raw/.env'));
    assert.ok(batchEstimate.files[2]?.reservedNameWarning);
  });
});

test('runWikiIngest refuses disallowed provider BEFORE copying files or opening any v2 session', async () => {
  await withHarness(async ({ wikiRoot, docsDir }) => {
    const policy = (await readWikiPolicy(wikiRoot))!;
    await writeWikiPolicy(wikiRoot, { ...policy, allowedProviders: ['anthropic'] });

    const doc = path.join(docsDir, 'secret.md');
    await fs.writeFile(doc, '# Confidential\n', 'utf8');

    const client = new FakeMaintenanceHostClient();
    await assert.rejects(
      () =>
        runWikiIngest({
          wiki: { id: 'research', name: 'Research Wiki', rootDir: wikiRoot },
          filePaths: [doc],
          provider: 'openai',
          client,
          issueLeases: async () => ({ credential: 'cred-1', hostTools: 'tools-1' }),
        }),
      (err: unknown) => {
        assert.ok(err instanceof WikiProviderDisallowedError);
        assert.equal(err.code, 'WIKI_PROVIDER_DISALLOWED');
        assert.equal(err.provider, 'openai');
        assert.deepEqual(err.allowedProviders, ['anthropic']);
        return true;
      },
    );

    assert.equal(client.calls.length, 0);
    const rawEntries = await fs.readdir(path.join(wikiRoot, 'raw'));
    assert.deepEqual(rawEntries, []);
  });
});

test('runWikiIngest rotates fresh temporary:true sessions per doc, protects raw/ via readOnlyRoots, runs optional Organize in its own snapshot, and writes token usage to log.md', async () => {
  await withHarness(async ({ kodaxHome, wikiRoot, docsDir }) => {
    const doc1 = path.join(docsDir, 'alpha.md');
    const doc2 = path.join(docsDir, 'beta.pdf');
    const doc3 = path.join(docsDir, 'gamma.md');
    await fs.writeFile(doc1, '# Alpha\nFact A = 42.\n', 'utf8');
    await fs.writeFile(doc2, Buffer.from('%PDF-1.4 binary bytes'));
    await fs.writeFile(doc3, '# Gamma\nFact C = 99.\n', 'utf8');

    let step = 0;
    const client = new FakeMaintenanceHostClient(async ({ text }) => {
      step += 1;
      if (step <= 3) {
        const pagePath = path.join(wikiRoot, 'wiki', `Doc-${step}.md`);
        await fs.writeFile(pagePath, `# Doc ${step}\n\nIngested from prompt.\n`, 'utf8');
        return {
          status: 'completed',
          usage: { inputTokens: 100 * step, outputTokens: 40 * step, totalTokens: 140 * step },
        };
      }
      // Step 4: Organize pass
      assert.match(text, /Organize/i);
      const indexPath = path.join(wikiRoot, 'index.md');
      const existing = await fs.readFile(indexPath, 'utf8');
      await fs.writeFile(indexPath, `${existing}\n- [[Doc-1]]\n- [[Doc-2]]\n- [[Doc-3]]\n`, 'utf8');
      return {
        status: 'completed',
        usage: { inputTokens: 500, outputTokens: 200, totalTokens: 700 },
      };
    });

    const events: WikiMaintenanceProgressEvent[] = [];
    const leasedSessions: string[] = [];

    const result = await runWikiIngest({
      wiki: { id: 'research', name: 'Research Wiki', rootDir: wikiRoot },
      filePaths: [doc1, doc2, doc3],
      provider: 'anthropic',
      model: 'claude-sonnet-4-5',
      runOrganizeAfterBatch: true,
      kodaxHome,
      client,
      issueLeases: async (_client, sessionId) => {
        leasedSessions.push(sessionId);
        return { credential: `cred-${sessionId}`, hostTools: `tools-${sessionId}` };
      },
      extractBinary: async (format) => {
        assert.equal(format, 'PDF');
        return { text: 'Beta PDF extracted text: metric B = 77.' };
      },
      onProgress: (ev) => {
        events.push(ev);
      },
    });

    assert.equal(result.status, 'done');
    assert.equal(result.items.length, 3);
    assert.equal(result.organize?.status, 'completed');
    // 3 per-doc rotating sessions + 1 dedicated Organize session = 4 distinct sessions
    assert.equal(client.sessions.size, 4);
    assert.equal(leasedSessions.length, 4);

    const expectedRawDir = path.join(path.resolve(wikiRoot), 'raw');
    for (const session of client.sessions.values()) {
      assert.equal(session.createParams.temporary, true);
      assert.equal(session.createParams.projectRoot, path.resolve(wikiRoot));
      assert.equal(session.createParams.policy?.interactions, 'reject');
      assert.equal(session.createParams.policy?.defaultSkill?.name, 'wiki');
      assert.equal(session.settings.permissionMode, 'accept-edits');
      assert.equal(session.settings.provider, 'anthropic');
      assert.equal(session.settings.model, 'claude-sonnet-4-5');
      assert.deepEqual(session.settings.writableRoots, [path.resolve(wikiRoot)]);
      assert.deepEqual(session.settings.readOnlyRoots, [expectedRawDir]);
      assert.equal(session.submittedInputs.length, 1);
      assert.equal(session.submittedInputs[0]?.leases?.credential, `cred-${session.id}`);
    }

    // Verify doc 2 (PDF) prompt references its .wiki/extracted/ shadow file
    const secondSession = [...client.sessions.values()][1]!;
    assert.match(secondSession.submittedInputs[0]!.text, /\.wiki\/extracted\/.+\.md/);

    // Verify manifest recorded all 3 raw sources and PDF shadow
    const manifest = await readWikiManifest(wikiRoot);
    assert.equal(manifest.sources.length, 3);
    const pdfEntry = manifest.sources.find((s) => s.relPath === 'raw/beta.pdf');
    assert.ok(pdfEntry);
    assert.equal(pdfEntry.extractedPaths?.length, 1);

    // Verify snapshots: 3 ingest + 1 organize = 4 independent snapshots
    const snapshots = await listWikiSnapshots(wikiRoot);
    assert.equal(snapshots.length, 4);
    assert.equal(snapshots[0]?.kind, 'organize');
    assert.equal(snapshots[1]?.kind, 'ingest');

    // Undoing Organize only reverts index.md, keeping all 3 ingested pages intact
    await undoWikiSnapshot(wikiRoot, result.organize!.snapshotId!);
    const doc1Exists = await fs.stat(path.join(wikiRoot, 'wiki', 'Doc-1.md')).then(
      () => true,
      () => false,
    );
    assert.equal(doc1Exists, true);

    // Verify aggregate token usage (140 + 280 + 420 + 700 = 1540) and log.md usage entries
    assert.deepEqual(result.usage, {
      inputTokens: 1100,
      outputTokens: 440,
      totalTokens: 1540,
    });
    const log = await readWikiLog(wikiRoot);
    assert.match(log.content, /Usage: 100 in \/ 40 out \/ 140 total/);
    assert.match(log.content, /Usage: 500 in \/ 200 out \/ 700 total/);

    // Verify progress phases
    const phases = events.map((e) => e.phase);
    assert.ok(phases.includes('extracting'));
    assert.ok(phases.includes('ingesting'));
    assert.ok(phases.includes('organizing'));
    assert.equal(phases[phases.length - 1], 'done');
  });
});

test('runWikiIngest preserves existing raw/ versions (Q4) and checkWikiSourceUpdates detects then clears after re-ingest', async () => {
  await withHarness(async ({ kodaxHome, wikiRoot, docsDir }) => {
    const originFile = path.join(docsDir, 'spec.md');
    await fs.writeFile(originFile, '# Spec v1\nLimit = 10.\n', 'utf8');

    const client = new FakeMaintenanceHostClient(async () => ({
      status: 'completed',
      usage: { inputTokens: 50, outputTokens: 20, totalTokens: 70 },
    }));

    // Initial ingest
    const first = await runWikiIngest({
      wiki: { id: 'research', name: 'Research Wiki', rootDir: wikiRoot },
      filePaths: [originFile],
      provider: 'anthropic',
      kodaxHome,
      client,
      issueLeases: async () => ({ credential: 'c', hostTools: 't' }),
    });
    assert.equal(first.items[0]?.rawRelPath, 'raw/spec.md');

    // No updates yet
    assert.deepEqual(await checkWikiSourceUpdates(wikiRoot, { kodaxHome }), []);

    // Modify origin file on disk
    await fs.writeFile(originFile, '# Spec v2\nLimit = 25.\n', 'utf8');
    const detected = await checkWikiSourceUpdates(wikiRoot, { kodaxHome });
    assert.equal(detected.length, 1);
    assert.equal(detected[0]?.origin, path.resolve(originFile));
    assert.equal(detected[0]?.relPath, 'raw/spec.md');

    // Re-ingest as new version -> MUST preserve raw/spec.md untouched and create versioned sibling
    const second = await runWikiIngest({
      wiki: { id: 'research', name: 'Research Wiki', rootDir: wikiRoot },
      filePaths: [originFile],
      provider: 'anthropic',
      reingestAsNewVersion: true,
      kodaxHome,
      client,
      issueLeases: async () => ({ credential: 'c', hostTools: 't' }),
    });
    const newRel = second.items[0]?.rawRelPath;
    assert.ok(newRel && newRel !== 'raw/spec.md', `expected versioned raw path, got ${newRel}`);
    assert.match(newRel, /^raw\/spec-\d{8}-v2\.md$/);

    // Original v1 in raw/ is intact!
    assert.equal(await fs.readFile(path.join(wikiRoot, 'raw/spec.md'), 'utf8'), '# Spec v1\nLimit = 10.\n');
    assert.equal(await fs.readFile(path.join(wikiRoot, newRel), 'utf8'), '# Spec v2\nLimit = 25.\n');

    // Now that v2 matches the current origin hash, checkWikiSourceUpdates returns empty!
    assert.deepEqual(await checkWikiSourceUpdates(wikiRoot, { kodaxHome }), []);
  });
});

test('estimateWikiIngest and runWikiIngest skip unchanged duplicate files without creating v2 copies or calling LLM', async () => {
  await withHarness(async ({ kodaxHome, wikiRoot, docsDir }) => {
    const fileA = path.join(docsDir, 'budget.csv');
    const copyDir = path.join(docsDir, 'copy');
    await fs.mkdir(copyDir, { recursive: true });
    const fileACopy = path.join(copyDir, 'budget.csv');
    const fileB = path.join(docsDir, 'new-notes.md');
    await fs.writeFile(fileA, 'item,amount\ndesign,2900000\n', 'utf8');
    await fs.writeFile(fileACopy, 'item,amount\ndesign,2900000\n', 'utf8');
    await fs.writeFile(fileB, '# New Notes\nFresh content.\n', 'utf8');

    const client = new FakeMaintenanceHostClient(async () => ({
      status: 'completed',
      usage: { inputTokens: 80, outputTokens: 30, totalTokens: 110 },
    }));

    // Initial ingest of fileA
    const first = await runWikiIngest({
      wiki: { id: 'biz', name: 'Biz Wiki', rootDir: wikiRoot },
      filePaths: [fileA],
      provider: 'anthropic',
      kodaxHome,
      client,
      issueLeases: async () => ({ credential: 'c', hostTools: 't' }),
    });
    assert.equal(first.items[0]?.status, 'completed');
    assert.equal(first.items[0]?.rawRelPath, 'raw/budget.csv');
    const sessionsAfterFirst = client.sessions.size;

    // Re-estimating the same unchanged file (or same-name copy with identical SHA-256) marks it unchanged with 0 tokens
    const estimate = await estimateWikiIngest({
      wiki: { id: 'biz', name: 'Biz Wiki', rootDir: wikiRoot },
      filePaths: [fileA, fileACopy, fileB],
      kodaxHome,
    });
    assert.equal(estimate.files[0]?.unchanged, true);
    assert.equal(estimate.files[0]?.existingRawRelPath, 'raw/budget.csv');
    assert.equal(estimate.files[0]?.estimatedTotalTokens, 0);
    assert.equal(estimate.files[1]?.unchanged, true);
    assert.equal(estimate.files[1]?.existingRawRelPath, 'raw/budget.csv');
    assert.equal(estimate.files[1]?.estimatedTotalTokens, 0);
    assert.equal(estimate.files[2]?.unchanged, undefined);
    assert.equal(estimate.organizeRecommended, false, 'unchanged files must not trigger Organize recommendation');

    // Re-running ingest on unchanged fileA alone must skip without creating v2 or invoking any Host session
    const progressEvents: WikiMaintenanceProgressEvent[] = [];
    const second = await runWikiIngest({
      wiki: { id: 'biz', name: 'Biz Wiki', rootDir: wikiRoot },
      filePaths: [fileA],
      provider: 'anthropic',
      kodaxHome,
      client,
      issueLeases: async () => ({ credential: 'c', hostTools: 't' }),
      onProgress: (event) => progressEvents.push(event),
    });
    assert.equal(second.status, 'done');
    assert.equal(second.items[0]?.status, 'skipped');
    assert.equal(second.items[0]?.rawRelPath, 'raw/budget.csv');
    assert.equal(second.pagesChanged, 0);
    assert.deepEqual(second.snapshotIds, []);
    assert.equal(second.usage, undefined);
    assert.equal(client.sessions.size, sessionsAfterFirst, 'must not open a maintenance session for unchanged file');
    assert.equal(progressEvents.at(-1)?.skippedFiles, 1);

    // No v2 file created under raw/
    const rawEntries = await fs.readdir(path.join(wikiRoot, 'raw'));
    assert.deepEqual(rawEntries, ['budget.csv']);

    // Mixed batch: skips unchanged fileA, ingests only new fileB
    const mixed = await runWikiIngest({
      wiki: { id: 'biz', name: 'Biz Wiki', rootDir: wikiRoot },
      filePaths: [fileA, fileB],
      provider: 'anthropic',
      kodaxHome,
      client,
      issueLeases: async () => ({ credential: 'c', hostTools: 't' }),
    });
    assert.equal(mixed.status, 'done');
    assert.equal(mixed.items[0]?.status, 'skipped');
    assert.equal(mixed.items[1]?.status, 'completed');
    assert.equal(client.sessions.size, sessionsAfterFirst + 1);
  });
});

test('buildSingleDocIngestPrompt omits local filesystem absolute origin paths while keeping filenames and URLs', async () => {
  await withHarness(async ({ wikiRoot }) => {
    const localPrompt = buildSingleDocIngestPrompt({
      wiki: { id: 'biz', name: 'Biz Wiki', rootDir: wikiRoot },
      rawRelPath: 'raw/budget.csv',
      origin: '/Users/erica/Documents/budget.csv',
      extractedPaths: [],
    });
    assert.doesNotMatch(localPrompt, /\/Users\/erica\/Documents/);
    assert.match(localPrompt, /budget\.csv/);

    const winPrompt = buildSingleDocIngestPrompt({
      wiki: { id: 'biz', name: 'Biz Wiki', rootDir: wikiRoot },
      rawRelPath: 'raw/budget.csv',
      origin: 'C:\\Users\\erica\\Documents\\budget.csv',
      extractedPaths: [],
    });
    assert.doesNotMatch(winPrompt, /C:\\Users\\erica\\Documents/);
    assert.match(winPrompt, /budget\.csv/);

    const urlPrompt = buildSingleDocIngestPrompt({
      wiki: { id: 'biz', name: 'Biz Wiki', rootDir: wikiRoot },
      rawRelPath: 'raw/spec.md',
      origin: 'https://example.com/docs/spec.md',
      extractedPaths: [],
    });
    assert.match(urlPrompt, /https:\/\/example\.com\/docs\/spec\.md/);
  });
});

test('runWikiIngest supports cancellation via AbortSignal, calls run.stop, skips remaining docs and Organize', async () => {
  await withHarness(async ({ kodaxHome, wikiRoot, docsDir }) => {
    const doc1 = path.join(docsDir, 'one.md');
    const doc2 = path.join(docsDir, 'two.md');
    const doc3 = path.join(docsDir, 'three.md');
    await fs.writeFile(doc1, '# One\n', 'utf8');
    await fs.writeFile(doc2, '# Two\n', 'utf8');
    await fs.writeFile(doc3, '# Three\n', 'utf8');

    const controller = new AbortController();
    let runCount = 0;
    const client = new FakeMaintenanceHostClient(async ({ signal }) => {
      runCount += 1;
      if (runCount === 1) {
        await fs.writeFile(path.join(wikiRoot, 'wiki', 'One.md'), '# One\n', 'utf8');
        return { status: 'completed', usage: { inputTokens: 80, outputTokens: 20, totalTokens: 100 } };
      }
      // Abort while doc 2 is running
      controller.abort();
      if (signal?.aborted) {
        return { status: 'cancelled' };
      }
      return { status: 'cancelled' };
    });

    const events: WikiMaintenanceProgressEvent[] = [];
    const result = await runWikiIngest({
      wiki: { id: 'research', name: 'Research Wiki', rootDir: wikiRoot },
      filePaths: [doc1, doc2, doc3],
      provider: 'anthropic',
      runOrganizeAfterBatch: true,
      kodaxHome,
      client,
      issueLeases: async () => ({ credential: 'c', hostTools: 't' }),
      signal: controller.signal,
      onProgress: (ev) => events.push(ev),
    });

    assert.equal(result.status, 'cancelled');
    assert.equal(client.sessions.size, 2);
    assert.equal(client.stoppedRunIds.length, 1);
    assert.equal(result.organize, undefined);
    assert.equal(events[events.length - 1]?.phase, 'cancelled');
    assert.equal(result.items.filter((i) => i.status === 'completed').length, 1);
  });
});

test('runMaintenanceTask keeps its temporary session and input until a waiting Run finishes', async () => {
  await withHarness(async ({ wikiRoot }) => {
    const waits: string[] = [];
    const client = new FakeMaintenanceHostClient(async ({ runId }) => {
      waits.push(runId);
      if (waits.length <= 2) {
        throw Object.assign(new Error('Still waiting'), {
          kodaxCode: 'timeout',
          reason: 'run_waiting',
        });
      }
      await fs.writeFile(path.join(wikiRoot, 'wiki', 'Summary.md'), '# Summary');
      return { status: 'completed', finalText: 'done' };
    });
    const result = await runMaintenanceTask({
      wiki: { id: 'research', name: 'Research Wiki', rootDir: wikiRoot },
      kind: 'organize',
      summary: 'Organize',
      prompt: 'Summarize wiki.',
      provider: 'anthropic',
      client,
      issueLeases: async () => ({ credential: 'c', hostTools: 't' }),
    });
    assert.equal(result.finalText, 'done');
    assert.deepEqual(waits, [result.runId, result.runId, result.runId]);
    assert.equal(client.calls.filter(({ method }) => method === 'input.submit').length, 1);
    assert.equal((await listWikiSnapshots(wikiRoot)).length, 1);
  });
});

test('runMaintenanceTask is directly reusable for non-ingest maintenance tasks (e.g. T7 lint/fix)', async () => {
  await withHarness(async ({ wikiRoot }) => {
    const client = new FakeMaintenanceHostClient(async () => ({
      status: 'completed',
      finalText: '{"issues":[]}',
      usage: { inputTokens: 120, outputTokens: 30, totalTokens: 150 },
    }));

    const taskResult = await runMaintenanceTask({
      wiki: { id: 'research', name: 'Research Wiki', rootDir: wikiRoot },
      kind: 'lint',
      summary: 'Semantic lint check',
      prompt: 'Inspect wiki for contradictions.',
      provider: 'anthropic',
      captureSnapshot: false,
      client,
      issueLeases: async () => ({ credential: 'c', hostTools: 't' }),
    });

    assert.equal(taskResult.status, 'completed');
    assert.equal(taskResult.finalText, '{"issues":[]}');
    assert.equal(taskResult.snapshot, undefined);
    assert.deepEqual(taskResult.usage, { inputTokens: 120, outputTokens: 30, totalTokens: 150 });
  });
});

test('runMaintenanceTask and runWikiIngest treat output_limit interruption as a failure with preserved partial finalText, not user cancellation', async () => {
  await withHarness(async ({ kodaxHome, wikiRoot, docsDir }) => {
    const firstDoc = path.join(docsDir, 'first.md');
    const secondDoc = path.join(docsDir, 'second.md');
    await fs.writeFile(firstDoc, '# First\n\nContent A.\n', 'utf8');
    await fs.writeFile(secondDoc, '# Second\n\nContent B.\n', 'utf8');

    let calls = 0;
    const client = new FakeMaintenanceHostClient(async () => {
      calls += 1;
      if (calls === 1) {
        return {
          status: 'interrupted',
          code: 'output_limit',
          finalText: 'Partial answer before truncation',
        };
      }
      return { status: 'completed', finalText: 'Second succeeded' };
    });

    const single = await runMaintenanceTask({
      wiki: { id: 'research', name: 'Research Wiki', rootDir: wikiRoot },
      kind: 'lint',
      summary: 'Lint',
      prompt: 'Inspect.',
      provider: 'anthropic',
      captureSnapshot: false,
      client,
      issueLeases: async () => ({ credential: 'c', hostTools: 't' }),
    });
    assert.equal(single.status, 'interrupted');
    assert.equal(single.outcomeCode, 'output_limit');
    assert.equal(single.finalText, 'Partial answer before truncation');
    assert.match(single.error ?? '', /output limit/i);

    calls = 0;
    const ingest = await runWikiIngest({
      wiki: { id: 'research', name: 'Research Wiki', rootDir: wikiRoot },
      filePaths: [firstDoc, secondDoc],
      provider: 'anthropic',
      kodaxHome,
      client,
      issueLeases: async () => ({ credential: 'c', hostTools: 't' }),
    });
    assert.equal(ingest.items[0]?.status, 'failed');
    assert.match(ingest.items[0]?.error ?? '', /output limit/i);
    assert.equal(ingest.items[1]?.status, 'completed');
  });
});

test('runWikiIngest captures baseline BEFORE staging so undo reverts raw/, .wiki/extracted/, manifest.json, and wiki/ while keeping pre-existing raw/', async () => {
  await withHarness(async ({ kodaxHome, wikiRoot, docsDir }) => {
    const keepRawPath = path.join(wikiRoot, 'raw', 'keep.txt');
    await fs.writeFile(keepRawPath, 'keep me forever\n', 'utf8');
    const { registerRawSource } = await import('./manifest.js');
    await registerRawSource(wikiRoot, 'raw/keep.txt', { origin: 'manual' });

    const pdfPath = path.join(docsDir, 'quarterly.pdf');
    await fs.writeFile(pdfPath, Buffer.from('%PDF-1.7 quarterly report bytes'));

    const client = new FakeMaintenanceHostClient(async () => {
      await fs.writeFile(
        path.join(wikiRoot, 'wiki', 'Quarterly.md'),
        '# Quarterly\n\nRevenue grew 20%.\n',
        'utf8',
      );
      return {
        status: 'completed',
        usage: { inputTokens: 150, outputTokens: 50, totalTokens: 200 },
      };
    });

    const result = await runWikiIngest({
      wiki: { id: 'research', name: 'Research Wiki', rootDir: wikiRoot },
      filePaths: [pdfPath],
      provider: 'anthropic',
      kodaxHome,
      client,
      issueLeases: async () => ({ credential: 'c', hostTools: 't' }),
      extractBinary: async () => ({ text: 'Quarterly report: revenue grew 20%.' }),
    });

    assert.equal(result.status, 'done');
    const item = result.items[0]!;
    assert.ok(item.snapshotId);
    assert.equal(item.rawRelPath, 'raw/quarterly.pdf');
    assert.equal(item.extractedPaths.length, 1);
    const extractedRel = item.extractedPaths[0]!;

    // Verify all artifacts exist before undo
    assert.ok(await fs.stat(path.join(wikiRoot, 'raw', 'quarterly.pdf')));
    assert.ok(await fs.stat(path.join(wikiRoot, extractedRel)));
    assert.ok(await fs.stat(path.join(wikiRoot, 'wiki', 'Quarterly.md')));
    const manifestBefore = await readWikiManifest(wikiRoot);
    assert.deepEqual(
      manifestBefore.sources.map((s) => s.relPath).sort(),
      ['raw/keep.txt', 'raw/quarterly.pdf'],
    );

    // Undo the ingest snapshot
    await undoWikiSnapshot(wikiRoot, item.snapshotId);

    // All newly staged & generated files + manifest entry must be gone
    await assert.rejects(() => fs.stat(path.join(wikiRoot, 'raw', 'quarterly.pdf')));
    await assert.rejects(() => fs.stat(path.join(wikiRoot, extractedRel)));
    await assert.rejects(() => fs.stat(path.join(wikiRoot, 'wiki', 'Quarterly.md')));
    const manifestAfter = await readWikiManifest(wikiRoot);
    assert.deepEqual(
      manifestAfter.sources.map((s) => s.relPath),
      ['raw/keep.txt'],
    );
    // Pre-existing raw file is untouched
    assert.equal(await fs.readFile(keepRawPath, 'utf8'), 'keep me forever\n');
  });
});

test('runWikiIngest records undoable snapshot when binary extraction fails after staging raw/', async () => {
  await withHarness(async ({ kodaxHome, wikiRoot, docsDir }) => {
    const brokenPdf = path.join(docsDir, 'corrupt.pdf');
    await fs.writeFile(brokenPdf, Buffer.from('%PDF-1.7 corrupt bytes'));

    const client = new FakeMaintenanceHostClient();
    const result = await runWikiIngest({
      wiki: { id: 'research', name: 'Research Wiki', rootDir: wikiRoot },
      filePaths: [brokenPdf],
      provider: 'anthropic',
      kodaxHome,
      client,
      issueLeases: async () => ({ credential: 'c', hostTools: 't' }),
      extractBinary: async () => {
        throw new Error('Corrupt PDF stream');
      },
    });

    assert.equal(result.status, 'failed');
    const item = result.items[0]!;
    assert.equal(item.status, 'failed');
    assert.ok(item.snapshotId, 'failed staging should produce an undoable snapshot');
    assert.ok(await fs.stat(path.join(wikiRoot, 'raw', 'corrupt.pdf')));

    await undoWikiSnapshot(wikiRoot, item.snapshotId);
    await assert.rejects(() => fs.stat(path.join(wikiRoot, 'raw', 'corrupt.pdf')));
  });
});
