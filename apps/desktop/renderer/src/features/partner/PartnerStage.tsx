// What moves on the home page: work being made, above the line it is asked for in. Left alone it is
// a show of slides. Pointing at another kind of work shows that one instead, and choosing it keeps
// it on. Once someone types, the work carries the name of what they type.

import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useI18n } from '../../i18n/I18nProvider.js';
import { usePrefersReducedMotion } from '../../lib/motion.js';
import { useAppStore } from '../../store/appStore.js';
import { useSlideTemplate } from '../slides/slideTemplateChoice.js';
import { draftKind, draftTopic, useHomeStage, type HomeExample } from './homeTopic.js';
import { PartnerPaper } from './PartnerPaper.js';
import { PartnerReel, reelFrames } from './PartnerReel.js';
import { paperSamples } from './paperSamples.js';
import {
  PARTNER_SMALL_TASKS,
  type PartnerOfficeTaskId,
  type PartnerTaskId,
} from './partnerOfficeTasks.js';

const KEY_MS = 48;
const PAGE_MS = 2800;
/** Seven seconds of work and a look at it; the first number is in partner.css too. */
const SHEET_MS = 8600;
const LEAVE_MS = 520;
/** This many characters bring everything out on a sheet of the user's own. */
const FULL_AT = 26;

/** Counts from zero for every new key, and stands still while nobody can see it. */
function useBeat(key: string, ms: number | null, root: RefObject<HTMLElement | null>): number {
  const [state, setState] = useState({ key, beat: 0 });
  useEffect(() => {
    let beat = 0;
    setState({ key, beat });
    if (ms === null) return;
    const timer = setInterval(() => {
      if (document.hidden || root.current?.getClientRects().length === 0) return;
      beat += 1;
      setState({ key, beat });
    }, ms);
    return () => clearInterval(timer);
  }, [key, ms, root]);
  return state.key === key ? state.beat : 0;
}

/**
 * Shows an example in the empty line, letter by letter. It is not in the line: `partner.css` draws
 * it where the line's own words are, and Enter sends it as long as nothing has been typed.
 */
function useExample(
  root: RefObject<HTMLElement | null>,
  example: HomeExample | null,
  still: boolean,
): void {
  const { t } = useI18n();
  const key = t('partner.home.exampleKey');
  useEffect(() => {
    useHomeStage.setState({ example });
    return () => useHomeStage.setState({ example: null });
  }, [example]);
  useEffect(() => {
    const home = root.current?.closest<HTMLElement>('.partner-home');
    if (!home || example === null) return;
    const letters = [...example.text];
    let typed = still ? letters.length : 0;
    const show = (): void =>
      home.style.setProperty('--example', JSON.stringify(letters.slice(0, typed).join('')));
    show();
    home.style.setProperty('--example-key', JSON.stringify(key));
    const timer = setInterval(() => {
      typed += 1;
      show();
      if (typed >= letters.length) clearInterval(timer);
    }, KEY_MS);
    return () => {
      clearInterval(timer);
      home.style.removeProperty('--example');
      home.style.removeProperty('--example-key');
    };
  }, [root, example, key, still]);
}

interface Scene {
  readonly key: string;
  readonly content: ReactNode;
}

/** The scene before this one stays a moment longer, on its way out. */
function useLeaving(scene: Scene, still: boolean): Scene | null {
  const last = useRef(scene);
  const [state, setState] = useState<{ key: string; leaving: Scene | null }>({
    key: scene.key,
    leaving: null,
  });
  // Decided before anything is drawn: were it gone for even one frame, it would start all over.
  if (state.key !== scene.key) setState({ key: scene.key, leaving: still ? null : last.current });
  useEffect(() => {
    last.current = scene;
  });
  useEffect(() => {
    const timer = setTimeout(
      () => setState((now) => (now.leaving ? { ...now, leaving: null } : now)),
      LEAVE_MS,
    );
    return () => clearTimeout(timer);
  }, [state.key]);
  return state.leaving;
}

export function PartnerStage({
  task,
}: {
  /** What was chosen in the composer or below it. */
  readonly task: PartnerTaskId | null;
}): JSX.Element {
  const { effectiveLocale } = useI18n();
  const samples = paperSamples(effectiveLocale);
  const draft = useHomeStage((state) => state.draft);
  const attached = useHomeStage((state) => state.attached);
  const pointed = useHomeStage((state) => state.pointed);
  const template = useSlideTemplate((state) => state.chosen);
  const project = useAppStore((state) => state.currentProjectPath);
  const still =
    usePrefersReducedMotion() || document.documentElement.classList.contains('q-minimal');
  const root = useRef<HTMLDivElement | null>(null);

  const own = draft.trim();
  const small = PARTNER_SMALL_TASKS.find(({ id }) => id === task)?.id;
  // Every smaller task ends in something to read.
  const chosen = small ? 'document' : (task as PartnerOfficeTaskId | null);
  const asked: PartnerOfficeTaskId = (template && 'slides') ?? chosen ?? draftKind(own) ?? 'slides';
  const kind = pointed ?? asked;
  // What is only pointed at is a demonstration, whatever has been typed.
  const topic = own === '' || kind !== asked ? null : draftTopic(own);
  const shown = kind === 'slides' && kind === asked ? template : null;

  const slides = kind === 'slides';
  const named = shown && ('own' in shown ? shown.own : `${shown.id}:${shown.style}`);
  const reel = `slides:${named ?? (topic === null ? '' : 'own')}`;
  const looping = slides || topic === null;
  const ms = still || !looping ? null : slides ? PAGE_MS : SHEET_MS;
  const beat = useBeat(slides ? reel : kind, ms, root);
  const frames = useMemo(
    () => reelFrames(shown, topic, effectiveLocale),
    [shown, topic, effectiveLocale],
  );

  const deck = frames[beat % frames.length]!.deck;
  const example = useMemo((): HomeExample | null => {
    if (draft !== '' || attached || project === null) return null;
    if (pointed === null && small) return { text: samples.small[small], kind: null };
    return slides
      ? { text: samples.slides[deck], kind: 'slides', deck }
      : { text: samples[kind].request, kind };
  }, [draft, attached, project, pointed, small, slides, deck, kind, samples]);
  useExample(root, example, still);

  const scene: Scene = slides
    ? { key: reel, content: <PartnerReel frames={frames} beat={beat} ms={ms} /> }
    : {
        key: `${kind}:${beat}`,
        content: (
          <PartnerPaper
            sheet={{ kind, topic: topic ?? samples[kind].topic, sample: topic === null }}
            feed={topic === null ? 1 : Math.min(1, 0.3 + ([...own].length / FULL_AT) * 0.7)}
            pace={topic === null ? 'demo' : 'quick'}
          />
        ),
      };
  const leaving = useLeaving(scene, still);
  return (
    <div
      ref={root}
      className="partner-stage"
      data-testid="partner-stage"
      data-kind={kind}
      aria-hidden
    >
      {[...(leaving && leaving.key !== scene.key ? [leaving] : []), scene].map((item) => (
        <div key={item.key} className="partner-scene" data-leaving={item !== scene}>
          {item.content}
        </div>
      ))}
    </div>
  );
}
