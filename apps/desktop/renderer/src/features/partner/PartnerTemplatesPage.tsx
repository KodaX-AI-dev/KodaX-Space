// Finished decks, documents and tables to start from, and the user's own logo, pictures and files beside them.

import { useMemo, useState } from 'react';
import {
  applySlideChanges,
  SLIDE_STYLES,
  slideStyle,
  type SlideStyleId,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { useBoardTemplate } from '../boards/boardTemplateChoice.js';
import { BOARD_TEMPLATES, type BoardTemplateId } from '../boards/templates/index.js';
import { useDocTemplate } from '../docs/docTemplateChoice.js';
import { DOC_TEMPLATES, type DocTemplateId } from '../docs/templates/index.js';
import { useSheetTemplate } from '../sheets/sheetTemplateChoice.js';
import { SHEET_TEMPLATES, type SheetTemplateId } from '../sheets/templates/index.js';
import { SLIDE_STYLE_LABELS } from '../slides/slideLabels.js';
import { SlidePageView } from '../slides/SlidePageView.js';
import { useSlideTemplate, type SlideTemplateChoice } from '../slides/slideTemplateChoice.js';
import {
  SLIDE_TEMPLATES,
  slideTemplateDeck,
  slideTemplateText,
  type SlideTemplateId,
} from '../slides/templates/index.js';
import { boardChoice, bookChoice, deckChoice, docChoice } from '../templates/ownTemplatePrompt.js';
import { OwnTemplateSection } from '../templates/OwnTemplateSection.js';
import { WhenNear } from '../templates/WhenNear.js';
import { PartnerAssetsPage } from './PartnerAssetsPage.js';
import { BoardTemplateCard, BoardTemplateDialog } from './PartnerBoardTemplates.js';
import { PartnerDeckPages, turnPage } from './PartnerDeckPages.js';
import { PartnerDialog } from './PartnerDialog.js';
import { DocTemplateCard, DocTemplateDialog } from './PartnerDocTemplates.js';
import { PartnerPage, PartnerPageTabs } from './PartnerPage.js';
import { SheetTemplateCard, SheetTemplateDialog } from './PartnerSheetTemplates.js';

type Tab = 'templates' | 'assets';

/** Room for a page and a third of one below it, with a gap of 2% between all of them. */
const COVER_AND_PAGES = 1 / (0.75 + 0.625 * 0.02);

/** A cover with three of its pages below, so a template is judged by more than its cover. */
function TemplatePages({ id }: { readonly id: SlideTemplateId }): JSX.Element {
  const { effectiveLocale } = useI18n();
  const { pages, style } = slideTemplateDeck(id, effectiveLocale);
  return (
    <>
      <span className="block overflow-hidden rounded-[10px]">
        <SlidePageView page={pages[0]!} styleId={style} />
      </span>
      <span className="mt-[2%] grid grid-cols-3 gap-x-[2%]">
        {pages.slice(2, 5).map((page) => (
          <span key={page.id} className="block overflow-hidden rounded-[5px]">
            <SlidePageView page={page} styleId={style} />
          </span>
        ))}
      </span>
    </>
  );
}

function TemplateCard({
  id,
  onOpen,
}: {
  readonly id: SlideTemplateId;
  readonly onOpen: () => void;
}): JSX.Element {
  const { effectiveLocale } = useI18n();
  const { name, about } = slideTemplateText(id, effectiveLocale);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="no-ix group min-w-0 text-left focus-visible:outline-none"
      data-testid="slide-template"
    >
      <span
        className="block rounded-2xl p-1.5 transition-colors group-hover:bg-surface-3 group-focus-visible:ring-2 group-focus-visible:ring-accent-border"
        aria-hidden
      >
        <WhenNear ratio={COVER_AND_PAGES}>
          <TemplatePages id={id} />
        </WhenNear>
      </span>
      <span className="mt-2 block px-1.5 text-[15px] font-semibold text-fg-primary">{name}</span>
      <span className="mt-0.5 block px-1.5 text-[13px] leading-5 text-fg-muted">{about}</span>
    </button>
  );
}

function StyleSwatches({
  style,
  onChoose,
}: {
  readonly style: SlideStyleId;
  readonly onChoose: (style: SlideStyleId) => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <div className="-ml-1 flex gap-0.5" role="group" aria-label={t('slides.changeStyle')}>
      {SLIDE_STYLES.map(({ id, background }) => (
        <button
          key={id}
          type="button"
          aria-label={t(SLIDE_STYLE_LABELS[id]!)}
          title={t(SLIDE_STYLE_LABELS[id]!)}
          aria-pressed={style === id}
          onClick={() => onChoose(id)}
          className="flex h-[30px] w-[30px] items-center justify-center rounded-full border-2 border-transparent hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-border aria-pressed:border-accent-ink"
        >
          <span
            className="h-5 w-5 rounded-full border border-black/10"
            style={{
              background: `linear-gradient(135deg, ${background} 50%, ${slideStyle(id).series[0]} 50%)`,
            }}
            aria-hidden
          />
        </button>
      ))}
    </div>
  );
}

function TemplatePreview({
  id,
  onUse,
  onClose,
}: {
  readonly id: SlideTemplateId;
  readonly onUse: (choice: SlideTemplateChoice) => void;
  readonly onClose: () => void;
}): JSX.Element {
  const { t, effectiveLocale } = useI18n();
  const text = slideTemplateText(id, effectiveLocale);
  const { name, about } = text;
  const own = slideTemplateDeck(id, effectiveLocale);
  const [style, setStyle] = useState(own.style);
  const [index, setIndex] = useState(0);
  const deck = useMemo(() => applySlideChanges(own, [{ op: 'style', style }]), [own, style]);
  const last = deck.pages.length - 1;
  const go = (step: number): void => setIndex(Math.min(last, Math.max(0, index + step)));
  return (
    <PartnerDialog
      label={name}
      testId="slide-template-preview"
      onClose={onClose}
      onKeyDown={(event) => turnPage(event, go)}
      className="max-w-[1180px]"
    >
      <div className="flex min-h-0 flex-1 gap-8 overflow-y-auto p-7">
        <PartnerDeckPages
          pages={deck.pages}
          styleId={style}
          brand={deck.brand}
          index={index}
          onIndex={setIndex}
        />
        <div className="flex w-[248px] shrink-0 flex-col">
          <h2 className="mt-9 text-2xl font-semibold tracking-tight text-fg-primary">{name}</h2>
          <p className="mt-2 text-sm leading-6 text-fg-secondary">{about}</p>
          <h3 className="mb-2 mt-7 text-[13px] text-fg-muted">{t('slides.changeStyle')}</h3>
          <StyleSwatches style={style} onChoose={setStyle} />
          <button
            type="button"
            onClick={() => onUse({ id, style, text })}
            className="btn-accent mt-8 h-11 rounded-full text-[15px] font-medium"
          >
            {t('templates.use')}
          </button>
          <p className="mt-3 text-xs leading-5 text-fg-muted">{t('templates.useHint')}</p>
        </div>
      </div>
    </PartnerDialog>
  );
}

export function PartnerTemplatesPage({
  leftSidebarOpen,
  onToggleLeftSidebar,
  onUsed,
  onStart,
}: {
  readonly leftSidebarOpen: boolean;
  readonly onToggleLeftSidebar: () => void;
  /** Something is in the composer; the page steps aside. */
  readonly onUsed: () => void;
  /** A template was chosen: a new request starts, with it attached. */
  readonly onStart: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>('templates');
  const [open, setOpen] = useState<SlideTemplateId | null>(null);
  const [paper, setPaper] = useState<DocTemplateId | null>(null);
  const choose = useSlideTemplate((state) => state.choose);
  const choosePaper = useDocTemplate((state) => state.choose);
  const [table, setTable] = useState<SheetTemplateId | null>(null);
  const chooseTable = useSheetTemplate((state) => state.choose);
  const [plane, setPlane] = useState<BoardTemplateId | null>(null);
  const choosePlane = useBoardTemplate((state) => state.choose);
  const heading = (
    <PartnerPageTabs
      label={t('templates.title')}
      tabs={[
        ['templates', t('templates.title')],
        ['assets', t('assets.title')],
      ]}
      tab={tab}
      onTab={setTab}
    />
  );
  const frame = { leftSidebarOpen, onToggleLeftSidebar, title: heading };
  if (tab === 'assets') return <PartnerAssetsPage {...frame} onUsed={onUsed} />;
  return (
    <PartnerPage {...frame} description={t('templates.description')} testId="partner-templates">
      <OwnTemplateSection
        onUse={(own) => {
          onStart();
          // One of the four takes it; the others know that it is not theirs.
          const [deck, doc, book] = [deckChoice(own), docChoice(own), bookChoice(own)];
          const board = boardChoice(own);
          if (deck) choose(deck);
          else if (doc) choosePaper(doc);
          else if (book) chooseTable(book);
          else if (board) choosePlane(board);
        }}
      />
      <h2 className="mt-12 text-[15px] font-semibold text-fg-primary">
        {t('partner.works.slides')}
      </h2>
      <div className="mt-4 grid items-start grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-x-5 gap-y-9">
        {SLIDE_TEMPLATES.map(({ id }) => (
          <TemplateCard key={id} id={id} onOpen={() => setOpen(id)} />
        ))}
      </div>
      <h2 className="mt-12 text-[15px] font-semibold text-fg-primary">
        {t('partner.works.document')}
      </h2>
      <div className="mt-4 grid items-start grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-x-6 gap-y-9">
        {DOC_TEMPLATES.map(({ id, style }) => (
          <DocTemplateCard key={id} id={id} style={style} onOpen={() => setPaper(id)} />
        ))}
      </div>
      <h2 className="mt-12 text-[15px] font-semibold text-fg-primary">
        {t('partner.works.spreadsheet')}
      </h2>
      <div className="mt-4 grid items-start grid-cols-[repeat(auto-fill,minmax(270px,1fr))] gap-x-5 gap-y-9">
        {SHEET_TEMPLATES.map(({ id, style }) => (
          <SheetTemplateCard key={id} id={id} style={style} onOpen={() => setTable(id)} />
        ))}
      </div>
      <h2 className="mt-12 text-[15px] font-semibold text-fg-primary">
        {t('partner.works.whiteboard')}
      </h2>
      <div className="mt-4 grid items-start grid-cols-[repeat(auto-fill,minmax(270px,1fr))] gap-x-5 gap-y-9">
        {BOARD_TEMPLATES.map(({ id, style }) => (
          <BoardTemplateCard key={id} id={id} style={style} onOpen={() => setPlane(id)} />
        ))}
      </div>
      {plane && (
        <BoardTemplateDialog
          first={plane}
          onClose={() => setPlane(null)}
          onUse={(choice) => {
            onStart();
            choosePlane(choice);
          }}
        />
      )}
      {table && (
        <SheetTemplateDialog
          first={table}
          onClose={() => setTable(null)}
          onUse={(choice) => {
            onStart();
            chooseTable(choice);
          }}
        />
      )}
      {paper && (
        <DocTemplateDialog
          first={paper}
          onClose={() => setPaper(null)}
          onUse={(choice) => {
            onStart();
            choosePaper(choice);
          }}
        />
      )}
      {open && (
        <TemplatePreview
          key={open}
          id={open}
          onClose={() => setOpen(null)}
          onUse={(choice) => {
            onStart();
            choose(choice);
          }}
        />
      )}
    </PartnerPage>
  );
}
