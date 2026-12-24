// The bars of the whiteboard: what to put on it, at the foot, what concerns it as a whole, in the
// row of the tabs, and how close one is, at the top right over the board.

import { type ReactNode } from 'react';
import {
  ChevronDown,
  Ellipsis,
  Eraser,
  Frame,
  Hand,
  Highlighter,
  ImagePlus,
  type LucideIcon,
  Maximize,
  MessageSquarePlus,
  MousePointer2,
  Palette,
  PenLine,
  Redo2,
  Spline,
  StickyNote,
  Table2,
  Type,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  BOARD_SHAPES,
  BOARD_STYLE_IDS,
  boardShapePath,
  type BoardColor,
  type BoardShape,
  type BoardStyleId,
  type PartnerAssetT,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';
import { AskAgent } from '../slides/AskBox.js';
import { Divider, Tool } from '../slides/slideControls.js';
import { alted, command, shifted } from '../slides/SlideKeys.js';
import { SlidePictureMenu } from '../slides/SlidePictureMenu.js';
import { MenuItem, SlidePopover } from '../slides/SlidePopover.js';
import { TableSize, type SlideCardName } from '../slides/SlideToolbar.js';
import type { BoardLook } from './BoardCanvas.js';
import { BoardColorMenu } from './BoardColors.js';
import type { BoardTool } from './boardNew.js';
import { BoardStyleSample } from './BoardStyleSample.js';

const icon = (Icon: LucideIcon): ReactNode => (
  <Icon className="h-4 w-4" strokeWidth={1.75} aria-hidden />
);
export function ShapeIcon({ shape }: { readonly shape: BoardShape }): JSX.Element {
  const [w, h] = ['ellipse', 'diamond', 'star', 'triangle', 'hexagon'].includes(shape)
    ? [15, 15]
    : [16, 12];
  return (
    <svg
      viewBox={`-1 ${(h - 18) / 2} 18 18`}
      className="h-4 w-4"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinejoin="round"
      aria-hidden
    >
      <path
        d={boardShapePath(shape, w, h).replace(/A12 12/g, 'A3 3')}
        transform={`translate(${(16 - w) / 2} 0)`}
      />
    </svg>
  );
}
export function BoardShapes({
  value,
  onChoose,
}: {
  readonly value: BoardShape;
  readonly onChoose: (shape: BoardShape) => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <div className="grid grid-cols-6 gap-0.5">
      {BOARD_SHAPES.map((shape) => (
        <button
          key={shape}
          type="button"
          title={t(`boards.shape.${shape}`)}
          aria-label={t(`boards.shape.${shape}`)}
          aria-pressed={shape === value}
          onClick={() => onChoose(shape)}
          className="slide-tool"
        >
          <ShapeIcon shape={shape} />
        </button>
      ))}
    </div>
  );
}

const PENS: readonly (readonly [BoardTool, LucideIcon, MessageKey])[] = [
  ['pen', PenLine, 'boards.tool.pen'],
  ['marker', Highlighter, 'boards.tool.marker'],
  ['eraser', Eraser, 'boards.tool.eraser'],
];
const WIDTHS = { pen: [2.5, 4.5, 8], marker: [14, 22, 34] } as const;

export function BoardToolbar({
  tool,
  look,
  styleId,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onTool,
  onLook,
  onPicture,
  onTable,
  ask,
}: {
  readonly tool: BoardTool;
  readonly look: BoardLook;
  readonly styleId: BoardStyleId;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly onTool: (tool: BoardTool) => void;
  readonly onLook: (look: Partial<BoardLook>) => void;
  readonly onPicture: (asset: Pick<PartnerAssetT, 'id' | 'width' | 'height'>) => void;
  readonly onTable: (rows: number, columns: number) => void;
  readonly ask: Parameters<typeof AskAgent>[0];
}): JSX.Element {
  const { t } = useI18n();
  const isInk = tool === 'pen' || tool === 'marker' || tool === 'eraser';
  const named = (name: BoardTool, Icon: LucideIcon, key: string): JSX.Element => (
    <Tool
      label={`${t(`boards.tool.${name}` as MessageKey)} ${key}`}
      text={t(`boards.tool.${name}` as MessageKey)}
      Icon={Icon}
      pressed={tool === name}
      onClick={() => onTool(tool === name ? 'select' : name)}
    />
  );
  const ink = tool === 'pen' || tool === 'marker' ? tool : null;
  return (
    <div data-over-board>
      {isInk && (
        <div className="slides-bar board-inks" role="toolbar" aria-label={t('boards.tool.draw')}>
          {PENS.map(([name, Icon, label]) => (
            <Tool
              key={name}
              label={t(label)}
              text={t(label)}
              Icon={Icon}
              pressed={tool === name}
              onClick={() => onTool(name)}
            />
          ))}
          {ink && (
            <>
              <Divider />
              {WIDTHS[ink].map((width, at) => (
                <button
                  key={width}
                  type="button"
                  title={t(
                    (['boards.width.thin', 'boards.width.middle', 'boards.width.thick'] as const)[
                      at
                    ]!,
                  )}
                  aria-label={t(
                    (['boards.width.thin', 'boards.width.middle', 'boards.width.thick'] as const)[
                      at
                    ]!,
                  )}
                  aria-pressed={look[ink].width === width}
                  onClick={() => onLook({ [ink]: { ...look[ink], width } })}
                  className="slide-tool"
                >
                  <span
                    className="rounded-full bg-current"
                    style={{ width: 5 + at * 4, height: 5 + at * 4 }}
                  />
                </button>
              ))}
              <BoardColorMenu
                label={t('boards.color.title')}
                color={look[ink].color}
                styleId={styleId}
                side="above"
                onChoose={(color: BoardColor) => onLook({ [ink]: { ...look[ink], color } })}
              />
            </>
          )}
        </div>
      )}
      <div
        className="slides-bar doc-tools board-tools"
        role="toolbar"
        aria-label={t('slides.edit.tools')}
        data-testid="board-tools"
      >
        <Tool
          label={`${t('slides.edit.undo')} ${command('Z')}`}
          Icon={Undo2}
          disabled={!canUndo}
          onClick={onUndo}
        />
        <Tool
          label={`${t('slides.edit.redo')} ${shifted('Z')}`}
          Icon={Redo2}
          disabled={!canRedo}
          onClick={onRedo}
        />
        <Divider />
        <Tool
          label={`${t('boards.tool.select')} V`}
          Icon={MousePointer2}
          pressed={tool === 'select'}
          onClick={() => onTool('select')}
        />
        <Tool
          label={`${t('boards.tool.hand')} H`}
          Icon={Hand}
          pressed={tool === 'hand'}
          onClick={() => onTool('hand')}
        />
        <Divider />
        {named('note', StickyNote, 'N')}
        {named('text', Type, 'T')}
        <span className="flex items-center">
          <button
            type="button"
            title={`${t('boards.tool.shape')} R`}
            aria-label={`${t('boards.tool.shape')} R`}
            aria-pressed={tool === 'shape'}
            onClick={() => onTool(tool === 'shape' ? 'select' : 'shape')}
            className="slide-tool"
          >
            <ShapeIcon shape={look.shape} />
            <span className="slide-tool-text">{t('boards.tool.shape')}</span>
          </button>
          <SlidePopover
            label={t('boards.shape.title')}
            side="above"
            testId="board-shape-menu"
            className="!p-1.5"
            buttonClass="slide-tool slide-tool--thin"
            button={<ChevronDown className="h-3 w-3" strokeWidth={2} aria-hidden />}
          >
            {(close) => (
              <BoardShapes
                value={look.shape}
                onChoose={(shape) => {
                  close();
                  onLook({ shape });
                  onTool('shape');
                }}
              />
            )}
          </SlidePopover>
        </span>
        {named('line', Spline, 'L')}
        {named('section', Frame, 'S')}
        <SlidePictureMenu
          label={t('slides.edit.addPicture')}
          side="above"
          button={
            <>
              {icon(ImagePlus)}
              <span className="slide-tool-text">{t('slides.kind.image')}</span>
            </>
          }
          onChoose={onPicture}
        />
        <SlidePopover
          label={t('slides.edit.addTable')}
          side="above"
          testId="board-table-size"
          button={
            <>
              {icon(Table2)}
              <span className="slide-tool-text">{t('slides.kind.table')}</span>
            </>
          }
        >
          {(close) => (
            <TableSize
              onChoose={(rows, columns) => {
                close();
                onTable(rows, columns);
              }}
            />
          )}
        </SlidePopover>
        <Tool
          label={`${t('boards.tool.draw')} P`}
          text={t('boards.tool.draw')}
          Icon={PenLine}
          pressed={isInk}
          onClick={() => onTool(isInk ? 'select' : 'pen')}
        />
        <Divider />
        <Tool
          label={`${t('slides.comment.add')} ${alted('M')}`}
          text={t('slides.comment.title')}
          Icon={MessageSquarePlus}
          pressed={tool === 'comment'}
          onClick={() => onTool(tool === 'comment' ? 'select' : 'comment')}
        />
        <Divider />
        <AskAgent {...ask} />
      </div>
    </div>
  );
}

const ZOOMS = [0.25, 0.5, 0.75, 1, 1.5, 2] as const;
/** How close one is. Stands where a slide has the same. */
export function BoardZoomBar({
  zoom,
  onZoom,
  onFit,
  onFitPicks,
}: {
  readonly zoom: number;
  readonly onZoom: (zoom: number) => void;
  readonly onFit: () => void;
  /** Left out when nothing is picked. */
  readonly onFitPicks?: (() => void) | undefined;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <div className="slides-bar absolute right-3 top-3" data-over-board>
      <Tool label={`${t('slides.edit.fits')} ⇧1`} Icon={Maximize} onClick={onFit} />
      <Divider />
      <Tool
        label={`${t('slides.edit.zoomOut')} ${command('-')}`}
        Icon={ZoomOut}
        onClick={() => onZoom(zoom / 1.25)}
      />
      <SlidePopover
        label={t('slides.edit.zoom')}
        testId="board-zoom-menu"
        className="!p-1.5"
        button={
          <span className="min-w-[34px] text-center text-xs tabular-nums">
            {Math.round(zoom * 100)}%
          </span>
        }
      >
        {(close) => (
          <>
            <MenuItem
              label={t('boards.zoom.picked')}
              keys="⇧2"
              disabled={!onFitPicks}
              onClick={() => {
                close();
                onFitPicks?.();
              }}
            />
            {ZOOMS.map((value) => (
              <MenuItem
                key={value}
                label={`${value * 100}%`}
                {...(value === 1 ? { keys: command('0') } : {})}
                onClick={() => {
                  close();
                  onZoom(value);
                }}
              />
            ))}
          </>
        )}
      </SlidePopover>
      <Tool
        label={`${t('slides.edit.zoomIn')} ${command('+')}`}
        Icon={ZoomIn}
        onClick={() => onZoom(zoom * 1.25)}
      />
    </div>
  );
}

/** What concerns the board as a whole, where the other works have it too. */
export function BoardViewTools({
  styleId,
  onStyle,
  onCard,
  onArrange,
}: {
  readonly styleId: BoardStyleId;
  readonly onStyle: (style: BoardStyleId) => void;
  readonly onCard: (card: Exclude<SlideCardName, 'check'>) => void;
  readonly onArrange: () => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <>
      <SlidePopover
        label={t('slides.changeStyle')}
        testId="board-style-menu"
        className="w-[272px]"
        button={icon(Palette)}
      >
        {() => (
          <div className="grid grid-cols-2 gap-2">
            {BOARD_STYLE_IDS.map((id) => (
              <button
                key={id}
                type="button"
                aria-pressed={id === styleId}
                onClick={() => onStyle(id)}
                className="rounded-lg p-1 text-left hover:bg-hover-bg aria-pressed:bg-accent-soft"
              >
                <BoardStyleSample id={id} />
                <span className="mt-1 block text-center text-xs text-fg-secondary">
                  {t(`boards.style.${id}`)}
                </span>
              </button>
            ))}
          </div>
        )}
      </SlidePopover>
      <SlidePopover
        label={t('slides.edit.more')}
        testId="board-more-menu"
        className="min-w-[208px] !p-1.5"
        button={icon(Ellipsis)}
      >
        {(close) => (
          <>
            {(
              [
                ['find', 'slides.find.title', 'F'],
                ['keys', 'slides.keys.title', '/'],
              ] as const
            ).map(([card, label, key]) => (
              <MenuItem
                key={card}
                label={t(label)}
                keys={command(key)}
                onClick={() => {
                  close();
                  onCard(card);
                }}
              />
            ))}
            <div className="mx-2 my-1 h-px bg-border-default" />
            <MenuItem
              label={t('boards.arrange')}
              onClick={() => {
                close();
                onArrange();
              }}
            />
          </>
        )}
      </SlidePopover>
    </>
  );
}
