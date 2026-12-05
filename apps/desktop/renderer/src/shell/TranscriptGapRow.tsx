import { useEffect, useLayoutEffect, useRef } from 'react';
import { LoaderCircle } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider.js';
import type { TranscriptGap } from '../store/productSessionView.js';

/** Load the rows of a gap above or below it, from the loaded item on that side. */
export interface GapFillTarget {
  readonly side: 'older' | 'newer';
  readonly edgeId: string;
}

/** Reached from below, the segment under the gap grows up; reached from above, the one over it grows down. */
export function gapFillSide(
  gap: TranscriptGap,
  rowCenter: number,
  viewportCenter: number,
): GapFillTarget | undefined {
  if (gap.unjoinable) return undefined;
  if (gap.beforeId !== undefined && (rowCenter < viewportCenter || gap.afterId === undefined))
    return { side: 'older', edgeId: gap.beforeId };
  return gap.afterId !== undefined ? { side: 'newer', edgeId: gap.afterId } : undefined;
}

const GAP_FILL_MARGIN = '600px 0px';
const GAP_FILL_RETRY_MS = 250;

/**
 * Rows between two loaded parts of one transcript that are not read yet. Near the viewport it
 * loads them; `onFill` returns false while another history read holds the transcript.
 */
export function TranscriptGapRow({
  rowId,
  gap,
  index,
  feedSize,
  root,
  onFill,
}: {
  readonly rowId: string;
  readonly gap: TranscriptGap;
  readonly index: number;
  readonly feedSize: number;
  readonly root: () => HTMLElement | null;
  readonly onFill: (target: GapFillTarget) => boolean;
}): JSX.Element {
  const { t } = useI18n();
  const rowRef = useRef<HTMLDivElement>(null);
  const fillRef = useRef(onFill);
  const rootRef = useRef(root);
  const gapRef = useRef(gap);
  useLayoutEffect(() => {
    fillRef.current = onFill;
    rootRef.current = root;
    gapRef.current = gap;
  });
  const { afterId, beforeId, unjoinable } = gap;

  useEffect(() => {
    const row = rowRef.current;
    const scroller = rootRef.current();
    if (!row || !scroller || unjoinable) return;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const attempt = (): void => {
      retry = undefined;
      const viewport = scroller.getBoundingClientRect();
      const bounds = row.getBoundingClientRect();
      const target = gapFillSide(
        gapRef.current,
        bounds.top + bounds.height / 2,
        viewport.top + viewport.height / 2,
      );
      if (target && !fillRef.current(target)) retry = setTimeout(attempt, GAP_FILL_RETRY_MS);
    };
    const observer = new IntersectionObserver(
      (entries) => {
        if (retry !== undefined) clearTimeout(retry);
        retry = undefined;
        // One batch can hold several changes of this row; the last is the current one.
        if (entries.at(-1)?.isIntersecting) attempt();
      },
      { root: scroller, rootMargin: GAP_FILL_MARGIN },
    );
    observer.observe(row);
    return () => {
      observer.disconnect();
      if (retry !== undefined) clearTimeout(retry);
    };
  }, [afterId, beforeId, unjoinable]);

  return (
    <div
      ref={rowRef}
      data-window-row={rowId}
      data-testid="transcript-gap"
      data-unjoinable={unjoinable ? 'true' : undefined}
      role="article"
      aria-posinset={index + 1}
      aria-setsize={feedSize}
      className="flex items-center justify-center gap-2 py-2 text-xs text-fg-muted"
    >
      {unjoinable ? (
        <span>{t('conversation.transcriptGapUnjoinable')}</span>
      ) : (
        <>
          <LoaderCircle
            className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
            aria-hidden
          />
          <span role="status">{t('conversation.transcriptGapLoading')}</span>
        </>
      )}
    </div>
  );
}
