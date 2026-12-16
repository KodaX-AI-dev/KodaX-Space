import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { HostCallParams, HostCallResult } from '@kodax-ai/kodax/client';
import { isSameOrAncestorPath, pathExists } from './fs-utils.js';
import { initWiki } from './init.js';
import { readWikiPolicy, writeWikiPolicy } from './manifest.js';
import { readWikiLog } from './pages.js';
import { listWikiSnapshots, undoWikiSnapshot } from './snapshots.js';
import {
  WikiProviderDisallowedError,
  type WikiMaintenanceHostClient,
  type WikiMaintenanceProgressEvent,
} from './maintenance-runner.js';
import {
  LINT_NUDGE_THRESHOLD,
  countIngestsSinceLastLint,
  parseSemanticLintFindings,
  runDeterministicWikiLint,
  runSemanticWikiLint,
  runWikiLintFix,
  type WikiLintFixItem,
} from './lint-runner.js';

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
  readonly submittedInputs: Array<HostCallParams<'input.submit'> & { text: string }>;
}

class FakeLintHostClient implements WikiMaintenanceHostClient {
  readonly sessions = new Map<string, RecordedSession>();
  readonly calls: Array<{ method: string; params: unknown }> = [];
  private seq = 0;

  constructor(
    private readonly onRun?: (ctx: {
      readonly session: RecordedSession;
      readonly runId: string;
      readonly text: string;
      readonly signal?: AbortSignal;
    }) => Promise<{
      readonly status?: 'completed' | 'failed' | 'cancelled';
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
      const id = `lint-sess-${this.seq}`;
      const recorded: RecordedSession = {
        id,
        createParams,
        settings: {},
        settingsRevision: 1,
        submittedInputs: [],
      };
      this.sessions.set(id, recorded);
      return {
        session: { id, title: createParams.title ?? '', archived: false },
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
      assert.ok(submit.text && submit.text.trim(), 'Wiki lint requires a text prompt');
      session.submittedInputs.push({ ...submit, text: submit.text });
      const runId = `run-${session.id}-${session.submittedInputs.length}`;
      return {
        input: { id: submit.requestId, sessionId: submit.sessionId, runId, phase: 'submitted' },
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
            finalText: '[]',
            usage: { inputTokens: 150, outputTokens: 60, totalTokens: 210 },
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
            code: status === 'completed' ? 'ok' : status,
            ...(outcome.message !== undefined ? { message: outcome.message } : {}),
            ...(outcome.finalText !== undefined ? { finalText: outcome.finalText } : {}),
            ...(outcome.usage ? { usage: outcome.usage } : {}),
          },
        },
      } as unknown as HostCallResult<M, 'local'>;
    }

    return {} as unknown as HostCallResult<M, 'local'>;
  }
}

async function withTempDir(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-wiki-lint-runner-'));
  try {
    await run(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('countIngestsSinceLastLint counts ingest headings after last lint/organize and triggers nudge at threshold 5', async () => {
  assert.equal(LINT_NUDGE_THRESHOLD, 5);

  await withTempDir(async (tmp) => {
    const wikiRoot = path.join(tmp, 'wiki');
    await initWiki(wikiRoot, {
      template: 'general',
      name: 'Nudge Wiki',
      description: 'Test nudge calculation',
    });

    // Initially no ingests in log.md
    const initial = await countIngestsSinceLastLint(wikiRoot);
    assert.equal(initial.ingestsSinceLastLint, 0);
    assert.equal(initial.nudgeThreshold, 5);
    assert.equal(initial.nudgeRecommended, false);

    // 4 ingests + 1 save + 1 undo -> still below threshold (4 < 5)
    await fs.writeFile(
      path.join(wikiRoot, 'log.md'),
      [
        '# Wiki Log',
        '',
        '## [2026-12-01 10:00:00] ingest | Ingest a.md',
        '## [2026-12-01 10:05:00] ingest | Ingest b.md',
        '## [2026-12-01 10:10:00] save | Save reply',
        '## [2026-12-01 10:15:00] ingest | Ingest c.md',
        '## [2026-12-01 10:20:00] undo | Reverted snapshot',
        '## [2026-12-01 10:25:00] ingest | Ingest d.md',
      ].join('\n'),
      'utf8',
    );
    const four = await countIngestsSinceLastLint(wikiRoot);
    assert.equal(four.ingestsSinceLastLint, 4);
    assert.equal(four.nudgeRecommended, false);

    // 5th ingest -> triggers nudge
    await fs.appendFile(
      path.join(wikiRoot, 'log.md'),
      '\n## [2026-12-01 10:30:00] ingest | Ingest e.md\n',
      'utf8',
    );
    const five = await countIngestsSinceLastLint(wikiRoot);
    assert.equal(five.ingestsSinceLastLint, 5);
    assert.equal(five.nudgeRecommended, true);

    // A lint entry resets the counter; 2 more ingests -> count is 2 (not recommended)
    await fs.appendFile(
      path.join(wikiRoot, 'log.md'),
      [
        '## [2026-12-01 11:00:00] lint | Lint fix (2 items)',
        '## [2026-12-01 11:05:00] ingest | Ingest f.md',
        '## [2026-12-01 11:10:00] ingest | Ingest g.md',
      ].join('\n') + '\n',
      'utf8',
    );
    const afterLint = await countIngestsSinceLastLint(wikiRoot);
    assert.equal(afterLint.ingestsSinceLastLint, 2);
    assert.equal(afterLint.nudgeRecommended, false);

    // An organize entry also resets the counter
    await fs.appendFile(
      path.join(wikiRoot, 'log.md'),
      [
        '## [2026-12-01 11:20:00] organize | Post-batch organize',
        '## [2026-12-01 11:25:00] ingest | Ingest h.md',
      ].join('\n') + '\n',
      'utf8',
    );
    const afterOrganize = await countIngestsSinceLastLint(wikiRoot);
    assert.equal(afterOrganize.ingestsSinceLastLint, 1);
    assert.equal(afterOrganize.nudgeRecommended, false);
  });
});

test('runDeterministicWikiLint combines T1 deterministic checks with nudge status', async () => {
  await withTempDir(async (tmp) => {
    const wikiRoot = path.join(tmp, 'wiki');
    await initWiki(wikiRoot, {
      template: 'general',
      name: 'Det Lint Wiki',
      description: 'Deterministic report test',
    });

    await fs.writeFile(
      path.join(wikiRoot, 'wiki', 'Architecture.md'),
      '# Architecture\n\nSee [[Missing Page]] and [[wiki/Sub.md]].\n',
      'utf8',
    );
    await fs.writeFile(
      path.join(wikiRoot, 'wiki', 'open_questions.md'),
      '# Open Questions\n\n- [[Future Topic]]\n',
      'utf8',
    );
    await fs.writeFile(
      path.join(wikiRoot, 'log.md'),
      Array.from({ length: 6 }, (_, i) => `## [2026-12-01 10:0${i}:00] ingest | doc-${i}.md`).join(
        '\n',
      ) + '\n',
      'utf8',
    );

    const report = await runDeterministicWikiLint(wikiRoot);
    assert.equal(report.pageCount, 2);
    assert.equal(report.ingestsSinceLastLint, 6);
    assert.equal(report.nudgeRecommended, true);
    assert.ok(report.issues.some((i) => i.code === 'broken_link' && i.target === 'Missing Page'));
    assert.ok(report.issues.some((i) => i.code === 'path_link' && i.target === 'wiki/Sub.md'));
    assert.ok(
      report.issues.some(
        (i) => i.code === 'frontier_redlink' && i.severity === 'info' && i.target === 'Future Topic',
      ),
    );
  });
});

test('parseSemanticLintFindings parses raw JSON, fenced JSON blocks, wrapper objects, and handles malformed output gracefully', () => {
  const rawJson = JSON.stringify([
    {
      kind: 'contradiction',
      title: 'Conflicting timeout value',
      summary: 'Page A says 30s while Page B says 60s.',
      pages: ['wiki/Page A.md', 'wiki/Page B.md'],
      suggestedFix: 'Reconcile timeout against raw/spec.md and note effective date.',
    },
  ]);
  const parsedRaw = parseSemanticLintFindings(rawJson);
  assert.equal(parsedRaw.parseWarning, undefined);
  assert.equal(parsedRaw.findings.length, 1);
  assert.equal(parsedRaw.findings[0]?.kind, 'contradiction');
  assert.deepEqual(parsedRaw.findings[0]?.pages, ['wiki/Page A.md', 'wiki/Page B.md']);

  const fenced = [
    'Here is my semantic review of the wiki:',
    '```json',
    JSON.stringify({
      findings: [
        {
          kind: 'stale_claim',
          title: 'Legacy API endpoint',
          summary: 'v1 endpoint was deprecated in Q4 release notes.',
          pages: ['wiki/API.md'],
          suggested_fix: 'Mark v1 deprecated and point to v2.',
        },
        {
          kind: 'missing-crosslink',
          title: 'Link Auth to Session',
          summary: 'Auth page discusses tokens without linking [[Session]].',
          pages: ['wiki/Auth.md', 'wiki/Session.md'],
          suggestedFix: 'Add [[Session]] crosslink.',
        },
      ],
    }),
    '```',
    'Done.',
  ].join('\n');
  const parsedFenced = parseSemanticLintFindings(fenced);
  assert.equal(parsedFenced.parseWarning, undefined);
  assert.equal(parsedFenced.findings.length, 2);
  assert.equal(parsedFenced.findings[0]?.kind, 'stale_claim');
  assert.equal(parsedFenced.findings[0]?.suggestedFix, 'Mark v1 deprecated and point to v2.');
  assert.equal(parsedFenced.findings[1]?.kind, 'missing_crosslink');

  const malformed = parseSemanticLintFindings('Sorry, I could not format JSON today.');
  assert.deepEqual(malformed.findings, []);
  assert.ok(malformed.parseWarning && malformed.parseWarning.length > 0);

  const empty = parseSemanticLintFindings('');
  assert.deepEqual(empty.findings, []);
  assert.ok(empty.parseWarning && empty.parseWarning.length > 0);
});

test('runSemanticWikiLint enforces allowedProviders and runs read-only without workspaceRoot ACL conflict', async () => {
  await withTempDir(async (tmp) => {
    const wikiRoot = path.join(tmp, 'wiki');
    await initWiki(wikiRoot, {
      template: 'research',
      name: 'Restricted Wiki',
      description: 'Private research',
    });
    const policy = (await readWikiPolicy(wikiRoot))!;
    await writeWikiPolicy(wikiRoot, { ...policy, allowedProviders: ['anthropic'] });

    const blockedClient = new FakeLintHostClient();
    await assert.rejects(
      () =>
        runSemanticWikiLint({
          wiki: { id: 'restricted', name: 'Restricted Wiki', rootDir: wikiRoot },
          hostClient: blockedClient,
          issueLeases: async () => ({ credential: 'cred-1' }),
          provider: 'openai',
        }),
      (error: unknown) => {
        assert.ok(error instanceof WikiProviderDisallowedError);
        assert.equal(error.provider, 'openai');
        return true;
      },
    );
    assert.equal(blockedClient.sessions.size, 0, 'must not create a session when provider is disallowed');

    let observedProjectRoot = '';
    const client = new FakeLintHostClient(async ({ session }) => {
      observedProjectRoot = session.createParams.projectRoot ?? '';
      assert.ok(observedProjectRoot.length > 0, 'temp projectRoot must be set');
      assert.equal(await pathExists(observedProjectRoot), true, 'temp projectRoot must exist during run');
      return {
        status: 'completed',
        finalText: [
          '```json',
          JSON.stringify([
            {
              kind: 'missing_page',
              title: 'Create Caching page',
              summary: 'Three pages mention caching strategy without a dedicated page.',
              pages: ['wiki/Architecture.md'],
              suggestedFix: 'Create wiki/Caching.md and index it.',
            },
          ]),
          '```',
        ].join('\n'),
        usage: { inputTokens: 320, outputTokens: 90, totalTokens: 410 },
      };
    });

    const result = await runSemanticWikiLint({
      wiki: { id: 'restricted', name: 'Restricted Wiki', rootDir: wikiRoot },
      hostClient: client,
      issueLeases: async () => ({ credential: 'cred-1', hostTools: 'tools-1' }),
      provider: 'anthropic',
    });

    assert.equal(result.status, 'completed');
    assert.equal(result.findings.length, 1);
    assert.equal(result.findings[0]?.kind, 'missing_page');
    assert.equal(result.usage?.totalTokens, 410);

    // Verify strict read-only session settings and Windows acl.rs safety:
    assert.equal(client.sessions.size, 1);
    const session = [...client.sessions.values()][0]!;
    assert.equal(session.createParams.temporary, true);
    assert.equal(session.createParams.policy?.interactions, 'reject');
    assert.equal(session.settings.permissionMode, 'plan');
    assert.equal(session.settings.writableRoots, undefined, 'read-only semantic lint must have no writableRoots');
    assert.deepEqual(session.settings.readOnlyRoots, [path.resolve(wikiRoot)]);
    assert.notEqual(
      path.resolve(observedProjectRoot),
      path.resolve(wikiRoot),
      'projectRoot must not equal readOnlyRoot (Windows acl.rs rejects readOnlyRoot === workspaceRoot)',
    );
    assert.equal(
      isSameOrAncestorPath(path.resolve(wikiRoot), path.resolve(observedProjectRoot)),
      false,
      'readOnlyRoot must not enclose workspaceRoot',
    );
    assert.equal(
      await pathExists(observedProjectRoot),
      false,
      'temporary read-only projectRoot must be cleaned up after run',
    );

    // Must not create any snapshot or log entry for read-only inspection
    const snapshots = await listWikiSnapshots(wikiRoot);
    assert.equal(snapshots.length, 0);
  });
});

test('runWikiLintFix runs Organize-contract selective fix with raw/ protected, creates undoable snapshot, and resets lint nudge', async () => {
  await withTempDir(async (tmp) => {
    const wikiRoot = path.join(tmp, 'wiki');
    await initWiki(wikiRoot, {
      template: 'project',
      name: 'Fixable Wiki',
      description: 'Project docs',
    });
    const policy = (await readWikiPolicy(wikiRoot))!;
    await writeWikiPolicy(wikiRoot, { ...policy, allowedProviders: ['anthropic'] });

    // Seed broken link and 5 ingest log entries
    const archPath = path.join(wikiRoot, 'wiki', 'Architecture.md');
    await fs.writeFile(archPath, '# Architecture\n\nSee [[wiki/Sub.md]] and [[Broken]].\n', 'utf8');
    await fs.writeFile(
      path.join(wikiRoot, 'log.md'),
      Array.from({ length: 5 }, (_, i) => `## [2026-12-01 09:0${i}:00] ingest | src-${i}.md`).join(
        '\n',
      ) + '\n',
      'utf8',
    );
    assert.equal((await countIngestsSinceLastLint(wikiRoot)).nudgeRecommended, true);

    const selectedItems: WikiLintFixItem[] = [
      {
        id: 'det-1',
        layer: 'deterministic',
        code: 'path_link',
        title: 'Normalize path wikilink',
        description: 'Wikilink "[[wiki/Sub.md]]" should use a bare page name.',
        pages: ['wiki/Architecture.md'],
        target: 'wiki/Sub.md',
      },
      {
        id: 'sem-1',
        layer: 'semantic',
        code: 'missing_crosslink',
        title: 'Crosslink Architecture',
        description: 'Add crosslink to Overview.',
        pages: ['wiki/Architecture.md'],
        suggestedFix: 'Link [[Overview]] in Architecture.',
      },
    ];

    // Disallowed provider rejected before session creation
    const blockedClient = new FakeLintHostClient();
    await assert.rejects(
      () =>
        runWikiLintFix({
          wiki: { id: 'fixable', name: 'Fixable Wiki', rootDir: wikiRoot },
          items: selectedItems,
          hostClient: blockedClient,
          issueLeases: async () => ({ credential: 'cred-1' }),
          provider: 'openai',
        }),
      (error: unknown) => error instanceof WikiProviderDisallowedError,
    );
    assert.equal(blockedClient.sessions.size, 0);

    // Empty selection rejected
    await assert.rejects(
      () =>
        runWikiLintFix({
          wiki: { id: 'fixable', name: 'Fixable Wiki', rootDir: wikiRoot },
          items: [],
          hostClient: blockedClient,
          issueLeases: async () => ({ credential: 'cred-1' }),
          provider: 'anthropic',
        }),
      /at least one/i,
    );

    const progressEvents: WikiMaintenanceProgressEvent[] = [];
    const client = new FakeLintHostClient(async ({ text }) => {
      assert.match(text, /Normalize path wikilink/);
      assert.match(text, /Crosslink Architecture/);
      assert.match(text, /ONLY fix the selected items/i);
      assert.match(text, /never invent/i);

      await fs.writeFile(
        archPath,
        '# Architecture\n\nSee [[Sub]] and [[Overview]].\n',
        'utf8',
      );
      return {
        status: 'completed',
        finalText: 'Fixed 2 selected lint items.',
        usage: { inputTokens: 250, outputTokens: 110, totalTokens: 360 },
      };
    });

    const fixResult = await runWikiLintFix({
      wiki: { id: 'fixable', name: 'Fixable Wiki', rootDir: wikiRoot },
      items: selectedItems,
      hostClient: client,
      issueLeases: async () => ({ credential: 'cred-1', hostTools: 'tools-1' }),
      provider: 'anthropic',
      onProgress: (event) => progressEvents.push(event),
    });

    assert.equal(fixResult.status, 'completed');
    assert.equal(fixResult.fixedItemCount, 2);
    assert.ok(fixResult.snapshotId);
    assert.equal(fixResult.changes.length, 1);
    assert.equal(fixResult.changes[0]?.relPath, 'wiki/Architecture.md');
    assert.equal(fixResult.totalAddedLines, 1);
    assert.equal(fixResult.totalRemovedLines, 1);
    assert.equal(fixResult.rawModified, false);
    assert.equal(fixResult.schemaModified, false);
    assert.equal(fixResult.usage?.totalTokens, 360);

    // Session must be temporary, accept-edits, writable wiki root, read-only raw/
    const session = [...client.sessions.values()][0]!;
    assert.equal(session.createParams.temporary, true);
    assert.equal(session.createParams.policy?.interactions, 'reject');
    assert.equal(session.settings.permissionMode, 'accept-edits');
    assert.deepEqual(session.settings.writableRoots, [path.resolve(wikiRoot)]);
    assert.deepEqual(session.settings.readOnlyRoots, [path.join(path.resolve(wikiRoot), 'raw')]);

    // Progress events emitted
    assert.ok(progressEvents.some((e) => e.kind === 'lint' && e.phase === 'organizing'));
    assert.ok(progressEvents.some((e) => e.kind === 'lint' && e.phase === 'done'));

    // log.md recorded lint entry with usage, resetting ingest nudge counter to 0
    const log = await readWikiLog(wikiRoot);
    assert.match(log.content, /\] lint \| Lint fix \(2 items\)/);
    assert.match(log.content, /360 total/);
    const nudgeAfterFix = await countIngestsSinceLastLint(wikiRoot);
    assert.equal(nudgeAfterFix.ingestsSinceLastLint, 0);
    assert.equal(nudgeAfterFix.nudgeRecommended, false);

    // One-click undo restores original page content!
    await undoWikiSnapshot(wikiRoot, fixResult.snapshotId!);
    const restored = await fs.readFile(archPath, 'utf8');
    assert.equal(restored, '# Architecture\n\nSee [[wiki/Sub.md]] and [[Broken]].\n');
  });
});
