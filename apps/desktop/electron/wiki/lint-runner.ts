// Two-Layer Wiki Lint Runner (F154 T7):
// - Zero-LLM-cost nudge counting from `log.md` (Q9)
// - Layer 1: Deterministic 6-item lint report (`runDeterministicWikiLint`)
// - Layer 2: On-demand read-only LLM semantic lint (`runSemanticWikiLint`)
// - Selective Organize-contract fix (`runWikiLintFix`) with undoable snapshot

import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { pathExists } from './fs-utils.js';
import { lintWiki } from './lint.js';
import {
  assertWikiProviderAllowed,
  runMaintenanceTask,
  type WikiMaintenanceHostClient,
  type WikiMaintenanceLeaseIssuer,
  type WikiMaintenanceProgressEvent,
  type WikiMaintenanceTarget,
} from './maintenance-runner.js';
import type {
  LintWikiOptions,
  LintWikiResult,
  WikiFileChange,
  WikiTokenUsage,
} from './types.js';

export const LINT_NUDGE_THRESHOLD = 5;

const LOG_HEADING_RE = /^##\s+\[[^\]]+\]\s+([a-zA-Z]+)(?:\s*\||\s|$)/;
const FENCED_BLOCK_RE = /```(?:json)?\s*\r?\n([\s\S]*?)```/gi;
const MAX_RAW_OUTPUT_CHARS = 100_000;

export type WikiSemanticLintKind =
  | 'contradiction'
  | 'stale_claim'
  | 'missing_page'
  | 'missing_crosslink';

export interface WikiLintNudgeStatus {
  readonly ingestsSinceLastLint: number;
  readonly nudgeThreshold: number;
  readonly nudgeRecommended: boolean;
}

export interface DeterministicWikiLintResult extends LintWikiResult {
  readonly ingestsSinceLastLint: number;
  readonly nudgeThreshold: number;
  readonly nudgeRecommended: boolean;
}

export interface WikiSemanticLintFinding {
  readonly id: string;
  readonly kind: WikiSemanticLintKind;
  readonly title: string;
  readonly summary: string;
  readonly pages: readonly string[];
  readonly suggestedFix: string;
}

export interface ParseSemanticLintResult {
  readonly findings: readonly WikiSemanticLintFinding[];
  readonly parseWarning?: string;
}

export interface RunSemanticWikiLintInput {
  readonly wiki: WikiMaintenanceTarget;
  readonly hostClient: WikiMaintenanceHostClient;
  readonly issueLeases: WikiMaintenanceLeaseIssuer;
  readonly provider?: string;
  readonly model?: string;
  readonly signal?: AbortSignal;
}

export interface RunSemanticWikiLintResult {
  readonly wikiId: string;
  readonly wikiName: string;
  readonly status: 'completed' | 'failed' | 'cancelled' | 'interrupted' | 'unknown';
  readonly findings: readonly WikiSemanticLintFinding[];
  readonly usage?: WikiTokenUsage;
  readonly rawOutput?: string;
  readonly parseWarning?: string;
  readonly error?: string;
}

export interface WikiLintFixItem {
  readonly id: string;
  readonly layer: 'deterministic' | 'semantic';
  readonly code: string;
  readonly title: string;
  readonly description: string;
  readonly pages: readonly string[];
  readonly target?: string;
  readonly suggestedFix?: string;
}

export interface RunWikiLintFixInput {
  readonly jobId?: string;
  readonly wiki: WikiMaintenanceTarget;
  readonly items: readonly WikiLintFixItem[];
  readonly hostClient: WikiMaintenanceHostClient;
  readonly issueLeases: WikiMaintenanceLeaseIssuer;
  readonly provider?: string;
  readonly model?: string;
  readonly onProgress?: (event: WikiMaintenanceProgressEvent) => void;
  readonly signal?: AbortSignal;
}

export interface RunWikiLintFixResult {
  readonly wikiId: string;
  readonly wikiName: string;
  readonly status: 'completed' | 'failed' | 'cancelled' | 'interrupted' | 'unknown';
  readonly fixedItemCount: number;
  readonly snapshotId?: string;
  readonly changes: readonly WikiFileChange[];
  readonly totalAddedLines: number;
  readonly totalRemovedLines: number;
  readonly rawModified: boolean;
  readonly schemaModified: boolean;
  readonly usage?: WikiTokenUsage;
  readonly finalText?: string;
  readonly error?: string;
}

export async function countIngestsSinceLastLint(
  rootDir: string,
  options?: { readonly threshold?: number },
): Promise<WikiLintNudgeStatus> {
  const nudgeThreshold = options?.threshold ?? LINT_NUDGE_THRESHOLD;
  const logPath = path.join(path.resolve(rootDir), 'log.md');
  if (!(await pathExists(logPath))) {
    return { ingestsSinceLastLint: 0, nudgeThreshold, nudgeRecommended: false };
  }

  let content: string;
  try {
    content = await fs.readFile(logPath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { ingestsSinceLastLint: 0, nudgeThreshold, nudgeRecommended: false };
    }
    throw error;
  }

  let ingestsSinceLastLint = 0;
  for (const line of content.split(/\r?\n/)) {
    const match = line.match(LOG_HEADING_RE);
    if (!match) continue;
    const kind = (match[1] ?? '').toLowerCase();
    if (kind === 'ingest') {
      ingestsSinceLastLint += 1;
    } else if (kind === 'lint' || kind === 'organize') {
      ingestsSinceLastLint = 0;
    }
  }

  return {
    ingestsSinceLastLint,
    nudgeThreshold,
    nudgeRecommended: ingestsSinceLastLint >= nudgeThreshold,
  };
}

export async function runDeterministicWikiLint(
  rootDir: string,
  options?: LintWikiOptions & { readonly nudgeThreshold?: number },
): Promise<DeterministicWikiLintResult> {
  const [lintResult, nudge] = await Promise.all([
    lintWiki(rootDir, options),
    countIngestsSinceLastLint(rootDir, { threshold: options?.nudgeThreshold }),
  ]);

  return {
    ...lintResult,
    ...nudge,
  };
}

function normalizeSemanticKind(raw: unknown): WikiSemanticLintKind | null {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (
    normalized === 'contradiction' ||
    normalized === 'stale_claim' ||
    normalized === 'missing_page' ||
    normalized === 'missing_crosslink'
  ) {
    return normalized;
  }
  if (normalized === 'conflict' || normalized === 'inconsistency') return 'contradiction';
  if (normalized === 'stale' || normalized === 'outdated') return 'stale_claim';
  if (normalized === 'crosslink' || normalized === 'missing_link') return 'missing_crosslink';
  return null;
}

function normalizePagesList(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const cleaned = item.trim().replace(/\\/g, '/');
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    result.push(cleaned);
  }
  return result;
}

function extractCandidateJsonTexts(rawText: string): string[] {
  const trimmed = rawText.trim();
  if (!trimmed) return [];
  const candidates: string[] = [trimmed];

  for (const match of trimmed.matchAll(FENCED_BLOCK_RE)) {
    const body = (match[1] ?? '').trim();
    if (body) candidates.push(body);
  }

  const firstArr = trimmed.indexOf('[');
  const lastArr = trimmed.lastIndexOf(']');
  if (firstArr >= 0 && lastArr > firstArr) {
    candidates.push(trimmed.slice(firstArr, lastArr + 1));
  }

  const firstObj = trimmed.indexOf('{');
  const lastObj = trimmed.lastIndexOf('}');
  if (firstObj >= 0 && lastObj > firstObj) {
    candidates.push(trimmed.slice(firstObj, lastObj + 1));
  }

  return candidates;
}

function extractRawFindingArray(parsed: unknown): unknown[] | null {
  if (Array.isArray(parsed)) return parsed;
  if (parsed && typeof parsed === 'object') {
    const record = parsed as Record<string, unknown>;
    if (Array.isArray(record.findings)) return record.findings;
    if (Array.isArray(record.issues)) return record.issues;
  }
  return null;
}

function normalizeSingleFinding(entry: unknown, index: number): WikiSemanticLintFinding | null {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const obj = entry as Record<string, unknown>;
  const kind = normalizeSemanticKind(obj.kind ?? obj.category ?? obj.type);
  if (!kind) return null;

  const summary = typeof obj.summary === 'string' ? obj.summary.trim() : '';
  const rawTitle = typeof obj.title === 'string' ? obj.title.trim() : '';
  const title = rawTitle || summary.slice(0, 100);
  if (!title) return null;

  const suggestedRaw =
    typeof obj.suggestedFix === 'string'
      ? obj.suggestedFix
      : typeof obj.suggested_fix === 'string'
        ? obj.suggested_fix
        : '';
  const pages = normalizePagesList(obj.pages);

  return {
    id: `sem-${index + 1}`,
    kind,
    title,
    summary: summary || title,
    pages,
    suggestedFix: suggestedRaw.trim(),
  };
}

export function parseSemanticLintFindings(rawText: string | undefined): ParseSemanticLintResult {
  const trimmed = (rawText ?? '').trim();
  if (!trimmed) {
    return {
      findings: [],
      parseWarning: 'Semantic lint returned an empty response; no structured findings were parsed.',
    };
  }

  for (const candidate of extractCandidateJsonTexts(trimmed)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(candidate);
    } catch {
      continue;
    }
    const rawArray = extractRawFindingArray(parsed);
    if (!rawArray) continue;

    const findings: WikiSemanticLintFinding[] = [];
    for (const item of rawArray) {
      const normalized = normalizeSingleFinding(item, findings.length);
      if (normalized) findings.push(normalized);
    }
    return { findings };
  }

  return {
    findings: [],
    parseWarning:
      'Semantic lint output was not valid JSON; raw output is preserved below for manual review.',
  };
}

export function buildSemanticLintPrompt(wiki: WikiMaintenanceTarget): string {
  const resolvedRoot = path.resolve(wiki.rootDir);
  const schemaPath = path.join(resolvedRoot, 'schema.md');
  const indexPath = path.join(resolvedRoot, 'index.md');
  const wikiDir = path.join(resolvedRoot, 'wiki');
  return [
    `Perform a READ-ONLY semantic health check (Layer 2 Lint) on knowledge wiki "${wiki.name}".`,
    `Read \`${schemaPath}\` and \`${indexPath}\`, then inspect pages under \`${wikiDir}\` (and \`raw/\` or \`.wiki/extracted/\` if verifying conflicts).`,
    '',
    'Identify ONLY substantive, evidence-backed semantic issues in these 4 categories:',
    '- `contradiction`: conflicting facts, numbers, dates, or decisions across wiki pages or against raw sources.',
    '- `stale_claim`: claims superseded by newer sources or later decisions in the wiki.',
    '- `missing_page`: an important recurring topic, entity, or frontier topic that warrants its own dedicated wiki page.',
    '- `missing_crosslink`: closely related existing pages that should reference each other via bare `[[Page Title]]` wikilinks.',
    '',
    'Rules:',
    '- STRICT READ-ONLY: Do NOT create, edit, or delete any file.',
    '- Do NOT report low-level deterministic syntax issues (e.g., file formatting or frontmatter style).',
    '- Return ONLY a JSON array (or `[]` if no semantic issues are found) matching this exact shape:',
    '```json',
    '[',
    '  {',
    '    "kind": "contradiction | stale_claim | missing_page | missing_crosslink",',
    '    "title": "Short issue title",',
    '    "summary": "Concrete explanation with page/source evidence",',
    '    "pages": ["wiki/Page A.md", "wiki/Page B.md"],',
    '    "suggestedFix": "Specific minimal edit to resolve the issue"',
    '  }',
    ']',
    '```',
  ].join('\n');
}

export async function runSemanticWikiLint(
  input: RunSemanticWikiLintInput,
): Promise<RunSemanticWikiLintResult> {
  await assertWikiProviderAllowed(input.wiki, input.provider);

  const task = await runMaintenanceTask({
    wiki: input.wiki,
    kind: 'lint',
    summary: 'Semantic wiki lint inspection',
    prompt: buildSemanticLintPrompt(input.wiki),
    readOnly: true,
    captureSnapshot: false,
    client: input.hostClient,
    issueLeases: input.issueLeases,
    ...(input.provider ? { provider: input.provider } : {}),
    ...(input.model ? { model: input.model } : {}),
    ...(input.signal ? { signal: input.signal } : {}),
  });

  const rawOutput =
    task.finalText !== undefined ? task.finalText.slice(0, MAX_RAW_OUTPUT_CHARS) : undefined;
  const parsed =
    task.status === 'completed'
      ? parseSemanticLintFindings(rawOutput)
      : { findings: [] as readonly WikiSemanticLintFinding[] };

  return {
    wikiId: input.wiki.id,
    wikiName: input.wiki.name,
    status: task.status,
    findings: parsed.findings,
    ...(task.usage ? { usage: task.usage } : {}),
    ...(rawOutput !== undefined ? { rawOutput } : {}),
    ...(parsed.parseWarning ? { parseWarning: parsed.parseWarning } : {}),
    ...(task.error ? { error: task.error } : {}),
  };
}

export function buildWikiLintFixPrompt(
  wiki: WikiMaintenanceTarget,
  items: readonly WikiLintFixItem[],
): string {
  const resolvedRoot = path.resolve(wiki.rootDir);
  const schemaPath = path.join(resolvedRoot, 'schema.md');
  const indexPath = path.join(resolvedRoot, 'index.md');
  const lines = [
    `Fix the ${items.length} user-selected health check item(s) in knowledge wiki "${wiki.name}".`,
    `Follow the built-in \`wiki\` Skill (Post-batch / Lint Organize contract) and read \`${schemaPath}\` and \`${indexPath}\` first.`,
    '',
    'Selected items to fix:',
  ];

  items.forEach((item, index) => {
    lines.push(`${index + 1}. [${item.layer}:${item.code}] ${item.title}`);
    lines.push(`   - Detail: ${item.description}`);
    if (item.pages.length > 0) {
      lines.push(`   - Pages: ${item.pages.join(', ')}`);
    }
    if (item.target) {
      lines.push(`   - Target: ${item.target}`);
    }
    if (item.suggestedFix) {
      lines.push(`   - Suggested fix: ${item.suggestedFix}`);
    }
  });

  lines.push(
    '',
    'Strict Organize Fix Contract:',
    '- ONLY fix the selected items listed above; do NOT perform unrelated rewrites or reorganize unselected pages.',
    '- STRICT PRESERVATION RULE: Preserve all existing verified facts, exact numbers, units, calculation bases, conditions, effective dates, and source citations; never invent unsupported facts and never silently drop existing facts.',
    '- When reconciling a contradiction without clear source precedence, record both claims side-by-side with sources/dates rather than silently erasing one.',
    '- Use bare `[[Page Title]]` wikilinks (no paths or `.md` suffixes) and keep `index.md` synchronized for any added, renamed, or merged pages.',
    '- Never modify or delete files under `raw/`, and never edit `schema.md`. Space records `log.md` and undo snapshots automatically.',
    '- Reply with a concise summary of the applied fixes.',
  );

  return lines.join('\n');
}

export async function runWikiLintFix(
  input: RunWikiLintFixInput,
): Promise<RunWikiLintFixResult> {
  if (input.items.length === 0) {
    throw new Error('Select at least one lint item to fix.');
  }
  await assertWikiProviderAllowed(input.wiki, input.provider);

  const jobId = input.jobId ?? randomUUID();
  const itemCount = input.items.length;
  const emitProgress = (
    phase: WikiMaintenanceProgressEvent['phase'],
    extra?: Partial<WikiMaintenanceProgressEvent>,
  ): void => {
    input.onProgress?.({
      jobId,
      wikiId: input.wiki.id,
      wikiName: input.wiki.name,
      kind: 'lint',
      phase,
      currentIndex: 1,
      totalFiles: itemCount,
      completedFiles: phase === 'done' ? itemCount : 0,
      failedFiles: phase === 'failed' ? itemCount : 0,
      pagesChanged: 0,
      totalAddedLines: 0,
      totalRemovedLines: 0,
      snapshotIds: [],
      ...extra,
    });
  };

  emitProgress('organizing');

  try {
    const task = await runMaintenanceTask({
      wiki: input.wiki,
      kind: 'lint',
      summary: `Lint fix (${itemCount} item${itemCount === 1 ? '' : 's'})`,
      prompt: buildWikiLintFixPrompt(input.wiki, input.items),
      captureSnapshot: true,
      protectRawDir: true,
      client: input.hostClient,
      issueLeases: input.issueLeases,
      ...(input.provider ? { provider: input.provider } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(input.signal ? { signal: input.signal } : {}),
    });

    const changes = task.snapshot?.changes ?? [];
    const totalAddedLines = changes.reduce((sum, item) => sum + item.addedLines, 0);
    const totalRemovedLines = changes.reduce((sum, item) => sum + item.removedLines, 0);
    const finalPhase: WikiMaintenanceProgressEvent['phase'] =
      task.status === 'completed'
        ? 'done'
        : task.status === 'cancelled'
          ? 'cancelled'
          : 'failed';

    emitProgress(finalPhase, {
      pagesChanged: changes.length,
      totalAddedLines,
      totalRemovedLines,
      snapshotIds: task.snapshot ? [task.snapshot.snapshotId] : [],
      ...(task.usage ? { usage: task.usage } : {}),
      ...(task.error ? { error: task.error } : {}),
    });

    return {
      wikiId: input.wiki.id,
      wikiName: input.wiki.name,
      status: task.status,
      fixedItemCount: itemCount,
      ...(task.snapshot ? { snapshotId: task.snapshot.snapshotId } : {}),
      changes,
      totalAddedLines,
      totalRemovedLines,
      rawModified: task.snapshot?.rawModified ?? false,
      schemaModified: task.snapshot?.schemaModified ?? false,
      ...(task.usage ? { usage: task.usage } : {}),
      ...(task.finalText !== undefined ? { finalText: task.finalText } : {}),
      ...(task.error ? { error: task.error } : {}),
    };
  } catch (error) {
    emitProgress('failed', {
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}
