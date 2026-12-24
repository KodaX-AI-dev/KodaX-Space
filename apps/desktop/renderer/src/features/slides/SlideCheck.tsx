import { CircleCheck } from 'lucide-react';
import {
  slidePageIssues,
  type SlideDeck,
  type SlideFlaw,
  type SlideIssue,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';
import { SlideCard } from './SlideCard.js';
import { slideElementLabel } from './slideLabels.js';

const FLAWS: Readonly<Record<SlideFlaw, MessageKey>> = {
  tight: 'slides.check.tight',
  outside: 'slides.check.outside',
  overlap: 'slides.check.overlap',
  small: 'slides.check.small',
};

/** What a reader would trip over, page by page, before the deck goes out. */
export function SlideCheck({
  deck,
  working,
  onShow,
  onFix,
  onClose,
}: {
  readonly deck: SlideDeck;
  readonly working: boolean;
  readonly onShow: (page: number, issue: SlideIssue) => void;
  /** Hands the list to the agent. */
  readonly onFix: (lines: readonly string[]) => void;
  readonly onClose: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const found = deck.pages.flatMap((page, at) =>
    slidePageIssues(page).map((issue) => {
      const over = issue.over === undefined ? '' : slideElementLabel(t, issue.over);
      const name = slideElementLabel(t, issue.element);
      return {
        at,
        issue,
        where: t('slides.about', { page: at + 1, element: name }),
        what: t(FLAWS[issue.flaw], { element: over }),
      };
    }),
  );
  return (
    <SlideCard title={t('slides.check.title')} testId="slide-check" onClose={onClose}>
      {found.length === 0 ? (
        <p className="flex items-center gap-2 py-1 text-[13px] text-fg-secondary">
          <CircleCheck className="h-4 w-4 text-[#2e9e6b]" strokeWidth={1.75} aria-hidden />
          {t('slides.check.fine')}
        </p>
      ) : (
        <>
          <ul className="max-h-[300px] overflow-y-auto">
            {found.map(({ at, issue, where, what }) => (
              <li key={`${issue.page}/${issue.element}`}>
                <button
                  type="button"
                  onClick={() => onShow(at, issue)}
                  className="block w-full rounded-md px-1.5 py-1.5 text-left hover:bg-hover-bg focus-visible:bg-hover-bg focus-visible:outline-none"
                >
                  <span className="block text-[13px] text-fg-primary">{where}</span>
                  <span className="block text-xs text-fg-muted">{what}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="mt-2 flex justify-end">
            <button
              type="button"
              disabled={working}
              onClick={() => onFix(found.map(({ where, what }) => `${where}：${what}`))}
              className="btn-accent h-7 rounded-md px-2.5 text-xs disabled:opacity-40"
            >
              {t('slides.check.fix')}
            </button>
          </div>
        </>
      )}
    </SlideCard>
  );
}
