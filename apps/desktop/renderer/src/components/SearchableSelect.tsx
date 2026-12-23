import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import { isImeComposing, usePopoverDismiss } from '../lib/uiInteraction.js';

export interface SearchableSelectOption {
  readonly value: string;
  readonly label: string;
  readonly badge?: string;
  readonly muted?: boolean;
  readonly mono?: boolean;
  readonly searchText?: string;
}

export interface SearchableSelectProps {
  readonly value: string;
  readonly options: readonly SearchableSelectOption[];
  readonly onChange: (value: string) => void;
  readonly disabled?: boolean;
  readonly ariaLabel: string;
  readonly searchPlaceholder?: string;
  readonly emptySearchLabel?: string;
  /** Show inline search input when option count reaches this threshold (KBot parity: 6). */
  readonly searchThreshold?: number;
  readonly className?: string;
  readonly testId?: string;
}

export function filterSearchableOptions(
  options: readonly SearchableSelectOption[],
  query: string,
): readonly SearchableSelectOption[] {
  const terms = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length > 0);
  if (terms.length === 0) return options;
  return options.filter((opt) => {
    const haystack = `${opt.label} ${opt.value} ${opt.badge ?? ''} ${opt.searchText ?? ''}`.toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

/**
 * Calm, F054-aligned combobox select that stays compact for short lists and
 * automatically exposes an inline multi-term search filter for lists >= 6 items.
 */
export function SearchableSelect({
  value,
  options,
  onChange,
  disabled = false,
  ariaLabel,
  searchPlaceholder = 'Search...',
  emptySearchLabel = 'No matching options',
  searchThreshold = 6,
  className = '',
  testId,
}: SearchableSelectProps): JSX.Element {
  const listboxId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const showSearch = options.length >= searchThreshold;
  const filtered = useMemo(
    () => (showSearch ? filterSearchableOptions(options, query) : options),
    [options, query, showSearch],
  );
  const selectedOption = options.find((opt) => opt.value === value) ?? options[0];

  const closeAndRestore = (): void => {
    setOpen(false);
    setQuery('');
    requestAnimationFrame(() => triggerRef.current?.focus());
  };

  usePopoverDismiss({
    open,
    containerRef: rootRef,
    onClose: () => {
      setOpen(false);
      setQuery('');
    },
    restoreFocusRef: triggerRef,
  });

  useEffect(() => {
    if (!open) return;
    const currentIdx = filtered.findIndex((opt) => opt.value === value);
    setActiveIndex(currentIdx >= 0 ? currentIdx : 0);
    if (showSearch) {
      requestAnimationFrame(() => searchInputRef.current?.focus());
    }
  }, [open, showSearch]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setActiveIndex((prev) => {
      if (filtered.length === 0) return 0;
      return Math.min(prev, filtered.length - 1);
    });
  }, [filtered.length]);

  const commit = (nextValue: string): void => {
    setOpen(false);
    setQuery('');
    if (nextValue !== value) onChange(nextValue);
    requestAnimationFrame(() => triggerRef.current?.focus());
  };

  const handleListKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (isImeComposing(event)) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (filtered.length > 0) setActiveIndex((i) => (i + 1) % filtered.length);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (filtered.length > 0) setActiveIndex((i) => (i - 1 + filtered.length) % filtered.length);
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      setActiveIndex(0);
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      setActiveIndex(Math.max(0, filtered.length - 1));
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const target = filtered[activeIndex];
      if (target) commit(target.value);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeAndRestore();
    }
  };

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-haspopup="listbox"
        disabled={disabled}
        data-testid={testId}
        onClick={() => {
          if (disabled) return;
          setOpen((prev) => !prev);
          setQuery('');
        }}
        onKeyDown={(event) => {
          if (disabled) return;
          if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
            event.preventDefault();
            setOpen(true);
            return;
          }
          if (open) handleListKeyDown(event);
        }}
        className="flex h-9 w-full items-center justify-between gap-2 rounded-lg border border-border-strong bg-surface-2 px-3 text-left text-xs text-fg-primary outline-none transition-colors hover:bg-surface-3/60 focus-visible:border-info focus-visible:ring-2 focus-visible:ring-info/30 disabled:cursor-not-allowed disabled:opacity-60"
      >
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          <span
            className={`truncate ${selectedOption?.mono ? 'font-mono' : ''} ${selectedOption?.muted ? 'text-fg-secondary' : 'text-fg-primary'}`}
          >
            {selectedOption?.label ?? value}
          </span>
          {selectedOption?.badge && (
            <span className="shrink-0 rounded border border-accent/40 bg-accent/15 px-1.5 py-0.2 text-[10px] font-medium text-accent-ink">
              {selectedOption.badge}
            </span>
          )}
        </span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-muted" strokeWidth={1.8} aria-hidden />
      </button>

      {open && (
        <div
          onKeyDown={handleListKeyDown}
          className="absolute left-0 right-0 top-full z-50 mt-1 overflow-hidden rounded-lg border border-border-strong bg-surface shadow-xl"
        >
          {showSearch && (
            <div className="flex items-center gap-2 border-b border-border-default bg-surface-2/70 px-2.5 py-1.5">
              <Search className="h-3.5 w-3.5 shrink-0 text-fg-muted" strokeWidth={1.8} aria-hidden />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIndex(0);
                }}
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
                className="min-w-0 flex-1 bg-transparent text-xs text-fg-primary outline-none placeholder:text-fg-muted"
              />
            </div>
          )}

          <div
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel}
            className="max-h-60 overflow-y-auto py-1"
          >
            {filtered.length === 0 ? (
              <div className="px-3 py-2 text-xs text-fg-muted">{emptySearchLabel}</div>
            ) : (
              filtered.map((opt, idx) => {
                const isSelected = opt.value === value;
                const isActive = idx === activeIndex;
                return (
                  <button
                    key={opt.value === '' ? '__empty__' : opt.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => commit(opt.value)}
                    className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs transition-colors ${
                      isActive ? 'bg-surface-2 text-fg-primary' : 'text-fg-secondary hover:bg-surface-2/70'
                    }`}
                  >
                    <span className="flex min-w-0 flex-1 items-center gap-1.5">
                      <span
                        className={`truncate ${opt.mono ? 'font-mono' : ''} ${opt.muted ? 'text-fg-secondary' : 'text-fg-primary'}`}
                      >
                        {opt.label}
                      </span>
                      {opt.badge && (
                        <span className="shrink-0 rounded border border-accent/40 bg-accent/15 px-1.5 py-0.2 text-[10px] font-medium text-accent-ink">
                          {opt.badge}
                        </span>
                      )}
                    </span>
                    {isSelected && (
                      <Check className="h-3.5 w-3.5 shrink-0 text-ok" strokeWidth={2} aria-hidden />
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
