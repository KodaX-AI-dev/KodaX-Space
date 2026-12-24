// The cells that are in sight, as they look: words, amounts, labels from a list, ticks and bars.

import { memo, useMemo } from 'react';
import { ChevronDown } from 'lucide-react';
import {
  isFilled,
  isInside,
  lookOf,
  parseArea,
  SheetError,
  sheetColor,
  sheetStyle,
  type Area,
  type RuledLook,
  type SheetCalc,
  type SheetCell,
  type SheetLook,
  type SheetStyle,
} from '@kodax-space/space-ipc-schema';
import type { Geometry } from './sheetGeometry.js';
import { lettersSize, measured } from './sheetMeasure.js';

const PAD = 7;

interface Painted {
  readonly key: string;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly text: string;
  readonly kind: 'words' | 'number' | 'list' | 'check' | 'error';
  readonly on: boolean;
  /** How far words run on over the empty cells beside them; 0 when they stay in their own. */
  readonly run: number;
  readonly css: string;
  readonly words: string;
  readonly label: string;
  readonly bar: string;
  /** What is told by a sign in the corner. */
  readonly sign: string;
  readonly delay: number;
}

const Cell = memo(function Cell(cell: Omit<Painted, 'key'>): JSX.Element {
  const { left, top, width, height, text, kind, on, run, css, words, label, bar, sign } = cell;
  return (
    <div
      className="sheet-cell"
      data-kind={kind}
      data-sign={sign || undefined}
      style={{ left, top, width, height, ...cssOf(css), animationDelay: `${cell.delay}ms` }}
    >
      {bar && <i className="sheet-bar" style={cssOf(bar)} aria-hidden />}
      {kind === 'check' ? (
        <span className="sheet-check" data-on={on} aria-hidden />
      ) : kind === 'list' ? (
        <span className="sheet-label" style={cssOf(label)} data-empty={text === ''}>
          <span className="truncate">{text}</span>
          <ChevronDown className="h-3 w-3 shrink-0 opacity-55" strokeWidth={2} aria-hidden />
        </span>
      ) : (
        text !== '' && (
          <span
            className="sheet-words"
            data-run={run > 0 || undefined}
            style={{ ...cssOf(words), ...(run > 0 ? { minWidth: run } : {}) }}
          >
            {text}
          </span>
        )
      )}
    </div>
  );
});
/** Styles are handed over as text, so that a cell that looks the same is not drawn again. */
const cssOf = (css: string): Record<string, string> =>
  css === '' ? {} : (JSON.parse(css) as Record<string, string>);
const css = (styles: Readonly<Record<string, string | undefined>>): string => {
  const given = Object.entries(styles).filter(([, value]) => value !== undefined);
  return given.length > 0 ? JSON.stringify(Object.fromEntries(given)) : '';
};

export interface CellsProps {
  readonly calc: SheetCalc;
  readonly at: number;
  readonly geometry: Geometry;
  /** The part that is drawn. */
  readonly area: Area;
  readonly ruled: (r: number, c: number) => RuledLook | null;
  readonly commented: ReadonlySet<string>;
  readonly changed: ReadonlySet<string>;
  /** The row of names of the filter, whose buttons take some room. */
  readonly filterRow?: number;
  /** The table is appearing for the first time, row after row. */
  readonly appears?: boolean;
  /** Formulas are shown as they are written. */
  readonly formulas?: boolean;
}

function paint(
  { calc, at, geometry, ruled, commented, changed, appears, area, formulas }: CellsProps,
  style: SheetStyle,
  merges: readonly Area[],
  r: number,
  c: number,
  cell: SheetCell | null,
): Painted | null {
  const { rows, columns, zoom } = geometry;
  const { book } = calc;
  const merge = merges.find((one) => isInside(one, r, c));
  if (merge && (merge.r1 !== r || merge.c1 !== c)) return null;
  const look: SheetLook = lookOf(book, cell);
  const name = `${r}:${c}`;
  const rule = isFilled(cell) ? ruled(r, c) : null;
  const sign = [commented.has(name) ? 'comment' : '', changed.has(name) ? 'changed' : '']
    .filter(Boolean)
    .join(' ');
  if (!isFilled(cell) && !cell?.l && !sign) return null;
  const [width, height] = merge
    ? [columns.span(merge.c1, merge.c2), rows.span(merge.r1, merge.r2)]
    : [columns.size(c), rows.size(r)];
  if (width === 0 || height === 0) return null;

  const value = calc.value(at, r, c);
  const options = look.list ? book.lists?.[look.list] : undefined;
  const formula = formulas ? cell?.f : undefined;
  const shown =
    formula === undefined ? calc.shown(at, r, c) : { text: `=${formula}`, color: undefined };
  const isNumber = typeof value === 'number' && formula === undefined;
  const kind = look.check
    ? 'check'
    : options
      ? 'list'
      : value instanceof SheetError && formula === undefined
        ? 'error'
        : isNumber
          ? 'number'
          : 'words';
  const pixels = lettersSize(look.size ?? 11, zoom);
  const bold = Boolean(look.bold ?? rule?.bold);
  const room = width - PAD * 2 * zoom;
  let { text } = shown;
  if (kind === 'number' && !look.wrap && text.length * pixels * 0.45 > room)
    if (measured(text, pixels, bold) > room + PAD)
      // A number that is cut off reads as another number.
      text = '#'.repeat(Math.max(1, Math.floor((room + 4) / measured('#', pixels, bold))));

  const align =
    look.align ?? (isNumber ? 'right' : kind === 'check' || kind === 'error' ? 'center' : 'left');
  let run = 0;
  if (kind === 'words' && !merge && !look.wrap && align === 'left' && text !== '') {
    const needs = measured(text, pixels, bold) + PAD * 2 * zoom;
    if (needs > width) {
      let reach = width;
      const row = book.tabs[at]!.cells[r]!;
      for (let next = c + 1; next < columns.count && reach < needs; next += 1) {
        if (isFilled(row[next]) || (row[next]?.l && lookOf(book, row[next]).list)) break;
        reach += columns.size(next);
      }
      if (reach > width) run = Math.min(reach, needs) - PAD * zoom;
    }
  }
  const color = rule?.color ?? shown.color ?? (look.color && sheetColor(look.color, style));
  const fill = rule?.fill ?? (look.fill && sheetColor(look.fill, style));
  const edge = (side: 'top' | 'right' | 'bottom' | 'left'): string | undefined => {
    const found = look.edges?.[side];
    return (
      found &&
      `${found.weight === 'medium' ? 2 : 1}px solid ${sheetColor(found.color ?? 'accent', style)}`
    );
  };
  const option = options?.find((one) => one.text === text);
  return {
    // A cell reaches over the line above it and the one to its left, where its edges are drawn.
    ...{ key: name, left: columns.start(c) - 1, top: rows.start(r) - 1 },
    ...{ width: width + 1, height: height + 1 },
    ...{ text, kind, run, sign, on: value === true },
    css: css({
      background: fill,
      color: color ?? (fill ? '#1f2328' : undefined),
      justifyContent: align === 'left' ? undefined : align === 'right' ? 'flex-end' : 'center',
      alignItems:
        look.valign === 'top' ? 'flex-start' : look.valign === 'bottom' ? 'flex-end' : undefined,
      ...{ borderTop: edge('top'), borderRight: edge('right') },
      ...{ borderBottom: edge('bottom'), borderLeft: edge('left') },
      overflow: run > 0 ? 'visible' : undefined,
      zIndex: run > 0 ? '1' : undefined,
    }),
    words: css({
      fontSize: pixels === lettersSize(11, zoom) ? undefined : `${pixels}px`,
      fontWeight: bold ? '600' : undefined,
      fontStyle: look.italic ? 'italic' : undefined,
      textDecoration:
        [look.underline ? 'underline' : '', (look.strike ?? rule?.strike) ? 'line-through' : '']
          .filter(Boolean)
          .join(' ') || undefined,
      whiteSpace: look.wrap ? 'pre-wrap' : undefined,
      textAlign: look.wrap && align !== 'left' ? align : undefined,
    }),
    label: options ? css({ background: option?.color ?? (text ? '#E3E6EA' : undefined) }) : '',
    bar: rule?.bar
      ? css({ width: `${Math.max(2, rule.bar.share * 100)}%`, background: rule.bar.color })
      : '',
    delay: appears ? Math.min(900, (r - area.r1) * 26 + (c - area.c1) * 9) : 0,
  };
}

export const SheetCells = memo(function SheetCells(props: CellsProps): JSX.Element {
  const { calc, at, area, geometry, appears = false } = props;
  const tab = calc.book.tabs[at]!;
  const merges = useMemo(() => (tab.merges ?? []).map((merge) => parseArea(merge)!), [tab.merges]);
  const style = sheetStyle(calc.book.style);
  const cells: Painted[] = [];
  for (let r = area.r1; r <= area.r2; r += 1) {
    if (geometry.rows.size(r) === 0) continue;
    const row = tab.cells[r];
    for (let c = area.c1; c <= area.c2; c += 1) {
      const painted = paint(props, style, merges, r, c, row?.[c] ?? null);
      if (painted) cells.push(painted);
    }
  }
  // Joined cells that begin above or left of what is drawn still reach into it.
  for (const merge of merges) {
    const isIn = isInside(area, merge.r1, merge.c1);
    const reaches =
      merge.r1 <= area.r2 && merge.r2 >= area.r1 && merge.c1 <= area.c2 && merge.c2 >= area.c1;
    if (isIn || !reaches) continue;
    const painted = paint(
      props,
      style,
      merges,
      merge.r1,
      merge.c1,
      tab.cells[merge.r1]?.[merge.c1] ?? null,
    );
    if (painted) cells.push(painted);
  }
  return (
    <div className="sheet-cells" data-appears={appears || undefined}>
      {cells.map(({ key, ...cell }) => (
        <Cell key={key} {...cell} />
      ))}
    </div>
  );
});

/** The thin lines between the cells of a part. */
export const SheetLines = memo(function SheetLines({
  geometry: { rows, columns },
  area,
}: {
  readonly geometry: Geometry;
  readonly area: Area;
}): JSX.Element {
  const [top, left] = [rows.start(area.r1), columns.start(area.c1)];
  const [height, width] = [rows.span(area.r1, area.r2), columns.span(area.c1, area.c2)];
  const across: number[] = [];
  const down: number[] = [];
  for (let r = area.r1; r <= area.r2; r += 1)
    if (rows.size(r) > 0) across.push(rows.start(r + 1) - 1);
  for (let c = area.c1; c <= area.c2; c += 1)
    if (columns.size(c) > 0) down.push(columns.start(c + 1) - 1);
  return (
    <svg className="sheet-lines" style={{ left, top, width, height }} aria-hidden>
      <path
        d={`${across.map((y) => `M0 ${y - top + 0.5}H${width}`).join('')}${down.map((x) => `M${x - left + 0.5} 0V${height}`).join('')}`}
      />
    </svg>
  );
});
