// What lies on a board, drawn the same wherever it is shown: on the board itself, small on a card,
// and in the file it is saved as.

import { memo, useMemo, type CSSProperties, type ReactNode } from 'react';
import {
  boardExtent,
  boardInk,
  boardRoute,
  boardRoutePath,
  boardShapePath,
  boardStyle,
  boardTextRoom,
  boardThings,
  boardTint,
  isBoxed,
  type Board,
  type BoardBox,
  type BoardItem,
  type BoardOf,
  type BoardRoute,
  type BoardStyle,
  type BoardWorded,
} from '@kodax-space/space-ipc-schema';
import { useAssetPicture } from '../assets/useAssets.js';

export const NOTE_ROOM = { x: 13, y: 11 } as const;
const WORDS = 16;
const HEAD = 9;

/** Where the words of an item stand, and how they look. */
export function wordsBox(item: BoardWorded): BoardBox {
  if (item.type === 'text') return { x: 0, y: 0, w: item.w, h: item.h };
  if (item.type === 'shape') return boardTextRoom(item.shape, item.w, item.h);
  return {
    ...{ x: NOTE_ROOM.x, y: NOTE_ROOM.y },
    ...{ w: item.w - NOTE_ROOM.x * 2, h: item.h - NOTE_ROOM.y * 2 },
  };
}
export function wordsLook(item: BoardWorded, style: BoardStyle): CSSProperties {
  const color =
    item.type === 'text'
      ? boardInk(item.color, style)
      : item.type === 'shape' && item.fill === 'full'
        ? boardTint(item.color, style).ink
        : style.ink;
  return {
    color,
    fontSize: item.size ?? WORDS,
    fontWeight: item.bold ? 600 : 400,
    fontStyle: item.italic ? 'italic' : 'normal',
    textDecoration:
      [item.underline && 'underline', item.strike && 'line-through'].filter(Boolean).join(' ') ||
      'none',
    textAlign: item.align ?? (item.type === 'shape' ? 'center' : 'left'),
  };
}

/** Words on the plane are as wide as they are, until someone gives them a width. */
export function wordsRoom(item: BoardWorded): CSSProperties {
  const { w, h } = wordsBox(item);
  return item.type === 'text' && !item.wraps
    ? { width: 'max-content', maxWidth: Math.max(640, w) }
    : { width: w, minHeight: h };
}

function Words({ item, style }: { readonly item: BoardWorded; readonly style: BoardStyle }) {
  const { x, y } = wordsBox(item);
  return (
    <div
      className="board-words"
      data-middle={item.type === 'shape'}
      style={{ ...wordsLook(item, style), ...wordsRoom(item), left: x, top: y }}
    >
      <span>{item.text}</span>
    </div>
  );
}

function Picture({ asset }: { readonly asset: string }): JSX.Element {
  const source = useAssetPicture(asset);
  return source ? (
    <img src={source} alt="" draggable={false} className="board-image" />
  ) : (
    <span className="board-image board-image--none" />
  );
}

/** Drawn through the middles between its points, which makes a hand look steadier than it was. */
export function penPath(points: readonly number[]): string {
  if (points.length < 4) return `M${points[0]} ${points[1]}h.01`;
  let path = `M${points[0]} ${points[1]}`;
  for (let at = 2; at < points.length - 2; at += 2) {
    const [x, y] = [points[at]!, points[at + 1]!];
    path += `Q${x} ${y} ${(x + points[at + 2]!) / 2} ${(y + points[at + 3]!) / 2}`;
  }
  return `${path}L${points.at(-2)} ${points.at(-1)}`;
}

export function ShapeGround({
  item,
  style,
}: {
  readonly item: BoardOf<'shape'>;
  readonly style: BoardStyle;
}): JSX.Element {
  const tint = boardTint(item.color, style);
  const fill = item.fill ?? 'soft';
  return (
    <svg className="board-shape" width={item.w} height={item.h} aria-hidden>
      <path
        d={boardShapePath(item.shape, item.w, item.h)}
        fill={fill === 'none' ? 'transparent' : fill === 'full' ? tint.full : tint.soft}
        stroke={tint.line}
        strokeWidth={fill === 'full' && item.color !== 'white' ? 0 : 1.6}
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Inside({
  item,
  style,
}: {
  readonly item: BoardItem;
  readonly style: BoardStyle;
}): ReactNode {
  switch (item.type) {
    case 'note':
    case 'text':
      return <Words item={item} style={style} />;
    case 'shape':
      return (
        <>
          <ShapeGround item={item} style={style} />
          <Words item={item} style={style} />
        </>
      );
    case 'section':
      return (
        <span className="board-section-name" style={{ color: style.muted }}>
          {item.text}
        </span>
      );
    case 'pen':
      return (
        <svg className="board-shape" width={item.w} height={item.h} aria-hidden>
          <path
            d={penPath(item.points)}
            fill="none"
            stroke={item.marker ? boardTint(item.color, style).full : boardInk(item.color, style)}
            strokeWidth={item.width}
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={item.marker ? 0.42 : 1}
          />
        </svg>
      );
    case 'image':
      return <Picture asset={item.asset} />;
    case 'table':
      return <BoardTable item={item} style={style} />;
    case 'line':
      return null;
  }
}

export function BoardTable({
  item,
  style,
  cell,
  children,
}: {
  readonly item: BoardOf<'table'>;
  readonly style: BoardStyle;
  /** The one being written in, and what it is written with. */
  readonly cell?: readonly [row: number, column: number];
  readonly children?: ReactNode;
}): JSX.Element {
  const across = item.rows[0]!.length;
  const widths = item.widths?.length === across ? item.widths : Array<number>(across).fill(1);
  const all = widths.reduce((sum, one) => sum + one, 0);
  const tint = boardTint(item.color ?? 'gray', style);
  return (
    <table className="board-table" style={{ fontSize: item.size ?? 15, color: style.ink }}>
      <colgroup>
        {widths.map((width, at) => (
          <col key={at} style={{ width: `${(width / all) * 100}%` }} />
        ))}
      </colgroup>
      <tbody>
        {item.rows.map((row, at) => (
          <tr key={at}>
            {row.map((text, column) => (
              <td
                key={column}
                data-cell={`${at},${column}`}
                style={at === 0 ? { background: tint.soft, fontWeight: 600 } : undefined}
              >
                {cell?.[0] === at && cell[1] === column ? children : text}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ground(item: BoardItem, style: BoardStyle): CSSProperties | undefined {
  if (item.type === 'note') return { background: boardTint(item.color, style).note };
  if (item.type !== 'section') return undefined;
  const tint = boardTint(item.color, style);
  return { background: `${tint.soft}b8`, borderColor: `${tint.line}66` };
}

const STEP = 55;
const LONGEST = 2200;
/** One after the other, but never so long that anyone has to wait for the last. */
const arriving = (turn: number | undefined): CSSProperties | undefined =>
  turn === undefined ? undefined : { animationDelay: `${Math.min(LONGEST, turn * STEP)}ms` };

export const BoardThingView = memo(function BoardThingView({
  item,
  style,
  arrives,
  children,
}: {
  readonly item: Exclude<BoardItem, { type: 'line' }>;
  readonly style: BoardStyle;
  /** Its turn among what the agent has just put there. */
  readonly arrives?: number;
  /** In the place of what it says, such as the field it is written in. */
  readonly children?: ReactNode;
}): JSX.Element {
  return (
    <div
      className={`board-item board-${item.type}`}
      data-board-item={item.id}
      data-arrives={arrives !== undefined}
      style={{
        ...{ left: item.x, top: item.y, width: item.w, height: item.h },
        ...ground(item, style),
        ...arriving(arrives),
      }}
    >
      {children ?? <Inside item={item} style={style} />}
    </div>
  );
});

/** The head of an arrow at the last of two places. */
function headAt(
  from: { x: number; y: number },
  to: { x: number; y: number },
  size: number,
): string {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const wing = (by: number): string => {
    const turn = angle + Math.PI + by;
    return `${to.x + Math.cos(turn) * size} ${to.y + Math.sin(turn) * size}`;
  };
  return `M${wing(0.46)}L${to.x} ${to.y}L${wing(-0.46)}`;
}

export const BoardLineView = memo(function BoardLineView({
  line,
  route,
  style,
  arrives,
  hidesWords = false,
}: {
  readonly line: BoardOf<'line'>;
  readonly route: BoardRoute;
  readonly style: BoardStyle;
  readonly arrives?: number;
  readonly hidesWords?: boolean;
}): JSX.Element {
  const color = line.color ? boardInk(line.color, style) : style.line;
  const width = line.width ?? 1.8;
  const heads = line.heads ?? 'end';
  const { points } = route;
  const size = HEAD + width * 1.4;
  const path = boardRoutePath(route);
  return (
    <>
      <svg
        className="board-line"
        data-board-item={line.id}
        data-arrives={arrives !== undefined}
        style={arriving(arrives)}
        aria-hidden
      >
        {/* Broad enough to be hit. */}
        <path d={path} className="board-line-reach" />
        <path
          d={path}
          fill="none"
          stroke={color}
          strokeWidth={width}
          strokeLinecap="round"
          strokeDasharray={line.dash ? `${width * 3.4} ${width * 3.2}` : undefined}
        />
        <path
          d={[
            heads === 'end' || heads === 'both' ? headAt(points.at(-2)!, points.at(-1)!, size) : '',
            heads === 'start' || heads === 'both' ? headAt(points[1]!, points[0]!, size) : '',
          ].join('')}
          fill="none"
          stroke={color}
          strokeWidth={width}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {line.text && !hidesWords && (
        <span
          className="board-line-words"
          data-board-item={line.id}
          data-arrives={arrives !== undefined}
          style={{
            ...{ left: route.middle.x, top: route.middle.y, color: style.ink },
            ...arriving(arrives),
          }}
        >
          {line.text}
        </span>
      )}
    </>
  );
});

/** The ways of all lines, worked out anew only for those whose surroundings have changed. */
export function useRoutes(items: readonly BoardItem[]): ReadonlyMap<string, BoardRoute> {
  return useMemo(() => {
    const { find, inTheWay } = boardThings(items);
    return new Map(
      items.flatMap((item) => {
        const route = item.type === 'line' ? boardRoute(item, find, inTheWay(item)) : null;
        return route ? [[item.id, route] as const] : [];
      }),
    );
  }, [items]);
}

/** Everything on a board, from the back to the front, with room for more over it. */
export function BoardPlane({ board }: { readonly board: Board }): JSX.Element {
  const style = boardStyle(board.style);
  const routes = useRoutes(board.items);
  return (
    <>
      {board.items.map((item) => {
        if (isBoxed(item)) return <BoardThingView key={item.id} item={item} style={style} />;
        const route = routes.get(item.id);
        return route ? (
          <BoardLineView key={item.id} line={item} route={route} style={style} />
        ) : null;
      })}
    </>
  );
}

/** A board made small, as a whole. */
export function BoardThumb({
  board,
  width,
  height,
  whole = false,
}: {
  readonly board: Board;
  readonly width: number;
  readonly height: number;
  /** All of it, however small that makes it; otherwise a long one is seen from its beginning. */
  readonly whole?: boolean;
}): JSX.Element {
  const all = boardExtent(board.items, 40) ?? { x: 0, y: 0, w: width, h: height };
  const least = Math.min(width / all.w, height / all.h, 1.4);
  const scale = whole ? least : Math.min(width / all.w, least * 2.2, 1.4);
  const [left, top] = [
    (width - all.w * scale) / 2 - all.x * scale,
    Math.max(0, (height - all.h * scale) / 2) - all.y * scale,
  ];
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="board-thumb" aria-hidden>
      <foreignObject width={width} height={height}>
        <div
          className="board-plane"
          style={{ transform: `translate(${left}px, ${top}px) scale(${scale})` }}
        >
          <BoardPlane board={board} />
        </div>
      </foreignObject>
    </svg>
  );
}
