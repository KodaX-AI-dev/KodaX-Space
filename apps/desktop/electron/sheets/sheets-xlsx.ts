// Writes a workbook as a native Excel file: formulas go on calculating, lists can still be picked
// from, rules, filters and charts are Excel's own.

import JSZip from 'jszip';
import {
  areaName,
  cellName,
  chartData,
  columnName,
  formulaTokens,
  freeName,
  hiddenRows,
  isFilled,
  isInside,
  isReadableFormat,
  mapRefs,
  needsArray,
  parseArea,
  parseFormula,
  refText,
  SHEET_SIDES,
  SheetCalc,
  sheetColor,
  SheetError,
  sheetStyle,
  tabRef,
  typedValue,
  usedArea,
  type Area,
  type SheetBook,
  type SheetCell,
  type SheetChart,
  type SheetLook,
  type SheetRule,
  type SheetStyle,
  type SheetTab,
  type SheetValue,
} from '@kodax-space/space-ipc-schema';

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006/relationships';
const DRAWING = 'http://schemas.openxmlformats.org/drawingml/2006';
const SHEET_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml';

const xml = (text: string): string =>
  text
    // Signs XML has no way of writing would make the file unreadable.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const argb = (color: string): string => `FF${color.replace('#', '').toUpperCase()}`;
const points = (pixels: number): number => Math.round(pixels * 75) / 100;
const EMU = 9525;
const ROW_HEIGHT = 28;
const FONT = 'Microsoft YaHei';

// ---- formulas

/** Excel keeps functions it learned later under a longer name. */
const LATER = new Set([
  ...['XLOOKUP', 'IFS', 'SWITCH', 'CONCAT', 'TEXTJOIN', 'MAXIFS', 'MINIFS', 'IFNA', 'XOR', 'DAYS'],
  ...['STDEV.S', 'STDEV.P', 'VAR.S', 'VAR.P', 'RANK.EQ', 'RANK.AVG', 'PERCENTILE.INC'],
  ...['QUARTILE.INC'],
]);
const formulaXml = (formula: string): string =>
  xml(
    formulaTokens(formula)
      .map((token) =>
        token.kind === 'name' && LATER.has(token.text.toUpperCase())
          ? `_xlfn.${token.text.toUpperCase()}`
          : token.text,
      )
      .join(''),
  );

/** Excel does not open a formula about a table there is no longer; that part of it is lost. */
function withoutLost(book: SheetBook): SheetBook {
  const names = new Set(book.tabs.map((tab) => tab.name.toLowerCase()));
  const kept = (text: string): string =>
    mapRefs(text.replace(/^=/, ''), (ref) =>
      ref.tab === undefined || names.has(ref.tab.toLowerCase()) ? ref : null,
    );
  const given = <T>(value: T): T | string =>
    typeof value === 'string' && value.startsWith('=') ? `=${kept(value)}` : value;
  return {
    ...book,
    tabs: book.tabs.map((tab) => ({
      ...tab,
      cells: tab.cells.map((row) =>
        row.some((cell) => cell?.f?.includes('!'))
          ? row.map((cell) => (cell?.f === undefined ? cell : { ...cell, f: kept(cell.f) }))
          : row,
      ),
      charts: tab.charts?.map((chart) => ({
        ...chart,
        names: kept(chart.names),
        series: chart.series.map(({ name, values }) => ({
          name: given(name),
          values: kept(values),
        })),
      })),
      rules: tab.rules?.map(({ when, ...rule }) => ({
        ...rule,
        ...(when ? { when: { ...when, value: given(when.value), to: given(when.to) } } : {}),
      })),
    })),
  };
}

/** A range in a chart, a list or a rule, with the table it is in and held in place. */
function heldRange(source: string, own: string): string {
  const [token] = formulaTokens(source.replace(/^=/, ''));
  if (token?.kind !== 'ref') return source.replace(/^=/, '');
  const { tab = own, from, to } = token.ref;
  const held = (corner: typeof from) => ({ ...corner, fixedRow: true, fixedColumn: true });
  return refText({ from: held(from), ...(to ? { to: held(to) } : {}) }).replace(
    /^/,
    `${tabRef(tab)}!`,
  );
}
const heldArea = (area: Area): string => heldRange(areaName(area), '').replace(/^.*!/, '');

// ---- looks

/** Fonts, fills, borders and formats, each kept once and named by its place. */
class Kept {
  private readonly places = new Map<string, number>();
  constructor(first: readonly string[] = []) {
    first.forEach((item) => this.place(item));
  }
  place(item: string): number {
    const known = this.places.get(item);
    if (known !== undefined) return known;
    this.places.set(item, this.places.size);
    return this.places.size - 1;
  }
  xml(name: string): string {
    return `<${name} count="${this.places.size}">${[...this.places.keys()].join('')}</${name}>`;
  }
  get size(): number {
    return this.places.size;
  }
}

class Looks {
  private readonly fonts = new Kept([fontXml({}, null)]);
  private readonly fills = new Kept([
    '<fill><patternFill patternType="none"/></fill>',
    '<fill><patternFill patternType="gray125"/></fill>',
  ]);
  private readonly borders = new Kept([
    '<border><left/><right/><top/><bottom/><diagonal/></border>',
  ]);
  private readonly formats = new Map<string, number>();
  private readonly cells = new Kept();
  private readonly marks: string[] = [];
  constructor(private readonly style: SheetStyle) {
    this.cell({});
  }

  /** The number of a look that cells carry. */
  cell(look: SheetLook, indent = 0): number {
    const { style } = this;
    const font = this.fonts.place(fontXml(look, style));
    const fill = look.fill
      ? this.fills.place(
          `<fill><patternFill patternType="solid"><fgColor rgb="${argb(sheetColor(look.fill, style))}"/><bgColor indexed="64"/></patternFill></fill>`,
        )
      : 0;
    const border = look.edges ? this.borders.place(borderXml(look.edges, style)) : 0;
    // One Excel cannot read would keep the whole file from opening.
    const format = look.format && isReadableFormat(look.format) ? this.format(look.format) : 0;
    const place = [
      look.align ? ` horizontal="${look.align}"` : '',
      indent > 0 ? ` indent="${indent}"` : '',
      ` vertical="${{ top: 'top', middle: 'center', bottom: 'bottom' }[look.valign ?? 'middle']}"`,
      look.wrap ? ' wrapText="1"' : '',
    ].join('');
    const uses = [
      font ? ' applyFont="1"' : '',
      fill ? ' applyFill="1"' : '',
      border ? ' applyBorder="1"' : '',
      format ? ' applyNumberFormat="1"' : '',
    ].join('');
    return this.cells.place(
      `<xf numFmtId="${format}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0"${uses} applyAlignment="1"><alignment${place}/></xf>`,
    );
  }
  private format(code: string): number {
    if (code === '@') return 49;
    const known = this.formats.get(code);
    if (known !== undefined) return known;
    const id = 164 + this.formats.size;
    this.formats.set(code, id);
    return id;
  }
  /** The number of a look a rule lays over a cell. */
  mark({
    fill,
    color,
    bold,
    strike,
  }: Pick<SheetLook, 'fill' | 'color' | 'bold' | 'strike'>): number {
    const { style } = this;
    const font = [
      bold ? '<b/>' : '',
      strike ? '<strike/>' : '',
      color ? `<color rgb="${argb(sheetColor(color, style))}"/>` : '',
    ].join('');
    const ground = fill
      ? `<fill><patternFill patternType="solid"><fgColor rgb="${argb(sheetColor(fill, style))}"/><bgColor rgb="${argb(sheetColor(fill, style))}"/></patternFill></fill>`
      : '';
    this.marks.push(`<dxf>${font ? `<font>${font}</font>` : ''}${ground}</dxf>`);
    return this.marks.length - 1;
  }
  xml(): string {
    const formats = [...this.formats].map(
      ([code, id]) => `<numFmt numFmtId="${id}" formatCode="${xml(code)}"/>`,
    );
    return `${HEAD}<styleSheet xmlns="${MAIN}">${
      formats.length > 0 ? `<numFmts count="${formats.length}">${formats.join('')}</numFmts>` : ''
    }${this.fonts.xml('fonts')}${this.fills.xml('fills')}${this.borders.xml('borders')}<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>${this.cells.xml('cellXfs')}<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="${this.marks.length}">${this.marks.join('')}</dxfs></styleSheet>`;
  }
}

function fontXml(look: SheetLook, style: SheetStyle | null): string {
  const color = look.color && style ? argb(sheetColor(look.color, style)) : 'FF1F2328';
  return `<font>${look.bold ? '<b/>' : ''}${look.italic ? '<i/>' : ''}${look.strike ? '<strike/>' : ''}${look.underline ? '<u/>' : ''}<sz val="${look.size ?? 11}"/><color rgb="${color}"/><name val="${FONT}"/><family val="2"/></font>`;
}
function borderXml(edges: NonNullable<SheetLook['edges']>, style: SheetStyle): string {
  const side = (name: (typeof SHEET_SIDES)[number]): string => {
    const edge = edges[name];
    if (!edge) return `<${name}/>`;
    return `<${name} style="${edge.weight}"><color rgb="${argb(sheetColor(edge.color ?? 'accent', style))}"/></${name}>`;
  };
  return `<border>${side('left')}${side('right')}${side('top')}${side('bottom')}<diagonal/></border>`;
}

// ---- cells

class Words {
  private readonly places = new Map<string, number>();
  private used = 0;
  place(text: string): number {
    this.used += 1;
    const known = this.places.get(text);
    if (known !== undefined) return known;
    this.places.set(text, this.places.size);
    return this.places.size - 1;
  }
  xml(): string {
    const items = [...this.places.keys()].map(
      (text) =>
        `<si><t${/^\s|\s$|\n/.test(text) ? ' xml:space="preserve"' : ''}>${xml(text)}</t></si>`,
    );
    return `${HEAD}<sst xmlns="${MAIN}" count="${this.used}" uniqueCount="${items.length}">${items.join('')}</sst>`;
  }
}

function cellXml(
  cell: SheetCell,
  name: string,
  look: number,
  value: SheetValue,
  words: Words,
): string {
  const open = `<c r="${name}"${look > 0 ? ` s="${look}"` : ''}`;
  if (cell.f !== undefined) {
    let many = false;
    try {
      many = needsArray(parseFormula(cell.f));
    } catch {
      // Not to be read here; the file then only has what the cell showed.
      return `${open} t="s"><v>${words.place(`=${cell.f}`)}</v></c>`;
    }
    const formula = `<f${many ? ` t="array" ref="${name}"` : ''}>${formulaXml(cell.f)}</f>`;
    if (value instanceof SheetError)
      return `${open} t="e">${formula}<v>${value.code === '#CIRC!' ? '#REF!' : value.code}</v></c>`;
    if (typeof value === 'string') return `${open} t="str">${formula}<v>${xml(value)}</v></c>`;
    if (typeof value === 'boolean') return `${open} t="b">${formula}<v>${value ? 1 : 0}</v></c>`;
    return `${open}>${formula}<v>${value ?? 0}</v></c>`;
  }
  if (cell.v === undefined) return `${open}/>`;
  if (typeof cell.v === 'string') return `${open} t="s"><v>${words.place(cell.v)}</v></c>`;
  if (typeof cell.v === 'boolean') return `${open} t="b"><v>${cell.v ? 1 : 0}</v></c>`;
  return `${open}><v>${cell.v}</v></c>`;
}

// ---- what stands beside the cells

/** The cells for which something holds, as few ranges as can be, column by column. */
function rangesWhere(
  tab: SheetTab,
  holds: (cell: SheetCell) => string | undefined,
): Map<string, string[]> {
  const found = new Map<string, string[]>();
  const used = usedArea(tab, true);
  for (let c = 0; used && c <= used.c2; c += 1) {
    let [open, from]: [string | undefined, number] = [undefined, 0];
    for (let r = 0; r <= used.r2 + 1; r += 1) {
      const cell = tab.cells[r]?.[c];
      const now = cell ? holds(cell) : undefined;
      if (now === open) continue;
      if (open !== undefined)
        found.set(open, [
          ...(found.get(open) ?? []),
          areaName({ r1: from, r2: r - 1, c1: c, c2: c }),
        ]);
      [open, from] = [now, r];
    }
  }
  return found;
}

/** What a rule compares with, as a formula. */
function testValue(value: string | number | undefined): string {
  if (typeof value === 'number') return String(value);
  if (value === undefined) return '0';
  if (value.startsWith('=')) return formulaXml(value.slice(1));
  const typed = typedValue(value).value;
  return typeof typed === 'number' ? String(typed) : xml(`"${value.replaceAll('"', '""')}"`);
}

const OPERATORS = {
  ...{ gt: 'greaterThan', ge: 'greaterThanOrEqual', lt: 'lessThan', le: 'lessThanOrEqual' },
  ...{ eq: 'equal', ne: 'notEqual', between: 'between' },
} as const;

function ruleXml(rule: SheetRule, looks: Looks, style: SheetStyle, priority: () => number): string {
  const area = parseArea(rule.range)!;
  const first = cellName(area.r1, area.c1);
  const wrap = (inner: string): string =>
    `<conditionalFormatting sqref="${rule.range}">${inner}</conditionalFormatting>`;
  if (rule.scale) {
    const stops = rule.scale.map((_, at) =>
      at === 0
        ? '<cfvo type="min"/>'
        : at === rule.scale!.length - 1
          ? '<cfvo type="max"/>'
          : '<cfvo type="percent" val="50"/>',
    );
    const colors = rule.scale.map((color) => `<color rgb="${argb(sheetColor(color, style))}"/>`);
    return wrap(
      `<cfRule type="colorScale" priority="${priority()}"><colorScale>${stops.join('')}${colors.join('')}</colorScale></cfRule>`,
    );
  }
  if (rule.bar)
    return wrap(
      `<cfRule type="dataBar" priority="${priority()}"><dataBar><cfvo type="min"/><cfvo type="max"/><color rgb="${argb(sheetColor(rule.bar, style))}"/></dataBar></cfRule>`,
    );
  const { when, look } = rule;
  if (!when || !look) return '';
  // Excel takes an empty cell for a zero, which would light up rows nobody has filled in.
  const spared =
    when.is === 'lt' || when.is === 'le' || when.is === 'ne'
      ? `<cfRule type="containsBlanks" stopIfTrue="1" priority="${priority()}"><formula>LEN(TRIM(${first}))=0</formula></cfRule>`
      : '';
  const open = `dxfId="${looks.mark(look)}" priority="${priority()}"`;
  const words = xml(`"${String(when.value ?? '').replaceAll('"', '""')}"`);
  switch (when.is) {
    case 'empty':
      return wrap(
        `<cfRule type="containsBlanks" ${open}><formula>LEN(TRIM(${first}))=0</formula></cfRule>`,
      );
    case 'filled':
      return wrap(
        `<cfRule type="notContainsBlanks" ${open}><formula>LEN(TRIM(${first}))&gt;0</formula></cfRule>`,
      );
    case 'contains':
      return wrap(
        `<cfRule type="expression" ${open}><formula>ISNUMBER(SEARCH(${words},${first}))</formula></cfRule>`,
      );
    case 'without':
      return wrap(
        `<cfRule type="expression" ${open}><formula>ISERROR(SEARCH(${words},${first}))</formula></cfRule>`,
      );
    case 'twice':
      return wrap(`<cfRule type="duplicateValues" ${open}/>`);
    case 'top':
    case 'bottom':
      return wrap(
        `<cfRule type="top10" ${open}${when.is === 'bottom' ? ' bottom="1"' : ''} rank="${Math.max(1, Math.trunc(Number(when.value) || 10))}"/>`,
      );
    case 'above':
    case 'below':
      return wrap(
        `<cfRule type="aboveAverage" ${open}${when.is === 'below' ? ' aboveAverage="0"' : ''}/>`,
      );
    default: {
      const to = when.is === 'between' ? `<formula>${testValue(when.to)}</formula>` : '';
      return wrap(
        `${spared}<cfRule type="cellIs" ${open} operator="${OPERATORS[when.is]}"><formula>${testValue(when.value)}</formula>${to}</cfRule>`,
      );
    }
  }
}

function filterXml(tab: SheetTab, calc: SheetCalc, at: number): string {
  if (!tab.filter) return '';
  const area = parseArea(tab.filter.range)!;
  const hidden = hiddenRows(calc, at);
  const columns = Object.keys(tab.filter.by ?? {})
    .map(Number)
    .filter((c) => c >= area.c1 && c <= area.c2)
    .sort((a, b) => a - b)
    .map((c) => {
      // Told by the words that are let through, whichever way they were chosen.
      const shown = new Set<string>();
      for (let r = area.r1 + 1; r <= area.r2; r += 1)
        if (!hidden.has(r)) shown.add(calc.shown(at, r, c).text);
      const blank = shown.delete('') ? ' blank="1"' : '';
      return `<filterColumn colId="${c - area.c1}"><filters${blank}>${[...shown].map((text) => `<filter val="${xml(text)}"/>`).join('')}</filters></filterColumn>`;
    });
  return `<autoFilter ref="${tab.filter.range}">${columns.join('')}</autoFilter>`;
}

const MAX_LIST = 250;
/** The words of a list, or where they stand when they are too many to be written into the rule. */
function listSource(texts: readonly string[], long: LongLists): string {
  const plain = texts.join(',');
  if (plain.length <= MAX_LIST && texts.every((text) => !/[,"]/.test(text)))
    return xml(`"${plain}"`);
  long.lists.push([...texts]);
  const column = columnName(long.lists.length - 1);
  return `${tabRef(long.name)}!$${column}$1:$${column}$${texts.length}`;
}
/** Lists that stand on a sheet of their own, out of sight. */
interface LongLists {
  readonly name: string;
  readonly lists: string[][];
}

function tabXml(
  book: SheetBook,
  calc: SheetCalc,
  at: number,
  looks: Looks,
  words: Words,
  long: LongLists,
): string {
  const tab = book.tabs[at]!;
  const style = sheetStyle(book.style);
  const places = book.looks.map((look) => looks.cell(look));
  const hidden = hiddenRows(calc, at);
  let last = 0;
  const priority = (): number => (last += 1);

  const { rows = 0, columns = 0 } = tab.freeze ?? {};
  const pane =
    rows + columns > 0
      ? `<pane${columns ? ` xSplit="${columns}"` : ''}${rows ? ` ySplit="${rows}"` : ''} topLeftCell="${cellName(rows, columns)}" activePane="${rows && columns ? 'bottomRight' : rows ? 'bottomLeft' : 'topRight'}" state="frozen"/>`
      : '';
  const widths = Object.entries(tab.widths ?? {})
    .map(([c, width]) => [Number(c), width] as const)
    .sort(([a], [b]) => a - b)
    .map(
      ([c, width]) =>
        `<col min="${c + 1}" max="${c + 1}" width="${Math.max(0, Math.round(((width - 5) / 7) * 100) / 100)}" customWidth="1"${width === 0 ? ' hidden="1"' : ''}/>`,
    );
  const height = Math.max(
    tab.cells.length,
    ...Object.keys(tab.heights ?? {}).map((r) => Number(r) + 1),
  );
  const names = tab.filter ? parseArea(tab.filter.range) : null;
  const lines: string[] = [];
  for (let r = 0; r < height; r += 1) {
    const cells = Array.from(tab.cells[r] ?? [], (cell, c) => {
      if (!cell || !(isFilled(cell) || cell.l)) return '';
      const look = book.looks[cell.l ?? 0]!;
      // Excel does not see by itself that a sum of amounts is an amount.
      const format = cell.f !== undefined && !look.format ? calc.formatAt(at, r, c) : undefined;
      // A name at the right makes room for the button Excel and WPS put there.
      const isUnderButton = names?.r1 === r && look.align === 'right' && isInside(names, r, c);
      const place =
        format || isUnderButton
          ? looks.cell(format ? { ...look, format } : look, isUnderButton ? 2 : 0)
          : places[cell.l ?? 0]!;
      return cellXml(cell, cellName(r, c), place, calc.value(at, r, c), words);
    }).join('');
    const own = tab.heights?.[r];
    // A row with words on several lines is left to Excel, which knows how high it has to be.
    const wraps =
      own === undefined && (tab.cells[r] ?? []).some((cell) => cell?.l && book.looks[cell.l]?.wrap);
    const size = own
      ? ` ht="${points(own)}" customHeight="1"`
      : wraps
        ? ''
        : ` ht="${points(ROW_HEIGHT)}" customHeight="1"`;
    if (cells || own !== undefined || hidden.has(r))
      lines.push(`<row r="${r + 1}"${size}${hidden.has(r) ? ' hidden="1"' : ''}>${cells}</row>`);
  }
  const lookAt = (cell: SheetCell): SheetLook | undefined => book.looks[cell.l ?? 0];
  const lists = [...rangesWhere(tab, (cell) => lookAt(cell)?.list)].filter(
    ([list]) => book.lists?.[list],
  );
  const checks = rangesWhere(tab, (cell) => (lookAt(cell)?.check ? 'check' : undefined)).get(
    'check',
  );
  const checkAll = [
    ...lists.map(
      ([list, ranges]) =>
        `<dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="0" sqref="${ranges.join(' ')}"><formula1>${listSource(
          book.lists![list]!.map(({ text }) => text),
          long,
        )}</formula1></dataValidation>`,
    ),
    ...(checks
      ? [
          `<dataValidation type="list" allowBlank="1" showErrorMessage="0" sqref="${checks.join(' ')}"><formula1>"TRUE,FALSE"</formula1></dataValidation>`,
        ]
      : []),
  ];
  const rules = [
    ...(tab.rules ?? []).map((rule) => ruleXml(rule, looks, style, priority)),
    // The words of a list keep their colors.
    ...lists.map(
      ([list, ranges]) =>
        `<conditionalFormatting sqref="${ranges.join(' ')}">${book
          .lists![
            list
          ]!.map(({ text, color }) => `<cfRule type="cellIs" dxfId="${looks.mark({ fill: color, color: '#1F2328' })}" priority="${priority()}" operator="equal"><formula>${testValue(`${text}`.startsWith('=') ? ` ${text}` : text)}</formula></cfRule>`)
          .join('')}</conditionalFormatting>`,
    ),
  ];
  const merges = tab.merges ?? [];
  const used = usedArea(tab, true) ?? { r1: 0, c1: 0, r2: 0, c2: 0 };
  return [
    `${HEAD}<worksheet xmlns="${MAIN}" xmlns:r="${RELS}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="${areaName(used)}"/>`,
    `<sheetViews><sheetView${tab.gridlines === false ? ' showGridLines="0"' : ''}${at === 0 ? ' tabSelected="1"' : ''} workbookViewId="0">${pane}</sheetView></sheetViews>`,
    `<sheetFormatPr defaultRowHeight="${points(ROW_HEIGHT)}" customHeight="1"/>`,
    widths.length > 0 ? `<cols>${widths.join('')}</cols>` : '',
    `<sheetData>${lines.join('')}</sheetData>`,
    filterXml(tab, calc, at),
    merges.length > 0
      ? `<mergeCells count="${merges.length}">${merges.map((merge) => `<mergeCell ref="${merge}"/>`).join('')}</mergeCells>`
      : '',
    ...rules,
    checkAll.length > 0
      ? `<dataValidations count="${checkAll.length}">${checkAll.join('')}</dataValidations>`
      : '',
    '<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>',
    // On paper it is as wide as the page, with its page number below.
    `<pageSetup paperSize="9" orientation="${used.c2 > 6 ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="0"/><headerFooter><oddFooter>&amp;C&amp;P / &amp;N</oddFooter></headerFooter>`,
    (tab.charts ?? []).length > 0 ? '<drawing r:id="rId1"/>' : '',
    '</worksheet>',
  ].join('');
}

// ---- charts

const INK = '1F2328';
const paint = (color: string): string =>
  `<a:solidFill><a:srgbClr val="${color.replace('#', '').toUpperCase()}"/></a:solidFill>`;
const wordsAs = (size: number, color: string, bold = false): string =>
  `<a:defRPr sz="${size * 100}" b="${bold ? 1 : 0}">${paint(color)}<a:latin typeface="Arial"/><a:ea typeface="${FONT}"/></a:defRPr>`;

function chartXml(chart: SheetChart, calc: SheetCalc, at: number): string {
  const style = sheetStyle(calc.book.style);
  const own = calc.book.tabs[at]!.name;
  const { names, series } = chartData(calc, at, chart);
  const isRound = chart.kind === 'pie' || chart.kind === 'donut';
  const color = (place: number): string => style.charts[place % style.charts.length]!;
  const words = (items: readonly string[]): string =>
    `<c:ptCount val="${items.length}"/>${items.map((item, i) => `<c:pt idx="${i}"><c:v>${xml(item)}</c:v></c:pt>`).join('')}`;
  const categories = `<c:cat><c:strRef><c:f>${xml(heldRange(chart.names, own))}</c:f><c:strCache>${words(names)}</c:strCache></c:strRef></c:cat>`;
  const each = (isRound ? series.slice(0, 1) : series).map((item, i) => {
    const source = chart.series[i]!;
    const tx = source.name.startsWith('=')
      ? `<c:tx><c:strRef><c:f>${xml(heldRange(source.name, own))}</c:f><c:strCache>${words([item.name])}</c:strCache></c:strRef></c:tx>`
      : `<c:tx><c:v>${xml(item.name)}</c:v></c:tx>`;
    const format = item.format
      ? `<c:formatCode>${xml(item.format)}</c:formatCode>`
      : '<c:formatCode>General</c:formatCode>';
    const values = `<c:val><c:numRef><c:f>${xml(heldRange(source.values, own))}</c:f><c:numCache>${format}${words(item.values.map(String))}</c:numCache></c:numRef></c:val>`;
    const line = chart.kind === 'line';
    const look = isRound
      ? ''
      : line
        ? `<c:spPr><a:ln w="28575" cap="rnd">${paint(color(i))}<a:round/></a:ln></c:spPr><c:marker><c:symbol val="circle"/><c:size val="6"/><c:spPr>${paint(color(i))}<a:ln w="9525">${paint('#FFFFFF')}</a:ln></c:spPr></c:marker>`
        : `<c:spPr>${paint(color(i))}</c:spPr>${chart.kind === 'area' ? '' : '<c:invertIfNegative val="0"/>'}`;
    const slices = isRound
      ? names
          .map(
            (_, slice) =>
              `<c:dPt><c:idx val="${slice}"/><c:bubble3D val="0"/><c:spPr>${paint(color(slice))}<a:ln w="19050">${paint('#FFFFFF')}</a:ln></c:spPr></c:dPt>`,
          )
          .join('') +
        '<c:dLbls><c:showLegendKey val="0"/><c:showVal val="0"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="1"/><c:showBubbleSize val="0"/></c:dLbls>'
      : '';
    return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/>${tx}${look}${slices}${categories}${values}${line ? '<c:smooth val="0"/>' : ''}</c:ser>`;
  });
  const lying = chart.kind === 'row';
  const axes = '<c:axId val="111111111"/><c:axId val="222222222"/>';
  const kind = isRound
    ? chart.kind === 'pie'
      ? `<c:pieChart><c:varyColors val="1"/>${each.join('')}<c:firstSliceAng val="0"/></c:pieChart>`
      : `<c:doughnutChart><c:varyColors val="1"/>${each.join('')}<c:firstSliceAng val="0"/><c:holeSize val="60"/></c:doughnutChart>`
    : chart.kind === 'line'
      ? `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${each.join('')}<c:marker val="1"/>${axes}</c:lineChart>`
      : chart.kind === 'area'
        ? `<c:areaChart><c:grouping val="standard"/><c:varyColors val="0"/>${each.join('')}${axes}</c:areaChart>`
        : `<c:barChart><c:barDir val="${lying ? 'bar' : 'col'}"/><c:grouping val="${chart.kind === 'stacked' ? 'stacked' : 'clustered'}"/><c:varyColors val="0"/>${each.join('')}<c:gapWidth val="60"/>${chart.kind === 'stacked' ? '<c:overlap val="100"/>' : ''}${axes}</c:barChart>`;
  const small = `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr>${wordsAs(9, style.muted)}</a:pPr><a:endParaRPr lang="zh-CN"/></a:p></c:txPr>`;
  const thin = `<a:ln w="6350">${paint('#E3E6EA')}</a:ln>`;
  const [first] = series;
  const scales = isRound
    ? ''
    : `<c:catAx><c:axId val="111111111"/><c:scaling><c:orientation val="${lying ? 'maxMin' : 'minMax'}"/></c:scaling><c:delete val="0"/><c:axPos val="${lying ? 'l' : 'b'}"/><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/><c:spPr>${thin}</c:spPr>${small}<c:crossAx val="222222222"/><c:crosses val="autoZero"/></c:catAx><c:valAx><c:axId val="222222222"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${lying ? 'b' : 'l'}"/><c:majorGridlines><c:spPr>${thin}</c:spPr></c:majorGridlines><c:numFmt formatCode="${xml(first?.format ?? 'General')}" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr>${small}<c:crossAx val="111111111"/><c:crosses val="${lying ? 'max' : 'autoZero'}"/></c:valAx>`;
  const title = chart.title
    ? `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr>${wordsAs(12, INK, true)}</a:pPr><a:r><a:rPr lang="zh-CN" sz="1200" b="1">${paint(INK)}<a:latin typeface="Arial"/><a:ea typeface="${FONT}"/></a:rPr><a:t>${xml(chart.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>`
    : '<c:autoTitleDeleted val="1"/>';
  const legend =
    isRound || series.length > 1
      ? `<c:legend><c:legendPos val="${isRound ? 'r' : 'b'}"/><c:overlay val="0"/>${small}</c:legend>`
      : '';
  return `${HEAD}<c:chartSpace xmlns:c="${DRAWING}/chart" xmlns:a="${DRAWING}/main" xmlns:r="${RELS}"><c:roundedCorners val="0"/><c:chart>${title}<c:plotArea><c:layout/>${kind}${scales}</c:plotArea>${legend}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:spPr>${paint('#FFFFFF')}<a:ln w="9525">${paint('#D9DDE3')}</a:ln></c:spPr></c:chartSpace>`;
}

const drawingXml = (charts: readonly SheetChart[]): string =>
  `${HEAD}<xdr:wsDr xmlns:xdr="${DRAWING}/spreadsheetDrawing" xmlns:a="${DRAWING}/main">${charts
    .map((chart, i) => {
      const { r1, c1 } = parseArea(chart.at)!;
      const from = `<xdr:from><xdr:col>${c1}</xdr:col><xdr:colOff>${Math.round((chart.dx ?? 0) * EMU)}</xdr:colOff><xdr:row>${r1}</xdr:row><xdr:rowOff>${Math.round((chart.dy ?? 0) * EMU)}</xdr:rowOff></xdr:from>`;
      return `<xdr:oneCellAnchor>${from}<xdr:ext cx="${Math.round(chart.w * EMU)}" cy="${Math.round(chart.h * EMU)}"/><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${i + 2}" name="${xml(chart.title ?? `Chart ${i + 1}`)}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="${DRAWING}/chart"><c:chart xmlns:c="${DRAWING}/chart" xmlns:r="${RELS}" r:id="rId${i + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:oneCellAnchor>`;
    })
    .join('')}</xdr:wsDr>`;

const relations = (items: readonly (readonly [type: string, target: string])[]): string =>
  `${HEAD}<Relationships xmlns="${PACKAGE}">${items
    .map(
      ([type, target], i) =>
        `<Relationship Id="rId${i + 1}" Type="${type.includes('/') ? type : `${RELS}/${type}`}" Target="${target}"/>`,
    )
    .join('')}</Relationships>`;

/** Names Excel keeps for itself: what a filter covers, and the rows printed on every page. */
function namesXml(tabs: readonly SheetTab[]): string {
  const names = tabs.flatMap((tab, at) => [
    ...(tab.filter
      ? [
          `<definedName name="_xlnm._FilterDatabase" localSheetId="${at}" hidden="1">${xml(`${tabRef(tab.name)}!${heldArea(parseArea(tab.filter.range)!)}`)}</definedName>`,
        ]
      : []),
    ...(tab.freeze?.rows
      ? [
          `<definedName name="_xlnm.Print_Titles" localSheetId="${at}">${xml(`${tabRef(tab.name)}!$1:$${tab.freeze.rows}`)}</definedName>`,
        ]
      : []),
  ]);
  return names.length > 0 ? `<definedNames>${names.join('')}</definedNames>` : '';
}

export async function writeXlsx(made: SheetBook): Promise<Buffer> {
  const book = withoutLost(made);
  const zip = new JSZip();
  const calc = new SheetCalc(book);
  const looks = new Looks(sheetStyle(book.style));
  const words = new Words();
  const long: LongLists = { name: freeName(book, '_选项'), lists: [] };
  let charts = 0;
  const drawings: number[] = [];
  book.tabs.forEach((tab, at) => {
    zip.file(`xl/worksheets/sheet${at + 1}.xml`, tabXml(book, calc, at, looks, words, long));
    const own = tab.charts ?? [];
    if (own.length === 0) return;
    drawings.push(at + 1);
    zip.file(
      `xl/worksheets/_rels/sheet${at + 1}.xml.rels`,
      relations([['drawing', `../drawings/drawing${at + 1}.xml`]]),
    );
    zip.file(`xl/drawings/drawing${at + 1}.xml`, drawingXml(own));
    zip.file(
      `xl/drawings/_rels/drawing${at + 1}.xml.rels`,
      relations(own.map((_, i) => ['chart', `../charts/chart${charts + i + 1}.xml`] as const)),
    );
    for (const chart of own) {
      charts += 1;
      zip.file(`xl/charts/chart${charts}.xml`, chartXml(chart, calc, at));
    }
  });
  const hasLong = long.lists.length > 0;
  const count = book.tabs.length + (hasLong ? 1 : 0);
  if (hasLong) {
    const height = Math.max(...long.lists.map((list) => list.length));
    const rows = Array.from({ length: height }, (_, r) => {
      const cells = long.lists.map((list, c) =>
        list[r] === undefined
          ? ''
          : `<c r="${cellName(r, c)}" t="s"><v>${words.place(list[r]!)}</v></c>`,
      );
      return `<row r="${r + 1}">${cells.join('')}</row>`;
    });
    zip.file(
      `xl/worksheets/sheet${count}.xml`,
      `${HEAD}<worksheet xmlns="${MAIN}"><sheetData>${rows.join('')}</sheetData></worksheet>`,
    );
  }
  const sheets = [
    ...book.tabs.map(
      (tab, at) => `<sheet name="${xml(tab.name)}" sheetId="${at + 1}" r:id="rId${at + 1}"/>`,
    ),
    ...(hasLong
      ? [`<sheet name="${long.name}" sheetId="${count}" state="hidden" r:id="rId${count}"/>`]
      : []),
  ];
  zip.file(
    'xl/workbook.xml',
    `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${RELS}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${sheets.join('')}</sheets>${namesXml(book.tabs)}<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`,
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    relations([
      ...Array.from(
        { length: count },
        (_, at) => ['worksheet', `worksheets/sheet${at + 1}.xml`] as const,
      ),
      ['styles', 'styles.xml'],
      ['sharedStrings', 'sharedStrings.xml'],
    ]),
  );
  zip.file('xl/styles.xml', looks.xml());
  zip.file('xl/sharedStrings.xml', words.xml());
  zip.file(
    '_rels/.rels',
    relations([
      ['officeDocument', 'xl/workbook.xml'],
      [
        'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties',
        'docProps/core.xml',
      ],
    ]),
  );
  zip.file(
    'docProps/core.xml',
    `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xml(book.title)}</dc:title></cp:coreProperties>`,
  );
  const parts = [
    ['xl/workbook.xml', `${SHEET_TYPE}.sheet.main+xml`],
    ...Array.from({ length: count }, (_, at) => [
      `xl/worksheets/sheet${at + 1}.xml`,
      `${SHEET_TYPE}.worksheet+xml`,
    ]),
    ['xl/styles.xml', `${SHEET_TYPE}.styles+xml`],
    ['xl/sharedStrings.xml', `${SHEET_TYPE}.sharedStrings+xml`],
    ...drawings.map((at) => [
      `xl/drawings/drawing${at}.xml`,
      'application/vnd.openxmlformats-officedocument.drawing+xml',
    ]),
    ...Array.from({ length: charts }, (_, at) => [
      `xl/charts/chart${at + 1}.xml`,
      'application/vnd.openxmlformats-officedocument.drawingml.chart+xml',
    ]),
    ['docProps/core.xml', 'application/vnd.openxmlformats-package.core-properties+xml'],
  ];
  zip.file(
    '[Content_Types].xml',
    `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${parts.map(([part, type]) => `<Override PartName="/${part}" ContentType="${type}"/>`).join('')}</Types>`,
  );
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

/** One table as it is shown. The mark in front tells Excel and WPS that it has Chinese in it. */
export function writeCsv(book: SheetBook, id: string): Buffer | null {
  const at = book.tabs.findIndex((tab) => tab.id === id);
  if (at < 0) return null;
  const calc = new SheetCalc(book);
  const used = usedArea(book.tabs[at]!);
  const lines = Array.from({ length: used ? used.r2 + 1 : 0 }, (_, r) =>
    Array.from({ length: used!.c2 + 1 }, (__, c) => {
      const { text } = calc.shown(at, r, c);
      return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
    }).join(','),
  );
  return Buffer.from(`\ufeff${lines.join('\r\n')}`, 'utf8');
}
