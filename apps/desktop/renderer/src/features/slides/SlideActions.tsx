// What belongs to a deck, a document or a workbook as a whole, beside its tab: its history, the whole window
// for it, and taking it away as a file.

import { Check, ChevronDown, Download, History, Maximize2, Minimize2 } from 'lucide-react';
import { SLIDES_IN_THE_MAKING, type ArtifactRefT } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';
import { useDocDrafts } from '../docs/docDrafts.js';
import { setDocHeader } from '../docs/docHeader.js';
import { smoothly } from '../docs/docMotion.js';
import { useSheetDrafts } from '../sheets/sheetDrafts.js';
import { HAND_EDIT, useDeckDrafts } from './deckDrafts.js';
import { useDeckExpanded } from './deckExpanded.js';
import { keepAsTemplate } from '../templates/keepAsTemplate.js';
import { SlidePopover } from './SlidePopover.js';

type SaveAs = 'pdf' | 'markdown' | 'csv';
type File = readonly [as: SaveAs | undefined, label: MessageKey, hint: MessageKey];
const DECK_FILES: readonly File[] = [
  [undefined, 'slides.export.pptx', 'slides.export.pptxHint'],
  ['pdf', 'slides.export.pdf', 'slides.export.pdfHint'],
];
const DOC_FILES: readonly File[] = [
  [undefined, 'docs.export.docx', 'docs.export.docxHint'],
  ['pdf', 'slides.export.pdf', 'docs.export.pdfHint'],
  ['markdown', 'docs.export.md', 'docs.export.mdHint'],
];
const SHEET_FILES: readonly File[] = [
  [undefined, 'sheets.export.xlsx', 'sheets.export.xlsxHint'],
  ['csv', 'sheets.export.csv', 'sheets.export.csvHint'],
];

const BOARD_FILES: readonly File[] = [
  [undefined, 'boards.export.png', 'boards.export.pngHint'],
  ['pdf', 'slides.export.pdf', 'boards.export.pdfHint'],
];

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
  /** Without a word for it, as the file it is edited further in: PPTX, Word or Excel. */
  readonly onSave: (as?: SaveAs) => void;
}): JSX.Element {
  const { t, effectiveLocale } = useI18n();
  const { expanded, setExpanded } = useDeckExpanded();
  const deckPlanned = useDeckDrafts((state) => state.drafts[artifact.id]?.deck.planning);
  const docPlanned = useDocDrafts((state) => state.drafts[artifact.id]?.doc.planning);
  const sheetPlanned = useSheetDrafts((state) => state.drafts[artifact.id]?.book.planning);
  const isSheet = artifact.kind === 'sheet';
  const isDoc = artifact.kind === 'doc';
  const isBoard = artifact.kind === 'board';
  const files = isBoard ? BOARD_FILES : isSheet ? SHEET_FILES : isDoc ? DOC_FILES : DECK_FILES;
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
  const ownTools = <span ref={setDocHeader} className="flex items-center gap-0.5" />;
  if (deckPlanned || docPlanned || sheetPlanned) return ownTools;
  return (
    <div className="flex items-center gap-1">
      {/* What the editor has for the work as a whole. */}
      {ownTools}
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
        onClick={() => smoothly(() => setExpanded(!expanded))}
        aria-pressed={expanded}
        className="slide-tool"
        title={t(
          expanded
            ? 'slides.collapse'
            : isSheet
              ? 'sheets.expandHint'
              : isDoc
                ? 'docs.expandHint'
                : isBoard
                  ? 'boards.expandHint'
                  : 'slides.expandHint',
        )}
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
        {(close) => (
          <>
            {files.map(([as, label, hint]) => (
              <button
                key={label}
                type="button"
                onClick={() => {
                  close();
                  onSave(as);
                }}
                className="block w-full rounded-md px-2.5 py-1.5 text-left hover:bg-hover-bg"
              >
                <span className="block text-[13px] text-fg-primary">{t(label)}</span>
                <span className="block text-xs text-fg-muted">{t(hint)}</span>
              </button>
            ))}
            <div className="mx-2 my-1 h-px bg-border-default" />
            <button
              type="button"
              onClick={() => {
                close();
                void keepAsTemplate(artifact.id);
              }}
              className="block w-full rounded-md px-2.5 py-1.5 text-left hover:bg-hover-bg"
            >
              <span className="block text-[13px] text-fg-primary">{t('templates.own.save')}</span>
              <span className="block text-xs text-fg-muted">{t('templates.own.saveHint')}</span>
            </button>
          </>
        )}
      </SlidePopover>
    </div>
  );
}
