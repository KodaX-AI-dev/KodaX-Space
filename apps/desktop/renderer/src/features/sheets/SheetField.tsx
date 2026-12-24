// The words of a cell while they are typed, in the cell itself and in the line above the table. The
// letters of a formula are drawn in color behind a field whose own letters cannot be seen.

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type Ref,
} from 'react';
import { useI18n } from '../../i18n/I18nProvider.js';
import { functionsFor, helpFor } from './sheetHelp.js';
import { coloredFormula, functionAround, functionBeing } from './sheetTyping.js';

export function SheetField({
  value,
  fieldRef,
  label,
  className,
  style,
  onChange,
  ...events
}: {
  readonly value: string;
  readonly fieldRef: Ref<HTMLTextAreaElement>;
  readonly label: string;
  readonly className: string;
  readonly style?: CSSProperties;
  readonly onChange: (text: string, caret: number) => void;
} & Pick<
  React.TextareaHTMLAttributes<HTMLTextAreaElement>,
  'onKeyDown' | 'onFocus' | 'onBlur' | 'onCopy' | 'onCut' | 'onPaste' | 'onSelect' | 'placeholder'
>): JSX.Element {
  const { parts } = useMemo(() => coloredFormula(value), [value]);
  return (
    <div className={`sheet-field ${className}`} style={style}>
      <div className="sheet-field-words" aria-hidden>
        {parts.map((part, at) => (
          <span key={at} style={part.color ? { color: part.color } : undefined}>
            {part.text}
          </span>
        ))}
        {/* Holds the last line open after a line break. */}
        {'\u200b'}
      </div>
      <textarea
        ref={fieldRef}
        value={value}
        rows={1}
        spellCheck={false}
        autoComplete="off"
        aria-label={label}
        onChange={(event) => onChange(event.target.value, event.target.selectionStart)}
        {...events}
      />
    </div>
  );
}

export interface Suggestions {
  readonly names: readonly string[];
  readonly at: number;
  readonly start: number;
}

/** The functions to choose from, or what the one being written takes. */
export function useSuggestions(
  text: string | null,
  caret: number,
  onTake: (text: string, caret: number) => void,
): {
  readonly list: JSX.Element | null;
  /** True when the key was meant for the list. */
  readonly onKey: (event: KeyboardEvent) => boolean;
} {
  const { t, effectiveLocale } = useI18n();
  const [picked, setPicked] = useState(0);
  const [away, setAway] = useState<string | null>(null);
  const chosen = useRef<HTMLButtonElement | null>(null);
  const word = text === null ? null : functionBeing(text, caret);
  const names = useMemo(() => (word ? functionsFor(word.word) : []), [word?.word]); // eslint-disable-line react-hooks/exhaustive-deps -- the word is all it is made from
  useEffect(() => setPicked(0), [word?.word]);
  useEffect(() => chosen.current?.scrollIntoView({ block: 'nearest' }), [picked]);
  const isOpen = word !== null && names.length > 0 && away !== text;
  const take = (name: string): void => {
    if (!word || text === null) return;
    const next = `${text.slice(0, word.start)}${name}(${text.slice(caret)}`;
    onTake(next, word.start + name.length + 1);
  };
  const around = text === null || isOpen ? null : functionAround(text, caret);
  const help = around && helpFor(around.name, effectiveLocale);
  const list = isOpen ? (
    <div
      className="sheet-suggest"
      role="listbox"
      aria-label={t('sheets.functions')}
      data-own="suggest"
    >
      {names.map((name, at) => {
        const { args, what } = helpFor(name, effectiveLocale)!;
        return (
          <button
            key={name}
            ref={at === picked ? chosen : null}
            type="button"
            role="option"
            aria-selected={at === picked}
            title={`${name}(${args})`}
            onPointerDown={(event) => {
              event.preventDefault();
              take(name);
            }}
          >
            <b>{name}</b>
            <span>{what}</span>
          </button>
        );
      })}
    </div>
  ) : help && help.args ? (
    <div className="sheet-hint" data-own="suggest">
      {around!.name}(
      {help.args.split(', ').map((arg, at, all) => {
        const isNow = at === around!.part || (arg === '…' && around!.part >= at);
        return (
          <span key={at}>
            <span data-now={isNow || undefined}>{arg}</span>
            {at < all.length - 1 && ', '}
          </span>
        );
      })}
      )<i>{help.what}</i>
    </div>
  ) : null;
  const onKey = (event: KeyboardEvent): boolean => {
    if (!isOpen || event.nativeEvent.isComposing) return false;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const by = event.key === 'ArrowDown' ? 1 : -1;
      setPicked((now) => (now + by + names.length) % names.length);
    } else if (event.key === 'Tab' || event.key === 'Enter') take(names[picked]!);
    else if (event.key === 'Escape') setAway(text);
    else return false;
    event.preventDefault();
    event.stopPropagation();
    return true;
  };
  return { list, onKey };
}
