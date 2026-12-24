// How a document looks on screen: the same classes and attributes for the page being written in,
// for the small ones in lists, and for the print. The rest is in partner.css.

import type { CSSProperties } from 'react';
import {
  docHeadingFace,
  docStyle,
  type DocBlock,
  type DocLooks,
  type DocStyle,
  type DocWritten,
  type SlideTypeface,
} from '@kodax-space/space-ipc-schema';
import { namedFace, SLIDE_FACES } from '../slides/SlidePageView.js';

type WithoutWords<Block> = Block extends unknown ? Omit<Block, 'id' | 'runs'> : never;
/** What a line is and how it is set, without what it says. */
export type DocLine = WithoutWords<DocWritten>;

/** A block that is not made of words to type in. */
export type DocThing = Extract<
  DocBlock,
  { type: 'chart' | 'image' | 'rule' | 'break' | 'toc' | 'pending' }
>;

const TAGS = {
  ...{ heading: ['h1', 'h2', 'h3', 'h4'], text: 'p', quote: 'blockquote' },
  ...{ item: 'div', note: 'div', code: 'div' },
} as const;
export function lineTag(line: DocLine): string {
  return line.type === 'heading' ? TAGS.heading[line.level]! : TAGS[line.type];
}

/** What the style sheet goes by. Undefined ones are left out. */
export const lineData = (line: DocLine): Readonly<Record<string, string | undefined>> => ({
  'data-line': line.type,
  'data-level': 'level' in line ? String(line.level) : undefined,
  'data-list': line.type === 'item' ? line.list : undefined,
  'data-checked': line.type === 'item' && line.checked ? 'true' : undefined,
  'data-tone': line.type === 'note' ? line.tone : undefined,
  'data-small': line.type === 'text' && line.small ? 'true' : undefined,
  'data-align': line.align,
});

export const lineSpacing = (line: DocLine): string =>
  line.leading === undefined ? '' : String(line.leading);

/** Colors, sizes and typefaces of a style, for the page and everything in it. */
export function docVars(id: string): CSSProperties {
  const style = docStyle(id);
  return {
    '--doc-ink': style.ink,
    '--doc-muted': style.muted,
    '--doc-main': style.main,
    '--doc-soft': style.soft,
    '--doc-line': style.line,
    '--doc-size': style.size,
    '--doc-leading': style.leading,
    '--doc-body': namedFace(style.faces?.body, SLIDE_FACES[style.body]),
    ...Object.fromEntries(
      style.sizes.flatMap((size, level) => [
        [`--doc-h${level}`, size],
        [
          `--doc-h${level}-face`,
          namedFace(style.faces?.heading, SLIDE_FACES[docHeadingFace(style, level)]),
        ],
      ]),
    ),
  } as CSSProperties;
}
export const docData = (id: string) => {
  const style: DocStyle = docStyle(id);
  return {
    'data-mark': style.mark,
    'data-heading': style.headingColor,
    'data-centered': style.titleCentered,
    'data-indent': style.indent,
    'data-told': style.levels ? 'face' : undefined,
  };
};

// ---- how some words look, as CSS and back

const cssColor = (color: string): string =>
  color === 'main' || color === 'muted' ? `var(--doc-${color})` : color;
const docColorOf = (css: string | undefined): string | undefined => {
  if (!css) return undefined;
  const role = /^var\(--doc-(main|muted)\)$/.exec(css)?.[1];
  return role ?? (/^#[0-9a-f]{6}$/i.test(css) ? css.toUpperCase() : undefined);
};
const faceOf = (css: string | undefined): SlideTypeface | undefined =>
  (Object.keys(SLIDE_FACES) as SlideTypeface[]).find((face) => SLIDE_FACES[face] === css);

export const wordStyles = {
  color: (color: string | null) => ({ color: color && cssColor(color) }),
  highlight: (color: string | null) => ({ 'background-color': color && cssColor(color) }),
  size: (points: number | null) => ({
    'font-size': points && `calc(${points} * var(--doc-pt))`,
  }),
  face: (face: SlideTypeface | null) => ({ 'font-family': face && SLIDE_FACES[face] }),
} as const;

/** The part of the looks that is written as a style rather than as a format. */
export function looksCss(looks: DocLooks): Record<string, string> {
  const given = {
    ...(looks.color ? wordStyles.color(looks.color) : {}),
    ...(looks.highlight ? wordStyles.highlight(looks.highlight) : {}),
    ...(looks.size ? wordStyles.size(looks.size) : {}),
    ...(looks.face ? wordStyles.face(looks.face) : {}),
  };
  return Object.fromEntries(
    Object.entries(given).flatMap(([name, value]) =>
      typeof value === 'string' && value !== '' ? [[name, value]] : [],
    ),
  );
}

export function cssLooks(css: Readonly<Record<string, string>>): DocLooks {
  const color = docColorOf(css.color);
  const highlight = docColorOf(css['background-color']);
  const size = Number(/^calc\(([\d.]+) \* var\(--doc-pt\)\)$/.exec(css['font-size'] ?? '')?.[1]);
  const face = faceOf(css['font-family']);
  return {
    ...(color ? { color } : {}),
    ...(highlight ? { highlight } : {}),
    ...(size >= 6 && size <= 96 ? { size } : {}),
    ...(face ? { face } : {}),
  };
}
