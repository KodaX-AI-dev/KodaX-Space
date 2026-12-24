// Tables on slides of a PPTX.

import type { SlideCell, SlideElement } from '@kodax-space/space-ipc-schema';
import { readWords, type WordSources } from './pptx-text.js';
import { fillIn, type Colors } from './theme.js';
import { kid, kidsOf, numberOf, type Xml } from './xml.js';

type Table = Extract<SlideElement, { type: 'table' }>;
/** Looks for tables that draw nothing of their own. */
const BARE = new Set([
  '{2D5ABB26-0587-4C30-8999-92F81FD0307C}',
  '{5940675A-B579-460E-94D1-54222C63F5DA}',
]);
const MOST = { rows: 30, columns: 12 } as const;

const shares = (sizes: readonly number[]): number[] => {
  const all = sizes.reduce((sum, size) => sum + size, 0) || 1;
  return sizes.map((size) => Math.min(1, Math.max(0.005, Math.round((size / all) * 1000) / 1000)));
};

export function readTable(
  node: Xml,
  box: Pick<Table, 'x' | 'y' | 'w' | 'h'>,
  sources: Omit<WordSources, 'styles' | 'bodies' | 'isHeading'>,
): { readonly drawn: Omit<Table, 'id'>; readonly isPart: boolean } | null {
  const { colors } = sources;
  const settings = kid(node, 'tblPr');
  const lines = kidsOf(node, 'tr').slice(0, MOST.rows);
  const columns = kidsOf(kid(node, 'tblGrid'), 'gridCol').slice(0, MOST.columns);
  if (lines.length === 0 || columns.length === 0) return null;
  const sizes: number[] = [];
  const cells: SlideCell[] = [];
  const styleId = kid(settings, 'tableStyleId')?.text ?? '';
  const isDressed = settings?.attrs.firstRow === '1' && !BARE.has(styleId) && styleId !== '';
  const rows = lines.map((line, row) =>
    columns.map((_, column): string => {
      const cell = kidsOf(line, 'tc')[column];
      if (!cell || cell.attrs.hMerge === '1' || cell.attrs.vMerge === '1') return '';
      const looks = kid(cell, 'tcPr');
      const fill = fillIn(looks, colors);
      const isHead = row === 0 && isDressed;
      const head = isHead && !fill ? headLooks(colors) : null;
      const { words } = readWords(kid(cell, 'txBody'), {
        ...sources,
        ...{ styles: [kid(cell, 'txBody', 'lstStyle')], bodies: [], isHeading: false },
        ink: head?.color ?? sources.ink,
      });
      if (words) sizes.push(words.size);
      // What is cut off is cut off from joined cells too.
      const across = Math.min(numberOf(cell, 'gridSpan') ?? 1, columns.length - column);
      const down = Math.min(numberOf(cell, 'rowSpan') ?? 1, lines.length - row);
      const solid = fill?.kind === 'solid' && fill.alpha > 0.05 ? fill.hex : undefined;
      const anchor = looks?.attrs.anchor;
      const dressed: Omit<SlideCell, 'row' | 'column'> = {
        ...(words ? { color: words.color, size: words.size } : {}),
        ...(words && words.align !== 'left' ? { align: words.align } : {}),
        ...(words?.bold || (head && words) ? { bold: true } : {}),
        ...(solid ? { fill: solid } : head ? { fill: head.fill } : {}),
        ...(anchor === 'ctr' ? { valign: 'middle' as const } : {}),
        ...(across > 1 ? { colSpan: across } : {}),
        ...(down > 1 ? { rowSpan: down } : {}),
      };
      if (Object.keys(dressed).length > 0) cells.push({ row, column, ...dressed });
      return (words?.text ?? '').slice(0, 1000);
    }),
  );
  const size = [...sizes].sort((a, b) => a - b)[Math.floor(sizes.length / 2)] ?? 18;
  const drawn: Omit<Table, 'id'> = {
    ...{ type: 'table', ...box, rows, size: Math.min(60, size) },
    widths: shares(columns.map((column) => numberOf(column, 'w') ?? 1)),
    heights: shares(lines.map((line) => numberOf(line, 'h') ?? 1)),
    // What all cells have in common is said once, as the size of the table.
    cells: cells.map(({ size: own, ...rest }) => ({
      ...rest,
      ...(own === undefined || own === size ? {} : { size: own }),
    })),
  };
  const isPart =
    kidsOf(node, 'tr').length > MOST.rows ||
    kidsOf(kid(node, 'tblGrid'), 'gridCol').length > MOST.columns;
  return { drawn, isPart };
}

const headLooks = ({ theme }: Colors): { readonly fill: string; readonly color: string } => ({
  fill: theme.colors.accent1 ?? '#3456D1',
  color: '#FFFFFF',
});
