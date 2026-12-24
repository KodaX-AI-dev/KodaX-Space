// Comments pinned to a page or drawn around something on it. They are for the agent: it reads
// them, does what they ask and answers below them. A comment is part of the deck, so it is still
// there tomorrow and never exported.

import { useRef, useState } from 'react';
import { ArrowUp, Check, LoaderCircle, Trash2 } from 'lucide-react';
import {
  SLIDE_HEIGHT,
  SLIDE_WIDTH,
  strokesBox,
  type SlideComment,
  type SlideDeck,
  type SlideElement,
  type SlidePage,
  type SlideStroke,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { FloatingPanel } from './SlidePopover.js';
import { SlideMarksLayer, type MarkTool } from './SlideMarks.js';
import { slideUnit } from './SlidePageView.js';

/** Where a new comment goes, before anything is written. */
export interface CommentPlace {
  readonly element?: string;
  readonly x: number;
  readonly y: number;
  readonly marks?: readonly SlideStroke[];
}

/** A comment about what is drawn around hangs on the upper right corner of the drawing. */
export function placeOfMarks(marks: readonly SlideStroke[]): CommentPlace | null {
  if (marks.length === 0) return null;
  const { x, y, w } = strokesBox(marks);
  return { x: x + w, y, marks };
}

/** Waiting for the agent: the last word is the user's. */
export const isOpen = (comment: SlideComment): boolean => comment.thread.at(-1)!.by === 'user';

export const openComments = (
  deck: SlideDeck,
): readonly { readonly page: SlidePage; readonly comment: SlideComment }[] =>
  deck.pages.flatMap((page) =>
    (page.comments ?? []).filter(isOpen).map((comment) => ({ page, comment })),
  );

const elementOf = (place: CommentPlace, page: SlidePage): SlideElement | undefined =>
  page.elements.find((element) => element.id === place.element);

/** At the corner of its element, wherever that is now; inside the page in any case. */
function pinAt(place: CommentPlace, page: SlidePage): { left: string; top: string } {
  const on = elementOf(place, page);
  const [x, y] = on ? [on.x + Math.min(on.w, 1100), on.y] : [place.x, place.y];
  return {
    left: slideUnit(Math.min(SLIDE_WIDTH - 24, Math.max(24, x))),
    top: slideUnit(Math.min(SLIDE_HEIGHT - 24, Math.max(24, y))),
  };
}

/** Return sends it to the agent; while that is busy, it is kept until the agent is free. */
function Write({
  label,
  working,
  canSendAlone = false,
  onWrite,
}: {
  readonly label: string;
  readonly working: boolean;
  /** There is something to send already, without another word. */
  readonly canSendAlone?: boolean;
  readonly onWrite: (text: string, send: boolean) => void;
}): JSX.Element {
  const { t } = useI18n();
  const [text, setText] = useState('');
  const empty = text.trim() === '';
  const write = (send: boolean): void => {
    if (empty && !(send && canSendAlone)) return;
    onWrite(text.trim(), send);
    setText('');
  };
  return (
    <>
      <textarea
        value={text}
        rows={2}
        maxLength={1000}
        placeholder={label}
        aria-label={label}
        data-testid="slide-comment-text"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          write(!working);
        }}
        className="block w-full resize-none rounded-lg bg-surface-2 px-2.5 py-1.5 text-[13px] leading-5 text-fg-primary outline-none placeholder:text-fg-muted"
      />
      <div className="mt-2 flex items-center justify-end gap-1.5">
        <button
          type="button"
          disabled={empty}
          onClick={() => write(false)}
          title={t('slides.comment.keepHint')}
          className="slide-tool !px-2"
        >
          {t('slides.comment.keep')}
        </button>
        <button
          type="button"
          disabled={working || (empty && !canSendAlone)}
          onClick={() => write(true)}
          title={working ? t('slides.comment.busy') : undefined}
          className="btn-accent inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-xs disabled:opacity-40"
        >
          {t('slides.comment.send')}
          <ArrowUp className="h-3.5 w-3.5" aria-hidden />
        </button>
      </div>
    </>
  );
}

const PIN =
  'pointer-events-auto absolute -ml-3 -mt-3 flex h-6 min-w-6 items-center justify-center rounded-full rounded-bl-[4px] border-2 border-white px-1 text-[11px] font-semibold tabular-nums text-white shadow-md';

interface Actions {
  /** The agent is busy with something, these comments or not. */
  readonly working: boolean;
  /** Handed to the agent, which has not answered yet. */
  readonly isAsked: (comment: string) => boolean;
  readonly onReply: (comment: string, text: string, send: boolean) => void;
  readonly onRemove: (comment: string) => void;
}

function Pin({
  comment,
  number,
  page,
  shown,
  onShow,
  onPoint,
  working,
  isAsked,
  onReply,
  onRemove,
}: Actions & {
  readonly comment: SlideComment;
  readonly number: number;
  readonly page: SlidePage;
  readonly shown: boolean;
  readonly onShow: (shown: boolean) => void;
  /** The pointer is on it, or has left. */
  readonly onPoint: (on: boolean) => void;
}): JSX.Element {
  const { t } = useI18n();
  const pin = useRef<HTMLButtonElement | null>(null);
  const waiting = isOpen(comment);
  const asked = waiting && isAsked(comment.id);
  const remove = t(waiting ? 'common.delete' : 'slides.comment.done');
  return (
    <>
      <button
        ref={pin}
        type="button"
        onPointerDown={(event) => event.stopPropagation()}
        onPointerEnter={() => onPoint(true)}
        onPointerLeave={() => onPoint(false)}
        onClick={() => onShow(!shown)}
        aria-label={t('slides.comment.number', { number })}
        aria-expanded={shown}
        data-testid="slide-comment-pin"
        data-answered={!waiting}
        data-asked={asked}
        className={`no-ix ${PIN} ${waiting ? 'bg-[#2f6fd6]' : 'bg-[#2e9e6b]'}`}
        style={pinAt(comment, page)}
      >
        {asked ? (
          <LoaderCircle className="h-3.5 w-3.5 animate-spin" strokeWidth={2.5} aria-hidden />
        ) : waiting ? (
          number
        ) : (
          <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden />
        )}
      </button>
      {shown && (
        <FloatingPanel
          near={() => pin.current!.getBoundingClientRect()}
          side="right"
          focus="textarea"
          owner={pin}
          onClose={() => onShow(false)}
          testId="slide-comment"
          className="w-[284px]"
        >
          <div className="mb-1.5 flex h-6 items-center text-xs text-fg-muted">
            {t('slides.comment.number', { number })}
            <button
              type="button"
              title={remove}
              aria-label={remove}
              onClick={() => {
                onShow(false);
                onRemove(comment.id);
              }}
              className="slide-tool -mr-1 ml-auto"
            >
              {waiting ? (
                <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
              ) : (
                <Check className="h-4 w-4" strokeWidth={2} aria-hidden />
              )}
            </button>
          </div>
          <ol className="mb-2.5 max-h-[260px] space-y-2.5 overflow-y-auto">
            {comment.thread.map(({ by, text }, place) => (
              <li key={place} className="text-[13px] leading-5">
                <span
                  className={`block text-xs ${by === 'agent' ? 'text-[#2e9e6b]' : 'text-fg-muted'}`}
                >
                  {t(by === 'agent' ? 'slides.comment.agent' : 'slides.comment.me')}
                </span>
                <span className="whitespace-pre-wrap text-fg-primary">{text}</span>
              </li>
            ))}
            {asked && (
              <li className="flex items-center gap-1.5 text-xs text-[#2f6fd6]" role="status">
                <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden />
                {t('slides.edit.asking')}
              </li>
            )}
          </ol>
          <Write
            label={t('slides.comment.more')}
            working={working}
            canSendAlone={waiting}
            onWrite={(text, send) => onReply(comment.id, text, send)}
          />
        </FloatingPanel>
      )}
    </>
  );
}

export function SlideComments({
  page,
  placing,
  tool,
  onStroke,
  onPlaced,
  onWrite,
  ...actions
}: Actions & {
  readonly page: SlidePage;
  /** A comment about to be written here. */
  readonly placing: CommentPlace | null;
  /** What the pointer does on the page while someone is commenting. */
  readonly tool: MarkTool | null;
  readonly onStroke: (stroke: SlideStroke) => void;
  /** Nothing is to be written after all. */
  readonly onPlaced: () => void;
  /** Gives back the id of the comment, which is new. */
  readonly onWrite: (place: CommentPlace, text: string, send: boolean) => string | null;
}): JSX.Element {
  const { t } = useI18n();
  const spot = useRef<HTMLSpanElement | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  const [pointed, setPointed] = useState<string | null>(null);
  const comments = page.comments ?? [];
  const about = placing ?? comments.find(({ id }) => id === (pointed ?? shown));
  return (
    <>
      {(about || tool) && (
        <SlideMarksLayer
          strokes={about?.marks ?? []}
          around={about && elementOf(about, page)}
          tool={tool === 'point' ? null : tool}
          onStroke={onStroke}
        />
      )}
      {comments.map((comment, at) => (
        <Pin
          key={comment.id}
          {...actions}
          comment={comment}
          number={at + 1}
          page={page}
          shown={shown === comment.id}
          onShow={(on) => setShown(on ? comment.id : null)}
          onPoint={(on) => setPointed(on ? comment.id : null)}
        />
      ))}
      {placing && (
        <>
          <span ref={spot} className={`${PIN} bg-[#2f6fd6]`} style={pinAt(placing, page)}>
            {comments.length + 1}
          </span>
          <FloatingPanel
            at={`${placing.element}:${placing.x}:${placing.y}`}
            near={() => spot.current!.getBoundingClientRect()}
            side="right"
            stays
            focus="textarea"
            onClose={onPlaced}
            testId="slide-comment-new"
            className="w-[284px]"
          >
            <Write
              label={t('slides.comment.placeholder')}
              working={actions.working}
              onWrite={(text, send) => {
                const id = onWrite(placing, text, send);
                // Once it is sent, what the agent makes of it is seen right here.
                if (send) setShown(id);
              }}
            />
          </FloatingPanel>
        </>
      )}
    </>
  );
}
