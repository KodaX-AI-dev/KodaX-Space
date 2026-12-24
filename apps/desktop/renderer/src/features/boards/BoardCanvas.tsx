// The board someone works on. The canvas does the pointers: picking, moving, sizing, joining,
// drawing and writing. Until a gesture is over nothing but what is seen changes; then it becomes
// one change of the board, and one step to undo.

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import {
  areaAround,
  boardRoute,
  boardStyle,
  boardThings,
  boxAround,
  carriedWith,
  fittedItem,
  isBoxed,
  isWorded,
  movedBy,
  withoutAuto,
  type Board,
  type BoardBox,
  type BoardBoxed,
  type BoardChange,
  type BoardColor,
  type BoardItem,
  type BoardOf,
  type BoardRoute,
  type BoardShape,
  type BoardSide,
} from '@kodax-space/space-ipc-schema';
import { flushSync } from 'react-dom';
import { useI18n } from '../../i18n/I18nProvider.js';
import { BoardField } from './BoardField.js';
import {
  boxOf,
  holds,
  inSight,
  movedWithGuides,
  resized,
  scaledInto,
  toBoard,
  touches,
  type Guide,
  type Handle,
  type Spot,
} from './boardGeometry.js';
import {
  BoardLineView,
  BoardTable,
  BoardThingView,
  ShapeGround,
  useRoutes,
  wordsBox,
  wordsLook,
  wordsRoom,
} from './BoardItems.js';
import {
  canGrow,
  copiesOf,
  grownFrom,
  newId,
  newNote,
  newShape,
  newText,
  penItem,
  SECTION_SIZE,
  thinned,
  type BoardTool,
} from './boardNew.js';
import { mergedItems } from './boardMerge.js';
import { BoardOverlay } from './BoardOverlay.js';
import type { useCamera } from './useCamera.js';

/** What new things look like: as the last one of their kind was made. */
export interface BoardLook {
  readonly note: BoardColor;
  readonly shape: BoardShape;
  readonly shapeColor: BoardColor;
  readonly pen: { readonly color: BoardColor; readonly width: number };
  readonly marker: { readonly color: BoardColor; readonly width: number };
}
export interface BoardEditing {
  readonly id: string;
  readonly cell?: readonly [row: number, column: number];
  readonly isNew?: boolean;
  /** Not on the board until something is written in it. */
  readonly draft?: BoardOf<'text'>;
}

interface Gesture {
  readonly move: (at: Spot, event: PointerEvent) => void;
  readonly end: (at: Spot, event: PointerEvent) => void;
}
type Live = ReadonlyMap<string, BoardItem>;
const NOTHING: Live = new Map();
/** Fewer pixels than this and it was a click. */
const SLIP = 4;
const LINE = '~line';
const INK = '~pen';
/** With more than this only what can be seen is drawn. */
const MANY = 240;

export function BoardCanvas({
  board,
  kit,
  tool,
  look,
  picked,
  editing,
  fresh,
  onTool,
  onPick,
  onChange,
  onEditing,
  onMenu,
  onComment,
  children,
}: {
  readonly board: Board;
  readonly kit: ReturnType<typeof useCamera>;
  readonly tool: BoardTool;
  readonly look: BoardLook;
  readonly picked: readonly string[];
  readonly editing: BoardEditing | null;
  /** What the agent has just put there. */
  readonly fresh: readonly string[];
  readonly onTool: (tool: BoardTool) => void;
  readonly onPick: (ids: readonly string[]) => void;
  /** `isMore` when it belongs to the change before it: the first words of something new. */
  readonly onChange: (changes: readonly BoardChange[], isMore?: boolean) => void;
  readonly onEditing: (editing: BoardEditing | null) => void;
  /** The right button, over an item or none. */
  readonly onMenu: (at: { readonly x: number; readonly y: number; readonly board: Spot }) => void;
  readonly onComment: (at: Spot, item: string | undefined) => void;
  /** Stands over the board, in pixels of the window of the board. */
  readonly children?: ReactNode;
}): JSX.Element {
  const { t } = useI18n();
  const { stage, camera, room, latest, take } = kit;
  const { items } = board;
  const style = boardStyle(board.style);
  const [live, setLive] = useState<Live>(NOTHING);
  const [guides, setGuides] = useState<readonly Guide[]>([]);
  const [marquee, setMarquee] = useState<BoardBox | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [isActive, setActive] = useState(false);
  const [isPanning, setPanning] = useState(false);
  const gesture = useRef<Gesture | null>(null);
  const space = useRef(false);
  const known = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);
  const knownNow = useRef(known);
  knownNow.current = known;
  /** What a gesture has done, onto the board as it is when the gesture ends. */
  const settle = (after: readonly BoardItem[], before = known): void => {
    const put = mergedItems(knownNow.current, before, after);
    if (put.length > 0) onChange([{ op: 'put', items: put }]);
  };

  // ---- what is drawn: the board, with what is being changed as it is right now
  const shown = useMemo(() => {
    if (live.size === 0) return items;
    const now = items.map((item) => {
      const being = live.get(item.id);
      // Of what is being written in only the height is its own; the rest may change meanwhile.
      return being && editing?.id === item.id && isBoxed(being)
        ? { ...item, h: being.h }
        : (being ?? item);
    });
    return [...now, ...[...live.values()].filter((item) => !known.has(item.id))];
  }, [items, live, known, editing?.id]);
  const settled = useRoutes(items);
  const routes = useMemo((): ReadonlyMap<string, BoardRoute> => {
    if (live.size === 0) return settled;
    const { find, inTheWay } = boardThings(shown);
    const isMoving = (end: BoardOf<'line'>['from']): boolean => 'item' in end && live.has(end.item);
    const next = new Map(settled);
    for (const item of shown) {
      if (item.type !== 'line') continue;
      if (!live.has(item.id) && !isMoving(item.from) && !isMoving(item.to)) continue;
      const route = boardRoute(item, find, inTheWay(item));
      if (route) next.set(item.id, route);
      else next.delete(item.id);
    }
    return next;
  }, [shown, settled, live]);
  const drawn = useMemo(() => {
    if (shown.length <= MANY || room.w === 0) return shown;
    const wide = { w: room.w + 800, h: room.h + 800 };
    const back = { ...camera, x: camera.x + 400, y: camera.y + 400 };
    return shown.filter((item) => {
      if (isBoxed(item)) return inSight(back, item, wide);
      const route = routes.get(item.id);
      const box = route && boxAround(route.points.map((point) => ({ ...point, w: 1, h: 1 })));
      return box ? inSight(back, box, wide) : false;
    });
  }, [shown, routes, camera, room]);
  const freshAt = useMemo(() => new Map(fresh.map((id, at) => [id, at])), [fresh]);
  const pickedItems = picked.flatMap((id) => {
    const item = live.get(id) ?? known.get(id);
    return item ? [item] : [];
  });

  // ---- where things are
  const spotOf = (event: { clientX: number; clientY: number }): Spot => {
    const { left, top } = stage.current!.getBoundingClientRect();
    return toBoard(latest.current, { x: event.clientX - left, y: event.clientY - top });
  };
  const under = (
    event: { clientX: number; clientY: number },
    but: ReadonlySet<string> = new Set(),
  ) => {
    for (const node of document.elementsFromPoint(event.clientX, event.clientY)) {
      if (!stage.current!.contains(node)) return undefined;
      const id = node.closest<HTMLElement>('[data-board-item]')?.dataset.boardItem;
      if (id && !but.has(id) && known.has(id))
        return {
          item: known.get(id)!,
          cell: node.closest<HTMLElement>('[data-cell]')?.dataset.cell,
        };
    }
    return undefined;
  };
  const alongWith = (ids: readonly string[]): Set<string> => {
    const all = new Set(ids);
    for (const id of ids) {
      const item = known.get(id);
      if (item?.group) for (const one of items) if (one.group === item.group) all.add(one.id);
    }
    for (const id of [...all]) {
      const item = known.get(id);
      if (item?.type === 'section') for (const one of carriedWith(items, item)) all.add(one);
    }
    return all;
  };
  const groupOf = (item: BoardItem): string[] =>
    item.group ? items.filter((one) => one.group === item.group).map((one) => one.id) : [item.id];

  const calm = (): void => {
    gesture.current = null;
    setLive(NOTHING);
    setGuides([]);
    setMarquee(null);
    setTarget(null);
    setActive(false);
    setPanning(false);
  };

  // ---- the gestures
  const panning = (event: PointerEvent): Gesture => {
    let last = { x: event.clientX, y: event.clientY };
    setPanning(true);
    return {
      move: (_, { clientX, clientY }) => {
        const [dx, dy] = [clientX - last.x, clientY - last.y];
        last = { x: clientX, y: clientY };
        take((now) => ({ ...now, x: now.x + dx, y: now.y + dy }));
      },
      end: () => {},
    };
  };

  const moving = (from: Spot, ids: readonly string[], whenClicked: () => void): Gesture => {
    const along = alongWith(ids);
    const moved = items.filter((item) => along.has(item.id) && !item.locked);
    const own = moved.filter(isBoxed).filter((item) => ids.includes(item.id) || item.group);
    const around = boxAround(own.length > 0 ? own : moved.filter(isBoxed));
    const hasArea = moved.some((item) => item.type === 'section');
    const others = items.filter(
      (item): item is BoardBoxed =>
        isBoxed(item) &&
        !along.has(item.id) &&
        (item.type !== 'section' || hasArea) &&
        item.type !== 'pen',
    );
    let now: Live = NOTHING;
    let copies: BoardItem[] | null = null;
    return {
      move: (at, event) => {
        const [dx, dy] = [at.x - from.x, at.y - from.y];
        const { z } = latest.current;
        if (now.size === 0 && Math.hypot(dx, dy) * z < SLIP) return;
        const by = around
          ? event.metaKey || event.ctrlKey
            ? { dx: Math.round(dx), dy: Math.round(dy), guides: [] }
            : movedWithGuides(around, dx, dy, others, z)
          : { dx, dy, guides: [] };
        if (event.altKey) {
          copies ??= copiesOf(moved, { x: 0, y: 0 });
          now = new Map(copies.map((item) => [item.id, movedBy(item, by.dx, by.dy)]));
        } else now = new Map(moved.map((item) => [item.id, movedBy(item, by.dx, by.dy)]));
        setLive(now);
        setGuides(by.guides);
        if (!hasArea && own.length > 0) {
          const [first] = [...now.values()].filter(isBoxed);
          const area =
            first && areaAround([...items.filter((item) => item.id !== first.id), first], first.id);
          setTarget(area?.id ?? null);
        }
      },
      end: () => {
        if (now.size === 0) return whenClicked();
        const put = [...now.values()].map((item) =>
          along.has(item.id) ? withoutAuto(item) : item,
        );
        settle(put);
        if (put.some((item) => !known.has(item.id)))
          onPick(put.filter(isBoxed).map((item) => item.id));
      },
    };
  };

  const sizing = (from: Spot, handle: Handle): Gesture => {
    const own = pickedItems.filter(isBoxed);
    const around = boxAround(own)!;
    const isPicture = own.some((item) => item.type === 'image' || item.type === 'pen');
    let now: Live = NOTHING;
    return {
      move: (at, event) => {
        const keeps =
          event.shiftKey ||
          isPicture ||
          own.length > 1 ||
          (own[0]!.type === 'text' && handle.length === 2);
        const box = resized(around, handle, at.x - from.x, at.y - from.y, keeps);
        now = new Map(
          own.map((item): [string, BoardItem] => {
            const next = scaledInto(item, around, box);
            // A side of words on the plane says where they begin a new line.
            if (next.type === 'text' && handle.length === 1)
              return [next.id, fittedItem({ ...next, wraps: true })];
            return [next.id, withoutAuto(next.type === 'text' ? next : fittedItem(next))];
          }),
        );
        setLive(now);
      },
      end: () => {
        if (now.size > 0) settle([...now.values()]);
      },
    };
  };

  const grow = (from: BoardBoxed, side: BoardSide, at?: Spot): void => {
    const next = grownFrom(from, side, items, look.shapeColor, at);
    onChange([{ op: 'put', items: next.items }]);
    onPick([next.id]);
    onEditing({ id: next.id, isNew: true });
  };
  const joining = (
    start: BoardOf<'line'>['from'],
    from: Spot,
    onNothing: (at: Spot) => void,
  ): Gesture => {
    const own = 'item' in start ? new Set([start.item]) : new Set<string>();
    let line: BoardOf<'line'> | null = null;
    return {
      move: (at, event) => {
        if (!line && Math.hypot(at.x - from.x, at.y - from.y) * latest.current.z < SLIP) return;
        const hit = under(event, own)?.item;
        const to = hit && isBoxed(hit) && hit.type !== 'section' && hit.type !== 'pen' ? hit : null;
        line = {
          ...{ type: 'line', id: LINE, from: start },
          to: to ? { item: to.id } : { x: Math.round(at.x), y: Math.round(at.y) },
        };
        setTarget(to?.id ?? null);
        setLive(new Map([[LINE, line]]));
      },
      end: (at) => {
        if (!line) return onNothing(from);
        if ('item' in line.to || !('item' in start)) {
          const id = newId();
          onChange([{ op: 'put', items: [{ ...line, id }] }]);
          onPick([id]);
        } else onNothing(at);
      },
    };
  };
  const ending = (line: BoardOf<'line'>, which: 'from' | 'to'): Gesture => {
    let now: BoardOf<'line'> | null = null;
    const other = line[which === 'from' ? 'to' : 'from'];
    const own = 'item' in other ? new Set([other.item, line.id]) : new Set([line.id]);
    return {
      move: (at, event) => {
        const hit = under(event, own)?.item;
        const to = hit && isBoxed(hit) && hit.type !== 'section' && hit.type !== 'pen' ? hit : null;
        const { bend: _bend, ...rest } = line;
        now = {
          ...rest,
          [which]: to ? { item: to.id } : { x: Math.round(at.x), y: Math.round(at.y) },
        };
        setTarget(to?.id ?? null);
        setLive(new Map([[line.id, now]]));
      },
      end: () => {
        if (now) settle([now]);
      },
    };
  };
  const bending = (line: BoardOf<'line'>, along: 'x' | 'y', from: Spot): Gesture => {
    let now: BoardOf<'line'> | null = null;
    return {
      move: (at) => {
        const by = Math.round((line.bend ?? 0) + at[along] - from[along]);
        now = { ...line, bend: Math.abs(by) * latest.current.z < 6 ? 0 : by };
        setLive(new Map([[line.id, now]]));
      },
      end: () => {
        if (now) settle([now]);
      },
    };
  };

  const drawing = (from: Spot, marker: boolean): Gesture => {
    const { color, width } = marker ? look.marker : look.pen;
    const points = [from.x, from.y];
    const make = (id: string): BoardItem =>
      penItem(id, thinned(points, 1.6 / latest.current.z), { color, width, marker });
    setLive(new Map([[INK, make(INK)]]));
    return {
      move: (_, event) => {
        for (const one of event.nativeEvent.getCoalescedEvents?.() ?? [event.nativeEvent]) {
          const at = spotOf(one);
          points.push(at.x, at.y);
        }
        setLive(new Map([[INK, make(INK)]]));
      },
      end: () => onChange([{ op: 'put', items: [make(newId())] }]),
    };
  };
  const erasing = (from: Spot): Gesture => {
    const gone = new Set<string>();
    const rub = (at: Spot): void => {
      const reach = 9 / latest.current.z;
      for (const item of items) {
        if (item.type !== 'pen' || gone.has(item.id) || item.locked) continue;
        const near = item.points.some(
          (x, place) =>
            place % 2 === 0 &&
            Math.hypot(item.x + x - at.x, item.y + item.points[place + 1]! - at.y) <
              reach + item.width / 2,
        );
        if (near) gone.add(item.id);
      }
      setTarget(null);
      setLive(
        new Map(
          [...gone].map((id) => [
            id,
            { ...(known.get(id) as BoardOf<'pen'>), width: 1, color: 'gray' },
          ]),
        ),
      );
    };
    rub(from);
    return {
      move: (at) => rub(at),
      end: () => {
        if (gone.size > 0) onChange([{ op: 'remove', items: [...gone] }]);
      },
    };
  };

  const placing = (from: Spot): Gesture => {
    const id = newId();
    const make = (at: Spot): BoardItem => {
      const box = boxOf(from, at);
      const isDragged = Math.min(box.w, box.h) * latest.current.z > 14;
      const size = {
        ...{ x: Math.round(box.x), y: Math.round(box.y) },
        ...{ w: Math.round(box.w), h: Math.round(box.h) },
      };
      if (tool === 'section') {
        const own = isDragged
          ? size
          : { x: Math.round(from.x), y: Math.round(from.y), ...SECTION_SIZE };
        return { type: 'section', id, ...own, text: '', color: 'gray' };
      }
      if (tool === 'note') {
        const note = newNote(id, from, look.note);
        return isDragged
          ? { ...note, ...size, h: Math.max(48, size.h), w: Math.max(80, size.w) }
          : note;
      }
      const shape = newShape(id, from, look.shape, look.shapeColor);
      return isDragged ? { ...shape, ...size } : shape;
    };
    let now = make(from);
    if (tool === 'note') setLive(new Map([[id, now]]));
    return {
      move: (at) => {
        now = make(at);
        setLive(new Map([[id, now]]));
      },
      end: () => {
        onChange([{ op: 'put', items: [now] }]);
        onTool('select');
        onPick([id]);
        onEditing({ id, isNew: true });
      },
    };
  };

  const choosing = (from: Spot, event: PointerEvent): Gesture => {
    const before = event.shiftKey ? picked : [];
    let box: BoardBox | null = null;
    return {
      move: (at) => {
        const next = boxOf(from, at);
        if (!box && Math.max(next.w, next.h) * latest.current.z < SLIP) return;
        box = next;
        setMarquee(box);
        const hit = items.filter((item) => {
          // An area is meant as a whole; anything else as soon as it is touched.
          if (item.type === 'section') return holds(next, item);
          if (isBoxed(item)) return touches(next, item);
          const way = routes.get(item.id);
          return way ? way.points.every((point) => holds(next, { ...point, w: 0, h: 0 })) : false;
        });
        onPick([...new Set([...before, ...hit.flatMap(groupOf)])]);
      },
      end: () => {
        if (!box && !event.shiftKey) onPick([]);
      },
    };
  };

  const begin = (event: PointerEvent): Gesture | null => {
    const at = spotOf(event);
    if (event.button === 1 || tool === 'hand' || space.current) return panning(event);
    if (event.button !== 0) return null;
    const node = event.target as HTMLElement;
    const {
      handle,
      grow: side,
      end,
      bend,
    } = node.closest<HTMLElement>('[data-handle],[data-grow],[data-end],[data-bend]')?.dataset ??
    {};
    const [only] = pickedItems.length === 1 ? pickedItems : [];
    if (handle) return sizing(at, handle as Handle);
    if (side && only && isBoxed(only)) {
      const from = { item: only.id, side: side as BoardSide };
      return joining(from, at, (to) => grow(only, from.side, to === at ? undefined : to));
    }
    if (only?.type === 'line' && end && !only.locked) return ending(only, end as 'from' | 'to');
    if (only?.type === 'line' && bend && !only.locked) return bending(only, bend as 'x' | 'y', at);
    if (tool === 'pen' || tool === 'marker') return drawing(at, tool === 'marker');
    if (tool === 'eraser') return erasing(at);
    if (tool === 'note' || tool === 'shape' || tool === 'section') return placing(at);
    const hit = under(event)?.item;
    if (tool === 'comment') {
      onComment(at, hit?.id);
      return null;
    }
    if (tool === 'text') {
      onTool('select');
      onPick([]);
      onEditing({ id: '~text', draft: newText('~text', at), isNew: true });
      return null;
    }
    if (tool === 'line') {
      const from =
        hit && isBoxed(hit) && hit.type !== 'section'
          ? { item: hit.id }
          : { x: Math.round(at.x), y: Math.round(at.y) };
      return joining(from, at, () => {});
    }
    if (!hit) return choosing(at, event);
    const own = groupOf(hit);
    const isPicked = own.every((id) => picked.includes(id));
    if (event.shiftKey) {
      onPick(isPicked ? picked.filter((id) => !own.includes(id)) : [...picked, ...own]);
      return null;
    }
    if (!isPicked) onPick(own);
    if (hit.locked) return null;
    return moving(at, isPicked ? picked : own, () => {
      if (isPicked && picked.length > own.length) onPick(own);
    });
  };

  const beginNow = useRef(begin);
  beginNow.current = begin;
  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if ((event.target as HTMLElement).closest('[data-over-board]')) return;
    // Taking the focus away stores what was being written; what begins now has to begin with that.
    stage.current!.focus({ preventScroll: true });
    if (editing) flushSync(() => onEditing(null));
    if (gesture.current) return;
    const next = beginNow.current(event);
    if (!next) return;
    event.preventDefault();
    gesture.current = next;
    setActive(true);
    stage.current!.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void =>
    gesture.current?.move(spotOf(event), event);
  const onPointerUp = (event: PointerEvent<HTMLDivElement>): void => {
    const last = gesture.current;
    if (!last) return;
    // What is seen stays until the board itself has changed, so nothing jumps back in between.
    gesture.current = null;
    last.end(spotOf(event), event);
    calm();
  };

  /** Writes in something, or begins some words where there is nothing. */
  const onDoubleClick = (event: MouseEvent): void => {
    if (tool !== 'select' || (event.target as HTMLElement).closest('[data-over-board]')) return;
    const hit = under(event);
    if (
      !hit ||
      (hit.item.type === 'section' &&
        !(event.target as HTMLElement).closest('.board-section-name') &&
        !isOnName(event))
    ) {
      onPick([]);
      onEditing({ id: '~text', draft: newText('~text', spotOf(event)), isNew: true });
      return;
    }
    const { item, cell } = hit;
    if (item.locked || item.type === 'image' || item.type === 'pen') return;
    onPick([item.id]);
    if (item.type === 'table')
      return onEditing({
        id: item.id,
        cell: (cell ?? '0,0').split(',').map(Number) as [number, number],
      });
    onEditing({ id: item.id });
  };
  const isOnName = (event: MouseEvent): boolean =>
    document
      .elementsFromPoint(event.clientX, event.clientY)
      .some((node) => node.matches('.board-section-name'));

  // Space moves the board for as long as it is held, and Escape gives up what is being dragged.
  const giveUp = useRef(calm);
  giveUp.current = calm;
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && event.type === 'keydown' && gesture.current) {
        event.stopPropagation();
        return giveUp.current();
      }
      if (event.code !== 'Space') return;
      const isHeld = event.type === 'keydown' && document.activeElement === stage.current;
      if (isHeld) event.preventDefault();
      space.current = isHeld;
      stage.current?.toggleAttribute('data-space', isHeld);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKey, true);
    };
  }, [stage]);

  // ---- writing
  const writeCell = (item: BoardOf<'table'>, cell: readonly [number, number]): ReactNode => {
    const [row, column] = cell;
    const across = item.rows[0]!.length;
    return (
      <BoardTable item={item} style={style} cell={cell}>
        <BoardField
          key={cell.join()}
          most={1000}
          label={t('boards.writing')}
          text={item.rows[row]?.[column] ?? ''}
          onDone={(text) => {
            if (editing?.cell?.join() === cell.join()) onEditing(null);
            const next = text.trimEnd();
            if (next === item.rows[row]?.[column]) return;
            const rows = item.rows.map((list, at) =>
              at === row ? list.map((one, place) => (place === column ? next : one)) : [...list],
            );
            onChange([{ op: 'rows', item: item.id, rows }]);
          }}
          onNext={(by) => {
            const at = row * across + column + by;
            const isInside = at >= 0 && at < item.rows.length * across;
            if (isInside) onEditing({ id: item.id, cell: [Math.floor(at / across), at % across] });
          }}
        />
      </BoardTable>
    );
  };
  const write = (item: BoardItem): ReactNode => {
    if (editing?.id !== item.id || item.type === 'line') return undefined;
    const label = t('boards.writing');
    if (item.type === 'section')
      return (
        <BoardField
          key="name"
          oneLine
          most={200}
          label={t('boards.section.name')}
          className="board-section-name board-section-name--open"
          text={item.text}
          isNew={editing.isNew ?? false}
          onDone={(text) => {
            onEditing(null);
            if (text.trim() !== item.text)
              onChange(
                [{ op: 'put', items: [{ ...item, text: text.trim() }] }],
                editing.isNew === true,
              );
          }}
        />
      );
    if (item.type === 'table') {
      const { cell } = editing;
      return cell && writeCell(item, cell);
    }
    if (!isWorded(item)) return undefined;
    const { x, y, h } = wordsBox(item);
    const tall = (needed: number): number =>
      item.type === 'text'
        ? needed
        : Math.max(item.h, Math.ceil((needed * item.h) / Math.max(1, h)));
    return (
      <>
        {item.type === 'shape' && <ShapeGround item={item} style={style} />}
        <div
          className="board-words"
          data-middle={item.type === 'shape'}
          style={{ ...wordsLook(item, style), ...wordsRoom(item), left: x, top: y }}
        >
          <BoardField
            key="words"
            text={item.text}
            isNew={editing.isNew ?? false}
            label={label}
            onSize={(size) => {
              if (item.type !== 'text' && tall(size.h) !== item.h)
                setLive(new Map([[item.id, { ...item, h: tall(size.h) }]]));
            }}
            onDone={(text, size) => {
              setLive(NOTHING);
              onEditing(null);
              const next = {
                ...item,
                text: text.trimEnd(),
                ...(item.type === 'text' && !item.wraps
                  ? { w: Math.max(8, size.w), h: size.h }
                  : { h: tall(size.h) }),
              };
              if (editing.draft) {
                if (next.text.trim() === '') return;
                const id = newId();
                onChange([{ op: 'put', items: [{ ...next, id }] }]);
                onPick([id]);
              } else if (item.type === 'text' && next.text.trim() === '')
                onChange([{ op: 'remove', items: [item.id] }]);
              else if (next.text !== known.get(item.id)?.['text' as never] || next.h !== item.h)
                onChange([{ op: 'put', items: [next] }], editing.isNew === true);
            }}
            {...(item.type === 'note' || item.type === 'shape'
              ? { onNext: () => isBoxed(item) && grow(known.get(item.id) as BoardBoxed, 'right') }
              : {})}
          />
        </div>
      </>
    );
  };

  const all = editing?.draft ? [...drawn, editing.draft] : drawn;
  const [only] = pickedItems.length === 1 ? pickedItems : [];
  const aimed = target ? (live.get(target) ?? known.get(target)) : undefined;
  return (
    <div
      ref={stage}
      tabIndex={0}
      role="application"
      aria-label={board.title}
      className="board-stage"
      data-testid="board-stage"
      data-tool={tool}
      data-panning={isPanning}
      data-active={isActive}
      onPointerDown={onPointerDown}
      // The browser would take the focus for the board, away from what a click has just opened.
      onMouseDown={(event) => {
        if (!(event.target as HTMLElement).closest('[data-over-board], .board-field'))
          event.preventDefault();
      }}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={calm}
      onDoubleClick={onDoubleClick}
      onContextMenu={(event) => {
        if ((event.target as HTMLElement).closest('[data-over-board]')) return;
        event.preventDefault();
        const hit = under(event)?.item;
        if (hit && !picked.includes(hit.id)) onPick(groupOf(hit));
        else if (!hit) onPick([]);
        onMenu({ x: event.clientX, y: event.clientY, board: spotOf(event) });
      }}
      style={{
        backgroundPosition: `${camera.x}px ${camera.y}px`,
        backgroundSize: `${gridStep(camera.z)}px ${gridStep(camera.z)}px`,
      }}
    >
      <div
        className="board-plane"
        data-testid="board-plane"
        style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.z})` }}
      >
        {all.map((item) => {
          const at = freshAt.get(item.id);
          if (isBoxed(item)) {
            return (
              <BoardThingView
                key={item.id}
                item={item}
                style={style}
                {...(at === undefined ? {} : { arrives: at })}
              >
                {write(item)}
              </BoardThingView>
            );
          }
          const route = routes.get(item.id);
          if (!route) return null;
          const isWriting = editing?.id === item.id;
          return (
            <BoardLineView
              key={item.id}
              line={item}
              route={route}
              style={style}
              hidesWords={isWriting}
              {...(at === undefined ? {} : { arrives: at })}
            />
          );
        })}
        {editing && known.get(editing.id)?.type === 'line' && routes.has(editing.id) && (
          <span
            className="board-line-words"
            style={{
              left: routes.get(editing.id)!.middle.x,
              top: routes.get(editing.id)!.middle.y,
              color: style.ink,
            }}
          >
            <BoardField
              oneLine
              most={200}
              label={t('boards.line.words')}
              text={(known.get(editing.id) as BoardOf<'line'>).text ?? ''}
              onDone={(text) => {
                const line = known.get(editing.id) as BoardOf<'line'>;
                onEditing(null);
                const { text: before = '', ...rest } = line;
                const next = text.trim();
                if (next !== before)
                  onChange([{ op: 'put', items: [next ? { ...rest, text: next } : rest] }]);
              }}
            />
          </span>
        )}
      </div>
      <BoardOverlay
        camera={camera}
        picked={editing?.draft ? [] : pickedItems}
        routes={routes}
        busy={isActive || editing !== null || tool !== 'select'}
        canGrow={only !== undefined && canGrow(only)}
        guides={guides}
        marquee={marquee}
        target={aimed && isBoxed(aimed) ? aimed : null}
        labels={{ grow: t('boards.grow') }}
      />
      {children}
    </div>
  );
}

/** The dots of the ground neither run together nor get lost when it is looked at from elsewhere. */
function gridStep(zoom: number): number {
  let step = 24 * zoom;
  while (step < 14) step *= 2;
  while (step > 48) step /= 2;
  return step;
}
