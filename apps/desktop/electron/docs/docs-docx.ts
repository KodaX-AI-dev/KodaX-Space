// Writes a document as a native Word file: headings are Word's headings, so its navigation and
// table of contents work; lists number themselves; tables, charts and links stay what they are.

import JSZip from 'jszip';
import {
  docCellAlign,
  docCells,
  blockWords,
  DOC_CHART,
  DOC_PAGE,
  docChartStyle,
  docColor,
  docHeadingFace,
  docItemSign,
  docNumbers,
  docStyle,
  docTableSize,
  endsFoot,
  plainWords,
  type Doc,
  type DocAlign,
  type DocBlock,
  type DocRun,
  type DocStyle,
  type SlideTypeface,
} from '@kodax-space/space-ipc-schema';
import { writeCharts, type ReadPicture } from '../slides/slides-pptx.js';

const xml = (text: string): string =>
  text
    // Signs XML has no way of writing would make the file unreadable.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const hex = (color: string): string => color.replace('#', '').toUpperCase();
/** Twentieths of a point, which Word counts in. */
const twips = (points: number): number => Math.round(points * 20);
const millimetres = (length: number): number => Math.round((length / 25.4) * 1440);
const TEXT_WIDTH = millimetres(DOC_PAGE.width - DOC_PAGE.side * 2);
const EMU_PER_TWIP = 635;

/** Latin letters and Chinese characters have a typeface each. */
const FACES: Readonly<Record<SlideTypeface, readonly [latin: string, chinese: string]>> = {
  sans: ['Arial', 'Microsoft YaHei'],
  serif: ['Times New Roman', 'SimSun'],
  kai: ['Times New Roman', 'KaiTi'],
  fangsong: ['Times New Roman', 'FangSong'],
  // On Windows and on a Mac alike; another in its place would not be of one width.
  mono: ['Courier New', 'Microsoft YaHei'],
};
const fonts = (face: SlideTypeface, named?: string): string => {
  const [latin, chinese] = named ? [named, named] : FACES[face];
  return `<w:rFonts w:ascii="${latin}" w:hAnsi="${latin}" w:cs="${latin}" w:eastAsia="${chinese}"/>`;
};
const size = (points: number): string => {
  const half = Math.round(points * 2);
  return `<w:sz w:val="${half}"/><w:szCs w:val="${half}"/>`;
};
const color = (value: string): string => `<w:color w:val="${hex(value)}"/>`;
const spacing = (before: number, after: number, leading: number): string =>
  `<w:spacing w:before="${twips(before)}" w:after="${twips(after)}" w:line="${Math.round(leading * 200)}" w:lineRule="auto"/>`;
const shade = (value: string): string =>
  `<w:shd w:val="clear" w:color="auto" w:fill="${hex(value)}"/>`;
const side = (where: string, value: string, eighths: number, gap: number): string =>
  `<w:${where} w:val="single" w:sz="${eighths}" w:space="${gap}" w:color="${hex(value)}"/>`;

const JUSTIFIED: Readonly<Record<DocAlign, string>> = {
  left: 'left',
  center: 'center',
  right: 'right',
  justify: 'both',
};
const aligned = (align: DocAlign | undefined): string =>
  align ? `<w:jc w:val="${JUSTIFIED[align]}"/>` : '';

const tableBorders = (line: string): string =>
  `<w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
    .map((where) => side(where, line, 4, 0))
    .join('')}</w:tblBorders>`;

/** What code stands on. */
const CODE = '#F2F3F5';
const HEADING_STYLES = ['Title', 'Heading1', 'Heading2', 'Heading3'] as const;

function stylesXml(style: DocStyle): string {
  const { ink, main, muted, line, size: body, leading } = style;
  const paragraph = (
    id: string,
    name: string,
    layout: string,
    looks: string,
    more = '<w:qFormat/>',
  ): string =>
    `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/>${id.startsWith('Heading') || id === 'Title' ? '<w:next w:val="Normal"/>' : ''}${more}<w:pPr>${layout}</w:pPr><w:rPr>${looks}</w:rPr></w:style>`;
  const headings = HEADING_STYLES.map((id, level) => {
    const points = style.sizes[level]!;
    const tint = level > 0 && style.headingColor === 'main' ? main : ink;
    const mark =
      level !== 1 || !style.mark
        ? ''
        : `<w:pBdr>${style.mark === 'rule' ? side('bottom', style.line, 6, 4) : side('left', main, 24, 8)}</w:pBdr>`;
    const space =
      level === 0
        ? spacing(0, points * 0.55, 1.3)
        : spacing(points * (level === 1 ? 1.3 : 1), points * 0.45, 1.35);
    const centered = level === 0 && style.titleCentered ? aligned('center') : '';
    const outline = level > 0 ? `<w:outlineLvl w:val="${level - 1}"/>` : '';
    // Kai and Fangsong headings are told by their typeface, as official papers have it.
    const bold = style.levels && level > 0 && level < 3 ? '' : '<w:b/><w:bCs/>';
    return paragraph(
      id,
      level === 0 ? 'Title' : `heading ${level}`,
      `<w:keepNext/><w:keepLines/>${mark}${space}${centered}${outline}`,
      `${fonts(docHeadingFace(style, level), style.faces?.heading)}${bold}${color(tint)}${size(points)}`,
    );
  }).join('');
  const after = body * 0.5;
  const contents = [1, 2, 3]
    .map((level) =>
      paragraph(
        `TOC${level}`,
        `toc ${level}`,
        `<w:tabs><w:tab w:val="right" w:leader="dot" w:pos="${TEXT_WIDTH}"/></w:tabs>${spacing(0, 3, 1.5)}<w:ind w:left="${twips(body * 1.4 * (level - 1))}"/>`,
        '',
        '<w:uiPriority w:val="39"/>',
      ),
    )
    .join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr>${fonts(style.body, style.faces?.body)}${color(ink)}${size(body)}<w:lang w:val="en-US" w:eastAsia="zh-CN"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:pPr>${spacing(0, after, leading)}</w:pPr><w:rPr>${fonts(style.body, style.faces?.body)}${color(ink)}${size(body)}</w:rPr></w:style>
<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/></w:style>
<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
${headings}
${paragraph('ListParagraph', 'List Paragraph', spacing(0, body * 0.25, leading), '')}
${paragraph('Quote', 'Quote', `<w:pBdr>${side('left', line, 18, 10)}</w:pBdr>${spacing(after, after * 1.6, leading)}<w:ind w:left="${twips(12)}"/>`, color(muted))}
${paragraph('Code', 'Code', `${shade(CODE)}${spacing(after, after * 1.6, 1.4)}<w:ind w:left="${twips(6)}" w:right="${twips(6)}"/>`, `${fonts('mono')}${size(Math.max(9, body - 1.5))}`)}
${paragraph('FootnoteText', 'footnote text', spacing(0, 2, 1.3), size(9), '')}
<w:style w:type="character" w:styleId="FootnoteReference"><w:name w:val="footnote reference"/><w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style>
${paragraph('Small', 'Small', spacing(0, after, 1.5), `${color(muted)}${size(Math.max(9, body - 1.5))}`)}
${paragraph('Caption', 'caption', `${spacing(3, body, 1.4)}${aligned('center')}`, `${color(muted)}${size(Math.max(9, body - 2))}`)}
${paragraph('TableText', 'Table Text', spacing(2, 2, 1.4), size(docTableSize(style)))}
${contents}
<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr>${color(main)}<w:u w:val="single"/></w:rPr></w:style>
<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:basedOn w:val="TableNormal"/><w:tblPr>${tableBorders(line)}</w:tblPr></w:style>
<w:style w:type="paragraph" w:styleId="Header"><w:name w:val="header"/><w:basedOn w:val="Normal"/><w:pPr>${spacing(0, 0, 1.2)}</w:pPr><w:rPr>${color(muted)}${size(9)}</w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Footer"><w:name w:val="footer"/><w:basedOn w:val="Normal"/><w:pPr>${spacing(0, 0, 1.2)}${aligned('center')}</w:pPr><w:rPr>${color(muted)}${size(style.id === 'official' ? 14 : 9)}</w:rPr></w:style></w:styles>`;
}

const LEVELS = [0, 1, 2, 3, 4] as const;
const BULLETS = 1;
const CHECKED = 2;
const UNCHECKED = 3;
const NUMBERS = 4;
/** How far each level of a list stands in, and how far its sign hangs out. */
const HANG = 21;

function numberingXml(lists: readonly NumberedList[]): string {
  const level = (at: number, format: string, sign: string, font = ''): string =>
    `<w:lvl w:ilvl="${at}"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${sign}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${twips(HANG * (at + 1))}" w:hanging="${twips(HANG)}"/></w:pPr>${font}</w:lvl>`;
  const symbols =
    '<w:rPr><w:rFonts w:ascii="Segoe UI Symbol" w:hAnsi="Segoe UI Symbol" w:eastAsia="MS Gothic" w:hint="eastAsia"/></w:rPr>';
  const signs: Readonly<Record<number, (at: number) => string>> = {
    [BULLETS]: (at) => level(at, 'bullet', docItemSign('bullet', at)),
    [CHECKED]: (at) => level(at, 'bullet', '☑', symbols),
    [UNCHECKED]: (at) => level(at, 'bullet', '☐', symbols),
    [NUMBERS]: (at) => level(at, ['decimal', 'lowerLetter', 'lowerRoman'][at % 3]!, `%${at + 1}.`),
  };
  const kinds = [BULLETS, CHECKED, UNCHECKED, NUMBERS];
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${kinds
    .map(
      (kind) =>
        `<w:abstractNum w:abstractNumId="${kind}"><w:multiLevelType w:val="hybridMultilevel"/>${LEVELS.map(signs[kind]!).join('')}</w:abstractNum>`,
    )
    .join('')}${kinds
    .slice(0, 3)
    .map((kind) => `<w:num w:numId="${kind}"><w:abstractNumId w:val="${kind}"/></w:num>`)
    .join('')}${lists
    .map(
      ({ id, starts }) =>
        `<w:num w:numId="${id}"><w:abstractNumId w:val="${NUMBERS}"/>${LEVELS.map((at) => `<w:lvlOverride w:ilvl="${at}"><w:startOverride w:val="${starts[at] ?? 1}"/></w:lvlOverride>`).join('')}</w:num>`,
    )
    .join('')}</w:numbering>`;
}

interface NumberedList {
  readonly id: number;
  /** The number each level begins with. */
  readonly starts: readonly number[];
}

/** Which of Word's lists each numbered item belongs to: one that counts the way ours does. */
function numberedLists(blocks: readonly DocBlock[]) {
  const numbers = docNumbers(blocks);
  const lists: { id: number; starts: number[] }[] = [];
  const listOf = new Map<string, number>();
  /** What Word would have counted to on each level. */
  let counted: number[] = [];
  let open = false;
  for (const block of blocks) {
    if (block.type !== 'item') {
      open = false;
      continue;
    }
    if (block.list !== 'number') continue;
    const number = numbers.get(block.id)!;
    counted = open ? counted.slice(0, block.level + 1) : [];
    const expected = (counted[block.level] ?? 0) + 1;
    if (!open || expected !== number) {
      const starts = LEVELS.map((at) => (at === block.level ? number : 1));
      lists.push({ id: 10 + lists.length, starts });
      open = true;
    }
    counted[block.level] = number;
    listOf.set(block.id, lists.at(-1)!.id);
  }
  return { lists, listOf };
}

type Relation = { readonly type: string; readonly target: string; readonly external?: true };
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** What the words of the document refer to outside of it. */
class Relations {
  readonly #known: Relation[] = [];
  readonly #feet: string[] = [];
  /** Word's own footnotes: it numbers them and puts them at the foot of the right page. */
  foot(text: string): string {
    const id = this.#feet.push(text);
    return `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="${id}"/></w:r>`;
  }
  /** Null when there are none. */
  feetXml(): string | null {
    if (this.#feet.length === 0) return null;
    const line = (id: number, sign: string): string =>
      `<w:footnote w:type="${sign}" w:id="${id}"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:${sign}/></w:r></w:p></w:footnote>`;
    const notes = this.#feet.map(
      (text, at) =>
        `<w:footnote w:id="${at + 1}">${paragraphXml('FootnoteText', '', `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteRef/></w:r><w:r>${linesXml(` ${text}`)}</w:r>`)}</w:footnote>`,
    );
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:footnotes ${NAMESPACES}>${line(-1, 'separator')}${line(0, 'continuationSeparator')}${notes.join('')}</w:footnotes>`;
  }
  add(type: string, target: string, external?: true): string {
    this.#known.push({ type, target, ...(external ? { external } : {}) });
    return `rId${this.#known.length}`;
  }
  xml(): string {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${this.#known
      .map(
        ({ type, target, external }, at) =>
          `<Relationship Id="rId${at + 1}" Type="${OFFICE}/${type}" Target="${xml(target)}"${external ? ' TargetMode="External"' : ''}/>`,
      )
      .join('')}</Relationships>`;
  }
}

/** Only addresses that open a page or a letter; anything else is written as plain words. */
const isAddress = (link: string): boolean => /^(https?:\/\/|mailto:)/i.test(link);

const linesXml = (text: string): string =>
  text
    .split('\n')
    .map((line) => `<w:t xml:space="preserve">${xml(line)}</w:t>`)
    .join('<w:br/>');

function runsXml(
  runs: readonly DocRun[],
  style: DocStyle,
  relations: Relations,
  /** Words at the head of a table. */
  head = false,
): string {
  return runs
    .map((run, at) => {
      const looks = [
        run.code ? fonts('mono') : run.face ? fonts(run.face) : '',
        run.bold || head ? '<w:b/><w:bCs/>' : '',
        run.italic ? '<w:i/><w:iCs/>' : '',
        run.strike ? '<w:strike/>' : '',
        run.color ? color(docColor(style, run.color)) : '',
        run.size ? size(run.size) : '',
        run.underline ? '<w:u w:val="single"/>' : '',
        run.highlight ? shade(docColor(style, run.highlight)) : run.code ? shade(CODE) : '',
      ].join('');
      const linked = run.link !== undefined && isAddress(run.link);
      const written = `<w:r><w:rPr>${linked ? '<w:rStyle w:val="Hyperlink"/>' : ''}${looks}</w:rPr>${linesXml(run.text)}</w:r>`;
      const foot = endsFoot(runs, at) ? relations.foot(run.foot!) : '';
      return linked
        ? `<w:hyperlink r:id="${relations.add('hyperlink', run.link!, true)}" w:history="1">${written}</w:hyperlink>${foot}`
        : written + foot;
    })
    .join('');
}

const paragraphXml = (id: string, layout: string, inside: string): string =>
  `<w:p><w:pPr><w:pStyle w:val="${id}"/>${layout}</w:pPr>${inside}</w:p>`;

type Table = Extract<DocBlock, { type: 'table' }>;
function tableXml(table: Table, style: DocStyle, relations: Relations): string {
  const across = table.rows[0]!.length;
  const shares = table.widths?.length === across ? table.widths : Array<number>(across).fill(1);
  const all = shares.reduce((sum, share) => sum + share, 0);
  const widths = shares.map((share) => Math.round((TEXT_WIDTH * share) / all));
  const joined = docCells(table);
  const rows = joined.map((cells, row) => {
    const head = row === 0 && table.header !== false;
    return `<w:tr><w:trPr><w:cantSplit/>${head ? '<w:tblHeader/>' : ''}</w:trPr>${cells
      // Word wants a joined cell once in every row it stands in, but only once across.
      .filter((cell, column) => cell.column === column)
      .map((cell) => {
        const { column, down, across: wide, row: first } = cell;
        const words = runsXml(table.rows[row]![column]!, style, relations, head);
        const layout = aligned(docCellAlign(table, cell));
        const width = widths.slice(column, column + wide).reduce((sum, one) => sum + one, 0);
        const span = wide > 1 ? `<w:gridSpan w:val="${wide}"/>` : '';
        const merge = down > 1 ? `<w:vMerge${row === first ? ' w:val="restart"' : ''}/>` : '';
        return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${span}${merge}${head ? shade(style.soft) : ''}<w:vAlign w:val="center"/></w:tcPr>${paragraphXml('TableText', layout, words)}</w:tc>`;
      })
      .join('')}</w:tr>`;
  });
  return `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="${TEXT_WIDTH}" w:type="dxa"/>${tableBorders(style.line)}<w:tblLayout w:type="${table.widths ? 'fixed' : 'autofit'}"/><w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${widths.map((width) => `<w:gridCol w:w="${width}"/>`).join('')}</w:tblGrid>${rows.join('')}</w:tbl>${paragraphXml('Normal', spacing(0, style.size * 0.4, 0.8), '')}`;
}

/** Something drawn, `w` and `h` in twips, standing in a line of its own. */
function drawing(id: number, name: string, w: number, h: number, graphic: string): string {
  const extent = `cx="${Math.round(w * EMU_PER_TWIP)}" cy="${Math.round(h * EMU_PER_TWIP)}"`;
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent ${extent}/><wp:docPr id="${id}" name="${xml(name)}" descr="${xml(name)}"/><wp:cNvGraphicFramePr/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">${graphic.replaceAll('EXTENT', extent)}</a:graphic></wp:inline></w:drawing></w:r>`;
}

const field = (code: string, shown: string): string =>
  `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${code} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${shown}<w:r><w:fldChar w:fldCharType="end"/></w:r>`;

/**
 * Word's own table of contents, filled in already, each line a link. Page numbers come when the program that opens the file brings the
 * contents up to date; until then there is no dotted line that leads to nothing.
 */
function contentsXml(blocks: readonly DocBlock[]): string {
  const entries = blocks.flatMap((block) =>
    block.type === 'heading' && block.level > 0 ? [block] : [],
  );
  const lines = entries.map(
    (entry) =>
      `<w:hyperlink w:anchor="_${entry.id}" w:history="1"><w:r><w:t xml:space="preserve">${xml(blockWords(entry).replaceAll('\n', ' '))}</w:t></w:r></w:hyperlink>`,
  );
  const begin =
    '<w:r><w:fldChar w:fldCharType="begin" w:dirty="true"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \\o "1-3" \\h \\z \\u </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>';
  const end = '<w:r><w:fldChar w:fldCharType="end"/></w:r>';
  if (entries.length === 0) return paragraphXml('TOC1', '', begin + end);
  return entries
    .map((entry, at) =>
      paragraphXml(
        `TOC${entry.level}`,
        '',
        `${at === 0 ? begin : ''}${lines[at]}${at === entries.length - 1 ? end : ''}`,
      ),
    )
    .join('');
}

const NAMESPACES = [
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"',
  `xmlns:r="${OFFICE}"`,
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"',
].join(' ');

export async function writeDocx(doc: Doc, readPicture: ReadPicture): Promise<Buffer> {
  const style = docStyle(doc.style);
  // What is not written yet has no place in the file.
  const blocks = doc.blocks.filter((block) => block.type !== 'pending');
  const zip = new JSZip();
  const relations = new Relations();
  const { lists, listOf } = numberedLists(blocks);
  const charts = blocks.flatMap((block) => (block.type === 'chart' ? [block] : []));
  const written = await writeCharts(
    charts.map(({ id, type, chart, categories, series, mark }) => ({
      element: {
        ...{ type, id, x: 0, y: 0, ...DOC_CHART, chart, categories, series },
        ...(mark === undefined ? {} : { mark }),
      },
      style: docChartStyle(style),
    })),
  );
  const extensions = new Set<string>();
  let drawn = 0;

  const captionXml = (caption: string | undefined): string =>
    caption
      ? paragraphXml('Caption', '', `<w:r><w:t xml:space="preserve">${xml(caption)}</w:t></w:r>`)
      : '';

  const blockXml = async (block: DocBlock): Promise<string> => {
    const lead = 'leading' in block && block.leading ? block.leading : undefined;
    const led = lead ? `<w:spacing w:line="${Math.round(lead * 200)}" w:lineRule="auto"/>` : '';
    switch (block.type) {
      case 'heading': {
        const anchor = `<w:bookmarkStart w:id="${blocks.indexOf(block)}" w:name="_${block.id}"/>`;
        const words = runsXml(block.runs, style, relations);
        return paragraphXml(
          HEADING_STYLES[block.level]!,
          led + aligned(block.align),
          `${anchor}${words}<w:bookmarkEnd w:id="${blocks.indexOf(block)}"/>`,
        );
      }
      case 'text': {
        const stands = !block.align || block.align === 'left' || block.align === 'justify';
        // In characters rather than points, so that it follows the size of the words.
        const indent =
          style.indent && stands && !block.small ? '<w:ind w:firstLineChars="200"/>' : '';
        return paragraphXml(
          block.small ? 'Small' : 'Normal',
          led + indent + aligned(block.align),
          runsXml(block.runs, style, relations),
        );
      }
      case 'item': {
        const list =
          block.list === 'number'
            ? listOf.get(block.id)!
            : block.list === 'bullet'
              ? BULLETS
              : block.checked
                ? CHECKED
                : UNCHECKED;
        return paragraphXml(
          'ListParagraph',
          `<w:numPr><w:ilvl w:val="${block.level}"/><w:numId w:val="${list}"/></w:numPr>${led}${aligned(block.align)}`,
          runsXml(block.runs, style, relations),
        );
      }
      case 'quote':
        return paragraphXml('Quote', led, runsXml(block.runs, style, relations));
      case 'note': {
        const tint = { info: style.main, good: '#2E9E6B', warn: '#D9822B' }[block.tone];
        const box = `<w:pBdr>${side('left', tint, 24, 8)}</w:pBdr>${shade(style.soft)}`;
        const room = `${spacing(style.size * 0.4, style.size * 0.8, lead ?? style.leading)}<w:ind w:left="${twips(10)}" w:right="${twips(4)}"/>`;
        return paragraphXml('Normal', box + room, runsXml(block.runs, style, relations));
      }
      case 'code':
        return paragraphXml('Code', led, `<w:r>${linesXml(plainWords(block.runs))}</w:r>`);
      case 'table':
        return tableXml(block, style, relations);
      case 'chart': {
        const at = charts.indexOf(block) + 1;
        const { xml: chart, workbook } = written[at - 1]!;
        // On a slide the words of a chart are read from afar; on paper they are smaller.
        zip.file(
          `word/charts/chart${at}.xml`,
          chart.replace(
            /\bsz="(\d+)"/g,
            (_, found: string) => `sz="${Math.round(Number(found) * 0.72)}"`,
          ),
        );
        zip.file(`word/embeddings/chart${at}.xlsx`, workbook);
        zip.file(
          `word/charts/_rels/chart${at}.xml.rels`,
          `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${OFFICE}/package" Target="../embeddings/chart${at}.xlsx"/></Relationships>`,
        );
        const id = relations.add('chart', `charts/chart${at}.xml`);
        drawn += 1;
        const graphic = `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="${id}"/></a:graphicData>`;
        const h = (TEXT_WIDTH * DOC_CHART.h) / DOC_CHART.w;
        return (
          paragraphXml(
            'Normal',
            block.caption ? '<w:keepNext/>' : '',
            drawing(drawn, block.caption ?? `chart ${at}`, TEXT_WIDTH, h, graphic),
          ) + captionXml(block.caption)
        );
      }
      case 'image': {
        const found = await readPicture(block.asset);
        if (!found) return captionXml(block.caption);
        drawn += 1;
        const extension = found.extension === 'jpg' ? 'jpeg' : found.extension;
        extensions.add(extension);
        zip.file(`word/media/image${drawn}.${extension}`, found.bytes);
        const id = relations.add('image', `media/image${drawn}.${extension}`);
        const w = TEXT_WIDTH * block.width;
        const graphic = `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${drawn}" name="image${drawn}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext EXTENT/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData>`;
        return (
          paragraphXml(
            'Normal',
            `${block.caption ? '<w:keepNext/>' : ''}${aligned(block.align ?? 'center')}`,
            drawing(drawn, block.caption ?? '', w, (w * found.height) / found.width, graphic),
          ) + captionXml(block.caption)
        );
      }
      case 'rule':
        return paragraphXml('Normal', `<w:pBdr>${side('bottom', style.line, 6, 1)}</w:pBdr>`, '');
      case 'break':
        return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
      case 'toc':
        return contentsXml(blocks);
      case 'pending':
        return '';
    }
  };
  const body: string[] = [];
  for (const block of blocks) body.push(await blockXml(block));

  const header = doc.header
    ? `<w:headerReference w:type="default" r:id="${relations.add('header', 'header1.xml')}"/>`
    : '';
  const footer = `<w:footerReference w:type="default" r:id="${relations.add('footer', 'footer1.xml')}"/>`;
  const [w, h] = [millimetres(DOC_PAGE.width), millimetres(DOC_PAGE.height)];
  const [top, edge] = [millimetres(DOC_PAGE.top), millimetres(DOC_PAGE.side)];
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document ${NAMESPACES}><w:body>${body.join('')}<w:sectPr>${header}${footer}<w:pgSz w:w="${w}" w:h="${h}"/><w:pgMar w:top="${top}" w:right="${edge}" w:bottom="${top}" w:left="${edge}" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`,
  );
  relations.add('styles', 'styles.xml');
  relations.add('numbering', 'numbering.xml');
  relations.add('settings', 'settings.xml');
  const feet = relations.feetXml();
  if (feet) {
    relations.add('footnotes', 'footnotes.xml');
    zip.file('word/footnotes.xml', feet);
  }
  zip.file('word/_rels/document.xml.rels', relations.xml());
  zip.file('word/styles.xml', stylesXml(style));
  zip.file('word/numbering.xml', numberingXml(lists));
  zip.file(
    'word/settings.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:defaultTabStop w:val="420"/><w:characterSpacingControl w:val="compressPunctuation"/>${feet ? '<w:footnotePr><w:footnote w:id="-1"/><w:footnote w:id="0"/></w:footnotePr>' : ''}<w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`,
  );
  if (doc.header)
    zip.file(
      'word/header1.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:hdr ${NAMESPACES}>${paragraphXml('Header', '', `<w:r><w:t xml:space="preserve">${xml(doc.header)}</w:t></w:r>`)}</w:hdr>`,
    );
  const page = field('PAGE', '<w:r><w:t>1</w:t></w:r>');
  const dash = '<w:r><w:t xml:space="preserve"> — </w:t></w:r>';
  zip.file(
    'word/footer1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:ftr ${NAMESPACES}>${paragraphXml('Footer', '', style.id === 'official' ? dash + page + dash : page)}</w:ftr>`,
  );

  const MAIN = 'application/vnd.openxmlformats-officedocument.wordprocessingml';
  const parts = [
    ['document', 'document.main'],
    ...['styles', 'numbering', 'settings'].map((name) => [name, name]),
    ['footer1', 'footer'],
    ...(doc.header ? [['header1', 'header']] : []),
    ...(feet ? [['footnotes', 'footnotes']] : []),
  ];
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="xlsx" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"/>${[...extensions].map((extension) => `<Default Extension="${extension}" ContentType="image/${extension === 'svg' ? 'svg+xml' : extension}"/>`).join('')}${parts.map(([name, type]) => `<Override PartName="/word/${name}.xml" ContentType="${MAIN}.${type}+xml"/>`).join('')}${charts.map((_, at) => `<Override PartName="/word/charts/chart${at + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`).join('')}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
  );
  zip.file(
    'docProps/core.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xml(doc.title)}</dc:title></cp:coreProperties>`,
  );
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
