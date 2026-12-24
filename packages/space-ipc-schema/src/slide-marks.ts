// What someone has drawn around on a page. The agent gets the names of what lies inside, not the
// line itself.

import { seenBox, shared } from './slide-layout.js';
import type { SlideElement, SlidePage, SlideStroke } from './slides.js';

/** The smallest box around everything drawn. */
export function strokesBox(strokes: readonly SlideStroke[]): ReturnType<typeof seenBox> {
  const across = strokes.flatMap((stroke) => stroke.map(([x]) => x));
  const down = strokes.flatMap((stroke) => stroke.map(([, y]) => y));
  const [x, y] = [Math.min(...across), Math.min(...down)];
  return { x, y, w: Math.max(...across) - x, h: Math.max(...down) - y };
}

/**
 * The elements drawn around: whatever lies mostly inside one of the lines. A line around a part of
 * something large, such as one bar of a chart, is about that; the topmost one has it.
 */
export function markedElements(
  page: SlidePage,
  strokes: readonly SlideStroke[],
): readonly SlideElement[] {
  const found = new Set<SlideElement>();
  for (const stroke of strokes) {
    const area = strokesBox([stroke]);
    // Lines and thin shapes have hardly any area of their own.
    const inside = page.elements.filter((element) => {
      const box = seenBox(element);
      return shared(area, box) >= 0.5 * box.w * box.h;
    });
    const middle = { x: area.x + area.w / 2, y: area.y + area.h / 2, w: 1, h: 1 };
    const under = page.elements.filter((element) => shared(middle, seenBox(element)) > 0).at(-1);
    for (const element of inside.length > 0 ? inside : under ? [under] : []) found.add(element);
  }
  return page.elements.filter((element) => found.has(element));
}
