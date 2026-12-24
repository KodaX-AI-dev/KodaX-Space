// The words in a shape of a PPTX, with looks that may be said on the words, on the shape, on the
// layout below, on the master below that, or for the whole file.

import { mathText } from './math.js';
import {
  type SlideElement,
  type SlideMark,
  type SlideTypeface,
} from '@kodax-space/space-ipc-schema';
import { cleanFace, colorIn, kindOfFace, type Colors, type FaceKind } from './theme.js';
import { isOn, kid, kidsOf, numberOf, type Xml } from './xml.js';

type TextElement = Extract<SlideElement, { type: 'text' }>;
/** What a text element has to say about its words; where it stands is added by the shape. */
export type ReadWords = Pick<
  TextElement,
  'text' | 'size' | 'bold' | 'color' | 'align' | 'font' | 'leading' | 'valign'
> &
  Partial<
    Pick<TextElement, 'italic' | 'underline' | 'strike' | 'typeface' | 'list' | 'marks' | 'spacing'>
  >;

export interface WordSources {
  /** Lists of looks by level, the nearest first. */
  readonly styles: readonly (Xml | null)[];
  /** The body settings of the shape and of what it takes after, the nearest first. */
  readonly bodies: readonly (Xml | null)[];
  readonly colors: Colors;
  /** The color the shape gives its words, where they have none. */
  readonly ink: string;
  readonly isHeading: boolean;
  /** Pixels per point. */
  readonly scale: number;
  /** Counts what typefaces are used, and for how much. */
  readonly faces: Map<string, number>;
  readonly usual: { readonly heading: FaceKind; readonly body: FaceKind };
}

interface Run {
  readonly text: string;
  readonly size: number;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly underline: boolean;
  readonly strike: boolean;
  readonly color: string;
  readonly kind: FaceKind;
  readonly spacing: number;
}

const settingOf = (bodies: WordSources['bodies'], name: string): string | undefined =>
  bodies.map((body) => body?.attrs[name]).find((value) => value !== undefined);

export interface BodyRoom {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  /** Written from top to bottom, or turned. */
  readonly way: string;
}
/** How far the words stand in from the edges of their box, in points. */
export function roomOf(bodies: WordSources['bodies']): BodyRoom {
  const inset = (name: string, usual: number): number =>
    Number(settingOf(bodies, name) ?? usual) / 12_700;
  return {
    ...{ left: inset('lIns', 91_440), right: inset('rIns', 91_440) },
    ...{ top: inset('tIns', 45_720), bottom: inset('bIns', 45_720) },
    way: settingOf(bodies, 'vert') ?? 'horz',
  };
}

const ALIGNS: Readonly<Record<string, TextElement['align']>> = {
  ...{ l: 'left', ctr: 'center', r: 'right', just: 'justify', dist: 'justify' },
};
const VALIGNS: Readonly<Record<string, TextElement['valign']>> = {
  t: 'top',
  ctr: 'middle',
  b: 'bottom',
};

export interface Words {
  readonly words: ReadWords | null;
  /** The number of the page stands here. */
  readonly hasNumber: boolean;
}

export function readWords(body: Xml | null, from: WordSources): Words {
  const { styles, bodies, colors, scale } = from;
  const fit = kid(bodies.find((one) => kid(one, 'normAutofit')) ?? null, 'normAutofit');
  const shrink = (numberOf(fit, 'fontScale') ?? 100_000) / 100_000;
  let hasNumber = false;
  const paragraphs = kidsOf(body, 'p').map((paragraph) => {
    const own = kid(paragraph, 'pPr');
    const level = (numberOf(own, 'lvl') ?? 0) + 1;
    const levels = [own, ...styles.map((style) => kid(style, `lvl${level}pPr`))];
    /** Looks said for the words of this level, the nearest first. */
    const usual = levels.slice(1).map((one) => kid(one, 'defRPr'));
    const runOf = (text: string, looks: Xml | null): Run => {
      const all = [looks, ...usual];
      const say = (name: string): string | undefined =>
        all.map((one) => one?.attrs[name]).find((value) => value !== undefined);
      const ink = all
        .map((one) => colorIn(kid(one, 'solidFill') ?? firstStop(one), colors))
        .find(Boolean);
      const face =
        faceOf(all, colors) ||
        (from.isHeading ? colors.theme.fonts.major : colors.theme.fonts.minor);
      if (text.trim() !== '' && face)
        from.faces.set(face, (from.faces.get(face) ?? 0) + text.length);
      return {
        text: say('cap') === 'all' ? text.toUpperCase() : text,
        size: (Number(say('sz') ?? 1800) / 100) * shrink * scale,
        bold: say('b') !== undefined && isOn(say('b')),
        italic: say('i') !== undefined && isOn(say('i')),
        underline: ![undefined, 'none'].includes(say('u')),
        strike: ![undefined, 'noStrike'].includes(say('strike')),
        color: ink?.hex ?? from.ink,
        kind: kindOfFace(face),
        spacing: (Number(say('spc') ?? 0) / 100) * scale,
      };
    };
    const runs = paragraph.kids.flatMap((one): Run[] => {
      if (one.name === 'br') return [runOf('\n', kid(one, 'rPr'))];
      if (one.name === 'fld') {
        if (one.attrs.type === 'slidenum') hasNumber = true;
        if (/^(slidenum|datetime)/.test(one.attrs.type ?? '')) return [];
      }
      // A formula is laid out like nothing else here; what it says is kept.
      if (one.name === 'm') return [runOf(mathText(one), null)];
      if (one.name !== 'r' && one.name !== 'fld') return [];
      return [runOf(kid(one, 't')?.text ?? '', kid(one, 'rPr'))];
    });
    const attr = (name: string): string | undefined =>
      levels.map((one) => one?.attrs[name]).find((value) => value !== undefined);
    const part = (name: string): Xml | null =>
      levels.map((one) => kid(one, name)).find((one) => one !== null) ?? null;
    const sign = levels
      .flatMap((one) => one?.kids ?? [])
      .find(({ name }) => ['buNone', 'buChar', 'buAutoNum', 'buBlip'].includes(name))?.name;
    return { runs, align: attr('algn'), sign, spacing: kid(part('lnSpc'), 'spcPct') };
  });
  while (paragraphs.length > 0 && isBare(paragraphs.at(-1)!.runs)) paragraphs.pop();
  while (paragraphs.length > 0 && isBare(paragraphs[0]!.runs)) paragraphs.shift();
  const runs = paragraphs.flatMap((one, at) =>
    at === 0
      ? one.runs
      : [{ ...(one.runs[0] ?? paragraphs[at - 1]!.runs.at(-1)!), text: '\n' }, ...one.runs],
  );
  const lead = runs.reduce<Run | undefined>(
    (most, run) => (run.text.trim().length > (most?.text.trim().length ?? 0) ? run : most),
    undefined,
  );
  if (!lead) return { words: null, hasNumber };
  const filled = paragraphs.filter((one) => !isBare(one.runs));
  const signs = filled.filter((one) => one.sign && one.sign !== 'buNone');
  const pct = numberOf(filled[0]?.spacing ?? null, 'val');
  const text = runs
    .map((run) => run.text)
    .join('')
    .slice(0, 4000);
  const typeface =
    lead.kind === (from.isHeading ? from.usual.heading : from.usual.body) ? undefined : lead.kind;
  const marks = marksOf(runs, lead).filter((mark) => mark.end <= text.length);
  return {
    hasNumber,
    words: {
      text,
      size: round(lead.size),
      bold: lead.bold,
      color: lead.color,
      align: ALIGNS[filled[0]?.align ?? 'l'] ?? 'left',
      font: from.isHeading ? 'heading' : 'body',
      // Office counts from the height of the typeface, which is about 1.2 times the letters.
      leading: Math.min(3, Math.max(0.8, Math.round(((pct ?? 100_000) / 100_000) * 120) / 100)),
      valign: VALIGNS[settingOf(bodies, 'anchor') ?? 't'] ?? 'top',
      ...(lead.italic ? { italic: true } : {}),
      ...(lead.underline ? { underline: true } : {}),
      ...(lead.strike ? { strike: true } : {}),
      ...(typeface ? { typeface: typeface as SlideTypeface } : {}),
      ...(lead.spacing > 0.5 ? { spacing: Math.min(20, round(lead.spacing)) } : {}),
      ...(signs.length > filled.length / 2 && filled.length > 1
        ? { list: signs[0]!.sign === 'buAutoNum' ? ('number' as const) : ('bullet' as const) }
        : {}),
      ...(marks.length > 0 ? { marks } : {}),
    },
  };
}

const round = (size: number): number => Math.min(200, Math.max(8, Math.round(size * 2) / 2));
const isBare = (runs: readonly Run[]): boolean => runs.every((run) => run.text.trim() === '');
/** Words filled with a gradient are read as its first color. */
const firstStop = (looks: Xml | null): Xml | null => kid(looks, 'gradFill', 'gsLst', 'gs');

function faceOf(all: readonly (Xml | null)[], { theme }: Colors): string {
  for (const looks of all)
    for (const name of ['ea', 'latin']) {
      const face = kid(looks, name)?.attrs.typeface;
      if (!face) continue;
      if (face.startsWith('+mj')) return theme.fonts.major;
      return face.startsWith('+mn') ? theme.fonts.minor : cleanFace(face);
    }
  return '';
}

/** Where the words look different from most of them. */
function marksOf(runs: readonly Run[], lead: Run): SlideMark[] {
  const marks: SlideMark[] = [];
  let at = 0;
  for (const run of runs) {
    const [start, end] = [at, (at += run.text.length)];
    if (run.text.trim() === '') continue;
    const looks = {
      ...(run.bold === lead.bold ? {} : { bold: run.bold }),
      ...(run.italic === lead.italic ? {} : { italic: run.italic }),
      ...(run.underline === lead.underline ? {} : { underline: run.underline }),
      ...(run.color === lead.color ? {} : { color: run.color }),
      ...(Math.abs(run.size - lead.size) < 0.6 ? {} : { size: round(run.size) }),
      ...(run.kind === lead.kind ? {} : { typeface: run.kind as SlideTypeface }),
    };
    if (Object.keys(looks).length > 0 && marks.length < 100) marks.push({ start, end, ...looks });
  }
  return marks;
}
