import { useCallback, useEffect, useRef, useState } from 'react';

/** How long the agent may take to begin before it is taken not to have heard. */
const BEGINS_WITHIN = 8000;

/** The comments handed to the agent and not answered, until it stops working. */
export function useAskedComments(working: boolean) {
  const [asked, setAsked] = useState<ReadonlySet<string>>(new Set());
  const began = useRef(false);
  const waits = asked.size > 0;
  useEffect(() => {
    if (!waits) return;
    if (working) {
      began.current = true;
      return;
    }
    const timer = setTimeout(
      () => {
        began.current = false;
        setAsked(new Set());
      },
      began.current ? 0 : BEGINS_WITHIN,
    );
    return () => clearTimeout(timer);
  }, [waits, working]);
  const add = useCallback(
    (ids: readonly string[]): void => setAsked((before) => new Set([...before, ...ids])),
    [],
  );
  const has = useCallback((id: string): boolean => asked.has(id), [asked]);
  return { add, has };
}
