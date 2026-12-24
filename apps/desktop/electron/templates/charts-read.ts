// The numbers of a chart in an Office file, as it was last seen there.

import type { SlideElement } from '@kodax-space/space-ipc-schema';
import { first, kid, kidsOf, numberOf, type Xml } from './xml.js';

type Chart = Extract<SlideElement, { type: 'chart' }>;
const KINDS: Readonly<Record<string, Chart['chart']>> = {
  ...{ barChart: 'bar', bar3DChart: 'bar', lineChart: 'line', line3DChart: 'line' },
  ...{ areaChart: 'area', area3DChart: 'area', pieChart: 'pie', pie3DChart: 'pie' },
  ...{ doughnutChart: 'donut', radarChart: 'line', ofPieChart: 'pie' },
};

const wordsAt = (node: Xml | null): readonly string[] => {
  const cache = first(node, 'strCache') ?? first(node, 'numCache');
  const count = numberOf(kid(cache, 'ptCount'), 'val') ?? 0;
  const words = Array.from({ length: Math.min(count, 200) }, () => '');
  for (const point of kidsOf(cache, 'pt')) {
    const at = numberOf(point, 'idx') ?? -1;
    if (at >= 0 && at < words.length) words[at] = kid(point, 'v')?.text ?? '';
  }
  return words;
};

const MOST = { series: 6, points: 24 } as const;

export interface ReadChart {
  readonly drawn: Pick<Chart, 'chart' | 'categories' | 'series'>;
  /** Some of its numbers are not in it: too many, or drawn in another way over the rest. */
  readonly isPart: boolean;
}

/** Null for a chart of a kind that is not known here, or without numbers. */
export function readChart(root: Xml): ReadChart | null {
  const drawn = first(root, 'plotArea')?.kids ?? [];
  const all = drawn.filter(({ name }) => /Chart$/.test(name));
  const found = drawn.find(({ name }) => KINDS[name]);
  if (!found) return null;
  const lines = kidsOf(found, 'ser');
  const series = lines.slice(0, MOST.series).flatMap((one, at) => {
    const values = wordsAt(kid(one, 'val'))
      .slice(0, MOST.points)
      .map((word) => Number(word) || 0);
    const name = first(kid(one, 'tx'), 'v')?.text.trim().slice(0, 60);
    return values.length > 0 ? [{ name: name || `${at + 1}`, values }] : [];
  });
  const count = series[0]?.values.length ?? 0;
  if (count === 0) return null;
  const named = wordsAt(kid(kidsOf(found, 'ser')[0], 'cat'));
  const points = Math.max(...lines.map((one) => wordsAt(kid(one, 'val')).length));
  const read = {
    chart: KINDS[found.name]!,
    categories: Array.from({ length: count }, (_, at) => (named[at] || `${at + 1}`).slice(0, 60)),
    series: series.map((one) => ({
      ...one,
      values: Array.from({ length: count }, (_, at) => one.values[at] ?? 0),
    })),
  };
  return {
    drawn: read,
    isPart: all.length > 1 || lines.length > MOST.series || points > MOST.points,
  };
}
