// The editor of a workbook: the line with what is in the cell, the table, its tools at the foot and
// the tables along the lower edge. It works with the keys people know from Excel.

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  areaName,
  areaOf,
  cellName,
  columnName,
  filteredRows,
  hiddenRows,
  isDateFormat,
  isWholeColumns,
  isWholeRows,
  lookOf,
  MAX_SHEET_COLUMNS,
  MAX_SHEET_ROWS,
  mergeAt,
  parseArea,
  parseCell,
  ruledLooks,
  SheetCalc,
  usedArea,
  type Area,
  type CellAt,
  type SheetChange,
  type SheetComment,
} from '@kodax-space/space-ipc-schema';
import { CalendarDays, Undo2 } from 'lucide-react';
import { useI18n } from '../../i18n/I18nProvider.js';
import { useActivityState } from '../../shell/ActivitySpinner.js';
import { pushToast } from '../../store/toastStore.js';
import { useDocHeader } from '../docs/docHeader.js';
import { askAgent } from '../slides/askAgent.js';
import { isOpen } from '../slides/CommentTalk.js';
import { useDeckExpanded } from '../slides/deckExpanded.js';
import { SlideFindCard } from '../slides/SlideFindCard.js';
import { alted, command, shifted, SlideKeys, type KeyGroups } from '../slides/SlideKeys.js';
import { SlideMenu, type MenuAction } from '../slides/SlideMenu.js';
import { SlideNotice } from '../slides/SlideNotice.js';
import { StartBar } from '../slides/StartBar.js';
import { staysTyping } from '../slides/slidePart.js';
import { useAskedComments } from '../slides/useAskedComments.js';
import * as act from './sheetActions.js';
import { chartBox, chartChange, freePlace, SheetChartBar, SheetChartBox } from './SheetChartBox.js';
import { copyCells, forgetCut, isCutting, pasteCells } from './sheetClipboard.js';
import {
  acceptSheet,
  bookSaved,
  changeBook,
  endCounting,
  putBack,
  redoBook,
  setAgentCounting,
  undoBook,
  useSheetDrafts,
} from './sheetDrafts.js';
import { SheetDay } from './SheetDay.js';
import { SheetField, useSuggestions } from './SheetField.js';
import { SheetFunctions } from './SheetFunctions.js';
import { fillChanges } from './sheetFill.js';
import { SheetFilter } from './SheetFilter.js';
import { geometryOf, regionAround, type Box, type Geometry } from './sheetGeometry.js';
import {
  SheetGrid,
  type GridActs,
  type GridHandle,
  type SheetHit,
  type SheetMark,
} from './SheetGrid.js';
import { guessChart } from './sheetGuess.js';
import { sheetMenu } from './sheetMenu.js';
import { SheetOptionsPanel, SheetPickOption } from './SheetOptions.js';
import {
  ARROWS,
  cellBeside,
  isOneCell,
  nextWithin,
  pickArea,
  pickOne,
  pickTo,
  wholeColumns,
  wholeRows,
  widened,
  type SheetPick,
  type Way,
} from './sheetPick.js';
import { PlaceField } from './SheetPlace.js';
import { SheetPending, SheetPlan } from './SheetPlan.js';
import { SheetRules } from './SheetRules.js';
import { useSheetSelection } from './sheetSelection.js';
import { SheetSum, SheetTabs } from './SheetTabs.js';
import { SheetTalk } from './SheetTalk.js';
import { SheetTools } from './SheetTools.js';
import {
  canPoint,
  closedFormula,
  coloredFormula,
  formulaFor,
  editText,
  heldNext,
  isFormula,
  placeName,
  pointAt,
  type SheetTypingState,
} from './sheetTyping.js';
import { SheetViewTools, type SheetCard } from './SheetViewTools.js';
import { useAgentTables, useAsking } from './useAgentTables.js';

const keys = (): KeyGroups => [
  [
    ['sheets.keys.edit', 'F2'],
    ['sheets.keys.line', '⌥↵'],
    ['sheets.keys.all', command('↵')],
    ['sheets.keys.down', command('D')],
    ['sheets.keys.right', command('R')],
    ['sheets.insert.today', command(';')],
  ],
  [
    ['sheets.keys.end', command('→')],
    ['sheets.keys.more', '⇧ →'],
    ['sheets.keys.row', '⇧ Space'],
    ['sheets.keys.column', '⌃ Space'],
    ['slides.menu.pickAll', command('A')],
  ],
  [
    ['slides.edit.bold', command('B')],
    ['slides.edit.italic', command('I')],
    ['slides.edit.underline', command('U')],
    ['sheets.filter.toggle', shifted('L')],
    ['slides.comment.add', alted('M')],
  ],
  [
    ['slides.find.title', command('F')],
    ['slides.edit.undo', command('Z')],
    ['slides.edit.redo', shifted('Z')],
  ],
];

type Open =
  | { readonly what: 'menu'; readonly hit: SheetHit; readonly x: number; readonly y: number }
  | { readonly what: 'chartMenu'; readonly chart: string; readonly x: number; readonly y: number }
  | { readonly what: 'filter'; readonly c: number; readonly button: HTMLElement }
  | { readonly what: 'option' | 'options' | 'day' }
  | { readonly what: 'comment'; readonly comment: string | null; readonly range: string };

/** Beside the cell, where it covers neither the day nor the corner that fills. */
const dayButton = ({ rows, columns }: Geometry, { r1, c2 }: Area): Box => ({
  ...{
    left: columns.start(c2) + columns.size(c2) + 5,
    top: rows.start(r1) + rows.size(r1) / 2 - 12,
  },
  ...{ width: 24, height: 24 },
});

/** What takes words elsewhere on the page, such as those to the agent. */
const FIELDS = 'input, textarea, select, [contenteditable="true"]';

const START: SheetPick = {
  ...{ area: { r1: 0, c1: 0, r2: 0, c2: 0 }, active: { r: 0, c: 0 }, far: { r: 0, c: 0 } },
};

export function SheetEditor({
  id,
  sessionId,
}: {
  readonly id: string;
  readonly sessionId: string;
}): JSX.Element {
  const { t } = useI18n();
  const { book, version, changed, arrived, past, future } = useSheetDrafts(
    (state) => state.drafts[id]!,
  );
  const { isStreaming } = useActivityState();
  const asked = useAskedComments(isStreaming);
  const header = useDocHeader((state) => state.slot);
  const [tabId, setTabId] = useState(book.tabs[0]!.id);
  const [picks, setPicks] = useState<Readonly<Record<string, SheetPick>>>({});
  const [typing, setTyping] = useState<SheetTypingState | null>(null);
  const [caret, setCaret] = useState(0);
  const [card, setCard] = useState<SheetCard | null>(null);
  const [ruling, setRuling] = useState(false);
  const [formulas, setFormulas] = useState(false);
  // What is open or picked belongs to a table, and is not there in another one.
  const [opened, setOpened] = useState<{ tab: string; open: Open } | null>(null);
  const [pickedChart, setPickedChart] = useState<{ tab: string; id: string } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [asking, setAsking] = useState(false);
  const [sizing, setSizing] = useState<{ axis: 'row' | 'column'; at: number; size: number } | null>(
    null,
  );
  const [cut, setCut] = useState(0);

  const at = Math.max(
    0,
    book.tabs.findIndex((tab) => tab.id === tabId),
  );
  const tab = book.tabs[at]!;
  const open = opened?.tab === tab.id ? opened.open : null;
  const setOpen = (next: Open | null): void => setOpened(next && { tab: tab.id, open: next });
  const chart =
    pickedChart?.tab === tab.id ? tab.charts?.find((one) => one.id === pickedChart.id) : undefined;
  const chartId = chart?.id ?? null;
  const setChartId = (next: string | null): void =>
    setPickedChart(next === null ? null : { tab: tab.id, id: next });
  const calc = useMemo(() => new SheetCalc(book), [book]);
  const pick = picks[tab.id] ?? START;
  const { area, active } = pick;
  const isOne = isOneCell(tab, pick);
  const hidden = useMemo(() => hiddenRows(calc, at), [calc, at]);
  const unseen = useMemo(() => filteredRows(calc, at), [calc, at]);
  const ruled = useMemo(() => ruledLooks(calc, at), [calc, at]);
  const reach = useMemo(
    () => ({ r: isWholeColumns(area) ? 0 : area.r2, c: isWholeRows(area) ? 0 : area.c2 }),
    [area],
  );
  const geometry = useMemo(() => {
    const sized = sizing && {
      ...tab,
      ...(sizing.axis === 'row'
        ? { heights: { ...tab.heights, [sizing.at]: sizing.size } }
        : { widths: { ...tab.widths, [sizing.at]: sizing.size } }),
    };
    return geometryOf(book, sized ?? tab, hidden, zoom, reach);
  }, [book, tab, hidden, zoom, reach, sizing]);

  const grid = useRef<GridHandle | null>(null);
  const stage = useRef<HTMLDivElement | null>(null);
  const field = useRef<HTMLTextAreaElement | null>(null);
  const line = useRef<HTMLTextAreaElement | null>(null);
  const holder = useRef<HTMLDivElement | null>(null);
  const askField = useRef<HTMLInputElement | null>(null);
  const pressedOn = useRef<'check' | 'label' | null>(null);
  const tabbedFrom = useRef<number | null>(null);

  const focusGrid = useCallback(() => field.current?.focus({ preventScroll: true }), []);
  /** Back to the cells, unless the keyboard has gone to a field in the meantime. */
  const returnToGrid = useCallback(
    () =>
      void requestAnimationFrame(() => {
        if (!document.activeElement?.closest(FIELDS)) focusGrid();
      }),
    [focusGrid],
  );
  const typingNow = useRef<SheetTypingState | null>(null);
  typingNow.current = typing;
  const ending = useRef<() => boolean>(() => true);
  const change = useCallback(
    (changes: readonly SheetChange[]): boolean => {
      if (changes.length === 0) return true;
      // What is being typed comes first, in the cell it was meant for.
      if (!ending.current()) return false;
      const trouble = changeBook(id, changes);
      if (trouble) {
        console.warn('[sheets] refused', trouble);
        pushToast(t('sheets.refused'), 'error');
      }
      return trouble === null;
    },
    [id, t],
  );
  const setPick = (next: SheetPick, show: CellAt | null = null): void => {
    setPicks((now) => ({ ...now, [tab.id]: next }));
    if (show) requestAnimationFrame(() => grid.current?.show(show));
  };
  const goTab = (next: string): void => {
    setTabId(next);
    if (!typingNow.current) requestAnimationFrame(focusGrid);
  };
  const close = (): void => {
    setOpen(null);
    returnToGrid();
  };

  // ---- who knows what is open and selected

  const pending = book.tabs.filter((one) => one.plan);
  const making = isStreaming && !book.planning && pending.length > 0;
  const writing = making ? pending[0]!.id : null;
  useEffect(() => setAgentCounting(id, isStreaming), [id, isStreaming]);
  useEffect(() => {
    useSheetSelection.setState({
      view: {
        ...{ sessionId, artifactId: id, version, tab: { id: tab.id, name: tab.name } },
        ...(book.planning ? { planning: true as const } : {}),
      },
    });
  }, [sessionId, id, version, tab.id, tab.name, book.planning]);
  useEffect(() => {
    const store = (): void => {
      ending.current();
      void bookSaved(id);
    };
    window.addEventListener('beforeunload', store);
    return () => {
      window.removeEventListener('beforeunload', store);
      store();
    };
  }, [id]);
  useEffect(
    () => () => {
      endCounting(id);
      useSheetSelection.setState({ view: null, picked: null });
    },
    [id],
  );
  const latest = useRef({ calc, at });
  latest.current = { calc, at };
  useEffect(() => {
    const { calc: now, at: place } = latest.current;
    const shown = chartId && now.book.tabs[place]!.charts?.find((one) => one.id === chartId);
    useSheetSelection.setState({
      picked: shown
        ? { range: shown.names, chart: shown.id, words: shown.title ?? '' }
        : isOne
          ? null
          : { range: areaName(area), words: act.wordsOf(now, place, area) },
    });
  }, [area, isOne, chartId, tab.id]);

  // ---- watching the agent fill it in

  const { appearing, isFollowing } = useAgentTables({
    ...{ arrived, writing, making, isDone: pending.length === 0, count: book.tabs.length },
    // Nobody is taken away from what they are in the middle of.
    onShow: (next) => typing === null && open === null && setTabId(next),
  });
  const ask = useAsking(isStreaming);
  useEffect(() => {
    if (asking) askField.current?.focus();
  }, [asking]);
  const askHere = (range?: string): void => {
    if (range)
      useSheetSelection.setState({
        picked: { range, words: act.wordsOf(calc, at, parseArea(range)!) },
      });
    if (useDeckExpanded.getState().expanded) setAsking(true);
    else window.dispatchEvent(new Event('kodax-space.focus-textarea'));
  };

  // ---- typing

  const caretIn = (): number => {
    const now = document.activeElement === line.current ? line.current : field.current;
    return now?.selectionStart ?? 0;
  };
  /** Sets the caret after the text on the screen has followed. */
  const putCaret = (place: number): void => {
    setCaret(place);
    requestAnimationFrame(() => {
      const now = document.activeElement === line.current ? line.current : field.current;
      now?.setSelectionRange(place, place);
    });
  };
  const begin = (
    text: string | null,
    mode: SheetTypingState['mode'],
    from: 'cell' | 'line' = 'cell',
  ): void => {
    if (book.planning || tab.plan) return;
    const words = text ?? editText(calc, at, active.r, active.c);
    setOpen(null);
    setChartId(null);
    setTyping({ tab: tab.id, shape: tab.shape, at: active, text: words, mode, pointed: null });
    grid.current?.show(active);
    if (from === 'cell') {
      focusGrid();
      if (text === null) putCaret(words.length);
    }
  };
  const type = (text: string, place: number): void => {
    if (!typing) begin(text, 'enter', document.activeElement === line.current ? 'line' : 'cell');
    else setTyping((now) => now && { ...now, text, pointed: null });
    setCaret(place);
  };
  const drop = (): void => {
    if (!typing) return;
    setTabId(typing.tab);
    setTyping(null);
    requestAnimationFrame(focusGrid);
  };
  /** Takes over what was typed; false when it cannot be, and the typing goes on. */
  const finish = (everywhere = false): boolean => {
    const now = typingNow.current;
    if (!now) return true;
    const place = book.tabs.findIndex((one) => one.id === now.tab);
    const on = book.tabs[place];
    if (on && on.shape !== now.shape) {
      // The agent has moved the rows meanwhile, and this may be another cell than it was.
      setTyping({ ...now, shape: on.shape });
      grid.current?.show(now.at);
      pushToast(t('sheets.typing.moved'), 'info', 6000);
      return false;
    }
    const text = closedFormula(now.text);
    if (on && (everywhere || text !== editText(calc, place, now.at.r, now.at.c))) {
      const { r1, c1, r2, c2 } = everywhere
        ? act.inUse(on, (picks[now.tab] ?? START).area)
        : areaOf(now.at);
      const rows = Array.from({ length: r2 - r1 + 1 }, (_, y) =>
        Array.from({ length: c2 - c1 + 1 }, (__, x) =>
          formulaFor(text, r1 + y - now.at.r, c1 + x - now.at.c),
        ),
      );
      const write = { op: 'write', tab: now.tab, at: cellName(r1, c1), rows } as const;
      const trouble = changeBook(
        id,
        everywhere ? act.exceptRows([write], filteredRows(calc, place)) : [write],
        (made) => act.roomFor(made, now.tab, now.at),
      );
      if (trouble) {
        pushToast(t(isFormula(text) ? 'sheets.formula.bad' : 'sheets.refused'), 'error', 5000);
        return false;
      }
    }
    typingNow.current = null;
    setTyping(null);
    if (on && now.tab !== tab.id) setTabId(now.tab);
    return true;
  };
  ending.current = finish;
  const step = (way: Way, far = false): void => {
    const next = cellBeside(tab, geometry, active, way, far);
    setPick(pickOne(tab, next), next);
  };
  const leave = (way: Way): void => {
    const isElsewhere = typing !== null && typing.tab !== tab.id;
    if (!finish()) return;
    if (isElsewhere) return void requestAnimationFrame(focusGrid);
    if (isOne) {
      // After a row filled in with Tab, Return goes to where the next one begins.
      const from = way === 'down' ? tabbedFrom.current : null;
      if (way === 'right') tabbedFrom.current ??= active.c;
      else if (way !== 'left') tabbedFrom.current = null;
      const next = cellBeside(tab, geometry, { r: active.r, c: from ?? active.c }, way);
      setPick(pickOne(tab, next), next);
    } else {
      const next = nextWithin(
        tab,
        pick,
        geometry,
        way === 'down' || way === 'up',
        way === 'up' || way === 'left',
      );
      setPick({ ...pick, active: next }, next);
    }
    requestAnimationFrame(focusGrid);
  };
  const { list: suggestions, onKey: onSuggestKey } = useSuggestions(
    typing?.text ?? null,
    caret,
    (text, place) => {
      type(text, place);
      putCaret(place);
    },
  );
  const { used } = useMemo(() => coloredFormula(typing?.text ?? ''), [typing?.text]);
  /** Goes into the formula that is being written, or begins one. */
  const putFunction = (name: string): void => {
    if (typing && isFormula(typing.text)) {
      type(
        `${typing.text.slice(0, caret)}${name}(${typing.text.slice(caret)}`,
        caret + name.length + 1,
      );
      focusGrid();
      return putCaret(caret + name.length + 1);
    }
    begin(`=${name}(`, 'enter');
    putCaret(name.length + 2);
  };

  const point = (hit: SheetHit, to: SheetHit = hit): void => {
    if (!typing) return;
    const span =
      hit.zone === 'row'
        ? wholeRows(hit.r, to.r)
        : hit.zone === 'column'
          ? wholeColumns(hit.c, to.c)
          : pickArea(tab, areaOf(hit, to)).area;
    const next = pointAt(typing, caretIn(), span, tab.id === typing.tab ? null : tab.name, hit);
    setTyping(next.typing);
    putCaret(next.caret);
  };

  // ---- the pointer on the table

  const pointing = useRef<SheetHit | null>(null);
  const canEdit = !tab.plan;
  const acts: GridActs = {
    press: (hit, event) => {
      // A field that is still being written in hands over what it has.
      const now = document.activeElement;
      if (now instanceof HTMLInputElement) now.blur();
      tabbedFrom.current = null;
      setChartId(null);
      setOpen(null);
      const target = event.target as HTMLElement;
      pressedOn.current = target.closest('.sheet-check')
        ? 'check'
        : target.closest('.sheet-label')
          ? 'label'
          : null;
      pointing.current = null;
      if (typing) {
        if (
          event.button === 0 &&
          hit.zone !== 'corner' &&
          isFormula(typing.text) &&
          (typing.pointed || canPoint(typing.text, caretIn()))
        ) {
          pointing.current = hit;
          point(hit);
          return;
        }
        pressedOn.current = null;
        if (!finish()) return;
      }
      requestAnimationFrame(focusGrid);
      const isInPick =
        hit.zone === 'cell'
          ? hit.r >= area.r1 && hit.r <= area.r2 && hit.c >= area.c1 && hit.c <= area.c2
          : hit.zone === 'row'
            ? isWholeRows(area) && hit.r >= area.r1 && hit.r <= area.r2
            : isWholeColumns(area) && hit.c >= area.c1 && hit.c <= area.c2;
      if (event.button === 2 && isInPick) return;
      if (hit.zone === 'corner')
        return setPick(
          pickArea(
            tab,
            { r1: 0, c1: 0, r2: MAX_SHEET_ROWS - 1, c2: MAX_SHEET_COLUMNS - 1 },
            active,
          ),
        );
      if (hit.zone === 'row')
        return setPick({
          ...pickArea(tab, wholeRows(event.shiftKey ? active.r : hit.r, hit.r)),
          active: { r: event.shiftKey ? active.r : hit.r, c: 0 },
        });
      if (hit.zone === 'column')
        return setPick({
          ...pickArea(tab, wholeColumns(event.shiftKey ? active.c : hit.c, hit.c)),
          active: { r: 0, c: event.shiftKey ? active.c : hit.c },
        });
      setPick(event.shiftKey ? pickTo(tab, pick, hit) : pickOne(tab, hit));
    },
    drag: (hit) => {
      if (pointing.current) return point(pointing.current, hit);
      if (typing) return;
      setPicks((now) => {
        const { active: from } = now[tab.id] ?? START;
        const next =
          hit.zone === 'row'
            ? { ...pickArea(tab, wholeRows(from.r, hit.r)), active: from }
            : hit.zone === 'column'
              ? { ...pickArea(tab, wholeColumns(from.c, hit.c)), active: from }
              : pickTo(tab, now[tab.id] ?? START, hit);
        return { ...now, [tab.id]: next };
      });
    },
    click: (hit) => {
      if (hit.zone !== 'cell' || typing || !canEdit) return;
      const comment = book.comments?.find(
        (one) => one.tab === tab.id && one.range.split(':')[0] === placeName(hit),
      );
      if (pressedOn.current === 'check') toggleChecks(areaOf(hit));
      else if (pressedOn.current === 'label') setOpen({ what: 'option' });
      else if (comment) setOpen({ what: 'comment', comment: comment.id, range: comment.range });
    },
    open: () => {
      if (canEdit && pressedOn.current === null) begin(null, 'edit');
    },
    menu: (hit, x, y) => canEdit && setOpen({ what: 'menu', hit, x, y }),
    fill: (to) => {
      if (change(act.exceptRows(fillChanges(book, tab, area, to), unseen)))
        setPick(pickArea(tab, to, active));
    },
    fillDown: () => {
      const beside = [area.c1 - 1, area.c2 + 1].find(
        (c) =>
          tab.cells[area.r2 + 1]?.[c]?.v !== undefined ||
          tab.cells[area.r2 + 1]?.[c]?.f !== undefined,
      );
      if (beside === undefined) return;
      const { r2 } = regionAround(tab, area.r2, beside);
      const to = { ...area, r2 };
      if (r2 > area.r2 && change(act.exceptRows(fillChanges(book, tab, area, to), unseen)))
        setPick(pickArea(tab, to, active));
    },
    move: (to) => {
      for (let { r1 } = area; r1 <= area.r2; r1 += 1)
        if (unseen.has(r1)) return pushToast(t('sheets.move.filtered'), 'info', 6000);
      if (!change([{ op: 'move', tab: tab.id, from: areaName(area), to: placeName(to) }])) return;
      const next = {
        r1: to.r,
        c1: to.c,
        r2: to.r + area.r2 - area.r1,
        c2: to.c + area.c2 - area.c1,
      };
      setPick(pickArea(tab, next));
    },
    size: (axis, place, size, settled) => {
      if (!settled) return setSizing({ axis, at: place, size });
      setSizing(null);
      // Several that are selected as a whole get the same size.
      const isMany =
        axis === 'row'
          ? isWholeRows(area) && place >= area.r1 && place <= area.r2
          : isWholeColumns(area) && place >= area.c1 && place <= area.c2;
      const [from, to] = isMany
        ? axis === 'row'
          ? [area.r1, area.r2]
          : [area.c1, area.c2]
        : [place, place];
      change([{ op: 'size', tab: tab.id, sizes: act.sizesOf(axis, from, to, Math.round(size)) }]);
    },
    fit: (axis, place) => {
      const isMany =
        axis === 'column' && isWholeColumns(area) && place >= area.c1 && place <= area.c2;
      const [from, to] = isMany ? [area.c1, area.c2] : [place, place];
      change([{ op: 'size', tab: tab.id, sizes: act.sizesOf(axis, from, to, null) }]);
    },
    filter: (c, button) => setOpen({ what: 'filter', c, button }),
  };

  // ---- what is done with the selected cells

  const range = areaName(area);
  const cell = tab.cells[active.r]?.[active.c];
  const look = lookOf(book, cell);
  const options = look.list ? book.lists?.[look.list] : undefined;
  const merged = mergeAt(tab, active.r, active.c) !== null;
  const day = calc.value(at, active.r, active.c);
  const isDay =
    !options &&
    /[dy]/i.test(look.format ?? '') &&
    isDateFormat(look.format) &&
    cell?.f === undefined &&
    (day === null || typeof day === 'number');
  const rectOf = (some: Area): DOMRect => grid.current!.rect(some);
  const used2 = usedArea(tab, true);
  const inUse = (some: Area): Area => act.inUse(tab, some);
  function toggleChecks(some: Area): void {
    const { r1, c1, r2, c2 } = inUse(some);
    const on = calc.value(at, r1, c1) !== true;
    const rows = Array.from({ length: r2 - r1 + 1 }, (_, y) =>
      Array.from({ length: c2 - c1 + 1 }, (__, x) =>
        lookOf(book, tab.cells[r1 + y]?.[c1 + x]).check ? on : null,
      ),
    );
    change(act.exceptRows([{ op: 'write', tab: tab.id, at: cellName(r1, c1), rows }], unseen));
  }
  const format = (
    looks: Omit<Extract<SheetChange, { op: 'format' }>, 'op' | 'tab' | 'range'>,
  ): boolean => change(act.exceptRows([{ op: 'format', tab: tab.id, range, ...looks }], unseen));
  const clear = (what: 'values' | 'look' | 'all'): boolean =>
    change(
      act.exceptRows([{ op: 'clear', tab: tab.id, range: areaName(inUse(area)), what }], unseen),
    );
  const insert = (axis: 'rows' | 'columns', behind = false): void => {
    const named = axis === 'rows' ? act.rowsNamed(inUse(area)) : act.columnsNamed(inUse(area));
    if (axis === 'rows') {
      const { at: first, count: all } = named as ReturnType<typeof act.rowsNamed>;
      let count = all;
      for (let r = first - 1; r < first - 1 + all; r += 1) if (unseen.has(r)) count -= 1;
      change([{ op: 'insert_rows', tab: tab.id, at: first + (behind ? all : 0), count }]);
    } else {
      const { count } = named as ReturnType<typeof act.columnsNamed>;
      change([
        {
          op: 'insert_columns',
          tab: tab.id,
          at: columnName(area.c1 + (behind ? count : 0)),
          count,
        },
      ]);
    }
  };
  /** Undoes or redoes, and shows the table in which something happened. */
  const goBack = (go: typeof undoBook): void => {
    if (!finish()) return;
    go(id);
    const now = useSheetDrafts.getState().drafts[id]!.book;
    const isHere = now.tabs.find((one) => one.id === tab.id) !== tab;
    const other = now.tabs.find((one) => !book.tabs.includes(one));
    if (!isHere && other) setTabId(other.id);
  };
  const addChart = (): void => {
    const guess = guessChart(calc, at, area);
    if (!guess) return pushToast(t('sheets.chart.nothing'), 'info', 5000);
    const place = freePlace(geometry, tab, used2, grid.current!.root().clientWidth, guess);
    if (!change([{ op: 'chart', tab: tab.id, chart: { ...guess, ...place } }])) return;
    const added = useSheetDrafts.getState().drafts[id]!.book.tabs[at]!.charts!.at(-1)!;
    setChartId(added.id);
    const { r1: r, c1: c } = parseArea(added.at)!;
    requestAnimationFrame(() => {
      // All of it, and then its beginning, should it be larger than what is in sight.
      grid.current?.show({ r: r + Math.ceil(added.h / 28), c });
      grid.current?.show({ r, c });
    });
  };
  const startComment = (): void => {
    const known = book.comments?.find(
      (one) => one.tab === tab.id && one.range.split(':')[0] === placeName(active),
    );
    setOpen({
      what: 'comment',
      comment: known?.id ?? null,
      range: known?.range ?? areaName(inUse(area)),
    });
  };
  const addSum = (name: string): void => {
    const changes = act.sumChanges(calc, at, inUse(area), name);
    if (changes.length === 0) return begin(`=${name}(`, 'enter');
    change(changes);
  };

  const replace = (
    hits: readonly act.SheetHitWords[],
    query: string,
    by: string,
    exact: boolean,
  ): void => {
    const changes = act.replaceInBook(calc, hits, query, by, exact);
    const left = hits.length - changes.length;
    if (change(changes) && left > 0)
      pushToast(t('sheets.replace.left', { count: left }), 'info', 6000);
  };

  // ---- comments

  const waiting = (book.comments ?? []).filter((one) => isOpen(one) && !asked.has(one.id));
  const sendComments = (sent: readonly SheetComment[]): void => {
    useSheetSelection.setState({ picked: null });
    const lines = sent.map(({ tab: on, range: where, thread }, place) => {
      const name = book.tabs.find((one) => one.id === on)?.name ?? '';
      const said = thread.filter((item) => item.by === 'user').at(-1)!.text;
      return `${place + 1}. ${name} ${where}: ${said}`;
    });
    asked.add(sent.map((one) => one.id));
    void bookSaved(id).then(() => askAgent([t('sheets.comment.ask'), ...lines].join('\n')));
  };
  const say = (changes: readonly SheetChange[], comment: string | null, send: boolean): void => {
    if (!change(changes)) return;
    const { comments = [] } = useSheetDrafts.getState().drafts[id]!.book;
    const said = comment === null ? comments.at(-1) : comments.find((one) => one.id === comment);
    if (!said) return;
    setOpen({ what: 'comment', comment: said.id, range: said.range });
    if (send) sendComments([said]);
  };

  // ---- the keys

  const onGridKey = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.nativeEvent.isComposing) return;
    if (typing) return onTypingKey(event);
    const held = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    const way = ARROWS[event.key];
    const done = (): void => {
      event.preventDefault();
      // Beside the conversation some of these mean something there too.
      event.stopPropagation();
    };
    if (chartId && (event.key === 'Backspace' || event.key === 'Delete')) {
      done();
      change([{ op: 'remove_chart', tab: tab.id, chart: chartId }]);
      return setChartId(null);
    }
    if (event.key === 'Escape') {
      if (isCutting(id)) {
        forgetCut();
        setCut(cut + 1);
      }
      setChartId(null);
      setOpen(null);
      if (card) setCard(null);
      return done();
    }
    if (event.altKey && event.key === 'ArrowDown' && (options || isDay)) {
      done();
      return setOpen({ what: options ? 'option' : 'day' });
    }
    if (way && !event.altKey) {
      done();
      setChartId(null);
      tabbedFrom.current = null;
      if (!event.shiftKey) return step(way, held);
      const wider = widened(pick, way);
      if (wider) return setPick(wider);
      const next = cellBeside(tab, geometry, pick.far, way, held);
      return setPick(pickTo(tab, pick, next), next);
    }
    if (event.key === 'Tab' || event.key === 'Enter') {
      done();
      const ways: readonly [Way, Way] = event.key === 'Tab' ? ['right', 'left'] : ['down', 'up'];
      if (event.key === 'Enter' && options) return setOpen({ what: 'option' });
      return leave(ways[event.shiftKey ? 1 : 0]);
    }
    if (event.key === 'F2') {
      done();
      return begin(null, 'edit');
    }
    if (event.key === 'Backspace' || event.key === 'Delete') {
      done();
      return void clear('values');
    }
    if (event.key === ' ' && (event.shiftKey || event.ctrlKey || look.check)) {
      done();
      if (look.check && !event.shiftKey && !event.ctrlKey) return toggleChecks(area);
      return setPick({
        ...pickArea(
          tab,
          event.shiftKey ? wholeRows(area.r1, area.r2) : wholeColumns(area.c1, area.c2),
        ),
        active,
      });
    }
    if (event.key === 'Home' || event.key === 'End') {
      done();
      const last = usedArea(tab) ?? areaOf({ r: 0, c: 0 });
      const next =
        event.key === 'Home'
          ? { r: held ? 0 : active.r, c: 0 }
          : { r: held ? last.r2 : active.r, c: last.c2 };
      return setPick(event.shiftKey ? pickTo(tab, pick, next) : pickOne(tab, next), next);
    }
    if (event.key === 'PageDown' || event.key === 'PageUp') {
      done();
      const by = event.key === 'PageDown' ? 20 : -20;
      const next = {
        r: Math.max(0, Math.min(geometry.rows.count - 1, active.r + by)),
        c: active.c,
      };
      return setPick(pickOne(tab, next), next);
    }
    if (!held) return;
    const commands: Readonly<Record<string, () => unknown>> = {
      a: () => {
        const region = regionAround(tab, active.r, active.c);
        const isAll =
          areaName(region) === range || (region.r1 === region.r2 && region.c1 === region.c2);
        setPick(
          pickArea(
            tab,
            isAll ? { r1: 0, c1: 0, r2: MAX_SHEET_ROWS - 1, c2: MAX_SHEET_COLUMNS - 1 } : region,
            active,
          ),
        );
      },
      b: () => format({ bold: look.bold ? null : true }),
      i: () => format({ italic: look.italic ? null : true }),
      u: () => format({ underline: look.underline ? null : true }),
      d: () =>
        area.r2 > area.r1 &&
        change(act.exceptRows(fillChanges(book, tab, { ...area, r2: area.r1 }, area), unseen)),
      r: () =>
        area.c2 > area.c1 &&
        change(act.exceptRows(fillChanges(book, tab, { ...area, c2: area.c1 }, area), unseen)),
      z: () => goBack(event.shiftKey ? redoBook : undoBook),
      y: () => goBack(redoBook),
      '`': () => setFormulas(!formulas),
      f: () => setCard('find'),
      '/': () => setCard('keys'),
      ';': () =>
        change([{ op: 'write', tab: tab.id, at: placeName(active), rows: [[act.today()]] }]),
      '=': () => setZoom(Math.min(2, zoom + 0.1)),
      '-': () => setZoom(Math.max(0.5, zoom - 0.1)),
      '0': () => setZoom(1),
      ...(event.shiftKey ? { l: () => change(act.filterChanges(calc, at, active)) } : {}),
      ...(event.altKey ? { m: startComment, µ: startComment } : {}),
    };
    const run = commands[key];
    if (!run) return;
    done();
    run();
  };

  function onTypingKey(event: KeyboardEvent<HTMLTextAreaElement>): void {
    event.stopPropagation();
    if (event.nativeEvent.isComposing || onSuggestKey(event) || !typing) return;
    const held = event.metaKey || event.ctrlKey;
    if (event.key === 'Escape') {
      event.preventDefault();
      return drop();
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (event.altKey) {
        const place = caretIn();
        const text = `${typing.text.slice(0, place)}\n${typing.text.slice(place)}`;
        type(text, place + 1);
        return putCaret(place + 1);
      }
      if (held) {
        if (finish(true)) requestAnimationFrame(focusGrid);
        return;
      }
      return leave(event.shiftKey ? 'up' : 'down');
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      return leave(event.shiftKey ? 'left' : 'right');
    }
    if (event.key === 'F4' && isFormula(typing.text)) {
      event.preventDefault();
      const next = heldNext(typing.text, caretIn());
      if (next) {
        type(next.text, next.caret);
        putCaret(next.caret);
      }
      return;
    }
    const way = ARROWS[event.key];
    if (!way || held || typing.mode === 'edit') return;
    if (isFormula(typing.text)) {
      // The arrows go to the cell that is meant, from the one the formula stands in.
      if (!typing.pointed && !canPoint(typing.text, caretIn())) return;
      event.preventDefault();
      const next = cellBeside(tab, geometry, typing.pointed?.from ?? typing.at, way);
      grid.current?.show(next);
      return point({ ...next, zone: 'cell' });
    }
    event.preventDefault();
    leave(way);
  }

  const onCopy = (event: ClipboardEvent, isCut: boolean): void => {
    if (typing) return;
    event.preventDefault();
    // A chart is picked; the cells selected before it are not what is meant.
    if (chartId) return;
    const copied = copyCells(id, calc, at, inUse(area), unseen, isCut);
    event.clipboardData.setData('text/plain', copied.text);
    event.clipboardData.setData('text/html', copied.html);
    setCut(cut + 1);
  };
  const paste = (text: string): void => {
    if (chartId) return;
    const target =
      isWholeColumns(area) || isWholeRows(area) ? { ...area, r2: area.r1, c2: area.c1 } : area;
    const pasted = pasteCells(id, book, tab, target, text, unseen);
    if (pasted && change(pasted.changes)) setPick(pickArea(tab, pasted.area), null);
    setCut(cut + 1);
  };

  // ---- where the field stands

  const placeField = useCallback(() => {
    const [box, desk] = [holder.current, stage.current];
    if (!box || !desk || !grid.current) return;
    const where = typing?.at ?? active;
    const joined = mergeAt(tab, where.r, where.c) ?? areaOf(where);
    const rect = grid.current.rect(joined);
    const around = desk.getBoundingClientRect();
    const [left, top] = [rect.left - around.left, rect.top - around.top];
    Object.assign(box.style, { left: `${left - 1}px`, top: `${top - 1}px` });
    box.style.setProperty('--w', `${rect.width + 1}px`);
    box.style.setProperty('--h', `${rect.height + 1}px`);
    box.style.setProperty('--most', `${Math.max(rect.width, around.width - left - 12)}px`);
    box.dataset.above = String(rect.bottom + 250 > around.bottom && top > 260);
    box.dataset.left = String(left + 330 > around.width);
  }, [typing?.at, active, tab]);
  useLayoutEffect(placeField);
  // Whoever is writing to the agent when this comes up goes on doing so.
  useEffect(returnToGrid, [returnToGrid]);

  // ---- marks

  const cutting = isCutting(id);
  const marks = useMemo((): readonly SheetMark[] => {
    const inFormula = used
      .filter((one) =>
        one.tab === undefined
          ? typing?.tab === tab.id
          : one.tab.toLowerCase() === tab.name.toLowerCase(),
      )
      .map((one) => ({ area: one.area, color: one.color, kind: 'used' as const }));
    const ofChart = chart
      ? [chart.names, ...chart.series.map((series) => series.values)].flatMap((source, place) => {
          const found = calc.place(source, at);
          return found?.tab === at
            ? [
                {
                  area: found.asked,
                  color: place === 0 ? '#7a4fd0' : '#2f6fd6',
                  kind: 'used' as const,
                },
              ]
            : [];
        })
      : [];
    const isCut =
      cutting?.tab === tab.id
        ? [{ area: cutting.area, color: '#2f6fd6', kind: 'cut' as const }]
        : [];
    const commented =
      open?.what === 'comment'
        ? [{ area: parseArea(open.range)!, color: '#e0a100', kind: 'commented' as const }]
        : [];
    return [...inFormula, ...ofChart, ...isCut, ...commented];
  }, [used, typing?.tab, tab.id, tab.name, chart, calc, at, cutting, open]);
  const commented = useMemo(
    () =>
      new Set(
        (book.comments ?? []).flatMap((one) => {
          const where = parseArea(one.range)!;
          return one.tab === tab.id ? [`${where.r1}:${where.c1}`] : [];
        }),
      ),
    [book.comments, tab.id],
  );
  const changedCells = changed?.tabs[tab.id];
  const changedPlaces = useMemo(
    () =>
      new Set(
        (changedCells ?? []).map((name) => {
          const { r, c } = parseCell(name)!;
          return `${r}:${c}`;
        }),
      ),
    [changedCells],
  );
  const filter = useMemo(() => {
    if (!tab.filter) return null;
    const names = parseArea(tab.filter.range)!;
    const right = new Set<number>();
    for (let c = names.c1; c <= names.c2; c += 1)
      if (lookOf(book, tab.cells[names.r1]?.[c]).align === 'right') right.add(c);
    return { area: names, by: new Set(Object.keys(tab.filter.by ?? {}).map(Number)), right };
  }, [tab, book]);
  const wasBefore = (): string | null => {
    if (!changed || !isOne || !changedPlaces.has(`${active.r}:${active.c}`)) return null;
    const place = changed.before.tabs.findIndex((one) => one.id === tab.id);
    if (place < 0) return null;
    return (
      new SheetCalc(changed.before).shown(place, active.r, active.c).text ||
      t('sheets.change.empty')
    );
  };
  const before = wasBefore();

  // ---- the menu of the right button

  const menu = (hit: SheetHit): readonly (readonly MenuAction[])[] =>
    sheetMenu({
      ...{ t, calc, at, active, isOne, merged, range, zone: hit.zone, area: inUse(area), unseen },
      acts: {
        change: (changes) => change(act.exceptRows(changes, unseen)),
        ...{ cut: () => runCommand('cut'), copy: () => runCommand('copy') },
        paste: () =>
          void navigator.clipboard
            .readText()
            .then(paste, () => pushToast(t('sheets.menu.pasteHint'), 'info')),
        ...{ ask: askHere, comment: startComment, chart: addChart, insert, clear },
      },
    });
  const runCommand = (what: 'cut' | 'copy'): void => {
    focusGrid();
    document.execCommand(what);
  };

  // ---- drawing

  const start = (): void => {
    if (change([{ op: 'start' }])) void bookSaved(id).then(() => ask(t('sheets.plan.startAsk')));
  };
  const changedCount = Object.values(changed?.tabs ?? {}).reduce(
    (sum, cells) => sum + (cells?.length ?? 0),
    0,
  );
  const rearranged = book.tabs.filter((one) => changed?.tabs[one.id] === null);
  const nextChange = (): void => {
    const all = book.tabs.flatMap((one) =>
      // Where rows came or went there are no single cells to show.
      (changed?.tabs[one.id] === null ? ['A1'] : (changed?.tabs[one.id] ?? [])).map((name) => ({
        tab: one.id,
        name,
      })),
    );
    const now = all.findIndex((one) => one.tab === tab.id && one.name === placeName(active));
    const next = all[(now + 1) % all.length];
    if (!next) return;
    const place = parseCell(next.name)!;
    setTabId(next.tab);
    setPicks((known) => ({
      ...known,
      [next.tab]: { ...START, area: areaOf(place), active: place, far: place },
    }));
    requestAnimationFrame(() => requestAnimationFrame(() => grid.current?.show(place, true)));
  };
  const notice = book.planning
    ? null
    : making
      ? { text: t('sheets.making', { name: pending[0]!.name, count: pending.length }) }
      : !isStreaming && pending.length > 0
        ? {
            ...{ text: t('sheets.left', { count: pending.length }), act: t('slides.making.goOn') },
            run: () => ask(t('sheets.goOnAsk')),
            drop: { label: t('slides.making.enough'), run: () => change([{ op: 'finish' }]) },
          }
        : !isStreaming && waiting.length > 0
          ? {
              text: t('slides.comment.waiting', { count: waiting.length }),
              act: t('slides.comment.send'),
              run: () => sendComments(waiting),
            }
          : !isStreaming && changed !== null
            ? {
                ...{
                  text:
                    rearranged.length > 0
                      ? t('sheets.change.tabs', {
                          names: rearranged.map((one) => one.name).join('、'),
                        })
                      : t('sheets.change.count', { count: changedCount }),
                  act: t('docs.change.next'),
                  run: nextChange,
                },
                drop: { label: t('docs.change.keepAll'), run: () => acceptSheet(id) },
                more: { label: t('sheets.change.putBack'), run: () => putBack(id) },
              }
            : null;

  if (book.planning)
    return (
      <div className="slides-frame sheet-frame" data-testid="sheet-view" data-planning="true">
        <div className="slides-desk relative min-h-0 min-w-0 flex-1">
          <SheetPlan book={book} working={isStreaming} onChange={change} />
          <StartBar
            text={t('sheets.plan.look', { count: book.tabs.length })}
            label={t('sheets.plan.start')}
            working={isStreaming}
            onStart={start}
          />
        </div>
      </div>
    );
  const talk = open?.what === 'comment' ? open : null;
  const said = talk?.comment ? book.comments?.find((one) => one.id === talk.comment) : undefined;
  const isTypingHere = typing !== null && typing.tab === tab.id;
  const over = (tab.charts ?? []).map((one) => ({
    box: chartBox(geometry, one),
    node: (
      <SheetChartBox
        key={one.id}
        calc={calc}
        at={at}
        chart={one}
        geometry={geometry}
        picked={one.id === chartId}
        onPick={() => {
          if (!finish()) return;
          setChartId(one.id);
          setOpen(null);
          requestAnimationFrame(focusGrid);
        }}
        onChange={(edit) => change([chartChange(tab.id, one, edit)])}
        onMenu={(x, y) => setOpen({ what: 'chartMenu', chart: one.id, x, y })}
      />
    ),
  }));
  if (isDay && isOne && !typing && !chart)
    over.push({
      box: dayButton(geometry, area),
      node: (
        <button
          key="day"
          type="button"
          tabIndex={-1}
          aria-label={t('sheets.day.choose')}
          title={t('sheets.day.choose')}
          className="sheet-day no-ix"
          style={dayButton(geometry, area)}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => setOpen({ what: 'day' })}
        >
          <CalendarDays className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
        </button>
      ),
    });
  return (
    <div className="slides-frame sheet-frame" data-testid="sheet-view" data-inspector={ruling}>
      <div className="sheet-main">
        <div className="sheet-line">
          <PlaceField
            value={isOne ? placeName(active) : range}
            onGo={(text) => {
              const wanted = parseArea(text.trim().toUpperCase());
              if (!wanted) return pushToast(t('sheets.place.bad'), 'info');
              setPick(pickArea(tab, wanted), { r: wanted.r1, c: wanted.c1 });
              requestAnimationFrame(focusGrid);
            }}
            onLeave={returnToGrid}
          />
          <SheetFunctions onChoose={putFunction} />
          <div className="relative min-w-0 flex-1">
            <SheetField
              fieldRef={line}
              value={typing?.text ?? editText(calc, at, active.r, active.c)}
              label={t('sheets.line')}
              className="sheet-line-field"
              placeholder={t('sheets.line.hint')}
              onChange={type}
              onFocus={() => {
                if (!typing) begin(null, 'edit', 'line');
              }}
              onBlur={(event) => {
                if (
                  typing &&
                  !staysTyping(event.relatedTarget) &&
                  event.relatedTarget !== field.current
                )
                  finish();
              }}
              onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
              onKeyDown={onTypingKey}
            />
            {typing && document.activeElement === line.current && suggestions}
          </div>
          {before !== null && (
            <span className="sheet-was" data-testid="sheet-was">
              {t('sheets.change.was', { value: before })}
              <button
                type="button"
                className="slide-tool"
                onClick={() => putBack(id, { tab: tab.id, cell: placeName(active) })}
              >
                <Undo2 className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
                {t('sheets.change.putBack')}
              </button>
            </span>
          )}
        </div>
        <div ref={stage} className="sheet-stage slides-desk">
          {tab.plan ? (
            <SheetPending plan={tab.plan} now={writing === tab.id} styleId={book.style} />
          ) : (
            <>
              <SheetGrid
                key={tab.id}
                handle={grid}
                calc={calc}
                at={at}
                geometry={geometry}
                ruled={ruled}
                commented={commented}
                changed={changedPlaces}
                appears={appearing === tab.id}
                formulas={formulas}
                pick={pick}
                showsPick={!chart}
                marks={marks}
                lines={tab.gridlines !== false}
                isEditing={isTypingHere}
                filter={filter}
                acts={acts}
                over={over}
                onScroll={placeField}
              />
              <div ref={holder} className="sheet-typing" data-on={isTypingHere}>
                <SheetField
                  fieldRef={field}
                  value={isTypingHere ? typing.text : ''}
                  label={`${t('sheets.cell')} ${placeName(active)} ${calc.shown(at, active.r, active.c).text}`}
                  className="sheet-cell-field"
                  style={{ fontSize: 13 * zoom }}
                  onChange={type}
                  onSelect={(event) => typing && setCaret(event.currentTarget.selectionStart)}
                  onKeyDown={onGridKey}
                  onCopy={(event) => onCopy(event, false)}
                  onCut={(event) => onCopy(event, true)}
                  onPaste={(event) => {
                    if (typing) return;
                    event.preventDefault();
                    paste(event.clipboardData.getData('text/plain'));
                  }}
                  onBlur={(event) => {
                    if (
                      typing &&
                      !staysTyping(event.relatedTarget) &&
                      event.relatedTarget !== line.current
                    )
                      finish();
                  }}
                />
                {isTypingHere && document.activeElement !== line.current && suggestions}
              </div>
              {chart && (
                <SheetChartBar
                  chart={chart}
                  stage={stage}
                  rect={() => {
                    const box = chartBox(geometry, chart);
                    const first = rectOf(areaOf({ r: 0, c: 0 }));
                    const root = grid.current!.root();
                    const [x, y] = [
                      first.left + box.left - (geometry.heldColumns > 0 ? root.scrollLeft : 0),
                      first.top + box.top - (geometry.heldRows > 0 ? root.scrollTop : 0),
                    ];
                    return new DOMRect(x, y, box.width, box.height);
                  }}
                  onChange={(edit) => change([chartChange(tab.id, chart, edit)])}
                  onRemove={() => {
                    setChartId(null);
                    change([{ op: 'remove_chart', tab: tab.id, chart: chart.id }]);
                    focusGrid();
                  }}
                />
              )}
              <SheetTools
                look={look}
                styleId={book.style}
                merged={merged}
                canUndo={past.length > 0}
                canRedo={future.length > 0}
                ruling={ruling}
                acts={{
                  format,
                  border: (sides, weight = 'thin') =>
                    change([{ op: 'border', tab: tab.id, range, sides, weight }]),
                  merge: () => {
                    if (!merged && isOne) return pushToast(t('sheets.merge.hint'), 'info');
                    change([{ op: merged ? 'unmerge' : 'merge', tab: tab.id, range }]);
                  },
                  options: () => setOpen({ what: 'options' }),
                  check: () =>
                    change(
                      act.exceptRows(
                        [{ op: 'check', tab: tab.id, range, on: !look.check }],
                        unseen,
                      ),
                    ),
                  rules: () => setRuling(!ruling),
                  chart: addChart,
                  comment: startComment,
                  insert: (what) => {
                    if (what === 'row') insert('rows');
                    else if (what === 'column') insert('columns');
                    else if (what === 'today')
                      change([
                        { op: 'write', tab: tab.id, at: placeName(active), rows: [[act.today()]] },
                      ]);
                    else addSum({ sum: 'SUM', average: 'AVERAGE', count: 'COUNTA' }[what]);
                  },
                  undo: () => goBack(undoBook),
                  redo: () => goBack(redoBook),
                }}
                ask={{
                  ...{
                    field: askField,
                    working: isStreaming,
                    onAsk: ask,
                    asking,
                    onAsking: setAsking,
                  },
                  placeholder: t(isOne ? 'sheets.ask.whole' : 'sheets.ask.cells'),
                }}
              />
            </>
          )}
          {notice && <SlideNotice {...notice} busy={making} />}
          {card === 'find' && (
            <SlideFindCard
              within=".sheet-scroll"
              hint={t('sheets.find.hint')}
              drawn={`${tab.id} ${version}`}
              find={(query, exact) => act.findInBook(calc, query, exact)}
              isAhead={(hit) =>
                hit.tab === tab.id &&
                (hit.r > active.r || (hit.r === active.r && hit.c >= active.c))
              }
              onShow={(hit) => {
                setTabId(hit.tab);
                const place = { r: hit.r, c: hit.c };
                setPicks((known) => ({
                  ...known,
                  [hit.tab]: { area: areaOf(place), active: place, far: place },
                }));
                requestAnimationFrame(() =>
                  requestAnimationFrame(() => grid.current?.show(place, true)),
                );
              }}
              onReplace={(hits, _length, by, query, exact) => replace(hits, query, by, exact)}
              onClose={() => {
                setCard(null);
                focusGrid();
              }}
            />
          )}
          {card === 'keys' && (
            <SlideKeys
              groups={keys()}
              onClose={() => {
                setCard(null);
                returnToGrid();
              }}
            />
          )}
        </div>
        <SheetTabs
          tabs={book.tabs}
          current={tab.id}
          making={writing}
          changed={new Set(Object.keys(changed?.tabs ?? {}))}
          typing={typing !== null}
          go={(next) => {
            // Pointing at cells of another table is part of writing a formula.
            const points = typing !== null && isFormula(typing.text);
            const place = caretIn();
            if (!points && !finish()) return;
            isFollowing.current = false;
            goTab(next);
            if (!points) return;
            // The cell is out of sight then, and the line above the table takes over.
            requestAnimationFrame(() => {
              line.current?.focus();
              line.current?.setSelectionRange(place, place);
            });
          }}
          acts={{
            add: () => {
              const names = new Set(book.tabs.map((one) => one.name));
              let name = t('sheets.tab.new');
              for (let n = 2; names.has(name); n += 1) name = `${t('sheets.tab.new')} ${n}`;
              if (change([{ op: 'add_tab', name, after: tab.id }]))
                goTab(useSheetDrafts.getState().drafts[id]!.book.tabs[at + 1]!.id);
            },
            rename: (one, name) => {
              if (finish() && changeBook(id, [{ op: 'rename_tab', tab: one, name }]))
                pushToast(t('sheets.tab.badName'), 'error');
            },
            copy: (one) => {
              const source = book.tabs.find((known) => known.id === one)!;
              const names = new Set(book.tabs.map((known) => known.name));
              let n = 2;
              while (names.has(`${source.name.slice(0, 28)} ${n}`)) n += 1;
              change([{ op: 'copy_tab', tab: one, name: `${source.name.slice(0, 28)} ${n}` }]);
            },
            remove: (one) => {
              if (one === tab.id) setTabId(book.tabs.find((known) => known.id !== one)!.id);
              if (change([{ op: 'remove_tab', tab: one }]))
                pushToast(t('sheets.tab.removed'), 'info', 6000, {
                  label: t('slides.edit.undo'),
                  run: () => goBack(undoBook),
                });
            },
            move: (one, after) => change([{ op: 'move_tab', tab: one, after }]),
          }}
        >
          {!tab.plan && <SheetSum calc={calc} at={at} area={area} hidden={hidden} />}
        </SheetTabs>
      </div>
      {ruling && !tab.plan && (
        <SheetRules
          key={tab.id}
          calc={calc}
          at={at}
          area={inUse(area)}
          onChange={change}
          onClose={() => setRuling(false)}
        />
      )}
      {header &&
        createPortal(
          <SheetViewTools
            styleId={book.style}
            zoom={zoom}
            lines={tab.gridlines !== false}
            formulas={formulas}
            onFormulas={() => setFormulas(!formulas)}
            onStyle={(style) => change([{ op: 'style', style }])}
            onZoom={setZoom}
            onCard={setCard}
            onLines={() => change([{ op: 'gridlines', tab: tab.id, on: tab.gridlines === false }])}
          />,
          header,
        )}
      {open?.what === 'menu' && (
        <SlideMenu x={open.x} y={open.y} groups={menu(open.hit)} onClose={close} />
      )}
      {open?.what === 'chartMenu' && (
        <SlideMenu
          x={open.x}
          y={open.y}
          groups={[
            [
              {
                label: t('sheets.menu.ask'),
                run: () => askHere(),
              },
            ],
            [
              {
                label: t('sheets.chart.remove'),
                keys: '⌫',
                run: () => change([{ op: 'remove_chart', tab: tab.id, chart: open.chart }]),
              },
            ],
          ]}
          onClose={close}
        />
      )}
      {open?.what === 'filter' && tab.filter && (
        <SheetFilter
          key={open.c}
          calc={calc}
          at={at}
          c={open.c}
          near={() => open.button.getBoundingClientRect()}
          onChange={change}
          onClose={close}
        />
      )}
      {open?.what === 'option' && options && (
        <SheetPickOption
          options={options}
          value={calc.shown(at, active.r, active.c).text}
          near={() => rectOf(areaOf(active))}
          onChoose={(text) => {
            setOpen(null);
            const { r1, c1, r2, c2 } = inUse(area);
            const rows = Array.from({ length: r2 - r1 + 1 }, (_, y) =>
              Array.from({ length: c2 - c1 + 1 }, (__, x) =>
                lookOf(book, tab.cells[r1 + y]?.[c1 + x]).list === look.list ? text : null,
              ),
            );
            change(
              act.exceptRows([{ op: 'write', tab: tab.id, at: cellName(r1, c1), rows }], unseen),
            );
            focusGrid();
          }}
          onEdit={() => setOpen({ what: 'options' })}
          onClose={() => {
            setOpen(null);
            focusGrid();
          }}
        />
      )}
      {open?.what === 'day' && isDay && (
        <SheetDay
          serial={typeof day === 'number' ? day : null}
          near={() => rectOf(areaOf(active))}
          onChoose={(serial) => {
            setOpen(null);
            change([{ op: 'write', tab: tab.id, at: placeName(active), rows: [[serial]] }]);
            focusGrid();
          }}
          onClose={() => {
            setOpen(null);
            focusGrid();
          }}
        />
      )}
      {open?.what === 'options' && (
        <SheetOptionsPanel
          options={options ?? null}
          near={() => rectOf(areaOf(active))}
          onDone={(next) => {
            setOpen(null);
            change(
              look.list
                ? act.listChanges(book, look.list, next)
                : [{ op: 'options', tab: tab.id, range, options: [...next] }],
            );
            focusGrid();
          }}
          onRemove={() => {
            close();
            change([{ op: 'options', tab: tab.id, range, options: [] }]);
          }}
          onClose={close}
        />
      )}
      {talk && (
        <SheetTalk
          key={talk.comment ?? 'new'}
          range={talk.range}
          near={rectOf}
          said={said ?? null}
          number={said ? book.comments!.indexOf(said) + 1 : 0}
          asked={said !== undefined && asked.has(said.id)}
          working={isStreaming}
          onWrite={(text, send) =>
            say([{ op: 'comment', tab: tab.id, range: talk.range, text }], null, send)
          }
          onReply={(comment, text, send) =>
            say(text === '' ? [] : [{ op: 'reply', comment, text, by: 'user' }], comment, send)
          }
          onRemove={(comment) => {
            setOpen(null);
            change([{ op: 'remove_comment', comment }]);
          }}
          onClose={() => {
            setOpen(null);
            focusGrid();
          }}
        />
      )}
    </div>
  );
}
