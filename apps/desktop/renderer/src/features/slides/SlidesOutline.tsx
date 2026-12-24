// The outline of a deck before it is made: every page with what it will say, in the look it will
// have. The user goes over it here, or says in the conversation what to change, and then has it made.

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowDown, ArrowUp, GripVertical, Plus, Sparkles, Trash2 } from 'lucide-react';
import {
  layoutSlidePage,
  slidePageOf,
  type SlideChange,
  type SlidePage,
  type SlidePlan,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';
import { useActivityState } from '../../shell/ActivitySpinner.js';
import { askAgent } from './askAgent.js';
import {
  changeDeck,
  deckSaved,
  endSitting,
  redoDeck,
  setAgentWorking,
  undoDeck,
  useDeckDrafts,
} from './deckDrafts.js';
import { SlidePagePicker } from './SlidePagePicker.js';
import { SlidePageView } from './SlidePageView.js';
import { useSlideSelection } from './slideSelection.js';
import { useOwnDeck } from '../templates/ownTemplates.js';
import { blankPages } from './templates/blank.js';

/** Words changed where they stand; they count once the field is left. */
function PlanField({
  value,
  label,
  placeholder,
  className,
  oneLine = false,
  onSave,
}: {
  readonly value: string;
  readonly label: string;
  readonly placeholder?: string;
  readonly className: string;
  readonly oneLine?: boolean;
  readonly onSave: (value: string) => void;
}): JSX.Element {
  const [text, setText] = useState(value);
  // Taken over before anything is drawn, so that what is then selected is the new text.
  const [known, setKnown] = useState(value);
  if (known !== value) {
    setKnown(value);
    setText(value);
  }
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape' || (oneLine && event.key === 'Enter')) {
      event.preventDefault();
      event.currentTarget.blur();
    }
  };
  return (
    <textarea
      rows={1}
      value={text}
      aria-label={label}
      placeholder={placeholder}
      onChange={(event) => setText(event.target.value)}
      onKeyDown={onKeyDown}
      onBlur={() => {
        const next = text.trim();
        if (oneLine && next === '') setText(value);
        else if (next !== value) onSave(next);
      }}
      className={`slide-plan-field ${className}`}
    />
  );
}

export function SlidesOutline({
  id,
  sessionId,
}: {
  readonly id: string;
  readonly sessionId: string;
}): JSX.Element {
  const { t, effectiveLocale } = useI18n();
  const { deck, version } = useDeckDrafts((state) => state.drafts[id]!);
  const { isStreaming } = useActivityState();
  const [dragged, setDragged] = useState<number | null>(null);
  /** The gap the dragged page would drop into, counted in pages before it. */
  const [gap, setGap] = useState<number | null>(null);
  const root = useRef<HTMLDivElement | null>(null);
  const list = useRef<HTMLOListElement | null>(null);
  /** The row of a page just added, whose title is the next thing to write. */
  const [added, setAdded] = useState<number | null>(null);
  // With the row itself, not a frame later: whatever is typed by then would be lost.
  useLayoutEffect(() => {
    if (added === null) return;
    const field = list.current?.children[added]?.querySelector('textarea');
    field?.focus();
    field?.select();
    setAdded(null);
  }, [added]);
  const coming = deck.coming ?? [];
  const cover = deck.pages[0]!;
  const { look } = useSlideSelection.getState();

  useEffect(() => setAgentWorking(id, isStreaming), [id, isStreaming]);
  // "The second page" and "the outline" mean something in the conversation.
  useEffect(() => {
    look({ sessionId, artifactId: id, version, pageId: cover.id, pageNumber: 1, planning: true });
  }, [look, sessionId, id, version, cover.id]);
  useEffect(
    () => () => {
      endSitting(id);
      look(null);
    },
    [id, look],
  );

  const change = (changes: readonly SlideChange[]): void => void changeDeck(id, changes);
  const plan = (next: readonly SlidePlan[]): void => change([{ op: 'plan', coming: [...next] }]);
  const edit = (at: number, part: Partial<SlidePlan>): void =>
    plan(coming.map((item, place) => (place === at ? { ...item, ...part } : item)));
  const move = (from: number, to: number): void => {
    const at = to > from ? to - 1 : to;
    if (at === from || at < 0 || at >= coming.length) return;
    const rest = coming.filter((_, place) => place !== from);
    plan([...rest.slice(0, at), coming[from]!, ...rest.slice(at)]);
  };
  const addAfter = (at: number, layout: string): void => {
    const blank = { title: t('slides.plan.newTitle'), layout };
    plan([...coming.slice(0, at + 1), blank, ...coming.slice(at + 1)]);
    setAdded(at + 2);
  };
  const stop = (): void => {
    setDragged(null);
    setGap(null);
  };
  const start = (): void => {
    change([{ op: 'start' }]);
    void deckSaved(id).then(() => askAgent(t('slides.plan.startAsk')));
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if ((event.target as HTMLElement).closest('textarea')) return;
    if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'z') return;
    event.preventDefault();
    (event.shiftKey ? redoDeck : undoDeck)(id);
  };

  const blanks = blankPages(effectiveLocale);
  const own = useOwnDeck(deck.template);
  /** What the page will look like, with sample words where its own are not written yet. */
  const sketch = ({ title, layout }: SlidePlan): SlidePage => {
    const page = own?.pages.find((one) => one.id === layout);
    // As it is in the template, but for the words nobody has written yet.
    if (page)
      return slidePageOf('sketch', { layout: 'own', from: page.id, title, page }, deck.style);
    const blank = blanks.find((one) => one.layout === layout) ?? blanks[0]!;
    return layoutSlidePage('sketch', { ...blank, title }, deck.style);
  };
  const layoutName = (layout: string | undefined): string => {
    const at = own?.pages.findIndex((page) => page.id === layout) ?? -1;
    if (at >= 0) return t('templates.own.page', { page: at + 1 });
    return blanks.some((page) => page.layout === layout)
      ? t(`slides.layout.${layout}` as MessageKey)
      : t('slides.layout.points');
  };
  const coverTitle = cover.elements.find((element) => element.id === 'title');
  const tool = 'slide-plan-tool';

  return (
    <div
      ref={root}
      className="slides-outline"
      data-testid="slides-outline"
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[860px] px-6 pb-8 pt-7">
          <h2 className="text-xl font-semibold tracking-tight text-fg-primary">
            {t('slides.plan.title')}
          </h2>
          <p className="mt-1.5 text-[13px] leading-5 text-fg-muted">
            {t('slides.plan.hint', { count: coming.length + 1 })}
          </p>
          <ol ref={list} className="mt-5 space-y-2.5">
            <li className="slide-plan-row">
              <span className="slide-plan-number">1</span>
              <span className="slide-plan-sketch">
                <SlidePageView page={cover} styleId={deck.style} />
              </span>
              <span className="min-w-0 flex-1 py-0.5">
                {coverTitle?.type === 'text' && (
                  <PlanField
                    oneLine
                    value={coverTitle.text.replaceAll('\n', '')}
                    label={t('slides.plan.titleOf', { page: 1 })}
                    className="text-[15px] font-semibold text-fg-primary"
                    onSave={(text) =>
                      change([{ op: 'text', page: cover.id, element: 'title', text }])
                    }
                  />
                )}
                <span className="block px-2 pt-0.5 text-xs text-fg-muted">
                  {t('slides.layout.cover')}
                </span>
              </span>
            </li>
            {coming.map((item, at) => (
              <li
                key={at}
                className="slide-plan-row group"
                data-testid="slide-plan"
                data-dragged={dragged === at}
                data-gap={gap === at ? 'before' : gap === at + 1 ? 'after' : undefined}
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
              >
                <span
                  className="slide-plan-number cursor-grab"
                  title={t('slides.plan.drag')}
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setDragImage(event.currentTarget.closest('li')!, 12, 24);
                    setDragged(at);
                  }}
                  onDragEnd={stop}
                >
                  {at + 2}
                  <GripVertical className="h-3.5 w-3.5 opacity-40" aria-hidden />
                </span>
                <SlidePagePicker
                  label={t('slides.plan.layout', { page: at + 2 })}
                  styleId={deck.style}
                  buttonClass="slide-plan-sketch"
                  button={<SlidePageView page={sketch(item)} styleId={deck.style} />}
                  template={deck.template}
                  onPick={({ layout }) => edit(at, { layout })}
                  onOwn={(page) => edit(at, { layout: page.id })}
                />
                <span className="min-w-0 flex-1 py-0.5">
                  <PlanField
                    oneLine
                    value={item.title}
                    label={t('slides.plan.titleOf', { page: at + 2 })}
                    className="text-[15px] font-semibold text-fg-primary"
                    onSave={(title) => edit(at, { title })}
                  />
                  <PlanField
                    value={item.about ?? ''}
                    label={t('slides.plan.aboutOf', { page: at + 2 })}
                    placeholder={t('slides.plan.about')}
                    className="text-[13px] leading-5 text-fg-secondary"
                    onSave={(about) => edit(at, { about })}
                  />
                  <span className="block px-2 pt-0.5 text-xs text-fg-muted">
                    {layoutName(item.layout)}
                  </span>
                </span>
                <span className="slide-plan-tools">
                  <button
                    type="button"
                    className={tool}
                    disabled={at === 0}
                    onClick={() => move(at, at - 1)}
                    aria-label={t('slides.plan.up', { page: at + 2 })}
                    title={t('slides.edit.pageUp')}
                  >
                    <ArrowUp className="h-4 w-4" aria-hidden />
                  </button>
                  <button
                    type="button"
                    className={tool}
                    disabled={at === coming.length - 1}
                    onClick={() => move(at, at + 2)}
                    aria-label={t('slides.plan.down', { page: at + 2 })}
                    title={t('slides.edit.pageDown')}
                  >
                    <ArrowDown className="h-4 w-4" aria-hidden />
                  </button>
                  <SlidePagePicker
                    label={t('slides.plan.addAfter', { page: at + 2 })}
                    styleId={deck.style}
                    buttonClass={tool}
                    button={<Plus className="h-4 w-4" aria-hidden />}
                    template={deck.template}
                    onPick={({ layout }) => addAfter(at, layout)}
                    onOwn={(page) => addAfter(at, page.id)}
                  />
                  <button
                    type="button"
                    className={tool}
                    disabled={coming.length === 1}
                    onClick={() => {
                      plan(coming.filter((_, place) => place !== at));
                      // The button is gone with its row; undo is to find its way here all the same.
                      root.current?.focus();
                    }}
                    aria-label={t('slides.plan.remove', { page: at + 2 })}
                    title={t('slides.edit.deletePage')}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </button>
                </span>
              </li>
            ))}
          </ol>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-4 border-t border-border-default bg-surface-4 px-6 py-3.5">
        <p className="min-w-0 flex-1 text-[13px] text-fg-muted" role="status">
          {t(isStreaming ? 'slides.plan.working' : 'slides.plan.orSay')}
        </p>
        <button
          type="button"
          disabled={isStreaming}
          onClick={start}
          className="btn-accent inline-flex h-10 shrink-0 items-center gap-2 rounded-full px-6 text-[15px] font-medium disabled:opacity-50"
        >
          <Sparkles className="h-4 w-4" aria-hidden />
          {t('slides.plan.start')}
        </button>
      </div>
    </div>
  );
}
