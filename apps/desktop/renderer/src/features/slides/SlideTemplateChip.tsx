import { LayoutTemplate, X } from 'lucide-react';
import { useI18n } from '../../i18n/I18nProvider.js';
import { useSlideTemplate } from './slideTemplateChoice.js';
import { slideTemplateText } from './templates/index.js';

/** Shows in the composer which template the next deck starts from. */
export function SlideTemplateChip(): JSX.Element | null {
  const { t, effectiveLocale } = useI18n();
  const { chosen, choose } = useSlideTemplate();
  if (!chosen) return null;
  return (
    <div
      className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-accent-border/40 bg-accent/10 py-1 pl-2 pr-1 text-xs text-fg-primary"
      data-testid="slide-template-chip"
    >
      <LayoutTemplate className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="truncate">
        {t('templates.using', { name: slideTemplateText(chosen.id, effectiveLocale).name })}
      </span>
      <button
        type="button"
        onClick={() => choose(null)}
        aria-label={t('templates.clear')}
        className="rounded p-0.5 text-fg-muted hover:bg-hover-bg hover:text-fg-primary"
      >
        <X className="h-3 w-3" aria-hidden />
      </button>
    </div>
  );
}
