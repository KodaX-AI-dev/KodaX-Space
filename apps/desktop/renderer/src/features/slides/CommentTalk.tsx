// What is said below a comment, and the place to say more. Decks and documents have it in common.

import { useState } from 'react';
import { ArrowUp, Check, LoaderCircle, Trash2 } from 'lucide-react';
import type { SlideComment } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';

type Thread = Pick<SlideComment, 'thread'>;
/** Waiting for the agent: the last word is the user's. */
export const isOpen = (comment: Thread): boolean => comment.thread.at(-1)!.by === 'user';

/** Return sends it to the agent; while that is busy, it is kept until the agent is free. */
export function CommentWrite({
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
      <div className="mt-2 flex flex-wrap items-center justify-end gap-1">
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
          className="btn-accent inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-md px-2.5 text-xs disabled:opacity-40"
        >
          {t('slides.comment.send')}
          <ArrowUp className="h-3.5 w-3.5" aria-hidden />
        </button>
      </div>
    </>
  );
}

export function CommentTalk({
  comment,
  number,
  asked,
  working,
  onReply,
  onRemove,
}: {
  readonly comment: Thread;
  readonly number: number;
  /** Handed to the agent, which has not answered yet. */
  readonly asked: boolean;
  /** The agent is busy with something, this comment or not. */
  readonly working: boolean;
  readonly onReply: (text: string, send: boolean) => void;
  readonly onRemove: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const waiting = isOpen(comment);
  const remove = t(waiting ? 'common.delete' : 'slides.comment.done');
  return (
    <>
      <div className="mb-1.5 flex h-6 items-center text-xs text-fg-muted">
        {t('slides.comment.number', { number })}
        <button
          type="button"
          title={remove}
          aria-label={remove}
          onClick={onRemove}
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
      <CommentWrite
        label={t('slides.comment.more')}
        working={working}
        canSendAlone={waiting}
        onWrite={onReply}
      />
    </>
  );
}
