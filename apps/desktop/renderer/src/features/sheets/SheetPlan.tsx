// What will be made, before it is: every table with its columns, for the person to go over. All of
// it can be changed right here.

import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Plus, Table2, Trash2, X } from 'lucide-react';
import {
  MAX_SHEET_TABS,
  sheetStyle,
  type SheetStyleId,
  type SheetBook,
  type SheetChange,
  type SheetPlan as Plan,
  type SheetTab,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';

function Words({
  value,
  label,
  className,
  lines = false,
  onDone,
  autoFocus,
  onEnter,
}: {
  readonly value: string;
  readonly label: string;
  readonly className: string;
  readonly lines?: boolean;
  readonly autoFocus?: boolean;
  readonly onDone: (value: string) => void;
  /** What Return does with the words, in place of only leaving the field. */
  readonly onEnter?: (value: string) => void;
}): JSX.Element {
  const [text, setText] = useState(value);
  const field = useRef<(HTMLInputElement & HTMLTextAreaElement) | null>(null);
  useEffect(() => setText(value), [value]);
  useEffect(() => {
    if (autoFocus) field.current?.focus();
  }, [autoFocus]);
  const props = {
    ...{ value: text, placeholder: label, 'aria-label': label, className, ref: field },
    onChange: (event: { target: { value: string } }) => setText(event.target.value),
    onBlur: () => text !== value && onDone(text),
    onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => {
      event.stopPropagation();
      if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.shiftKey) return;
      event.preventDefault();
      if (onEnter) onEnter(text);
      else event.currentTarget.blur();
    },
  };
  return lines ? (
    <textarea rows={1} maxLength={600} {...props} />
  ) : (
    <input maxLength={80} {...props} />
  );
}

export function SheetPlan({
  book,
  working,
  onChange,
}: {
  readonly book: SheetBook;
  readonly working: boolean;
  readonly onChange: (changes: readonly SheetChange[]) => void;
}): JSX.Element {
  const { t } = useI18n();
  const [added, setAdded] = useState<string | null>(null);
  const frame = useRef<HTMLDivElement | null>(null);
  const change = (tab: SheetTab, plan: Partial<Plan>): void =>
    onChange([{ op: 'plan', tab: tab.id, plan: { ...tab.plan!, ...plan } }]);
  const order = book.tabs.map((tab) => tab.id);
  return (
    <div className="sheet-plan" ref={frame} data-testid="sheet-plan">
      <div className="sheet-plan-list" inert={working}>
        <Words
          value={book.title}
          label={t('sheets.plan.title')}
          className="sheet-plan-title"
          onDone={(title) => title.trim() && onChange([{ op: 'title', title: title.trim() }])}
        />
        {book.tabs.map((tab, at) => {
          const plan = tab.plan;
          return (
            <section key={tab.id} className="sheet-plan-tab" data-testid="sheet-plan-tab">
              <header>
                <Table2
                  className="h-4 w-4 shrink-0 text-accent-ink"
                  strokeWidth={1.75}
                  aria-hidden
                />
                <Words
                  value={tab.name}
                  label={t('sheets.plan.name')}
                  className="sheet-plan-name"
                  autoFocus={added === tab.id}
                  onDone={(name) =>
                    name.trim() &&
                    onChange([{ op: 'rename_tab', tab: tab.id, name: name.trim().slice(0, 31) }])
                  }
                />
                <span className="sheet-plan-tools">
                  <button
                    type="button"
                    className="slide-tool"
                    disabled={at === 0}
                    aria-label={t('sheets.plan.up')}
                    onClick={() =>
                      onChange([{ op: 'move_tab', tab: tab.id, after: order[at - 2] ?? null }])
                    }
                  >
                    <ChevronUp className="h-3.5 w-3.5" aria-hidden />
                  </button>
                  <button
                    type="button"
                    className="slide-tool"
                    disabled={at === order.length - 1}
                    aria-label={t('sheets.plan.down')}
                    onClick={() =>
                      onChange([{ op: 'move_tab', tab: tab.id, after: order[at + 1]! }])
                    }
                  >
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden />
                  </button>
                  <button
                    type="button"
                    className="slide-tool"
                    disabled={order.length === 1}
                    aria-label={t('sheets.tab.remove')}
                    onClick={() => onChange([{ op: 'remove_tab', tab: tab.id }])}
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
                  </button>
                </span>
              </header>
              {plan ? (
                <>
                  <Words
                    value={plan.about}
                    label={t('sheets.plan.about')}
                    lines
                    className="sheet-plan-about"
                    onDone={(about) => change(tab, { about: about.trim() })}
                  />
                  <Columns plan={plan} onChange={(columns) => change(tab, { columns })} />
                </>
              ) : (
                <p className="sheet-plan-about">{t('sheets.plan.kept')}</p>
              )}
            </section>
          );
        })}
        {order.length < MAX_SHEET_TABS && (
          <button
            type="button"
            className="sheet-plan-add"
            onClick={() => {
              const taken = book.tabs.map((tab) => Number(/\d+$/.exec(tab.id)?.[0] ?? 0));
              setAdded(`s${Math.max(0, ...taken) + 1}`);
              const names = new Set(book.tabs.map((tab) => tab.name));
              let name = t('sheets.tab.new');
              for (let n = 2; names.has(name); n += 1) name = `${t('sheets.tab.new')} ${n}`;
              onChange([{ op: 'add_tab', name, plan: { about: '', columns: [{ name: '' }] } }]);
            }}
          >
            <Plus className="h-4 w-4" strokeWidth={1.75} aria-hidden />
            {t('sheets.plan.addTab')}
          </button>
        )}
      </div>
    </div>
  );
}

/** The names of the columns as they will stand, each with a word on what is in it. */
function Columns({
  plan,
  onChange,
}: {
  readonly plan: Plan;
  readonly onChange: (columns: Plan['columns']) => void;
}): JSX.Element {
  const { t } = useI18n();
  const { columns } = plan;
  const [added, setAdded] = useState<number | null>(null);
  const [gap, setGap] = useState<number | null>(null);
  const dragged = useRef<number | null>(null);
  const set = (at: number, edit: Partial<Plan['columns'][number]>): void =>
    onChange(columns.map((column, i) => (i === at ? { ...column, ...edit } : column)));
  const add = (at: number, before = columns.slice(0, at)): void => {
    setAdded(at);
    onChange([...before, { name: '' }, ...columns.slice(at)]);
  };
  return (
    <div className="sheet-plan-columns">
      {columns.map((column, at) => (
        <div
          key={at}
          className="sheet-plan-column"
          data-gap={gap === at || undefined}
          onDragOver={(event) => {
            if (dragged.current === null) return;
            event.preventDefault();
            setGap(at);
          }}
          onDrop={() => {
            const from = dragged.current;
            setGap(null);
            if (from === null || from === at) return;
            const next = [...columns];
            const [moved] = next.splice(from, 1);
            next.splice(at, 0, moved!);
            onChange(next);
          }}
        >
          <div
            className="sheet-plan-head"
            draggable
            onDragStart={() => (dragged.current = at)}
            onDragEnd={() => {
              dragged.current = null;
              setGap(null);
            }}
          >
            <Words
              value={column.name}
              label={t('sheets.plan.column')}
              className="sheet-plan-column-name"
              autoFocus={added === at}
              onDone={(name) => set(at, { name: name.trim() })}
              // The name and the next column at once: one after the other, the second would undo
              // the first.
              onEnter={(name) =>
                add(at + 1, [...columns.slice(0, at), { ...column, name: name.trim() }])
              }
            />
            <button
              type="button"
              className="no-ix sheet-plan-drop"
              aria-label={t('sheets.plan.dropColumn')}
              onClick={() => onChange(columns.filter((_, i) => i !== at))}
            >
              <X className="h-3 w-3" aria-hidden />
            </button>
          </div>
          <Words
            value={column.about ?? ''}
            label={t('sheets.plan.columnAbout')}
            lines
            className="sheet-plan-column-about"
            onDone={(about) => set(at, { about: about.trim() || undefined })}
          />
        </div>
      ))}
      <button
        type="button"
        className="sheet-plan-more"
        title={t('sheets.plan.addColumn')}
        aria-label={t('sheets.plan.addColumn')}
        onClick={() => add(columns.length)}
      >
        <Plus className="h-4 w-4" strokeWidth={1.75} aria-hidden />
      </button>
    </div>
  );
}

/** The place of a table that is still to be made: its columns, and room for the rows. */
export function SheetPending({
  plan,
  now,
  styleId,
}: {
  readonly plan: Plan;
  /** It is being filled in at the moment. */
  readonly now: boolean;
  readonly styleId: SheetStyleId;
}): JSX.Element {
  const style = sheetStyle(styleId);
  return (
    <div className="sheet-pending" data-now={now} data-testid="sheet-pending">
      <table>
        <thead>
          <tr style={{ background: style.head, color: style.onhead }}>
            {plan.columns.map((column, at) => (
              <th key={at}>{column.name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: 8 }, (_, r) => (
            <tr key={r}>
              {plan.columns.map((_column, c) => (
                <td key={c}>
                  <i
                    style={{
                      width: `${38 + ((r * 17 + c * 29) % 46)}%`,
                      animationDelay: `${r * 90 + c * 40}ms`,
                    }}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {plan.about && <p>{plan.about}</p>}
    </div>
  );
}
