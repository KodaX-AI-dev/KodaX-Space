// A workbook beside the conversation. In Partner the newest version is edited right there; an older
// one, or a workbook shown anywhere else, can be read.

import { useLayoutEffect, useMemo } from 'react';
import { parseBook } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { useAppStore } from '../../store/appStore.js';
import { useSurfaceStore } from '../../store/surface.js';
import { DocGuard } from '../docs/DocGuard.js';
import { openBook, restoreBook, useSheetDrafts } from './sheetDrafts.js';
import { SheetEditor } from './SheetEditor.js';
import { SheetReader } from './SheetPicture.js';

export function SheetsView({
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
  const stored = useMemo(() => parseBook(content), [content]);
  const sessionId = useAppStore((state) => state.currentSessionId);
  const inPartner = useSurfaceStore((state) => state.currentSurface === 'partner');
  const draft = useSheetDrafts((state) => (artifactId ? state.drafts[artifactId] : undefined));
  const mine = inPartner && sessionId !== null && artifactId !== undefined && version !== undefined;

  // Before it is painted, so a new version never shows the old cells first.
  useLayoutEffect(() => {
    if (mine && latest) openBook(artifactId, sessionId, version, content);
  }, [mine, latest, artifactId, sessionId, version, content]);

  if (!stored)
    return (
      <div className="flex flex-1 items-center justify-center p-4 text-center text-xs text-fg-muted">
        {t('sheets.unreadable')}
      </div>
    );
  // The editor stays through every new version, and with it what is selected.
  if (mine && latest && draft)
    return (
      <DocGuard key={artifactId}>
        <SheetEditor id={artifactId} sessionId={sessionId} />
      </DocGuard>
    );
  return (
    <div className="slides-frame sheet-frame relative" data-testid="sheet-view">
      <SheetReader book={stored} />
      {mine && !latest && draft && (
        <div className="slides-bar absolute bottom-14 left-1/2 z-10 -translate-x-1/2 gap-2.5 pl-3 text-xs text-fg-secondary">
          {t('slides.edit.oldVersion')}
          <button
            type="button"
            onClick={() => {
              restoreBook(artifactId, stored);
              onShowLatest?.();
            }}
            className="btn-accent h-7 rounded-md px-2.5"
          >
            {t('slides.edit.restore')}
          </button>
        </div>
      )}
    </div>
  );
}
