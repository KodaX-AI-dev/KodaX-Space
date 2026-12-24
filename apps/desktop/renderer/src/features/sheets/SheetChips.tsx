// What the composer says about workbooks: which one is open, what is selected in it, and the
// template the next one starts from.

import { Eye, LayoutTemplate, MousePointer2, X } from 'lucide-react';
import { useI18n } from '../../i18n/I18nProvider.js';
import { useSheetSelection } from './sheetSelection.js';
import { useSheetTemplate } from './sheetTemplateChoice.js';
import { sheetTemplateText } from './templates/index.js';

const CHIP =
  'inline-flex max-w-full items-center gap-1.5 rounded-md border border-accent-border/40 bg-accent/10 py-1 pl-2 pr-1 text-xs text-fg-primary';
const CLEAR = 'rounded p-0.5 text-fg-muted hover:bg-hover-bg hover:text-fg-primary';

export function SheetSelectionChip({
  sessionId,
}: {
  readonly sessionId: string | null;
}): JSX.Element | null {
  const { t } = useI18n();
  const { view, picked } = useSheetSelection();
  if (!view || view.sessionId !== sessionId) return null;
  if (!picked)
    return (
      <span
        className="inline-flex items-center gap-1.5 whitespace-nowrap px-1 text-xs text-fg-muted"
        title={t('sheets.lookingHint')}
        data-testid="sheet-view-chip"
      >
        <Eye className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
        {t(view.planning ? 'sheets.editing' : 'sheets.looking')}
      </span>
    );
  return (
    <div className={CHIP} data-testid="sheet-selection-chip">
      <MousePointer2 className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="max-w-[260px] truncate">
        {picked.chart
          ? t('sheets.onlyChart', { name: picked.words || view.tab.name })
          : t('sheets.onlyThis', { tab: view.tab.name, range: picked.range })}
      </span>
      <button
        type="button"
        onClick={() => useSheetSelection.setState({ picked: null })}
        aria-label={t('slides.clearSelection')}
        className={CLEAR}
      >
        <X className="h-3 w-3" aria-hidden />
      </button>
    </div>
  );
}

export function SheetTemplateChip(): JSX.Element | null {
  const { t, effectiveLocale } = useI18n();
  const { chosen, choose } = useSheetTemplate();
  if (!chosen) return null;
  return (
    <div className={CHIP} data-testid="sheet-template-chip">
      <LayoutTemplate className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="truncate">
        {t('templates.using', { name: sheetTemplateText(chosen.id, effectiveLocale).name })}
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
