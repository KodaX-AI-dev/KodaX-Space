// What the tools put on a page, before it is changed to say something.

import {
  seenBox,
  type PartnerAssetT,
  type SlideElement,
  type SlideShape,
} from '@kodax-space/space-ipc-schema';
import { placeNew, type Box } from './slideGeometry.js';

type Elements = readonly SlideElement[];
/** Something new does not land exactly on what is there already. */
const place = (w: number, h: number, elements: Elements): Box =>
  placeNew(w, h, elements.map(seenBox));

export const newText = (text: string, elements: Elements): SlideElement => ({
  type: 'text',
  id: 'new',
  ...place(480, 48, elements),
  text,
  size: 32,
  bold: false,
  color: 'ink',
  align: 'left',
  font: 'body',
});

const SQUARE: ReadonlySet<SlideShape> = new Set(['ellipse', 'triangle', 'diamond', 'star']);
export function newShape(shape: SlideShape, elements: Elements): SlideElement {
  const [w, h] = SQUARE.has(shape) ? [180, 180] : [240, 160];
  return { type: 'rect', id: 'new', ...place(w, h, elements), fill: 'main', shape };
}

export const newChart = (series: string, elements: Elements): SlideElement => ({
  type: 'chart',
  id: 'new',
  ...place(560, 340, elements),
  chart: 'bar',
  categories: ['A', 'B', 'C'],
  series: [{ name: series, values: [30, 50, 40] }],
});

export const newTable = (rows: number, columns: number, elements: Elements): SlideElement => ({
  type: 'table',
  id: 'new',
  ...place(Math.min(1088, 180 * columns), 52 * rows, elements),
  rows: Array.from({ length: rows }, () => Array<string>(columns).fill('')),
  size: 24,
});

/** A picture as large as a page has room for, in its own proportions. */
export function newPicture(
  asset: Pick<PartnerAssetT, 'id' | 'width' | 'height'>,
  elements: Elements,
): SlideElement {
  const [width, height] = [asset.width ?? 560, asset.height ?? 400];
  const scale = Math.min(560 / width, 400 / height);
  const box = place(width * scale, height * scale, elements);
  return { type: 'image', id: 'new', ...box, asset: asset.id, fit: 'contain' };
}
