import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  WikiDeterministicLintResultT,
  WikiLintFixItemT,
  WikiLintFixResultT,
  WikiLintIssueCodeT,
  WikiLintIssueT,
  WikiSemanticLintFindingT,
  WikiSemanticLintKindT,
  WikiSemanticLintResultT,
} from '@kodax-space/space-ipc-schema';
import {
  AlertTriangle,
  CheckCircle2,
  Compass,
  FileDiff,
  Info,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Stethoscope,
  Wrench,
} from 'lucide-react';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';
import { useAppStore } from '../../store/appStore.js';
import { resolveConfiguredFastModel } from '../provider/fastModelSuggestion.js';

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

const CODE_LABEL_KEY: Record<WikiLintIssueCodeT, MessageKey> = {
  broken_link: 'wiki.lint.code.broken_link',
  frontier_redlink: 'wiki.lint.code.frontier_redlink',
  path_link: 'wiki.lint.code.path_link',
  orphan_page: 'wiki.lint.code.orphan_page',
  index_drift: 'wiki.lint.code.index_drift',
  index_oversized: 'wiki.lint.code.index_oversized',
  raw_integrity: 'wiki.lint.code.raw_integrity',
  reserved_name: 'wiki.lint.code.reserved_name',
};

const SEMANTIC_KIND_ORDER: readonly WikiSemanticLintKindT[] = [
  'contradiction',
  'stale_claim',
  'missing_page',
  'missing_crosslink',
];

const SEMANTIC_KIND_LABEL_KEY: Record<WikiSemanticLintKindT, MessageKey> = {
  contradiction: 'wiki.lint.kind.contradiction',
  stale_claim: 'wiki.lint.kind.stale_claim',
  missing_page: 'wiki.lint.kind.missing_page',
  missing_crosslink: 'wiki.lint.kind.missing_crosslink',
};

export function isDeterministicIssueFixable(issue: WikiLintIssueT): boolean {
  return issue.code !== 'raw_integrity' && issue.code !== 'reserved_name';
}

export function isNavigableWikiPagePath(relPath: string): boolean {
  const normalized = relPath.trim().replace(/\\/g, '/').toLowerCase();
  if (!normalized.endsWith('.md')) return false;
  return (
    normalized === 'index.md' ||
    normalized === 'schema.md' ||
    normalized === 'log.md' ||
    normalized.startsWith('wiki/')
  );
}

export function buildDeterministicFixItem(
  issue: WikiLintIssueT,
  index: number,
): WikiLintFixItemT {
  const titleSuffix = issue.target ? ` (${issue.target})` : '';
  return {
    id: `det-${index}-${issue.code}`,
    layer: 'deterministic',
    code: issue.code,
    title: `${issue.code}: ${issue.relPath}${titleSuffix}`,
    description: issue.message,
    pages: [issue.relPath],
    ...(issue.target ? { target: issue.target } : {}),
  };
}

export function buildSemanticFixItem(finding: WikiSemanticLintFindingT): WikiLintFixItemT {
  return {
    id: finding.id,
    layer: 'semantic',
    code: finding.kind,
    title: finding.title,
    description: finding.summary,
    pages: [...finding.pages],
    ...(finding.suggestedFix ? { suggestedFix: finding.suggestedFix } : {}),
  };
}

interface IndexedDeterministicIssue {
  readonly id: string;
  readonly index: number;
  readonly issue: WikiLintIssueT;
  readonly fixable: boolean;
}

export interface WikiLintViewProps {
  readonly wikiId: string;
  readonly activeProvider?: string;
  readonly onOpenPage: (relPath: string) => void;
  readonly onOpenChanges: () => void;
  readonly onWikiMutated?: () => void;
  /** Optional initial states for SSR/unit tests without Electron IPC. */
  readonly initialDeterministic?: WikiDeterministicLintResultT | null;
  readonly initialSemantic?: WikiSemanticLintResultT | null;
  readonly initialFixResult?: WikiLintFixResultT | null;
  readonly initialSelectedIds?: readonly string[];
}

export function WikiLintView({
  wikiId,
  activeProvider,
  onOpenPage,
  onOpenChanges,
  onWikiMutated,
  initialDeterministic = null,
  initialSemantic = null,
  initialFixResult = null,
  initialSelectedIds,
}: WikiLintViewProps): JSX.Element {
  const { t } = useI18n();
  const [deterministic, setDeterministic] = useState<WikiDeterministicLintResultT | null>(
    initialDeterministic,
  );
  const [detLoading, setDetLoading] = useState(false);
  const [semantic, setSemantic] = useState<WikiSemanticLintResultT | null>(initialSemantic);
  const [semanticLoading, setSemanticLoading] = useState(false);
  const [useFastModel, setUseFastModel] = useState(true);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    () => new Set(initialSelectedIds ?? []),
  );
  const [fixing, setFixing] = useState(false);
  const providers = useAppStore((s) => s.providers);
  const activeFastModel = useMemo(
    () =>
      activeProvider
        ? resolveConfiguredFastModel(providers.find((p) => p.id === activeProvider))
        : null,
    [activeProvider, providers],
  );
  const [fixResult, setFixResult] = useState<WikiLintFixResultT | null>(initialFixResult);
  const [error, setError] = useState<string | null>(null);

  const loadDeterministic = useCallback(async (targetWikiId: string): Promise<void> => {
    const bridge = window.kodaxSpace;
    if (!bridge) return;
    setDetLoading(true);
    setError(null);
    try {
      const res = await bridge.invoke('wiki.lint.deterministic', { wikiId: targetWikiId });
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      setDeterministic(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDetLoading(false);
    }
  }, []);

  useEffect(() => {
    setSemantic(initialSemantic);
    setFixResult(initialFixResult);
    setSelectedIds(new Set(initialSelectedIds ?? []));
    void loadDeterministic(wikiId);
    // Reset only when wikiId changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wikiId, loadDeterministic]);

  const indexedDetIssues = useMemo<IndexedDeterministicIssue[]>(
    () =>
      (deterministic?.issues ?? []).map((issue, index) => ({
        id: buildDeterministicFixItem(issue, index).id,
        index,
        issue,
        fixable: isDeterministicIssueFixable(issue),
      })),
    [deterministic],
  );

  const errorIssues = useMemo(
    () => indexedDetIssues.filter((entry) => entry.issue.severity === 'error'),
    [indexedDetIssues],
  );
  const warningIssues = useMemo(
    () => indexedDetIssues.filter((entry) => entry.issue.severity === 'warning'),
    [indexedDetIssues],
  );
  const frontierIssues = useMemo(
    () => indexedDetIssues.filter((entry) => entry.issue.code === 'frontier_redlink'),
    [indexedDetIssues],
  );

  const allFixItems = useMemo(() => {
    const items = new Map<string, WikiLintFixItemT>();
    for (const entry of indexedDetIssues) {
      if (entry.fixable) {
        items.set(entry.id, buildDeterministicFixItem(entry.issue, entry.index));
      }
    }
    for (const finding of semantic?.findings ?? []) {
      items.set(finding.id, buildSemanticFixItem(finding));
    }
    return items;
  }, [indexedDetIssues, semantic]);

  const selectedFixItems = useMemo(() => {
    const picked: WikiLintFixItemT[] = [];
    for (const [id, item] of allFixItems.entries()) {
      if (selectedIds.has(id)) picked.push(item);
    }
    return picked;
  }, [allFixItems, selectedIds]);

  function toggleSelection(id: string): void {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  async function handleRunSemantic(): Promise<void> {
    const bridge = window.kodaxSpace;
    if (!bridge) return;
    setSemanticLoading(true);
    setError(null);
    try {
      const semanticModel = useFastModel && activeFastModel ? activeFastModel : undefined;
      const res = await bridge.invoke('wiki.lint.semantic', {
        wikiId,
        ...(activeProvider ? { provider: activeProvider } : {}),
        ...(semanticModel ? { model: semanticModel } : {}),
      });
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      setSemantic(res.data);
      if (res.data.error) {
        setError(res.data.error);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSemanticLoading(false);
    }
  }

  async function handleFixSelected(): Promise<void> {
    const bridge = window.kodaxSpace;
    if (!bridge || selectedFixItems.length === 0) return;
    setFixing(true);
    setError(null);
    try {
      const res = await bridge.invoke('wiki.lint.fix', {
        wikiId,
        items: selectedFixItems,
        ...(activeProvider ? { provider: activeProvider } : {}),
      });
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      setFixResult(res.data);
      if (res.data.error) {
        setError(res.data.error);
      }
      setSelectedIds(new Set());
      await loadDeterministic(wikiId);
      onWikiMutated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setFixing(false);
    }
  }

  const semanticByKind = useMemo(() => {
    const map = new Map<WikiSemanticLintKindT, WikiSemanticLintFindingT[]>();
    for (const kind of SEMANTIC_KIND_ORDER) map.set(kind, []);
    for (const finding of semantic?.findings ?? []) {
      map.get(finding.kind)?.push(finding);
    }
    return map;
  }, [semantic]);

  const busy = detLoading || semanticLoading || fixing;

  return (
    <div data-testid="wiki-lint-view" className="min-h-0 flex-1 overflow-y-auto p-3 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-default bg-surface-2 px-3 py-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 font-medium text-fg-primary">
            <Stethoscope className="h-3.5 w-3.5 text-accent-ink" strokeWidth={1.75} aria-hidden />
            <span>{t('wiki.lint.title')}</span>
          </div>
          {deterministic && (
            <div className="mt-0.5 text-[11px] text-fg-muted">
              {t('wiki.lint.statsSummary', {
                pages: deterministic.pageCount,
                tokens: deterministic.indexEstimatedTokens.toLocaleString(),
              })}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {allFixItems.size > 0 && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => setSelectedIds(new Set(allFixItems.keys()))}
                className="h-7 rounded-md border border-border-default bg-surface px-2 text-[11px] text-fg-secondary hover:bg-hover-bg hover:text-fg-primary disabled:opacity-40"
              >
                {t('wiki.lint.selectAllFixable')}
              </button>
              {selectedFixItems.length > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setSelectedIds(new Set())}
                  className="h-7 rounded-md border border-border-default bg-surface px-2 text-[11px] text-fg-muted hover:bg-hover-bg hover:text-fg-primary disabled:opacity-40"
                >
                  {t('wiki.lint.clearSelection')}
                </button>
              )}
            </>
          )}
          <button
            type="button"
            data-testid="wiki-lint-recheck"
            disabled={busy}
            onClick={() => void loadDeterministic(wikiId)}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border-default bg-surface px-2 text-[11px] text-fg-secondary hover:bg-hover-bg hover:text-fg-primary disabled:opacity-40"
          >
            {detLoading ? (
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
            ) : (
              <RefreshCw className="h-3 w-3" strokeWidth={1.75} aria-hidden />
            )}
            <span>{t('wiki.lint.recheck')}</span>
          </button>
          <button
            type="button"
            data-testid="wiki-lint-fix-selected"
            disabled={busy || selectedFixItems.length === 0}
            onClick={() => void handleFixSelected()}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-accent-border bg-accent-soft px-2.5 text-[11px] font-medium text-accent-ink hover:bg-accent-soft/80 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {fixing ? (
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
            ) : (
              <Wrench className="h-3 w-3" strokeWidth={1.75} aria-hidden />
            )}
            <span>
              {fixing
                ? t('wiki.lint.fixing')
                : t('wiki.lint.fixSelected', { count: selectedFixItems.length })}
            </span>
          </button>
        </div>
      </div>

      {deterministic?.nudgeRecommended && (
        <div
          data-testid="wiki-lint-nudge-banner"
          className="flex items-center gap-2 rounded-lg border border-warn/30 bg-warn/10 px-3 py-2 text-[11px] text-warn"
        >
          <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0" strokeWidth={1.75} aria-hidden />
          <span>
            {t('wiki.lint.nudgeBanner', { count: deterministic.ingestsSinceLastLint })}
          </span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-[11px] text-danger"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" strokeWidth={1.75} aria-hidden />
          <span className="break-words">{error}</span>
        </div>
      )}

      {fixResult && (
        <FixResultBanner t={t} result={fixResult} onOpenChanges={onOpenChanges} />
      )}

      {/* Layer 1: Deterministic 6-item check */}
      <section className="rounded-xl border border-border-default bg-surface-2 p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-medium text-fg-primary">{t('wiki.lint.layer1Title')}</h3>
          {detLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-fg-muted" aria-hidden />}
        </div>

        {deterministic && indexedDetIssues.length === 0 ? (
          <div className="flex items-center gap-1.5 rounded-lg border border-ok/30 bg-ok/10 px-3 py-2 text-[11px] text-ok">
            <CheckCircle2 className="h-3.5 w-3.5 flex-shrink-0" strokeWidth={1.75} aria-hidden />
            <span>{t('wiki.lint.layer1Clean')}</span>
          </div>
        ) : (
          <div className="space-y-3">
            {errorIssues.length > 0 && (
              <DeterministicIssueGroup
                testId="wiki-lint-errors"
                title={t('wiki.lint.groupErrors', { count: errorIssues.length })}
                tone="error"
                entries={errorIssues}
                selectedIds={selectedIds}
                onToggle={toggleSelection}
                onOpenPage={onOpenPage}
                t={t}
              />
            )}

            {warningIssues.length > 0 && (
              <DeterministicIssueGroup
                testId="wiki-lint-warnings"
                title={t('wiki.lint.groupWarnings', { count: warningIssues.length })}
                tone="warning"
                entries={warningIssues}
                selectedIds={selectedIds}
                onToggle={toggleSelection}
                onOpenPage={onOpenPage}
                t={t}
              />
            )}

            {frontierIssues.length > 0 && (
              <DeterministicIssueGroup
                testId="wiki-lint-frontier"
                title={t('wiki.lint.groupFrontier', { count: frontierIssues.length })}
                hint={t('wiki.lint.frontierHint')}
                tone="info"
                entries={frontierIssues}
                selectedIds={selectedIds}
                onToggle={toggleSelection}
                onOpenPage={onOpenPage}
                t={t}
              />
            )}
          </div>
        )}
      </section>

      {/* Layer 2: On-demand LLM Semantic Lint */}
      <section className="rounded-xl border border-border-default bg-surface-2 p-3 space-y-2.5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <h3 className="flex items-center gap-1.5 font-medium text-fg-primary">
              <Sparkles className="h-3.5 w-3.5 text-accent-ink" strokeWidth={1.75} aria-hidden />
              <span>{t('wiki.lint.layer2Title')}</span>
            </h3>
            <p className="mt-0.5 text-[11px] text-fg-muted">{t('wiki.lint.layer2Desc')}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label
              className={`inline-flex items-center gap-1.5 text-[11px] ${
                activeFastModel
                  ? 'cursor-pointer text-fg-secondary'
                  : 'cursor-not-allowed text-fg-muted opacity-70'
              }`}
              title={
                activeFastModel
                  ? t('wiki.lint.useFastModel', { model: activeFastModel })
                  : t('wiki.lint.useFastModelUnavailable')
              }
            >
              <input
                type="checkbox"
                data-testid="wiki-lint-fast-model-checkbox"
                checked={Boolean(activeFastModel && useFastModel)}
                disabled={!activeFastModel || busy}
                onChange={(e) => setUseFastModel(e.currentTarget.checked)}
                className="rounded border-border-default"
              />
              <span className="max-w-[180px] truncate">
                {activeFastModel
                  ? t('wiki.lint.useFastModel', { model: activeFastModel })
                  : t('wiki.lint.useFastModelUnavailable')}
              </span>
            </label>
            <button
              type="button"
              data-testid="wiki-lint-run-semantic"
              disabled={busy}
              onClick={() => void handleRunSemantic()}
              className="inline-flex h-7 flex-shrink-0 items-center gap-1.5 rounded-md border border-accent-border bg-accent-soft px-2.5 text-[11px] font-medium text-accent-ink hover:bg-accent-soft/80 disabled:opacity-40"
            >
              {semanticLoading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : (
                <Sparkles className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
              )}
              <span>
                {semanticLoading ? t('wiki.lint.runningSemantic') : t('wiki.lint.runSemantic')}
              </span>
            </button>
          </div>
        </div>

        {!semantic ? (
          <div className="rounded-lg border border-dashed border-border-default px-3 py-3 text-center text-[11px] text-fg-muted">
            {t('wiki.lint.semanticNotRun')}
          </div>
        ) : (
          <div className="space-y-2.5">
            {semantic.usage && semantic.usage.totalTokens !== undefined && (
              <div className="text-[11px] text-fg-muted">
                {t('wiki.lint.semanticUsage', {
                  total: semantic.usage.totalTokens.toLocaleString(),
                  input: (semantic.usage.inputTokens ?? 0).toLocaleString(),
                  output: (semantic.usage.outputTokens ?? 0).toLocaleString(),
                })}
              </div>
            )}

            {semantic.parseWarning && (
              <div className="flex items-start gap-1.5 rounded-md border border-warn/30 bg-warn/10 px-2.5 py-1.5 text-[11px] text-warn">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" aria-hidden />
                <span>{semantic.parseWarning}</span>
              </div>
            )}

            {semantic.findings.length === 0 ? (
              <div className="flex items-center gap-1.5 rounded-lg border border-ok/30 bg-ok/10 px-3 py-2 text-[11px] text-ok">
                <CheckCircle2 className="h-3.5 w-3.5 flex-shrink-0" strokeWidth={1.75} aria-hidden />
                <span>{t('wiki.lint.semanticEmpty')}</span>
              </div>
            ) : (
              SEMANTIC_KIND_ORDER.map((kind) => {
                const items = semanticByKind.get(kind) ?? [];
                if (items.length === 0) return null;
                return (
                  <div
                    key={kind}
                    data-testid={`wiki-lint-semantic-${kind}`}
                    className="space-y-1.5"
                  >
                    <div className="text-[11px] font-medium text-fg-secondary">
                      {t(SEMANTIC_KIND_LABEL_KEY[kind])} ({items.length})
                    </div>
                    <ul className="space-y-1.5">
                      {items.map((finding) => {
                        const checkboxId = `wiki-lint-semantic-check-${finding.id}`;
                        return (
                          <li
                            key={finding.id}
                            className="rounded-lg border border-border-default bg-surface p-2.5 space-y-1.5"
                          >
                            <div className="flex items-start gap-2">
                              <input
                                id={checkboxId}
                                type="checkbox"
                                data-testid={`wiki-lint-select-${finding.id}`}
                                checked={selectedIds.has(finding.id)}
                                onChange={() => toggleSelection(finding.id)}
                                className="mt-0.5 cursor-pointer rounded border-border-default"
                              />
                              <div className="min-w-0 flex-1 space-y-1">
                                <label
                                  htmlFor={checkboxId}
                                  className="block cursor-pointer space-y-1"
                                >
                                  <div className="font-medium text-fg-primary">{finding.title}</div>
                                  <p className="text-[11px] leading-relaxed text-fg-secondary">
                                    {finding.summary}
                                  </p>
                                  {finding.suggestedFix && (
                                    <div className="text-[11px] text-accent-ink">
                                      {t('wiki.lint.suggestedFix', { fix: finding.suggestedFix })}
                                    </div>
                                  )}
                                </label>
                                {finding.pages.length > 0 && (
                                  <div className="flex flex-wrap gap-1 pt-0.5">
                                    {finding.pages.map((relPath) =>
                                      isNavigableWikiPagePath(relPath) ? (
                                        <button
                                          key={relPath}
                                          type="button"
                                          onClick={() => onOpenPage(relPath)}
                                          title={t('wiki.lint.openPage', { path: relPath })}
                                          className="rounded border border-border-default bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-accent-ink hover:bg-hover-bg"
                                        >
                                          {relPath}
                                        </button>
                                      ) : (
                                        <span
                                          key={relPath}
                                          className="rounded border border-border-default bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-fg-muted"
                                        >
                                          {relPath}
                                        </span>
                                      ),
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                );
              })
            )}

            {semantic.parseWarning && semantic.rawOutput && (
              <details className="rounded-lg border border-border-default bg-surface p-2 text-[11px]">
                <summary className="cursor-pointer text-fg-secondary">
                  {t('wiki.lint.semanticRawToggle')}
                </summary>
                <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap font-mono text-[10px] text-fg-muted">
                  {semantic.rawOutput}
                </pre>
              </details>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

function DeterministicIssueGroup({
  testId,
  title,
  hint,
  tone,
  entries,
  selectedIds,
  onToggle,
  onOpenPage,
  t,
}: {
  readonly testId: string;
  readonly title: string;
  readonly hint?: string;
  readonly tone: 'error' | 'warning' | 'info';
  readonly entries: readonly IndexedDeterministicIssue[];
  readonly selectedIds: ReadonlySet<string>;
  readonly onToggle: (id: string) => void;
  readonly onOpenPage: (relPath: string) => void;
  readonly t: Translate;
}): JSX.Element {
  const headerClass =
    tone === 'error' ? 'text-danger' : tone === 'warning' ? 'text-warn' : 'text-accent-ink';
  const badgeClass =
    tone === 'error'
      ? 'bg-danger/15 text-danger'
      : tone === 'warning'
        ? 'bg-warn/15 text-warn'
        : 'bg-accent-soft text-accent-ink';

  return (
    <div data-testid={testId} className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        {tone === 'error' ? (
          <ShieldAlert className={`h-3.5 w-3.5 ${headerClass}`} strokeWidth={1.75} aria-hidden />
        ) : tone === 'warning' ? (
          <AlertTriangle className={`h-3.5 w-3.5 ${headerClass}`} strokeWidth={1.75} aria-hidden />
        ) : (
          <Compass className={`h-3.5 w-3.5 ${headerClass}`} strokeWidth={1.75} aria-hidden />
        )}
        <span className={`text-[11px] font-medium ${headerClass}`}>{title}</span>
      </div>
      {hint && (
        <div className="flex items-center gap-1 text-[10px] text-fg-muted">
          <Info className="h-3 w-3 flex-shrink-0" aria-hidden />
          <span>{hint}</span>
        </div>
      )}
      <ul className="space-y-1">
        {entries.map((entry) => {
          const navigable = isNavigableWikiPagePath(entry.issue.relPath);
          const checkboxId = `wiki-lint-det-check-${entry.id}`;
          return (
            <li
              key={entry.id}
              className="flex items-start gap-2 rounded-lg border border-border-default bg-surface px-2.5 py-2"
            >
              {entry.fixable ? (
                <input
                  id={checkboxId}
                  type="checkbox"
                  data-testid={`wiki-lint-select-${entry.id}`}
                  aria-label={`${t(CODE_LABEL_KEY[entry.issue.code])}: ${entry.issue.message}`}
                  checked={selectedIds.has(entry.id)}
                  onChange={() => onToggle(entry.id)}
                  className="mt-0.5 cursor-pointer rounded border-border-default"
                />
              ) : (
                <span className="mt-0.5 inline-block h-3.5 w-3.5 flex-shrink-0" aria-hidden />
              )}
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${badgeClass}`}>
                    {t(CODE_LABEL_KEY[entry.issue.code])}
                  </span>
                  {navigable ? (
                    <button
                      type="button"
                      onClick={() => onOpenPage(entry.issue.relPath)}
                      title={t('wiki.lint.openPage', { path: entry.issue.relPath })}
                      className="truncate font-mono text-[10px] text-accent-ink underline-offset-2 hover:underline"
                    >
                      {entry.issue.relPath}
                    </button>
                  ) : (
                    <span className="truncate font-mono text-[10px] text-fg-muted">
                      {entry.issue.relPath}
                    </span>
                  )}
                </div>
                {entry.fixable ? (
                  <label
                    htmlFor={checkboxId}
                    className="block cursor-pointer text-[11px] text-fg-secondary break-words"
                  >
                    {entry.issue.message}
                  </label>
                ) : (
                  <div className="text-[11px] text-fg-secondary break-words">
                    {entry.issue.message}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function FixResultBanner({
  t,
  result,
  onOpenChanges,
}: {
  readonly t: Translate;
  readonly result: WikiLintFixResultT;
  readonly onOpenChanges: () => void;
}): JSX.Element {
  return (
    <div
      data-testid="wiki-lint-fix-result"
      className="rounded-xl border border-ok/30 bg-ok/10 p-3 space-y-1.5 text-[11px]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-medium text-ok">
          <CheckCircle2 className="h-3.5 w-3.5 flex-shrink-0" strokeWidth={1.75} aria-hidden />
          <span>{t('wiki.lint.fixSummaryTitle', { count: result.fixedItemCount })}</span>
        </div>
        <button
          type="button"
          data-testid="wiki-lint-view-changes"
          onClick={onOpenChanges}
          className="inline-flex h-6 items-center gap-1 rounded border border-border-default bg-surface px-2 text-[10px] font-medium text-fg-primary hover:bg-hover-bg"
        >
          <FileDiff className="h-3 w-3" strokeWidth={1.75} aria-hidden />
          <span>{t('wiki.lint.viewChanges')}</span>
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-fg-secondary">
        <span>
          {t('wiki.lint.fixSummaryStats', {
            pages: result.changes.length,
            added: result.totalAddedLines,
            removed: result.totalRemovedLines,
          })}
        </span>
        {result.usage && result.usage.totalTokens !== undefined && (
          <span className="text-fg-muted">
            {t('wiki.lint.fixSummaryUsage', {
              total: result.usage.totalTokens.toLocaleString(),
              input: (result.usage.inputTokens ?? 0).toLocaleString(),
              output: (result.usage.outputTokens ?? 0).toLocaleString(),
            })}
          </span>
        )}
      </div>
      {result.rawModified && (
        <div className="text-danger">{t('wiki.changesRawModifiedWarning')}</div>
      )}
      {result.schemaModified && (
        <div className="text-warn">{t('wiki.changesSchemaModifiedWarning')}</div>
      )}
    </div>
  );
}
