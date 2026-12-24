// The Markdown the agent writes documents in, and reads them back in. A small language of its own
// rather than a general parser: one line is one paragraph, and emphasis works next to Chinese
// punctuation, where the usual rules leave the asterisks standing.

import {
  docAlignSchema,
  docBlockSchema,
  docFeet,
  endsFoot,
  isWritten,
  MAX_DOC_COLUMNS,
  tidyRuns,
  plainWords,
  withFoot,
  type DocAlign,
  type DocBlock,
  type DocJoin,
  type DocLooks,
  type DocRun,
} from './docs.js';
import { docCells } from './doc-tables.js';

type WithoutId<Block> = Block extends unknown ? Omit<Block, 'id'> : never;
export type DocContent = WithoutId<DocBlock>;

export class DocMarkdownError extends Error {}

/** The colors to put behind words, by the names they have in Markdown: `==done=={green}`. */
export const DOC_MARKS = {
  ...{ yellow: '#FFF1A6', amber: '#FFD9A8', red: '#FBD0CC', pink: '#F7CFE4' },
  ...{ violet: '#DDD5FA', blue: '#CFE0FA', green: '#D3EDD0', gray: '#E6E8EB' },
} as const;
/** What a marker pen leaves, when no color is named. */
export const DOC_MARKER = DOC_MARKS.yellow;
const markName = (color: string): string | undefined =>
  Object.entries(DOC_MARKS).find(([, known]) => known === color)?.[0];

// ---- words

const PAIRS: readonly (readonly [open: string, close: string, looks: DocLooks])[] = [
  ['**', '**', { bold: true }],
  ['__', '__', { bold: true }],
  ['~~', '~~', { strike: true }],
  ['==', '==', { highlight: DOC_MARKER }],
  ['<u>', '</u>', { underline: true }],
  ['*', '*', { italic: true }],
  ['_', '_', { italic: true }],
];
const isLetter = (char: string | undefined): boolean =>
  char !== undefined && /[A-Za-z0-9]/.test(char);
const isSpace = (char: string | undefined): boolean => char === undefined || /\s/.test(char);
/** A backslash takes any sign literally, but stands for itself before a letter, as in a path. */
const isEscape = (text: string, at: number): boolean =>
  text[at] === '\\' && at + 1 < text.length && !/[\sA-Za-z0-9]/.test(text[at + 1]!);

function closeOf(text: string, from: number, open: string, close: string): number {
  for (let at = from; at < text.length; at += 1) {
    if (isEscape(text, at)) {
      at += 1;
      continue;
    }
    if (!text.startsWith(close, at) || at === from || isSpace(text[at - 1])) continue;
    if (open.startsWith('_') && isLetter(text[at + close.length])) continue;
    // `***both***` ends with the outer pair.
    if (open.startsWith('*') && text[at + close.length] === '*' && text[from] === '*') continue;
    if (open === '*' && text[at + 1] === '*') {
      at += 1;
      continue;
    }
    return at;
  }
  return -1;
}

/** Where the bracket that opened before `from` closes; one inside has to close first. */
function bracketEnd(text: string, from: number): number {
  for (let at = from, open = 1; at < text.length; at += 1) {
    if (isEscape(text, at)) at += 1;
    else if (text[at] === '[') open += 1;
    else if (text[at] === ']' && (open -= 1) === 0) return at;
  }
  return -1;
}

function wordsOf(text: string, looks: DocLooks): DocRun[] {
  let runs: DocRun[] = [];
  let plain = '';
  const flush = (): void => {
    if (plain !== '') runs.push({ ...looks, text: plain });
    plain = '';
  };
  for (let at = 0; at < text.length; ) {
    if (isEscape(text, at)) {
      plain += text[at + 1];
      at += 2;
      continue;
    }
    const line = /^<br\s*\/?>/i.exec(text.slice(at, at + 8));
    if (line) {
      plain += '\n';
      at += line[0].length;
      continue;
    }
    if (text[at] === '`') {
      const end = text.indexOf('`', at + 1);
      if (end > at + 1) {
        flush();
        runs.push({ ...looks, code: true, text: text.slice(at + 1, end) });
        at = end + 1;
        continue;
      }
    }
    const foot = text.startsWith('^[', at) ? bracketEnd(text, at + 2) : -1;
    const said = foot > 0 ? plainWords(wordsOf(text.slice(at + 2, foot), {})).trim() : '';
    if (said !== '' && (plain !== '' || runs.length > 0)) {
      flush();
      runs = withFoot(runs, said);
      at = foot + 1;
      continue;
    }
    const link = text[at] === '[' ? /^\[([^\]\n]+)\]\(([^()\s]+)\)/.exec(text.slice(at)) : null;
    if (link) {
      flush();
      runs.push(...wordsOf(link[1]!, { ...looks, link: link[2]! }));
      at += link[0].length;
      continue;
    }
    // A line to be filled in by hand: 甲方：________
    const blank = /^_{3,}(?![A-Za-z0-9_])/.exec(text.slice(at));
    if (blank) {
      plain += blank[0];
      at += blank[0].length;
      continue;
    }
    const pair = PAIRS.find(
      ([open]) =>
        text.startsWith(open, at) &&
        !isSpace(text[at + open.length]) &&
        // 5*3*2 and snake_case are no emphasis.
        !(/^[*_]/.test(open) && isLetter(text[at - 1]) && isLetter(text[at + open.length])),
    );
    const end = pair ? closeOf(text, at + pair[0].length, pair[0], pair[1]) : -1;
    if (pair && end > 0) {
      flush();
      const named = pair[0] === '==' ? /^\{([a-z]+)\}/.exec(text.slice(end + 2, end + 12)) : null;
      const color = named && DOC_MARKS[named[1] as keyof typeof DOC_MARKS];
      runs.push(
        ...wordsOf(text.slice(at + pair[0].length, end), {
          ...looks,
          ...(color ? { highlight: color } : pair[2]),
        }),
      );
      at = end + pair[1].length + (color ? named[0].length : 0);
      continue;
    }
    plain += text[at];
    at += 1;
  }
  flush();
  return runs;
}

export const parseDocWords = (text: string): DocRun[] => tidyRuns(wordsOf(text, {}));

const escaped = (text: string): string =>
  text
    .replace(/\\(?=[^\sA-Za-z0-9])/g, '\\\\')
    .replace(/[*`]/g, '\\$&')
    .replace(/_{3,}(?![A-Za-z0-9_])|(?<![A-Za-z0-9])_|_(?![A-Za-z0-9])/g, (found) =>
      found === '_' ? '\\_' : found,
    )
    .replace(/~~|==/g, '\\$&')
    .replace(/\[(?=[^\]\n]+\]\()/g, '\\[')
    .replace(/\^(?=\[)/g, '\\^')
    .replace(/<(?=\/?u>|br\s*\/?>)/gi, '\\<')
    .replace(/\n/g, '<br>');

function runMarkdown(run: DocRun): string {
  if (run.code) return `\`${run.text.replaceAll('`', "'")}\``;
  // Spaces stay outside, where they do not keep the marks from closing.
  const [, before = '', words = '', after = ''] = /^(\s*)([\s\S]*?)(\s*)$/.exec(run.text) ?? [];
  if (words === '') return escaped(run.text);
  let text = escaped(words);
  if (run.italic) text = `*${text}*`;
  if (run.strike) text = `~~${text}~~`;
  if (run.highlight) {
    const name = markName(run.highlight);
    text = `==${text}==${name && name !== 'yellow' ? `{${name}}` : ''}`;
  }
  if (run.underline) text = `<u>${text}</u>`;
  if (run.bold) text = `**${text}**`;
  if (run.link) text = `[${text}](${run.link.replace(/[()\s]/g, encodeURIComponent)})`;
  return `${escaped(before)}${text}${escaped(after)}`;
}
export const docWordsMarkdown = (runs: readonly DocRun[]): string => {
  // What Markdown cannot say, such as a color, is no reason to break the words apart.
  const said = tidyRuns(
    runs.map(({ color: _color, size: _size, face: _face, ...run }) =>
      run.highlight && !markName(run.highlight) ? { ...run, highlight: DOC_MARKER } : run,
    ),
  );
  // Up to each footnote the words are written as if it were not there.
  const parts: { runs: DocRun[]; foot: string }[] = [{ runs: [], foot: '' }];
  said.forEach(({ foot, ...run }, at) => {
    parts.at(-1)!.runs.push(run);
    if (!foot || !endsFoot(said, at)) return;
    // With the bracket that closes it, so that a backslash at the end is told from it.
    parts.at(-1)!.foot = escaped(`${foot}]`)
      .slice(0, -1)
      .replace(/\\.|[[\]]/g, (sign) => (sign[1] ? sign : `\\${sign}`));
    parts.push({ runs: [], foot: '' });
  });
  return parts
    .map(({ runs, foot }) => `${tidyRuns(runs).map(runMarkdown).join('')}${foot && `^[${foot}]`}`)
    .join('');
};

// ---- blocks

const TONES = { info: 'INFO', good: 'TIP', warn: 'WARNING' } as const;
const TONE_OF: Readonly<Record<string, keyof typeof TONES>> = {
  ...{ info: 'info', note: 'info', important: 'info' },
  ...{ tip: 'good', good: 'good', success: 'good' },
  ...{ warning: 'warn', warn: 'warn', caution: 'warn' },
};

const ITEM = /^(\s*)(?:([-*+•])|(\d{1,3})[.)、])\s*(?=\S)(.*)$/;
const isItem = (line: string): RegExpExecArray | null => {
  const found = ITEM.exec(line);
  // "3.5 million" and "**bold**" are words; only the Chinese comma needs no space behind it.
  return found && (/^\s*(?:[-*+•]|\d{1,3}[.)])\s/.test(line) || /^\s*\d{1,3}、/.test(line))
    ? found
    : null;
};
const isRow = (line: string): boolean => /^\s*\|.*\|\s*$/.test(line);
const isDivider = (line: string): boolean => /^\s*\|(?:\s*:?-{2,}:?\s*\|)+\s*$/.test(line);

/** The cells of a row; a bar behind a backslash belongs to the words. */
const cellsOf = (line: string): string[] =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replaceAll('\\|', '|'));

/** Stand in the places a joined cell covers, and say where its words are. */
const [TO_THE_LEFT, ABOVE] = ['<<', '^^'];
const COVERED: ReadonlySet<string> = new Set([TO_THE_LEFT, ABOVE]);

function joinsIn(cells: readonly (readonly string[])[]): DocJoin[] {
  const reach = (row: number, column: number): number => {
    let across = 1;
    while (cells[row]?.[column + across] === TO_THE_LEFT && column + across < MAX_DOC_COLUMNS)
      across += 1;
    return across;
  };
  return cells.flatMap((line, row) =>
    line.slice(0, MAX_DOC_COLUMNS).flatMap((text, column): DocJoin[] => {
      if (COVERED.has(text)) return [];
      const across = reach(row, column);
      let down = 1;
      while (cells[row + down]?.[column] === ABOVE && reach(row + down, column) >= across)
        down += 1;
      return down * across > 1 ? [{ row, column, down, across }] : [];
    }),
  );
}

function parseTable(lines: readonly string[]): DocContent {
  const divider = lines.length > 1 && isDivider(lines[1]!) ? lines[1]! : null;
  const body = lines.filter((line, at) => !(at === 1 && divider) && !isDivider(line));
  const cells = body.map(cellsOf);
  const across = Math.min(MAX_DOC_COLUMNS, Math.max(...cells.map((row) => row.length)));
  const aligns = divider
    ? cellsOf(divider).map(
        (cell): DocAlign =>
          cell.endsWith(':') ? (cell.startsWith(':') ? 'center' : 'right') : 'left',
      )
    : [];
  const joins = joinsIn(cells);
  return {
    type: 'table',
    rows: cells.map((row) =>
      Array.from({ length: across }, (_, column) =>
        parseDocWords(COVERED.has(row[column] ?? '') ? '' : (row[column] ?? '')),
      ),
    ),
    ...(joins.length > 0 ? { joins } : {}),
    ...(divider ? {} : { header: false as const }),
    ...(aligns.some((align) => align !== 'left') ? { aligns: aligns.slice(0, across) } : {}),
  };
}

function parseFence(kind: string, body: string): DocContent[] {
  if (kind !== 'chart') return [{ type: 'code', runs: body === '' ? [] : [{ text: body }] }];
  let given: unknown;
  try {
    given = JSON.parse(body);
  } catch {
    throw new DocMarkdownError('a ```chart block holds one JSON object');
  }
  const parsed = docBlockSchema.safeParse({ ...(given as object), type: 'chart', id: 'new' });
  if (!parsed.success || parsed.data.type !== 'chart') {
    const issue = parsed.error?.issues[0];
    throw new DocMarkdownError(`chart ${issue?.path.join('.')}: ${issue?.message}`);
  }
  const { id: _id, ...chart } = parsed.data;
  if (chart.series.some((series) => series.values.length !== chart.categories.length))
    throw new DocMarkdownError('chart: every series needs one value per category');
  return [chart];
}

/** A line about a line: `{center}`, `{right}`, `{small}`, or two of them. */
function parseParagraph(line: string): DocContent {
  const given = /^\{([a-z ]+)\}\s*/.exec(line);
  const words = given?.[1]!.split(/\s+/) ?? [];
  const known = words.every((word) => word === 'small' || docAlignSchema.safeParse(word).success);
  const align = docAlignSchema.safeParse(words.find((word) => word !== 'small'));
  return {
    type: 'text',
    runs: parseDocWords(given && known ? line.slice(given[0].length) : line.trim()),
    ...(known && words.includes('small') ? { small: true as const } : {}),
    ...(known && align.success ? { align: align.data } : {}),
  };
}

export function parseDocMarkdown(markdown: string): DocContent[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: DocContent[] = [];
  /** How far each open level of a list stands in. */
  let indents: number[] = [];
  /** Lines from here on for as long as they are of a kind. */
  const take = (from: number, same: (line: string) => boolean): string[] => {
    let to = from;
    while (to < lines.length && same(lines[to]!)) to += 1;
    return lines.slice(from, to);
  };
  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at]!;
    if (line.trim() === '') continue;
    const item = isItem(line);
    if (!item) indents = [];
    const fence = /^\s*(`{3,})\s*(\w*)/.exec(line);
    const heading = /^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/.exec(line);
    const image = /^!\[([^\]]*)\]\(([^)\s]+)\)(?:\{(\d{1,3})%\})?\s*$/.exec(line.trim());
    const special = /^\[\[\s*(toc|page ?break|pending)\s*(?::\s*(.*?))?\s*\]\]$/i.exec(line.trim());
    if (fence) {
      const body = take(at + 1, (next) => next.trim() !== fence[1]);
      blocks.push(...parseFence(fence[2]!.toLowerCase(), body.join('\n')));
      at += body.length + 1;
    } else if (heading) {
      const level = Math.min(3, heading[1]!.length - 1);
      blocks.push({ type: 'heading', level, runs: parseDocWords(heading[2]!) });
    } else if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) blocks.push({ type: 'rule' });
    else if (special) {
      const name = special[1]!.toLowerCase();
      blocks.push(
        name === 'toc'
          ? { type: 'toc' }
          : name === 'pending'
            ? { type: 'pending', about: special[2] ?? '' }
            : { type: 'break' },
      );
    } else if (image) {
      const width = Math.min(1, Math.max(0.1, Number(image[3] ?? 80) / 100));
      const caption = image[1]!.trim();
      blocks.push({ type: 'image', asset: image[2]!, width, ...(caption ? { caption } : {}) });
    } else if (isRow(line)) {
      const rows = take(at, isRow);
      blocks.push(parseTable(rows));
      at += rows.length - 1;
    } else if (/^\s*>/.test(line)) {
      const quoted = take(at, (next) => /^\s*>/.test(next));
      at += quoted.length - 1;
      const words = quoted.map((next) => next.replace(/^\s*>\s?/, ''));
      const tone = /^\[!(\w+)\]\s*/.exec(words[0]!);
      const said = [words[0]!.slice(tone?.[0].length ?? 0), ...words.slice(1)]
        .filter((next, place) => place > 0 || next !== '')
        .join('<br>');
      const runs = parseDocWords(said);
      const known = tone && TONE_OF[tone[1]!.toLowerCase()];
      blocks.push(tone ? { type: 'note', tone: known || 'info', runs } : { type: 'quote', runs });
    } else if (item) {
      const [, indent = '', dot, , rest = ''] = item;
      const wide = indent.replaceAll('\t', '    ').length;
      while (indents.length > 0 && indents.at(-1)! > wide) indents.pop();
      if (indents.at(-1) !== wide) indents.push(wide);
      const check = dot ? /^\[([ xX])\]\s+/.exec(rest) : null;
      blocks.push({
        type: 'item',
        list: check ? 'check' : dot ? 'bullet' : 'number',
        level: Math.min(4, indents.length - 1),
        ...(check && check[1] !== ' ' ? { checked: true as const } : {}),
        runs: parseDocWords(rest.slice(check?.[0].length ?? 0)),
      });
    } else blocks.push(parseParagraph(line));
  }
  return blocks;
}

/** Something at the start of a paragraph that would make it another kind of block. */
const guarded = (text: string): string =>
  isItem(text)
    ? text.replace(/^(\s*\d*)/, '$1\\')
    : /^(?:#{1,6}\s|>|\||!\[|\[\[|\{|```|([-_])(?:\s*\1){2,}\s*$)/.test(text)
      ? `\\${text}`
      : text;

function tableMarkdown(table: Extract<DocBlock, { type: 'table' }>): string {
  const { rows, header, aligns } = table;
  const joined = docCells(table);
  const cellAt = (runs: readonly DocRun[], row: number, column: number): string => {
    const cell = joined[row]![column]!;
    if (cell.column !== column) return TO_THE_LEFT!;
    if (cell.row !== row) return ABOVE!;
    const words = docWordsMarkdown(runs).replaceAll('|', '\\|');
    return COVERED.has(words) ? `\\${words}` : words;
  };
  const line = (cells: readonly string[]): string => `| ${cells.join(' | ')} |`;
  const cells = rows.map((row, at) => row.map((runs, column) => cellAt(runs, at, column)));
  if (header === false) return cells.map(line).join('\n');
  const divider = rows[0]!.map((_, column) => {
    const align = aligns?.[column];
    return align === 'center' ? ':---:' : align === 'right' ? '---:' : '---';
  });
  return [line(cells[0]!), line(divider), ...cells.slice(1).map(line)].join('\n');
}

/** One block as the agent would write it. `number` is its place in a numbered list. */
export function docBlockMarkdown(block: DocBlock, number = 1): string {
  if (block.type === 'code') {
    const text = plainWords(block.runs);
    // A longer fence than any in the text itself.
    const marks = Math.max(3, ...(text.match(/`{3,}/g) ?? []).map((found) => found.length + 1));
    return [`${'`'.repeat(marks)}`, text, `${'`'.repeat(marks)}`].join('\n');
  }
  if (isWritten(block)) {
    const words = docWordsMarkdown(block.runs);
    const inside = words.replaceAll('<br>', '\n> ');
    switch (block.type) {
      case 'heading':
        return `${'#'.repeat(block.level + 1)} ${words}`;
      case 'item': {
        const dot = block.list === 'number' ? `${number}.` : '-';
        const check = block.list === 'check' ? (block.checked ? ' [x]' : ' [ ]') : '';
        return `${'   '.repeat(block.level)}${dot}${check} ${words}`;
      }
      case 'quote':
        return `> ${inside}`;
      case 'note':
        return `> [!${TONES[block.tone]}] ${inside}`;
      case 'text': {
        const given = [block.small ? 'small' : '', block.align ?? ''].filter(Boolean).join(' ');
        return given ? `{${given}} ${words}` : guarded(words);
      }
    }
  }
  switch (block.type) {
    case 'table':
      return tableMarkdown(block);
    case 'chart': {
      const { id: _id, type: _type, ...chart } = block;
      return `\`\`\`chart\n${JSON.stringify(chart)}\n\`\`\``;
    }
    case 'image':
      return `![${block.caption ?? ''}](${block.asset}){${Math.round(block.width * 100)}%}`;
    case 'rule':
      return '---';
    case 'break':
      return '[[pagebreak]]';
    case 'toc':
      return '[[toc]]';
    case 'pending':
      return `[[pending: ${block.about}]]`;
  }
}

/** The number each item of a numbered list has, by block id. */
export function docNumbers(blocks: readonly DocBlock[]): ReadonlyMap<string, number> {
  const numbers = new Map<string, number>();
  let counts: number[] = [];
  for (const block of blocks) {
    if (block.type !== 'item') {
      counts = [];
      continue;
    }
    counts = counts.slice(0, block.level + 1);
    if (block.list !== 'number') {
      counts[block.level] = 0;
      continue;
    }
    counts[block.level] = (counts[block.level] ?? 0) + 1;
    numbers.set(block.id, counts[block.level]!);
  }
  return numbers;
}

/** A block in the Markdown any program reads; null for what only means something on a page. */
function plainMarkdown(block: DocBlock, number: number | undefined): string | null {
  switch (block.type) {
    case 'text':
      return plainWords(block.runs).trim() === '' ? null : guarded(docWordsMarkdown(block.runs));
    case 'note':
      return docBlockMarkdown({ ...block, type: 'quote' });
    case 'table':
      // Other programs do not know the signs for joined cells.
      if (block.header !== false) return tableMarkdown({ ...block, joins: undefined });
      // Without a first line of its own it would not be a table there.
      return tableMarkdown({
        ...block,
        ...{ header: undefined, joins: undefined },
        rows: [block.rows[0]!.map(() => []), ...block.rows],
      });
    case 'chart': {
      const { caption, categories, series } = block;
      const said = (text: string): DocRun[] => (text === '' ? [] : [{ text }]);
      const table = tableMarkdown({
        ...{ type: 'table', id: block.id, aligns: ['left', ...series.map(() => 'right' as const)] },
        rows: [
          [[], ...series.map(({ name }) => said(name))],
          ...categories.map((category, at) => [
            said(category),
            ...series.map(({ values }) => said(String(values[at] ?? ''))),
          ]),
        ],
      });
      return caption ? `${table}\n\n*${caption}*` : table;
    }
    case 'image':
      return block.caption ? `*${block.caption}*` : null;
    case 'break':
    case 'toc':
    case 'pending':
      return null;
    default:
      return docBlockMarkdown(block, number);
  }
}

/** A document as Markdown, for a file: footnotes are numbers there, and are written at the end. */
export function docMarkdown(blocks: readonly DocBlock[]): string {
  const numbers = docNumbers(blocks);
  const feet = docFeet(blocks);
  let last = 0;
  // Stands for the number until the words around it are written, and is no sign anyone types.
  const unmarked = (runs: readonly DocRun[]): DocRun[] =>
    tidyRuns(
      runs.map(({ highlight: _highlight, foot, ...run }, at) => {
        if (foot && endsFoot(runs, at)) last += 1;
        return foot && endsFoot(runs, at) ? { ...run, foot: `\uE000${last}` } : run;
      }),
    );
  const text = blocks
    .flatMap((given) => {
      const block: DocBlock = isWritten(given)
        ? { ...given, runs: unmarked(given.runs) }
        : given.type === 'table'
          ? { ...given, rows: given.rows.map((row) => row.map(unmarked)) }
          : given;
      const text = plainMarkdown(block, numbers.get(block.id));
      return text === null ? [] : [{ text, item: block.type === 'item' }];
    })
    .map(({ text, item }, at, all) => `${text}${item && all[at + 1]?.item ? '\n' : '\n\n'}`)
    .join('')
    .replace(/\^\[\uE000(\d+)\]/g, '[^$1]')
    .trimEnd();
  const notes = feet.map((foot, at) => `[^${at + 1}]: ${docWordsMarkdown([{ text: foot.text }])}`);
  return `${[text, ...(notes.length > 0 ? [notes.join('\n')] : [])].join('\n\n')}\n`;
}
