// Paints outlines into a picture. A shape Space has no counterpart for keeps its look this way:
// curves drawn by hand, gradients, and whatever else a designer has put behind the words.

import { deflateSync } from 'node:zlib';
import type { Gradient, Tint } from './theme.js';

export type Point = readonly [x: number, y: number];
/** Closed outlines; where one lies inside another it leaves a hole. */
export type Outline = readonly (readonly Point[])[];
export type Paint = Tint | Gradient;

const channels = (hex: string): readonly number[] =>
  [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}
/** The color of a paint at a place, as red, green, blue and how much of it there is. */
function painter(paint: Paint, box: Box): (x: number, y: number) => readonly number[] {
  if ('hex' in paint) {
    const color = [...channels(paint.hex), paint.alpha];
    return () => color;
  }
  const stops = paint.stops.map((stop) => ({
    at: stop.at,
    color: [...channels(stop.hex), stop.alpha],
  }));
  const [cx, cy] = [box.x + box.w / 2, box.y + box.h / 2];
  const turn = ((paint.angle ?? 0) * Math.PI) / 180;
  const [dx, dy] = [Math.cos(turn), Math.sin(turn)];
  const reach = Math.abs(box.w * dx) + Math.abs(box.h * dy) || 1;
  return (x, y) => {
    const share =
      paint.angle === null
        ? Math.hypot((x - cx) / (box.w || 1), (y - cy) / (box.h || 1)) * Math.SQRT2
        : ((x - cx) * dx + (y - cy) * dy) / reach + 0.5;
    const next = stops.findIndex((stop) => stop.at >= share);
    if (next <= 0) return (next === 0 ? stops[0]! : stops.at(-1)!).color;
    const [from, to] = [stops[next - 1]!, stops[next]!];
    const part = (share - from.at) / (to.at - from.at || 1);
    return from.color.map((value, at) => value + (to.color[at]! - value) * part);
  };
}

const LINES = 4;
export class Drawing {
  private readonly data: Uint8Array;
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.data = new Uint8Array(width * height * 4);
  }

  /** Fills outlines; the edges are soft, by how much of each pixel lies inside. */
  fill(outline: Outline, paint: Paint, isEvenOdd = false): void {
    const points = outline.flat();
    if (points.length === 0) return;
    const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
    const edge = (values: readonly number[], most: boolean): number =>
      values.reduce((a, b) => (most ? Math.max(a, b) : Math.min(a, b)));
    const [left, top] = [edge(xs, false), edge(ys, false)];
    const box = { x: left, y: top, w: edge(xs, true) - left, h: edge(ys, true) - top };
    const color = painter(paint, box);
    const edges = outline.flatMap((ring) =>
      ring.flatMap((from, at) => {
        const to = ring[(at + 1) % ring.length]!;
        return from[1] === to[1]
          ? []
          : [from[1] < to[1] ? { a: from, b: to, way: 1 } : { a: to, b: from, way: -1 }];
      }),
    );
    edges.sort((one, other) => one.a[1] - other.a[1]);
    const reach = [
      Math.max(0, Math.floor(box.x)),
      Math.min(this.width, Math.ceil(box.x + box.w)),
    ] as const;
    let [begun, open]: [number, typeof edges] = [0, []];
    const last = Math.min(this.height, Math.ceil(box.y + box.h));
    for (let y = Math.max(0, Math.floor(box.y)); y < last; y += 1) {
      const cover = new Float32Array(this.width + 1);
      for (let line = 0; line < LINES; line += 1) {
        const at = y + (line + 0.5) / LINES;
        for (; begun < edges.length && edges[begun]!.a[1] <= at; begun += 1)
          open.push(edges[begun]!);
        open = open.filter(({ b }) => b[1] > at);
        const cuts = open
          .map(({ a, b, way }) => ({
            x: a[0] + ((at - a[1]) / (b[1] - a[1])) * (b[0] - a[0]),
            way,
          }))
          .sort((a, b) => a.x - b.x);
        let inside = 0;
        cuts.forEach(({ x, way }, i) => {
          inside += isEvenOdd ? 1 : way;
          const isIn = isEvenOdd ? inside % 2 !== 0 : inside !== 0;
          if (isIn && cuts[i + 1]) this.span(cover, x, cuts[i + 1]!.x);
        });
      }
      this.blend(y, reach, cover, color);
    }
  }

  private span(cover: Float32Array, from: number, to: number): void {
    const [a, b] = [Math.max(0, from), Math.min(this.width, to)];
    for (let x = Math.floor(a); x < b; x += 1)
      cover[x]! += (Math.min(b, x + 1) - Math.max(a, x)) / LINES;
  }

  /** Runs for every pixel of every shape, so nothing is made anew in it. */
  private blend(
    y: number,
    [from, to]: readonly [number, number],
    cover: Float32Array,
    color: (x: number, y: number) => readonly number[],
  ): void {
    const { data } = this;
    for (let x = from; x < to; x += 1) {
      if (cover[x]! <= 0.002) continue;
      const tint = color(x + 0.5, y + 0.5);
      const at = (y * this.width + x) * 4;
      const over = tint[3]! * Math.min(1, cover[x]!);
      const under = (data[at + 3]! / 255) * (1 - over);
      const all = over + under;
      if (all === 0) continue;
      for (let i = 0; i < 3; i += 1)
        data[at + i] = Math.round((tint[i]! * over + data[at + i]! * under) / all);
      data[at + 3] = Math.round(all * 255);
    }
  }

  png(): Buffer {
    const row = this.width * 4;
    const raw = Buffer.alloc((row + 1) * this.height);
    for (let y = 0; y < this.height; y += 1) {
      const at = y * (row + 1);
      // Each pixel as the difference to the one beside it, which packs far better.
      raw[at] = 1;
      for (let i = 0; i < row; i += 1) {
        const value = this.data[y * row + i]!;
        raw[at + 1 + i] = i < 4 ? value : value - this.data[y * row + i - 4]!;
      }
    }
    const head = Buffer.alloc(13);
    head.writeUInt32BE(this.width, 0);
    head.writeUInt32BE(this.height, 4);
    head.set([8, 6, 0, 0, 0], 8);
    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      ...[
        chunk('IHDR', head),
        chunk('IDAT', deflateSync(raw, { level: 9 })),
        chunk('IEND', Buffer.alloc(0)),
      ],
    ]);
  }
}

const TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function chunk(kind: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(kind, 'latin1'), data]);
  let sum = 0xffffffff;
  for (const byte of body) sum = TABLE[(sum ^ byte) & 255]! ^ (sum >>> 8);
  const [size, check] = [Buffer.alloc(4), Buffer.alloc(4)];
  size.writeUInt32BE(data.length);
  check.writeUInt32BE((sum ^ 0xffffffff) >>> 0);
  return Buffer.concat([size, body, check]);
}
