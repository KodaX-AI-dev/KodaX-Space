// Workbook templates: the cards on the templates page, and the window in which one is looked at,
// put into another look, and chosen.

import { useMemo, useState } from 'react';
import { FileSpreadsheet } from 'lucide-react';
import { SHEET_STYLES, type SheetStyleId } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { SheetThumb } from '../sheets/SheetPicture.js';
import { SHEET_STYLE_LABELS } from '../sheets/SheetViewTools.js';
import { likelyTemplate, type SheetTemplateChoice } from '../sheets/sheetTemplateChoice.js';
import {
  bookOfTemplate,
  SHEET_TEMPLATES,
  sheetTemplateText,
  type SheetTemplateId,
} from '../sheets/templates/index.js';
import { bookChoice, type OwnBookChoice } from '../templates/ownTemplatePrompt.js';
import { useOwnTemplates, type OwnTemplate } from '../templates/ownTemplates.js';
import { OwnTemplateTiles } from '../templates/OwnTemplateTiles.js';
import { PartnerDialog } from './PartnerDialog.js';

export function SheetTemplateCard({
  id,
  style,
  onOpen,
}: {
  readonly id: SheetTemplateId;
  readonly style: SheetStyleId;
  readonly onOpen: () => void;
}): JSX.Element {
  const { effectiveLocale } = useI18n();
  const { name, about } = sheetTemplateText(id, effectiveLocale);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="no-ix group min-w-0 text-left focus-visible:outline-none"
      data-testid="sheet-template"
    >
      <span className="block overflow-hidden rounded-[10px] ring-1 ring-border-default transition-shadow group-hover:shadow-lg group-focus-visible:ring-2 group-focus-visible:ring-accent-border">
        <SheetThumb book={bookOfTemplate(id, style, effectiveLocale)} />
      </span>
      <span className="mt-2.5 block px-0.5 text-[15px] font-semibold text-fg-primary">{name}</span>
      <span className="mt-0.5 block px-0.5 text-[13px] leading-5 text-fg-muted">{about}</span>
    </button>
  );
}

export function SheetTemplateDialog({
  request,
  first = likelyTemplate(request ?? '') ?? SHEET_TEMPLATES[0].id,
  files = [],
  named = null,
  onUse,
  onClose,
}: {
  readonly first?: SheetTemplateId;
  /** What was asked for, when this comes between asking and making. */
  readonly request?: string;
  /** Tables the user has added to the request, to be worked from instead of a template. */
  readonly files?: readonly string[];
  /** A template of the user's own, picked to begin with. */
  readonly named?: OwnTemplate | null;
  /** Null leaves the form to the agent. */
  readonly onUse: (choice: SheetTemplateChoice | null) => void;
  readonly onClose: () => void;
}): JSX.Element {
  const { t, effectiveLocale } = useI18n();
  const [id, setId] = useState<SheetTemplateId>(first);
  /** Another look than the template's own. */
  const [look, setLook] = useState<SheetStyleId | null>(null);
  const [tab, setTab] = useState(0);
  const own = SHEET_TEMPLATES.find((template) => template.id === id)!.style;
  const style = look ?? own;
  const books = useMemo(
    () =>
      SHEET_TEMPLATES.map((template) => ({
        id: template.id,
        book: bookOfTemplate(template.id, template.style, effectiveLocale),
      })),
    [effectiveLocale],
  );
  const owns = useOwnTemplates() ?? [];
  const [mine, setMine] = useState<OwnBookChoice | null>(named && bookChoice(named));
  const shown = mine ? mine.work : bookOfTemplate(id, style, effectiveLocale);
  const making = request !== undefined;
  return (
    <PartnerDialog
      label={t('templates.pick')}
      testId="sheet-template-picker"
      onClose={onClose}
      className="h-[min(780px,88vh)] max-w-[1180px]"
    >
      <div className="flex min-h-0 flex-1 gap-4">
        <div className="flex min-w-0 flex-1 flex-col justify-center rounded-l-2xl bg-surface-3 px-7 py-7">
          <div
            className="overflow-hidden rounded-lg bg-white shadow-[0_2px_18px_rgb(20_28_40/0.14)]"
            data-testid="sheet-template-page"
          >
            <SheetThumb
              key={`${mine?.own ?? id} ${tab}`}
              book={shown}
              at={Math.min(tab, shown.tabs.length - 1)}
              width={1060}
              height={632}
            />
            <div className="flex h-9 items-center gap-1 border-t border-[#e7e9ec] px-2 text-xs text-[#4a4f57]">
              {shown.tabs.map((one, at) => (
                <button
                  key={one.id}
                  type="button"
                  aria-pressed={at === Math.min(tab, shown.tabs.length - 1)}
                  onClick={() => setTab(at)}
                  className="h-7 rounded-md px-3 aria-pressed:bg-[#eef0f3] aria-pressed:font-medium"
                >
                  {one.name}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="flex min-h-0 w-[348px] shrink-0 flex-col py-7 pr-7">
          <h2 className="pr-12 text-xl font-semibold tracking-tight text-fg-primary">
            {t('templates.pick')}
          </h2>
          <p className="mt-1.5 truncate pr-12 text-[13px] text-fg-muted" title={request}>
            {request ?? sheetTemplateText(id, effectiveLocale).about}
          </p>
          {files.length > 0 && (
            <button
              type="button"
              onClick={() => onUse(null)}
              data-testid="sheet-from-file"
              className="mt-4 flex items-center gap-3 rounded-xl border border-accent-border bg-accent-soft p-3 text-left hover:bg-hover-bg"
            >
              <FileSpreadsheet
                className="h-5 w-5 shrink-0 text-accent-ink"
                strokeWidth={1.75}
                aria-hidden
              />
              <span className="min-w-0">
                <span className="block text-[13px] font-medium text-fg-primary">
                  {t('sheets.file.use')}
                </span>
                <span className="block truncate text-xs text-fg-muted">{files.join('、')}</span>
              </span>
            </button>
          )}
          <div
            className="-mx-1.5 mt-4 grid min-h-0 flex-1 auto-rows-min grid-cols-2 gap-1 overflow-y-auto"
            role="radiogroup"
            aria-label={t('templates.title')}
          >
            {making && (
              <OwnTemplateTiles
                kind="sheet"
                all={owns}
                picked={mine?.own ?? null}
                onPick={(one) => {
                  setMine(bookChoice(one));
                  setTab(0);
                }}
              />
            )}
            {books.map((item) => (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={!mine && item.id === id}
                onClick={() => {
                  setMine(null);
                  setId(item.id);
                  setLook(null);
                  setTab(0);
                }}
                className="no-ix group rounded-xl p-1.5 text-left hover:bg-hover-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-border aria-checked:bg-accent-soft"
              >
                <span className="block overflow-hidden rounded-[5px] ring-1 ring-border-default group-aria-checked:ring-2 group-aria-checked:ring-accent-ink">
                  <SheetThumb book={item.book} width={620} height={350} />
                </span>
                <span className="mt-1 block truncate px-0.5 text-xs text-fg-secondary group-aria-checked:font-medium group-aria-checked:text-accent-ink">
                  {sheetTemplateText(item.id, effectiveLocale).name}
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
                  {SHEET_STYLES.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={item.id === style}
                      onClick={() => setLook(item.id)}
                      className="slide-field slide-field--button aria-pressed:!bg-accent-soft aria-pressed:!text-accent-ink"
                    >
                      <span
                        className="h-2.5 w-2.5 rounded-full border border-border-strong"
                        style={{ background: item.head }}
                        aria-hidden
                      />
                      {t(SHEET_STYLE_LABELS[item.id])}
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
            {making && files.length === 0 && (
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
                mine
                  ? 'templates.own.sheetHint'
                  : making
                    ? 'sheets.templateHint'
                    : 'templates.useHint',
              )}
            </p>
          </div>
        </div>
      </div>
    </PartnerDialog>
  );
}
