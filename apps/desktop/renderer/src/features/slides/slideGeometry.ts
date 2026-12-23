// Moving and resizing on the 1280x720 canvas. Pure numbers; the canvas component does the pointers.

import { SLIDE_HEIGHT, SLIDE_WIDTH, type SlideElement } from '@kodax-space/space-ipc-schema';

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}
export interface Guides {
  readonly x?: number;
  readonly y?: number;
}

export const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;
export type Handle = (typeof HANDLES)[number];

const MIN_SIDE = 8;
const SNAP = 7;
/** Where the layouts keep their left and right edge. */
const MARGIN = 96;

const boxOf = ({ x, y, w, h }: Box): Box => ({ x, y, w, h });
const rounded = ({ x, y, w, h }: Box): Box => ({
  x: Math.round(x),
  y: Math.round(y),
  w: Math.round(w),
  h: Math.round(h),
});

/** The nearest line one of the box's edges or its middle can sit on, if any is close enough. */
function snapAxis(
  start: number,
  length: number,
  lines: readonly number[],
): { readonly shift: number; readonly line: number } | null {
  let best: { shift: number; line: number } | null = null;
  for (const line of lines)
    for (const edge of [start, start + length / 2, start + length]) {
      const shift = line - edge;
      if (Math.abs(shift) <= SNAP && (!best || Math.abs(shift) < Math.abs(best.shift)))
        best = { shift, line };
    }
  return best;
}

/** Moves a box, lining it up with the page's middle and margins and with the other elements. */
export function moveBox(
  box: Box,
  dx: number,
  dy: number,
  others: readonly Box[],
): { readonly box: Box; readonly guides: Guides } {
  const [x, y] = [box.x + dx, box.y + dy];
  const across = [MARGIN, SLIDE_WIDTH / 2, SLIDE_WIDTH - MARGIN];
  const down = [SLIDE_HEIGHT / 2];
  for (const other of others) {
    across.push(other.x, other.x + other.w / 2, other.x + other.w);
    down.push(other.y, other.y + other.h / 2, other.y + other.h);
  }
  const [h, v] = [snapAxis(x, box.w, across), snapAxis(y, box.h, down)];
  return {
    box: rounded({ ...boxOf(box), x: x + (h?.shift ?? 0), y: y + (v?.shift ?? 0) }),
    guides: { ...(h ? { x: h.line } : {}), ...(v ? { y: v.line } : {}) },
  };
}

/** Drags one handle; the opposite side stays where it is. */
export function resizeBox(
  box: Box,
  handle: Handle,
  dx: number,
  dy: number,
  keepRatio: boolean,
): Box {
  const [west, east] = [handle.includes('w'), handle.includes('e')];
  const [north, south] = [handle.includes('n'), handle.includes('s')];
  let w = Math.max(MIN_SIDE, box.w + (east ? dx : west ? -dx : 0));
  let h = Math.max(MIN_SIDE, box.h + (south ? dy : north ? -dy : 0));
  if (keepRatio && handle.length === 2) {
    const scale = Math.max(w / box.w, h / box.h);
    [w, h] = [box.w * scale, box.h * scale];
  }
  return rounded({
    x: west ? box.x + box.w - w : box.x,
    y: north ? box.y + box.h - h : box.y,
    w,
    h,
  });
}

/** The same for a turned box: the pointer is read in its own directions. */
export function resizeTurned(
  box: Box,
  rotate: number,
  handle: Handle,
  dx: number,
  dy: number,
  keepRatio: boolean,
): Box {
  if (rotate === 0) return resizeBox(box, handle, dx, dy, keepRatio);
  const angle = (rotate * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const next = resizeBox(box, handle, dx * cos + dy * sin, dy * cos - dx * sin, keepRatio);
  // It turns around its middle, so the middle has to move for the far side to stay put.
  const across = next.x + next.w / 2 - (box.x + box.w / 2);
  const down = next.y + next.h / 2 - (box.y + box.h / 2);
  return rounded({
    ...next,
    x: box.x + box.w / 2 + across * cos - down * sin - next.w / 2,
    y: box.y + box.h / 2 + across * sin + down * cos - next.h / 2,
  });
}

const RIGHT_ANGLES = [-180, -90, 0, 90, 180];
/** Degrees for a pointer at (dx, dy) from the middle, the handle being above it. */
export function angleOf(dx: number, dy: number, steps: boolean): number {
  const raw = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
  const angle = Math.round(raw > 180 ? raw - 360 : raw);
  if (steps) return Math.round(angle / 15) * 15;
  return RIGHT_ANGLES.find((right) => Math.abs(right - angle) <= 3) ?? angle;
}

/** The element with everything it is grouped with. */
export const groupOf = (
  element: SlideElement,
  elements: readonly SlideElement[],
): readonly SlideElement[] =>
  element.group === undefined ? [element] : elements.filter((item) => item.group === element.group);

/** The smallest box around all of them. */
export function boundsOf(boxes: readonly Box[]): Box {
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  return {
    x,
    y,
    w: Math.max(...boxes.map((box) => box.x + box.w)) - x,
    h: Math.max(...boxes.map((box) => box.y + box.h)) - y,
  };
}

export const touches = (a: Box, b: Box): boolean =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

export const ALIGNMENTS = ['left', 'center', 'right', 'top', 'middle', 'bottom'] as const;
export type Alignment = (typeof ALIGNMENTS)[number];
const PAGE: Box = { x: MARGIN, y: 0, w: SLIDE_WIDTH - MARGIN * 2, h: SLIDE_HEIGHT };

/** One box lines up with the page; several line up with each other. */
export function alignBoxes(boxes: readonly Box[], how: Alignment): readonly Box[] {
  const to = boxes.length === 1 ? PAGE : boundsOf(boxes);
  return boxes.map((box) => {
    const place = boxOf(box);
    switch (how) {
      case 'left':
        return { ...place, x: to.x };
      case 'center':
        return rounded({ ...place, x: to.x + (to.w - box.w) / 2 });
      case 'right':
        return { ...place, x: to.x + to.w - box.w };
      case 'top':
        return { ...place, y: to.y };
      case 'middle':
        return rounded({ ...place, y: to.y + (to.h - box.h) / 2 });
      case 'bottom':
        return { ...place, y: to.y + to.h - box.h };
    }
  });
}

/** Equal gaps between three or more, the outer two staying where they are. */
export function spreadBoxes(boxes: readonly Box[], along: 'x' | 'y'): readonly Box[] {
  const size = along === 'x' ? 'w' : 'h';
  const order = boxes.map((_, at) => at).sort((a, b) => boxes[a]![along] - boxes[b]![along]);
  const all = boundsOf(boxes);
  const gap =
    (all[size] - boxes.reduce((sum, box) => sum + box[size], 0)) / Math.max(1, boxes.length - 1);
  const placed = boxes.map(boxOf);
  let next = all[along];
  for (const at of order) {
    placed[at] = rounded({ ...placed[at]!, [along]: next });
    next += boxes[at]![size] + gap;
  }
  return placed;
}

/** What lies on a shape moves with it: the words on a card, the dot on a line. */
export function carriedBy(
  element: SlideElement,
  elements: readonly SlideElement[],
): readonly SlideElement[] {
  if (element.type !== 'rect') return [];
  const above = elements.slice(elements.indexOf(element) + 1);
  return above.filter(
    (item) =>
      item.x >= element.x &&
      item.y >= element.y &&
      item.x + item.w <= element.x + element.w &&
      item.y + item.h <= element.y + element.h,
  );
}

const overlap = (a: Box, b: Box): number =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** Where something new covers the least of what is there; the middle of the page when it can. */
export function placeNew(w: number, h: number, elements: readonly Box[]): Box {
  const [midX, midY] = [(SLIDE_WIDTH - w) / 2, (SLIDE_HEIGHT - h) / 2];
  const spots = (length: number, size: number, edge: number, mid: number): number[] => {
    const last = length - edge - size;
    if (last <= edge) return [mid];
    return [mid, ...Array.from({ length: 9 }, (_, at) => edge + ((last - edge) * at) / 8)];
  };
  const places = spots(SLIDE_WIDTH, w, MARGIN, midX).flatMap((x) =>
    spots(SLIDE_HEIGHT, h, 48, midY).map((y) => ({ x, y, w, h })),
  );
  const cost = (box: Box): number => {
    const covered = elements.reduce((sum, item) => sum + overlap(box, item), 0);
    // Of two equally free places the one nearer the middle.
    return covered * 100 + Math.hypot(box.x - midX, box.y - midY);
  };
  return rounded(places.reduce((best, box) => (cost(box) < cost(best) ? box : best)));
}
