// The calendar for a cell that holds a day.

import { dayParts, daySerial } from '@kodax-space/space-ipc-schema';
import { Days } from '../docs/DocHere.js';
import { FloatingPanel } from '../slides/SlidePopover.js';

export function SheetDay({
  serial,
  near,
  onChoose,
  onClose,
}: {
  /** The day there is now, as Excel counts it; null when the cell is empty. */
  readonly serial: number | null;
  readonly near: () => DOMRect;
  readonly onChoose: (serial: number) => void;
  readonly onClose: () => void;
}): JSX.Element {
  const parts = serial === null ? null : dayParts(serial);
  const now = parts ? new Date(parts.year, parts.month - 1, parts.day) : new Date();
  return (
    <FloatingPanel
      near={near}
      onClose={onClose}
      testId="sheet-day"
      className="w-[252px] !p-2.5"
      focus='[aria-pressed="true"]'
    >
      <Days
        now={now}
        onChoose={(day) => {
          // The time of day that stood there stays.
          const time = (serial ?? 0) % 1;
          onChoose(daySerial(day.getFullYear(), day.getMonth() + 1, day.getDate()) + time);
        }}
      />
    </FloatingPanel>
  );
}
