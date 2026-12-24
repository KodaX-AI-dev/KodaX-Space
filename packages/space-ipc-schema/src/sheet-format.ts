// How a value looks in its cell, and what typed words mean. The codes are those of Excel, so a cell
// looks the same in the saved file. Days are counted as Excel counts them, from 1900 on.

/** What a formula can come to beside a value. One of each, so that they can be compared. */
export class SheetError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}
export const SHEET_ERRORS = {
  divide: new SheetError('#DIV/0!'),
  missing: new SheetError('#N/A'),
  name: new SheetError('#NAME?'),
  number: new SheetError('#NUM!'),
  ref: new SheetError('#REF!'),
  value: new SheetError('#VALUE!'),
  /** A formula that needs its own result. Excel has no code for it. */
  circle: new SheetError('#CIRC!'),
} as const;
export const errorOf = (code: string): SheetError =>
  Object.values(SHEET_ERRORS).find((error) => error.code === code) ?? SHEET_ERRORS.value;

export type SheetValue = string | number | boolean | null | SheetError;

// ---- days

const DAY = 86_400_000;
const START = Date.UTC(1899, 11, 30);
export const daySerial = (year: number, month: number, day: number): number => {
  // Two-digit years are taken as they are, not as 19xx.
  const date = new Date(Date.UTC(2000, month - 1, day));
  date.setUTCFullYear(year, month - 1, day);
  return Math.round((date.getTime() - START) / DAY);
};
export interface DayParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  /** 0 is Sunday. */
  readonly weekday: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}
export function dayParts(serial: number): DayParts {
  // A second is the smallest step a table shows.
  const date = new Date(START + Math.round(serial * 86_400) * 1000);
  // Excel has a day before the first, which is also that of an empty cell.
  const isNone = serial >= 0 && serial < 1;
  return {
    year: isNone ? 1900 : date.getUTCFullYear(),
    month: isNone ? 1 : date.getUTCMonth() + 1,
    day: isNone ? 0 : date.getUTCDate(),
    ...{ weekday: date.getUTCDay(), hour: date.getUTCHours() },
    ...{ minute: date.getUTCMinutes(), second: date.getUTCSeconds() },
  };
}
/** Now, as the clock on the wall says it. */
export const nowSerial = (now = new Date()): number =>
  daySerial(now.getFullYear(), now.getMonth() + 1, now.getDate()) +
  (now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds()) / 86_400;

// ---- codes

type Piece =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'digit' | 'date'; readonly text: string }
  | { readonly kind: 'point' | 'group' | 'percent' | 'value' | 'power' };

const COLORS: Readonly<Record<string, string>> = {
  ...{ RED: '#D13438', 红色: '#D13438', GREEN: '#1E7B4A', 绿色: '#1E7B4A' },
  ...{ BLUE: '#2458B8', 蓝色: '#2458B8', BLACK: '#1F2328', 黑色: '#1F2328' },
};
interface Section {
  readonly pieces: readonly Piece[];
  readonly color?: string;
  readonly isDate: boolean;
  /** The numbers it is for, as in "[>=100]". */
  readonly when?: { readonly sign: string; readonly than: number };
  /** The number is shown as it is: Excel would not take this, or it is not written here. */
  readonly odd?: 'wrong' | 'not here';
}

const DATE_CODE =
  /^(?:yyyy|yy|e|mmmm|mmm|mm|m|dddd|ddd|dd|d|aaaa|aaa|hh|h|ss|s|am\/pm|上午\/下午)/i;

function readSection(code: string): Section {
  const pieces: Piece[] = [];
  let [rest, color] = [code, undefined as string | undefined];
  let when: Section['when'];
  let odd: Section['odd'];
  let inWords = false;
  const text = (words: string, length = words.length): void => {
    if (words !== '') pieces.push({ kind: 'text', text: words });
    rest = rest.slice(length);
  };
  while (rest !== '') {
    const first = rest[0]!;
    if (first === '"') {
      const end = rest.indexOf('"', 1);
      if (end < 0) odd = 'wrong';
      text(rest.slice(1, end < 0 ? undefined : end), end < 0 ? rest.length : end + 1);
    } else if (first === '\\' || first === '!') text(rest.slice(1, 2), 2);
    else if (first === '_') text(' ', 2);
    else if (first === '*') rest = rest.slice(2);
    else if (first === '[') {
      const end = rest.indexOf(']');
      const inside = rest.slice(1, end < 0 ? undefined : end);
      if (COLORS[inside.toUpperCase()]) color = COLORS[inside.toUpperCase()];
      // "[$¥-804]" is a sign with the country it belongs to.
      const money = /^\$([^-\]]*)/.exec(inside)?.[1];
      if (money) pieces.push({ kind: 'text', text: money });
      if (/^(?:h+|m+|s+)$/i.test(inside))
        pieces.push({ kind: 'date', text: `[${inside[0]!.toLowerCase()}]` });
      const test = /^(<=|>=|<>|=|<|>)(-?[\d.]+)$/.exec(inside);
      if (test) when = { sign: test[1]!, than: Number(test[2]) };
      // Numbers in Chinese words are not written here.
      if (/^DBNum/i.test(inside)) inWords = true;
      rest = end < 0 ? '' : rest.slice(end + 1);
    } else if (/^(?:general|G\/通用格式)/i.test(rest)) {
      pieces.push({ kind: 'value' });
      rest = rest.replace(/^(?:general|G\/通用格式)/i, '');
    } else if (/^E[-+]0/i.test(rest) && pieces.some((piece) => piece.kind === 'digit')) {
      pieces.push({ kind: 'power' });
      rest = rest.replace(/^E[-+]0+/i, '');
    } else if (first === '@') {
      pieces.push({ kind: 'value' });
      rest = rest.slice(1);
    } else if ('0#?'.includes(first)) {
      pieces.push({ kind: 'digit', text: first });
      rest = rest.slice(1);
    } else if (first === '.' || first === ',' || first === '%') {
      const kind = first === '.' ? 'point' : first === ',' ? 'group' : 'percent';
      pieces.push({ kind });
      rest = rest.slice(1);
    } else {
      const date = DATE_CODE.exec(rest)?.[0];
      if (date) {
        pieces.push({ kind: 'date', text: date.toLowerCase() });
        rest = rest.slice(date.length);
      } else {
        // Letters stand in quotes, and a number as a fraction is not written here.
        if (/[a-z]/i.test(first)) odd = 'wrong';
        else if (/^\/ ?[?#\d]/.test(rest)) odd ??= 'not here';
        text(first);
      }
    }
  }
  if (inWords && pieces.length === 0) pieces.push({ kind: 'value' });
  const isDate = !odd && pieces.some((piece) => piece.kind === 'date');
  return {
    ...{ pieces, isDate, ...(color ? { color } : {}) },
    ...{ ...(when ? { when } : {}), ...(odd ? { odd } : {}) },
  };
}

const known = new Map<string, readonly Section[]>();
function sectionsOf(code: string): readonly Section[] {
  const found = known.get(code);
  if (found) return found;
  // A semicolon within quotes belongs to the words.
  const sections = (code.match(/(?:"[^"]*(?:"|$)|\\.|[^;"\\])+|(?<=;|^)(?=;|$)/g) ?? ['']).map(
    readSection,
  );
  if (known.size > 500) known.clear();
  known.set(code, sections);
  return sections;
}

/** Whether Excel would take it as a number format. */
export const isReadableFormat = (code: string): boolean =>
  sectionsOf(code).every(({ odd }) => odd !== 'wrong');
export const isDateFormat = (code: string | undefined): boolean =>
  code !== undefined && code !== '@' && sectionsOf(code)[0]!.isDate;

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const ENGLISH_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = [
  ...['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August'],
  ...['September', 'October', 'November', 'December'],
];
const two = (value: number): string => String(value).padStart(2, '0');

function dateText(serial: number, { pieces }: Section): string {
  const at = dayParts(serial);
  const half = pieces.some((piece) => piece.kind === 'date' && /\/|午/.test(piece.text));
  const hour = half ? at.hour % 12 || 12 : at.hour;
  /** "m" is a minute behind an hour or before a second, and a month anywhere else. */
  const isMinute = (index: number): boolean => {
    const near = (step: 1 | -1): string => {
      for (let i = index + step; pieces[i]; i += step) {
        const piece = pieces[i]!;
        if (piece.kind === 'date') return piece.text;
      }
      return '';
    };
    return /^\[?h/.test(near(-1)) || near(1).startsWith('s');
  };
  return pieces
    .map((piece, index) => {
      if (piece.kind === 'text') return piece.text;
      if (piece.kind === 'point') return '.';
      if (piece.kind === 'group') return ',';
      if (piece.kind !== 'date') return '';
      switch (piece.text) {
        case 'yyyy':
        case 'e':
          return String(at.year);
        case 'yy':
          return two(at.year % 100);
        case 'mmmm':
          return MONTHS[at.month - 1];
        case 'mmm':
          return MONTHS[at.month - 1]!.slice(0, 3);
        case 'mm':
          return two(isMinute(index) ? at.minute : at.month);
        case 'm':
          return isMinute(index) ? at.minute : at.month;
        case 'dddd':
          return ENGLISH_DAYS[at.weekday];
        case 'ddd':
          return ENGLISH_DAYS[at.weekday]!.slice(0, 3);
        case 'dd':
          return two(at.day);
        case 'd':
          return at.day;
        case 'aaaa':
          return `星期${WEEKDAYS[at.weekday]}`;
        case 'aaa':
          return WEEKDAYS[at.weekday];
        case '[h]':
          return Math.floor(serial * 24 + 1e-9);
        case '[m]':
          return Math.floor(serial * 1440 + 1e-9);
        case '[s]':
          return Math.round(serial * 86_400);
        case 'hh':
          return two(hour);
        case 'h':
          return hour;
        case 'ss':
          return two(at.second);
        case 's':
          return at.second;
        default:
          return piece.text.includes('午')
            ? at.hour < 12
              ? '上午'
              : '下午'
            : at.hour < 12
              ? 'AM'
              : 'PM';
      }
    })
    .join('');
}

/** Rounds as people do on paper: 1.005 becomes 1.01 although it is stored a little below. */
export function roundTo(value: number, digits: number): number {
  if (!Number.isFinite(value)) return value;
  const [size, power] = Math.abs(value).toExponential(14).split('e');
  const moved = Number(`${size}e${Number(power) + digits}`);
  const [whole, by] = Math.round(moved).toExponential().split('e');
  return Math.sign(value) * Number(`${whole}e${Number(by) - digits}`);
}

/** Fifteen digits, as many as Excel keeps when a number becomes part of some words. */
export const wholeNumber = (value: number): string =>
  String(Number(value.toPrecision(15))).replace('e', 'E');

/** At most eleven digits, as an ordinary cell shows a number. */
export function plainNumber(value: number): string {
  if (Number.isInteger(value) && Math.abs(value) < 1e15) return String(value);
  const size = Math.abs(value);
  if (size !== 0 && (size >= 1e15 || size < 1e-9))
    return value
      .toExponential(5)
      .replace(/\.?0+e/, 'E')
      .replace('e', 'E');
  const whole = String(Math.trunc(size)).length;
  return String(Number(value.toFixed(Math.max(0, Math.min(10, 11 - whole)))));
}

function numberText(value: number, { pieces }: Section): string {
  const point = pieces.findIndex((piece) => piece.kind === 'point');
  const whole = pieces.slice(0, point < 0 ? undefined : point);
  const part = point < 0 ? [] : pieces.slice(point + 1);
  const digits = pieces.flatMap((piece, at) => (piece.kind === 'digit' ? [at] : []));
  if (digits.length === 0)
    return pieces
      .map((piece) =>
        piece.kind === 'text'
          ? piece.text
          : piece.kind === 'value'
            ? plainNumber(value)
            : piece.kind === 'percent'
              ? '%'
              : '',
      )
      .join('');
  if (pieces.some((piece) => piece.kind === 'power')) {
    const places = part.filter((piece) => piece.kind === 'digit').length;
    const [size, power] = value.toExponential(places).split('e');
    return `${size}E${power![0]}${power!.slice(1).padStart(2, '0')}`;
  }
  // A comma behind the last digit takes three places away; one between them sets groups of three.
  const last = digits.at(-1)!;
  const commas = pieces.flatMap((piece, at) => (piece.kind === 'group' ? [at] : []));
  const scale = commas.filter((at) => at > last).length;
  const grouped = commas.some((at) => at > digits[0]! && at < last);
  const percent = pieces.filter((piece) => piece.kind === 'percent').length;
  const places = part.filter((piece) => piece.kind === 'digit').length;
  const shown = roundTo(Math.abs(value) * 100 ** percent * 1000 ** -scale, places);
  const [integer = '0', fraction = ''] = shown.toFixed(places).split('.');

  const slots = whole.filter((piece) => piece.kind === 'digit').length;
  let left = [...(integer === '0' ? '' : integer)];
  let [slot, written] = [slots, 0];
  const before: string[] = [];
  const put = (digit: string): void => {
    if (grouped && written > 0 && written % 3 === 0) before.unshift(',');
    before.unshift(digit);
    written += 1;
  };
  for (const piece of [...whole].reverse()) {
    if (piece.kind === 'digit') {
      slot -= 1;
      const digit = left.pop();
      if (digit !== undefined) put(digit);
      else if (piece.text === '0') put('0');
      // The first place takes all that is left.
      if (slot === 0) while (left.length > 0) put(left.pop()!);
    } else if (piece.kind === 'text') before.unshift(piece.text);
    else if (piece.kind === 'percent') before.unshift('%');
  }
  left = [];
  // Zeros at the end go where the code has a # for them.
  const wanted = part
    .filter((piece) => piece.kind === 'digit')
    .map((piece) => 'text' in piece && piece.text);
  let keep = fraction.length;
  while (keep > 0 && wanted[keep - 1] === '#' && fraction[keep - 1] === '0') keep -= 1;
  let place = 0;
  const after = part
    .map((piece) => {
      if (piece.kind === 'digit') return place++ < keep ? fraction[place - 1] : '';
      if (piece.kind === 'text') return piece.text;
      return piece.kind === 'percent' ? '%' : '';
    })
    .join('');
  return `${before.join('')}${point >= 0 && (keep > 0 || wanted.includes('0')) ? '.' : ''}${after}`;
}

export interface ShownValue {
  readonly text: string;
  readonly color?: string;
}

const PASSES: Readonly<Record<string, (value: number, than: number) => boolean>> = {
  ...{ '<': (value, than) => value < than, '<=': (value, than) => value <= than },
  ...{ '>': (value, than) => value > than, '>=': (value, than) => value >= than },
  ...{ '=': (value, than) => value === than, '<>': (value, than) => value !== than },
};
/** The part of a format a number is written with: the first that is for it, or the one for its sign. */
function sectionFor(value: number, sections: readonly Section[]): Section | undefined {
  if (sections.some(({ when }) => when))
    return sections.slice(0, 3).find(({ when }) => !when || PASSES[when.sign]!(value, when.than));
  return sections[value < 0 && sections[1] ? 1 : value === 0 && sections[2] ? 2 : 0];
}

/** A value as its cell shows it. */
export function formatValue(value: SheetValue, code?: string): ShownValue {
  if (value === null) return { text: '' };
  if (value instanceof SheetError) return { text: value.code };
  if (typeof value === 'boolean') return { text: value ? 'TRUE' : 'FALSE' };
  if (code === undefined || code === '' || code === '@')
    return { text: typeof value === 'number' ? plainNumber(value) : value };
  const sections = sectionsOf(code);
  if (typeof value === 'string') {
    const own = sections[3] ?? (sections.length === 1 && code.includes('@') ? sections[0] : null);
    if (!own) return { text: value };
    const text = own.pieces
      .map((piece) => (piece.kind === 'text' ? piece.text : piece.kind === 'value' ? value : ''))
      .join('');
    return { text, ...(own.color ? { color: own.color } : {}) };
  }
  const section = sectionFor(value, sections);
  if (!section || section.odd) return { text: plainNumber(value) };
  const color = section.color ? { color: section.color } : {};
  if (section.isDate)
    return value < 0 ? { text: plainNumber(value) } : { text: dateText(value, section), ...color };
  const text = numberText(Math.abs(value), section);
  // A section of its own for what is below zero says itself how that is shown.
  const { when } = section;
  const isOwn = when
    ? when.sign.startsWith('<') && when.than <= 0
    : section === sections[1] && !sections[0]!.when;
  const minus = value < 0 && !isOwn && /[1-9]/.test(text);
  return { text: minus ? `-${text}` : text, ...color };
}

// ---- typing

/** What a cell can be asked to show, by the names the agent and the menus use. */
export const SHEET_FORMATS = {
  text: '@',
  integer: '#,##0',
  number: '#,##0.00',
  percent: '0%',
  percent1: '0.0%',
  money: '¥#,##0.00',
  money0: '¥#,##0',
  dollar: '$#,##0.00',
  dollar0: '$#,##0',
  change: '+#,##0;-#,##0;0',
  wan: '0!.0,"万"',
  date: 'yyyy-mm-dd',
  day: 'm"月"d"日"',
  fullday: 'yyyy"年"m"月"d"日"',
  month: 'yyyy"年"m"月"',
  time: 'hh:mm',
  datetime: 'yyyy-mm-dd hh:mm',
} as const;
export type SheetFormatName = keyof typeof SHEET_FORMATS;

export interface TypedValue {
  readonly value: string | number | boolean | null;
  /** How it was written, so that the cell shows it the same way. */
  readonly format?: string;
}

const isDay = (year: number, month: number, day: number): boolean => {
  if (month < 1 || month > 12 || day < 1 || year < 1900 || year > 9999) return false;
  const at = dayParts(daySerial(year, month, day));
  return at.month === month && at.day === day;
};

function typedDay(text: string, year: number): TypedValue | null {
  const long = /^(\d{2,4})[:：]([0-5]\d)(?:[:：]([0-5]\d))?$/.exec(text);
  if (long && Number(long[1]) >= 24)
    return {
      value: (Number(long[1]) * 3600 + Number(long[2]) * 60 + Number(long[3] ?? 0)) / 86_400,
      format: long[3] ? '[h]:mm:ss' : '[h]:mm',
    };
  const time = /(?:^|[ T])(\d{1,2})[:：](\d{2})(?:[:：](\d{2}))?$/.exec(text);
  const clock =
    time && Number(time[1]) < 24 && Number(time[2]) < 60 && Number(time[3] ?? 0) < 60
      ? (Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3] ?? 0)) / 86_400
      : null;
  if (time && clock === null) return null;
  const day = time ? text.slice(0, time.index).trim() : text;
  if (day === '')
    return time ? { value: clock!, format: time[3] ? 'hh:mm:ss' : SHEET_FORMATS.time } : null;
  const forms: readonly (readonly [RegExp, string])[] = [
    [/^(\d{4})-(\d{1,2})-(\d{1,2})$/, SHEET_FORMATS.date],
    [/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/, 'yyyy/m/d'],
    [/^(\d{4})年(\d{1,2})月(\d{1,2})日$/, SHEET_FORMATS.fullday],
    [/^(\d{4})年(\d{1,2})月$/, SHEET_FORMATS.month],
    [/^(\d{1,2})月(\d{1,2})日$/, SHEET_FORMATS.day],
  ];
  for (const [form, format] of forms) {
    const found = form.exec(day)?.slice(1).map(Number);
    if (!found) continue;
    const [y, m, d] =
      format === SHEET_FORMATS.day
        ? [year, found[0]!, found[1]!]
        : [found[0]!, found[1]!, found[2] ?? 1];
    if (!isDay(y!, m!, d!)) return null;
    return {
      value: daySerial(y!, m!, d!) + (clock ?? 0),
      format: clock === null ? format : `${format} hh:mm`,
    };
  }
  return null;
}

/**
 * What typed words mean. A number that could not be read back the same is left as words: those that
 * begin with a zero, and those too long for a number, such as the number on an identity card.
 */
export function typedValue(typed: string, year = new Date().getFullYear()): TypedValue {
  const text = typed.trim();
  if (text === '') return { value: null };
  if (typed.startsWith("'")) return { value: typed.slice(1) };
  if (/^(?:true|false)$/i.test(text)) return { value: text.toLowerCase() === 'true' };
  // As in accounts; "(1)" alone counts something off.
  const owed = /^\(([¥￥$€£]?(?:\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+\.\d{2}))\)$/.exec(text)?.[1];
  if (owed) return typedValue(`-${owed}`);
  const number =
    /^([-+]?)([¥￥$€£]?)([-+]?)((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)(e[-+]?\d+)?\s*(%?)$/i.exec(
      text,
    );
  if (number) {
    const [, before, sign, behind, digits, power, percent] = number;
    const bare = digits!.replaceAll(',', '');
    const [whole = '', part] = bare.split('.');
    const isCode = (/^0\d/.test(whole) || whole.length > 15) && !sign && !percent;
    const size = Number(`${bare}${power ?? ''}`);
    if (!isCode && !(before && behind) && Number.isFinite(size)) {
      const value = (before === '-' || behind === '-' ? -size : size) / (percent ? 100 : 1);
      const places = part ? `.${'0'.repeat(part.length)}` : '';
      const group = digits!.includes(',') || sign ? '#,##0' : '0';
      if (percent) return { value: roundTo(value, 12), format: `0${places}%` };
      if (sign) return { value, format: `${sign === '￥' ? '¥' : sign}${group}${places}` };
      return digits!.includes(',') ? { value, format: `${group}${places}` } : { value };
    }
  }
  return typedDay(text, year) ?? { value: typed };
}

/** The number words stand for within a formula, where zeros in front make no difference. */
export function numberIn(words: string): number | null {
  const plain = words.trim().replaceAll(',', '');
  if (/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(plain)) return Number(plain);
  const { value } = typedValue(words.trim());
  return typeof value === 'number' ? value : null;
}

/** The same in a cell that shows its numbers a certain way: 5 is 5 % there, and 12/25 is a day. */
export function typedFor(typed: string, format: string | undefined): TypedValue {
  const found = typedValue(typed);
  if (format === undefined) return found;
  if (typeof found.value === 'number') {
    const isPlain = found.format === undefined && Math.abs(found.value) >= 1;
    return isPlain && format.includes('%') ? { value: roundTo(found.value / 100, 12) } : found;
  }
  const short = isDateFormat(format) && /^(\d{1,2})[-/.](\d{1,2})$/.exec(typed.trim());
  return (short && typedDay(`${short[1]}月${short[2]}日`, new Date().getFullYear())) || found;
}
