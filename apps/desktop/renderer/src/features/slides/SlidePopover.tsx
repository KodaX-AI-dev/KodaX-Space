import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { keepsTyping } from './slidePart.js';

type Side = 'above' | 'below' | 'right';
const GAP = 8;

interface Near {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

/**
 * A small panel beside something, closed by Escape or a press elsewhere. It is drawn over the
 * window, so a scrolling list never cuts it off.
 */
export function FloatingPanel({
  near,
  side = 'below',
  at,
  stays = false,
  focus,
  owner,
  onClose,
  testId,
  className = '',
  children,
}: {
  readonly near: () => Near;
  readonly side?: Side;
  /** Another value looks for the place anew, keeping what is in the panel. */
  readonly at?: string;
  /** A press elsewhere leaves it open: there may be something written in it. */
  readonly stays?: boolean;
  /** What takes the keyboard, as soon as the panel is in its place and can be seen. */
  readonly focus?: string;
  /** The button that opened it, whose presses are its own business. */
  readonly owner?: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
  readonly testId?: string;
  readonly className?: string;
  readonly children: ReactNode;
}): JSX.Element {
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  const latest = useRef({ near, onClose });
  latest.current = { near, onClose };
  useLayoutEffect(() => {
    const by = latest.current.near();
    const { width, height } = panel.current!.getBoundingClientRect();
    // On the other side when there is no room on this one.
    const turned = by.right + GAP + width > window.innerWidth && by.left - GAP - width > 0;
    const [left, top] =
      side === 'right'
        ? [turned ? by.left - GAP - width : by.right + GAP, by.top]
        : [
            (by.left + by.right) / 2 - width / 2,
            side === 'above' ? by.top - GAP - height : by.bottom + GAP,
          ];
    // Nor does it cover what it is about for want of room below it.
    const raised = side === 'below' && top + height + GAP > window.innerHeight;
    const over = by.top - GAP - height;
    const inside = (value: number, size: number, room: number): number =>
      Math.max(GAP, Math.min(value, room - size - GAP));
    setPlace({
      left: inside(left, width, window.innerWidth),
      top: inside(raised && over > 0 ? over : top, height, window.innerHeight),
    });
  }, [side, at]);
  const placed = place !== null;
  useEffect(() => {
    if (placed && focus)
      panel.current?.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true });
  }, [placed, focus]);
  useEffect(() => {
    const close = (): void => latest.current.onClose();
    const onPointer = (event: PointerEvent): void => {
      const target = event.target as Element;
      if (stays || target.closest?.('[data-keeps-panel]')) return;
      if (panel.current?.contains(target) || owner?.current?.contains(target)) return;
      // A panel opened from inside this one comes after it in the page, and is part of it.
      const inner = target.closest?.('[data-floating]');
      const after = inner && panel.current?.compareDocumentPosition(inner);
      if (after && after & Node.DOCUMENT_POSITION_FOLLOWING) return;
      // A field in it hands over what was written before it goes.
      const field = document.activeElement;
      if (field instanceof HTMLElement && panel.current?.contains(field)) field.blur();
      close();
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.stopPropagation();
      close();
      owner?.current?.focus();
    };
    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', close);
    };
  }, [owner, stays]);
  return createPortal(
    <div
      ref={panel}
      data-floating
      data-testid={testId}
      style={place ?? { left: 0, top: 0, visibility: 'hidden' }}
      className={`fixed z-[60] rounded-xl border border-border-default bg-surface-4 p-3 shadow-xl ${place ? 'slide-panel' : ''} ${className}`}
      // Drawn elsewhere, but still inside the editor for React: a press here is not one there.
      onPointerDown={(event) => event.stopPropagation()}
      {...keepsTyping}
      onContextMenu={(event) => event.stopPropagation()}
    >
      {children}
    </div>,
    document.body,
  );
}

/** A button that opens a small panel, closed also by a choice inside it. */
export function SlidePopover({
  label,
  button,
  side,
  testId,
  className,
  buttonClass = 'slide-tool',
  children,
}: {
  readonly label: string;
  readonly button: ReactNode;
  readonly side?: Side;
  readonly testId?: string;
  readonly className?: string;
  readonly buttonClass?: string;
  readonly children: (close: () => void) => ReactNode;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const close = useCallback((): void => setOpen(false), []);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        title={label}
        aria-label={label}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={buttonClass}
      >
        {button}
      </button>
      {open && (
        <FloatingPanel
          near={() => trigger.current!.getBoundingClientRect()}
          side={side}
          owner={trigger}
          onClose={close}
          testId={testId}
          className={className}
        >
          {children(close)}
        </FloatingPanel>
      )}
    </>
  );
}

/** A plain list of things to do, for a popover. */
export function MenuItem({
  label,
  keys,
  disabled,
  onClick,
}: {
  readonly label: string;
  /** The keys that do the same. */
  readonly keys?: string;
  readonly disabled?: boolean;
  readonly onClick: () => void;
}): JSX.Element {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex h-8 w-full items-center whitespace-nowrap rounded-md px-2.5 text-left text-[13px] text-fg-primary outline-none hover:bg-hover-bg focus-visible:bg-hover-bg disabled:opacity-40"
    >
      {label}
      {keys && <span className="ml-auto pl-8 text-xs text-fg-muted">{keys}</span>}
    </button>
  );
}
