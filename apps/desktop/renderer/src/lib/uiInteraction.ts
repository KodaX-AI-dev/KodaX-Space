import { useEffect, type RefObject } from 'react';

type KeyboardLikeEvent =
  | {
      readonly isComposing?: boolean;
      readonly keyCode?: number;
      readonly nativeEvent?: {
        readonly isComposing?: boolean;
        readonly keyCode?: number;
      };
    }
  | KeyboardEvent;

/**
 * Guard Enter/shortcut handlers against active IME composition (CJK/Japanese/Korean).
 */
export function isImeComposing(event: KeyboardLikeEvent): boolean {
  const native = 'nativeEvent' in event && event.nativeEvent ? event.nativeEvent : event;
  return Boolean(native.isComposing) || native.keyCode === 229;
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

export function getFocusableElements(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) =>
      !el.hidden &&
      el.getAttribute('aria-hidden') !== 'true' &&
      !el.closest('[inert]') &&
      (el.offsetParent !== null || el.getClientRects().length > 0),
  );
}

/**
 * Click-outside + Escape dismissal for click-opened popovers and menus.
 * Replaces fragile `onMouseLeave` handlers so menus never vanish when the pointer
 * briefly crosses the edge, while still dismissing cleanly on outside clicks or Esc.
 */
export function usePopoverDismiss({
  open,
  containerRef,
  onClose,
  restoreFocusRef,
  closeOnEscape = true,
  includeParentContainer = false,
}: {
  readonly open: boolean;
  readonly containerRef: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
  readonly restoreFocusRef?: RefObject<HTMLElement | null>;
  readonly closeOnEscape?: boolean;
  /**
   * Set true when the popover component renders as a sibling of its trigger button
   * inside a shared wrapper element, so clicking the trigger toggles instead of double-firing.
   */
  readonly includeParentContainer?: boolean;
}): void {
  useEffect(() => {
    if (!open) return;

    const containsTarget = (target: Node): boolean => {
      const node = containerRef.current;
      if (!node) return false;
      if (node.contains(target)) return true;
      if (includeParentContainer && node.parentElement?.contains(target)) return true;
      return false;
    };

    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (containsTarget(target)) return;
      onClose();
    };

    const onKeyDown = (event: KeyboardEvent): void => {
      if (!closeOnEscape || event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
      const target = restoreFocusRef?.current;
      if (target && target.isConnected) {
        requestAnimationFrame(() => {
          if (target.isConnected) target.focus();
        });
      }
    };

    document.addEventListener('pointerdown', onPointerDown, true);
    if (closeOnEscape) {
      window.addEventListener('keydown', onKeyDown, true);
    }
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      if (closeOnEscape) {
        window.removeEventListener('keydown', onKeyDown, true);
      }
    };
  }, [open, containerRef, onClose, restoreFocusRef, closeOnEscape, includeParentContainer]);
}

/**
 * Accessible dialog focus management: initial focus, Tab/Shift+Tab focus trap,
 * optional Escape handler, and focus restoration to the opener on close.
 */
export function useModalFocusTrap({
  active,
  containerRef,
  onEscape,
  initialFocusRef,
}: {
  readonly active: boolean;
  readonly containerRef: RefObject<HTMLElement | null>;
  readonly onEscape?: () => void;
  readonly initialFocusRef?: RefObject<HTMLElement | null>;
}): void {
  useEffect(() => {
    if (!active) return;
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const frame = requestAnimationFrame(() => {
      const container = containerRef.current;
      if (!container) return;
      const target =
        initialFocusRef?.current ??
        getFocusableElements(container)[0] ??
        (container.tabIndex >= -1 ? container : null);
      if (target && !container.contains(document.activeElement)) {
        target.focus();
      }
    });

    const onKeyDown = (event: KeyboardEvent): void => {
      const container = containerRef.current;
      if (!container) return;

      if (event.key === 'Escape' && onEscape && !event.defaultPrevented) {
        event.preventDefault();
        event.stopPropagation();
        onEscape();
        return;
      }

      if (event.key !== 'Tab') return;
      const focusable = getFocusableElements(container);
      if (focusable.length === 0) {
        event.preventDefault();
        container.focus();
        return;
      }
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const activeEl = document.activeElement;
      if (!container.contains(activeEl)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }
      if (event.shiftKey && activeEl === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && activeEl === last) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('keydown', onKeyDown, true);
      if (previousFocus && previousFocus.isConnected) {
        previousFocus.focus();
      }
    };
  }, [active, containerRef, onEscape, initialFocusRef]);
}
