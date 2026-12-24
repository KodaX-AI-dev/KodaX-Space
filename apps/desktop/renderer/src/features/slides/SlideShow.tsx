import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, NotebookText, X } from 'lucide-react';
import type { SlideDeck } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { Tool } from './slideControls.js';
import { SlidePageView } from './SlidePageView.js';
import { nextShown } from './slidePages.js';

const FORWARD = new Set(['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter']);
const BACK = new Set(['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace']);
/** The controls step aside when the pointer rests. */
const REST = 2400;

/** The deck on the whole screen. Click or an arrow for the next page, Escape to leave. */
export function SlideShow({
  deck,
  from,
  onClose,
}: {
  readonly deck: SlideDeck;
  readonly from: number;
  /** Gets the page the show was on, to carry on from there. */
  readonly onClose: (index: number) => void;
}): JSX.Element {
  const { t } = useI18n();
  const [index, setIndex] = useState(from);
  const [notes, setNotes] = useState(false);
  const [awake, setAwake] = useState(true);
  const root = useRef<HTMLDivElement | null>(null);
  const rest = useRef<ReturnType<typeof setTimeout>>(undefined);
  const page = deck.pages[index]!;
  const at = useRef({ index, onClose });
  at.current = { index, onClose };
  const wake = (): void => {
    setAwake(true);
    clearTimeout(rest.current);
    rest.current = setTimeout(() => setAwake(false), REST);
  };
  useEffect(() => {
    const node = root.current!;
    node.focus();
    wake();
    let entered = false;
    // Without full screen the show still covers the window.
    node.requestFullscreen().then(
      () => {
        entered = true;
      },
      (error: unknown) => console.warn('[slides] full screen is not available', error),
    );
    const onScreen = (): void => {
      // The system's own way out of full screen ends the show too.
      if (entered && document.fullscreenElement === null) at.current.onClose(at.current.index);
    };
    document.addEventListener('fullscreenchange', onScreen);
    return () => {
      clearTimeout(rest.current);
      document.removeEventListener('fullscreenchange', onScreen);
      if (document.fullscreenElement) void document.exitFullscreen();
    };
  }, []);
  const [before, after] = [nextShown(deck, index, -1), nextShown(deck, index, 1)];
  const [first, last] = [nextShown(deck, -1, 1), nextShown(deck, deck.pages.length, -1)];
  const go = (to: number | null): void => setIndex(to ?? index);
  return createPortal(
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-label={t('slides.play')}
      tabIndex={-1}
      data-testid="slide-show"
      data-awake={awake}
      className="slide-show"
      onPointerMove={wake}
      onClick={() => (after === null ? onClose(index) : go(after))}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape') onClose(index);
        else if (FORWARD.has(event.key)) go(after);
        else if (BACK.has(event.key)) go(before);
        else if (event.key === 'Home') go(first);
        else if (event.key === 'End') go(last);
        else if (event.key.toLowerCase() === 'n') setNotes(!notes);
        else return;
        event.preventDefault();
      }}
    >
      {/* Another page is another element, so it comes in and builds up from the start. */}
      <div key={page.id} className="slide-show-page slide-arrives">
        <SlidePageView page={page} styleId={deck.style} number={index + 1} brand={deck.brand} />
      </div>
      {notes && (
        <div className="slide-show-notes" data-testid="slide-show-notes">
          {page.notes || t('slides.show.noNotes')}
        </div>
      )}
      <div
        className="slide-show-bar"
        role="toolbar"
        aria-label={t('slides.show.controls')}
        onClick={(event) => {
          event.stopPropagation();
          // The keys belong to the show, whichever button was pressed last.
          root.current?.focus();
        }}
      >
        <Tool
          label={t('slides.previous')}
          Icon={ChevronLeft}
          disabled={before === null}
          onClick={() => go(before)}
        />
        <span className="min-w-[52px] text-center text-xs tabular-nums">
          {index + 1} / {deck.pages.length}
        </span>
        <Tool
          label={t('slides.next')}
          Icon={ChevronRight}
          disabled={after === null}
          onClick={() => go(after)}
        />
        <span className="mx-1 h-4 w-px bg-white/20" aria-hidden />
        <Tool
          label={t('slides.show.notesHint')}
          text={t('slides.edit.notesLabel')}
          Icon={NotebookText}
          pressed={notes}
          onClick={() => setNotes(!notes)}
        />
        <Tool label={t('slides.show.end')} Icon={X} onClick={() => onClose(index)} />
      </div>
      <span
        className="slide-show-progress"
        style={{ width: `${((index + 1) / deck.pages.length) * 100}%` }}
        aria-hidden
      />
      <span className="sr-only" aria-live="polite">
        {t('slides.page', { page: index + 1 })}
      </span>
    </div>,
    document.body,
  );
}
