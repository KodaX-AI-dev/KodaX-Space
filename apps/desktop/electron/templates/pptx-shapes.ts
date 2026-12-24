// Shapes on their way from a PPTX onto a page: where they lie, how they are drawn, and what they
// become here. One that has a counterpart stays a shape; any other becomes a picture of itself.

import { SLIDE_WIDTH, type SlideElement, type SlideShape } from '@kodax-space/space-ipc-schema';
import { Drawing, type Outline, type Paint, type Point } from './drawing.js';
import { strokeOf } from './outlines.js';
import { numberOf, kid, type Xml } from './xml.js';

/** A box in pixels of the page, turned around its middle and mirrored in it. */
export interface Frame {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly rotate: number;
  readonly flipX: boolean;
  readonly flipY: boolean;
}
export type Place = (frame: Frame) => Frame;

const EMU = 12_700;
/** What a file says about where something lies, in points. */
export function frameIn(xfrm: Xml | null): Frame | null {
  const [off, ext] = [kid(xfrm, 'off'), kid(xfrm, 'ext')];
  if (!xfrm || !off || !ext) return null;
  return {
    ...{ x: (numberOf(off, 'x') ?? 0) / EMU, y: (numberOf(off, 'y') ?? 0) / EMU },
    ...{ w: (numberOf(ext, 'cx') ?? 0) / EMU, h: (numberOf(ext, 'cy') ?? 0) / EMU },
    rotate: (numberOf(xfrm, 'rot') ?? 0) / 60_000,
    flipX: xfrm.attrs.flipH === '1' || xfrm.attrs.flipH === 'true',
    flipY: xfrm.attrs.flipV === '1' || xfrm.attrs.flipV === 'true',
  };
}

const turnedAround = ([x, y]: Point, cx: number, cy: number, degrees: number): Point => {
  const turn = (degrees * Math.PI) / 180;
  const [dx, dy] = [x - cx, y - cy];
  return [
    cx + dx * Math.cos(turn) - dy * Math.sin(turn),
    cy + dx * Math.sin(turn) + dy * Math.cos(turn),
  ];
};

/** Things in a group lie on a sheet of their own, which is then scaled, mirrored and turned. */
export function placeInGroup(xfrm: Xml | null, outer: Place): Place {
  const own = frameIn(xfrm);
  if (!own) return outer;
  const [from, size] = [kid(xfrm, 'chOff'), kid(xfrm, 'chExt')];
  const [left, top] = [(numberOf(from, 'x') ?? 0) / EMU, (numberOf(from, 'y') ?? 0) / EMU];
  const across = own.w / ((numberOf(size, 'cx') ?? 0) / EMU || own.w || 1);
  const down = own.h / ((numberOf(size, 'cy') ?? 0) / EMU || own.h || 1);
  const [cx, cy] = [own.x + own.w / 2, own.y + own.h / 2];
  return (frame) => {
    const [w, h] = [frame.w * across, frame.h * down];
    let middle: Point = [
      own.x + (frame.x - left) * across + w / 2,
      own.y + (frame.y - top) * down + h / 2,
    ];
    if (own.flipX) middle = [2 * cx - middle[0], middle[1]];
    if (own.flipY) middle = [middle[0], 2 * cy - middle[1]];
    middle = turnedAround(middle, cx, cy, own.rotate);
    return outer({
      ...{ x: middle[0] - w / 2, y: middle[1] - h / 2, w, h },
      rotate: (own.flipX !== own.flipY ? -frame.rotate : frame.rotate) + own.rotate,
      flipX: frame.flipX !== own.flipX,
      flipY: frame.flipY !== own.flipY,
    });
  };
}

/** Something drawn, with nothing written in it. */
export interface Drawn {
  readonly frame: Frame;
  /** Within its box, before it is turned. */
  readonly outline: Outline;
  readonly isClosed: boolean;
  readonly isEvenOdd: boolean;
  readonly fill: Paint | null;
  readonly line: { readonly paint: Paint; readonly width: number } | null;
  /** What it is here, when there is a counterpart. */
  readonly native: SlideElement | null;
}

const SHAPES: Readonly<Record<string, SlideShape>> = {
  ...{ roundRect: 'round', flowChartAlternateProcess: 'round', flowChartTerminator: 'pill' },
  ...{ ellipse: 'ellipse', flowChartConnector: 'ellipse', diamond: 'diamond' },
  ...{ flowChartDecision: 'diamond', triangle: 'triangle', rightArrow: 'arrow', star5: 'star' },
};
const PLAIN = new Set(['rect', 'flowChartProcess', 'textBox', 'flowChartPredefinedProcess']);
/** The shape of the same kind here; null when there is none. Undefined is a plain rectangle. */
export function shapeHere(
  name: string,
  adjusted: readonly number[],
): SlideShape | undefined | null {
  if (PLAIN.has(name)) return undefined;
  const shape = SHAPES[name];
  if (!shape) return null;
  if (shape === 'round') return (adjusted[0] ?? 16_667) > 38_000 ? 'pill' : 'round';
  // One that was pulled out of its usual form is another shape.
  return ['ellipse', 'pill', 'diamond'].includes(shape) || adjusted.length === 0 ? shape : null;
}

export const within = (value: number, least: number, most: number): number =>
  Math.min(most, Math.max(least, value));
/** Numbers as short as they can be without anything being seen of it. */
export const near = (value: number): number => Math.round(value * 10) / 10;
export const angleOf = (degrees: number): number => {
  const turned = ((degrees % 360) + 360) % 360;
  return near(turned > 180 ? turned - 360 : turned);
};
export function boxOf({ x, y, w, h }: Frame): Pick<Frame, 'x' | 'y' | 'w' | 'h'> {
  return {
    ...{ x: near(within(x, -SLIDE_WIDTH, SLIDE_WIDTH * 2)), y: near(within(y, -720, 1440)) },
    ...{ w: near(within(w, 1, SLIDE_WIDTH * 2)), h: near(within(h, 1, 1440)) },
  };
}

/** An outline as it lies on the page. */
function onPage({ frame, outline }: Drawn): Outline {
  const { x, y, w, h, rotate, flipX, flipY } = frame;
  return outline.map((ring) =>
    ring.map(
      ([px, py]): Point =>
        turnedAround(
          [x + (flipX ? w - px : px), y + (flipY ? h - py : py)],
          x + w / 2,
          y + h / 2,
          rotate,
        ),
    ),
  );
}

const MOST = 1600;
/** How far up and down the edges run that are to be painted, which is what painting takes. */
export function effortOf(drawn: readonly Drawn[]): number {
  const heights = (ring: readonly Point[]): number =>
    ring.reduce((sum, [, y], at) => sum + Math.abs(y - ring[(at + 1) % ring.length]![1]), 0);
  return drawn.reduce((sum, one) => {
    // A line is painted as the outline around it.
    const times = (one.fill ? 1 : 0) + (one.line ? 3 : 0);
    return sum + onPage(one).reduce((all, ring) => all + heights(ring), 0) * times;
  }, 0);
}

/** One picture of several things lying over each other, no larger than what is seen of them. */
export function pictured(
  drawn: readonly Drawn[],
): { readonly png: Buffer; readonly box: ReturnType<typeof boxOf> } | null {
  const laid = drawn.map((one) => ({ one, outline: onPage(one) }));
  const points = laid.flatMap(({ one, outline }) => {
    const by = one.line ? one.line.width / 2 : 0;
    return outline.flat().flatMap(([x, y]): Point[] => [
      [x - by, y - by],
      [x + by, y + by],
    ]);
  });
  if (points.length === 0) return null;
  const edge = (at: 0 | 1, most: boolean): number =>
    points.reduce(
      (now, point) => (most ? Math.max(now, point[at]) : Math.min(now, point[at])),
      most ? -1e9 : 1e9,
    );
  const [left, top] = [within(edge(0, false), 0, SLIDE_WIDTH), within(edge(1, false), 0, 720)];
  const [right, bottom] = [within(edge(0, true), 0, SLIDE_WIDTH), within(edge(1, true), 0, 720)];
  const [w, h] = [right - left, bottom - top];
  if (w < 1 || h < 1) return null;
  const scale = Math.min(2, MOST / w, MOST / h);
  const drawing = new Drawing(
    Math.max(1, Math.round(w * scale)),
    Math.max(1, Math.round(h * scale)),
  );
  const moved = (outline: Outline): Outline =>
    outline.map((ring) => ring.map(([x, y]): Point => [(x - left) * scale, (y - top) * scale]));
  for (const { one, outline } of laid) {
    const rings = moved(outline);
    if (one.fill) drawing.fill(rings, one.fill, one.isEvenOdd);
    if (one.line)
      drawing.fill(
        strokeOf(rings, Math.max(1, one.line.width * scale), one.isClosed),
        one.line.paint,
      );
  }
  return {
    png: drawing.png(),
    box: boxOf({ x: left, y: top, w, h, rotate: 0, flipX: false, flipY: false }),
  };
}
