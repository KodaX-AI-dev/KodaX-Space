// The headings of the document. At rest they are a few short lines at the edge, which show where one
// is without taking room from the words; with the pointer there they grow into a list to go by.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { blockWords, docHeadings, type Doc } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { isOpen } from '../slides/CommentTalk.js';

/** Every block belongs to the last heading before it. */
export function sectionsOf(doc: Doc): ReadonlyMap<string, string> {
  const sections = new Map<string, string>();
  let current = '';
  for (const block of doc.blocks) {
    if (block.type === 'heading') current = block.id;
    sections.set(block.id, current);
  }
  return sections;
}

/** Long enough to cross the edge of the list without losing it. */
const LINGER_MS = 160;

export function DocOutline({
  doc,
  current,
  writing,
  changed,
  onGo,
}: {
  readonly doc: Doc;
  /** The heading over what is in view. */
  readonly current: string | null;
  /** The part the agent is writing. */
  readonly writing: string | null;
  /** Blocks the agent has changed and nobody has gone over. */
  readonly changed: readonly string[];
  readonly onGo: (block: string) => void;
}): JSX.Element | null {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const closing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const list = useRef<HTMLOListElement | null>(null);
  const marker = useRef<HTMLSpanElement | null>(null);
  useEffect(() => () => clearTimeout(closing.current), []);
  const show = (): void => {
    clearTimeout(closing.current);
    setOpen(true);
  };
  const leave = (): void => {
    clearTimeout(closing.current);
    closing.current = setTimeout(() => setOpen(false), LINGER_MS);
  };

  // One mark moves along the list, instead of one going out and another coming on.
  useLayoutEffect(() => {
    const item = list.current?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!item || !marker.current) return;
    marker.current.style.transform = `translateY(${item.offsetTop}px)`;
    marker.current.style.height = `${item.offsetHeight}px`;
    if (open) item.scrollIntoView({ block: 'nearest' });
  });

  const sections = sectionsOf(doc);
  const headings = docHeadings(doc);
  const inSections = (blocks: readonly string[]): ReadonlySet<string> =>
    new Set(blocks.map((block) => sections.get(block) ?? ''));
  const commented = inSections((doc.comments ?? []).filter(isOpen).map((comment) => comment.block));
  const fresh = inSections(changed);
  const pending = inSections(
    doc.blocks.flatMap((block) => (block.type === 'pending' ? [block.id] : [])),
  );
  const now = writing === null ? null : sections.get(writing);
  /** What is worth a look there, the most pressing first. */
  const stateOf = (id: string): string | undefined =>
    id === now
      ? 'writing'
      : commented.has(id)
        ? 'commented'
        : fresh.has(id)
          ? 'changed'
          : pending.has(id)
            ? 'pending'
            : undefined;
  if (headings.length < 2) return null;
  return (
    <nav
      className="doc-outline"
      data-open={open}
      aria-label={t('docs.outline')}
      data-testid="doc-outline"
      onPointerEnter={show}
      onPointerLeave={leave}
      onFocus={show}
      onBlur={leave}
    >
      <div className="doc-ticks" aria-hidden>
        {headings.map(({ id, level }) => (
          <i key={id} data-level={level} data-now={id === current} data-state={stateOf(id)} />
        ))}
      </div>
      <div className="doc-outline-list">
        <span ref={marker} className="doc-outline-marker" aria-hidden />
        <ol ref={list}>
          {headings.map((heading) => {
            const state = stateOf(heading.id);
            return (
              <li key={heading.id}>
                <button
                  type="button"
                  className="no-ix doc-outline-item"
                  data-level={heading.level}
                  data-state={state}
                  aria-current={heading.id === current}
                  onClick={() => {
                    setOpen(false);
                    onGo(heading.id);
                  }}
                >
                  <span className="min-w-0 flex-1 truncate">
                    {blockWords(heading) || t('docs.untitled')}
                  </span>
                  {state === 'writing' && (
                    <span className="doc-agent-tag" data-testid="doc-writing-badge">
                      {t('slides.making.now')}
                    </span>
                  )}
                  {state === 'commented' && (
                    <span className="doc-outline-dot" title={t('slides.comment.title')} />
                  )}
                  {state === 'changed' && (
                    <span className="doc-outline-dot" title={t('slides.fresh')} />
                  )}
                </button>
              </li>
            );
          })}
        </ol>
      </div>
    </nav>
  );
}
