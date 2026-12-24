// What the composer says about documents: which one is open, what is marked in it, and the template
// the next one starts from.

import { Eye, LayoutTemplate, MousePointer2, X } from 'lucide-react';
import { useI18n } from '../../i18n/I18nProvider.js';
import { useDocSelection } from './docSelection.js';
import { useDocTemplate } from './docTemplateChoice.js';
import { docTemplateText } from './templates/index.js';

const CHIP =
  'inline-flex max-w-full items-center gap-1.5 rounded-md border border-accent-border/40 bg-accent/10 py-1 pl-2 pr-1 text-xs text-fg-primary';
const CLEAR = 'rounded p-0.5 text-fg-muted hover:bg-hover-bg hover:text-fg-primary';

export function DocSelectionChip({
  sessionId,
}: {
  readonly sessionId: string | null;
}): JSX.Element | null {
  const { t } = useI18n();
  const { view, picked } = useDocSelection();
  if (!view || view.sessionId !== sessionId) return null;
  if (!picked || picked.here)
    return (
      <span
        className="inline-flex items-center gap-1.5 whitespace-nowrap px-1 text-xs text-fg-muted"
        title={t('docs.lookingHint')}
        data-testid="doc-view-chip"
      >
        <Eye className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
        {t(view.planning ? 'docs.editing' : 'docs.looking')}
      </span>
    );
  return (
    <div className={CHIP} data-testid="doc-selection-chip">
      <MousePointer2 className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="max-w-[260px] truncate">
        {t('docs.onlyThis', {
          words: picked.words ? `“${picked.words.replace(/\s+/g, ' ')}”` : t('docs.thing'),
        })}
      </span>
      <button
        type="button"
        onClick={() => useDocSelection.setState({ picked: null })}
        aria-label={t('slides.clearSelection')}
        className={CLEAR}
      >
        <X className="h-3 w-3" aria-hidden />
      </button>
    </div>
  );
}

export function DocTemplateChip(): JSX.Element | null {
  const { t, effectiveLocale } = useI18n();
  const { chosen, choose } = useDocTemplate();
  if (!chosen) return null;
  return (
    <div className={CHIP} data-testid="doc-template-chip">
      <LayoutTemplate className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="truncate">
        {t('templates.using', { name: docTemplateText(chosen.id, effectiveLocale).name })}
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
