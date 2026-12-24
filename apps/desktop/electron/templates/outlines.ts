// The outlines of shapes in Office files: drawn point by point there, or one of its own by name.

import type { Outline, Point } from './drawing.js';
import { kid, kidsOf, numberOf, type Xml } from './xml.js';

const round = (cx: number, cy: number, rx: number, ry: number, from = 0, sweep = 360): Point[] => {
  const steps = Math.max(2, Math.ceil(Math.abs(sweep) / 6));
  return Array.from({ length: steps + 1 }, (_, at): Point => {
    const turn = ((from + (sweep * at) / steps) * Math.PI) / 180;
    return [cx + rx * Math.cos(turn), cy + ry * Math.sin(turn)];
  });
};

/** A box with its corners rounded or cut: upper left, upper right, lower right, lower left. */
function cornered(
  w: number,
  h: number,
  sizes: readonly [number, number, number, number],
  isCut = false,
): Point[] {
  const centers: readonly Point[] = [
    [sizes[0], sizes[0]],
    [w - sizes[1], sizes[1]],
    [w - sizes[2], h - sizes[2]],
    [sizes[3], h - sizes[3]],
  ];
  return centers.flatMap(([cx, cy], at) => {
    const arc = round(cx, cy, sizes[at]!, sizes[at]!, 180 + at * 90, 90);
    return isCut ? [arc[0]!, arc.at(-1)!] : arc;
  });
}

const star = (corners: number, inner: number, w: number, h: number): Point[] =>
  Array.from({ length: corners * 2 }, (_, at): Point => {
    const turn = (at * Math.PI) / corners - Math.PI / 2;
    const reach = at % 2 === 0 ? 0.5 : inner;
    return [w * (0.5 + Math.cos(turn) * reach), h * (0.5 + Math.sin(turn) * reach)];
  });
const regular = (corners: number, w: number, h: number): Point[] =>
  Array.from({ length: corners }, (_, at): Point => {
    const turn = (at * 2 * Math.PI) / corners - Math.PI / 2;
    return [w * (0.5 + Math.cos(turn) / 2), h * (0.5 + Math.sin(turn) / 2)];
  });
/** One of the shapes Office has by name; null for those that are not known here. */
export function namedOutline(
  name: string,
  given: readonly number[],
  w: number,
  h: number,
): Outline | null {
  const small = Math.min(w, h);
  const part = (at: number, usual: number): number => ((given[at] ?? usual) / 100_000) * small;
  const share = (at: number, usual: number): number => (given[at] ?? usual) / 100_000;
  const degrees = (at: number, usual: number): number => (given[at] ?? usual) / 60_000;
  const [cx, cy] = [w / 2, h / 2];
  const arrow = (length: number, across: number): Point[] => {
    const head = Math.min(length, share(1, 50_000) * Math.min(length, across));
    const [top, bottom] = [
      across * (0.5 - share(0, 50_000) / 2),
      across * (0.5 + share(0, 50_000) / 2),
    ];
    return [
      ...([
        [0, top],
        [length - head, top],
        [length - head, 0],
        [length, across / 2],
      ] as Point[]),
      ...([
        [length - head, across],
        [length - head, bottom],
        [0, bottom],
      ] as Point[]),
    ];
  };
  switch (name) {
    case 'ellipse':
    case 'flowChartConnector':
    case 'cloud':
      return [round(cx, cy, cx, cy)];
    case 'roundRect':
    case 'flowChartAlternateProcess':
      return [cornered(w, h, Array(4).fill(part(0, 16_667)) as never)];
    case 'flowChartTerminator':
      return [cornered(w, h, Array(4).fill(small / 2) as never)];
    case 'round1Rect':
      return [cornered(w, h, [0, part(0, 16_667), 0, 0])];
    case 'round2SameRect': {
      const [top, bottom] = [part(0, 16_667), part(1, 0)];
      return [cornered(w, h, [top, top, bottom, bottom])];
    }
    case 'round2DiagRect': {
      const [one, other] = [part(0, 16_667), part(1, 0)];
      return [cornered(w, h, [one, other, one, other])];
    }
    case 'snip1Rect':
      return [cornered(w, h, [0, part(0, 16_667), 0, 0], true)];
    case 'snip2SameRect': {
      const [top, bottom] = [part(0, 16_667), part(1, 0)];
      return [cornered(w, h, [top, top, bottom, bottom], true)];
    }
    case 'snip2DiagRect': {
      const [one, other] = [part(0, 0), part(1, 16_667)];
      return [cornered(w, h, [one, other, one, other], true)];
    }
    case 'octagon':
      return [cornered(w, h, Array(4).fill(part(0, 29_289)) as never, true)];
    case 'triangle':
    case 'flowChartExtract':
      return [
        [
          [share(0, 50_000) * w, 0],
          [w, h],
          [0, h],
        ],
      ];
    case 'rtTriangle':
      return [
        [
          [0, 0],
          [w, h],
          [0, h],
        ],
      ];
    case 'diamond':
    case 'flowChartDecision':
      return [
        [
          [cx, 0],
          [w, cy],
          [cx, h],
          [0, cy],
        ],
      ];
    case 'parallelogram':
    case 'flowChartInputOutput': {
      const by = part(0, 25_000);
      return [
        [
          [by, 0],
          [w, 0],
          [w - by, h],
          [0, h],
        ],
      ];
    }
    case 'trapezoid': {
      const by = part(0, 25_000);
      return [
        [
          [by, 0],
          [w - by, 0],
          [w, h],
          [0, h],
        ],
      ];
    }
    case 'homePlate':
    case 'flowChartOffpageConnector': {
      const by = part(0, 50_000);
      return [
        [
          [0, 0],
          [w - by, 0],
          [w, cy],
          [w - by, h],
          [0, h],
        ],
      ];
    }
    case 'chevron': {
      const by = part(0, 50_000);
      return [
        [
          [0, 0],
          [w - by, 0],
          [w, cy],
          [w - by, h],
          [0, h],
          [by, cy],
        ],
      ];
    }
    case 'hexagon':
    case 'flowChartPreparation': {
      const by = part(0, 25_000);
      return [
        [
          [0, cy],
          [by, 0],
          [w - by, 0],
          [w, cy],
          [w - by, h],
          [by, h],
        ],
      ];
    }
    case 'pentagon':
      return [regular(5, w, h)];
    case 'heptagon':
      return [regular(7, w, h)];
    case 'decagon':
      return [regular(10, w, h)];
    case 'dodecagon':
      return [regular(12, w, h)];
    case 'star4':
    case 'star5':
    case 'star6':
    case 'star7':
    case 'star8':
    case 'star10':
    case 'star12':
    case 'star16':
    case 'star24':
    case 'star32':
      return [star(Number(name.slice(4)), name === 'star5' ? 0.19 : share(0, 37_500), w, h)];
    case 'rightArrow':
      return [arrow(w, h)];
    case 'leftArrow':
      return [arrow(w, h).map(([x, y]): Point => [w - x, y])];
    case 'downArrow':
      return [arrow(h, w).map(([x, y]): Point => [y, x])];
    case 'upArrow':
      return [arrow(h, w).map(([x, y]): Point => [y, h - x])];
    case 'plus':
    case 'mathPlus': {
      const by = part(0, 25_000);
      return [
        [
          ...([
            [by, 0],
            [w - by, 0],
            [w - by, by],
            [w, by],
            [w, h - by],
            [w - by, h - by],
          ] as Point[]),
          ...([
            [w - by, h],
            [by, h],
            [by, h - by],
            [0, h - by],
            [0, by],
            [by, by],
          ] as Point[]),
        ],
      ];
    }
    case 'donut': {
      const by = part(0, 25_000);
      return [round(cx, cy, cx, cy), round(cx, cy, cx - by, cy - by, 0, -360)];
    }
    case 'frame': {
      const by = part(0, 12_500);
      return [
        [
          [0, 0],
          [w, 0],
          [w, h],
          [0, h],
        ],
        [
          [by, by],
          [by, h - by],
          [w - by, h - by],
          [w - by, by],
        ],
      ];
    }
    case 'halfFrame': {
      const [across, down] = [part(1, 33_333), part(0, 33_333)];
      return [
        [
          [0, 0],
          [w, 0],
          [w - down * (w / h), down],
          [across, down],
          [across, h - across * (h / w)],
          [0, h],
        ],
      ];
    }
    case 'corner': {
      const [across, down] = [part(1, 50_000), part(0, 50_000)];
      return [
        [
          [0, 0],
          [across, 0],
          [across, h - down],
          [w, h - down],
          [w, h],
          [0, h],
        ],
      ];
    }
    case 'diagStripe': {
      const by = share(0, 50_000);
      return [
        [
          [0, h * by],
          [w * by, 0],
          [w, 0],
          [0, h],
        ],
      ];
    }
    case 'pie':
    case 'chord':
    case 'arc': {
      const [from, to] = [
        degrees(0, name === 'arc' ? 16_200_000 : 0),
        degrees(1, name === 'arc' ? 0 : 16_200_000),
      ];
      const sweep = (((to - from) % 360) + 360) % 360 || 360;
      const edge = round(cx, cy, cx, cy, from, sweep);
      return [name === 'pie' ? [...edge, [cx, cy]] : edge];
    }
    case 'blockArc': {
      const [from, to, by] = [degrees(0, 10_800_000), degrees(1, 0), part(2, 25_000)];
      const sweep = (((to - from) % 360) + 360) % 360 || 360;
      return [
        [
          ...round(cx, cy, cx, cy, from, sweep),
          ...round(cx, cy, cx - by, cy - by, from + sweep, -sweep),
        ],
      ];
    }
    case 'teardrop':
      return [[...round(cx, cy, cx, cy, 0, 270), [w, 0]]];
    case 'wedgeRectCallout':
    case 'wedgeRoundRectCallout':
    case 'wedgeEllipseCallout': {
      const tip: Point = [cx + share(0, -20_833) * w, cy + share(1, 62_500) * h];
      const body =
        name === 'wedgeEllipseCallout'
          ? round(cx, cy, cx, cy)
          : cornered(
              w,
              h,
              Array(4).fill(name === 'wedgeRectCallout' ? 0 : part(2, 16_667)) as never,
            );
      const foot: Point[] =
        tip[1] > h || tip[1] < 0
          ? [
              [w * 0.2, cy],
              [w * 0.4, cy],
            ]
          : [
              [cx, h * 0.3],
              [cx, h * 0.6],
            ];
      return [body, clockwise([foot[0]!, foot[1]!, tip])];
    }
    case 'rect':
    case 'flowChartProcess':
    case 'flowChartPredefinedProcess':
    case 'snipRoundRect':
    case 'can':
    case 'cube':
    case 'bevel':
    case 'foldedCorner':
    case 'plaque':
    case 'wave':
    case 'flowChartDocument':
    case 'textBox':
      return [
        [
          [0, 0],
          [w, 0],
          [w, h],
          [0, h],
        ],
      ];
    default:
      return null;
  }
}

/** All rings one way around, so that those that lie over each other do not cancel out. */
export const clockwise = (ring: readonly Point[]): readonly Point[] => {
  const area = ring.reduce((sum, [x, y], at) => {
    const [nextX, nextY] = ring[(at + 1) % ring.length]!;
    return sum + x * nextY - nextX * y;
  }, 0);
  return area < 0 ? [...ring].reverse() : ring;
};

/** The numbers a shape is drawn by may be worked out from its size first. */
function guides(node: Xml, w: number, h: number): (word: string | undefined) => number {
  const [small, large] = [Math.min(w, h), Math.max(w, h)];
  const known = new Map<string, number>([
    ...Object.entries({ w, h, l: 0, t: 0, r: w, b: h, hc: w / 2, vc: h / 2, ss: small, ls: large }),
    ...[2, 3, 4, 5, 6, 8, 10, 12, 16, 32].flatMap((n): [string, number][] => [
      [`wd${n}`, w / n],
      [`hd${n}`, h / n],
      [`ssd${n}`, small / n],
    ]),
    ...Object.entries({ cd2: 10_800_000, cd4: 5_400_000, cd8: 2_700_000, '3cd4': 16_200_000 }),
  ]);
  const read = (word: string | undefined): number => known.get(word ?? '') ?? (Number(word) || 0);
  const turn = (angle: number): number => (angle / 60_000 / 180) * Math.PI;
  for (const { attrs } of [
    ...kidsOf(kid(node, 'avLst'), 'gd'),
    ...kidsOf(kid(node, 'gdLst'), 'gd'),
  ]) {
    const [act, ...words] = (attrs.fmla ?? '').trim().split(/\s+/);
    const [x = 0, y = 0, z = 0] = words.map(read);
    const results: Readonly<Record<string, () => number>> = {
      val: () => x,
      '*/': () => (z === 0 ? 0 : (x * y) / z),
      '+-': () => x + y - z,
      '+/': () => (z === 0 ? 0 : (x + y) / z),
      '?:': () => (x > 0 ? y : z),
      abs: () => Math.abs(x),
      sqrt: () => Math.sqrt(Math.max(0, x)),
      max: () => Math.max(x, y),
      min: () => Math.min(x, y),
      pin: () => Math.min(z, Math.max(x, y)),
      sin: () => x * Math.sin(turn(y)),
      cos: () => x * Math.cos(turn(y)),
      tan: () => x * Math.tan(turn(y)),
      at2: () => (Math.atan2(y, x) * 180 * 60_000) / Math.PI,
      mod: () => Math.hypot(x, y, z),
      cat2: () => x * Math.cos(Math.atan2(z, y)),
      sat2: () => x * Math.sin(Math.atan2(z, y)),
    };
    known.set(attrs.name ?? '', results[act ?? '']?.() ?? 0);
  }
  return read;
}

export interface DrawnPath {
  readonly outline: Outline;
  readonly isFilled: boolean;
  readonly isClosed: boolean;
}
/** A shape drawn point by point, as large as its box. */
export function drawnPaths(node: Xml, w: number, h: number): readonly DrawnPath[] {
  return kidsOf(kid(node, 'pathLst'), 'path').map((path) => {
    const [across, down] = [numberOf(path, 'w') || w, numberOf(path, 'h') || h];
    const read = guides(node, across, down);
    const rings: Point[][] = [];
    let isClosed = false;
    const at = (one: Xml | undefined): Point => [read(one?.attrs.x), read(one?.attrs.y)];
    for (const step of path.kids) {
      const ring = rings.at(-1) ?? [];
      const last = ring.at(-1) ?? [0, 0];
      const points = kidsOf(step, 'pt').map(at);
      if (step.name === 'moveTo') rings.push([points[0] ?? [0, 0]]);
      else if (step.name === 'close') isClosed = true;
      else if (step.name === 'lnTo') ring.push(points[0] ?? last);
      else if (step.name === 'cubicBezTo' || step.name === 'quadBezTo')
        ring.push(...curved([last, ...points]));
      else if (step.name === 'arcTo') {
        const [rx, ry] = [read(step.attrs.wR), read(step.attrs.hR)];
        const [from, sweep] = [read(step.attrs.stAng) / 60_000, read(step.attrs.swAng) / 60_000];
        const [begin] = round(0, 0, rx, ry, from, 1);
        const [cx, cy] = [last[0] - begin![0], last[1] - begin![1]];
        ring.push(...round(cx, cy, rx, ry, from, sweep).slice(1));
      }
    }
    const outline = rings.map((ring) =>
      ring.map(([x, y]): Point => [(x / across) * w, (y / down) * h]),
    );
    return { outline, isClosed, isFilled: path.attrs.fill !== 'none' };
  });
}

/** Points along a curve, near enough to each other to look like one. */
function curved(points: readonly Point[]): Point[] {
  const steps = 14;
  return Array.from({ length: steps }, (_, at): Point => {
    let line = points;
    const share = (at + 1) / steps;
    while (line.length > 1)
      line = line.slice(1).map(([x, y], i): Point => {
        const [px, py] = line[i]!;
        return [px + (x - px) * share, py + (y - py) * share];
      });
    return line[0]!;
  });
}

/** The line along an outline, as something that can be filled. */
export function strokeOf(outline: Outline, width: number, isClosed: boolean): Outline {
  const half = width / 2;
  return outline.flatMap((ring) => {
    const points = isClosed ? [...ring, ring[0]!] : ring;
    return points.flatMap(([x, y], at) => {
      const joint = clockwise(round(x, y, half, half).filter((_, i) => i % 6 === 0));
      const next = points[at + 1];
      if (!next) return width > 2 ? [joint] : [];
      const length = Math.hypot(next[0] - x, next[1] - y);
      if (length === 0) return [];
      const [nx, ny] = [(-(next[1] - y) / length) * half, ((next[0] - x) / length) * half];
      const side: Point[] = [
        [x + nx, y + ny],
        [next[0] + nx, next[1] + ny],
        [next[0] - nx, next[1] - ny],
        [x - nx, y - ny],
      ];
      return [clockwise(side), ...(width > 2 ? [joint] : [])];
    });
  });
}
