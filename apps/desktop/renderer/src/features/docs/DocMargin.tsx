// Beside the text: what has been remarked on it, and what the agent has changed in it. Each stands
// at the height of the block it is about.

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { Check, LoaderCircle, Sparkles, Undo2 } from 'lucide-react';
import { blockWords, type Doc, type DocBlock } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { CommentTalk, CommentWrite, isOpen } from '../slides/CommentTalk.js';
import { FloatingPanel } from '../slides/SlidePopover.js';
import { keepsTyping } from '../slides/slidePart.js';
import { docDiff } from './docDiff.js';
import type { DocChanged } from './docDrafts.js';

/** What a new comment is about: a block, and the words of it that were marked. */
export interface DocCommentPlace {
  readonly block: string;
  readonly quote: string;
}

/** The words of a comment, wherever they stand in the block now. */
function rangeOf(block: HTMLElement, words: string): Range | null {
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  const start = nodes
    .map((node) => node.data)
    .join('')
    .indexOf(words);
  if (words === '' || start < 0) return null;
  const range = new Range();
  let at = 0;
  for (const node of nodes) {
    const end = at + node.data.length;
    if (start >= at && start < end) range.setStart(node, start - at);
    if (start + words.length > at && start + words.length <= end) {
      range.setEnd(node, start + words.length - at);
      return range;
    }
    at = end;
  }
  return null;
}

/** How high each block stands on the paper, measured whenever the text is drawn anew. */
function useTops(blocks: readonly string[]): ReadonlyMap<string, number> {
  const [editor] = useLexicalComposerContext();
  const [tops, setTops] = useState<ReadonlyMap<string, number>>(new Map());
  const wanted = blocks.join();
  const measure = useCallback(() => {
    const root = editor.getRootElement();
    if (!root) return;
    const next = new Map<string, number>();
    for (const id of wanted.split(',')) {
      const node = root.querySelector<HTMLElement>(`:scope > [data-doc-block="${id}"]`);
      if (node) next.set(id, node.offsetTop);
    }
    setTops((now) =>
      now.size === next.size && [...next].every(([id, top]) => now.get(id) === top) ? now : next,
    );
  }, [editor, wanted]);
  useLayoutEffect(() => {
    measure();
    const root = editor.getRootElement();
    const observer = new ResizeObserver(measure);
    if (root) observer.observe(root);
    const off = editor.registerUpdateListener(() => requestAnimationFrame(measure));
    return () => {
      observer.disconnect();
      off();
    };
  }, [editor, measure]);
  return tops;
}

function ChangeCard({
  before,
  after,
  onUndo,
  onKeep,
}: {
  readonly before: DocBlock | null;
  readonly after: DocBlock;
  readonly onUndo: () => void;
  readonly onKeep: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const [was, is] = [before ? blockWords(before) : '', blockWords(after)];
  return (
    <>
      <p className="mb-1.5 text-xs text-fg-muted">
        {t(before ? 'docs.change.changed' : 'docs.change.added')}
      </p>
      {before && (
        <p className="mb-3 max-h-[260px] overflow-y-auto whitespace-pre-wrap text-[13px] leading-6 text-fg-primary">
          {was === is
            ? t('docs.change.looks')
            : docDiff(was, is).map(({ kind, text }, at) =>
                kind === 'same' ? (
                  <span key={at}>{text}</span>
                ) : kind === 'gone' ? (
                  <del key={at} className="doc-gone">
                    {text}
                  </del>
                ) : (
                  <ins key={at} className="doc-new">
                    {text}
                  </ins>
                ),
              )}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-1.5">
        <button type="button" onClick={onUndo} className="slide-field slide-field--button">
          <Undo2 className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
          {t(before ? 'docs.change.undo' : 'docs.change.remove')}
        </button>
        <button
          type="button"
          onClick={onKeep}
          className="btn-accent inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-xs"
        >
          <Check className="h-3.5 w-3.5" aria-hidden />
          {t('docs.change.keep')}
        </button>
      </div>
    </>
  );
}

export function DocMargin({
  doc,
  changed,
  shown,
  placing,
  width,
  working,
  isAsked,
  onShow,
  onWrite,
  onPlaced,
  onReply,
  onRemove,
  onKeep,
  onUndo,
}: {
  readonly doc: Doc;
  readonly changed: DocChanged;
  /** The comment or the changed block that is open, by id. */
  readonly shown: string | null;
  readonly placing: DocCommentPlace | null;
  /** How wide a card beside the text can be; without room for one it opens over the page. */
  readonly width: number | null;
  readonly working: boolean;
  readonly isAsked: (comment: string) => boolean;
  readonly onShow: (id: string | null) => void;
  readonly onWrite: (place: DocCommentPlace, text: string, send: boolean) => void;
  readonly onPlaced: () => void;
  readonly onReply: (comment: string, text: string, send: boolean) => void;
  readonly onRemove: (comment: string) => void;
  readonly onKeep: (block: string) => void;
  readonly onUndo: (block: string) => void;
}): JSX.Element {
  const { t } = useI18n();
  const [editor] = useLexicalComposerContext();
  const comments = doc.comments ?? [];
  const known = new Map(doc.blocks.map((block) => [block.id, block]));
  const marks = [
    ...comments.map((comment) => ({
      kind: 'comment' as const,
      id: comment.id,
      block: comment.block,
    })),
    ...Object.keys(changed).map((block) => ({ kind: 'change' as const, id: block, block })),
  ].filter(({ block }) => known.has(block));
  const tops = useTops([...marks.map(({ block }) => block), ...(placing ? [placing.block] : [])]);
  const spot = useRef<HTMLSpanElement | null>(null);

  // The words themselves are marked where they stand, without a trace in the text.
  const quotes = [
    ...comments.map(({ block, quote = '' }) => ({ block, quote })),
    ...(placing ? [placing] : []),
  ];
  const said = JSON.stringify(quotes);
  const changes = Object.keys(changed).join();
  useEffect(() => {
    const root = editor.getRootElement();
    const draw = (): void => {
      const of = (id: string): HTMLElement | null =>
        root?.querySelector(`:scope > [data-doc-block="${id}"]`) ?? null;
      const ranges = (JSON.parse(said) as DocCommentPlace[]).flatMap(({ block, quote }) => {
        const node = of(block);
        return (node && rangeOf(node, quote)) ?? [];
      });
      CSS.highlights.set('doc-comment', new Highlight(...ranges));
      const fresh = new Set(changes.split(',').filter(Boolean));
      for (const node of root?.children ?? [])
        if (node instanceof HTMLElement)
          node.toggleAttribute('data-changed', fresh.has(node.dataset.docBlock ?? ''));
    };
    draw();
    const off = editor.registerUpdateListener(() => requestAnimationFrame(draw));
    return () => {
      off();
      CSS.highlights.delete('doc-comment');
    };
  }, [editor, said, changes]);

  const writing = placing && (
    <>
      {placing.quote && (
        <p className="mb-2 line-clamp-2 border-l-2 border-[#f1c40f] pl-2 text-xs text-fg-muted">
          {placing.quote}
        </p>
      )}
      <CommentWrite
        label={t('slides.comment.placeholder')}
        working={working}
        onWrite={(text, send) => onWrite(placing, text, send)}
      />
    </>
  );
  /** Several on one block stand side by side. */
  const places = new Map<string, number>();
  return (
    <div className="doc-margin">
      {marks.map(({ kind, id, block }) => {
        const at = places.get(block) ?? 0;
        places.set(block, at + 1);
        const comment = kind === 'comment' ? comments.find((item) => item.id === id)! : null;
        const waiting = comment !== null && isOpen(comment);
        const asked = waiting && isAsked(id);
        const number = comment ? comments.indexOf(comment) + 1 : 0;
        const label = comment ? t('slides.comment.number', { number }) : t('docs.change.changed');
        const open = shown === id;
        return (
          <span
            key={`${kind}:${id}`}
            className="absolute"
            style={{ top: tops.get(block) ?? 0, left: at * 26 }}
            hidden={!tops.has(block)}
          >
            <button
              type="button"
              onClick={() => onShow(open ? null : id)}
              aria-label={label}
              aria-expanded={open}
              title={label}
              className="no-ix doc-pin"
              data-kind={kind}
              data-testid={comment ? 'doc-comment-pin' : 'doc-change-pin'}
              data-answered={comment ? !waiting : undefined}
              data-asked={asked}
            >
              {!comment ? (
                <Sparkles className="h-3 w-3" strokeWidth={2} aria-hidden />
              ) : asked ? (
                <LoaderCircle className="h-3.5 w-3.5 animate-spin" strokeWidth={2.5} aria-hidden />
              ) : waiting ? (
                number
              ) : (
                <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden />
              )}
            </button>
            {open && (
              <PinPanel id={id} width={width} onClose={() => onShow(null)}>
                {comment ? (
                  <CommentTalk
                    comment={comment}
                    number={number}
                    asked={asked}
                    working={working}
                    onReply={(text, send) => onReply(id, text, send)}
                    onRemove={() => {
                      onShow(null);
                      onRemove(id);
                    }}
                  />
                ) : (
                  <ChangeCard
                    before={changed[id] ?? null}
                    after={known.get(id)!}
                    onUndo={() => {
                      onShow(null);
                      onUndo(id);
                    }}
                    onKeep={() => {
                      onShow(null);
                      onKeep(id);
                    }}
                  />
                )}
              </PinPanel>
            )}
          </span>
        );
      })}
      {placing && tops.has(placing.block) && (
        <span className="absolute" style={{ top: tops.get(placing.block), left: 0 }}>
          <span ref={spot} className="doc-pin" data-kind="comment">
            {comments.length + 1}
          </span>
          {width === null ? (
            <FloatingPanel
              at={placing.block}
              near={() => spot.current!.getBoundingClientRect()}
              stays
              focus="textarea"
              onClose={onPlaced}
              testId="doc-comment-new"
              className="w-[284px]"
            >
              {writing}
            </FloatingPanel>
          ) : (
            <AsideCard width={width} stays onClose={onPlaced} testId="doc-comment-new">
              {writing}
            </AsideCard>
          )}
        </span>
      )}
    </div>
  );
}

/** Beside the text, which has moved over for it; it goes along when the page is scrolled. */
function AsideCard({
  width,
  stays = false,
  testId,
  onClose,
  children,
}: {
  readonly width: number;
  /** A press elsewhere leaves it open: there may be something written in it. */
  readonly stays?: boolean;
  readonly testId: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
}): JSX.Element {
  const card = useRef<HTMLDivElement | null>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    card.current!.querySelector('textarea')?.focus({ preventScroll: true });
    const onPointer = (event: PointerEvent): void => {
      const target = event.target as Element;
      if (stays || card.current?.contains(target)) return;
      if (!target.closest?.('[data-floating], .doc-pin')) close.current();
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.stopPropagation();
      close.current();
    };
    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [stays]);
  return (
    <div ref={card} className="doc-aside" style={{ width }} data-testid={testId} {...keepsTyping}>
      {children}
    </div>
  );
}

function PinPanel({
  id,
  width,
  onClose,
  children,
}: {
  readonly id: string;
  readonly width: number | null;
  readonly onClose: () => void;
  readonly children: ReactNode;
}): JSX.Element {
  const here = useRef<HTMLSpanElement | null>(null);
  if (width !== null)
    return (
      <AsideCard key={id} width={width} onClose={onClose} testId="doc-margin-card">
        {children}
      </AsideCard>
    );
  return (
    <>
      <span ref={here} className="absolute inset-0" aria-hidden />
      <FloatingPanel
        key={id}
        near={() => here.current!.parentElement!.firstElementChild!.getBoundingClientRect()}
        focus="textarea"
        onClose={onClose}
        testId="doc-margin-card"
        className="w-[300px]"
      >
        {children}
      </FloatingPanel>
    </>
  );
}
