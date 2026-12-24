// Turns page content written by the agent into positioned elements.
//
// The agent decides what a page says; this file decides where it goes and how large it is, so
// pages stay aligned and a style change never needs a new layout.

import {
  SLIDE_HEIGHT,
  SLIDE_WIDTH,
  type SlideColor,
  type SlideElement,
  type SlidePage,
  type SlidePictureId,
} from './slides.js';
import type { SlideContent } from './slide-content.js';
import { builtInPicture } from './slide-pictures.js';
import { slideStyle, SLIDE_SIDE, SLIDE_STYLES, type SlideOpening } from './slide-styles.js';

const LEFT = 80;
const WIDTH = 1120;
const BODY_TOP = 232;
const BODY_BOTTOM = 628;
const LINE_HEIGHT = 1.3;
/** How far the words of a list stand in from its dots, in heights of the letters. */
export const LIST_INDENT = 1.05;

function charWidth(char: string): number {
  const code = char.codePointAt(0) ?? 0;
  if (code > 0x2e7f) return 1;
  if (char === ' ') return 0.3;
  if (/[0-9A-Z%]/.test(char)) return 0.64;
  return 0.54;
}

export const textWidth = (text: string): number =>
  [...text].reduce((sum, char) => sum + charWidth(char), 0);

/**
 * Estimated width of each line, in units of the font size. Chinese breaks anywhere, a Latin word
 * moves to the next line whole, and one longer than a line is broken.
 */
function lineWidths(text: string, size: number, width: number): number[] {
  const room = width / size;
  return text.split('\n').flatMap((paragraph) => {
    const lines = [0];
    for (const token of paragraph.match(/[\u2e80-\uffff]|[^\s\u2e80-\uffff]+|\s+/g) ?? []) {
      const units = textWidth(token);
      const used = lines.at(-1)!;
      if (used + units <= room) lines[lines.length - 1] = used + units;
      else if (/^\s/.test(token)) lines.push(0);
      else {
        if (used > 0) lines.push(0);
        for (let left = units; left > 0; left -= room) {
          lines[lines.length - 1] = Math.min(left, room);
          if (left > room) lines.push(0);
        }
      }
    }
    return lines;
  });
}

/** Estimated number of lines `text` takes at `size` in a box `width` wide. */
export function estimateLines(text: string, size: number, width: number): number {
  return lineWidths(text, size, width).length;
}

function fits(text: string, size: number, width: number, height: number): boolean {
  return estimateLines(text, size, width) * size * LINE_HEIGHT <= height;
}

/** Largest size from `size` down to `min` at which the text fits its box. */
export function fitTextSize(
  text: string,
  size: number,
  min: number,
  width: number,
  height: number,
): number {
  let current = size;
  while (current > min && !fits(text, current, width, height)) current -= 2;
  return Math.max(min, current);
}

/** Room a text takes in its box, going by its largest words. */
export function textHeight(element: TextElement): number {
  const { text, w, marks = [] } = element;
  const size = Math.max(element.size, ...marks.map((mark) => mark.size ?? 0));
  const width = element.list ? w - size * LIST_INDENT : w;
  return Math.ceil(estimateLines(text, size, width) * size * (element.leading ?? LINE_HEIGHT));
}

/** The place an element really takes: a text box is often much wider than its words. */
export function seenBox(element: SlideElement): { x: number; y: number; w: number; h: number } {
  const { x, y, w, h } = element;
  if (element.type !== 'text' || element.fill || element.border) return { x, y, w, h };
  const widest = Math.max(...lineWidths(element.text, element.size, w)) * element.size;
  const width = Math.min(w, widest * 1.08);
  const left = { left: 0, justify: 0, center: (w - width) / 2, right: w - width }[element.align];
  return { x: x + left, y, w: width, h: Math.min(h, textHeight(element)) };
}

/**
 * A large title: how big, and how tall its lines come out. It gets smaller when that keeps the
 * last word off a line of its own. The heavier typefaces set Latin letters wider than the estimate.
 */
function fitTitle(
  text: string,
  size: number,
  min: number,
  boxWidth: number,
  height: number,
): { size: number; h: number } {
  const width = /[a-z]/i.test(text) ? boxWidth * 0.86 : boxWidth;
  const largest = fitTextSize(text, size, min, width, height);
  let chosen = largest;
  for (let current = largest; current >= Math.max(min, largest * 0.72); current -= 2) {
    const lines = lineWidths(text, current, width);
    if (lines.length > 1 && (lines.at(-1)! * current) / width < 0.4) continue;
    chosen = current;
    break;
  }
  return { size: chosen, h: Math.round(estimateLines(text, chosen, width) * chosen * LINE_HEIGHT) };
}

interface TextOptions {
  readonly size: number;
  readonly min?: number;
  readonly color?: SlideColor;
  readonly bold?: boolean;
  readonly align?: 'left' | 'center' | 'right';
  readonly heading?: boolean;
  readonly more?: Partial<
    Pick<TextElement, 'italic' | 'spacing' | 'valign' | 'fill' | 'shape' | 'list'>
  >;
}
type TextElement = Extract<SlideElement, { type: 'text' }>;

export function textElement(
  id: string,
  text: string,
  box: { x: number; y: number; w: number; h: number },
  options: TextOptions,
): TextElement {
  return {
    type: 'text',
    id,
    ...box,
    text,
    size: fitTextSize(
      text,
      options.size,
      options.min ?? 18,
      options.more?.list ? box.w - options.size * LIST_INDENT : box.w,
      box.h,
    ),
    bold: options.bold ?? false,
    color: options.color ?? 'ink',
    align: options.align ?? 'left',
    font: options.heading ? 'heading' : 'body',
    ...options.more,
  };
}

/** The same size for all of a kind: the one that needs the smallest decides. */
const evenSize = (
  texts: readonly string[],
  size: number,
  min: number,
  width: number,
  height: number,
): number => Math.min(...texts.map((text) => fitTextSize(text, size, min, width, height)));

const rule = (id: string, x: number, y: number, w: number): SlideElement => ({
  type: 'rect',
  id,
  x,
  y,
  w,
  h: 1.5,
  fill: 'line',
});

/** A number with its unit, or whatever comes after it, small beside it: "50 mg", "2,760 万". */
function measured(element: TextElement): TextElement {
  const [, number] = /^([^\p{L}\s]+)\s\p{L}/u.exec(element.text) ?? [];
  if (number === undefined) return element;
  const size = Math.round(element.size * (element.size > 80 ? 0.42 : 0.5));
  return { ...element, marks: [{ start: number.length, end: element.text.length, size }] };
}

/** Where rows of this height begin so that the last one ends at the foot of the page. */
const risingTop = (step: number, count: number): number =>
  Math.max(BODY_TOP, Math.round(BODY_BOTTOM - step * count));

/** A thicker line, for the one of several that matters most. */
const over = (id: string, x: number, y: number, w: number, marked: boolean): SlideElement =>
  marked ? { type: 'rect', id, x, y: y - 1, w, h: 4, fill: 'main' } : rule(id, x, y, w);

/** Small, quiet words over a title or a column. */
const label = (
  id: string,
  text: string,
  box: { x: number; y: number; w: number },
  options: { readonly size?: number; readonly color?: SlideColor } = {},
): SlideElement =>
  textElement(
    id,
    text,
    { ...box, h: 26 },
    { size: options.size ?? 17, min: 11, color: options.color ?? 'muted' },
  );

/** The title of a page with something below it, and the small label above. */
function heading({ title, eyebrow }: { title: string; eyebrow?: string }): SlideElement[] {
  return [
    ...(eyebrow === undefined ? [] : [label('eyebrow', eyebrow, { x: LEFT, y: 56, w: WIDTH })]),
    textElement(
      'title',
      title,
      { x: LEFT, y: eyebrow === undefined ? 64 : 84, w: 1000, h: 116 },
      { size: 44, min: 28, heading: true },
    ),
  ];
}

const sourceLine = (text: string | undefined): SlideElement[] =>
  text === undefined
    ? []
    : [
        textElement(
          'source',
          text,
          { x: LEFT, y: 662, w: 760, h: 24 },
          { size: 14, min: 11, color: 'muted' },
        ),
      ];

const bulleted = (items: readonly string[]): string => items.join('\n');
const BULLETS = { list: 'bullet' } as const;

/** A company mark at the top left of the cover, or at the foot when a picture is up there. */
export function slideLogoElement(asset: SlidePictureId, styleId: string): SlideElement {
  const { from, pictures } = slideStyle(styleId).opening.cover;
  const high = from === 'top' && pictures.length > 0;
  return {
    ...{ type: 'image', id: 'logo', x: LEFT, y: high ? 632 : 56, w: 180, h: 48 },
    asset,
    fit: 'contain',
  };
}

type Opening = Extract<SlideContent, { layout: 'cover' | 'section' | 'closing' }>;

/** The pictures of an opening page, with one of the user's own in the place of the main one. */
function openingPictures(plan: SlideOpening, own: SlidePictureId | undefined): SlideElement[] {
  const named = (at: number): string => (at === 0 ? 'picture' : `picture-${at + 1}`);
  if (own === undefined)
    return plan.pictures.map((item, at) => ({
      type: 'image',
      id: named(at),
      ...item,
      fit: 'cover',
    }));
  const [main] = plan.pictures;
  // Words stand on a whole-page picture only when it was made for that.
  const whole = main?.w === SLIDE_WIDTH && main.h === SLIDE_HEIGHT;
  const { x, y, w, h } = !main || (whole && !builtInPicture(own)?.open) ? SLIDE_SIDE : main;
  return [{ type: 'image', id: named(0), x, y, w, h, asset: own, fit: 'cover' }];
}

function opening(
  content: Opening,
  styleId: string,
  own = content.layout === 'cover' ? content.image : undefined,
): SlideElement[] {
  // A last page that asks for nothing ends the deck the way it began.
  const last = content.layout === 'closing' && content.actions === undefined;
  const plan = slideStyle(styleId).opening[last ? 'cover' : content.layout];
  const pictures = openingPictures(plan, own);
  const actions = content.layout === 'closing' ? content.actions : undefined;
  const { eyebrow, subtitle } = content;
  const meta = content.layout === 'cover' ? content.meta : undefined;
  // Words keep clear of a picture that is not behind them.
  const side = pictures.find((item) => item.x > plan.words.x && item.h > SLIDE_HEIGHT / 2);
  const width = Math.min(plan.words.w, (side?.x ?? SLIDE_WIDTH) - plan.words.x - 40);
  const { size, h } = fitTitle(
    content.title,
    plan.size,
    30,
    width,
    plan.words.h ?? plan.size * 2.8,
  );
  const above = eyebrow === undefined || plan.label ? 0 : 38;
  const below = subtitle === undefined ? 0 : 14 + 74;
  const top =
    plan.from === 'top'
      ? plan.words.y + above
      : plan.from === 'middle'
        ? Math.round(plan.words.y - (h + below - above) / 2)
        : plan.words.y - h - below;
  return [
    ...pictures,
    ...(eyebrow === undefined
      ? []
      : [
          label(
            'eyebrow',
            eyebrow,
            { x: plan.words.x, y: top - 38, w: width, ...plan.label },
            { size: 19 },
          ),
        ]),
    {
      ...textElement(
        'title',
        content.title,
        { x: plan.words.x, y: top, w: width, h },
        { size, heading: true },
      ),
      size,
    },
    ...(subtitle === undefined
      ? []
      : [
          textElement(
            'subtitle',
            subtitle,
            { x: plan.words.x, y: top + h + 14, w: Math.min(width, 620), h: 74 },
            { size: 26, min: 16, color: 'muted' },
          ),
        ]),
    ...(meta === undefined
      ? []
      : [
          textElement(
            'meta',
            meta,
            { x: plan.meta.x, y: plan.meta.y, w: 560, h: 26 },
            { size: 17, min: 12, color: 'muted', align: plan.meta.right ? 'right' : 'left' },
          ),
        ]),
    ...(actions === undefined ? [] : nextSteps(actions)),
  ];
}

function nextSteps(
  actions: readonly { when: string; what: string; who?: string }[],
): SlideElement[] {
  const gap = 40;
  const w = Math.floor((WIDTH - gap * 2) / 3);
  const size = evenSize(
    actions.map((action) => action.what),
    28,
    17,
    w,
    80,
  );
  return actions.flatMap((action, at): SlideElement[] => {
    const x = LEFT + at * (w + gap);
    const n = at + 1;
    return [
      rule(`line-${n}`, x, 472, w),
      label(`when-${n}`, action.when, { x, y: 490, w }),
      textElement(`action-${n}`, action.what, { x, y: 524, w, h: 84 }, { size, min: 14 }),
      ...(action.who === undefined ? [] : [label(`who-${n}`, action.who, { x, y: 620, w })]),
    ];
  });
}

/** One number that says it all, and up to three that explain it. */
function bigFigure(content: Extract<SlideContent, { layout: 'figure' }>): SlideElement[] {
  const items = content.items ?? [];
  const top = items.length > 0 ? 92 : 170;
  const gap = 40;
  const w = Math.floor((WIDTH - gap * 2) / 3);
  const size = evenSize([content.value], 200, 90, WIDTH, 280);
  const title = top + Math.round(size * LINE_HEIGHT);
  return [
    ...(content.eyebrow === undefined
      ? []
      : [label('eyebrow', content.eyebrow, { x: LEFT, y: 56, w: WIDTH })]),
    measured({
      ...textElement(
        'figure',
        content.value,
        { x: LEFT - 6, y: top, w: WIDTH, h: Math.round(size * LINE_HEIGHT) },
        { size, heading: true },
      ),
      size,
    }),
    textElement(
      'title',
      content.title,
      { x: LEFT, y: title, w: 860, h: 84 },
      { size: 32, min: 22, color: 'muted' },
    ),
    ...items.flatMap((item, at): SlideElement[] => {
      const x = LEFT + at * (w + gap);
      const n = at + 1;
      return [
        rule(`line-${n}`, x, 498, w),
        measured(
          textElement(
            `number-${n}`,
            item.value,
            { x, y: 514, w, h: 60 },
            { size: 44, min: 28, heading: true },
          ),
        ),
        textElement(
          `label-${n}`,
          item.label,
          { x, y: 578, w, h: 54 },
          { size: 19, min: 13, color: 'muted' },
        ),
      ];
    }),
    ...sourceLine(content.source),
  ];
}

function quote(content: Extract<SlideContent, { layout: 'quote' }>): SlideElement[] {
  const { size, h } = fitTitle(content.title, 60, 30, 1000, 330);
  const top = Math.round(316 - h / 2);
  return [
    ...(content.eyebrow === undefined
      ? []
      : [label('eyebrow', content.eyebrow, { x: LEFT, y: 56, w: WIDTH })]),
    {
      ...textElement(
        'title',
        content.title,
        { x: LEFT, y: top, w: 1000, h },
        // Chinese typefaces have no italic; slanting them by force only makes them harder to read.
        {
          size,
          heading: true,
          ...(/[\u4e00-\u9fff]/.test(content.title) ? {} : { more: { italic: true } }),
        },
      ),
      size,
    },
    { type: 'rect', id: 'line', x: LEFT, y: top + h + 44, w: 48, h: 2, fill: 'main' },
    textElement(
      'by',
      content.by,
      { x: LEFT, y: top + h + 62, w: 700, h: 30 },
      { size: 21, min: 13 },
    ),
    ...(content.role === undefined
      ? []
      : [label('role', content.role, { x: LEFT, y: top + h + 94, w: 700 })]),
    ...sourceLine(content.source),
  ];
}

function points(items: readonly string[]): SlideElement[] {
  const step = Math.min(98, (BODY_BOTTOM - BODY_TOP) / items.length);
  const top = risingTop(step, items.length);
  // One size for the whole list: the longest item decides.
  const size = evenSize(items, 30, 18, WIDTH - 90, step - 16);
  return items.flatMap((item, index): SlideElement[] => {
    const y = Math.round(top + step * index);
    const h = Math.round(step - 4);
    const n = index + 1;
    return [
      rule(`line-${n}`, LEFT, y, WIDTH),
      textElement(
        `mark-${n}`,
        String(n),
        { x: LEFT, y: y + 2, w: 60, h },
        { size: 19, color: 'muted', more: { valign: 'middle' } },
      ),
      {
        ...textElement(
          `item-${n}`,
          item,
          { x: LEFT + 90, y: y + 2, w: WIDTH - 90, h },
          { size, more: { valign: 'middle' } },
        ),
        size,
      },
    ];
  });
}

function numbers(items: readonly { value: string; label: string }[]): SlideElement[] {
  const gap = 40;
  const w = Math.floor((WIDTH - gap * (items.length - 1)) / items.length);
  const size = evenSize(
    items.map((item) => item.value),
    96,
    36,
    w,
    130,
  );
  return items.flatMap((item, index): SlideElement[] => {
    const x = LEFT + index * (w + gap);
    const n = index + 1;
    return [
      rule(`line-${n}`, x, 352, w),
      measured({
        ...textElement(
          `number-${n}`,
          item.value,
          { x, y: 376, w, h: 128 },
          { size, color: 'main', heading: true },
        ),
        size,
      }),
      textElement(
        `label-${n}`,
        item.label,
        { x, y: 520, w, h: 96 },
        { size: 24, min: 15, color: 'muted' },
      ),
    ];
  });
}

/** Beside a chart: the number to remember, then what else to read from it. */
function readings(
  figure: { value: string; label: string } | undefined,
  items: readonly string[],
): SlideElement[] {
  const [x, w] = [880, 320];
  const top = figure ? 404 : BODY_TOP + 8;
  const step = Math.min(110, (BODY_BOTTOM - top) / Math.max(items.length, 1));
  const size = evenSize(items.length > 0 ? items : [' '], 20, 14, w, step - 26);
  return [
    ...(figure === undefined
      ? []
      : [
          textElement(
            'figure',
            figure.value,
            { x, y: BODY_TOP - 12, w, h: 110 },
            { size: 84, min: 40, color: 'main', heading: true },
          ),
          textElement(
            'figure-label',
            figure.label,
            { x, y: BODY_TOP + 100, w, h: 58 },
            { size: 20, min: 14, color: 'muted' },
          ),
        ]),
    ...items.flatMap((item, at): SlideElement[] => {
      const y = Math.round(top + step * at);
      return [
        rule(`line-${at + 1}`, x, y, w),
        {
          ...textElement(
            `item-${at + 1}`,
            item,
            { x, y: y + 14, w, h: Math.round(step - 20) },
            { size },
          ),
          size,
        },
      ];
    }),
  ];
}

function agenda(content: Extract<SlideContent, { layout: 'agenda' }>): SlideElement[] {
  const { items } = content;
  const step = Math.min(108, (BODY_BOTTOM - BODY_TOP) / items.length);
  const top = risingTop(step, items.length);
  const noted = items.some((item) => item.note !== undefined);
  const size = step > 90 ? 30 : 25;
  return [
    ...heading(content),
    ...items.flatMap((item, at): SlideElement[] => {
      const y = Math.round(top + step * at);
      const n = at + 1;
      const middle = Math.round(y + step / 2);
      return [
        rule(`line-${n}`, LEFT, y, WIDTH),
        textElement(
          `mark-${n}`,
          String(n),
          { x: LEFT, y: middle - 20, w: 60, h: 40 },
          { size: 19, color: 'muted', more: { valign: 'middle' } },
        ),
        textElement(
          `item-${n}`,
          item.title,
          { x: LEFT + 90, y: middle - 24, w: noted ? 420 : 780, h: 48 },
          { size, min: 18, heading: true, more: { valign: 'middle' } },
        ),
        ...(item.note === undefined
          ? []
          : [
              textElement(
                `note-${n}`,
                item.note,
                { x: LEFT + 540, y: middle - 24, w: 400, h: 48 },
                { size: 20, min: 13, color: 'muted', more: { valign: 'middle' } },
              ),
            ]),
        ...(item.aside === undefined
          ? []
          : [
              textElement(
                `aside-${n}`,
                item.aside,
                { x: LEFT + WIDTH - 160, y: middle - 24, w: 160, h: 48 },
                {
                  size: 19,
                  min: 12,
                  align: 'right',
                  color: 'muted',
                  more: { valign: 'middle' },
                },
              ),
            ]),
      ];
    }),
  ];
}

type CardsContent = Extract<SlideContent, { layout: 'cards' }>;

/** Columns side by side, each under a line of its own or under a picture. */
function cards({ items, mark }: CardsContent): SlideElement[] {
  const gap = 40;
  const w = Math.floor((WIDTH - gap * (items.length - 1)) / items.length);
  const pictured = items.some((item) => item.image !== undefined);
  const labelled = items.some((item) => item.eyebrow !== undefined);
  const listed = items.some((item) => item.points !== undefined);
  // A page of few words lets them stand low, with room under its title.
  const top = pictured ? BODY_TOP + 246 : listed ? 268 : 344;
  const labelTop = top + (pictured ? 0 : 20);
  const headTop = labelTop + (labelled ? 32 : 0);
  const headingSize = evenSize(
    items.map((item) => item.heading),
    pictured ? 26 : 38,
    18,
    w,
    pictured ? 40 : 100,
  );
  const lines = Math.max(...items.map((item) => estimateLines(item.heading, headingSize, w)));
  const bodyTop = Math.round(headTop + lines * headingSize * LINE_HEIGHT + 12);
  const listTop = 528;
  const bodyHeight = (listed ? listTop - 16 : BODY_BOTTOM - 34) - bodyTop;
  const bodySize = evenSize(
    items.map((item) => item.body),
    pictured ? 19 : 23,
    14,
    w,
    bodyHeight,
  );
  return items.flatMap((item, at): SlideElement[] => {
    const x = LEFT + at * (w + gap);
    const n = at + 1;
    const marked = mark === n;
    return [
      item.image === undefined
        ? over(`line-${n}`, x, pictured ? top - 12 : top, w, marked)
        : {
            type: 'image',
            id: `picture-${n}`,
            ...{ x, y: BODY_TOP - 16, w, h: 240 },
            asset: item.image,
            fit: 'cover',
          },
      ...(item.eyebrow === undefined
        ? []
        : [
            label(
              `tag-${n}`,
              item.eyebrow,
              { x, y: labelTop, w },
              { color: marked ? 'main' : 'muted' },
            ),
          ]),
      {
        ...textElement(
          `heading-${n}`,
          item.heading,
          { x, y: headTop, w, h: Math.round(lines * headingSize * LINE_HEIGHT) },
          { size: headingSize, heading: true },
        ),
        size: headingSize,
      },
      {
        ...textElement(
          `body-${n}`,
          item.body,
          { x, y: bodyTop, w, h: bodyHeight },
          { size: bodySize, color: 'muted' },
        ),
        size: bodySize,
      },
      ...(item.points === undefined
        ? []
        : [
            textElement(
              `list-${n}`,
              bulleted(item.points),
              { x, y: listTop, w, h: 92 },
              { size: 18, min: 13, more: BULLETS },
            ),
          ]),
      ...(item.tags === undefined
        ? []
        : [label(`tags-${n}`, item.tags.join('  ·  '), { x, y: BODY_BOTTOM - 10, w })]),
    ];
  });
}

type StepsContent = Extract<SlideContent, { layout: 'steps' }>;

function steps({ items, mark, remark }: StepsContent): SlideElement[] {
  const gap = 32;
  const w = Math.floor((WIDTH - gap * (items.length - 1)) / items.length);
  const top = remark ? 292 : 372;
  const headingSize = evenSize(
    items.map((item) => item.heading),
    30,
    18,
    w,
    44,
  );
  const bodySize = evenSize(
    items.map((item) => item.body ?? ' '),
    20,
    14,
    w,
    100,
  );
  return [
    rule('line', LEFT, top, WIDTH),
    ...items.flatMap((item, at): SlideElement[] => {
      const x = LEFT + at * (w + gap);
      const n = at + 1;
      const marked = mark === n;
      const r = marked ? 8 : 5;
      return [
        {
          type: 'rect',
          id: `dot-${n}`,
          ...{ x, y: top + 1 - r, w: r * 2, h: r * 2 },
          fill: marked ? 'main' : 'ink',
          shape: 'ellipse',
        },
        label(`when-${n}`, item.when, { x, y: top + 28, w }, { color: marked ? 'main' : 'muted' }),
        {
          ...textElement(
            `heading-${n}`,
            item.heading,
            { x, y: top + 58, w, h: 48 },
            { size: headingSize, heading: true },
          ),
          size: headingSize,
        },
        ...(item.body === undefined
          ? []
          : [
              {
                ...textElement(
                  `body-${n}`,
                  item.body,
                  { x, y: top + 108, w, h: 104 },
                  { size: bodySize, color: 'muted' },
                ),
                size: bodySize,
              },
            ]),
      ];
    }),
    ...(remark === undefined
      ? []
      : [
          rule('strip', LEFT, 556, WIDTH),
          textElement(
            'strip-label',
            remark.label,
            { x: LEFT, y: 570, w: 140, h: 46 },
            { size: 19, min: 12, color: 'main', more: { valign: 'middle' } },
          ),
          textElement(
            'strip-text',
            remark.text,
            { x: LEFT + 156, y: 570, w: WIDTH - 156, h: 46 },
            { size: 21, min: 14, more: { valign: 'middle' } },
          ),
        ]),
  ];
}

function compare(content: Extract<SlideContent, { layout: 'compare' }>): SlideElement[] {
  const gap = 64;
  const w = (WIDTH - gap) / 2;
  const sides = [content.left, content.right];
  const most = Math.max(...sides.map((side) => side.points.length));
  const top = most > 4 ? BODY_TOP : 320;
  const size = evenSize(
    sides.map((side) => bulleted(side.points)),
    26,
    16,
    w - 26 * LIST_INDENT,
    BODY_BOTTOM - top - 106,
  );
  return sides.flatMap((side, at): SlideElement[] => {
    const x = LEFT + at * (w + gap);
    const key = at === 0 ? 'left' : 'right';
    return [
      over(`${key}-line`, x, top, w, at === 0),
      textElement(
        `${key}-heading`,
        side.heading,
        { x, y: top + 26, w, h: 56 },
        { size: 36, min: 20, heading: true },
      ),
      {
        ...textElement(
          `${key}-body`,
          bulleted(side.points),
          { x, y: top + 106, w, h: BODY_BOTTOM - top - 106 },
          { size, color: 'muted', more: BULLETS },
        ),
        size,
      },
    ];
  });
}

/** Half a page of picture, and beside it a title with what to know about it below. */
function pictured(content: Extract<SlideContent, { layout: 'picture' }>): SlideElement[] {
  const [x, w] = [SLIDE_SIDE.x, 540];
  const items = content.points ?? [];
  const step = 84;
  const top = BODY_BOTTOM - step * items.length;
  const size = evenSize(items.length > 0 ? items : [' '], 22, 14, w, step - 26);
  const title = fitTitle(content.title, 52, 28, w, Math.max(150, top - 150));
  return [
    { type: 'image', id: 'picture', ...SLIDE_SIDE, asset: content.image, fit: 'cover' },
    ...(content.eyebrow === undefined
      ? []
      : [label('eyebrow', content.eyebrow, { x: LEFT, y: 72, w })]),
    {
      ...textElement(
        'title',
        content.title,
        { x: LEFT, y: content.eyebrow === undefined ? 80 : 104, w: x - LEFT - 60, h: title.h },
        { size: title.size, heading: true },
      ),
      size: title.size,
    },
    ...items.flatMap((item, at): SlideElement[] => {
      const y = Math.round(top + step * at);
      return [
        rule(`line-${at + 1}`, LEFT, y, w),
        {
          ...textElement(
            `item-${at + 1}`,
            item,
            { x: LEFT, y: y + 2, w, h: step - 4 },
            { size, more: { valign: 'middle' } },
          ),
          size,
        },
      ];
    }),
    ...sourceLine(content.source).map((line) => ({ ...line, w })),
  ];
}

function bodyOf(content: SlideContent, styleId: string): SlideElement[] {
  switch (content.layout) {
    case 'cover':
    case 'section':
    case 'closing':
      return opening(content, styleId);
    case 'agenda':
      return agenda(content);
    case 'cards':
      return [...heading(content), ...cards(content), ...sourceLine(content.source)];
    case 'steps':
      return [...heading(content), ...steps(content), ...sourceLine(content.source)];
    case 'figure':
      return bigFigure(content);
    case 'quote':
      return quote(content);
    case 'points':
      return [...heading(content), ...points(content.items)];
    case 'numbers':
      return [...heading(content), ...numbers(content.items), ...sourceLine(content.source)];
    case 'chart':
      return [
        ...heading(content),
        {
          type: 'chart',
          id: 'chart',
          x: LEFT,
          y: BODY_TOP - 8,
          w: content.points || content.figure ? 740 : WIDTH,
          h: 412,
          chart: content.chart,
          categories: content.categories,
          series: content.series,
          ...(content.highlight === undefined ? {} : { highlight: content.highlight }),
          ...(content.mark === undefined ? {} : { mark: content.mark }),
        },
        ...readings(content.figure, content.points ?? []),
        ...sourceLine(content.source),
      ];
    case 'table': {
      const rowHeight = Math.min(70, (BODY_BOTTOM - BODY_TOP) / content.rows.length);
      return [
        ...heading(content),
        {
          type: 'table',
          id: 'table',
          x: LEFT,
          y: risingTop(rowHeight, content.rows.length),
          w: WIDTH,
          h: Math.round(rowHeight * content.rows.length),
          rows: content.rows,
          size: Math.max(12, Math.min(24, Math.floor(rowHeight * 0.38))),
          ...(content.mark === undefined ? {} : { mark: content.mark }),
        },
        ...sourceLine(content.source),
      ];
    }
    case 'compare':
      return [...heading(content), ...compare(content)];
    case 'picture':
      return pictured(content);
    case 'statement': {
      const { size, h } = fitTitle(content.title, 72, 36, 1040, 280);
      const below = content.body ? 104 : 0;
      const top = Math.round(330 - (h + below) / 2);
      return [
        ...(content.eyebrow === undefined
          ? []
          : [label('eyebrow', content.eyebrow, { x: LEFT, y: 56, w: WIDTH })]),
        {
          ...textElement(
            'title',
            content.title,
            { x: LEFT, y: top, w: 1040, h },
            { size, heading: true },
          ),
          size,
        },
        ...(content.body
          ? [
              textElement(
                'body',
                content.body,
                { x: LEFT, y: top + h + 28, w: 820, h: 180 },
                { size: 28, min: 16, color: 'muted' },
              ),
            ]
          : []),
      ];
    }
  }
}

/** The style only has a say in how covers, section pages and closing pages are composed. */
export function layoutSlidePage(id: string, content: SlideContent, styleId: string): SlidePage {
  return {
    id,
    layout: content.layout,
    elements: bodyOf(content, styleId),
    ...(content.tone ? { tone: content.tone } : {}),
    ...(content.notes ? { notes: content.notes } : {}),
  };
}

/**
 * A cover, a section page or a closing page put together the way another style does it, with its
 * own words, pictures and whatever else was put on it. Other pages look the same in every style.
 */
export function pageInStyle(page: SlidePage, styleId: string): SlidePage {
  const { layout, elements } = page;
  if (layout !== 'cover' && layout !== 'section' && layout !== 'closing') return page;
  const texts = new Map(
    elements.flatMap((element) => (element.type === 'text' ? [[element.id, element]] : [])),
  );
  const words = (id: string): string | undefined => texts.get(id)?.text;
  const title = words('title');
  if (title === undefined) return page;
  const actions = [1, 2, 3].flatMap((n) => {
    const [when, what, who] = [words(`when-${n}`), words(`action-${n}`), words(`who-${n}`)];
    return when === undefined || what === undefined
      ? []
      : [{ when, what, ...(who === undefined ? {} : { who }) }];
  });
  const [eyebrow, subtitle, meta] = [words('eyebrow'), words('subtitle'), words('meta')];
  const picture = elements.find((element) => element.id === 'picture');
  const usual = SLIDE_STYLES.some((style) =>
    Object.values(style.opening).some(
      ({ pictures }) => picture?.type === 'image' && pictures[0]?.asset === picture.asset,
    ),
  );
  const laid = opening(
    {
      layout,
      title,
      ...(eyebrow === undefined ? {} : { eyebrow }),
      ...(subtitle === undefined ? {} : { subtitle }),
      ...(layout === 'cover' && meta !== undefined ? { meta } : {}),
      ...(layout === 'closing' && actions.length > 0 ? { actions } : {}),
    } as Opening,
    styleId,
    picture?.type === 'image' && !usual ? picture.asset : undefined,
  );
  const composed = /^(picture(-\d)?|eyebrow|title|subtitle|meta|(line|when|action|who)-\d)$/;
  return {
    ...page,
    elements: [
      ...laid.map((element) => {
        const marks = texts.get(element.id)?.marks;
        return element.type === 'text' && marks ? { ...element, marks } : element;
      }),
      ...elements
        .filter((element) => !composed.test(element.id))
        .map((element) =>
          element.id === 'logo' && element.type === 'image'
            ? slideLogoElement(element.asset, styleId)
            : element,
        ),
    ],
  };
}

/** What can be wrong with how a page looks. */
export type SlideFlaw = 'tight' | 'outside' | 'overlap' | 'small';
export interface SlideIssue {
  readonly page: string;
  readonly element: string;
  readonly flaw: SlideFlaw;
  /** What it lies over. */
  readonly over?: string;
}
/** Smaller than this and it cannot be read from the back of the room. */
const SMALLEST = 13;
const OUTSIDE = 6;

/** How much of two boxes is one and the same place. */
export const shared = (a: ReturnType<typeof seenBox>, b: ReturnType<typeof seenBox>): number =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** What a reader would notice: words that do not fit, leave the page, cover others or are tiny. */
export function slidePageIssues({ id: page, elements }: SlidePage): SlideIssue[] {
  const read = elements.filter(({ type }) => type !== 'image' && type !== 'rect');
  return elements.flatMap((element) => {
    const { id, type } = element;
    const found = (flaw: SlideFlaw, over?: string): SlideIssue[] => [
      { page, element: id, flaw, ...(over === undefined ? {} : { over }) },
    ];
    // Pictures and shapes may well run off the page.
    if (type === 'image' || type === 'rect') return [];
    if (type === 'text' && element.text.trim() === '') return [];
    if (type === 'text' && !fits(element.text, element.size, element.w, element.h * 1.12))
      return found('tight');
    const box = seenBox(element);
    if (
      box.x < -OUTSIDE ||
      box.y < -OUTSIDE ||
      box.x + box.w > SLIDE_WIDTH + OUTSIDE ||
      box.y + box.h > SLIDE_HEIGHT + OUTSIDE
    )
      return found('outside');
    if (type !== 'chart' && element.size < SMALLEST) return found('small');
    const over = read.slice(0, read.indexOf(element)).find((item) => {
      const other = seenBox(item);
      return shared(box, other) > 0.2 * Math.min(box.w * box.h, other.w * other.h);
    });
    return over ? found('overlap', over.id) : [];
  });
}

const FLAWS: Readonly<Record<SlideFlaw, string>> = {
  tight: 'text does not fit its box; shorten it or split the page',
  outside: 'it runs off the page',
  overlap: 'it covers',
  small: 'the text is too small to read',
};

/** The same for the agent, with charts and tables whose data is uneven. */
export function slidePageProblems(page: SlidePage): string[] {
  const looks = slidePageIssues(page).map(
    ({ element, flaw, over }) =>
      `${page.id}/${element}: ${FLAWS[flaw]}${over === undefined ? '' : ` ${over}`}`,
  );
  const data = page.elements.flatMap((element) => {
    if (
      element.type === 'chart' &&
      element.series.some((series) => series.values.length !== element.categories.length)
    )
      return [`${page.id}/${element.id}: every series needs one value per category`];
    if (
      element.type === 'chart' &&
      (element.chart === 'pie' || element.chart === 'donut') &&
      !element.series[0]!.values.every((value) => value > 0)
    )
      return [`${page.id}/${element.id}: a pie needs values above zero; use a bar chart instead`];
    if (
      element.type === 'table' &&
      element.rows.some((row) => row.length !== element.rows[0]!.length)
    )
      return [`${page.id}/${element.id}: every row needs the same number of cells`];
    return [];
  });
  return [...looks, ...data];
}
