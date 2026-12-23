import type { ReactNode } from 'react';
import { layoutSlidePage, type SlideContent } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { SlidePageView } from './SlidePageView.js';
import { SlidePopover } from './SlidePopover.js';
import { blankPages } from './templates/blank.js';

/** The kinds of page there are, each shown in the deck's own look. */
export function SlidePagePicker({
  label,
  styleId,
  button,
  buttonClass,
  onPick,
}: {
  readonly label: string;
  readonly styleId: string;
  readonly button: ReactNode;
  readonly buttonClass: string;
  readonly onPick: (content: SlideContent) => void;
}): JSX.Element {
  const { t, effectiveLocale } = useI18n();
  return (
    <SlidePopover
      label={label}
      side="right"
      testId="slide-add-page"
      className="grid w-[420px] grid-cols-3 gap-2.5"
      buttonClass={buttonClass}
      button={button}
    >
      {(close) =>
        blankPages(effectiveLocale).map((content) => (
          <button
            key={content.layout}
            type="button"
            aria-label={t(`slides.layout.${content.layout}`)}
            onClick={() => {
              close();
              onPick(content);
            }}
            className="no-ix overflow-hidden rounded-md border border-border-default text-left hover:border-accent-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-border"
          >
            <SlidePageView page={layoutSlidePage('new', content, styleId)} styleId={styleId} />
            <span className="block truncate px-1.5 py-1 text-[11px] text-fg-secondary">
              {t(`slides.layout.${content.layout}`)}
            </span>
          </button>
        ))
      }
    </SlidePopover>
  );
}
