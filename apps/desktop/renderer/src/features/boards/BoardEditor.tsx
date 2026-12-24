// The editor of a whiteboard: the board with its tools at the foot, what is picked with its own
// tools right over it, and the comments. The canvas does the pointers, this the rest.

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  boardWords,
  boxAround,
  canTidy,
  carriedWith,
  isBoxed,
  isWorded,
  movedBy,
  withoutAuto,
  type BoardBox,
  type BoardChange,
  type BoardComment,
  type BoardItem,
  type PartnerAssetT,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { useActivityState } from '../../shell/ActivitySpinner.js';
import { pushToast } from '../../store/toastStore.js';
import { addAsset } from '../assets/addAsset.js';
import { useDocHeader } from '../docs/docHeader.js';
import { useAsking } from '../sheets/useAgentTables.js';
import { askAgent } from '../slides/askAgent.js';
import { isOpen } from '../slides/CommentTalk.js';
import { useDeckExpanded } from '../slides/deckExpanded.js';
import { SlideFindCard } from '../slides/SlideFindCard.js';
import { alted, command, shifted, SlideKeys, type KeyGroups } from '../slides/SlideKeys.js';
import { SlideMenu, type MenuAction } from '../slides/SlideMenu.js';
import { SlideNotice } from '../slides/SlideNotice.js';
import type { SlideCardName } from '../slides/SlideToolbar.js';
import { useAskedComments } from '../slides/useAskedComments.js';
import { BoardCanvas, type BoardEditing, type BoardLook } from './BoardCanvas.js';
import { copyItems, pastedItems } from './boardClipboard.js';
import { BoardComments, type BoardCommentPlace } from './BoardComments.js';
import {
  boardSaved,
  changeBoard,
  endSitting,
  redoBoard,
  seeBoard,
  setAgentWorking,
  undoBoard,
  useBoardDrafts,
} from './boardDrafts.js';
import { findOnBoard, replaceOnBoard } from './boardFind.js';
import { BoardFloatBar, type BoardActs } from './BoardFloatBar.js';
import { inSight, neighbour, toBoard, type Spot } from './boardGeometry.js';
import { useRoutes } from './BoardItems.js';
import { canGrow, copiesOf, grownFrom, newId, newTable, type BoardTool } from './boardNew.js';
import { pickOnBoard, useBoardSelection } from './boardSelection.js';
import { BoardToolbar, BoardViewTools, BoardZoomBar } from './BoardToolbar.js';
import { useCamera } from './useCamera.js';

const keys = (): KeyGroups => [
  [
    ['boards.tool.select', 'V'],
    ['boards.tool.hand', 'H'],
    ['boards.tool.note', 'N'],
    ['boards.tool.text', 'T'],
    ['boards.tool.shape', 'R'],
    ['boards.tool.line', 'L'],
    ['boards.tool.section', 'S'],
    ['boards.tool.draw', 'P'],
  ],
  [
    ['boards.keys.next', 'Tab'],
    ['boards.keys.write', '↵'],
    ['slides.edit.duplicate', command('D')],
    ['slides.edit.group', command('G')],
    ['boards.keys.beside', '⌥ →'],
    ['slides.menu.pickAll', command('A')],
    ['slides.comment.add', alted('M')],
  ],
  [
    ['boards.keys.pan', 'Space'],
    ['slides.edit.fits', '⇧1'],
    ['boards.zoom.picked', '⇧2'],
    ['boards.keys.whole', command('0')],
  ],
  [
    ['slides.find.title', command('F')],
    ['slides.edit.undo', command('Z')],
    ['slides.edit.redo', shifted('Z')],
  ],
];
const TOOLS: Readonly<Record<string, BoardTool>> = {
  ...{ v: 'select', h: 'hand', n: 'note', t: 'text', r: 'shape', l: 'line', s: 'section' },
  p: 'pen',
};
const ARROWS: Readonly<Record<string, Spot>> = {
  ...{ ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 } },
  ...{ ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 } },
};
/** How long what is new stays marked as such: as long as it takes to appear. */
const ARRIVES = 2800;
const LOOK: BoardLook = {
  ...{ note: 'yellow', shape: 'round', shapeColor: 'blue' },
  ...{ pen: { color: 'blue', width: 4.5 }, marker: { color: 'yellow', width: 22 } },
};
/** As it was left, in any board, for as long as the window is open. */
let lastLook = LOOK;
const PICTURE = 320;

export function BoardEditor({
  id,
  sessionId,
}: {
  readonly id: string;
  readonly sessionId: string;
}): JSX.Element {
  const { t } = useI18n();
  const { board, version, past, future, fresh } = useBoardDrafts((state) => state.drafts[id]!);
  const { isStreaming } = useActivityState();
  const asked = useAskedComments(isStreaming);
  const header = useDocHeader((state) => state.slot);
  const { items } = board;
  const [tool, setTool] = useState<BoardTool>('select');
  const [look, setLook] = useState(lastLook);
  const picks = useBoardSelection((state) => state.picked);
  const setPicks = pickOnBoard;
  const [editing, setEditing] = useState<BoardEditing | null>(null);
  const [card, setCard] = useState<Exclude<SlideCardName, 'check'> | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; board: Spot } | null>(null);
  const [placing, setPlacing] = useState<BoardCommentPlace | null>(null);
  const [talk, setTalk] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const askField = useRef<HTMLInputElement | null>(null);
  const pointer = useRef<Spot | null>(null);

  const extent = useCallback(
    (): BoardBox | null =>
      boxAround(useBoardDrafts.getState().drafts[id]?.board.items.filter(isBoxed) ?? []),
    [id],
  );
  const kit = useCamera(id, extent);
  const { stage, camera, room, show, isFree } = kit;
  const routes = useRoutes(items);
  const known = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);
  // Something picked may be gone after an undo, or by the agent.
  const picked = useMemo(() => picks.flatMap((one) => known.get(one) ?? []), [picks, known]);
  const pickedIds = picked.map((item) => item.id);
  const focus = (): void => stage.current?.focus({ preventScroll: true });

  const change = useCallback(
    (changes: readonly BoardChange[], isMore = false): void => {
      if (changes.length > 0) changeBoard(id, changes, isMore);
    },
    [id],
  );
  const put = (next: readonly BoardItem[]): void => {
    change([{ op: 'put', items: [...next] }]);
  };
  const chooseLook = (next: Partial<BoardLook>): void => {
    lastLook = { ...look, ...next };
    setLook(lastLook);
  };
  const chooseTool = (next: BoardTool): void => {
    setTool(next);
    if (next !== 'select' && next !== 'hand') setPicks([]);
    focus();
  };

  // ---- who knows what is open and picked

  const coming = board.coming ?? [];
  const making = isStreaming && coming.length > 0;
  useEffect(() => setAgentWorking(id, isStreaming), [id, isStreaming]);
  useEffect(
    () => useBoardSelection.setState({ view: { sessionId, artifactId: id, version, board } }),
    [sessionId, id, version, board],
  );
  useEffect(() => {
    const store = (): void => void boardSaved(id);
    window.addEventListener('beforeunload', store);
    return () => {
      window.removeEventListener('beforeunload', store);
      store();
      endSitting(id);
      useBoardSelection.setState({ view: null, picked: [] });
    };
  }, [id]);

  // ---- watching the agent draw

  const wasMaking = useRef(making);
  useEffect(() => {
    if (making && !wasMaking.current) isFree.current = false;
    if (!making && wasMaking.current && coming.length === 0) {
      pushToast(t('boards.made'), 'success', 5000);
      if (!isFree.current) show();
    }
    wasMaking.current = making;
  }, [making, coming.length, isFree, show, t]);
  useEffect(() => {
    if (fresh.length === 0) return;
    const { board: now } = useBoardDrafts.getState().drafts[id]!;
    const news = new Set(fresh);
    const box = boxAround(now.items.filter(isBoxed).filter((item) => news.has(item.id)));
    const { clientWidth: w, clientHeight: h } = stage.current!;
    // While it is being made one is taken along, unless one has gone somewhere else oneself.
    if (box && (making ? !isFree.current : !inSight(kit.latest.current, box, { w, h }))) {
      const wasFree = isFree.current;
      show(making && news.size === now.items.length ? null : box);
      isFree.current = wasFree;
    }
    const timer = setTimeout(() => seeBoard(id), ARRIVES);
    return () => clearTimeout(timer);
  }, [fresh, id, making, show, isFree, stage, kit.latest]);
  const ask = useAsking(isStreaming);
  useEffect(() => {
    if (asking) askField.current?.focus();
  }, [asking]);
  const askHere = (): void => {
    if (useDeckExpanded.getState().expanded) setAsking(true);
    else window.dispatchEvent(new Event('kodax-space.focus-textarea'));
  };

  // ---- what is done with what is picked

  const middle = (): Spot => toBoard(kit.latest.current, { x: room.w / 2, y: room.h / 2 });
  /** Everything that goes along: what is in an area, and what is grouped. */
  const whole = (some: readonly BoardItem[]): BoardItem[] => {
    const all = new Set(some.map((item) => item.id));
    for (const item of some)
      if (item.type === 'section') for (const one of carriedWith(items, item)) all.add(one);
    return items.filter((item) => all.has(item.id));
  };
  const add = (next: readonly BoardItem[]): void => {
    if (next.length === 0) return;
    put(next);
    setPicks(next.filter((item) => item.type !== 'line').map((item) => item.id));
    setTool('select');
    focus();
  };
  const free = picked.filter((item) => !item.locked);
  const duplicate = (): void => {
    const all = whole(picked);
    const around = boxAround(all.filter(isBoxed));
    // Beside a large thing, a little aside of a small one.
    const isArea = picked.some((item) => item.type === 'section');
    add(copiesOf(all, isArea ? { x: around!.w + 48, y: 0 } : { x: 24, y: 24 }));
  };
  const remove = (): void => {
    if (free.length === 0) return;
    change([{ op: 'remove', items: free.map((item) => item.id) }]);
    setPicks([]);
    focus();
  };
  const nudge = (by: Spot): void => {
    const all = whole(free).filter((item) => !item.locked);
    if (all.length > 0) put(all.map((item) => withoutAuto(movedBy(item, by.x, by.y))));
  };
  const growNext = (): void => {
    const [only] = picked;
    if (picked.length !== 1 || !only || !canGrow(only)) return;
    const next = grownFrom(only, 'right', items, look.shapeColor);
    put(next.items);
    setPicks([next.id]);
    setEditing({ id: next.id, isNew: true });
  };
  const grouped = (group: string | null): void =>
    put(
      picked.map((item) => {
        const { group: _group, ...rest } = item;
        return (group ? { ...rest, group } : rest) as BoardItem;
      }),
    );
  const isGrouped =
    picked.length > 1 && picked.every((item) => item.group && item.group === picked[0]!.group);
  const isLocked = picked.some((item) => item.locked);
  const lock = (): void =>
    put(
      picked.map((item) => {
        const { locked: _locked, ...rest } = item;
        return (isLocked ? rest : { ...rest, locked: true }) as BoardItem;
      }),
    );
  const write = (item: string): void => {
    const what = known.get(item);
    if (!what || what.locked || what.type === 'image' || what.type === 'pen') return;
    setPicks([item]);
    setEditing({ id: item, ...(what.type === 'table' ? { cell: [0, 0] as const } : {}) });
  };
  const addPictures = async (files: readonly File[], at: Spot): Promise<void> => {
    const assets = await Promise.all(files.map(addAsset));
    add(
      assets
        .filter((asset): asset is PartnerAssetT => asset !== null)
        .map((asset, place) => picture(asset, { x: at.x + place * 40, y: at.y + place * 40 })),
    );
  };
  const goBack = (go: typeof undoBoard): void => {
    setEditing(null);
    // What is being written comes first; it is taken over once the field is gone.
    queueMicrotask(() => go(id));
  };

  // ---- comments

  const waiting = (board.comments ?? []).filter((one) => isOpen(one) && !asked.has(one.id));
  const startComment = (): void => {
    const [first] = picked;
    if (!first) return chooseTool('comment');
    const at = isBoxed(first) ? { x: first.x + first.w, y: first.y } : routes.get(first.id)?.middle;
    const own = (board.comments ?? []).find((one) => one.item === first.id);
    if (own) setTalk(own.id);
    else if (at) setPlacing({ ...at, item: first.id });
  };
  const sendComments = (sent: readonly BoardComment[]): void => {
    setPicks([]);
    const lines = sent.map(({ item, thread }, place) => {
      const about = item && known.get(item);
      const words = about && isWorded(about) ? about.text.slice(0, 40) : '';
      const said = thread.filter((one) => one.by === 'user').at(-1)!.text;
      return `${place + 1}. ${words ? `“${words.replaceAll('\n', ' ')}” ` : ''}${item ? `(${item})` : ''}: ${said}`;
    });
    asked.add(sent.map((one) => one.id));
    void boardSaved(id).then(() => askAgent([t('boards.comment.ask'), ...lines].join('\n')));
  };
  const say = (changes: readonly BoardChange[], comment: string | null, send: boolean): void => {
    const made = changes.length > 0 ? changeBoard(id, changes) : board;
    const said =
      comment === null ? made?.comments?.at(-1) : made?.comments?.find((one) => one.id === comment);
    if (!said) return;
    setPlacing(null);
    setTalk(said.id);
    if (send) sendComments([said]);
  };

  const notice = making
    ? { text: t('boards.making', { name: coming[0]!, count: coming.length }) }
    : !isStreaming && coming.length > 0
      ? {
          ...{
            text: t('boards.left', { count: coming.length }),
            act: t('slides.making.goOn'),
            run: () => ask(t('boards.goOnAsk')),
          },
          drop: { label: t('slides.making.enough'), run: () => change([{ op: 'finish' }]) },
        }
      : !isStreaming && waiting.length > 0
        ? {
            text: t('slides.comment.waiting', { count: waiting.length }),
            act: t('slides.comment.send'),
            run: () => sendComments(waiting),
          }
        : null;

  // ---- the keys

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.nativeEvent.isComposing || event.target !== stage.current) return;
    const held = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    const run = (what: () => void): void => {
      event.preventDefault();
      // Beside the conversation some of these mean something there too.
      event.stopPropagation();
      what();
    };
    if (event.altKey && held && event.code === 'KeyM') return run(startComment);
    if (held) {
      const commands: Readonly<Record<string, () => void>> = {
        a: () => setPicks(items.map((item) => item.id)),
        d: () => picked.length > 0 && duplicate(),
        g: () => (event.shiftKey ? grouped(null) : picked.length > 1 && grouped(newId())),
        z: () => goBack(event.shiftKey ? redoBoard : undoBoard),
        y: () => goBack(redoBoard),
        f: () => setCard('find'),
        '/': () => setCard(card === 'keys' ? null : 'keys'),
        '0': () => kit.zoomTo(1),
        '=': () => kit.zoomTo(kit.latest.current.z * 1.25),
        '+': () => kit.zoomTo(kit.latest.current.z * 1.25),
        '-': () => kit.zoomTo(kit.latest.current.z / 1.25),
        enter: growNext,
        b: () => styled('bold'),
        i: () => styled('italic'),
        u: () => styled('underline'),
        ']': () => order('forward'),
        '[': () => order('backward'),
      };
      const known = commands[key];
      return known && run(known);
    }
    const way = ARROWS[event.key];
    const [first] = picked;
    // Without the pointer: the first thing, and from there to what is beside it.
    if (way && (picked.length === 0 || (event.altKey && first && isBoxed(first)))) {
      const from = first && isBoxed(first) ? first : null;
      const next = from
        ? neighbour(items, from, way)
        : items.filter(isBoxed).sort((a, b) => a.y - b.y || a.x - b.x)[0];
      if (!next) return;
      return run(() => {
        setPicks([next.id]);
        const { w, h } = room;
        if (isBoxed(next) && !inSight(kit.latest.current, next, { w, h }))
          show(next, kit.latest.current.z);
      });
    }
    if (way && picked.length > 0) {
      const far = event.shiftKey ? 10 : 1;
      return run(() => nudge({ x: way.x * far, y: way.y * far }));
    }
    if (event.key === 'Escape')
      return run(() => {
        if (card) setCard(null);
        else if (tool !== 'select') setTool('select');
        else setPicks([]);
      });
    if (event.key === 'Backspace' || event.key === 'Delete') return run(remove);
    if (event.key === 'Tab' && picked.length === 1 && canGrow(picked[0]!)) return run(growNext);
    if (event.key === 'Enter' && picked.length === 1) return run(() => write(picked[0]!.id));
    if (event.shiftKey && event.code === 'Digit1') return run(() => show());
    if (event.shiftKey && event.code === 'Digit2')
      return run(() => show(boxAround(picked.filter(isBoxed)), 2));
    const chosen = event.altKey ? undefined : TOOLS[key];
    if (chosen) run(() => chooseTool(chosen));
  };
  const order = (to: 'front' | 'forward' | 'backward' | 'back'): void => {
    if (picked.length > 0) change([{ op: 'order', items: pickedIds, to }]);
  };
  const styled = (what: 'bold' | 'italic' | 'underline'): void => {
    const worded = free.filter(isWorded);
    if (worded.length === 0) return;
    const on = !worded[0]![what];
    put(
      worded.map((item) => {
        const { [what]: _before, ...rest } = item;
        return (on || what === 'bold' ? { ...rest, [what]: on } : rest) as BoardItem;
      }),
    );
  };

  const onCopy = (event: ClipboardEvent, isCut = false): void => {
    if (event.target !== stage.current || picked.length === 0) return;
    event.preventDefault();
    copyItems(event.clipboardData, whole(picked));
    if (isCut) remove();
  };
  const onPaste = (event: ClipboardEvent): void => {
    if (event.target !== stage.current) return;
    event.preventDefault();
    const at = pointer.current ?? middle();
    const files = [...event.clipboardData.files].filter((file) => file.type.startsWith('image/'));
    // A piece of a workbook comes with a picture of itself, which is not what was meant.
    const next = pastedItems(event.clipboardData, at, look.note);
    if (next) add(next);
    else if (files.length > 0) void addPictures(files, at);
  };

  const acts: BoardActs = {
    ...{ change, duplicate, remove, askAgent: askHere, comment: startComment, lock },
    ...{ group: () => grouped(newId()), ungroup: () => grouped(null), write },
  };
  const actions = (): readonly (readonly MenuAction[])[] => {
    if (picked.length === 0)
      return [
        [
          {
            label: t('slides.menu.paste'),
            keys: command('V'),
            run: () => {
              focus();
              document.execCommand('paste');
            },
          },
          {
            label: t('slides.menu.pickAll'),
            keys: command('A'),
            run: () => setPicks(items.map((item) => item.id)),
          },
        ],
        [
          {
            label: t('slides.comment.add'),
            keys: alted('M'),
            run: () => setPlacing(menu!.board),
          },
          { label: t('slides.edit.fits'), keys: '⇧1', run: () => show() },
        ],
      ];
    const [first] = picked;
    return [
      [
        { label: t('slides.edit.askAgent'), run: askHere },
        { label: t('slides.comment.add'), keys: alted('M'), run: startComment },
      ],
      [
        {
          label: t('slides.menu.cut'),
          keys: command('X'),
          disabled: isLocked,
          run: () => {
            focus();
            document.execCommand('cut');
          },
        },
        {
          label: t('slides.menu.copy'),
          keys: command('C'),
          run: () => {
            focus();
            document.execCommand('copy');
          },
        },
        { label: t('slides.edit.duplicate'), keys: command('D'), run: duplicate },
      ],
      ...(first?.type === 'section' && picked.length === 1 && canTidy(items, first)
        ? [
            [
              {
                label: t('boards.tidy'),
                disabled: isLocked,
                run: () => change([{ op: 'tidy', section: first.id }]),
              },
            ],
          ]
        : []),
      [
        { label: t('slides.edit.front'), run: () => order('front') },
        { label: t('slides.edit.back'), run: () => order('back') },
        ...(picked.length > 1
          ? [
              isGrouped
                ? { label: t('slides.edit.ungroup'), run: () => grouped(null) }
                : { label: t('slides.edit.group'), keys: command('G'), run: acts.group },
            ]
          : []),
        { label: t(isLocked ? 'slides.edit.unlock' : 'slides.edit.lock'), run: lock },
      ],
      [{ label: t('common.delete'), keys: '⌫', disabled: isLocked, run: remove }],
    ];
  };

  return (
    <div
      className="slides-frame board-frame-all"
      data-testid="board-view"
      onKeyDown={onKeyDown}
      onCopy={(event) => onCopy(event)}
      onCut={(event) => onCopy(event, true)}
      onPaste={onPaste}
      onPointerMove={(event) => {
        const { left, top } = stage.current!.getBoundingClientRect();
        pointer.current = toBoard(kit.latest.current, {
          x: event.clientX - left,
          y: event.clientY - top,
        });
      }}
      onPointerLeave={() => {
        pointer.current = null;
      }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('Files')) event.preventDefault();
      }}
      onDrop={(event) => {
        const files = [...event.dataTransfer.files].filter((file) =>
          file.type.startsWith('image/'),
        );
        if (files.length === 0) return;
        event.preventDefault();
        event.stopPropagation();
        void addPictures(files, pointerAt(event));
      }}
    >
      <div className="relative min-h-0 min-w-0 flex-1">
        <p className="sr-only" role="status">
          {picked.map(boardWords).filter(Boolean).slice(0, 5).join(', ')}
        </p>
        <BoardCanvas
          {...{ board, kit, tool, look, editing, fresh }}
          picked={pickedIds}
          onTool={setTool}
          onPick={(next) => {
            setPicks(next);
            setTalk(null);
          }}
          onChange={change}
          onEditing={(next) => {
            setEditing(next);
            if (!next) focus();
          }}
          onMenu={setMenu}
          onComment={(at, item) => {
            setTool('select');
            setPlacing({
              ...{ x: Math.round(at.x), y: Math.round(at.y) },
              ...(item ? { item } : {}),
            });
          }}
        >
          {items.length === 0 && !editing && tool === 'select' && !making && (
            <div className="board-empty" aria-hidden>
              <p>{t('boards.empty')}</p>
              <p>{t('boards.empty.hint')}</p>
            </div>
          )}
          <BoardComments
            {...{ board, camera, placing }}
            shown={talk}
            working={isStreaming}
            isAsked={asked.has}
            onShow={setTalk}
            onPlaced={() => {
              setPlacing(null);
              focus();
            }}
            onWrite={({ item, ...at }, text, send) =>
              say([{ op: 'comment', ...at, ...(item ? { item } : {}), text }], null, send)
            }
            onReply={(comment, text, send) =>
              say(text === '' ? [] : [{ op: 'reply', comment, text, by: 'user' }], comment, send)
            }
            onRemove={(comment) => change([{ op: 'remove_comment', comment }])}
          />
          {picked.length > 0 && !editing && tool === 'select' && !placing && (
            <BoardFloatBar
              key={pickedIds.join()}
              {...{ board, picked, routes, camera, room, acts }}
            />
          )}
          <BoardZoomBar
            zoom={camera.z}
            onZoom={kit.zoomTo}
            onFit={() => show()}
            {...(picked.some(isBoxed)
              ? { onFitPicks: () => show(boxAround(picked.filter(isBoxed)), 2) }
              : {})}
          />
          <BoardToolbar
            {...{ tool, look }}
            styleId={board.style}
            canUndo={past.length > 0}
            canRedo={future.length > 0}
            onUndo={() => goBack(undoBoard)}
            onRedo={() => goBack(redoBoard)}
            onTool={chooseTool}
            onLook={chooseLook}
            onPicture={(asset) => add([picture(asset, middle())])}
            onTable={(rows, columns) => add([newTable(newId(), middle(), rows, columns)])}
            ask={{
              ...{ field: askField, working: isStreaming, onAsk: ask, asking, onAsking: setAsking },
              placeholder: t(picked.length > 0 ? 'boards.ask.picked' : 'boards.ask.whole'),
            }}
          />
          {notice && (
            <div data-over-board>
              <SlideNotice {...notice} busy={making} />
            </div>
          )}
          {card === 'find' && (
            <div data-over-board>
              <SlideFindCard
                within=".board-plane"
                hint={t('boards.find.hint')}
                drawn={board}
                find={(query, exact) => findOnBoard(board, query, exact)}
                isAhead={() => true}
                onShow={(hit) => {
                  setPicks([hit.item]);
                  const item = known.get(hit.item);
                  const spot = routes.get(hit.item)?.middle;
                  if (item && isBoxed(item)) show(item, Math.max(0.6, kit.latest.current.z));
                  else if (spot) show({ ...spot, w: 1, h: 1 });
                }}
                onReplace={(hits, length, by) => change(replaceOnBoard(board, hits, length, by))}
                onClose={() => {
                  setCard(null);
                  focus();
                }}
              />
            </div>
          )}
          {card === 'keys' && (
            <div data-over-board>
              <SlideKeys
                groups={keys()}
                onClose={() => {
                  setCard(null);
                  focus();
                }}
              />
            </div>
          )}
        </BoardCanvas>
      </div>
      {header &&
        createPortal(
          <BoardViewTools
            styleId={board.style}
            onStyle={(style) => change([{ op: 'style', style }])}
            onCard={setCard}
            onArrange={() => {
              change([{ op: 'arrange' }]);
              show();
            }}
          />,
          header,
        )}
      {menu && (
        <SlideMenu
          x={menu.x}
          y={menu.y}
          groups={actions()}
          onClose={() => {
            setMenu(null);
            focus();
          }}
        />
      )}
    </div>
  );

  function pointerAt(event: { clientX: number; clientY: number }): Spot {
    const { left, top } = stage.current!.getBoundingClientRect();
    return toBoard(kit.latest.current, { x: event.clientX - left, y: event.clientY - top });
  }
}

/** Its own proportions, no wider than fits among the notes. */
function picture(asset: Pick<PartnerAssetT, 'id' | 'width' | 'height'>, at: Spot): BoardItem {
  const [width, height] = [asset.width ?? PICTURE, asset.height ?? (PICTURE * 3) / 4];
  const w = Math.min(PICTURE, width);
  const h = Math.max(1, Math.round((w * height) / width));
  return {
    ...{ type: 'image', id: newId(), asset: asset.id },
    ...{ x: Math.round(at.x - w / 2), y: Math.round(at.y - h / 2), w, h },
  };
}
