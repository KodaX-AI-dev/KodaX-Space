// A starting task of an expert goes into the composer when the user picks that very sentence.

// Kept for the window: one left in the composer is still recognized as untouched after leaving
// the page and coming back.
let lastStarter: string | null = null;

/** It replaces nothing or the previous one, and goes below anything the user wrote. */
export function composeStarter(current: string, previous: string | null, next: string): string {
  if (current.trim() === '' || current === previous) return next;
  return next === '' ? current : `${current.trimEnd()}\n${next}`;
}

export function fillStarter(starter: string): void {
  const previous = lastStarter;
  lastStarter = starter;
  const compose = (text: string): string => composeStarter(text, previous, starter);
  window.dispatchEvent(new CustomEvent('kodax-space.compose-prefill', { detail: { compose } }));
}
