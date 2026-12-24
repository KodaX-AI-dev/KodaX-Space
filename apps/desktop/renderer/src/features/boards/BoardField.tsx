// Writing on a board: in a note, a shape, on the plane, in a cell, on a line, or the name of an area.

import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import { staysTyping } from '../slides/slidePart.js';

export function BoardField({
  text,
  isNew = false,
  oneLine = false,
  most = 4000,
  label,
  className,
  style,
  onSize,
  onDone,
  onNext,
}: {
  readonly text: string;
  /** Something just put there: its sample words are all picked, to be typed over. */
  readonly isNew?: boolean;
  /** Return ends it instead of beginning another line. */
  readonly oneLine?: boolean;
  readonly most?: number;
  readonly label: string;
  readonly className?: string;
  readonly style?: CSSProperties;
  /** How much room the words take, each time that changes. */
  readonly onSize?: (size: { readonly w: number; readonly h: number }) => void;
  /** Once, with what is written there in the end. */
  readonly onDone: (text: string, size: { readonly w: number; readonly h: number }) => void;
  /** Tab, or Command and Return: goes on to the next one. */
  readonly onNext?: (by: 1 | -1) => void;
}): JSX.Element {
  const field = useRef<HTMLSpanElement | null>(null);
  const done = useRef(false);
  const latest = useRef({ onDone, onSize });
  latest.current = { onDone, onSize };
  const said = (): string =>
    (field.current!.innerText ?? '')
      .replace(/\u00a0/g, ' ')
      .replace(/\n$/, '')
      .slice(0, most);
  const size = (): { w: number; h: number } => ({
    w: field.current!.offsetWidth,
    h: field.current!.offsetHeight,
  });
  const finish = (words = said(), room = size()): void => {
    if (done.current) return;
    done.current = true;
    latest.current.onDone(words, room);
  };
  const shown = useRef(false);
  useLayoutEffect(() => {
    const node = field.current!;
    node.textContent = text;
    node.focus({ preventScroll: true });
    const range = document.createRange();
    range.selectNodeContents(node);
    if (!isNew) range.collapse(false);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    shown.current = true;
    return () => {
      // What was written so far is kept, however the field comes to go; it may also come right back.
      const [words, room] = [said(), size()];
      shown.current = false;
      queueMicrotask(() => {
        if (!shown.current) finish(words, room);
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for the words it begins with
  }, []);
  return (
    <span
      ref={field}
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      role="textbox"
      aria-label={label}
      aria-multiline={!oneLine}
      spellCheck={false}
      data-testid="board-field"
      className={`board-field ${className ?? ''}`}
      style={style}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onInput={() => latest.current.onSize?.(size())}
      onBlur={(event) => {
        // The bar over it changes how it looks, and the writing goes on.
        if (!staysTyping(event.relatedTarget)) finish();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        const held = event.metaKey || event.ctrlKey;
        const isNext = onNext && (event.key === 'Tab' || (event.key === 'Enter' && held));
        if (event.key !== 'Escape' && !isNext && !(event.key === 'Enter' && (held || oneLine)))
          return;
        event.preventDefault();
        finish();
        if (isNext) onNext(event.shiftKey ? -1 : 1);
      }}
    />
  );
}
