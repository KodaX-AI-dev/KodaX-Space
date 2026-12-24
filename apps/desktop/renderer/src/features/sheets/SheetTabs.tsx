// The tables of the workbook along the lower edge, and what the selected cells add up to.

import { useRef, useState } from 'react';
import { ChevronDown, LoaderCircle, Plus } from 'lucide-react';
import {
  formatValue,
  SheetError,
  type Area,
  type SheetCalc,
  type SheetTab,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { SlideMenu, type MenuAction } from '../slides/SlideMenu.js';
import { keepsTyping } from '../slides/slidePart.js';
import { MenuItem, SlidePopover } from '../slides/SlidePopover.js';

export interface SheetTabActs {
  readonly add: () => void;
  readonly rename: (tab: string, name: string) => void;
  readonly copy: (tab: string) => void;
  readonly remove: (tab: string) => void;
  readonly move: (tab: string, after: string | null) => void;
}

function TabName({
  tab,
  onDone,
}: {
  readonly tab: SheetTab;
  readonly onDone: (name: string | null) => void;
}): JSX.Element {
  const { t } = useI18n();
  const [name, setName] = useState(tab.name);
  return (
    <span className="sheet-tab-name">
      <span aria-hidden>{name || ' '}</span>
      <input
        autoFocus
        value={name}
        maxLength={31}
        aria-label={t('sheets.tab.rename')}
        onFocus={(event) => event.target.select()}
        onChange={(event) => setName(event.target.value)}
        onBlur={() => onDone(name.trim() || null)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key === 'Escape') onDone(null);
        }}
      />
    </span>
  );
}

export function SheetTabs({
  tabs,
  current,
  making,
  changed,
  go,
  typing = false,
  acts,
  children,
}: {
  readonly tabs: readonly SheetTab[];
  readonly current: string;
  /** The table the agent is filling in now. */
  readonly making: string | null;
  readonly changed: ReadonlySet<string>;
  readonly go: (tab: string) => void;
  /** A cell is being written in, which keeps the keyboard. */
  readonly typing?: boolean;
  /** Left out where the workbook is only read. */
  readonly acts?: SheetTabActs;
  readonly children?: React.ReactNode;
}): JSX.Element {
  const { t } = useI18n();
  const [naming, setNaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<{
    readonly tab: string;
    readonly x: number;
    readonly y: number;
  } | null>(null);
  const [gap, setGap] = useState<{ readonly tab: string; readonly after: boolean } | null>(null);
  const dragged = useRef<string | null>(null);
  const order = tabs.map((tab) => tab.id);
  const actions = (tab: string): readonly (readonly MenuAction[])[] => {
    if (!acts) return [];
    const at = order.indexOf(tab);
    return [
      [
        { label: t('sheets.tab.rename'), run: () => setNaming(tab) },
        { label: t('sheets.tab.copy'), run: () => acts.copy(tab) },
      ],
      [
        {
          label: t('sheets.tab.left'),
          disabled: at === 0,
          run: () => acts.move(tab, order[at - 2] ?? null),
        },
        {
          label: t('sheets.tab.right'),
          disabled: at === order.length - 1,
          run: () => acts.move(tab, order[at + 1]!),
        },
      ],
      [{ label: t('sheets.tab.remove'), disabled: tabs.length === 1, run: () => acts.remove(tab) }],
    ];
  };
  return (
    <div className="sheet-tabs" {...(typing ? keepsTyping : {})}>
      {acts && (
        <button
          type="button"
          className="slide-tool"
          title={t('sheets.tab.add')}
          aria-label={t('sheets.tab.add')}
          onClick={acts.add}
        >
          <Plus className="h-4 w-4" strokeWidth={1.75} aria-hidden />
        </button>
      )}
      <div className="sheet-tabs-list" role="tablist" aria-label={t('sheets.tabs')}>
        {tabs.map((tab) => (
          <div
            key={tab.id}
            className="sheet-tab"
            data-picked={tab.id === current}
            data-changed={changed.has(tab.id) || undefined}
            data-gap={gap?.tab === tab.id ? (gap.after ? 'after' : 'before') : undefined}
            draggable={acts !== undefined && naming !== tab.id}
            onDragStart={() => (dragged.current = tab.id)}
            onDragEnd={() => {
              dragged.current = null;
              setGap(null);
            }}
            onDragOver={(event) => {
              if (!dragged.current || dragged.current === tab.id) return;
              event.preventDefault();
              const box = event.currentTarget.getBoundingClientRect();
              setGap({ tab: tab.id, after: event.clientX > box.left + box.width / 2 });
            }}
            onDrop={(event) => {
              event.preventDefault();
              if (!dragged.current || !gap) return;
              const rest = order.filter((id) => id !== dragged.current);
              const at = rest.indexOf(tab.id);
              acts?.move(dragged.current, gap.after ? tab.id : (rest[at - 1] ?? null));
              setGap(null);
            }}
            onContextMenu={(event) => {
              event.preventDefault();
              if (acts) setMenu({ tab: tab.id, x: event.clientX, y: event.clientY });
            }}
          >
            {naming === tab.id ? (
              <TabName
                tab={tab}
                onDone={(name) => {
                  setNaming(null);
                  if (name && name !== tab.name) acts?.rename(tab.id, name);
                }}
              />
            ) : (
              <button
                type="button"
                role="tab"
                aria-selected={tab.id === current}
                onClick={() => go(tab.id)}
                onDoubleClick={() => acts && setNaming(tab.id)}
                title={tab.name}
              >
                {making === tab.id && (
                  <LoaderCircle
                    className="h-3 w-3 shrink-0 animate-spin text-[#2f6fd6]"
                    aria-hidden
                  />
                )}
                {tab.name}
              </button>
            )}
            {acts && (
              <button
                type="button"
                className="sheet-tab-more"
                aria-label={t('sheets.tab.more', { name: tab.name })}
                onClick={(event) => {
                  const { left, top } = event.currentTarget.getBoundingClientRect();
                  setMenu({ tab: tab.id, x: left, y: top });
                }}
              >
                <ChevronDown className="h-3 w-3" strokeWidth={2} aria-hidden />
              </button>
            )}
          </div>
        ))}
      </div>
      {children}
      {menu && (
        <SlideMenu x={menu.x} y={menu.y} groups={actions(menu.tab)} onClose={() => setMenu(null)} />
      )}
    </div>
  );
}

type SumKind = 'sum' | 'average' | 'count' | 'filled' | 'max' | 'min';
let preferred: SumKind = 'sum';

/** What the selected cells come to together; which of it stands there is up to the person. */
export function SheetSum({
  calc,
  at,
  area,
  hidden,
}: {
  readonly calc: SheetCalc;
  readonly at: number;
  readonly area: Area;
  readonly hidden: ReadonlySet<number>;
}): JSX.Element | null {
  const { t } = useI18n();
  const [kind, setKind] = useState<SumKind>(preferred);
  const cells = calc.book.tabs[at]!.cells;
  let [sum, count, filled, most, least] = [0, 0, 0, -Infinity, Infinity];
  let format: string | undefined;
  for (let r = area.r1; r <= Math.min(area.r2, cells.length - 1); r += 1) {
    if (hidden.has(r)) continue;
    const row = cells[r]!;
    for (let c = area.c1; c <= Math.min(area.c2, row.length - 1); c += 1) {
      const value = calc.value(at, r, c);
      if (value === null || value === '') continue;
      filled += 1;
      if (typeof value !== 'number' || (value as unknown) instanceof SheetError) continue;
      if (count === 0) format = calc.formatAt(at, r, c);
      [sum, count] = [sum + value, count + 1];
      [most, least] = [Math.max(most, value), Math.min(least, value)];
    }
  }
  if (filled < 2) return null;
  const usual = format && /[yd]/.test(format) ? undefined : format;
  const words: Readonly<Record<SumKind, string>> = {
    sum: formatValue(sum, usual).text,
    average: formatValue(count ? sum / count : 0, usual ?? '#,##0.##').text,
    max: formatValue(count ? most : 0, format).text,
    min: formatValue(count ? least : 0, format).text,
    count: String(count),
    filled: String(filled),
  };
  const shown = count === 0 ? 'filled' : kind;
  return (
    <SlidePopover
      label={t('sheets.sum.title')}
      side="above"
      testId="sheet-sum-menu"
      className="min-w-[180px] !p-1.5"
      buttonClass="slide-tool sheet-sum"
      button={
        <>
          <span className="text-fg-muted">{t(`sheets.sum.${shown}`)}</span>
          <b>{words[shown]}</b>
          <ChevronDown className="h-3 w-3 opacity-60" strokeWidth={2} aria-hidden />
        </>
      }
    >
      {(close) =>
        (count === 0
          ? (['filled'] as const)
          : (['sum', 'average', 'max', 'min', 'count', 'filled'] as const)
        ).map((item) => (
          <MenuItem
            key={item}
            label={t(`sheets.sum.${item}`)}
            keys={words[item]}
            onClick={() => {
              close();
              preferred = item;
              setKind(item);
            }}
          />
        ))
      }
    </SlidePopover>
  );
}
