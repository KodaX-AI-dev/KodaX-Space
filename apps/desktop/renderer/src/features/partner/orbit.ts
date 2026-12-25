// Where the works on the home page are: on three rings around what is being asked for, each ring
// further out, larger and slower than the one inside of it.

export interface Place {
  readonly ring: 0 | 1 | 2;
  /** Where on its ring it starts, in radians. */
  readonly angle: number;
  /** A little askew, as if put there by hand, in degrees. */
  readonly tilt: number;
}

interface Ring {
  readonly count: number;
  /** Half its width and height, as shares of the page's. */
  readonly x: number;
  readonly y: number;
  /** Never closer to the middle than this, in pixels: the line and what is around it are there. */
  readonly least: { readonly x: number; readonly y: number };
  /** How far those that are wanted come in from it. */
  readonly pull: number;
  /** How large the works on it are. */
  readonly size: number;
  /** Radians in a second; the one in the middle goes the other way. */
  readonly speed: number;
}

export const RINGS: readonly [Ring, Ring, Ring] = [
  { count: 8, x: 0.41, y: 0.41, least: { x: 520, y: 304 }, pull: 1, size: 0.76, speed: 0.03 },
  { count: 11, x: 0.52, y: 0.58, least: { x: 600, y: 350 }, pull: 0.88, size: 1.1, speed: -0.022 },
  { count: 13, x: 0.69, y: 0.8, least: { x: 735, y: 450 }, pull: 0.72, size: 1.55, speed: 0.016 },
];

export const PLACES: readonly Place[] = RINGS.flatMap(({ count }, ring) =>
  Array.from({ length: count }, (_, at) => ({
    ring: ring as Place['ring'],
    angle: (at / count) * Math.PI * 2 + ring * 0.35,
    tilt: (((at * 5 + ring * 3) % 11) - 5) * 1.1,
  })),
);

/** Where a work is after the rings have turned for so long, from the middle of the page. */
export function orbitPoint(
  { ring, angle }: Place,
  turned: number,
  page: { readonly width: number; readonly height: number },
): { readonly x: number; readonly y: number } {
  const { x, y, least, speed } = RINGS[ring];
  const now = angle + turned * speed;
  return {
    x: Math.cos(now) * Math.max(page.width * x, least.x),
    y: Math.sin(now) * Math.max(page.height * y, least.y),
  };
}

/** How much larger something in the row becomes with the pointer this far from its middle. */
export const swell = (distance: number): number => 1 + 0.72 * Math.exp(-((distance / 62) ** 2));
