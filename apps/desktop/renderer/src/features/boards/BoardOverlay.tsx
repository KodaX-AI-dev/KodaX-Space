// What is drawn over a board while someone works on it, always equally large however close they are:
// frames and handles of what is picked, the dots lines are pulled from, and lines things snap to.

import type { ReactNode } from 'react';
import { Plus } from 'lucide-react';
import {
  boxAround,
  isBoxed,
  type BoardBox,
  type BoardItem,
  type BoardOf,
  type BoardRoute,
  type BoardSide,
} from '@kodax-space/space-ipc-schema';
import { HANDLES, toScreen, type Camera, type Guide, type Handle } from './boardGeometry.js';

const SIDES: readonly BoardSide[] = ['top', 'right', 'bottom', 'left'];
const DOT = 20;

const placed = (camera: Camera, box: BoardBox) => {
  const { x, y } = toScreen(camera, box);
  return { left: x, top: y, width: box.w * camera.z, height: box.h * camera.z };
};
const handleAt = (handle: Handle): { left: string; top: string } => ({
  left: handle.includes('w') ? '0%' : handle.includes('e') ? '100%' : '50%',
  top: handle.includes('n') ? '0%' : handle.includes('s') ? '100%' : '50%',
});
const TURNS: Readonly<Record<Handle, string>> = {
  ...{ nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize' },
  ...{ n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize' },
};

function LineHandles({
  line,
  route,
  camera,
}: {
  readonly line: BoardOf<'line'>;
  readonly route: BoardRoute;
  readonly camera: Camera;
}): JSX.Element {
  const [first, last] = [route.points[0]!, route.points.at(-1)!];
  const spot = (at: { x: number; y: number }) => {
    const { x, y } = toScreen(camera, at);
    return { left: x, top: y };
  };
  // Beside the words on the line, not over them.
  const aside = line.text ? { x: 18 + [...line.text].length * 7, y: 24 } : { x: 0, y: 0 };
  const bend = spot(route.middle);
  if (route.bends === 'x') bend.top += aside.y;
  else bend.left += aside.x;
  return (
    <>
      {!line.locked && (
        <>
          <span className="board-end" data-end="from" style={spot(first)} />
          <span className="board-end" data-end="to" style={spot(last)} />
        </>
      )}
      {route.bends && !line.locked && (
        <span
          className="board-end board-end--bend"
          data-bend={route.bends}
          style={{ ...bend, cursor: route.bends === 'x' ? 'ew-resize' : 'ns-resize' }}
        />
      )}
    </>
  );
}

export function BoardOverlay({
  camera,
  picked,
  routes,
  busy,
  canGrow,
  guides,
  marquee,
  target,
  labels,
}: {
  readonly camera: Camera;
  readonly picked: readonly BoardItem[];
  readonly routes: ReadonlyMap<string, BoardRoute>;
  /** Something is being dragged or written: frames only, nothing to take hold of. */
  readonly busy: boolean;
  /** Whether the next thing can be pulled out of the one that is picked. */
  readonly canGrow: boolean;
  readonly guides: readonly Guide[];
  readonly marquee: BoardBox | null;
  /** What something is about to be dropped into, or tied to. */
  readonly target: BoardBox | null;
  readonly labels: { readonly grow: string };
}): ReactNode {
  const boxes = picked.filter(isBoxed);
  const around = boxAround(boxes);
  const [only] = picked.length === 1 ? picked : [];
  const isLocked = picked.some((item) => item.locked);
  return (
    <div className="board-overlay">
      {target && <span className="board-target" style={placed(camera, target)} />}
      {boxes.length > 1 &&
        boxes.map((item) => (
          <span
            key={item.id}
            className="board-frame board-frame--one"
            style={placed(camera, item)}
          />
        ))}
      {around && (
        <span className="board-frame" data-locked={isLocked} style={placed(camera, around)}>
          {!busy &&
            !isLocked &&
            HANDLES.filter(
              (handle) =>
                // On something small the corners are enough, or they would lie over each other.
                handle.length === 2 ||
                (handle === 'n' || handle === 's' ? around.w : around.h) * camera.z > 44,
            ).map((handle) => (
              <span
                key={handle}
                className="board-handle"
                data-handle={handle}
                style={{ ...handleAt(handle), cursor: TURNS[handle] }}
              />
            ))}
        </span>
      )}
      {only?.type === 'line' && routes.has(only.id) && !busy && (
        <LineHandles line={only} route={routes.get(only.id)!} camera={camera} />
      )}
      {canGrow &&
        around &&
        !busy &&
        SIDES.map((side) => {
          const { left, top, width, height } = placed(camera, around);
          const at = {
            left: left + (side === 'left' ? -DOT : side === 'right' ? width + DOT : width / 2),
            top: top + (side === 'top' ? -DOT : side === 'bottom' ? height + DOT : height / 2),
          };
          return (
            <span key={side} className="board-dot" data-grow={side} title={labels.grow} style={at}>
              <Plus className="h-3 w-3" strokeWidth={3} aria-hidden />
            </span>
          );
        })}
      {guides.map((guide, at) => {
        const [from, to] =
          guide.along === 'x'
            ? [
                toScreen(camera, { x: guide.at, y: guide.from }),
                toScreen(camera, { x: guide.at, y: guide.to }),
              ]
            : [
                toScreen(camera, { x: guide.from, y: guide.at }),
                toScreen(camera, { x: guide.to, y: guide.at }),
              ];
        return (
          <span
            key={at}
            className="board-guide"
            style={{
              ...{ left: from.x, top: from.y },
              width: Math.max(1, to.x - from.x),
              height: Math.max(1, to.y - from.y),
            }}
          />
        );
      })}
      {marquee && <span className="board-marquee" style={placed(camera, marquee)} />}
    </div>
  );
}
