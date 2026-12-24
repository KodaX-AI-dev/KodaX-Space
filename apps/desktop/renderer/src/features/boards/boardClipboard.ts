// What is copied on a board, and what anything pasted becomes there: other items as they are,
// a table from a workbook, and a note for each line of a list.

import { z } from 'zod';
import {
  boardItemSchema,
  boardWords,
  boxAround,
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
    return [{ ...newTable(newId(), at, rows.length, across), rows }];
  }
  const said = lines
    .map((line) => line.replace(/^\s*(?:[-*•·]|\d+[.、)])\s*/, '').trim())
    .filter(Boolean);
  const isList =
    said.length > 1 && said.length <= MOST_NOTES && said.every((line) => line.length <= LONGEST);
  if (!isList) return [{ ...newText(newId(), at), text: text.slice(0, 4000) }];
  const across = Math.min(ACROSS, Math.ceil(Math.sqrt(said.length)));
  const [stepX, stepY] = [NOTE_SIZE.w + 16, NOTE_SIZE.h + 16];
  const down = Math.ceil(said.length / across);
  return said.map((line, place) => ({
    ...newNote(
      newId(),
      {
        x: at.x + ((place % across) - (across - 1) / 2) * stepX,
        y: at.y + (Math.floor(place / across) - (down - 1) / 2) * stepY,
      },
      color,
    ),
    text: line,
  }));
}
