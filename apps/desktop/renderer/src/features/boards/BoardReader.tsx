// A board to look at: it can be moved about and come close to, and nothing on it changes.

import { useCallback, useRef } from 'react';
import { boardExtent, type Board } from '@kodax-space/space-ipc-schema';
import type { Spot } from './boardGeometry.js';
import { BoardPlane } from './BoardItems.js';
import { BoardZoomBar } from './BoardToolbar.js';
import { useCamera } from './useCamera.js';

export function BoardReader({ board }: { readonly board: Board }): JSX.Element {
  const extent = useCallback(() => boardExtent(board.items, 0), [board]);
  const { stage, camera, take, show, zoomTo } = useCamera(null, extent);
  const last = useRef<Spot | null>(null);
  return (
    <div
      ref={stage}
      className="board-stage"
      data-tool="hand"
      onPointerDown={(event) => {
        if ((event.target as HTMLElement).closest('[data-over-board]')) return;
        last.current = { x: event.clientX, y: event.clientY };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={({ clientX: x, clientY: y }) => {
        const from = last.current;
        if (!from) return;
        last.current = { x, y };
        take((now) => ({ ...now, x: now.x + x - from.x, y: now.y + y - from.y }));
      }}
      onPointerUp={() => {
        last.current = null;
      }}
    >
      <div
        className="board-plane"
        style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.z})` }}
      >
        <BoardPlane board={board} />
      </div>
      <BoardZoomBar zoom={camera.z} onZoom={zoomTo} onFit={() => show()} />
    </div>
  );
}
