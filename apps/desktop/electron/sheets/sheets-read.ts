// Reads a table the user has: Excel, WPS or CSV. What is in the cells, the formulas and the looks
// that matter come along; the file itself is never written to.

import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import {
  applySheetChanges,
  areaName,
  copiedFormula,
  DEFAULT_SHEET_STYLE,
  errorOf,
  freeName,
  isDateFormat,
  isSheetFunction,
  formulaTokens,
  MAX_SHEET_CELLS,
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  MAX_SHEET_WORDS,
  parseArea,
  parseCell,
  parseFormula,
  refArea,
  SHEET_SIDES,
  SheetCalc,
  SheetChangeError,
  SheetError,
  SheetFormulaError,
  typedValue,
  type Area,
  type CellAt,
  type LooseCell,
  type SheetBook,
  type SheetChange,
  type SheetLook,
  type PartnerTemplateLossT,
  type SheetValue,
} from '@kodax-space/space-ipc-schema';
import { validateOfficeZip } from '../artifact/office-zip-guard.js';

export const TABLE_FILE = /\.(?:xlsx|xlsm|xls|csv|tsv)$/i;
export const MAX_TABLE_FILE_BYTES = 10 * 1024 * 1024;

export class SheetReadError extends Error {}

export interface ReadTables {
  readonly book: SheetBook;
  /** What could not be taken along: in words for the agent, and counted. */
  readonly notes: readonly string[];
  readonly lost: readonly PartnerTemplateLossT[];
}

// ---- how the cells look, from the parts of the file that say so

const SIGNS: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};
/** Words of the file without the signs that stand for others in it. */
const plain = (text: string): string =>
  text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, ten?: string, hex?: string, name = '') =>
    ten || hex ? String.fromCodePoint(parseInt(ten ?? hex!, ten ? 10 : 16)) : (SIGNS[name] ?? all),
  );
const attribute = (tag: string, name: string): string | undefined =>
  new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];
const inside = (text: string, name: string): string =>
  new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`).exec(text)?.[1] ?? '';
/** Every such element, whether it has something in it or not. */
const each = (text: string, name: string): string[] =>
  text.match(
    new RegExp(`<${name}(?:\\s[^>]*)?/>|<${name}(?:\\s[^>]*)?>[\\s\\S]*?</${name}>`, 'g'),
  ) ?? [];

/** Excel's old numbered colors, as far as they are still used. */
const NUMBERED: Readonly<Record<string, string>> = {
  ...{ 0: '000000', 1: 'FFFFFF', 2: 'FF0000', 3: '00FF00', 4: '0000FF', 5: 'FFFF00', 6: 'FF00FF' },
  ...{ 7: '00FFFF', 8: '000000', 9: 'FFFFFF', 10: 'FF0000', 11: '00FF00', 12: '0000FF' },
  ...{ 13: 'FFFF00', 22: 'C0C0C0', 23: '808080', 53: 'FF6600', 17: '008000', 55: '969696' },
};
/** A color of the theme, made lighter or darker as the file says. */
function tinted(color: string, tint: number): string {
  const parts = [0, 2, 4].map((from) => parseInt(color.slice(from, from + 2), 16));
  return parts
    .map((part) => Math.round(tint < 0 ? part * (1 + tint) : part + (255 - part) * tint))
    .map((part) => Math.max(0, Math.min(255, part)).toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}
function colorOf(tag: string | undefined, theme: readonly string[]): string | undefined {
  if (!tag) return undefined;
  const rgb = attribute(tag, 'rgb');
  const numbered = attribute(tag, 'indexed');
  const themed = attribute(tag, 'theme');
  const plain = rgb
    ? rgb.slice(-6)
    : themed !== undefined
      ? theme[Number(themed)]
      : numbered !== undefined
        ? NUMBERED[numbered]
        : undefined;
  if (!plain || !/^[0-9A-Fa-f]{6}$/.test(plain)) return undefined;
  return `#${tinted(plain, Number(attribute(tag, 'tint') ?? 0))}`;
}

/** The colors of a theme in the order cells number them: the light ones come first there. */
function themeColors(theme: string): string[] {
  const named = [
    'lt1',
    'dk1',
    'lt2',
    'dk2',
    'accent1',
    'accent2',
    'accent3',
    'accent4',
    'accent5',
    'accent6',
  ];
  return named.map((name) => {
    const found = inside(theme, `a:${name}`);
    return attribute(found, 'lastClr') ?? attribute(found, 'val') ?? '000000';
  });
}

/** Formats Excel only names by a number, which mean this in China. */
const [MONTH, MONTH_DAY, FULL_DAY] = ['yyyy"年"m"月"', 'm"月"d"日"', 'yyyy"年"m"月"d"日"'];
const [HOUR, SECOND] = ['h"时"mm"分"', 'h"时"mm"分"ss"秒"'];
const FORMATS: Readonly<Record<string, string>> = {
  ...{ 27: MONTH, 28: MONTH_DAY, 29: MONTH_DAY, 30: 'm-d-yy', 31: FULL_DAY, 32: HOUR, 33: SECOND },
  ...{ 34: `上午/下午${HOUR}`, 35: `上午/下午${SECOND}`, 36: MONTH, 50: MONTH, 51: MONTH_DAY },
  ...{ 52: MONTH, 53: MONTH_DAY, 54: MONTH_DAY, 55: `上午/下午${HOUR}` },
  ...{ 56: `上午/下午${SECOND}`, 57: MONTH, 58: MONTH_DAY },
  ...{ 41: '#,##0', 42: '¥#,##0', 43: '#,##0.00', 44: '¥#,##0.00' },
};

function looksOf(styles: string, theme: readonly string[]): SheetLook[] {
  const fonts = each(inside(styles, 'fonts'), 'font').map((font): SheetLook => {
    const size = Number(attribute(/<sz\b[^>]*>/.exec(font)?.[0] ?? '', 'val') ?? 11);
    const color = colorOf(/<color\b[^>]*>/.exec(font)?.[0], theme);
    const has = (name: string): boolean =>
      new RegExp(`<${name}(?:\\s*/>|\\s[^>]*>|>)`).test(font) &&
      !new RegExp(`<${name}\\s+val="(?:0|false)"`).test(font);
    return {
      ...(has('b') ? { bold: true as const } : {}),
      ...(has('i') ? { italic: true as const } : {}),
      ...(has('u') ? { underline: true as const } : {}),
      ...(has('strike') ? { strike: true as const } : {}),
      ...(size >= 6 && size <= 72 && size !== 11 && size !== 12 && size !== 10 ? { size } : {}),
      ...(color && color !== '#000000' ? { color } : {}),
    };
  });
  const fills = each(inside(styles, 'fills'), 'fill').map((fill) =>
    /patternType="solid"/.test(fill)
      ? colorOf(/<fgColor\b[^>]*>/.exec(fill)?.[0], theme)
      : undefined,
  );
  const borders = each(inside(styles, 'borders'), 'border').map((border): SheetLook['edges'] => {
    const edges = SHEET_SIDES.flatMap((side) => {
      const tag = each(border, side)[0];
      const weight = tag && attribute(/^<[^>]*>/.exec(tag)![0], 'style');
      if (!weight || weight === 'none') return [];
      const color = colorOf(/<color\b[^>]*>/.exec(tag!)?.[0], theme) ?? '#7F7F7F';
      return [
        [side, { weight: /medium|thick|double/.test(weight) ? 'medium' : 'thin', color }] as const,
      ];
    });
    return edges.length > 0 ? Object.fromEntries(edges) : undefined;
  });
  return each(inside(styles, 'cellXfs'), 'xf').map((xf): SheetLook => {
    const own = /^<xf[^>]*>/.exec(xf)![0];
    const place = /<alignment\b[^>]*>/.exec(xf)?.[0] ?? '';
    const [align, valign] = [attribute(place, 'horizontal'), attribute(place, 'vertical')];
    const fill = fills[Number(attribute(own, 'fillId') ?? 0)];
    const edges = borders[Number(attribute(own, 'borderId') ?? 0)];
    const format = FORMATS[attribute(own, 'numFmtId') ?? ''];
    return {
      ...fonts[Number(attribute(own, 'fontId') ?? 0)],
      ...(fill && fill !== '#FFFFFF' ? { fill } : {}),
      ...(edges ? { edges } : {}),
      ...(format ? { format } : {}),
      ...(align === 'left' || align === 'center' || align === 'right' ? { align } : {}),
      ...(valign === 'top' ? { valign } : {}),
      ...(attribute(place, 'wrapText') === '1' ? { wrap: true as const } : {}),
    };
  });
}

interface SheetParts {
  /** The number of a look by the name of its cell. */
  readonly places: ReadonlyMap<string, number>;
  /** Formulas that are written once in the file for all cells they were filled into. */
  readonly formulas: ReadonlyMap<string, string>;
  readonly lists: readonly { readonly ranges: string; readonly source: string }[];
  readonly rules: number;
  readonly freeze?: { readonly rows: number; readonly columns: number };
  readonly gridlines: boolean;
}
interface Dressed {
  readonly looks: readonly SheetLook[];
  readonly parts: ReadonlyMap<string, SheetParts>;
  readonly charts: number;
  /** Pictures and boxes lying on the tables. */
  readonly drawings: number;
  /** How many of its sheets have some. */
  readonly comments: number;
}
const UNDRESSED: Dressed = { looks: [], parts: new Map(), charts: 0, drawings: 0, comments: 0 };

function cellParts(sheet: string): Pick<SheetParts, 'places' | 'formulas'> {
  const [places, formulas] = [new Map<string, number>(), new Map<string, string>()];
  const firsts = new Map<string, { readonly at: CellAt; readonly formula: string }>();
  for (const [, cell = '', within = ''] of sheet.matchAll(
    /<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g,
  )) {
    const name = attribute(cell, 'r') ?? '';
    const look = Number(attribute(cell, 's') ?? 0);
    if (look > 0) places.set(name, look);
    const [, tag = '', text] = /<f\b([^>]*?)(?:\/>|>([\s\S]*?)<\/f>)/.exec(within) ?? [];
    const at = parseCell(name);
    if (!at || attribute(tag, 't') !== 'shared') continue;
    const id = attribute(tag, 'si') ?? '';
    if (text) firsts.set(id, { at, formula: plain(text) });
    const first = firsts.get(id);
    if (first)
      formulas.set(name, copiedFormula(first.formula, at.r - first.at.r, at.c - first.at.c));
  }
  return { places, formulas };
}

async function readLooks(bytes: Buffer): Promise<Dressed> {
  const zip = await JSZip.loadAsync(bytes);
  const read = async (path: string): Promise<string> =>
    (await zip.file(path)?.async('string')) ?? '';
  const book = await read('xl/workbook.xml');
  const targets = new Map(
    each(await read('xl/_rels/workbook.xml.rels'), 'Relationship').map((tag) => [
      attribute(tag, 'Id'),
      attribute(tag, 'Target')!.replace(/^\/?(?:xl\/)?/, 'xl/'),
    ]),
  );
  const looks = looksOf(
    await read('xl/styles.xml'),
    themeColors(await read('xl/theme/theme1.xml')),
  );
  const parts = new Map<string, SheetParts>();
  for (const tag of each(book, 'sheet')) {
    const sheet = await read(targets.get(attribute(tag, 'r:id')) ?? '');
    const pane = /<pane\b[^>]*>/.exec(sheet)?.[0] ?? '';
    // Newer files have the lists that stand on another sheet in a part of their own.
    const lists = [...each(sheet, 'dataValidation'), ...each(sheet, 'x14:dataValidation')]
      .filter((one) => attribute(one, 'type') === 'list')
      .map((one) => ({
        ranges: attribute(one, 'sqref') ?? inside(one, 'xm:sqref'),
        source: plain(inside(one, 'xm:f') || inside(one, 'formula1')),
      }));
    parts.set(plain(attribute(tag, 'name') ?? ''), {
      ...cellParts(sheet),
      lists,
      // The colors of the words in a list come with the list.
      rules: each(sheet, 'conditionalFormatting').filter(
        (one) => !lists.some(({ ranges }) => ranges === attribute(one, 'sqref')),
      ).length,
      gridlines: !/<sheetView\b[^>]*showGridLines="0"/.test(sheet),
      ...(attribute(pane, 'state') === 'frozen'
        ? {
            freeze: {
              rows: Math.min(50, Number(attribute(pane, 'ySplit') ?? 0)),
              columns: Math.min(20, Number(attribute(pane, 'xSplit') ?? 0)),
            },
          }
        : {}),
    });
  }
  const charts = zip.file(/^xl\/charts\/chart\d+\.xml$/).length;
  const comments = zip.file(/^xl\/comments[^/]*\.xml$/).length;
  const drawn = await Promise.all(
    zip.file(/^xl\/drawings\/drawing\d+\.xml$/).map((part) => part.async('string')),
  );
  const drawings = drawn.reduce(
    (sum, part) => sum + (part.match(/<xdr:(?:pic|sp)[\s>]/g)?.length ?? 0),
    0,
  );
  return { looks, parts, charts, drawings, comments };
}

// ---- the cells

const isKnown = (formula: string, tabs: ReadonlySet<string>): boolean => {
  try {
    parseFormula(formula);
    return formulaTokens(formula).every(
      (token) =>
        (token.kind !== 'name' ||
          /^(?:true|false)$/i.test(token.text) ||
          isSheetFunction(token.text)) &&
        (token.kind !== 'ref' ||
          token.ref.tab === undefined ||
          tabs.has(token.ref.tab.toLowerCase())),
    );
  } catch (error) {
    if (error instanceof SheetFormulaError) return false;
    throw error;
  }
};
/** Excel's own code for the usual format, and the ones that say nothing. */
const formatOf = (code: unknown): string | undefined => {
  if (typeof code !== 'string' || code === '' || /^general$/i.test(code)) return undefined;
  // Excel hands its day over in the American order.
  if (/^m\/d\/yy(?:yy)?$/.test(code)) return 'yyyy/m/d';
  return code.length <= 120 ? code : undefined;
};
/** Whether a format shows a day, and not only an hour or a number of hours. */
function showsDay(format: string | undefined): boolean {
  if (!isDateFormat(format)) return false;
  const bare = format!.replace(/"[^"]*"|\\.|\[[^hms\]][^\]]*\]|am\/pm|上午\/下午/gi, '');
  return /[yde]|aaa/i.test(bare) || !/[hs]/i.test(bare);
}

/** What a formula came to when the file was saved. */
interface Result {
  readonly tab: number;
  readonly at: CellAt;
  readonly value: SheetValue;
}
/** What is the same for all cells of a file while it is read. */
interface Reading {
  readonly tabs: ReadonlySet<string>;
  /** How many days later it begins to count. */
  readonly shift: number;
  /** Its cells are words that may mean numbers, as in a page. */
  readonly isTyped: boolean;
  readonly results: Result[];
  /** Formulas that cannot be worked out, tables that are too wide, lists that were left out. */
  unknown: number;
  wide: number;
  lists: number;
  cells: number;
}
function looseCell(
  cell: XLSX.CellObject,
  look: SheetLook,
  shared: string | undefined,
  place: Omit<Result, 'value'>,
  reading: Reading,
): LooseCell | null {
  const format = formatOf(cell.z) ?? look.format ?? shownAs(cell);
  const dressed: SheetLook = { ...look, ...(format ? { format } : {}) };
  const { t: type, v } = cell;
  const value =
    typeof v === 'number' && type !== 'e' && showsDay(dressed.format) ? v + reading.shift : v;
  if (typeof cell.f === 'string') {
    const formula = (shared ?? cell.f).replace(/_xl(?:fn|ws)\./g, '');
    if (isKnown(formula, reading.tabs)) {
      if (type === 'e')
        reading.results.push({ ...place, value: errorOf(XLSX.utils.format_cell(cell)) });
      else if (value !== undefined && !(value instanceof Date))
        reading.results.push({ ...place, value });
      return { f: formula, look: dressed };
    }
    // Its result stays; a formula that cannot be worked out here would only show an error.
    reading.unknown += 1;
  }
  if (type === 'e' || value === undefined || value === null || value === '')
    return Object.keys(dressed).length > 0 ? { look: dressed } : null;
  if (typeof value === 'number' || typeof value === 'boolean') return { v: value, look: dressed };
  return reading.isTyped ? typedWords(String(value)) : { v: String(value), look: dressed };
}
/** An .xls file does not tell which of these it was, only that the cell shows a day or an hour. */
function shownAs({ z, w = '', v }: XLSX.CellObject): string | undefined {
  if (z !== undefined || typeof v !== 'number') return undefined;
  if (/^\d+\/\d+\/\d+/.test(w)) return FULL_DAY;
  return /^\d+:\d+:\d+/.test(w) ? 'h:mm:ss' : undefined;
}

/** Words as a person would type them in, so that long numbers and leading zeros stay whole. */
function typedWords(words: string): LooseCell | null {
  const { value, format } = typedValue(words);
  return value === null ? null : { v: value, ...(format ? { look: { format } } : {}) };
}

const isClose = (a: SheetValue, b: SheetValue, shift: number): boolean => {
  if (typeof a !== 'number' || typeof b !== 'number') return a === b;
  const most = 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  return Math.abs(a - b) <= most || (shift > 0 && Math.abs(a - b - shift) <= most);
};
const EVER_NEW = /\b(?:TODAY|NOW|RAND|RANDBETWEEN)\s*\(/i;
/**
 * Keeps the results of the file where the formulas come to something else here: whoever made it saw
 * those. Each formula is worked out from what the others came to in the file.
 */
function withResults(
  book: SheetBook,
  { results, shift }: Reading,
): { readonly book: SheetBook; readonly kept: number } {
  const calc = new SheetCalc(book);
  for (const { tab, at, value } of results) calc.suppose(tab, at.r, at.c, value);
  const wrong = results.filter(({ tab, at: { r, c }, value }) => {
    const formula = book.tabs[tab]!.cells[r]?.[c]?.f;
    if (formula === undefined || value instanceof SheetError || EVER_NEW.test(formula))
      return false;
    return !isClose(calc.read(formula, tab, r, c), value, shift);
  });
  if (wrong.length === 0) return { book, kept: 0 };
  const tabs = book.tabs.map((tab) => ({ ...tab, cells: tab.cells.map((row) => [...row]) }));
  for (const { tab, at, value } of wrong) {
    const row = tabs[tab]!.cells[at.r]!;
    const look = row[at.c]?.l;
    row[at.c] = { v: value as string | number | boolean, ...(look ? { l: look } : {}) };
  }
  return { book: { ...book, tabs }, kept: wrong.length };
}

function decoded(bytes: Buffer): string {
  // Either of them leaves out the mark at the beginning that says which it is.
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  // Excel and WPS in China save CSV in the national coding rather than in UTF-8.
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('gb18030').decode(bytes);
  }
}

function readCsv(text: string): (LooseCell | null)[][] {
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  const between = [',', '\t', ';'].sort(
    (a, b) => first.split(b).length - first.split(a).length,
  )[0]!;
  const rows: string[][] = [[]];
  let [field, quoted] = ['', false];
  for (let at = 0; at < text.length; at += 1) {
    const letter = text[at]!;
    if (quoted) {
      if (letter !== '"') field += letter;
      else if (text[at + 1] === '"') {
        field += '"';
        at += 1;
      } else quoted = false;
    } else if (letter === '"' && field === '') quoted = true;
    else if (letter === between || letter === '\n') {
      rows.at(-1)!.push(field.replace(/\r$/, ''));
      field = '';
      if (letter === '\n') rows.push([]);
    } else field += letter;
  }
  rows.at(-1)!.push(field.replace(/\r$/, ''));
  return rows.map((row) => row.map(typedWords));
}

const tooLarge = (rows: number, cells: number): never => {
  throw new SheetReadError(
    `the file has ${rows} rows and ${cells} cells; at most ${MAX_SHEET_ROWS} rows and ${MAX_SHEET_CELLS} cells fit, so ask the user for a smaller part of it`,
  );
};

/** The words a cell can be given, which stand in the rule itself or in some cells. */
function wordsOf(source: string, own: string, file: XLSX.WorkBook): readonly string[] {
  const written = /^"([\s\S]*)"$/.exec(source)?.[1];
  if (written !== undefined) return written.replaceAll('""', '"').split(',');
  const found = areaIn(source, own, file);
  if (!found) return [];
  const { sheet, area } = found;
  const places = Array.from(
    { length: Math.min(area.r2 - area.r1 + 1, 101) },
    (_, i) => area.r1 + i,
  );
  return places.map((r) => String(sheet[XLSX.utils.encode_cell({ r, c: area.c1 })]?.v ?? ''));
}
function areaIn(
  source: string,
  own: string,
  file: XLSX.WorkBook,
): { readonly sheet: XLSX.WorkSheet; readonly area: Area } | null {
  try {
    const tree = parseFormula(source);
    if (tree.t !== 'ref') return null;
    const name = (tree.ref.tab ?? own).toLowerCase();
    const called = file.SheetNames.find((one) => one.toLowerCase() === name);
    return called ? { sheet: file.Sheets[called]!, area: refArea(tree.ref) } : null;
  } catch (error) {
    if (error instanceof SheetFormulaError) return null;
    throw error;
  }
}
/** Lists that were meant for a whole column are there as far as anyone is likely to write. */
const MOST_LISTED = 200;
function listChanges(
  { ranges, source }: SheetParts['lists'][number],
  tab: { readonly id: string; readonly name: string; readonly last: number },
  file: XLSX.WorkBook,
): SheetChange[] {
  const options = wordsOf(source, tab.name, file)
    .map((word) => word.trim())
    .filter(Boolean);
  if (options.length === 0 || options.length > 100 || options.some((word) => word.length > 60))
    return [];
  const isCheck = options.join().toUpperCase() === 'TRUE,FALSE';
  return ranges.split(/\s+/).flatMap((range): SheetChange[] => {
    const area = areaIn(range, tab.name, file)?.area;
    if (!area || area.r1 >= MAX_SHEET_ROWS || area.c2 >= MAX_SHEET_COLUMNS) return [];
    const last = Math.min(Math.max(tab.last, area.r1 + MOST_LISTED - 1), MAX_SHEET_ROWS - 1);
    const place = { tab: tab.id, range: areaName({ ...area, r2: Math.min(area.r2, last) }) };
    return [isCheck ? { op: 'check', ...place, on: true } : { op: 'options', ...place, options }];
  });
}

/** An old Excel file, by how it begins. A page or plain words may go by the same name. */
const isOldExcel = (bytes: Buffer): boolean =>
  bytes.readUInt32BE(0) === 0xd0cf11e0 || (bytes[0] === 0x09 && bytes[1]! <= 0x08);
const HOW = { cellFormula: true, cellNF: true, cellStyles: true, cellText: false } as const;
/** The file as it is, or the words it consists of. */
function opened(
  bytes: Buffer,
): { readonly file: XLSX.WorkBook; readonly isTyped: boolean } | string {
  const isOld = bytes.length > 3 && isOldExcel(bytes);
  if (isOld || bytes.subarray(0, 2).toString('latin1') === 'PK')
    return { file: XLSX.read(bytes, { ...HOW, cellText: isOld }), isTyped: false };
  const text = decoded(bytes);
  if (text.includes('\0')) throw new Error('it is not a table');
  if (/^\s*<\?xml[\s\S]{0,2000}<(?:\w+:)?Workbook\b/.test(text))
    return { file: XLSX.read(text, { ...HOW, type: 'string' }), isTyped: false };
  const page = text.search(/<table\b/i);
  if (page < 0) return text;
  return { file: XLSX.read(text.slice(page), { type: 'string', raw: true }), isTyped: true };
}

/** What a file holds, as a workbook of its own. */
export async function readTables(name: string, bytes: Buffer, title: string): Promise<ReadTables> {
  const start: SheetBook = {
    ...{ version: 1, title, style: DEFAULT_SHEET_STYLE, looks: [{}] },
    tabs: [{ id: 's1', name: 'Sheet1', shape: 0, cells: [] }],
  };
  const isZip = bytes.subarray(0, 2).toString('latin1') === 'PK';
  let read: ReturnType<typeof opened>;
  try {
    if (isZip) await validateOfficeZip(bytes, 'xl/workbook.xml');
    read = /\.(?:csv|tsv)$/i.test(name) ? decoded(bytes) : opened(bytes);
  } catch (error) {
    // Locked with a password, cut short, or something else under that name.
    throw new SheetReadError(`the file cannot be read (${(error as Error).message})`);
  }
  if (typeof read === 'string') return readWords(start, name, read);
  const dressed = isZip ? await readLooks(bytes) : UNDRESSED;
  return readBook(start, read.file, read.isTyped, dressed);
}

function readWords(start: SheetBook, name: string, text: string): ReadTables {
  const cells = readCsv(text);
  while (cells.length > 0 && cells.at(-1)!.every((cell) => cell === null)) cells.pop();
  const count = cells.reduce((sum, row) => sum + row.length, 0);
  if (count > MAX_SHEET_CELLS || cells.length > MAX_SHEET_ROWS) tooLarge(cells.length, count);
  const called = freeName({ ...start, tabs: [] }, name.replace(/^.*[\\/]|\.\w+$/g, ''));
  const book = applySheetChanges(start, [
    { op: 'rename_tab', tab: 's1', name: called },
    { op: 'put', tab: 's1', at: 'A1', cells },
    { op: 'size', tab: 's1', sizes: { 'A:Z': null } },
  ]);
  const counts = { long: longWords(book) };
  return { book, notes: notesOn(counts), lost: lossesOf(counts) };
}

const longWords = (book: SheetBook): number =>
  book.tabs
    .flatMap((tab) => tab.cells.flat())
    .filter((cell) => typeof cell?.v === 'string' && cell.v.length > MAX_SHEET_WORDS).length;

/** What to say about what could not be taken along as it is, behind how much of it there is. */
const TOLD = {
  unknown:
    'formulas use something that cannot be worked out here; their last results were kept as plain values',
  kept: 'formulas come to something else here than in the file; the results of the file were kept as plain values',
  charts: 'charts were not taken along; make the ones that matter anew',
  lists: 'lists to choose from were not taken along; add the ones that matter with "options"',
  rules: 'conditional formats were not taken along; add the ones that matter with "rule"',
  drawings: 'pictures or text boxes on the tables were not taken along',
  comments: 'tables have comments on their cells, which were not taken along',
  wide: `tables are wider than ${MAX_SHEET_COLUMNS} columns; the rest of their columns was left out`,
  long: `cells had more than ${MAX_SHEET_WORDS} letters and were cut off there`,
} as const;
type Counts = Partial<Record<keyof typeof TOLD, number>>;
const notesOn = (counts: Counts): string[] =>
  (Object.keys(TOLD) as (keyof typeof TOLD)[])
    .filter((what) => counts[what])
    .map((what) => `${counts[what]} ${TOLD[what]}`);
const lossesOf = ({ unknown = 0, kept = 0, wide, long, ...rest }: Counts): PartnerTemplateLossT[] =>
  Object.entries({ formulas: unknown + kept, columns: wide, words: long, ...rest }).flatMap(
    ([what, count]) => (count ? [{ what: what as PartnerTemplateLossT['what'], count }] : []),
  );

/** Long lists stand on a sheet of their own in the files written here; they are in the cells again. */
const isOwnLists = (name: string): boolean => /^_选项(?: \d+)?$/.test(name);

function readBook(
  start: SheetBook,
  file: XLSX.WorkBook,
  isTyped: boolean,
  dressed: Dressed,
): ReadTables {
  const hidden = (file.Workbook?.Sheets ?? [])
    .filter((sheet) => sheet.Hidden)
    .map(({ name }) => name!);
  const names = file.SheetNames.filter(
    (sheet) => file.Sheets[sheet]?.['!ref'] && !(hidden.includes(sheet) && isOwnLists(sheet)),
  );
  if (names.length === 0)
    throw new SheetReadError('there is no table with something in it in this file');
  const reading: Reading = {
    tabs: new Set(names.map((sheet) => sheet.toLowerCase())),
    // Excel for Mac once counted days from 1904.
    shift: file.Workbook?.WBProps?.date1904 ? 1462 : 0,
    ...{ isTyped, results: [], unknown: 0, wide: 0, lists: 0, cells: 0 },
  };
  const read = names.reduce(
    (book, name, tab) => readSheet(book, { file, name, tab }, dressed, reading),
    start,
  );
  const { book, kept } = withResults(read, reading);
  const { unknown, wide, lists } = reading;
  const { charts, drawings, comments } = dressed;
  const rules = [...dressed.parts.values()].reduce((sum, part) => sum + part.rules, 0);
  const shown = hidden.filter((sheet) => names.includes(sheet));
  const counts = {
    ...{ unknown, kept, charts, drawings, lists, rules, comments, wide },
    long: longWords(book),
  };
  return {
    book,
    lost: [
      ...lossesOf(counts),
      ...(shown.length > 0 ? [{ what: 'hiddenTables' as const, count: shown.length }] : []),
    ],
    notes: [
      ...notesOn(counts),
      ...(shown.length > 0 ? [`hidden in the file and shown here: ${shown.join(', ')}`] : []),
    ],
  };
}

function readSheet(
  book: SheetBook,
  {
    file,
    name,
    tab,
  }: { readonly file: XLSX.WorkBook; readonly name: string; readonly tab: number },
  { looks, parts: all }: Dressed,
  reading: Reading,
): SheetBook {
  const [source, parts, id] = [file.Sheets[name]!, all.get(name), `s${tab + 1}`];
  const range = XLSX.utils.decode_range(source['!ref']!);
  if (range.e.c + 1 > MAX_SHEET_COLUMNS && isFilledBeyond(source)) reading.wide += 1;
  const cells = cellsOf(source, range, { tab, looks, parts }, reading);
  reading.cells += cells.reduce((sum, row) => sum + row.length, 0);
  const last = lastRow(source, range, cells.length);
  if (last > MAX_SHEET_ROWS || reading.cells > MAX_SHEET_CELLS) tooLarge(last, reading.cells);
  const lists = (parts?.lists ?? []).map((list) =>
    listChanges(list, { id, name, last: cells.length - 1 }, file),
  );
  reading.lists += lists.filter((changes) => changes.length === 0).length;
  try {
    return applySheetChanges(book, [
      tab === 0 ? { op: 'rename_tab', tab: id, name } : { op: 'add_tab', name },
      { op: 'put', tab: id, at: 'A1', cells },
      ...sheetChanges(source, id, cells.length, parts),
      ...lists.flat(),
    ]);
  } catch (error) {
    if (error instanceof SheetChangeError) throw new SheetReadError(error.message);
    throw error;
  }
}

function cellsOf(
  source: XLSX.WorkSheet,
  range: XLSX.Range,
  from: {
    readonly tab: number;
    readonly looks: readonly SheetLook[];
    readonly parts: SheetParts | undefined;
  },
  reading: Reading,
): (LooseCell | null)[][] {
  const { tab, looks, parts } = from;
  const columns = Math.min(range.e.c + 1, MAX_SHEET_COLUMNS);
  const cells: (LooseCell | null)[][] = [];
  for (let r = 0; r < Math.min(range.e.r + 1, MAX_SHEET_ROWS); r += 1) {
    const row: (LooseCell | null)[] = [];
    for (let c = 0; c < columns; c += 1) {
      const key = XLSX.utils.encode_cell({ r, c });
      const cell = source[key] as XLSX.CellObject | undefined;
      const look = looks[parts?.places.get(key) ?? -1] ?? {};
      const place = { tab, at: { r, c } };
      row.push(cell ? looseCell(cell, look, parts?.formulas.get(key), place, reading) : null);
    }
    while (row.length > 0 && row.at(-1) === null) row.pop();
    cells.push(row);
  }
  while (cells.length > 0 && cells.at(-1)!.length === 0) cells.pop();
  return cells;
}
/** Whether there is anything in the columns that do not fit; many files only color them. */
const isFilledBeyond = (source: XLSX.WorkSheet): boolean =>
  Object.entries(source).some(
    ([key, cell]) =>
      !key.startsWith('!') &&
      (cell as XLSX.CellObject).v !== undefined &&
      XLSX.utils.decode_cell(key).c >= MAX_SHEET_COLUMNS,
  );
/** How many rows there are, those too far down to be read included. */
function lastRow(source: XLSX.WorkSheet, range: XLSX.Range, read: number): number {
  if (range.e.r < MAX_SHEET_ROWS) return read;
  return Object.entries(source).reduce(
    (last, [key, cell]) =>
      key.startsWith('!') || (cell as XLSX.CellObject).v === undefined
        ? last
        : Math.max(last, XLSX.utils.decode_cell(key).r + 1),
    read,
  );
}

/** What there is about a sheet beside its cells. */
function sheetChanges(
  source: XLSX.WorkSheet,
  tab: string,
  rows: number,
  parts: SheetParts | undefined,
): SheetChange[] {
  const sizes = Object.fromEntries([
    ...(source['!cols'] ?? [])
      .slice(0, MAX_SHEET_COLUMNS)
      .flatMap((column, c) =>
        column
          ? [[XLSX.utils.encode_col(c), column.hidden ? 0 : Math.round(column.wpx ?? 88)]]
          : [],
      ),
    ...(source['!rows'] ?? []).flatMap((row, r) =>
      row?.hidden && r < rows ? [[`${r + 1}`, 0]] : [],
    ),
  ]) as Record<string, number>;
  const filter = parseArea(source['!autofilter']?.ref ?? '');
  return [
    { op: 'size', tab, sizes },
    ...(source['!merges'] ?? [])
      .map((merge) => XLSX.utils.encode_range(merge))
      .filter((merge) => parseArea(merge))
      .map((range) => ({ op: 'merge' as const, tab, range })),
    ...(filter && filter.r2 > filter.r1
      ? [{ op: 'filter' as const, tab, range: areaName(filter) }]
      : []),
    ...(parts?.freeze ? [{ op: 'freeze' as const, tab, ...parts.freeze }] : []),
    ...(parts && !parts.gridlines ? [{ op: 'gridlines' as const, tab, on: false }] : []),
  ];
}
