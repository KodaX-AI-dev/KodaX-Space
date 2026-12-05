import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  checkReservedAgentHomePaths,
  pathExists,
  resolveSafeWikiPath,
  walkFiles,
} from './fs-utils.js';
import { readWikiManifest, scanRawChanges } from './manifest.js';
import type { LintWikiOptions, LintWikiResult, WikiLintIssue } from './types.js';

export const INDEX_OVERSIZED_TOKEN_THRESHOLD = 8000;

const FENCED_CODE_RE = /(^|\n)(```|~~~)[^\n]*\n[\s\S]*?\n\2[ \t]*(?=\n|$)/g;
const INLINE_CODE_RE = /`[^`\r\n]+`/g;
const WIKILINK_RE = /(?<!!)\[\[([^[\]\r\n]+)\]\]/g;
const MD_LINK_RE = /(?<!!)\[[^\]]*\]\(([^)\s]+)\)/g;

interface PageIndex {
  readonly pages: readonly string[];
  readonly byRelLower: ReadonlyMap<string, string>;
  readonly byStemLower: ReadonlyMap<string, readonly string[]>;
  readonly byAliasLower: ReadonlyMap<string, readonly string[]>;
  readonly rootTargets: ReadonlySet<string>;
}

function stripCode(markdown: string): string {
  return markdown.replace(FENCED_CODE_RE, '\n').replace(INLINE_CODE_RE, '');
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

function addMulti(map: Map<string, string[]>, key: string, value: string): void {
  const existing = map.get(key);
  if (existing) {
    existing.push(value);
  } else {
    map.set(key, [value]);
  }
}

async function buildPageIndex(
  rootDir: string,
  pageContents: ReadonlyMap<string, string>,
): Promise<PageIndex> {
  const pages = Array.from(pageContents.keys()).sort();
  const byRelLower = new Map<string, string>();
  const byStemLower = new Map<string, string[]>();
  const byAliasLower = new Map<string, string[]>();

  for (const relPath of pages) {
    const withoutWiki = relPath.replace(/^wiki\//, '');
    const withoutExt = withoutWiki.replace(/\.md$/i, '');
    const stem = path.posix.basename(withoutExt);

    byRelLower.set(relPath.toLowerCase(), relPath);
    byRelLower.set(relPath.replace(/\.md$/i, '').toLowerCase(), relPath);
    byRelLower.set(withoutWiki.toLowerCase(), relPath);
    byRelLower.set(withoutExt.toLowerCase(), relPath);
    addMulti(byStemLower, stem.toLowerCase(), relPath);

    const content = pageContents.get(relPath) ?? '';
    for (const alias of parseFrontmatterAliases(content)) {
      addMulti(byAliasLower, alias.toLowerCase(), relPath);
    }
  }

  const rootTargets = new Set<string>();
  for (const rootDoc of ['index', 'schema', 'log']) {
    if (await pathExists(path.join(rootDir, `${rootDoc}.md`))) {
      rootTargets.add(rootDoc);
    }
  }

  return { pages, byRelLower, byStemLower, byAliasLower, rootTargets };
}

function extractWikilinkTargets(markdown: string): string[] {
  const cleaned = stripCode(markdown);
  const targets: string[] = [];
  for (const match of cleaned.matchAll(WIKILINK_RE)) {
    const raw = match[1] ?? '';
    const withoutAlias = raw.split('|')[0] ?? '';
    const withoutAnchor = withoutAlias.split('#')[0] ?? '';
    const target = withoutAnchor.trim();
    if (target.length > 0) targets.push(target);
  }
  return targets;
}

function extractRelativeMarkdownLinks(markdown: string): string[] {
  const cleaned = stripCode(markdown);
  const links: string[] = [];
  for (const match of cleaned.matchAll(MD_LINK_RE)) {
    const raw = (match[1] ?? '').trim();
    if (!raw || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw) || raw.startsWith('#')) continue;
    const withoutAnchor = raw.split('#')[0] ?? '';
    if (withoutAnchor.toLowerCase().endsWith('.md')) {
      links.push(withoutAnchor);
    }
  }
  return links;
}

function isPathLink(target: string): boolean {
  return target.includes('/') || target.includes('\\') || /\.md$/i.test(target);
}

function isFrontierPage(relPath: string): boolean {
  const lower = relPath.toLowerCase();
  return lower === 'wiki/open_questions.md' || lower.startsWith('wiki/open_questions/');
}

function resolveWikilinkTarget(target: string, pageIndex: PageIndex): string | 'root' | null {
  const normalized = target.replace(/\\/g, '/').replace(/^\.\//, '');
  const lower = normalized.toLowerCase();

  const directRel = pageIndex.byRelLower.get(lower);
  if (directRel) return directRel;

  const byStem = pageIndex.byStemLower.get(lower);
  if (byStem && byStem.length > 0) return byStem[0] ?? null;

  const byAlias = pageIndex.byAliasLower.get(lower);
  if (byAlias && byAlias.length > 0) return byAlias[0] ?? null;

  if (pageIndex.rootTargets.has(lower.replace(/\.md$/i, ''))) return 'root';
  return null;
}

function resolveMarkdownRelLink(
  sourceRelPath: string,
  linkHref: string,
  pageIndex: PageIndex,
): string | null {
  let decoded = linkHref;
  try {
    decoded = decodeURIComponent(linkHref);
  } catch {
    decoded = linkHref;
  }
  const sourceDir = path.posix.dirname(sourceRelPath);
  const joined = path.posix.normalize(
    sourceDir === '.' ? decoded : path.posix.join(sourceDir, decoded),
  );
  return pageIndex.byRelLower.get(joined.toLowerCase()) ?? null;
}

function lintSinglePage(
  relPath: string,
  content: string,
  pageIndex: PageIndex,
  issues: WikiLintIssue[],
  inboundCounts: Map<string, number>,
): void {
  const frontier = isFrontierPage(relPath);
  for (const target of extractWikilinkTargets(content)) {
    const pathFlag = isPathLink(target);
    const resolved = resolveWikilinkTarget(target, pageIndex);

    if (pathFlag) {
      issues.push({
        code: 'path_link',
        severity: 'warning',
        relPath,
        target,
        message: `Wikilink "[[${target}]]" should use a bare page name without path or .md suffix.`,
      });
    } else if (resolved === null) {
      issues.push({
        code: frontier ? 'frontier_redlink' : 'broken_link',
        severity: frontier ? 'info' : 'error',
        relPath,
        target,
        message: frontier
          ? `Unresolved frontier topic "[[${target}]]" tracked in ${relPath}.`
          : `Broken wikilink "[[${target}]]" in ${relPath}.`,
      });
    }

    if (resolved && resolved !== 'root' && resolved !== relPath) {
      inboundCounts.set(resolved, (inboundCounts.get(resolved) ?? 0) + 1);
    }
  }

  for (const href of extractRelativeMarkdownLinks(content)) {
    const resolved = resolveMarkdownRelLink(relPath, href, pageIndex);
    if (resolved && resolved !== relPath) {
      inboundCounts.set(resolved, (inboundCounts.get(resolved) ?? 0) + 1);
    }
  }
}

function lintWikiPages(
  pageContents: ReadonlyMap<string, string>,
  pageIndex: PageIndex,
): { issues: WikiLintIssue[]; inboundCounts: Map<string, number> } {
  const issues: WikiLintIssue[] = [];
  const inboundCounts = new Map<string, number>(pageIndex.pages.map((p) => [p, 0]));

  for (const [relPath, content] of pageContents) {
    lintSinglePage(relPath, content, pageIndex, issues, inboundCounts);
  }

  for (const page of pageIndex.pages) {
    if (isFrontierPage(page)) continue;
    if ((inboundCounts.get(page) ?? 0) === 0) {
      issues.push({
        code: 'orphan_page',
        severity: 'warning',
        relPath: page,
        message: `Page "${page}" has no inbound links from other wiki pages.`,
      });
    }
  }

  return { issues, inboundCounts };
}

function collectIndexedPages(
  indexContent: string,
  pageIndex: PageIndex,
  issues: WikiLintIssue[],
): Set<string> {
  const indexedPages = new Set<string>();
  for (const target of extractWikilinkTargets(indexContent)) {
    const pathFlag = isPathLink(target);
    if (pathFlag) {
      issues.push({
        code: 'path_link',
        severity: 'warning',
        relPath: 'index.md',
        target,
        message: `Wikilink "[[${target}]]" in index.md should use a bare page name without path or .md suffix.`,
      });
    }
    const resolved = resolveWikilinkTarget(target, pageIndex);
    if (resolved && resolved !== 'root') {
      indexedPages.add(resolved);
    } else if (!pathFlag && resolved === null) {
      issues.push({
        code: 'index_drift',
        severity: 'error',
        relPath: 'index.md',
        target,
        detail: 'indexed_missing',
        message: `index.md references "[[${target}]]", which does not exist in wiki/.`,
      });
    }
  }

  for (const href of extractRelativeMarkdownLinks(indexContent)) {
    const resolved = resolveMarkdownRelLink('index.md', href, pageIndex);
    if (resolved) {
      indexedPages.add(resolved);
    } else if (href.replace(/^\.\//, '').startsWith('wiki/')) {
      issues.push({
        code: 'index_drift',
        severity: 'error',
        relPath: 'index.md',
        target: href,
        detail: 'indexed_missing',
        message: `index.md links to "${href}", which does not exist in wiki/.`,
      });
    }
  }
  return indexedPages;
}

function lintIndexFile(
  indexContent: string | null,
  pageIndex: PageIndex,
  tokenLimit: number,
): { issues: WikiLintIssue[]; estimatedTokens: number } {
  if (indexContent === null) {
    const issues: WikiLintIssue[] = pageIndex.pages.map((page) => ({
      code: 'index_drift',
      severity: 'warning',
      relPath: page,
      detail: 'not_indexed',
      message: `index.md is missing; page "${page}" is not indexed.`,
    }));
    return { issues, estimatedTokens: 0 };
  }

  const issues: WikiLintIssue[] = [];
  const estimatedTokens = Math.ceil(Buffer.byteLength(indexContent, 'utf8') / 4);
  if (estimatedTokens > tokenLimit) {
    issues.push({
      code: 'index_oversized',
      severity: 'warning',
      relPath: 'index.md',
      message: `index.md is ~${estimatedTokens} tokens (exceeds ${tokenLimit} token guideline); consider splitting sub-indexes.`,
    });
  }

  const indexedPages = collectIndexedPages(indexContent, pageIndex, issues);
  for (const page of pageIndex.pages) {
    if (!indexedPages.has(page)) {
      issues.push({
        code: 'index_drift',
        severity: 'warning',
        relPath: page,
        detail: 'not_indexed',
        message: `Page "${page}" is not listed in index.md.`,
      });
    }
  }

  return { issues, estimatedTokens };
}

async function lintRawIntegrity(rootDir: string): Promise<WikiLintIssue[]> {
  const issues: WikiLintIssue[] = [];
  const scan = await scanRawChanges(rootDir);

  for (const item of scan.modified) {
    issues.push({
      code: 'raw_integrity',
      severity: 'error',
      relPath: item.relPath,
      detail: 'raw_modified',
      message: `Immutable raw source "${item.relPath}" SHA-256 mismatch.`,
    });
  }
  for (const item of scan.deleted) {
    issues.push({
      code: 'raw_integrity',
      severity: 'error',
      relPath: item.relPath,
      detail: 'raw_missing',
      message: `Tracked raw source "${item.relPath}" is missing on disk.`,
    });
  }
  for (const item of scan.added) {
    issues.push({
      code: 'raw_integrity',
      severity: 'warning',
      relPath: item.relPath,
      detail: 'raw_untracked',
      message: `Raw file "${item.relPath}" is not registered in .wiki/manifest.json.`,
    });
  }

  const manifest = await readWikiManifest(rootDir);
  for (const source of manifest.sources) {
    for (const extractedRel of source.extractedPaths ?? []) {
      const absExtracted = resolveSafeWikiPath(rootDir, extractedRel);
      if (!(await pathExists(absExtracted))) {
        issues.push({
          code: 'raw_integrity',
          severity: 'warning',
          relPath: extractedRel,
          detail: 'extracted_missing',
          message: `Extracted text sidecar "${extractedRel}" for "${source.relPath}" is missing.`,
        });
      }
    }
  }

  return issues;
}

export async function lintWiki(
  rootDir: string,
  options?: LintWikiOptions,
): Promise<LintWikiResult> {
  const resolvedRoot = path.resolve(rootDir);
  const wikiSubFiles = await walkFiles(path.join(resolvedRoot, 'wiki'), {
    excludeDirs: new Set(),
  });
  const mdPages = wikiSubFiles
    .filter((file) => file.toLowerCase().endsWith('.md'))
    .map((file) => `wiki/${file}`);

  const pageContents = new Map<string, string>();
  for (const relPath of mdPages) {
    pageContents.set(relPath, await fs.readFile(resolveSafeWikiPath(resolvedRoot, relPath), 'utf8'));
  }

  const pageIndex = await buildPageIndex(resolvedRoot, pageContents);
  const pageLint = lintWikiPages(pageContents, pageIndex);

  const indexPath = path.join(resolvedRoot, 'index.md');
  const indexContent = (await pathExists(indexPath)) ? await fs.readFile(indexPath, 'utf8') : null;
  const indexLint = lintIndexFile(
    indexContent,
    pageIndex,
    options?.indexTokenLimit ?? INDEX_OVERSIZED_TOKEN_THRESHOLD,
  );

  const rawIssues = await lintRawIntegrity(resolvedRoot);

  const allFiles = await walkFiles(resolvedRoot);
  const reservedWarnings = await checkReservedAgentHomePaths(
    resolvedRoot,
    allFiles,
    options?.kodaxHome,
  );
  const reservedIssues: WikiLintIssue[] = reservedWarnings.map((warning) => ({
    code: 'reserved_name',
    severity: 'warning',
    relPath: warning.relPath,
    message: warning.message,
  }));

  return {
    rootDir: resolvedRoot,
    pageCount: mdPages.length,
    indexEstimatedTokens: indexLint.estimatedTokens,
    issues: [...pageLint.issues, ...indexLint.issues, ...rawIssues, ...reservedIssues],
  };
}
