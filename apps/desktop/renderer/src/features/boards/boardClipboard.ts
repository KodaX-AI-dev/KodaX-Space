// What is copied on a board, and what anything pasted becomes there: other items as they are,
// a table from a workbook, and a note for each line of a list.

import { z } from 'zod';
import {
  boardItemSchema,
  boardTableSize,
  boardWords,
  boxAround,
  fittedItem,
  isBoxed,
  type BoardColor,
  type BoardItem,
} from '@kodax-space/space-ipc-schema';
import type { Spot } from './boardGeometry.js';
import { copiesOf, newId, newNote, newTable, newText, NOTE_SIZE } from './boardNew.js';

const KIND = 'application/x-kodax-board';
const itemsSchema = z.array(boardItemSchema).min(1).max(2000);

export function copyItems(data: DataTransfer, items: readonly BoardItem[]): void {
  data.setData(KIND, JSON.stringify(items));
  data.setData('text/plain', items.map(boardWords).filter(Boolean).join('\n'));
}

function itemsFrom(data: DataTransfer): BoardItem[] | null {
  const kept = data.getData(KIND);
  if (!kept) return null;
  try {
    return itemsSchema.parse(JSON.parse(kept));
  } catch {
    // From another version of the program; its words are still there.
    return null;
  }
}

const [MOST_NOTES, LONGEST, ACROSS] = [60, 200, 5];
const [MOST_ROWS, MOST_COLUMNS] = [60, 12];
/** Null when there is nothing in it a board can take. */
export function pastedItems(
  data: DataTransfer,
  at: Spot,
  color: BoardColor,
): readonly BoardItem[] | null {
  const own = itemsFrom(data);
  if (own) {
    const around = boxAround(own.filter(isBoxed));
    const by = around
      ? {
          x: Math.round(at.x - around.x - around.w / 2),
          y: Math.round(at.y - around.y - around.h / 2),
        }
      : { x: 24, y: 24 };
    return copiesOf(own, by);
  }
  const text = data.getData('text/plain').replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  if (text.trim() === '') return null;
  const lines = text.split('\n');
  const cells = lines.map((line) => line.split('\t'));
  if (lines.length > 1 && cells.every((row) => row.length > 1)) {
    const across = Math.min(MOST_COLUMNS, Math.max(...cells.map((row) => row.length)));
    const rows = cells
      .slice(0, MOST_ROWS)
      .map((row) => Array.from({ length: across }, (_, c) => (row[c] ?? '').slice(0, 1000)));
    const { w, h, widths } = boardTableSize(rows);
    const table = newTable(newId(), at, rows.length, across);
    const place = { x: Math.round(at.x - w / 2), y: Math.round(at.y - h / 2) };
    return [{ ...table, ...place, rows, w, h, widths }];
  }
  const said = lines
    .map((line) => line.replace(/^\s*(?:[-*•·]|\d+[.、)])\s*/, '').trim())
    .filter(Boolean);
  const isList =
    said.length > 1 && said.length <= MOST_NOTES && said.every((line) => line.length <= LONGEST);
  if (!isList) {
    const words = { ...newText(newId(), at), text: text.slice(0, 4000) };
    // A paragraph gets a width to read it in; a few words are as wide as they are.
    const isLong = lines.some((line) => line.length > 40);
    return [fittedItem(isLong ? { ...words, w: 640, wraps: true as const } : words)];
  }
  const across = Math.min(ACROSS, Math.ceil(Math.sqrt(said.length)));
  const notes = said.map((line) => fittedItem({ ...newNote(newId(), at, color), text: line }));
  // One height for all, as they stand in rows.
  const h = Math.max(...notes.map((note) => note.h));
  const [stepX, stepY] = [NOTE_SIZE.w + 16, h + 16];
  const down = Math.ceil(said.length / across);
  const [left, top] = [at.x - (across * stepX - 16) / 2, at.y - (down * stepY - 16) / 2];
  return notes.map((note, place) => ({
    ...{ ...note, h },
    x: Math.round(left + (place % across) * stepX),
    y: Math.round(top + Math.floor(place / across) * stepY),
  }));
}
