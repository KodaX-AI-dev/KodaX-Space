// The small things above the line on the home page, each made of what it stands for. They hold
// still until pointed at; then the deck fans out, the page is written, the table fills up, the
// notes are joined, and the tray shows what else is in it. The movements are in partner.css.

import { useId, type CSSProperties, type ReactNode } from 'react';

export type DockObjectId = 'slides' | 'document' | 'spreadsheet' | 'whiteboard' | 'more';

/** Its turn in the movement, and how it lies. */
const step = (n: number, tilt = 0): CSSProperties =>
  ({ '--n': n, '--tilt': `${tilt}deg` }) as CSSProperties;

const WAVES = Array.from({ length: 8 }, () => 't18.5 0').join('');

function Deck(): JSX.Element {
  const picture = useId();
  return (
    <>
      <rect className="dock-deck-back" x="11" y="21" width="74" height="50" rx="5" fill="#E7B79E" />
      <rect className="dock-deck-next" x="11" y="21" width="74" height="50" rx="5" fill="#F3DCCB" />
      <g className="dock-deck-front">
        <rect x="8" y="27" width="80" height="54" rx="5.5" fill="#fff" />
        <clipPath id={picture}>
          <path d="M8 32.5a5.5 5.5 0 0 1 5.5-5.5h69a5.5 5.5 0 0 1 5.5 5.5V57H8z" />
        </clipPath>
        <g clipPath={`url(#${picture})`}>
          <rect x="8" y="27" width="80" height="30" fill="#D9694C" />
          <g className="dock-deck-waves">
            <path d={`M8 45q9.25-12 18.5 0${WAVES}V60H8z`} fill="#F2A987" />
            <path d={`M8 51q9.25-9 18.5 0${WAVES}V60H8z`} fill="#FBE3D3" />
          </g>
        </g>
        <rect
          className="dock-ink"
          style={step(1)}
          x="15"
          y="63"
          width="37"
          height="4.8"
          rx="2.4"
          fill="#3A2B27"
        />
        <rect
          className="dock-ink"
          style={step(2)}
          x="15"
          y="71.5"
          width="24"
          height="3"
          rx="1.5"
          fill="#C9B9B0"
        />
      </g>
    </>
  );
}

const LINES = [
  [24, 22, 5, '#355A86'],
  [38, 36, 3, '#B9BEC6'],
  [45, 31, 3, '#B9BEC6'],
  [52, 35, 3, '#B9BEC6'],
  [62, 17, 4, '#7F9CC0'],
  [70, 33, 3, '#B9BEC6'],
  [77, 25, 3, '#B9BEC6'],
] as const;

function Paper(): JSX.Element {
  return (
    <g className="dock-paper">
      <path d="M22 12h38l14 14v54a5 5 0 0 1-5 5H27a5 5 0 0 1-5-5z" fill="#fff" />
      <path d="M60 12l14 14H63a3 3 0 0 1-3-3z" fill="#C9D6E6" />
      {LINES.map(([y, width, height, fill], at) => (
        <rect
          key={y}
          className="dock-ink"
          style={step(at)}
          {...{ x: 30, y, width, height, rx: height / 2, fill }}
        />
      ))}
    </g>
  );
}

const CELLS = [38, 54, 70].flatMap((y, row) => [
  { x: 15, y, width: 11 + (row === 0 ? 3 : row), height: 3.4, fill: '#B9BEC6' },
  { x: 39, y: y - 1, width: 17, height: 6, fill: row === 1 ? '#F6DDA9' : '#CFE5D6' },
]);
const BARS = [
  [65, 16, '#A9CDB7'],
  [71, 25, '#74AC8B'],
  [77, 34, '#4C8A67'],
] as const;

function Table(): JSX.Element {
  return (
    <g className="dock-table">
      <rect x="10" y="18" width="76" height="62" rx="5" fill="#fff" />
      <path d="M10 23a5 5 0 0 1 5-5h66a5 5 0 0 1 5 5v9H10z" fill="#4C8A67" />
      <path d="M10 48h76M10 64h76M35 32v48M61 32v48" stroke="#DDE5DF" strokeWidth="1.4" />
      {[15, 40, 66].map((x) => (
        <rect key={x} x={x} y="23.4" width="13" height="3.4" rx="1.7" fill="#fff" opacity="0.85" />
      ))}
      {CELLS.map((cell, at) => (
        <rect key={at} className="dock-cell" style={step(at)} rx={cell.height / 2} {...cell} />
      ))}
      {BARS.map(([x, height, fill], at) => (
        <rect
          key={x}
          className="dock-bar"
          style={step(at)}
          {...{ x, y: 76 - height, width: 4.4, height, rx: 1.6, fill }}
        />
      ))}
    </g>
  );
}

const Note = ({
  x,
  y,
  turn,
  tilt,
  fill,
  ink,
}: {
  readonly x: number;
  readonly y: number;
  readonly turn: number;
  readonly tilt: number;
  readonly fill: string;
  readonly ink: string;
}): JSX.Element => (
  <g className="dock-note" style={step(turn, tilt)}>
    <rect x={x} y={y} width="31" height="31" rx="3" fill={fill} />
    <rect x={x + 6} y={y + 9} width="18" height="3" rx="1.5" fill={ink} />
    <rect x={x + 6} y={y + 16} width="12" height="3" rx="1.5" fill={ink} opacity="0.65" />
  </g>
);

function Board(): JSX.Element {
  const line = { pathLength: 1, fill: 'none', stroke: '#6E6A7E', strokeWidth: 2.6 };
  return (
    <>
      <path className="dock-join" style={step(1)} d="M34 36C48 30 48 58 62 52" {...line} />
      <path className="dock-join" style={step(2.4)} d="M60 66C52 78 44 78 37 74" {...line} />
      <Note x={10} y={17} turn={0} tilt={-6} fill="#F6CB52" ink="#A87D16" />
      <Note x={55} y={36} turn={1.6} tilt={5} fill="#A998E0" ink="#fff" />
      <g className="dock-note" style={step(3, -3)}>
        <circle cx="28" cy="72" r="11.5" fill="#EE8E7B" />
        <path
          d="M23 72l3.6 3.8 6.6-7.4"
          fill="none"
          stroke="#fff"
          strokeWidth="2.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
    </>
  );
}

function Tray(): JSX.Element {
  return (
    <>
      <rect
        className="dock-slip"
        style={step(0, -9)}
        x="19"
        y="26"
        width="24"
        height="34"
        rx="3"
        fill="#9DBBD8"
      />
      <g className="dock-slip" style={step(1, 2)}>
        <rect x="36" y="20" width="24" height="36" rx="3" fill="#fff" />
        <rect x="41" y="27" width="13" height="2.8" rx="1.4" fill="#C3C7CD" />
        <rect x="41" y="33" width="9" height="2.8" rx="1.4" fill="#C3C7CD" />
      </g>
      <rect
        className="dock-slip"
        style={step(2, 10)}
        x="54"
        y="27"
        width="23"
        height="33"
        rx="3"
        fill="#EDB99B"
      />
      <path
        d="M9 47a4 4 0 0 1 4-4h17c3 0 3.6 6 8 6h20c4.4 0 5-6 8-6h17a4 4 0 0 1 4 4v29a6 6 0 0 1-6 6H15a6 6 0 0 1-6-6z"
        fill="#F4EEE5"
      />
      <path d="M40 66h16" stroke="#CDBFAD" strokeWidth="3.4" strokeLinecap="round" />
    </>
  );
}

const OBJECTS: Readonly<Record<DockObjectId, () => ReactNode>> = {
  slides: Deck,
  document: Paper,
  spreadsheet: Table,
  whiteboard: Board,
  more: Tray,
};

export function DockObject({ id }: { readonly id: DockObjectId }): JSX.Element {
  const Shape = OBJECTS[id];
  return (
    <svg viewBox="0 0 96 96" aria-hidden>
      <Shape />
    </svg>
  );
}
