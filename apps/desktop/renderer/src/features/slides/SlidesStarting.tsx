// The place of a deck that was just asked for: its cover, as far as it is known, and room for the
// pages. The deck itself takes over once the agent has made the first one.

import {
  layoutSlidePage,
  slidePageOf,
  type OwnSlideContent,
  type SlideDeck,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { useActivityState } from '../../shell/ActivitySpinner.js';
import { useAppStore } from '../../store/appStore.js';
import { SlideNotice } from './SlideNotice.js';
import { SlidePageView } from './SlidePageView.js';
import { SlideStage } from './SlideStage.js';
import type { SlideTemplateChoice } from './slideTemplateChoice.js';
import { slideTemplateText } from './templates/index.js';

const PAGES = 6;
/** The first page of a template of the user's own, with nothing on it yet but what it is about. */
const ownCover = ({ pages: [page] }: SlideDeck, title: string): OwnSlideContent => ({
  ...{ layout: 'own', from: page!.id, title, page: page! },
});

export function SlidesStarting({
  title,
  template,
}: {
  /** What it is about, when the request says so. */
  readonly title: string | null;
  readonly template: SlideTemplateChoice | null;
}): JSX.Element {
  const { t, effectiveLocale } = useI18n();
  const { isStreaming } = useActivityState();
  const asking = useAppStore((state) =>
    state.askUserQueue.some((request) => request.sessionId === state.currentSessionId),
  );
  const cover =
    template && title ? (
      <SlidePageView
        page={
          'own' in template
            ? slidePageOf('cover', ownCover(template.work, title), template.work.style)
            : layoutSlidePage('cover', { layout: 'cover', title }, template.style)
        }
        styleId={'own' in template ? template.work.style : template.style}
      />
    ) : (
      <div className={`slide-coming ${isStreaming ? 'slide-coming--now' : ''}`} />
    );
  const pages =
    template && !('own' in template)
      ? slideTemplateText(template.id, effectiveLocale).pages.length
      : PAGES;
  return (
    <div className="slides-frame h-full" data-testid="slides-starting">
      <div className="slides-rail" aria-hidden>
        <ol className="min-h-0 flex-1 space-y-2.5 overflow-hidden px-2.5 py-3">
          {Array.from({ length: pages }, (_, at) => (
            <li key={at} className="flex gap-1.5">
              <span className="w-4 shrink-0 pt-0.5 text-right text-[11px] tabular-nums text-fg-muted">
                {at + 1}
              </span>
              <span className="block min-w-0 flex-1 overflow-hidden rounded-[5px]">
                {at === 0 ? cover : <span className="slide-coming" />}
              </span>
            </li>
          ))}
        </ol>
      </div>
      <SlideStage
        zoom={null}
        over={
          <SlideNotice
            busy={isStreaming && !asking}
            text={t(
              asking ? 'slides.asking' : isStreaming ? 'slides.starting' : 'slides.notStarted',
            )}
          />
        }
      >
        <div className="slide-arrives overflow-hidden rounded-[5px] bg-surface-4 shadow-[0_10px_30px_rgb(20_28_40/0.10)]">
          {cover}
        </div>
      </SlideStage>
    </div>
  );
}
