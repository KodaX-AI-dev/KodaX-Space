// The words a cell takes: picking one of them, and changing which there are.

import { useRef, useState } from 'react';
import { Check, GripVertical, Pencil, Plus, X } from 'lucide-react';
import { OPTION_COLORS, optionColor, type SheetOption } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';
import { FloatingPanel, SlidePopover } from '../slides/SlidePopover.js';

export function SheetPickOption({
  options,
  value,
  near,
  onChoose,
  onEdit,
  onClose,
}: {
  readonly options: readonly SheetOption[];
  readonly value: string;
  readonly near: () => DOMRect;
  readonly onChoose: (text: string) => void;
  readonly onEdit: () => void;
  readonly onClose: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const list = useRef<HTMLDivElement | null>(null);
  return (
    <FloatingPanel
      near={near}
      onClose={onClose}
      testId="sheet-option-menu"
      className="min-w-[168px] !p-1.5"
      focus='[data-first="true"]'
    >
      <div
        ref={list}
        className="max-h-[300px] overflow-y-auto"
        onKeyDown={(event) => {
          event.stopPropagation();
          const by = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
          if (by === 0) return;
          event.preventDefault();
          const items = [...list.current!.querySelectorAll('button')];
          items[
            (items.indexOf(document.activeElement as HTMLButtonElement) + by + items.length) %
              items.length
          ]?.focus();
        }}
      >
        {options.map((option, at) => (
          <button
            key={option.text}
            type="button"
            data-first={
              value === option.text || (at === 0 && !options.some((one) => one.text === value))
            }
            onClick={() => onChoose(option.text)}
            className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] outline-none hover:bg-hover-bg focus:bg-hover-bg"
          >
            <span
              className="truncate rounded-full px-2.5 leading-[22px] text-[#1f2328]"
              style={{ background: option.color }}
            >
              {option.text}
            </span>
            {value === option.text && (
              <Check className="ml-auto h-3.5 w-3.5 text-accent-ink" aria-hidden />
            )}
          </button>
        ))}
        {value !== '' && (
          <button
            type="button"
            onClick={() => onChoose('')}
            className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-[13px] text-fg-muted outline-none hover:bg-hover-bg focus:bg-hover-bg"
          >
            <X className="h-3.5 w-3.5" aria-hidden />
            {t('sheets.options.clear')}
          </button>
        )}
      </div>
      <div className="mx-1 my-1 h-px bg-border-default" />
      <button
        type="button"
        onClick={onEdit}
        className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-[13px] text-fg-secondary hover:bg-hover-bg"
      >
        <Pencil className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
        {t('sheets.options.edit')}
      </button>
    </FloatingPanel>
  );
}

const SETS: readonly MessageKey[] = [
  'sheets.options.set.progress',
  'sheets.options.set.priority',
  'sheets.options.set.approval',
  'sheets.options.set.yesno',
];
const wordsOf = (text: string): readonly string[] => text.split('|');

export function SheetOptionsPanel({
  options,
  near,
  onDone,
  onRemove,
  onClose,
}: {
  /** Null for cells that take anything so far. */
  readonly options: readonly SheetOption[] | null;
  readonly near: () => DOMRect;
  readonly onDone: (options: readonly SheetOption[]) => void;
  readonly onRemove: () => void;
  readonly onClose: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const colored = (words: readonly string[]): SheetOption[] =>
    words.map((text, at) => ({ text, color: optionColor(text, at) }));
  const [list, setList] = useState<readonly SheetOption[]>(
    options ?? colored(wordsOf(t(SETS[0]!))),
  );
  const dragged = useRef<number | null>(null);
  const kept = list
    .map((option) => ({ ...option, text: option.text.trim() }))
    .filter((option) => option.text !== '');
  const set = (at: number, edit: Partial<SheetOption>): void =>
    setList(list.map((option, i) => (i === at ? { ...option, ...edit } : option)));
  const add = (): void =>
    setList([...list, { text: '', color: OPTION_COLORS[list.length % OPTION_COLORS.length]! }]);
  return (
    <FloatingPanel near={near} stays onClose={onClose} testId="sheet-options" className="w-[272px]">
      <h3 className="mb-2 text-[13px] font-medium text-fg-primary">{t('sheets.options.title')}</h3>
      {!options && (
        <div className="mb-2.5 flex flex-wrap gap-1">
          {SETS.map((key) => (
            <button
              key={key}
              type="button"
              className="slide-field slide-field--button !h-6 !px-2 !text-[11px]"
              onClick={() => setList(colored(wordsOf(t(key))))}
            >
              {wordsOf(t(key)).slice(0, 2).join(' / ')}…
            </button>
          ))}
        </div>
      )}
      <div className="max-h-[260px] space-y-1 overflow-y-auto">
        {list.map((option, at) => (
          <div
            key={at}
            className="flex items-center gap-1"
            onDragOver={(event) => event.preventDefault()}
            onDrop={() => {
              if (dragged.current === null || dragged.current === at) return;
              const next = [...list];
              const [moved] = next.splice(dragged.current, 1);
              next.splice(at, 0, moved!);
              setList(next);
            }}
          >
            <span
              draggable
              onDragStart={() => (dragged.current = at)}
              className="cursor-grab text-fg-faint"
              aria-hidden
            >
              <GripVertical className="h-3.5 w-3.5" />
            </span>
            <SlidePopover
              label={t('sheets.options.color')}
              className="w-[156px]"
              buttonClass="slide-tool !px-1"
              button={
                <span
                  className="h-4 w-4 rounded-full border border-border-default"
                  style={{ background: option.color }}
                  aria-hidden
                />
              }
            >
              {(close) => (
                <div className="slide-dots">
                  {OPTION_COLORS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      aria-label={color}
                      aria-pressed={color === option.color}
                      className="slide-dot"
                      style={{ background: color }}
                      onClick={() => {
                        close();
                        set(at, { color });
                      }}
                    />
                  ))}
                </div>
              )}
            </SlidePopover>
            <input
              value={option.text}
              maxLength={60}
              autoFocus={option.text === '' && at === list.length - 1}
              aria-label={t('sheets.options.word')}
              placeholder={t('sheets.options.word')}
              onChange={(event) => set(at, { text: event.target.value })}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) add();
              }}
              className="h-7 min-w-0 flex-1 rounded-md bg-surface-2 px-2 text-[13px] text-fg-primary outline-none focus:ring-1 focus:ring-accent-border"
            />
            <button
              type="button"
              className="slide-tool"
              aria-label={t('common.delete')}
              onClick={() => setList(list.filter((_, i) => i !== at))}
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          </div>
        ))}
      </div>
      <button type="button" onClick={add} className="slide-field slide-field--button mt-2">
        <Plus className="h-3.5 w-3.5" aria-hidden />
        {t('sheets.options.add')}
      </button>
      <div className="mt-3 flex justify-end gap-1.5">
        {options && (
          <button type="button" onClick={onRemove} className="slide-tool mr-auto !px-2">
            {t('sheets.options.remove')}
          </button>
        )}
        <button type="button" onClick={onClose} className="slide-tool !px-2.5">
          {t('common.cancel')}
        </button>
        <button
          type="button"
          disabled={kept.length === 0}
          onClick={() => onDone(kept)}
          className="btn-accent h-7 rounded-md px-3 text-xs disabled:opacity-40"
        >
          {t('common.confirm')}
        </button>
      </div>
    </FloatingPanel>
  );
}
