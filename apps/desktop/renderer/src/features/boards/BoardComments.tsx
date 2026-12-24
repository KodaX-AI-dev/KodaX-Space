// Comments on a board: a pin at each, and the talk beside it. The pins are as large as ever however
// close one is.

import { useRef, useState } from 'react';
import { Check, LoaderCircle } from 'lucide-react';
import type { Board, BoardComment } from '@kodax-space/space-ipc-schema';
import { isBoxed } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { CommentTalk, CommentWrite, isOpen } from '../slides/CommentTalk.js';
import { FloatingPanel } from '../slides/SlidePopover.js';
import { toScreen, type Camera, type Spot } from './boardGeometry.js';

export interface BoardCommentPlace extends Spot {
  readonly item?: string;
}
const PIN =
  'absolute z-[4] flex h-6 min-w-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full rounded-bl-[4px] border-2 border-white px-1 text-[11px] font-semibold text-white shadow-md';

/** At the corner of what it is about, wherever that has gone, or where it was said. */
export function pinSpot({ item: id, x, y }: BoardCommentPlace, board: Board): Spot {
  const item = id ? board.items.find((one) => one.id === id) : undefined;
  return item && isBoxed(item) ? { x: item.x + item.w, y: item.y } : { x, y };
}

export function BoardComments({
  board,
  camera,
  placing,
  shown,
  working,
  isAsked,
  onShow,
  onPlaced,
  onWrite,
  onReply,
  onRemove,
}: {
  readonly board: Board;
  readonly camera: Camera;
  /** A comment about to be written here. */
  readonly placing: BoardCommentPlace | null;
  readonly shown: string | null;
  readonly working: boolean;
  readonly isAsked: (comment: string) => boolean;
  readonly onShow: (comment: string | null) => void;
  readonly onPlaced: () => void;
  readonly onWrite: (place: BoardCommentPlace, text: string, send: boolean) => void;
  readonly onReply: (comment: string, text: string, send: boolean) => void;
  readonly onRemove: (comment: string) => void;
}): JSX.Element {
  const { t } = useI18n();
  const spot = useRef<HTMLSpanElement | null>(null);
  const comments = board.comments ?? [];
  const at = (place: BoardCommentPlace) => {
    const { x, y } = toScreen(camera, pinSpot(place, board));
    return { left: x, top: y };
  };
  return (
    <div data-over-board>
      {comments.map((comment, place) => (
        <Pin
          key={comment.id}
          comment={comment}
          number={place + 1}
          style={at(comment)}
          shown={shown === comment.id}
          asked={isOpen(comment) && isAsked(comment.id)}
          working={working}
          onShow={(on) => onShow(on ? comment.id : null)}
          onReply={(text, send) => onReply(comment.id, text, send)}
          onRemove={() => onRemove(comment.id)}
        />
      ))}
      {placing && (
        <>
          <span ref={spot} className={`${PIN} bg-[#2f6fd6]`} style={at(placing)}>
            {comments.length + 1}
          </span>
          <FloatingPanel
            at={`${placing.item}:${placing.x}:${placing.y}`}
            near={() => spot.current!.getBoundingClientRect()}
            side="right"
            stays
            focus="textarea"
            onClose={onPlaced}
            testId="slide-comment-new"
            className="w-[284px]"
          >
            <CommentWrite
              label={t('slides.comment.placeholder')}
              working={working}
              onWrite={(text, send) => onWrite(placing, text, send)}
            />
          </FloatingPanel>
        </>
      )}
    </div>
  );
}

function Pin({
  comment,
  number,
  style,
  shown,
  asked,
  working,
  onShow,
  onReply,
  onRemove,
}: {
  readonly comment: BoardComment;
  readonly number: number;
  readonly style: { readonly left: number; readonly top: number };
  readonly shown: boolean;
  readonly asked: boolean;
  readonly working: boolean;
  readonly onShow: (shown: boolean) => void;
  readonly onReply: (text: string, send: boolean) => void;
  readonly onRemove: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const pin = useRef<HTMLButtonElement | null>(null);
  const [place, setPlace] = useState(0);
  const waiting = isOpen(comment);
  return (
    <>
      <button
        ref={pin}
        type="button"
        onClick={() => {
          setPlace(place + 1);
          onShow(!shown);
        }}
        aria-label={t('slides.comment.number', { number })}
        aria-expanded={shown}
        data-testid="board-comment-pin"
        data-answered={!waiting}
        data-asked={asked}
        className={`no-ix ${PIN} ${waiting ? 'bg-[#2f6fd6]' : 'bg-[#2e9e6b]'}`}
        style={style}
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
          at={String(place)}
          near={() => pin.current!.getBoundingClientRect()}
          side="right"
          focus="textarea"
          owner={pin}
          onClose={() => onShow(false)}
          testId="slide-comment"
          className="w-[284px]"
        >
          <CommentTalk
            comment={comment}
            number={number}
            asked={asked}
            working={working}
            onReply={onReply}
            onRemove={() => {
              onShow(false);
              onRemove();
            }}
          />
        </FloatingPanel>
      )}
    </>
  );
}
