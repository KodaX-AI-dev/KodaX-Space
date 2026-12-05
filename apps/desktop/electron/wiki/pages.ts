import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  WIKI_INTERNAL_DIR,
  isSameOrAncestorPath,
  resolveSafeWikiPath,
  toPosixPath,
  walkFiles,
} from './fs-utils.js';
import type {
  ReadWikiLogOptions,
  ReadWikiPageOptions,
  WikiLinkCandidate,
  WikiLinkResolution,
  WikiLogContent,
  WikiPageContent,
  WikiPageEntry,
} from './types.js';

export const MAX_WIKI_PAGE_BYTES = 1024 * 1024;
export const MAX_WIKI_LOG_BYTES = 512 * 1024;

const PAGE_WALK_EXCLUDED_DIRS = new Set([
  WIKI_INTERNAL_DIR,
  'raw',
  '.git',
  '.obsidian',
  '.trash',
  'node_modules',
]);
const TITLE_PROBE_BYTES = 4096;
const PRIORITY_ROOT_DOCS = new Map<string, number>([
  ['index.md', 0],
  ['schema.md', 1],
  ['open_questions.md', 2],
  ['wiki/open_questions.md', 3],
]);

function isMarkdownFile(relPath: string): boolean {
  return relPath.toLowerCase().endsWith('.md');
}

function isInternalRelPath(relPath: string): boolean {
  const lower = toPosixPath(relPath).toLowerCase();
  return lower === WIKI_INTERNAL_DIR || lower.startsWith(`${WIKI_INTERNAL_DIR}/`);
}

function validateStrictWikiRelPath(relPath: string): string {
  if (!relPath || /[\x00\r\n]/.test(relPath)) {
    throw new Error(`Invalid wiki relative path: ${relPath}`);
  }
  if (relPath.startsWith('/') || relPath.startsWith('\\') || /^[a-zA-Z]:/.test(relPath)) {
    throw new Error(`Invalid wiki relative path: ${relPath}`);
  }
  const segments = toPosixPath(relPath).split('/');
  if (segments.some((segment) => segment === '..')) {
    throw new Error(`Path traversal is not allowed in wiki relative path: ${relPath}`);
  }
  const normalized = path.posix.normalize(toPosixPath(relPath));
  if (!normalized || normalized === '.' || normalized === '..' || normalized.startsWith('../')) {
    throw new Error(`Invalid wiki relative path: ${relPath}`);
  }
  if (isInternalRelPath(normalized)) {
    throw new Error(`Access to internal .wiki directory is forbidden: ${relPath}`);
  }
  return normalized;
}

async function resolveVerifiedRealFile(
  rootDir: string,
  relPath: string,
): Promise<{ readonly normalized: string; readonly realTarget: string }> {
  const normalized = validateStrictWikiRelPath(relPath);
  const absTarget = resolveSafeWikiPath(rootDir, normalized);
  const realRoot = await fs.realpath(path.resolve(rootDir));
  const realTarget = await fs.realpath(absTarget);

  if (!isSameOrAncestorPath(realRoot, realTarget) || realTarget === realRoot) {
    throw new Error(`Path escapes wiki root via symlink: ${relPath}`);
  }
  const realRel = toPosixPath(path.relative(realRoot, realTarget));
  if (isInternalRelPath(realRel)) {
    throw new Error(`Symlink points into internal .wiki directory: ${relPath}`);
  }
  return { normalized, realTarget };
}

async function readHeadUtf8(filePath: string, maxBytes = TITLE_PROBE_BYTES): Promise<string> {
  const handle = await fs.open(filePath, 'r');
  try {
    const buffer = Buffer.alloc(maxBytes);
    const { bytesRead } = await handle.read(buffer, 0, maxBytes, 0);
    return buffer.subarray(0, bytesRead).toString('utf8');
  } finally {
    await handle.close();
  }
}

function parseFrontmatterField(markdown: string, field: string): string | null {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) return null;
  const block = match[1] ?? '';
  const fieldRe = new RegExp(`^${field}:\\s*(.+)$`, 'm');
  const line = block.match(fieldRe)?.[1]?.trim();
  if (!line || line.startsWith('[') || line.startsWith('{')) return null;
  const cleaned = line.replace(/^["']|["']$/g, '').trim();
  return cleaned.length > 0 ? cleaned : null;
}

function parseFrontmatterAliases(markdown: string): string[] {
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

function extractMarkdownTitle(relPath: string, content?: string): string {
  if (content) {
    const fmTitle = parseFrontmatterField(content, 'title');
    if (fmTitle) return fmTitle;

    const withoutFrontmatter = content.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '');
    let inFence = false;
    for (const rawLine of withoutFrontmatter.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (/^(```|~~~)/.test(line)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const h1 = line.match(/^#\s+(.+?)\s*#*$/);
      if (h1?.[1]) return h1[1].trim();
    }
  }
  return path.posix.basename(relPath).replace(/\.md$/i, '');
}

function classifyWikiPageGroup(relPath: string): string {
  const dir = path.posix.dirname(relPath);
  if (dir === '.') return 'root';
  return dir;
}

function wikiPageSortRank(relPath: string): number {
  const lower = relPath.toLowerCase();
  const priority = PRIORITY_ROOT_DOCS.get(lower);
  if (priority !== undefined) return priority;
  if (lower.startsWith('wiki/')) return 4;
  if (!lower.includes('/')) return 5;
  return 6;
}

export async function listWikiPages(rootDir: string): Promise<WikiPageEntry[]> {
  const resolvedRoot = path.resolve(rootDir);
  const allFiles = await walkFiles(resolvedRoot, { excludeDirs: PAGE_WALK_EXCLUDED_DIRS });
  const mdFiles = allFiles.filter(
    (relPath) => isMarkdownFile(relPath) && relPath.toLowerCase() !== 'log.md',
  );

  const entries: WikiPageEntry[] = [];
  for (const relPath of mdFiles) {
    const absPath = resolveSafeWikiPath(resolvedRoot, relPath);
    try {
      const stat = await fs.stat(absPath);
      if (!stat.isFile()) continue;
      const head = await readHeadUtf8(absPath);
      entries.push({
        relPath,
        title: extractMarkdownTitle(relPath, head),
        sizeBytes: stat.size,
        updatedAt: stat.mtime.toISOString(),
        group: classifyWikiPageGroup(relPath),
      });
    } catch {
      // Skip files that disappeared or became unreadable mid-scan.
    }
  }

  entries.sort((a, b) => {
    const rankDiff = wikiPageSortRank(a.relPath) - wikiPageSortRank(b.relPath);
    if (rankDiff !== 0) return rankDiff;
    return a.relPath.localeCompare(b.relPath);
  });
  return entries;
}

export async function readWikiPage(
  rootDir: string,
  relPath: string,
  options?: ReadWikiPageOptions,
): Promise<WikiPageContent> {
  const { normalized, realTarget } = await resolveVerifiedRealFile(rootDir, relPath);
  const stat = await fs.stat(realTarget);
  if (!stat.isFile()) {
    throw new Error(`Wiki page is not a regular file: ${normalized}`);
  }
  const maxBytes = options?.maxBytes ?? MAX_WIKI_PAGE_BYTES;
  if (stat.size > maxBytes) {
    throw new Error(
      `Wiki page "${normalized}" is too large (${stat.size} bytes exceeds ${maxBytes} byte limit)`,
    );
  }
  const content = await fs.readFile(realTarget, 'utf8');
  return {
    relPath: normalized,
    title: extractMarkdownTitle(normalized, content),
    content,
    sizeBytes: stat.size,
    updatedAt: stat.mtime.toISOString(),
  };
}

async function readTailUtf8(filePath: string, totalBytes: number, maxBytes: number): Promise<string> {
  const start = Math.max(0, totalBytes - maxBytes);
  const length = totalBytes - start;
  const handle = await fs.open(filePath, 'r');
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, start);
    const text = buffer.subarray(0, bytesRead).toString('utf8');
    if (start === 0) return text;
    const firstNewline = text.indexOf('\n');
    return firstNewline >= 0 ? text.slice(firstNewline + 1) : text;
  } finally {
    await handle.close();
  }
}

function splitLogEntries(content: string): { readonly header: string; readonly entries: string[] } {
  const entryMatches = [...content.matchAll(/^## \[[^\n]+\].*$/gm)];
  if (entryMatches.length === 0) return { header: content, entries: [] };

  const firstIndex = entryMatches[0]?.index ?? 0;
  const header = content.slice(0, firstIndex);
  const entries: string[] = [];
  for (let i = 0; i < entryMatches.length; i += 1) {
    const start = entryMatches[i]?.index ?? 0;
    const end = entryMatches[i + 1]?.index ?? content.length;
    entries.push(content.slice(start, end));
  }
  return { header, entries };
}

export async function readWikiLog(
  rootDir: string,
  options?: ReadWikiLogOptions,
): Promise<WikiLogContent> {
  const resolvedRoot = path.resolve(rootDir);
  const logAbsPath = path.join(resolvedRoot, 'log.md');
  try {
    await fs.lstat(logAbsPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { exists: false, content: '', totalBytes: 0, truncated: false, entryCount: 0 };
    }
    throw error;
  }

  const { realTarget } = await resolveVerifiedRealFile(resolvedRoot, 'log.md');
  const stat = await fs.stat(realTarget);
  if (!stat.isFile()) {
    return { exists: false, content: '', totalBytes: 0, truncated: false, entryCount: 0 };
  }

  const maxBytes = options?.maxBytes ?? MAX_WIKI_LOG_BYTES;
  let truncated = stat.size > maxBytes;
  let content = truncated
    ? await readTailUtf8(realTarget, stat.size, maxBytes)
    : await fs.readFile(realTarget, 'utf8');

  const { header, entries } = splitLogEntries(content);
  const entryCount = entries.length;
  if (options?.limit !== undefined && options.limit > 0 && entries.length > options.limit) {
    const kept = entries.slice(-options.limit).join('');
    content = header.length > 0 ? `${header}${kept}` : kept;
    truncated = true;
  }

  return {
    exists: true,
    content,
    totalBytes: stat.size,
    truncated,
    entryCount,
    updatedAt: stat.mtime.toISOString(),
  };
}

export function parseWikiLinkTarget(raw: string): {
  readonly page: string;
  readonly heading?: string;
  readonly alias?: string;
} {
  let cleaned = raw.trim();
  if (cleaned.startsWith('[[') && cleaned.endsWith(']]')) {
    cleaned = cleaned.slice(2, -2).trim();
  }
  const pipeIndex = cleaned.indexOf('|');
  const left = pipeIndex >= 0 ? cleaned.slice(0, pipeIndex).trim() : cleaned;
  const alias = pipeIndex >= 0 ? cleaned.slice(pipeIndex + 1).trim() || undefined : undefined;

  const hashIndex = left.indexOf('#');
  const page = hashIndex >= 0 ? left.slice(0, hashIndex).trim() : left;
  const heading = hashIndex >= 0 ? left.slice(hashIndex + 1).trim() || undefined : undefined;
  return {
    page,
    ...(heading ? { heading } : {}),
    ...(alias ? { alias } : {}),
  };
}

function isUnsafeLinkTarget(page: string): boolean {
  if (!page || /[\x00\r\n]/.test(page)) return true;
  const normalized = toPosixPath(page);
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) return true;
  if (normalized.split('/').some((seg) => seg === '..')) return true;
  const lower = normalized.toLowerCase();
  return (
    lower === WIKI_INTERNAL_DIR ||
    lower.startsWith(`${WIKI_INTERNAL_DIR}/`) ||
    lower === 'raw' ||
    lower.startsWith('raw/')
  );
}

async function resolveInSingleWiki(rootDir: string, pageTarget: string): Promise<string | null> {
  const resolvedRoot = path.resolve(rootDir);
  const files = (await walkFiles(resolvedRoot, { excludeDirs: PAGE_WALK_EXCLUDED_DIRS })).filter(
    isMarkdownFile,
  );
  if (files.length === 0) return null;

  const normalizedTarget = toPosixPath(pageTarget).replace(/^\.\//, '');
  const lowerTarget = normalizedTarget.toLowerCase();
  const lowerTargetNoExt = lowerTarget.replace(/\.md$/i, '');

  // 1. Exact relative path (with or without wiki/ prefix or .md suffix)
  for (const relPath of files) {
    const lowerRel = relPath.toLowerCase();
    const lowerRelNoExt = lowerRel.replace(/\.md$/i, '');
    const lowerWithoutWiki = lowerRel.replace(/^wiki\//, '');
    const lowerWithoutWikiNoExt = lowerWithoutWiki.replace(/\.md$/i, '');
    if (
      lowerRel === lowerTarget ||
      lowerRelNoExt === lowerTargetNoExt ||
      lowerWithoutWiki === lowerTarget ||
      lowerWithoutWikiNoExt === lowerTargetNoExt
    ) {
      return relPath;
    }
  }

  // 2. Bare stem match (exact case first, then case-insensitive; prefer wiki/ pages)
  const targetStem = path.posix.basename(normalizedTarget).replace(/\.md$/i, '');
  const targetStemLower = targetStem.toLowerCase();
  const sortedByPreference = [...files].sort((a, b) => {
    const aInWiki = a.toLowerCase().startsWith('wiki/') ? 0 : 1;
    const bInWiki = b.toLowerCase().startsWith('wiki/') ? 0 : 1;
    if (aInWiki !== bInWiki) return aInWiki - bInWiki;
    return a.localeCompare(b);
  });

  for (const relPath of sortedByPreference) {
    const stem = path.posix.basename(relPath).replace(/\.md$/i, '');
    if (stem === targetStem) return relPath;
  }
  for (const relPath of sortedByPreference) {
    const stem = path.posix.basename(relPath).replace(/\.md$/i, '');
    if (stem.toLowerCase() === targetStemLower) return relPath;
  }

  // 3. Frontmatter aliases or H1 title match
  for (const relPath of sortedByPreference) {
    const absPath = resolveSafeWikiPath(resolvedRoot, relPath);
    try {
      const head = await readHeadUtf8(absPath);
      const aliases = parseFrontmatterAliases(head);
      if (aliases.some((alias) => alias.toLowerCase() === lowerTargetNoExt)) {
        return relPath;
      }
      const title = extractMarkdownTitle(relPath, head);
      if (title.toLowerCase() === lowerTargetNoExt) {
        return relPath;
      }
    } catch {
      // Ignore unreadable page while searching aliases.
    }
  }

  return null;
}

export async function resolveWikiLink(
  candidates: readonly WikiLinkCandidate[],
  target: string,
): Promise<WikiLinkResolution> {
  const parsed = parseWikiLinkTarget(target);
  if (isUnsafeLinkTarget(parsed.page)) {
    return { resolved: false, target: parsed.page || target.trim() };
  }

  for (const candidate of candidates) {
    try {
      const matched = await resolveInSingleWiki(candidate.rootDir, parsed.page);
      if (!matched) continue;
      const verified = await resolveVerifiedRealFile(candidate.rootDir, matched);
      return {
        resolved: true,
        wikiId: candidate.wikiId,
        relPath: verified.normalized,
        ...(parsed.heading ? { heading: parsed.heading } : {}),
      };
    } catch {
      // Skip missing or unreadable candidate wiki and continue.
    }
  }

  return { resolved: false, target: parsed.page };
}
