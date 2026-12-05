// Q14 Lossless, Idempotent Migration from legacy `<KODAX_HOME>/space/partner-kb.json`
// to `<KODAX_HOME>/wikis/<derived-project-slug>-kb/` Markdown wikis (F154 T8).
//
// Read-only with respect to `partner-kb.json`: NEVER modifies or deletes the legacy file.

import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { canonProjectRoot } from '@kodax-space/space-ipc-schema';
import { atomicWriteFile, pathExists } from './fs-utils.js';
import { initWiki } from './init.js';
import { registerRawSource } from './manifest.js';

const IS_WIN = process.platform === 'win32';
const PROJECT_SLUG_MAX_LEN = 40;
const PAGE_SLUG_MAX_LEN = 80;
const WINDOWS_RESERVED_BASENAMES = new Set([
  'con',
  'prn',
  'aux',
  'nul',
  'com1',
  'com2',
  'com3',
  'com4',
  'com5',
  'com6',
  'com7',
  'com8',
  'com9',
  'lpt1',
  'lpt2',
  'lpt3',
  'lpt4',
  'lpt5',
  'lpt6',
  'lpt7',
  'lpt8',
  'lpt9',
]);
const ADR091_PROTECTED_STEMS = new Set(['config', 'auth', 'credentials', '.env', '.ssh']);

const PAGE_TYPE_ORDER = [
  'decision',
  'synthesis',
  'concept',
  'entity',
  'timeline',
  'note',
] as const;

const PAGE_TYPE_HEADINGS: Readonly<Record<string, string>> = {
  decision: 'Decision',
  synthesis: 'Synthesis',
  concept: 'Concept',
  entity: 'Entity',
  timeline: 'Timeline',
  note: 'Note',
};

const legacyPageSchema = z.object({
  id: z.string().min(1),
  projectRoot: z.string().min(1),
  slug: z.string().min(1),
  title: z.string().min(1),
  content: z.string().default(''),
  pageType: z.string().default('note'),
  summary: z.string().default(''),
  sources: z.array(z.string().min(1)).default([]),
  tags: z.array(z.string().min(1)).default([]),
  confidence: z.string().optional(),
  status: z.string().default('active'),
  createdAt: z.number().optional(),
  updatedAt: z.number().optional(),
});

const legacyPartnerKbFileSchema = z.object({
  version: z.literal(1),
  pages: z.array(legacyPageSchema),
});

type LegacyPartnerKbPage = z.infer<typeof legacyPageSchema>;

export interface PartnerKbMigrationRegistry {
  listWikis(): Promise<readonly { readonly id: string; readonly rootDir: string }[]>;
  isPartnerKbProjectMigrated(projectRoot: string): Promise<boolean>;
  registerMigratedPartnerKbWiki(input: {
    readonly id: string;
    readonly rootDir: string;
    readonly projectRoot: string;
    readonly fallbackName: string;
  }): Promise<{
    readonly wiki: { readonly id: string; readonly rootDir: string };
    readonly mounted: boolean;
  }>;
}

export interface MigratePartnerKbOptions {
  readonly partnerKbPath: string;
  readonly wikisBaseDir: string;
  readonly registry: PartnerKbMigrationRegistry;
  readonly kodaxHome?: string;
}

export interface MigratedPartnerKbProject {
  readonly projectRoot: string;
  readonly canonicalProjectRoot: string;
  readonly wikiId: string;
  readonly rootDir: string;
  readonly activePageCount: number;
  readonly archivedPageCount: number;
  readonly legacySourceCount: number;
  readonly sourcesSummaryWritten: boolean;
}

export interface FailedPartnerKbProject {
  readonly projectRoot: string;
  readonly canonicalProjectRoot: string;
  readonly error: string;
}

export interface MigratePartnerKbResult {
  readonly status: 'not_found' | 'invalid' | 'up_to_date' | 'migrated' | 'partial';
  readonly partnerKbPath: string;
  readonly migratedProjects: readonly MigratedPartnerKbProject[];
  readonly skippedProjects: readonly string[];
  readonly failedProjects: readonly FailedPartnerKbProject[];
  readonly error?: string;
}

interface ExportedPageRecord {
  readonly relPath: string;
  readonly stem: string;
  readonly title: string;
  readonly summary: string;
  readonly pageType: string;
  readonly archived: boolean;
}

interface LegacySourceRecord {
  readonly legacySourceId: string;
  readonly title?: string;
  readonly summary?: string;
  readonly content?: string;
  readonly referencedBy: string[];
}

function canonicalProjectKey(projectRoot: string): string {
  return canonProjectRoot(path.resolve(projectRoot), IS_WIN);
}

function deriveProjectKbBaseSlug(projectRoot: string): string {
  const baseName = path.basename(path.resolve(projectRoot)) || 'project';
  const ascii = baseName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, PROJECT_SLUG_MAX_LEN)
    .replace(/-+$/g, '');
  const prefix = ascii.length > 0 && /^[a-z0-9]/.test(ascii) ? ascii : 'project';
  return prefix.endsWith('-kb') ? prefix : `${prefix}-kb`;
}

function stripControlChars(value: string): string {
  let result = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) {
      result += value[i];
    }
  }
  return result;
}

function sanitizePageSlug(rawSlug: string, fallbackPrefix: string): string {
  // Strip control characters, path separators, and Windows-forbidden filename chars.
  const cleaned = stripControlChars(rawSlug)
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\.{2,}/g, '-')
    .replace(/^[.\s-]+|[.\s-]+$/g, '')
    .replace(/\s+/g, '-')
    .slice(0, PAGE_SLUG_MAX_LEN)
    .replace(/[.\s-]+$/g, '');

  const candidate = cleaned.length > 0 ? cleaned : `${fallbackPrefix}-${randomUUID().slice(0, 6)}`;
  const lower = candidate.toLowerCase();
  if (WINDOWS_RESERVED_BASENAMES.has(lower) || ADR091_PROTECTED_STEMS.has(lower)) {
    return `${fallbackPrefix}-${candidate}`;
  }
  return candidate;
}

function allocateUniqueStem(desired: string, usedStemsLower: Set<string>): string {
  for (let suffix = 1; suffix < 10_000; suffix += 1) {
    const candidate = suffix === 1 ? desired : `${desired}-${suffix}`;
    const key = candidate.toLowerCase();
    if (!usedStemsLower.has(key)) {
      usedStemsLower.add(key);
      return candidate;
    }
  }
  const fallback = `${desired}-${randomUUID().slice(0, 8)}`;
  usedStemsLower.add(fallback.toLowerCase());
  return fallback;
}

async function allocateUniqueTargetDir(
  baseSlug: string,
  wikisBaseDir: string,
  usedIds: Set<string>,
): Promise<{ readonly wikiId: string; readonly targetDir: string }> {
  for (let suffix = 1; suffix < 10_000; suffix += 1) {
    const candidate = suffix === 1 ? baseSlug : `${baseSlug}-${suffix}`;
    if (usedIds.has(candidate)) continue;
    const targetDir = path.join(wikisBaseDir, candidate);
    if (await pathExists(targetDir)) continue;
    usedIds.add(candidate);
    return { wikiId: candidate, targetDir };
  }
  const fallback = `${baseSlug}-${randomUUID().slice(0, 8)}`;
  usedIds.add(fallback);
  return { wikiId: fallback, targetDir: path.join(wikisBaseDir, fallback) };
}

function collapseOneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function renderMigratedPageMarkdown(page: LegacyPartnerKbPage): string {
  const lines: string[] = [`# ${page.title.trim()}`];
  const summary = collapseOneLine(page.summary);
  if (summary) {
    lines.push('', `> ${summary}`);
  }

  const metaLines: string[] = [`- Type: ${page.pageType}`];
  if (page.status && page.status !== 'active') {
    metaLines.push(`- Status: ${page.status}`);
  }
  if (page.confidence) {
    metaLines.push(`- Confidence: ${page.confidence}`);
  }
  if (page.tags.length > 0) {
    metaLines.push(`- Tags: ${page.tags.map((tag) => `\`${tag}\``).join(', ')}`);
  }
  if (page.sources.length > 0) {
    metaLines.push(`- Legacy Sources: ${page.sources.join(', ')}`);
  }
  lines.push('', ...metaLines);

  const body = page.content.trim();
  if (body) {
    lines.push('', '---', '', body);
  }
  lines.push('');
  return lines.join('\n');
}

function collectLegacySources(
  sourcePages: readonly LegacyPartnerKbPage[],
  contentPages: readonly LegacyPartnerKbPage[],
): LegacySourceRecord[] {
  const byId = new Map<string, LegacySourceRecord>();

  for (const page of sourcePages) {
    const legacySourceId = page.sources[0] ?? page.slug ?? page.id;
    const existing = byId.get(legacySourceId);
    if (!existing) {
      byId.set(legacySourceId, {
        legacySourceId,
        title: page.title,
        summary: page.summary,
        content: page.content,
        referencedBy: [],
      });
    }
  }

  for (const page of contentPages) {
    for (const sourceId of page.sources) {
      const existing = byId.get(sourceId);
      if (existing) {
        if (!existing.referencedBy.includes(page.slug)) {
          existing.referencedBy.push(page.slug);
        }
      } else {
        byId.set(sourceId, {
          legacySourceId: sourceId,
          referencedBy: [page.slug],
        });
      }
    }
  }

  return [...byId.values()].sort((a, b) => a.legacySourceId.localeCompare(b.legacySourceId));
}

function renderLegacyRawSourceRecord(record: LegacySourceRecord): string {
  const lines: string[] = [`# Legacy Source: ${record.title ?? record.legacySourceId}`, ''];
  lines.push(`- Legacy Source ID: \`${record.legacySourceId}\``);
  if (record.summary && collapseOneLine(record.summary)) {
    lines.push(`- Summary: ${collapseOneLine(record.summary)}`);
  }
  if (record.referencedBy.length > 0) {
    lines.push(`- Referenced By: ${record.referencedBy.join(', ')}`);
  }
  const body = record.content?.trim();
  if (body) {
    lines.push('', '---', '', body);
  }
  lines.push('');
  return lines.join('\n');
}

function renderMigratedSourcesSummary(sourcePages: readonly LegacyPartnerKbPage[]): string {
  const lines: string[] = [
    '# Migrated Partner Sources',
    '',
    '> Source pages preserved during Q14 migration from legacy `partner-kb.json`.',
    '',
  ];
  for (const page of sourcePages) {
    lines.push(`## ${page.title.trim()}`);
    if (page.sources.length > 0) {
      lines.push(`- Legacy Source IDs: ${page.sources.join(', ')}`);
    }
    const summary = collapseOneLine(page.summary);
    if (summary) {
      lines.push(`- Summary: ${summary}`);
    }
    const body = page.content.trim();
    if (body) {
      lines.push('', body);
    }
    lines.push('');
  }
  return lines.join('\n');
}

function buildMigratedIndexMarkdown(
  wikiName: string,
  description: string,
  exportedPages: readonly ExportedPageRecord[],
  sourcesSummaryStem: string | null,
): string {
  const lines: string[] = [`# ${wikiName}`, '', `> ${description}`, ''];

  const activePages = exportedPages.filter((page) => !page.archived);
  const archivedPages = exportedPages.filter((page) => page.archived);

  const grouped = new Map<string, ExportedPageRecord[]>();
  for (const page of activePages) {
    const bucket = grouped.get(page.pageType) ?? [];
    bucket.push(page);
    grouped.set(page.pageType, bucket);
  }

  const orderedTypes = [
    ...PAGE_TYPE_ORDER.filter((type) => grouped.has(type)),
    ...[...grouped.keys()].filter((type) => !PAGE_TYPE_ORDER.includes(type as (typeof PAGE_TYPE_ORDER)[number])).sort(),
  ];

  for (const type of orderedTypes) {
    const pages = grouped.get(type) ?? [];
    if (pages.length === 0) continue;
    lines.push(`## ${PAGE_TYPE_HEADINGS[type] ?? type}`, '');
    for (const page of pages) {
      const desc = collapseOneLine(page.summary) || page.title;
      lines.push(`- [[${page.stem}]] — ${desc}`);
    }
    lines.push('');
  }

  if (sourcesSummaryStem) {
    lines.push('## Sources', '', `- [[${sourcesSummaryStem}]] — Migrated legacy source pages`, '');
  }

  if (archivedPages.length > 0) {
    lines.push('## Archived', '');
    for (const page of archivedPages) {
      const desc = collapseOneLine(page.summary) || page.title;
      lines.push(`- [[${page.stem}]] — (${page.pageType}) ${desc}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

async function appendMigrationLogEntry(
  stagingDir: string,
  entry: {
    readonly projectDisplayName: string;
    readonly activePageCount: number;
    readonly archivedPageCount: number;
    readonly legacySourceCount: number;
    readonly partnerKbPath: string;
  },
): Promise<void> {
  const logPath = path.join(stagingDir, 'log.md');
  const existing = (await pathExists(logPath)) ? await fs.readFile(logPath, 'utf8') : '';
  const stamp = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const block = [
    `## [${stamp}] migrate | Migrated legacy Partner KB for ${entry.projectDisplayName}`,
    `- Exported pages: ${entry.activePageCount} active, ${entry.archivedPageCount} archived`,
    `- Legacy sources recorded: ${entry.legacySourceCount}`,
    `- Original backup preserved read-only: \`${entry.partnerKbPath}\``,
    '',
  ].join('\n');
  const prefix = existing.length === 0 ? '' : existing.endsWith('\n') ? '\n' : '\n\n';
  await atomicWriteFile(logPath, `${existing}${prefix}${block}`);
}

async function exportProjectIntoStaging(params: {
  readonly stagingDir: string;
  readonly projectRoot: string;
  readonly projectDisplayName: string;
  readonly pages: readonly LegacyPartnerKbPage[];
  readonly partnerKbPath: string;
  readonly kodaxHome?: string;
}): Promise<{
  readonly wikiName: string;
  readonly activePageCount: number;
  readonly archivedPageCount: number;
  readonly legacySourceCount: number;
  readonly sourcesSummaryWritten: boolean;
}> {
  const wikiName = `${params.projectDisplayName} Knowledge Base`;
  const description = `Migrated from legacy Partner KB (${params.projectRoot})`;

  await initWiki(params.stagingDir, {
    template: 'project',
    name: wikiName,
    description,
    ...(params.kodaxHome ? { kodaxHome: params.kodaxHome } : {}),
  });

  const sourcePages = params.pages.filter((page) => page.pageType === 'source');
  const contentPages = params.pages.filter((page) => page.pageType !== 'source');
  const usedStemsLower = new Set<string>(['index', 'log', 'schema']);
  const exportedPages: ExportedPageRecord[] = [];

  for (const page of contentPages) {
    const archived = page.status === 'archived';
    const stem = allocateUniqueStem(sanitizePageSlug(page.slug, 'page'), usedStemsLower);
    const relPath = archived ? `wiki/archived/${stem}.md` : `wiki/${stem}.md`;
    await atomicWriteFile(path.join(params.stagingDir, relPath), renderMigratedPageMarkdown(page));
    exportedPages.push({
      relPath,
      stem,
      title: page.title,
      summary: page.summary,
      pageType: page.pageType,
      archived,
    });
  }

  const legacySources = collectLegacySources(sourcePages, contentPages);
  const usedSourceNamesLower = new Set<string>();
  for (const record of legacySources) {
    const fileStem = allocateUniqueStem(
      sanitizePageSlug(record.legacySourceId, 'source'),
      usedSourceNamesLower,
    );
    const rawRelPath = `raw/legacy-sources/${fileStem}.md`;
    await atomicWriteFile(
      path.join(params.stagingDir, rawRelPath),
      renderLegacyRawSourceRecord(record),
    );
    await registerRawSource(params.stagingDir, rawRelPath, {
      origin: `legacy-partner-kb:${record.legacySourceId}`,
      legacySourceId: record.legacySourceId,
    });
  }

  const sourcePagesWithContent = sourcePages.filter(
    (page) => page.content.trim().length > 0 || page.summary.trim().length > 0,
  );
  let sourcesSummaryStem: string | null = null;
  if (sourcePagesWithContent.length > 0) {
    sourcesSummaryStem = allocateUniqueStem('sources-migrated', usedStemsLower);
    await atomicWriteFile(
      path.join(params.stagingDir, `wiki/${sourcesSummaryStem}.md`),
      renderMigratedSourcesSummary(sourcePagesWithContent),
    );
  }

  await atomicWriteFile(
    path.join(params.stagingDir, 'index.md'),
    buildMigratedIndexMarkdown(wikiName, description, exportedPages, sourcesSummaryStem),
  );

  const activePageCount = exportedPages.filter((page) => !page.archived).length;
  const archivedPageCount = exportedPages.filter((page) => page.archived).length;
  await appendMigrationLogEntry(params.stagingDir, {
    projectDisplayName: params.projectDisplayName,
    activePageCount,
    archivedPageCount,
    legacySourceCount: legacySources.length,
    partnerKbPath: params.partnerKbPath,
  });

  return {
    wikiName,
    activePageCount,
    archivedPageCount,
    legacySourceCount: legacySources.length,
    sourcesSummaryWritten: sourcesSummaryStem !== null,
  };
}

function groupPagesByProject(
  pages: readonly LegacyPartnerKbPage[],
): Map<string, { readonly projectRoot: string; readonly pages: LegacyPartnerKbPage[] }> {
  const groups = new Map<string, { readonly projectRoot: string; readonly pages: LegacyPartnerKbPage[] }>();
  for (const page of pages) {
    const canonicalRoot = canonicalProjectKey(page.projectRoot);
    const existing = groups.get(canonicalRoot);
    if (existing) {
      existing.pages.push(page);
    } else {
      groups.set(canonicalRoot, { projectRoot: page.projectRoot, pages: [page] });
    }
  }
  return groups;
}

export async function migratePartnerKbJson(
  options: MigratePartnerKbOptions,
): Promise<MigratePartnerKbResult> {
  const partnerKbPath = path.resolve(options.partnerKbPath);
  const wikisBaseDir = path.resolve(options.wikisBaseDir);

  let rawText: string;
  try {
    rawText = await fs.readFile(partnerKbPath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return {
        status: 'not_found',
        partnerKbPath,
        migratedProjects: [],
        skippedProjects: [],
        failedProjects: [],
      };
    }
    return {
      status: 'invalid',
      partnerKbPath,
      migratedProjects: [],
      skippedProjects: [],
      failedProjects: [],
      error: error instanceof Error ? error.message : String(error),
    };
  }

  let parsedPages: LegacyPartnerKbPage[];
  try {
    const parsed = legacyPartnerKbFileSchema.safeParse(JSON.parse(rawText));
    if (!parsed.success) {
      return {
        status: 'invalid',
        partnerKbPath,
        migratedProjects: [],
        skippedProjects: [],
        failedProjects: [],
        error: `Invalid partner-kb.json schema: ${parsed.error.issues[0]?.message ?? 'unknown error'}`,
      };
    }
    parsedPages = parsed.data.pages;
  } catch (error) {
    return {
      status: 'invalid',
      partnerKbPath,
      migratedProjects: [],
      skippedProjects: [],
      failedProjects: [],
      error: error instanceof Error ? error.message : String(error),
    };
  }

  const groups = groupPagesByProject(parsedPages);
  if (groups.size === 0) {
    return {
      status: 'up_to_date',
      partnerKbPath,
      migratedProjects: [],
      skippedProjects: [],
      failedProjects: [],
    };
  }

  const existingWikis = await options.registry.listWikis();
  const usedIds = new Set(existingWikis.map((wiki) => wiki.id));
  const migratedProjects: MigratedPartnerKbProject[] = [];
  const skippedProjects: string[] = [];
  const failedProjects: FailedPartnerKbProject[] = [];

  await fs.mkdir(wikisBaseDir, { recursive: true });

  for (const [canonicalRoot, group] of groups.entries()) {
    if (await options.registry.isPartnerKbProjectMigrated(group.projectRoot)) {
      skippedProjects.push(canonicalRoot);
      continue;
    }

    const baseSlug = deriveProjectKbBaseSlug(group.projectRoot);
    const { wikiId, targetDir } = await allocateUniqueTargetDir(baseSlug, wikisBaseDir, usedIds);
    const stagingDir = path.join(
      wikisBaseDir,
      `.partner-kb-migrate-${wikiId}-${randomUUID().slice(0, 8)}`,
    );
    let promoted = false;

    try {
      const projectDisplayName = path.basename(path.resolve(group.projectRoot)) || wikiId;
      const exported = await exportProjectIntoStaging({
        stagingDir,
        projectRoot: group.projectRoot,
        projectDisplayName,
        pages: group.pages,
        partnerKbPath,
        ...(options.kodaxHome ? { kodaxHome: options.kodaxHome } : {}),
      });

      await fs.rename(stagingDir, targetDir);
      promoted = true;

      await options.registry.registerMigratedPartnerKbWiki({
        id: wikiId,
        rootDir: targetDir,
        projectRoot: group.projectRoot,
        fallbackName: exported.wikiName,
      });

      migratedProjects.push({
        projectRoot: group.projectRoot,
        canonicalProjectRoot: canonicalRoot,
        wikiId,
        rootDir: targetDir,
        activePageCount: exported.activePageCount,
        archivedPageCount: exported.archivedPageCount,
        legacySourceCount: exported.legacySourceCount,
        sourcesSummaryWritten: exported.sourcesSummaryWritten,
      });
    } catch (error) {
      await fs.rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);
      if (promoted) {
        await fs.rm(targetDir, { recursive: true, force: true }).catch(() => undefined);
      }
      usedIds.delete(wikiId);
      failedProjects.push({
        projectRoot: group.projectRoot,
        canonicalProjectRoot: canonicalRoot,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const status: MigratePartnerKbResult['status'] =
    failedProjects.length > 0
      ? 'partial'
      : migratedProjects.length > 0
        ? 'migrated'
        : 'up_to_date';

  return {
    status,
    partnerKbPath,
    migratedProjects,
    skippedProjects,
    failedProjects,
  };
}
