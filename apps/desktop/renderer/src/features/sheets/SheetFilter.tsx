// What a filter lets through: opened from the name of a column, with the words that are in it.

import { useMemo, useState } from 'react';
import { ArrowDownAZ, ArrowUpAZ, Check } from 'lucide-react';
import {
  columnName,
  filterWords,
  lookOf,
  parseArea,
  type SheetCalc,
  type SheetChange,
  type SheetTest,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { FloatingPanel } from '../slides/SlidePopover.js';
import { TestFields, isWholeTest } from './SheetRules.js';

const MOST = 400;

export function SheetFilter({
  calc,
  at,
  c,
  near,
  onChange,
  onClose,
}: {
  readonly calc: SheetCalc;
  readonly at: number;
  readonly c: number;
  readonly near: () => DOMRect;
  readonly onChange: (changes: readonly SheetChange[]) => void;
  readonly onClose: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const tab = calc.book.tabs[at]!;
  const filter = tab.filter!;
  const area = parseArea(filter.range)!;
  const [words] = useState(() => filterWords(calc, at, c));
  const now = filter.by?.[c];
  const [only, setOnly] = useState<ReadonlySet<string>>(
    () => new Set(now?.only ?? words.map((word) => word.text)),
  );
  const [when, setWhen] = useState<SheetTest | null>(now?.when ?? null);
  const [query, setQuery] = useState('');
  const shown = useMemo(
    () => words.filter((word) => word.text.toLowerCase().includes(query.trim().toLowerCase())),
    [words, query],
  );
  const column = columnName(c);
  const name = calc.shown(at, area.r1, c).text || column;
  const first = tab.cells[area.r1 + 1]?.[c];
  const list = calc.book.lists?.[lookOf(calc.book, first).list ?? ''];
  const colorOf = (text: string): string | undefined =>
    list?.find((option) => option.text === text)?.color;
  const apply = (next: ReadonlySet<string>, test: SheetTest | null): void => {
    const all = words.every((word) => next.has(word.text));
    onChange([
      {
        ...{ op: 'filter_by', tab: tab.id, column },
        ...(all ? {} : { only: words.map((word) => word.text).filter((text) => next.has(text)) }),
        ...(test && isWholeTest(test) ? { when: test } : {}),
      },
    ]);
  };
  const choose = (next: ReadonlySet<string>): void => {
    setOnly(next);
    apply(next, when);
  };
  const sort = (down: boolean): void => {
    onClose();
    const range = `${columnName(area.c1)}${area.r1 + 2}:${columnName(area.c2)}${area.r2 + 1}`;
    onChange([{ op: 'sort', tab: tab.id, range, by: [{ column, down }] }]);
  };
  const everything = shown.every((word) => only.has(word.text));
  return (
    <FloatingPanel
      near={near}
      onClose={onClose}
      testId="sheet-filter"
      className="w-[264px] !p-2"
      focus="input"
    >
      <div className="flex gap-1 pb-2">
        {([false, true] as const).map((down) => {
          const Icon = down ? ArrowUpAZ : ArrowDownAZ;
          return (
            <button
              key={String(down)}
              type="button"
              className="slide-field slide-field--button flex-1 justify-center"
              onClick={() => sort(down)}
            >
              <Icon className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
              {t(down ? 'sheets.sort.down' : 'sheets.sort.up')}
            </button>
          );
        })}
      </div>
      <TestFields
        test={when}
        none={t('sheets.filter.any')}
        onChange={(next) => {
          setWhen(next);
          apply(only, next);
        }}
      />
      <input
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => event.stopPropagation()}
        placeholder={t('sheets.filter.find', { name })}
        aria-label={t('sheets.filter.find', { name })}
        className="mt-2 h-8 w-full rounded-md bg-surface-2 px-2.5 text-[13px] text-fg-primary outline-none placeholder:text-fg-muted focus:ring-1 focus:ring-accent-border"
      />
      <div className="mt-1.5 max-h-[228px] overflow-y-auto overscroll-contain">
        <Line
          on={everything}
          text={t(query ? 'sheets.filter.found' : 'sheets.filter.all')}
          onToggle={() => {
            const next = new Set(only);
            for (const word of shown)
              if (everything) next.delete(word.text);
              else next.add(word.text);
            choose(next);
          }}
        />
        {shown.slice(0, MOST).map((word) => (
          <Line
            key={word.text}
            on={only.has(word.text)}
            text={word.text || t('sheets.filter.empty')}
            count={word.count}
            color={colorOf(word.text)}
            onToggle={() => {
              const next = new Set(only);
              if (!next.delete(word.text)) next.add(word.text);
              choose(next);
            }}
            onOnly={() => choose(new Set([word.text]))}
          />
        ))}
        {shown.length > MOST && (
          <p className="px-2 py-1 text-xs text-fg-muted">
            {t('sheets.filter.more', { count: shown.length - MOST })}
          </p>
        )}
      </div>
      {now && (
        <button
          type="button"
          className="slide-field slide-field--button mt-2 w-full justify-center"
          onClick={() => {
            onClose();
            onChange([{ op: 'filter_by', tab: tab.id, column }]);
          }}
        >
          {t('sheets.filter.clear')}
        </button>
      )}
    </FloatingPanel>
  );
}

function Line({
  on,
  text,
  count,
  color,
  onToggle,
  onOnly,
}: {
  readonly on: boolean;
  readonly text: string;
  readonly count?: number;
  readonly color?: string;
  readonly onToggle: () => void;
  readonly onOnly?: () => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <div className="group flex h-8 items-center rounded-md px-2 text-[13px] text-fg-primary hover:bg-hover-bg">
      <button
        type="button"
        role="checkbox"
        aria-checked={on}
        onClick={onToggle}
        className="flex min-w-0 flex-1 items-center gap-2 text-left"
      >
        <span
          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${on ? 'border-transparent bg-[#2f6fd6] text-white' : 'border-border-strong'}`}
        >
          {on && <Check className="h-3 w-3" strokeWidth={3} aria-hidden />}
        </span>
        <span
          className={`truncate ${color ? 'rounded-full px-2 text-[#1f2328]' : ''}`}
          style={color ? { background: color } : undefined}
        >
          {text}
        </span>
      </button>
      {onOnly && (
        <button
          type="button"
          onClick={onOnly}
          className="hidden px-1 text-xs text-accent-ink group-hover:block"
        >
          {t('sheets.filter.only')}
        </button>
      )}
      {count !== undefined && (
        <span className="pl-1 text-xs tabular-nums text-fg-muted group-hover:hidden">{count}</span>
      )}
    </div>
  );
}
