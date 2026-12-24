// The user's own templates among those to choose from, and the way to bring another one in.

import { useRef, useState, type ReactNode } from 'react';
import { FileUp, Loader2 } from 'lucide-react';
import type { PartnerTemplateKindT } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { BoardThumb } from '../boards/BoardItems.js';
import { DocThumb } from '../docs/DocView.js';
import { SheetThumb } from '../sheets/SheetPicture.js';
import { SlidePageView } from '../slides/SlidePageView.js';
import {
  bringTemplates,
  sayLosses,
  TEMPLATE_FILES,
  type OwnTemplate,
  type OwnWork,
} from './ownTemplates.js';

/** The first page of what a template holds. */
export function OwnThumb({ work }: { readonly work: OwnWork | null }): JSX.Element {
  if (work?.kind === 'slides')
    return <SlidePageView page={work.deck.pages[0]!} styleId={work.deck.style} />;
  if (work?.kind === 'doc') return <DocThumb doc={work.doc} />;
  if (work?.kind === 'sheet') return <SheetThumb book={work.book} width={620} height={350} />;
  if (work?.kind === 'board')
    return (
      <span className="block bg-white">
        <BoardThumb board={work.board} width={620} height={390} />
      </span>
    );
  return <span className="block aspect-video bg-surface-3" />;
}

/** Asks for files and makes templates of them. */
export function useBringing(onBrought: (all: readonly OwnTemplate[]) => void): {
  readonly isBusy: boolean;
  readonly ask: () => void;
  readonly bring: (files: readonly File[]) => void;
  /** Has to be somewhere on the page. */
  readonly input: ReactNode;
} {
  const field = useRef<HTMLInputElement | null>(null);
  const [isBusy, setBusy] = useState(false);
  const bring = (files: readonly File[]): void => {
    if (files.length === 0 || isBusy) return;
    setBusy(true);
    void bringTemplates(files)
      .then((all) => {
        if (all.length > 0) onBrought(all);
      })
      .finally(() => setBusy(false));
  };
  return {
    ...{ isBusy, bring },
    ask: () => field.current?.click(),
    input: (
      <input
        ref={field}
        type="file"
        multiple
        accept={TEMPLATE_FILES}
        className="hidden"
        data-testid="own-template-file"
        onChange={(event) => {
          bring([...(event.target.files ?? [])]);
          event.target.value = '';
        }}
      />
    ),
  };
}

const TILE =
  'no-ix group rounded-xl p-1.5 text-left hover:bg-hover-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-border aria-checked:bg-accent-soft';

export function OwnTemplateTiles({
  kind,
  all,
  picked,
  onPick,
}: {
  readonly kind: PartnerTemplateKindT;
  readonly all: readonly OwnTemplate[];
  readonly picked: string | null;
  readonly onPick: (template: OwnTemplate) => void;
}): JSX.Element | null {
  const { t } = useI18n();
  const { isBusy, ask, input } = useBringing((brought) => {
    // One of another kind is kept, and is there when such a work is made.
    sayLosses(brought);
    const [first] = brought.filter((one) => one.template.kind === kind && one.work);
    if (first) onPick(first);
  });
  const shape = kind === 'doc' ? 'aspect-[1/1.3]' : 'aspect-video';
  const own = all.filter((one) => one.template.kind === kind && one.work);
  // No file of another program becomes a whiteboard; those kept from here are all there can be.
  const canBring = kind !== 'board';
  if (own.length === 0 && !canBring) return null;
  return (
    <>
      <h3 className="col-span-full px-1.5 pb-0.5 text-xs text-fg-muted">
        {t('templates.own.title')}
      </h3>
      {own.map((one) => (
        <button
          key={one.template.id}
          type="button"
          role="radio"
          aria-checked={one.template.id === picked}
          onClick={() => onPick(one)}
          className={TILE}
          data-testid="own-template-choice"
        >
          <span className="block overflow-hidden rounded-[5px] ring-1 ring-border-default group-aria-checked:ring-2 group-aria-checked:ring-accent-ink">
            <OwnThumb work={one.work} />
          </span>
          <span className="mt-1 block truncate px-0.5 text-xs text-fg-secondary group-aria-checked:font-medium group-aria-checked:text-accent-ink">
            {one.template.name}
          </span>
        </button>
      ))}
      {canBring && (
        <button type="button" onClick={ask} disabled={isBusy} className={TILE}>
          <span
            className={`flex ${shape} items-center justify-center rounded-[5px] border border-dashed border-border-strong text-fg-muted group-hover:border-accent-ink group-hover:text-accent-ink`}
          >
            {isBusy ? (
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
            ) : (
              <FileUp className="h-5 w-5" strokeWidth={1.6} aria-hidden />
            )}
          </span>
          <span className="mt-1 block truncate px-0.5 text-xs text-fg-secondary">
            {t(isBusy ? 'templates.own.reading' : 'templates.own.import')}
          </span>
        </button>
      )}
      {input}
      <h3 className="col-span-full px-1.5 pb-0.5 pt-3 text-xs text-fg-muted">
        {t('templates.shared')}
      </h3>
    </>
  );
}
