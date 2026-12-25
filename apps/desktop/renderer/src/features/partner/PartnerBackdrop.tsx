// Behind the home page: a few blank sheets, white on white, one for each kind of work. They have no
// color of their own; the kind that is pointed at or chosen takes on a little of it.

import type { CSSProperties, ReactNode } from 'react';
import { useAppliedKind } from './homeTopic.js';

type SheetKind = 'slides' | 'document' | 'spreadsheet' | 'whiteboard';

const bars = (
  rows: readonly (readonly [x: number, y: number, width: number, height: number])[],
): ReactNode =>
  rows.map(([x, y, width, height]) => (
    <rect key={y} className="sheet-mark" {...{ x, y, width, height, rx: height / 2 }} />
  ));

const SHEETS: Readonly<
  Record<SheetKind, { readonly size: readonly [number, number]; readonly marks: ReactNode }>
> = {
  slides: {
    size: [160, 90],
    marks: (
      <>
        <path className="sheet-mark" d="M0 7a7 7 0 0 1 7-7h146a7 7 0 0 1 7 7v41H0z" />
        {bars([
          [12, 60, 62, 7],
          [12, 73, 38, 5],
        ])}
      </>
    ),
  },
  document: {
    size: [100, 136],
    marks: bars([
      [14, 18, 40, 7],
      [14, 36, 72, 4],
      [14, 46, 64, 4],
      [14, 56, 70, 4],
      [14, 66, 44, 4],
      [14, 84, 72, 4],
      [14, 94, 60, 4],
      [14, 104, 68, 4],
    ]),
  },
  spreadsheet: {
    size: [150, 94],
    marks: (
      <>
        <path className="sheet-mark" d="M0 7a7 7 0 0 1 7-7h136a7 7 0 0 1 7 7v11H0z" />
        <path className="sheet-line" d="M0 37h150M0 56h150M0 75h150M50 18v76M100 18v76" />
      </>
    ),
  },
  whiteboard: {
    size: [150, 96],
    marks: (
      <>
        <path
          className="sheet-line"
          d="M44 29c10 0 8 17 18 17M92 47c10 0 6-17 16-17M62 60c0 8-8 2-8 6"
        />
        <rect className="sheet-mark" x="14" y="16" width="30" height="26" rx="3" />
        <rect className="sheet-mark" x="62" y="34" width="30" height="26" rx="3" />
        <rect className="sheet-mark" x="108" y="18" width="28" height="24" rx="3" />
        <rect className="sheet-mark" x="40" y="66" width="28" height="18" rx="9" />
      </>
    ),
  },
};

/** Around the middle, which stays empty: from the left and the top in percent, wide in pixels. */
const PLACES: readonly {
  readonly kind: SheetKind;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly tilt: number;
}[] = [
  { kind: 'slides', left: 13, top: 20, width: 248, tilt: -7 },
  { kind: 'document', left: 90, top: 19, width: 148, tilt: 6 },
  { kind: 'spreadsheet', left: 3, top: 54, width: 196, tilt: 5 },
  { kind: 'whiteboard', left: 97, top: 55, width: 212, tilt: -5 },
  { kind: 'document', left: 15, top: 84, width: 150, tilt: -6 },
  { kind: 'slides', left: 84, top: 88, width: 240, tilt: 5 },
];

export function PartnerBackdrop(): JSX.Element {
  const kind = useAppliedKind();
  return (
    <div
      className="partner-backdrop"
      data-testid="partner-stage"
      data-kind={kind ?? ''}
      aria-hidden
    >
      {PLACES.map(({ kind: own, left, top, width, tilt }, at) => {
        const { size, marks } = SHEETS[own];
        return (
          <svg
            key={at}
            viewBox={`0 0 ${size[0]} ${size[1]}`}
            data-near={own === kind}
            style={
              {
                left: `${left}%`,
                top: `${top}%`,
                width,
                rotate: `${tilt}deg`,
                '--turn': at,
              } as CSSProperties
            }
          >
            <rect className="sheet-paper" width={size[0]} height={size[1]} rx="7" />
            {marks}
          </svg>
        );
      })}
    </div>
  );
}
