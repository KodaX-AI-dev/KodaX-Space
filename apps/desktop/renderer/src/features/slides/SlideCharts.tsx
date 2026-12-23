// Charts as they will look in the exported file, where they are native charts: columns, lines, an
// area, a pie or a donut.

import { useId } from 'react';
import {
  slidePieColors,
  slideSeriesColors,
  type SlideElement,
  type SlideStyle,
} from '@kodax-space/space-ipc-schema';

type ChartElement = Extract<SlideElement, { type: 'chart' }>;
interface ChartProps {
  readonly element: ChartElement;
  readonly style: SlideStyle;
}

const TEXT = 17;
/** About how wide a label comes out: Chinese characters are as wide as they are tall. */
const widthOf = (text: string, size: number): number =>
  [...text].reduce((sum, char) => sum + (char.charCodeAt(0) > 0x2e7f ? 1 : 0.58), 0) * size;

/** Round steps from zero that cover the values, four or five of them. */
function ticksFor(max: number): readonly number[] {
  const rough = max / 4;
  const power = 10 ** Math.floor(Math.log10(rough || 1));
  const step = [1, 2, 2.5, 5, 10].map((unit) => unit * power).find((unit) => unit >= rough)!;
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, at) => at * step);
}

/** The value that matters, on a small dark flag over its point. */
function Flag({
  x,
  y,
  text,
  style,
}: {
  x: number;
  y: number;
  text: string;
  style: SlideStyle;
}): JSX.Element {
  const w = widthOf(text, 18) + 26;
  return (
    <>
      <circle cx={x} cy={y} r={10} fill={style.spark} stroke={style.background} strokeWidth={3} />
      <rect x={x - w / 2} y={y - 54} width={w} height={34} rx={8} fill={style.ink} />
      <text
        x={x}
        y={y - 31}
        textAnchor="middle"
        fill={style.background}
        fontSize={18}
        fontWeight={600}
      >
        {text}
      </text>
    </>
  );
}

/** Lines over time. With one value called out, a scale at the side replaces the other labels. */
function Trend({ element, style }: ChartProps): JSX.Element {
  const id = useId();
  const { w, h, categories, chart, mark } = element;
  const series = chart === 'area' ? element.series.slice(0, 1) : element.series;
  const marked = mark === undefined ? -1 : categories.indexOf(mark);
  const scaled = chart === 'area' || marked >= 0;
  const ticks = ticksFor(Math.max(1, ...series.flatMap((item) => item.values)));
  const top = ticks.at(-1)!;
  const legend = series.length > 1 ? 40 : 0;
  const [left, bottom] = [scaled ? widthOf(top.toLocaleString(), 15) + 22 : 0, h - 36 - legend];
  const colors = slideSeriesColors(
    style,
    series.map((item) => item.name),
    element.highlight,
  );
  const step = (w - left) / categories.length;
  const x = (at: number): number => left + step * (at + 0.5);
  const y = (value: number): number => bottom - (value / top) * (bottom - 40);
  return (
    <>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={colors[0]} stopOpacity={0.42} />
          <stop offset="1" stopColor={colors[0]} stopOpacity={0.04} />
        </linearGradient>
      </defs>
      {scaled &&
        ticks.map((tick) => (
          <g key={tick}>
            <line
              x1={left}
              x2={w}
              y1={y(tick)}
              y2={y(tick)}
              stroke={tick === 0 ? style.muted : style.line}
              strokeWidth={tick === 0 ? 1.5 : 1}
              strokeDasharray={tick === 0 ? undefined : '2 5'}
            />
            <text x={left - 12} y={y(tick) + 5} textAnchor="end" fill={style.muted} fontSize={15}>
              {tick.toLocaleString()}
            </text>
          </g>
        ))}
      {!scaled && <line x1={0} x2={w} y1={bottom} y2={bottom} stroke={style.muted} />}
      {series.map((item, index) => {
        const points = item.values.map((value, at) => `${x(at)},${y(value)}`);
        return (
          <g key={item.name}>
            {chart === 'area' && (
              <polygon
                points={[
                  `${x(0)},${bottom}`,
                  ...points,
                  `${x(item.values.length - 1)},${bottom}`,
                ].join(' ')}
                fill={`url(#${id})`}
              />
            )}
            <polyline
              points={points.join(' ')}
              fill="none"
              stroke={colors[index]}
              strokeWidth={4}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            {item.values.map((value, at) =>
              at === marked && index === 0 ? null : (
                <g key={at}>
                  <circle
                    cx={x(at)}
                    cy={y(value)}
                    r={6}
                    fill={style.background}
                    stroke={colors[index]}
                    strokeWidth={3}
                  />
                  {!scaled && (
                    <text
                      x={x(at)}
                      y={y(value) - 16}
                      textAnchor="middle"
                      fill={style.ink}
                      fontSize={TEXT}
                    >
                      {value.toLocaleString()}
                    </text>
                  )}
                </g>
              ),
            )}
          </g>
        );
      })}
      {marked >= 0 && (
        <Flag
          x={x(marked)}
          y={y(series[0]!.values[marked] ?? 0)}
          text={(series[0]!.values[marked] ?? 0).toLocaleString()}
          style={style}
        />
      )}
      {categories.map((category, at) => (
        <text
          key={at}
          x={x(at)}
          y={bottom + 28}
          textAnchor="middle"
          fill={at === marked ? style.ink : style.muted}
          fontWeight={at === marked ? 600 : 400}
          fontSize={TEXT}
        >
          {category}
        </text>
      ))}
      {legend > 0 && (
        <Legend names={series.map((item) => item.name)} {...{ colors, style, w, h }} />
      )}
    </>
  );
}

function Legend({
  names,
  colors,
  style,
  w,
  h,
}: {
  names: readonly string[];
  colors: readonly string[];
  style: SlideStyle;
  w: number;
  h: number;
}): JSX.Element {
  const widths = names.map((name) => widthOf(name, TEXT) + 50);
  const start = (w - widths.reduce((sum, width) => sum + width, 0) + 26) / 2;
  return (
    <>
      {names.map((name, at) => {
        const x = start + widths.slice(0, at).reduce((sum, width) => sum + width, 0);
        return (
          <g key={name}>
            <rect x={x} y={h - 21} width={13} height={13} rx={2} fill={colors[at]} />
            <text x={x + 21} y={h - 9} fill={style.muted} fontSize={TEXT}>
              {name}
            </text>
          </g>
        );
      })}
    </>
  );
}

function Columns({ element, style }: ChartProps): JSX.Element {
  const { w, h, categories, series } = element;
  const legend = series.length > 1 ? 44 : 0;
  const bottom = h - 34 - legend;
  const all = series.flatMap((item) => item.values);
  const max = Math.max(0, ...all) || 1;
  const min = Math.min(0, ...all);
  const y = (value: number): number => 30 + ((max - value) / (max - min)) * (bottom - 30);
  const colors = slideSeriesColors(
    style,
    series.map((item) => item.name),
    element.highlight,
  );
  const marked = element.mark === undefined ? -1 : categories.indexOf(element.mark);
  const step = w / categories.length;
  const bar = Math.min(96, (step * 0.7) / series.length);
  const labels = categories.length * series.length <= 24;
  return (
    <>
      {series.map((item, index) =>
        item.values.map((value, at) => {
          const x = step * (at + 0.5) + bar * (index - (series.length - 1) / 2);
          // The other columns step back when one of them is what the page is about.
          const color =
            marked < 0 || series.length > 1
              ? colors[index]
              : at === marked
                ? style.spark
                : style.series[1];
          return (
            <g key={`${item.name}:${at}`}>
              <rect
                x={x - bar * 0.46}
                width={bar * 0.92}
                y={Math.min(y(value), y(0))}
                height={Math.abs(y(value) - y(0))}
                fill={color}
              />
              {labels && (
                <text
                  x={x}
                  y={Math.min(y(value), y(0)) - 11}
                  textAnchor="middle"
                  fill={at === marked ? style.ink : style.muted}
                  fontWeight={at === marked || colors[index] === style.series[0] ? 600 : 400}
                  fontSize={TEXT}
                >
                  {value.toLocaleString()}
                </text>
              )}
            </g>
          );
        }),
      )}
      <line x1={0} x2={w} y1={y(0)} y2={y(0)} stroke={style.muted} strokeWidth={1.5} />
      {categories.map((category, at) => (
        <text
          key={at}
          x={step * (at + 0.5)}
          y={bottom + 28}
          textAnchor="middle"
          fill={style.muted}
          fontSize={TEXT}
        >
          {category}
        </text>
      ))}
      {legend > 0 && (
        <Legend names={series.map((item) => item.name)} {...{ colors, style, w, h }} />
      )}
    </>
  );
}

/** Slices clockwise from the top, with the names and shares as a list beside them. */
function Round({ element, style }: ChartProps): JSX.Element {
  const { w, h, categories, chart } = element;
  const values = categories.map((_, at) => Math.max(0, element.series[0]!.values[at] ?? 0));
  const total = values.reduce((sum, value) => sum + value, 0) || 1;
  const colors = slidePieColors(style, values.length);
  const r = Math.min(h / 2 - 12, w * 0.27);
  const hole = chart === 'donut' ? r * 0.62 : 0;
  const [cx, cy] = [r + 12, h / 2];
  const at = (share: number, radius: number): string =>
    `${cx + Math.sin(share * 2 * Math.PI) * radius},${cy - Math.cos(share * 2 * Math.PI) * radius}`;
  const listX = cx + r + 56;
  const row = Math.min(58, h / values.length);
  const lead = values.indexOf(Math.max(...values));
  let passed = 0;
  return (
    <>
      {values.map((value, index) => {
        const [start, end] = [passed / total, (passed + value) / total];
        passed += value;
        const share = value / total;
        const large = share > 0.5 ? 1 : 0;
        const y = cy + (index - (values.length - 1) / 2) * row;
        return (
          <g key={index}>
            {share >= 0.9999 ? (
              <circle
                cx={cx}
                cy={cy}
                r={(r + hole) / 2}
                fill="none"
                stroke={colors[index]}
                strokeWidth={r - hole}
              />
            ) : (
              <path
                d={
                  hole > 0
                    ? `M${at(start, r)}A${r},${r} 0 ${large} 1 ${at(end, r)}L${at(end, hole)}A${hole},${hole} 0 ${large} 0 ${at(start, hole)}Z`
                    : `M${cx},${cy}L${at(start, r)}A${r},${r} 0 ${large} 1 ${at(end, r)}Z`
                }
                fill={colors[index]}
                stroke={style.background}
                strokeWidth={3}
              />
            )}
            <rect x={listX} y={y - 7} width={14} height={14} rx={3} fill={colors[index]} />
            <text x={listX + 28} y={y + 7} fill={style.ink} fontSize={20}>
              {categories[index]}
            </text>
            <text
              x={w - 4}
              y={y + 7}
              textAnchor="end"
              fill={style.ink}
              fontSize={20}
              fontWeight={index === lead ? 700 : 400}
            >
              {Math.round(share * 100)}%
            </text>
          </g>
        );
      })}
      {hole > 0 && (
        <text
          x={cx}
          y={cy + 17}
          textAnchor="middle"
          fill={style.ink}
          fontSize={48}
          fontWeight={700}
        >
          {Math.round((values[lead]! / total) * 100)}%
        </text>
      )}
    </>
  );
}

export function SlideChart(props: ChartProps): JSX.Element {
  const { chart, w, h } = props.element;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-full w-full overflow-visible" aria-hidden>
      {chart === 'bar' ? (
        <Columns {...props} />
      ) : chart === 'pie' || chart === 'donut' ? (
        <Round {...props} />
      ) : (
        <Trend {...props} />
      )}
    </svg>
  );
}
