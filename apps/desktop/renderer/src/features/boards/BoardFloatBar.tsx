// The tools for what is picked, right over it.

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  AlignCenter,
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalDistributeCenter,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalDistributeCenter,
  ArrowLeftRight,
  ArrowRight,
  BetweenHorizontalStart,
  BetweenVerticalStart,
  Bold,
  Copy,
  CornerDownRight,
  Ellipsis,
  Italic,
  LayoutGrid,
  type LucideIcon,
  MessageSquarePlus,
  Minus,
  PaintBucket,
  PencilLine,
  Slash,
  Sparkles,
  Spline,
  SquareDashed,
  Square,
  Strikethrough,
  Trash2,
  Underline,
} from 'lucide-react';
import {
  boxAround,
  isBoxed,
  isWorded,
  movedBy,
  withoutAuto,
  canTidy,
  carriedWith,
  type Board,
  type BoardBox,
  type BoardChange,
  type BoardItem,
  type BoardRoute,
  type BoardWorded,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';
import { ALIGNS, Choice, Divider, NumberField, Tool } from '../slides/slideControls.js';
import { alted, command } from '../slides/SlideKeys.js';
import { keepsTyping } from '../slides/slidePart.js';
import { MenuItem, SlidePopover } from '../slides/SlidePopover.js';
import { BoardColorMenu } from './BoardColors.js';
import { aligned, spaced, toScreen, type Alignment, type Camera } from './boardGeometry.js';
import { BoardShapes, ShapeIcon } from './BoardToolbar.js';

const ICON = { className: 'h-4 w-4', strokeWidth: 1.75, 'aria-hidden': true } as const;
const [GAP, EDGE, TOP, FOOT] = [30, 8, 56, 64];

/** Notes and shapes are too narrow for words set to both edges. */
const SIDEWAYS = ALIGNS.flatMap(([align, ...rest]) =>
  align === 'justify' ? [] : [[align, ...rest] as const],
);

export interface BoardActs {
  readonly change: (changes: readonly BoardChange[]) => void;
  readonly duplicate: () => void;
  readonly remove: () => void;
  readonly askAgent: () => void;
  readonly comment: () => void;
  readonly group: () => void;
  readonly ungroup: () => void;
  readonly lock: () => void;
  readonly write: (id: string) => void;
}

const HOW: readonly (readonly [Alignment, LucideIcon, MessageKey])[] = [
  ['left', AlignStartVertical, 'slides.edit.placeLeft'],
  ['center', AlignCenterVertical, 'slides.edit.placeCenter'],
  ['right', AlignEndVertical, 'slides.edit.placeRight'],
  ['top', AlignStartHorizontal, 'slides.edit.placeTop'],
  ['middle', AlignCenterHorizontal, 'slides.edit.placeMiddle'],
  ['bottom', AlignEndHorizontal, 'slides.edit.placeBottom'],
];

export function BoardFloatBar({
  picked,
  routes,
  camera,
  room,
  board,
  acts,
}: {
  readonly picked: readonly BoardItem[];
  readonly routes: ReadonlyMap<string, BoardRoute>;
  readonly camera: Camera;
  readonly room: { readonly w: number; readonly h: number };
  readonly board: Board;
  readonly acts: BoardActs;
}): JSX.Element | null {
  const { t } = useI18n();
  const { items } = board;
  const bar = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ w: 0, h: 38 });
  useLayoutEffect(() => {
    const node = bar.current;
    if (!node) return;
    const measure = (): void => setSize({ w: node.offsetWidth, h: node.offsetHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const boxes = picked.flatMap((item): BoardBox[] => {
    if (isBoxed(item))
      // The name of an area stands over it.
      return [item.type === 'section' ? { ...item, y: item.y - 24, h: item.h + 24 } : item];
    return (routes.get(item.id)?.points ?? []).map((point) => ({ ...point, w: 0, h: 0 }));
  });
  const around = boxAround(boxes);
  if (!around) return null;
  const from = toScreen(camera, around);
  const [w, h] = [around.w * camera.z, around.h * camera.z];
  const isGone = from.x > room.w || from.y > room.h || from.x + w < 0 || from.y + h < 0;
  const [above, below] = [from.y - GAP - size.h, from.y + h + GAP];
  const place = {
    left: Math.max(EDGE, Math.min(from.x + w / 2 - size.w / 2, room.w - size.w - EDGE)),
    top: above >= TOP ? above : below + size.h <= room.h - FOOT ? below : TOP,
  };

  const put = (items: readonly BoardItem[]): void =>
    acts.change([{ op: 'put', items: [...items] }]);
  const [first] = picked;
  const [only] = picked.length === 1 ? picked : [];
  const worded = picked.filter(isWorded);
  const isAll = (type: BoardItem['type']): boolean => picked.every((item) => item.type === type);
  const [lead] = worded;
  const looks = (change: Partial<BoardWorded>): void =>
    put(worded.map((item) => ({ ...item, ...change }) as BoardItem));
  const flip = (key: 'italic' | 'underline' | 'strike'): void =>
    put(
      worded.map((item) => {
        const { [key]: _before, ...rest } = item;
        return (lead![key] ? rest : { ...rest, [key]: true }) as BoardItem;
      }),
    );
  const colored = picked.filter((item) => item.type !== 'image');
  const shapes = picked.filter((item) => item.type === 'shape');
  const lines = picked.filter((item) => item.type === 'line');
  const [line] = lines;
  const recolor = (color: string): void =>
    acts.change([{ op: 'look', items: colored.map((item) => item.id), color: color as never }]);
  const isLocked = picked.some((item) => item.locked);

  let own: ReactNode = null;
  if (line && isAll('line'))
    own = (
      <>
        <Choice
          label={t('boards.line.way')}
          options={[
            ['elbow', CornerDownRight, 'boards.line.elbow'],
            ['straight', Slash, 'boards.line.straight'],
            ['curve', Spline, 'boards.line.curve'],
          ]}
          value={line.type === 'line' ? (line.way ?? 'elbow') : null}
          onChange={(way) =>
            put(
              lines.map((item) => {
                const { bend: _bend, ...rest } = item as Extract<BoardItem, { type: 'line' }>;
                return { ...rest, way };
              }),
            )
          }
        />
        <Choice
          label={t('boards.line.heads')}
          options={[
            ['end', ArrowRight, 'boards.line.end'],
            ['both', ArrowLeftRight, 'boards.line.both'],
            ['none', Minus, 'boards.line.none'],
          ]}
          value={line.type === 'line' ? ((line.heads ?? 'end') as 'end') : null}
          onChange={(heads) => put(lines.map((item) => ({ ...item, heads }) as BoardItem))}
        />
        <Tool
          label={t('boards.line.dash')}
          Icon={Ellipsis}
          pressed={line.type === 'line' && line.dash === true}
          onClick={() =>
            acts.change([
              {
                ...{ op: 'look', items: lines.map((item) => item.id) },
                dash: !(line.type === 'line' && line.dash),
              },
            ])
          }
        />
        {only && (
          <Tool
            label={t('boards.line.words')}
            Icon={PencilLine}
            onClick={() => acts.write(only.id)}
          />
        )}
      </>
    );
  else if (only?.type === 'table')
    own = (
      <>
        <Tool
          label={t('slides.table.rowBelow')}
          text={t('boards.table.row')}
          Icon={BetweenHorizontalStart}
          onClick={() =>
            acts.change([
              { op: 'rows', item: only.id, rows: [...only.rows, only.rows[0]!.map(() => '')] },
            ])
          }
        />
        <Tool
          label={t('slides.table.columnRight')}
          text={t('boards.table.column')}
          Icon={BetweenVerticalStart}
          disabled={only.rows[0]!.length >= 12}
          onClick={() =>
            acts.change([{ op: 'rows', item: only.id, rows: only.rows.map((row) => [...row, '']) }])
          }
        />
        <SlidePopover
          label={t('boards.table.drop')}
          testId="board-table-drop"
          className="!p-1.5"
          button={<Minus {...ICON} />}
        >
          {(close) => (
            <>
              <MenuItem
                label={t('boards.table.dropRow')}
                disabled={only.rows.length < 2}
                onClick={() => {
                  close();
                  acts.change([{ op: 'rows', item: only.id, rows: only.rows.slice(0, -1) }]);
                }}
              />
              <MenuItem
                label={t('boards.table.dropColumn')}
                disabled={only.rows[0]!.length < 2}
                onClick={() => {
                  close();
                  acts.change([
                    { op: 'rows', item: only.id, rows: only.rows.map((row) => row.slice(0, -1)) },
                  ]);
                }}
              />
            </>
          )}
        </SlidePopover>
      </>
    );
  else if (only?.type === 'section')
    own = (
      <>
        <Tool
          label={t('boards.section.rename')}
          text={t('boards.section.rename')}
          Icon={PencilLine}
          onClick={() => acts.write(only.id)}
        />
        {canTidy(items, only) && (
          <Tool
            label={t('boards.tidyHint')}
            text={t('boards.tidy')}
            Icon={LayoutGrid}
            onClick={() => acts.change([{ op: 'tidy', section: only.id }])}
          />
        )}
      </>
    );
  else if (lead)
    own = (
      <>
        {shapes.length === picked.length && first?.type === 'shape' && (
          <>
            <SlidePopover
              label={t('boards.shape.title')}
              testId="board-shape-menu"
              className="!p-1.5"
              button={<ShapeIcon shape={first.shape} />}
            >
              {(close) => (
                <BoardShapes
                  value={first.shape}
                  onChoose={(shape) => {
                    close();
                    acts.change([{ op: 'look', items: shapes.map((item) => item.id), shape }]);
                  }}
                />
              )}
            </SlidePopover>
            <Choice
              label={t('boards.fill')}
              options={[
                ['full', PaintBucket, 'boards.fill.full'],
                ['soft', Square, 'boards.fill.soft'],
                ['none', SquareDashed, 'boards.fill.none'],
              ]}
              value={first.fill ?? 'soft'}
              onChange={(fill) =>
                acts.change([{ op: 'look', items: shapes.map((item) => item.id), fill }])
              }
            />
            <Divider />
          </>
        )}
        <NumberField
          label={t('slides.edit.size')}
          value={lead.size ?? 16}
          min={8}
          max={200}
          className="w-12"
          onChange={(value) =>
            acts.change([{ op: 'look', items: worded.map((item) => item.id), size: value }])
          }
        />
        <Tool
          label={`${t('slides.edit.bold')} ${command('B')}`}
          Icon={Bold}
          pressed={lead.bold === true}
          onClick={() => looks({ bold: !lead.bold })}
        />
        <span className="board-fold">
          <Tool
            label={`${t('slides.edit.italic')} ${command('I')}`}
            Icon={Italic}
            pressed={lead.italic === true}
            onClick={() => flip('italic')}
          />
          <Tool
            label={`${t('slides.edit.underline')} ${command('U')}`}
            Icon={Underline}
            pressed={lead.underline === true}
            onClick={() => flip('underline')}
          />
          <Tool
            label={t('slides.edit.strike')}
            Icon={Strikethrough}
            pressed={lead.strike === true}
            onClick={() => flip('strike')}
          />
        </span>
        <SlidePopover
          label={t('slides.edit.align')}
          testId="board-align-menu"
          className="!p-1.5"
          button={<AlignCenter {...ICON} />}
        >
          {() => (
            <Choice
              label={t('slides.edit.align')}
              options={SIDEWAYS}
              value={lead.align ?? (lead.type === 'shape' ? 'center' : 'left')}
              onChange={(align) => looks({ align })}
            />
          )}
        </SlidePopover>
      </>
    );

  const isGrouped =
    picked.length > 1 && picked.every((item) => item.group && item.group === first!.group);
  // What is in an area that is picked too goes along with that.
  const within = new Set(
    picked.flatMap((item) => (item.type === 'section' ? [...carriedWith(items, item)] : [])),
  );
  const movable = picked.filter(isBoxed).filter((item) => !within.has(item.id));
  const lineUp = (spots: readonly { x: number; y: number }[]): void => {
    const moves = new Map<string, { readonly x: number; readonly y: number }>();
    movable.forEach((item, at) => {
      const by = { x: spots[at]!.x - item.x, y: spots[at]!.y - item.y };
      const along = item.type === 'section' ? carriedWith(items, item) : [];
      for (const id of [item.id, ...along]) moves.set(id, by);
    });
    const moved = items.flatMap((item) => {
      const by = moves.get(item.id);
      return by && (by.x !== 0 || by.y !== 0) && !item.locked
        ? [withoutAuto(movedBy(item, by.x, by.y))]
        : [];
    });
    if (moved.length > 0) put(moved);
  };
  return (
    <div
      ref={bar}
      className="slides-bar slides-float"
      role="toolbar"
      aria-label={t('boards.tools.picked')}
      data-testid="board-format-bar"
      data-over-board
      {...keepsTyping}
      style={{ ...place, visibility: isGone || size.w === 0 ? 'hidden' : 'visible' }}
    >
      <button
        type="button"
        onClick={acts.askAgent}
        className="slide-tool slide-tool--ask"
        title={t('slides.edit.askHint')}
        aria-label={t('slides.edit.askAgent')}
      >
        <Sparkles {...ICON} />
        <span>AI</span>
      </button>
      <Tool
        label={`${t('slides.comment.add')} ${alted('M')}`}
        Icon={MessageSquarePlus}
        onClick={acts.comment}
      />
      <Divider />
      {!isLocked && own}
      {!isLocked && colored.length > 0 && (
        <BoardColorMenu
          label={t('boards.color.title')}
          color={colored[0] && 'color' in colored[0] ? colored[0].color : undefined}
          styleId={board.style}
          onChoose={recolor}
        />
      )}
      {!isLocked && movable.length > 1 && (
        <SlidePopover
          label={t('slides.edit.place')}
          testId="board-place-menu"
          className="!p-1.5"
          button={<AlignStartVertical {...ICON} />}
        >
          {() => (
            <div className="grid grid-cols-4 gap-0.5">
              {HOW.map(([how, Icon, label]) => (
                <Tool
                  key={how}
                  label={t(label)}
                  Icon={Icon}
                  onClick={() => lineUp(aligned(movable, how))}
                />
              ))}
              {movable.length > 2 && (
                <>
                  <Tool
                    label={t('slides.edit.spreadAcross')}
                    Icon={AlignHorizontalDistributeCenter}
                    onClick={() => lineUp(spaced(movable, 'x'))}
                  />
                  <Tool
                    label={t('slides.edit.spreadDown')}
                    Icon={AlignVerticalDistributeCenter}
                    onClick={() => lineUp(spaced(movable, 'y'))}
                  />
                </>
              )}
            </div>
          )}
        </SlidePopover>
      )}
      <Divider />
      <Tool
        label={`${t('slides.edit.duplicate')} ${command('D')}`}
        Icon={Copy}
        onClick={acts.duplicate}
      />
      <Tool label={t('common.delete')} Icon={Trash2} disabled={isLocked} onClick={acts.remove} />
      <SlidePopover
        label={t('slides.edit.more')}
        testId="board-item-menu"
        className="min-w-[160px] !p-1.5"
        button={<Ellipsis {...ICON} />}
      >
        {(close) =>
          (
            [
              ['slides.edit.front', () => order('front')],
              ['slides.edit.back', () => order('back')],
              ...(picked.length > 1
                ? [
                    [
                      isGrouped ? 'slides.edit.ungroup' : 'slides.edit.group',
                      isGrouped ? acts.ungroup : acts.group,
                    ] as const,
                  ]
                : []),
              [isLocked ? 'slides.edit.unlock' : 'slides.edit.lock', acts.lock],
            ] as const
          ).map(([label, run]) => (
            <MenuItem
              key={label}
              label={t(label)}
              onClick={() => {
                close();
                run();
              }}
            />
          ))
        }
      </SlidePopover>
    </div>
  );
  function order(to: 'front' | 'back'): void {
    acts.change([{ op: 'order', items: picked.map((item) => item.id), to }]);
  }
}
