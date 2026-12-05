import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  WIKI_MANIFEST_REL,
  WIKI_POLICY_REL,
  atomicWriteFile,
  checkReservedAgentHomePaths,
  normalizeWikiRelPath,
  pathExists,
  readFileWithHash,
  resolveSafeWikiPath,
  walkFiles,
} from './fs-utils.js';
import type {
  RawAddedChange,
  RawDeletedChange,
  RawModifiedChange,
  RawOriginChanged,
  RegisterRawSourceOptions,
  ScanRawChangesOptions,
  ScanRawChangesResult,
  WikiManifest,
  WikiPolicy,
  WikiRawSourceEntry,
} from './types.js';

function isLocalFileOrigin(origin: string): boolean {
  if (!origin || /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(origin)) return false;
  return path.isAbsolute(origin);
}

async function statLocalOrigin(
  origin: string,
): Promise<{ mtimeMs: number; bytes: number; sha256: string } | null> {
  if (!isLocalFileOrigin(origin)) return null;
  const resolved = path.resolve(origin);
  try {
    const stat = await fs.stat(resolved);
    if (!stat.isFile()) return null;
    const hashed = await readFileWithHash(resolved);
    return { mtimeMs: stat.mtimeMs, bytes: hashed.bytes, sha256: hashed.sha256 };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export async function readWikiPolicy(rootDir: string): Promise<WikiPolicy | null> {
  const policyPath = path.join(path.resolve(rootDir), WIKI_POLICY_REL);
  if (!(await pathExists(policyPath))) return null;
  const raw = await fs.readFile(policyPath, 'utf8');
  return JSON.parse(raw) as WikiPolicy;
}

export async function writeWikiPolicy(rootDir: string, policy: WikiPolicy): Promise<void> {
  const policyPath = path.join(path.resolve(rootDir), WIKI_POLICY_REL);
  await atomicWriteFile(policyPath, `${JSON.stringify(policy, null, 2)}\n`);
}

export async function readWikiManifest(rootDir: string): Promise<WikiManifest> {
  const manifestPath = path.join(path.resolve(rootDir), WIKI_MANIFEST_REL);
  if (!(await pathExists(manifestPath))) {
    return { version: 1, sources: [] };
  }
  const raw = await fs.readFile(manifestPath, 'utf8');
  const parsed = JSON.parse(raw) as Partial<WikiManifest>;
  return {
    version: 1,
    sources: Array.isArray(parsed.sources) ? parsed.sources : [],
  };
}

export async function writeWikiManifest(rootDir: string, manifest: WikiManifest): Promise<void> {
  const manifestPath = path.join(path.resolve(rootDir), WIKI_MANIFEST_REL);
  await atomicWriteFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
}

function validateRawRelPath(relPath: string): string {
  const normalized = normalizeWikiRelPath(relPath);
  if (!normalized.startsWith('raw/') || normalized === 'raw/') {
    throw new Error(`Raw source path must reside under raw/: ${relPath}`);
  }
  return normalized;
}

export async function registerRawSource(
  rootDir: string,
  relPath: string,
  options: RegisterRawSourceOptions,
): Promise<WikiRawSourceEntry> {
  const resolvedRoot = path.resolve(rootDir);
  const normalizedRel = validateRawRelPath(relPath);
  const absFile = resolveSafeWikiPath(resolvedRoot, normalizedRel);
  const hashed = await readFileWithHash(absFile);

  const normalizedExtracted = options.extractedPaths?.map((item) => {
    const clean = normalizeWikiRelPath(item);
    resolveSafeWikiPath(resolvedRoot, clean);
    return clean;
  });

  const normalizedOrigin = isLocalFileOrigin(options.origin)
    ? path.resolve(options.origin)
    : options.origin;
  const localOriginInfo = await statLocalOrigin(normalizedOrigin);

  const entry: WikiRawSourceEntry = {
    relPath: normalizedRel,
    sha256: hashed.sha256,
    bytes: hashed.bytes,
    origin: normalizedOrigin,
    addedAt: new Date().toISOString(),
    ...(localOriginInfo
      ? {
          originMtimeMs: localOriginInfo.mtimeMs,
          originBytes: localOriginInfo.bytes,
          originSha256: localOriginInfo.sha256,
        }
      : {}),
    ...(normalizedExtracted && normalizedExtracted.length > 0
      ? { extractedPaths: normalizedExtracted }
      : {}),
    ...(options.legacySourceId ? { legacySourceId: options.legacySourceId } : {}),
  };

  const manifest = await readWikiManifest(resolvedRoot);
  const filtered = manifest.sources.filter((s) => s.relPath !== normalizedRel);
  const nextSources = [...filtered, entry].sort((a, b) => a.relPath.localeCompare(b.relPath));
  await writeWikiManifest(resolvedRoot, { version: 1, sources: nextSources });

  return entry;
}

async function detectOriginChange(entry: WikiRawSourceEntry): Promise<RawOriginChanged | null> {
  if (!isLocalFileOrigin(entry.origin)) return null;
  const resolved = path.resolve(entry.origin);
  let stat;
  try {
    stat = await fs.stat(resolved);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  if (!stat.isFile()) return null;

  const sameQuickStat =
    entry.originBytes !== undefined &&
    entry.originMtimeMs !== undefined &&
    stat.size === entry.originBytes &&
    stat.mtimeMs === entry.originMtimeMs;
  if (sameQuickStat) return null;

  const hashed = await readFileWithHash(resolved);
  const baselineHash = entry.originSha256 ?? entry.sha256;
  if (hashed.sha256 === baselineHash) return null;

  return {
    relPath: entry.relPath,
    origin: resolved,
    previousOriginSha256: baselineHash,
    currentOriginSha256: hashed.sha256,
    bytes: hashed.bytes,
    mtimeMs: stat.mtimeMs,
  };
}

export async function scanRawChanges(
  rootDir: string,
  options?: ScanRawChangesOptions,
): Promise<ScanRawChangesResult> {
  const resolvedRoot = path.resolve(rootDir);
  const manifest = await readWikiManifest(resolvedRoot);
  const trackedByRel = new Map(manifest.sources.map((s) => [s.relPath, s]));

  const rawDir = path.join(resolvedRoot, 'raw');
  const rawSubPaths = await walkFiles(rawDir, { excludeDirs: new Set() });
  const diskRelPaths = rawSubPaths.map((sub) => `raw/${sub}`);
  const diskSet = new Set(diskRelPaths);

  const added: RawAddedChange[] = [];
  const modified: RawModifiedChange[] = [];
  const deleted: RawDeletedChange[] = [];
  const originChanged: RawOriginChanged[] = [];

  for (const relPath of diskRelPaths) {
    const hashed = await readFileWithHash(resolveSafeWikiPath(resolvedRoot, relPath));
    const tracked = trackedByRel.get(relPath);
    if (!tracked) {
      added.push({ relPath, sha256: hashed.sha256, bytes: hashed.bytes });
    } else if (tracked.sha256 !== hashed.sha256) {
      modified.push({
        relPath,
        expectedSha256: tracked.sha256,
        actualSha256: hashed.sha256,
        bytes: hashed.bytes,
      });
    }
  }

  for (const tracked of manifest.sources) {
    if (!diskSet.has(tracked.relPath)) {
      deleted.push({
        relPath: tracked.relPath,
        expectedSha256: tracked.sha256,
        origin: tracked.origin,
      });
    }
    const changed = await detectOriginChange(tracked);
    if (changed) originChanged.push(changed);
  }

  const reservedNameWarnings = await checkReservedAgentHomePaths(
    resolvedRoot,
    diskRelPaths,
    options?.kodaxHome,
  );

  return { added, modified, deleted, originChanged, reservedNameWarnings };
}
