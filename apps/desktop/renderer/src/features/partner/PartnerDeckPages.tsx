import type { KeyboardEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { SlidePage } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { SlidePageView } from '../slides/SlidePageView.js';

/** The arrow keys leaf through the pages from anywhere in the dialog. */
export function turnPage(event: KeyboardEvent, turn: (step: 1 | -1) => void): void {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.stopPropagation();
  turn(event.key === 'ArrowLeft' ? -1 : 1);
}

/** A deck to leaf through: one page large, all of them in small below it. */
export function PartnerDeckPages({
  pages,
  styleId,
  brand,
  index,
  onIndex,
}: {
  readonly pages: readonly SlidePage[];
  readonly styleId: string;
  readonly brand?: string;
  readonly index: number;
  readonly onIndex: (index: number) => void;
}): JSX.Element {
  const { t } = useI18n();
  const arrow = (step: 1 | -1): JSX.Element => {
    const Icon = step === -1 ? ChevronLeft : ChevronRight;
    return (
      <button
        type="button"
        disabled={!pages[index + step]}
        onClick={() => onIndex(index + step)}
        aria-label={t(step === -1 ? 'slides.previous' : 'slides.next')}
        className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-fg-secondary hover:bg-hover-bg hover:text-fg-primary disabled:opacity-30"
      >
        <Icon className="h-5 w-5" aria-hidden />
      </button>
    );
  };
  return (
    <div className="min-w-0 flex-1">
      <div className="overflow-hidden rounded-xl shadow-lg">
        <SlidePageView page={pages[index]!} styleId={styleId} number={index + 1} brand={brand} />
      </div>
      <div className="mt-3 flex items-center justify-center gap-2 text-[13px] tabular-nums text-fg-muted">
        {arrow(-1)}
        {index + 1} / {pages.length}
        {arrow(1)}
      </div>
      <ol className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-2">
        {pages.map((page, at) => (
          <li key={page.id}>
            <button
              type="button"
              onClick={() => onIndex(at)}
              aria-label={t('slides.page', { page: at + 1 })}
              aria-current={at === index}
              className="block w-full overflow-hidden rounded ring-1 ring-border-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-border aria-[current=true]:ring-2 aria-[current=true]:ring-accent-ink"
            >
              <SlidePageView page={page} styleId={styleId} />
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}
