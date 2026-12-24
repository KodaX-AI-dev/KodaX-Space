// The place of a workbook that was just asked for: the columns of the template, as far as there is
// one, and room for the rows. The workbook itself takes over once the agent has made its plan.

import type { SheetPlan } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { useActivityState } from '../../shell/ActivitySpinner.js';
import { useAppStore } from '../../store/appStore.js';
import { SlideNotice } from '../slides/SlideNotice.js';
import { SheetPending } from './SheetPlan.js';
import type { SheetTemplateChoice } from './sheetTemplateChoice.js';
import { sheetTemplateText } from './templates/index.js';

export function SheetStarting({
  title,
  template,
}: {
  /** What it is about, when the request says so. */
  readonly title: string | null;
  readonly template: SheetTemplateChoice | null;
}): JSX.Element {
  const { t, effectiveLocale } = useI18n();
  const { isStreaming } = useActivityState();
  const asking = useAppStore((state) =>
    state.askUserQueue.some((request) => request.sessionId === state.currentSessionId),
  );
  const table = template
    ? sheetTemplateText(template.id, effectiveLocale).tabs[0]!.changes.find(
        ({ op }) => op === 'table',
      )
    : undefined;
  const columns =
    (table?.columns as SheetPlan['columns'] | undefined) ??
    Array.from({ length: 5 }, () => ({ name: '' }));
  const busy = isStreaming && !asking;
  return (
    <div className="slides-frame sheet-frame h-full" data-testid="sheet-starting">
      <div className="slides-desk sheet-stage relative min-h-0 min-w-0 flex-1">
        {title && <h1 className="sheet-starting-title">{title}</h1>}
        <SheetPending
          plan={{ about: '', columns: columns.map(({ name }) => ({ name })) }}
          now={busy}
          styleId={template?.style ?? 'blue'}
        />
        <SlideNotice
          busy={busy}
          text={t(asking ? 'docs.asking' : isStreaming ? 'sheets.starting' : 'slides.notStarted')}
        />
      </div>
    </div>
  );
}
