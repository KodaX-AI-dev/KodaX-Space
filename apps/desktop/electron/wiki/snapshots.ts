import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  WIKI_EXTRACTED_REL,
  WIKI_INTERNAL_DIR,
  WIKI_MANIFEST_REL,
  WIKI_SNAPSHOTS_REL,
  atomicWriteFile,
  hasBinaryNullByte,
  pathExists,
  readFileWithHash,
  resolveSafeWikiPath,
  walkFiles,
  walkWikiMarkdownFiles,
} from './fs-utils.js';
import { readWikiManifest, registerRawSource } from './manifest.js';
import type {
  FinishWikiSnapshotOptions,
  FinishWikiSnapshotResult,
  UndoWikiSnapshotResult,
  WikiFileChange,
  WikiOperationKind,
  WikiSnapshotBaselineFile,
  WikiSnapshotHandle,
  WikiSnapshotMeta,
  WikiTokenUsage,
} from './types.js';

export const SNAPSHOT_RETENTION_LIMIT = 20;

const SAFE_SNAPSHOT_ID_RE = /^[A-Za-z0-9._-]+$/;
const MAX_LCS_CELLS = 250_000;
const CAPTURE_CONCURRENCY = 16;
/** Git-style racy-clean margin: only reuse cached bytes for files older than 2s when observed. */
const RACY_CLEAN_MARGIN_MS = 2_000;
const MAX_CACHED_FILE_BYTES = 2 * 1024 * 1024;
const MAX_CACHE_TOTAL_BYTES = 32 * 1024 * 1024;

interface CachedSnapshotFile {
  readonly mtimeNs: bigint;
  readonly ctimeNs: bigint;
  readonly size: bigint;
  readonly ino: bigint;
  readonly observedAtMs: number;
  readonly file: WikiSnapshotBaselineFile;
}

const snapshotFileCache = new Map<string, CachedSnapshotFile>();
let snapshotCacheTotalBytes = 0;

function cacheKeyForPath(absPath: string): string {
  const resolved = path.resolve(absPath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function getCachedSnapshotFile(
  key: string,
  stat: { mtimeNs: bigint; ctimeNs: bigint; size: bigint; ino: bigint },
): WikiSnapshotBaselineFile | undefined {
  const cached = snapshotFileCache.get(key);
  if (!cached) return undefined;
  if (
    cached.size !== stat.size ||
    cached.mtimeNs !== stat.mtimeNs ||
    cached.ctimeNs !== stat.ctimeNs ||
    cached.ino !== stat.ino
  ) {
    return undefined;
  }
  const fileMtimeMs = Number(stat.mtimeNs / 1_000_000n);
  if (cached.observedAtMs - fileMtimeMs < RACY_CLEAN_MARGIN_MS) {
    return undefined;
  }
  // LRU bump
  snapshotFileCache.delete(key);
  snapshotFileCache.set(key, cached);
  return cached.file;
}

function putCachedSnapshotFile(
  key: string,
  stat: { mtimeNs: bigint; ctimeNs: bigint; size: bigint; ino: bigint },
  file: WikiSnapshotBaselineFile,
  observedAtMs: number,
): void {
  const existing = snapshotFileCache.get(key);
  if (existing) {
    snapshotCacheTotalBytes -= existing.file.bytes;
    snapshotFileCache.delete(key);
  }
  if (file.bytes > MAX_CACHED_FILE_BYTES) return;
  while (snapshotCacheTotalBytes + file.bytes > MAX_CACHE_TOTAL_BYTES) {
    const oldestKey = snapshotFileCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = snapshotFileCache.get(oldestKey);
    snapshotFileCache.delete(oldestKey);
    if (oldest) snapshotCacheTotalBytes -= oldest.file.bytes;
  }
  snapshotFileCache.set(key, {
    mtimeNs: stat.mtimeNs,
    ctimeNs: stat.ctimeNs,
    size: stat.size,
    ino: stat.ino,
    observedAtMs,
    file,
  });
  snapshotCacheTotalBytes += file.bytes;
}

export function resetWikiSnapshotCacheForTesting(): void {
  snapshotFileCache.clear();
  snapshotCacheTotalBytes = 0;
}

let snapshotSequence = 0;

function generateSnapshotId(now: Date): string {
  snapshotSequence = (snapshotSequence + 1) % 100_000;
  const stamp = now.toISOString().replace(/[-:.]/g, '');
  const seq = String(snapshotSequence).padStart(5, '0');
  const suffix = randomBytes(3).toString('hex');
  return `${stamp}-${seq}-${suffix}`;
}

function splitLines(buf: Buffer): string[] {
  if (buf.byteLength === 0) return [];
  const text = buf.toString('utf8').replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

function computeLineDiffCounts(
  before: Buffer | null,
  after: Buffer | null,
): { addedLines: number; removedLines: number } {
  if (before && hasBinaryNullByte(before)) return { addedLines: 0, removedLines: 0 };
  if (after && hasBinaryNullByte(after)) return { addedLines: 0, removedLines: 0 };

  const oldLines = before ? splitLines(before) : [];
  const newLines = after ? splitLines(after) : [];
  if (oldLines.length === 0) return { addedLines: newLines.length, removedLines: 0 };
  if (newLines.length === 0) return { addedLines: 0, removedLines: oldLines.length };

  let start = 0;
  while (
    start < oldLines.length &&
    start < newLines.length &&
    oldLines[start] === newLines[start]
  ) {
    start += 1;
  }

  let oldEnd = oldLines.length - 1;
  let newEnd = newLines.length - 1;
  while (oldEnd >= start && newEnd >= start && oldLines[oldEnd] === newLines[newEnd]) {
    oldEnd -= 1;
    newEnd -= 1;
  }

  const oldMid = oldLines.slice(start, oldEnd + 1);
  const newMid = newLines.slice(start, newEnd + 1);
  if (oldMid.length === 0) return { addedLines: newMid.length, removedLines: 0 };
  if (newMid.length === 0) return { addedLines: 0, removedLines: oldMid.length };

  const common =
    oldMid.length * newMid.length <= MAX_LCS_CELLS
      ? lcsLength(oldMid, newMid)
      : multisetOverlapCount(oldMid, newMid);
  return {
    addedLines: newMid.length - common,
    removedLines: oldMid.length - common,
  };
}

function lcsLength(a: readonly string[], b: readonly string[]): number {
  let prev = new Int32Array(b.length + 1);
  let curr = new Int32Array(b.length + 1);
  for (let i = 1; i <= a.length; i += 1) {
    curr.fill(0);
    for (let j = 1; j <= b.length; j += 1) {
      curr[j] =
        a[i - 1] === b[j - 1]
          ? (prev[j - 1] ?? 0) + 1
          : Math.max(prev[j] ?? 0, curr[j - 1] ?? 0);
    }
    const swap = prev;
    prev = curr;
    curr = swap;
  }
  return prev[b.length] ?? 0;
}

function multisetOverlapCount(a: readonly string[], b: readonly string[]): number {
  const counts = new Map<string, number>();
  for (const line of a) {
    counts.set(line, (counts.get(line) ?? 0) + 1);
  }
  let overlap = 0;
  for (const line of b) {
    const remaining = counts.get(line) ?? 0;
    if (remaining > 0) {
      counts.set(line, remaining - 1);
      overlap += 1;
    }
  }
  return overlap;
}

async function readTrackedFile(absPath: string): Promise<WikiSnapshotBaselineFile> {
  const key = cacheKeyForPath(absPath);
  const stat = await fs.stat(absPath, { bigint: true });
  const cached = getCachedSnapshotFile(key, stat);
  if (cached) return cached;
  const observedAtMs = Date.now();
  const hashed = await readFileWithHash(absPath);
  putCachedSnapshotFile(key, stat, hashed, observedAtMs);
  return hashed;
}

async function captureTrackedFiles(
  rootDir: string,
): Promise<Map<string, WikiSnapshotBaselineFile>> {
  const result = new Map<string, WikiSnapshotBaselineFile>();
  const relPathSet = new Set<string>(await walkWikiMarkdownFiles(rootDir));

  for (const subDir of ['wiki', 'raw'] as const) {
    const found = await walkFiles(path.join(rootDir, subDir), {
      excludeDirs: new Set(),
      skipHidden: subDir === 'wiki',
    });
    for (const item of found) {
      relPathSet.add(`${subDir}/${item}`);
    }
  }

  const relPaths = Array.from(relPathSet).sort();
  const entries = new Array<[string, WikiSnapshotBaselineFile]>(relPaths.length);
  let nextIndex = 0;
  const workerCount = Math.min(CAPTURE_CONCURRENCY, relPaths.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      for (;;) {
        const index = nextIndex;
        nextIndex += 1;
        if (index >= relPaths.length) return;
        const relPath = relPaths[index]!;
        const absPath = resolveSafeWikiPath(rootDir, relPath);
        entries[index] = [relPath, await readTrackedFile(absPath)];
      }
    }),
  );
  for (const entry of entries) {
    result.set(entry[0], entry[1]);
  }
  return result;
}

function formatUsageLine(usage?: WikiTokenUsage): string | null {
  if (!usage) return null;
  const parts: string[] = [];
  if (usage.inputTokens !== undefined) parts.push(`${usage.inputTokens} in`);
  if (usage.outputTokens !== undefined) parts.push(`${usage.outputTokens} out`);
  if (usage.totalTokens !== undefined) parts.push(`${usage.totalTokens} total`);
  if (usage.costUsd !== undefined) parts.push(`$${usage.costUsd.toFixed(4)}`);
  return parts.length > 0 ? `- Usage: ${parts.join(' / ')}` : null;
}

async function appendWikiLog(
  rootDir: string,
  entry: {
    readonly timestamp: string;
    readonly kind: WikiOperationKind;
    readonly summary: string;
    readonly snapshotId: string;
    readonly lines: readonly string[];
  },
): Promise<void> {
  const logPath = path.join(rootDir, 'log.md');
  const existing = (await pathExists(logPath)) ? await fs.readFile(logPath, 'utf8') : '';
  const stamp = entry.timestamp.replace('T', ' ').slice(0, 19);
  const block = [
    `## [${stamp}] ${entry.kind} | ${entry.summary}`,
    `- Snapshot: \`${entry.snapshotId}\``,
    ...entry.lines,
    '',
  ].join('\n');
  const prefix = existing.length === 0 ? '' : existing.endsWith('\n') ? '\n' : '\n\n';
  await atomicWriteFile(logPath, `${existing}${prefix}${block}`);
}

async function pruneSnapshots(rootDir: string): Promise<void> {
  const snapshotsDir = path.join(rootDir, WIKI_SNAPSHOTS_REL);
  if (!(await pathExists(snapshotsDir))) return;
  const entries = await fs.readdir(snapshotsDir, { withFileTypes: true });
  const ids = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .reverse();

  const toDelete = ids.slice(SNAPSHOT_RETENTION_LIMIT);
  for (const id of toDelete) {
    await fs.rm(path.join(snapshotsDir, id), { recursive: true, force: true });
  }
}

async function listPrefixedFiles(rootDir: string, subRel: string): Promise<string[]> {
  const found = await walkFiles(path.join(rootDir, subRel), { excludeDirs: new Set() });
  return found.map((item) => `${subRel}/${item}`);
}

async function readManifestRawIfExists(rootDir: string): Promise<string | null> {
  const manifestPath = path.join(rootDir, WIKI_MANIFEST_REL);
  return (await pathExists(manifestPath)) ? fs.readFile(manifestPath, 'utf8') : null;
}

export async function beginWikiSnapshot(rootDir: string): Promise<WikiSnapshotHandle> {
  const resolvedRoot = path.resolve(rootDir);
  const now = new Date();
  const [baseline, baselineManifestRaw, baselineExtractedPaths] = await Promise.all([
    captureTrackedFiles(resolvedRoot),
    readManifestRawIfExists(resolvedRoot),
    listPrefixedFiles(resolvedRoot, WIKI_EXTRACTED_REL),
  ]);
  const baselineRawPaths = Array.from(baseline.keys())
    .filter((relPath) => relPath.startsWith('raw/'))
    .sort();

  return {
    snapshotId: generateSnapshotId(now),
    rootDir: resolvedRoot,
    startedAt: now.toISOString(),
    baseline,
    baselineManifestRaw,
    baselineRawPaths,
    baselineExtractedPaths,
  };
}

function computeChanges(
  baseline: ReadonlyMap<string, WikiSnapshotBaselineFile>,
  current: ReadonlyMap<string, WikiSnapshotBaselineFile>,
): WikiFileChange[] {
  const allPaths = Array.from(new Set([...baseline.keys(), ...current.keys()])).sort();
  const changes: WikiFileChange[] = [];

  for (const relPath of allPaths) {
    const before = baseline.get(relPath);
    const after = current.get(relPath);
    if (!before && after) {
      const diff = computeLineDiffCounts(null, after.content);
      changes.push({ relPath, status: 'added', ...diff });
    } else if (before && !after) {
      const diff = computeLineDiffCounts(before.content, null);
      changes.push({ relPath, status: 'deleted', ...diff });
    } else if (before && after && before.sha256 !== after.sha256) {
      const diff = computeLineDiffCounts(before.content, after.content);
      changes.push({ relPath, status: 'modified', ...diff });
    }
  }
  return changes;
}

async function autoRegisterNewRawFiles(
  rootDir: string,
  changes: readonly WikiFileChange[],
): Promise<string[]> {
  const addedRaw = changes
    .filter((change) => change.status === 'added' && change.relPath.startsWith('raw/'))
    .map((change) => change.relPath);
  if (addedRaw.length === 0) return [];

  const manifest = await readWikiManifest(rootDir);
  const tracked = new Set(manifest.sources.map((source) => source.relPath));
  const newlyRegistered: string[] = [];

  for (const relPath of addedRaw) {
    if (tracked.has(relPath)) continue;
    await registerRawSource(rootDir, relPath, { origin: 'chat-raw' });
    newlyRegistered.push(relPath);
  }
  return newlyRegistered;
}

async function persistSnapshotArtifacts(
  snapDir: string,
  handle: WikiSnapshotHandle,
  changes: readonly WikiFileChange[],
  hasBaselineManifest: boolean,
  meta: WikiSnapshotMeta,
): Promise<void> {
  await fs.mkdir(snapDir, { recursive: true });
  for (const change of changes) {
    if (change.status === 'modified' || change.status === 'deleted') {
      const baseFile = handle.baseline.get(change.relPath);
      if (baseFile) {
        await atomicWriteFile(path.join(snapDir, 'baseline', change.relPath), baseFile.content);
      }
    }
  }
  if (hasBaselineManifest && handle.baselineManifestRaw !== null) {
    await atomicWriteFile(path.join(snapDir, 'baseline-manifest.json'), handle.baselineManifestRaw);
  }
  await atomicWriteFile(path.join(snapDir, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`);
}

function buildFinishLogLines(
  changes: readonly WikiFileChange[],
  rawModified: boolean,
  schemaModified: boolean,
  options: FinishWikiSnapshotOptions,
): string[] {
  const totalAdded = changes.reduce((sum, c) => sum + c.addedLines, 0);
  const totalRemoved = changes.reduce((sum, c) => sum + c.removedLines, 0);
  const fileSummary = changes.length > 0 ? `: ${changes.map((c) => c.relPath).join(', ')}` : '';
  const lines = [`- Changes: +${totalAdded} / -${totalRemoved} (${changes.length} files${fileSummary})`];
  if (options.sources && options.sources.length > 0) {
    lines.push(`- Sources: ${options.sources.join(', ')}`);
  }
  if (rawModified) lines.push('- Warning: raw/ files were modified or deleted');
  if (schemaModified) lines.push('- Notice: schema.md was modified');
  const usageLine = formatUsageLine(options.usage);
  if (usageLine) lines.push(usageLine);
  return lines;
}

async function commitWikiSnapshot(
  resolvedRoot: string,
  handle: WikiSnapshotHandle,
  changes: readonly WikiFileChange[],
  currentExtractedPaths: readonly string[],
  options: FinishWikiSnapshotOptions,
): Promise<FinishWikiSnapshotResult> {
  const rawModified = changes.some(
    (c) => c.relPath.startsWith('raw/') && (c.status === 'modified' || c.status === 'deleted'),
  );
  const schemaModified = changes.some((c) => c.relPath === 'schema.md');
  const autoRegisteredRaw = options.skipAutoRegisterRaw
    ? []
    : await autoRegisterNewRawFiles(resolvedRoot, changes);

  const baselineRawSet = new Set(handle.baselineRawPaths);
  const addedRawPaths = changes
    .filter((c) => c.status === 'added' && c.relPath.startsWith('raw/') && !baselineRawSet.has(c.relPath))
    .map((c) => c.relPath)
    .sort();

  const baselineExtractedSet = new Set(handle.baselineExtractedPaths);
  const addedExtractedPaths = currentExtractedPaths
    .filter((relPath) => !baselineExtractedSet.has(relPath))
    .sort();

  const currentManifestRaw = await readManifestRawIfExists(resolvedRoot);
  const manifestChanged = currentManifestRaw !== handle.baselineManifestRaw;
  const createdAt = new Date().toISOString();
  const hasBaselineManifest = manifestChanged && handle.baselineManifestRaw !== null;
  const manifestExistedInBaseline = manifestChanged ? handle.baselineManifestRaw !== null : undefined;
  const meta: WikiSnapshotMeta = {
    version: 1,
    snapshotId: handle.snapshotId,
    kind: options.kind,
    summary: options.summary,
    createdAt,
    changes,
    rawModified,
    schemaModified,
    autoRegisteredRaw,
    ...(options.usage ? { usage: options.usage } : {}),
    ...(options.sources && options.sources.length > 0 ? { sources: options.sources } : {}),
    hasBaselineManifest,
    ...(manifestExistedInBaseline !== undefined ? { manifestExistedInBaseline } : {}),
    ...(addedRawPaths.length > 0 ? { addedRawPaths } : {}),
    ...(addedExtractedPaths.length > 0 ? { addedExtractedPaths } : {}),
  };

  const snapDir = path.join(resolvedRoot, WIKI_SNAPSHOTS_REL, handle.snapshotId);
  await persistSnapshotArtifacts(snapDir, handle, changes, hasBaselineManifest, meta);
  await pruneSnapshots(resolvedRoot);

  await appendWikiLog(resolvedRoot, {
    timestamp: createdAt,
    kind: options.kind,
    summary: options.summary,
    snapshotId: handle.snapshotId,
    lines: buildFinishLogLines(changes, rawModified, schemaModified, options),
  });

  return {
    snapshotId: handle.snapshotId,
    kind: options.kind,
    summary: options.summary,
    createdAt,
    changes,
    rawModified,
    schemaModified,
    autoRegisteredRaw,
    ...(options.usage ? { usage: options.usage } : {}),
  };
}

export async function finishWikiSnapshot(
  rootDir: string,
  handle: WikiSnapshotHandle,
  options: FinishWikiSnapshotOptions,
): Promise<FinishWikiSnapshotResult> {
  const resolvedRoot = path.resolve(rootDir);
  const [current, currentExtractedPaths] = await Promise.all([
    captureTrackedFiles(resolvedRoot),
    listPrefixedFiles(resolvedRoot, WIKI_EXTRACTED_REL),
  ]);
  const changes = computeChanges(handle.baseline, current);
  return commitWikiSnapshot(resolvedRoot, handle, changes, currentExtractedPaths, options);
}

/** Commits a snapshot and appends log.md ONLY when tracked wiki files actually changed. */
export async function finishWikiSnapshotIfChanged(
  rootDir: string,
  handle: WikiSnapshotHandle,
  options: FinishWikiSnapshotOptions,
): Promise<FinishWikiSnapshotResult | null> {
  const resolvedRoot = path.resolve(rootDir);
  const [current, currentExtractedPaths, currentManifestRaw] = await Promise.all([
    captureTrackedFiles(resolvedRoot),
    listPrefixedFiles(resolvedRoot, WIKI_EXTRACTED_REL),
    readManifestRawIfExists(resolvedRoot),
  ]);
  const changes = computeChanges(handle.baseline, current);
  const baselineExtractedSet = new Set(handle.baselineExtractedPaths);
  const hasAddedExtracted = currentExtractedPaths.some((relPath) => !baselineExtractedSet.has(relPath));
  const manifestChanged = currentManifestRaw !== handle.baselineManifestRaw;
  if (changes.length === 0 && !hasAddedExtracted && !manifestChanged) return null;
  return commitWikiSnapshot(resolvedRoot, handle, changes, currentExtractedPaths, options);
}

export async function listWikiSnapshots(rootDir: string): Promise<WikiSnapshotMeta[]> {
  const snapshotsDir = path.join(path.resolve(rootDir), WIKI_SNAPSHOTS_REL);
  if (!(await pathExists(snapshotsDir))) return [];

  const entries = await fs.readdir(snapshotsDir, { withFileTypes: true });
  const ids = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .reverse();

  const metas: WikiSnapshotMeta[] = [];
  for (const id of ids) {
    const metaPath = path.join(snapshotsDir, id, 'meta.json');
    if (!(await pathExists(metaPath))) continue;
    const raw = await fs.readFile(metaPath, 'utf8');
    metas.push(JSON.parse(raw) as WikiSnapshotMeta);
  }
  return metas;
}

async function pruneEmptyParents(filePath: string, stopDir: string): Promise<void> {
  const normalizedStop = path.resolve(stopDir);
  let current = path.dirname(path.resolve(filePath));
  while (current !== normalizedStop && current.startsWith(normalizedStop)) {
    const baseName = path.basename(current);
    if (baseName === 'wiki' || baseName === 'raw' || baseName === WIKI_INTERNAL_DIR) break;
    const entries = await fs.readdir(current);
    if (entries.length > 0) break;
    await fs.rmdir(current);
    current = path.dirname(current);
  }
}

export async function undoWikiSnapshot(
  rootDir: string,
  snapshotId: string,
): Promise<UndoWikiSnapshotResult> {
  if (!SAFE_SNAPSHOT_ID_RE.test(snapshotId)) {
    throw new Error(`Invalid snapshotId: ${snapshotId}`);
  }
  const resolvedRoot = path.resolve(rootDir);
  const snapDir = path.join(resolvedRoot, WIKI_SNAPSHOTS_REL, snapshotId);
  const metaPath = path.join(snapDir, 'meta.json');
  if (!(await pathExists(metaPath))) {
    throw new Error(`Snapshot not found: ${snapshotId}`);
  }

  const meta = JSON.parse(await fs.readFile(metaPath, 'utf8')) as WikiSnapshotMeta;
  const restoredFiles: string[] = [];
  const deletedFiles: string[] = [];
  const deletedSet = new Set<string>();

  const removeAddedRelPath = async (relPath: string): Promise<void> => {
    if (deletedSet.has(relPath)) return;
    const targetPath = resolveSafeWikiPath(resolvedRoot, relPath);
    if (await pathExists(targetPath)) {
      await fs.unlink(targetPath);
      await pruneEmptyParents(targetPath, resolvedRoot);
      deletedFiles.push(relPath);
      deletedSet.add(relPath);
    }
  };

  for (const change of meta.changes) {
    if (change.status === 'added') {
      await removeAddedRelPath(change.relPath);
    } else {
      const targetPath = resolveSafeWikiPath(resolvedRoot, change.relPath);
      const backupPath = path.join(snapDir, 'baseline', change.relPath);
      const exactBytes = await fs.readFile(backupPath);
      await atomicWriteFile(targetPath, exactBytes);
      restoredFiles.push(change.relPath);
    }
  }

  for (const rawRel of meta.addedRawPaths ?? []) {
    await removeAddedRelPath(rawRel);
  }
  for (const extractedRel of meta.addedExtractedPaths ?? []) {
    await removeAddedRelPath(extractedRel);
  }

  const manifestAbsPath = path.join(resolvedRoot, WIKI_MANIFEST_REL);
  if (meta.hasBaselineManifest) {
    const baselineManifestPath = path.join(snapDir, 'baseline-manifest.json');
    if (await pathExists(baselineManifestPath)) {
      const manifestBytes = await fs.readFile(baselineManifestPath);
      await atomicWriteFile(manifestAbsPath, manifestBytes);
    }
  } else if (meta.manifestExistedInBaseline === false) {
    if (await pathExists(manifestAbsPath)) {
      await fs.unlink(manifestAbsPath);
    }
  }

  const undoneAt = new Date().toISOString();
  const updatedMeta: WikiSnapshotMeta = { ...meta, undoneAt };
  await atomicWriteFile(metaPath, `${JSON.stringify(updatedMeta, null, 2)}\n`);

  await appendWikiLog(resolvedRoot, {
    timestamp: undoneAt,
    kind: 'undo',
    summary: `Reverted snapshot ${snapshotId} (${meta.summary})`,
    snapshotId,
    lines: [
      `- Restored: ${restoredFiles.length} files${
        restoredFiles.length > 0 ? ` (${restoredFiles.join(', ')})` : ''
      }`,
      `- Removed: ${deletedFiles.length} files${
        deletedFiles.length > 0 ? ` (${deletedFiles.join(', ')})` : ''
      }`,
    ],
  });

  return { snapshotId, restoredFiles, deletedFiles, undoneAt };
}
