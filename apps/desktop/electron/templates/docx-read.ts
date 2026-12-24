// Reads a Word file into the blocks of a document. The words, headings, lists, tables and pictures
// come along in their order; what the file looks like as a whole becomes the style they share.

import {
  MAX_DOC_BLOCKS,
  MAX_DOC_COLUMNS,
  plainJoins,
  tidyRuns,
  withFoot,
  writeOwnStyle,
  type DocBlock,
  type DocJoin,
  type DocLooks,
  type DocRun,
  type DocWritten,
} from '@kodax-space/space-ipc-schema';
import { readChart } from './charts-read.js';
import { DocxNumbers, DocxStyles, type Numbered, type Said } from './docx-styles.js';
import { settled } from './docx-tree.js';
import { mathText } from './math.js';
import { OfficePackage, type Part } from './package.js';
import type { KeepPicture, Losses, Lost } from './pptx-read.js';
import { kindOfFace, readTheme, toHsl } from './theme.js';
import { first, isOn, kid, kidsOf, numberOf, within, type Xml } from './xml.js';

const MAIN = 'word/document.xml';
const MOST_ROWS = 300;
/** Things that lie on the page rather than in the line, with words of their own. */
const DRAWN = ['drawing', 'pict', 'object'];

type Align = 'left' | 'center' | 'right' | 'justify';
interface Paragraph {
  readonly said: readonly Said[];
  readonly kind: 'heading' | 'text' | 'item';
  readonly level: number;
  readonly list: 'bullet' | 'number' | 'check' | null;
  readonly align: Align;
  /** Distance between lines, in heights of the letters. */
  readonly leading: number | null;
  readonly isIndented: boolean;
  /** Its place in a numbered list. */
  readonly count?: Numbered | null;
}
type Piece =
  | ({ readonly type: 'paragraph' } & Paragraph)
  | {
      readonly type: 'table';
      readonly rows: readonly (readonly (readonly Said[])[])[];
      readonly joins: readonly DocJoin[];
      readonly aligns: readonly Align[];
      readonly widths: readonly number[];
      readonly header: boolean;
    }
  /** Something that is a block already, but for its id. */
  | { readonly type: 'ready'; readonly block: DocBlock };

type Written = Extract<Piece, { type: 'paragraph' }>;

const ALIGNS: Readonly<Record<string, Align>> = {
  ...{ center: 'center', right: 'right', end: 'right', distribute: 'justify' },
};
/** Signs of the picture typefaces that are in use for boxes to tick. */
const SYMBOLS: Readonly<Record<string, string>> = {
  ...{ F0FE: '☑', F052: '☑', F0A8: '☐', F0A3: '☐', F06F: '☐', F02A: '☐', F0FC: '✓', F0D8: '➢' },
  ...{ F0FD: '☒', F051: '☒', F054: '☒', F0FB: '✗', F050: '✓', F04F: '✗', F06E: '■', F06C: '●' },
};
const plain = (said: readonly Said[]): string => said.map((one) => one.text).join('');
const lengthOf = (said: readonly Said[]): number => plain(said).trim().length;

/** With what is counted in front of it as words of its own. */
const labelled = (label: string, said: readonly Said[]): readonly Said[] => {
  if (label === '') return said;
  const { foot: _foot, link: _link, ...look } = said[0]!;
  return [{ ...look, text: `${label}${/[、．）\s]$/.test(label) ? '' : ' '}` }, ...said];
};

/** A box to tick or a list to choose from, as they were made before there were controls. */
function formField(asked: Xml | null): string {
  const [box, list] = [kid(asked, 'checkBox'), kid(asked, 'ddList')];
  if (box) {
    const state = kid(box, 'checked') ?? kid(box, 'default');
    return state && isOn(state.attrs.val) ? '☑' : '☐';
  }
  const at = numberOf(kid(list, 'result') ?? kid(list, 'default'), 'val') ?? 0;
  return kidsOf(list, 'listEntry')[at]?.attrs.val ?? '';
}

class BodyReader {
  readonly pieces: Piece[] = [];
  private hasContents = false;

  constructor(
    private readonly file: OfficePackage,
    private readonly part: Part,
    private readonly styles: DocxStyles,
    private readonly numbers: DocxNumbers,
    private readonly feet: ReadonlyMap<string, string>,
    private readonly keep: KeepPicture,
    private readonly lost: Losses,
    /** How wide the words may run, in points. */
    private readonly width: number,
  ) {}

  private lose(what: Lost, count = 1): void {
    if (count > 0) this.lost.set(what, (this.lost.get(what) ?? 0) + count);
  }

  async read(body: Xml | null): Promise<void> {
    const nodes = (body?.kids ?? []).filter(({ name }) => name === 'p' || name === 'tbl');
    for (const [at, node] of nodes.entries()) {
      if (this.pieces.length >= MAX_DOC_BLOCKS) return this.lose('length', nodes.length - at);
      if (node.name === 'p') await this.paragraph(node);
      else await this.table(node);
    }
  }

  /** An empty line too has the size and the typeface of what would stand in it. */
  private shown(said: readonly Said[], props: Xml | null): readonly Said[] {
    return said.length > 0 ? said : [this.styles.look('', kid(props, 'rPr'), props)];
  }

  /** What is counted in front of a paragraph, if it is one of a list. */
  private count(props: Xml | null): Numbered | null {
    const numbering = this.styles.paragraph(props, 'numPr');
    return this.numbers.next(
      kid(numbering, 'numId')?.attrs.val,
      numberOf(kid(numbering, 'ilvl'), 'val') ?? 0,
    );
  }

  private async paragraph(node: Xml): Promise<void> {
    const props = kid(node, 'pPr');
    if (this.styles.isContents(props) || this.beginsContents(node)) {
      if (!this.hasContents) this.pieces.push({ type: 'ready', block: { type: 'toc', id: 'b' } });
      this.hasContents = true;
      return;
    }
    const breaks = this.styles.paragraph(props, 'pageBreakBefore');
    if (breaks && isOn(breaks.attrs.val)) this.breakPage();
    const counted = this.count(props);
    const after: Piece[] = [];
    const said = this.shown(await this.words(node, props, after), props);
    const level = this.styles.headingLevel(props);
    const isHeading = level !== null && lengthOf(said) > 0;
    const list = !isHeading && counted ? counted.list : null;
    const isSigned = counted !== null && counted.list !== 'bullet';
    const full = isSigned && !list ? labelled(counted.label, said) : said;
    const spacing = this.styles.paragraph(props, 'spacing');
    const indent = this.styles.paragraph(props, 'ind')?.attrs;
    if (lengthOf(full) > 0 || after.length === 0)
      this.pieces.push({
        type: 'paragraph',
        said: full,
        kind: isHeading ? 'heading' : list ? 'item' : 'text',
        level: isHeading ? level : list ? Math.min(4, counted!.level) : 0,
        list,
        count: counted,
        align: ALIGNS[this.styles.paragraph(props, 'jc')?.attrs.val ?? ''] ?? 'left',
        leading: leadingOf(spacing, said[0]!.size),
        isIndented:
          Number(indent?.firstLineChars ?? 0) > 100 || Number(indent?.firstLine ?? 0) > 200,
      });
    this.pieces.push(...after);
    // A section that begins on a new page ends the one before it.
    const section = kid(props, 'sectPr');
    if (section && kid(section, 'type')?.attrs.val !== 'continuous') this.breakPage();
  }

  private beginsContents(node: Xml): boolean {
    return [...within(node, 'instrText')].some(({ text }) => /^\s*TOC\b/.test(text));
  }
  private breakPage(): void {
    const last = this.pieces.at(-1);
    if (!last || (last.type === 'ready' && last.block.type === 'break')) return;
    this.pieces.push({ type: 'ready', block: { type: 'break', id: 'b' } });
  }

  /** The words of a paragraph; pictures and boxes in it come behind it. */
  private async words(
    node: Xml,
    props: Xml | null,
    after: Piece[],
    link?: string,
  ): Promise<Said[]> {
    const said: Said[] = [];
    /** For each field that is open, whether this is still what it was asked. */
    const fields: boolean[] = [];
    for (const one of node.kids) {
      if (one.name === 'hyperlink')
        said.push(...(await this.words(one, props, after, this.linkOf(one) ?? link)));
      else if (one.name === 'fldSimple') said.push(...(await this.words(one, props, after, link)));
      else if (one.name === 'oMath' || one.name === 'oMathPara') {
        said.push(this.styles.look(mathText(one), null, props));
        this.lose('math');
      }
      if (one.name !== 'r') continue;
      const looks = kid(one, 'rPr');
      if (this.styles.isHidden(looks, props)) {
        if ([...within(one, 't')].some(({ text }) => text.trim() !== '')) this.lose('hidden');
        continue;
      }
      const add = (text: string): void => {
        if (text !== '' && !fields.includes(true))
          said.push({ ...this.styles.look(text, looks, props), ...(link ? { link } : {}) });
      };
      for (const part of one.kids) {
        // What a field was asked is not part of the text; what it came to is.
        if (part.name === 'fldChar') {
          const step = part.attrs.fldCharType;
          if (step === 'begin') {
            add(formField(kid(part, 'ffData')));
            fields.push(true);
          } else if (step === 'separate') fields[fields.length - 1] = false;
          else fields.pop();
        } else if (part.name === 't') add(part.text);
        else if (part.name === 'tab' || part.name === 'ptab') add('　　');
        else if (part.name === 'noBreakHyphen') add('-');
        else if (part.name === 'cr') add('\n');
        else if (part.name === 'sym') add(SYMBOLS[(part.attrs.char ?? '').toUpperCase()] ?? '•');
        else if (part.name === 'ruby')
          add([...within(kid(part, 'rubyBase'), 't')].map(({ text }) => text).join(''));
        else if (part.name === 'br') {
          if (part.attrs.type === 'page')
            after.push({ type: 'ready', block: { type: 'break', id: 'b' } });
          else add('\n');
        } else if (part.name === 'footnoteReference' || part.name === 'endnoteReference') {
          const foot = this.feet.get(`${part.name[0]}${part.attrs.id}`);
          const last = said.at(-1);
          if (foot && last) said[said.length - 1] = { ...last, foot };
        } else if (DRAWN.includes(part.name)) await this.drawing(part, after);
      }
    }
    return said;
  }
  private linkOf(node: Xml): string | null {
    const target = this.part.outside.get(node.attrs['r:id'] ?? '');
    return target && /^(https?:|mailto:)/i.test(target) ? target.slice(0, 2000) : null;
  }

  private async drawing(node: Xml, after: Piece[]): Promise<void> {
    const align = first(node, 'positionH')
      ? ALIGNS[kid(first(node, 'positionH'), 'align')?.text ?? '']
      : undefined;
    const across = numberOf(first(node, 'extent'), 'cx');
    const chart = first(node, 'chart');
    if (chart) {
      const part = await this.file.linked(this.part, chart.attrs['r:id']);
      const read = part && readChart(part.xml);
      if (read) after.push({ type: 'ready', block: { type: 'chart', id: 'b', ...read.drawn } });
      if (!read) this.lose('charts');
      else if (read.isPart) this.lose('chartData');
    }
    // What is in a box comes along with its words.
    const box = ['txbxContent'];
    for (const picture of [...within(node, 'blip', box), ...within(node, 'imagedata', box)]) {
      const id = picture.attrs['r:embed'] ?? picture.attrs['r:id'];
      const target = this.part.links.get(id ?? '')?.target;
      const bytes = target ? await this.file.bytes(target) : null;
      const asset = bytes && (await this.keep(target!.replace(/^.*\//, ''), bytes));
      if (!asset) {
        this.lose('pictures');
        continue;
      }
      const share = across === undefined ? 0.6 : across / 12_700 / this.width;
      after.push({
        type: 'ready',
        block: {
          ...{ type: 'image', id: 'b', asset },
          width: Math.min(1, Math.max(0.1, Math.round(share * 100) / 100)),
          ...(align === 'center' || align === 'right' ? { align } : {}),
        },
      });
    }
    // Boxes lie anywhere on the page there; here their words stand in the text.
    for (const content of within(node, 'txbxContent', box)) {
      this.lose('boxes');
      const inner = new BodyReader(
        this.file,
        this.part,
        this.styles,
        this.numbers,
        this.feet,
        this.keep,
        this.lost,
        this.width,
      );
      await inner.read(content);
      after.push(
        ...inner.pieces.filter((piece) => piece.type !== 'paragraph' || lengthOf(piece.said) > 0),
      );
    }
  }

  private async table(node: Xml): Promise<void> {
    const grid = kidsOf(kid(node, 'tblGrid'), 'gridCol').map((one) => numberOf(one, 'w') ?? 1);
    const lines = kidsOf(node, 'tr').slice(0, MOST_ROWS);
    if (kidsOf(node, 'tr').length > MOST_ROWS) this.lose('tables');
    const cells: TableCell[] = [];
    let isDressed = lines.length > 1;
    const after: Piece[] = [];
    for (const [row, line] of lines.entries()) {
      let column = numberOf(kid(kid(line, 'trPr'), 'gridBefore'), 'val') ?? 0;
      for (const cell of kidsOf(line, 'tc')) {
        const looks = kid(cell, 'tcPr');
        const across = numberOf(kid(looks, 'gridSpan'), 'val') ?? 1;
        const merge = kid(looks, 'vMerge');
        const start = column;
        column += across;
        if (merge && merge.attrs.val !== 'restart') {
          // It goes on from the cell above, which has the words.
          const above = cells.find(
            (one) => one.column === start && one.row + one.down === row && one.isJoined,
          );
          if (above) {
            above.down += 1;
            continue;
          }
        }
        const { said, align } = await this.cell(cell, after);
        cells.push({ row, column: start, down: 1, across, said, align, isJoined: merge !== null });
        if (row > 0) continue;
        const shade = kid(looks, 'shd')?.attrs.fill;
        const isShaded = shade !== undefined && !/^(auto|ffffff)$/i.test(shade);
        isDressed &&=
          isShaded || (said.length > 0 && said.every((one) => one.bold || one.text.trim() === ''));
      }
    }
    const count = Math.max(0, ...cells.map((cell) => cell.column + cell.across));
    if (count === 0) return;
    const widths = Array.from({ length: count }, (_, at) => grid[at] ?? 1);
    dropSlivers(cells, widths);
    if (widths.length > MAX_DOC_COLUMNS) this.lose('tables');
    const columns = Math.min(widths.length, MAX_DOC_COLUMNS);
    const all = widths.slice(0, columns).reduce((sum, size) => sum + size, 0);
    const rows = lines.map(() => Array.from({ length: columns }, (): readonly Said[] => []));
    const shown = cells.filter((cell) => cell.column < columns);
    for (const cell of shown) rows[cell.row]![cell.column] = cell.said;
    this.pieces.push({
      type: 'table',
      rows,
      joins: shown.flatMap(({ row, column, down, across, align }) => {
        const wide = Math.min(across, columns - column);
        if (down * wide === 1) return [];
        return [{ row, column, down, across: wide, ...(wide > 1 ? { align } : {}) }];
      }),
      aligns: Array.from({ length: columns }, (_, at) => {
        const there = shown.filter((cell) => cell.column === at && cell.said.length > 0);
        const alone = there.filter((cell) => cell.across === 1);
        return common((alone.length > 0 ? alone : there).map((cell) => cell.align)) ?? 'left';
      }),
      widths:
        grid.length >= columns
          ? widths
              .slice(0, columns)
              .map((size) => Math.min(1, Math.max(0.02, Math.round((size / all) * 1000) / 1000)))
          : [],
      header: isDressed,
    });
    this.pieces.push(...after);
  }

  private async cell(cell: Xml, after: Piece[]): Promise<Pick<TableCell, 'said' | 'align'>> {
    const said: Said[] = [];
    const aligns: Align[] = [];
    for (const paragraph of within(cell, 'p', DRAWN)) {
      const props = kid(paragraph, 'pPr');
      const counted = this.count(props);
      const own = await this.words(paragraph, props, after);
      const words = counted ? labelled(counted.label, this.shown(own, props)) : own;
      if (said.length > 0 && words.length > 0) said.push({ ...words[0]!, text: '\n' });
      said.push(...words);
      if (words.length > 0)
        aligns.push(ALIGNS[this.styles.paragraph(props, 'jc')?.attrs.val ?? ''] ?? 'left');
    }
    return { said, align: common(aligns) ?? 'left' };
  }
}

interface TableCell {
  readonly row: number;
  column: number;
  down: number;
  across: number;
  readonly said: readonly Said[];
  readonly align: Align;
  readonly isJoined: boolean;
}

/**
 * Where lines of neighbouring rows miss each other by a hair, Word counts a column between them.
 * It goes, unless some cell stands in it alone.
 */
function dropSlivers(cells: readonly TableCell[], widths: number[]): void {
  const all = widths.reduce((sum, size) => sum + size, 0);
  for (let at = widths.length - 1; at >= 0; at -= 1) {
    if (widths[at]! / all >= 0.02 || widths.length === 1) continue;
    if (cells.some((cell) => cell.column === at && cell.across === 1)) continue;
    const [gone] = widths.splice(at, 1);
    widths[Math.max(0, at - 1)]! += gone!;
    for (const cell of cells) {
      if (cell.column <= at && cell.column + cell.across > at) cell.across -= 1;
      else if (cell.column > at) cell.column -= 1;
    }
  }
}

/** What most of them are. */
const common = <T>(all: readonly T[]): T | undefined => {
  const counts = new Map<T, number>();
  for (const one of all) counts.set(one, (counts.get(one) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
};

function leadingOf(spacing: Xml | null, size: number): number | null {
  const line = numberOf(spacing, 'line');
  if (line === undefined) return null;
  const rule = spacing!.attrs.lineRule ?? 'auto';
  // As the files written here have it: single spacing is 1.2 heights of the letters.
  const leading = rule === 'auto' ? line / 200 : line / 20 / size;
  return Math.min(3, Math.max(1, Math.round(leading * 100) / 100));
}

// ---- headings nobody has marked as such

const SIGNS: readonly (readonly [RegExp, number])[] = [
  [/^第[一二三四五六七八九十百\d]+[章篇编部]/, 1],
  [/^[一二三四五六七八九十]+[、.．]/, 1],
  [/^第[一二三四五六七八九十百\d]+[节条]/, 2],
  [/^[（(][一二三四五六七八九十]+[)）]/, 2],
  [/^\d+\.\d+\.\d+/, 3],
  [/^\d+\.\d+/, 2],
  [/^\d+[、.．]\s*\D/, 2],
];
/** What the names of papers end with. */
const NAMES =
  /(?:通知|公告|通告|通报|决定|意见|函|请示|批复|报告|合同|协议|方案|计划|总结|制度|办法|规定|细则|章程|纪要|记录|表|书|单|简历|证明|说明|手册|指南|agreement|contract|report|minutes|notice|plan|form)(?:\s*[（(].{1,20}[)）])?$/i;
/** Whose it is, or which: "某某市教育局文件", "合同编号：…". */
const NO_TITLE = /[:：]|编号|文件$|(?:公司|集团|大学|学院|局|委员会|政府|中心)$|〔\d{4}〕/;

/** The line that says what the paper is, which is not always the largest one. */
function titleIn(opening: readonly Written[], usual: number): Written | undefined {
  const able = opening.filter((one) => {
    const text = plain(one.said).trim();
    const isShown = one.said[0]!.size > usual + 2 || one.align === 'center';
    return isShown && text.length <= 60 && !SIGNS.some(([sign]) => sign.test(text));
  });
  const largest = (all: readonly Written[]): Written | undefined =>
    all.reduce<Written | undefined>(
      (most, one) => (most && most.said[0]!.size >= one.said[0]!.size ? most : one),
      undefined,
    );
  const said = (one: Written): string => plain(one.said).trim();
  return (
    largest(able.filter((one) => NAMES.test(said(one)))) ??
    largest(able.filter((one) => !NO_TITLE.test(said(one))))
  );
}

/**
 * Lists count on over the paragraphs between them there, and begin anew behind each here. Clauses
 * refer to each other by number, so where the two differ the numbers are written out.
 */
function withNumbers(pieces: readonly Piece[]): readonly Piece[] {
  const broken = new Set<string>();
  let counts: number[] = [];
  for (const one of pieces) {
    if (one.type !== 'paragraph' || !one.list || !one.count) {
      counts = [];
      continue;
    }
    counts = counts.slice(0, one.level + 1);
    const next = one.list === 'number' ? (counts[one.level] ?? 0) + 1 : 0;
    counts[one.level] = next;
    if (one.list === 'number' && next !== one.count.value) broken.add(one.count.id);
  }
  if (broken.size === 0) return pieces;
  // Without these the lists between them may begin anew as well.
  return withNumbers(
    pieces.map((one): Piece => {
      if (one.type !== 'paragraph' || one.list !== 'number' || !broken.has(one.count!.id))
        return one;
      const said = labelled(one.count!.label, one.said);
      return { ...one, said, kind: 'text', level: 0, list: null };
    }),
  );
}

/** Many files are written without styles: a heading is then told by how it begins and stands out. */
function withHeadings(
  pieces: readonly Piece[],
  usual: { readonly size: number; readonly font: string },
): Piece[] {
  const isMarked = pieces.some(
    (one) => one.type === 'paragraph' && one.kind === 'heading' && one.level > 0,
  );
  const hasTitle = pieces.some(
    (one) => one.type === 'paragraph' && one.kind === 'heading' && one.level === 0,
  );
  const opening = pieces
    .slice(0, 12)
    .flatMap((one) => (one.type === 'paragraph' && lengthOf(one.said) > 0 ? [one] : []));
  const title = hasTitle ? undefined : titleIn(opening, usual.size);
  return pieces.map((one): Piece => {
    if (one === title && title) return { ...title, kind: 'heading', level: 0 };
    if (isMarked || one.type !== 'paragraph' || one.kind !== 'text') return one;
    const text = plain(one.said).trim();
    const level = SIGNS.find(([sign]) => sign.test(text))?.[1];
    if (level === undefined || text.length > 40 || /[。；;，,]$/.test(text)) return one;
    const standsOut = one.said.every(
      (run) =>
        run.text.trim() === '' ||
        run.bold ||
        run.size > usual.size + 0.9 ||
        kindOfFace(run.font) !== kindOfFace(usual.font),
    );
    return standsOut ? { ...one, kind: 'heading', level } : one;
  });
}

// ---- the look they share

const isDull = (hex: string): boolean => {
  const [, s, l] = toHsl(hex);
  return s < 0.15 || l < 0.12;
};
interface Look {
  readonly style: string;
  readonly size: number;
  readonly sizes: readonly [number, number, number, number];
  readonly ink: string;
  readonly main: string;
  readonly isColored: boolean;
  readonly faces: { readonly heading: string; readonly body: string };
  readonly isCentered: boolean;
  readonly leading: number;
}

function lookOf(
  pieces: readonly Piece[],
  accent: string | undefined,
  /** What the file has laid down for headings and text, for those that are not in it. */
  laid: (level: number | null) => Said,
): Look {
  const written = pieces.flatMap((one) => (one.type === 'paragraph' ? [one] : []));
  const texts = written.filter((one) => one.kind !== 'heading');
  /** Each run counted by its letters. */
  const weighed = <T>(all: readonly Written[], pick: (run: Said) => T): readonly T[] =>
    all.flatMap((one) =>
      one.said.flatMap((run) =>
        Array.from({ length: Math.ceil(run.text.trim().length / 8) }, () => pick(run)),
      ),
    );
  const at = (level: number): readonly Written[] =>
    written.filter((one) => one.kind === 'heading' && one.level === level);
  const size = common(weighed(texts, (run) => run.size)) ?? laid(null).size;
  const levels = [0, 1, 2, 3].map((level) => common(weighed(at(level), (run) => run.size)));
  const usual = [1.8, 1.35, 1.15, 1.05].map((share, level) =>
    laid(level).size > size ? laid(level).size : size * share,
  );
  const sizes = levels.map((own, level) =>
    Math.min(96, Math.round((own ?? usual[level]!) * 2) / 2),
  );
  const headings = written.filter((one) => one.kind === 'heading' && one.level > 0);
  const tint =
    headings.length + at(0).length > 0
      ? common(weighed(headings.length > 0 ? headings : at(0), (run) => run.color))
      : laid(1).color;
  const isColored = tint != null && !isDull(tint);
  const ink = common(weighed(texts, (run) => run.color)) ?? '#000000';
  const main = isColored ? tint : accent && !isDull(accent) ? accent : '#1F3A5F';
  const faces = {
    heading:
      common(weighed(headings.length > 0 ? headings : at(0), (run) => run.font)) ||
      laid(1).font ||
      'Microsoft YaHei',
    body: common(weighed(texts, (run) => run.font)) || laid(null).font || 'SimSun',
  };
  const isCentered = at(0).some((one) => one.align === 'center');
  const leading =
    common(
      texts.flatMap((one) =>
        one.leading !== null && lengthOf(one.said) > 20 ? [one.leading] : [],
      ),
    ) ?? 1.5;
  const long = texts.filter(
    (one) => one.kind === 'text' && one.align === 'left' && lengthOf(one.said) > 30,
  );
  const isIndented = long.filter((one) => one.isIndented).length > long.length / 2;
  const style = writeOwnStyle({
    ...{ heading: kindOfFace(faces.heading), body: kindOfFace(faces.body), faces },
    ...{ ink, muted: '#666666', main, soft: '#F2F3F5', line: '#BFC4CB' },
    ...{ size, leading, sizes: sizes as unknown as [number, number, number, number] },
    headingColor: isColored ? 'main' : 'ink',
    ...(isCentered ? { titleCentered: true } : {}),
    ...(isIndented ? { indent: true } : {}),
  });
  return {
    ...{ style, size, ink, main, isColored, faces, isCentered, leading },
    sizes: sizes as unknown as Look['sizes'],
  };
}

/** Words with only what is different from the style. */
function runsOf(
  said: readonly Said[],
  base: {
    readonly size: number;
    readonly color: string;
    readonly face: string;
    readonly isBold: boolean;
  },
): DocRun[] {
  let runs: DocRun[] = [];
  for (const one of said) {
    if (one.text === '') continue;
    const kind = kindOfFace(one.font);
    const looks: DocLooks = {
      ...(one.bold && !base.isBold ? { bold: true } : {}),
      ...(one.italic ? { italic: true } : {}),
      ...(one.underline ? { underline: true } : {}),
      ...(one.strike ? { strike: true } : {}),
      ...(one.color && one.color !== base.color ? { color: one.color } : {}),
      ...(one.highlight ? { highlight: one.highlight } : {}),
      ...(Math.abs(one.size - base.size) >= 0.5
        ? { size: Math.min(96, Math.max(6, one.size)) }
        : {}),
      ...(kind === kindOfFace(base.face) ? {} : { face: kind }),
      ...(one.link ? { link: one.link } : {}),
    };
    runs.push({ text: one.text.slice(0, 20_000), ...looks });
    if (one.foot) runs = withFoot(runs, one.foot.slice(0, 1000));
  }
  return tidyRuns(runs);
}

function written(one: Written, look: Look, id: string): DocWritten {
  const isHeading = one.kind === 'heading';
  const runs = runsOf(one.said, {
    size: isHeading ? look.sizes[one.level]! : look.size,
    color: isHeading && look.isColored && one.level > 0 ? look.main : look.ink,
    face: isHeading ? look.faces.heading : look.faces.body,
    isBold: isHeading,
  });
  const isUsual =
    one.align === 'left' ||
    (isHeading && one.level === 0 && look.isCentered && one.align === 'center');
  const shared = {
    ...{ id, runs },
    ...(isUsual ? {} : { align: one.align }),
    ...(one.leading !== null && Math.abs(one.leading - look.leading) > 0.15 && !isHeading
      ? { leading: one.leading }
      : {}),
  };
  if (isHeading) return { type: 'heading', level: one.level, ...shared };
  return one.list
    ? { type: 'item', list: one.list, level: one.level, ...shared }
    : { type: 'text', ...shared };
}

function blocksOf(pieces: readonly Piece[], look: Look): DocBlock[] {
  let empty = 0;
  return pieces.flatMap((one, at): DocBlock[] => {
    const id = `b${at + 1}`;
    if (one.type === 'ready') return [{ ...one.block, id }];
    if (one.type === 'table') {
      const base = { size: Math.min(12, look.size - 0.5), color: look.ink, face: look.faces.body };
      return [
        {
          ...{ type: 'table', id },
          rows: one.rows.map((row, line) =>
            row.map((cell) => runsOf(cell, { ...base, isBold: line === 0 && one.header })),
          ),
          ...(one.header ? {} : { header: false as const }),
          ...(one.joins.length > 0 ? { joins: plainJoins(one.joins, one.aligns) } : {}),
          ...(one.widths.length > 0 ? { widths: [...one.widths] } : {}),
          ...(one.aligns.some((align) => align !== 'left') ? { aligns: [...one.aligns] } : {}),
        },
      ];
    }
    // Room is made with empty lines in many files; a few of them say as much as a page of them.
    empty = lengthOf(one.said) === 0 ? empty + 1 : 0;
    return empty > 4 ? [] : [written(one, look, id)];
  });
}

export interface ReadDocument {
  readonly title: string;
  readonly style: string;
  readonly header?: string;
  readonly blocks: readonly DocBlock[];
  readonly lost: Losses;
}

/** The content of a file and the look it has. Throws when it is not a Word file. */
export async function readDocx(
  bytes: Buffer,
  name: string,
  keep: KeepPicture,
): Promise<ReadDocument> {
  const file = await OfficePackage.open(bytes, MAIN);
  const main = (await file.part(MAIN))!;
  const body = kid(settled(main.xml), 'document', 'body');
  const theme = readTheme((await file.following(main, 'theme'))?.xml);
  const styles = new DocxStyles((await file.following(main, 'styles'))?.xml, theme);
  const numbering = (await file.following(main, 'numbering'))?.xml;
  const lost: Losses = new Map();
  const feet = new Map<string, string>();
  for (const [kind, letter, item] of [
    ['footnotes', 'f', 'footnote'],
    ['endnotes', 'e', 'endnote'],
  ] as const)
    for (const note of within((await file.following(main, kind))?.xml, item)) {
      const text = [...within(note, 't')]
        .map((one) => one.text)
        .join('')
        .trim();
      if (text) feet.set(`${letter}${note.attrs.id}`, text);
    }
  const section = kid(body, 'sectPr');
  const [page, margins] = [kid(section, 'pgSz'), kid(section, 'pgMar')];
  const width =
    ((numberOf(page, 'w') ?? 11_906) -
      (numberOf(margins, 'left') ?? 1800) -
      (numberOf(margins, 'right') ?? 1800)) /
    20;
  const reader = (part: Part): BodyReader =>
    new BodyReader(
      file,
      part,
      styles,
      new DocxNumbers(numbering),
      feet,
      keep,
      lost,
      Math.max(100, width),
    );
  const whole = reader(main);

  // What stands at the head of the pages: its words go there, its pictures begin the document.
  const link = kidsOf(section, 'headerReference').find(({ attrs }) => attrs.type !== 'even')?.attrs[
    'r:id'
  ];
  const head = await file.linked(main, link);
  let header = '';
  if (head) {
    const top = reader(head);
    await top.read(settled(head.xml).kids[0] ?? null);
    header = top.pieces
      .flatMap((one) =>
        one.type === 'paragraph' ? [one.said] : one.type === 'table' ? one.rows.flat() : [],
      )
      .map((said) => plain(said).trim())
      .filter(Boolean)
      .join(' ')
      .slice(0, 80);
    whole.pieces.push(
      ...top.pieces.filter((one) => one.type === 'ready' && one.block.type === 'image'),
    );
  }
  const foot = await file.linked(
    main,
    kidsOf(section, 'footerReference').find(({ attrs }) => attrs.type !== 'even')?.attrs['r:id'],
  );
  const atFoot = [...within(foot?.xml, 't')].map(({ text }) => text).join('');
  // The number of the page is written there anyway.
  if (/[^\s\d第页共/\-–—·]/.test(atFoot.replace(/page|of/gi, ''))) lost.set('footers', 1);
  await whole.read(body);
  while (whole.pieces.length > 0) {
    const last = whole.pieces.at(-1)!;
    if (last.type !== 'paragraph' || lengthOf(last.said) > 0) break;
    whole.pieces.pop();
  }
  const letters = whole.pieces.flatMap((one) =>
    one.type === 'paragraph' && one.kind === 'text' ? one.said : [],
  );
  const usual = {
    size:
      common(
        letters.flatMap((run) =>
          Array.from({ length: Math.ceil(run.text.length / 8) }, () => run.size),
        ),
      ) ?? 11,
    font:
      common(
        letters.flatMap((run) =>
          Array.from({ length: Math.ceil(run.text.length / 8) }, () => run.font),
        ),
      ) ?? '',
  };
  const pieces = withHeadings(withNumbers(whole.pieces), usual);
  const look = lookOf(pieces, theme.colors.accent1, (level) => styles.laidDown(level));
  const read = blocksOf(pieces, look);
  // A file may have nothing but its styles, which is what it is for.
  const blocks: DocBlock[] = read.length > 0 ? read : [{ type: 'text', id: 'b1', runs: [] }];
  const title = pieces.find(
    (one): one is Piece & Written => one.type === 'paragraph' && one.kind === 'heading',
  );
  return {
    title: (title ? plain(title.said).replace(/\s+/g, ' ').trim() : name).slice(0, 200) || name,
    ...{ style: look.style, blocks, lost },
    ...(header ? { header } : {}),
  };
}
