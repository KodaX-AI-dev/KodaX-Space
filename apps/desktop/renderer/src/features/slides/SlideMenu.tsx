// The menu of the right mouse button: everything that can be done with what is under the pointer.

import { Fragment, useEffect, useRef } from 'react';
import { FloatingPanel, MenuItem } from './SlidePopover.js';

export interface MenuAction {
  readonly label: string;
  readonly keys?: string;
  readonly disabled?: boolean;
  readonly run: () => void;
}

export function SlideMenu({
  x,
  y,
  groups,
  onClose,
}: {
  /** Where the pointer was, in the window. */
  readonly x: number;
  readonly y: number;
  /** A line is drawn between the groups. */
  readonly groups: readonly (readonly MenuAction[])[];
  readonly onClose: () => void;
}): JSX.Element {
  const list = useRef<HTMLDivElement | null>(null);
  useEffect(() => list.current?.querySelector('button')?.focus({ preventScroll: true }), []);
  return (
    <FloatingPanel
      near={() => ({ left: x, right: x, top: y - 8, bottom: y - 8 })}
      side="right"
      onClose={onClose}
      testId="slide-menu"
      className="min-w-[208px] !p-1.5"
    >
      <div
        ref={list}
        onKeyDown={(event) => {
          event.stopPropagation();
          const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
          if (step === 0) return;
          event.preventDefault();
          const items = [...list.current!.querySelectorAll<HTMLElement>('button:enabled')];
          const at = items.indexOf(document.activeElement as HTMLElement);
          items[(at + step + items.length) % items.length]?.focus();
        }}
      >
        {groups
          .filter((group) => group.length > 0)
          .map((group, at) => (
            <Fragment key={group[0]!.label}>
              {at > 0 && <div className="mx-2 my-1 h-px bg-border-default" />}
              {group.map(({ run, ...action }) => (
                <MenuItem
                  key={action.label}
                  {...action}
                  onClick={() => {
                    onClose();
                    run();
                  }}
                />
              ))}
            </Fragment>
          ))}
      </div>
    </FloatingPanel>
  );
}
