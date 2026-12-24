import { LoaderCircle, Sparkles } from 'lucide-react';
import { useI18n } from '../../i18n/I18nProvider.js';

/** The step from the plan to the work, the same for a deck, a document and a workbook. */
export function StartBar({
  text,
  label,
  working,
  onStart,
}: {
  /** What the plan has in it, and that it can be changed. */
  readonly text: string;
  readonly label: string;
  /** The agent is still at the plan. */
  readonly working: boolean;
  readonly onStart: () => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <div className="slides-bar slides-start" data-testid="plan-start">
      {working && <LoaderCircle className="h-4 w-4 shrink-0 animate-spin text-[#2f6fd6]" />}
      <span className="min-w-0 truncate" role="status">
        {working ? t('slides.plan.working') : text}
      </span>
      <button
        type="button"
        disabled={working}
        onClick={onStart}
        className="btn-accent inline-flex h-9 shrink-0 items-center gap-2 rounded-full px-5 text-sm font-medium disabled:opacity-50"
      >
        <Sparkles className="h-4 w-4" strokeWidth={1.75} aria-hidden />
        {label}
      </button>
    </div>
  );
}
