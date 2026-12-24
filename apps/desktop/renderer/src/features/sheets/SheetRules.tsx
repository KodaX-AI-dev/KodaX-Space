// Rules that make cells stand out by what is in them: which there are, and making another.

import { useState } from 'react';
import { ArrowLeft, Plus, Trash2, X } from 'lucide-react';
import {
  areaName,
  columnName,
  mixedColor,
  parseArea,
  sheetColor,
  sheetStyle,
  type Area,
  type SheetCalc,
  type SheetChange,
  type SheetRule,
  type SheetTest,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';
import { Select, Tool } from '../slides/slideControls.js';

type Asks = SheetTest['is'];
const TESTS: readonly (readonly [Asks, MessageKey, number])[] = [
  ['gt', 'sheets.test.gt', 1],
  ['ge', 'sheets.test.ge', 1],
  ['lt', 'sheets.test.lt', 1],
  ['le', 'sheets.test.le', 1],
  ['eq', 'sheets.test.eq', 1],
  ['ne', 'sheets.test.ne', 1],
  ['between', 'sheets.test.between', 2],
  ['contains', 'sheets.test.contains', 1],
  ['without', 'sheets.test.without', 1],
  ['empty', 'sheets.test.empty', 0],
  ['filled', 'sheets.test.filled', 0],
  ['twice', 'sheets.test.twice', 0],
  ['top', 'sheets.test.top', 1],
  ['bottom', 'sheets.test.bottom', 1],
  ['above', 'sheets.test.above', 0],
  ['below', 'sheets.test.below', 0],
];
const takes = (is: Asks): number => TESTS.find(([name]) => name === is)![2];
export const isWholeTest = ({ is, value, to }: SheetTest): boolean =>
  (takes(is) < 1 || (value !== undefined && value !== '')) &&
  (takes(is) < 2 || (to !== undefined && to !== ''));

const FIELD =
  'h-8 min-w-0 flex-1 rounded-md bg-surface-2 px-2.5 text-[13px] text-fg-primary outline-none placeholder:text-fg-muted focus:ring-1 focus:ring-accent-border';

/** "Greater than" and the number it is about. */
export function TestFields({
  test,
  none,
  live = false,
  onChange,
}: {
  readonly test: SheetTest | null;
  /** Offered where there does not have to be a test. */
  readonly none?: string;
  /** Handed over with every letter, and not only when the field is left. */
  readonly live?: boolean;
  readonly onChange: (test: SheetTest | null) => void;
}): JSX.Element {
  const { t } = useI18n();
  const take = (key: 'value' | 'to', words: string): void => {
    const typed = words.trim();
    if (typed !== String(test![key] ?? '')) onChange({ ...test!, [key]: typed });
  };
  const field = (key: 'value' | 'to'): JSX.Element => (
    <input
      key={`${test!.is} ${key}`}
      defaultValue={String(test![key] ?? '')}
      placeholder={t(
        test!.is === 'top' || test!.is === 'bottom' ? 'sheets.test.many' : 'sheets.test.what',
      )}
      aria-label={t('sheets.test.what')}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur();
      }}
      onChange={(event) => live && take(key, event.target.value)}
      onBlur={(event) => take(key, event.target.value)}
      className={FIELD}
    />
  );
  return (
    <div className="space-y-1.5">
      <Select<Asks | 'none'>
        label={t('sheets.test.title')}
        value={test?.is ?? 'none'}
        options={[
          ...(none ? [['none', none] as const] : []),
          ...TESTS.map(([is, label]) => [is, t(label)] as const),
        ]}
        onChange={(is) =>
          onChange(
            is === 'none'
              ? null
              : { is, ...(test?.value === undefined ? {} : { value: test.value }) },
          )
        }
      />
      {test && takes(test.is) > 0 && (
        <div className="flex items-center gap-1.5">
          {field('value')}
          {takes(test.is) > 1 && (
            <>
              <span className="text-xs text-fg-muted">{t('sheets.test.to')}</span>
              {field('to')}
            </>
          )}
        </div>
      )}
    </div>
  );
}

const LOOKS: readonly { readonly fill: string; readonly color: string }[] = [
  { fill: '#F8D0CB', color: '#9C2A20' },
  { fill: '#FBE3B8', color: '#7A5200' },
  { fill: '#D3EBDC', color: '#1D6B45' },
  { fill: '#CFE0F5', color: '#1F4F8F' },
  { fill: '#E2D8F3', color: '#54369A' },
  { fill: '#E3E6EA', color: '#5F6670' },
];
const SCALES: readonly (readonly string[])[] = [
  ['#FFFFFF', '#5BA58C'],
  ['#FFFFFF', '#E58A6A'],
  ['#FFFFFF', '#6F9FD8'],
  ['#F0A79B', '#FFFFFF', '#8CCBA5'],
  ['#8CCBA5', '#FFFFFF', '#F0A79B'],
];
const BARS = ['#9DC1EA', '#A9D8BC', '#F3C08A', '#E9A9A0'] as const;

export function SheetRules({
  calc,
  at,
  area,
  onChange,
  onClose,
}: {
  readonly calc: SheetCalc;
  readonly at: number;
  /** The cells that are selected, for a new rule. */
  readonly area: Area;
  readonly onChange: (changes: readonly SheetChange[]) => void;
  readonly onClose: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const [open, setOpen] = useState<SheetRule | 'new' | null>(null);
  const tab = calc.book.tabs[at]!;
  const rules = tab.rules ?? [];
  const style = sheetStyle(calc.book.style);
  const called = (rule: SheetRule): string => {
    const range = parseArea(rule.range)!;
    const head = tab.filter ? parseArea(tab.filter.range)!.r1 : Math.max(0, range.r1 - 1);
    const name =
      range.c1 === range.c2
        ? calc.shown(at, head, range.c1).text || columnName(range.c1)
        : rule.range;
    if (rule.scale) return t('sheets.rules.scaleOn', { name });
    if (rule.bar) return t('sheets.rules.barOn', { name });
    const { is, value, to } = rule.when!;
    const words = t(TESTS.find(([known]) => known === is)![1]);
    return [name, words, value, ...(is === 'between' ? [t('sheets.test.to'), to] : [])]
      .filter((part) => part !== undefined)
      .join(' ');
  };
  const sample = (rule: SheetRule): React.CSSProperties =>
    rule.scale
      ? {
          background: `linear-gradient(90deg, ${rule.scale.map((color) => sheetColor(color, style)).join(', ')})`,
          color: '#1f2328',
        }
      : rule.bar
        ? {
            background: `linear-gradient(90deg, ${sheetColor(rule.bar, style)} 60%, transparent 60%)`,
            color: '#1f2328',
          }
        : {
            background: rule.look?.fill && sheetColor(rule.look.fill, style),
            color: rule.look?.color && sheetColor(rule.look.color, style),
            fontWeight: rule.look?.bold ? 600 : undefined,
          };
  return (
    <aside
      className="slides-inspector"
      aria-label={t('sheets.rules.title')}
      data-testid="sheet-rules"
    >
      <header className="flex h-12 shrink-0 items-center gap-1 px-3">
        {open && (
          <Tool label={t('sheets.rules.back')} Icon={ArrowLeft} onClick={() => setOpen(null)} />
        )}
        <h2 className="min-w-0 flex-1 truncate pl-1 text-[13px] font-medium text-fg-primary">
          {t(
            open === 'new' ? 'sheets.rules.new' : open ? 'sheets.rules.edit' : 'sheets.rules.title',
          )}
        </h2>
        <Tool label={t('common.close')} Icon={X} onClick={onClose} />
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        {open ? (
          <RuleForm
            key={open === 'new' ? 'new' : open.id}
            rule={open === 'new' ? null : open}
            range={areaName(area)}
            onDone={(rule) => {
              setOpen(null);
              onChange([{ op: 'rule', tab: tab.id, rule }]);
            }}
          />
        ) : (
          <>
            <button
              type="button"
              className="slide-field slide-field--button mb-3 h-9 w-full justify-center"
              onClick={() => setOpen('new')}
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
              {t('sheets.rules.new')}
            </button>
            {rules.length === 0 && (
              <p className="px-1 text-xs leading-5 text-fg-muted">{t('sheets.rules.none')}</p>
            )}
            {rules.map((rule) => (
              <div
                key={rule.id}
                className="group flex items-center gap-2 rounded-lg p-1.5 hover:bg-hover-bg"
              >
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                  onClick={() => setOpen(rule)}
                >
                  <span
                    className="flex h-7 w-9 shrink-0 items-center justify-center rounded-md border border-border-default text-xs"
                    style={sample(rule)}
                    aria-hidden
                  >
                    123
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-[13px] text-fg-primary">
                      {called(rule)}
                    </span>
                    <span className="block text-xs text-fg-muted">{rule.range}</span>
                  </span>
                </button>
                <span className="opacity-0 focus-within:opacity-100 group-hover:opacity-100">
                  <Tool
                    label={t('common.delete')}
                    Icon={Trash2}
                    onClick={() => onChange([{ op: 'remove_rule', tab: tab.id, rule: rule.id }])}
                  />
                </span>
              </div>
            ))}
          </>
        )}
      </div>
    </aside>
  );
}

type Kind = 'when' | 'scale' | 'bar';
function RuleForm({
  rule,
  range,
  onDone,
}: {
  readonly rule: SheetRule | null;
  readonly range: string;
  readonly onDone: (rule: Omit<SheetRule, 'id'> & { id?: string }) => void;
}): JSX.Element {
  const { t } = useI18n();
  const [kind, setKind] = useState<Kind>(rule?.scale ? 'scale' : rule?.bar ? 'bar' : 'when');
  const [where, setWhere] = useState(rule?.range ?? range);
  const [test, setTest] = useState<SheetTest>(rule?.when ?? { is: 'gt' });
  const [look, setLook] = useState(rule?.look ?? LOOKS[0]!);
  const [scale, setScale] = useState<readonly string[]>(rule?.scale ?? SCALES[0]!);
  const [bar, setBar] = useState<string>(rule?.bar ?? BARS[0]);
  const isReady = parseArea(where) !== null && (kind !== 'when' || isWholeTest(test));
  const title = (label: MessageKey): JSX.Element => (
    <h3 className="mb-1.5 mt-4 text-xs text-fg-muted">{t(label)}</h3>
  );
  const swatch = (
    key: string,
    isOn: boolean,
    style: React.CSSProperties,
    choose: () => void,
    words = '123',
  ): JSX.Element => (
    <button
      key={key}
      type="button"
      aria-pressed={isOn}
      onClick={choose}
      className="h-8 rounded-md border border-border-default text-xs aria-pressed:ring-2 aria-pressed:ring-[#2f6fd6]"
      style={style}
    >
      {words}
    </button>
  );
  return (
    <div>
      <div className="flex rounded-lg bg-surface-2 p-0.5" role="tablist">
        {(['when', 'scale', 'bar'] as const).map((item) => (
          <button
            key={item}
            type="button"
            role="tab"
            aria-selected={kind === item}
            className="slide-tab"
            onClick={() => setKind(item)}
          >
            {t(`sheets.rules.${item}`)}
          </button>
        ))}
      </div>
      {title('sheets.rules.where')}
      <input
        value={where}
        onChange={(event) => setWhere(event.target.value.toUpperCase())}
        onKeyDown={(event) => event.stopPropagation()}
        aria-label={t('sheets.rules.where')}
        className={`${FIELD} w-full`}
      />
      {kind === 'when' && (
        <>
          {title('sheets.test.title')}
          <TestFields live test={test} onChange={(next) => next && setTest(next)} />
          {title('sheets.rules.look')}
          <div className="grid grid-cols-3 gap-1.5">
            {LOOKS.map((item) =>
              swatch(
                item.fill,
                look.fill === item.fill,
                { background: item.fill, color: item.color, fontWeight: 600 },
                () => setLook(item),
              ),
            )}
          </div>
        </>
      )}
      {kind === 'scale' && (
        <>
          {title('sheets.rules.look')}
          <div className="grid gap-1.5">
            {SCALES.map((colors) =>
              swatch(
                colors.join(),
                scale.join() === colors.join(),
                {
                  background: `linear-gradient(90deg, ${[0, 0.25, 0.5, 0.75, 1].map((share) => mixedColor(colors, share)).join(', ')})`,
                },
                () => setScale(colors),
                '',
              ),
            )}
          </div>
        </>
      )}
      {kind === 'bar' && (
        <>
          {title('sheets.rules.look')}
          <div className="grid gap-1.5">
            {BARS.map((color) =>
              swatch(
                color,
                bar === color,
                { background: `linear-gradient(90deg, ${color} 64%, transparent 64%)` },
                () => setBar(color),
                '',
              ),
            )}
          </div>
        </>
      )}
      <button
        type="button"
        disabled={!isReady}
        className="btn-accent mt-5 h-9 w-full rounded-md text-[13px] disabled:opacity-40"
        // A field that is still being typed in is taken over first.
        onClick={() =>
          onDone({
            ...(rule ? { id: rule.id } : {}),
            range: where,
            ...(kind === 'when'
              ? { when: test, look }
              : kind === 'scale'
                ? { scale: [...scale] }
                : { bar }),
          })
        }
      >
        {t(rule ? 'sheets.rules.save' : 'sheets.rules.add')}
      </button>
    </div>
  );
}
