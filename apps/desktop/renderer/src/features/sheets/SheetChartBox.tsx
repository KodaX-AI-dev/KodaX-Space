// A chart lying on the table: moved by pulling it, sized by its corners, and changed with the tools
// right over it.

import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  ChartArea,
  ChartBar,
  ChartColumn,
  ChartColumnStacked,
  ChartLine,
  ChartPie,
  CircleDashed,
  Plus,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import {
  cellName,
  chartData,
  parseArea,
  sheetStyle,
  type Area,
  type SheetCalc,
  type SheetChange,
  type SheetChart,
  type SheetTab,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';
import { Choice, Divider, Tool } from '../slides/slideControls.js';
import { keepsTyping } from '../slides/slidePart.js';
import { SlidePopover } from '../slides/SlidePopover.js';
import { SheetChartDraw } from './SheetChartDraw.js';
import type { Box, Geometry } from './sheetGeometry.js';

type ChartEdit = Partial<Omit<SheetChart, 'id'>>;

export function chartBox({ rows, columns, zoom }: Geometry, chart: SheetChart): Box {
  const { r1, c1 } = parseArea(chart.at)!;
  return {
    left: columns.start(c1) + (chart.dx ?? 0) * zoom,
    top: rows.start(r1) + (chart.dy ?? 0) * zoom,
    ...{ width: chart.w * zoom, height: chart.h * zoom },
  };
}
/** The cell a chart hangs on when it stands somewhere, so that it goes along with the rows. */
function anchored({ rows, columns, zoom }: Geometry, box: Box): ChartEdit {
  const [r, c] = [rows.at(Math.max(0, box.top)), columns.at(Math.max(0, box.left))];
  const round = (value: number): number => Math.max(0, Math.round(value));
  return {
    at: cellName(r, c),
    ...{
      dx: round((box.left - columns.start(c)) / zoom),
      dy: round((box.top - rows.start(r)) / zoom),
    },
    ...{ w: Math.min(2400, round(box.width / zoom)), h: Math.min(1600, round(box.height / zoom)) },
  };
}

const ROOM = 16;
/** Where a new chart goes: beside the table when it can be seen there, below it otherwise. */
export function freePlace(
  geometry: Geometry,
  tab: SheetTab,
  used: Area | null,
  /** How much of the table can be seen at a time. */
  width: number,
  size: { readonly w?: number; readonly h?: number },
): ChartEdit {
  const { rows, columns, zoom } = geometry;
  const [w, h] = [(size.w ?? 460) * zoom, (size.h ?? 280) * zoom];
  const right = used ? columns.start(used.c2 + 1) + ROOM : ROOM;
  const isBeside = right + w + 60 <= width;
  let box: Box = isBeside
    ? { left: right, top: rows.start(1), width: w, height: h }
    : { left: ROOM, top: rows.start((used?.r2 ?? -1) + 2), width: w, height: h };
  for (let tries = 0; tries < 40; tries += 1) {
    const taken = (tab.charts ?? [])
      .map((chart) => chartBox(geometry, chart))
      .find(
        (one) =>
          one.left < box.left + box.width &&
          one.left + one.width > box.left &&
          one.top < box.top + box.height &&
          one.top + one.height > box.top,
      );
    if (!taken) break;
    box = { ...box, top: taken.top + taken.height + ROOM };
  }
  return anchored(geometry, box);
}

const [LEAST_W, LEAST_H] = [160, 120];

export function SheetChartBox({
  calc,
  at,
  chart,
  geometry,
  picked,
  onPick,
  onChange,
  onMenu,
}: {
  readonly calc: SheetCalc;
  readonly at: number;
  readonly chart: SheetChart;
  readonly geometry: Geometry;
  readonly picked: boolean;
  readonly onPick: () => void;
  readonly onChange: (edit: ChartEdit) => void;
  readonly onMenu: (x: number, y: number) => void;
}): JSX.Element {
  const [moved, setMoved] = useState<Box | null>(null);
  const data = useMemo(() => chartData(calc, at, chart), [calc, at, chart]);
  const style = sheetStyle(calc.book.style);
  const kept = chartBox(geometry, chart);
  const box = moved ?? kept;
  const pull = (event: React.PointerEvent, corner: string | null): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    onPick();
    const { zoom } = geometry;
    let next: Box | null = null;
    const move = (to: PointerEvent): void => {
      const [dx, dy] = [to.clientX - event.clientX, to.clientY - event.clientY];
      if (!next && Math.abs(dx) + Math.abs(dy) < 4) return;
      if (corner === null)
        next = { ...kept, left: Math.max(0, kept.left + dx), top: Math.max(0, kept.top + dy) };
      else {
        const left = corner.includes('w');
        const above = corner.includes('n');
        const width = Math.max(LEAST_W * zoom, kept.width + (left ? -dx : dx));
        const height = Math.max(LEAST_H * zoom, kept.height + (above ? -dy : dy));
        next = {
          ...{ width, height },
          left: left ? Math.max(0, kept.left + kept.width - width) : kept.left,
          top: above ? Math.max(0, kept.top + kept.height - height) : kept.top,
        };
      }
      setMoved(next);
    };
    const end = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      setMoved(null);
      if (next) onChange(anchored(geometry, next));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };
  return (
    <div
      className="sheet-chart"
      data-own="chart"
      data-chart={chart.id}
      data-picked={picked}
      data-moving={moved !== null}
      style={box}
      onPointerDown={(event) => pull(event, null)}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onPick();
        onMenu(event.clientX, event.clientY);
      }}
    >
      <SheetChartDraw
        chart={chart}
        data={data}
        style={style}
        w={box.width / geometry.zoom}
        h={box.height / geometry.zoom}
        grows
      />
      {picked &&
        ['nw', 'ne', 'sw', 'se'].map((corner) => (
          <span
            key={corner}
            className="sheet-chart-corner"
            data-corner={corner}
            onPointerDown={(event) => {
              event.stopPropagation();
              pull(event, corner);
            }}
          />
        ))}
    </div>
  );
}

const KINDS: readonly (readonly [SheetChart['kind'], typeof ChartColumn, MessageKey])[] = [
  ['bar', ChartColumn, 'slides.edit.bar'],
  ['row', ChartBar, 'sheets.chart.row'],
  ['stacked', ChartColumnStacked, 'sheets.chart.stacked'],
  ['line', ChartLine, 'slides.edit.line'],
  ['area', ChartArea, 'slides.edit.area'],
  ['pie', ChartPie, 'slides.edit.pie'],
  ['donut', CircleDashed, 'slides.edit.donut'],
];

/** The tools for the chart that is picked, over it, or below it when there is no room above. */
export function SheetChartBar({
  chart,
  rect,
  stage,
  onChange,
  onRemove,
}: {
  readonly chart: SheetChart;
  readonly rect: () => DOMRect;
  readonly stage: RefObject<HTMLElement | null>;
  readonly onChange: (edit: ChartEdit) => void;
  readonly onRemove: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const bar = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const [node, area, over] = [bar.current!, stage.current!.getBoundingClientRect(), rect()];
    const above = over.top - area.top - node.offsetHeight - 8;
    const below = over.bottom - area.top + 8;
    const middle = (over.left + over.right) / 2 - area.left - node.offsetWidth / 2;
    node.style.left = `${Math.max(8, Math.min(middle, area.width - node.offsetWidth - 8))}px`;
    node.style.top = `${above > 30 ? above : below < area.height - 60 ? below : 34}px`;
    node.style.visibility =
      over.bottom > area.top + 30 && over.top < area.bottom - 20 ? 'visible' : 'hidden';
  });
  return (
    <div
      ref={bar}
      className="slides-bar slides-float"
      data-testid="sheet-chart-bar"
      {...keepsTyping}
    >
      <Choice
        label={t('sheets.chart.kind')}
        value={chart.kind}
        options={KINDS}
        onChange={(kind) => onChange({ kind })}
      />
      <Divider />
      <SlidePopover
        label={t('sheets.chart.data')}
        testId="sheet-chart-data"
        className="w-[300px]"
        button={
          <>
            <SlidersHorizontal className="h-4 w-4" strokeWidth={1.75} aria-hidden />
            <span className="slide-tool-text">{t('sheets.chart.data')}</span>
          </>
        }
      >
        {() => <ChartFields chart={chart} onChange={onChange} />}
      </SlidePopover>
      <Tool label={t('sheets.chart.remove')} Icon={Trash2} onClick={onRemove} />
    </div>
  );
}

const FIELD =
  'h-8 w-full min-w-0 rounded-md bg-surface-2 px-2.5 text-[13px] text-fg-primary outline-none placeholder:text-fg-muted focus:ring-1 focus:ring-accent-border';

function Field({
  label,
  value,
  onDone,
}: {
  readonly label: string;
  readonly value: string;
  readonly onDone: (value: string) => void;
}): JSX.Element {
  return (
    <input
      key={value}
      defaultValue={value}
      placeholder={label}
      aria-label={label}
      title={label}
      className={FIELD}
      onBlur={(event) => event.target.value.trim() !== value && onDone(event.target.value.trim())}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur();
      }}
    />
  );
}

/** Which cells a chart takes its names and numbers from. */
function ChartFields({
  chart,
  onChange,
}: {
  readonly chart: SheetChart;
  readonly onChange: (edit: ChartEdit) => void;
}): JSX.Element {
  const { t } = useI18n();
  const { series } = chart;
  const set = (at: number, edit: Partial<SheetChart['series'][number]>): void =>
    onChange({ series: series.map((one, i) => (i === at ? { ...one, ...edit } : one)) });
  const title = (label: MessageKey): JSX.Element => (
    <h4 className="mb-1.5 mt-3 text-xs text-fg-muted first:mt-0">{t(label)}</h4>
  );
  return (
    <div>
      {title('sheets.chart.title')}
      <Field
        label={t('sheets.chart.title')}
        value={chart.title ?? ''}
        onDone={(value) => onChange({ title: value || undefined })}
      />
      {title('sheets.chart.names')}
      <Field
        label={t('sheets.chart.names')}
        value={chart.names}
        onDone={(names) => names && onChange({ names })}
      />
      {title('sheets.chart.series')}
      <div className="space-y-1.5">
        {series.map((one, at) => (
          <div key={at} className="flex items-center gap-1.5">
            <Field
              label={t('sheets.chart.seriesName')}
              value={one.name}
              onDone={(name) => set(at, { name })}
            />
            <Field
              label={t('sheets.chart.values')}
              value={one.values}
              onDone={(values) => values && set(at, { values })}
            />
            <button
              type="button"
              disabled={series.length === 1}
              className="slide-tool disabled:invisible"
              aria-label={t('common.delete')}
              onClick={() => onChange({ series: series.filter((_, i) => i !== at) })}
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          </div>
        ))}
      </div>
      {series.length < 8 && (
        <button
          type="button"
          className="slide-field slide-field--button mt-2"
          onClick={() =>
            onChange({ series: [...series, { name: '', values: series.at(-1)!.values }] })
          }
        >
          <Plus className="h-3.5 w-3.5" aria-hidden />
          {t('sheets.chart.addSeries')}
        </button>
      )}
      <p className="mt-3 text-xs leading-5 text-fg-muted">{t('sheets.chart.hint')}</p>
    </div>
  );
}

export type SheetChartEdit = ChartEdit;
export const chartChange = (tab: string, chart: SheetChart, edit: ChartEdit): SheetChange => ({
  ...{ op: 'chart', tab },
  chart: { ...chart, ...edit },
});
