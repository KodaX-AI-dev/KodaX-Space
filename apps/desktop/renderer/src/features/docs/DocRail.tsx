// The headings of the document, down the left: where one is, where the agent has been, and a press
// to get there.

import { Sparkles } from 'lucide-react';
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

export function DocRail({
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
}): JSX.Element {
  const { t } = useI18n();
  const sections = sectionsOf(doc);
  const count = (blocks: readonly string[]): ReadonlyMap<string, number> => {
    const counts = new Map<string, number>();
    for (const block of blocks) {
      const section = sections.get(block) ?? '';
      counts.set(section, (counts.get(section) ?? 0) + 1);
    }
    return counts;
  };
  const comments = count((doc.comments ?? []).filter(isOpen).map((comment) => comment.block));
  const changes = count(changed);
  const pending = new Set(
    doc.blocks.flatMap((block) => (block.type === 'pending' ? [sections.get(block.id) ?? ''] : [])),
  );
  return (
    <nav className="slides-rail doc-rail" aria-label={t('docs.outline')}>
      <h2 className="doc-rail-title">{t('docs.outline')}</h2>
      <ol className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {docHeadings(doc).map((heading) => {
          const now = writing !== null && sections.get(writing) === heading.id;
          const waiting = comments.get(heading.id) ?? 0;
          return (
            <li key={heading.id}>
              <button
                type="button"
                className="doc-rail-item"
                data-level={heading.level}
                data-pending={pending.has(heading.id) && !now}
                aria-current={heading.id === current}
                onClick={() => onGo(heading.id)}
              >
                <span className="min-w-0 flex-1 truncate">
                  {blockWords(heading) || t('docs.untitled')}
                </span>
                {now && (
                  <span className="slide-agent-badge !static" data-testid="doc-writing-badge">
                    <Sparkles className="h-2.5 w-2.5" strokeWidth={2.25} aria-hidden />
                    {t('slides.making.now')}
                  </span>
                )}
                {!now && changes.has(heading.id) && (
                  <span className="doc-rail-dot" title={t('slides.fresh')} />
                )}
                {waiting > 0 && (
                  <span className="slides-rail-comments !static" title={t('slides.comment.title')}>
                    {waiting}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
