// Room for a picture of a work that is only drawn while it is on the screen or close to it, so that
// a page of a hundred templates costs no more than the few that can be seen.

import { useEffect, useRef, useState, type ReactNode } from 'react';

/** Drawn this far ahead, in pixels, so that nobody scrolls into an empty place. */
const AHEAD = '900px';

export function WhenNear({
  ratio,
  children,
}: {
  /** Width to height; the room is the same whether it is drawn or not. */
  readonly ratio: number;
  readonly children: ReactNode;
}): JSX.Element {
  const room = useRef<HTMLSpanElement | null>(null);
  const [isNear, setNear] = useState(false);
  useEffect(() => {
    // The margin has to hold inside of what scrolls; the types do not know that one yet.
    const reach: IntersectionObserverInit & { readonly scrollMargin: string } = {
      scrollMargin: AHEAD,
    };
    const observer = new IntersectionObserver((entries) => {
      setNear(entries.at(-1)!.isIntersecting);
    }, reach);
    observer.observe(room.current!);
    return () => observer.disconnect();
  }, []);
  return (
    <span ref={room} className="block overflow-hidden" style={{ aspectRatio: ratio }}>
      {isNear && children}
    </span>
  );
}
