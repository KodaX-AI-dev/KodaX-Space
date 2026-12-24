// One of the user's own templates, looked at: all that is in it, what its file had that could not be
// taken along, and what to do with it.

import { useState } from 'react';
import { Info, Trash2 } from 'lucide-react';
import type { PartnerTemplateLossT } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';
import { requestConfirm } from '../../store/confirmStore.js';
import { DocBody } from '../docs/DocView.js';
import { PartnerDeckPages, turnPage } from '../partner/PartnerDeckPages.js';
import { PartnerDialog } from '../partner/PartnerDialog.js';
import { SheetThumb } from '../sheets/SheetPicture.js';
import { lostIn, type OwnTemplate, type OwnWork } from './ownTemplates.js';

const LOST: Readonly<Record<PartnerTemplateLossT['what'], MessageKey>> = {
  pictures: 'templates.own.lost.pictures',
  charts: 'templates.own.lost.charts',
  pages: 'templates.own.lost.pages',
  tables: 'templates.own.lost.tables',
  boxes: 'templates.own.lost.boxes',
  formulas: 'templates.own.lost.formulas',
  lists: 'templates.own.lost.lists',
  rules: 'templates.own.lost.rules',
  comments: 'templates.own.lost.comments',
  columns: 'templates.own.lost.columns',
  words: 'templates.own.lost.words',
};

/** All of what a template holds, as large as there is room for. */
export function OwnPages({
  work,
  index,
  onIndex,
}: {
  readonly work: OwnWork;
  readonly index: number;
  readonly onIndex: (index: number) => void;
}): JSX.Element {
  if (work.kind === 'slides')
    return (
      <PartnerDeckPages
        pages={work.deck.pages}
        styleId={work.deck.style}
        brand={work.deck.brand}
        index={Math.min(index, work.deck.pages.length - 1)}
        onIndex={onIndex}
      />
    );
  if (work.kind === 'doc')
    return (
      <div
        className="doc-sheet mx-auto rounded-[3px] shadow-[0_2px_18px_rgb(20_28_40/0.14)]"
        style={{ ['--doc-u' as string]: '0.86px' }}
      >
        <DocBody doc={work.doc} />
      </div>
    );
  const { tabs } = work.book;
  const at = Math.min(index, tabs.length - 1);
  return (
    <div className="w-full overflow-hidden rounded-lg bg-white shadow-[0_2px_18px_rgb(20_28_40/0.14)]">
      <SheetThumb key={at} book={work.book} at={at} width={1060} height={632} />
      <div className="flex h-9 items-center gap-1 overflow-x-auto border-t border-[#e7e9ec] px-2 text-xs text-[#4a4f57]">
        {tabs.map((tab, i) => (
          <button
            key={tab.id}
            type="button"
            aria-pressed={i === at}
            onClick={() => onIndex(i)}
            className="h-7 whitespace-nowrap rounded-md px-3 aria-pressed:bg-[#eef0f3] aria-pressed:font-medium"
          >
            {tab.name}
          </button>
        ))}
      </div>
    </div>
  );
}

/** What could not be taken along from the file, said once it has been brought in. */
export function OwnLosses({ id }: { readonly id: string }): JSX.Element | null {
  const { t } = useI18n();
  const lost = lostIn(id);
  if (lost.length === 0) return null;
  return (
    <div
      className="mt-5 rounded-xl bg-surface-3 p-3 text-xs leading-5 text-fg-secondary"
      data-testid="own-template-lost"
    >
      <p className="flex items-center gap-1.5 font-medium text-fg-primary">
        <Info className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
        {t('templates.own.lost.title')}
      </p>
      <ul className="mt-1 list-disc pl-5">
        {lost.map(({ what, count }) => (
          <li key={what}>{t(LOST[what], { count })}</li>
        ))}
      </ul>
    </div>
  );
}

const ABOUT = {
  slides: 'templates.own.about.slides',
  doc: 'templates.own.about.doc',
  sheet: 'templates.own.about.sheet',
} as const satisfies Readonly<Record<OwnWork['kind'], MessageKey>>;

export function OwnTemplateDialog({
  own: { template, work },
  onUse,
  onClose,
}: {
  readonly own: OwnTemplate;
  readonly onUse: () => void;
  readonly onClose: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const [index, setIndex] = useState(0);
  const { id, name, kind, file } = template;
  const pages = work?.kind === 'slides' ? work.deck.pages.length : 1;
  const rename = (next: string): void => {
    if (next.trim() && next.trim() !== name)
      void window.kodaxSpace?.invoke('partner.templates.rename', { id, name: next.trim() });
  };
  const remove = async (): Promise<void> => {
    const isSure = await requestConfirm({
      title: t('templates.own.removeTitle', { name }),
      message: t('templates.own.removeBody'),
      confirmLabel: t('common.delete'),
      danger: true,
    });
    if (!isSure) return;
    onClose();
    void window.kodaxSpace?.invoke('partner.templates.remove', { id });
  };
  return (
    <PartnerDialog
      label={name}
      testId="own-template"
      onClose={onClose}
      onKeyDown={(event) => {
        if (kind === 'slides' && !(event.target instanceof HTMLInputElement))
          turnPage(event, (step) => setIndex(Math.min(pages - 1, Math.max(0, index + step))));
      }}
      className={kind === 'slides' ? 'max-w-[1180px]' : 'h-[min(820px,88vh)] max-w-[1140px]'}
    >
      <div className="flex min-h-0 flex-1 gap-8">
        <div
          className={`flex min-w-0 flex-1 overflow-y-auto py-7 pl-7 ${kind === 'slides' ? '' : 'items-start rounded-l-2xl bg-surface-3 pr-7'}`}
        >
          {work && <OwnPages work={work} index={index} onIndex={setIndex} />}
        </div>
        <div className="flex w-[264px] shrink-0 flex-col overflow-y-auto py-7 pr-7">
          <input
            defaultValue={name}
            maxLength={120}
            aria-label={t('templates.own.name')}
            onBlur={(event) => rename(event.target.value)}
            onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
            className="-ml-2 mt-8 w-full rounded-md bg-transparent px-2 py-1 text-xl font-semibold tracking-tight text-fg-primary outline-none hover:bg-hover-bg focus:bg-surface-2 focus:ring-1 focus:ring-accent-border"
          />
          {file && (
            <p className="mt-1 truncate text-[13px] text-fg-muted" title={file}>
              {t('templates.own.from', { file })}
            </p>
          )}
          <p className="mt-3 text-sm leading-6 text-fg-secondary">{t(ABOUT[kind])}</p>
          <OwnLosses id={id} />
          <button
            type="button"
            disabled={!work}
            onClick={onUse}
            className="btn-accent mt-7 h-11 shrink-0 rounded-full text-[15px] font-medium disabled:opacity-40"
          >
            {t('templates.use')}
          </button>
          <button
            type="button"
            onClick={() => void remove()}
            className="mt-2 inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-full text-[13px] text-fg-secondary hover:bg-hover-bg hover:text-danger"
          >
            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
            {t('templates.own.remove')}
          </button>
        </div>
      </div>
    </PartnerDialog>
  );
}
