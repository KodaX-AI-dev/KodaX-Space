// What the shared styles look like: their palettes in each tone, and how their opening pages are
// composed. Everything here has a native counterpart in PPTX, so an exported deck looks the same
// and can still be edited.

import { ownSlideLookSchema, readOwnStyle, type OwnFaces } from './own-styles.js';
import type { BuiltInPictureId } from './slide-pictures.js';
import {
  SLIDE_HEIGHT,
  SLIDE_WIDTH,
  type SlideColor,
  type SlideCrop,
  type SlidePage,
  type SlideStyleId,
  type SlideTone,
} from './slides.js';

export interface SlidePalette {
  readonly background: string;
  readonly ink: string;
  readonly muted: string;
  readonly accent: string;
  /** A quiet ground, close to the background. */
  readonly panel: string;
  /** Hairlines between things. */
  readonly line: string;
  /** A second color, for the few places the eye should go first. */
  readonly spark: string;
  /** Chart and figure colors, main series first. */
  readonly series: readonly [string, string, string];
}

interface Place {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}
/** How a cover, a section page or a closing page is put together. */
export interface SlideOpening {
  /** The first one is the main one: a picture of the user's own takes its place. */
  readonly pictures: readonly (Place & {
    readonly asset: BuiltInPictureId;
    readonly crop?: SlideCrop;
  })[];
  /** The block of words, and what it hangs on: its upper edge, its middle or its lower edge. */
  readonly words: {
    readonly x: number;
    readonly w: number;
    readonly y: number;
    /** The tallest the title may get, where something begins right below. */
    readonly h?: number;
  };
  readonly from: 'top' | 'middle' | 'bottom';
  /** The largest the title may be. */
  readonly size: number;
  /** The small label stands here by itself, instead of over the title. */
  readonly label?: { readonly x: number; readonly y: number };
  readonly meta: { readonly x: number; readonly y: number; readonly right?: true };
}

export interface SlideStyle extends SlidePalette {
  readonly id: SlideStyleId;
  readonly font: 'serif' | 'sans';
  readonly weight: number;
  /** What the typefaces are called in the file the style comes from. */
  readonly faces?: OwnFaces;
  /** The tone of covers, section pages and the closing page. */
  readonly opens?: SlideTone;
  /** Tones the style sets itself; the others are mixed from its own colors. */
  readonly tones?: Partial<Record<Exclude<SlideTone, 'base'>, SlidePalette>>;
  readonly opening: Readonly<Record<'cover' | 'section' | 'closing', SlideOpening>>;
}

const PAGE = { x: 0, y: 0, w: SLIDE_WIDTH, h: SLIDE_HEIGHT } as const;
/** The right-hand side of a page, edge to edge. */
export const SLIDE_SIDE = { x: 720, y: 0, w: SLIDE_WIDTH - 720, h: SLIDE_HEIGHT } as const;
const CORNER = { x: 760, y: 0, w: SLIDE_WIDTH - 760, h: 408 } as const;
const FOOT_META = { x: 80, y: 648 } as const;

/** Words on the left, halfway down, beside something on the right. */
const beside = (size: number, pictures: SlideOpening['pictures'], w = 580): SlideOpening => ({
  ...{ pictures, size, from: 'middle', meta: FOOT_META },
  words: { x: 80, w, y: 344 },
});
/** Words at the top, what comes next below, and a picture let into the upper right corner. */
const corner = (size: number, pictures: SlideOpening['pictures']): SlideOpening => ({
  ...{ pictures, size, from: 'top', meta: FOOT_META },
  words: { x: 80, w: 600, y: 92 },
});

export const SLIDE_STYLES: readonly SlideStyle[] = [
  {
    id: 'mist',
    background: '#EFF2F7',
    ink: '#16203B',
    muted: '#6C7690',
    accent: '#3456D1',
    panel: '#E3E8F1',
    line: '#CED6E4',
    spark: '#E0694A',
    series: ['#3456D1', '#A9B8EA', '#D3DAEC'],
    font: 'sans',
    weight: 500,
    tones: {
      deep: {
        background: '#121C3A',
        ink: '#F1F4FB',
        muted: '#97A4C6',
        accent: '#9DB2FF',
        panel: '#1C294D',
        line: '#33426E',
        spark: '#FF9A7A',
        series: ['#8FA6FF', '#4860B8', '#2B3A6B'],
      },
    },
    opening: {
      cover: beside(76, [{ ...PAGE, asset: 'space-orbs' }]),
      section: beside(64, [{ ...SLIDE_SIDE, x: 860, w: 420, asset: 'space-wave' }], 700),
      closing: corner(52, [{ ...CORNER, asset: 'space-wave' }]),
    },
  },
  {
    id: 'silk',
    background: '#FFFFFF',
    ink: '#241519',
    muted: '#877B7D',
    accent: '#8E2F43',
    panel: '#F8F2EF',
    line: '#E7DDD9',
    spark: '#B4483F',
    series: ['#842C40', '#DDA389', '#EDDCD3'],
    font: 'sans',
    weight: 500,
    tones: {
      deep: {
        background: '#2A0D16',
        ink: '#FBF0EA',
        muted: '#C09C97',
        accent: '#F2B796',
        panel: '#3A1721',
        line: '#573039',
        spark: '#F2B796',
        series: ['#F2B796', '#A5525C', '#5E2733'],
      },
    },
    opening: {
      cover: {
        pictures: [{ x: 0, y: 0, w: SLIDE_WIDTH, h: 424, asset: 'space-silk' }],
        words: { x: 80, w: 1000, y: 462, h: 100 },
        from: 'top',
        size: 64,
        meta: { x: 640, y: 648, right: true },
      },
      section: beside(64, [{ ...SLIDE_SIDE, x: 860, w: 420, asset: 'space-silk' }], 700),
      closing: corner(52, [{ ...CORNER, asset: 'space-silk' }]),
    },
  },
  {
    id: 'ridge',
    background: '#0A1C58',
    ink: '#F3F7FF',
    muted: '#9FB3E2',
    accent: '#5AD2FF',
    panel: '#13296E',
    line: '#2C458F',
    spark: '#5AD2FF',
    series: ['#5AD2FF', '#4068DC', '#28438F'],
    font: 'sans',
    weight: 400,
    tones: {
      bold: {
        background: '#1C50E3',
        ink: '#FFFFFF',
        muted: '#C3D3FF',
        accent: '#FFFFFF',
        panel: '#2F60EA',
        line: '#5F86F1',
        spark: '#A8EBFF',
        series: ['#FFFFFF', '#8FB0FF', '#4E7BF0'],
      },
      deep: {
        background: '#071340',
        ink: '#F3F7FF',
        muted: '#8FA3D4',
        accent: '#5AD2FF',
        panel: '#0F1F57',
        line: '#24397B',
        spark: '#5AD2FF',
        series: ['#5AD2FF', '#345BCB', '#203777'],
      },
    },
    opening: {
      cover: beside(80, [{ ...PAGE, asset: 'space-ridge' }], 620),
      section: beside(64, [
        { ...PAGE, asset: 'space-ridge', crop: { x: 0.3, y: 0.08, w: 0.7, h: 0.7 } },
      ]),
      closing: corner(52, [{ ...PAGE, asset: 'space-ridge' }]),
    },
  },
  {
    id: 'gallery',
    background: '#F6F0EA',
    ink: '#2B211C',
    muted: '#8D7E74',
    accent: '#A4553B',
    panel: '#ECE3DA',
    line: '#DCD0C5',
    spark: '#A4553B',
    series: ['#A4553B', '#DAB69E', '#E8DACF'],
    font: 'serif',
    weight: 400,
    opening: {
      cover: beside(
        72,
        [
          { x: 846, y: 104, w: 250, h: 480, asset: 'space-arch' },
          { x: 652, y: 196, w: 176, h: 296, asset: 'space-stairs' },
          { x: 1114, y: 196, w: 166, h: 296, asset: 'space-vase' },
        ],
        520,
      ),
      section: beside(64, [{ x: 800, y: 80, w: 400, h: 560, asset: 'space-ring' }], 640),
      closing: corner(52, [{ x: 940, y: 0, w: 340, h: 408, asset: 'space-stones' }]),
    },
  },
  {
    id: 'studio',
    background: '#F5F2ED',
    ink: '#1E1B18',
    muted: '#857E74',
    accent: '#7A4E30',
    panel: '#EAE5DC',
    line: '#DAD3C8',
    spark: '#B5612F',
    series: ['#2D2723', '#BD9E80', '#DED3C4'],
    font: 'sans',
    weight: 500,
    opening: {
      cover: beside(76, [{ ...PAGE, asset: 'space-form' }]),
      section: beside(64, [], 960),
      closing: corner(52, [
        { ...CORNER, asset: 'space-form', crop: { x: 0.44, y: 0.18, w: 0.56, h: 0.78 } },
      ]),
    },
  },
  {
    id: 'vermilion',
    background: '#FAF5EE',
    ink: '#1D1411',
    muted: '#84776E',
    accent: '#D13B1F',
    panel: '#F1E8DD',
    line: '#E2D7CA',
    spark: '#D13B1F',
    series: ['#D13B1F', '#F0AA94', '#F3DCCF'],
    font: 'sans',
    weight: 600,
    opens: 'bold',
    tones: {
      bold: {
        background: '#D13B1F',
        ink: '#FFF7F0',
        muted: '#FFCFBF',
        accent: '#FFF7F0',
        panel: '#DB5036',
        line: '#E8765E',
        spark: '#FFDDB0',
        series: ['#FFF7F0', '#F2AE99', '#E2684E'],
      },
    },
    opening: {
      cover: {
        pictures: [],
        words: { x: 72, w: 1130, y: 664 },
        from: 'bottom',
        size: 156,
        label: { x: 80, y: 60 },
        meta: { x: 640, y: 60, right: true },
      },
      section: {
        pictures: [],
        words: { x: 76, w: 1100, y: 664 },
        from: 'bottom',
        size: 104,
        label: { x: 80, y: 60 },
        meta: FOOT_META,
      },
      closing: { ...corner(72, []), words: { x: 80, w: 1000, y: 92 } },
    },
  },
  {
    id: 'noir',
    background: '#0A090B',
    ink: '#F6EFE9',
    muted: '#9C918A',
    accent: '#E59A85',
    panel: '#19161A',
    line: '#342E31',
    spark: '#E59A85',
    series: ['#E59A85', '#81504A', '#3F2D2E'],
    font: 'serif',
    weight: 400,
    opening: {
      cover: beside(108, [{ x: 560, y: 0, w: 720, h: 720, asset: 'space-bloom' }], 520),
      section: beside(
        64,
        [
          {
            ...SLIDE_SIDE,
            x: 860,
            w: 420,
            asset: 'space-bloom',
            crop: { x: 0.3, y: 0.12, w: 0.44, h: 0.76 },
          },
        ],
        700,
      ),
      closing: corner(52, [
        { ...CORNER, asset: 'space-bloom', crop: { x: 0.12, y: 0.2, w: 0.76, h: 0.6 } },
      ]),
    },
  },
  {
    id: 'dune',
    background: '#F8F2E7',
    ink: '#34271C',
    muted: '#75654F',
    accent: '#B8752E',
    panel: '#EEE4D3',
    line: '#DED1BC',
    spark: '#C0672F',
    series: ['#B8752E', '#E0C093', '#EDE0CA'],
    font: 'serif',
    weight: 400,
    opening: {
      cover: {
        pictures: [{ ...PAGE, asset: 'space-dune' }],
        words: { x: 80, w: 900, y: 64, h: 128 },
        from: 'top',
        size: 76,
        meta: { x: 640, y: 80, right: true },
      },
      section: beside(64, [{ ...SLIDE_SIDE, x: 860, w: 420, asset: 'space-dune' }], 700),
      closing: corner(52, [{ ...CORNER, asset: 'space-dune' }]),
    },
  },
];

/** How a style that comes from a file opens a page that is not taken from that file. */
const PLAIN_OPENING: SlideStyle['opening'] = {
  cover: beside(72, [], 1000),
  section: beside(64, [], 960),
  closing: { ...corner(56, []), words: { x: 80, w: 1000, y: 92 } },
};
const owns = new Map<string, SlideStyle>();

export function slideStyle(id: string): SlideStyle {
  const look = readOwnStyle(ownSlideLookSchema, id);
  if (!look) return SLIDE_STYLES.find((style) => style.id === id) ?? SLIDE_STYLES[0]!;
  const style = owns.get(id) ?? { ...look, id: id as SlideStyleId, opening: PLAIN_OPENING };
  owns.set(id, style);
  return style;
}

export function mix(from: string, to: string, share: number): string {
  const channel = (color: string, at: number): number =>
    Number.parseInt(color.slice(at, at + 2), 16);
  const mixed = [1, 3, 5].map((at) =>
    Math.round(channel(from, at) + (channel(to, at) - channel(from, at)) * share)
      .toString(16)
      .padStart(2, '0'),
  );
  return `#${mixed.join('')}`.toUpperCase();
}

/** A tone the style does not set itself, from the colors it has. */
function mixedTone(style: SlideStyle, tone: Exclude<SlideTone, 'base'>): SlidePalette {
  const { background, ink, series, spark, muted, accent } = style;
  if (tone === 'soft')
    return {
      background: style.panel,
      ink,
      muted,
      accent,
      panel: mix(style.panel, ink, 0.06),
      line: mix(style.panel, ink, 0.14),
      spark,
      series,
    };
  const ground = tone === 'bold' ? series[0] : mix(series[0], '#000000', 0.6);
  return {
    background: ground,
    ink: background,
    muted: mix(background, ground, 0.34),
    accent: background,
    panel: mix(ground, background, 0.1),
    line: mix(ground, background, 0.26),
    spark: background,
    series: [background, mix(ground, background, 0.5), mix(ground, background, 0.25)],
  };
}

const OPENING_LAYOUTS = new Set(['cover', 'section', 'closing']);

/** The tone a page wears: its own, or what is usual for its layout. */
export const slideTone = (style: SlideStyle, page: Pick<SlidePage, 'layout' | 'tone'>): SlideTone =>
  page.tone ?? (OPENING_LAYOUTS.has(page.layout) ? (style.opens ?? 'base') : 'base');

/** The style as one page wears it. */
export function slidePageStyle(id: string, page: Pick<SlidePage, 'layout' | 'tone'>): SlideStyle {
  const style = slideStyle(id);
  const tone = slideTone(style, page);
  return tone === 'base' ? style : { ...style, ...(style.tones?.[tone] ?? mixedTone(style, tone)) };
}

export function resolveSlideColor(style: SlideStyle, color: SlideColor): string {
  switch (color) {
    case 'main':
      return style.series[0];
    case 'second':
      return style.series[1];
    case 'third':
      return style.series[2];
    case 'ink-muted':
      return mix(style.background, style.ink, 0.3);
    case 'ink-panel':
      return mix(style.ink, style.background, 0.18);
    case 'ink':
    case 'muted':
    case 'accent':
    case 'background':
    case 'panel':
    case 'line':
    case 'spark':
      return style[color];
    default:
      return color;
  }
}

/** How bright a color looks, from 0 to 1. */
const brightness = (color: string): number =>
  [0.299, 0.587, 0.114].reduce(
    (sum, share, at) => sum + (share * parseInt(color.slice(1 + at * 2, 3 + at * 2), 16)) / 255,
    0,
  );

/** The one of the page's two ends that can be read on this ground, for words with no color set. */
export function slideInkOn(style: SlideStyle, ground: string): string {
  const [ink, paper] = [style.ink, style.background];
  const away = (color: string): number => Math.abs(brightness(color) - brightness(ground));
  return away(ink) >= away(paper) ? ink : paper;
}

export function slideBackground(style: SlideStyle, page: Pick<SlidePage, 'background'>): string {
  return page.background === undefined
    ? style.background
    : resolveSlideColor(style, page.background);
}

/** Colors per series: the highlighted one takes the main color, the rest share the others. */
export function slideSeriesColors(
  style: SlideStyle,
  names: readonly string[],
  highlight?: string,
): string[] {
  const main = Math.max(0, highlight === undefined ? 0 : names.indexOf(highlight));
  const others = [style.series[1], style.series[2], style.muted, style.accent];
  let next = 0;
  return names.map((_, index) =>
    index === main ? style.series[0] : others[next++ % others.length]!,
  );
}

/** A pie needs one color per slice: the main color, fading towards the page. */
export function slidePieColors(style: SlideStyle, count: number): string[] {
  return Array.from({ length: count }, (_, index) =>
    mix(style.series[0], style.background, (index / Math.max(count, 4)) * 0.92),
  );
}

/** A page from a file of the user's own; it has its own foot, or none. */
export const OWN_PAGE = 'own';
/** The same where the file numbers its pages. */
export const OWN_NUMBERED_PAGE = 'own-numbered';
/** At the foot of the pages in between: whose deck it is, and the page. */
export const slideHasFoot = (layout: string): boolean =>
  layout !== OWN_PAGE && !OPENING_LAYOUTS.has(layout);
export const SLIDE_FOOT = { x: 900, y: 662, w: 300, h: 24, size: 14 } as const;
export const slideFootText = (brand: string | undefined, number: number): string =>
  brand ? `${brand}   ${number}` : String(number);
