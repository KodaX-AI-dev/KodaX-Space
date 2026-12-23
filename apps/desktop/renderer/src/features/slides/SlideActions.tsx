// What belongs to the deck as a whole, beside its tab: its history, the whole window for it, and
// taking it away as a file.

import { Check, ChevronDown, Download, History, Maximize2, Minimize2 } from 'lucide-react';
import { SLIDES_IN_THE_MAKING, type ArtifactRefT } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { HAND_EDIT, useDeckDrafts } from './deckDrafts.js';
import { useDeckExpanded } from './deckExpanded.js';
import { SlidePopover } from './SlidePopover.js';

export function SlideActions({
  artifact,
  version,
  onVersion,
  onSave,
}: {
  readonly artifact: ArtifactRefT;
  /** Undefined while the newest is followed. */
  readonly version: number | undefined;
  readonly onVersion: (version: number | undefined) => void;
  readonly onSave: (pdf: boolean) => void;
}): JSX.Element {
  const { t, effectiveLocale } = useI18n();
  const { expanded, setExpanded } = useDeckExpanded();
  const planning = useDeckDrafts((state) => state.drafts[artifact.id]?.deck.planning);
  const shown = version ?? artifact.currentVersion;
  const time = new Intl.DateTimeFormat(effectiveLocale, {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  // While it was being made every page was a version; only the finished one is worth going back to.
  const versions = artifact.versions.filter(
    (item) => item.v === artifact.currentVersion || item.summary !== SLIDES_IN_THE_MAKING,
  );
  const numberOf = (v: number): number => versions.filter((item) => item.v <= v).length || 1;
  const Expand = expanded ? Minimize2 : Maximize2;
  // An outline is not a file to take away yet.
  if (planning) return <></>;
  return (
    <div className="flex items-center gap-1">
      <SlidePopover
        label={t('slides.history.title')}
        testId="slide-history"
        className="max-h-[420px] w-[264px] overflow-y-auto !p-1.5"
        button={
          <>
            <History className="h-4 w-4" strokeWidth={1.75} aria-hidden />
            <span className="slide-tool-text">
              {t('slides.history.version', { version: numberOf(shown) })}
            </span>
          </>
        }
      >
        {(close) =>
          [...versions].reverse().map((item) => {
            const newest = item.v === artifact.currentVersion;
            return (
              <button
                key={item.v}
                type="button"
                aria-pressed={item.v === shown}
                onClick={() => {
                  close();
                  // The newest is followed, so that an edit does not leave the view behind.
                  onVersion(newest ? undefined : item.v);
                }}
                className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-hover-bg"
              >
                <Check
                  className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${item.v === shown ? 'text-accent-ink' : 'invisible'}`}
                  aria-hidden
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] text-fg-primary">
                    {t('slides.history.version', { version: numberOf(item.v) })}
                    {newest && ` · ${t('slides.history.now')}`}
                  </span>
                  <span className="block truncate text-xs text-fg-muted">
                    {time.format(item.createdAt)} ·{' '}
                    {t(
                      item.summary === HAND_EDIT
                        ? 'slides.history.byHand'
                        : item === versions[0]
                          ? 'slides.history.first'
                          : 'slides.history.byAgent',
                    )}
                  </span>
                </span>
              </button>
            );
          })
        }
      </SlidePopover>
      <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        aria-pressed={expanded}
        className="slide-tool"
        title={t(expanded ? 'slides.collapse' : 'slides.expandHint')}
        aria-label={t(expanded ? 'slides.collapse' : 'slides.expand')}
        data-testid="slide-expand"
      >
        <Expand className="h-4 w-4" strokeWidth={1.75} aria-hidden />
        <span className="slide-tool-text">{t(expanded ? 'slides.collapse' : 'slides.expand')}</span>
      </button>
      <SlidePopover
        label={t('slides.export.title')}
        testId="slide-export"
        className="w-[230px] !p-1.5"
        buttonClass="btn-accent ml-1 inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full pl-3.5 pr-2.5 text-[13px]"
        button={
          <>
            <Download className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
            {t('slides.export.title')}
            <ChevronDown className="h-3.5 w-3.5 opacity-70" aria-hidden />
          </>
        }
      >
        {(close) =>
          (
            [
              [false, 'slides.export.pptx', 'slides.export.pptxHint'],
              [true, 'slides.export.pdf', 'slides.export.pdfHint'],
            ] as const
          ).map(([pdf, label, hint]) => (
            <button
              key={label}
              type="button"
              onClick={() => {
                close();
                onSave(pdf);
              }}
              className="block w-full rounded-md px-2.5 py-1.5 text-left hover:bg-hover-bg"
            >
              <span className="block text-[13px] text-fg-primary">{t(label)}</span>
              <span className="block text-xs text-fg-muted">{t(hint)}</span>
            </button>
          ))
        }
      </SlidePopover>
    </div>
  );
}
