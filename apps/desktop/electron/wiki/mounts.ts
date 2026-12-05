import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  WIKI_EXTRACTED_REL,
  checkReservedAgentHomePaths,
  isSameOrAncestorPath,
  normalizePathForCompare,
} from './fs-utils.js';
import { readWikiPolicy } from './manifest.js';
import type {
  PrepareWikiSessionMountsOptions,
  PreparedWikiMount,
  PreparedWikiSessionMounts,
  SkippedWikiMount,
  WikiMountSpec,
  WikiMountWarning,
  WikiPolicy,
  WikiTemplateId,
} from './types.js';

export const MAX_WRITABLE_ROOTS = 16;
export const MAX_READ_ONLY_ROOTS = 16;

const MAX_DESCRIPTION_CHARS = 200;

interface ResolvedCandidate {
  readonly wikiId: string;
  readonly rootDir: string;
  readonly requestedReadOnly: boolean;
  readonly name: string;
  readonly description: string;
  readonly template: WikiTemplateId;
}

function toOneLineDescription(text: string): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= MAX_DESCRIPTION_CHARS) return collapsed;
  return `${collapsed.slice(0, MAX_DESCRIPTION_CHARS - 1)}…`;
}

function isProviderAllowed(
  allowedProviders: readonly string[] | undefined,
  activeProvider: string | undefined,
): boolean {
  if (!allowedProviders || allowedProviders.length === 0) return true;
  if (!activeProvider || !activeProvider.trim()) return false;
  const active = activeProvider.trim().toLowerCase();
  return allowedProviders.some((p) => p.trim().toLowerCase() === active);
}

async function isDirectory(targetPath: string): Promise<boolean> {
  try {
    return (await fs.stat(targetPath)).isDirectory();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

async function resolvePolicyForMount(
  mount: WikiMountSpec,
  resolvedRoot: string,
  warnings: WikiMountWarning[],
): Promise<WikiPolicy> {
  const policy = await readWikiPolicy(resolvedRoot);
  if (policy) return policy;
  warnings.push({
    wikiId: mount.wikiId,
    rootDir: resolvedRoot,
    code: 'missing_policy',
    message: `Wiki "${mount.wikiId}" has no .wiki/policy.json; using folder name and unrestricted provider defaults.`,
  });
  const now = new Date().toISOString();
  return {
    version: 1,
    name: path.basename(resolvedRoot),
    description: '',
    template: 'general',
    createdAt: now,
    updatedAt: now,
  };
}

async function resolveCandidates(
  mounts: readonly WikiMountSpec[],
  activeProvider: string | undefined,
  skipped: SkippedWikiMount[],
  warnings: WikiMountWarning[],
): Promise<ResolvedCandidate[]> {
  const seenRoots = new Set<string>();
  const candidates: ResolvedCandidate[] = [];

  for (const mount of mounts) {
    const resolvedRoot = path.resolve(mount.rootDir);
    const compareKey = normalizePathForCompare(resolvedRoot);
    if (seenRoots.has(compareKey)) {
      const msg = `Duplicate mount root "${resolvedRoot}" skipped.`;
      skipped.push({ wikiId: mount.wikiId, rootDir: resolvedRoot, reason: 'duplicate_root', message: msg });
      warnings.push({ wikiId: mount.wikiId, rootDir: resolvedRoot, code: 'duplicate_root', message: msg });
      continue;
    }
    seenRoots.add(compareKey);

    if (!(await isDirectory(resolvedRoot))) {
      skipped.push({
        wikiId: mount.wikiId,
        rootDir: resolvedRoot,
        reason: 'missing_root',
        message: `Wiki directory "${resolvedRoot}" does not exist.`,
      });
      continue;
    }

    const policy = await resolvePolicyForMount(mount, resolvedRoot, warnings);
    if (!isProviderAllowed(policy.allowedProviders, activeProvider)) {
      const allowed = (policy.allowedProviders ?? []).join(', ');
      skipped.push({
        wikiId: mount.wikiId,
        rootDir: resolvedRoot,
        reason: 'provider_not_allowed',
        message: `Wiki "${policy.name}" restricts providers to [${allowed}]; active provider "${activeProvider ?? 'none'}" is not permitted.`,
      });
      continue;
    }

    candidates.push({
      wikiId: mount.wikiId,
      rootDir: resolvedRoot,
      requestedReadOnly: mount.readOnly === true,
      name: policy.name || path.basename(resolvedRoot),
      description: toOneLineDescription(policy.description),
      template: policy.template,
    });
  }

  return candidates;
}

function makePreparedMount(
  candidate: ResolvedCandidate,
  readOnly: boolean,
  degradedToReadOnly: boolean,
): PreparedWikiMount {
  return {
    wikiId: candidate.wikiId,
    rootDir: candidate.rootDir,
    name: candidate.name,
    description: candidate.description,
    template: candidate.template,
    readOnly,
    degradedToReadOnly,
    indexPath: path.join(candidate.rootDir, 'index.md'),
    schemaPath: path.join(candidate.rootDir, 'schema.md'),
    extractedDir: path.join(candidate.rootDir, WIKI_EXTRACTED_REL),
  };
}

function tryAcceptReadOnly(
  candidate: ResolvedCandidate,
  degradedToReadOnly: boolean,
  workspaceRoot: string | undefined,
  readOnlyRoots: string[],
  activeMounts: PreparedWikiMount[],
  skipped: SkippedWikiMount[],
  warnings: WikiMountWarning[],
): void {
  if (workspaceRoot && isSameOrAncestorPath(candidate.rootDir, workspaceRoot)) {
    const msg = `Read-only wiki "${candidate.name}" (${candidate.rootDir}) equals or encloses workspaceRoot (${workspaceRoot}); rejected to prevent Windows ACL sandbox conflict.`;
    skipped.push({ wikiId: candidate.wikiId, rootDir: candidate.rootDir, reason: 'workspace_conflict', message: msg });
    warnings.push({ wikiId: candidate.wikiId, rootDir: candidate.rootDir, code: 'workspace_conflict', message: msg });
    return;
  }
  if (readOnlyRoots.length >= MAX_READ_ONLY_ROOTS) {
    const msg = `Read-only wiki "${candidate.name}" exceeds the ${MAX_READ_ONLY_ROOTS} readOnlyRoots limit and was skipped.`;
    skipped.push({ wikiId: candidate.wikiId, rootDir: candidate.rootDir, reason: 'read_only_limit_exceeded', message: msg });
    warnings.push({ wikiId: candidate.wikiId, rootDir: candidate.rootDir, code: 'read_only_limit_exceeded', message: msg });
    return;
  }
  if (degradedToReadOnly) {
    warnings.push({
      wikiId: candidate.wikiId,
      rootDir: candidate.rootDir,
      code: 'writable_limit_degraded',
      message: `Writable wiki "${candidate.name}" exceeded the ${MAX_WRITABLE_ROOTS} writableRoots limit and was degraded to read-only.`,
    });
  }
  readOnlyRoots.push(candidate.rootDir);
  activeMounts.push(makePreparedMount(candidate, true, degradedToReadOnly));
}

function buildPromptSection(activeMounts: readonly PreparedWikiMount[]): string {
  if (activeMounts.length === 0) return '';
  const lines = [
    '## Mounted Knowledge Wikis',
    'Read wikis on demand starting from `index.md` -> relevant pages -> `raw/` (for binary PDF/Office sources, prefer plain-text sidecars in `.wiki/extracted/`). Never assume full wiki contents are preloaded.',
    '',
  ];
  for (const mount of activeMounts) {
    const mode = mount.readOnly ? 'read-only' : 'writable';
    const desc = mount.description ? ` — ${mount.description}` : '';
    lines.push(`- **${mount.name}** (${mode})${desc}`);
    lines.push(`  - Index: \`${mount.indexPath}\``);
    lines.push(`  - Schema: \`${mount.schemaPath}\``);
    lines.push(`  - Extracted text sidecars (for binary raw/): \`${mount.extractedDir}\``);
  }
  return `${lines.join('\n')}\n`;
}

function addMaintenanceRawProtections(
  activeMounts: readonly PreparedWikiMount[],
  workspaceRoot: string | undefined,
  readOnlyRoots: string[],
  warnings: WikiMountWarning[],
): void {
  for (const mount of activeMounts) {
    if (mount.readOnly) continue;
    const rawDir = path.join(mount.rootDir, 'raw');
    if (workspaceRoot && isSameOrAncestorPath(rawDir, workspaceRoot)) {
      warnings.push({
        wikiId: mount.wikiId,
        rootDir: rawDir,
        code: 'workspace_conflict',
        message: `Skipped raw/ read-only protection at "${rawDir}" because it encloses workspaceRoot.`,
      });
      continue;
    }
    if (readOnlyRoots.length >= MAX_READ_ONLY_ROOTS) {
      warnings.push({
        wikiId: mount.wikiId,
        rootDir: rawDir,
        code: 'read_only_limit_exceeded',
        message: `Could not add raw/ read-only protection for "${mount.name}" (readOnlyRoots limit ${MAX_READ_ONLY_ROOTS} reached).`,
      });
      continue;
    }
    readOnlyRoots.push(rawDir);
  }
}

async function collectReservedMountWarnings(
  activeMounts: readonly PreparedWikiMount[],
  kodaxHome: string | undefined,
  warnings: WikiMountWarning[],
): Promise<void> {
  if (!kodaxHome) return;
  for (const mount of activeMounts) {
    const reserved = await checkReservedAgentHomePaths(mount.rootDir, ['index.md'], kodaxHome);
    for (const item of reserved) {
      warnings.push({
        wikiId: mount.wikiId,
        rootDir: mount.rootDir,
        code: 'reserved_name',
        message: item.message,
      });
    }
  }
}

function assignWritableCandidates(
  candidates: readonly ResolvedCandidate[],
  workspaceRoot: string | undefined,
  writableRoots: string[],
  readOnlyRoots: string[],
  activeByKey: Map<string, PreparedWikiMount>,
  skipped: SkippedWikiMount[],
  warnings: WikiMountWarning[],
): void {
  for (const candidate of candidates) {
    if (candidate.requestedReadOnly) continue;
    const conflictingRo = readOnlyRoots.find((ro) => isSameOrAncestorPath(ro, candidate.rootDir));
    if (conflictingRo) {
      const msg = `Writable wiki "${candidate.name}" (${candidate.rootDir}) is nested inside or equal to readOnlyRoot (${conflictingRo}); rejected to prevent sandbox conflict.`;
      skipped.push({ wikiId: candidate.wikiId, rootDir: candidate.rootDir, reason: 'mount_overlap_conflict', message: msg });
      warnings.push({ wikiId: candidate.wikiId, rootDir: candidate.rootDir, code: 'mount_overlap_conflict', message: msg });
      continue;
    }

    if (writableRoots.length < MAX_WRITABLE_ROOTS) {
      writableRoots.push(candidate.rootDir);
      activeByKey.set(normalizePathForCompare(candidate.rootDir), makePreparedMount(candidate, false, false));
      continue;
    }

    const enclosesWritable = writableRoots.find((w) => isSameOrAncestorPath(candidate.rootDir, w));
    if (enclosesWritable) {
      const msg = `Degraded read-only wiki "${candidate.name}" (${candidate.rootDir}) encloses writableRoot (${enclosesWritable}); rejected to prevent sandbox conflict.`;
      skipped.push({ wikiId: candidate.wikiId, rootDir: candidate.rootDir, reason: 'mount_overlap_conflict', message: msg });
      warnings.push({ wikiId: candidate.wikiId, rootDir: candidate.rootDir, code: 'mount_overlap_conflict', message: msg });
      continue;
    }

    const degradedList: PreparedWikiMount[] = [];
    tryAcceptReadOnly(candidate, true, workspaceRoot, readOnlyRoots, degradedList, skipped, warnings);
    for (const item of degradedList) {
      activeByKey.set(normalizePathForCompare(item.rootDir), item);
    }
  }
}

export async function prepareWikiSessionMounts(
  mounts: readonly WikiMountSpec[],
  options: PrepareWikiSessionMountsOptions,
): Promise<PreparedWikiSessionMounts> {
  const skipped: SkippedWikiMount[] = [];
  const warnings: WikiMountWarning[] = [];
  const writableRoots: string[] = [];
  const readOnlyRoots: string[] = [];
  const activeByKey = new Map<string, PreparedWikiMount>();
  const workspaceRoot = options.workspaceRoot ? path.resolve(options.workspaceRoot) : undefined;

  const candidates = await resolveCandidates(mounts, options.activeProvider, skipped, warnings);

  const roAccepted: PreparedWikiMount[] = [];
  for (const candidate of candidates) {
    if (!candidate.requestedReadOnly) continue;
    tryAcceptReadOnly(candidate, false, workspaceRoot, readOnlyRoots, roAccepted, skipped, warnings);
  }
  for (const accepted of roAccepted) {
    activeByKey.set(normalizePathForCompare(accepted.rootDir), accepted);
  }

  assignWritableCandidates(
    candidates,
    workspaceRoot,
    writableRoots,
    readOnlyRoots,
    activeByKey,
    skipped,
    warnings,
  );

  const activeMounts = candidates
    .map((candidate) => activeByKey.get(normalizePathForCompare(candidate.rootDir)))
    .filter((item): item is PreparedWikiMount => item !== undefined);

  if (options.protectRawInMaintenance) {
    addMaintenanceRawProtections(activeMounts, workspaceRoot, readOnlyRoots, warnings);
  }
  await collectReservedMountWarnings(activeMounts, options.kodaxHome, warnings);

  return {
    writableRoots,
    readOnlyRoots,
    promptSection: buildPromptSection(activeMounts),
    activeMounts,
    skipped,
    warnings,
  };
}
