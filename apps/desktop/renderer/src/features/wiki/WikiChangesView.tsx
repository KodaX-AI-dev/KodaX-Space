import type {
  WikiOperationKindT,
  WikiSnapshotMetaT,
} from '@kodax-space/space-ipc-schema';
import {
  AlertTriangle,
  FileDiff,
  Loader2,
  RotateCcw,
} from 'lucide-react';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';

const KIND_LABEL_KEY: Record<WikiOperationKindT, MessageKey> = {
  ingest: 'wiki.kind.ingest',
  save: 'wiki.kind.save',
  lint: 'wiki.kind.lint',
  organize: 'wiki.kind.organize',
  undo: 'wiki.kind.undo',
  migrate: 'wiki.kind.migrate',
};

const FILE_STATUS_BADGE: Record<'added' | 'modified' | 'deleted', { label: string; cls: string }> = {
  added: { label: 'A', cls: 'bg-ok/15 text-ok' },
  modified: { label: 'M', cls: 'bg-accent-soft text-accent-ink' },
  deleted: { label: 'D', cls: 'bg-danger/15 text-danger' },
};

export interface WikiChangesViewProps {
  readonly snapshots: readonly WikiSnapshotMetaT[];
  readonly loading: boolean;
  readonly undoingId: string | null;
  readonly onUndo: (snapshot: WikiSnapshotMetaT) => void;
}

export function WikiChangesView({
  snapshots,
  loading,
  undoingId,
  onUndo,
}: WikiChangesViewProps): JSX.Element {
  const { t } = useI18n();

  if (loading && snapshots.length === 0) {
    return (
      <div
        data-testid="wiki-changes-view"
        className="flex min-h-[200px] items-center justify-center p-4 text-fg-muted"
      >
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
      </div>
    );
  }

  if (snapshots.length === 0) {
    return (
      <div data-testid="wiki-changes-view" className="min-h-0 flex-1 overflow-y-auto p-4">
        <div className="flex min-h-[200px] flex-col items-center justify-center rounded-xl border border-dashed border-border-default p-6 text-center">
          <FileDiff className="mb-2 h-6 w-6 text-fg-faint" strokeWidth={1.6} aria-hidden />
          <div className="font-medium text-fg-secondary">{t('wiki.changesEmptyTitle')}</div>
          <p className="mt-1 max-w-sm text-[11px] text-fg-muted">{t('wiki.changesEmptyBody')}</p>
        </div>
      </div>
    );
  }

  return (
    <div data-testid="wiki-changes-view" className="min-h-0 flex-1 overflow-y-auto p-3 space-y-2.5">
      {snapshots.map((snapshot) => {
        const totalAdded = snapshot.changes.reduce((sum, item) => sum + item.addedLines, 0);
        const totalRemoved = snapshot.changes.reduce((sum, item) => sum + item.removedLines, 0);
        const isUndone = Boolean(snapshot.undoneAt);
        const isUndoing = undoingId === snapshot.snapshotId;
        const usage = snapshot.usage;

        return (
          <article
            key={snapshot.snapshotId}
            data-testid={`wiki-snapshot-${snapshot.snapshotId}`}
            className="rounded-xl border border-border-default bg-surface-2 p-3 space-y-2"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded bg-surface-3 px-1.5 py-0.5 text-[10px] font-medium text-fg-secondary">
                    {t(KIND_LABEL_KEY[snapshot.kind])}
                  </span>
                  <span className="font-medium text-fg-primary break-words">
                    {snapshot.summary}
                  </span>
                  {isUndone && (
                    <span
                      data-testid={`wiki-snapshot-undone-${snapshot.snapshotId}`}
                      className="rounded border border-border-default bg-surface px-1.5 py-0.5 text-[10px] text-fg-muted"
                    >
                      {t('wiki.changesUndoneBadge')}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[10px] text-fg-muted">
                  <span className="font-mono">{snapshot.createdAt.replace('T', ' ').slice(0, 19)}</span>
                  <span>{t('wiki.changesFilesCount', { count: snapshot.changes.length })}</span>
                  <span className="font-mono text-ok">+{totalAdded}</span>
                  <span className="font-mono text-danger">-{totalRemoved}</span>
                  {usage && usage.totalTokens !== undefined && (
                    <span>
                      {t('wiki.changesUsage', {
                        total: usage.totalTokens,
                        input: usage.inputTokens ?? 0,
                        output: usage.outputTokens ?? 0,
                      })}
                    </span>
                  )}
                </div>
              </div>

              <button
                type="button"
                data-testid={`wiki-undo-${snapshot.snapshotId}`}
                disabled={isUndone || isUndoing}
                onClick={() => onUndo(snapshot)}
                className="inline-flex h-7 flex-shrink-0 items-center gap-1 rounded-md border border-border-default bg-surface px-2 text-[11px] text-fg-secondary hover:bg-hover-bg hover:text-fg-primary disabled:cursor-not-allowed disabled:opacity-40"
              >
                {isUndoing ? (
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
                ) : (
                  <RotateCcw className="h-3 w-3" strokeWidth={1.75} aria-hidden />
                )}
                <span>{isUndoing ? t('wiki.undoing') : t('wiki.undoButton')}</span>
              </button>
            </div>

            {snapshot.rawModified && (
              <div
                data-testid={`wiki-snapshot-raw-warning-${snapshot.snapshotId}`}
                className="flex items-center gap-1.5 rounded-md border border-danger/30 bg-danger/10 px-2 py-1 text-[11px] text-danger"
              >
                <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0" strokeWidth={1.75} aria-hidden />
                <span>{t('wiki.changesRawModifiedWarning')}</span>
              </div>
            )}

            {snapshot.schemaModified && (
              <div
                data-testid={`wiki-snapshot-schema-warning-${snapshot.snapshotId}`}
                className="flex items-center gap-1.5 rounded-md border border-warn/30 bg-warn/10 px-2 py-1 text-[11px] text-warn"
              >
                <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0" strokeWidth={1.75} aria-hidden />
                <span>{t('wiki.changesSchemaModifiedWarning')}</span>
              </div>
            )}

            {snapshot.autoRegisteredRaw.length > 0 && (
              <div className="rounded-md border border-border-default bg-surface px-2 py-1 text-[10px] text-fg-secondary">
                {t('wiki.changesAutoRegisteredRaw', { count: snapshot.autoRegisteredRaw.length })}
              </div>
            )}

            {snapshot.changes.length > 0 && (
              <ul className="space-y-1 border-t border-border-default/70 pt-2">
                {snapshot.changes.map((change) => {
                  const badge = FILE_STATUS_BADGE[change.status];
                  return (
                    <li
                      key={change.relPath}
                      className="flex items-center justify-between gap-2 text-[11px]"
                    >
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span
                          className={`inline-flex h-4 w-4 flex-shrink-0 items-center justify-center rounded font-mono text-[10px] font-medium ${badge.cls}`}
                        >
                          {badge.label}
                        </span>
                        <span className="truncate font-mono text-fg-secondary" title={change.relPath}>
                          {change.relPath}
                        </span>
                      </div>
                      <span className="flex-shrink-0 font-mono text-[10px]">
                        <span className="text-ok">+{change.addedLines}</span>{' '}
                        <span className="text-danger">-{change.removedLines}</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </article>
        );
      })}
    </div>
  );
}
