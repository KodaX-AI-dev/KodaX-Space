// Document templates: the cards on the templates page, and the window in which one is read, dressed
// in another look, and chosen.

import { useMemo, useState } from 'react';
import { DOC_STYLES, type DocStyleId } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { DOC_STYLE_LABELS } from '../docs/DocInspector.js';
import { DocBody, DocThumb } from '../docs/DocView.js';
import type { DocTemplateChoice } from '../docs/docTemplateChoice.js';
import {
  DOC_TEMPLATES,
  docOfTemplate,
  docTemplateText,
  type DocTemplateId,
} from '../docs/templates/index.js';
import { docChoice, type OwnDocChoice } from '../templates/ownTemplatePrompt.js';
import { useOwnTemplates, type OwnTemplate } from '../templates/ownTemplates.js';
import { OwnTemplateTiles } from '../templates/OwnTemplateTiles.js';
import { draftTopic } from './homeTopic.js';
import { PartnerDialog } from './PartnerDialog.js';

export function DocTemplateCard({
  id,
  style,
  onOpen,
}: {
  readonly id: DocTemplateId;
  readonly style: DocStyleId;
  readonly onOpen: () => void;
}): JSX.Element {
  const { effectiveLocale } = useI18n();
  const { name, about } = docTemplateText(id, effectiveLocale);
  const doc = useMemo(
    () => docOfTemplate(id, style, effectiveLocale),
    [id, style, effectiveLocale],
  );
  return (
    <button
      type="button"
      onClick={onOpen}
      className="no-ix group min-w-0 text-left focus-visible:outline-none"
      data-testid="doc-template"
    >
      <span className="block overflow-hidden rounded-[10px] ring-1 ring-border-default transition-shadow group-hover:shadow-lg group-focus-visible:ring-2 group-focus-visible:ring-accent-border">
        <DocThumb doc={doc} />
      </span>
      <span className="mt-2.5 block px-0.5 text-[15px] font-semibold text-fg-primary">{name}</span>
      <span className="mt-0.5 block px-0.5 text-[13px] leading-5 text-fg-muted">{about}</span>
    </button>
  );
}

export function DocTemplateDialog({
  first = DOC_TEMPLATES[0].id,
  request,
  named = null,
  onUse,
  onClose,
}: {
  readonly first?: DocTemplateId;
  /** What was asked for, when this comes between asking and making. */
  readonly request?: string;
  /** A template of the user's own, picked to begin with. */
  readonly named?: OwnTemplate | null;
  /** Null leaves the form to the agent. */
  readonly onUse: (choice: DocTemplateChoice | null) => void;
  readonly onClose: () => void;
}): JSX.Element {
  const { t, effectiveLocale } = useI18n();
  const [id, setId] = useState<DocTemplateId>(first);
  /** Another look than the template's own. */
  const [look, setLook] = useState<DocStyleId | null>(null);
  const own = DOC_TEMPLATES.find((template) => template.id === id)!.style;
  const style = look ?? own;
  const title = request === undefined ? null : draftTopic(request, true);
  const docs = useMemo(
    () =>
      DOC_TEMPLATES.map((template) => ({
        id: template.id,
        name: docTemplateText(template.id, effectiveLocale).name,
        doc: docOfTemplate(template.id, template.style, effectiveLocale, title),
      })),
    [effectiveLocale, title],
  );
  const shown = docs.find((item) => item.id === id)!.doc;
  const owns = useOwnTemplates() ?? [];
  const [mine, setMine] = useState<OwnDocChoice | null>(named && docChoice(named));
  const making = request !== undefined;
  return (
    <PartnerDialog
      label={t('templates.pick')}
      testId="doc-template-picker"
      onClose={onClose}
      className="h-[min(860px,88vh)] max-w-[1120px]"
    >
      <div className="flex min-h-0 flex-1 gap-4">
        <div className="min-w-0 flex-1 overflow-y-auto rounded-l-2xl bg-surface-3 px-7 py-7">
          <div
            className="doc-sheet mx-auto rounded-[3px] shadow-[0_2px_18px_rgb(20_28_40/0.14)]"
            style={{ ['--doc-u' as string]: '0.86px' }}
            data-testid="doc-template-page"
          >
            <DocBody doc={mine ? mine.work : { ...shown, style }} />
          </div>
        </div>
        <div className="flex min-h-0 w-[348px] shrink-0 flex-col py-7 pr-7">
          <h2 className="pr-12 text-xl font-semibold tracking-tight text-fg-primary">
            {t('templates.pick')}
          </h2>
          <p className="mt-1.5 truncate pr-12 text-[13px] text-fg-muted" title={request}>
            {request ?? docTemplateText(id, effectiveLocale).about}
          </p>
          <div
            className="-mx-1.5 mt-4 grid min-h-0 flex-1 auto-rows-min grid-cols-3 gap-1 overflow-y-auto"
            role="radiogroup"
            aria-label={t('templates.title')}
          >
            {making && (
              <OwnTemplateTiles
                kind="doc"
                all={owns}
                picked={mine?.own ?? null}
                onPick={(one) => setMine(docChoice(one))}
              />
            )}
            {docs.map((item) => (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={!mine && item.id === id}
                onClick={() => {
                  setMine(null);
                  setId(item.id);
                  setLook(null);
                }}
                className="no-ix group rounded-xl p-1.5 text-left hover:bg-hover-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-border aria-checked:bg-accent-soft"
              >
                <span className="block overflow-hidden rounded-[5px] ring-1 ring-border-default group-aria-checked:ring-2 group-aria-checked:ring-accent-ink">
                  <DocThumb doc={item.doc} />
                </span>
                <span className="mt-1 block truncate px-0.5 text-xs text-fg-secondary group-aria-checked:font-medium group-aria-checked:text-accent-ink">
                  {item.name}
                </span>
              </button>
            ))}
          </div>
          <div className="shrink-0 pt-4">
            {!mine && (
              <>
                <h3 className="mb-1.5 text-xs text-fg-muted">{t('slides.changeStyle')}</h3>
                <div
                  className="mb-4 flex flex-wrap gap-1"
                  role="group"
                  aria-label={t('slides.changeStyle')}
                >
                  {DOC_STYLES.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={item.id === style}
                      onClick={() => setLook(item.id)}
                      className="slide-field slide-field--button aria-pressed:!bg-accent-soft aria-pressed:!text-accent-ink"
                    >
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ background: item.main }}
                        aria-hidden
                      />
                      {t(DOC_STYLE_LABELS[item.id])}
                    </button>
                  ))}
                </div>
              </>
            )}
            <button
              type="button"
              // Return on the request, and once more here, starts with what is shown.
              autoFocus
              // The key that brought this up may still be held down.
              onKeyDown={(event) => event.repeat && event.preventDefault()}
              onClick={() => onUse(mine ?? { id, style })}
              className="btn-accent h-11 w-full rounded-full text-[15px] font-medium"
            >
              {t(making ? 'templates.start' : 'templates.use')}
            </button>
            {making && (
              <button
                type="button"
                onClick={() => onUse(null)}
                className="mt-1.5 h-9 w-full rounded-full text-[13px] text-fg-secondary hover:bg-hover-bg hover:text-fg-primary"
              >
                {t('templates.startWithout')}
              </button>
            )}
            <p className="mt-2 text-center text-xs leading-5 text-fg-muted">
              {t(
                mine ? 'templates.own.docHint' : making ? 'templates.docHint' : 'templates.useHint',
              )}
            </p>
          </div>
        </div>
      </div>
    </PartnerDialog>
  );
}
