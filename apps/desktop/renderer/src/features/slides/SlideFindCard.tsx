import { useEffect, useMemo, useState } from 'react';
import { CaseSensitive, ChevronDown, ChevronUp } from 'lucide-react';
import type { SlideChange, SlideDeck } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { SlideCard } from './SlideCard.js';
import { Tool } from './slideControls.js';
import { findWords, replaceHits, type SlideHit } from './slideFind.js';

const FIELD =
  'h-8 min-w-0 flex-1 rounded-md bg-surface-2 px-2.5 text-[13px] text-fg-primary outline-none placeholder:text-fg-muted focus:ring-1 focus:ring-accent-border';

/** Marks the words on the open page, wherever the browser has put them. */
function useMarkedWords(query: string, exact: boolean, deck: SlideDeck, page: number): void {
  useEffect(() => {
    const stage = document.querySelector('[data-testid="slides-stage"]');
    if (!stage || query === '') return;
    const plain = (text: string): string => (exact ? text : text.toLowerCase());
    const ranges: Range[] = [];
    const walker = document.createTreeWalker(stage, NodeFilter.SHOW_TEXT);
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
  }, [query, exact, deck, page]);
}

export function SlideFind({
  deck,
  index,
  onShow,
  onChange,
  onClose,
}: {
  readonly deck: SlideDeck;
  /** The page that is open. */
  readonly index: number;
  /** Opens the page of a hit and picks what it is in. */
  readonly onShow: (hit: SlideHit) => void;
  readonly onChange: (changes: readonly SlideChange[]) => void;
  readonly onClose: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [by, setBy] = useState('');
  const [exact, setExact] = useState(false);
  const [at, setAt] = useState(0);
  const hits = useMemo(() => findWords(deck, query, exact), [deck, query, exact]);
  useMarkedWords(query, exact, deck, index);
  const current = Math.min(at, Math.max(0, hits.length - 1));
  const show = (next: number, among = hits): void => {
    if (among.length === 0) return;
    const place = (next + among.length) % among.length;
    setAt(place);
    onShow(among[place]!);
  };
  const look = (words: string, withCase: boolean): void => {
    setQuery(words);
    setExact(withCase);
    const found = findWords(deck, words, withCase);
    // From the page that is open onwards, as in any other editor.
    const first = found.findIndex((hit) => hit.page >= index);
    if (found.length > 0) show(Math.max(0, first), found);
  };
  const replace = (which: readonly SlideHit[]): void => {
    if (which.length > 0) onChange(replaceHits(deck, which, query.length, by));
  };
  return (
    <SlideCard title={t('slides.find.title')} testId="slide-find" onClose={onClose}>
      <div className="flex items-center gap-1">
        <input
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
            ? t('slides.find.hint')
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
