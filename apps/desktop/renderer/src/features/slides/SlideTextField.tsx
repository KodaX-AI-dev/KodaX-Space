// Typing right on the page, in the text's own looks. Marked words can look different from the rest.
// The words are kept here and drawn from them after every key, so what the browser makes of the
// markup never matters; only while an input method is composing is it left alone.

import { useEffect, useLayoutEffect, useRef } from 'react';
import {
  MARK_KEYS,
  markWords,
  replaceWords,
  retypeWords,
  wordLines,
  type SlideElement,
  type SlideFormat,
  type SlideStyle,
  type SlideWords,
} from '@kodax-space/space-ipc-schema';
import { slideLooksStyle, slideRunLooks, slideTextStyle } from './SlidePageView.js';
import { staysTyping, type Point, type Typing } from './slidePart.js';

type TextElement = Extract<SlideElement, { type: 'text' }>;
type Range2 = readonly [number, number];

const wordsOf = ({ text, marks = [] }: TextElement): SlideWords => ({ text, marks });
const HELD = 'slide-part';

function draw(root: HTMLElement, words: SlideWords, element: TextElement, style: SlideStyle): void {
  root.replaceChildren(
    ...wordLines(words).map((runs) => {
      const line = document.createElement('div');
      line.className = 'slide-line';
      if (runs.length === 0) line.append(document.createElement('br'));
      for (const { text, looks } of runs) {
        const span = document.createElement('span');
        Object.assign(span.style, slideLooksStyle(slideRunLooks(element, looks), style));
        span.textContent = text;
        line.append(span);
      }
      return line;
    }),
  );
}

const read = (root: HTMLElement): string =>
  [...root.childNodes].map((line) => line.textContent ?? '').join('\n');

/** Counts the characters up to a place in the markup, a new line being one. */
function countTo(root: HTMLElement, node: Node, offset: number): number {
  const lines = [...root.childNodes];
  const at = lines.findIndex((line) => line === node || line.contains(node));
  const before = lines.slice(0, at < 0 ? offset : at);
  const length = before.reduce((sum, line) => sum + (line.textContent ?? '').length + 1, 0);
  if (at < 0) return Math.min(length, read(root).length);
  const inside = document.createRange();
  inside.setStart(lines[at]!, 0);
  inside.setEnd(node, offset);
  return length + inside.toString().length;
}

/** The place in the markup after that many characters. */
function placeAt(root: HTMLElement, count: number): readonly [Node, number] {
  let left = count;
  for (const line of root.childNodes) {
    const length = (line.textContent ?? '').length;
    if (left <= length) {
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const size = walker.currentNode.textContent!.length;
        if (left <= size) return [walker.currentNode, left];
        left -= size;
      }
      return [line, 0];
    }
    left -= length + 1;
  }
  return [root, root.childNodes.length];
}

function rangeFor(root: HTMLElement, [start, end]: Range2): Range {
  const range = document.createRange();
  range.setStart(...placeAt(root, start));
  range.setEnd(...placeAt(root, end));
  return range;
}

export function SlideTextField({
  element,
  style,
  at,
  label,
  onWords,
  onTyped,
  onLeave,
}: {
  readonly element: TextElement;
  readonly style: SlideStyle;
  /** Where the pointer was, or behind the words; null marks everything, to be typed over. */
  readonly at: Point | 'end' | null;
  readonly label?: string;
  /** What is typed and marked so far, for the tools; null when the typing is over. */
  readonly onWords: (now: Typing | null) => void;
  /** The words, and how tall they stand, when the typing ends with something changed. */
  readonly onTyped?: (words: SlideWords, height: number) => void;
  readonly onLeave: () => void;
}): JSX.Element {
  const field = useRef<HTMLDivElement | null>(null);
  const words = useRef(wordsOf(element));
  const range = useRef<Range2>([at === 'end' ? element.text.length : 0, element.text.length]);
  const touched = useRef(false);
  /** What the deck has; a change of it from elsewhere wins over what is typed here. */
  const known = useRef('');
  const history = useRef<{ past: SlideWords[]; future: SlideWords[]; at: number }>({
    past: [],
    future: [],
    at: 0,
  });
  const latest = useRef({ element, style, onWords, onTyped });
  latest.current = { element, style, onWords, onTyped };

  const report = (): void => {
    const [start, end] = range.current;
    latest.current.onWords({ words: words.current, start, end, mark });
  };
  const show = (focus: boolean): void => {
    const root = field.current;
    if (!root) return;
    draw(root, words.current, latest.current.element, latest.current.style);
    if (focus) {
      root.focus({ preventScroll: true });
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(rangeFor(root, range.current));
    } else hold();
    report();
  };
  /** While the keyboard is in a tool, the marked words still show that they are. */
  const hold = (): void => {
    CSS.highlights.set(HELD, new Highlight(rangeFor(field.current!, range.current)));
  };
  const inTool = (): boolean => document.activeElement?.closest('[data-keeps-typing]') != null;
  const change = (next: SlideWords, to: Range2, together = false): void => {
    const { past, at: last } = history.current;
    const now = Date.now();
    // Keys pressed one after another are taken back together.
    history.current = {
      past: together && past.length > 0 && now - last < 900 ? past : [...past, words.current],
      future: [],
      at: now,
    };
    touched.current = true;
    words.current = next;
    range.current = to;
    show(!inTool());
  };
  const type = (insert: string): void => {
    const [start, end] = range.current;
    const to = start + insert.length;
    change(replaceWords(words.current, start, end, insert), [to, to]);
  };
  const step = (from: 'past' | 'future'): boolean => {
    const { past, future } = history.current;
    const back = from === 'past';
    const next = back ? past.at(-1) : future[0];
    if (!next) return false;
    history.current = back
      ? { past: past.slice(0, -1), future: [words.current, ...future], at: 0 }
      : { past: [...past, words.current], future: future.slice(1), at: 0 };
    words.current = next;
    range.current = [next.text.length, next.text.length];
    show(true);
    return true;
  };
  function mark(format: SlideFormat): boolean {
    const keys = Object.keys(format);
    if (keys.some((key) => !(MARK_KEYS as readonly string[]).includes(key))) return false;
    const [start, end] = range.current;
    const { text } = words.current;
    // Only words can be highlighted, so without a choice all of them are.
    const whole = start === end && !('highlight' in format);
    // The whole text changes in the deck; here no part goes on being different in that.
    const looks = whole ? Object.fromEntries(keys.map((key) => [key, null])) : format;
    const all = start === end;
    const marks = markWords(words.current, all ? 0 : start, all ? text.length : end, looks);
    if (!whole) change({ text, marks }, [start, end]);
    else words.current = { text, marks };
    return !whole;
  }

  useLayoutEffect(() => {
    const now = JSON.stringify(wordsOf(element));
    const first = known.current === '';
    if (now !== known.current && !first) words.current = wordsOf(element);
    known.current = now;
    show(!inTool());
    if (!first || !at || at === 'end') return;
    const spot = document.caretRangeFromPoint(at.x, at.y);
    const root = field.current!;
    const count =
      spot && root.contains(spot.startContainer)
        ? countTo(root, spot.startContainer, spot.startOffset)
        : words.current.text.length;
    range.current = [count, count];
    show(true);
    // Drawn anew when the element changes, and only then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [element, style]);

  useEffect(() => {
    const root = field.current!;
    let composing = false;
    const caret = (): Range2 | null => {
      const selection = window.getSelection();
      if (!selection?.anchorNode || !root.contains(selection.anchorNode)) return null;
      const from = countTo(root, selection.anchorNode, selection.anchorOffset);
      const to = countTo(root, selection.focusNode!, selection.focusOffset);
      return from < to ? [from, to] : [to, from];
    };
    const sync = (): void => {
      const text = read(root);
      const to = caret() ?? [text.length, text.length];
      change(retypeWords(words.current, text), to, true);
    };
    const beforeInput = (event: InputEvent): void => {
      const { inputType, dataTransfer } = event;
      if (composing) return;
      if (inputType === 'insertParagraph' || inputType === 'insertLineBreak') type('\n');
      else if (inputType === 'insertFromPaste' || inputType === 'insertFromDrop')
        // A cell of a spreadsheet comes with a line end of its own.
        type(
          (dataTransfer?.getData('text/plain') ?? '').replace(/\r\n?/g, '\n').replace(/\n$/, ''),
        );
      // Undo and looks have their own ways here.
      else if (!/^(history|format)/.test(inputType)) return;
      event.preventDefault();
    };
    const input = (): void => {
      if (!composing) sync();
    };
    const start = (): void => {
      composing = true;
    };
    const end = (): void => {
      composing = false;
      sync();
    };
    const moved = (): void => {
      const now = composing ? null : caret();
      if (!now || (now[0] === range.current[0] && now[1] === range.current[1])) return;
      range.current = now;
      report();
    };
    root.addEventListener('beforeinput', beforeInput);
    root.addEventListener('input', input);
    root.addEventListener('compositionstart', start);
    root.addEventListener('compositionend', end);
    document.addEventListener('selectionchange', moved);
    return () => {
      root.removeEventListener('beforeinput', beforeInput);
      root.removeEventListener('input', input);
      root.removeEventListener('compositionstart', start);
      root.removeEventListener('compositionend', end);
      document.removeEventListener('selectionchange', moved);
      CSS.highlights.delete(HELD);
      const { element: last, onWords: tell, onTyped: done } = latest.current;
      tell(null);
      if (!touched.current) return;
      const scale = root.clientWidth / last.w;
      done?.(words.current, Math.ceil(root.scrollHeight / scale));
    };
    // The listeners reach everything through refs; one field is one sitting of typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      ref={field}
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      aria-multiline="true"
      aria-label={label}
      spellCheck={false}
      data-testid="slide-text-field"
      data-list={element.list}
      onPointerDown={(event) => event.stopPropagation()}
      onFocus={() => CSS.highlights.delete(HELD)}
      onBlur={(event) => (staysTyping(event.relatedTarget) ? hold() : onLeave())}
      onKeyDown={(event) => {
        const command = event.metaKey || event.ctrlKey;
        const key = event.key.toLowerCase();
        // Bold and the like belong to the editor's keys, and so does undo once nothing is left here.
        if (command && 'biu'.includes(key)) return;
        if (command && key === 'z' && !step(event.shiftKey ? 'future' : 'past')) return;
        event.stopPropagation();
        if (command && key === 'z') event.preventDefault();
        if (event.nativeEvent.isComposing) return;
        if (event.key !== 'Escape' && !(event.key === 'Enter' && command)) return;
        event.preventDefault();
        // The keys go back to the element itself, for moving or deleting it.
        const holder = event.currentTarget.closest<HTMLElement>('[data-slide-element]');
        onLeave();
        holder?.focus();
      }}
      className="slide-words w-full min-w-0 cursor-text !outline-none"
      style={{ ...slideTextStyle(element, style), caretColor: 'currentColor' }}
    />
  );
}
