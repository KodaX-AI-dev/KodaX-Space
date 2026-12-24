// The place of a whiteboard that was just asked for: the template it will follow, faintly, until
// the agent has drawn the first part.

import { useI18n } from '../../i18n/I18nProvider.js';
import { useActivityState } from '../../shell/ActivitySpinner.js';
import { useAppStore } from '../../store/appStore.js';
import { SlideNotice } from '../slides/SlideNotice.js';
import { BoardThumb } from './BoardItems.js';
import type { BoardTemplateChoice } from './boardTemplateChoice.js';
import { boardOfTemplate } from './templates/index.js';

export function BoardStarting({
  title,
  template,
}: {
  /** What it is about, when the request says so. */
  readonly title: string | null;
  readonly template: BoardTemplateChoice | null;
}): JSX.Element {
  const { t, effectiveLocale } = useI18n();
  const { isStreaming } = useActivityState();
  const asking = useAppStore((state) =>
    state.askUserQueue.some((request) => request.sessionId === state.currentSessionId),
  );
  const board =
    template &&
    ('own' in template
      ? template.work
      : boardOfTemplate(template.id, template.style, effectiveLocale));
  const busy = isStreaming && !asking;
  return (
    <div className="slides-frame h-full" data-testid="board-starting">
      <div className="board-stage flex flex-col items-center justify-center gap-6 p-10">
        {title && <h1 className="board-starting-title">{title}</h1>}
        {board && (
          <div className="board-starting-shape" data-busy={busy} aria-hidden>
            <BoardThumb
              board={{ ...board, items: board.items.filter(isPlace) }}
              width={960}
              height={600}
            />
          </div>
        )}
        <SlideNotice
          busy={busy}
          text={t(asking ? 'docs.asking' : isStreaming ? 'boards.starting' : 'slides.notStarted')}
        />
      </div>
    </div>
  );
}

/** Where something will be, without the words of the sample. */
const isPlace = ({ id }: { readonly id: string }): boolean => id !== 'title' && id !== 'subtitle';
