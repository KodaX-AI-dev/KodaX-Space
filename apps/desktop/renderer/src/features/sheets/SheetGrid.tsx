// The grid: names of rows and columns, the cells in between, what is held in place while the rest
// goes by, and what the pointer does on it.

import {
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouse,
  type PointerEvent as ReactPointer,
  type ReactNode,
  type Ref,
} from 'react';
import { flushSync } from 'react-dom';
import { ListFilter } from 'lucide-react';
import {
  columnName,
  isWholeColumns,
  isWholeRows,
  overlap,
  type Area,
  type CellAt,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { SheetCells, SheetLines, type CellsProps } from './SheetCells.js';
import { boxOf, HEAD_HEIGHT, HEAD_WIDTH, type Box, type Geometry } from './sheetGeometry.js';
import type { SheetPick } from './sheetPick.js';

export interface SheetHit extends CellAt {
  readonly zone: 'corner' | 'column' | 'row' | 'cell';
}
/** An area told apart by a line around it: cells a formula or a chart uses, or that were cut. */
export interface SheetMark {
  readonly area: Area;
  readonly color: string;
  readonly kind: 'used' | 'cut' | 'found' | 'commented';
}

export interface GridActs {
  readonly press: (hit: SheetHit, event: ReactPointer) => void;
  readonly drag: (hit: SheetHit) => void;
  /** The button is up again where it went down. */
  readonly click: (hit: SheetHit) => void;
  readonly open: (at: CellAt) => void;
  readonly menu: (hit: SheetHit, x: number, y: number) => void;
  readonly fill: (to: Area) => void;
  readonly fillDown: () => void;
  readonly move: (to: CellAt) => void;
  /** Null when the size is settled. */
  readonly size: (axis: 'row' | 'column', at: number, pixels: number, settled: boolean) => void;
  readonly fit: (axis: 'row' | 'column', at: number) => void;
  readonly filter: (c: number, button: HTMLElement) => void;
}

export interface GridHandle {
  /** Brings a cell into sight. */
  readonly show: (at: CellAt, centered?: boolean) => void;
  /** Where some cells stand in the window. */
  readonly rect: (area: Area) => DOMRect;
  readonly root: () => HTMLDivElement;
}

const BLUE = '#2f6fd6';
const EDGE = 4;

/** What is selected, drawn over the cells of one part. */
function Picked({
  pick,
  geometry,
  isEditing,
  fills,
}: {
  readonly pick: SheetPick;
  readonly geometry: Geometry;
  readonly isEditing: boolean;
  /** Can be pulled on by its corner. */
  readonly fills: boolean;
}): JSX.Element {
  const box = boxOf(geometry, pick.area);
  const active = boxOf(geometry, {
    ...{ r1: pick.active.r, r2: pick.active.r, c1: pick.active.c, c2: pick.active.c },
  });
  const isMany = box.width > active.width || box.height > active.height;
  const [x, y] = [active.left - box.left, active.top - box.top];
  return (
    <>
      <div
        className="sheet-picked"
        data-many={isMany}
        style={{
          ...{ left: box.left - 1, top: box.top - 1, width: box.width + 1, height: box.height + 1 },
          // The cell that takes the typing stays clear.
          ...(isMany
            ? {
                ['--clear' as string]: `path(evenodd, "M0 0H${box.width + 1}V${box.height + 1}H0ZM${x + 1} ${y + 1}h${active.width - 1}v${active.height - 1}h${1 - active.width}Z")`,
              }
            : {}),
        }}
      />
      {isMany && !isEditing && (
        <div
          className="sheet-active"
          style={{
            left: active.left - 1,
            top: active.top - 1,
            width: active.width + 1,
            height: active.height + 1,
          }}
        />
      )}
      {fills && !isEditing && (
        <span
          className="sheet-fill"
          data-own="fill"
          style={{ left: box.left + box.width - 4, top: box.top + box.height - 4 }}
        />
      )}
    </>
  );
}

interface PaneProps extends Omit<CellsProps, 'area'> {
  readonly area: Area;
  readonly lines: boolean;
  readonly style: CSSProperties;
  readonly held?: 'rows' | 'columns' | 'both';
  readonly children: ReactNode;
}
function Pane({ area, lines, style, held, children, ...cells }: PaneProps): JSX.Element {
  const { geometry } = cells;
  const from = {
    left: held === 'columns' || held === 'both' ? 0 : geometry.columns.start(geometry.heldColumns),
    top: held === 'rows' || held === 'both' ? 0 : geometry.rows.start(geometry.heldRows),
  };
  return (
    <div className="sheet-pane" data-held={held} style={style}>
      <div
        className="sheet-ground"
        style={{ transform: `translate(${-from.left}px, ${-from.top}px)` }}
      >
        {lines && <SheetLines geometry={geometry} area={area} />}
        <SheetCells {...cells} area={area} />
        {children}
      </div>
    </div>
  );
}

/** The letters over the columns, or the numbers beside the rows. */
const Heads = memo(function Heads({
  axis,
  geometry,
  from,
  to,
  start,
  picked,
  whole,
}: {
  readonly axis: 'row' | 'column';
  readonly geometry: Geometry;
  readonly from: number;
  readonly to: number;
  readonly start: number;
  readonly picked: readonly [number, number] | null;
  readonly whole: boolean;
}): JSX.Element {
  const track = axis === 'row' ? geometry.rows : geometry.columns;
  const heads: JSX.Element[] = [];
  for (let at = from; at <= to; at += 1) {
    const size = track.size(at);
    if (size === 0) continue;
    const isPicked = picked !== null && at >= picked[0] && at <= picked[1];
    const place = track.start(at) - start;
    heads.push(
      <div
        key={at}
        className="sheet-head"
        data-axis={axis}
        data-picked={isPicked ? (whole ? 'whole' : 'part') : undefined}
        // Something is hidden before it.
        data-gap={at > 0 && track.size(at - 1) === 0 ? 'true' : undefined}
        style={axis === 'row' ? { top: place, height: size } : { left: place, width: size }}
      >
        {axis === 'row' ? at + 1 : columnName(at)}
        <span className="sheet-size" data-own="size" data-axis={axis} data-at={at} />
      </div>,
    );
  }
  return <>{heads}</>;
});

const SPARE = { rows: 24, columns: 5 };

interface SheetGridProps extends Omit<CellsProps, 'area' | 'geometry'> {
  readonly geometry: Geometry;
  readonly pick: SheetPick;
  readonly marks: readonly SheetMark[];
  readonly lines: boolean;
  readonly isEditing: boolean;
  /** The row of names of a filter, and which of its columns let only some rows through. */
  readonly filter: {
    readonly area: Area;
    readonly by: ReadonlySet<number>;
    /** The names that stand at the right of their cell, where the button would hide them. */
    readonly right: ReadonlySet<number>;
  } | null;
  /** False while a chart is picked and not the cells. */
  readonly showsPick?: boolean;
  readonly acts: GridActs;
  /** Charts, each with where it lies and how it is drawn. */
  readonly over: readonly { readonly box: Box; readonly node: ReactNode }[];
  readonly onScroll: () => void;
  readonly handle: Ref<GridHandle>;
}

export function SheetGrid(props: SheetGridProps): JSX.Element {
  const {
    geometry,
    pick,
    marks,
    lines,
    isEditing,
    filter,
    acts,
    over,
    onScroll,
    handle,
    showsPick = true,
    ...cells
  } = props;
  const { t } = useI18n();
  const { rows, columns, heldRows, heldColumns } = geometry;
  const root = useRef<HTMLDivElement | null>(null);
  const held = { width: columns.start(heldColumns), height: rows.start(heldRows) };
  const [drawn, setDrawn] = useState<Area>({ r1: 0, c1: 0, r2: 60, c2: 26 });
  const latest = useRef({ geometry, acts, pick, onScroll });
  latest.current = { geometry, acts, pick, onScroll };
  /** The cells the selection is being pulled to, or carried to. */
  const [pulled, setPulled] = useState<{
    readonly area: Area;
    readonly kind: 'fill' | 'move';
  } | null>(null);

  // ---- what is in sight

  const look = useCallback((sudden: boolean): void => {
    const node = root.current;
    if (!node) return;
    const { rows: r, columns: c, heldRows: hr, heldColumns: hc } = latest.current.geometry;
    const [left, top] = [node.scrollLeft + c.start(hc), node.scrollTop + r.start(hr)];
    const seen = {
      ...{ r1: Math.max(hr, r.at(top)), c1: Math.max(hc, c.at(left)) },
      r2: r.at(node.scrollTop + node.clientHeight),
      c2: c.at(node.scrollLeft + node.clientWidth),
    };
    setDrawn((now) => {
      const isIn = seen.r1 >= now.r1 && seen.r2 <= now.r2 && seen.c1 >= now.c1 && seen.c2 <= now.c2;
      const tight = now.r2 - now.r1 < 400 && now.r2 < r.count && now.c2 < c.count;
      if (isIn && tight && !sudden) return now;
      return {
        ...{ r1: Math.max(hr, seen.r1 - SPARE.rows), c1: Math.max(hc, seen.c1 - SPARE.columns) },
        ...{ r2: Math.min(r.count - 1, seen.r2 + SPARE.rows) },
        c2: Math.min(c.count - 1, seen.c2 + SPARE.columns),
      };
    });
  }, []);
  useLayoutEffect(() => look(true), [look, geometry]);
  useEffect(() => {
    const node = root.current!;
    const scrolled = (): void => {
      // Within the same frame, or empty cells would show for a moment.
      flushSync(() => look(false));
      latest.current.onScroll();
    };
    node.addEventListener('scroll', scrolled, { passive: true });
    const observer = new ResizeObserver(() => {
      look(true);
      latest.current.onScroll();
    });
    observer.observe(node);
    return () => {
      node.removeEventListener('scroll', scrolled);
      observer.disconnect();
    };
  }, [look]);

  useImperativeHandle(
    handle,
    () => ({
      root: () => root.current!,
      rect: (area) => {
        const node = root.current!;
        const { geometry: now } = latest.current;
        const { left, top } = node.getBoundingClientRect();
        const box = boxOf(now, area);
        const x = area.c1 < now.heldColumns ? 0 : node.scrollLeft;
        const y = area.r1 < now.heldRows ? 0 : node.scrollTop;
        return new DOMRect(
          left + HEAD_WIDTH + box.left - x,
          top + HEAD_HEIGHT + box.top - y,
          box.width,
          box.height,
        );
      },
      show: ({ r, c }, centered = false) => {
        const node = root.current!;
        // The first cell means the beginning, also when it is held in place and never out of sight.
        if (r === 0 && c === 0) return node.scrollTo(0, 0);
        const now = latest.current.geometry;
        const along = (
          track: typeof now.rows,
          at: number,
          hold: number,
          scroll: number,
          room: number,
        ): number => {
          if (at < hold) return scroll;
          const [start, end, lead] = [track.start(at), track.start(at + 1), track.start(hold)];
          if (centered && (start < scroll + lead || end > scroll + room))
            return Math.max(0, start - lead - (room - lead) / 3);
          if (start < scroll + lead) return start - lead;
          return end > scroll + room ? end - room : scroll;
        };
        // The tools at the bottom lie over the cells.
        const under = parseFloat(getComputedStyle(node).scrollPaddingBottom) || 2;
        const [left, top] = [
          along(
            now.columns,
            c,
            now.heldColumns,
            node.scrollLeft,
            node.clientWidth - HEAD_WIDTH - 2,
          ),
          along(now.rows, r, now.heldRows, node.scrollTop, node.clientHeight - HEAD_HEIGHT - under),
        ];
        if (left !== node.scrollLeft || top !== node.scrollTop) node.scrollTo(left, top);
      },
    }),
    [],
  );

  // ---- the pointer

  const hitAt = (x: number, y: number): SheetHit => {
    const node = root.current!;
    const { left, top } = node.getBoundingClientRect();
    const [across, down] = [x - left - HEAD_WIDTH, y - top - HEAD_HEIGHT];
    const now = latest.current.geometry;
    const [heldW, heldH] = [now.columns.start(now.heldColumns), now.rows.start(now.heldRows)];
    const c = now.columns.at(Math.max(0, across < heldW ? across : across + node.scrollLeft));
    const r = now.rows.at(Math.max(0, down < heldH ? down : down + node.scrollTop));
    const zone = down < 0 ? (across < 0 ? 'corner' : 'column') : across < 0 ? 'row' : 'cell';
    return { zone, r, c };
  };

  /** Follows the pointer until the button is up; near the edge the table goes along. */
  const follow = (
    event: ReactPointer,
    onMove: (hit: SheetHit, event: PointerEvent) => void,
    onEnd: (moved: boolean, event: PointerEvent) => void,
  ): void => {
    const node = root.current!;
    let [last, moved, frame] = [event.nativeEvent, false, 0];
    const drift = (): void => {
      const box = node.getBoundingClientRect();
      const past = (value: number, from: number, to: number): number =>
        value < from ? value - from : value > to ? value - to : 0;
      const x = past(last.clientX, box.left + HEAD_WIDTH, box.right - 14);
      const y = past(last.clientY, box.top + HEAD_HEIGHT, box.bottom - 14);
      if ((x !== 0 || y !== 0) && moved) {
        node.scrollBy(x * 0.35, y * 0.35);
        onMove(hitAt(last.clientX, last.clientY), last);
      }
      frame = requestAnimationFrame(drift);
    };
    frame = requestAnimationFrame(drift);
    const move = (next: PointerEvent): void => {
      moved ||= Math.abs(next.clientX - event.clientX) + Math.abs(next.clientY - event.clientY) > 3;
      last = next;
      if (moved) onMove(hitAt(next.clientX, next.clientY), next);
    };
    const end = (next: PointerEvent): void => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      onEnd(moved, next);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };

  /** Whether the pointer is on the line around the selection, where it takes hold of it. */
  const onEdge = (x: number, y: number): boolean => {
    const { area } = latest.current.pick;
    if (isWholeRows(area) || isWholeColumns(area) || isEditing) return false;
    const node = root.current!.getBoundingClientRect();
    const box = boxOf(latest.current.geometry, area);
    const hit = hitAt(x, y);
    if (hit.zone !== 'cell') return false;
    const { scrollLeft, scrollTop } = root.current!;
    const px = x - node.left - HEAD_WIDTH + (hit.c < heldColumns ? 0 : scrollLeft) - box.left;
    const py = y - node.top - HEAD_HEIGHT + (hit.r < heldRows ? 0 : scrollTop) - box.top;
    const within = px > -EDGE && py > -EDGE && px < box.width + EDGE && py < box.height + EDGE;
    return (
      within && (px < EDGE - 1 || py < EDGE - 1 || px > box.width - EDGE || py > box.height - EDGE)
    );
  };

  const pullFill = (event: ReactPointer): void => {
    const { area } = latest.current.pick;
    let to: Area | null = null;
    follow(
      event,
      ({ r, c }) => {
        const past = {
          ...{ up: area.r1 - r, down: r - area.r2, left: area.c1 - c, right: c - area.c2 },
        };
        const [way, by] = Object.entries(past).reduce((a, b) => (b[1] > a[1] ? b : a));
        to =
          by <= 0
            ? null
            : way === 'up'
              ? { ...area, r1: r }
              : way === 'down'
                ? { ...area, r2: r }
                : way === 'left'
                  ? { ...area, c1: c }
                  : { ...area, c2: c };
        setPulled(to && { area: to, kind: 'fill' });
      },
      () => {
        setPulled(null);
        if (to) latest.current.acts.fill(to);
      },
    );
  };

  const carry = (event: ReactPointer): void => {
    const { area } = latest.current.pick;
    const grip = hitAt(event.clientX, event.clientY);
    let to: CellAt | null = null;
    follow(
      event,
      ({ r, c }) => {
        const [dr, dc] = [
          Math.max(-area.r1, r - Math.min(area.r2, Math.max(area.r1, grip.r))),
          Math.max(-area.c1, c - Math.min(area.c2, Math.max(area.c1, grip.c))),
        ];
        to = { r: area.r1 + dr, c: area.c1 + dc };
        setPulled({
          area: { r1: to.r, c1: to.c, r2: area.r2 + dr, c2: area.c2 + dc },
          kind: 'move',
        });
      },
      () => {
        setPulled(null);
        if (to && (to.r !== area.r1 || to.c !== area.c1)) latest.current.acts.move(to);
      },
    );
  };

  const resize = (event: ReactPointer, grip: HTMLElement): void => {
    const axis = grip.dataset.axis as 'row' | 'column';
    const at = Number(grip.dataset.at);
    const now = latest.current.geometry;
    const before = (axis === 'row' ? now.rows : now.columns).size(at);
    const from = axis === 'row' ? event.clientY : event.clientX;
    let size = before;
    follow(
      event,
      (_, next) => {
        size = Math.max(
          axis === 'row' ? 18 : 24,
          before + (axis === 'row' ? next.clientY : next.clientX) - from,
        );
        latest.current.acts.size(axis, at, size / now.zoom, false);
      },
      (moved) => moved && latest.current.acts.size(axis, at, size / now.zoom, true),
    );
  };

  const onPointerDown = (event: ReactPointer<HTMLDivElement>): void => {
    if (event.button === 1) return;
    const own = (event.target as HTMLElement).closest<HTMLElement>('[data-own]');
    const kind = own?.dataset.own;
    // The letters stay with the cell that takes the typing.
    if (kind === undefined || kind === 'fill' || kind === 'size') event.preventDefault();
    if (kind === 'fill' && event.button === 0) return pullFill(event);
    if (kind === 'size' && event.button === 0) return resize(event, own!);
    if (kind !== undefined) return;
    const node = event.currentTarget;
    const box = node.getBoundingClientRect();
    // On the bars that move the table.
    if (event.clientX - box.left > node.clientWidth || event.clientY - box.top > node.clientHeight)
      return;
    if (event.button === 0 && !event.shiftKey && onEdge(event.clientX, event.clientY))
      return carry(event);
    const hit = hitAt(event.clientX, event.clientY);
    acts.press(hit, event);
    if (event.button !== 0) return;
    let last = `${hit.r}:${hit.c}`;
    follow(
      event,
      (next) => {
        const place = `${next.r}:${next.c}`;
        if (place === last) return;
        last = place;
        latest.current.acts.drag({ ...next, zone: hit.zone });
      },
      (moved) => {
        if (!moved) latest.current.acts.click(hit);
      },
    );
  };

  const onDoubleClick = (event: ReactMouse<HTMLDivElement>): void => {
    const own = (event.target as HTMLElement).closest<HTMLElement>('[data-own]')?.dataset;
    if (own?.own === 'fill') acts.fillDown();
    else if (own?.own === 'size') acts.fit(own.axis as 'row' | 'column', Number(own.at));
    if (own) return;
    const hit = hitAt(event.clientX, event.clientY);
    if (hit.zone === 'cell') acts.open(hit);
  };

  const onHover = (event: ReactPointer<HTMLDivElement>): void => {
    if (event.buttons !== 0) return;
    const node = event.currentTarget;
    const own = (event.target as HTMLElement).closest('[data-own]');
    node.dataset.edge = String(!own && onEdge(event.clientX, event.clientY));
    if (!filter) return;
    const hit = hitAt(event.clientX, event.clientY);
    node.dataset.names = String(hit.zone === 'cell' && hit.r === filter.area.r1);
  };

  // ---- drawing

  /** Whether something reaches into a part; what is held in place has parts of its own. */
  const reaches = ({ left, top, width, height }: Box, name: PaneProps['held']): boolean => {
    const inColumns = name === 'columns' || name === 'both';
    const inRows = name === 'rows' || name === 'both';
    return (
      (inColumns ? left < held.width : left + width > held.width) &&
      (inRows ? top < held.height : top + height > held.height)
    );
  };
  const boxes = (area: Area, name: PaneProps['held']): ReactNode => (
    <>
      {marks.map((mark, at) => {
        const box = overlap(mark.area, area) && boxOf(geometry, mark.area);
        return (
          box && (
            <div
              key={at}
              className="sheet-mark"
              data-kind={mark.kind}
              style={{ ...grown(box), ['--mark' as string]: mark.color }}
            />
          )
        );
      })}
      {showsPick && overlap(pick.area, area) && (
        <Picked
          pick={pick}
          geometry={geometry}
          isEditing={isEditing}
          fills={!isWholeRows(pick.area) && !isWholeColumns(pick.area) && pulled?.kind !== 'move'}
        />
      )}
      {pulled && overlap(pulled.area, area) && (
        <div
          className="sheet-pulled"
          data-kind={pulled.kind}
          style={grown(boxOf(geometry, pulled.area))}
        />
      )}
      {filter && filter.area.r1 >= area.r1 && filter.area.r1 <= area.r2 && (
        <FilterButtons
          filter={filter}
          geometry={geometry}
          area={area}
          onOpen={acts.filter}
          label={t('sheets.filter.open')}
        />
      )}
      {over.map(({ box, node }) => reaches(box, name) && node)}
    </>
  );
  const main = {
    r1: Math.max(heldRows, drawn.r1),
    r2: Math.min(rows.count - 1, drawn.r2),
    c1: Math.max(heldColumns, drawn.c1),
    c2: Math.min(columns.count - 1, drawn.c2),
  };
  const parts: readonly (readonly [PaneProps['held'], Area])[] = [
    [undefined, main],
    ...(heldRows > 0 ? [['rows', { ...main, r1: 0, r2: heldRows - 1 }] as const] : []),
    ...(heldColumns > 0 ? [['columns', { ...main, c1: 0, c2: heldColumns - 1 }] as const] : []),
    ...(heldRows > 0 && heldColumns > 0
      ? [['both', { r1: 0, r2: heldRows - 1, c1: 0, c2: heldColumns - 1 }] as const]
      : []),
  ];
  const head = {
    column: [pick.area.c1, pick.area.c2] as const,
    row: [pick.area.r1, pick.area.r2] as const,
  };
  const whole = { column: isWholeColumns(pick.area), row: isWholeRows(pick.area) };
  const heads = (axis: 'row' | 'column', isHeld: boolean): JSX.Element => (
    <Heads
      axis={axis}
      geometry={geometry}
      from={isHeld ? 0 : axis === 'row' ? main.r1 : main.c1}
      to={
        isHeld ? (axis === 'row' ? heldRows : heldColumns) - 1 : axis === 'row' ? main.r2 : main.c2
      }
      start={isHeld ? 0 : axis === 'row' ? held.height : held.width}
      picked={head[axis]}
      whole={whole[axis]}
    />
  );
  return (
    <div
      ref={root}
      className="sheet-scroll"
      data-testid="sheet-grid"
      onPointerDown={onPointerDown}
      onPointerMove={onHover}
      onDoubleClick={onDoubleClick}
      onContextMenu={(event) => {
        event.preventDefault();
        if ((event.target as HTMLElement).closest('[data-own="chart"]')) return;
        acts.menu(hitAt(event.clientX, event.clientY), event.clientX, event.clientY);
      }}
      style={{ ['--sheet-blue' as string]: BLUE }}
    >
      <div
        className="sheet-inner"
        style={{
          width: HEAD_WIDTH + columns.length,
          height: HEAD_HEIGHT + rows.length,
          gridTemplateColumns: `${HEAD_WIDTH}px ${held.width}px ${columns.length - held.width}px`,
          gridTemplateRows: `${HEAD_HEIGHT}px ${held.height}px ${rows.length - held.height}px`,
          fontSize: 13 * geometry.zoom,
        }}
      >
        <div className="sheet-heads sheet-corner" />
        {heldColumns > 0 && (
          <div
            className="sheet-heads"
            data-axis="column"
            data-held="true"
            style={{ gridArea: '1 / 2', left: HEAD_WIDTH }}
          >
            {heads('column', true)}
          </div>
        )}
        <div className="sheet-heads" data-axis="column" style={{ gridArea: '1 / 3' }}>
          {heads('column', false)}
        </div>
        {heldRows > 0 && (
          <div
            className="sheet-heads"
            data-axis="row"
            data-held="true"
            style={{ gridArea: '2 / 1', top: HEAD_HEIGHT }}
          >
            {heads('row', true)}
          </div>
        )}
        <div className="sheet-heads" data-axis="row" style={{ gridArea: '3 / 1' }}>
          {heads('row', false)}
        </div>
        {parts.map(([name, area]) => (
          <Pane
            key={name ?? 'main'}
            {...cells}
            geometry={geometry}
            area={area}
            lines={lines}
            held={name}
            style={{
              gridArea: `${name === 'rows' || name === 'both' ? 2 : 3} / ${name === 'columns' || name === 'both' ? 2 : 3}`,
              ...(name === 'rows' || name === 'both' ? { top: HEAD_HEIGHT } : {}),
              ...(name === 'columns' || name === 'both' ? { left: HEAD_WIDTH } : {}),
            }}
          >
            {boxes(area, name)}
          </Pane>
        ))}
      </div>
    </div>
  );
}

const grown = (box: Box): Box => ({
  ...{ left: box.left - 1, top: box.top - 1, width: box.width + 1, height: box.height + 1 },
});

function FilterButtons({
  filter,
  geometry,
  area,
  label,
  onOpen,
}: {
  readonly filter: NonNullable<SheetGridProps['filter']>;
  readonly geometry: Geometry;
  readonly area: Area;
  readonly label: string;
  readonly onOpen: (c: number, button: HTMLElement) => void;
}): JSX.Element {
  const buttons: JSX.Element[] = [];
  for (let c = Math.max(area.c1, filter.area.c1); c <= Math.min(area.c2, filter.area.c2); c += 1) {
    const box = boxOf(geometry, { r1: filter.area.r1, r2: filter.area.r1, c1: c, c2: c });
    if (box.width === 0) continue;
    buttons.push(
      <button
        key={c}
        type="button"
        data-own="filter"
        data-on={filter.by.has(c)}
        className="no-ix sheet-filter"
        title={label}
        aria-label={`${label} ${columnName(c)}`}
        onClick={(event) => onOpen(c, event.currentTarget)}
        style={{
          left: filter.right.has(c) ? box.left + 4 : box.left + box.width - 24,
          top: box.top + (box.height - 20) / 2,
        }}
      >
        <ListFilter className="h-3 w-3" strokeWidth={2} aria-hidden />
      </button>,
    );
  }
  return <>{buttons}</>;
}
