// The window in which a template is looked at, put into another look, and chosen: the same for
// documents, workbooks and whiteboards. Slides have one of their own, with pages to turn.

import type { ReactNode } from 'react';
import type { PartnerTemplateKindT } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';
import type { OwnTemplate } from '../templates/ownTemplates.js';
import { OwnTemplateTiles } from '../templates/OwnTemplateTiles.js';
import { WhenNear } from '../templates/WhenNear.js';
import { PartnerDialog } from './PartnerDialog.js';

export function PartnerTemplateDialog<Id extends string, Look extends string>({
  kind,
  className,
  request,
  about,
  hint,
  tiles,
  ratio,
  tilesClass = 'grid-cols-2',
  chosen,
  mine,
  looks,
  look,
  lead,
  children,
  onTile,
  onMine,
  onLook,
  onStart,
  onWithout,
  onClose,
}: {
  readonly kind: PartnerTemplateKindT;
  readonly className: string;
  /** What was asked for, when this comes between asking and making. */
  readonly request: string | undefined;
  readonly about: string;
  readonly hint: MessageKey;
  readonly tiles: readonly { readonly id: Id; readonly name: string; readonly thumb: ReactNode }[];
  /** Width to height of what is on a tile. */
  readonly ratio: number;
  readonly tilesClass?: string;
  readonly chosen: Id;
  /** The template of the user's own that is chosen instead. */
  readonly mine: string | null;
  readonly looks: readonly {
    readonly id: Look;
    readonly name: MessageKey;
    readonly color: string;
  }[];
  readonly look: Look;
  /** Something else to begin from, over the templates. */
  readonly lead?: ReactNode;
  /** The template as it is, large. */
  readonly children: ReactNode;
  readonly onTile: (id: Id) => void;
  readonly onMine: (own: OwnTemplate) => void;
  readonly onLook: (look: Look) => void;
  readonly onStart: () => void;
  /** Leaves the form to the agent. */
  readonly onWithout?: () => void;
  readonly onClose: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const making = request !== undefined;
  return (
    <PartnerDialog
      label={t('templates.pick')}
      testId={`${kind}-template-picker`}
      onClose={onClose}
      className={className}
    >
      <div className="flex min-h-0 flex-1 gap-4">
        {children}
        <div className="flex min-h-0 w-[348px] shrink-0 flex-col py-7 pr-7">
          <h2 className="pr-12 text-xl font-semibold tracking-tight text-fg-primary">
            {t('templates.pick')}
          </h2>
          <p className="mt-1.5 truncate pr-12 text-[13px] text-fg-muted" title={request}>
            {request ?? about}
          </p>
          {lead}
          <div
            className={`-mx-1.5 mt-4 grid min-h-0 flex-1 auto-rows-min gap-1 overflow-y-auto ${tilesClass}`}
            role="radiogroup"
            aria-label={t('templates.title')}
          >
            {making && <OwnTemplateTiles kind={kind} picked={mine} onPick={onMine} />}
            {tiles.map(({ id, name, thumb }) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={mine === null && id === chosen}
                onClick={() => onTile(id)}
                className="no-ix group rounded-xl p-1.5 text-left hover:bg-hover-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-border aria-checked:bg-accent-soft"
              >
                <span className="block overflow-hidden rounded-[5px] ring-1 ring-border-default group-aria-checked:ring-2 group-aria-checked:ring-accent-ink">
                  <WhenNear ratio={ratio}>{thumb}</WhenNear>
                </span>
                <span className="mt-1 block truncate px-0.5 text-xs text-fg-secondary group-aria-checked:font-medium group-aria-checked:text-accent-ink">
                  {name}
                </span>
              </button>
            ))}
          </div>
          <div className="shrink-0 pt-4">
            {mine === null && (
              <>
                <h3 className="mb-1.5 text-xs text-fg-muted">{t('slides.changeStyle')}</h3>
                <div
                  className="mb-4 flex flex-wrap gap-1"
                  role="group"
                  aria-label={t('slides.changeStyle')}
                >
                  {looks.map(({ id, name, color }) => (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={id === look}
                      onClick={() => onLook(id)}
                      className="slide-field slide-field--button aria-pressed:!bg-accent-soft aria-pressed:!text-accent-ink"
                    >
                      <span
                        className="h-2.5 w-2.5 rounded-full border border-black/10"
                        style={{ background: color }}
                        aria-hidden
                      />
                      {t(name)}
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
              onClick={onStart}
              className="btn-accent h-11 w-full rounded-full text-[15px] font-medium"
            >
              {t(making ? 'templates.start' : 'templates.use')}
            </button>
            {making && onWithout && (
              <button
                type="button"
                onClick={onWithout}
                className="mt-1.5 h-9 w-full rounded-full text-[13px] text-fg-secondary hover:bg-hover-bg hover:text-fg-primary"
              >
                {t('templates.startWithout')}
              </button>
            )}
            <p className="mt-2 text-center text-xs leading-5 text-fg-muted">
              {t(making ? hint : 'templates.useHint')}
            </p>
          </div>
        </div>
      </div>
    </PartnerDialog>
  );
}
