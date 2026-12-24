import type { ReactNode } from 'react';
import { layoutSlidePage, type SlideContent, type SlidePage } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { useOwnDeck } from '../templates/ownTemplates.js';
import { SlidePageView } from './SlidePageView.js';
import { SlidePopover } from './SlidePopover.js';
import { blankPages } from './templates/blank.js';

const HEAD = 'col-span-full text-xs text-fg-muted';
const CHOICE =
  'no-ix overflow-hidden rounded-md border border-border-default text-left hover:border-accent-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-border';

/**
 * The kinds of page there are, each shown in the deck's own look. A deck from a template of the
 * user's has the pages of that to choose from first.
 */
export function SlidePagePicker({
  label,
  styleId,
  template,
  button,
  buttonClass,
  onPick,
  onOwn,
}: {
  readonly label: string;
  readonly styleId: string;
  readonly template: string | undefined;
  readonly button: ReactNode;
  readonly buttonClass: string;
  readonly onPick: (content: SlideContent) => void;
  readonly onOwn: (page: SlidePage) => void;
}): JSX.Element {
  const { t, effectiveLocale } = useI18n();
  const own = useOwnDeck(template);
  return (
    <SlidePopover
      label={label}
      side="right"
      testId="slide-add-page"
      className="grid max-h-[min(560px,80vh)] w-[420px] grid-cols-3 gap-2.5 overflow-y-auto"
      buttonClass={buttonClass}
      button={button}
    >
      {(close) => (
        <>
          {own && <h3 className={HEAD}>{t('templates.own.pages')}</h3>}
          {own?.pages.map((page, at) => (
            <button
              key={page.id}
              type="button"
              aria-label={t('templates.own.page', { page: at + 1 })}
              onClick={() => {
                close();
                onOwn(page);
              }}
              className={CHOICE}
            >
              <SlidePageView page={page} styleId={own.style} />
            </button>
          ))}
          {own && <h3 className={`${HEAD} pt-1`}>{t('templates.own.otherPages')}</h3>}
          {blankPages(effectiveLocale).map((content) => (
            <button
              key={content.layout}
              type="button"
              aria-label={t(`slides.layout.${content.layout}`)}
              onClick={() => {
                close();
                onPick(content);
              }}
              className={CHOICE}
            >
              <SlidePageView page={layoutSlidePage('new', content, styleId)} styleId={styleId} />
              <span className="block truncate px-1.5 py-1 text-[11px] text-fg-secondary">
                {t(`slides.layout.${content.layout}`)}
              </span>
            </button>
          ))}
        </>
      )}
    </SlidePopover>
  );
}
