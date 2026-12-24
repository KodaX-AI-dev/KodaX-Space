// The colors and typefaces of an Office file. They are said in terms of a theme, and lighter,
// darker or clearer than there.

import { kid, kidsOf, numberOf, type Xml } from './xml.js';

export interface Theme {
  readonly colors: Readonly<Record<string, string>>;
  readonly fonts: { readonly major: string; readonly minor: string };
  readonly fills: readonly Xml[];
  readonly backgrounds: readonly Xml[];
  readonly lines: readonly Xml[];
}
/** What `bg1`, `tx1` and the like mean on a page. */
export type ColorMap = Readonly<Record<string, string>>;
export const USUAL_MAP: ColorMap = { bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2' };

export interface Tint {
  readonly hex: string;
  readonly alpha: number;
}
export interface Colors {
  readonly theme: Theme;
  readonly map: ColorMap;
  /** The color a look of the theme is worn in. */
  readonly own?: Tint;
}

const NAMED: Readonly<Record<string, string>> = {
  ...{ black: '#000000', white: '#FFFFFF', red: '#FF0000', green: '#008000', blue: '#0000FF' },
  ...{
    yellow: '#FFFF00',
    gray: '#808080',
    grey: '#808080',
    orange: '#FFA500',
    darkGray: '#A9A9A9',
  },
  ...{ lightGray: '#D3D3D3', navy: '#000080', purple: '#800080', gold: '#FFD700', cyan: '#00FFFF' },
};
const hexOf = (value: string): string => `#${value.slice(-6).toUpperCase()}`;
const isHex = (value: string | undefined): value is string => /^[0-9a-f]{6}$/i.test(value ?? '');

type Triple = readonly [number, number, number];
const channels = (hex: string): Triple =>
  [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as unknown as Triple;
const clamp = (value: number): number => Math.min(1, Math.max(0, value));
const joined = (rgb: readonly number[]): string =>
  `#${rgb
    .map((value) =>
      Math.round(clamp(value) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`.toUpperCase();

export function toHsl(hex: string): Triple {
  const [r, g, b] = channels(hex);
  const [most, least] = [Math.max(r, g, b), Math.min(r, g, b)];
  const [l, by] = [(most + least) / 2, most - least];
  if (by === 0) return [0, 0, l];
  const s = by / (1 - Math.abs(2 * l - 1));
  const h = most === r ? ((g - b) / by + 6) % 6 : most === g ? (b - r) / by + 2 : (r - g) / by + 4;
  return [h / 6, clamp(s), l];
}
function fromHsl([h, s, l]: Triple): string {
  const [reach, m] = [(1 - Math.abs(2 * l - 1)) * s, l - ((1 - Math.abs(2 * l - 1)) * s) / 2];
  const at = (turn: number): number =>
    m + reach * clamp(Math.abs((((((h + turn) * 6) % 6) + 6) % 6) - 3) - 1);
  return joined([at(0), at(2 / 3), at(1 / 3)]);
}

/** Lighter, darker, stronger or clearer, as said below a color. */
function changed(tint: Tint, changes: readonly Xml[]): Tint {
  let { hex, alpha } = tint;
  for (const { name, attrs } of changes) {
    const share = Number(attrs.val ?? 100_000) / 100_000;
    const [h, s, l] = toHsl(hex);
    if (name === 'alpha') alpha = clamp(share);
    else if (name === 'lumMod') hex = fromHsl([h, s, clamp(l * share)]);
    else if (name === 'lumOff') hex = fromHsl([h, s, clamp(l + share)]);
    else if (name === 'satMod') hex = fromHsl([h, clamp(s * share), l]);
    else if (name === 'shade') hex = joined(channels(hex).map((one) => one * share ** 0.6));
    else if (name === 'tint') hex = joined(channels(hex).map((one) => 1 - (1 - one) * share));
  }
  return { hex, alpha };
}

/** The color said inside a fill, a line or a stop of a gradient. */
export function colorIn(node: Xml | null | undefined, colors: Colors): Tint | null {
  for (const one of node?.kids ?? []) {
    const { name, attrs, kids } = one;
    const tint = (hex: string): Tint => changed({ hex, alpha: 1 }, kids);
    if (name === 'srgbClr' && isHex(attrs.val)) return tint(hexOf(attrs.val));
    if (name === 'sysClr')
      return tint(
        isHex(attrs.lastClr)
          ? hexOf(attrs.lastClr)
          : attrs.val === 'window'
            ? '#FFFFFF'
            : '#000000',
      );
    if (name === 'prstClr') return tint(NAMED[attrs.val ?? ''] ?? '#808080');
    if (name === 'scrgbClr')
      return tint(
        joined([attrs.r, attrs.g, attrs.b].map((part) => (Number(part) / 100_000) ** (1 / 2.2))),
      );
    if (name === 'schemeClr') {
      const key = attrs.val ?? '';
      if (key === 'phClr') return colors.own ? changed(colors.own, kids) : null;
      const hex = colors.theme.colors[colors.map[key] ?? key];
      return hex ? tint(hex) : null;
    }
  }
  return null;
}

export interface Gradient {
  readonly stops: readonly (Tint & { readonly at: number })[];
  /** Degrees, clockwise from left to right; null when it goes from the middle outwards. */
  readonly angle: number | null;
}
export type Fill =
  | { readonly kind: 'none' }
  | ({ readonly kind: 'solid' } & Tint)
  | ({ readonly kind: 'gradient' } & Gradient)
  | { readonly kind: 'picture'; readonly blip: Xml };

/** What some node is filled with; null when it does not say. */
export function fillIn(node: Xml | null | undefined, colors: Colors): Fill | null {
  for (const one of node?.kids ?? []) {
    if (one.name === 'noFill') return { kind: 'none' };
    if (one.name === 'solidFill') {
      const tint = colorIn(one, colors);
      return tint && { kind: 'solid', ...tint };
    }
    if (one.name === 'blipFill') return { kind: 'picture', blip: one };
    if (one.name === 'pattFill') {
      const tint = colorIn(kid(one, 'fgClr'), colors) ?? colorIn(kid(one, 'bgClr'), colors);
      return tint && { kind: 'solid', ...tint };
    }
    if (one.name !== 'gradFill') continue;
    const stops = kidsOf(kid(one, 'gsLst'), 'gs').flatMap((stop) => {
      const tint = colorIn(stop, colors);
      return tint ? [{ ...tint, at: (numberOf(stop, 'pos') ?? 0) / 100_000 }] : [];
    });
    if (stops.length === 0) return null;
    stops.sort((a, b) => a.at - b.at);
    const [start, end] = [stops[0]!, stops.at(-1)!];
    // Hardly seen as one.
    if (start.hex === end.hex && stops.every((stop) => Math.abs(stop.alpha - start.alpha) < 0.03))
      return { kind: 'solid', hex: start.hex, alpha: start.alpha };
    const angle = kid(one, 'path') ? null : (numberOf(kid(one, 'lin'), 'ang') ?? 0) / 60_000;
    return { kind: 'gradient', stops, angle };
  }
  return null;
}

/** A look the theme has a number for, in the color that is said with the number. */
export function fillByNumber(ref: Xml | null, looks: Theme, colors: Colors): Fill | null {
  const at = numberOf(ref, 'idx') ?? 0;
  if (!ref || at === 0) return null;
  const look = at > 1000 ? looks.backgrounds[at - 1001] : looks.fills[at - 1];
  const own = colorIn(ref, colors) ?? undefined;
  return look ? fillIn({ ...look, kids: [look] }, { ...colors, ...(own ? { own } : {}) }) : null;
}

const faceIn = (node: Xml | null): string => {
  const east = kid(node, 'ea')?.attrs.typeface;
  const chinese = kidsOf(node, 'font').find(({ attrs }) => attrs.script === 'Hans');
  return east || chinese?.attrs.typeface || kid(node, 'latin')?.attrs.typeface || '';
};

export function readTheme(root: Xml | null | undefined): Theme {
  const parts = kid(root?.kids[0], 'themeElements');
  const plain: Colors = {
    theme: { colors: {}, fonts: { major: '', minor: '' }, fills: [], backgrounds: [], lines: [] },
    map: {},
  };
  const looks = kid(parts, 'fmtScheme');
  return {
    colors: Object.fromEntries(
      (kid(parts, 'clrScheme')?.kids ?? []).map((one) => [
        one.name,
        colorIn(one, plain)?.hex ?? '#000000',
      ]),
    ),
    fonts: {
      major: faceIn(kid(parts, 'fontScheme', 'majorFont')),
      minor: faceIn(kid(parts, 'fontScheme', 'minorFont')),
    },
    fills: kid(looks, 'fillStyleLst')?.kids ?? [],
    backgrounds: kid(looks, 'bgFillStyleLst')?.kids ?? [],
    lines: kid(looks, 'lnStyleLst')?.kids ?? [],
  };
}

export type FaceKind = 'sans' | 'serif' | 'kai' | 'fangsong' | 'mono';
/** What a typeface looks like, going by its name. */
export function kindOfFace(name: string): FaceKind {
  if (/仿宋|fang\s?song/i.test(name)) return 'fangsong';
  if (/楷|kai/i.test(name)) return 'kai';
  if (/mono|consolas|courier|menlo/i.test(name)) return 'mono';
  if (/sans|黑|雅黑|等线|圆/i.test(name)) return 'sans';
  if (/宋|明朝|song|sun\b|ming|serif|times|georgia|cambria|garamond|palatino|roman/i.test(name))
    return 'serif';
  return 'sans';
}
/** A name that can go into files and style sheets. */
export const cleanFace = (name: string): string =>
  name
    .replace(/["'<>&;{}\\]/g, '')
    .trim()
    .slice(0, 60);
