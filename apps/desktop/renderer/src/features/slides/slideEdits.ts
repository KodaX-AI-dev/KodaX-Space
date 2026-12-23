// What can be done to everything that is picked. The bar over it, the settings panel, the menu and
// the keys all go through here, so each does the same thing to the same part.

import type {
  SlideChange,
  SlideElement,
  SlideFormat,
  SlidePage,
} from '@kodax-space/space-ipc-schema';
import { alignBoxes, spreadBoxes, type Alignment, type Box } from './slideGeometry.js';
import { partOf, typedChanges, useSlidePart } from './slidePart.js';

export interface EditTarget {
  readonly page: SlidePage;
  readonly picked: readonly SlideElement[];
  readonly onChange: (changes: readonly SlideChange[]) => void;
}

/** What a table is or is not as a whole, whatever cells of it are chosen. */
const OF_TABLE = ['header', 'locked', 'group'];

/** A group name not used on this page yet. */
function nextGroup(page: SlidePage): string {
  const used = page.elements.map((element) => Number(element.group?.slice(1)) || 0);
  return `g${Math.max(0, ...used) + 1}`;
}

export function editsFor({ page, picked, onChange }: EditTarget) {
  const [first] = picked;
  const each = (change: (at: { page: string; element: string }) => SlideChange): void =>
    onChange(picked.map((element) => change({ page: page.id, element: element.id })));
  const place = (boxes: readonly Box[]): void =>
    onChange(
      boxes.map((box, at) => ({ op: 'box', page: page.id, element: picked[at]!.id, ...box })),
    );
  const format = (change: SlideFormat): void => {
    const { part } = useSlidePart.getState();
    if (!part || picked.length !== 1 || part.id !== first!.id)
      return each((at) => ({ op: 'format', ...at, ...change }));
    const typing = part.kind === 'words' ? part : part.typing;
    if (typing?.mark(change)) return;
    const cells =
      part.kind === 'cells' && !Object.keys(change).some((key) => OF_TABLE.includes(key));
    onChange([
      ...typedChanges(page.id, first!, part),
      {
        ...{ op: 'format', page: page.id, element: part.id, ...change },
        ...(cells ? { part: partOf(part) } : {}),
      },
    ]);
  };
  return {
    format,
    /** Whether all of it is one group already. */
    grouped:
      picked.length > 1 &&
      first?.group !== undefined &&
      picked.every((element) => element.group === first.group),
    group: () => format({ group: nextGroup(page) }),
    ungroup: () => format({ group: null }),
    locked: picked.length > 0 && picked.every((element) => element.locked),
    lock: (locked: boolean) => format({ locked }),
    remove: () =>
      onChange(
        picked
          .filter((element) => !element.locked)
          .map((element) => ({ op: 'remove', page: page.id, element: element.id })),
      ),
    order: (to: 'front' | 'forward' | 'backward' | 'back') => {
      // From the far end inwards, so that several keep their own order.
      const pile = page.elements.filter((element) => picked.includes(element));
      const turns = to === 'forward' || to === 'back' ? pile.reverse() : pile;
      onChange(turns.map(({ id }) => ({ op: 'order', page: page.id, element: id, to })));
    },
    align: (how: Alignment) => place(alignBoxes(picked, how)),
    spread: (along: 'x' | 'y') => place(spreadBoxes(picked, along)),
    /** Larger or smaller around its own middle; the words of a table along with it. */
    scale: (by: number) =>
      onChange(
        picked.flatMap((element): SlideChange[] => {
          const at = { page: page.id, element: element.id };
          const [w, h] = [Math.round(element.w * by), Math.round(element.h * by)];
          if (Math.min(w, h) < 12 || w > 2400) return [];
          const x = Math.round(element.x + (element.w - w) / 2);
          const y = Math.round(element.y + (element.h - h) / 2);
          const words: SlideChange[] =
            element.type === 'text' || element.type === 'table'
              ? [{ op: 'format', ...at, size: Math.min(60, Math.max(8, element.size * by)) }]
              : [];
          return [...words, { op: 'box', ...at, x, y, w, h }];
        }),
      ),
  };
}
export type SlideEdits = ReturnType<typeof editsFor>;
