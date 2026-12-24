import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import type { SlideChange } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { FloatingPanel } from './SlidePopover.js';
import {
  addColumn,
  addRow,
  badCells,
  canGrow,
  canShrink,
  gridChange,
  gridOf,
  pasteCells,
  removeColumn,
  removeRow,
  setCell,
  type DataElement,
  type Grid,
} from './slideData.js';

const cellButton =
  'inline-flex h-7 items-center justify-center rounded-md text-fg-muted hover:bg-hover-bg hover:text-fg-primary disabled:invisible';

/** The numbers behind a chart, beside the chart. Each finished number shows on the page at once. */
export function SlideChartData({
  pageId,
  element,
  name,
  near,
  onChange,
  onClose,
}: {
  readonly pageId: string;
  readonly element: Extract<DataElement, { type: 'chart' }>;
  readonly name: string;
  /** Where the chart is, when it is not on a slide. */
  readonly near?: () => DOMRect;
  readonly onChange: (changes: readonly SlideChange[]) => void;
  readonly onClose: () => void;
}): JSX.Element {
  const { t } = useI18n();
  // What is being typed. Once it is in the deck, the deck is what is shown.
  const [typed, setTyped] = useState<Grid | null>(null);
  const stored = gridOf(element);
  const grid = typed ?? stored;
  const bad = badCells(element, grid);
  const commit = (next: Grid): void => {
    const change = gridChange(pageId, element, next);
    if (!change) return setTyped(next);
    setTyped(null);
    if (JSON.stringify(next) !== JSON.stringify(stored)) onChange([change]);
  };
  const columns = grid[0]!.length;
  return (
    <FloatingPanel
      near={
        near ??
        (() =>
          document
            .querySelector(`[data-testid="slides-stage"] [data-slide-element="${element.id}"]`)!
            .getBoundingClientRect())
      }
      side="right"
      onClose={onClose}
      testId="slide-data"
      className="flex max-h-[min(440px,70vh)] w-[420px] flex-col !p-0"
    >
      <div className="contents" onKeyDown={(event) => event.stopPropagation()}>
        <header className="flex h-10 shrink-0 items-center gap-2 border-b border-border-default pl-4 pr-2">
          <h3 className="text-[13px] font-medium text-fg-primary">{name}</h3>
          <span
            className={`min-w-0 flex-1 truncate text-xs ${bad.size > 0 ? 'text-danger' : 'text-fg-muted'}`}
          >
            {t(bad.size > 0 ? 'slides.edit.notNumber' : 'slides.edit.pasteHint')}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="slide-tool"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </header>
        <div className="min-h-0 overflow-auto p-3">
          <table className="w-full border-collapse text-xs tabular-nums">
            <tbody>
              {grid.map((row, y) => (
                <tr key={y}>
                  {row.map((cell, x) => (
                    <td key={x} className="border border-border-default p-0">
                      {y === 0 && x === 0 ? null : (
                        <input
                          // A new value from outside, such as undo, replaces what the field shows.
                          key={cell}
                          defaultValue={cell}
                          maxLength={60}
                          aria-label={t('slides.edit.cell', { row: y + 1, column: x + 1 })}
                          aria-invalid={bad.has(`${y}:${x}`)}
                          onBlur={(event) => {
                            if (event.target.value !== cell)
                              commit(setCell(grid, y, x, event.target.value));
                          }}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' && !event.nativeEvent.isComposing)
                              event.currentTarget.blur();
                          }}
                          onPaste={(event) => {
                            const text = event.clipboardData.getData('text/plain');
                            if (!/[\t\n]/.test(text.trim())) return;
                            event.preventDefault();
                            commit(pasteCells(element, grid, y, x, text));
                          }}
                          className={`h-8 w-full min-w-[84px] bg-transparent px-2 text-fg-primary outline-none focus:bg-accent-soft aria-[invalid=true]:bg-danger/15 ${
                            x === 0 ? 'text-left' : 'text-right'
                          } ${y === 0 ? 'font-medium' : ''}`}
                        />
                      )}
                    </td>
                  ))}
                  <td className="w-8 pl-1">
                    <button
                      type="button"
                      disabled={y === 0 || !canShrink(element, grid, 'row')}
                      onClick={() => commit(removeRow(grid, y))}
                      aria-label={t('slides.edit.removeRow', { row: y + 1 })}
                      className={`${cellButton} w-7`}
                    >
                      <X className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </td>
                </tr>
              ))}
              <tr>
                {Array.from({ length: columns }, (_, x) => (
                  <td key={x} className="pt-1 text-center">
                    <button
                      type="button"
                      disabled={x === 0 || !canShrink(element, grid, 'column')}
                      onClick={() => commit(removeColumn(grid, x))}
                      aria-label={t('slides.edit.removeColumn', { column: x + 1 })}
                      className={`${cellButton} w-7`}
                    >
                      <X className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
          <div className="mt-1 flex gap-1 text-xs">
            <button
              type="button"
              disabled={!canGrow(element, grid, 'row')}
              onClick={() => commit(addRow(grid))}
              className={`${cellButton} gap-1 px-2`}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden />
              {t('slides.edit.addRow')}
            </button>
            <button
              type="button"
              disabled={!canGrow(element, grid, 'column')}
              onClick={() => commit(addColumn(grid))}
              className={`${cellButton} gap-1 px-2`}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden />
              {t('slides.edit.addColumn')}
            </button>
          </div>
        </div>
      </div>
    </FloatingPanel>
  );
}
