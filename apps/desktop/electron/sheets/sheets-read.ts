// Reads a table the user has: Excel, WPS or CSV. What is in the cells, the formulas and the looks
// that matter come along; the file itself is never written to.

import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import {
  applySheetChanges,
  areaName,
  DEFAULT_SHEET_STYLE,
  freeName,
  isDateFormat,
  isSheetFunction,
  formulaTokens,
  MAX_SHEET_CELLS,
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  parseArea,
  parseCell,
  parseFormula,
  SHEET_SIDES,
  SheetChangeError,
  SheetFormulaError,
  typedValue,
  type LooseCell,
  type SheetBook,
  type SheetChange,
  type SheetLook,
} from '@kodax-space/space-ipc-schema';
import { validateOfficeZip } from '../artifact/office-zip-guard.js';

export const TABLE_FILE = /\.(?:xlsx|xlsm|xls|csv|tsv)$/i;
export const MAX_TABLE_FILE_BYTES = 10 * 1024 * 1024;

export class SheetReadError extends Error {}

export interface ReadTables {
  readonly book: SheetBook;
  /** What could not be taken along, for the user to know. */
  readonly notes: readonly string[];
}

// ---- how the cells look, from the parts of the file that say so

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
    return {
      ...fonts[Number(attribute(own, 'fontId') ?? 0)],
      ...(fill && fill !== '#FFFFFF' ? { fill } : {}),
      ...(edges ? { edges } : {}),
      ...(align === 'left' || align === 'center' || align === 'right' ? { align } : {}),
      ...(valign === 'top' ? { valign } : {}),
      ...(attribute(place, 'wrapText') === '1' ? { wrap: true as const } : {}),
    };
  });
}

interface SheetParts {
  /** The number of a look by the name of its cell. */
  readonly places: ReadonlyMap<string, number>;
  readonly freeze?: { readonly rows: number; readonly columns: number };
  readonly gridlines: boolean;
}
interface Dressed {
  readonly looks: readonly SheetLook[];
  readonly parts: ReadonlyMap<string, SheetParts>;
  readonly charts: number;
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
    const places = new Map<string, number>();
    for (const [, cell] of sheet.matchAll(/<c\s([^>]*?)\/?>/g)) {
      const look = Number(attribute(cell!, 's') ?? 0);
      if (look > 0) places.set(attribute(cell!, 'r') ?? '', look);
    }
    parts.set(attribute(tag, 'name') ?? '', {
      places,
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
  return { looks, parts, charts };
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

interface Counts {
  unknown: number;
}
function looseCell(
  cell: XLSX.CellObject,
  look: SheetLook,
  tabs: ReadonlySet<string>,
  counts: Counts,
  shift: number,
): LooseCell | null {
  const format = formatOf(cell.z);
  const dressed: SheetLook = { ...look, ...(format ? { format } : {}) };
  const { edges, ...own } = dressed;
  const looks = { look: { ...own, ...(edges ? { edges } : {}) } };
  if (typeof cell.f === 'string') {
    const formula = cell.f.replace(/_xl(?:fn|ws)\./g, '');
    if (isKnown(formula, tabs)) return { f: formula, ...looks };
    // Its result stays; a formula that cannot be worked out here would only show an error.
    counts.unknown += 1;
  }
  if (cell.t === 'e' || cell.v === undefined || cell.v === null || cell.v === '')
    return Object.keys(looks.look).length > 0 ? { ...looks } : null;
  if (typeof cell.v === 'number')
    return { v: cell.v + (shift && isDateFormat(format) ? shift : 0), ...looks };
  if (typeof cell.v === 'boolean') return { v: cell.v, ...looks };
  return { v: String(cell.v), ...looks };
}

function decoded(bytes: Buffer): string {
  // Excel and WPS in China save CSV in the national coding rather than in UTF-8.
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('gb18030').decode(bytes);
  }
}

/** Reads CSV as a person would type it in, so that long numbers and leading zeros stay whole. */
function readCsv(bytes: Buffer): (LooseCell | null)[][] {
  const text = decoded(bytes).replace(/^\ufeff/, '');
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
  return rows.map((row) =>
    row.map((words) => {
      const { value, format } = typedValue(words);
      if (value === null) return null;
      return { v: value, ...(format ? { look: { format } } : {}) };
    }),
  );
}

const tooLarge = (cells: number): never => {
  throw new SheetReadError(
    `the file has ${cells} cells and at most ${MAX_SHEET_CELLS} fit; ask the user for a smaller part of it`,
  );
};

/** What a file holds, as a workbook of its own. */
export async function readTables(name: string, bytes: Buffer, title: string): Promise<ReadTables> {
  const start: SheetBook = {
    ...{ version: 1, title, style: DEFAULT_SHEET_STYLE, looks: [{}] },
    tabs: [{ id: 's1', name: 'Sheet1', shape: 0, cells: [] }],
  };
  if (/\.(?:csv|tsv)$/i.test(name)) {
    const cells = readCsv(bytes);
    const count = cells.reduce((sum, row) => sum + row.length, 0);
    if (count > MAX_SHEET_CELLS || cells.length > MAX_SHEET_ROWS) tooLarge(count);
    const called = freeName({ ...start, tabs: [] }, name.replace(/^.*[\\/]|\.\w+$/g, ''));
    return {
      book: applySheetChanges(start, [
        { op: 'rename_tab', tab: 's1', name: called },
        { op: 'put', tab: 's1', at: 'A1', cells },
        { op: 'size', tab: 's1', sizes: { 'A:Z': null } },
      ]),
      notes: [],
    };
  }
  const isZip = bytes.subarray(0, 2).toString('latin1') === 'PK';
  if (isZip) await validateOfficeZip(bytes, 'xl/workbook.xml');
  const read = XLSX.read(bytes, {
    cellFormula: true,
    cellNF: true,
    cellStyles: true,
    cellText: false,
  });
  const dressed: Dressed = isZip
    ? await readLooks(bytes)
    : { looks: [], parts: new Map(), charts: 0 };
  const hidden = new Set(
    read.Workbook?.Sheets?.filter((sheet) => sheet.Hidden).map((sheet) => sheet.name),
  );
  // Excel for Mac once counted days from 1904.
  const shift = read.Workbook?.WBProps?.date1904 ? 1462 : 0;
  const names = read.SheetNames.filter((sheet) => read.Sheets[sheet]?.['!ref']);
  if (names.length === 0)
    throw new SheetReadError('there is no table with something in it in this file');
  const tabs = new Set(names.map((sheet) => sheet.toLowerCase()));
  const counts: Counts = { unknown: 0 };
  let [book, total, dropped] = [start, 0, 0];
  names.forEach((sheet, at) => {
    const source = read.Sheets[sheet]!;
    const range = XLSX.utils.decode_range(source['!ref']!);
    const [rows, columns] = [
      Math.min(range.e.r + 1, MAX_SHEET_ROWS + 1),
      Math.min(range.e.c + 1, MAX_SHEET_COLUMNS),
    ];
    if (range.e.c + 1 > MAX_SHEET_COLUMNS) dropped += 1;
    const parts = dressed.parts.get(sheet);
    const cells: (LooseCell | null)[][] = [];
    let last = -1;
    for (let r = 0; r < rows; r += 1) {
      const row: (LooseCell | null)[] = [];
      for (let c = 0; c < columns; c += 1) {
        const key = XLSX.utils.encode_cell({ r, c });
        const cell = source[key] as XLSX.CellObject | undefined;
        const look = dressed.looks[parts?.places.get(key) ?? -1] ?? {};
        row.push(cell ? looseCell(cell, look, tabs, counts, shift) : null);
      }
      while (row.length > 0 && row.at(-1) === null) row.pop();
      if (row.length > 0) last = r;
      cells.push(row);
      total += row.length;
    }
    cells.length = last + 1;
    if (last >= MAX_SHEET_ROWS || total > MAX_SHEET_CELLS) tooLarge(total);
    const id = `s${at + 1}`;
    const merges = (source['!merges'] ?? []).map((merge) => XLSX.utils.encode_range(merge));
    const sizes = Object.fromEntries([
      ...(source['!cols'] ?? []).flatMap((column, c) =>
        column && c < columns
          ? [[XLSX.utils.encode_col(c), column.hidden ? 0 : Math.round(column.wpx ?? 88)]]
          : [],
      ),
      ...(source['!rows'] ?? []).flatMap((row, r) =>
        row?.hidden && r <= last ? [[String(r + 1), 0]] : [],
      ),
    ]) as Record<string, number>;
    const filter = source['!autofilter']?.ref;
    const changes: SheetChange[] = [
      ...(at === 0
        ? [{ op: 'rename_tab' as const, tab: 's1', name: sheet }]
        : [{ op: 'add_tab' as const, name: sheet }]),
      { op: 'put', tab: id, at: 'A1', cells },
      { op: 'size', tab: id, sizes },
      ...merges
        .filter((merge) => parseArea(merge) && parseCell(merge.split(':')[0]!))
        .map((merge) => ({ op: 'merge' as const, tab: id, range: merge })),
      ...(filter && parseArea(filter) && filter.includes(':')
        ? [{ op: 'filter' as const, tab: id, range: areaName(parseArea(filter)!) }]
        : []),
      ...(parts?.freeze ? [{ op: 'freeze' as const, tab: id, ...parts.freeze }] : []),
      ...(parts && !parts.gridlines ? [{ op: 'gridlines' as const, tab: id, on: false }] : []),
    ];
    try {
      book = applySheetChanges(book, changes);
    } catch (error) {
      if (error instanceof SheetChangeError) throw new SheetReadError(error.message);
      throw error;
    }
  });
  const notes = [
    ...(counts.unknown > 0
      ? [
          `${counts.unknown} formulas use something that cannot be worked out here; their last results were kept as plain values`,
        ]
      : []),
    ...(dressed.charts > 0
      ? [`${dressed.charts} charts were not taken along; make the ones that matter anew`]
      : []),
    ...(dropped > 0
      ? [
          `${dropped} tables are wider than ${MAX_SHEET_COLUMNS} columns; the rest of their columns was left out`,
        ]
      : []),
    ...(hidden.size > 0 ? [`hidden in the file and shown here: ${[...hidden].join(', ')}`] : []),
  ];
  return { book, notes };
}
