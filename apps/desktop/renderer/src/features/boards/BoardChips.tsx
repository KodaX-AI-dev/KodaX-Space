// What the composer says about whiteboards: what is picked on the open one, and the template the
// next one starts from.

import { Eye, LayoutTemplate, MousePointer2, X } from 'lucide-react';
import { useI18n } from '../../i18n/I18nProvider.js';
import { picksOn, pickOnBoard, useBoardSelection } from './boardSelection.js';
import { boardChoiceName, useBoardTemplate } from './boardTemplateChoice.js';

const CHIP =
  'inline-flex max-w-full items-center gap-1.5 rounded-md border border-accent-border/40 bg-accent/10 py-1 pl-2 pr-1 text-xs text-fg-primary';
const CLEAR = 'rounded p-0.5 text-fg-muted hover:bg-hover-bg hover:text-fg-primary';

export function BoardSelectionChip({
  sessionId,
}: {
  readonly sessionId: string | null;
}): JSX.Element | null {
  const { t } = useI18n();
  const { view, picked: ids } = useBoardSelection();
  if (!view || view.sessionId !== sessionId) return null;
  const picked = picksOn(view.board, ids);
  if (picked.length === 0)
    return (
      <span
        className="inline-flex items-center gap-1.5 whitespace-nowrap px-1 text-xs text-fg-muted"
        title={t('boards.lookingHint')}
        data-testid="board-view-chip"
      >
        <Eye className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
        {t('boards.looking')}
      </span>
    );
  const words = picked.length === 1 ? picked[0]!.current.replaceAll('\n', ' ').trim() : '';
  return (
    <div className={CHIP} data-testid="board-selection-chip">
      <MousePointer2 className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="max-w-[260px] truncate">
        {words ? t('boards.onlyThis', { words }) : t('boards.onlyThese', { count: picked.length })}
      </span>
      <button
        type="button"
        onClick={() => pickOnBoard([])}
        aria-label={t('slides.clearSelection')}
        className={CLEAR}
      >
        <X className="h-3 w-3" aria-hidden />
      </button>
    </div>
  );
}

export function BoardTemplateChip(): JSX.Element | null {
  const { t, effectiveLocale } = useI18n();
  const { chosen, choose } = useBoardTemplate();
  if (!chosen) return null;
  return (
    <div className={CHIP} data-testid="board-template-chip">
      <LayoutTemplate className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="truncate">
        {t('templates.using', { name: boardChoiceName(chosen, effectiveLocale) })}
      </span>
      <button
        type="button"
        onClick={() => choose(null)}
        aria-label={t('templates.clear')}
        className={CLEAR}
      >
        <X className="h-3 w-3" aria-hidden />
      </button>
    </div>
  );
}
