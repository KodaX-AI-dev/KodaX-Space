import { useEffect, useMemo, useRef, useState } from 'react';
import { CaseSensitive, ChevronDown, ChevronUp } from 'lucide-react';
import { useI18n } from '../../i18n/I18nProvider.js';
import { SlideCard } from './SlideCard.js';
import { Tool } from './slideControls.js';

const FIELD =
  'h-8 min-w-0 flex-1 rounded-md bg-surface-2 px-2.5 text-[13px] text-fg-primary outline-none placeholder:text-fg-muted focus:ring-1 focus:ring-accent-border';

/** Marks the words wherever the browser has put them inside `within`. */
function useMarkedWords(query: string, exact: boolean, within: string, drawn: unknown): void {
  useEffect(() => {
    const place = document.querySelector(within);
    if (!place || query === '') return;
    const plain = (text: string): string => (exact ? text : text.toLowerCase());
    const ranges: Range[] = [];
    const walker = document.createTreeWalker(place, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = plain(walker.currentNode.textContent ?? '');
      for (let at = text.indexOf(plain(query)); at >= 0; ) {
        const range = new Range();
        range.setStart(walker.currentNode, at);
        range.setEnd(walker.currentNode, at + query.length);
        ranges.push(range);
        at = text.indexOf(plain(query), at + query.length);
      }
    }
    CSS.highlights.set('slide-found', new Highlight(...ranges));
    return () => void CSS.highlights.delete('slide-found');
  }, [query, exact, within, drawn]);
}

/** Finding and replacing in a deck or a document; `Hit` is one place where the words stand. */
export function SlideFindCard<Hit>({
  within,
  hint,
  drawn,
  find,
  isAhead,
  onShow,
  onReplace,
  onClose,
}: {
  /** What the words are marked in, as a selector. */
  readonly within: string;
  /** Where it looks. */
  readonly hint: string;
  /** Changes whenever that is drawn anew. */
  readonly drawn: unknown;
  readonly find: (query: string, exact: boolean) => readonly Hit[];
  /** Whether a place comes at or after what is being looked at. */
  readonly isAhead: (hit: Hit) => boolean;
  /** Goes to a place and picks what it is in. */
  readonly onShow: (hit: Hit) => void;
  readonly onReplace: (
    hits: readonly Hit[],
    length: number,
    by: string,
    query: string,
    exact: boolean,
  ) => void;
  readonly onClose: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [by, setBy] = useState('');
  const [exact, setExact] = useState(false);
  const [at, setAt] = useState(0);
  const words = useRef<HTMLInputElement | null>(null);
  const hits = useMemo(() => find(query, exact), [find, query, exact]);
  useMarkedWords(query, exact, within, drawn);
  const current = Math.min(at, Math.max(0, hits.length - 1));
  const show = (next: number, among = hits): void => {
    if (among.length === 0) return;
    const place = (next + among.length) % among.length;
    setAt(place);
    onShow(among[place]!);
  };
  const look = (text: string, withCase: boolean): void => {
    setQuery(text);
    setExact(withCase);
    const found = find(text, withCase);
    // From the page that is open onwards, as in any other editor.
    const first = found.findIndex(isAhead);
    if (found.length > 0) show(Math.max(0, first), found);
  };
  const replace = (which: readonly Hit[]): void => {
    if (which.length > 0) onReplace(which, query.length, by, query, exact);
    // A button with nothing left to replace is off, and would drop the keyboard.
    words.current?.focus();
  };
  return (
    <SlideCard title={t('slides.find.title')} testId="slide-find" onClose={onClose}>
      <div className="flex items-center gap-1">
        <input
          ref={words}
          autoFocus
          value={query}
          maxLength={200}
          placeholder={t('slides.find.what')}
          aria-label={t('slides.find.what')}
          onChange={(event) => look(event.target.value, exact)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
            show(current + (event.shiftKey ? -1 : 1));
          }}
          className={FIELD}
        />
        <Tool
          label={t('slides.find.case')}
          Icon={CaseSensitive}
          pressed={exact}
          onClick={() => look(query, !exact)}
        />
      </div>
      <div className="mt-1.5 flex h-7 items-center text-xs text-fg-muted" role="status">
        <span className="tabular-nums" data-testid="slide-find-count">
          {query === ''
            ? hint
            : hits.length === 0
              ? t('slides.find.none')
              : t('slides.find.count', { at: current + 1, count: hits.length })}
        </span>
        <span className="ml-auto flex">
          <Tool
            label={t('slides.find.previous')}
            Icon={ChevronUp}
            disabled={hits.length === 0}
            onClick={() => show(current - 1)}
          />
          <Tool
            label={t('slides.find.next')}
            Icon={ChevronDown}
            disabled={hits.length === 0}
            onClick={() => show(current + 1)}
          />
        </span>
      </div>
      <div className="mt-1.5 flex items-center gap-1.5">
        <input
          value={by}
          maxLength={200}
          placeholder={t('slides.find.by')}
          aria-label={t('slides.find.by')}
          onChange={(event) => setBy(event.target.value)}
          className={FIELD}
        />
      </div>
      <div className="mt-2 flex justify-end gap-1.5">
        <button
          type="button"
          disabled={hits.length === 0}
          onClick={() => replace(hits.slice(current, current + 1))}
          className="slide-field slide-field--button"
        >
          {t('slides.find.replace')}
        </button>
        <button
          type="button"
          disabled={hits.length === 0}
          onClick={() => replace(hits)}
          className="btn-accent h-7 rounded-md px-2.5 text-xs disabled:opacity-40"
        >
          {t('slides.find.replaceAll')}
        </button>
      </div>
    </SlideCard>
  );
}
