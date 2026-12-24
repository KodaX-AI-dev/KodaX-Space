// The look a deck from a file has as a whole: what its colors are and which typefaces it is set in.
// Many files leave the theme as it came and color everything by hand, so what is seen counts more.

import { mix, writeOwnStyle, type SlidePage } from '@kodax-space/space-ipc-schema';
import { cleanFace, kindOfFace, toHsl, type Theme } from './theme.js';

const isLively = (hex: string): boolean => {
  const [, s, l] = toHsl(hex);
  return s > 0.25 && l > 0.12 && l < 0.92;
};
const isAlike = (a: string, b: string): boolean => {
  const [[h1, s1, l1], [h2, s2, l2]] = [toHsl(a), toHsl(b)];
  const turn = Math.min(Math.abs(h1 - h2), 1 - Math.abs(h1 - h2));
  return turn < 0.05 && Math.abs(s1 - s2) < 0.35 && Math.abs(l1 - l2) < 0.16;
};
const most = (counts: ReadonlyMap<string, number>): string | undefined =>
  [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];

export function slideLook(
  pages: readonly SlidePage[],
  theme: Theme,
  used: {
    readonly seen: ReadonlyMap<string, number>;
    readonly faces: ReadonlyMap<string, number>;
    readonly headFaces: ReadonlyMap<string, number>;
  },
  usual: { readonly background: string; readonly ink: string },
): string {
  const papers = new Map<string, number>();
  for (const { background } of pages)
    if (background) papers.set(background, (papers.get(background) ?? 0) + 1);
  const background = most(papers) ?? theme.colors.lt1 ?? usual.background;
  const isDark = toHsl(background)[2] < 0.45;
  const ink = isDark ? '#FFFFFF' : (theme.colors.dk1 ?? usual.ink);
  const series: string[] = [];
  const themed = [1, 2, 3, 4, 5, 6].flatMap((at) => theme.colors[`accent${at}`] ?? []);
  const seen = [...used.seen].sort((a, b) => b[1] - a[1]).map(([hex]) => hex);
  for (const hex of [...seen.filter(isLively), ...themed])
    if (series.length < 3 && hex !== background && !series.some((one) => isAlike(one, hex)))
      series.push(hex);
  while (series.length < 3)
    series.push(mix(series[0] ?? '#3456D1', background, 0.35 * Math.max(1, series.length)));
  const face = (counts: ReadonlyMap<string, number>, given: string): string =>
    cleanFace(most(counts) ?? given) || 'Microsoft YaHei';
  const body = face(used.faces, theme.fonts.minor);
  const heading = face(used.headFaces.size > 0 ? used.headFaces : used.faces, theme.fonts.major);
  return writeOwnStyle({
    ...{ background, ink, muted: mix(ink, background, 0.42), accent: series[0]! },
    ...{ panel: mix(background, ink, 0.05), line: mix(background, ink, 0.16) },
    spark: series[1]!,
    series: [series[0]!, series[1]!, series[2]!],
    font: kindOfFace(heading) === 'serif' ? 'serif' : 'sans',
    weight: 400,
    faces: { heading, body },
  });
}
