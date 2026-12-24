// The tools for what is picked, right above it. They follow it when it moves, step aside while it is
// being dragged, and go below it when there is no room above.

import { useLayoutEffect, useRef, type ReactNode } from 'react';
import {
  AlignCenter,
  AlignStartVertical,
  Baseline,
  Bold,
  ChartColumn,
  Check,
  Copy,
  Crop,
  Ellipsis,
  FlipHorizontal2,
  FlipVertical2,
  Highlighter,
  ImageUp,
  Italic,
  List,
  ListOrdered,
  MessageSquarePlus,
  PaintBucket,
  PencilLine,
  RotateCwSquare,
  Shapes,
  Sparkles,
  Square,
  SquareDashed,
  Strikethrough,
  Table2,
  TableCellsMerge,
  TableCellsSplit,
  Trash2,
  Type,
  Underline,
  ZoomIn,
  ZoomOut,
  UnfoldVertical,
  Blend,
} from 'lucide-react';
import {
  slidePageStyle,
  type SlideChange,
  type SlideElement,
  type SlideShape,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import {
  ALIGNS,
  CHARTS,
  Choice,
  ColorMenu,
  Divider,
  FaceMenu,
  NumberField,
  Opacity,
  Option,
  ORDERS,
  PlaceTools,
  ShapeGrid,
  TextSize,
  Tool,
  toPt,
  VALIGNS,
} from './slideControls.js';
import type { SlideEdits } from './slideEdits.js';
import { slideElementsLabel } from './slideLabels.js';
import { keepsTyping, looksNow, useSlidePart } from './slidePart.js';
import { SlidePictureMenu } from './SlidePictureMenu.js';
import { alted, command } from './SlideKeys.js';
import { MenuItem, SlidePopover } from './SlidePopover.js';
import type { PickedProps } from './SlideInspector.js';
import { tableActions } from './tableActions.js';

const ICON = { className: 'h-4 w-4', strokeWidth: 1.75, 'aria-hidden': true } as const;
const [GAP, EDGE] = [12, 8];
/** Under the bar at the top of the desk, and over the one at its foot. */
const [TOP, FOOT] = [58, 62];

/** No farther away than this, the bar still seems to belong to the element. */
const NEAR = 150;

/** Where on the desk something can be read that a bar would cover. */
function wordsOn(desk: HTMLElement): readonly DOMRect[] {
  return [
    ...desk.querySelectorAll<HTMLElement>('[data-slide-element]:not([aria-pressed="true"])'),
  ].flatMap((node) => {
    const { kind } = node.dataset;
    if (kind === 'rect' || kind === 'image') return [];
    if (kind !== 'text') return [node.getBoundingClientRect()];
    const words = document.createRange();
    words.selectNodeContents(node.querySelector('.slide-words') ?? node);
    return [...words.getClientRects()];
  });
}

/** Puts the bar over what is picked, wherever that is on the desk right now. */
function usePlace(table: boolean): (node: HTMLDivElement | null) => void {
  const bar = useRef<HTMLDivElement | null>(null);
  const place = useRef(() => {});
  place.current = () => {
    const node = bar.current;
    const desk = node?.closest<HTMLElement>('.slides-desk');
    const frames = [...(desk?.querySelectorAll('[data-slide-frame]') ?? [])];
    if (!node || !desk || frames.length === 0) return;
    const area = desk.getBoundingClientRect();
    const boxes = frames.map((frame) => frame.getBoundingClientRect());
    const left = Math.min(...boxes.map((box) => box.left)) - area.left;
    const right = Math.max(...boxes.map((box) => box.right)) - area.left;
    const top = Math.min(...boxes.map((box) => box.top)) - area.top;
    const bottom = Math.max(...boxes.map((box) => box.bottom)) - area.top;
    const { offsetWidth: width, offsetHeight: height } = node;
    const above = top - GAP - (table ? 14 : 0) - height;
    // The handle for turning hangs below the element.
    const below = bottom + GAP + 30;
    const fits = below + height <= area.height - FOOT;
    const middle = (left + right) / 2 - width / 2;
    const x = Math.max(EDGE, Math.min(middle, area.width - width - EDGE));
    const words = wordsOn(desk);
    const covered = (y: number): number =>
      words.filter(
        (word) =>
          word.left - area.left < x + width &&
          word.right - area.left > x &&
          word.top - area.top < y + height &&
          word.bottom - area.top > y,
      ).length;
    // Over the edge of the page nothing is covered, as long as that is not far away.
    const sheet = desk.querySelector('[data-testid="slides-stage"]')!.getBoundingClientRect();
    const edge = sheet.top - area.top - GAP / 2 - height;
    const places = [
      ...(above >= TOP ? [above] : []),
      ...(edge >= TOP && top - edge - height < NEAR ? [edge] : []),
      ...(fits ? [below] : []),
    ];
    const least = Math.min(...places.map(covered));
    const y = places.find((place) => covered(place) === least) ?? TOP;
    node.style.left = `${x}px`;
    node.style.top = `${y}px`;
    node.style.visibility = 'visible';
  };
  // Moving, resizing, another page or another zoom: all of them draw this again.
  useLayoutEffect(() => place.current());
  useLayoutEffect(() => {
    const desk = bar.current!.closest('.slides-desk')!;
    const run = (): void => place.current();
    const observer = new ResizeObserver(run);
    observer.observe(desk);
    observer.observe(bar.current!);
    const sheet = desk.querySelector('[data-testid="slides-stage"]');
    if (sheet) observer.observe(sheet);
    desk.addEventListener('scroll', run, true);
    // Shift adds to what is picked, and the next thing to add may lie under the bar.
    const onKey = ({ shiftKey }: KeyboardEvent): void => {
      const aside = shiftKey && !useSlidePart.getState().part;
      bar.current?.toggleAttribute('data-aside', aside);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKey, true);
      observer.disconnect();
      desk.removeEventListener('scroll', run, true);
    };
  }, []);
  return (node) => {
    bar.current = node;
  };
}

export function SlideFloatBar({
  edits,
  cropping,
  onAskAgent,
  onMore,
  onCrop,
  onWrite,
  ...props
}: PickedProps & {
  readonly edits: SlideEdits;
  readonly cropping: boolean;
  readonly onAskAgent: () => void;
  readonly onMore: () => void;
  readonly onCrop: (on: boolean) => void;
  /** Starts typing in a shape. */
  readonly onWrite: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const { page, styleId, picked, onChange } = props;
  const part = useSlidePart((state) => state.part);
  const [element] = picked.length === 1 ? picked : [];
  // Several of a kind take the same settings; what is shown is the first one's.
  const [first] = picked.every(({ type }) => type === picked[0]!.type) ? picked : [];
  const bar = usePlace(element?.type === 'table');
  const at = { page: page.id, element: element?.id ?? '' };
  const paint = { page, styleId } as const;
  const looks = first ? looksNow(first, part, slidePageStyle(styleId, page)) : {};

  const words = first && (first.type === 'text' || first.type === 'table') && (
    <>
      <FaceMenu face={looks.typeface} onChange={(typeface) => edits.format({ typeface })} />
      <TextSize size={looks.size ?? 24} onChange={(size) => edits.format({ size })} />
      <Divider />
      <Tool
        label={`${t('slides.edit.bold')} ${command('B')}`}
        Icon={Bold}
        pressed={looks.bold === true}
        onClick={() => edits.format({ bold: !looks.bold })}
      />
      <Tool
        label={`${t('slides.edit.italic')} ${command('I')}`}
        Icon={Italic}
        pressed={looks.italic === true}
        onClick={() => edits.format({ italic: !looks.italic })}
      />
      <Tool
        label={`${t('slides.edit.underline')} ${command('U')}`}
        Icon={Underline}
        pressed={looks.underline === true}
        onClick={() => edits.format({ underline: !looks.underline })}
      />
      <span className="slide-fold">
        <Tool
          label={t('slides.edit.strike')}
          Icon={Strikethrough}
          pressed={looks.strike === true}
          onClick={() => edits.format({ strike: !looks.strike })}
        />
      </span>
      <ColorMenu
        label={t('slides.edit.textColor')}
        icon={<Baseline className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />}
        color={looks.color}
        {...paint}
        onChoose={(color) => edits.format({ color })}
      />
      <span className="slide-fold">
        <ColorMenu
          label={t('slides.edit.highlight')}
          icon={<Highlighter className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />}
          color={looks.highlight}
          {...paint}
          onChoose={(highlight) => edits.format({ highlight })}
          resetLabel={t('slides.edit.without')}
          onReset={() => edits.format({ highlight: null })}
        />
      </span>
      {first.type === 'table' && (
        <ColorMenu
          label={t('slides.table.fill')}
          icon={<PaintBucket className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />}
          color={looks.fill}
          {...paint}
          onChoose={(fill) => edits.format({ fill })}
          resetLabel={t('slides.edit.without')}
          onReset={() => edits.format({ fill: null })}
        />
      )}
      <Divider />
      <SlidePopover
        label={t('slides.edit.align')}
        testId="slide-align-menu"
        className="flex flex-col gap-1.5 !p-1.5"
        button={<AlignIcon align={looks.align} />}
      >
        {() => (
          <>
            <Choice
              label={t('slides.edit.align')}
              options={ALIGNS}
              value={(looks.align ?? 'left') as 'left'}
              onChange={(align) => edits.format({ align })}
            />
            <Choice
              label={t('slides.edit.valign')}
              options={VALIGNS}
              value={looks.valign ?? 'top'}
              onChange={(valign) => edits.format({ valign })}
            />
          </>
        )}
      </SlidePopover>
      {first.type === 'text' && (
        <>
          <SlidePopover
            label={t('slides.edit.list')}
            testId="slide-list-menu"
            className="!p-1.5"
            button={first.list === 'number' ? <ListOrdered {...ICON} /> : <List {...ICON} />}
          >
            {(close) =>
              ([null, 'bullet', 'number'] as const).map((list) => (
                <Option
                  key={list ?? 'none'}
                  label={t(`slides.list.${list ?? 'none'}`)}
                  chosen={(first.list ?? null) === list}
                  onClick={() => {
                    close();
                    edits.format({ list });
                  }}
                />
              ))
            }
          </SlidePopover>
          <span className="slide-fold">
            <SlidePopover
              label={t('slides.edit.gaps')}
              testId="slide-gap-menu"
              className="w-[176px] !p-1.5"
              button={<UnfoldVertical {...ICON} />}
            >
              {(close) => (
                <>
                  {[1, 1.15, 1.3, 1.5, 2].map((leading) => (
                    <Option
                      key={leading}
                      label={t('slides.edit.lines', { value: leading })}
                      chosen={(first.leading ?? 1.3) === leading}
                      onClick={() => {
                        close();
                        edits.format({ leading });
                      }}
                    />
                  ))}
                  <label className="mt-1 flex items-center gap-2 border-t border-border-default px-2 pb-1 pt-2 text-xs text-fg-muted">
                    {t('slides.edit.spacing')}
                    <NumberField
                      label={t('slides.edit.spacing')}
                      value={toPt(first.spacing ?? 0)}
                      unit="pt"
                      step={0.5}
                      min={0}
                      max={15}
                      className="ml-auto w-[76px]"
                      onChange={(pt) => edits.format({ spacing: pt / 0.75 })}
                    />
                  </label>
                </>
              )}
            </SlidePopover>
          </span>
        </>
      )}
    </>
  );

  const frame = first && (first.type === 'image' || first.type === 'rect' || first.type === 'text');
  const outline = frame && (
    <>
      {first.type !== 'image' && (
        <ColorMenu
          label={t(first.type === 'rect' ? 'slides.edit.fillColor' : 'slides.edit.ground')}
          icon={<PaintBucket className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />}
          color={first.fill}
          {...paint}
          onChoose={(fill) => edits.format({ fill })}
          resetLabel={t('slides.edit.without')}
          {...(first.type === 'text' ? { onReset: () => edits.format({ fill: null }) } : {})}
        />
      )}
      <SlidePopover
        label={t('slides.edit.shape')}
        testId="slide-outline-menu"
        className="!p-1.5"
        button={<Shapes {...ICON} />}
      >
        {(close) => (
          <ShapeGrid
            value={first.shape ?? 'rect'}
            {...(first.type === 'image' ? { only: PICTURE_SHAPES } : {})}
            onChoose={(shape) => {
              close();
              edits.format({ shape });
            }}
          />
        )}
      </SlidePopover>
      <ColorMenu
        label={t('slides.edit.border')}
        icon={<SquareDashed className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />}
        color={first.border?.color}
        {...paint}
        onChoose={(color) => edits.format({ border: { color, width: first.border?.width ?? 3 } })}
        resetLabel={t('slides.edit.without')}
        onReset={() => edits.format({ border: null })}
      />
      {first.border && (
        <NumberField
          label={t('slides.edit.borderWidth')}
          value={toPt(first.border.width)}
          unit="pt"
          min={1}
          max={18}
          className="w-[58px]"
          onChange={(pt) =>
            edits.format({ border: { ...first.border!, width: Math.max(1, pt / 0.75) } })
          }
        />
      )}
      <SlidePopover
        label={t('slides.edit.opacity')}
        testId="slide-opacity-menu"
        className="flex w-[200px] items-center gap-3"
        button={<Blend {...ICON} />}
      >
        {() => (
          <Opacity value={first.opacity ?? 1} onChange={(opacity) => edits.format({ opacity })} />
        )}
      </SlidePopover>
    </>
  );

  const turning = (first?.type === 'image' || first?.type === 'rect') && (
    <>
      <Tool
        label={t('slides.edit.quarter')}
        Icon={RotateCwSquare}
        onClick={() => edits.format({ rotate: quarter(first.rotate ?? 0) })}
      />
      <Tool
        label={t('slides.edit.flipX')}
        Icon={FlipHorizontal2}
        pressed={first.flipX === true}
        onClick={() => edits.format({ flipX: !first.flipX })}
      />
      <Tool
        label={t('slides.edit.flipY')}
        Icon={FlipVertical2}
        pressed={first.flipY === true}
        onClick={() => edits.format({ flipY: !first.flipY })}
      />
    </>
  );
  const scaling = first && first.type !== 'text' && first.type !== 'table' && (
    <>
      <Tool label={t('slides.edit.shrink')} Icon={ZoomOut} onClick={() => edits.scale(1 / 1.1)} />
      <Tool label={t('slides.edit.enlarge')} Icon={ZoomIn} onClick={() => edits.scale(1.1)} />
    </>
  );

  let own: ReactNode = null;
  if (cropping && element?.type === 'image')
    return (
      <div ref={bar} className="slides-bar slides-float" role="toolbar" {...keepsTyping}>
        <span className="px-2 text-xs text-fg-muted">{t('slides.crop.hint')}</span>
        <button
          type="button"
          className="slide-tool"
          onClick={() => {
            onCrop(false);
            onChange([{ op: 'image', ...at, crop: null, fit: 'contain' }]);
          }}
        >
          {t('slides.crop.reset')}
        </button>
        <button
          type="button"
          onClick={() => onCrop(false)}
          className="btn-accent h-7 rounded-md px-3 text-xs"
        >
          {t('slides.crop.done')}
        </button>
      </div>
    );
  if (!first) own = <PlaceTools edits={edits} count={picked.length} />;
  else if (first.type === 'text')
    own = (
      <>
        {words}
        <span className="slide-fold">
          <SlidePopover
            label={t('slides.edit.frame')}
            testId="slide-frame-menu"
            className="flex items-center gap-0.5 !p-1.5"
            button={<Square {...ICON} />}
          >
            {() => outline}
          </SlidePopover>
        </span>
      </>
    );
  else if (first.type === 'image')
    own = (
      <>
        {element && (
          <>
            <SlidePictureMenu
              label={t('slides.edit.swapPicture')}
              button={
                <>
                  <ImageUp {...ICON} />
                  <span>{t('slides.edit.swapShort')}</span>
                </>
              }
              onChoose={(asset) => onChange([{ op: 'image', ...at, image: asset.id }])}
            />
            <Tool
              label={t('slides.crop.title')}
              text={t('slides.crop.title')}
              Icon={Crop}
              onClick={() => onCrop(true)}
            />
          </>
        )}
        <span className="slide-fold slide-fold--last">{scaling}</span>
        <Divider />
        {outline}
        <span className="slide-fold slide-fold--last">
          <Divider />
          {turning}
        </span>
      </>
    );
  else if (first.type === 'rect')
    own = (
      <>
        {element && (
          <Tool
            label={t('slides.edit.writeInside')}
            text={t('slides.kind.text')}
            Icon={Type}
            onClick={onWrite}
          />
        )}
        {outline}
        <span className="slide-fold slide-fold--last">
          <Divider />
          {scaling}
          {turning}
        </span>
      </>
    );
  else if (first.type === 'table')
    own = (
      <>
        {element?.type === 'table' && (
          <TableMenu element={element} pageId={page.id} onChange={onChange} edits={edits} />
        )}
        {words}
      </>
    );
  else
    own = (
      <>
        {element?.type === 'chart' && (
          <>
            <button type="button" onClick={props.onOpenData} className="slide-tool">
              <PencilLine {...ICON} />
              <span>{t('slides.edit.numbers')}</span>
            </button>
            <SlidePopover
              label={t('slides.edit.chartKind')}
              testId="slide-chart-kinds"
              className="!p-1.5"
              button={
                <>
                  <ChartColumn {...ICON} />
                  <span>{t('slides.edit.chartKind')}</span>
                </>
              }
            >
              {(close) =>
                CHARTS.map(([chart, , name]) => (
                  <Option
                    key={chart}
                    label={t(name)}
                    chosen={element.chart === chart}
                    onClick={() => {
                      close();
                      onChange([{ op: 'chart', ...at, chart }]);
                    }}
                  />
                ))
              }
            </SlidePopover>
            <SlidePopover
              label={t('slides.edit.standOut')}
              testId="slide-chart-mark"
              className="max-h-[300px] overflow-y-auto !p-1.5"
              button={
                <>
                  <Check {...ICON} />
                  <span>{t('slides.edit.standOut')}</span>
                </>
              }
            >
              {(close) =>
                [null, ...element.categories].map((mark, place) => (
                  <Option
                    key={place}
                    label={mark ?? t('slides.color.none')}
                    chosen={(element.mark ?? null) === mark}
                    onClick={() => {
                      close();
                      onChange([{ op: 'chart', ...at, mark }]);
                    }}
                  />
                ))
              }
            </SlidePopover>
          </>
        )}
        {scaling}
      </>
    );

  return (
    <div
      ref={bar}
      className="slides-bar slides-float"
      role="toolbar"
      aria-label={slideElementsLabel(
        t,
        picked.map((item) => item.id),
      )}
      data-testid="slide-format-bar"
      {...keepsTyping}
    >
      <button
        type="button"
        onClick={onAskAgent}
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
        onClick={props.onComment}
      />
      <Divider />
      {own}
      <Divider />
      {first && (
        <span className="slide-fold">
          <SlidePopover
            label={t('slides.edit.place')}
            testId="slide-place-menu"
            className="flex gap-1.5 !p-1.5"
            button={<AlignStartVertical {...ICON} />}
          >
            {() => <PlaceTools edits={edits} count={picked.length} />}
          </SlidePopover>
        </span>
      )}
      <Tool
        label={`${t('slides.edit.duplicate')} ${command('D')}`}
        Icon={Copy}
        onClick={props.onDuplicate}
      />
      <Tool
        label={t('common.delete')}
        Icon={Trash2}
        disabled={edits.locked}
        onClick={edits.remove}
      />
      <SlidePopover
        label={t('slides.edit.more')}
        testId="slide-more-menu"
        className="min-w-[160px] !p-1.5"
        button={<Ellipsis {...ICON} />}
      >
        {(close) =>
          (
            [
              ...ORDERS.map(([to, , label]) => [label, () => edits.order(to)] as const),
              ...(picked.length > 1
                ? [
                    [
                      edits.grouped ? 'slides.edit.ungroup' : 'slides.edit.group',
                      edits.grouped ? edits.ungroup : edits.group,
                    ] as const,
                  ]
                : []),
              [
                edits.locked ? 'slides.edit.unlock' : 'slides.edit.lock',
                () => edits.lock(!edits.locked),
              ],
              ['slides.edit.allSettings', onMore],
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
}

const PICTURE_SHAPES: readonly SlideShape[] = ['rect', 'round', 'ellipse'];
const quarter = (rotate: number): number => {
  const next = (Math.floor(rotate / 90) + 1) * 90;
  return next > 180 ? next - 360 : next;
};
const AlignIcon = ({ align }: { readonly align: string | undefined }): JSX.Element => {
  const [, Icon] = ALIGNS.find(([name]) => name === align) ?? ['', AlignCenter];
  return <Icon {...ICON} />;
};

function TableMenu({
  element,
  pageId,
  edits,
  onChange,
}: {
  readonly element: Extract<SlideElement, { type: 'table' }>;
  readonly pageId: string;
  readonly edits: SlideEdits;
  readonly onChange: (changes: readonly SlideChange[]) => void;
}): JSX.Element {
  const { t } = useI18n();
  const { merge, split } = tableActions(element, pageId, onChange);
  return (
    <>
      <SlidePopover
        label={t('slides.table.lines')}
        testId="slide-table-menu"
        className="min-w-[176px] !p-1.5"
        button={
          <>
            <Table2 {...ICON} />
            <span className="slide-tool-text">{t('slides.table.lines')}</span>
          </>
        }
      >
        {(close) => {
          const act = tableActions(element, pageId, onChange);
          const item = (
            label: Parameters<typeof t>[0],
            { disabled, run }: { readonly disabled: boolean; readonly run: () => void },
          ): JSX.Element => (
            <MenuItem
              key={label}
              label={t(label)}
              disabled={disabled}
              onClick={() => {
                close();
                run();
              }}
            />
          );
          const line = <div className="mx-2 my-1 h-px bg-border-default" />;
          return (
            <>
              {item('slides.table.rowAbove', act.rowAbove)}
              {item('slides.table.rowBelow', act.rowBelow)}
              {item('slides.table.columnLeft', act.columnLeft)}
              {item('slides.table.columnRight', act.columnRight)}
              {line}
              {item('slides.table.dropRow', act.dropRow)}
              {item('slides.table.dropColumn', act.dropColumn)}
              {line}
              {item(act.marked ? 'slides.table.unmarkRow' : 'slides.table.markRow', act.markRow)}
              {item('slides.table.evenRows', act.evenRows)}
              {item('slides.table.evenColumns', act.evenColumns)}
              {item(
                element.header === false ? 'slides.table.withHeader' : 'slides.table.noHeader',
                {
                  disabled: false,
                  run: () => edits.format({ header: element.header === false }),
                },
              )}
            </>
          );
        }}
      </SlidePopover>
      {!merge.disabled && (
        <Tool
          label={t('slides.table.merge')}
          text={t('slides.table.mergeShort')}
          Icon={TableCellsMerge}
          onClick={merge.run}
        />
      )}
      {!split.disabled && (
        <Tool
          label={t('slides.table.split')}
          text={t('slides.table.splitShort')}
          Icon={TableCellsSplit}
          onClick={split.run}
        />
      )}
      <Divider />
    </>
  );
}
