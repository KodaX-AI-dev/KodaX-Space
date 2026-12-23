// The pages of the deck, down the left: open one, add, copy, delete, and drag to reorder.

import { useEffect, useRef, useState } from 'react';
import { Ellipsis, Plus, Sparkles } from 'lucide-react';
import type { SlideChange, SlideDeck } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { isOpen } from './SlideComments.js';
import { SlidePagePicker } from './SlidePagePicker.js';
import { SlidePageView } from './SlidePageView.js';
import { MenuItem, SlidePopover } from './SlidePopover.js';

/** `open` is the place in the new deck to show afterwards. */
export type ChangePages = (changes: readonly SlideChange[], open: number) => void;

const AgentBadge = ({ text }: { readonly text: string }): JSX.Element => (
  <span className="slide-agent-badge" data-testid="slide-agent-badge">
    <Sparkles className="h-2.5 w-2.5" strokeWidth={2.25} aria-hidden />
    {text}
  </span>
);

export function SlideRail({
  deck,
  index,
  fresh = [],
  making = false,
  onOpen,
  onChange,
}: {
  readonly deck: SlideDeck;
  /** Pages the agent has changed and nobody has looked at yet. */
  readonly fresh?: readonly string[];
  /** The agent is writing the first of the pages still to come. */
  readonly making?: boolean;
  readonly index: number;
  readonly onOpen: (index: number) => void;
  /** Omitted when the deck cannot be changed. */
  readonly onChange?: ChangePages;
}): JSX.Element {
  const { t } = useI18n();
  const [dragged, setDragged] = useState<number | null>(null);
  /** The gap the dragged page would drop into, counted in pages before it. */
  const [gap, setGap] = useState<number | null>(null);
  const current = useRef<HTMLLIElement | null>(null);
  const next = useRef<HTMLLIElement | null>(null);
  useEffect(() => {
    current.current?.scrollIntoView({ block: 'nearest' });
  }, [index]);
  useEffect(() => {
    next.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [deck.pages.length, making]);
  const move = (from: number, to: number): void => {
    const at = to > from ? to - 1 : to;
    if (!onChange || at === from || at < 0 || at >= deck.pages.length) return;
    const after = deck.pages.filter((_, place) => place !== from)[at - 1]?.id;
    onChange([{ op: 'move_page', page: deck.pages[from]!.id, ...(after ? { after } : {}) }], at);
  };
  const stop = (): void => {
    setDragged(null);
    setGap(null);
  };
  return (
    <nav className="slides-rail" aria-label={t('slides.pages')}>
      {onChange && (
        <div className="shrink-0 px-2.5 pb-1 pt-2.5">
          <SlidePagePicker
            label={t('slides.edit.addPage')}
            styleId={deck.style}
            buttonClass="slides-rail-add"
            button={
              <>
                <Plus className="h-4 w-4" strokeWidth={1.75} aria-hidden />
                <span>{t('slides.edit.addPage')}</span>
              </>
            }
            onPick={(content) =>
              onChange([{ op: 'add_page', after: deck.pages[index]!.id, content }], index + 1)
            }
          />
        </div>
      )}
      <ol className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-2.5 py-2">
        {deck.pages.map((page, at) => (
          <li
            key={page.id}
            ref={at === index ? current : undefined}
            className="group/page relative flex gap-1.5 data-[dragged=true]:opacity-40"
            data-dragged={dragged === at}
            draggable={onChange !== undefined}
            onDragStart={(event) => {
              event.dataTransfer.effectAllowed = 'move';
              setDragged(at);
            }}
            onDragOver={(event) => {
              if (dragged === null) return;
              event.preventDefault();
              const { top, height } = event.currentTarget.getBoundingClientRect();
              setGap(event.clientY > top + height / 2 ? at + 1 : at);
            }}
            onDrop={(event) => {
              event.preventDefault();
              if (dragged !== null && gap !== null) move(dragged, gap);
              stop();
            }}
            onDragEnd={stop}
          >
            {gap !== null && (gap === at || (gap === deck.pages.length && at === gap - 1)) && (
              <span
                className={`absolute left-6 right-0 h-[3px] rounded-full bg-[#2f6fd6] ${gap === at ? '-top-[7px]' : '-bottom-[7px]'}`}
                aria-hidden
              />
            )}
            <span
              className={`w-4 shrink-0 pt-0.5 text-right text-[11px] tabular-nums ${at === index ? 'font-medium text-[#2f6fd6]' : 'text-fg-muted'}`}
              aria-hidden
            >
              {at + 1}
            </span>
            <button
              type="button"
              onClick={() => onOpen(at)}
              onKeyDown={(event) => {
                // The same as dragging, for those who do not use a pointer.
                const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
                if (step === 0) return;
                event.preventDefault();
                event.stopPropagation();
                if (event.altKey) move(at, step > 0 ? at + 2 : at - 1);
                else if (deck.pages[at + step]) onOpen(at + step);
              }}
              aria-label={t('slides.page', { page: at + 1 })}
              aria-current={at === index}
              className="no-ix block min-w-0 flex-1 overflow-hidden rounded-[5px] outline outline-1 outline-border-default hover:outline-border-strong focus-visible:outline-2 focus-visible:outline-[#2f6fd6] aria-[current=true]:outline-2 aria-[current=true]:outline-offset-1 aria-[current=true]:outline-[#2f6fd6]"
            >
              <SlidePageView page={page} styleId={deck.style} />
            </button>
            {at !== index && fresh.includes(page.id) && <AgentBadge text={t('slides.fresh')} />}
            {page.comments?.some(isOpen) && (
              <span
                className="absolute right-1 top-1 h-2.5 w-2.5 rounded-full border-2 border-white bg-[#2f6fd6]"
                title={t('slides.comment.title')}
              />
            )}
            {onChange && (
              <span className="absolute bottom-1 right-1 opacity-0 focus-within:opacity-100 group-hover/page:opacity-100">
                <SlidePopover
                  label={t('slides.edit.pageMenu', { page: at + 1 })}
                  side="right"
                  testId="slide-page-menu"
                  className="!p-1.5"
                  buttonClass="flex h-6 w-7 items-center justify-center rounded-md border border-border-default bg-surface-4 text-fg-primary shadow-sm"
                  button={<Ellipsis className="h-3.5 w-3.5" aria-hidden />}
                >
                  {(close) => {
                    const run = (change: () => void) => () => {
                      close();
                      change();
                    };
                    return (
                      <>
                        <MenuItem
                          label={t('slides.edit.copyPage')}
                          onClick={run(() =>
                            onChange([{ op: 'duplicate_page', page: page.id }], at + 1),
                          )}
                        />
                        <MenuItem
                          label={t('slides.edit.pageUp')}
                          disabled={at === 0}
                          onClick={run(() => move(at, at - 1))}
                        />
                        <MenuItem
                          label={t('slides.edit.pageDown')}
                          disabled={at === deck.pages.length - 1}
                          onClick={run(() => move(at, at + 2))}
                        />
                        <MenuItem
                          label={t('slides.edit.deletePage')}
                          disabled={deck.pages.length === 1}
                          onClick={run(() =>
                            onChange([{ op: 'remove_page', page: page.id }], Math.max(0, at - 1)),
                          )}
                        />
                      </>
                    );
                  }}
                </SlidePopover>
              </span>
            )}
          </li>
        ))}
        {deck.coming?.map(({ title }, at) => (
          <li
            key={`${deck.pages.length + at}`}
            ref={making && at === 0 ? next : undefined}
            className="relative flex gap-1.5"
            data-testid="slide-coming"
          >
            <span
              className="w-4 shrink-0 pt-0.5 text-right text-[11px] tabular-nums text-fg-muted"
              aria-hidden
            >
              {deck.pages.length + at + 1}
            </span>
            <span
              className={`slide-coming ${making && at === 0 ? 'slide-coming--now' : ''}`}
              title={title}
            >
              <span className="line-clamp-2">{title}</span>
            </span>
            {making && at === 0 && <AgentBadge text={t('slides.making.now')} />}
          </li>
        ))}
      </ol>
    </nav>
  );
}
