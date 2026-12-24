// How wide words really are on this screen; needed where a number must not be cut off unseen.

import { wordsWidth } from '@kodax-space/space-ipc-schema';

const known = new Map<string, number>();
let pen: CanvasRenderingContext2D | null = null;

export const CELL_FACE =
  "system-ui, -apple-system, 'PingFang SC', 'Microsoft YaHei', 'Noto Sans SC', sans-serif";
/** The size of letters in pixels, for a size in points and a zoom. Eleven points are 13px here. */
export const lettersSize = (points: number, zoom: number): number =>
  Math.round((points / 11) * 13 * zoom * 10) / 10;

export function measured(text: string, pixels: number, bold = false): number {
  const key = `${bold ? 'b' : ''}${pixels}|${text}`;
  const found = known.get(key);
  if (found !== undefined) return found;
  pen ??= document.createElement('canvas').getContext('2d');
  if (!pen) return wordsWidth(text, (pixels / 13) * 11, bold);
  pen.font = `${bold ? '600 ' : ''}${pixels}px ${CELL_FACE}`;
  const width = pen.measureText(text).width;
  if (known.size > 20_000) known.clear();
  known.set(key, width);
  return width;
}
