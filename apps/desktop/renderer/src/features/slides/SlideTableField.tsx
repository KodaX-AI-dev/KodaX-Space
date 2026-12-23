// A table to type in where it stands: press a cell and write, Tab to the next one, drag across
// several to change them together. The strips and plus signs around it add, remove and resize.

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from 'react';
import { Plus } from 'lucide-react';
import {
  cellBlock,
  cellsOfRow,
  inBlock,
  slideCellText,
  wholeBlock,
  type CellBlock,
  type SlideStyle,
  type SlideTable,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { evenWidths, growBy, insertLine, pasteInto, type TableChange } from './slideData.js';
import { SlideTableBody } from './SlidePageView.js';
import {
  isCell,
  pickCells,
  staysTyping,
  tableNow,
  useSlidePart,
  type Point,
  type Typing,
} from './slidePart.js';
import { SlideTextField } from './SlideTextField.js';

interface Place {
  readonly row: number;
  readonly column: number;
}

const between = (at: number, [from, to]: readonly [number, number]): boolean =>
  at >= from && at <= to;
const blockOf = (a: Place, b: Place): CellBlock => ({
  rows: [Math.min(a.row, b.row), Math.max(a.row, b.row)],
  columns: [Math.min(a.column, b.column), Math.max(a.column, b.column)],
});
const placeOf = (target: EventTarget | null): Place | null => {
  const cell = (target as HTMLElement | null)?.closest<HTMLElement>('[data-cell]');
  const [row, column] = cell?.dataset.cell?.split(':').map(Number) ?? [];
  return row === undefined || column === undefined ? null : { row, column };
};

/** Takes over what was typed into a cell, with the height the table has come to need for it. */
export function takeTyped(
  table: SlideTable,
  drawn: HTMLElement | null | undefined,
  onTable: (change: TableChange, height?: number) => void,
): void {
  const { part, setPart } = useSlidePart.getState();
  if (part?.kind !== 'cells' || part.id !== table.id || !part.typing) return;
  const { rows, cells = [] } = tableNow(table, part);
  setPart({ ...part, typing: null });
  if (rows === table.rows) return;
  const height = drawn ? Math.ceil((drawn.offsetHeight / drawn.offsetWidth) * table.w) : 0;
  onTable({ rows, cells }, height > table.h + 1 ? height : undefined);
}

/** Whether the caret stands in the first or the last line of its cell. */
function caretLine(field: HTMLElement): { readonly top: boolean; readonly bottom: boolean } {
  const caret = window.getSelection()?.getRangeAt(0).getClientRects()[0];
  const area = field.getBoundingClientRect();
  if (!caret) return { top: true, bottom: true };
  const near = caret.height * 0.7;
  return { top: caret.top - area.top < near, bottom: area.bottom - caret.bottom < near };
}

function CellField({
  table,
  row,
  column,
  style,
  from,
  turn,
  onLeave,
}: Place & {
  readonly table: SlideTable;
  readonly style: SlideStyle;
  readonly from: Point | 'end' | null;
  readonly turn: number;
  readonly onLeave: () => void;
}): JSX.Element {
  const { t } = useI18n();
  // Kept while nothing about it changes: the field is drawn anew with every new one.
  const text = useMemo(() => slideCellText(table, row, column, style), [table, row, column, style]);
  const onWords = (typing: Typing | null): void => {
    const { part, setPart } = useSlidePart.getState();
    if (typing && part?.kind === 'cells' && part.turn === turn) setPart({ ...part, typing });
  };
  return (
    <SlideTextField
      element={text}
      style={style}
      at={from}
      label={t('slides.edit.cell', { row: row + 1, column: column + 1 })}
      onWords={onWords}
      onLeave={onLeave}
    />
  );
}

export function SlideTableField({
  element,
  style,
  at,
  onTable,
  onLeave,
}: {
  readonly element: SlideTable;
  readonly style: SlideStyle;
  /** Where the pointer was: the cell to start in. Without it, the first. */
  readonly at: Point | null;
  readonly onTable: (change: TableChange, height?: number) => void;
  readonly onLeave: () => void;
}): JSX.Element {
  const root = useRef<HTMLDivElement | null>(null);
  /** The cell the pointer went down in, until it is let go, and whether that is how one got in. */
  const from = useRef<(Place & { readonly entered: boolean }) | null>(null);
  const part = useSlidePart((state) =>
    state.part?.kind === 'cells' && state.part.id === element.id ? state.part : null,
  );
  const single = part !== null && isCell(element, part);
  const several = part !== null && !single;
  const latest = useRef({ element, onTable });
  latest.current = { element, onTable };

  const keep = (): void =>
    takeTyped(
      latest.current.element,
      root.current?.firstElementChild as HTMLElement | null,
      latest.current.onTable,
    );
  const pick = (block: CellBlock, start: Point | 'end' | null = null): void => {
    keep();
    pickCells(latest.current.element, block, start);
  };

  useLayoutEffect(() => {
    const first = at && placeOf(document.elementFromPoint(at.x, at.y));
    const start = first ?? { row: 0, column: 0 };
    pick(blockOf(start, start), first ? at : null);
    return () => {
      keep();
      useSlidePart.getState().setPart(null);
    };
    // One field is one sitting in the table.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Taking a change back can join, split or remove the very cells someone is in.
  useLayoutEffect(() => {
    if (!part) return;
    const last = [element.rows.length - 1, element.rows[0]!.length - 1] as const;
    const inside = (lines: readonly [number, number], end: number) =>
      [Math.min(lines[0], end), Math.min(lines[1], end)] as const;
    const there = { rows: inside(part.rows, last[0]), columns: inside(part.columns, last[1]) };
    const { rows, columns } = wholeBlock(element, there);
    if (rows.join() !== part.rows.join() || columns.join() !== part.columns.join())
      pickCells(element, there, 'end');
  }, [element, part]);
  // A block of cells has no caret in it; the keys go to the table then.
  useEffect(() => {
    if (!several) return;
    window.getSelection()?.removeAllRanges();
    if (!document.activeElement?.closest('[data-keeps-typing]'))
      root.current?.focus({ preventScroll: true });
  }, [several, part?.turn]);

  /** The next cell to be seen, or the one before; past the last one there is a new row. */
  const step = (by: 1 | -1): void => {
    if (!part) return;
    const all = element.rows.flatMap((_, row) => cellsOfRow(element, row));
    const here = all.findIndex(
      ({ rows, columns }) => rows[0] === part.rows[0] && columns[0] === part.columns[0],
    );
    const next = all[here + by];
    if (next) return pick(next);
    const end = element.rows.length;
    if (by < 0 || end >= 30) return;
    onTable(insertLine(tableNow(element, part), 'row', end), growBy(element, 'row'));
    pickCells(element, { rows: [end, end], columns: [0, 0] });
  };
  /** Keys that leave a cell are taken before the field in it sees them. */
  const onKeyDownCapture = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.nativeEvent.isComposing || !part) return;
    if (event.key === 'Tab') {
      step(event.shiftKey ? -1 : 1);
    } else if (event.key.startsWith('Arrow')) {
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const { rows, columns, typing } = part;
      const { top, bottom } = single
        ? caretLine(event.target as HTMLElement)
        : { top: true, bottom: true };
      const [first, last] = [typing?.end === 0, typing?.start === typing?.words.text.length];
      const to = {
        ArrowUp: top && { row: rows[0] - 1, column: columns[0] },
        ArrowDown: bottom && { row: rows[1] + 1, column: columns[0] },
        ArrowLeft: (several || first) && { row: rows[0], column: columns[0] - 1 },
        ArrowRight: (several || last) && { row: rows[0], column: columns[1] + 1 },
      }[event.key];
      if (!to || element.rows[to.row]?.[to.column] === undefined) return;
      pick(cellBlock(element, to.row, to.column), 'end');
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };
  /** What a chosen block does with the keys; a cell someone types in has its own ways. */
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    const key = event.key.toLowerCase();
    if ((event.metaKey || event.ctrlKey) && 'biuz'.includes(key)) return;
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      const holder = root.current?.closest<HTMLElement>('[data-slide-element]');
      onLeave();
      holder?.focus();
    } else if (several && (event.key === 'Delete' || event.key === 'Backspace')) {
      event.preventDefault();
      onTable({
        rows: element.rows.map((row, y) => row.map((text, x) => (inBlock(part, y, x) ? '' : text))),
      });
    }
  };
  const onCopy = (event: ClipboardEvent): void => {
    if (!several) return;
    event.preventDefault();
    const lines = element.rows
      .filter((_, row) => between(row, part.rows))
      .map((row) => row.filter((_, column) => between(column, part.columns)).join('\t'));
    event.clipboardData.setData('text/plain', lines.join('\n'));
  };
  const onPaste = (event: ClipboardEvent): void => {
    const text = event.clipboardData.getData('text/plain');
    if (!part || (single && !/[\t\n]/.test(text.trim()))) return;
    event.preventDefault();
    const [row, column] = [part.rows[0], part.columns[0]];
    onTable(pasteInto(tableNow(element, part), row, column, text));
    pickCells({ ...element, cells: [] }, { rows: [row, row], columns: [column, column] }, 'end');
  };

  return (
    <div
      ref={root}
      tabIndex={-1}
      className="slide-table-field h-full w-full !shadow-none !outline-none"
      data-testid="slide-table-field"
      onKeyDownCapture={onKeyDownCapture}
      onKeyDown={onKeyDown}
      onCopy={onCopy}
      onPaste={onPaste}
      onBlurCapture={(event) => {
        // From one cell to another, or out of a cell to mark several, is not leaving.
        if (from.current || root.current?.contains(event.relatedTarget as Node | null))
          event.stopPropagation();
      }}
      onBlur={(event) => {
        if (!staysTyping(event.relatedTarget)) onLeave();
      }}
    >
      <SlideTableBody
        element={element}
        style={style}
        field={(row, column) =>
          single && part.rows[0] === row && part.columns[0] === column ? (
            <CellField
              key={part.turn}
              {...{ table: element, row, column, style, onLeave }}
              from={part.from}
              turn={part.turn}
            />
          ) : null
        }
        cellProps={(row, column) => ({
          ...{
            'data-active': single && part.rows[0] === row && part.columns[0] === column,
            'data-picked': several && inBlock(part, row, column),
          },
          onPointerDown: (event: PointerEvent) => {
            event.stopPropagation();
            const here = { row, column };
            // The menu is about the cell under the pointer, or about all that are chosen.
            if (event.button === 2 && !(part && inBlock(part, row, column)))
              pick(blockOf(here, here), 'end');
            if (event.button !== 0) return;
            if (event.shiftKey && part)
              return pick(blockOf({ row: part.rows[0], column: part.columns[0] }, here));
            const entered = !(single && inBlock(part, row, column));
            from.current = { ...here, entered };
            window.addEventListener('pointerup', () => (from.current = null), { once: true });
            if (entered) pick(blockOf(here, here), { x: event.clientX, y: event.clientY });
          },
          onPointerMove: ({ clientX, clientY, currentTarget }) => {
            // The browser marks words only in a field that was there before the press.
            if (!from.current?.entered || !single || !inBlock(part, row, column)) return;
            const spot = document.caretRangeFromPoint(clientX, clientY);
            const selection = window.getSelection();
            if (spot && selection?.anchorNode && currentTarget.contains(spot.startContainer))
              selection.extend(spot.startContainer, spot.startOffset);
          },
          onMouseDown: (event) => {
            // Beside the words the press has already put the caret where it belongs.
            const words = (event.target as HTMLElement).closest('[contenteditable]');
            if (event.button === 0 && !words) event.preventDefault();
          },
          onPointerEnter: () => {
            const start = from.current;
            if (!start || (start.row === row && start.column === column && !several)) return;
            pick(blockOf(start, { row, column }), 'end');
          },
        })}
      />
    </div>
  );
}

interface Lines {
  /** Where each row ends, in shares of the table's height. */
  readonly rows: readonly number[];
  readonly columns: readonly number[];
}

/** What surrounds a table on the page: strips to pick rows and columns, borders to drag, plus signs. */
export function SlideTableTools({
  element,
  canvas,
  editing,
  onPick,
  onAdd,
  onDragBorder,
}: {
  readonly element: SlideTable;
  readonly canvas: RefObject<HTMLElement | null>;
  /** Someone is in the table; before that only the plus signs show. */
  readonly editing: boolean;
  readonly onPick: (block: CellBlock) => void;
  readonly onAdd: (along: 'row' | 'column') => void;
  /** The line below a row, or to the right of a column. */
  readonly onDragBorder: (
    event: PointerEvent<HTMLElement>,
    along: 'row' | 'column',
    at: number,
  ) => void;
}): JSX.Element {
  const { t } = useI18n();
  const [heights, setHeights] = useState<readonly number[]>([]);
  const part = useSlidePart((state) => (state.part?.kind === 'cells' ? state.part : null));
  // Measured after every drawing, and set only when something is of another height.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const table = canvas.current?.querySelector(`[data-slide-element="${element.id}"] table`);
    const all = (table as HTMLElement | null)?.offsetHeight ?? 1;
    const next = [...(table?.querySelectorAll('tr') ?? [])].map((row) => row.offsetHeight / all);
    if (next.join() !== heights.join()) setHeights(next);
  });
  const ends = (sizes: readonly number[]): readonly number[] =>
    sizes.map((_, at) => sizes.slice(0, at + 1).reduce((sum, size) => sum + size, 0));
  const lines: Lines = { rows: ends(heights), columns: ends(evenWidths(element)) };
  const [lastRow, lastColumn] = [element.rows.length - 1, element.rows[0]!.length - 1];
  const strip = (along: 'row' | 'column', at: number): JSX.Element => {
    const all = along === 'row' ? lines.rows : lines.columns;
    const [from, to] = [(all[at - 1] ?? 0) * 100, all[at]! * 100];
    const block: CellBlock =
      along === 'row'
        ? { rows: [at, at], columns: [0, lastColumn] }
        : { rows: [0, lastRow], columns: [at, at] };
    const on =
      part !== null &&
      between(at, along === 'row' ? part.rows : part.columns) &&
      (along === 'row'
        ? part.columns[0] === 0 && part.columns[1] === lastColumn
        : part.rows[0] === 0 && part.rows[1] === lastRow);
    return (
      <button
        key={`${along}${at}`}
        type="button"
        aria-label={t(along === 'row' ? 'slides.table.pickRow' : 'slides.table.pickColumn', {
          number: at + 1,
        })}
        aria-pressed={on}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          const first = event.shiftKey && part ? part : block;
          onPick({
            rows: [Math.min(first.rows[0], block.rows[0]), Math.max(first.rows[1], block.rows[1])],
            columns: [
              Math.min(first.columns[0], block.columns[0]),
              Math.max(first.columns[1], block.columns[1]),
            ],
          });
        }}
        className={`no-ix slide-table-strip slide-table-strip--${along}`}
        style={
          along === 'row'
            ? { top: `${from}%`, height: `${to - from}%` }
            : { left: `${from}%`, width: `${to - from}%` }
        }
      />
    );
  };
  /** The line below a row or beside a column, with gaps where a joined cell lies across it. */
  const border = (along: 'row' | 'column', at: number): JSX.Element => {
    const [own, other] =
      along === 'row' ? [lines.rows, lines.columns] : [lines.columns, lines.rows];
    return (
      <span
        key={`${along}-${at}`}
        data-handle={`${along}-${at + 1}`}
        onPointerDown={(event) => onDragBorder(event, along, at)}
        className={`slide-table-border slide-table-border--${along}`}
        style={{ [along === 'row' ? 'top' : 'left']: `${own[at]! * 100}%` }}
      >
        {other.map((end, place) => {
          const [row, column] = along === 'row' ? [at, place] : [place, at];
          const cell = cellBlock(element, row, column);
          if ((along === 'row' ? cell.rows : cell.columns)[1] > at) return null;
          const start = other[place - 1] ?? 0;
          const [from, size] = [`${start * 100}%`, `${(end - start) * 100}%`];
          return (
            <i
              key={place}
              style={along === 'row' ? { left: from, width: size } : { top: from, height: size }}
            />
          );
        })}
      </span>
    );
  };
  return (
    <span className="contents" data-keeps-typing onMouseDown={(event) => event.preventDefault()}>
      {editing && heights.map((_, at) => strip('row', at))}
      {editing && lines.columns.map((_, at) => strip('column', at))}
      {lines.columns.slice(0, -1).map((_, column) => border('column', column))}
      {/* Outside of the table its last line is the handle for all of it. */}
      {lines.rows.slice(0, editing ? undefined : -1).map((_, row) => border('row', row))}
      {(['row', 'column'] as const).map((along) => (
        <button
          key={along}
          type="button"
          disabled={along === 'row' ? lastRow >= 29 : lastColumn >= 11}
          title={t(along === 'row' ? 'slides.edit.addRow' : 'slides.edit.addColumn')}
          aria-label={t(along === 'row' ? 'slides.edit.addRow' : 'slides.edit.addColumn')}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => onAdd(along)}
          className={`no-ix slide-table-add slide-table-add--${along}`}
        >
          <Plus className="h-3 w-3" strokeWidth={2.5} aria-hidden />
        </button>
      ))}
    </span>
  );
}
