// The open page, editable in place: click to pick, click again to type, drag to move, handles to
// resize and turn. What the pointer does is previewed here; one finished gesture is one change to the deck.

import {
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import {
  slidePageStyle,
  SLIDE_WIDTH,
  textInShape,
  type SlideChange,
  type SlideElement,
  type SlidePage,
  type SlideTable,
  type SlideWords,
} from '@kodax-space/space-ipc-schema';
import { insertLine, growBy, moveBorder, moveRow, type TableChange } from './slideData.js';
import { SlideCrop } from './SlideCrop.js';
import { pickCells, tableNow, useSlidePart, type Point } from './slidePart.js';
import { SlideTableField, SlideTableTools, takeTyped } from './SlideTableField.js';
import { SlideTextField } from './SlideTextField.js';
import {
  angleOf,
  boundsOf,
  carriedBy,
  groupOf,
  HANDLES,
  moveBox,
  resizeTurned,
  type Box,
  type Guides,
  type Handle,
} from './slideGeometry.js';
import {
  SlideElementBody,
  slidePlace,
  SlideSheet,
  SlideTextBox,
  slideUnit,
} from './SlidePageView.js';

const DRAG_STARTS_AT = 3;
const HANDLE_PLACE: Readonly<Record<Handle, readonly [number, number, string]>> = {
  nw: [0, 0, 'nwse-resize'],
  n: [50, 0, 'ns-resize'],
  ne: [100, 0, 'nesw-resize'],
  e: [100, 50, 'ew-resize'],
  se: [100, 100, 'nwse-resize'],
  s: [50, 100, 'ns-resize'],
  sw: [0, 100, 'nesw-resize'],
  w: [0, 50, 'ew-resize'],
};

interface Gesture {
  /** Where every element of the gesture is right now. */
  readonly boxes: Readonly<Record<string, Box>>;
  readonly guides: Guides;
  /** The angle of the one element being turned. */
  readonly rotate?: number;
  /** The columns of the one table whose borders are being moved. */
  readonly widths?: readonly number[];
  /** Its rows, while the line below one of them is being moved. */
  readonly heights?: readonly number[];
}

/** What someone is inside of: words or cells to type in, or a picture being cut. */
export interface Editing {
  readonly id: string;
  /** Where they pressed to get in; null marks everything, to be typed over. */
  readonly at: Point | null;
}
const EDGES = ['top', 'right', 'bottom', 'left'] as const;

const angleNow = (element: SlideElement): number =>
  ('rotate' in element ? element.rotate : undefined) ?? 0;
const canTurn = ({ type }: SlideElement): boolean => type !== 'table' && type !== 'chart';

export function SlideCanvas({
  page,
  styleId,
  number,
  brand,
  picked,
  editing,
  arriving,
  fresh,
  labelOf,
  onPick,
  onChange,
  onOpen,
  onTyped,
  onLeave,
  children,
}: {
  readonly page: SlidePage;
  readonly styleId: string;
  readonly number: number;
  readonly brand?: string;
  readonly picked: readonly SlideElement[];
  readonly editing: Editing | null;
  /** The agent has just put this page here: it builds up in front of whoever is watching. */
  readonly arriving: boolean;
  /** Elements the agent has just changed. */
  readonly fresh: ReadonlySet<string>;
  readonly labelOf: (element: SlideElement) => string;
  readonly onPick: (elements: readonly SlideElement[]) => void;
  readonly onChange: (changes: readonly SlideChange[]) => void;
  /** A second press, or Enter on a picked element. */
  readonly onOpen: (element: SlideElement, at: Point | null) => void;
  readonly onTyped: (element: SlideElement, words: SlideWords, height: number) => void;
  readonly onLeave: () => void;
  /** What lies over the page, such as its comments. */
  readonly children?: ReactNode;
}): JSX.Element {
  const root = useRef<HTMLDivElement | null>(null);
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const { layout, tone } = page;
  // Kept while nothing about it changes: the field for typing is drawn anew with every new one.
  const style = useMemo(() => slidePageStyle(styleId, { layout, tone }), [styleId, layout, tone]);
  const [only] = picked.length === 1 ? picked : [];
  const boxFor = (element: SlideElement): Box => gesture?.boxes[element.id] ?? element;
  const shown = (element: SlideElement): SlideElement => {
    if (element !== only || !gesture) return element;
    const { rotate, widths, heights } = gesture;
    return {
      ...element,
      ...(rotate === undefined ? {} : { rotate }),
      ...(widths ? { widths } : {}),
      ...(heights ? { heights } : {}),
    } as SlideElement;
  };
  const inside = page.elements.find((element) => element.id === editing?.id);
  const writing = useMemo(
    () => (inside?.type === 'rect' ? textInShape(inside) : inside?.type === 'text' ? inside : null),
    [inside],
  );

  /** The table on the page as it is drawn, for what only the browser knows. */
  const drawnTable = ({ id }: SlideTable): HTMLTableElement | null | undefined =>
    root.current?.querySelector(`[data-slide-element="${id}"] table`);
  const changeTable =
    (table: SlideTable) =>
    (change: TableChange, h?: number): void => {
      const at = { page: page.id, element: table.id };
      onChange([
        { op: 'table', ...at, ...change },
        ...(h === undefined ? [] : [{ op: 'box', ...at, h } as const]),
      ]);
    };

  /** Follows the pointer until it is released; `at` turns the distance into boxes. */
  const track = (
    event: PointerEvent<HTMLElement>,
    at: (dx: number, dy: number, event: globalThis.PointerEvent) => Gesture,
    onStill?: () => void,
  ): void => {
    const width = root.current?.clientWidth;
    if (!width || event.button !== 0) return;
    const scale = SLIDE_WIDTH / width;
    const [startX, startY] = [event.clientX, event.clientY];
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    let current: Gesture | null = null;
    const move = (next: globalThis.PointerEvent): void => {
      const [dx, dy] = [next.clientX - startX, next.clientY - startY];
      if (!current && Math.hypot(dx, dy) < DRAG_STARTS_AT) return;
      current = at(dx * scale, dy * scale, next);
      setGesture(current);
    };
    const end = (next: globalThis.PointerEvent): void => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', end);
      target.removeEventListener('pointercancel', end);
      setGesture(null);
      if (next.type !== 'pointerup') return;
      if (!current) return onStill?.();
      if (current.rotate !== undefined && only)
        return onChange([
          { op: 'format', page: page.id, element: only.id, rotate: current.rotate },
        ]);
      const { widths, heights } = current;
      if ((widths || heights) && only?.type === 'table') {
        const { rows, cells = [] } = tableNow(only, useSlidePart.getState().part);
        const lines = widths ? { widths: [...widths] } : { heights: [...heights!] };
        return changeTable(only)({ rows, cells, ...lines }, current.boxes[only.id]?.h);
      }
      onChange(
        Object.entries(current.boxes).map(([element, box]) => ({
          op: 'box',
          page: page.id,
          element,
          ...box,
        })),
      );
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', end);
    target.addEventListener('pointercancel', end);
  };

  const startMove = (event: PointerEvent<HTMLElement>, element: SlideElement): void => {
    if (event.button !== 0) return;
    event.stopPropagation();
    const together = groupOf(element, page.elements);
    const among = picked.some((item) => item.id === element.id);
    if (event.shiftKey || event.metaKey || event.ctrlKey) {
      onPick(among ? picked.filter((item) => !together.includes(item)) : [...picked, ...together]);
      return;
    }
    if (!among) onPick(together);
    const held = among ? picked : together;
    const free = held.filter((item) => !item.locked);
    if (free.length === 0) return;
    const moving = new Set(free);
    for (const item of free)
      for (const carried of carriedBy(item, page.elements))
        if (!carried.locked) moving.add(carried);
    const others = page.elements.filter((item) => !moving.has(item));
    const start = boundsOf(free);
    track(
      event,
      (dx, dy) => {
        const { box, guides } = moveBox(start, dx, dy, others);
        const [x, y] = [box.x - start.x, box.y - start.y];
        const boxes = [...moving].map((item) => [
          item.id,
          { x: item.x + x, y: item.y + y, w: item.w, h: item.h },
        ]);
        return { boxes: Object.fromEntries(boxes), guides };
      },
      // A click on one of several picks that one, which is also the way into a group. A second one
      // on words goes into them.
      !among
        ? undefined
        : picked.length > 1
          ? () => onPick([element])
          : editing?.id !== element.id && (element.type === 'text' || element.type === 'table')
            ? () => onOpen(element, { x: event.clientX, y: event.clientY })
            : undefined,
    );
  };
  const startResize = (event: PointerEvent<HTMLElement>, handle: Handle): void => {
    event.stopPropagation();
    if (!only) return;
    track(event, (dx, dy, { shiftKey }) => ({
      boxes: {
        [only.id]: resizeTurned(
          only,
          angleNow(only),
          handle,
          dx,
          dy,
          shiftKey || only.type === 'image',
        ),
      },
      guides: {},
    }));
  };
  const startTurn = (event: PointerEvent<HTMLElement>): void => {
    event.stopPropagation();
    // A turned box still has its middle in the middle of the room it takes.
    const area = event.currentTarget.parentElement!.getBoundingClientRect();
    const [x, y] = [area.left + area.width / 2, area.top + area.height / 2];
    track(event, (_dx, _dy, { clientX, clientY, shiftKey }) => ({
      boxes: {},
      guides: {},
      // The handle hangs below, so straight down is no turn at all.
      rotate: angleOf(x - clientX, y - clientY, shiftKey),
    }));
  };
  const startBorder = (
    event: PointerEvent<HTMLElement>,
    along: 'row' | 'column',
    line: number,
  ): void => {
    event.stopPropagation();
    const drawn = only?.type === 'table' && drawnTable(only);
    if (only?.type !== 'table' || !drawn) return;
    if (along === 'column')
      return track(event, (dx) => ({
        boxes: {},
        guides: {},
        widths: moveBorder(only, line, dx / only.w),
      }));
    const scale = only.w / drawn.offsetWidth;
    const tall = [...drawn.rows].map((row) => row.offsetHeight * scale);
    // No lower than its words; those of a cell over several rows have room elsewhere.
    const words = [...drawn.rows[line]!.cells]
      .filter((cell) => cell.rowSpan === 1)
      .map((cell) => (cell.firstElementChild as HTMLElement).offsetHeight * scale);
    const least = Math.max(12, ...words);
    track(event, (_dx, dy) => {
      const { h, heights } = moveRow(tall, line, dy, least);
      const { x, y, w } = only;
      return { boxes: { [only.id]: { x, y, w, h } }, guides: {}, heights };
    });
  };
  const addLine = (along: 'row' | 'column'): void => {
    if (only?.type !== 'table') return;
    const table = tableNow(only, useSlidePart.getState().part);
    const end = along === 'row' ? table.rows.length : table.rows[0]!.length;
    changeTable(only)(insertLine(table, along, end), growBy(table, along));
  };
  const onKeyDown = (event: KeyboardEvent, element: SlideElement): void => {
    if (event.target !== event.currentTarget) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    if (only?.id === element.id) onOpen(element, null);
    else onPick(groupOf(element, page.elements));
  };

  return (
    <div
      ref={root}
      className={`relative select-none ${arriving ? 'slide-arrives' : ''}`}
      key={page.id}
      data-gesture={gesture !== null}
    >
      <div className="overflow-hidden rounded-[5px] shadow-[0_1px_2px_rgb(0_0_0/0.08),0_10px_30px_rgb(20_28_40/0.10)]">
        <SlideSheet page={page} styleId={styleId} number={number} brand={brand}>
          {page.elements.map((element, at) => {
            const box = boxFor(element);
            const within = element.id === editing?.id;
            const among = picked.some((item) => item.id === element.id);
            return (
              <div
                key={element.id}
                role="button"
                tabIndex={0}
                aria-label={labelOf(element)}
                aria-pressed={among}
                data-slide-element={element.id}
                data-kind={element.type}
                onPointerDown={(event) => startMove(event, element)}
                onDoubleClick={() => {
                  if (!within) return onOpen(element, null);
                  // The first press went in, the second takes the word there, as in any text.
                  const selection = window.getSelection();
                  if (element.type !== 'text' || !selection?.isCollapsed) return;
                  selection.modify('move', 'backward', 'word');
                  selection.modify('extend', 'forward', 'word');
                }}
                onKeyDown={(event) => onKeyDown(event, element)}
                style={slidePlace(shown(element), at, box)}
                data-fresh={fresh.has(element.id)}
                // Buttons elsewhere lean towards the pointer; an element stays exactly where it is.
                className="slide-part no-ix cursor-default touch-none outline-1 outline-offset-1 outline-[#2f6fd6]/60 hover:outline focus-visible:outline aria-pressed:cursor-move aria-pressed:outline-none"
              >
                {within && writing ? (
                  <SlideTextBox element={writing} style={style}>
                    <SlideTextField
                      key={element.id}
                      element={writing}
                      style={style}
                      at={editing!.at}
                      onWords={(typing) => {
                        const words = typing && {
                          kind: 'words' as const,
                          id: element.id,
                          ...typing,
                        };
                        useSlidePart.getState().setPart(words);
                      }}
                      onTyped={(words, height) => onTyped(element, words, height)}
                      onLeave={onLeave}
                    />
                  </SlideTextBox>
                ) : within && element.type === 'table' ? (
                  <SlideTableField
                    key={element.id}
                    element={shown(element) as typeof element}
                    style={style}
                    at={editing!.at}
                    onTable={changeTable(element)}
                    onLeave={onLeave}
                  />
                ) : (
                  <SlideElementBody element={{ ...shown(element), ...box }} style={style} />
                )}
              </div>
            );
          })}
        </SlideSheet>
      </div>
      {gesture && (
        <div className="pointer-events-none absolute inset-0" style={{ containerType: 'size' }}>
          {gesture.guides.x !== undefined && (
            <span
              className="absolute inset-y-0 w-px bg-[#e0457b]"
              style={{ left: slideUnit(gesture.guides.x) }}
            />
          )}
          {gesture.guides.y !== undefined && (
            <span
              className="absolute inset-x-0 h-px bg-[#e0457b]"
              style={{ top: slideUnit(gesture.guides.y) }}
            />
          )}
        </div>
      )}
      {picked.length > 0 && (
        // Over everything, so handles can be reached when the element lies under another one.
        <div className="pointer-events-none absolute inset-0" style={{ containerType: 'size' }}>
          {picked.map((element) => (
            <div
              key={element.id}
              className="outline outline-1 outline-[#2f6fd6]"
              style={{ ...slidePlace(shown(element), 0, boxFor(element)), opacity: 1 }}
              data-testid="slide-selection"
              data-slide-frame
              data-locked={element.locked === true}
            >
              {element.id === editing?.id &&
                element.type !== 'image' &&
                // The words are for the caret; what is around them still moves the element.
                EDGES.map((edge) => (
                  <span
                    key={edge}
                    data-edge={edge}
                    className="slide-edge"
                    onMouseDown={(event) => event.preventDefault()}
                    onPointerDown={(event) => startMove(event, element)}
                  />
                ))}
              {element === only && element.type === 'table' && !element.locked && (
                <SlideTableTools
                  element={shown(element) as typeof element}
                  canvas={root}
                  editing={element.id === editing?.id}
                  onPick={(block) => {
                    takeTyped(element, drawnTable(element), changeTable(element));
                    pickCells(element, block);
                  }}
                  onAdd={addLine}
                  onDragBorder={startBorder}
                />
              )}
              {element === only && !element.locked && canTurn(element) && editing === null && (
                <span
                  data-handle="turn"
                  onPointerDown={startTurn}
                  className="pointer-events-auto absolute -bottom-[28px] left-1/2 h-[13px] w-[13px] -translate-x-1/2 cursor-grab touch-none rounded-full border border-[#2f6fd6] bg-white after:absolute after:bottom-full after:left-1/2 after:h-[14px] after:w-px after:bg-[#2f6fd6]"
                >
                  {gesture?.rotate !== undefined && (
                    <span className="absolute left-1/2 top-full mt-1 -translate-x-1/2 rounded bg-[#2f6fd6] px-1.5 py-0.5 text-[11px] tabular-nums text-white">
                      {gesture.rotate}°
                    </span>
                  )}
                </span>
              )}
              {element === only &&
                !element.locked &&
                editing?.id !== element.id &&
                HANDLES.filter((handle) => element.type !== 'image' || handle.length === 2).map(
                  (handle) => {
                    const [left, top, cursor] = HANDLE_PLACE[handle];
                    return (
                      <span
                        key={handle}
                        data-handle={handle}
                        onPointerDown={(event) => startResize(event, handle)}
                        style={{ left: `${left}%`, top: `${top}%`, cursor }}
                        className="pointer-events-auto absolute h-[9px] w-[9px] -translate-x-1/2 -translate-y-1/2 touch-none rounded-[2px] border border-[#2f6fd6] bg-white"
                      />
                    );
                  },
                )}
            </div>
          ))}
        </div>
      )}
      {inside?.type === 'image' && (
        <div className="pointer-events-none absolute inset-0" style={{ containerType: 'size' }}>
          <SlideCrop
            element={inside}
            onCut={({ crop, ...box }) => {
              const at = { page: page.id, element: inside.id };
              onChange([
                { op: 'image', ...at, crop },
                { op: 'box', ...at, ...box },
              ]);
            }}
          />
        </div>
      )}
      {children && (
        <div className="pointer-events-none absolute inset-0" style={{ containerType: 'size' }}>
          {children}
        </div>
      )}
    </div>
  );
}
