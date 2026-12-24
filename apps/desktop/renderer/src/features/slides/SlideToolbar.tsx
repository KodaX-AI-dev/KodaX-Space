// The two bars that float over the desk: what to add, at the bottom, and how to look at the page,
// at the top right.

import { useState, type RefObject } from 'react';
import {
  ArrowUp,
  ChartColumn,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  ImagePlus,
  LoaderCircle,
  MessageSquarePlus,
  Palette,
  Play,
  Redo2,
  Shapes,
  SlidersHorizontal,
  Table2,
  Type,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { SlideElement } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { Divider, ShapeGrid, Tool } from './slideControls.js';
import { command, shifted } from './SlideKeys.js';
import { newChart, newPicture, newShape, newTable, newText } from './slideNew.js';
import { SlidePictureMenu } from './SlidePictureMenu.js';
import { MenuItem, SlidePopover } from './SlidePopover.js';
import { closer, ZOOMS } from './SlideStage.js';

export type InspectorTab = 'properties' | 'style' | 'layers';
/** What stays open under the view bar while the pages are looked at. */
export type SlideCardName = 'find' | 'check' | 'keys';

/** Says it to the agent from here, for when the conversation is out of sight. */
export function AskField({
  field,
  placeholder,
  working,
  onAsk,
}: {
  readonly field: RefObject<HTMLInputElement | null>;
  readonly placeholder: string;
  readonly working: boolean;
  readonly onAsk: (text: string) => void;
}): JSX.Element {
  const { t } = useI18n();
  const [text, setText] = useState('');
  const send = (): void => {
    if (text.trim() === '' || working) return;
    onAsk(text.trim());
    setText('');
  };
  return (
    <span className="flex h-8 w-[300px] items-center gap-1 rounded-lg bg-surface-2 pl-3 pr-1 focus-within:ring-1 focus-within:ring-accent-border">
      <input
        ref={field}
        value={text}
        maxLength={4000}
        placeholder={working ? t('slides.edit.asking') : placeholder}
        aria-label={t('slides.edit.ask')}
        data-testid="slide-ask"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) send();
          if (event.key === 'Escape') event.currentTarget.blur();
        }}
        className="min-w-0 flex-1 bg-transparent text-[13px] text-fg-primary outline-none placeholder:text-fg-muted"
      />
      {working ? (
        <LoaderCircle className="mr-1.5 h-4 w-4 animate-spin text-fg-muted" aria-hidden />
      ) : (
        <button
          type="button"
          disabled={text.trim() === ''}
          onClick={send}
          aria-label={t('slides.edit.askSend')}
          className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-accent text-accent-fg disabled:opacity-30"
        >
          <ArrowUp className="h-3.5 w-3.5" aria-hidden />
        </button>
      )}
    </span>
  );
}

const [MOST_ROWS, MOST_COLUMNS] = [6, 7];

/** How many rows and columns, by pointing at the last cell. */
export function TableSize({
  onChoose,
}: {
  readonly onChoose: (rows: number, columns: number) => void;
}): JSX.Element {
  const { t } = useI18n();
  const [size, setSize] = useState({ rows: 3, columns: 3 });
  const name = (rows: number, columns: number): string =>
    t('slides.edit.tableSize', { rows, columns });
  return (
    <>
      <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${MOST_COLUMNS}, 20px)` }}>
        {Array.from({ length: MOST_ROWS * MOST_COLUMNS }, (_, at) => {
          const [rows, columns] = [Math.floor(at / MOST_COLUMNS) + 1, (at % MOST_COLUMNS) + 1];
          const point = (): void => setSize({ rows, columns });
          return (
            <button
              key={at}
              type="button"
              aria-label={name(rows, columns)}
              onPointerEnter={point}
              onFocus={point}
              onClick={() => onChoose(rows, columns)}
              className={`no-ix h-5 w-5 rounded-[3px] border outline-none ${
                rows <= size.rows && columns <= size.columns
                  ? 'border-[#2f6fd6] bg-[#2f6fd6]/20'
                  : 'border-border-default'
              }`}
            />
          );
        })}
      </div>
      <p className="mt-2 text-center text-xs text-fg-muted">{name(size.rows, size.columns)}</p>
    </>
  );
}

export function SlideToolbar({
  elements,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onAdd,
  onComment,
  ask,
}: {
  /** What is on the page already, so that something new does not land on it exactly. */
  readonly elements: readonly SlideElement[];
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly onAdd: (element: SlideElement) => void;
  readonly onComment: () => void;
  readonly ask?: Parameters<typeof AskField>[0];
}): JSX.Element {
  const { t } = useI18n();
  return (
    <div
      className="slides-bar absolute bottom-3.5 left-1/2 -translate-x-1/2"
      role="toolbar"
      aria-label={t('slides.edit.tools')}
      data-testid="slide-tools"
    >
      <Tool label={t('slides.edit.undo')} Icon={Undo2} disabled={!canUndo} onClick={onUndo} />
      <Tool label={t('slides.edit.redo')} Icon={Redo2} disabled={!canRedo} onClick={onRedo} />
      <Divider />
      <Tool
        label={t('slides.edit.addText')}
        text={t('slides.kind.text')}
        Icon={Type}
        onClick={() => onAdd(newText(t('slides.edit.newText'), elements))}
      />
      <SlidePictureMenu
        label={t('slides.edit.addPicture')}
        side="above"
        button={
          <>
            <ImagePlus className="h-4 w-4" strokeWidth={1.75} aria-hidden />
            <span className="slide-tool-text">{t('slides.kind.image')}</span>
          </>
        }
        onChoose={(asset) => onAdd(newPicture(asset, elements))}
      />
      <SlidePopover
        label={t('slides.edit.addShape')}
        side="above"
        testId="slide-shape-menu"
        className="!p-1.5"
        button={
          <>
            <Shapes className="h-4 w-4" strokeWidth={1.75} aria-hidden />
            <span className="slide-tool-text">{t('slides.kind.shape')}</span>
          </>
        }
      >
        {(close) => (
          <ShapeGrid
            onChoose={(shape) => {
              close();
              onAdd(newShape(shape, elements));
            }}
          />
        )}
      </SlidePopover>
      <Tool
        label={t('slides.edit.addChart')}
        text={t('slides.kind.chart')}
        Icon={ChartColumn}
        onClick={() => onAdd(newChart(t('slides.edit.newSeries'), elements))}
      />
      <SlidePopover
        label={t('slides.edit.addTable')}
        side="above"
        testId="slide-table-size"
        button={
          <>
            <Table2 className="h-4 w-4" strokeWidth={1.75} aria-hidden />
            <span className="slide-tool-text">{t('slides.kind.table')}</span>
          </>
        }
      >
        {(close) => (
          <TableSize
            onChoose={(rows, columns) => {
              close();
              onAdd(newTable(rows, columns, elements));
            }}
          />
        )}
      </SlidePopover>
      <Divider />
      <Tool
        label={t('slides.comment.add')}
        text={t('slides.comment.title')}
        Icon={MessageSquarePlus}
        onClick={onComment}
      />
      {ask && (
        <>
          <Divider />
          <AskField {...ask} />
        </>
      )}
    </div>
  );
}

const CARDS = [
  ['find', 'slides.find.title', 'F'],
  ['check', 'slides.check.title', ''],
  ['keys', 'slides.keys.title', '/'],
] as const;

export function SlideViewBar({
  index,
  count,
  percent,
  fits,
  inspector,
  onGo,
  onPlay,
  onZoom,
  onInspector,
  onCard,
}: {
  readonly index: number;
  readonly count: number;
  readonly percent: number;
  /** The page is fitted into the room there is. */
  readonly fits: boolean;
  /** The open tab of the properties panel; left out where there is no such panel. */
  readonly inspector?: InspectorTab | null;
  readonly onGo: (index: number) => void;
  readonly onPlay: (start: boolean) => void;
  readonly onZoom: (zoom: number | null) => void;
  readonly onInspector?: (tab: InspectorTab | null) => void;
  readonly onCard?: (card: SlideCardName) => void;
}): JSX.Element {
  const { t } = useI18n();
  const toggle = (tab: InspectorTab): void => onInspector?.(inspector === tab ? null : tab);
  return (
    <div className="slides-bar absolute right-3 top-3">
      <Tool
        label={t('slides.play')}
        text={t('slides.play')}
        Icon={Play}
        onClick={() => onPlay(false)}
      />
      <SlidePopover
        label={t('slides.play.how')}
        testId="slide-play-menu"
        className="!p-1.5"
        buttonClass="slide-tool slide-tool--thin"
        button={<ChevronDown className="h-3 w-3" aria-hidden />}
      >
        {(close) =>
          [false, true].map((start) => (
            <MenuItem
              key={String(start)}
              label={t(start ? 'slides.play.start' : 'slides.play.here')}
              {...(onCard ? { keys: start ? shifted('↵') : command('↵') } : {})}
              onClick={() => {
                close();
                onPlay(start);
              }}
            />
          ))
        }
      </SlidePopover>
      {onInspector && (
        <>
          <Tool
            label={t('slides.changeStyle')}
            text={t('slides.changeStyle')}
            Icon={Palette}
            pressed={inspector === 'style'}
            onClick={() => toggle('style')}
          />
          <Tool
            label={t('slides.edit.properties')}
            text={t('slides.edit.properties')}
            Icon={SlidersHorizontal}
            pressed={inspector === 'properties' || inspector === 'layers'}
            onClick={() => (inspector === 'layers' ? onInspector(null) : toggle('properties'))}
          />
        </>
      )}
      <Divider />
      <Tool
        label={t('slides.previous')}
        Icon={ChevronLeft}
        disabled={index === 0}
        onClick={() => onGo(index - 1)}
      />
      <span className="whitespace-nowrap px-0.5 text-xs tabular-nums text-fg-secondary">
        {index + 1} / {count}
      </span>
      <Tool
        label={t('slides.next')}
        Icon={ChevronRight}
        disabled={index === count - 1}
        onClick={() => onGo(index + 1)}
      />
      <Divider />
      <SlidePopover
        label={t('slides.edit.zoom')}
        testId="slide-zoom-menu"
        className="!p-1.5"
        button={
          <span className="min-w-[34px] px-0.5 text-center text-xs tabular-nums">
            {Math.round(percent * 100)}%
          </span>
        }
      >
        {(close) => (
          <>
            <div className="mb-1 flex items-center justify-between px-1">
              <Tool
                label={t('slides.edit.zoomOut')}
                Icon={ZoomOut}
                onClick={() => onZoom(closer(percent, -1))}
              />
              <span className="text-xs tabular-nums text-fg-secondary">
                {Math.round(percent * 100)}%
              </span>
              <Tool
                label={t('slides.edit.zoomIn')}
                Icon={ZoomIn}
                onClick={() => onZoom(closer(percent, 1))}
              />
            </div>
            <MenuItem
              label={t(fits ? 'slides.edit.fitsNow' : 'slides.edit.fits')}
              onClick={() => {
                close();
                onZoom(null);
              }}
            />
            {ZOOMS.map((zoom) => (
              <MenuItem
                key={zoom}
                label={`${zoom * 100}%`}
                onClick={() => {
                  close();
                  onZoom(zoom);
                }}
              />
            ))}
          </>
        )}
      </SlidePopover>
      {onCard && (
        <SlidePopover
          label={t('slides.edit.more')}
          testId="slide-more-menu"
          className="!p-1.5"
          button={<Ellipsis className="h-4 w-4" strokeWidth={1.75} aria-hidden />}
        >
          {(close) =>
            CARDS.map(([card, label, key]) => (
              <MenuItem
                key={card}
                label={t(label)}
                {...(key === '' ? {} : { keys: command(key) })}
                onClick={() => {
                  close();
                  onCard(card);
                }}
              />
            ))
          }
        </SlidePopover>
      )}
    </div>
  );
}
