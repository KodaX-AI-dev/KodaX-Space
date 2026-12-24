// Every function with what it does, for whoever does not know its name.

import { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';
import { SlidePopover } from '../slides/SlidePopover.js';
import { keepsTyping } from '../slides/slidePart.js';
import { functionsFor, helpFor, SHEET_HELP_GROUPS } from './sheetHelp.js';

const FIELD =
  'h-8 w-full rounded-md bg-surface-2 px-2.5 text-[13px] text-fg-primary outline-none placeholder:text-fg-muted focus:ring-1 focus:ring-accent-border';

export function SheetFunctions({
  onChoose,
}: {
  readonly onChoose: (name: string) => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <span {...keepsTyping}>
      <SlidePopover
        label={t('sheets.functions.find')}
        testId="sheet-functions"
        className="w-[332px] !p-2"
        buttonClass="slide-tool sheet-fx"
        button="fx"
      >
        {(close) => (
          <Functions
            onChoose={(name) => {
              close();
              onChoose(name);
            }}
          />
        )}
      </SlidePopover>
    </span>
  );
}

function Functions({ onChoose }: { readonly onChoose: (name: string) => void }): JSX.Element {
  const { t, effectiveLocale } = useI18n();
  const [query, setQuery] = useState('');
  const list = useRef<HTMLDivElement | null>(null);
  const field = useRef<HTMLInputElement | null>(null);
  // It cannot take the keyboard before the panel is in its place.
  useEffect(() => void requestAnimationFrame(() => field.current?.focus()), []);
  const groups = useMemo((): readonly (readonly [MessageKey | null, readonly string[]])[] => {
    const wanted = query.trim();
    return wanted === '' ? SHEET_HELP_GROUPS : [[null, functionsFor(wanted, effectiveLocale, 40)]];
  }, [query, effectiveLocale]);
  const isEmpty = groups.every(([, names]) => names.length === 0);
  const go = (event: React.KeyboardEvent): void => {
    event.stopPropagation();
    const by = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    const items = [...list.current!.querySelectorAll('button')];
    if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
      if (event.nativeEvent.isComposing) return;
      // The keyboard goes to the cell, which would get the line break as well.
      event.preventDefault();
      items[0]?.click();
      return;
    }
    if (by === 0) return;
    event.preventDefault();
    items[items.indexOf(document.activeElement as HTMLButtonElement) + by]?.focus();
  };
  return (
    <div onKeyDown={go}>
      <input
        ref={field}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={t('sheets.functions.what')}
        aria-label={t('sheets.functions.what')}
        className={FIELD}
      />
      <div ref={list} className="mt-1.5 max-h-[320px] overflow-y-auto overscroll-contain">
        {isEmpty && <p className="px-2 py-3 text-xs text-fg-muted">{t('sheets.functions.none')}</p>}
        {groups.map(([label, names]) => (
          <div key={label ?? 'found'}>
            {label && <h4 className="px-2 pb-1 pt-2.5 text-xs text-fg-muted">{t(label)}</h4>}
            {names.map((name) => (
              <button
                key={name}
                type="button"
                onClick={() => onChoose(name)}
                className="flex w-full items-baseline gap-2.5 rounded-md px-2 py-1.5 text-left outline-none hover:bg-hover-bg focus:bg-hover-bg"
              >
                <b className="text-xs font-semibold text-fg-primary">{name}</b>
                <span className="min-w-0 flex-1 truncate text-xs text-fg-muted">
                  {helpFor(name, effectiveLocale)!.what}
                </span>
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
