// The user's own templates on the templates page: bringing files in, by choosing or dropping them,
// and what has been brought in or kept so far.

import { useState } from 'react';
import { FileUp, Loader2 } from 'lucide-react';
import type { PartnerTemplateKindT } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';
import { OwnTemplateDialog } from './OwnTemplateDialog.js';
import { OwnThumb, useBringing } from './OwnTemplateTiles.js';
import { readOwn, sayLosses, useOwnTemplates, type OwnTemplate } from './ownTemplates.js';

const KINDS: Readonly<Record<PartnerTemplateKindT, MessageKey>> = {
  slides: 'partner.works.slides',
  doc: 'partner.works.document',
  sheet: 'partner.works.spreadsheet',
  board: 'partner.works.whiteboard',
};

export function OwnTemplateSection({
  onUse,
}: {
  readonly onUse: (own: OwnTemplate) => void;
}): JSX.Element {
  const { t } = useI18n();
  const all = useOwnTemplates();
  const [open, setOpen] = useState<OwnTemplate | null>(null);
  const [isOver, setOver] = useState(false);
  const { isBusy, ask, bring, input } = useBringing((brought) => {
    // The first one is opened, and says so there.
    setOpen(brought[0]!);
    sayLosses(brought.slice(1));
  });
  // Its name may have been changed while it is open.
  const now = open && all.find(({ id }) => id === open.template.id);
  const shown = now ? { ...open, template: now } : open;
  return (
    <section
      data-testid="own-templates"
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={(event) =>
        !event.currentTarget.contains(event.relatedTarget as Node | null) && setOver(false)
      }
      onDrop={(event) => {
        event.preventDefault();
        event.stopPropagation();
        setOver(false);
        bring([...event.dataTransfer.files]);
      }}
    >
      <h2 className="mt-7 text-[15px] font-semibold text-fg-primary">{t('templates.own.title')}</h2>
      <div className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] items-start gap-x-5 gap-y-7">
        <button
          type="button"
          onClick={ask}
          disabled={isBusy}
          data-over={isOver}
          className="no-ix flex aspect-video flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border-strong px-4 text-center transition-colors hover:border-accent-ink hover:bg-accent-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-border data-[over=true]:border-accent-ink data-[over=true]:bg-accent-soft"
        >
          {isBusy ? (
            <Loader2 className="h-5 w-5 animate-spin text-accent-ink" aria-hidden />
          ) : (
            <FileUp className="h-5 w-5 text-accent-ink" strokeWidth={1.6} aria-hidden />
          )}
          <span className="text-[13px] font-medium text-fg-primary">
            {t(isBusy ? 'templates.own.reading' : 'templates.own.import')}
          </span>
          <span className="text-xs leading-4 text-fg-muted">{t('templates.own.importHint')}</span>
        </button>
        {all.map((one) => (
          <button
            key={one.id}
            type="button"
            onClick={() => void readOwn(one).then(setOpen)}
            className="no-ix group min-w-0 text-left focus-visible:outline-none"
            data-testid="own-template-card"
          >
            <span className="block aspect-video overflow-hidden rounded-xl ring-1 ring-border-default transition-shadow group-hover:shadow-lg group-focus-visible:ring-2 group-focus-visible:ring-accent-border">
              <OwnThumb template={one} />
            </span>
            <span className="mt-2 block truncate px-0.5 text-[14px] font-semibold text-fg-primary">
              {one.name}
            </span>
            <span className="block px-0.5 text-xs text-fg-muted">{t(KINDS[one.kind])}</span>
          </button>
        ))}
      </div>
      {input}
      {shown && (
        <OwnTemplateDialog
          key={shown.template.id}
          own={shown}
          onClose={() => setOpen(null)}
          onUse={() => onUse(shown)}
        />
      )}
    </section>
  );
}
