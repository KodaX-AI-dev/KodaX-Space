// A document beside the conversation. In Partner the newest version is written in right there; an
// older one, or a document shown anywhere else, can be read.

import { useLayoutEffect, useMemo } from 'react';
import { parseDoc } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { useAppStore } from '../../store/appStore.js';
import { useSurfaceStore } from '../../store/surface.js';
import { DocEditor } from './DocEditor.js';
import { DocGuard } from './DocGuard.js';
import { openDoc, restoreDoc, useDocDrafts } from './docDrafts.js';
import { DocBody } from './DocView.js';

export function DocsView({
  content,
  artifactId,
  version,
  latest = true,
  onShowLatest,
}: {
  readonly content: string;
  readonly artifactId?: string;
  readonly version?: number;
  /** False for an earlier version, which is only read. */
  readonly latest?: boolean;
  readonly onShowLatest?: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const stored = useMemo(() => parseDoc(content), [content]);
  const sessionId = useAppStore((state) => state.currentSessionId);
  const inPartner = useSurfaceStore((state) => state.currentSurface === 'partner');
  const draft = useDocDrafts((state) => (artifactId ? state.drafts[artifactId] : undefined));
  const mine = inPartner && sessionId !== null && artifactId !== undefined && version !== undefined;

  // Before it is painted, so a new version never shows the old text first.
  useLayoutEffect(() => {
    if (mine && latest) openDoc(artifactId, sessionId, version, content);
  }, [mine, latest, artifactId, sessionId, version, content]);

  if (!stored)
    return (
      <div className="flex flex-1 items-center justify-center p-4 text-center text-xs text-fg-muted">
        {t('docs.unreadable')}
      </div>
    );
  // The editor stays through every new version, and with it the caret.
  if (mine && latest && draft)
    return (
      <DocGuard key={artifactId}>
        <DocEditor id={artifactId} sessionId={sessionId} />
      </DocGuard>
    );
  return (
    <div className="slides-frame" data-testid="doc-view">
      <div className="slides-desk relative min-h-0 min-w-0 flex-1">
        <div className="doc-desk">
          <div className="doc-sheet doc-sheet--open" style={{ ['--doc-u' as string]: '1px' }}>
            <DocBody doc={stored} />
          </div>
        </div>
        {mine && !latest && draft && (
          <div className="slides-bar absolute left-3 top-3 gap-2.5 pl-3 text-xs text-fg-secondary">
            {t('slides.edit.oldVersion')}
            <button
              type="button"
              onClick={() => {
                restoreDoc(artifactId, stored);
                onShowLatest?.();
              }}
              className="btn-accent h-7 rounded-md px-2.5"
            >
              {t('slides.edit.restore')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
