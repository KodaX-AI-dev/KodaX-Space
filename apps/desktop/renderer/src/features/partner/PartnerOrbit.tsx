// The home page around the line: finished works drift past on their rings, and above the line stands
// something that could be asked for, with the work it leads to. Pointing at a kind of work brings
// that kind forward; a work that is pressed is the template for what is asked next.

import {
  memo,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react';
import { layoutSlidePage, type Board } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { usePrefersReducedMotion } from '../../lib/motion.js';
import { useAppStore } from '../../store/appStore.js';
import { BoardThumb } from '../boards/BoardItems.js';
import { useBoardTemplate } from '../boards/boardTemplateChoice.js';
import {
  BOARD_TEMPLATES,
  boardOfTemplate,
  boardTemplateText,
  type BoardTemplateId,
} from '../boards/templates/index.js';
import { useDocTemplate } from '../docs/docTemplateChoice.js';
import {
  DOC_TEMPLATES,
  docOfTemplate,
  docTemplateText,
  type DocTemplateId,
} from '../docs/templates/index.js';
import { DocThumb } from '../docs/DocView.js';
import { SheetThumb } from '../sheets/SheetPicture.js';
import { useSheetTemplate } from '../sheets/sheetTemplateChoice.js';
import {
  bookOfTemplate,
  SHEET_TEMPLATES,
  sheetTemplateText,
  type SheetTemplateId,
} from '../sheets/templates/index.js';
import { SlidePageView } from '../slides/SlidePageView.js';
import { useSlideTemplate } from '../slides/slideTemplateChoice.js';
import {
  SLIDE_TEMPLATES,
  slideTemplateDeck,
  slideTemplateText,
  type SlideTemplateId,
} from '../slides/templates/index.js';
import { homeExamples, type HomeExamples } from './homeExamples.js';
import { draftKind, draftTopic, useHomeStage, type HomeExample } from './homeTopic.js';
import { orbitPoint, PLACES, RINGS } from './orbit.js';
import {
  PARTNER_SMALL_TASKS,
  type PartnerOfficeTaskId,
  type PartnerTaskId,
} from './partnerOfficeTasks.js';
import { usePartnerRequest } from './partnerRequest.js';

type Work =
  | { readonly kind: 'slides'; readonly id: SlideTemplateId }
  | { readonly kind: 'document'; readonly id: DocTemplateId }
  | { readonly kind: 'spreadsheet'; readonly id: SheetTemplateId }
  | { readonly kind: 'whiteboard'; readonly id: BoardTemplateId };

const SHELVES = {
  p: SLIDE_TEMPLATES.map(({ id }): Work => ({ kind: 'slides', id })),
  d: DOC_TEMPLATES.map(({ id }): Work => ({ kind: 'document', id })),
  s: SHEET_TEMPLATES.map(({ id }): Work => ({ kind: 'spreadsheet', id })),
  b: BOARD_TEMPLATES.map(({ id }): Work => ({ kind: 'whiteboard', id })),
};
/** Which kind is where, ring by ring: most covers of slides are far out, where they are large. */
const ORDER = ['dsbsbdsb', 'pdsbpdsbpds', 'pbdpspbdpdpbs'].join('');
const WORKS: readonly Work[] = [...ORDER].map((sign, at) => {
  const shelf = SHELVES[sign as keyof typeof SHELVES];
  const before = [...ORDER.slice(0, at)].filter((other) => other === sign).length;
  return shelf[before % shelf.length]!;
});

/** Width in pixels on a ring of size 1, and width to height. */
const SHAPES = {
  slides: { width: 150, ratio: 16 / 9 },
  document: { width: 94, ratio: 1 / 1.36 },
  spreadsheet: { width: 142, ratio: 620 / 350 },
  whiteboard: { width: 140, ratio: 620 / 390 },
} as const satisfies Record<Work['kind'], { width: number; ratio: number }>;
/** Drawn larger than it is shown, so that it is still sharp when it comes forward. */
const DRAWN = 1.25;

const EXAMPLE_MS = 5600;
const KEY_MS = 70;
/** Nothing turns for ever in front of an empty chair. */
const REST_MS = 60_000;

const titled = (board: Board, title: string): Board => ({
  ...board,
  items: board.items.map((item) =>
    item.id === 'title' && 'text' in item ? { ...item, text: title } : item,
  ),
});

/** The first page of a work, under the user's own title once there is one. */
const Thumb = memo(function Thumb({
  work,
  topic,
}: {
  readonly work: Work;
  readonly topic: string | null;
}): JSX.Element {
  const { effectiveLocale: locale } = useI18n();
  return useMemo(() => {
    switch (work.kind) {
      case 'slides': {
        const { pages, style } = slideTemplateDeck(work.id, locale);
        const own = topic && layoutSlidePage('own', { layout: 'cover', title: topic }, style);
        return <SlidePageView page={own || pages[0]!} styleId={style} />;
      }
      case 'document': {
        const { style } = DOC_TEMPLATES.find(({ id }) => id === work.id)!;
        return <DocThumb doc={docOfTemplate(work.id, style, locale, topic)} />;
      }
      case 'spreadsheet': {
        const { style } = SHEET_TEMPLATES.find(({ id }) => id === work.id)!;
        const book = bookOfTemplate(work.id, style, locale);
        return <SheetThumb book={book} width={620} height={350} />;
      }
      case 'whiteboard': {
        const { style } = BOARD_TEMPLATES.find(({ id }) => id === work.id)!;
        const board = boardOfTemplate(work.id, style, locale);
        return <BoardThumb board={topic ? titled(board, topic) : board} width={620} height={390} />;
      }
    }
  }, [work, topic, locale]);
});

const sameWork = (one: Work | null, other: Work): boolean =>
  one !== null && one.kind === other.kind && one.id === other.id;
const exampleOf = (work: Work, examples: HomeExamples): string =>
  (examples[work.kind] as Readonly<Record<string, string>>)[work.id]!;

/** The template that is chosen for the next request, when it is one of those on the page. */
function useChosen(): Work | null {
  const deck = useSlideTemplate((state) => state.chosen);
  const doc = useDocTemplate((state) => state.chosen);
  const book = useSheetTemplate((state) => state.chosen);
  const board = useBoardTemplate((state) => state.chosen);
  return useMemo(() => {
    if (deck) return 'own' in deck ? null : { kind: 'slides', id: deck.id };
    if (doc) return 'own' in doc ? null : { kind: 'document', id: doc.id };
    if (book) return 'own' in book ? null : { kind: 'spreadsheet', id: book.id };
    if (board) return 'own' in board ? null : { kind: 'whiteboard', id: board.id };
    return null;
  }, [deck, doc, book, board]);
}

/** Takes a work as the template, and gives up any other. Without one, the kind it was is given up too. */
function choose(work: Work | null, locale: string): void {
  if (!work) usePartnerRequest.setState({ task: null });
  const deck = work?.kind === 'slides' && SLIDE_TEMPLATES.find(({ id }) => id === work.id);
  const doc = work?.kind === 'document' && DOC_TEMPLATES.find(({ id }) => id === work.id);
  const book = work?.kind === 'spreadsheet' && SHEET_TEMPLATES.find(({ id }) => id === work.id);
  const board = work?.kind === 'whiteboard' && BOARD_TEMPLATES.find(({ id }) => id === work.id);
  useSlideTemplate
    .getState()
    .choose(deck ? { ...deck, text: slideTemplateText(deck.id, locale) } : null);
  useDocTemplate.getState().choose(doc ? { ...doc, text: docTemplateText(doc.id, locale) } : null);
  useSheetTemplate
    .getState()
    .choose(book ? { ...book, text: sheetTemplateText(book.id, locale) } : null);
  useBoardTemplate
    .getState()
    .choose(board ? { ...board, text: boardTemplateText(board.id, locale) } : null);
}

type Rank = 'plain' | 'near' | 'star' | 'away';
const GROWTH: Readonly<Record<Rank, number>> = { plain: 1, near: 1.14, star: 1.12, away: 0.86 };

/** Turns the rings. The places are written to the page directly: nothing is drawn anew for them. */
function useTurning(
  root: RefObject<HTMLElement | null>,
  ranks: readonly Rank[],
  held: number | null,
  still: boolean,
): void {
  const latest = useRef({ ranks, held });
  latest.current = { ranks, held };
  const wake = useRef<() => void>(() => undefined);
  useEffect(() => wake.current(), [ranks, held]);
  useEffect(() => {
    const node = root.current;
    const home = node?.closest<HTMLElement>('.partner-home');
    if (!node || !home) return;
    const works = [...node.querySelectorAll<HTMLElement>('.partner-work')];
    const growth = works.map(() => 1);
    const pulls = works.map(() => 1);
    let page = { width: node.clientWidth, height: node.clientHeight };
    let [turned, speed, before, seen] = [0, still ? 0 : 1, performance.now(), performance.now()];
    const pointer = { x: 0, y: 0, atX: 0, atY: 0 };
    let frame = 0;
    /** Only drifting: half as many pictures look the same, and are half the work. */
    let isCalm = false;
    const draw = (now: number): void => {
      if (isCalm && now - before < 30) {
        frame = requestAnimationFrame(draw);
        return;
      }
      const past = Math.min(50, now - before) / 1000;
      before = now;
      const { ranks: ranked, held: over } = latest.current;
      const resting = still || over !== null || !document.hasFocus() || now - seen > REST_MS;
      const wanted = resting ? 0 : ranked.includes('near') ? 0.35 : 1;
      speed += (wanted - speed) * 0.06;
      turned += past * speed;
      pointer.x += (pointer.atX - pointer.x) * 0.05;
      pointer.y += (pointer.atY - pointer.y) * 0.05;
      const far = Math.max(Math.abs(pointer.atX - pointer.x), Math.abs(pointer.atY - pointer.y));
      let isLively = far > 0.002 || Math.abs(wanted - speed) > 0.05;
      works.forEach((work, at) => {
        const place = PLACES[at]!;
        const { size, pull } = RINGS[place.ring];
        const target = at === over ? 1.24 : GROWTH[ranked[at]!];
        const grown = still ? target : growth[at]! + (target - growth[at]!) * 0.09;
        if (Math.abs(target - grown) > 0.002) isLively = true;
        growth[at] = grown;
        const wantedPull = ranked.includes('near') && ranked[at] !== 'away' ? pull : 1;
        const pulled = still ? wantedPull : pulls[at]! + (wantedPull - pulls[at]!) * 0.05;
        if (Math.abs(wantedPull - pulled) > 0.001) isLively = true;
        pulls[at] = pulled;
        const { x, y } = orbitPoint(place, turned, page);
        const left = x * pulled - pointer.x * 44 * size;
        const top = y * pulled - pointer.y * 32 * size;
        work.style.transform = `translate(-50%, -50%) translate(${left.toFixed(2)}px, ${top.toFixed(2)}px) rotate(${at === over ? 0 : place.tilt}deg) scale(${(grown / DRAWN).toFixed(4)})`;
      });
      isCalm = !isLively;
      frame = isLively || Math.abs(speed) > 0.004 ? requestAnimationFrame(draw) : 0;
    };
    const start = (): void => {
      if (frame !== 0) return;
      before = performance.now();
      frame = requestAnimationFrame(draw);
    };
    wake.current = start;
    const stir = (): void => {
      seen = performance.now();
      start();
    };
    const move = (event: PointerEvent): void => {
      if (still) return;
      const box = home.getBoundingClientRect();
      pointer.atX = (event.clientX - box.left) / box.width - 0.5;
      pointer.atY = (event.clientY - box.top) / box.height - 0.5;
      stir();
    };
    const observer = new ResizeObserver(() => {
      page = { width: node.clientWidth, height: node.clientHeight };
      start();
    });
    observer.observe(node);
    home.addEventListener('pointermove', move);
    window.addEventListener('keydown', stir);
    window.addEventListener('focus', stir);
    draw(performance.now());
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      home.removeEventListener('pointermove', move);
      window.removeEventListener('keydown', stir);
      window.removeEventListener('focus', stir);
      wake.current = () => undefined;
    };
  }, [root, still]);
}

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

/** What could be asked for, letter by letter, and then a look at what comes of it. */
function Headline({
  text,
  work,
  still,
}: {
  /** Null while there is nothing to suggest; the page asks instead. */
  readonly text: string | null;
  readonly work: Work | null;
  readonly still: boolean;
}): JSX.Element {
  const { t } = useI18n();
  const words = text ?? t('partner.home.title');
  const letters = useMemo(() => [...words], [words]);
  const moves = !still && text !== null;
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
  // A Chinese character is as wide as it is high, any other about half of that.
  const width = letters.reduce((sum, letter) => sum + (letter > '\u2e80' ? 1 : 0.56), 1.8);
  return (
    <div
      className="partner-headline"
      data-testid="partner-headline"
      data-text={words}
      style={{ '--letters': width } as CSSProperties}
      aria-hidden
    >
      <span>{letters.slice(0, count).join('')}</span>
      {work && (
        <span
          key={`${work.kind}:${work.id}`}
          className="partner-headline-work"
          data-in={count >= letters.length}
          data-kind={work.kind}
        >
          <Thumb work={work} topic={null} />
        </span>
      )}
    </div>
  );
}

export function PartnerOrbit({
  task,
}: {
  /** What was chosen below the line. */
  readonly task: PartnerTaskId | null;
}): JSX.Element {
  const { t, effectiveLocale } = useI18n();
  const examples = homeExamples(effectiveLocale);
  const draft = useHomeStage((state) => state.draft);
  const attached = useHomeStage((state) => state.attached);
  const pointed = useHomeStage((state) => state.pointed);
  const project = useAppStore((state) => state.currentProjectPath);
  const chosen = useChosen();
  const still =
    usePrefersReducedMotion() || document.documentElement.classList.contains('q-minimal');
  const root = useRef<HTMLDivElement | null>(null);
  const [over, setOver] = useState<number | null>(null);

  const own = draft.trim();
  const small = PARTNER_SMALL_TASKS.find(({ id }) => id === task)?.id;
  const asked = chosen?.kind ?? (small ? null : (task as PartnerOfficeTaskId | null));
  const named = own === '' ? null : draftKind(own);
  /** The kind that stands out; null while they are all the same. */
  const kind = pointed ?? asked ?? named;
  // What is only pointed at is a demonstration, whatever has been typed.
  const typed = own === '' || pointed !== null ? null : own;
  const paper = useDeferredValue(typed && draftTopic(typed, true));
  const topic = useDeferredValue(typed && draftTopic(typed));

  // The works take turns; one that is looked at, or chosen, stays.
  const shown = useMemo(
    () => (kind && kind !== 'review' ? WORKS.filter((work) => work.kind === kind) : WORKS),
    [kind],
  );
  const beat = useBeat(kind ?? '', still || over !== null || chosen ? null : EXAMPLE_MS, root);
  const turn: Work = over !== null ? WORKS[over]! : (chosen ?? shown[(beat * 7) % shown.length]!);
  const isAsking = draft !== '' || attached || project === null;
  const example = useMemo((): HomeExample | null => {
    if (isAsking) return null;
    if (over === null && pointed === null) {
      if (small) return { text: examples.small[small], kind: null };
      if (kind === 'review') return { text: examples.review, kind };
    }
    return { ...turn, text: exampleOf(turn, examples) };
  }, [isAsking, over, pointed, small, kind, turn, examples]);
  const star = example && 'id' in example ? turn : chosen;
  useEffect(() => {
    useHomeStage.setState({ example });
    return () => useHomeStage.setState({ example: null });
  }, [example]);
  // Enter sends it as long as nothing has been typed; the line says so in place of its own words.
  const hint = example ? t('partner.home.exampleHint') : null;
  useEffect(() => {
    const home = root.current?.closest<HTMLElement>('.partner-home');
    if (!home || hint === null) return;
    home.style.setProperty('--example', JSON.stringify(hint));
    return () => void home.style.removeProperty('--example');
  }, [hint]);

  const ranks = useMemo(
    () =>
      WORKS.map((work): Rank => {
        if (sameWork(star, work)) return 'star';
        if (kind === null || kind === 'review') return own === '' ? 'plain' : 'away';
        return work.kind === kind ? 'near' : 'away';
      }),
    [star, kind, own],
  );
  useTurning(root, ranks, over, still);

  return (
    <>
      <div
        ref={root}
        className="partner-orbit"
        data-testid="partner-stage"
        data-kind={kind ?? ''}
        aria-hidden
      >
        {WORKS.map((work, at) => {
          const { ring } = PLACES[at]!;
          const { width, ratio } = SHAPES[work.kind];
          return (
            <div
              key={`${work.kind}:${work.id}`}
              className="partner-work"
              data-rank={at === over ? 'star' : ranks[at]}
              data-ring={ring}
              data-chosen={sameWork(chosen, work)}
              title={exampleOf(work, examples)}
              style={
                {
                  width: width * RINGS[ring].size * DRAWN,
                  aspectRatio: ratio,
                  '--turn': at,
                } as CSSProperties
              }
              onPointerEnter={() => setOver(at)}
              onPointerLeave={() => setOver((now) => (now === at ? null : now))}
              onClick={() => {
                choose(sameWork(chosen, work) ? null : work, effectiveLocale);
                window.dispatchEvent(new Event('kodax-space.focus-textarea'));
              }}
            >
              <Thumb work={work} topic={work.kind === 'document' ? paper : topic} />
            </div>
          );
        })}
      </div>
      <Headline text={example?.text ?? null} work={example && star} still={still} />
    </>
  );
}
