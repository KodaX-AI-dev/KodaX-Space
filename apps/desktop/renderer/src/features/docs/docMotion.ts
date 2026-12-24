// How things move around a document: going to a place in it, what the agent writes appearing as it
// is written, and the frame changing around the page. With less motion asked for, all of it is
// simply there.

import { flushSync } from 'react-dom';

const isStill = (): boolean =>
  document.documentElement.classList.contains('q-minimal') ||
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Changes the frame around the page, or its look, from the one into the other. */
export function smoothly(change: () => void): void {
  if (isStill()) change();
  else document.startViewTransition(() => flushSync(change));
}

const gliding = new WeakMap<HTMLElement, number>();
export function stopGliding(desk: HTMLElement): void {
  cancelAnimationFrame(gliding.get(desk) ?? 0);
  gliding.delete(desk);
}
/** Quick at first and slow at the end, however far it is. */
export function glide(desk: HTMLElement, to: number): void {
  stopGliding(desk);
  const from = desk.scrollTop;
  const way = Math.max(0, Math.min(to, desk.scrollHeight - desk.clientHeight)) - from;
  const time = Math.min(440, 200 + Math.abs(way) / 8);
  if (isStill() || Math.abs(way) < 2) {
    desk.scrollTop = from + way;
    return;
  }
  const start = performance.now();
  const step = (now: number): void => {
    const part = Math.min(1, Math.max(0, now - start) / time);
    desk.scrollTop = from + way * (1 - (1 - part) ** 3);
    if (part < 1) gliding.set(desk, requestAnimationFrame(step));
  };
  gliding.set(desk, requestAnimationFrame(step));
}

/** What the agent has changed lights up once, so that the eye finds it. */
export function lightUp(blocks: readonly HTMLElement[]): void {
  if (isStill()) return;
  for (const block of blocks)
    block.animate(
      [{ backgroundColor: 'rgb(46 158 107 / 0.2)' }, { backgroundColor: 'rgb(46 158 107 / 0)' }],
      { duration: 1500, easing: 'ease-out' },
    );
}

// ---- writing

const UNWRITTEN = 'doc-unwritten';
/** A character of text, a thing drawn whole, and the longest one section may take. */
const [PER_CHARACTER, PER_THING, MOST] = [11, 260, 2600];

interface Piece {
  readonly block: HTMLElement;
  readonly texts: readonly Text[];
  readonly length: number;
  readonly start: number;
  readonly time: number;
}

function piecesOf(blocks: readonly HTMLElement[]): { pieces: readonly Piece[]; time: number } {
  const drawn = blocks.map((block) => {
    const texts: Text[] = [];
    // A table appears as one, like a chart: letters crawling through its cells say nothing.
    if (block.classList.contains('doc-line')) {
      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) texts.push(walker.currentNode as Text);
    }
    const length = texts.reduce((sum, text) => sum + text.data.length, 0);
    return { block, texts, length, time: length > 0 ? length * PER_CHARACTER : PER_THING };
  });
  const all = drawn.reduce((sum, { time }) => sum + time, 0);
  const share = Math.min(1, MOST / all);
  let start = 0;
  const pieces = drawn.map((piece) => {
    const placed = { ...piece, start, time: piece.time * share };
    start += placed.time;
    return placed;
  });
  return { pieces, time: start };
}

/**
 * Lets blocks that are already there appear word by word behind a caret. Nothing in the text is
 * touched: what is still to come is only not drawn, so it can be typed in or saved at any time.
 * Returns what brings it to its end at once.
 */
export function writeOut(
  blocks: readonly HTMLElement[],
  desk: HTMLElement,
  caret: HTMLElement,
  /** Whether the desk is to keep up with the caret. */
  isFollowed: () => boolean,
): () => void {
  if (isStill() || blocks.length === 0) return () => {};
  const { pieces, time } = piecesOf(blocks);
  const last = pieces.at(-1)!;
  const arriving = pieces.map(({ block, start }) =>
    block.animate(
      [
        { opacity: 0, transform: 'translateY(5px)' },
        { opacity: 1, transform: 'none' },
      ],
      { duration: 180, delay: start, easing: 'ease-out', fill: 'backwards' },
    ),
  );
  const sheet = caret.offsetParent as HTMLElement;
  const moveCaret = (rect: DOMRect): void => {
    const paper = sheet.getBoundingClientRect();
    caret.style.transform = `translate(${rect.right - paper.left}px, ${rect.top - paper.top}px)`;
    caret.style.height = `${rect.height}px`;
    caret.dataset.on = 'true';
    const { top, height } = desk.getBoundingClientRect();
    const below = rect.bottom - (top + height * 0.72);
    if (below > 0 && isFollowed()) desk.scrollTop += Math.max(1, below * 0.14);
  };
  const begun = performance.now();
  let frame = 0;
  const end = (): void => {
    cancelAnimationFrame(frame);
    for (const animation of arriving) animation.cancel();
    CSS.highlights.delete(UNWRITTEN);
    delete caret.dataset.on;
  };
  const step = (now: number): void => {
    const at = now - begun;
    if (at >= time) return end();
    const piece = pieces.filter(({ start }) => start <= at).at(-1) ?? pieces[0]!;
    let left = Math.floor(piece.length * Math.min(1, Math.max(0, at - piece.start) / piece.time));
    const text = piece.texts.find((node) => {
      if (left < node.data.length) return true;
      left -= node.data.length;
      return false;
    });
    if (piece.block.isConnected && last.block.isConnected) {
      const rest = new Range();
      if (text) rest.setStart(text, left);
      else rest.setStartAfter(piece.block);
      rest.setEndAfter(last.block);
      CSS.highlights.set(UNWRITTEN, new Highlight(rest));
    }
    if (text?.isConnected) {
      const letter = new Range();
      letter.setStart(text, Math.max(0, left - 1));
      letter.setEnd(text, Math.max(1, left));
      moveCaret(letter.getBoundingClientRect());
    }
    frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
  return end;
}
