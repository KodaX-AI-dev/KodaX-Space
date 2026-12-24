// What is said about some cells: a new remark, or one with the answers below it.

import { areaOf, parseArea, type Area, type SheetComment } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { CommentTalk, CommentWrite } from '../slides/CommentTalk.js';
import { FloatingPanel } from '../slides/SlidePopover.js';

export function SheetTalk({
  range,
  near,
  said,
  number,
  asked,
  working,
  onWrite,
  onReply,
  onRemove,
  onClose,
}: {
  readonly range: string;
  /** Where cells stand in the window. */
  readonly near: (area: Area) => DOMRect;
  /** Null while it is being written. */
  readonly said: SheetComment | null;
  readonly number: number;
  /** Handed to the agent, which has not answered yet. */
  readonly asked: boolean;
  readonly working: boolean;
  readonly onWrite: (text: string, send: boolean) => void;
  readonly onReply: (comment: string, text: string, send: boolean) => void;
  readonly onRemove: (comment: string) => void;
  readonly onClose: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const { r1, c2 } = parseArea(range)!;
  return (
    <FloatingPanel
      near={() => near(areaOf({ r: r1, c: c2 }))}
      side="right"
      focus="textarea"
      testId="sheet-comment"
      className="w-[272px]"
      onClose={onClose}
    >
      {said ? (
        <CommentTalk
          comment={said}
          number={number}
          asked={asked}
          working={working}
          onReply={(text, send) => onReply(said.id, text, send)}
          onRemove={() => onRemove(said.id)}
        />
      ) : (
        <>
          <p className="mb-2 text-xs text-fg-muted">{t('sheets.comment.on', { range })}</p>
          <CommentWrite
            label={t('slides.comment.placeholder')}
            working={working}
            onWrite={onWrite}
          />
        </>
      )}
    </FloatingPanel>
  );
}
