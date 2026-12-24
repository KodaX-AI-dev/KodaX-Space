// Drawing on the page to show what a comment is about: around something with the pen, or a box
// over it. The bar takes the place of the editing tools while someone is commenting.

import { useState, type PointerEvent } from 'react';
import { MessageSquarePlus, Pencil, SquareDashed, Undo2, X } from 'lucide-react';
import { SLIDE_HEIGHT, SLIDE_WIDTH, type SlideStroke } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { Divider, Tool } from './slideControls.js';
import type { Box } from './slideGeometry.js';

export type MarkTool = 'point' | 'pen' | 'box';
type Spot = readonly [number, number];

const TOOLS = [
  ['point', MessageSquarePlus, 'slides.mark.point'],
  ['pen', Pencil, 'slides.mark.pen'],
  ['box', SquareDashed, 'slides.mark.box'],
] as const;
/** Shorter than this and the pointer has only slipped. */
const LEAST = 12;
/** A point this near the last one adds nothing to the line. */
const APART = 5;
const MOST = 240;

const boxed = ([ax, ay]: Spot, [bx, by]: Spot): SlideStroke => [
  [ax, ay],
  [bx, ay],
  [bx, by],
  [ax, by],
  [ax, ay],
];

/** Every other point until there are few enough; nobody sees the difference. */
export function thinned(line: readonly Spot[]): SlideStroke {
  let points = line;
  while (points.length > MOST)
    points = points.filter((_, at) => at % 2 === 0 || at === points.length - 1);
  return points.map(([x, y]) => [x, y]);
}

const Line = ({ stroke }: { readonly stroke: readonly Spot[] }): JSX.Element => (
  <polyline points={stroke.map((spot) => spot.join()).join(' ')} />
);

/** Lines over the page, and with a tool in hand the place to draw them. */
export function SlideMarksLayer({
  strokes,
  around,
  tool,
  onStroke,
}: {
  readonly strokes: readonly SlideStroke[];
  /** The element a comment hangs on. */
  readonly around?: Box;
  readonly tool?: 'pen' | 'box' | null;
  readonly onStroke?: (stroke: SlideStroke) => void;
}): JSX.Element {
  const [line, setLine] = useState<readonly Spot[]>([]);
  const start = (event: PointerEvent<SVGSVGElement>): void => {
    if (event.button !== 0) return;
    event.stopPropagation();
    const node = event.currentTarget;
    const area = node.getBoundingClientRect();
    const spot = (at: { readonly clientX: number; readonly clientY: number }): Spot => {
      const [x, y] = [(at.clientX - area.left) / area.width, (at.clientY - area.top) / area.height];
      const inside = (share: number): number => Math.min(1, Math.max(0, share));
      return [Math.round(inside(x) * SLIDE_WIDTH), Math.round(inside(y) * SLIDE_HEIGHT)];
    };
    const first = spot(event);
    let drawn: readonly Spot[] = [first];
    node.setPointerCapture(event.pointerId);
    const move = (next: globalThis.PointerEvent): void => {
      const here = spot(next);
      if (tool === 'box') drawn = boxed(first, here);
      else {
        const [x, y] = drawn.at(-1)!;
        if (Math.hypot(here[0] - x, here[1] - y) < APART) return;
        drawn = [...drawn, here];
      }
      setLine(drawn);
    };
    const end = (next: globalThis.PointerEvent): void => {
      node.removeEventListener('pointermove', move);
      node.removeEventListener('pointerup', end);
      node.removeEventListener('pointercancel', end);
      setLine([]);
      const far = drawn.some(([x, y]) => Math.hypot(x - first[0], y - first[1]) >= LEAST);
      if (next.type === 'pointerup' && far) onStroke?.(thinned(drawn));
    };
    node.addEventListener('pointermove', move);
    node.addEventListener('pointerup', end);
    node.addEventListener('pointercancel', end);
  };
  return (
    <svg
      viewBox={`0 0 ${SLIDE_WIDTH} ${SLIDE_HEIGHT}`}
      className="slide-marks"
      data-testid="slide-marks"
      data-drawing={tool != null}
      data-keeps-panel
      onPointerDown={tool ? start : undefined}
      // Someone may be in the middle of writing; the words go on after the line.
      onMouseDown={(event) => event.preventDefault()}
    >
      {around && (
        <rect x={around.x - 6} y={around.y - 6} width={around.w + 12} height={around.h + 12} />
      )}
      {strokes.map((stroke, at) => (
        <Line key={at} stroke={stroke} />
      ))}
      {line.length > 1 && <Line stroke={line} />}
    </svg>
  );
}

export function SlideMarkBar({
  tool,
  canUndo,
  onTool,
  onUndo,
  onClose,
}: {
  readonly tool: MarkTool;
  readonly canUndo: boolean;
  readonly onTool: (tool: MarkTool) => void;
  /** Takes the last line away again. */
  readonly onUndo: () => void;
  readonly onClose: () => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <div
      className="slides-bar absolute bottom-3.5 left-1/2 -translate-x-1/2"
      role="toolbar"
      aria-label={t('slides.comment.title')}
      data-testid="slide-mark-tools"
      data-keeps-panel
    >
      {TOOLS.map(([name, Icon, label]) => (
        <Tool
          key={name}
          label={t(label)}
          text={t(label)}
          Icon={Icon}
          pressed={tool === name}
          onClick={() => onTool(name)}
        />
      ))}
      <Divider />
      <Tool label={t('slides.mark.undo')} Icon={Undo2} disabled={!canUndo} onClick={onUndo} />
      <Tool label={t('slides.mark.close')} Icon={X} onClick={onClose} />
    </div>
  );
}
