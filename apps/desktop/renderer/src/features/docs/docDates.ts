// Dates in the text are plain words. One that is written out in full is recognised, so that a press
// on it opens the calendar, and another day is written the way the first one was.

export interface DocDate {
  readonly start: number;
  readonly length: number;
  readonly day: Date;
  readonly write: (day: Date) => string;
}

const MONTHS = [
  ...['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September'],
  ...['October', 'November', 'December'],
];
const two = (value: number): string => String(value).padStart(2, '0');

const FULL = /(\d{4})( ?)年\2(\d{1,2})\2月\2(\d{1,2})\2日/g;
const NUMBERS = /(?<![\d./-])(\d{4})([-/.])(\d{1,2})\2(\d{1,2})(?![\d./-])/g;
const ENGLISH = new RegExp(`\\b(${MONTHS.join('|')}) (\\d{1,2}), (\\d{4})\\b`, 'g');

export const fullDate = (day: Date, chinese: boolean): string =>
  chinese
    ? `${day.getFullYear()} 年 ${day.getMonth() + 1} 月 ${day.getDate()} 日`
    : `${MONTHS[day.getMonth()]} ${day.getDate()}, ${day.getFullYear()}`;

/** Null for a day there is not, such as the 31st of June. */
function dayOf(year: number, month: number, date: number): Date | null {
  const day = new Date(year, month - 1, date);
  return day.getMonth() === month - 1 && day.getDate() === date ? day : null;
}

function* datesIn(text: string): Generator<DocDate> {
  const found = (
    { index: start, 0: { length } }: RegExpExecArray,
    day: Date | null,
    write: DocDate['write'],
  ): DocDate[] => (day ? [{ start, length, day, write }] : []);
  for (const match of text.matchAll(FULL)) {
    const [, year, gap, month, date] = match;
    yield* found(match, dayOf(Number(year), Number(month), Number(date)), (day) =>
      gap ? fullDate(day, true) : fullDate(day, true).replaceAll(' ', ''),
    );
  }
  for (const match of text.matchAll(NUMBERS)) {
    const [, year, sign, month, date] = match;
    const padded = month!.length === 2 && date!.length === 2;
    yield* found(match, dayOf(Number(year), Number(month), Number(date)), (day) =>
      [day.getFullYear(), day.getMonth() + 1, day.getDate()]
        .map((part) => (padded ? two(part) : String(part)))
        .join(sign),
    );
  }
  for (const match of text.matchAll(ENGLISH)) {
    const [, month, date, year] = match;
    yield* found(match, dayOf(Number(year), MONTHS.indexOf(month!) + 1, Number(date)), (day) =>
      fullDate(day, false),
    );
  }
}

/** The date that has this place in it. */
export const dateAt = (text: string, at: number): DocDate | null =>
  [...datesIn(text)].find(({ start, length }) => at > start && at < start + length) ?? null;

/** Six weeks around a month, from the first day of a week on. */
export function weeksOf(month: Date, firstDay: 0 | 1): readonly Date[] {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const before = (first.getDay() - firstDay + 7) % 7;
  return Array.from(
    { length: 42 },
    (_, at) => new Date(first.getFullYear(), first.getMonth(), 1 - before + at),
  );
}
export const isSameDay = (a: Date, b: Date): boolean => a.toDateString() === b.toDateString();
