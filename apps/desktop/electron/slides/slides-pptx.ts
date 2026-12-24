// Writes a deck as a native, editable PPTX: text boxes, tables and charts stay what they are in
// PowerPoint and WPS. Nothing is flattened to a picture; pictures the user chose stay pictures.

import JSZip from 'jszip';
import PptxGenJS from 'pptxgenjs';
import {
  cellsOfRow,
  LIST_INDENT,
  resolveSlideColor,
  slideBackground,
  slideCellText,
  slideCornerRadius,
  slideFootText,
  slideHasFoot,
  slidePageStyle,
  slidePieColors,
  slideSeriesColors,
  SLIDE_FOOT,
  SLIDE_HEIGHT,
  SLIDE_POLYGONS,
  SLIDE_WIDTH,
  wordLines,
  type SlideColor,
  type SlideDeck,
  type SlideElement,
  type SlideLooks,
  type SlideShape,
  type SlideStyle,
  type SlideTypeface,
} from '@kodax-space/space-ipc-schema';

// The CommonJS build nests the class under `default` for some loaders and not for others.
const Writer: typeof PptxGenJS =
  (PptxGenJS as unknown as { default?: typeof PptxGenJS }).default ?? PptxGenJS;
type SlideBorder = { readonly color: SlideColor; readonly width: number };
type Pres = InstanceType<typeof PptxGenJS>;
type Slide = ReturnType<Pres['addSlide']>;

export interface DeckPicture {
  readonly bytes: Buffer;
  readonly extension: string;
  readonly width: number;
  readonly height: number;
}
/** Null when the picture cannot be found any more. */
export type ReadPicture = (asset: string) => Promise<DeckPicture | null>;

const inches = (pixels: number): number => pixels / 96;
const points = (pixels: number): number => Math.round(pixels * 0.75 * 10) / 10;
const hex = (color: string): string => color.replace('#', '').toUpperCase();
// Those of a file of the user's keep their names. Of the others, both ship with Office and WPS on
// Windows; macOS Office substitutes them itself.
const fontFace = (style: SlideStyle, heading: boolean): string =>
  style.faces?.[heading ? 'heading' : 'body'] ??
  (heading && style.font === 'serif' ? 'SimSun' : 'Microsoft YaHei');
const FACES: Readonly<Record<SlideTypeface, string>> = {
  sans: 'Microsoft YaHei',
  serif: 'SimSun',
  kai: 'KaiTi',
  fangsong: 'FangSong',
  mono: 'Consolas',
};
const OUTLINES: Readonly<Record<SlideShape, 'rect'>> = {
  rect: 'rect',
  round: 'roundRect',
  pill: 'roundRect',
  ellipse: 'ellipse',
  triangle: 'triangle',
  diamond: 'diamond',
  arrow: 'rightArrow',
  star: 'star5',
} as unknown as Readonly<Record<SlideShape, 'rect'>>;
const turned = (rotate: number | undefined) => (rotate ? { rotate: (rotate + 360) % 360 } : {});
const flipped = ({ flipX, flipY }: { flipX?: boolean; flipY?: boolean }) => ({
  ...(flipX ? { flipH: true } : {}),
  ...(flipY ? { flipV: true } : {}),
});
const edge = (style: SlideStyle, border: SlideBorder | undefined, opacity?: number) =>
  border
    ? {
        line: {
          ...filled(resolveSlideColor(style, border.color), opacity),
          width: points(border.width),
        },
      }
    : {};

type Fill = { readonly color: string; readonly transparency?: number };
const filled = (color: string, opacity = 1): Fill => ({
  color: hex(color),
  ...(opacity < 1 ? { transparency: Math.round((1 - opacity) * 100) } : {}),
});

/** What the writer has no words for, by the name of the shape: the border of a picture. */
type Lines = Map<string, string>;

/** A shape made of straight lines, its corners given from the corner of its box. */
function addShape(
  slide: Slide,
  element: Extract<SlideElement, { type: 'rect' }>,
  color: string,
  more: object,
): void {
  const { id, x, y, w, h, opacity, shape = 'rect' } = element;
  const radius = slideCornerRadius(shape, w, h);
  const corners = SLIDE_POLYGONS[shape];
  const kind = corners
    ? // The writer has it, but its list of shape names does not.
      ('custGeom' as 'rect')
    : shape === 'ellipse'
      ? 'ellipse'
      : radius > 0
        ? 'roundRect'
        : 'rect';
  slide.addShape(kind, {
    x: inches(x),
    y: inches(y),
    w: inches(w),
    h: inches(h),
    ...(radius > 0 ? { rectRadius: inches(radius) } : {}),
    ...(corners
      ? {
          points: [
            ...corners.map(([px, py], at) => ({
              ...{ x: inches(px * w), y: inches(py * h) },
              ...(at === 0 ? { moveTo: true } : {}),
            })),
            { close: true as const },
          ],
        }
      : {}),
    fill: filled(color, opacity),
    line: { type: 'none' as const },
    ...more,
    objectName: id,
  });
}

/** `contain` narrows the box to the picture; `cover` keeps the box and crops what sticks out. */
function pictureBox(
  element: Extract<SlideElement, { type: 'image' }>,
  { width, height }: DeckPicture,
) {
  const { crop } = element;
  if (crop) {
    const [w, h] = [inches(element.w / crop.w), inches(element.h / crop.h)];
    return {
      ...{ x: inches(element.x), y: inches(element.y), w, h },
      sizing: {
        type: 'crop' as const,
        x: crop.x * w,
        y: crop.y * h,
        w: inches(element.w),
        h: inches(element.h),
      },
    };
  }
  const scale = Math[element.fit === 'cover' ? 'max' : 'min'](
    element.w / width,
    element.h / height,
  );
  const [w, h] = [width * scale, height * scale];
  if (element.fit === 'contain') {
    // Inside a wider box a picture keeps to the side it was put on.
    const x = element.x + element.w / 2 > SLIDE_WIDTH / 2 ? element.x + element.w - w : element.x;
    return { x: inches(x), y: inches(element.y + (element.h - h) / 2), w: inches(w), h: inches(h) };
  }
  return {
    x: inches(element.x),
    y: inches(element.y),
    w: inches(w),
    h: inches(h),
    sizing: {
      type: 'crop' as const,
      x: inches((w - element.w) / 2),
      y: inches((h - element.h) / 2),
      w: inches(element.w),
      h: inches(element.h),
    },
  };
}

type ImageElement = Extract<SlideElement, { type: 'image' }>;
type TextElement = Extract<SlideElement, { type: 'text' }>;
type TableElement = Extract<SlideElement, { type: 'table' }>;

/** Looks of words that differ from the text around them. */
const runLooks = (looks: SlideLooks, style: SlideStyle) => ({
  ...(looks.bold === undefined ? {} : { bold: looks.bold }),
  ...(looks.italic === undefined ? {} : { italic: looks.italic }),
  ...(looks.underline ? { underline: { style: 'sng' as const } } : {}),
  ...(looks.strike ? { strike: 'sngStrike' as const } : {}),
  ...(looks.color ? { color: hex(resolveSlideColor(style, looks.color)) } : {}),
  ...(looks.highlight ? { highlight: hex(resolveSlideColor(style, looks.highlight)) } : {}),
  ...(looks.size ? { fontSize: points(looks.size) } : {}),
  ...(looks.typeface ? { fontFace: FACES[looks.typeface] } : {}),
});

/** A paragraph for each line, with a real bullet or number where the text is a list. */
function textRuns(element: TextElement, style: SlideStyle) {
  const { text, marks = [], list, underline, strike, size } = element;
  const indent = points(size * LIST_INDENT);
  const bullet = list
    ? { bullet: list === 'number' ? { type: 'number' as const, indent } : { indent } }
    : {};
  const lines = wordLines({ text, marks });
  return lines.flatMap((runs, line) =>
    (runs.length > 0 ? runs : [{ text: '', looks: {} }]).map((run, at, all) => ({
      text: run.text,
      options: {
        ...bullet,
        ...runLooks({ underline, strike, ...run.looks }, style),
        ...(at === all.length - 1 && line < lines.length - 1 ? { breakLine: true } : {}),
      },
    })),
  );
}

function addTable(
  slide: Slide,
  element: TableElement,
  style: SlideStyle,
  box: { x: number; y: number; w: number; h: number; objectName: string },
): void {
  const { rows, mark, cells = [], widths, heights, header = true, typeface } = element;
  const none = { type: 'none' as const };
  /** The line over a row. The cells above it have it too: programs differ in whose they draw. */
  const lineOver = (row: number) =>
    row === 0 || row === rows.length
      ? none
      : {
          ...{ type: 'solid' as const, pt: 0.75 },
          color: hex(row === 1 && header ? style.muted : style.line),
        };
  slide.addTable(
    rows.map((_, at) =>
      cellsOfRow(element, at).map(({ rows: [row, lastRow], columns: [column, last] }) => {
        const own = cells.find((cell) => cell.row === row && cell.column === column);
        const words = slideCellText(element, row, column, style);
        const fill = own?.fill ? resolveSlideColor(style, own.fill) : at === mark && style.panel;
        return {
          text: textRuns(words, style),
          options: {
            color: hex(resolveSlideColor(style, words.color)),
            fontSize: points(words.size),
            bold: words.bold,
            ...(words.italic ? { italic: true } : {}),
            ...(words.typeface ? { fontFace: FACES[words.typeface] } : {}),
            ...(fill ? { fill: { color: hex(fill) } } : {}),
            ...(lastRow > row ? { rowspan: lastRow - row + 1 } : {}),
            ...(last > column ? { colspan: last - column + 1 } : {}),
            align: words.align,
            valign: words.valign,
            border: [lineOver(row), none, lineOver(lastRow + 1), none] as [
              ReturnType<typeof lineOver>,
              typeof none,
              ReturnType<typeof lineOver>,
              typeof none,
            ],
          },
        };
      }),
    ),
    {
      ...box,
      fontFace: typeface ? FACES[typeface] : fontFace(style, false),
      margin: [0, points(14) / 72, 0, points(14) / 72],
      rowH: rows.map((_, at) => inches(element.h) * (heights?.[at] ?? 1 / rows.length)),
      ...(widths ? { colW: widths.map((width) => inches(element.w) * width) } : {}),
    },
  );
}

/** Which value of which chart is called out, by the place of the chart in the file. */
type Marks = (number | undefined)[];

function addElement(
  pres: Pres,
  slide: Slide,
  element: Exclude<SlideElement, { type: 'image' }>,
  style: SlideStyle,
  marks: Marks,
): void {
  const box = {
    x: inches(element.x),
    y: inches(element.y),
    w: inches(element.w),
    h: inches(element.h),
    // The id survives editing in PowerPoint, which is how an element can be found again.
    objectName: element.id,
  };
  switch (element.type) {
    case 'text': {
      const radius = slideCornerRadius(element.shape, element.w, element.h);
      slide.addText(textRuns(element, style), {
        ...box,
        fontSize: points(element.size),
        fontFace: element.typeface
          ? FACES[element.typeface]
          : fontFace(style, element.font === 'heading'),
        color: hex(resolveSlideColor(style, element.color)),
        bold: element.bold || (element.font === 'heading' && style.weight >= 600),
        ...(element.italic ? { italic: true } : {}),
        ...(element.spacing ? { charSpacing: points(element.spacing) } : {}),
        align: element.align,
        valign: element.valign ?? 'top',
        margin: 0,
        // Office counts from the height of the typeface, which is about 1.2 times the letters.
        lineSpacingMultiple: element.leading
          ? Math.round((element.leading / 1.22) * 100) / 100
          : element.valign === 'middle'
            ? 1
            : 1.05,
        ...turned(element.rotate),
        ...edge(style, element.border, element.opacity),
        ...(element.opacity ? { transparency: Math.round((1 - element.opacity) * 100) } : {}),
        ...(element.fill
          ? { fill: filled(resolveSlideColor(style, element.fill), element.opacity) }
          : {}),
        ...(element.fill || element.border ? { shape: OUTLINES[element.shape ?? 'rect'] } : {}),
        ...(radius > 0 ? { rectRadius: inches(radius) } : {}),
      });
      return;
    }
    case 'rect':
      addShape(slide, element, resolveSlideColor(style, element.fill), {
        ...turned(element.rotate),
        ...flipped(element),
        ...edge(style, element.border, element.opacity),
      });
      return;
    case 'table':
      addTable(slide, element, style, box);
      return;
    case 'chart':
      addChart(pres, slide, element, style, box);
      marks.push(element.mark === undefined ? undefined : element.categories.indexOf(element.mark));
  }
}

type ChartElement = Extract<SlideElement, { type: 'chart' }>;

function addChart(
  pres: Pres,
  slide: Slide,
  element: ChartElement,
  style: SlideStyle,
  box: { x: number; y: number; w: number; h: number; objectName: string },
): void {
  const { chart, categories, mark } = element;
  const [ink, muted] = [hex(style.ink), hex(style.muted)];
  const face = fontFace(style, false);
  const legend = { legendColor: ink, legendFontSize: 14, legendFontFace: face };
  if (chart === 'pie' || chart === 'donut') {
    const { name, values } = element.series[0]!;
    slide.addChart(
      chart === 'pie' ? pres.ChartType.pie : pres.ChartType.doughnut,
      [{ name, labels: categories, values }],
      {
        ...box,
        chartColors: slidePieColors(style, values.length).map(hex),
        dataBorder: { pt: 2, color: hex(style.background) },
        ...(chart === 'donut' ? { holeSize: 62 } : { dataLabelPosition: 'outEnd' as const }),
        showPercent: true,
        showValue: false,
        dataLabelColor: chart === 'donut' ? hex(style.background) : ink,
        dataLabelFontSize: 13,
        dataLabelFontBold: true,
        showLegend: true,
        legendPos: 'r',
        ...legend,
      },
    );
    return;
  }
  const series = chart === 'area' ? element.series.slice(0, 1) : element.series;
  // With one value called out a scale at the side replaces the other labels, as on screen.
  const scaled = chart === 'area' || (chart === 'line' && mark !== undefined);
  const labels = !scaled && categories.length * series.length <= 24;
  slide.addChart(
    chart === 'bar'
      ? pres.ChartType.bar
      : chart === 'area'
        ? pres.ChartType.area
        : pres.ChartType.line,
    series.map((item) => ({
      name: item.name,
      labels: [...categories],
      values: [...item.values],
    })),
    {
      ...box,
      chartColors: slideSeriesColors(
        style,
        series.map((item) => item.name),
        element.highlight,
      ).map(hex),
      ...(chart === 'area' ? { chartColorsOpacity: 35 } : {}),
      barDir: 'col',
      barGrouping: 'clustered',
      barGapWidthPct: 45,
      lineSize: 3,
      showValue: labels,
      dataLabelColor: ink,
      dataLabelFontSize: 11,
      dataLabelFormatCode: numberFormat(series.flatMap((item) => item.values)),
      catAxisLabelColor: muted,
      catAxisLabelFontSize: 12,
      catAxisLabelFontFace: face,
      valAxisHidden: !scaled,
      ...(scaled
        ? {
            valAxisMinVal: 0,
            valAxisLabelColor: muted,
            valAxisLabelFontSize: 11,
            valAxisLineShow: false,
            valGridLine: { style: 'dot' as const, color: hex(style.line), size: 0.75 },
          }
        : { valGridLine: { style: 'none' as const } }),
      showLegend: series.length > 1,
      legendPos: 'b',
      ...legend,
      legendFontSize: 12,
    },
  );
}

/** As many decimals as the numbers need, for all alike: an optional one leaves "412." behind. */
function numberFormat(values: readonly number[]): string {
  const places = values.map((value) => String(value).split('.')[1]?.length ?? 0);
  const most = Math.min(3, Math.max(0, ...places));
  return most === 0 ? '#,##0' : `#,##0.${'0'.repeat(most)}`;
}

/** The label of the one value that is called out: light on a dark flag. */
function flag(xml: string, at: number, style: SlideStyle): string {
  const format = /<c:dLbls>\s*<c:numFmt formatCode="([^"]+)"/.exec(xml)?.[1] ?? '#,##0';
  const text = `<a:defRPr sz="1300" b="1"><a:solidFill><a:srgbClr val="${hex(style.background)}"/></a:solidFill></a:defRPr>`;
  const label =
    `<c:dLbls><c:dLbl><c:idx val="${at}"/><c:numFmt formatCode="${format}" sourceLinked="0"/>` +
    `<c:spPr><a:solidFill><a:srgbClr val="${hex(style.ink)}"/></a:solidFill></c:spPr>` +
    `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr>${text}</a:pPr><a:endParaRPr lang="zh-CN"/></a:p></c:txPr>` +
    '<c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbl>' +
    '<c:showLegendKey val="0"/><c:showVal val="0"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>';
  // Only the first series is called out, and its labels come right before its categories.
  const start = xml.indexOf('<c:ser>');
  const end = xml.indexOf('<c:cat>', start);
  if (start < 0 || end < 0) return xml;
  const before = xml.slice(start, end).replace(/<c:dLbls>[\s\S]*?<\/c:dLbls>/, '');
  return xml.slice(0, start) + before + label + xml.slice(end);
}

const PAGE_NUMBER = '<a:fld id="{5C1E5B0A-6C2B-4E0E-9C6D-2F0C6A1B7D11}" type="slidenum">';
/** The number at the foot follows the page when pages are moved, so it is a field. */
const numbered = (shape: string): string =>
  shape.replace(
    /<a:r>(<a:rPr[\s\S]*?<\/a:rPr>)<a:t>(.*?)(\d+)<\/a:t><\/a:r>/,
    (_, looks: string, brand: string, number: string) =>
      `${brand ? `<a:r>${looks}<a:t>${brand}</a:t></a:r>` : ''}${PAGE_NUMBER}${looks}<a:t>${number}</a:t></a:fld>`,
  );

const pictureOutline = ({ shape, outline, w, h }: ImageElement): string => {
  if (outline) {
    const corner = ([x, y]: readonly [number, number]): string =>
      `<a:pt x="${Math.round(x * 100_000)}" y="${Math.round(y * 100_000)}"/>`;
    const [start, ...rest] = outline;
    return [
      '<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/>',
      '<a:rect l="0" t="0" r="r" b="b"/><a:pathLst><a:path w="100000" h="100000">',
      `<a:moveTo>${corner(start!)}</a:moveTo>`,
      ...rest.map((one) => `<a:lnTo>${corner(one)}</a:lnTo>`),
      '<a:close/></a:path></a:pathLst></a:custGeom>',
    ].join('');
  }
  const round = Math.round((slideCornerRadius(shape, w, h) / Math.min(w, h)) * 100000);
  return shape === 'ellipse'
    ? '<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>'
    : `<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val ${round}"/></a:avLst></a:prstGeom>`;
};

/** What has to be put right, or added, in the written file. */
interface Finish {
  /** Borders of pictures, by slide and name. */
  readonly lines: readonly Lines[];
  /** Pictures cut to a round outline, by slide and name. */
  readonly cuts: readonly ReadonlyMap<string, ImageElement>[];
  /** One entry per chart, in the order they were written. */
  readonly charts: readonly { readonly mark?: number; readonly style: SlideStyle }[];
}

/**
 * Shape ids must be unique per slide for later object-level edits, and the writer reuses some. It
 * also stores every category axis as a multi-level one, whose labels several readers leave out;
 * ours always has a single level. The one called-out value is put in here.
 */
/** The writer goes on counting from one file to the next, so the first chart may be `chart7`. */
const chartNumbers = (zip: JSZip): readonly number[] =>
  Object.keys(zip.files)
    .flatMap((name) => /^ppt\/charts\/chart(\d+)\.xml$/.exec(name)?.[1] ?? [])
    .map(Number)
    .sort((a, b) => a - b);

async function finished(data: Buffer, { lines, charts, cuts }: Finish): Promise<Buffer> {
  const zip = await JSZip.loadAsync(data);
  const numbers = chartNumbers(zip);
  for (const name of Object.keys(zip.files)) {
    const chart = /^ppt\/charts\/chart(\d+)\.xml$/.exec(name);
    if (chart) {
      const xml = await zip.file(name)!.async('string');
      const single = xml
        .replace(/<\/?c:lvl>/g, '')
        .replace(/(<\/?c:)multiLvlStr(Ref|Cache)>/g, '$1str$2>')
        // A flat chart has two axes; the third one named is for charts in three dimensions.
        .replace(/((?:<c:axId [^>]*\/>\s*){2})<c:axId [^>]*\/>/g, '$1');
      const { mark, style } = charts[numbers.indexOf(Number(chart[1]))] ?? {};
      zip.file(name, mark !== undefined && mark >= 0 ? flag(single, mark, style!) : single);
    }
    const slide = /^ppt\/slides\/slide(\d+)\.xml$/.exec(name);
    if (!slide) continue;
    const own = lines[Number(slide[1]) - 1];
    let id = 0;
    const xml = await zip.file(name)!.async('string');
    zip.file(
      name,
      xml
        // Not every program gives the dots of a list the color of its words by itself.
        .replace(
          /<a:buSzPct[^>]*\/>(?=(?:<a:buFont[^>]*\/>)?<a:bu(?:Char|AutoNum)[\s\S]*?<a:srgbClr val="([0-9A-F]{6})")/g,
          (dots, color: string) => `<a:buClr><a:srgbClr val="${color}"/></a:buClr>${dots}`,
        )
        // The writer repeats the settings of a paragraph before each of its runs; only the first
        // is allowed.
        .replace(/(<\/a:r>)<a:pPr\b(?:[^>]*\/>|[\s\S]*?<\/a:pPr>)(?=<a:r>)/g, '$1')
        .replace(/<p:cNvPr\b[^>]*>/g, (tag) => tag.replace(/\bid="[^"]*"/, `id="${++id}"`))
        .replace(/<p:sp>[\s\S]*?<\/p:sp>/g, (shape) => {
          const called = /<p:cNvPr\b[^>]*\bname="([^"]*)"/.exec(shape)?.[1] ?? '';
          return called === 'foot' ? numbered(shape) : shape;
        })
        .replace(/<p:pic>[\s\S]*?<\/p:pic>/g, (picture) => {
          const called = /<p:cNvPr\b[^>]*\bname="([^"]*)"/.exec(picture)?.[1] ?? '';
          const [line, cut] = [own?.get(called), cuts[Number(slide[1]) - 1]?.get(called)];
          const outlined = cut
            ? picture.replace(/<a:prstGeom[\s\S]*?<\/a:prstGeom>/, pictureOutline(cut))
            : picture;
          return line ? outlined.replace('</p:spPr>', `${line}</p:spPr>`) : outlined;
        })
        // The writer has one typeface for every script; Latin letters and figures get their own.
        .replace(/<a:latin typeface="Microsoft YaHei"/g, '<a:latin typeface="Arial"')
        .replace(/<a:latin typeface="SimSun"/g, '<a:latin typeface="Georgia"')
        // Pages follow each other the way they do in the show.
        .replace('</p:sld>', '<p:transition spd="med"><p:fade/></p:transition></p:sld>'),
    );
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

export interface WrittenChart {
  readonly xml: string;
  /** The workbook behind it, with the numbers to change them in. */
  readonly workbook: Buffer;
}
/** Charts on their own, as Office keeps them in any kind of file. */
export async function writeCharts(
  charts: readonly { readonly element: ChartElement; readonly style: SlideStyle }[],
): Promise<readonly WrittenChart[]> {
  if (charts.length === 0) return [];
  const pres = new Writer();
  for (const { element, style } of charts)
    addChart(pres, pres.addSlide(), element, style, {
      ...{ x: 0, y: 0, w: inches(element.w), h: inches(element.h), objectName: element.id },
    });
  const data = await pres.write({ outputType: 'nodebuffer' });
  if (!Buffer.isBuffer(data)) throw new Error('PPTX writer did not return bytes');
  const marks = charts.map(({ element: { mark, categories }, style }) => ({
    ...(mark === undefined ? {} : { mark: categories.indexOf(mark) }),
    style,
  }));
  const zip = await JSZip.loadAsync(await finished(data, { lines: [], cuts: [], charts: marks }));
  return Promise.all(
    chartNumbers(zip).map(async (number) => {
      const name = `chart${number}.xml`;
      const rels = await zip.file(`ppt/charts/_rels/${name}.rels`)!.async('string');
      const book = /Target="\.\.\/embeddings\/([^"]+)"/.exec(rels)![1]!;
      return {
        xml: await zip.file(`ppt/charts/${name}`)!.async('string'),
        workbook: await zip.file(`ppt/embeddings/${book}`)!.async('nodebuffer'),
      };
    }),
  );
}

export async function writeDeckPptx(deck: SlideDeck, readPicture: ReadPicture): Promise<Buffer> {
  const pres = new Writer();
  pres.defineLayout({ name: 'SPACE', width: inches(SLIDE_WIDTH), height: inches(SLIDE_HEIGHT) });
  pres.layout = 'SPACE';
  pres.title = deck.title;
  const lines: Lines[] = [];
  const cuts: Map<string, ImageElement>[] = [];
  const charts: { mark?: number; style: SlideStyle }[] = [];
  for (const [at, page] of deck.pages.entries()) {
    const style = slidePageStyle(deck.style, page);
    const own: Lines = new Map();
    lines.push(own);
    const outlines = new Map<string, ImageElement>();
    cuts.push(outlines);
    const slide = pres.addSlide();
    slide.hidden = page.skip === true;
    slide.background = { color: hex(slideBackground(style, page)) };
    if (slideHasFoot(page.layout)) {
      const { x, y, w, h, size } = SLIDE_FOOT;
      slide.addText(slideFootText(deck.brand, at + 1), {
        x: inches(x),
        y: inches(y),
        w: inches(w),
        h: inches(h),
        fontFace: fontFace(style, false),
        fontSize: points(size),
        color: hex(style.muted),
        align: 'right',
        valign: 'top',
        margin: 0,
        objectName: 'foot',
      });
    }
    for (const element of page.elements) {
      if (element.type !== 'image') {
        const marks: Marks = [];
        addElement(pres, slide, element, style, marks);
        for (const mark of marks) charts.push({ ...(mark === undefined ? {} : { mark }), style });
        continue;
      }
      const found = await readPicture(element.asset);
      if (!found) continue;
      if (element.border) {
        const { color, width } = element.border;
        const paint = `<a:solidFill><a:srgbClr val="${hex(resolveSlideColor(style, color))}"/></a:solidFill>`;
        own.set(element.id, `<a:ln w="${Math.round(points(width) * 12700)}">${paint}</a:ln>`);
      }
      if (element.outline || (element.shape && element.shape !== 'rect'))
        outlines.set(element.id, element);
      slide.addImage({
        ...turned(element.rotate),
        ...flipped(element),
        ...(element.opacity ? { transparency: Math.round((1 - element.opacity) * 100) } : {}),
        data: `image/${found.extension === 'png' ? 'png' : 'jpeg'};base64,${found.bytes.toString('base64')}`,
        ...pictureBox(element, found),
        objectName: element.id,
      });
    }
    if (page.notes) slide.addNotes(page.notes);
  }
  const data = await pres.write({ outputType: 'nodebuffer' });
  if (!Buffer.isBuffer(data)) throw new Error('PPTX writer did not return bytes');
  return finished(data, { lines, charts, cuts });
}
