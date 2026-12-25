// Finished pages passing by one after the other, the way they come up in a show: the page in the
// middle builds up while the ones before and after it wait at its sides.

import { memo, type CSSProperties } from 'react';
import {
  layoutSlidePage,
  pageInStyle,
  slidePageOf,
  type SlidePage,
} from '@kodax-space/space-ipc-schema';
import { SlidePageView } from '../slides/SlidePageView.js';
import {
  SLIDE_TEMPLATES,
  slideTemplateDeck,
  type SlideTemplateId,
} from '../slides/templates/index.js';
import type { SharedSlideTemplate } from '../slides/slideTemplateChoice.js';
import type { OwnDeckChoice } from '../templates/ownTemplatePrompt.js';

export interface ReelFrame {
  readonly page: SlidePage;
  readonly style: string;
  readonly brand?: string;
  /** Pages of one deck follow each other; the marks below count within it. */
  readonly deck: SlideTemplateId;
  readonly at: number;
  readonly of: number;
}

/** What plays when nobody has asked for anything: pages that show what a deck can look like. */
const SHOWN: readonly (readonly [SlideTemplateId, readonly number[]])[] = [
  ['business-review', [0, 1, 2]],
  ['portfolio', [0, 1, 2]],
  ['product-launch', [0, 2, 3]],
  ['strategy', [0, 3, 5]],
  ['event-plan', [0, 1, 3]],
  ['year-review', [0, 1, 5]],
];

function framesOf(id: SlideTemplateId, locale: string, pick?: readonly number[]): ReelFrame[] {
  const deck = slideTemplateDeck(id, locale);
  const pages = pick ? pick.map((at) => deck.pages[at]!) : deck.pages;
  return pages.map((page, at) => ({
    ...{ page, at, of: pages.length, deck: id, style: deck.style },
    ...(deck.brand ? { brand: deck.brand } : {}),
  }));
}

/**
 * The user's own title comes first of a template they chose. Without one it goes through the
 * styles as a cover: no page under their title may show words and figures that are made up.
 */
export function reelFrames(
  template: Pick<SharedSlideTemplate, 'id' | 'style'> | OwnDeckChoice | null,
  topic: string | null,
  locale: string,
): readonly ReelFrame[] {
  const cover = (title: string, style: string): SlidePage =>
    layoutSlidePage('own', { layout: 'cover', title }, style);
  if (template && 'own' in template) {
    const { pages, style } = template.work;
    return pages.map((page, at) => ({
      ...{ at, of: pages.length, deck: SLIDE_TEMPLATES[0].id, style },
      page:
        at === 0 && topic !== null
          ? slidePageOf('own', { layout: 'own', from: page.id, title: topic, page }, style)
          : page,
    }));
  }
  if (template) {
    const { style } = template;
    return framesOf(template.id, locale).map((frame, at) => ({
      ...{ ...frame, style },
      page: at === 0 && topic !== null ? cover(topic, style) : pageInStyle(frame.page, style),
    }));
  }
  if (topic !== null)
    return SLIDE_TEMPLATES.map(({ id, style }, at) => ({
      ...{ page: cover(topic, style), style, deck: id, at, of: SLIDE_TEMPLATES.length },
    }));
  return SHOWN.flatMap(([id, pages]) => framesOf(id, locale, pages));
}

const Page = memo(function Page({
  frame,
  place,
}: {
  readonly frame: ReelFrame;
  readonly place: number;
}): JSX.Element {
  return (
    <div
      className={`partner-reel-page ${place === 0 ? 'slide-arrives' : ''}`}
      data-place={place}
      style={{ '--place': place } as CSSProperties}
    >
      <div className="partner-reel-drift">
        <SlidePageView page={frame.page} styleId={frame.style} brand={frame.brand} />
      </div>
    </div>
  );
});

const PLACES = [-2, -1, 0, 1, 2] as const;

export function PartnerReel({
  frames,
  beat,
  ms,
}: {
  readonly frames: readonly ReelFrame[];
  /** Counts the pages that have been on. */
  readonly beat: number;
  /** How long a page is on; null when they do not move. */
  readonly ms: number | null;
}): JSX.Element {
  const frameAt = (at: number): ReelFrame =>
    frames[((at % frames.length) + frames.length) % frames.length]!;
  const now = frameAt(beat);
  return (
    <div className="partner-reel">
      {PLACES.map((place) => (
        <Page key={beat + place} frame={frameAt(beat + place)} place={place} />
      ))}
      <div className="partner-reel-marks">
        {Array.from({ length: now.of }, (_, at) => (
          <span key={at} data-done={at < now.at}>
            {at === now.at && (
              <i key={beat} style={ms === null ? {} : { animationDuration: `${ms}ms` }} />
            )}
          </span>
        ))}
      </div>
    </div>
  );
}
