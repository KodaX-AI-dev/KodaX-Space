// Watching the agent at work on a deck: pages open as they are written, and what it changed is
// marked until someone has looked at it.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { SlideDeck } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { pushToast } from '../../store/toastStore.js';
import { seePage } from './deckDrafts.js';

/** As long as a page takes to build up in front of whoever is watching. */
const LOOK = 2600;

export function useAgentPages({
  id,
  deck,
  fresh,
  pageId,
  working,
  onShow,
  onPlay,
}: {
  readonly id: string;
  readonly deck: SlideDeck;
  readonly fresh: readonly string[];
  readonly pageId: string;
  readonly working: boolean;
  readonly onShow: (pageId: string) => void;
  readonly onPlay: () => void;
}) {
  const { t } = useI18n();
  const making = working && deck.coming !== undefined;
  const [following, setFollowing] = useState(true);
  const before = useRef({ making, fresh: [] as readonly string[] });
  const act = useRef({ onShow, onPlay });
  act.current = { onShow, onPlay };

  useEffect(() => {
    const was = before.current;
    before.current = { making, fresh };
    if (making && !was.making) setFollowing(true);
    if (!making && was.making && deck.coming === undefined)
      pushToast(t('slides.made', { count: deck.pages.length }), 'success', 5000, {
        label: t('slides.play'),
        run: () => act.current.onPlay(),
      });
    if (!fresh.some((key) => !was.fresh.includes(key))) return;
    const pages = deck.pages.filter((page) => fresh.includes(page.id));
    const last = pages.at(-1);
    if (!last) return;
    if (making || was.making) {
      if (following) act.current.onShow(last.id);
    } else if (!pages.some((page) => page.id === pageId)) {
      const numbers = pages.map((page) => deck.pages.indexOf(page) + 1);
      pushToast(t('slides.changed', { pages: numbers.join('、') }), 'info', 7000, {
        label: t('slides.changedLook'),
        run: () => act.current.onShow(last.id),
      });
    }
  }, [making, fresh, deck, following, pageId, t]);

  const shown = fresh.includes(pageId);
  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(() => seePage(id, pageId), LOOK);
    return () => clearTimeout(timer);
  }, [id, pageId, shown, fresh]);
  useEffect(() => () => seePage(id, pageId), [id, pageId]);

  const elements = useMemo(() => {
    const prefix = `${pageId}/`;
    return new Set(
      fresh.filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length)),
    );
  }, [fresh, pageId]);
  return {
    making,
    following,
    follow: setFollowing,
    /** A page that was not there before. */
    arriving: shown && elements.size === 0,
    elements,
  };
}
