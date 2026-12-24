// The pages of the deck, down the left or all over the desk: open one, add, copy, delete, leave out
// of the show, and drag to reorder. Shift and Command pick several.

import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { Ellipsis, EyeOff, LayoutGrid, Plus, Sparkles } from 'lucide-react';
import type { SlideChange, SlideDeck, SlidePage } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { command } from './SlideKeys.js';
import { isOpen } from './CommentTalk.js';
import { SlideMenu, type MenuAction } from './SlideMenu.js';
import { SlidePagePicker } from './SlidePagePicker.js';
import { SlidePageView } from './SlidePageView.js';
import {
  duplicatePages,
  movePages,
  pagesOf,
  pastePages,
  removePages,
  shiftPages,
  type PageEdit,
} from './slidePages.js';

/** `open` is the place in the new deck to show afterwards. */
export type ChangePages = (changes: readonly SlideChange[], open: number) => void;

/** Copied in one deck, pasted in any: they live as long as the window. */
let copied: readonly SlidePage[] = [];

const AgentBadge = ({ text }: { readonly text: string }): JSX.Element => (
  <span className="slide-agent-badge" data-testid="slide-agent-badge">
    <Sparkles className="h-2.5 w-2.5" strokeWidth={2.25} aria-hidden />
    {text}
  </span>
);

const STEPS: Readonly<Record<string, 1 | -1>> = {
  ArrowUp: -1,
  ArrowLeft: -1,
  ArrowDown: 1,
  ArrowRight: 1,
};

export function SlideRail({
  deck,
  index,
  fresh = [],
  making = false,
  wide = false,
  onOpen,
  onChange,
  onWide,
  onAskAgent,
}: {
  readonly deck: SlideDeck;
  /** Pages the agent has changed and nobody has looked at yet. */
  readonly fresh?: readonly string[];
  /** The agent is writing the first of the pages still to come. */
  readonly making?: boolean;
  readonly index: number;
  /** All pages at once, in place of the open one. */
  readonly wide?: boolean;
  readonly onOpen: (index: number) => void;
  /** Omitted when the deck cannot be changed. */
  readonly onChange?: ChangePages;
  readonly onWide?: (wide: boolean) => void;
  readonly onAskAgent?: () => void;
}): JSX.Element {
  const { t } = useI18n();
  /** Picked besides the open page. */
  const [also, setAlso] = useState<readonly string[]>([]);
  const [menu, setMenu] = useState<{ readonly x: number; readonly y: number } | null>(null);
  const [dragged, setDragged] = useState<readonly string[]>([]);
  /** The gap the dragged pages would drop into, counted in pages before it. */
  const [gap, setGap] = useState<number | null>(null);
  const current = useRef<HTMLLIElement | null>(null);
  const next = useRef<HTMLLIElement | null>(null);
  useEffect(() => {
    current.current?.scrollIntoView({ block: 'nearest' });
  }, [index, wide]);
  useEffect(() => {
    next.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [deck.pages.length, making]);

  const open = deck.pages[index]!;
  const isPicked = (id: string): boolean => id === open.id || also.includes(id);
  const picked = pagesOf(deck, [open.id, ...also]);
  const ids = picked.map((page) => page.id);
  const run = (edit: PageEdit | null): void => {
    if (!edit || !onChange) return;
    setAlso([]);
    onChange(edit.changes, edit.open);
  };
  const go = (at: number): void => {
    setAlso([]);
    onOpen(at);
  };
  const press = (event: MouseEvent, at: number): void => {
    const { id } = deck.pages[at]!;
    if (!onChange || !(event.shiftKey || event.metaKey || event.ctrlKey)) go(at);
    else if (event.shiftKey)
      setAlso(
        deck.pages.slice(Math.min(at, index), Math.max(at, index) + 1).map((page) => page.id),
      );
    else setAlso(also.includes(id) ? also.filter((item) => item !== id) : [...also, id]);
  };
  const openMenu = (event: MouseEvent<HTMLElement>, at: number): void => {
    if (!onChange) return;
    event.preventDefault();
    if (!isPicked(deck.pages[at]!.id)) go(at);
    setMenu({ x: event.clientX, y: event.clientY });
  };
  const copy = (): void => {
    copied = picked;
  };
  const cut = (): void => {
    copy();
    run(removePages(deck, ids));
  };
  const all = ids.length === deck.pages.length;
  const skipped = picked.every((page) => page.skip);
  const skip = (): void => {
    const changes = ids.map((page) => ({ op: 'skip', page, skip: !skipped }) as const);
    onChange?.(changes, index);
  };
  const actions = (): readonly (readonly MenuAction[])[] => [
    [
      { label: t('slides.menu.cut'), keys: command('X'), disabled: all, run: cut },
      { label: t('slides.menu.copy'), keys: command('C'), run: copy },
      {
        label: t('slides.menu.paste'),
        keys: command('V'),
        disabled: copied.length === 0,
        run: () => run(pastePages(deck, ids.at(-1)!, copied)),
      },
      {
        label: t('slides.edit.copyPage'),
        keys: command('D'),
        run: () => run(duplicatePages(deck, ids)),
      },
    ],
    [
      { label: t('slides.edit.pageUp'), edit: shiftPages(deck, ids, -1) },
      { label: t('slides.edit.pageDown'), edit: shiftPages(deck, ids, 1) },
    ].map(({ label, edit }) => ({ label, disabled: !edit, run: () => run(edit) })),
    [
      { label: t(skipped ? 'slides.pages.unskip' : 'slides.pages.skip'), run: skip },
      ...(onAskAgent && ids.length === 1
        ? [{ label: t('slides.pages.ask'), run: onAskAgent }]
        : []),
    ],
    [
      {
        label: t('slides.edit.deletePage'),
        disabled: all,
        run: () => run(removePages(deck, ids)),
      },
    ],
  ];

  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (!onChange || (event.target as HTMLElement).closest('[data-floating]')) return;
    const key = event.key.toLowerCase();
    const held = event.metaKey || event.ctrlKey;
    if (held && key === 'c') copy();
    else if (held && key === 'x' && !all) cut();
    else if (held && key === 'v') run(pastePages(deck, ids.at(-1)!, copied));
    else if (held && key === 'd') run(duplicatePages(deck, ids));
    else if (held && key === 'a') setAlso(deck.pages.map((page) => page.id));
    else if (key === 'delete' || key === 'backspace') run(removePages(deck, ids));
    else if (key === 'escape' && also.length > 0) setAlso([]);
    else if (key === 'escape' && wide) onWide?.(false);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  const onArrow = (event: KeyboardEvent, at: number): void => {
    const step = STEPS[event.key];
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    // The same as dragging, for those who do not use a pointer.
    if (event.altKey) run(shiftPages(deck, ids, step));
    else if (deck.pages[at + step]) go(at + step);
  };

  const over = (event: DragEvent<HTMLElement>, at: number): void => {
    if (dragged.length === 0) return;
    event.preventDefault();
    const { top, left, height, width } = event.currentTarget.getBoundingClientRect();
    const past = wide ? event.clientX > left + width / 2 : event.clientY > top + height / 2;
    setGap(past ? at + 1 : at);
  };
  const stop = (): void => {
    setDragged([]);
    setGap(null);
  };
  return (
    <nav
      className="slides-rail"
      aria-label={t('slides.pages')}
      data-wide={wide}
      onKeyDown={onKeyDown}
    >
      {onChange && (
        <div className="slides-rail-head">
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
            template={deck.template}
            // With its samples in it, to be typed over.
            onOwn={(copy) =>
              onChange([{ op: 'paste_page', after: deck.pages[index]!.id, copy }], index + 1)
            }
          />
          {onWide && (
            <button
              type="button"
              title={t(wide ? 'slides.pages.back' : 'slides.pages.all')}
              aria-label={t(wide ? 'slides.pages.back' : 'slides.pages.all')}
              aria-pressed={wide}
              onClick={() => onWide(!wide)}
              className="slide-tool"
            >
              <LayoutGrid className="h-4 w-4" strokeWidth={1.75} aria-hidden />
              {wide && <span>{t('slides.pages.back')}</span>}
            </button>
          )}
        </div>
      )}
      <ol className="slides-rail-list">
        {deck.pages.map((page, at) => {
          const waiting = page.comments?.filter(isOpen).length ?? 0;
          return (
            <li
              key={page.id}
              ref={at === index ? current : undefined}
              className="slides-rail-page group/page"
              data-dragged={dragged.includes(page.id)}
              data-skipped={page.skip === true}
              data-gap={
                gap === at ? 'before' : gap === deck.pages.length && at === gap - 1 ? 'after' : ''
              }
              draggable={onChange !== undefined}
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = 'move';
                setDragged(isPicked(page.id) ? ids : [page.id]);
              }}
              onDragOver={(event) => over(event, at)}
              onDrop={(event) => {
                event.preventDefault();
                if (gap !== null) run(movePages(deck, dragged, gap));
                stop();
              }}
              onDragEnd={stop}
              onContextMenu={(event) => openMenu(event, at)}
            >
              <span className="slides-rail-number" data-open={at === index} aria-hidden>
                {at + 1}
                {page.skip && <EyeOff className="h-3 w-3" strokeWidth={1.75} />}
              </span>
              <button
                type="button"
                onClick={(event) => press(event, at)}
                onDoubleClick={() => onWide?.(false)}
                onKeyDown={(event) => onArrow(event, at)}
                aria-label={t('slides.page', { page: at + 1 })}
                aria-current={at === index}
                data-picked={isPicked(page.id)}
                title={page.skip ? t('slides.pages.skipped') : undefined}
                className="no-ix slides-rail-sheet"
              >
                <SlidePageView page={page} styleId={deck.style} />
              </button>
              {at !== index && fresh.includes(page.id) && <AgentBadge text={t('slides.fresh')} />}
              {waiting > 0 && (
                <span className="slides-rail-comments" title={t('slides.comment.title')}>
                  {waiting}
                </span>
              )}
              {onChange && (
                <button
                  type="button"
                  aria-label={t('slides.edit.pageMenu', { page: at + 1 })}
                  aria-haspopup="menu"
                  onClick={(event) => openMenu(event, at)}
                  className="no-ix slides-rail-more"
                >
                  <Ellipsis className="h-3.5 w-3.5" aria-hidden />
                </button>
              )}
            </li>
          );
        })}
        {deck.coming?.map(({ title }, at) => (
          <li
            key={`${deck.pages.length + at}`}
            ref={making && at === 0 ? next : undefined}
            className="slides-rail-page"
            data-testid="slide-coming"
          >
            <span className="slides-rail-number" aria-hidden>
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
      {menu && <SlideMenu {...menu} groups={actions()} onClose={() => setMenu(null)} />}
    </nav>
  );
}
