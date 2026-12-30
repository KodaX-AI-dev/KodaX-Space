import { useRef } from 'react';
import type {
  WikiIngestEstimateT,
  WikiMaintenanceProgressT,
} from '@kodax-space/space-ipc-schema';
import {
  AlertTriangle,
  CheckCircle2,
  FileDiff,
  FileText,
  Loader2,
  Sparkles,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { useI18n } from '../../i18n/I18nProvider.js';
import { useModalFocusTrap } from '../../lib/uiInteraction.js';
import { formatBytesCompact } from './wikiReaderModel.js';

function formatTokens(value: number): string {
  return value.toLocaleString('en-US');
}

export function extractDroppedFilePaths(dataTransfer: DataTransfer): string[] {
  const bridge = window.kodaxSpace;
  if (!bridge) return [];
  const files = Array.from(dataTransfer.files ?? []);
  const paths: string[] = [];
  const seen = new Set<string>();
  for (const file of files) {
    const resolved = bridge.getPathForFile(file);
    if (resolved && !seen.has(resolved)) {
      seen.add(resolved);
      paths.push(resolved);
    }
  }
  return paths;
}

export interface WikiIngestModalProps {
  readonly estimate: WikiIngestEstimateT;
  readonly runOrganize: boolean;
  readonly reingestAsNewVersion: boolean;
  readonly submitting: boolean;
  readonly fastModel?: string | null;
  readonly useFastModel?: boolean;
  readonly onToggleOrganize: (checked: boolean) => void;
  readonly onToggleFastModel?: (checked: boolean) => void;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

export function WikiIngestModal({
  estimate,
  runOrganize,
  reingestAsNewVersion,
  submitting,
  fastModel = null,
  useFastModel = false,
  onToggleOrganize,
  onToggleFastModel,
  onConfirm,
  onCancel,
}: WikiIngestModalProps): JSX.Element {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalFocusTrap({
    active: true,
    containerRef: dialogRef,
    onEscape: submitting ? undefined : onCancel,
  });
  const validFiles = estimate.files.filter(
    (file) => !file.error && !file.unsupportedBinary && !file.unchanged,
  );
  const hasUnchangedFiles = estimate.files.some((file) => file.unchanged);
  const allFilesUnchanged =
    validFiles.length === 0 &&
    hasUnchangedFiles &&
    estimate.files.every((file) => file.unchanged);
  const totalEstimatedTokens =
    validFiles.length === 0
      ? 0
      : estimate.ingestEstimatedTotalTokens +
        (runOrganize ? estimate.organizeEstimatedTotalTokens : 0);

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      data-testid="wiki-ingest-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wiki-ingest-modal-title"
      onMouseDown={(event) => {
        if (!submitting && event.target === event.currentTarget) onCancel();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
    >
      <div className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-xl border border-border-default bg-surface shadow-xl">
        <header className="flex items-start justify-between gap-2 border-b border-border-default px-4 py-3">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <Upload className="h-4 w-4 flex-shrink-0 text-accent-ink" strokeWidth={1.75} aria-hidden />
              <h2
                id="wiki-ingest-modal-title"
                className="truncate text-sm font-medium text-fg-primary"
              >
                {t('wiki.ingest.modalTitle', { name: estimate.wikiName })}
              </h2>
            </div>
            <p className="mt-0.5 text-[11px] text-fg-muted">{t('wiki.ingest.modalSubtitle')}</p>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            aria-label={t('common.cancel')}
            className="inline-flex h-6 w-6 flex-shrink-0 items-center justify-center rounded text-fg-muted hover:bg-hover-bg hover:text-fg-primary disabled:opacity-40"
          >
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3 text-xs">
          <div className="text-[11px] font-medium text-fg-secondary">
            {t('wiki.ingest.filesCount', {
              count: estimate.files.length,
              size: formatBytesCompact(estimate.totalBytes),
            })}
          </div>

          <ul className="max-h-52 space-y-1.5 overflow-y-auto rounded-lg border border-border-default bg-surface-2 p-2">
            {estimate.files.map((file) => {
              const hasProblem = Boolean(file.error || file.unsupportedBinary || file.unchanged);
              return (
                <li
                  key={file.filePath}
                  className="rounded-md border border-border-default/60 bg-surface px-2.5 py-1.5 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <FileText
                        className="h-3.5 w-3.5 flex-shrink-0 text-fg-muted"
                        strokeWidth={1.75}
                        aria-hidden
                      />
                      <span
                        className="truncate font-medium text-fg-primary"
                        title={file.filePath}
                      >
                        {file.fileName}
                      </span>
                      {file.binaryFormat && (
                        <span className="rounded bg-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-accent-ink">
                          {t('wiki.ingest.binaryBadge', { format: file.binaryFormat })}
                        </span>
                      )}
                      {!file.binaryFormat && file.needsChunking && (
                        <span className="rounded bg-surface-3 px-1.5 py-0.5 text-[10px] text-fg-secondary">
                          {t('wiki.ingest.chunkedBadge')}
                        </span>
                      )}
                      {file.unsupportedBinary && (
                        <span className="rounded bg-danger/15 px-1.5 py-0.5 text-[10px] text-danger">
                          {t('wiki.ingest.unsupportedBadge')}
                        </span>
                      )}
                      {file.unchanged && (
                        <span
                          data-testid="wiki-ingest-unchanged-badge"
                          className="rounded bg-surface-3 px-1.5 py-0.5 text-[10px] text-fg-secondary"
                        >
                          {t('wiki.ingest.unchangedBadge')}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-shrink-0 items-center gap-2 font-mono text-[10px] text-fg-muted">
                      <span>{formatBytesCompact(file.bytes)}</span>
                      {!hasProblem && (
                        <span>
                          {t('wiki.ingest.fileTokens', {
                            tokens: formatTokens(file.estimatedTotalTokens),
                          })}
                        </span>
                      )}
                    </div>
                  </div>
                  {file.unchanged && (
                    <div className="text-[10px] text-fg-muted">
                      {t('wiki.ingest.unchangedHint', {
                        path: file.existingRawRelPath ?? `raw/${file.fileName}`,
                      })}
                    </div>
                  )}
                  {file.error && (
                    <div className="text-[10px] text-danger">{file.error}</div>
                  )}
                  {file.reservedNameWarning && (
                    <div className="flex items-center gap-1 text-[10px] text-warn">
                      <AlertTriangle className="h-3 w-3 flex-shrink-0" aria-hidden />
                      <span>{file.reservedNameWarning}</span>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          {reingestAsNewVersion && (
            <div
              data-testid="wiki-ingest-reingest-note"
              className="flex items-center gap-1.5 rounded-md border border-accent-border/60 bg-accent-soft/40 px-2.5 py-1.5 text-[11px] text-accent-ink"
            >
              <Sparkles className="h-3.5 w-3.5 flex-shrink-0" aria-hidden />
              <span>{t('wiki.ingest.reingestNote')}</span>
            </div>
          )}

          <div className="rounded-lg border border-border-default bg-surface-2 p-2.5 space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-fg-secondary">{t('wiki.ingest.ingestEstimateLabel')}</span>
              <span className="font-mono text-fg-primary">
                {t('wiki.ingest.ingestEstimateDetail', {
                  total: formatTokens(estimate.ingestEstimatedTotalTokens),
                  input: formatTokens(estimate.ingestEstimatedInputTokens),
                  output: formatTokens(estimate.ingestEstimatedOutputTokens),
                })}
              </span>
            </div>

            <label className="flex cursor-pointer items-start gap-2 border-t border-border-default/70 pt-2">
              <input
                type="checkbox"
                data-testid="wiki-ingest-organize-checkbox"
                checked={runOrganize}
                onChange={(event) => onToggleOrganize(event.currentTarget.checked)}
                className="mt-0.5 rounded border-border-default"
              />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-fg-primary">
                  <span>{t('wiki.ingest.organizeCheckbox')}</span>
                  {estimate.organizeRecommended && (
                    <span className="rounded bg-accent-soft px-1.5 py-0.5 text-[10px] text-accent-ink">
                      {t('wiki.ingest.organizeRecommended')}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-[10px] leading-relaxed text-fg-muted">
                  {t('wiki.ingest.organizeDesc', {
                    tokens: formatTokens(estimate.organizeEstimatedTotalTokens),
                  })}
                </p>
              </div>
            </label>

            {onToggleFastModel && (
              <label
                className={`flex items-start gap-2 border-t border-border-default/70 pt-2 ${
                  fastModel ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'
                }`}
              >
                <input
                  type="checkbox"
                  data-testid="wiki-ingest-fast-model-checkbox"
                  checked={Boolean(fastModel && useFastModel)}
                  disabled={!fastModel || submitting}
                  onChange={(event) => onToggleFastModel(event.currentTarget.checked)}
                  className="mt-0.5 rounded border-border-default"
                />
                <span className="min-w-0 flex-1 text-[11px] text-fg-primary">
                  {fastModel
                    ? t('wiki.ingest.useFastModel', { model: fastModel })
                    : t('wiki.ingest.useFastModelUnavailable')}
                </span>
              </label>
            )}

            <div className="flex items-center justify-between border-t border-border-default/70 pt-2 text-xs font-medium">
              <span className="text-fg-primary">{t('wiki.ingest.totalEstimateLabel')}</span>
              <span className="font-mono text-accent-ink">
                {t('wiki.ingest.totalEstimateValue', {
                  total: formatTokens(totalEstimatedTokens),
                })}
              </span>
            </div>
          </div>

          {validFiles.length === 0 && (
            <div
              data-testid={allFilesUnchanged ? 'wiki-ingest-all-unchanged' : undefined}
              className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[11px] ${
                allFilesUnchanged
                  ? 'border-border-default bg-surface-2 text-fg-secondary'
                  : 'border-danger/30 bg-danger/10 text-danger'
              }`}
            >
              {allFilesUnchanged ? (
                <CheckCircle2 className="h-3.5 w-3.5 flex-shrink-0 text-ok" aria-hidden />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0" aria-hidden />
              )}
              <span>
                {allFilesUnchanged
                  ? t('wiki.ingest.allUnchangedFiles')
                  : t('wiki.ingest.noValidFiles')}
              </span>
            </div>
          )}
        </div>

        <footer className="flex items-center justify-end gap-2 border-t border-border-default px-4 py-2.5">
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            className="h-7 rounded-md border border-border-default px-3 text-[11px] text-fg-secondary hover:bg-hover-bg disabled:opacity-40"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            data-testid="wiki-ingest-confirm"
            disabled={submitting || validFiles.length === 0}
            onClick={onConfirm}
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-accent-border bg-accent-soft px-3 text-[11px] font-medium text-accent-ink hover:bg-accent-soft/80 disabled:opacity-40"
          >
            {submitting && <Loader2 className="h-3 w-3 animate-spin" aria-hidden />}
            {submitting
              ? t('wiki.ingest.starting')
              : t('wiki.ingest.confirmButton', { count: validFiles.length })}
          </button>
        </footer>
      </div>
    </div>
  );
}

export interface WikiMaintenanceBannerProps {
  readonly progress: WikiMaintenanceProgressT;
  readonly onCancel: () => void;
  readonly onOpenChanges: (wikiId: string) => void;
  readonly onDismiss: () => void;
}

export function WikiMaintenanceBanner({
  progress,
  onCancel,
  onOpenChanges,
  onDismiss,
}: WikiMaintenanceBannerProps): JSX.Element {
  const { t } = useI18n();
  const isRunning =
    progress.phase === 'extracting' ||
    progress.phase === 'ingesting' ||
    progress.phase === 'organizing';

  if (isRunning) {
    const total = Math.max(1, progress.totalFiles);
    const current = Math.min(total, progress.currentIndex + 1);
    const percent =
      progress.phase === 'organizing'
        ? 95
        : Math.min(92, Math.max(8, Math.round((progress.completedFiles / total) * 100)));

    const phaseText =
      progress.phase === 'organizing'
        ? t('wiki.ingest.phase.organizing', { total: progress.totalFiles })
        : progress.phase === 'extracting'
          ? t('wiki.ingest.phase.extracting', {
              current,
              total: progress.totalFiles,
              file: progress.currentFileName ?? '',
            })
          : t('wiki.ingest.phase.ingesting', {
              current,
              total: progress.totalFiles,
              file: progress.currentFileName ?? '',
            });

    return (
      <div
        data-testid="wiki-ingest-progress"
        role="status"
        className="flex-shrink-0 border-b border-accent-border/50 bg-accent-soft/35 px-3 py-2 space-y-1.5 text-[11px]"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5 text-fg-primary">
            <Loader2 className="h-3.5 w-3.5 flex-shrink-0 animate-spin text-accent-ink" aria-hidden />
            <span className="truncate font-medium">{progress.wikiName}</span>
            <span className="truncate text-fg-secondary">{phaseText}</span>
          </div>
          <button
            type="button"
            data-testid="wiki-ingest-cancel"
            onClick={onCancel}
            className="inline-flex h-6 flex-shrink-0 items-center gap-1 rounded border border-border-default bg-surface px-2 text-[10px] text-fg-secondary hover:bg-hover-bg hover:text-danger"
          >
            <X className="h-3 w-3" aria-hidden />
            {t('wiki.ingest.cancelButton')}
          </button>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-3">
          <div
            className="h-full rounded-full bg-accent-ink transition-all duration-300"
            style={{ width: `${percent}%` }}
          />
        </div>
      </div>
    );
  }

  const isFailed = progress.phase === 'failed';
  const isCancelled = progress.phase === 'cancelled';
  const title = isFailed
    ? t('wiki.ingest.summaryFailed', { name: progress.wikiName })
    : isCancelled
      ? t('wiki.ingest.summaryCancelled', { name: progress.wikiName })
      : t('wiki.ingest.summaryDone', { name: progress.wikiName });

  return (
    <div
      data-testid="wiki-ingest-summary"
      role="status"
      className={`flex-shrink-0 border-b px-3 py-2 text-[11px] ${
        isFailed
          ? 'border-danger/30 bg-danger/10 text-danger'
          : isCancelled
            ? 'border-warn/30 bg-warn/10 text-warn'
            : 'border-ok/30 bg-ok/10 text-fg-primary'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-1.5">
          {isFailed ? (
            <XCircle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-danger" aria-hidden />
          ) : isCancelled ? (
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-warn" aria-hidden />
          ) : (
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-ok" aria-hidden />
          )}
          <div className="min-w-0 space-y-0.5">
            <div className="font-medium">{title}</div>
            <div className="text-[10px] text-fg-secondary">
              {t('wiki.ingest.summaryMetrics', {
                completed: progress.completedFiles,
                total: progress.totalFiles,
                pages: progress.pagesChanged,
                added: progress.totalAddedLines,
                removed: progress.totalRemovedLines,
              })}
              {(progress.skippedFiles ?? 0) > 0 && (
                <span>
                  {' · '}
                  {t('wiki.ingest.summarySkipped', { skipped: progress.skippedFiles ?? 0 })}
                </span>
              )}
            </div>
            {progress.usage?.totalTokens !== undefined && (
              <div className="font-mono text-[10px] text-fg-muted">
                {t('wiki.ingest.summaryUsage', {
                  total: formatTokens(progress.usage.totalTokens),
                  input: formatTokens(progress.usage.inputTokens ?? 0),
                  output: formatTokens(progress.usage.outputTokens ?? 0),
                })}
              </div>
            )}
            {progress.error && (
              <div className="break-words text-[10px] text-danger">{progress.error}</div>
            )}
          </div>
        </div>
        <div className="flex flex-shrink-0 items-center gap-1.5">
          {progress.snapshotIds.length > 0 && (
            <button
              type="button"
              data-testid="wiki-ingest-open-changes"
              onClick={() => onOpenChanges(progress.wikiId)}
              className="inline-flex h-6 items-center gap-1 rounded border border-border-default bg-surface px-2 text-[10px] font-medium text-fg-primary hover:bg-hover-bg"
            >
              <FileDiff className="h-3 w-3" aria-hidden />
              {t('wiki.ingest.openChanges')}
            </button>
          )}
          <button
            type="button"
            onClick={onDismiss}
            aria-label={t('wiki.dismissNotice')}
            className="inline-flex h-6 w-6 items-center justify-center rounded text-fg-muted hover:bg-hover-bg hover:text-fg-primary"
          >
            <X className="h-3 w-3" aria-hidden />
          </button>
        </div>
      </div>
    </div>
  );
}
