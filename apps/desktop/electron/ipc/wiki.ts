// Wiki Knowledge Base IPC handlers (F154 T3/T4/T5/T6).

import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { createRequire } from 'node:module';
import type {
  ChannelInput,
  ChannelOutput,
  WikiChangesRecordedT,
  WikiMaintenanceProgressT,
  WikiSummaryT,
} from '@kodax-space/space-ipc-schema';
import { getKodaxDir } from '../kodax/data-paths.js';
import { kodaxHost } from '../kodax/host.js';
import { runtimeHostAdapter } from '../kodax/runtime-host-adapter.js';
import type { SendResult } from '../kodax/session-adapter.js';
import { loadKodaxUserDefaults } from '../kodax/user-config.js';
import { projectStore } from '../projects/store.js';
import { providerConfigStore } from '../providers/config.js';
import {
  checkWikiSourceUpdates,
  estimateWikiIngest,
  listWikiPages,
  listWikiSnapshots,
  readWikiLog,
  readWikiPage,
  resolveWikiLink,
  runDeterministicWikiLint,
  runSemanticWikiLint,
  runWikiIngest,
  runWikiLintFix,
  undoWikiSnapshot,
  type BinaryTextExtractor,
  type WikiLinkCandidate,
  type WikiMaintenanceHostClient,
  type WikiMaintenanceLeaseIssuer,
} from '../wiki/index.js';
import { wikiRegistryStore, type WikiRegistryStore } from '../wiki/registry-store.js';
import {
  buildSaveToWikiPrompt,
  evaluateProjectMounts,
  wikiSessionSync,
  type WikiSessionSyncCoordinator,
} from '../wiki/session-sync.js';
import { pushToRenderer } from './push.js';
import { registerChannel } from './register.js';
import { validateProjectRoot } from './validate.js';

export interface WikiSaveSessionTarget {
  readonly sessionId: string;
  readonly projectRoot: string;
  readonly provider: string;
  send(
    prompt: string,
    artifacts?: undefined,
    options?: { readonly queueMode?: 'interrupt' | 'after-turn'; readonly operationId?: string },
  ): Promise<SendResult>;
}

export interface WikiHandlerDeps {
  readonly store: WikiRegistryStore;
  readonly assertProjectAllowed: (projectRoot: string) => Promise<string>;
  readonly openPath: (target: string) => Promise<string>;
  readonly kodaxHome?: string;
  readonly sessionSync?: WikiSessionSyncCoordinator;
  readonly resolveSession?: (sessionId: string) => Promise<WikiSaveSessionTarget | null>;
  readonly pickFiles?: () => Promise<readonly string[]>;
  readonly getMaintenanceClient?: () => Promise<WikiMaintenanceHostClient>;
  readonly issueMaintenanceLeases?: WikiMaintenanceLeaseIssuer;
  readonly extractBinary?: BinaryTextExtractor;
  readonly resolveDefaultProvider?: () => Promise<string | undefined>;
  readonly pushProgress?: (payload: WikiMaintenanceProgressT) => void;
}

function getElectronModule(): typeof import('electron') {
  // Lazy require keeps node:test importable without an Electron runtime.
  const metaUrl =
    typeof require !== 'undefined'
      ? undefined
      : (import.meta as ImportMeta & { readonly url?: string }).url;
  const req = metaUrl ? createRequire(metaUrl) : require;
  return req('electron') as typeof import('electron');
}

function assertSafeLocalPath(rawPath: string, label: string): string {
  if (rawPath.startsWith('\\\\') || rawPath.startsWith('//')) {
    throw new Error(`${label} cannot be a network path`);
  }
  return validateProjectRoot(rawPath);
}

export function broadcastWikiChangesRecorded(payload: WikiChangesRecordedT): void {
  pushToRenderer('wiki.changes.recorded', payload);
}

export interface WikiHandlers {
  readonly list: () => Promise<ChannelOutput<'wiki.list'>>;
  readonly create: (input: ChannelInput<'wiki.create'>) => Promise<ChannelOutput<'wiki.create'>>;
  readonly registerExternal: (
    input: ChannelInput<'wiki.registerExternal'>,
  ) => Promise<ChannelOutput<'wiki.registerExternal'>>;
  readonly unregister: (
    input: ChannelInput<'wiki.unregister'>,
  ) => Promise<ChannelOutput<'wiki.unregister'>>;
  readonly policyUpdate: (
    input: ChannelInput<'wiki.policy.update'>,
  ) => Promise<ChannelOutput<'wiki.policy.update'>>;
  readonly openFolder: (
    input: ChannelInput<'wiki.openFolder'>,
  ) => Promise<ChannelOutput<'wiki.openFolder'>>;
  readonly mountsList: (
    input: ChannelInput<'wiki.mounts.list'>,
  ) => Promise<ChannelOutput<'wiki.mounts.list'>>;
  readonly mountsSet: (
    input: ChannelInput<'wiki.mounts.set'>,
  ) => Promise<ChannelOutput<'wiki.mounts.set'>>;
  readonly pagesList: (
    input: ChannelInput<'wiki.pages.list'>,
  ) => Promise<ChannelOutput<'wiki.pages.list'>>;
  readonly pageRead: (
    input: ChannelInput<'wiki.page.read'>,
  ) => Promise<ChannelOutput<'wiki.page.read'>>;
  readonly resolveLink: (
    input: ChannelInput<'wiki.resolveLink'>,
  ) => Promise<ChannelOutput<'wiki.resolveLink'>>;
  readonly logRead: (
    input: ChannelInput<'wiki.log.read'>,
  ) => Promise<ChannelOutput<'wiki.log.read'>>;
  readonly snapshotsList: (
    input: ChannelInput<'wiki.snapshots.list'>,
  ) => Promise<ChannelOutput<'wiki.snapshots.list'>>;
  readonly snapshotUndo: (
    input: ChannelInput<'wiki.snapshot.undo'>,
  ) => Promise<ChannelOutput<'wiki.snapshot.undo'>>;
  readonly saveFromMessage: (
    input: ChannelInput<'wiki.saveFromMessage'>,
  ) => Promise<ChannelOutput<'wiki.saveFromMessage'>>;
  readonly pickFiles: () => Promise<ChannelOutput<'wiki.pickFiles'>>;
  readonly ingestEstimate: (
    input: ChannelInput<'wiki.ingest.estimate'>,
  ) => Promise<ChannelOutput<'wiki.ingest.estimate'>>;
  readonly ingestRun: (
    input: ChannelInput<'wiki.ingest.run'>,
  ) => Promise<ChannelOutput<'wiki.ingest.run'>>;
  readonly ingestCancel: (
    input: ChannelInput<'wiki.ingest.cancel'>,
  ) => Promise<ChannelOutput<'wiki.ingest.cancel'>>;
  readonly sourceCheckUpdates: (
    input: ChannelInput<'wiki.source.checkUpdates'>,
  ) => Promise<ChannelOutput<'wiki.source.checkUpdates'>>;
  readonly lintDeterministic: (
    input: ChannelInput<'wiki.lint.deterministic'>,
  ) => Promise<ChannelOutput<'wiki.lint.deterministic'>>;
  readonly lintSemantic: (
    input: ChannelInput<'wiki.lint.semantic'>,
  ) => Promise<ChannelOutput<'wiki.lint.semantic'>>;
  readonly lintFix: (
    input: ChannelInput<'wiki.lint.fix'>,
  ) => Promise<ChannelOutput<'wiki.lint.fix'>>;
}

async function requireExistingWiki(store: WikiRegistryStore, wikiId: string): Promise<WikiSummaryT> {
  const wiki = await store.getWiki(wikiId);
  if (!wiki) throw new Error(`Unknown wiki: ${wikiId}`);
  if (!wiki.exists) throw new Error(`Wiki directory does not exist: ${wiki.rootDir}`);
  return wiki;
}

async function requireExistingWikiDir(store: WikiRegistryStore, wikiId: string): Promise<string> {
  return (await requireExistingWiki(store, wikiId)).rootDir;
}

async function collectLinkCandidates(
  deps: WikiHandlerDeps,
  input: ChannelInput<'wiki.resolveLink'>,
): Promise<WikiLinkCandidate[]> {
  const candidates: WikiLinkCandidate[] = [];
  const seen = new Set<string>();
  const addWiki = async (wikiId: string): Promise<void> => {
    if (seen.has(wikiId)) return;
    seen.add(wikiId);
    const wiki = await deps.store.getWiki(wikiId);
    if (wiki && wiki.exists) {
      candidates.push({ wikiId: wiki.id, rootDir: wiki.rootDir });
    }
  };

  if (input.wikiId) {
    await addWiki(input.wikiId);
  }
  if (input.projectRoot) {
    const projectRoot = await deps.assertProjectAllowed(input.projectRoot);
    const mounts = await deps.store.listProjectMounts(projectRoot);
    for (const mount of mounts) {
      await addWiki(mount.wikiId);
    }
  } else if (!input.wikiId) {
    const wikis = await deps.store.listWikis();
    for (const wiki of wikis) {
      if (wiki.exists && !seen.has(wiki.id)) {
        seen.add(wiki.id);
        candidates.push({ wikiId: wiki.id, rootDir: wiki.rootDir });
      }
    }
  }
  return candidates;
}

export function createWikiHandlers(deps: WikiHandlerDeps): WikiHandlers {
  const activeMaintenanceJobs = new Map<
    string,
    { readonly wikiId: string; readonly controller: AbortController }
  >();

  async function resolveDefaultProvider(): Promise<string | undefined> {
    if (deps.resolveDefaultProvider) return deps.resolveDefaultProvider();
    try {
      await providerConfigStore.load();
      const configured = providerConfigStore.getDefaultProviderId();
      if (configured) return configured;
    } catch {
      // Fall through to KodaX user defaults.
    }
    try {
      const defaults = await loadKodaxUserDefaults();
      return defaults.provider;
    } catch {
      return undefined;
    }
  }

  async function resolveMaintenanceDeps(provider?: string): Promise<{
    readonly effectiveProvider?: string;
    readonly client: WikiMaintenanceHostClient;
    readonly issueLeases: WikiMaintenanceLeaseIssuer;
    readonly emitProgress: (event: WikiMaintenanceProgressT) => void;
  }> {
    const effectiveProvider = provider ?? (await resolveDefaultProvider());
    const getClient = deps.getMaintenanceClient ?? (() => runtimeHostAdapter.hostClient());
    const issueLeases: WikiMaintenanceLeaseIssuer =
      deps.issueMaintenanceLeases ??
      ((client, sessionId, resolvedProvider) =>
        runtimeHostAdapter.issueRunLeasesForSession(client, sessionId, resolvedProvider));
    const pushProgress =
      deps.pushProgress ??
      ((payload: WikiMaintenanceProgressT) => pushToRenderer('wiki.maintenance.progress', payload));
    const client = await getClient();
    return {
      ...(effectiveProvider ? { effectiveProvider } : {}),
      client,
      issueLeases,
      emitProgress: (event) => {
        pushProgress({
          ...event,
          snapshotIds: [...event.snapshotIds],
        });
      },
    };
  }

  async function runExclusiveMaintenanceJob<T>(
    wiki: WikiSummaryT,
    busyMessage: string,
    run: (ctx: { readonly jobId: string; readonly signal: AbortSignal }) => Promise<T>,
  ): Promise<T> {
    for (const existing of activeMaintenanceJobs.values()) {
      if (existing.wikiId === wiki.id) {
        throw new Error(busyMessage);
      }
    }
    const jobId = randomUUID();
    const controller = new AbortController();
    activeMaintenanceJobs.set(jobId, { wikiId: wiki.id, controller });
    try {
      return await run({ jobId, signal: controller.signal });
    } finally {
      activeMaintenanceJobs.delete(jobId);
    }
  }

  return {
    async list() {
      return { wikis: await deps.store.listWikis() };
    },

    async create(input) {
      const projectRoot = input.projectRoot
        ? await deps.assertProjectAllowed(input.projectRoot)
        : undefined;
      const customDir = input.customDir
        ? assertSafeLocalPath(input.customDir, 'Wiki directory')
        : undefined;
      const created = await deps.store.createWiki({
        name: input.name,
        description: input.description,
        template: input.template,
        scope: input.scope,
        ...(projectRoot ? { projectRoot } : {}),
        ...(customDir ? { customDir } : {}),
      });
      return {
        wiki: created.wiki,
        createdFiles: [...created.createdFiles],
        existingFiles: [...created.existingFiles],
      };
    },

    async registerExternal(input) {
      const rootDir = assertSafeLocalPath(input.rootDir, 'Wiki directory');
      const registered = await deps.store.registerExternalWiki({
        rootDir,
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
      });
      return {
        wiki: registered.wiki,
        createdFiles: [...registered.createdFiles],
        existingFiles: [...registered.existingFiles],
        alreadyRegistered: registered.alreadyRegistered,
      };
    },

    async unregister(input) {
      return deps.store.unregisterWiki(input.wikiId);
    },

    async policyUpdate(input) {
      const wiki = await deps.store.updateWikiPolicy(input.wikiId, {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.allowedProviders !== undefined
          ? { allowedProviders: input.allowedProviders }
          : {}),
      });
      return { wiki };
    },

    async openFolder(input) {
      const wiki = await deps.store.getWiki(input.wikiId);
      if (!wiki || !wiki.exists) {
        return { opened: false, reason: 'not-found' };
      }
      try {
        const stat = await fs.stat(wiki.rootDir);
        if (!stat.isDirectory()) return { opened: false, reason: 'not-found' };
        const errorMessage = await deps.openPath(wiki.rootDir);
        return errorMessage.length === 0 ? { opened: true } : { opened: false, reason: 'failed' };
      } catch {
        return { opened: false, reason: 'failed' };
      }
    },

    async mountsList(input) {
      const projectRoot = await deps.assertProjectAllowed(input.projectRoot);
      const evaluated = await evaluateProjectMounts(deps.store, projectRoot, {
        ...(input.activeProvider !== undefined ? { activeProvider: input.activeProvider } : {}),
      });
      return {
        mounts: [...evaluated.mounts],
        evaluations: [...evaluated.evaluations],
      };
    },

    async mountsSet(input) {
      const projectRoot = await deps.assertProjectAllowed(input.projectRoot);
      return { mounts: await deps.store.setProjectMounts(projectRoot, input.mounts) };
    },

    async pagesList(input) {
      const rootDir = await requireExistingWikiDir(deps.store, input.wikiId);
      const pages = await listWikiPages(rootDir);
      return { wikiId: input.wikiId, pages };
    },

    async pageRead(input) {
      const rootDir = await requireExistingWikiDir(deps.store, input.wikiId);
      const page = await readWikiPage(rootDir, input.relPath);
      return { wikiId: input.wikiId, ...page };
    },

    async resolveLink(input) {
      const candidates = await collectLinkCandidates(deps, input);
      return resolveWikiLink(candidates, input.target);
    },

    async logRead(input) {
      const rootDir = await requireExistingWikiDir(deps.store, input.wikiId);
      const log = await readWikiLog(rootDir, {
        ...(input.limit !== undefined ? { limit: input.limit } : {}),
      });
      return { wikiId: input.wikiId, ...log };
    },

    async snapshotsList(input) {
      const rootDir = await requireExistingWikiDir(deps.store, input.wikiId);
      const snapshots = await listWikiSnapshots(rootDir);
      return {
        wikiId: input.wikiId,
        snapshots: snapshots.map(
          ({ changes, autoRegisteredRaw, sources, addedRawPaths, addedExtractedPaths, ...rest }) => ({
            ...rest,
            changes: [...changes],
            autoRegisteredRaw: [...autoRegisteredRaw],
            ...(sources ? { sources: [...sources] } : {}),
            ...(addedRawPaths ? { addedRawPaths: [...addedRawPaths] } : {}),
            ...(addedExtractedPaths ? { addedExtractedPaths: [...addedExtractedPaths] } : {}),
          }),
        ),
      };
    },

    async snapshotUndo(input) {
      const rootDir = await requireExistingWikiDir(deps.store, input.wikiId);
      const undone = await undoWikiSnapshot(rootDir, input.snapshotId);
      return {
        wikiId: input.wikiId,
        snapshotId: undone.snapshotId,
        restoredFiles: [...undone.restoredFiles],
        deletedFiles: [...undone.deletedFiles],
        undoneAt: undone.undoneAt,
      };
    },

    async saveFromMessage(input) {
      const resolveSession =
        deps.resolveSession ??
        (async (sessionId: string): Promise<WikiSaveSessionTarget | null> => {
          const existing = kodaxHost.get(sessionId);
          if (existing) return existing;
          const resumed = await kodaxHost.tryResume(sessionId);
          return resumed ? (kodaxHost.get(sessionId) ?? null) : null;
        });

      const session = await resolveSession(input.sessionId);
      if (!session) {
        throw new Error(`Session not found: ${input.sessionId}`);
      }

      const evaluated = await evaluateProjectMounts(deps.store, session.projectRoot, {
        activeProvider: session.provider,
      });
      const mount = evaluated.mounts.find((item) => item.wikiId === input.wikiId);
      if (!mount) {
        throw new Error(`Wiki "${input.wikiId}" is not mounted in this project.`);
      }
      const evaluation = evaluated.evaluations.find((item) => item.wikiId === input.wikiId);
      const activeMount = evaluated.prepared.activeMounts.find(
        (item) => item.wikiId === input.wikiId,
      );
      if (!activeMount) {
        throw new Error(
          evaluation?.reason ??
            `Wiki "${input.wikiId}" is unavailable for provider "${session.provider}".`,
        );
      }
      if (activeMount.readOnly) {
        throw new Error(
          evaluation?.reason ?? `Wiki "${activeMount.name}" is mounted read-only and cannot be modified.`,
        );
      }

      const prompt = buildSaveToWikiPrompt({
        wikiName: activeMount.name,
        rootDir: activeMount.rootDir,
        indexPath: activeMount.indexPath,
        schemaPath: activeMount.schemaPath,
        messageContent: input.messageContent,
      });
      const operationId = `wiki-save-${randomUUID()}`;
      const sync = deps.sessionSync ?? wikiSessionSync;
      const clearIntent = sync.markPendingSaveIntent(session.sessionId, {
        inputId: operationId,
        wikiId: activeMount.wikiId,
        wikiName: activeMount.name,
        summary: `Save assistant reply to ${activeMount.name}`,
      });

      try {
        const result = await session.send(prompt, undefined, {
          queueMode: 'after-turn',
          operationId,
        });
        if (!result.accepted) {
          clearIntent();
          return {
            accepted: false,
            wikiId: activeMount.wikiId,
            wikiName: activeMount.name,
            reason: result.reason,
          };
        }
        return {
          accepted: true,
          wikiId: activeMount.wikiId,
          wikiName: activeMount.name,
          ...(result.runId ? { runId: result.runId } : {}),
          ...(result.queued ? { queued: true } : {}),
        };
      } catch (error) {
        clearIntent();
        throw error;
      }
    },

    async pickFiles() {
      const picker = deps.pickFiles ?? defaultPickWikiFiles;
      const filePaths = await picker();
      return { filePaths: [...filePaths] };
    },

    async ingestEstimate(input) {
      const wiki = await requireExistingWiki(deps.store, input.wikiId);
      const validatedPaths = input.filePaths.map((p) => assertSafeLocalPath(p, 'Wiki source file'));
      const estimate = await estimateWikiIngest({
        wiki: { id: wiki.id, name: wiki.name, rootDir: wiki.rootDir },
        filePaths: validatedPaths,
        ...(input.runOrganizeAfterBatch !== undefined
          ? { runOrganizeAfterBatch: input.runOrganizeAfterBatch }
          : {}),
        kodaxHome: deps.kodaxHome ?? getKodaxDir(),
      });
      return {
        ...estimate,
        files: [...estimate.files],
        reservedNameWarnings: [...estimate.reservedNameWarnings],
      };
    },

    async ingestRun(input) {
      const wiki = await requireExistingWiki(deps.store, input.wikiId);
      const validatedPaths = input.filePaths.map((p) => assertSafeLocalPath(p, 'Wiki source file'));
      return runExclusiveMaintenanceJob(
        wiki,
        `An ingest job is already running for wiki "${wiki.name}".`,
        async ({ jobId, signal }) => {
          const { effectiveProvider, client, issueLeases, emitProgress } =
            await resolveMaintenanceDeps(input.provider);
          const result = await runWikiIngest({
            jobId,
            wiki: { id: wiki.id, name: wiki.name, rootDir: wiki.rootDir },
            filePaths: validatedPaths,
            ...(effectiveProvider ? { provider: effectiveProvider } : {}),
            ...(input.model ? { model: input.model } : {}),
            ...(input.runOrganizeAfterBatch !== undefined
              ? { runOrganizeAfterBatch: input.runOrganizeAfterBatch }
              : {}),
            ...(input.reingestAsNewVersion !== undefined
              ? { reingestAsNewVersion: input.reingestAsNewVersion }
              : {}),
            kodaxHome: deps.kodaxHome ?? getKodaxDir(),
            client,
            issueLeases,
            ...(deps.extractBinary ? { extractBinary: deps.extractBinary } : {}),
            signal,
            onProgress: (event) => emitProgress({ ...event, snapshotIds: [...event.snapshotIds] }),
          });
          const { organize, items, snapshotIds, ...rest } = result;
          return {
            ...rest,
            items: items.map((item) => ({
              ...item,
              extractedPaths: [...item.extractedPaths],
              changes: [...item.changes],
            })),
            ...(organize
              ? {
                  organize: {
                    ...organize,
                    changes: [...organize.changes],
                  },
                }
              : {}),
            snapshotIds: [...snapshotIds],
          };
        },
      );
    },

    async ingestCancel(input) {
      let cancelled = false;
      for (const [jobId, entry] of activeMaintenanceJobs.entries()) {
        const matchesJob = input.jobId !== undefined && jobId === input.jobId;
        const matchesWiki = input.wikiId !== undefined && entry.wikiId === input.wikiId;
        if (matchesJob || matchesWiki) {
          entry.controller.abort();
          cancelled = true;
        }
      }
      return { cancelled };
    },

    async sourceCheckUpdates(input) {
      const rootDir = await requireExistingWikiDir(deps.store, input.wikiId);
      const updates = await checkWikiSourceUpdates(rootDir, {
        kodaxHome: deps.kodaxHome ?? getKodaxDir(),
      });
      return { wikiId: input.wikiId, updates };
    },

    async lintDeterministic(input) {
      const rootDir = await requireExistingWikiDir(deps.store, input.wikiId);
      const report = await runDeterministicWikiLint(rootDir, {
        kodaxHome: deps.kodaxHome ?? getKodaxDir(),
      });
      return {
        wikiId: input.wikiId,
        pageCount: report.pageCount,
        indexEstimatedTokens: report.indexEstimatedTokens,
        issues: [...report.issues],
        ingestsSinceLastLint: report.ingestsSinceLastLint,
        nudgeThreshold: report.nudgeThreshold,
        nudgeRecommended: report.nudgeRecommended,
      };
    },

    async lintSemantic(input) {
      const wiki = await requireExistingWiki(deps.store, input.wikiId);
      const { effectiveProvider, client: hostClient, issueLeases } = await resolveMaintenanceDeps(
        input.provider,
      );
      const result = await runSemanticWikiLint({
        wiki: { id: wiki.id, name: wiki.name, rootDir: wiki.rootDir },
        hostClient,
        issueLeases,
        ...(effectiveProvider ? { provider: effectiveProvider } : {}),
        ...(input.model ? { model: input.model } : {}),
      });
      return {
        ...result,
        findings: result.findings.map((finding) => ({
          ...finding,
          pages: [...finding.pages],
        })),
      };
    },

    async lintFix(input) {
      const wiki = await requireExistingWiki(deps.store, input.wikiId);
      return runExclusiveMaintenanceJob(
        wiki,
        `A maintenance job is already running for wiki "${wiki.name}".`,
        async ({ jobId, signal }) => {
          const { effectiveProvider, client: hostClient, issueLeases, emitProgress } =
            await resolveMaintenanceDeps(input.provider);
          const result = await runWikiLintFix({
            jobId,
            wiki: { id: wiki.id, name: wiki.name, rootDir: wiki.rootDir },
            items: input.items,
            hostClient,
            issueLeases,
            ...(effectiveProvider ? { provider: effectiveProvider } : {}),
            ...(input.model ? { model: input.model } : {}),
            signal,
            onProgress: (event) => emitProgress({ ...event, snapshotIds: [...event.snapshotIds] }),
          });
          return {
            ...result,
            changes: [...result.changes],
          };
        },
      );
    },
  };
}

async function defaultPickWikiFiles(): Promise<readonly string[]> {
  const { BrowserWindow, dialog } = getElectronModule();
  const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? null;
  const options: Electron.OpenDialogOptions = {
    properties: ['openFile', 'multiSelections'],
    filters: [
      {
        name: 'Documents & Notes',
        extensions: ['md', 'txt', 'pdf', 'docx', 'xlsx', 'pptx', 'csv', 'json', 'yaml', 'yml', 'html'],
      },
      { name: 'All Files', extensions: ['*'] },
    ],
  };
  const result = parent
    ? await dialog.showOpenDialog(parent, options)
    : await dialog.showOpenDialog(options);
  return result.canceled ? [] : result.filePaths;
}

function defaultWikiDeps(): WikiHandlerDeps {
  return {
    store: wikiRegistryStore,
    assertProjectAllowed: (projectRoot) => projectStore.assertAllowed(projectRoot),
    openPath: (target) => getElectronModule().shell.openPath(target),
  };
}

export function registerWikiChannels(): void {
  const handlers = createWikiHandlers(defaultWikiDeps());

  registerChannel('wiki.list', () => handlers.list());
  registerChannel('wiki.create', (input) => handlers.create(input));
  registerChannel('wiki.registerExternal', (input) => handlers.registerExternal(input));
  registerChannel('wiki.unregister', (input) => handlers.unregister(input));
  registerChannel('wiki.policy.update', (input) => handlers.policyUpdate(input));
  registerChannel('wiki.openFolder', (input) => handlers.openFolder(input));
  registerChannel('wiki.mounts.list', (input) => handlers.mountsList(input));
  registerChannel('wiki.mounts.set', (input) => handlers.mountsSet(input));
  registerChannel('wiki.pages.list', (input) => handlers.pagesList(input));
  registerChannel('wiki.page.read', (input) => handlers.pageRead(input));
  registerChannel('wiki.resolveLink', (input) => handlers.resolveLink(input));
  registerChannel('wiki.log.read', (input) => handlers.logRead(input));
  registerChannel('wiki.snapshots.list', (input) => handlers.snapshotsList(input));
  registerChannel('wiki.snapshot.undo', (input) => handlers.snapshotUndo(input));
  registerChannel('wiki.saveFromMessage', (input) => handlers.saveFromMessage(input));
  registerChannel('wiki.pickFiles', () => handlers.pickFiles());
  registerChannel('wiki.ingest.estimate', (input) => handlers.ingestEstimate(input));
  registerChannel('wiki.ingest.run', (input) => handlers.ingestRun(input));
  registerChannel('wiki.ingest.cancel', (input) => handlers.ingestCancel(input));
  registerChannel('wiki.source.checkUpdates', (input) => handlers.sourceCheckUpdates(input));
  registerChannel('wiki.lint.deterministic', (input) => handlers.lintDeterministic(input));
  registerChannel('wiki.lint.semantic', (input) => handlers.lintSemantic(input));
  registerChannel('wiki.lint.fix', (input) => handlers.lintFix(input));
}
