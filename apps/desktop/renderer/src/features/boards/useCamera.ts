import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { BoardBox } from '@kodax-space/space-ipc-schema';
import { fitted, zoomAt, type Camera, type Spot } from './boardGeometry.js';

const FLIGHT = 300;
const isStill = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Where each board was last looked at, for as long as the window is open. */
const seen = new Map<string, Camera>();

/** The camera over a board: moved by the wheel and by hand, or flying somewhere by itself. */
export function useCamera(
  /** Null when it is only looked at, which is not remembered. */
  id: string | null,
  extent: () => BoardBox | null,
) {
  const stage = useRef<HTMLDivElement | null>(null);
  const [camera, setCamera] = useState<Camera>(() => (id && seen.get(id)) || { x: 0, y: 0, z: 1 });
  const [room, setRoom] = useState({ w: 0, h: 0 });
  const latest = useRef(camera);
  latest.current = camera;
  const flight = useRef(0);
  /** Until someone moves it, the board stays fitted into whatever room there is. */
  const isFree = useRef(id !== null && seen.has(id));
  const all = useRef(extent);
  all.current = extent;

  const put = useCallback(
    (next: Camera): void => {
      cancelAnimationFrame(flight.current);
      latest.current = next;
      if (id) seen.set(id, next);
      setCamera(next);
    },
    [id],
  );
  const take = useCallback(
    (change: (camera: Camera) => Camera): void => {
      isFree.current = true;
      put(change(latest.current));
    },
    [put],
  );
  const fly = useCallback(
    (to: Camera): void => {
      const from = latest.current;
      if (isStill()) return put(to);
      cancelAnimationFrame(flight.current);
      const start = performance.now();
      const step = (now: number): void => {
        const part = Math.min(1, (now - start) / FLIGHT);
        const share = 1 - (1 - part) ** 3;
        // Even steps of closeness, or it would seem to rush at one end.
        const z = from.z * (to.z / from.z) ** share;
        const mix = (a: number, b: number): number => a + (b - a) * share;
        const next = part === 1 ? to : { x: mix(from.x, to.x), y: mix(from.y, to.y), z };
        latest.current = next;
        if (id) seen.set(id, next);
        setCamera(next);
        if (part < 1) flight.current = requestAnimationFrame(step);
      };
      flight.current = requestAnimationFrame(step);
    },
    [id, put],
  );
  const roomNow = (): { w: number; h: number } => ({
    w: stage.current?.clientWidth ?? 0,
    h: stage.current?.clientHeight ?? 0,
  });
  /** All of it, or one place on it. */
  const show = useCallback(
    (box?: BoardBox | null, most = 1): void => {
      const to = box ?? all.current();
      isFree.current = box !== undefined;
      if (to) fly(fitted(to, roomNow(), { most }));
    },
    [fly],
  );
  const zoomTo = useCallback(
    (z: number): void => {
      const { w, h } = roomNow();
      isFree.current = true;
      fly(zoomAt(latest.current, z, { x: w / 2, y: h / 2 }));
    },
    [fly],
  );

  useLayoutEffect(() => {
    const node = stage.current!;
    const measure = (): void => {
      const next = roomNow();
      setRoom((known) => (known.w === next.w && known.h === next.h ? known : next));
      const box = all.current();
      if (!isFree.current && box && next.w > 0) put(fitted(box, next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(flight.current);
    };
  }, [put]);

  useEffect(() => {
    const node = stage.current!;
    const onWheel = (event: WheelEvent): void => {
      if ((event.target as HTMLElement).closest('.slides-bar, .slides-card')) return;
      event.preventDefault();
      const { left, top } = node.getBoundingClientRect();
      const at: Spot = { x: event.clientX - left, y: event.clientY - top };
      const by = event.deltaMode === 1 ? 16 : 1;
      if (event.ctrlKey || event.metaKey) {
        // Fingers give many small steps, a wheel few large ones.
        const step = Math.max(-60, Math.min(60, event.deltaY * by));
        take((now) => zoomAt(now, now.z * Math.exp(-step * 0.009), at));
      } else {
        const [dx, dy] =
          event.shiftKey && event.deltaX === 0 ? [event.deltaY, 0] : [event.deltaX, event.deltaY];
        take((now) => ({ ...now, x: now.x - dx * by, y: now.y - dy * by }));
      }
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => node.removeEventListener('wheel', onWheel);
  }, [take]);

  return { stage, camera, room, latest, take, show, zoomTo, isFree };
}
