// A chart in a table, as Excel will draw it from the same cells: bars, lines, an area, a pie.

import { memo, useState } from 'react';
import {
  formatValue,
  type ChartData,
  type SheetChart,
  type SheetStyle,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { measured } from './sheetMeasure.js';

const SMALL = 11;
const LINE = '#E7E9EC';
const INK = '#1F2328';

/** Round steps that cover the values from zero on, about as many as there is room for. */
function ticksOf(least: number, most: number, count: number): readonly number[] {
  const rough = (most - least) / Math.max(1, count) || 1;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10]
    .map((unit) => unit * power)
    .find((unit) => unit >= rough * 0.999)!;
  const ticks: number[] = [];
  for (
    let at = Math.floor(least / step);
    at * step < most - step * 1e-9 || ticks.length < 2;
    at += 1
  )
    ticks.push(Number((at * step).toPrecision(12)));
  ticks.push(Number(((ticks.at(-1)! / step + 1) * step).toPrecision(12)));
  return ticks;
}
/** The numbers beside an axis, all in one unit: large ones in short, as there is little room. */
function axisWriter(
  ticks: readonly number[],
  format: string | undefined,
  chinese: boolean,
): (value: number) => string {
  if (format?.includes('%')) return (value) => formatValue(value, '0%').text;
  const sign = /[¥$€£]/.exec(format ?? '')?.[0] ?? '';
  const most = Math.max(...ticks.map(Math.abs));
  const units: readonly (readonly [number, number, string])[] = chinese
    ? [
        [1e8, 1e8, '亿'],
        [5e4, 1e4, '万'],
      ]
    : [
        [1e6, 1e6, 'M'],
        [1e4, 1e3, 'K'],
      ];
  const [, by, unit] = units.find(([from]) => most >= from) ?? [0, 1, ''];
  return (value) =>
    `${value < 0 ? '-' : ''}${sign}${formatValue(Math.abs(value) / by, '#,##0.##').text}${value === 0 ? '' : unit}`;
}
const cut = (text: string, room: number): string => {
  if (measured(text, SMALL) <= room) return text;
  let kept = text;
  while (kept.length > 1 && measured(`${kept}…`, SMALL) > room) kept = kept.slice(0, -1);
  return `${kept}…`;
};

export interface DrawnProps {
  readonly chart: Pick<SheetChart, 'kind' | 'title'>;
  readonly data: ChartData;
  readonly style: SheetStyle;
  readonly w: number;
  readonly h: number;
  /** Grown up from nothing the first time it is seen. */
  readonly grows?: boolean;
}
interface Told {
  readonly x: number;
  readonly y: number;
  readonly name: string;
  readonly value: string;
}

export const SheetChartDraw = memo(function SheetChartDraw(props: DrawnProps): JSX.Element {
  const { chart, data, style, w, h, grows = false } = props;
  const [told, setTold] = useState<Told | null>(null);
  const isRound = chart.kind === 'pie' || chart.kind === 'donut';
  const color = (at: number): string => style.charts[at % style.charts.length]!;
  const top = chart.title ? 42 : 16;
  const legend = !isRound && data.series.length > 1;
  const bottom = h - (legend ? 34 : 12);
  const inside = { left: 16, right: w - 16, top, bottom };
  const say = (event: React.PointerEvent, name: string, value: number, format?: string): void => {
    const box = event.currentTarget.closest('svg')!.getBoundingClientRect();
    const zoom = box.width / w;
    setTold({
      ...{ x: (event.clientX - box.left) / zoom, y: (event.clientY - box.top) / zoom },
      ...{ name, value: formatValue(value, format).text },
    });
  };
  const { effectiveLocale } = useI18n();
  const parts = {
    chinese: effectiveLocale.startsWith('zh'),
    data,
    style,
    color,
    inside,
    say,
    onLeave: () => setTold(null),
  };
  return (
    <div className="sheet-chart-drawn" data-grows={grows || undefined}>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        width="100%"
        height="100%"
        role="img"
        aria-label={chart.title ?? ''}
      >
        {chart.title && (
          <text x={16} y={26} fontSize={14} fontWeight={600} fill={INK}>
            {chart.title}
          </text>
        )}
        {data.names.length === 0 ||
        data.series.every((series) => series.values.length === 0) ? null : isRound ? (
          <Round {...parts} hole={chart.kind === 'donut'} />
        ) : chart.kind === 'row' ? (
          <Rows {...parts} />
        ) : (
          <Upright {...parts} kind={chart.kind} />
        )}
        {legend && (
          <Legend
            names={data.series.map((series) => series.name)}
            color={color}
            style={style}
            w={w}
            y={h - 16}
          />
        )}
      </svg>
      {told && (
        <div
          className="sheet-chart-told"
          style={{ left: `${(told.x / w) * 100}%`, top: `${(told.y / h) * 100}%` }}
        >
          <span>{told.name}</span>
          <b>{told.value}</b>
        </div>
      )}
    </div>
  );
});

interface PartProps {
  /** Whether large numbers are counted in 万. */
  readonly chinese: boolean;
  readonly data: ChartData;
  readonly style: SheetStyle;
  readonly color: (at: number) => string;
  readonly inside: {
    readonly left: number;
    readonly right: number;
    readonly top: number;
    readonly bottom: number;
  };
  readonly say: (event: React.PointerEvent, name: string, value: number, format?: string) => void;
  readonly onLeave: () => void;
}

function Legend({
  names,
  color,
  style,
  w,
  y,
}: {
  names: readonly string[];
  color: (at: number) => string;
  style: SheetStyle;
  w: number;
  y: number;
}): JSX.Element {
  const widths = names.map((name) => measured(name, SMALL) + 30);
  let x = Math.max(16, (w - widths.reduce((sum, width) => sum + width, 0)) / 2);
  return (
    <>
      {names.map((name, at) => {
        const from = x;
        x += widths[at]!;
        return (
          <g key={at}>
            <rect x={from} y={y - 5} width={10} height={10} rx={2.5} fill={color(at)} />
            <text x={from + 15} y={y + 4} fontSize={SMALL} fill={style.muted}>
              {name}
            </text>
          </g>
        );
      })}
    </>
  );
}

function rangeOf({ series }: ChartData, stacked: boolean): readonly [number, number] {
  const all = stacked
    ? series[0]!.values.map((_, at) => series.reduce((sum, one) => sum + (one.values[at] ?? 0), 0))
    : series.flatMap((one) => one.values);
  return [Math.min(0, ...all), Math.max(0, ...all) || 1];
}

function Upright({
  kind,
  data,
  style,
  color,
  inside,
  say,
  onLeave,
  chinese,
}: PartProps & { kind: SheetChart['kind'] }): JSX.Element {
  const { names, series } = data;
  const stacked = kind === 'stacked';
  const [least, most] = rangeOf(data, stacked);
  const format = series[0]!.format;
  const ticks = ticksOf(least, most, Math.max(2, Math.floor((inside.bottom - inside.top) / 46)));
  const labels = ticks.map(axisWriter(ticks, format, chinese));
  const left = inside.left + Math.max(...labels.map((label) => measured(label, SMALL))) + 10;
  const foot = inside.bottom - 20;
  const [low, high] = [ticks[0]!, ticks.at(-1)!];
  const y = (value: number): number =>
    foot - ((value - low) / (high - low)) * (foot - inside.top - 4);
  const step = (inside.right - left) / names.length;
  const x = (at: number): number => left + step * (at + 0.5);
  // Names that would run into each other are left out in turn.
  const widest = Math.max(...names.map((name) => Math.min(80, measured(name, SMALL)))) + 10;
  const every = Math.max(1, Math.ceil(widest / step));
  const bar = Math.min(44, (step * 0.68) / (stacked ? 1 : series.length));
  return (
    <>
      {ticks.map((tick, at) => (
        <g key={tick}>
          <line
            x1={left}
            x2={inside.right}
            y1={y(tick)}
            y2={y(tick)}
            stroke={tick === 0 ? '#C9CDD3' : LINE}
          />
          <text x={left - 8} y={y(tick) + 4} fontSize={SMALL} textAnchor="end" fill={style.muted}>
            {labels[at]}
          </text>
        </g>
      ))}
      {names.map((name, at) =>
        at % every === 0 ? (
          <text
            key={at}
            x={x(at)}
            y={inside.bottom - 3}
            fontSize={SMALL}
            textAnchor="middle"
            fill={style.muted}
          >
            {cut(name, Math.max(24, step * every - 6))}
          </text>
        ) : null,
      )}
      {(kind === 'bar' || stacked) &&
        names.map((name, at) => {
          let from = 0;
          return series.map((one, i) => {
            const value = one.values[at] ?? 0;
            const [a, b] = stacked ? [y(from), y(from + value)] : [y(0), y(value)];
            from += value;
            return (
              <rect
                key={`${at}:${i}`}
                className="sheet-chart-bar"
                style={{ transformOrigin: `0 ${y(0)}px`, animationDelay: `${at * 24}ms` }}
                x={x(at) + (stacked ? -bar / 2 : bar * (i - series.length / 2) + 1)}
                y={Math.min(a, b)}
                width={Math.max(1, bar - (stacked ? 0 : 2))}
                height={Math.abs(a - b)}
                rx={Math.min(3, bar / 5)}
                fill={color(i)}
                onPointerMove={(event) =>
                  say(event, series.length > 1 ? `${name} · ${one.name}` : name, value, one.format)
                }
                onPointerLeave={onLeave}
              />
            );
          });
        })}
      {(kind === 'line' || kind === 'area') &&
        series.map((one, i) => {
          const points = one.values
            .slice(0, names.length)
            .map((value, at) => `${x(at)},${y(value)}`);
          return (
            <g key={i}>
              {kind === 'area' && (
                <polygon
                  points={`${x(0)},${y(0)} ${points.join(' ')} ${x(points.length - 1)},${y(0)}`}
                  fill={color(i)}
                  opacity={0.22}
                />
              )}
              <polyline
                className="sheet-chart-line"
                pathLength={1}
                points={points.join(' ')}
                fill="none"
                stroke={color(i)}
                strokeWidth={2.25}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {one.values.slice(0, names.length).map((value, at) => (
                <circle
                  key={at}
                  cx={x(at)}
                  cy={y(value)}
                  r={names.length > 40 ? 2 : 3.25}
                  fill="#fff"
                  stroke={color(i)}
                  strokeWidth={1.75}
                  onPointerMove={(event) =>
                    say(
                      event,
                      series.length > 1 ? `${names[at]} · ${one.name}` : names[at]!,
                      value,
                      one.format,
                    )
                  }
                  onPointerLeave={onLeave}
                />
              ))}
            </g>
          );
        })}
    </>
  );
}

function Rows({ data, style, color, inside, say, onLeave, chinese }: PartProps): JSX.Element {
  const { names, series } = data;
  const [least, most] = rangeOf(data, false);
  const format = series[0]!.format;
  const ticks = ticksOf(least, most, Math.max(2, Math.floor((inside.right - inside.left) / 110)));
  const words = axisWriter(ticks, format, chinese);
  const room = Math.min(130, Math.max(...names.map((name) => measured(name, SMALL)))) + 10;
  const left = inside.left + room;
  const foot = inside.bottom - 20;
  const [low, high] = [ticks[0]!, ticks.at(-1)!];
  const right = inside.right - measured(words(high), SMALL) / 2;
  const x = (value: number): number => left + ((value - low) / (high - low)) * (right - left);
  const step = (foot - inside.top) / names.length;
  const bar = Math.min(22, (step * 0.72) / series.length);
  const every = Math.max(1, Math.ceil(14 / step));
  return (
    <>
      {ticks.map((tick) => (
        <g key={tick}>
          <line
            x1={x(tick)}
            x2={x(tick)}
            y1={inside.top}
            y2={foot}
            stroke={tick === 0 ? '#C9CDD3' : LINE}
          />
          <text
            x={x(tick)}
            y={inside.bottom - 3}
            fontSize={SMALL}
            textAnchor="middle"
            fill={style.muted}
          >
            {words(tick)}
          </text>
        </g>
      ))}
      {names.map((name, at) => {
        const middle = inside.top + step * (at + 0.5);
        return (
          <g key={at}>
            {at % every === 0 && (
              <text x={left - 9} y={middle + 4} fontSize={SMALL} textAnchor="end" fill="#4A4F57">
                {cut(name, room - 8)}
              </text>
            )}
            {series.map((one, i) => {
              const value = one.values[at] ?? 0;
              return (
                <rect
                  key={i}
                  className="sheet-chart-bar"
                  data-lying="true"
                  style={{ transformOrigin: `${x(0)}px 0`, animationDelay: `${at * 24}ms` }}
                  x={Math.min(x(0), x(value))}
                  y={middle + bar * (i - series.length / 2) + 0.75}
                  width={Math.abs(x(value) - x(0))}
                  height={Math.max(1, bar - 1.5)}
                  rx={Math.min(3, bar / 4)}
                  fill={color(i)}
                  onPointerMove={(event) =>
                    say(
                      event,
                      series.length > 1 ? `${name} · ${one.name}` : name,
                      value,
                      one.format,
                    )
                  }
                  onPointerLeave={onLeave}
                />
              );
            })}
          </g>
        );
      })}
    </>
  );
}

function Round({
  data,
  style,
  color,
  inside,
  say,
  onLeave,
  hole,
}: PartProps & { hole: boolean }): JSX.Element {
  const [first] = data.series;
  const values = data.names.map((_, at) => Math.max(0, first!.values[at] ?? 0));
  const total = values.reduce((sum, value) => sum + value, 0) || 1;
  const height = inside.bottom - inside.top;
  const r = Math.max(20, Math.min(height / 2 - 4, (inside.right - inside.left) * 0.27));
  const [cx, cy] = [inside.left + r + 6, inside.top + height / 2];
  const inner = hole ? r * 0.6 : 0;
  const at = (share: number, radius: number): string =>
    `${cx + Math.sin(share * 2 * Math.PI) * radius},${cy - Math.cos(share * 2 * Math.PI) * radius}`;
  const listX = cx + r + 28;
  const row = Math.min(24, height / Math.max(1, values.length));
  const shown = Math.min(values.length, Math.floor(height / Math.max(row, 13)));
  let passed = 0;
  return (
    <>
      {values.map((value, i) => {
        const [from, to] = [passed / total, (passed + value) / total];
        passed += value;
        const large = to - from > 0.5 ? 1 : 0;
        const whole = to - from > 0.9999;
        const d = inner
          ? `M${at(from, r)}A${r},${r} 0 ${large} 1 ${at(to, r)}L${at(to, inner)}A${inner},${inner} 0 ${large} 0 ${at(from, inner)}Z`
          : `M${cx},${cy}L${at(from, r)}A${r},${r} 0 ${large} 1 ${at(to, r)}Z`;
        const events = {
          onPointerMove: (event: React.PointerEvent) =>
            say(event, data.names[i]!, value, first!.format),
          onPointerLeave: onLeave,
        };
        return whole ? (
          <circle
            key={i}
            cx={cx}
            cy={cy}
            r={(r + inner) / 2}
            fill="none"
            stroke={color(i)}
            strokeWidth={r - inner}
            {...events}
          />
        ) : (
          <path key={i} d={d} fill={color(i)} stroke="#fff" strokeWidth={1.5} {...events} />
        );
      })}
      {values.slice(0, shown).map((value, i) => {
        const y = cy + (i - (shown - 1) / 2) * row;
        const share = `${Math.round((value / total) * 100)}%`;
        return (
          <g key={i} fontSize={SMALL + 1}>
            <rect x={listX} y={y - 5} width={10} height={10} rx={2.5} fill={color(i)} />
            <text x={listX + 17} y={y + 4} fill={INK}>
              {cut(data.names[i]!, inside.right - listX - 60)}
            </text>
            <text x={inside.right} y={y + 4} textAnchor="end" fill={style.muted}>
              {share}
            </text>
          </g>
        );
      })}
    </>
  );
}
