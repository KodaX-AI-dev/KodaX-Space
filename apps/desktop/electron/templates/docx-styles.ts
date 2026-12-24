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

  private looks(run: Xml | null, paragraph: Xml | null): readonly (Xml | null)[] {
    return [
      run,
      ...this.chain(kid(run, 'rStyle')?.attrs.val).map((style) => kid(style, 'rPr')),
      ...this.paragraphChain(paragraph).map((style) => kid(style, 'rPr')),
      this.usual.run,
    ];
  }
  /** Words that are in the file, but that Word neither shows nor prints. */
  isHidden(run: Xml | null, paragraph: Xml | null): boolean {
    const said = this.looks(run, paragraph).find((one) => kid(one, 'vanish') !== null);
    return said !== undefined && isOn(kid(said, 'vanish')!.attrs.val);
  }

  look(text: string, run: Xml | null, paragraph: Xml | null): Said {
    const all = this.looks(run, paragraph);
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
/** Numbers as Chinese counts them, up to 999. */
function chinese(value: number): string {
  const [hundreds, tens, ones] = [Math.floor(value / 100), Math.floor(value / 10) % 10, value % 10];
  if (value >= 1000 || value === 0) return String(value);
  const last = ones === 0 ? '' : DIGITS[ones]!;
  if (hundreds === 0) return tens === 0 ? last : `${tens === 1 ? '' : DIGITS[tens]}十${last}`;
  const middle = tens > 0 ? `${DIGITS[tens]}十` : ones > 0 ? '零' : '';
  return `${DIGITS[hundreds]}百${middle}${last}`;
}
/** The words of formal amounts, which cannot be changed with a stroke. */
const FORMAL: Readonly<Record<string, string>> = {
  ...{ 一: '壹', 二: '贰', 三: '叁', 四: '肆', 五: '伍', 六: '陆', 七: '柒', 八: '捌' },
  ...{ 九: '玖', 十: '拾', 百: '佰' },
};
const [STEMS, BRANCHES] = [[...'甲乙丙丁戊己庚辛壬癸'], [...'子丑寅卯辰巳午未申酉戌亥']];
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
  if (value < 1) return String(value);
  if (format === 'ideographTraditional') return STEMS[(value - 1) % 10]!;
  if (format === 'ideographZodiac') return BRANCHES[(value - 1) % 12]!;
  if (/legal/i.test(format)) {
    const said = chinese(value);
    return [...(said.startsWith('十') ? `一${said}` : said)].map((it) => FORMAL[it] ?? it).join('');
  }
  if (format === 'decimalEnclosedParen' && value <= 20)
    return String.fromCodePoint(0x2474 + value - 1);
  if (format === 'decimalEnclosedFullstop' && value <= 20)
    return String.fromCodePoint(0x2488 + value - 1);
  if (/chinese|ideograph(?!Enclosed)|taiwanese|japanese/i.test(format)) return chinese(value);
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
  /** The list it belongs to; several may share one way of counting. */
  readonly id: string;
  readonly level: number;
  readonly list: 'bullet' | 'number' | null;
  readonly value: number;
  /** What stands in front of it there. */
  readonly label: string;
}
interface List {
  /** Lists over the same one count on from each other. */
  readonly counter: string;
  readonly levels: ReadonlyMap<number, Xml>;
  readonly begins: ReadonlyMap<number, number>;
}
const levelsIn = (node: Xml): ReadonlyMap<number, Xml> =>
  new Map(kidsOf(node, 'lvl').map((level) => [numberOf(level, 'ilvl') ?? 0, level]));

export class DocxNumbers {
  private readonly lists = new Map<string, List>();
  private readonly counts = new Map<string, (number | undefined)[]>();
  private readonly begun = new Set<string>();

  constructor(root: Xml | null | undefined) {
    const numbering = kid(root ?? null, 'numbering');
    const all = kidsOf(numbering, 'abstractNum');
    /** One made as a style holds only the name of it, and another one what it is. */
    const meant = (one: Xml | undefined): Xml | undefined => {
      const link = kid(one, 'numStyleLink')?.attrs.val;
      return link ? (all.find((other) => kid(other, 'styleLink')?.attrs.val === link) ?? one) : one;
    };
    for (const one of kidsOf(numbering, 'num')) {
      const counter = kid(one, 'abstractNumId')?.attrs.val ?? '';
      const shared = meant(all.find(({ attrs }) => attrs.abstractNumId === counter));
      if (!shared) continue;
      const levels = new Map(levelsIn(shared));
      const begins = new Map<number, number>();
      for (const over of kidsOf(one, 'lvlOverride')) {
        const at = numberOf(over, 'ilvl') ?? 0;
        for (const [, level] of levelsIn(over)) levels.set(at, level);
        const start = numberOf(kid(over, 'startOverride'), 'val');
        if (start !== undefined) begins.set(at, start);
      }
      this.lists.set(one.attrs.numId ?? '', { counter, levels, begins });
    }
  }

  /** Counts on, and says what the next paragraph of a list has in front of it. */
  next(id: string | undefined, level: number): Numbered | null {
    const list = this.lists.get(id ?? '');
    const own = list?.levels.get(level);
    if (!id || !list || !own || id === '0') return null;
    const counts = this.counts.get(list.counter) ?? [];
    this.counts.set(list.counter, counts);
    const said = (at: number, name: string): string | undefined =>
      kid(list.levels.get(at) ?? null, name)?.attrs.val;
    const start = (at: number): number => Number(said(at, 'start') ?? 1);
    for (let at = 0; at < level; at += 1) counts[at] ??= start(at);
    const begins = this.begun.has(`${id} ${level}`) ? undefined : list.begins.get(level);
    this.begun.add(`${id} ${level}`);
    const last = counts[level];
    const value = begins ?? (last === undefined ? start(level) : last + 1);
    counts[level] = value;
    // Articles may be counted through all chapters.
    for (let at = level + 1; at < counts.length; at += 1) {
      const after = said(at, 'lvlRestart');
      if (after === undefined || level < Number(after)) counts[at] = undefined;
    }
    const format = said(level, 'numFmt') ?? 'decimal';
    const text = said(level, 'lvlText') ?? '';
    const shared = { id, level, value };
    if (format === 'bullet') return { ...shared, list: 'bullet', label: '•' };
    if (format === 'none' || text === '') return { ...shared, list: null, label: '' };
    const isLegal = kid(own, 'isLgl') !== null && isOn(said(level, 'isLgl'));
    const label = text.replace(/%(\d)/g, (_, digit: string) => {
      const at = Number(digit) - 1;
      const way = isLegal ? 'decimal' : (said(at, 'numFmt') ?? 'decimal');
      return counted(counts[at] ?? start(at), way);
    });
    const isPlain = format === 'decimal' && /^%\d[.．、)）]?$/.test(text);
    return { ...shared, list: isPlain ? 'number' : null, label };
  }
}
