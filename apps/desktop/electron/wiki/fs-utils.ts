import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { WikiReservedNameWarning } from './types.js';

export const WIKI_INTERNAL_DIR = '.wiki';
export const WIKI_POLICY_REL = '.wiki/policy.json';
export const WIKI_MANIFEST_REL = '.wiki/manifest.json';
export const WIKI_SNAPSHOTS_REL = '.wiki/snapshots';
export const WIKI_EXTRACTED_REL = '.wiki/extracted';

export const WIKI_CONTENT_EXCLUDED_DIRS: ReadonlySet<string> = new Set([
  WIKI_INTERNAL_DIR,
  'raw',
  '.git',
  '.obsidian',
  '.trash',
  'node_modules',
]);

export const WIKI_ROOT_META_FILES: ReadonlySet<string> = new Set([
  'index.md',
  'log.md',
  'schema.md',
]);

const IGNORED_WALK_DIRS = new Set(['.wiki', '.git', '.obsidian']);
const BINARY_PROBE_BYTES = 8192;

type IsAutoWritableFn = (target: string, agentHome: string) => boolean;

let cachedIsAutoWritable: IsAutoWritableFn | null = null;

async function loadIsAutoWritableAgentHomePath(): Promise<IsAutoWritableFn> {
  if (cachedIsAutoWritable !== null) return cachedIsAutoWritable;
  const coding = await import('@kodax-ai/kodax/coding');
  cachedIsAutoWritable = coding.isAutoWritableAgentHomePath;
  return cachedIsAutoWritable;
}

export function normalizePathForCompare(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  const trimmed =
    resolved.length > path.parse(resolved).root.length
      ? resolved.replace(/[\\/]+$/, '')
      : resolved;
  return process.platform === 'win32' ? trimmed.toLowerCase() : trimmed;
}

export function isSameOrAncestorPath(ancestorPath: string, candidatePath: string): boolean {
  const ancestor = normalizePathForCompare(ancestorPath);
  const candidate = normalizePathForCompare(candidatePath);
  if (ancestor === candidate) return true;
  const sep = path.sep;
  const prefix = ancestor.endsWith(sep) ? ancestor : `${ancestor}${sep}`;
  return candidate.startsWith(prefix);
}

export function toPosixPath(relPath: string): string {
  return relPath.replace(/\\/g, '/');
}

export function normalizeWikiRelPath(relPath: string): string {
  const posix = toPosixPath(relPath).replace(/^\/+/, '');
  const normalized = path.posix.normalize(posix);
  if (
    !normalized ||
    normalized === '.' ||
    normalized === '..' ||
    normalized.startsWith('../') ||
    path.isAbsolute(relPath) ||
    /^[a-zA-Z]:/.test(relPath)
  ) {
    throw new Error(`Invalid wiki relative path: ${relPath}`);
  }
  return normalized;
}

export function resolveSafeWikiPath(rootDir: string, relPath: string): string {
  const normalized = normalizeWikiRelPath(relPath);
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(resolvedRoot, normalized);
  if (!isSameOrAncestorPath(resolvedRoot, resolvedTarget)) {
    throw new Error(`Path escapes wiki root: ${relPath}`);
  }
  return resolvedTarget;
}

export function sha256Buffer(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

export async function readFileWithHash(
  filePath: string,
): Promise<{ content: Buffer; sha256: string; bytes: number }> {
  const content = await fs.readFile(filePath);
  return { content, sha256: sha256Buffer(content), bytes: content.byteLength };
}

export async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await fs.lstat(targetPath);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

export async function isDirectory(targetPath: string): Promise<boolean> {
  try {
    return (await fs.stat(targetPath)).isDirectory();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return false;
    throw error;
  }
}

export function isMarkdownFile(relPath: string): boolean {
  return relPath.toLowerCase().endsWith('.md');
}

export function hasBinaryNullByte(bytes: Buffer): boolean {
  const limit = Math.min(bytes.byteLength, BINARY_PROBE_BYTES);
  for (let i = 0; i < limit; i += 1) {
    if (bytes[i] === 0) return true;
  }
  return false;
}

export function parseFrontmatterAliases(markdown: string): string[] {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) return [];
  const block = match[1] ?? '';
  const aliases: string[] = [];

  const inlineMatch = block.match(/^aliases:\s*\[([^\]]*)\]/m);
  if (inlineMatch) {
    for (const part of (inlineMatch[1] ?? '').split(',')) {
      const cleaned = part.trim().replace(/^["']|["']$/g, '').trim();
      if (cleaned) aliases.push(cleaned);
    }
    return aliases;
  }

  const listMatch = block.match(/^aliases:\s*\r?\n((?:[ \t]+-[ \t]+.+\r?\n?)+)/m);
  if (listMatch) {
    for (const line of (listMatch[1] ?? '').split(/\r?\n/)) {
      const item = line.replace(/^[ \t]+-[ \t]+/, '').trim().replace(/^["']|["']$/g, '').trim();
      if (item) aliases.push(item);
    }
  }
  return aliases;
}

export async function atomicWriteFile(filePath: string, data: string | Buffer): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const tempPath = path.join(dir, `.wiki-tmp-${process.pid}-${Date.now()}-${randomUUID()}.tmp`);
  await fs.writeFile(tempPath, data, { flag: 'wx' });
  try {
    await fs.rename(tempPath, filePath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (process.platform === 'win32' && (code === 'EEXIST' || code === 'EPERM')) {
      await replaceOnWindows(tempPath, filePath);
      return;
    }
    await fs.unlink(tempPath).catch(() => undefined);
    throw error;
  }
}

async function replaceOnWindows(tempPath: string, filePath: string): Promise<void> {
  const backupPath = `${filePath}.bak-${process.pid}-${randomUUID()}`;
  let displaced = false;
  try {
    await fs.rename(filePath, backupPath);
    displaced = true;
    await fs.rename(tempPath, filePath);
    await fs.unlink(backupPath).catch(() => undefined);
  } catch (error) {
    await fs.unlink(tempPath).catch(() => undefined);
    if (displaced) {
      await fs.rename(backupPath, filePath).catch(() => undefined);
    }
    throw error;
  }
}

export async function walkFiles(
  baseDir: string,
  options?: { readonly excludeDirs?: ReadonlySet<string>; readonly skipHidden?: boolean },
): Promise<string[]> {
  if (!(await pathExists(baseDir))) return [];
  const excluded = options?.excludeDirs ?? IGNORED_WALK_DIRS;
  const skipHidden = options?.skipHidden === true;
  const results: string[] = [];
  await walkRecursive(baseDir, '', excluded, skipHidden, results);
  results.sort();
  return results;
}

async function walkRecursive(
  currentDir: string,
  relPrefix: string,
  excluded: ReadonlySet<string>,
  skipHidden: boolean,
  results: string[],
): Promise<void> {
  const entries = await fs.readdir(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    if (skipHidden && entry.name.startsWith('.')) continue;
    if (entry.isDirectory()) {
      if (excluded.has(entry.name)) continue;
      const nextPrefix = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      await walkRecursive(
        path.join(currentDir, entry.name),
        nextPrefix,
        excluded,
        skipHidden,
        results,
      );
    } else if (entry.isFile()) {
      results.push(relPrefix ? `${relPrefix}/${entry.name}` : entry.name);
    }
  }
}

export async function walkWikiMarkdownFiles(
  rootDir: string,
  options?: { readonly excludeRootMeta?: boolean; readonly excludeLog?: boolean },
): Promise<string[]> {
  const files = await walkFiles(path.resolve(rootDir), {
    excludeDirs: WIKI_CONTENT_EXCLUDED_DIRS,
    skipHidden: true,
  });
  return files.filter((relPath) => {
    if (!isMarkdownFile(relPath)) return false;
    const lower = relPath.toLowerCase();
    if (options?.excludeRootMeta && WIKI_ROOT_META_FILES.has(lower)) return false;
    if (options?.excludeLog && lower === 'log.md') return false;
    return true;
  });
}

export async function checkReservedAgentHomePaths(
  rootDir: string,
  relPaths: readonly string[],
  kodaxHome?: string,
): Promise<WikiReservedNameWarning[]> {
  if (!kodaxHome) return [];
  const resolvedRoot = path.resolve(rootDir);
  const resolvedHome = path.resolve(kodaxHome);
  if (!isSameOrAncestorPath(resolvedHome, resolvedRoot)) return [];

  const isAutoWritable = await loadIsAutoWritableAgentHomePath();
  const warnings: WikiReservedNameWarning[] = [];

  for (const relPath of relPaths) {
    const absPath = resolveSafeWikiPath(resolvedRoot, relPath);
    if (!isAutoWritable(absPath, resolvedHome)) {
      warnings.push({
        relPath,
        absolutePath: absPath,
        message:
          `Path "${relPath}" inside KODAX_HOME matches an ADR-091 protected name and cannot be ` +
          `auto-written by agents; rename the file or keep sensitive configs outside the wiki.`,
      });
    }
  }
  return warnings;
}
