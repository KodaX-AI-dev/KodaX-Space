import path from 'node:path';
import {
  WIKI_EXTRACTED_REL,
  checkReservedAgentHomePaths,
  isDirectory,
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

interface MountResolutionState {
  readonly workspaceRoot: string | undefined;
  readonly writableRoots: string[];
  readonly readOnlyRoots: string[];
  readonly activeByKey: Map<string, PreparedWikiMount>;
  readonly skipped: SkippedWikiMount[];
  readonly warnings: WikiMountWarning[];
}

function toOneLineDescription(text: string): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= MAX_DESCRIPTION_CHARS) return collapsed;
  return `${collapsed.slice(0, MAX_DESCRIPTION_CHARS - 1)}…`;
}

export function isProviderAllowed(
  allowedProviders: readonly string[] | undefined,
  activeProvider: string | undefined,
): boolean {
  if (!allowedProviders || allowedProviders.length === 0) return true;
  if (!activeProvider || !activeProvider.trim()) return false;
  const active = activeProvider.trim().toLowerCase();
  return allowedProviders.some((p) => p.trim().toLowerCase() === active);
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
  state: MountResolutionState,
): Promise<ResolvedCandidate[]> {
  const seenRoots = new Set<string>();
  const candidates: ResolvedCandidate[] = [];

  for (const mount of mounts) {
    const resolvedRoot = path.resolve(mount.rootDir);
    const compareKey = normalizePathForCompare(resolvedRoot);
    if (seenRoots.has(compareKey)) {
      const msg = `Duplicate mount root "${resolvedRoot}" skipped.`;
      state.skipped.push({ wikiId: mount.wikiId, rootDir: resolvedRoot, reason: 'duplicate_root', message: msg });
      state.warnings.push({ wikiId: mount.wikiId, rootDir: resolvedRoot, code: 'duplicate_root', message: msg });
      continue;
    }
    seenRoots.add(compareKey);

    if (!(await isDirectory(resolvedRoot))) {
      state.skipped.push({
        wikiId: mount.wikiId,
        rootDir: resolvedRoot,
        reason: 'missing_root',
        message: `Wiki directory "${resolvedRoot}" does not exist.`,
      });
      continue;
    }

    const policy = await resolvePolicyForMount(mount, resolvedRoot, state.warnings);
    if (!isProviderAllowed(policy.allowedProviders, activeProvider)) {
      const allowed = (policy.allowedProviders ?? []).join(', ');
      state.skipped.push({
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
  state: MountResolutionState,
): void {
  if (state.workspaceRoot && isSameOrAncestorPath(candidate.rootDir, state.workspaceRoot)) {
    const msg = `Read-only wiki "${candidate.name}" (${candidate.rootDir}) equals or encloses workspaceRoot (${state.workspaceRoot}); rejected to prevent Windows ACL sandbox conflict.`;
    state.skipped.push({ wikiId: candidate.wikiId, rootDir: candidate.rootDir, reason: 'workspace_conflict', message: msg });
    state.warnings.push({ wikiId: candidate.wikiId, rootDir: candidate.rootDir, code: 'workspace_conflict', message: msg });
    return;
  }
  if (state.readOnlyRoots.length >= MAX_READ_ONLY_ROOTS) {
    const msg = `Read-only wiki "${candidate.name}" exceeds the ${MAX_READ_ONLY_ROOTS} readOnlyRoots limit and was skipped.`;
    state.skipped.push({ wikiId: candidate.wikiId, rootDir: candidate.rootDir, reason: 'read_only_limit_exceeded', message: msg });
    state.warnings.push({ wikiId: candidate.wikiId, rootDir: candidate.rootDir, code: 'read_only_limit_exceeded', message: msg });
    return;
  }
  if (degradedToReadOnly) {
    state.warnings.push({
      wikiId: candidate.wikiId,
      rootDir: candidate.rootDir,
      code: 'writable_limit_degraded',
      message: `Writable wiki "${candidate.name}" exceeded the ${MAX_WRITABLE_ROOTS} writableRoots limit and was degraded to read-only.`,
    });
  }
  state.readOnlyRoots.push(candidate.rootDir);
  state.activeByKey.set(
    normalizePathForCompare(candidate.rootDir),
    makePreparedMount(candidate, true, degradedToReadOnly),
  );
}

function buildPromptSection(activeMounts: readonly PreparedWikiMount[]): string {
  if (activeMounts.length === 0) return '';
  const hasReadOnly = activeMounts.some((mount) => mount.readOnly);
  const lines = [
    '## Mounted Knowledge Wikis',
    'Read wikis on demand starting from `index.md` -> relevant pages -> `raw/` (for binary PDF/Office sources, prefer plain-text sidecars in `.wiki/extracted/`). Never assume full wiki contents are preloaded.',
    ...(hasReadOnly
      ? [
          'Read-only wikis MUST NOT be modified: do not call edit/write/delete/bash to alter a read-only wiki or any external original source file referenced by it; directly inform the user that the wiki is mounted read-only.',
        ]
      : []),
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
  state: MountResolutionState,
): void {
  for (const mount of activeMounts) {
    if (mount.readOnly) continue;
    const rawDir = path.join(mount.rootDir, 'raw');
    if (state.workspaceRoot && isSameOrAncestorPath(rawDir, state.workspaceRoot)) {
      state.warnings.push({
        wikiId: mount.wikiId,
        rootDir: rawDir,
        code: 'workspace_conflict',
        message: `Skipped raw/ read-only protection at "${rawDir}" because it encloses workspaceRoot.`,
      });
      continue;
    }
    if (state.readOnlyRoots.length >= MAX_READ_ONLY_ROOTS) {
      state.warnings.push({
        wikiId: mount.wikiId,
        rootDir: rawDir,
        code: 'read_only_limit_exceeded',
        message: `Could not add raw/ read-only protection for "${mount.name}" (readOnlyRoots limit ${MAX_READ_ONLY_ROOTS} reached).`,
      });
      continue;
    }
    state.readOnlyRoots.push(rawDir);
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
  state: MountResolutionState,
): void {
  for (const candidate of candidates) {
    if (candidate.requestedReadOnly) continue;
    const conflictingRo = state.readOnlyRoots.find((ro) => isSameOrAncestorPath(ro, candidate.rootDir));
    if (conflictingRo) {
      const msg = `Writable wiki "${candidate.name}" (${candidate.rootDir}) is nested inside or equal to readOnlyRoot (${conflictingRo}); rejected to prevent sandbox conflict.`;
      state.skipped.push({ wikiId: candidate.wikiId, rootDir: candidate.rootDir, reason: 'mount_overlap_conflict', message: msg });
      state.warnings.push({ wikiId: candidate.wikiId, rootDir: candidate.rootDir, code: 'mount_overlap_conflict', message: msg });
      continue;
    }

    if (state.writableRoots.length < MAX_WRITABLE_ROOTS) {
      state.writableRoots.push(candidate.rootDir);
      state.activeByKey.set(
        normalizePathForCompare(candidate.rootDir),
        makePreparedMount(candidate, false, false),
      );
      continue;
    }

    const enclosesWritable = state.writableRoots.find((w) => isSameOrAncestorPath(candidate.rootDir, w));
    if (enclosesWritable) {
      const msg = `Degraded read-only wiki "${candidate.name}" (${candidate.rootDir}) encloses writableRoot (${enclosesWritable}); rejected to prevent sandbox conflict.`;
      state.skipped.push({ wikiId: candidate.wikiId, rootDir: candidate.rootDir, reason: 'mount_overlap_conflict', message: msg });
      state.warnings.push({ wikiId: candidate.wikiId, rootDir: candidate.rootDir, code: 'mount_overlap_conflict', message: msg });
      continue;
    }

    tryAcceptReadOnly(candidate, true, state);
  }
}

export async function prepareWikiSessionMounts(
  mounts: readonly WikiMountSpec[],
  options: PrepareWikiSessionMountsOptions,
): Promise<PreparedWikiSessionMounts> {
  const state: MountResolutionState = {
    workspaceRoot: options.workspaceRoot ? path.resolve(options.workspaceRoot) : undefined,
    writableRoots: [],
    readOnlyRoots: [],
    activeByKey: new Map<string, PreparedWikiMount>(),
    skipped: [],
    warnings: [],
  };

  const candidates = await resolveCandidates(mounts, options.activeProvider, state);

  for (const candidate of candidates) {
    if (!candidate.requestedReadOnly) continue;
    tryAcceptReadOnly(candidate, false, state);
  }

  assignWritableCandidates(candidates, state);

  const activeMounts = candidates
    .map((candidate) => state.activeByKey.get(normalizePathForCompare(candidate.rootDir)))
    .filter((item): item is PreparedWikiMount => item !== undefined);

  if (options.protectRawInMaintenance) {
    addMaintenanceRawProtections(activeMounts, state);
  }
  await collectReservedMountWarnings(activeMounts, options.kodaxHome, state.warnings);

  return {
    writableRoots: state.writableRoots,
    readOnlyRoots: state.readOnlyRoots,
    promptSection: buildPromptSection(activeMounts),
    activeMounts,
    skipped: state.skipped,
    warnings: state.warnings,
  };
}
