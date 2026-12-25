// Above the line, in large letters: one thing after another that could be asked for. Enter sends
// the one that stands there; once someone types, or adds a file, the page only asks.

import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useI18n } from '../../i18n/I18nProvider.js';
import { usePrefersReducedMotion } from '../../lib/motion.js';
import { useAppStore } from '../../store/appStore.js';
import { homeExamples, type HomeExamples } from './homeExamples.js';
import { useHomeTemplate } from './homeTemplate.js';
import { useHomeStage, type HomeExample } from './homeTopic.js';
import { PARTNER_SMALL_TASKS, type PartnerTaskId } from './partnerOfficeTasks.js';

const EXAMPLE_MS = 5600;
const KEY_MS = 70;

/** Every request for a ready-made template, the kinds by turns. */
function requestsOf(examples: HomeExamples): readonly HomeExample[] {
  const { slides, document, spreadsheet, whiteboard } = examples;
  const kinds = Object.entries({ slides, document, spreadsheet, whiteboard }).map(([kind, all]) =>
    Object.entries(all).map(([id, text]) => ({ kind, id, text }) as HomeExample),
  );
  return kinds[0]!.flatMap((_, at) => kinds.map((all) => all[at]!));
}

/** Counts from zero for every new key, and stands still while nobody can see it. */
function useBeat(key: string, ms: number | null): number {
  const [state, setState] = useState({ key, beat: 0 });
  useEffect(() => {
    let beat = 0;
    setState({ key, beat });
    if (ms === null) return;
    const timer = setInterval(() => {
      if (document.hidden) return;
      beat += 1;
      setState({ key, beat });
    }, ms);
    return () => clearInterval(timer);
  }, [key, ms]);
  return state.key === key ? state.beat : 0;
}

function useExample(task: PartnerTaskId | null, still: boolean): HomeExample | null {
  const { effectiveLocale } = useI18n();
  const examples = homeExamples(effectiveLocale);
  const requests = useMemo(() => requestsOf(examples), [examples]);
  const isAsking = useHomeStage((state) => state.draft !== '' || state.attached);
  const pointed = useHomeStage((state) => state.pointed);
  const project = useAppStore((state) => state.currentProjectPath);
  const template = useHomeTemplate();
  const kind = pointed ?? task;
  const beat = useBeat(kind ?? '', still ? null : EXAMPLE_MS);
  return useMemo(() => {
    if (isAsking || project === null) return null;
    if (template !== null && pointed === null)
      // There is no saying what one of the user's own is for.
      return requests.find((request) => 'id' in request && request.id === template) ?? null;
    if (kind === 'review') return { text: examples.review, kind };
    const small = PARTNER_SMALL_TASKS.find(({ id }) => id === kind);
    if (small) return { text: examples.small[small.id], kind: null };
    const own = kind === null ? requests : requests.filter((request) => request.kind === kind);
    return own[beat % own.length]!;
  }, [isAsking, project, template, pointed, kind, examples, requests, beat]);
}

/** Letter by letter, unless nothing is to move. */
function useTyped(words: string, moves: boolean): string {
  const letters = useMemo(() => [...words], [words]);
  const [typed, setTyped] = useState({ words, count: moves ? 0 : letters.length });
  useEffect(() => {
    let count = moves ? 0 : letters.length;
    setTyped({ words, count });
    if (!moves) return;
    const timer = setInterval(() => {
      count += 1;
      setTyped({ words, count });
      if (count >= letters.length) clearInterval(timer);
    }, KEY_MS);
    return () => clearInterval(timer);
  }, [words, letters, moves]);
  const count = typed.words === words ? typed.count : moves ? 0 : letters.length;
  return letters.slice(0, count).join('');
}

export function PartnerHeadline({
  task,
}: {
  /** What was chosen below. */
  readonly task: PartnerTaskId | null;
}): JSX.Element {
  const { t } = useI18n();
  const still =
    usePrefersReducedMotion() || document.documentElement.classList.contains('q-minimal');
  const example = useExample(task, still);
  useEffect(() => {
    useHomeStage.setState({ example });
    return () => useHomeStage.setState({ example: null });
  }, [example]);
  // The empty line says how to take it, in place of its own words.
  const root = useRef<HTMLDivElement | null>(null);
  const hint = example ? t('partner.home.exampleHint') : null;
  useEffect(() => {
    const home = root.current?.closest<HTMLElement>('.partner-home');
    if (!home || hint === null) return;
    home.style.setProperty('--example', JSON.stringify(hint));
    return () => void home.style.removeProperty('--example');
  }, [hint]);
  const words = example?.text ?? t('partner.home.title');
  const shown = useTyped(words, !still && example !== null);
  // A Chinese character is as wide as it is high, any other about half of that.
  const width = [...words].reduce((sum, letter) => sum + (letter > '\u2e80' ? 1 : 0.56), 0);
  return (
    <div
      ref={root}
      className="partner-headline"
      data-testid="partner-headline"
      data-text={words}
      style={{ '--letters': Math.max(width, 8) } as CSSProperties}
      aria-hidden
    >
      {shown}
    </div>
  );
}
