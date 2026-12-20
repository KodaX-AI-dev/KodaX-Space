// Deterministic 0-Token local file/directory watch probes for F097 (T4).

import { createHash } from 'node:crypto';
import { promises as fs, realpath as fsRealpath } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  AutomationErrorKindT,
  AutomationTriggerT,
} from '@kodax-space/space-ipc-schema';

export type WatchTriggerT = Extract<AutomationTriggerT, { kind: 'watch' }>;

export const MAX_DIR_ENTRIES = 50_000;
export const MAX_DIR_DEPTH = 3;
export const MAX_TRACKED_ENTRIES = 1_000;
export const MAX_CURSOR_BYTES = 64 * 1024;
export const MAX_DELTA_BYTES = 16 * 1024;
const MAX_TAIL_READ_BYTES = 256 * 1024;
const HEAD_HASH_BYTES = 256;

const FENCE_START = '<<<EXTERNAL_REFERENCE_DATA>>>';
const FENCE_END = '<<<END_EXTERNAL_REFERENCE_DATA>>>';

const RESERVED_DEVICE_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const SENSITIVE_BASENAME_RES = [
  /^\.env(?:\.|$)/i,
  /^auth\.json(?:\.tmp)?$/i,
  /^automations\.sqlite(?:-(?:wal|shm|journal))?$/i,
  /^session-flags\.json(?:\.tmp)?$/i,
  /\.(?:key|pem|p12|pfx)$/i,
  /^(?:id_rsa|id_ed25519|id_ecdsa|credentials\.json|\.npmrc|\.netrc)$/i,
];
const SKIPPED_DIR_NAMES = new Set(['.git', 'node_modules']);

export class WatchProbeError extends Error {
  readonly errorKind: AutomationErrorKindT;

  constructor(errorKind: AutomationErrorKindT, message: string) {
    super(message);
    this.name = 'WatchProbeError';
    this.errorKind = errorKind;
  }
}

export interface WatchProbeResult {
  readonly baseline: boolean;
  readonly changed: boolean;
  readonly zeroTokenQuiet: boolean;
  readonly summary: string;
  readonly delta?: string;
  readonly nextCursor: string;
}

interface DirectoryCursor {
  readonly v: 1;
  readonly stream: 'directory';
  readonly entries: Record<string, string>;
}

interface FileTailCursor {
  readonly v: 1;
  readonly stream: 'file_tail';
  readonly inode: string;
  readonly dev: string;
  readonly byteOffset: number;
  readonly headLen?: number;
  readonly headHash?: string;
}

function getErrCode(err: unknown): string | undefined {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const code = (err as { code?: unknown }).code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

function isPathInside(root: string, candidate: string): boolean {
  const normRoot = process.platform === 'win32' ? root.toLowerCase() : root;
  const normCand = process.platform === 'win32' ? candidate.toLowerCase() : candidate;
  const rel = path.relative(normRoot, normCand);
  return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${path.sep}`));
}

function isSensitiveBasename(name: string): boolean {
  return SENSITIVE_BASENAME_RES.some((re) => re.test(name));
}

function splitPathSegments(raw: string): string[] {
  const withoutDrive = raw.replace(/^[A-Za-z]:/, '');
  return withoutDrive.split(/[/\\]+/).filter((seg) => seg.length > 0);
}

function assertLexicalPathSafe(watchPath: string): void {
  const trimmed = watchPath.trim();
  if (!trimmed) {
    throw new WatchProbeError('policy', 'Watch path must not be empty.');
  }
  if (/[\x00-\x1f]/.test(trimmed)) {
    throw new WatchProbeError('policy', 'Watch path contains control characters.');
  }
  if (/^\\\\/.test(trimmed)) {
    throw new WatchProbeError('policy', 'UNC network paths are not allowed for local watch.');
  }
  const withoutDrive = trimmed.replace(/^[A-Za-z]:/, '');
  if (withoutDrive.includes(':')) {
    throw new WatchProbeError('policy', 'NTFS alternate data streams are not allowed.');
  }
  for (const seg of splitPathSegments(trimmed)) {
    if (process.platform === 'win32' && /[ .]$/.test(seg) && seg !== '.' && seg !== '..') {
      throw new WatchProbeError('policy', `Invalid Windows path segment: ${seg}`);
    }
    if (RESERVED_DEVICE_RE.test(seg)) {
      throw new WatchProbeError('policy', `Windows reserved device name is not allowed: ${seg}`);
    }
    if (isSensitiveBasename(seg)) {
      throw new WatchProbeError('policy', `Sensitive file path is not allowed: ${seg}`);
    }
  }
}

const realpathNative = promisify(fsRealpath.native);

async function resolveNativeRealpath(target: string): Promise<string> {
  return realpathNative(target);
}

function mapFsError(err: unknown, context: string): WatchProbeError {
  if (err instanceof WatchProbeError) return err;
  const code = getErrCode(err);
  if (code === 'EACCES' || code === 'EPERM') {
    return new WatchProbeError('auth', `Permission denied accessing ${context}.`);
  }
  if (code === 'ENOENT') {
    return new WatchProbeError('transient', `Watch target not found: ${context}.`);
  }
  const detail = err instanceof Error ? err.message : String(err);
  return new WatchProbeError('runtime', `Failed to inspect ${context}: ${detail}`);
}

export async function guardWatchPath(projectRoot: string, watchPath: string): Promise<string> {
  assertLexicalPathSafe(watchPath);

  const resolvedRoot = path.resolve(projectRoot);
  const resolvedTarget = path.resolve(resolvedRoot, watchPath);
  if (!isPathInside(resolvedRoot, resolvedTarget)) {
    throw new WatchProbeError('policy', 'Watch path escapes projectRoot boundary.');
  }

  let canonicalRoot: string;
  try {
    canonicalRoot = await resolveNativeRealpath(resolvedRoot);
  } catch (err) {
    throw mapFsError(err, 'projectRoot');
  }

  let targetLstat;
  try {
    targetLstat = await fs.lstat(resolvedTarget, { bigint: true });
  } catch (err) {
    throw mapFsError(err, path.basename(resolvedTarget));
  }

  let canonicalTarget: string;
  try {
    canonicalTarget = await resolveNativeRealpath(resolvedTarget);
  } catch (err) {
    throw mapFsError(err, path.basename(resolvedTarget));
  }

  if (!isPathInside(canonicalRoot, canonicalTarget)) {
    throw new WatchProbeError('policy', 'Symlink escape outside projectRoot is not allowed.');
  }

  const relCanonical = path.relative(canonicalRoot, canonicalTarget);
  for (const seg of splitPathSegments(relCanonical)) {
    if (RESERVED_DEVICE_RE.test(seg)) {
      throw new WatchProbeError('policy', `Windows reserved device name is not allowed: ${seg}`);
    }
    if (isSensitiveBasename(seg)) {
      throw new WatchProbeError('policy', `Sensitive file path is not allowed: ${seg}`);
    }
  }

  const realStat = targetLstat.isSymbolicLink()
    ? await fs.stat(canonicalTarget, { bigint: true }).catch((err: unknown) => {
        throw mapFsError(err, path.basename(canonicalTarget));
      })
    : targetLstat;

  if (realStat.isFile() && realStat.nlink > 1n) {
    throw new WatchProbeError('policy', 'Hardlink files (nlink > 1) are not allowed.');
  }
  return canonicalTarget;
}

function truncateUtf8(text: string, maxBytes: number): string {
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return text;
  const suffix = '\n…[truncated]';
  const budget = Math.max(0, maxBytes - Buffer.byteLength(suffix, 'utf8'));
  let end = text.length;
  while (end > 0 && Buffer.byteLength(text.slice(0, end), 'utf8') > budget) {
    end = Math.floor(end * 0.85);
  }
  while (end < text.length && Buffer.byteLength(text.slice(0, end + 1), 'utf8') <= budget) {
    end += 1;
  }
  return `${text.slice(0, end)}${suffix}`;
}

export function formatFencedDelta(rawPayload: string): string {
  const sanitized = rawPayload
    .replace(/\x00/g, '')
    .replaceAll(FENCE_START, '[redacted-fence-start]')
    .replaceAll(FENCE_END, '[redacted-fence-end]');
  const wrapperBytes = Buffer.byteLength(`${FENCE_START}\n\n${FENCE_END}`, 'utf8');
  const clipped = truncateUtf8(sanitized, Math.max(256, MAX_DELTA_BYTES - wrapperBytes));
  return `${FENCE_START}\n${clipped}\n${FENCE_END}`;
}

function parseDirectoryCursor(raw: string | undefined): DirectoryCursor | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      (parsed as { stream?: unknown }).stream === 'directory' &&
      typeof (parsed as { entries?: unknown }).entries === 'object' &&
      (parsed as { entries?: unknown }).entries !== null
    ) {
      const entries: Record<string, string> = {};
      for (const [k, v] of Object.entries((parsed as { entries: Record<string, unknown> }).entries)) {
        if (typeof v === 'string') entries[k] = v;
      }
      return { v: 1, stream: 'directory', entries };
    }
  } catch {
    return null;
  }
  return null;
}

function parseFileTailCursor(raw: string | undefined): FileTailCursor | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      (parsed as { stream?: unknown }).stream === 'file_tail' &&
      typeof (parsed as { inode?: unknown }).inode === 'string' &&
      typeof (parsed as { dev?: unknown }).dev === 'string' &&
      typeof (parsed as { byteOffset?: unknown }).byteOffset === 'number' &&
      Number.isSafeInteger((parsed as { byteOffset: number }).byteOffset) &&
      (parsed as { byteOffset: number }).byteOffset >= 0
    ) {
      const obj = parsed as {
        inode: string;
        dev: string;
        byteOffset: number;
        headLen?: unknown;
        headHash?: unknown;
      };
      return {
        v: 1,
        stream: 'file_tail',
        inode: obj.inode,
        dev: obj.dev,
        byteOffset: obj.byteOffset,
        ...(typeof obj.headLen === 'number' && Number.isSafeInteger(obj.headLen) && obj.headLen > 0
          ? { headLen: obj.headLen }
          : {}),
        ...(typeof obj.headHash === 'string' && obj.headHash.length > 0
          ? { headHash: obj.headHash }
          : {}),
      };
    }
  } catch {
    return null;
  }
  return null;
}

async function scanDirectoryEntries(
  canonicalDir: string,
  canonicalRoot: string,
): Promise<Record<string, string>> {
  const entries: Record<string, string> = {};
  let scannedCount = 0;
  let trackedCount = 0;

  async function visit(dir: string, depth: number): Promise<void> {
    const handle = await fs.opendir(dir);
    for await (const dirent of handle) {
      scannedCount += 1;
      if (scannedCount > MAX_DIR_ENTRIES) {
        throw new WatchProbeError(
          'policy',
          `Directory exceeds maximum scan limit of ${MAX_DIR_ENTRIES} entries.`,
        );
      }
      if (dirent.isSymbolicLink()) continue;
      if (SKIPPED_DIR_NAMES.has(dirent.name.toLowerCase())) continue;
      if (RESERVED_DEVICE_RE.test(dirent.name) || isSensitiveBasename(dirent.name)) continue;

      const fullPath = path.join(dir, dirent.name);
      if (dirent.isFile()) {
        if (trackedCount >= MAX_TRACKED_ENTRIES) continue;
        const stat = await fs.lstat(fullPath, { bigint: true }).catch(() => null);
        if (!stat || !stat.isFile() || stat.isSymbolicLink() || stat.nlink > 1n) continue;
        const rel = path.relative(canonicalDir, fullPath).split(path.sep).join('/');
        entries[rel] = `${Math.floor(Number(stat.mtimeMs))}:${String(stat.size)}`;
        trackedCount += 1;
        continue;
      }
      if (dirent.isDirectory() && depth < MAX_DIR_DEPTH) {
        const realChild = await resolveNativeRealpath(fullPath).catch(() => null);
        if (realChild && isPathInside(canonicalRoot, realChild)) {
          await visit(realChild, depth + 1);
        }
      }
    }
  }

  await visit(canonicalDir, 0);
  const sorted: Record<string, string> = {};
  for (const key of Object.keys(entries).sort()) {
    sorted[key] = entries[key]!;
  }
  return sorted;
}

async function probeDirectoryWatch(
  canonicalDir: string,
  canonicalRoot: string,
  displayPath: string,
  previousCursorRaw: string | undefined,
): Promise<WatchProbeResult> {
  const stat = await fs.stat(canonicalDir).catch((err: unknown) => {
    throw mapFsError(err, displayPath);
  });
  if (!stat.isDirectory()) {
    throw new WatchProbeError('policy', `Watch path is not a directory: ${displayPath}`);
  }

  const currentEntries = await scanDirectoryEntries(canonicalDir, canonicalRoot);
  const cursorObj: DirectoryCursor = { v: 1, stream: 'directory', entries: currentEntries };
  const nextCursor = JSON.stringify(cursorObj);
  if (Buffer.byteLength(nextCursor, 'utf8') > MAX_CURSOR_BYTES) {
    throw new WatchProbeError('policy', 'Directory watch cursor exceeds 64KB size limit.');
  }

  const prev = parseDirectoryCursor(previousCursorRaw);
  if (!prev) {
    const count = Object.keys(currentEntries).length;
    return {
      baseline: true,
      changed: false,
      zeroTokenQuiet: true,
      summary: `Baseline established for ${displayPath} (${count} files).`,
      nextCursor,
    };
  }

  const added: string[] = [];
  const modified: string[] = [];
  const removed: string[] = [];

  for (const [rel, fp] of Object.entries(currentEntries)) {
    const oldFp = prev.entries[rel];
    if (oldFp === undefined) added.push(rel);
    else if (oldFp !== fp) modified.push(rel);
  }
  for (const rel of Object.keys(prev.entries)) {
    if (!(rel in currentEntries)) removed.push(rel);
  }

  if (added.length === 0 && modified.length === 0 && removed.length === 0) {
    return {
      baseline: false,
      changed: false,
      zeroTokenQuiet: true,
      summary: `No changes in ${displayPath}.`,
      nextCursor,
    };
  }

  const lines: string[] = [`Watch directory changes in ${displayPath}:`];
  for (const p of added) lines.push(`+ added: ${p}`);
  for (const p of modified) lines.push(`~ modified: ${p}`);
  for (const p of removed) lines.push(`- removed: ${p}`);
  const summary = `Detected ${added.length} added, ${modified.length} modified, ${removed.length} removed in ${displayPath}.`;

  return {
    baseline: false,
    changed: true,
    zeroTokenQuiet: false,
    summary,
    delta: formatFencedDelta(lines.join('\n')),
    nextCursor,
  };
}

async function readFileSlice(
  handle: fs.FileHandle,
  offset: number,
  length: number,
): Promise<Buffer> {
  if (length <= 0) return Buffer.alloc(0);
  const buf = Buffer.allocUnsafe(length);
  let pos = 0;
  while (pos < length) {
    const { bytesRead } = await handle.read(buf, pos, length - pos, offset + pos);
    if (bytesRead === 0) break;
    pos += bytesRead;
  }
  return pos === length ? buf : buf.subarray(0, pos);
}

async function computePrefixHash(handle: fs.FileHandle, length: number): Promise<string> {
  const bytes = await readFileSlice(handle, 0, length);
  return createHash('sha256').update(bytes).digest('hex');
}

async function probeFileTailWatch(
  canonicalFile: string,
  displayPath: string,
  previousCursorRaw: string | undefined,
): Promise<WatchProbeResult> {
  let handle: fs.FileHandle;
  try {
    handle = await fs.open(canonicalFile, 'r');
  } catch (err) {
    throw mapFsError(err, displayPath);
  }

  try {
    const stat = await handle.stat({ bigint: true });
    if (!stat.isFile()) {
      throw new WatchProbeError('policy', `Watch path is not a regular file: ${displayPath}`);
    }
    if (stat.nlink > 1n) {
      throw new WatchProbeError('policy', 'Hardlink files (nlink > 1) are not allowed.');
    }
    if (stat.size > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new WatchProbeError('policy', `File too large for file_tail watch: ${displayPath}`);
    }

    const size = Number(stat.size);
    const inode = String(stat.ino);
    const dev = String(stat.dev);
    const headLen = Math.min(size, HEAD_HASH_BYTES);
    const headHash = headLen > 0 ? await computePrefixHash(handle, headLen) : undefined;

    const prev = parseFileTailCursor(previousCursorRaw);
    if (!prev) {
      const baselineCursor: FileTailCursor = {
        v: 1,
        stream: 'file_tail',
        inode,
        dev,
        byteOffset: size,
        ...(headLen > 0 && headHash ? { headLen, headHash } : {}),
      };
      return {
        baseline: true,
        changed: false,
        zeroTokenQuiet: true,
        summary: `Baseline established for ${displayPath} at offset ${size}.`,
        nextCursor: JSON.stringify(baselineCursor),
      };
    }

    let rotated = size < prev.byteOffset || inode !== prev.inode || dev !== prev.dev;
    if (!rotated && prev.headHash && prev.headLen && size >= prev.headLen) {
      const currentPrefixHash = await computePrefixHash(handle, prev.headLen);
      if (currentPrefixHash !== prev.headHash) {
        rotated = true;
      }
    }

    const startOffset = rotated ? 0 : prev.byteOffset;
    if (!rotated && size === startOffset) {
      return {
        baseline: false,
        changed: false,
        zeroTokenQuiet: true,
        summary: `No new content in ${displayPath}.`,
        nextCursor: JSON.stringify(prev),
      };
    }

    const readLen = Math.min(size - startOffset, MAX_TAIL_READ_BYTES);
    const chunk = await readFileSlice(handle, startOffset, readLen);
    const nextOffset = startOffset + chunk.length;
    const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(chunk);
    const nextCursorObj: FileTailCursor = {
      v: 1,
      stream: 'file_tail',
      inode,
      dev,
      byteOffset: nextOffset,
      ...(headLen > 0 && headHash ? { headLen, headHash } : {}),
    };

    const header = rotated
      ? `Log rotated in ${displayPath} (read ${chunk.length} bytes from offset 0):`
      : `New content appended to ${displayPath} (${chunk.length} bytes):`;
    const summary = rotated
      ? `Log rotated in ${displayPath}; read ${chunk.length} bytes.`
      : `Detected ${chunk.length} new bytes in ${displayPath}.`;

    return {
      baseline: false,
      changed: true,
      zeroTokenQuiet: false,
      summary,
      delta: formatFencedDelta(`${header}\n${text}`),
      nextCursor: JSON.stringify(nextCursorObj),
    };
  } finally {
    await handle.close();
  }
}

export async function probeWatchTrigger(params: {
  readonly projectRoot: string;
  readonly trigger: WatchTriggerT;
  readonly previousCursor?: string;
}): Promise<WatchProbeResult> {
  const canonicalTarget = await guardWatchPath(params.projectRoot, params.trigger.path);
  const canonicalRoot = await resolveNativeRealpath(path.resolve(params.projectRoot));
  const stream =
    params.trigger.stream ??
    ((await fs.stat(canonicalTarget)).isDirectory() ? 'directory' : 'file_tail');

  if (stream === 'directory') {
    return probeDirectoryWatch(
      canonicalTarget,
      canonicalRoot,
      params.trigger.path,
      params.previousCursor,
    );
  }
  return probeFileTailWatch(canonicalTarget, params.trigger.path, params.previousCursor);
}
