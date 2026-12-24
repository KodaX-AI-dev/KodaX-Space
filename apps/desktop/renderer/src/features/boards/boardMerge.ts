// What was done by hand to something, put onto what that has become in the meantime: the agent may
// have changed it while it was being dragged or written in.

import type { BoardItem } from '@kodax-space/space-ipc-schema';

type Loose = Readonly<Record<string, unknown>>;
const isSame = (a: unknown, b: unknown): boolean =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

function mergedOnto(now: BoardItem, before: BoardItem, after: BoardItem): BoardItem {
  if (now === before || now.type !== after.type) return after;
  const [was, is, next] = [before as Loose, after as Loose, { ...now } as Record<string, unknown>];
  for (const key of new Set([...Object.keys(was), ...Object.keys(is)])) {
    if (isSame(was[key], is[key])) continue;
    // Moved by as much as it was moved, from wherever it is now.
    if ((key === 'x' || key === 'y') && typeof next[key] === 'number')
      next[key] = (next[key] as number) + (is[key] as number) - (was[key] as number);
    else if (is[key] === undefined) delete next[key];
    else next[key] = is[key];
  }
  return next as BoardItem;
}

/** Without what has been taken away meanwhile; new things are as they are. */
export function mergedItems(
  now: ReadonlyMap<string, BoardItem>,
  before: ReadonlyMap<string, BoardItem>,
  after: readonly BoardItem[],
): BoardItem[] {
  return after.flatMap((item) => {
    const was = before.get(item.id);
    if (!was) return [item];
    const is = now.get(item.id);
    return is ? [mergedOnto(is, was, item)] : [];
  });
}
