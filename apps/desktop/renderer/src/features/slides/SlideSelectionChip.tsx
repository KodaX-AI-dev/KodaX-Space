import { Eye, MousePointer2, X } from 'lucide-react';
import { useI18n } from '../../i18n/I18nProvider.js';
import { slideElementsLabel } from './slideLabels.js';
import { useSlideSelection } from './slideSelection.js';

/** Shows in the composer what the next message is about. */
export function SlideSelectionChip({
  sessionId,
}: {
  readonly sessionId: string | null;
}): JSX.Element | null {
  const { t } = useI18n();
  const view = useSlideSelection((state) => state.view);
  const picked = useSlideSelection((state) => state.picked);
  const pick = useSlideSelection((state) => state.pick);
  if (!view || view.sessionId !== sessionId) return null;
  if (picked.length === 0)
    return (
      <span
        className="inline-flex items-center gap-1.5 whitespace-nowrap px-1 text-xs text-fg-muted"
        title={t('slides.lookingHint')}
        data-testid="slide-view-chip"
      >
        <Eye className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
        {view.planning ? t('slides.plan.looking') : t('slides.looking', { page: view.pageNumber })}
      </span>
    );
  return (
    <div
      className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-accent-border/40 bg-accent/10 py-1 pl-2 pr-1 text-xs text-fg-primary"
      data-testid="slide-selection-chip"
    >
      <MousePointer2 className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="truncate">
        {t('slides.onlyThis', {
          page: view.pageNumber,
          element: slideElementsLabel(
            t,
            picked.map((item) => item.id),
          ),
        })}
      </span>
      <button
        type="button"
        onClick={() => pick([])}
        aria-label={t('slides.clearSelection')}
        className="rounded p-0.5 text-fg-muted hover:bg-hover-bg hover:text-fg-primary"
      >
        <X className="h-3 w-3" aria-hidden />
      </button>
    </div>
  );
}
