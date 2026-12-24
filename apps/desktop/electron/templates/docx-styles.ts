// How words and paragraphs of a Word file look: said on them, on their style, on the style that is
// based on, or for the whole file. And what stands in front of numbered paragraphs.

import { cleanFace, type Theme } from './theme.js';
import { isOn, kid, kidsOf, numberOf, type Xml } from './xml.js';

/** Some words with all of how they look, before anything is known about the file as a whole. */
export interface Said {
  readonly text: string;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly underline: boolean;
  readonly strike: boolean;
  /** Null for the usual one. */
  readonly color: string | null;
  readonly highlight: string | null;
  readonly size: number;
  readonly font: string;
  readonly link?: string;
  readonly foot?: string;
}

const MARKERS: Readonly<Record<string, string>> = {
  ...{ yellow: '#FFF2A8', green: '#C9F2C7', cyan: '#C4F1F9', magenta: '#F9D0F0', blue: '#CFE0FF' },
  ...{ red: '#FFD3CF', darkYellow: '#F0E0A0', lightGray: '#E6E8EB', darkGray: '#CBD0D6' },
};
const hexOf = (value: string | undefined): string | null =>
  /^[0-9a-f]{6}$/i.test(value ?? '') ? `#${value!.toUpperCase()}` : null;

export class DocxStyles {
  private readonly styles: ReadonlyMap<string, Xml>;
  private readonly usual: { readonly run: Xml | null; readonly paragraph: Xml | null };
  private readonly first: string | undefined;

  constructor(
    root: Xml | null | undefined,
    private readonly theme: Theme,
  ) {
    const styles = kid(root ?? null, 'styles');
    const all = kidsOf(styles, 'style');
    this.styles = new Map(all.map((style) => [style.attrs.styleId ?? '', style]));
    const defaults = kid(styles, 'docDefaults');
    this.usual = {
      run: kid(defaults, 'rPrDefault', 'rPr'),
      paragraph: kid(defaults, 'pPrDefault', 'pPr'),
    };
    this.first = all.find(
      ({ attrs }) =>
        attrs.type === 'paragraph' && attrs.default !== undefined && isOn(attrs.default),
    )?.attrs.styleId;
  }

  /** A style and those it is based on, the nearest first. */
  chain(id: string | undefined): readonly Xml[] {
    const chain: Xml[] = [];
    for (let next = id; next !== undefined && chain.length < 12; ) {
      const style = this.styles.get(next);
      if (!style) break;
      chain.push(style);
      next = kid(style, 'basedOn')?.attrs.val;
    }
    return chain;
  }
  paragraphChain(props: Xml | null): readonly Xml[] {
    return this.chain(kid(props, 'pStyle')?.attrs.val ?? this.first);
  }
  /** What is said about a paragraph, by the name of the setting. */
  paragraph(props: Xml | null, name: string): Xml | null {
    const all = [
      props,
      ...this.paragraphChain(props).map((style) => kid(style, 'pPr')),
      this.usual.paragraph,
    ];
    return all.map((one) => kid(one, name)).find((one) => one !== null) ?? null;
  }

  look(text: string, run: Xml | null, paragraph: Xml | null): Said {
    const all = [
      run,
      ...this.chain(kid(run, 'rStyle')?.attrs.val).map((style) => kid(style, 'rPr')),
      ...this.paragraphChain(paragraph).map((style) => kid(style, 'rPr')),
      this.usual.run,
    ];
    const say = (name: string): Xml | null =>
      all.map((one) => kid(one, name)).find((one) => one !== null) ?? null;
    const isSet = (name: string): boolean => {
      const said = say(name);
      return said !== null && isOn(said.attrs.val);
    };
    const shade = hexOf(say('shd')?.attrs.fill);
    return {
      text: isSet('caps') ? text.toUpperCase() : text,
      bold: isSet('b'),
      italic: isSet('i'),
      underline: isSet('u'),
      strike: isSet('strike') || isSet('dstrike'),
      color: hexOf(say('color')?.attrs.val),
      highlight: MARKERS[say('highlight')?.attrs.val ?? ''] ?? (shade === '#FFFFFF' ? null : shade),
      size: (numberOf(say('sz'), 'val') ?? 20) / 2,
      font: this.fontIn(all),
    };
  }

  private fontIn(all: readonly (Xml | null)[]): string {
    for (const looks of all) {
      const attrs = kid(looks, 'rFonts')?.attrs;
      if (!attrs) continue;
      const theme = attrs.eastAsiaTheme ?? attrs.asciiTheme;
      const named = attrs.eastAsia ?? attrs.ascii ?? attrs.hAnsi;
      const { major, minor } = this.theme.fonts;
      const face = theme ? (theme.startsWith('major') ? major : minor) : named;
      if (face) return cleanFace(face);
    }
    return cleanFace(this.theme.fonts.minor);
  }

  /** Which level of heading a paragraph is, from its style; 0 is the title. Null for any other. */
  headingLevel(props: Xml | null): number | null {
    const names = this.paragraphChain(props).map((style) => kid(style, 'name')?.attrs.val ?? '');
    if (names.some((name) => /^(title|标题|文档标题|公文标题)$/i.test(name))) return 0;
    const level = numberOf(this.paragraph(props, 'outlineLvl'), 'val');
    if (level !== undefined && level < 9) return Math.min(3, level + 1);
    const named = names.map((name) => /^(?:heading|标题)\s*(\d)/i.exec(name)?.[1]).find(Boolean);
    return named ? Math.min(3, Number(named)) : null;
  }
  /** How headings of a level, or plain words, are meant to look, whether there are any or not. */
  laidDown(level: number | null): Said {
    const wanted =
      level === 0
        ? /^(title|标题|文档标题|公文标题)$/i
        : new RegExp(`^(heading|标题)\\s*${level}$`, 'i');
    const found = [...this.styles].find(([, style]) =>
      wanted.test(kid(style, 'name')?.attrs.val ?? ''),
    );
    if (level === null || !found) return this.look('', null, null);
    const props = {
      name: 'pPr',
      attrs: {},
      text: '',
      kids: [{ name: 'pStyle', attrs: { val: found[0] }, text: '', kids: [] }],
    };
    return this.look('', null, props);
  }
  isContents(props: Xml | null): boolean {
    return this.paragraphChain(props).some((style) =>
      /^(toc|目录)\s*\d/i.test(kid(style, 'name')?.attrs.val ?? ''),
    );
  }
}

const DIGITS = [...'零一二三四五六七八九'];
/** Numbers as Chinese counts them, up to 99. */
const chinese = (value: number): string => {
  const [tens, ones] = [Math.floor(value / 10), value % 10];
  if (value >= 100) return String(value);
  if (tens === 0) return DIGITS[ones]!;
  return `${tens === 1 ? '' : DIGITS[tens]}十${ones === 0 ? '' : DIGITS[ones]}`;
};
const roman = (value: number): string =>
  (
    [
      [10, 'x'],
      [9, 'ix'],
      [5, 'v'],
      [4, 'iv'],
      [1, 'i'],
    ] as const
  ).reduce(
    ({ left, text }, [size, sign]) => ({
      left: left % size,
      text: text + sign.repeat(Math.floor(left / size)),
    }),
    { left: value, text: '' },
  ).text;
function counted(value: number, format: string): string {
  if (/chinese|ideograph|taiwanese|japanese/i.test(format)) return chinese(value);
  if (/letter/i.test(format)) {
    const letter = String.fromCharCode(97 + ((value - 1) % 26));
    return format.startsWith('upper') ? letter.toUpperCase() : letter;
  }
  if (/roman/i.test(format))
    return format.startsWith('upper') ? roman(value).toUpperCase() : roman(value);
  if (/circle/i.test(format) && value <= 20) return String.fromCodePoint(0x2460 + value - 1);
  return format === 'decimalZero' ? String(value).padStart(2, '0') : String(value);
}

export interface Numbered {
  readonly level: number;
  readonly list: 'bullet' | 'number' | null;
  /** What stands in front of it, where it is more than the sign of a list. */
  readonly label: string;
}
export class DocxNumbers {
  private readonly levels = new Map<string, ReadonlyMap<number, Xml>>();
  private readonly counts = new Map<string, number[]>();
  private readonly of = new Map<string, string>();

  constructor(root: Xml | null | undefined) {
    const numbering = kid(root ?? null, 'numbering');
    for (const one of kidsOf(numbering, 'abstractNum'))
      this.levels.set(
        one.attrs.abstractNumId ?? '',
        new Map(kidsOf(one, 'lvl').map((level) => [numberOf(level, 'ilvl') ?? 0, level])),
      );
    for (const one of kidsOf(numbering, 'num'))
      this.of.set(one.attrs.numId ?? '', kid(one, 'abstractNumId')?.attrs.val ?? '');
  }

  /** Counts on, and says what the next paragraph of a list has in front of it. */
  next(id: string | undefined, level: number): Numbered | null {
    const list = this.of.get(id ?? '');
    const levels = this.levels.get(list ?? '');
    const own = levels?.get(level);
    if (list === undefined || !own || id === '0') return null;
    const counts = this.counts.get(list) ?? [];
    const start = (at: number): number =>
      numberOf(kid(levels!.get(at) ?? null, 'start'), 'val') ?? 1;
    for (let at = 0; at < level; at += 1) counts[at] ??= start(at);
    counts[level] = counts[level] === undefined ? start(level) : counts[level] + 1;
    counts.length = level + 1;
    this.counts.set(list, counts);
    const format = kid(own, 'numFmt')?.attrs.val ?? 'decimal';
    const text = kid(own, 'lvlText')?.attrs.val ?? '';
    if (format === 'bullet') return { level, list: 'bullet', label: '' };
    if (format === 'none' || text === '') return { level, list: null, label: '' };
    const label = text.replace(/%(\d)/g, (_, at: string) => {
      const one = Number(at) - 1;
      return counted(
        counts[one] ?? 1,
        kid(levels!.get(one) ?? null, 'numFmt')?.attrs.val ?? 'decimal',
      );
    });
    const isPlain = format === 'decimal' && /^%\d[.．、)）]?$/.test(text);
    return { level, list: isPlain ? 'number' : null, label };
  }
}
