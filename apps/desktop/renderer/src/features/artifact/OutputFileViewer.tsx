// F151: previews one file a Session's Run created or changed. Files the viewer cannot render
// (or that are gone) keep the open and reveal actions.

import { useEffect, useState } from 'react';
import { ExternalLink, FolderOpen } from 'lucide-react';
import type { SessionOutputFileT } from '@kodax-space/space-ipc-schema';
import { FileViewer } from '../preview/FileViewer.js';
import { loadFileViewerSnapshot, openFileWithSystem, revealPath } from '../../lib/openPath.js';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { TransientArtifactSnapshot } from './transientArtifact.js';

export function OutputFileViewer({
  file,
  projectRoot,
}: {
  readonly file: SessionOutputFileT;
  readonly projectRoot: string | null;
}): JSX.Element {
  const { t } = useI18n();
  const [snapshot, setSnapshot] = useState<TransientArtifactSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSnapshot(null);
    setError(null);
    if (!projectRoot) {
      setError(t('artifact.runtimeUnavailable'));
      return;
    }
    let alive = true;
    loadFileViewerSnapshot(file.path, projectRoot)
      .then((next) => {
        if (alive) setSnapshot(next);
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setError(
          err instanceof Error && err.message.trim() ? err.message : t('common.unknownError'),
        );
      });
    return () => {
      alive = false;
    };
  }, [file.path, projectRoot, t]);

  if (snapshot) return <FileViewer snapshot={snapshot} onSnapshotChange={setSnapshot} />;
  if (!error) {
    return (
      <div className="flex flex-1 items-center justify-center text-[11px] text-fg-muted">
        {t('artifact.loading')}
      </div>
    );
  }
  return (
    <div
      className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center"
      data-testid="output-file-unavailable"
    >
      <div className="max-w-full break-all font-mono text-[11px] text-fg-secondary">
        {file.relPath}
      </div>
      <div className="max-w-[260px] text-[11px] leading-relaxed text-fg-muted">
        {t('fileViewer.cannotPreview')} {error}
      </div>
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => void openFileWithSystem(file.path, projectRoot)}
          className="inline-flex h-7 items-center gap-1 rounded px-2 text-[11px] text-fg-secondary hover:bg-surface-3 hover:text-fg-primary"
        >
          <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
          {t('preview.openWithSystem')}
        </button>
        <button
          type="button"
          onClick={() => void revealPath(file.path, projectRoot)}
          className="inline-flex h-7 items-center gap-1 rounded px-2 text-[11px] text-fg-secondary hover:bg-surface-3 hover:text-fg-primary"
        >
          <FolderOpen className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
          {t('fileActions.revealInFileManager')}
        </button>
      </div>
    </div>
  );
}
