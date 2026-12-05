// Wiki Registry & Project Mount Store (F154 T3).
//
// Persists machine-level wiki registrations and per-project mount tables
// atomically at `<KODAX_HOME>/space/wikis.json`. Never deletes local wiki
// directories when unregistering.

import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  canonProjectRoot,
  type WikiProjectMountT,
  type WikiScopeT,
  type WikiSummaryT,
} from '@kodax-space/space-ipc-schema';
import { replaceFileWithoutFollowingAliases } from '../kodax/atomic-file.js';
import { getKodaxDir, getSpaceDataDir } from '../kodax/data-paths.js';
import {
  checkReservedAgentHomePaths,
  isSameOrAncestorPath,
  normalizePathForCompare,
  pathExists,
  walkFiles,
} from './fs-utils.js';
import { initWiki } from './init.js';
import { countIngestsSinceLastLint } from './lint-runner.js';
import { readWikiPolicy, writeWikiPolicy } from './manifest.js';
import type { WikiPolicy, WikiReservedNameWarning, WikiTemplateId } from './types.js';

const IS_WIN = process.platform === 'win32';
const SAFE_ID_MAX_LEN = 48;

const registryEntrySchema = z.object({
  id: z.string().min(1).max(128),
  rootDir: z.string().min(1).max(4096),
  scope: z.enum(['user', 'project', 'external']),
  projectRoot: z.string().min(1).max(4096).optional(),
  fallbackName: z.string().min(1).max(256).optional(),
  registeredAt: z.string().min(1).max(64),
});

const mountEntrySchema = z.object({
  wikiId: z.string().min(1).max(128),
  readOnly: z.boolean(),
});

const registryFileSchema = z.object({
  version: z.literal(1),
  wikis: z.array(registryEntrySchema),
  mountsByProject: z.record(z.string(), z.array(mountEntrySchema)),
  migratedPartnerKbProjects: z.record(z.string(), z.string()).optional(),
});

export type WikiRegistryEntry = z.infer<typeof registryEntrySchema>;
type RegistryFileData = z.infer<typeof registryFileSchema>;

export interface WikiMountsChangedEvent {
  readonly projectRoot: string;
  readonly mounts: readonly WikiProjectMountT[];
}

export type WikiMountsChangedListener = (event: WikiMountsChangedEvent) => void | Promise<void>;

export interface WikiRegistryStoreOptions {
  readonly filePath?: string;
  readonly kodaxHome?: string;
  readonly wikisBaseDir?: string;
  readonly onMountsChanged?: WikiMountsChangedListener;
}

export interface CreateWikiInput {
  readonly name: string;
  readonly description?: string;
  readonly template: WikiTemplateId;
  readonly scope: 'user' | 'project';
  readonly projectRoot?: string;
  readonly customDir?: string;
}

export interface CreateWikiOutput {
  readonly wiki: WikiSummaryT;
  readonly createdFiles: readonly string[];
  readonly existingFiles: readonly string[];
}

export interface RegisterExternalWikiInput {
  readonly rootDir: string;
  readonly name?: string;
  readonly description?: string;
}

export interface RegisterExternalWikiOutput {
  readonly wiki: WikiSummaryT;
  readonly createdFiles: readonly string[];
  readonly existingFiles: readonly string[];
  readonly alreadyRegistered: boolean;
}

export interface UpdateWikiPolicyInput {
  readonly name?: string;
  readonly description?: string;
  readonly allowedProviders?: readonly string[] | null;
}

export interface RegisterMigratedPartnerKbWikiInput {
  readonly id: string;
  readonly rootDir: string;
  readonly projectRoot: string;
  readonly fallbackName: string;
}

function emptyRegistryData(): RegistryFileData {
  return { version: 1, wikis: [], mountsByProject: {} };
}

function canonicalProjectKey(projectRoot: string): string {
  return canonProjectRoot(path.resolve(projectRoot), IS_WIN);
}

function slugifyWikiName(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SAFE_ID_MAX_LEN)
    .replace(/-+$/g, '');
  if (base.length > 0 && /^[a-z0-9]/.test(base)) return base;
  return `wiki-${randomUUID().slice(0, 8)}`;
}

async function allocateUniqueWikiId(
  name: string,
  existingIds: ReadonlySet<string>,
  checkDirBase?: string,
): Promise<string> {
  const base = slugifyWikiName(name);
  for (let suffix = 1; suffix < 10_000; suffix += 1) {
    const candidate = suffix === 1 ? base : `${base}-${suffix}`;
    if (existingIds.has(candidate)) continue;
    if (checkDirBase && (await pathExists(path.join(checkDirBase, candidate)))) continue;
    return candidate;
  }
  return `wiki-${randomUUID().slice(0, 12)}`;
}

function deduplicateMounts(mounts: readonly WikiProjectMountT[]): WikiProjectMountT[] {
  const seen = new Set<string>();
  const result: WikiProjectMountT[] = [];
  for (const mount of mounts) {
    if (seen.has(mount.wikiId)) continue;
    seen.add(mount.wikiId);
    result.push({ wikiId: mount.wikiId, readOnly: mount.readOnly });
  }
  return result;
}

function normalizeAllowedProviders(
  providers: readonly string[] | null | undefined,
  existing: readonly string[] | undefined,
): readonly string[] | undefined {
  if (providers === undefined) return existing;
  if (providers === null) return undefined;
  const deduped = [
    ...new Set(providers.map((item) => item.trim()).filter((item) => item.length > 0)),
  ];
  return deduped.length > 0 ? deduped : undefined;
}

async function isDirectory(targetPath: string): Promise<boolean> {
  try {
    return (await fs.stat(targetPath)).isDirectory();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return false;
    throw error;
  }
}

export class WikiRegistryStore {
  private cached: RegistryFileData | null = null;
  private writeLock: Promise<void> = Promise.resolve();
  private readonly listeners = new Set<WikiMountsChangedListener>();

  constructor(private readonly options: WikiRegistryStoreOptions = {}) {
    if (options.onMountsChanged) {
      this.listeners.add(options.onMountsChanged);
    }
  }

  subscribeMountsChanged(listener: WikiMountsChangedListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private resolveFilePath(): string {
    return this.options.filePath ?? path.join(getSpaceDataDir(), 'wikis.json');
  }

  private resolveKodaxHome(): string {
    return this.options.kodaxHome ?? getKodaxDir();
  }

  private resolveWikisBaseDir(): string {
    return this.options.wikisBaseDir ?? path.join(this.resolveKodaxHome(), 'wikis');
  }

  private async enqueue<T>(operation: () => Promise<T>): Promise<T> {
    let result!: T;
    const next = this.writeLock.then(async () => {
      result = await operation();
    });
    this.writeLock = next.catch(() => undefined);
    await next;
    return result;
  }

  private async load(): Promise<RegistryFileData> {
    if (this.cached !== null) return this.cached;
    const filePath = this.resolveFilePath();
    try {
      const raw = await fs.readFile(filePath, 'utf8');
      const parsed = registryFileSchema.safeParse(JSON.parse(raw));
      if (!parsed.success) {
        console.warn('[WikiRegistryStore] invalid wikis.json schema, starting empty');
        this.cached = emptyRegistryData();
      } else {
        this.cached = parsed.data;
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.warn(
          '[WikiRegistryStore] failed to read wikis.json, starting empty:',
          error instanceof Error ? error.message : String(error),
        );
      }
      this.cached = emptyRegistryData();
    }
    return this.cached;
  }

  private async persist(data: RegistryFileData): Promise<void> {
    const filePath = this.resolveFilePath();
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const bytes = Buffer.from(`${JSON.stringify(data, null, 2)}\n`, 'utf8');
    await replaceFileWithoutFollowingAliases(filePath, bytes, 'Failed to save wiki registry');
    this.cached = data;
  }

  private async notifyMountsChanged(events: readonly WikiMountsChangedEvent[]): Promise<void> {
    for (const event of events) {
      for (const listener of this.listeners) {
        await listener(event);
      }
    }
  }

  private async hydrateSummary(entry: WikiRegistryEntry): Promise<WikiSummaryT> {
    const exists = await isDirectory(entry.rootDir);
    let policy: WikiPolicy | null = null;
    let reservedNameWarnings: WikiReservedNameWarning[] = [];
    let ingestsSinceLastLint: number | undefined;
    let lintNudgeRecommended: boolean | undefined;

    if (exists) {
      try {
        policy = await readWikiPolicy(entry.rootDir);
      } catch (error) {
        console.warn(
          `[WikiRegistryStore] failed to read policy for ${entry.id}:`,
          error instanceof Error ? error.message : String(error),
        );
      }

      try {
        const nudge = await countIngestsSinceLastLint(entry.rootDir);
        ingestsSinceLastLint = nudge.ingestsSinceLastLint;
        lintNudgeRecommended = nudge.nudgeRecommended;
      } catch (error) {
        console.warn(
          `[WikiRegistryStore] failed to count ingests for ${entry.id}:`,
          error instanceof Error ? error.message : String(error),
        );
      }

      const kodaxHome = this.resolveKodaxHome();
      if (isSameOrAncestorPath(kodaxHome, entry.rootDir)) {
        const files = await walkFiles(entry.rootDir);
        reservedNameWarnings = await checkReservedAgentHomePaths(entry.rootDir, files, kodaxHome);
      }
    }

    const fallbackName = entry.fallbackName ?? (path.basename(entry.rootDir) || entry.id);
    return {
      id: entry.id,
      rootDir: entry.rootDir,
      scope: entry.scope,
      ...(entry.projectRoot ? { projectRoot: entry.projectRoot } : {}),
      name: policy?.name?.trim() || fallbackName,
      description: policy?.description ?? '',
      template: policy?.template ?? 'general',
      ...(policy?.allowedProviders && policy.allowedProviders.length > 0
        ? { allowedProviders: [...policy.allowedProviders] }
        : {}),
      exists,
      policyMissing: exists && policy === null,
      reservedNameWarnings,
      registeredAt: entry.registeredAt,
      ...(policy?.createdAt ? { createdAt: policy.createdAt } : {}),
      ...(policy?.updatedAt ? { updatedAt: policy.updatedAt } : {}),
      ...(ingestsSinceLastLint !== undefined ? { ingestsSinceLastLint } : {}),
      ...(lintNudgeRecommended !== undefined ? { lintNudgeRecommended } : {}),
    };
  }

  async listWikis(): Promise<WikiSummaryT[]> {
    const data = await this.load();
    return Promise.all(data.wikis.map((entry) => this.hydrateSummary(entry)));
  }

  async getWiki(wikiId: string): Promise<WikiSummaryT | null> {
    const data = await this.load();
    const entry = data.wikis.find((item) => item.id === wikiId);
    return entry ? this.hydrateSummary(entry) : null;
  }

  async createWiki(input: CreateWikiInput): Promise<CreateWikiOutput> {
    const name = input.name.trim();
    if (!name) throw new Error('Wiki name is required');
    if (input.scope === 'project' && !input.projectRoot) {
      throw new Error('projectRoot is required when creating a project wiki');
    }

    let mountEvent: WikiMountsChangedEvent | null = null;
    const output = await this.enqueue(async () => {
      const data = await this.load();
      const existingIds = new Set(data.wikis.map((item) => item.id));
      const wikisBaseDir = this.resolveWikisBaseDir();
      const kodaxHome = this.resolveKodaxHome();

      const useDefaultUserDir = input.scope === 'user' && !input.customDir;
      const id = await allocateUniqueWikiId(
        name,
        existingIds,
        useDefaultUserDir ? wikisBaseDir : undefined,
      );

      const resolvedProjectRoot = input.projectRoot ? canonicalProjectKey(input.projectRoot) : undefined;
      const targetDir = path.resolve(
        input.customDir ??
          (input.scope === 'project'
            ? path.join(path.resolve(input.projectRoot!), '.agent', 'wiki')
            : path.join(wikisBaseDir, id)),
      );

      const normalizedTarget = normalizePathForCompare(targetDir);
      if (data.wikis.some((item) => normalizePathForCompare(item.rootDir) === normalizedTarget)) {
        throw new Error(`A wiki is already registered at ${targetDir}`);
      }

      const initResult = await initWiki(targetDir, {
        template: input.template,
        name,
        description: (input.description ?? '').trim(),
        kodaxHome,
      });

      const entry: WikiRegistryEntry = {
        id,
        rootDir: initResult.rootDir,
        scope: input.scope,
        ...(resolvedProjectRoot ? { projectRoot: resolvedProjectRoot } : {}),
        fallbackName: initResult.policy.name,
        registeredAt: new Date().toISOString(),
      };

      const nextMountsByProject = { ...data.mountsByProject };
      if (input.scope === 'project' && resolvedProjectRoot) {
        const currentMounts = nextMountsByProject[resolvedProjectRoot] ?? [];
        const updatedMounts = deduplicateMounts([...currentMounts, { wikiId: id, readOnly: false }]);
        nextMountsByProject[resolvedProjectRoot] = updatedMounts;
        mountEvent = { projectRoot: resolvedProjectRoot, mounts: updatedMounts };
      }

      const nextData: RegistryFileData = {
        ...data,
        version: 1,
        wikis: [...data.wikis, entry],
        mountsByProject: nextMountsByProject,
      };
      await this.persist(nextData);

      return {
        wiki: await this.hydrateSummary(entry),
        createdFiles: initResult.createdFiles,
        existingFiles: initResult.existingFiles,
      };
    });

    if (mountEvent) await this.notifyMountsChanged([mountEvent]);
    return output;
  }

  async registerExternalWiki(
    input: RegisterExternalWikiInput,
  ): Promise<RegisterExternalWikiOutput> {
    const resolvedRoot = path.resolve(input.rootDir);
    if (!(await isDirectory(resolvedRoot))) {
      throw new Error(`Directory does not exist: ${resolvedRoot}`);
    }

    return this.enqueue(async () => {
      const data = await this.load();
      const kodaxHome = this.resolveKodaxHome();
      const normalizedRoot = normalizePathForCompare(resolvedRoot);
      const existing = data.wikis.find(
        (item) => normalizePathForCompare(item.rootDir) === normalizedRoot,
      );

      const fallbackName = input.name?.trim() || path.basename(resolvedRoot) || 'Wiki';
      const initResult = await initWiki(resolvedRoot, {
        template: 'general',
        name: fallbackName,
        description: (input.description ?? '').trim(),
        kodaxHome,
      });

      if (existing) {
        return {
          wiki: await this.hydrateSummary(existing),
          createdFiles: initResult.createdFiles,
          existingFiles: initResult.existingFiles,
          alreadyRegistered: true,
        };
      }

      const existingIds = new Set(data.wikis.map((item) => item.id));
      const id = await allocateUniqueWikiId(initResult.policy.name || fallbackName, existingIds);
      const scope: WikiScopeT = 'external';
      const entry: WikiRegistryEntry = {
        id,
        rootDir: initResult.rootDir,
        scope,
        fallbackName: initResult.policy.name,
        registeredAt: new Date().toISOString(),
      };

      await this.persist({
        ...data,
        wikis: [...data.wikis, entry],
      });

      return {
        wiki: await this.hydrateSummary(entry),
        createdFiles: initResult.createdFiles,
        existingFiles: initResult.existingFiles,
        alreadyRegistered: false,
      };
    });
  }

  async unregisterWiki(wikiId: string): Promise<{ readonly removed: boolean }> {
    const affectedEvents: WikiMountsChangedEvent[] = [];
    const removed = await this.enqueue(async () => {
      const data = await this.load();
      if (!data.wikis.some((item) => item.id === wikiId)) return false;

      const nextWikis = data.wikis.filter((item) => item.id !== wikiId);
      const nextMountsByProject: Record<string, WikiProjectMountT[]> = {};
      for (const [projectRoot, mounts] of Object.entries(data.mountsByProject)) {
        const filtered = mounts.filter((mount) => mount.wikiId !== wikiId);
        if (filtered.length !== mounts.length) {
          affectedEvents.push({ projectRoot, mounts: filtered });
        }
        if (filtered.length > 0) {
          nextMountsByProject[projectRoot] = filtered;
        }
      }

      await this.persist({
        ...data,
        version: 1,
        wikis: nextWikis,
        mountsByProject: nextMountsByProject,
      });
      return true;
    });

    if (affectedEvents.length > 0) await this.notifyMountsChanged(affectedEvents);
    return { removed };
  }

  async updateWikiPolicy(wikiId: string, patch: UpdateWikiPolicyInput): Promise<WikiSummaryT> {
    const affectedEvents: WikiMountsChangedEvent[] = [];
    const summary = await this.enqueue(async () => {
      const data = await this.load();
      const index = data.wikis.findIndex((item) => item.id === wikiId);
      if (index < 0) throw new Error(`Unknown wiki: ${wikiId}`);
      const entry = data.wikis[index]!;

      if (!(await isDirectory(entry.rootDir))) {
        throw new Error(`Wiki directory does not exist: ${entry.rootDir}`);
      }

      const existingPolicy = await readWikiPolicy(entry.rootDir);
      const now = new Date().toISOString();
      const nextName =
        patch.name !== undefined
          ? patch.name.trim()
          : (existingPolicy?.name ?? entry.fallbackName ?? path.basename(entry.rootDir));
      if (!nextName) throw new Error('Wiki name cannot be empty');

      const nextDescription =
        patch.description !== undefined
          ? patch.description.trim()
          : (existingPolicy?.description ?? '');

      const nextAllowedProviders = normalizeAllowedProviders(
        patch.allowedProviders,
        existingPolicy?.allowedProviders,
      );

      const nextPolicy: WikiPolicy = {
        version: 1,
        name: nextName,
        description: nextDescription,
        template: existingPolicy?.template ?? 'general',
        ...(nextAllowedProviders ? { allowedProviders: nextAllowedProviders } : {}),
        createdAt: existingPolicy?.createdAt ?? now,
        updatedAt: now,
      };
      await writeWikiPolicy(entry.rootDir, nextPolicy);

      let updatedEntry = entry;
      if (entry.fallbackName !== nextName) {
        updatedEntry = { ...entry, fallbackName: nextName };
        const nextWikis = data.wikis.map((item, i) => (i === index ? updatedEntry : item));
        await this.persist({ ...data, wikis: nextWikis });
      }

      if (
        patch.name !== undefined ||
        patch.description !== undefined ||
        patch.allowedProviders !== undefined
      ) {
        for (const [projectRoot, mounts] of Object.entries(data.mountsByProject)) {
          if (mounts.some((mount) => mount.wikiId === wikiId)) {
            affectedEvents.push({ projectRoot, mounts });
          }
        }
      }

      return this.hydrateSummary(updatedEntry);
    });

    if (affectedEvents.length > 0) await this.notifyMountsChanged(affectedEvents);
    return summary;
  }

  async listProjectMounts(projectRoot: string): Promise<WikiProjectMountT[]> {
    const data = await this.load();
    const key = canonicalProjectKey(projectRoot);
    const knownIds = new Set(data.wikis.map((item) => item.id));
    const mounts = data.mountsByProject[key] ?? [];
    return deduplicateMounts(mounts).filter((mount) => knownIds.has(mount.wikiId));
  }

  async setProjectMounts(
    projectRoot: string,
    mounts: readonly WikiProjectMountT[],
  ): Promise<WikiProjectMountT[]> {
    const key = canonicalProjectKey(projectRoot);
    const saved = await this.enqueue(async () => {
      const data = await this.load();
      const knownIds = new Set(data.wikis.map((item) => item.id));
      const deduped = deduplicateMounts(mounts);
      for (const mount of deduped) {
        if (!knownIds.has(mount.wikiId)) {
          throw new Error(`Unknown wiki: ${mount.wikiId}`);
        }
      }

      const nextMountsByProject = { ...data.mountsByProject };
      if (deduped.length === 0) {
        delete nextMountsByProject[key];
      } else {
        nextMountsByProject[key] = deduped;
      }

      await this.persist({
        ...data,
        version: 1,
        wikis: data.wikis,
        mountsByProject: nextMountsByProject,
      });
      return deduped;
    });

    await this.notifyMountsChanged([{ projectRoot: key, mounts: saved }]);
    return saved;
  }

  async isPartnerKbProjectMigrated(projectRoot: string): Promise<boolean> {
    const data = await this.load();
    const key = canonicalProjectKey(projectRoot);
    return typeof data.migratedPartnerKbProjects?.[key] === 'string';
  }

  async getMigratedPartnerKbProjects(): Promise<Record<string, string>> {
    const data = await this.load();
    return { ...(data.migratedPartnerKbProjects ?? {}) };
  }

  async registerMigratedPartnerKbWiki(
    input: RegisterMigratedPartnerKbWikiInput,
  ): Promise<{ readonly wiki: WikiSummaryT; readonly mounted: boolean }> {
    const resolvedRoot = path.resolve(input.rootDir);
    const projectKey = canonicalProjectKey(input.projectRoot);
    let mountEvent: WikiMountsChangedEvent | null = null;

    const result = await this.enqueue(async () => {
      const data = await this.load();
      if (data.wikis.some((item) => item.id === input.id)) {
        throw new Error(`Wiki id already registered: ${input.id}`);
      }
      const normalizedRoot = normalizePathForCompare(resolvedRoot);
      if (data.wikis.some((item) => normalizePathForCompare(item.rootDir) === normalizedRoot)) {
        throw new Error(`A wiki is already registered at ${resolvedRoot}`);
      }

      const entry: WikiRegistryEntry = {
        id: input.id,
        rootDir: resolvedRoot,
        scope: 'user',
        fallbackName: input.fallbackName,
        registeredAt: new Date().toISOString(),
      };

      const currentMounts = data.mountsByProject[projectKey] ?? [];
      const updatedMounts = deduplicateMounts([
        ...currentMounts,
        { wikiId: input.id, readOnly: false },
      ]);
      mountEvent = { projectRoot: projectKey, mounts: updatedMounts };

      const nextData: RegistryFileData = {
        ...data,
        version: 1,
        wikis: [...data.wikis, entry],
        mountsByProject: {
          ...data.mountsByProject,
          [projectKey]: updatedMounts,
        },
        migratedPartnerKbProjects: {
          ...(data.migratedPartnerKbProjects ?? {}),
          [projectKey]: input.id,
        },
      };
      await this.persist(nextData);

      return {
        wiki: await this.hydrateSummary(entry),
        mounted: true,
      };
    });

    if (mountEvent) await this.notifyMountsChanged([mountEvent]);
    return result;
  }
}

export const wikiRegistryStore = new WikiRegistryStore();
