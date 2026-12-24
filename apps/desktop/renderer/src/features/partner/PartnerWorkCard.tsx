import { useEffect, useRef, useState } from 'react';
import { parseBoard, parseBook, parseDoc, parseSlideDeck } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { BoardThumb } from '../boards/BoardItems.js';
import { DocThumb } from '../docs/DocView.js';
import { SheetThumb } from '../sheets/SheetPicture.js';
import { SlidePageView } from '../slides/SlidePageView.js';
import { WORK_GROUP_ICONS, WORK_GROUP_LABELS, type PartnerWork } from './partnerWorks.js';

/** Kinds whose stored text is enough for an honest preview; the rest show what they are. */
const PREVIEWED = new Set(['slides', 'doc', 'sheet', 'board', 'markdown', 'image']);

/** Reads the content only once the card is on screen, so a long list stays cheap. */
function useVisibleContent(work: PartnerWork): {
  readonly ref: React.RefObject<HTMLDivElement | null>;
  readonly content: string | null;
} {
  const ref = useRef<HTMLDivElement | null>(null);
  const [content, setContent] = useState<string | null>(null);
  const { artifact } = work;
  const id = artifact && PREVIEWED.has(artifact.kind) ? artifact.id : null;
  const version = artifact?.currentVersion;
  useEffect(() => {
    const bridge = window.kodaxSpace;
    const node = ref.current;
    if (!bridge || !node || id === null) return;
    let active = true;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      void bridge.invoke('artifact.read', { id, version }).then((result) => {
        if (active && result.ok) setContent(result.data.content ?? null);
      });
    });
    observer.observe(node);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [id, version]);
  return { ref, content };
}

function plainText(markdown: string): string {
  return markdown
    .slice(0, 1200)
    .replace(/^#+\s*/gm, '')
    .replace(/[*_`>|]/g, '');
}

function WorkPreview({
  work,
  content,
}: {
  work: PartnerWork;
  content: string | null;
}): JSX.Element {
  const kind = work.artifact?.kind;
  if (kind === 'slides' && content !== null) {
    const deck = parseSlideDeck(content);
    if (deck) return <SlidePageView page={deck.pages[0]!} styleId={deck.style} />;
  }
  if (kind === 'doc' && content !== null) {
    const doc = parseDoc(content);
    if (doc)
      return (
        <div className="mx-auto mt-4 w-[58%] overflow-hidden rounded-t-[3px] shadow-[0_2px_10px_rgb(20_28_40/0.14)]">
          <DocThumb doc={doc} />
        </div>
      );
  }
  if (kind === 'sheet' && content !== null) {
    const book = parseBook(content);
    if (book) return <SheetThumb book={book} />;
  }
  if (kind === 'board' && content !== null) {
    const board = parseBoard(content);
    if (board)
      return (
        <div className="bg-white">
          <BoardThumb board={board} width={640} height={360} />
        </div>
      );
  }
  if (kind === 'image' && content?.startsWith('data:image/'))
    return <img src={content} alt="" className="h-full w-full object-cover" />;
  if (kind === 'markdown' && content !== null)
    return (
      <div className="mx-auto mt-3 h-full w-[72%] overflow-hidden whitespace-pre-wrap break-words rounded-t bg-white px-3 py-2.5 text-[7px] leading-[1.6] text-neutral-700 shadow">
        {plainText(content)}
      </div>
    );
  const Icon = WORK_GROUP_ICONS[work.group];
  return (
    <div className="flex h-full items-center justify-center">
      <Icon className="h-8 w-8 text-fg-faint" strokeWidth={1.25} aria-hidden />
    </div>
  );
}

export function PartnerWorkCard({
  work,
  onOpen,
}: {
  readonly work: PartnerWork;
  readonly onOpen: (work: PartnerWork) => void;
}): JSX.Element {
  const { t, effectiveLocale } = useI18n();
  const { ref, content } = useVisibleContent(work);
  return (
    <button
      type="button"
      onClick={() => onOpen(work)}
      className="group min-w-0 text-left focus-visible:outline-none"
      data-testid="partner-work"
    >
      <div
        ref={ref}
        className="aspect-video overflow-hidden rounded-xl border border-border-default bg-surface-2 transition-colors group-hover:border-accent-border group-focus-visible:ring-2 group-focus-visible:ring-accent-border"
        aria-hidden
      >
        <WorkPreview work={work} content={content} />
      </div>
      <span className="mt-2 block truncate text-sm font-medium text-fg-primary">{work.title}</span>
      <span className="block text-xs text-fg-muted">
        {t(WORK_GROUP_LABELS[work.group])} ·{' '}
        {new Date(work.updatedAt).toLocaleDateString(effectiveLocale, {
          month: 'short',
          day: 'numeric',
        })}
      </span>
    </button>
  );
}
