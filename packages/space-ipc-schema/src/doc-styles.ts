// What a document wears. The editor turns this into CSS and the Word writer into styles, so a file
// opened in Word looks like the page it came from. Sizes are points.

import type { DocList, DocStyleId, SharedDocStyleId } from './docs.js';
import { ownDocLookSchema, readOwnStyle, type OwnFaces } from './own-styles.js';
import { mix, slideStyle, type SlideStyle } from './slide-styles.js';
import type { SlideTypeface } from './slides.js';

export interface DocStyle {
  readonly id: DocStyleId;
  readonly heading: SlideTypeface;
  readonly body: SlideTypeface;
  /** What the typefaces are called in the file the style comes from. */
  readonly faces?: OwnFaces;
  /** Typefaces of the three levels of headings where they differ from each other. */
  readonly levels?: readonly [SlideTypeface, SlideTypeface, SlideTypeface];
  readonly ink: string;
  readonly muted: string;
  readonly main: string;
  /** The ground of a table's header and of notes. */
  readonly soft: string;
  readonly line: string;
  readonly size: number;
  readonly leading: number;
  /** Title, then headings of level 1 to 3. */
  readonly sizes: readonly [number, number, number, number];
  readonly headingColor: 'ink' | 'main';
  readonly titleCentered?: true;
  /** The first line of a paragraph stands in by two characters. */
  readonly indent?: true;
  /** What marks a heading of the first level. */
  readonly mark?: 'rule' | 'bar';
}

export const DOC_STYLES: readonly (DocStyle & { readonly id: SharedDocStyleId })[] = [
  {
    ...{ id: 'plain', heading: 'sans', body: 'sans', headingColor: 'ink' },
    ...{ ink: '#1F2329', muted: '#6B7280', main: '#2F6FD6', soft: '#F3F5F8', line: '#D9DDE3' },
    ...{ size: 11, leading: 1.7, sizes: [22, 16, 13, 11.5] },
  },
  {
    ...{ id: 'report', heading: 'sans', body: 'sans', headingColor: 'main', mark: 'rule' },
    ...{ ink: '#20262E', muted: '#66707C', main: '#1F3A5F', soft: '#EDF1F6', line: '#C9D2DE' },
    ...{ size: 11, leading: 1.65, sizes: [24, 16, 13, 11.5] },
  },
  {
    ...{ id: 'serif', heading: 'serif', body: 'serif', headingColor: 'ink' },
    ...{ ink: '#2A2420', muted: '#7B7068', main: '#8C3B2A', soft: '#F6F1EA', line: '#DDD2C5' },
    ...{ size: 11.5, leading: 1.8, sizes: [24, 17, 14, 12] },
  },
  {
    // As official papers are set: a centered title, body in Fangsong, headings told by typeface.
    ...{ id: 'official', heading: 'serif', body: 'fangsong', headingColor: 'ink' },
    ...{ levels: ['sans', 'kai', 'fangsong'], titleCentered: true, indent: true },
    ...{ ink: '#000000', muted: '#404040', main: '#B3261E', soft: '#F2F2F2', line: '#7F7F7F' },
    ...{ size: 16, leading: 1.6, sizes: [22, 16, 16, 16] },
  },
  {
    ...{ id: 'contract', heading: 'serif', body: 'serif', headingColor: 'ink' },
    ...{ titleCentered: true },
    ...{ ink: '#111111', muted: '#555555', main: '#1F2937', soft: '#F4F4F4', line: '#9CA3AF' },
    ...{ size: 12, leading: 1.6, sizes: [20, 14, 12, 12] },
  },
  {
    ...{ id: 'fresh', heading: 'sans', body: 'sans', headingColor: 'ink', mark: 'bar' },
    ...{ ink: '#22302B', muted: '#66766F', main: '#1F7A5C', soft: '#EEF6F2', line: '#CBDDD4' },
    ...{ size: 11, leading: 1.75, sizes: [23, 16, 13, 11.5] },
  },
] as const satisfies readonly DocStyle[];

const owns = new Map<string, DocStyle>();
export function docStyle(id: string): DocStyle {
  const look = readOwnStyle(ownDocLookSchema, id);
  if (!look) return DOC_STYLES.find((style) => style.id === id) ?? DOC_STYLES[0]!;
  const style = owns.get(id) ?? { ...look, id: id as DocStyleId };
  owns.set(id, style);
  return style;
}

/** `main` and `muted` as the style has them; any other color is itself. */
export const docColor = (style: DocStyle, color: string): string =>
  color === 'main' ? style.main : color === 'muted' ? style.muted : color;

/** A4 with the margins Word starts with, in millimetres. */
export const DOC_PAGE = { width: 210, height: 297, side: 28, top: 25 } as const;

/** The words of a table are a little smaller than the text around it. */
export const docTableSize = (style: DocStyle): number => Math.min(12, style.size - 0.5);

/** The typeface of a heading; level 0 is the title. */
export const docHeadingFace = (style: DocStyle, level: number): SlideTypeface =>
  level === 0 ? style.heading : (style.levels?.[level - 1] ?? style.heading);

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
const ROMAN = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'];
/** What stands before an item of a list. */
export function docItemSign(list: DocList, level: number, number = 1): string {
  if (list === 'bullet') return ['•', '◦', '▪'][level % 3]!;
  if (list === 'check') return '';
  if (level % 3 === 1) return `${LETTERS[(number - 1) % 26]}.`;
  if (level % 3 === 2) return `${ROMAN[number - 1] ?? number}.`;
  return `${number}.`;
}

/** Charts in a document are drawn like those on slides, in the colors of the document. */
export const docChartStyle = (style: DocStyle): SlideStyle => ({
  ...slideStyle('mist'),
  ...{ background: '#FFFFFF', ink: style.ink, muted: style.muted, line: style.line },
  ...{ accent: style.main, spark: style.main, panel: style.soft, font: 'sans' },
  series: [style.main, mix(style.main, '#FFFFFF', 0.5), mix(style.main, '#FFFFFF', 0.76)],
});
/** The size a chart is drawn at, which the width of the text is then scaled to. */
export const DOC_CHART = { w: 840, h: 400 } as const;
