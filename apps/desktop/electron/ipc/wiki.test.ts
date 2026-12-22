import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  invokeChannels,
  pushChannels,
  type WikiMaintenanceProgressT,
} from '@kodax-space/space-ipc-schema';
import type { HostCallParams, HostCallResult } from '@kodax-ai/kodax/client';
import {
  beginWikiSnapshot,
  finishWikiSnapshot,
  type WikiMaintenanceHostClient,
} from '../wiki/index.js';
import { WikiRegistryStore } from '../wiki/registry-store.js';
import { assertWikiInput } from '../wiki/wiki-input-test-fixture.js';
import { WikiSessionSyncCoordinator } from '../wiki/session-sync.js';
import { createWikiHandlers, type WikiSaveSessionTarget } from './wiki.js';

async function withWikiIpcHarness(
  run: (ctx: {
    readonly root: string;
    readonly projectRoot: string;
    readonly store: WikiRegistryStore;
    readonly sessionSync: WikiSessionSyncCoordinator;
    readonly handlers: ReturnType<typeof createWikiHandlers>;
    readonly openedPaths: string[];
    readonly allowedProjects: Set<string>;
    readonly sessions: Map<string, WikiSaveSessionTarget>;
    readonly progressEvents: WikiMaintenanceProgressT[];
    readonly pickedFiles: string[];
    readonly setRunHook: (
      hook:
        | ((
            text: string,
            signal?: AbortSignal,
          ) => Promise<
            'completed' | 'cancelled' | { readonly status: 'completed' | 'cancelled'; readonly finalText?: string }
          >)
        | null,
    ) => void;
  }) => Promise<void>,
): Promise<void> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'kodax-wiki-ipc-'));
  const kodaxHome = path.join(root, '.kodax');
  const projectRoot = path.join(root, 'workspace', 'demo');
  await fs.mkdir(projectRoot, { recursive: true });
  const allowedProjects = new Set([path.resolve(projectRoot)]);
  const openedPaths: string[] = [];
  const sessions = new Map<string, WikiSaveSessionTarget>();
  const progressEvents: WikiMaintenanceProgressT[] = [];
  const pickedFiles: string[] = [];
  let runHook:
    | ((
        text: string,
        signal?: AbortSignal,
      ) => Promise<
        'completed' | 'cancelled' | { readonly status: 'completed' | 'cancelled'; readonly finalText?: string }
      >)
    | null = null;

  let fakeSeq = 0;
  const fakeInputByRun = new Map<string, { sessionId: string; text: string }>();
  const fakeHostClient: WikiMaintenanceHostClient = {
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
      if (method === 'session.create') {
        fakeSeq += 1;
        return { session: { id: `ipc-maint-${fakeSeq}`, title: '', archived: false } } as unknown as HostCallResult<M, 'local'>;
      }
      if (method === 'session.settings.get') {
        return { settings: { provider: 'anthropic' }, revision: '1', workModeLocked: false } as unknown as HostCallResult<M, 'local'>;
      }
      if (method === 'session.settings.update') {
        return { settings: { provider: 'anthropic' }, revision: '2', workModeLocked: false } as unknown as HostCallResult<M, 'local'>;
      }
      if (method === 'input.submit') {
        const p = params as HostCallParams<'input.submit'>;
        assertWikiInput(p);
        const runId = `run-${p.sessionId}`;
        fakeInputByRun.set(runId, { sessionId: p.sessionId, text: p.text });
        return {
          input: { id: p.requestId, sessionId: p.sessionId, runId, phase: 'submitted' },
        } as unknown as HostCallResult<M, 'local'>;
      }
      if (method === 'run.wait') {
        const p = params as HostCallParams<'run.wait'>;
        const meta = fakeInputByRun.get(p.runId)!;
        const hookResult = runHook ? await runHook(meta.text, options?.signal) : 'completed';
        const status = typeof hookResult === 'string' ? hookResult : hookResult.status;
        const finalText = typeof hookResult === 'string' ? undefined : hookResult.finalText;
        return {
          run: {
            id: p.runId,
            sessionId: meta.sessionId,
            phase: status,
            provider: 'anthropic',
            outcome: {
              status,
              effects: 'known',
              code: status === 'completed' ? 'ok' : status,
              ...(finalText !== undefined ? { finalText } : {}),
              usage: { inputTokens: 120, outputTokens: 40, totalTokens: 160 },
            },
          },
        } as unknown as HostCallResult<M, 'local'>;
      }
      return {} as unknown as HostCallResult<M, 'local'>;
    },
  };

  const store = new WikiRegistryStore({
    filePath: path.join(kodaxHome, 'space', 'wikis.json'),
    kodaxHome,
    wikisBaseDir: path.join(kodaxHome, 'wikis'),
  });
  const sessionSync = new WikiSessionSyncCoordinator({ store, kodaxHome });

  const handlers = createWikiHandlers({
    store,
    sessionSync,
    kodaxHome,
    assertProjectAllowed: async (candidate) => {
      const resolved = path.resolve(candidate);
      if (!allowedProjects.has(resolved)) {
        throw new Error(`Project is not in allowlist: ${candidate}`);
      }
      return resolved;
    },
    openPath: async (target) => {
      openedPaths.push(target);
      return '';
    },
    resolveSession: async (sessionId) => sessions.get(sessionId) ?? null,
    pickFiles: async () => [...pickedFiles],
    getMaintenanceClient: async () => fakeHostClient,
    issueMaintenanceLeases: async () => ({ credential: 'cred-1', hostTools: 'tools-1' }),
    resolveDefaultProvider: async () => 'anthropic',
    pushProgress: (payload) => {
      progressEvents.push(pushChannels['wiki.maintenance.progress'].payload.parse(payload));
    },
  });

  try {
    await run({
      root,
      projectRoot,
      store,
      sessionSync,
      handlers,
      openedPaths,
      allowedProjects,
      sessions,
      progressEvents,
      pickedFiles,
      setRunHook: (hook) => {
        runHook = hook;
      },
    });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

test('wiki IPC handlers satisfy schema contracts across create, list, policy, mounts, openFolder, and unregister', async () => {
  await withWikiIpcHarness(async ({ projectRoot, handlers, openedPaths }) => {
    const emptyList = invokeChannels['wiki.list'].output.parse(await handlers.list());
    assert.deepEqual(emptyList.wikis, []);

    const created = invokeChannels['wiki.create'].output.parse(
      await handlers.create({
        name: 'Team Wiki',
        description: 'Shared decisions',
        template: 'project',
        scope: 'project',
        projectRoot,
      }),
    );
    assert.equal(created.wiki.scope, 'project');

    const listed = invokeChannels['wiki.list'].output.parse(await handlers.list());
    assert.equal(listed.wikis.length, 1);

    const updated = invokeChannels['wiki.policy.update'].output.parse(
      await handlers.policyUpdate({
        wikiId: created.wiki.id,
        name: 'Team Architecture Wiki',
        allowedProviders: ['anthropic'],
      }),
    );
    assert.equal(updated.wiki.name, 'Team Architecture Wiki');
    assert.deepEqual(updated.wiki.allowedProviders, ['anthropic']);

    const mounts = invokeChannels['wiki.mounts.list'].output.parse(
      await handlers.mountsList({ projectRoot }),
    );
    assert.deepEqual(mounts.mounts, [{ wikiId: created.wiki.id, readOnly: false }]);

    const updatedMounts = invokeChannels['wiki.mounts.set'].output.parse(
      await handlers.mountsSet({
        projectRoot,
        mounts: [{ wikiId: created.wiki.id, readOnly: true }],
      }),
    );
    assert.deepEqual(updatedMounts.mounts, [{ wikiId: created.wiki.id, readOnly: true }]);

    const opened = invokeChannels['wiki.openFolder'].output.parse(
      await handlers.openFolder({ wikiId: created.wiki.id }),
    );
    assert.deepEqual(opened, { opened: true });
    assert.deepEqual(openedPaths, [created.wiki.rootDir]);

    const removed = invokeChannels['wiki.unregister'].output.parse(
      await handlers.unregister({ wikiId: created.wiki.id }),
    );
    assert.deepEqual(removed, { removed: true });
  });
});

test('wiki.registerExternal onboards existing folder and rejects relative or network paths', async () => {
  await withWikiIpcHarness(async ({ root, handlers }) => {
    const vaultDir = path.join(root, 'existing-vault');
    await fs.mkdir(vaultDir, { recursive: true });
    await fs.writeFile(path.join(vaultDir, 'note.md'), '# Existing\n');

    const registered = invokeChannels['wiki.registerExternal'].output.parse(
      await handlers.registerExternal({
        rootDir: vaultDir,
        name: 'Vault',
        description: 'Obsidian notes',
      }),
    );
    assert.equal(registered.alreadyRegistered, false);
    assert.equal(registered.wiki.name, 'Vault');

    await assert.rejects(
      () => handlers.registerExternal({ rootDir: 'relative/path' }),
      /absolute path/i,
    );
    await assert.rejects(
      () => handlers.registerExternal({ rootDir: '\\\\server\\share\\vault' }),
      /network path/i,
    );
  });
});

test('wiki mounts and project creation enforce project allowlist and openFolder handles missing dirs', async () => {
  await withWikiIpcHarness(async ({ root, handlers }) => {
    const unapprovedProject = path.join(root, 'workspace', 'unapproved');
    await fs.mkdir(unapprovedProject, { recursive: true });

    await assert.rejects(
      () => handlers.mountsList({ projectRoot: unapprovedProject }),
      /allowlist/i,
    );
    await assert.rejects(
      () =>
        handlers.create({
          name: 'Blocked',
          description: '',
          template: 'project',
          scope: 'project',
          projectRoot: unapprovedProject,
        }),
      /allowlist/i,
    );

    const missing = invokeChannels['wiki.openFolder'].output.parse(
      await handlers.openFolder({ wikiId: 'missing-wiki' }),
    );
    assert.deepEqual(missing, { opened: false, reason: 'not-found' });
  });
});

test('wiki page browsing, out-of-project reading, log reading, and wikilink resolution enforce safety and mount order', async () => {
  await withWikiIpcHarness(async ({ root, projectRoot, handlers }) => {
    const externalVault = path.join(root, 'external-obsidian');
    await fs.mkdir(path.join(externalVault, 'Notes'), { recursive: true });
    await fs.writeFile(
      path.join(externalVault, 'Notes', '架构设计.md'),
      '# 架构设计\n\n参考 [[Shared Topic]]。\n',
    );
    await fs.writeFile(path.join(externalVault, 'Notes', 'Shared Topic.md'), '# External Shared\n');

    const registeredExternal = await handlers.registerExternal({
      rootDir: externalVault,
      name: 'External Vault',
    });

    const userWiki = await handlers.create({
      name: 'User Knowledge',
      description: 'Cross-project notes',
      template: 'general',
      scope: 'user',
    });
    await fs.writeFile(
      path.join(userWiki.wiki.rootDir, 'wiki', 'Shared Topic.md'),
      '# User Shared\n',
    );

    const unmountedWiki = await handlers.create({
      name: 'Unmounted Private',
      description: '',
      template: 'general',
      scope: 'user',
    });
    await fs.writeFile(
      path.join(unmountedWiki.wiki.rootDir, 'wiki', 'Secret Note.md'),
      '# Secret Note\n',
    );

    // Mount userWiki first, then externalVault on projectRoot
    await handlers.mountsSet({
      projectRoot,
      mounts: [
        { wikiId: userWiki.wiki.id, readOnly: false },
        { wikiId: registeredExternal.wiki.id, readOnly: true },
      ],
    });

    // List pages of out-of-project external wiki
    const pages = invokeChannels['wiki.pages.list'].output.parse(
      await handlers.pagesList({ wikiId: registeredExternal.wiki.id }),
    );
    assert.ok(pages.pages.some((p) => p.relPath === 'Notes/架构设计.md'));

    // Read out-of-project page
    const page = invokeChannels['wiki.page.read'].output.parse(
      await handlers.pageRead({
        wikiId: registeredExternal.wiki.id,
        relPath: 'Notes/架构设计.md',
      }),
    );
    assert.equal(page.title, '架构设计');
    assert.match(page.content, /\[\[Shared Topic\]\]/);

    // Reject path traversal & .wiki internal reads
    await assert.rejects(
      () => handlers.pageRead({ wikiId: registeredExternal.wiki.id, relPath: '../outside.md' }),
      /traversal|invalid|escape/i,
    );
    await assert.rejects(
      () =>
        handlers.pageRead({
          wikiId: registeredExternal.wiki.id,
          relPath: '.wiki/policy.json',
        }),
      /internal|\.wiki|forbidden/i,
    );

    // Resolve link with projectRoot follows mount order (userWiki before externalVault)
    const fromProject = invokeChannels['wiki.resolveLink'].output.parse(
      await handlers.resolveLink({ target: 'Shared Topic#Intro|Shared', projectRoot }),
    );
    assert.deepEqual(fromProject, {
      resolved: true,
      wikiId: userWiki.wiki.id,
      relPath: 'wiki/Shared Topic.md',
      heading: 'Intro',
    });

    // Resolve link with explicit wikiId checks that wiki first
    const fromExplicitWiki = invokeChannels['wiki.resolveLink'].output.parse(
      await handlers.resolveLink({
        target: 'Shared Topic',
        wikiId: registeredExternal.wiki.id,
        projectRoot,
      }),
    );
    assert.deepEqual(fromExplicitWiki, {
      resolved: true,
      wikiId: registeredExternal.wiki.id,
      relPath: 'Notes/Shared Topic.md',
    });

    // Resolve link with projectRoot does NOT leak unmounted wiki pages
    const unmountedResolution = invokeChannels['wiki.resolveLink'].output.parse(
      await handlers.resolveLink({ target: 'Secret Note', projectRoot }),
    );
    assert.deepEqual(unmountedResolution, {
      resolved: false,
      target: 'Secret Note',
    });

    // Read log.md with limit
    const log = invokeChannels['wiki.log.read'].output.parse(
      await handlers.logRead({ wikiId: userWiki.wiki.id, limit: 10 }),
    );
    assert.equal(log.exists, true);
    assert.match(log.content, /User Knowledge/);
  });
});

test('wiki.mounts.list evaluates provider restrictions, snapshots.list/undo work, and saveFromMessage enforces writable & provider rules', async () => {
  await withWikiIpcHarness(async ({ projectRoot, handlers, sessions }) => {
    const writableWiki = await handlers.create({
      name: 'Active Notes',
      description: 'Anthropic-only writable notes',
      template: 'general',
      scope: 'user',
    });
    await handlers.policyUpdate({
      wikiId: writableWiki.wiki.id,
      allowedProviders: ['anthropic'],
    });
    const readOnlyWiki = await handlers.create({
      name: 'Reference Spec',
      description: 'Read-only spec wiki',
      template: 'dossier',
      scope: 'user',
    });
    const unmountedWiki = await handlers.create({
      name: 'Unmounted',
      description: '',
      template: 'general',
      scope: 'user',
    });

    await handlers.mountsSet({
      projectRoot,
      mounts: [
        { wikiId: writableWiki.wiki.id, readOnly: false },
        { wikiId: readOnlyWiki.wiki.id, readOnly: true },
      ],
    });

    // Evaluate mounts under allowed vs disallowed providers
    const underAnthropic = invokeChannels['wiki.mounts.list'].output.parse(
      await handlers.mountsList({ projectRoot, activeProvider: 'anthropic' }),
    );
    assert.equal(underAnthropic.evaluations?.length, 2);
    assert.equal(underAnthropic.evaluations?.[0]?.status, 'writable');
    assert.equal(underAnthropic.evaluations?.[1]?.status, 'read_only');

    const underOpenAi = invokeChannels['wiki.mounts.list'].output.parse(
      await handlers.mountsList({ projectRoot, activeProvider: 'openai' }),
    );
    assert.equal(underOpenAi.evaluations?.[0]?.status, 'provider_disallowed');
    assert.equal(underOpenAi.evaluations?.[0]?.active, false);

    // Snapshots list & undo via IPC
    const handle = await beginWikiSnapshot(writableWiki.wiki.rootDir);
    const pagePath = path.join(writableWiki.wiki.rootDir, 'wiki', 'Decision.md');
    await fs.writeFile(pagePath, '# Decision\n\nUse local Markdown.\n', 'utf8');
    const finished = await finishWikiSnapshot(writableWiki.wiki.rootDir, handle, {
      kind: 'save',
      summary: 'Saved decision',
      usage: { inputTokens: 100, outputTokens: 50, totalTokens: 150 },
    });

    const listedSnaps = invokeChannels['wiki.snapshots.list'].output.parse(
      await handlers.snapshotsList({ wikiId: writableWiki.wiki.id }),
    );
    assert.equal(listedSnaps.snapshots.length, 1);
    assert.equal(listedSnaps.snapshots[0]?.snapshotId, finished.snapshotId);
    assert.equal(listedSnaps.snapshots[0]?.kind, 'save');

    const undone = invokeChannels['wiki.snapshot.undo'].output.parse(
      await handlers.snapshotUndo({
        wikiId: writableWiki.wiki.id,
        snapshotId: finished.snapshotId,
      }),
    );
    assert.deepEqual(undone.deletedFiles, ['wiki/Decision.md']);

    // saveFromMessage validation & submission
    const sentPrompts: string[] = [];
    sessions.set('sess-anthropic', {
      sessionId: 'sess-anthropic',
      projectRoot,
      provider: 'anthropic',
      async send(prompt) {
        sentPrompts.push(prompt);
        return { accepted: true, queued: false, runId: 'run-save-1' };
      },
    });
    sessions.set('sess-openai', {
      sessionId: 'sess-openai',
      projectRoot,
      provider: 'openai',
      async send(prompt) {
        sentPrompts.push(prompt);
        return { accepted: true, queued: false, runId: 'run-blocked' };
      },
    });

    // Rejects missing session, unmounted wiki, read-only wiki, and disallowed provider
    await assert.rejects(
      () =>
        handlers.saveFromMessage({
          sessionId: 'sess-missing',
          wikiId: writableWiki.wiki.id,
          messageContent: 'Insight',
        }),
      /Session not found/i,
    );
    await assert.rejects(
      () =>
        handlers.saveFromMessage({
          sessionId: 'sess-anthropic',
          wikiId: unmountedWiki.wiki.id,
          messageContent: 'Insight',
        }),
      /not mounted/i,
    );
    await assert.rejects(
      () =>
        handlers.saveFromMessage({
          sessionId: 'sess-anthropic',
          wikiId: readOnlyWiki.wiki.id,
          messageContent: 'Insight',
        }),
      /read-only/i,
    );
    await assert.rejects(
      () =>
        handlers.saveFromMessage({
          sessionId: 'sess-openai',
          wikiId: writableWiki.wiki.id,
          messageContent: 'Insight',
        }),
      /openai|not permitted/i,
    );

    // Succeeds for mounted writable + allowed provider
    const saved = invokeChannels['wiki.saveFromMessage'].output.parse(
      await handlers.saveFromMessage({
        sessionId: 'sess-anthropic',
        wikiId: writableWiki.wiki.id,
        messageContent: 'Benchmark: P99 latency dropped to 18ms.',
        messageId: 'msg-42',
      }),
    );
    assert.equal(saved.accepted, true);
    assert.equal(saved.runId, 'run-save-1');
    assert.equal(sentPrompts.length, 1);
    assert.match(sentPrompts[0]!, /Active Notes/);
    assert.match(sentPrompts[0]!, /P99 latency dropped to 18ms/);
  });
});

test('wiki pickFiles, ingest.estimate, ingest.run, ingest.cancel, progress push, and source.checkUpdates satisfy contracts', async () => {
  await withWikiIpcHarness(async ({ root, handlers, progressEvents, pickedFiles, setRunHook }) => {
    const created = await handlers.create({
      name: 'Ingest IPC Wiki',
      description: 'Testing ingest IPC',
      template: 'general',
      scope: 'user',
    });

    const docsDir = path.join(root, 'docs');
    await fs.mkdir(docsDir, { recursive: true });
    const src1 = path.join(docsDir, 'brief.md');
    await fs.writeFile(src1, '# Brief\nKey metric: 99.9% SLA.\n', 'utf8');

    pickedFiles.push(src1);
    const picked = invokeChannels['wiki.pickFiles'].output.parse(await handlers.pickFiles());
    assert.deepEqual(picked.filePaths, [src1]);

    // Estimate validates paths and rejects network/relative paths
    await assert.rejects(
      () => handlers.ingestEstimate({ wikiId: created.wiki.id, filePaths: ['relative/a.md'] }),
      /absolute path/i,
    );
    await assert.rejects(
      () =>
        handlers.ingestEstimate({
          wikiId: created.wiki.id,
          filePaths: ['\\\\server\\share\\a.md'],
        }),
      /network path/i,
    );

    const estimate = invokeChannels['wiki.ingest.estimate'].output.parse(
      await handlers.ingestEstimate({
        wikiId: created.wiki.id,
        filePaths: [src1],
      }),
    );
    assert.equal(estimate.files.length, 1);
    assert.equal(estimate.organizeRecommended, false);
    assert.ok(estimate.totalEstimatedTokens > 0);

    // Run ingest
    setRunHook(async () => {
      await fs.writeFile(
        path.join(created.wiki.rootDir, 'wiki', 'Brief.md'),
        '# Brief\n\nSLA is 99.9%.\n',
        'utf8',
      );
      return 'completed';
    });

    const runResult = invokeChannels['wiki.ingest.run'].output.parse(
      await handlers.ingestRun({
        wikiId: created.wiki.id,
        filePaths: [src1],
        provider: 'anthropic',
      }),
    );
    assert.equal(runResult.status, 'done');
    assert.equal(runResult.items.length, 1);
    assert.equal(runResult.snapshotIds.length, 1);
    assert.ok(progressEvents.length >= 3);
    assert.equal(progressEvents[progressEvents.length - 1]?.phase, 'done');

    // No source updates initially
    const initialUpdates = invokeChannels['wiki.source.checkUpdates'].output.parse(
      await handlers.sourceCheckUpdates({ wikiId: created.wiki.id }),
    );
    assert.deepEqual(initialUpdates.updates, []);

    // Modify origin file and checkUpdates detects it
    await fs.writeFile(src1, '# Brief v2\nKey metric: 99.95% SLA.\n', 'utf8');
    const afterChange = invokeChannels['wiki.source.checkUpdates'].output.parse(
      await handlers.sourceCheckUpdates({ wikiId: created.wiki.id }),
    );
    assert.equal(afterChange.updates.length, 1);
    assert.equal(afterChange.updates[0]?.fileName, 'brief.md');

    // Cancel returns false when no active job exists
    const noCancel = invokeChannels['wiki.ingest.cancel'].output.parse(
      await handlers.ingestCancel({ wikiId: created.wiki.id }),
    );
    assert.equal(noCancel.cancelled, false);
  });
});

test('wiki.lint.deterministic, wiki.lint.semantic, wiki.lint.fix, and wiki.list nudge satisfy IPC contracts', async () => {
  await withWikiIpcHarness(async ({ handlers, progressEvents, setRunHook }) => {
    const created = await handlers.create({
      name: 'Lint IPC Wiki',
      description: 'Testing two-layer lint IPC',
      template: 'general',
      scope: 'user',
    });
    await handlers.policyUpdate({
      wikiId: created.wiki.id,
      allowedProviders: ['anthropic'],
    });

    const archPath = path.join(created.wiki.rootDir, 'wiki', 'Architecture.md');
    await fs.writeFile(
      archPath,
      '# Architecture\n\nSee [[Missing Page]] and [[wiki/Sub.md]].\n',
      'utf8',
    );
    await fs.writeFile(
      path.join(created.wiki.rootDir, 'wiki', 'open_questions.md'),
      '# Open Questions\n\n- [[Planned Topic]]\n',
      'utf8',
    );
    await fs.writeFile(
      path.join(created.wiki.rootDir, 'log.md'),
      Array.from({ length: 5 }, (_, i) => `## [2026-12-01 08:0${i}:00] ingest | src-${i}.md`).join(
        '\n',
      ) + '\n',
      'utf8',
    );

    // wiki.list exposes lightweight lint nudge status
    const listedBefore = invokeChannels['wiki.list'].output.parse(await handlers.list());
    const summaryBefore = listedBefore.wikis.find((w) => w.id === created.wiki.id)!;
    assert.equal(summaryBefore.ingestsSinceLastLint, 5);
    assert.equal(summaryBefore.lintNudgeRecommended, true);

    // Layer 1 deterministic report (zero LLM cost)
    const detReport = invokeChannels['wiki.lint.deterministic'].output.parse(
      await handlers.lintDeterministic({ wikiId: created.wiki.id }),
    );
    assert.equal(detReport.pageCount, 2);
    assert.equal(detReport.ingestsSinceLastLint, 5);
    assert.equal(detReport.nudgeRecommended, true);
    assert.ok(detReport.issues.some((i) => i.code === 'broken_link'));
    assert.ok(detReport.issues.some((i) => i.code === 'frontier_redlink' && i.severity === 'info'));

    // Layer 2 semantic lint refuses disallowed provider
    await assert.rejects(
      () => handlers.lintSemantic({ wikiId: created.wiki.id, provider: 'openai' }),
      /not permitted|openai/i,
    );

    // Layer 2 semantic lint parses structured findings + usage
    setRunHook(async () => ({
      status: 'completed',
      finalText: JSON.stringify([
        {
          kind: 'contradiction',
          title: 'Conflicting retry count',
          summary: 'Retry count differs across sections.',
          pages: ['wiki/Architecture.md'],
          suggestedFix: 'Standardize retry count to 3.',
        },
      ]),
    }));
    const semReport = invokeChannels['wiki.lint.semantic'].output.parse(
      await handlers.lintSemantic({ wikiId: created.wiki.id, provider: 'anthropic' }),
    );
    assert.equal(semReport.status, 'completed');
    assert.equal(semReport.findings.length, 1);
    assert.equal(semReport.findings[0]?.kind, 'contradiction');
    assert.equal(semReport.usage?.totalTokens, 160);

    // Selective fix applies edits, produces undoable snapshot, and clears nudge
    setRunHook(async () => {
      await fs.writeFile(archPath, '# Architecture\n\nSee [[Sub]].\n', 'utf8');
      return { status: 'completed', finalText: 'Applied selected fixes.' };
    });
    const fixResult = invokeChannels['wiki.lint.fix'].output.parse(
      await handlers.lintFix({
        wikiId: created.wiki.id,
        provider: 'anthropic',
        items: [
          {
            id: 'det-1',
            layer: 'deterministic',
            code: 'path_link',
            title: 'Normalize path wikilink',
            description: 'Use bare [[Sub]] link.',
            pages: ['wiki/Architecture.md'],
            target: 'wiki/Sub.md',
          },
        ],
      }),
    );
    assert.equal(fixResult.status, 'completed');
    assert.equal(fixResult.fixedItemCount, 1);
    assert.ok(fixResult.snapshotId);
    assert.equal(fixResult.changes.length, 1);
    assert.equal(fixResult.usage?.totalTokens, 160);
    assert.ok(progressEvents.some((e) => e.kind === 'lint' && e.phase === 'done'));

    // Nudge cleared after lint fix
    const listedAfter = invokeChannels['wiki.list'].output.parse(await handlers.list());
    const summaryAfter = listedAfter.wikis.find((w) => w.id === created.wiki.id)!;
    assert.equal(summaryAfter.ingestsSinceLastLint, 0);
    assert.equal(summaryAfter.lintNudgeRecommended, false);

    // Snapshot is one-click undoable via wiki.snapshot.undo
    const undone = invokeChannels['wiki.snapshot.undo'].output.parse(
      await handlers.snapshotUndo({ wikiId: created.wiki.id, snapshotId: fixResult.snapshotId! }),
    );
    assert.deepEqual(undone.restoredFiles, ['wiki/Architecture.md']);
    assert.equal(
      await fs.readFile(archPath, 'utf8'),
      '# Architecture\n\nSee [[Missing Page]] and [[wiki/Sub.md]].\n',
    );
  });
});

test('wiki.changes.recorded push schema validates Q8/Q27 recorded changes and broadcast helper is wired', async () => {
  const { broadcastWikiChangesRecorded } = await import('./wiki.js');
  assert.equal(typeof broadcastWikiChangesRecorded, 'function');

  const payload = pushChannels['wiki.changes.recorded'].payload.parse({
    sessionId: 'sess-q8',
    runId: 'run-q8',
    changes: [
      {
        wikiId: 'team-wiki',
        wikiName: 'Team Wiki',
        changeId: '20261206T000000000Z-00001-abcdef',
        operation: 'save',
        summary: 'Save assistant reply to Team Wiki',
        filesChanged: 2,
        addedLines: 12,
        removedLines: 1,
        tokenUsage: { inputTokens: 250, outputTokens: 70, totalTokens: 320 },
        createdAt: '2026-12-06T00:00:00.000Z',
      },
    ],
  });
  assert.equal(payload.changes[0]?.tokenUsage?.totalTokens, 320);
});
