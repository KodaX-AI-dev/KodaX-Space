// The desk the page lies on: it fits by itself, can be brought closer, and a drag across the empty
// part picks everything it touches.

import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { SLIDE_WIDTH } from '@kodax-space/space-ipc-schema';
import type { Box } from './slideGeometry.js';

export const ZOOMS = [0.5, 0.75, 1, 1.5, 2] as const;
const [CLOSEST, FARTHEST] = [4, 0.2];
/** One step nearer or farther. */
export const closer = (percent: number, by: 1 | -1): number =>
  Math.min(CLOSEST, Math.max(FARTHEST, by === 1 ? percent * 1.2 : percent / 1.2));
/** Room the bars over the desk need above and below a page that fits. */
const FIT = 'max(120px, min(100cqw - 48px, (100cqh - 128px) * 16 / 9))';

export function SlideStage({
  zoom,
  onZoom,
  onPercent,
  onMarquee,
  children,
  over,
}: {
  /** Null fits the page into the room there is. */
  readonly zoom: number | null;
  readonly onZoom?: (zoom: number) => void;
  /** How large the page is shown right now, 1 being its own size. */
  readonly onPercent?: (percent: number) => void;
  /** The part of the canvas a drag has covered, or null for a press that went nowhere. */
  readonly onMarquee?: (box: Box | null) => void;
  readonly children: ReactNode;
  /** Bars that float over the desk. */
  readonly over?: ReactNode;
}): JSX.Element {
  const desk = useRef<HTMLDivElement | null>(null);
  const stage = useRef<HTMLDivElement | null>(null);
  const [marquee, setMarquee] = useState<Box | null>(null);
  const shown = useRef(1);
  const report = useRef(onPercent);
  report.current = onPercent;
  useEffect(() => {
    const node = stage.current!;
    const observer = new ResizeObserver(() => {
      shown.current = node.clientWidth / SLIDE_WIDTH;
      report.current?.(shown.current);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // Pinching on a trackpad arrives as a wheel with the control key held.
  const zoomTo = useRef(onZoom);
  zoomTo.current = onZoom;
  useEffect(() => {
    const node = desk.current!;
    const onWheel = (event: WheelEvent): void => {
      if (!event.ctrlKey || !zoomTo.current) return;
      event.preventDefault();
      const next = shown.current * Math.exp(-event.deltaY * 0.01);
      zoomTo.current(Math.min(CLOSEST, Math.max(FARTHEST, next)));
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => node.removeEventListener('wheel', onWheel);
  }, []);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    const node = desk.current;
    if (!onMarquee || !node || event.button !== 0) return;
    // A press on the scrollbar is not one on the desk.
    const area = node.getBoundingClientRect();
    if (
      event.clientX > area.left + node.clientWidth ||
      event.clientY > area.top + node.clientHeight
    )
      return;
    const [startX, startY] = [event.clientX, event.clientY];
    let box: Box | null = null;
    const move = (next: globalThis.PointerEvent): void => {
      const [w, h] = [Math.abs(next.clientX - startX), Math.abs(next.clientY - startY)];
      if (!box && Math.hypot(w, h) < 4) return;
      box = { x: Math.min(startX, next.clientX), y: Math.min(startY, next.clientY), w, h };
      setMarquee(box);
    };
    const end = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      setMarquee(null);
      const sheet = stage.current!.getBoundingClientRect();
      const scale = SLIDE_WIDTH / sheet.width;
      onMarquee(
        box && {
          x: (box.x - sheet.left) * scale,
          y: (box.y - sheet.top) * scale,
          w: box.w * scale,
          h: box.h * scale,
        },
      );
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };

  return (
    <div className="slides-desk relative min-h-0 min-w-0 flex-1">
      <div
        ref={desk}
        className="absolute inset-0 select-none overflow-auto"
        style={{ containerType: 'size' }}
        onPointerDown={onPointerDown}
      >
        <div className="flex min-h-full w-max min-w-full items-center justify-center px-6 pb-[70px] pt-[58px]">
          <div
            ref={stage}
            style={{ width: zoom === null ? FIT : `${SLIDE_WIDTH * zoom}px` }}
            data-testid="slides-stage"
          >
            {children}
          </div>
        </div>
      </div>
      {over}
      {marquee && (
        <div
          className="pointer-events-none fixed z-50 border border-[#2f6fd6] bg-[#2f6fd6]/10"
          style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }}
        />
      )}
    </div>
  );
}
