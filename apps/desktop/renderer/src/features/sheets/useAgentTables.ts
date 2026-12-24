// Watching the agent fill in a workbook: the table it is working on is in front, and one that is
// finished is seen for a moment before the next.

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { useI18n } from '../../i18n/I18nProvider.js';
import { pushToast } from '../../store/toastStore.js';
import { askAgent } from '../slides/askAgent.js';
import { useDeckExpanded } from '../slides/deckExpanded.js';
import type { SheetDraft } from './sheetDrafts.js';

/** How long rows go on appearing, and how long a finished table stays. */
const [APPEARS, STAYS] = [1600, 1700];

export function useAgentTables({
  arrived,
  writing,
  making,
  isDone,
  count,
  onShow,
}: {
  readonly arrived: SheetDraft['arrived'];
  /** The table being filled in now. */
  readonly writing: string | null;
  readonly making: boolean;
  readonly isDone: boolean;
  readonly count: number;
  readonly onShow: (tab: string) => void;
}): {
  /** The table whose rows appear one after another. */
  readonly appearing: string | null;
  /** False once the person has gone to another table themselves. */
  readonly isFollowing: RefObject<boolean>;
} {
  const { t } = useI18n();
  const [appearing, setAppearing] = useState<string | null>(null);
  const isFollowing = useRef(true);
  const wasMaking = useRef(making);
  const lastArrived = useRef(0);
  const show = useRef(onShow);
  show.current = onShow;
  useEffect(() => {
    if (making && !wasMaking.current) isFollowing.current = true;
    if (!making && wasMaking.current && isDone)
      pushToast(t('sheets.made', { count }), 'success', 5000);
    wasMaking.current = making;
  }, [making, isDone, count, t]);
  useEffect(() => {
    const isNew = arrived !== null && arrived.turn !== lastArrived.current;
    if (isNew) {
      lastArrived.current = arrived.turn;
      setAppearing(arrived.tab);
      setTimeout(() => setAppearing((now) => (now === arrived.tab ? null : now)), APPEARS);
      if (isFollowing.current) show.current(arrived.tab);
    }
    if (!writing || !isFollowing.current) return;
    const timer = setTimeout(() => show.current(writing), isNew ? STAYS : 0);
    return () => clearTimeout(timer);
  }, [arrived, writing]);
  return { appearing, isFollowing };
}

/** Sends words to the agent, and says so when the answer lands where it cannot be seen. */
export function useAsking(working: boolean): (text: string) => void {
  const { t } = useI18n();
  const awaited = useRef(false);
  useEffect(() => {
    if (working || !awaited.current) return;
    awaited.current = false;
    const { expanded, setExpanded } = useDeckExpanded.getState();
    if (expanded)
      pushToast(t('slides.edit.answered'), 'success', 7000, {
        label: t('slides.edit.seeAnswer'),
        run: () => setExpanded(false),
      });
  }, [working, t]);
  return useCallback((text: string) => {
    awaited.current = true;
    askAgent(text);
  }, []);
}
