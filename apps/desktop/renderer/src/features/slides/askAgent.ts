/** Sends a message about the deck; whatever is being written in the composer stays there. */
export function askAgent(text: string): void {
  window.dispatchEvent(
    new CustomEvent('kodax-space.compose-prefill', {
      detail: { text, submit: true, aside: true },
    }),
  );
}
