// The bars of the document editor: over marked words, over a table, at the foot for what to put in,
// and at the top right for how to look at it.

import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import {
  Baseline,
  BetweenHorizontalEnd,
  BetweenHorizontalStart,
  BetweenVerticalEnd,
  BetweenVerticalStart,
  Bold,
  CaseSensitive,
  ChartColumn,
  Columns3,
  Ellipsis,
  Highlighter,
  ImagePlus,
  Italic,
  Link2,
  type LucideIcon,
  MessageSquarePlus,
  Palette,
  PanelTop,
  Plus,
  Redo2,
  RemoveFormatting,
  SlidersHorizontal,
  Sparkles,
  Strikethrough,
  Superscript,
  TableCellsMerge,
  TableCellsSplit,
  Table2,
  Trash2,
  Underline,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { FORMAT_TEXT_COMMAND, REDO_COMMAND, UNDO_COMMAND, type TextFormatType } from 'lexical';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';
import { command } from '../slides/SlideKeys.js';
import { Choice, Divider, Tool } from '../slides/slideControls.js';
import { keepsTyping } from '../slides/slidePart.js';
import { SlidePictureMenu } from '../slides/SlidePictureMenu.js';
import { MenuItem, SlidePopover } from '../slides/SlidePopover.js';
import { AskField, TableSize } from '../slides/SlideToolbar.js';
import {
  $changeTable,
  $clearLooks,
  $evenColumns,
  $setAlign,
  $setHeader,
  $setKind,
  $setLink,
  $setWords,
  $toggleList,
  type DocNow,
  type TableAct,
} from './docCommands.js';
import { ALIGNMENTS, DocColors, KindMenu, LinkField, LISTS } from './DocControls.js';
import { DOC_INSERTS, type DocInsert } from './docInserts.js';

const [GAP, EDGE, TOP, FOOT] = [10, 8, 58, 62];

/** Keeps a bar over something on the desk, or below it when there is no room above. */
function usePlaceOver(rect: () => DOMRect | null, scroller: RefObject<HTMLElement | null>) {
  const bar = useRef<HTMLDivElement | null>(null);
  const place = useRef(() => {});
  place.current = () => {
    const node = bar.current;
    const area = scroller.current?.getBoundingClientRect();
    const over = rect();
    if (!node || !area || !over) return;
    const { offsetWidth: width, offsetHeight: height } = node;
    const [above, below] = [over.top - area.top - GAP - height, over.bottom - area.top + GAP];
    const room = area.height - FOOT - height;
    const y = above >= TOP ? above : below <= room ? below : TOP;
    const middle = (over.left + over.right) / 2 - area.left - width / 2;
    node.style.left = `${Math.max(EDGE, Math.min(middle, area.width - width - EDGE))}px`;
    node.style.top = `${y}px`;
    // What it belongs to has been scrolled out of sight.
    const seen = over.bottom > area.top + 8 && over.top < area.bottom - 8;
    node.style.visibility = seen ? 'visible' : 'hidden';
  };
  useLayoutEffect(() => place.current());
  useLayoutEffect(() => {
    const node = scroller.current!;
    const run = (): void => place.current();
    const observer = new ResizeObserver(run);
    observer.observe(node);
    node.addEventListener('scroll', run);
    return () => {
      observer.disconnect();
      node.removeEventListener('scroll', run);
    };
  }, [scroller]);
  return bar;
}

const FORMATS: readonly (readonly [
  TextFormatType,
  'bold' | 'italic' | 'underline' | 'strike',
  typeof Bold,
  MessageKey,
])[] = [
  ['bold', 'bold', Bold, 'slides.edit.bold'],
  ['italic', 'italic', Italic, 'slides.edit.italic'],
  ['underline', 'underline', Underline, 'slides.edit.underline'],
  ['strikethrough', 'strike', Strikethrough, 'slides.edit.strike'],
];

/** The same few looks for the bar and for the settings. */
export function WordTools({
  now,
  styleId,
}: {
  readonly now: DocNow;
  readonly styleId: string;
}): JSX.Element {
  const { t } = useI18n();
  const [editor] = useLexicalComposerContext();
  return (
    <>
      {FORMATS.map(([format, look, Icon, label]) => (
        <Tool
          key={format}
          label={t(label)}
          Icon={Icon}
          pressed={now.looks[look] === true}
          onClick={() => editor.dispatchCommand(FORMAT_TEXT_COMMAND, format)}
        />
      ))}
      <DocColors
        label={t('slides.edit.textColor')}
        color={now.looks.color}
        styleId={styleId}
        icon={<Baseline className="h-4 w-4" strokeWidth={1.75} aria-hidden />}
        onChange={(color) => editor.update(() => $setWords.color(color))}
      />
      <DocColors
        marker
        label={t('slides.edit.highlight')}
        color={now.looks.highlight}
        styleId={styleId}
        icon={<Highlighter className="h-4 w-4" strokeWidth={1.75} aria-hidden />}
        onChange={(color) => editor.update(() => $setWords.highlight(color))}
      />
    </>
  );
}

export function DocWordsBar({
  now,
  styleId,
  scroller,
  linking,
  onLinking,
  onAskAgent,
  onComment,
  onFoot,
}: {
  readonly now: DocNow;
  readonly styleId: string;
  readonly scroller: RefObject<HTMLDivElement | null>;
  /** The address of a link is being written. */
  readonly linking: boolean;
  readonly onLinking: (on: boolean) => void;
  readonly onAskAgent: () => void;
  readonly onComment: () => void;
  readonly onFoot: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const [editor] = useLexicalComposerContext();
  // While something is typed into the bar the marks in the text are gone, but not their place.
  const last = useRef<DOMRect | null>(null);
  const bar = usePlaceOver(() => {
    const selection = window.getSelection();
    const root = editor.getRootElement();
    if (selection?.rangeCount && root?.contains(selection.anchorNode)) {
      const rect = selection.getRangeAt(0).getBoundingClientRect();
      if (rect.width > 0 || rect.height > 0) last.current = rect;
    }
    return last.current;
  }, scroller);
  const list = now.line?.type === 'item' ? now.line.list : null;
  return (
    <div
      ref={bar}
      className="slides-bar slides-float doc-float"
      role="toolbar"
      aria-label={t('slides.edit.tools')}
      data-testid="doc-words-bar"
      {...keepsTyping}
    >
      {linking ? (
        <LinkField
          link={now.looks.link}
          onChange={(link) => {
            editor.update(() => $setLink(link));
            onLinking(false);
            editor.focus();
          }}
        />
      ) : (
        <>
          <button
            type="button"
            title={t('slides.edit.askAgent')}
            onClick={onAskAgent}
            className="slide-tool slide-tool--ask"
          >
            <Sparkles className="h-4 w-4" strokeWidth={1.75} aria-hidden />
            AI
          </button>
          <Tool label={t('slides.comment.add')} Icon={MessageSquarePlus} onClick={onComment} />
          <Divider />
          <KindMenu line={now.line} onChange={(kind) => editor.update(() => $setKind(kind))} />
          <Divider />
          <WordTools now={now} styleId={styleId} />
          <Tool
            label={`${t('docs.link.title')} ${command('K')}`}
            Icon={Link2}
            pressed={now.looks.link !== undefined}
            onClick={() => onLinking(true)}
          />
          <Tool label={t('docs.foot.title')} Icon={Superscript} onClick={onFoot} />
          <Divider />
          {LISTS.map(([kind, Icon, label]) => (
            <Tool
              key={kind}
              label={t(label)}
              Icon={Icon}
              pressed={list === kind}
              onClick={() => editor.update(() => $toggleList(kind))}
            />
          ))}
          <Tool
            label={t('docs.clear')}
            Icon={RemoveFormatting}
            onClick={() => editor.update($clearLooks)}
          />
        </>
      )}
    </div>
  );
}

const TABLE_ACTS: readonly (readonly [TableAct, typeof Bold, MessageKey])[] = [
  ['rowAbove', BetweenHorizontalEnd, 'slides.table.rowAbove'],
  ['rowBelow', BetweenHorizontalStart, 'slides.table.rowBelow'],
  ['columnLeft', BetweenVerticalEnd, 'slides.table.columnLeft'],
  ['columnRight', BetweenVerticalStart, 'slides.table.columnRight'],
];

export function DocTableBar({
  now,
  scroller,
}: {
  readonly now: DocNow;
  readonly scroller: RefObject<HTMLDivElement | null>;
}): JSX.Element {
  const { t } = useI18n();
  const [editor] = useLexicalComposerContext();
  const [block] = now.blocks;
  const bar = usePlaceOver(
    () =>
      editor
        .getRootElement()
        ?.querySelector(`:scope > .doc-table[data-doc-block="${block}"]`)
        ?.getBoundingClientRect() ?? null,
    scroller,
  );
  const act = (what: TableAct) => () => editor.update(() => $changeTable(what));
  const align = now.line?.align ?? 'left';
  return (
    <div
      ref={bar}
      className="slides-bar slides-float doc-float"
      role="toolbar"
      aria-label={t('slides.kind.table')}
      data-testid="doc-table-bar"
      {...keepsTyping}
    >
      {TABLE_ACTS.map(([what, Icon, label]) => (
        <Tool key={what} label={t(label)} Icon={Icon} onClick={act(what)} />
      ))}
      <Divider />
      <Choice
        label={t('slides.edit.align')}
        options={ALIGNMENTS.slice(0, 3)}
        value={align === 'justify' ? 'left' : align}
        onChange={(next) => editor.update(() => $setAlign(next))}
      />
      <Tool
        label={t('slides.table.evenColumns')}
        Icon={Columns3}
        onClick={() => editor.update($evenColumns)}
      />
      <Tool
        label={t(now.table?.header ? 'slides.table.noHeader' : 'slides.table.withHeader')}
        Icon={PanelTop}
        pressed={now.table?.header ?? false}
        onClick={() => editor.update(() => $setHeader(!now.table?.header))}
      />
      {(now.mode === 'cells' || now.table?.joined) && (
        <Tool
          label={t(now.table?.joined ? 'slides.table.split' : 'slides.table.merge')}
          Icon={now.table?.joined ? TableCellsSplit : TableCellsMerge}
          onClick={act(now.table?.joined ? 'split' : 'join')}
        />
      )}
      <Divider />
      <SlidePopover
        label={t('docs.table.drop')}
        testId="doc-table-drop"
        className="!p-1.5"
        button={<Trash2 className="h-4 w-4" strokeWidth={1.75} aria-hidden />}
      >
        {(close) =>
          (
            [
              ['dropRow', 'slides.table.dropRow'],
              ['dropColumn', 'slides.table.dropColumn'],
              ['remove', 'slides.table.remove'],
            ] as const
          ).map(([what, label]) => (
            <MenuItem
              key={what}
              label={t(label)}
              disabled={
                (what === 'dropRow' && now.table?.allRows) ||
                (what === 'dropColumn' && now.table?.allColumns)
              }
              onClick={() => {
                close();
                act(what)();
              }}
            />
          ))
        }
      </SlidePopover>
    </div>
  );
}

/** A button that opens into a line to write in, right where it is. */
export function AskAgent({
  asking,
  onAsking,
  ...ask
}: Parameters<typeof AskField>[0] & {
  readonly asking: boolean;
  readonly onAsking: (on: boolean) => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <span
      className="doc-ask"
      data-open={asking}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget) && ask.field.current?.value === '')
          onAsking(false);
      }}
    >
      {asking ? (
        <AskField {...ask} />
      ) : (
        <button
          type="button"
          onClick={() => onAsking(true)}
          className="slide-tool slide-tool--ask"
          data-testid="doc-ask-agent"
        >
          <Sparkles className="h-4 w-4" strokeWidth={1.75} aria-hidden />
          {t('slides.edit.askAgent')}
        </button>
      )}
    </span>
  );
}

/** What has no button of its own: neither here nor in the menu of kinds. */
const REST = DOC_INSERTS.map((group) =>
  group.filter(({ insert }) =>
    insert.what === 'line'
      ? !/^h\d$/.test(insert.kind)
      : insert.what === 'panel'
        ? insert.panel !== 'image'
        : insert.what !== 'table' && insert.what !== 'chart',
  ),
).filter((group) => group.length > 0);

export function DocToolbar({
  now,
  canUndo,
  canRedo,
  onInsert,
  onComment,
  ask,
}: {
  readonly now: DocNow | null;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly onInsert: (insert: DocInsert) => void;
  readonly onComment: () => void;
  readonly ask: Parameters<typeof AskAgent>[0];
}): JSX.Element {
  const { t } = useI18n();
  const [editor] = useLexicalComposerContext();
  const icon = (Icon: LucideIcon): ReactNode => (
    <Icon className="h-4 w-4" strokeWidth={1.75} aria-hidden />
  );
  return (
    <div
      className="slides-bar doc-tools"
      role="toolbar"
      aria-label={t('slides.edit.tools')}
      data-testid="doc-tools"
      {...keepsTyping}
    >
      <Tool
        label={`${t('slides.edit.undo')} ${command('Z')}`}
        Icon={Undo2}
        disabled={!canUndo}
        onClick={() => editor.dispatchCommand(UNDO_COMMAND, undefined)}
      />
      <Tool
        label={t('slides.edit.redo')}
        Icon={Redo2}
        disabled={!canRedo}
        onClick={() => editor.dispatchCommand(REDO_COMMAND, undefined)}
      />
      <Divider />
      <KindMenu
        line={now?.table ? null : (now?.line ?? null)}
        side="above"
        button={icon(CaseSensitive)}
        onChange={(kind) => editor.update(() => $setKind(kind))}
      />
      <SlidePopover
        label={t('slides.edit.addTable')}
        side="above"
        testId="doc-table-size"
        button={icon(Table2)}
      >
        {(close) => (
          <TableSize
            onChoose={(rows, columns) => {
              close();
              onInsert({ what: 'table', rows, columns });
            }}
          />
        )}
      </SlidePopover>
      <SlidePictureMenu
        label={t('slides.edit.addPicture')}
        side="above"
        button={icon(ImagePlus)}
        onChoose={(asset) => onInsert({ what: 'image', asset: asset.id })}
      />
      <Tool
        label={t('slides.edit.addChart')}
        Icon={ChartColumn}
        onClick={() => onInsert({ what: 'chart' })}
      />
      <SlidePopover
        label={t('docs.insert.title')}
        side="above"
        testId="doc-insert-menu"
        className="!p-0"
        button={icon(Plus)}
      >
        {(close) => (
          <div className="doc-slash-list">
            {REST.flatMap((group, at) =>
              group.map(({ name, insert, Icon, sign }, place) => (
                <button
                  key={name}
                  type="button"
                  data-apart={at > 0 && place === 0}
                  onClick={() => {
                    close();
                    onInsert(insert);
                  }}
                >
                  <Icon className="h-4 w-4" strokeWidth={1.75} aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{t(name)}</span>
                  {sign && <kbd aria-hidden>{sign}</kbd>}
                </button>
              )),
            )}
          </div>
        )}
      </SlidePopover>
      <Tool label={t('slides.comment.add')} Icon={MessageSquarePlus} onClick={onComment} />
      <Divider />
      <AskAgent {...ask} />
    </div>
  );
}

export type DocTab = 'properties' | 'style';
export type DocCard = 'find' | 'keys';
export const DOC_ZOOMS = [0.75, 0.9, 1, 1.25, 1.5, 2] as const;

/** What concerns the document as a whole. It stands in the row of the tabs, off the page. */
export function DocViewTools({
  zoom,
  words,
  tab,
  onZoom,
  onTab,
  onCard,
}: {
  readonly zoom: number;
  /** How long the document is, in characters and words. */
  readonly words: number;
  readonly tab: DocTab | null;
  readonly onZoom: (zoom: number) => void;
  readonly onTab: (tab: DocTab | null) => void;
  readonly onCard: (card: DocCard) => void;
}): JSX.Element {
  const { t } = useI18n();
  const step = (by: 1 | -1): void => {
    const next =
      by === 1
        ? DOC_ZOOMS.find((item) => item > zoom)
        : [...DOC_ZOOMS].reverse().find((item) => item < zoom);
    if (next) onZoom(next);
  };
  return (
    <>
      <Tool
        label={t('slides.changeStyle')}
        Icon={Palette}
        pressed={tab === 'style'}
        onClick={() => onTab(tab === 'style' ? null : 'style')}
      />
      <Tool
        label={t('slides.edit.properties')}
        Icon={SlidersHorizontal}
        pressed={tab === 'properties'}
        onClick={() => onTab(tab === 'properties' ? null : 'properties')}
      />
      <SlidePopover
        label={t('slides.edit.more')}
        testId="doc-more-menu"
        className="min-w-[208px] !p-1.5"
        button={<Ellipsis className="h-4 w-4" strokeWidth={1.75} aria-hidden />}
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
            <div className="flex h-8 items-center gap-0.5 pl-2.5 pr-1 text-[13px] text-fg-primary">
              <span className="mr-auto">{t('slides.edit.zoom')}</span>
              <Tool label={t('slides.edit.zoomOut')} Icon={ZoomOut} onClick={() => step(-1)} />
              <button
                type="button"
                title="100%"
                onClick={() => onZoom(1)}
                className="slide-tool min-w-[42px] tabular-nums"
              >
                {Math.round(zoom * 100)}%
              </button>
              <Tool label={t('slides.edit.zoomIn')} Icon={ZoomIn} onClick={() => step(1)} />
            </div>
            <div className="mx-2 my-1 h-px bg-border-default" />
            <p className="px-2.5 py-1 text-xs tabular-nums text-fg-muted">
              {t('docs.words', { count: words })}
            </p>
          </>
        )}
      </SlidePopover>
    </>
  );
}
