// The outlines of the shapes, as a path in a box, and the room for words inside of them.

import type { BoardBox, BoardShape } from './boards.js';

const polygon = (points: readonly (readonly [number, number])[], w: number, h: number): string =>
  `M${points.map(([x, y]) => `${round(x * w)} ${round(y * h)}`).join('L')}Z`;
const round = (value: number): number => Math.round(value * 100) / 100;

function rounded(w: number, h: number, radius: number): string {
  const r = Math.min(radius, w / 2, h / 2);
  const [right, bottom] = [round(w - r), round(h - r)];
  return `M${r} 0H${right}A${r} ${r} 0 0 1 ${w} ${r}V${bottom}A${r} ${r} 0 0 1 ${right} ${h}H${r}A${r} ${r} 0 0 1 0 ${bottom}V${r}A${r} ${r} 0 0 1 ${r} 0Z`;
}
const STAR = Array.from({ length: 10 }, (_, at): readonly [number, number] => {
  const [angle, reach] = [(at * Math.PI) / 5 - Math.PI / 2, at % 2 === 0 ? 0.5 : 0.22];
  return [0.5 + Math.cos(angle) * reach, 0.5 + Math.sin(angle) * reach];
});

export function boardShapePath(shape: BoardShape, w: number, h: number): string {
  switch (shape) {
    case 'rect':
      return rounded(w, h, 3);
    case 'round':
      return rounded(w, h, 12);
    case 'pill':
      return rounded(w, h, h / 2);
    case 'ellipse':
      return `M0 ${h / 2}A${w / 2} ${h / 2} 0 1 1 ${w} ${h / 2}A${w / 2} ${h / 2} 0 1 1 0 ${h / 2}Z`;
    case 'diamond':
      return polygon(
        [
          [0.5, 0],
          [1, 0.5],
          [0.5, 1],
          [0, 0.5],
        ],
        w,
        h,
      );
    case 'triangle':
      return polygon(
        [
          [0.5, 0],
          [1, 1],
          [0, 1],
        ],
        w,
        h,
      );
    case 'hexagon': {
      const cut = Math.min(0.25, (h * 0.5) / w);
      return polygon(
        [
          [cut, 0],
          [1 - cut, 0],
          [1, 0.5],
          [1 - cut, 1],
          [cut, 1],
          [0, 0.5],
        ],
        w,
        h,
      );
    }
    case 'parallelogram': {
      const cut = Math.min(0.25, (h * 0.4) / w);
      return polygon(
        [
          [cut, 0],
          [1, 0],
          [1 - cut, 1],
          [0, 1],
        ],
        w,
        h,
      );
    }
    case 'star':
      return polygon(STAR, w, h);
    case 'cylinder': {
      const lid = round(Math.min(h * 0.16, 18));
      const [mid, low] = [round(w / 2), round(h - lid)];
      return `M0 ${lid}A${mid} ${lid} 0 0 1 ${w} ${lid}V${low}A${mid} ${lid} 0 0 1 0 ${low}ZM0 ${lid}A${mid} ${lid} 0 0 0 ${w} ${lid}`;
    }
    case 'document': {
      const wave = round(Math.min(h * 0.14, 16));
      const low = round(h - wave);
      return `M0 0H${w}V${low}C${round(w * 0.75)} ${round(low - wave)} ${round(w * 0.62)} ${round(low - wave * 0.6)} ${round(w / 2)} ${low}S${round(w * 0.2)} ${round(h + wave * 0.4)} 0 ${low}Z`;
    }
    case 'cloud': {
      const at = (x: number, y: number): string => `${round(x * w)} ${round(y * h)}`;
      return `M${at(0.22, 0.92)}C${at(-0.06, 0.95)} ${at(-0.05, 0.52)} ${at(0.14, 0.5)}C${at(0.1, 0.16)} ${at(0.36, 0.06)} ${at(0.46, 0.2)}C${at(0.58, -0.06)} ${at(0.88, 0.06)} ${at(0.84, 0.36)}C${at(1.06, 0.4)} ${at(1.05, 0.93)} ${at(0.78, 0.92)}Z`;
    }
  }
}

/** Where the words have room, in the box of the shape. */
export function boardTextRoom(shape: BoardShape, w: number, h: number): BoardBox {
  const inset = (left: number, top: number, right = left, bottom = top): BoardBox => ({
    ...{ x: left, y: top },
    ...{ w: Math.max(1, w - left - right), h: Math.max(1, h - top - bottom) },
  });
  switch (shape) {
    case 'diamond':
      return inset(w * 0.2, h * 0.2);
    case 'ellipse':
      return inset(w * 0.12, h * 0.12);
    case 'triangle':
      return inset(w * 0.24, h * 0.44, w * 0.24, h * 0.06);
    case 'star':
      return inset(w * 0.28, h * 0.32);
    case 'hexagon':
    case 'parallelogram':
      return inset(Math.min(w * 0.2, h * 0.4), 6);
    case 'cylinder':
      return inset(10, Math.min(h * 0.32, 36), 10, 6);
    case 'cloud':
      return inset(w * 0.16, h * 0.24, w * 0.16, h * 0.12);
    case 'document':
      return inset(10, 6, 10, Math.min(h * 0.24, 26));
    default:
      return inset(10, 6);
  }
}
