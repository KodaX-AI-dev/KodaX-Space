// The menu of the right mouse button: for cells, for whole rows and for whole columns.

import {
  areaName,
  columnName,
  type Area,
  type CellAt,
  type SheetCalc,
  type SheetChange,
} from '@kodax-space/space-ipc-schema';
import type { useI18n } from '../../i18n/I18nProvider.js';
import { alted, command, shifted } from '../slides/SlideKeys.js';
import type { MenuAction } from '../slides/SlideMenu.js';
import * as act from './sheetActions.js';
import type { SheetHit } from './SheetGrid.js';

export interface SheetMenuActs {
  readonly change: (changes: readonly SheetChange[]) => boolean;
  readonly cut: () => void;
  readonly copy: () => void;
  readonly paste: () => void;
  /** Lets the agent change these cells. */
  readonly ask: (range: string) => void;
  readonly comment: () => void;
  readonly chart: () => void;
  readonly insert: (axis: 'rows' | 'columns', behind?: boolean) => void;
  readonly clear: (what: 'values' | 'look') => boolean;
}

export function sheetMenu({
  t,
  calc,
  at,
  area,
  range,
  active,
  isOne,
  merged,
  zone,
  unseen,
  acts,
}: {
  readonly t: ReturnType<typeof useI18n>['t'];
  readonly calc: SheetCalc;
  readonly at: number;
  /** What is selected, no further than the table reaches, and what it is called as a whole. */
  readonly area: Area;
  readonly range: string;
  readonly active: CellAt;
  readonly isOne: boolean;
  readonly merged: boolean;
  /** The rows a filter keeps out of sight, which are not meant. */
  readonly unseen: ReadonlySet<number>;
  /** What was pressed. */
  readonly zone: SheetHit['zone'];
  readonly acts: SheetMenuActs;
}): readonly (readonly MenuAction[])[] {
  const tab = calc.book.tabs[at]!;
  const rows = act.rowsNamed(area);
  const seen = Array.from({ length: rows.count }, (_, y) => area.r1 + y).filter(
    (r) => !unseen.has(r),
  ).length;
  const columns = act.columnsNamed(area);
  const clipboard: readonly MenuAction[] = [
    { label: t('sheets.menu.cut'), keys: command('X'), run: acts.cut },
    { label: t('sheets.menu.copy'), keys: command('C'), run: acts.copy },
    {
      label: t('sheets.menu.paste'),
      keys: command('V'),
      run: acts.paste,
    },
  ];
  const agent: readonly MenuAction[] = [
    { label: t('sheets.menu.ask'), run: () => acts.ask(areaName(area)) },
    { label: t('slides.comment.add'), keys: alted('M'), run: acts.comment },
  ];
  const rowActs: readonly MenuAction[] = [
    { label: t('sheets.menu.rowAbove', { count: seen }), run: () => acts.insert('rows') },
    {
      label: t('sheets.menu.rowBelow', { count: seen }),
      run: () => acts.insert('rows', true),
    },
    {
      label: t('sheets.menu.rowDelete', { count: seen }),
      run: () => acts.change([{ op: 'delete_rows', tab: tab.id, ...rows }]),
    },
  ];
  const columnActs: readonly MenuAction[] = [
    {
      label: t('sheets.menu.columnLeft', { count: columns.count }),
      run: () => acts.insert('columns'),
    },
    {
      label: t('sheets.menu.columnRight', { count: columns.count }),
      run: () => acts.insert('columns', true),
    },
    {
      label: t('sheets.menu.columnDelete', { count: columns.count }),
      run: () => acts.change([{ op: 'delete_columns', tab: tab.id, ...columns }]),
    },
  ];
  const order: readonly MenuAction[] = [
    {
      label: t('sheets.sort.up'),
      run: () => acts.change(act.sortChanges(calc, at, active, false)),
    },
    {
      label: t('sheets.sort.down'),
      run: () => acts.change(act.sortChanges(calc, at, active, true)),
    },
    {
      label: t(tab.filter ? 'sheets.filter.off' : 'sheets.filter.on'),
      keys: shifted('L'),
      run: () => acts.change(act.filterChanges(calc, at, active)),
    },
  ];
  const clearing: readonly MenuAction[] = [
    { label: t('sheets.menu.clear'), keys: '⌫', run: () => acts.clear('values') },
    { label: t('sheets.menu.clearLook'), run: () => acts.clear('look') },
  ];
  if (zone === 'cell')
    return [
      clipboard,
      agent,
      [rowActs[0]!, columnActs[0]!, rowActs[2]!, columnActs[2]!],
      order,
      [
        { label: t('sheets.chart.add'), run: acts.chart },
        {
          label: t(merged ? 'sheets.unmerge' : 'sheets.merge'),
          disabled: !merged && isOne,
          run: () => acts.change([{ op: merged ? 'unmerge' : 'merge', tab: tab.id, range }]),
        },
      ],
      clearing,
    ];
  const axis = zone === 'row' ? 'row' : 'column';
  const [from, to] = axis === 'row' ? [area.r1, area.r2] : [area.c1, area.c2];
  const heldNow = axis === 'row' ? (tab.freeze?.rows ?? 0) : (tab.freeze?.columns ?? 0);
  const isHeld = heldNow === to + 1;
  const hold = { rows: tab.freeze?.rows ?? 0, columns: tab.freeze?.columns ?? 0 };
  const size = (value: number | null) => (): boolean =>
    acts.change([{ op: 'size', tab: tab.id, sizes: act.sizesOf(axis, from, to, value) }]);
  return [
    clipboard,
    agent,
    axis === 'row' ? rowActs : columnActs,
    [
      {
        label: isHeld
          ? t('sheets.menu.free')
          : t(axis === 'row' ? 'sheets.menu.holdRow' : 'sheets.menu.holdColumn', {
              at: axis === 'row' ? to + 1 : columnName(to),
            }),
        disabled: to + 1 > (axis === 'row' ? 50 : 20),
        run: () =>
          acts.change([
            {
              op: 'freeze',
              tab: tab.id,
              ...hold,
              [axis === 'row' ? 'rows' : 'columns']: isHeld ? 0 : to + 1,
            },
          ]),
      },
      { label: t('sheets.menu.fit'), run: size(null) },
      {
        label: t(axis === 'row' ? 'sheets.menu.hideRow' : 'sheets.menu.hideColumn'),
        run: size(0),
      },
      ...(act.hiddenWithin(tab, axis, from, to)
        ? [
            {
              label: t('sheets.menu.unhide'),
              run: () =>
                acts.change([
                  {
                    op: 'size',
                    tab: tab.id,
                    sizes: act.sizesOf(axis, Math.max(0, from - 1), to + 1, null),
                  },
                ]),
            },
          ]
        : []),
    ],
    ...(axis === 'column' ? [order] : []),
    clearing,
  ];
}
