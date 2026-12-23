// The deck editor: pages on the left, the page on its desk, settings on the right, and what to add
// in a bar below. Beside the conversation it stays small; given the window it opens its settings
// and takes requests for the agent itself.

import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import {
  slidePageStyle,
  SLIDE_WIDTH,
  type SlideChange,
  type SlideDeck,
  type SlideElement,
  type SlideWords,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { pushToast } from '../../store/toastStore.js';
import { useActivityState } from '../../shell/ActivitySpinner.js';
import { addAsset } from '../assets/addAsset.js';
import {
  changeDeck,
  deckSaved,
  endSitting,
  redoDeck,
  setAgentWorking,
  undoDeck,
  useDeckDrafts,
} from './deckDrafts.js';
import { useDeckExpanded } from './deckExpanded.js';
import { SlideCanvas, type Editing } from './SlideCanvas.js';
import { SlideChartData } from './SlideChartData.js';
import { openComments, SlideComments, type CommentPlace } from './SlideComments.js';
import { SlideEditorMenu, type EditorCommands } from './SlideEditorMenu.js';
import { carriedBy, groupOf, touches } from './slideGeometry.js';
import { editsFor } from './slideEdits.js';
import { SlideFloatBar } from './SlideFloatBar.js';
import { SlideInspector } from './SlideInspector.js';
import { slideElementLabel, slideElementsLabel } from './slideLabels.js';
import { askAgent } from './askAgent.js';
import { SlideNotice } from './SlideNotice.js';
import { SlideRail, type ChangePages } from './SlideRail.js';
import { looksNow, pickCells, typedChanges, useSlidePart, wordsChanges } from './slidePart.js';
import { slideContentOf, useOpenPage, useSlideSelection } from './slideSelection.js';
import { SlideShow } from './SlideShow.js';
import { closer, SlideStage } from './SlideStage.js';
import { pictureElement, SlideToolbar, SlideViewBar, type InspectorTab } from './SlideToolbar.js';
import { useAgentPages } from './useAgentPages.js';

/** Copied in one deck, pasted in any: it lives as long as the window. */
let copied: readonly SlideElement[] = [];

const ARROWS: Readonly<Record<string, readonly [number, number]>> = {
  arrowleft: [-1, 0],
  arrowright: [1, 0],
  arrowup: [0, -1],
  arrowdown: [0, 1],
};

/** The place on the page under the pointer, and the element there; null beside the page. */
function pointOn({ target, clientX, clientY }: MouseEvent): CommentPlace | null {
  const sheet = (target as HTMLElement).closest('[data-slide-page]');
  if (!sheet) return null;
  const area = sheet.getBoundingClientRect();
  const scale = SLIDE_WIDTH / area.width;
  const element = (target as HTMLElement).closest<HTMLElement>('[data-slide-element]');
  return {
    x: Math.round((clientX - area.left) * scale),
    y: Math.round((clientY - area.top) * scale),
    ...(element ? { element: element.dataset.slideElement! } : {}),
  };
}

export function SlidesEditor({
  id,
  sessionId,
}: {
  readonly id: string;
  readonly sessionId: string;
}): JSX.Element {
  const { t } = useI18n();
  const { deck, version, past, future, fresh } = useDeckDrafts((state) => state.drafts[id]!);
  const [index, open] = useOpenPage(id, deck);
  const page = deck.pages[index]!;
  const { look, pick } = useSlideSelection.getState();
  const pickedIds = useSlideSelection((state) => state.picked);
  const picked = pickedIds.flatMap((item) => page.elements.find(({ id }) => id === item.id) ?? []);
  const [only] = picked.length === 1 ? picked : [];
  const [editing, setEditing] = useState<Editing | null>(null);
  const [dataOpen, setDataOpen] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [zoom, setZoom] = useState<number | null>(null);
  const [percent, setPercent] = useState(1);
  /** The next press on the page is where a comment goes. */
  const [commenting, setCommenting] = useState(false);
  const [placing, setPlacing] = useState<CommentPlace | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; on: CommentPlace | null } | null>(null);
  const { isStreaming } = useActivityState();
  const expanded = useDeckExpanded((state) => state.expanded);
  // With the window to itself there is room for the settings.
  const [inspector, setInspector] = useState<InspectorTab | null>(expanded ? 'properties' : null);
  useEffect(() => setInspector(expanded ? 'properties' : null), [expanded]);
  const root = useRef<HTMLDivElement | null>(null);
  const askField = useRef<HTMLInputElement | null>(null);

  useEffect(() => setAgentWorking(id, isStreaming), [id, isStreaming]);
  // The composer and the agent know which page is open, so "this page" means something.
  useEffect(() => {
    look({ sessionId, artifactId: id, version, pageId: page.id, pageNumber: index + 1 });
  }, [look, sessionId, id, version, page.id, index]);
  useEffect(
    () => () => {
      endSitting(id);
      look(null);
    },
    [id, look],
  );

  const choose = (elements: readonly SlideElement[]): void => {
    if (elements.length !== 1 || elements[0]!.id !== editing?.id) setEditing(null);
    if (elements.length !== 1 || elements[0]!.id !== only?.id) setDataOpen(false);
    pick(elements.map((element) => ({ id: element.id, current: slideContentOf(element) })));
  };
  const show = (next: number): void => {
    choose([]);
    setPlacing(null);
    open(next);
  };
  const agent = useAgentPages({
    id,
    deck,
    fresh,
    pageId: page.id,
    working: isStreaming,
    onShow: (pageId) =>
      show(
        Math.max(
          0,
          useDeckDrafts.getState().drafts[id]!.deck.pages.findIndex((item) => item.id === pageId),
        ),
      ),
    onPlay: () => {
      show(0);
      setPlaying(true);
    },
  });
  /** Going somewhere oneself ends the watching; going to the newest page takes it up again. */
  const go = (next: number): void => {
    agent.follow(next === deck.pages.length - 1);
    show(next);
  };
  const change = (changes: readonly SlideChange[]): SlideDeck | null => changeDeck(id, changes);
  const changePages: ChangePages = (changes, next) => {
    choose([]);
    const changed = change(changes);
    if (changed) useSlideSelection.getState().openPage(id, changed.pages[next]!.id);
  };
  /** Adds elements and picks them. */
  const add = (elements: readonly SlideElement[]): readonly SlideElement[] => {
    const changed = change(elements.map((element) => ({ op: 'add', page: page.id, element })));
    const placed = changed?.pages[index]?.elements.slice(-elements.length) ?? [];
    if (placed.length > 0) choose(placed);
    return placed;
  };
  const addNew = (element: SlideElement): void => {
    const [placed] = add([element]);
    // New words are typed right away, new cells and numbers filled in; a new shape is just there.
    if (placed && placed.type !== 'rect' && placed.type !== 'image') enter(placed);
  };
  const paste = (elements: readonly SlideElement[]): void => {
    if (elements.length > 0)
      add(elements.map((element) => ({ ...element, x: element.x + 24, y: element.y + 24 })));
  };
  /** Goes into an element: its words, its cells, its numbers, or the cutting of a picture. */
  function enter(element: SlideElement, at: Editing['at'] = null): void {
    if (element.locked) return;
    if (element.type === 'chart') setDataOpen(true);
    else setEditing({ id: element.id, at });
  }
  /** What was typed, once the typing has ended; by then the element may be gone. */
  const keepWords = (element: SlideElement, { text, marks }: SlideWords, height: number): void => {
    const now = useDeckDrafts.getState().drafts[id]?.deck.pages.find((item) => item.id === page.id);
    if (!now?.elements.some((item) => item.id === element.id)) return;
    const at = { page: page.id, element: element.id };
    if (text.trim() === '') {
      if (element.type === 'text') change([{ op: 'remove', ...at }]);
      return;
    }
    const changes: SlideChange[] = [
      ...wordsChanges(page.id, element, { text, marks }),
      ...(height > element.h ? [{ op: 'box', ...at, h: height } as const] : []),
    ];
    if (changes.length > 0) change(changes);
  };
  const edits = editsFor({ page, picked, onChange: change });
  const free = page.elements.filter((element) => !element.locked);
  const nudge = (dx: number, dy: number): void => {
    const held = picked.filter((item) => !item.locked);
    const moving = new Set(held.flatMap((item) => [item, ...carriedBy(item, page.elements)]));
    if (moving.size === 0) return;
    change(
      [...moving].map((item) => ({
        op: 'box',
        page: page.id,
        element: item.id,
        x: item.x + dx,
        y: item.y + dy,
      })),
    );
  };

  const askHere = (): void => {
    setEditing(null);
    if (expanded) askField.current?.focus();
    else window.dispatchEvent(new Event('kodax-space.focus-textarea'));
  };
  const commands: EditorCommands = {
    copy: () => {
      copied = picked;
    },
    cut: () => {
      copied = picked;
      edits.remove();
    },
    paste: () => paste(copied),
    canPaste: copied.length > 0,
    pickAll: () => choose(free),
    askAgent: askHere,
    comment: () => {
      const on = menu?.on;
      setPlacing(only ? { element: only.id, x: 0, y: 0 } : (on ?? { x: 640, y: 80 }));
    },
    pageSettings: () => setInspector('properties'),
  };
  const openMenu = (event: MouseEvent<HTMLDivElement>): void => {
    // Words being typed in have the system's own way with cut and paste.
    const words = 'input, textarea, .slide-text-box .slide-words[contenteditable]';
    if ((event.target as HTMLElement).closest(words)) return;
    event.preventDefault();
    const on = pointOn(event);
    const element = page.elements.find((item) => item.id === on?.element);
    if (!element) choose([]);
    else if (!picked.includes(element)) choose(groupOf(element, page.elements));
    // Rows and columns are put in and taken out around the cell under the pointer.
    if (element?.type === 'table' && editing?.id !== element.id)
      enter(element, { x: event.clientX, y: event.clientY });
    setMenu({ x: event.clientX, y: event.clientY, on });
  };
  const closeMenu = (): void => {
    setMenu(null);
    const { part } = useSlidePart.getState();
    if (part?.kind !== 'cells' || only?.type !== 'table') return root.current?.focus();
    // Back into the cell it was opened from, with what had been typed there.
    const typed = typedChanges(page.id, only, part);
    if (typed.length > 0) change(typed);
    pickCells(only, part, 'end');
  };
  const placeComment = (event: PointerEvent<HTMLDivElement>): void => {
    if (!commenting || event.button !== 0) return;
    const on = pointOn(event);
    if (!on) return;
    event.stopPropagation();
    event.preventDefault();
    setCommenting(false);
    choose([]);
    setPlacing(on);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    // Fields around the page keep their own keys.
    if ((event.target as HTMLElement).closest('input, textarea, select')) return;
    const key = event.key.toLowerCase();
    const command = event.metaKey || event.ctrlKey;
    const arrow = ARROWS[key];
    const some = picked.length > 0;
    if (command && key === 'z') (event.shiftKey ? redoDeck : undoDeck)(id);
    else if (command && key === 'y') redoDeck(id);
    else if (command && (key === 'b' || key === 'i' || key === 'u') && some) {
      if (picked.some((item) => item.type !== 'text' && item.type !== 'table')) return;
      const look = ({ b: 'bold', i: 'italic', u: 'underline' } as const)[key];
      const { part } = useSlidePart.getState();
      edits.format({
        [look]: !looksNow(picked[0]!, part, slidePageStyle(deck.style, page))[look],
      });
    } else if (command && (key === '=' || key === '+')) setZoom(closer(percent, 1));
    else if (command && key === '-') setZoom(closer(percent, -1));
    else if (command && key === '0') setZoom(null);
    else if (command && key === 'a') choose(free);
    else if (command && key === 'v') paste(copied);
    else if (command && key === 'd') paste(picked);
    else if (command && key === 'c' && some) commands.copy();
    else if (command && key === 'x' && some) commands.cut();
    else if (command && key === 'g' && some) {
      if (event.shiftKey) edits.ungroup();
      else if (picked.length > 1) edits.group();
    } else if (command && key === ']' && some) edits.order('forward');
    else if (command && key === '[' && some) edits.order('backward');
    else if (!command && (key === 'delete' || key === 'backspace') && some) edits.remove();
    else if (key === 'escape' && commenting) setCommenting(false);
    else if (key === 'escape' && some) choose([]);
    else if (!command && arrow && some) {
      const step = event.shiftKey ? 20 : 2;
      nudge(arrow[0] * step, arrow[1] * step);
    } else if (!command && arrow) {
      const next = index + arrow[0] + arrow[1];
      if (deck.pages[next]) go(next);
    } else return;
    event.preventDefault();
  };

  const asked = useRef(false);
  const ask = (text: string): void => {
    asked.current = true;
    askAgent(text);
  };
  const waiting = openComments(deck);
  const sendComments = (): void => {
    // The message is about every comment, not about what happens to be picked.
    choose([]);
    const lines = waiting.map(({ page: number, comment }, at) => {
      const where = t('slides.page', { page: number });
      const on = comment.element ? ` ${slideElementLabel(t, comment.element)}` : '';
      const said = comment.thread.filter((item) => item.by === 'user').at(-1)!.text;
      return `${at + 1}. ${where}${on}: ${said}`;
    });
    // A comment is answered where it was made; that needs no other sign.
    void deckSaved(id).then(() => askAgent([t('slides.comment.ask'), ...lines].join('\n')));
  };
  // The answer lands in the conversation, which is out of sight then.
  useEffect(() => {
    if (isStreaming || !asked.current) return;
    asked.current = false;
    const { setExpanded } = useDeckExpanded.getState();
    if (useDeckExpanded.getState().expanded)
      pushToast(t('slides.edit.answered'), 'success', 7000, {
        label: t('slides.edit.seeAnswer'),
        run: () => setExpanded(false),
      });
  }, [isStreaming, t]);
  const settings = {
    page,
    styleId: deck.style,
    picked,
    onChange: change,
    onOpenData: () => setDataOpen(true),
    onDuplicate: () => paste(picked),
    onComment: commands.comment,
  };
  const notice = agent.making
    ? {
        text: t('slides.making.page', {
          page: deck.pages.length + 1,
          count: deck.pages.length + deck.coming!.length,
          title: deck.coming![0]!.title,
        }),
        ...(agent.following
          ? {}
          : { act: t('slides.making.follow'), run: () => go(deck.pages.length - 1) }),
      }
    : !isStreaming && deck.coming
      ? {
          text: t('slides.making.left', { count: deck.coming.length }),
          act: t('slides.making.goOn'),
          run: () => ask(t('slides.making.goOnAsk')),
          drop: { label: t('slides.making.enough'), run: () => change([{ op: 'finish' }]) },
        }
      : !isStreaming && waiting.length > 0
        ? {
            text: t('slides.comment.waiting', { count: waiting.length }),
            act: t('slides.comment.send'),
            run: sendComments,
          }
        : null;
  return (
    <div
      ref={root}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="slides-frame"
      data-inspector={inspector !== null}
      data-testid="slides-view"
    >
      <SlideRail
        deck={deck}
        index={index}
        fresh={fresh}
        making={agent.making}
        onOpen={go}
        onChange={changePages}
      />
      <div
        className="flex min-h-0 min-w-0 flex-1 flex-col data-[commenting=true]:cursor-crosshair data-[commenting=true]:[&_[data-slide-element]]:cursor-crosshair"
        data-commenting={commenting}
        onPointerDownCapture={placeComment}
        onContextMenu={openMenu}
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes('Files')) event.preventDefault();
        }}
        onDrop={(event) => {
          const file = [...event.dataTransfer.files].find((item) => item.type.startsWith('image/'));
          if (!file) return;
          event.preventDefault();
          event.stopPropagation();
          void addAsset(file).then(
            (asset) => asset && addNew(pictureElement(asset, page.elements)),
          );
        }}
      >
        <SlideStage
          zoom={zoom}
          onZoom={setZoom}
          onPercent={setPercent}
          onMarquee={(box) => {
            choose(box ? free.filter((element) => touches(element, box)) : []);
            root.current?.focus();
          }}
          over={
            <>
              <SlideViewBar
                index={index}
                count={deck.pages.length}
                percent={percent}
                fits={zoom === null}
                inspector={inspector}
                onGo={go}
                onPlay={() => setPlaying(true)}
                onZoom={setZoom}
                onInspector={setInspector}
              />
              {picked.length > 0 && (
                <SlideFloatBar
                  {...settings}
                  edits={edits}
                  cropping={editing !== null && only?.type === 'image'}
                  onMore={() => setInspector('properties')}
                  onAskAgent={askHere}
                  onCrop={(on) => setEditing(on && only ? { id: only.id, at: null } : null)}
                  onWrite={() => only && enter(only)}
                />
              )}
              {picked.length === 0 && notice && <SlideNotice {...notice} busy={agent.making} />}
              {
                <SlideToolbar
                  elements={page.elements}
                  canUndo={past.length > 0}
                  canRedo={future.length > 0}
                  onUndo={() => undoDeck(id)}
                  onRedo={() => redoDeck(id)}
                  onAdd={addNew}
                  commenting={commenting}
                  onComment={() => {
                    if (only) commands.comment();
                    else setCommenting(!commenting);
                  }}
                  {...(expanded
                    ? {
                        ask: {
                          field: askField,
                          working: isStreaming,
                          onAsk: ask,
                          placeholder:
                            picked.length > 0
                              ? t('slides.edit.askPicked', {
                                  element: slideElementsLabel(
                                    t,
                                    picked.map((item) => item.id),
                                  ),
                                })
                              : t('slides.edit.askPage'),
                        },
                      }
                    : {})}
                />
              }
            </>
          }
        >
          <SlideCanvas
            page={page}
            styleId={deck.style}
            number={index + 1}
            brand={deck.brand}
            picked={picked}
            editing={editing}
            arriving={agent.arriving}
            fresh={agent.elements}
            labelOf={(element) => slideElementLabel(t, element.id)}
            onPick={choose}
            onChange={change}
            onOpen={enter}
            onTyped={keepWords}
            onLeave={() => setEditing(null)}
          >
            <SlideComments
              page={page}
              placing={placing}
              onPlaced={() => {
                setPlacing(null);
                root.current?.focus();
              }}
              onChange={change}
              onSend={sendComments}
            />
          </SlideCanvas>
        </SlideStage>
        {dataOpen && only?.type === 'chart' && (
          <SlideChartData
            key={only.id}
            pageId={page.id}
            element={only}
            name={slideElementLabel(t, only.id)}
            onChange={change}
            onClose={() => setDataOpen(false)}
          />
        )}
      </div>
      {inspector && (
        <SlideInspector
          {...settings}
          tab={inspector}
          deck={deck}
          onTab={setInspector}
          onPick={choose}
        />
      )}
      {menu && (
        <SlideEditorMenu
          at={menu}
          page={page}
          picked={picked}
          commands={commands}
          onChange={change}
          onClose={closeMenu}
        />
      )}
      {playing && (
        <SlideShow
          deck={deck}
          from={index}
          onClose={(at) => {
            setPlaying(false);
            go(at);
            root.current?.focus();
          }}
        />
      )}
    </div>
  );
}
