// Whiteboard templates: the cards on the templates page, and the window in which one is chosen.

import { useState } from 'react';
import {
  BOARD_STYLE_IDS,
  boardStyle,
  boardTint,
  type BoardStyleId,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { BoardThumb } from '../boards/BoardItems.js';
import { likelyBoard, type BoardTemplateChoice } from '../boards/boardTemplateChoice.js';
import {
  BOARD_TEMPLATES,
  boardOfTemplate,
  boardTemplateText,
  type BoardTemplateId,
} from '../boards/templates/index.js';
import { boardChoice, type OwnBoardChoice } from '../templates/ownTemplatePrompt.js';
import type { OwnTemplate } from '../templates/ownTemplates.js';
import { WhenNear } from '../templates/WhenNear.js';
import { PartnerTemplateDialog } from './PartnerTemplateDialog.js';

const LOOKS = BOARD_STYLE_IDS.map((id) => ({
  ...{ id, name: `boards.style.${id}` as const },
  color: boardTint(boardStyle(id).order[0]!, boardStyle(id)).full,
}));

/** How much room a board has on a card and on a tile. */
const CARD = { width: 640, height: 400 } as const;
const TILE = { width: 620, height: 390 } as const;

function TemplateThumb({
  id,
  style,
  size,
}: {
  readonly id: BoardTemplateId;
  readonly style: BoardStyleId;
  readonly size: { readonly width: number; readonly height: number };
}): JSX.Element {
  const { effectiveLocale } = useI18n();
  return <BoardThumb board={boardOfTemplate(id, style, effectiveLocale)} {...size} />;
}

export function BoardTemplateCard({
  id,
  style,
  onOpen,
}: {
  readonly id: BoardTemplateId;
  readonly style: BoardStyleId;
  readonly onOpen: () => void;
}): JSX.Element {
  const { effectiveLocale } = useI18n();
  const { name, about } = boardTemplateText(id, effectiveLocale);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="no-ix group min-w-0 text-left focus-visible:outline-none"
      data-testid="board-template"
    >
      <span className="block overflow-hidden rounded-[10px] bg-white ring-1 ring-border-default transition-shadow group-hover:shadow-lg group-focus-visible:ring-2 group-focus-visible:ring-accent-border">
        <WhenNear ratio={CARD.width / CARD.height}>
          <TemplateThumb id={id} style={style} size={CARD} />
        </WhenNear>
      </span>
      <span className="mt-2.5 block px-0.5 text-[15px] font-semibold text-fg-primary">{name}</span>
      <span className="mt-0.5 block px-0.5 text-[13px] leading-5 text-fg-muted">{about}</span>
    </button>
  );
}

export function BoardTemplateDialog({
  request,
  first = likelyBoard(request ?? '') ?? BOARD_TEMPLATES[0].id,
  named = null,
  onUse,
  onClose,
}: {
  readonly first?: BoardTemplateId;
  /** What was asked for, when this comes between asking and making. */
  readonly request?: string;
  /** A template of the user's own, picked to begin with. */
  readonly named?: OwnTemplate | null;
  /** Null leaves the form to the agent. */
  readonly onUse: (choice: BoardTemplateChoice | null) => void;
  readonly onClose: () => void;
}): JSX.Element {
  const { effectiveLocale } = useI18n();
  const [id, setId] = useState<BoardTemplateId>(first);
  /** Another look than the template's own. */
  const [look, setLook] = useState<BoardStyleId | null>(null);
  const [mine, setMine] = useState<OwnBoardChoice | null>(named && boardChoice(named));
  const style = look ?? BOARD_TEMPLATES.find((template) => template.id === id)!.style;
  const text = boardTemplateText(id, effectiveLocale);
  return (
    <PartnerTemplateDialog
      kind="board"
      className="h-[min(780px,88vh)] max-w-[1180px]"
      request={request}
      about={text.about}
      hint={mine ? 'templates.own.sheetHint' : 'boards.templateHint'}
      tiles={BOARD_TEMPLATES.map((template) => ({
        id: template.id,
        name: boardTemplateText(template.id, effectiveLocale).name,
        thumb: (
          <span className="block bg-white">
            <TemplateThumb id={template.id} style={template.style} size={TILE} />
          </span>
        ),
      }))}
      ratio={TILE.width / TILE.height}
      chosen={id}
      mine={mine?.own ?? null}
      looks={LOOKS}
      look={style}
      onTile={(next) => {
        setMine(null);
        setId(next);
        setLook(null);
      }}
      onMine={(one) => setMine(boardChoice(one))}
      onLook={setLook}
      onStart={() => onUse(mine ?? { id, style, text })}
      onWithout={() => onUse(null)}
      onClose={onClose}
    >
      <div className="flex min-w-0 flex-1 flex-col justify-center rounded-l-2xl bg-surface-3 px-7 py-7">
        <div
          className="overflow-hidden rounded-lg bg-white shadow-[0_2px_18px_rgb(20_28_40/0.14)]"
          data-testid="board-template-page"
        >
          <BoardThumb
            board={mine ? mine.work : boardOfTemplate(id, style, effectiveLocale)}
            width={1060}
            height={860}
            whole
          />
        </div>
      </div>
    </PartnerTemplateDialog>
  );
}
