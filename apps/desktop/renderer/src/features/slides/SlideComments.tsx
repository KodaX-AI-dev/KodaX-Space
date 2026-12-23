// Comments pinned to a page. They are for the agent: it reads them, does what they ask and answers
// below them. A comment is part of the deck, so it is still there tomorrow and never exported.

import { useRef, useState } from 'react';
import { ArrowUp, Check } from 'lucide-react';
import {
  SLIDE_HEIGHT,
  SLIDE_WIDTH,
  type SlideChange,
  type SlideComment,
  type SlideDeck,
  type SlidePage,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { FloatingPanel } from './SlidePopover.js';
import { slideUnit } from './SlidePageView.js';

/** Where a new comment goes, before anything is written. */
export interface CommentPlace {
  readonly element?: string;
  readonly x: number;
  readonly y: number;
}

/** Waiting for the agent: the last word is the user's. */
export const isOpen = (comment: SlideComment): boolean => comment.thread.at(-1)!.by === 'user';

export const openComments = (
  deck: SlideDeck,
): readonly { readonly page: number; readonly comment: SlideComment }[] =>
  deck.pages.flatMap((page, at) =>
    (page.comments ?? []).filter(isOpen).map((comment) => ({ page: at + 1, comment })),
  );

/** At the corner of its element, wherever that is now; inside the page in any case. */
function pinAt(place: CommentPlace, page: SlidePage): { left: string; top: string } {
  const on = page.elements.find((element) => element.id === place.element);
  const [x, y] = on ? [on.x + Math.min(on.w, 1100), on.y] : [place.x, place.y];
  return {
    left: slideUnit(Math.min(SLIDE_WIDTH - 24, Math.max(24, x))),
    top: slideUnit(Math.min(SLIDE_HEIGHT - 24, Math.max(24, y))),
  };
}

function Write({
  label,
  onWrite,
}: {
  readonly label: string;
  readonly onWrite: (text: string) => void;
}): JSX.Element {
  const { t } = useI18n();
  const [text, setText] = useState('');
  const send = (): void => {
    if (text.trim() !== '') onWrite(text.trim());
    setText('');
  };
  return (
    <div className="flex items-end gap-1.5 rounded-lg bg-surface-2 py-1 pl-2.5 pr-1">
      <textarea
        autoFocus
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
          send();
        }}
        className="min-w-0 flex-1 resize-none bg-transparent py-1 text-[13px] leading-5 text-fg-primary outline-none placeholder:text-fg-muted"
      />
      <button
        type="button"
        disabled={text.trim() === ''}
        onClick={send}
        aria-label={t('slides.comment.add')}
        className="mb-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-accent text-accent-fg disabled:opacity-30"
      >
        <ArrowUp className="h-3.5 w-3.5" aria-hidden />
      </button>
    </div>
  );
}

const PIN =
  'pointer-events-auto absolute -ml-3 -mt-3 flex h-6 min-w-6 items-center justify-center rounded-full rounded-bl-[4px] border-2 border-white px-1 text-[11px] font-semibold tabular-nums text-white shadow-md';

function Pin({
  comment,
  number,
  page,
  onChange,
  onSend,
}: {
  readonly comment: SlideComment;
  readonly number: number;
  readonly page: SlidePage;
  readonly onChange: (changes: readonly SlideChange[]) => void;
  readonly onSend: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const pin = useRef<HTMLButtonElement | null>(null);
  const [shown, setShown] = useState(false);
  const waiting = isOpen(comment);
  const at = { page: page.id, comment: comment.id };
  return (
    <>
      <button
        ref={pin}
        type="button"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={() => setShown(!shown)}
        aria-label={t('slides.comment.number', { number })}
        aria-expanded={shown}
        data-testid="slide-comment-pin"
        data-answered={!waiting}
        className={`no-ix ${PIN} ${waiting ? 'bg-[#2f6fd6]' : 'bg-[#2e9e6b]'}`}
        style={pinAt(comment, page)}
      >
        {waiting ? number : <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden />}
      </button>
      {shown && (
        <FloatingPanel
          near={() => pin.current!.getBoundingClientRect()}
          side="right"
          owner={pin}
          onClose={() => setShown(false)}
          testId="slide-comment"
          className="w-[272px]"
        >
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
          </ol>
          <Write
            label={t('slides.comment.more')}
            onWrite={(text) => onChange([{ op: 'reply', ...at, text, by: 'user' }])}
          />
          <div className="mt-2.5 flex gap-1.5">
            <button
              type="button"
              onClick={() => {
                setShown(false);
                onChange([{ op: 'remove_comment', ...at }]);
              }}
              className="slide-field slide-field--button"
            >
              {t(waiting ? 'common.delete' : 'slides.comment.done')}
            </button>
            {waiting && (
              <button
                type="button"
                onClick={() => {
                  setShown(false);
                  onSend();
                }}
                className="btn-accent ml-auto h-7 rounded-md px-2.5 text-xs"
              >
                {t('slides.comment.send')}
              </button>
            )}
          </div>
        </FloatingPanel>
      )}
    </>
  );
}

export function SlideComments({
  page,
  placing,
  onPlaced,
  onChange,
  onSend,
}: {
  readonly page: SlidePage;
  /** A comment about to be written here. */
  readonly placing: CommentPlace | null;
  readonly onPlaced: () => void;
  readonly onChange: (changes: readonly SlideChange[]) => void;
  /** Hands all open comments to the agent. */
  readonly onSend: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const spot = useRef<HTMLSpanElement | null>(null);
  const comments = page.comments ?? [];
  return (
    <>
      {comments.map((comment, at) => (
        <Pin
          key={comment.id}
          comment={comment}
          number={at + 1}
          page={page}
          onChange={onChange}
          onSend={onSend}
        />
      ))}
      {placing && (
        <>
          <span ref={spot} className={`${PIN} bg-[#2f6fd6]`} style={pinAt(placing, page)}>
            {comments.length + 1}
          </span>
          <FloatingPanel
            // Another place is another panel.
            key={`${placing.element}:${placing.x}:${placing.y}`}
            near={() => spot.current!.getBoundingClientRect()}
            side="right"
            onClose={onPlaced}
            testId="slide-comment-new"
            className="w-[272px]"
          >
            <Write
              label={t('slides.comment.placeholder')}
              onWrite={(text) => {
                onChange([{ op: 'comment', page: page.id, ...placing, text }]);
                onPlaced();
              }}
            />
          </FloatingPanel>
        </>
      )}
    </>
  );
}
