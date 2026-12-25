// Between asking for a deck and the agent making it: choosing what it will look like, on covers
// that already carry what was asked for.

import { useMemo, useState } from 'react';
import { useI18n } from '../../i18n/I18nProvider.js';
import { SlidePageView } from '../slides/SlidePageView.js';
import type { SlideTemplateChoice } from '../slides/slideTemplateChoice.js';
import {
  SLIDE_TEMPLATES,
  slideTemplateText,
  type SlideTemplateId,
} from '../slides/templates/index.js';
import { deckChoice, type OwnDeckChoice } from '../templates/ownTemplatePrompt.js';
import type { OwnTemplate } from '../templates/ownTemplates.js';
import { OwnTemplateTiles } from '../templates/OwnTemplateTiles.js';
import { WhenNear } from '../templates/WhenNear.js';
import { draftTopic } from './homeTopic.js';
import { PartnerDeckPages, turnPage } from './PartnerDeckPages.js';
import { PartnerDialog } from './PartnerDialog.js';
import { styledPages } from './styledPages.js';

/** The cover of a template, with what was asked for on it. */
function Cover({
  template,
  topic,
}: {
  readonly template: (typeof SLIDE_TEMPLATES)[number];
  readonly topic: string | null;
}): JSX.Element {
  const { effectiveLocale } = useI18n();
  const cover = useMemo(
    () => styledPages(template, topic, effectiveLocale)[0]!,
    [template, topic, effectiveLocale],
  );
  return <SlidePageView page={cover} styleId={template.style} />;
}

export function PartnerTemplatePicker({
  request,
  first,
  named = null,
  onStart,
  onClose,
}: {
  readonly request: string;
  /** The one the request was written for, when it is an example of ours. */
  readonly first?: SlideTemplateId;
  /** A template of the user's own, picked to begin with. */
  readonly named?: OwnTemplate | null;
  /** Null leaves the look to the agent. */
  readonly onStart: (template: SlideTemplateChoice | null) => void;
  readonly onClose: () => void;
}): JSX.Element {
  const { t, effectiveLocale } = useI18n();
  const [id, setId] = useState<SlideTemplateId>(first ?? SLIDE_TEMPLATES[0].id);
  const [index, setIndex] = useState(0);
  const [own, setOwn] = useState<OwnDeckChoice | null>(named && deckChoice(named));
  const topic = draftTopic(request);
  const template = SLIDE_TEMPLATES.find((one) => one.id === id)!;
  const shared = useMemo(
    () => styledPages(template, topic, effectiveLocale),
    [template, topic, effectiveLocale],
  );
  const pages = own ? own.work.pages : shared;
  return (
    <PartnerDialog
      label={t('templates.pick')}
      testId="slide-template-picker"
      onClose={onClose}
      onKeyDown={(event) =>
        turnPage(event, (step) => setIndex(Math.min(pages.length - 1, Math.max(0, index + step))))
      }
      className="max-w-[1180px]"
    >
      {/* Only the pages and the covers scroll: what was asked for and the way on stay in sight. */}
      <div className="flex min-h-0 flex-1 gap-4">
        <div className="flex min-w-0 flex-1 overflow-y-auto py-7 pl-7 pr-3">
          <PartnerDeckPages
            pages={pages}
            styleId={own ? own.work.style : template.style}
            brand={own ? own.work.brand : slideTemplateText(id, effectiveLocale).brand}
            index={index}
            onIndex={setIndex}
          />
        </div>
        <div className="flex min-h-0 w-[364px] shrink-0 flex-col py-7 pr-7">
          <h2 className="pr-12 text-xl font-semibold tracking-tight text-fg-primary">
            {t('templates.pick')}
          </h2>
          <p className="mt-1.5 truncate pr-12 text-[13px] text-fg-muted" title={request}>
            {request}
          </p>
          <div
            className="-mx-1.5 mt-4 grid min-h-0 flex-1 auto-rows-min grid-cols-2 gap-1 overflow-y-auto"
            role="radiogroup"
            aria-label={t('templates.title')}
          >
            <OwnTemplateTiles
              kind="slides"
              picked={own?.own ?? null}
              onPick={(one) => {
                setOwn(deckChoice(one));
                setIndex(0);
              }}
            />
            {SLIDE_TEMPLATES.map((one) => (
              <button
                key={one.id}
                type="button"
                role="radio"
                aria-checked={!own && one.id === id}
                onClick={() => {
                  setOwn(null);
                  setId(one.id);
                  setIndex(0);
                }}
                className="no-ix group rounded-xl p-1.5 text-left hover:bg-hover-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-border aria-checked:bg-accent-soft"
              >
                <span className="block overflow-hidden rounded-md ring-1 ring-border-default group-aria-checked:ring-2 group-aria-checked:ring-accent-ink">
                  <WhenNear ratio={16 / 9}>
                    <Cover template={one} topic={topic} />
                  </WhenNear>
                </span>
                <span className="mt-1 block truncate px-0.5 text-xs text-fg-secondary group-aria-checked:font-medium group-aria-checked:text-accent-ink">
                  {slideTemplateText(one.id, effectiveLocale).name}
                </span>
              </button>
            ))}
          </div>
          <div className="shrink-0 pt-4">
            <button
              type="button"
              // Return on the request, and once more here, starts with what is shown.
              autoFocus
              // The key that brought this up may still be held down.
              onKeyDown={(event) => event.repeat && event.preventDefault()}
              onClick={() =>
                onStart(own ?? { ...template, text: slideTemplateText(id, effectiveLocale) })
              }
              className="btn-accent h-11 w-full rounded-full text-[15px] font-medium"
            >
              {t('templates.start')}
            </button>
            <button
              type="button"
              onClick={() => onStart(null)}
              className="mt-1.5 h-9 w-full rounded-full text-[13px] text-fg-secondary hover:bg-hover-bg hover:text-fg-primary"
            >
              {t('templates.startWithout')}
            </button>
            <p className="mt-2 text-center text-xs leading-5 text-fg-muted">
              {t(own ? 'templates.own.pickHint' : 'templates.pickHint')}
            </p>
          </div>
        </div>
      </div>
    </PartnerDialog>
  );
}
