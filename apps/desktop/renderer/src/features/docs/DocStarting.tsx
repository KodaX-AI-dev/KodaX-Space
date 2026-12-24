// The place of a document that was just asked for: its title, as far as it is known, and room for
// the parts. The document itself takes over once the agent has made its outline.

import { useI18n } from '../../i18n/I18nProvider.js';
import { useActivityState } from '../../shell/ActivitySpinner.js';
import { useAppStore } from '../../store/appStore.js';
import { SlideNotice } from '../slides/SlideNotice.js';
import { docData, docVars } from './docLook.js';
import { DocBody } from './DocView.js';
import type { DocTemplateChoice } from './docTemplateChoice.js';
import { docTemplateText } from './templates/index.js';

const PARTS = 5;

export function DocStarting({
  title,
  template,
}: {
  /** What it is about, when the request says so. */
  readonly title: string | null;
  readonly template: DocTemplateChoice | null;
}): JSX.Element {
  const { t, effectiveLocale } = useI18n();
  const { isStreaming } = useActivityState();
  const asking = useAppStore((state) =>
    state.askUserQueue.some((request) => request.sessionId === state.currentSessionId),
  );
  const own = template && 'own' in template ? template.work : null;
  const shared = template && !('own' in template) ? template : null;
  const style = shared?.style ?? 'plain';
  const parts = shared
    ? (docTemplateText(shared.id, effectiveLocale).markdown.match(/^## .*/gm)?.length ?? PARTS)
    : PARTS;
  return (
    <div className="slides-frame doc-frame h-full" data-testid="doc-starting">
      <div className="slides-desk relative min-h-0 min-w-0 flex-1">
        <div className="doc-desk">
          <div className="doc-sheet doc-sheet--open">
            {own ? (
              // What is there to be filled in; the copy of it takes its place in a moment.
              <DocBody doc={own} />
            ) : (
              <div className="doc-body" style={docVars(style)} {...docData(style)}>
                {title ? (
                  <h1 className="doc-line" data-line="heading" data-level="0">
                    {title}
                  </h1>
                ) : (
                  <div className="doc-pending w-1/2" data-now={isStreaming && !asking} />
                )}
                {Array.from({ length: parts }, (_, at) => (
                  <div key={at} className="pt-5">
                    <div className="doc-pending mb-2.5 !w-1/3 !py-2" />
                    <div
                      className="doc-pending !py-6"
                      data-now={at === 0 && isStreaming && !asking}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
        <SlideNotice
          busy={isStreaming && !asking}
          text={t(asking ? 'docs.asking' : isStreaming ? 'docs.starting' : 'slides.notStarted')}
        />
      </div>
    </div>
  );
}
