// The looks a whiteboard can have. A color is a name; each look says what it is as paper for a
// note, as a full or a light ground, as a line, and which ink can be read on it.

import { BOARD_COLORS, DEFAULT_BOARD_STYLE, type BoardColor, type BoardStyleId } from './boards.js';

export interface BoardTint {
  readonly note: string;
  readonly full: string;
  readonly soft: string;
  readonly line: string;
  /** On the full ground. */
  readonly ink: string;
}
export interface BoardStyle {
  readonly id: BoardStyleId;
  readonly ink: string;
  readonly muted: string;
  /** What lines and outlines are drawn in when nothing else is said. */
  readonly line: string;
  readonly tints: Readonly<Record<(typeof BOARD_COLORS)[number], BoardTint>>;
  /** The colors new things take in turn. */
  readonly order: readonly (typeof BOARD_COLORS)[number][];
}

type Row = readonly [note: string, full: string, soft: string, line: string, ink?: string];
const DARK = '#1F2430';
const tints = (rows: Readonly<Record<(typeof BOARD_COLORS)[number], Row>>): BoardStyle['tints'] =>
  Object.fromEntries(
    Object.entries(rows).map(([name, [note, full, soft, line, ink = DARK]]) => [
      name,
      { note, full, soft, line, ink },
    ]),
  ) as unknown as BoardStyle['tints'];

const STYLES: Readonly<Record<BoardStyleId, BoardStyle>> = {
  clear: {
    ...{ id: 'clear', ink: DARK, muted: '#667085', line: '#475467' },
    order: ['blue', 'green', 'yellow', 'purple', 'orange', 'pink', 'teal'],
    tints: tints({
      yellow: ['#FFE88A', '#F7C948', '#FFF8E1', '#C99A12'],
      orange: ['#FFD3A3', '#F59E4C', '#FFF3E6', '#C76A16'],
      red: ['#FFC4BC', '#E5604D', '#FFEFED', '#BE3A28', '#FFFFFF'],
      pink: ['#FBC8DC', '#EC7FAE', '#FDF0F6', '#BF4A7F'],
      purple: ['#DACEFA', '#8F73E6', '#F5F1FE', '#6C4FCB', '#FFFFFF'],
      blue: ['#BFDBFF', '#4B86E8', '#EFF5FE', '#2F63BD', '#FFFFFF'],
      teal: ['#B5E8E4', '#2FA7A0', '#ECF9F8', '#1D7D77', '#FFFFFF'],
      green: ['#C3EBC7', '#3FA35C', '#EEF9F0', '#2B7F44', '#FFFFFF'],
      gray: ['#E3E6EB', '#8A94A3', '#F6F7F9', '#667085', '#FFFFFF'],
      white: ['#FFFFFF', '#FFFFFF', '#FFFFFF', '#98A2B3'],
    }),
  },
  vivid: {
    ...{ id: 'vivid', ink: '#111318', muted: '#5F6570', line: '#23262E' },
    order: ['yellow', 'blue', 'pink', 'green', 'orange', 'purple', 'teal'],
    tints: tints({
      yellow: ['#FFDE59', '#FFC700', '#FFF6CC', '#B88700'],
      orange: ['#FFB067', '#FF8A1F', '#FFEBD6', '#C25A00'],
      red: ['#FF9C90', '#F2452F', '#FFE4E0', '#B92A17', '#FFFFFF'],
      pink: ['#FF9DC6', '#F2539B', '#FFE3EF', '#B9296D', '#FFFFFF'],
      purple: ['#C3A8FF', '#7B4DFF', '#EFE8FF', '#5A2FE0', '#FFFFFF'],
      blue: ['#8FC2FF', '#1F7BFF', '#E0EEFF', '#0F58C7', '#FFFFFF'],
      teal: ['#7FE0D8', '#00A99D', '#DAF6F4', '#007A72', '#FFFFFF'],
      green: ['#9BE28A', '#26A641', '#E2F7DE', '#157A2B', '#FFFFFF'],
      gray: ['#D5D9E0', '#6B7280', '#EEF0F3', '#4B5563', '#FFFFFF'],
      white: ['#FFFFFF', '#FFFFFF', '#FFFFFF', '#23262E'],
    }),
  },
  calm: {
    ...{ id: 'calm', ink: '#25324A', muted: '#6C7891', line: '#4A5B7C' },
    order: ['blue', 'gray', 'teal', 'yellow', 'orange', 'green', 'purple'],
    tints: tints({
      yellow: ['#F5E7BD', '#D9B65C', '#FBF7EA', '#A07F2B', '#25324A'],
      orange: ['#F2D3BC', '#CF8D5F', '#FBF3EC', '#99603A', '#FFFFFF'],
      red: ['#EFC7C2', '#B9574C', '#FAEFED', '#8F3C33', '#FFFFFF'],
      pink: ['#EDCEDA', '#B9718E', '#FAF1F5', '#8C4B66', '#FFFFFF'],
      purple: ['#D9D3EA', '#7A6EA6', '#F4F2F9', '#5B5085', '#FFFFFF'],
      blue: ['#CBD8EA', '#355A86', '#EEF2F8', '#2B4A70', '#FFFFFF'],
      teal: ['#C5DEDD', '#4A8583', '#EEF5F5', '#346361', '#FFFFFF'],
      green: ['#CFE0CC', '#5E8A5A', '#F0F5EF', '#446841', '#FFFFFF'],
      gray: ['#DDE1E8', '#6C7891', '#F4F5F8', '#56617A', '#FFFFFF'],
      white: ['#FFFFFF', '#FFFFFF', '#FFFFFF', '#8D99AF', '#25324A'],
    }),
  },
  ink: {
    ...{ id: 'ink', ink: '#16181D', muted: '#6B7078', line: '#16181D' },
    order: ['white', 'gray', 'yellow', 'blue', 'red', 'green', 'orange'],
    tints: tints({
      yellow: ['#FBF3D0', '#F3D97A', '#FDFAEC', '#16181D', '#16181D'],
      orange: ['#F9E3D2', '#EDB184', '#FDF6F0', '#16181D', '#16181D'],
      red: ['#F7D9D5', '#D9584A', '#FCF1EF', '#16181D', '#FFFFFF'],
      pink: ['#F6DFE8', '#E3A2BE', '#FCF4F7', '#16181D', '#16181D'],
      purple: ['#E6E1F3', '#A99BD6', '#F7F5FB', '#16181D', '#16181D'],
      blue: ['#DDE7F4', '#8FB1DC', '#F4F7FC', '#16181D', '#16181D'],
      teal: ['#D8ECEA', '#8CC4BF', '#F3FAF9', '#16181D', '#16181D'],
      green: ['#DDEEDD', '#94C594', '#F4FAF4', '#16181D', '#16181D'],
      gray: ['#ECEDEF', '#C9CCD1', '#F8F8F9', '#16181D', '#16181D'],
      white: ['#FFFFFF', '#FFFFFF', '#FFFFFF', '#16181D', '#16181D'],
    }),
  },
};

export const boardStyle = (id: BoardStyleId): BoardStyle =>
  STYLES[id] ?? STYLES[DEFAULT_BOARD_STYLE];

const channels = (hex: string): readonly number[] =>
  [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
const mixed = (hex: string, other: string, share: number): string =>
  `#${channels(hex)
    .map((value, at) => Math.round(value * (1 - share) + channels(other)[at]! * share))
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('')}`;
const isLight = (hex: string): boolean => {
  const [r, g, b] = channels(hex) as [number, number, number];
  return (r * 299 + g * 587 + b * 114) / 1000 > 150;
};

/** What a color is in a look; one of the user's own is taken as it is, with shades of it. */
export function boardTint(color: BoardColor, style: BoardStyle): BoardTint {
  const named = style.tints[color as (typeof BOARD_COLORS)[number]];
  if (named) return named;
  return {
    ...{ note: color, full: color, soft: mixed(color, '#ffffff', 0.86) },
    line: isLight(color) ? mixed(color, '#000000', 0.4) : color,
    ink: isLight(color) ? DARK : '#FFFFFF',
  };
}
/** The color of words and lines, which have to be seen on white. */
export const boardInk = (color: BoardColor | undefined, style: BoardStyle): string =>
  color === undefined ? style.ink : boardTint(color, style).line;
