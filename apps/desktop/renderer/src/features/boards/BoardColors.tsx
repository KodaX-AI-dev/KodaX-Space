import type { ReactNode } from 'react';
import {
  BOARD_COLORS,
  boardStyle,
  boardTint,
  type BoardColor,
  type BoardStyleId,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { Mix } from '../slides/slideControls.js';
import { SlidePopover } from '../slides/SlidePopover.js';

/** The colors by name, as they look on this board, and any other. */
export function BoardDots({
  color,
  styleId,
  onChoose,
}: {
  readonly color: BoardColor | undefined;
  readonly styleId: BoardStyleId;
  readonly onChoose: (color: BoardColor) => void;
}): JSX.Element {
  const { t } = useI18n();
  const style = boardStyle(styleId);
  return (
    <>
      <div className="board-dots">
        {BOARD_COLORS.map((name) => (
          <button
            key={name}
            type="button"
            title={t(`boards.color.${name}`)}
            aria-label={t(`boards.color.${name}`)}
            aria-pressed={color === name}
            onClick={() => onChoose(name)}
            className="slide-dot"
            style={{ background: boardTint(name, style).full }}
          />
        ))}
      </div>
      <Mix
        value={boardTint(color ?? 'blue', style).full}
        onMix={(mixed) => onChoose(mixed as BoardColor)}
      />
    </>
  );
}

export function BoardColorMenu({
  label,
  color,
  styleId,
  side,
  icon,
  onChoose,
}: {
  readonly label: string;
  readonly color: BoardColor | undefined;
  readonly styleId: BoardStyleId;
  readonly side?: 'above' | 'below';
  readonly icon?: ReactNode;
  readonly onChoose: (color: BoardColor) => void;
}): JSX.Element {
  const shown = color ? boardTint(color, boardStyle(styleId)).full : undefined;
  return (
    <SlidePopover
      label={label}
      {...(side ? { side } : {})}
      testId="board-color-menu"
      className="w-[212px]"
      button={
        icon ?? (
          <span
            className="h-4 w-4 rounded-full border border-[rgb(128_128_128/0.35)]"
            style={{
              background:
                shown ??
                'conic-gradient(#f59e4c, #ec7fae, #8f73e6, #4b86e8, #3fa35c, #f7c948, #f59e4c)',
            }}
            aria-hidden
          />
        )
      }
    >
      {(close) => (
        <BoardDots
          color={color}
          styleId={styleId}
          onChoose={(next) => {
            close();
            onChoose(next);
          }}
        />
      )}
    </SlidePopover>
  );
}
