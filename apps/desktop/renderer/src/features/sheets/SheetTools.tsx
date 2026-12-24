// One row of tools at the foot of the table: what Excel people reach for, for the cells that are
// selected.

import type { ReactNode } from 'react';
import {
  AlignCenter,
  AlignCenterHorizontal,
  AlignLeft,
  AlignRight,
  ArrowDownToLine,
  ArrowUpToLine,
  Baseline,
  Bold,
  ChartColumn,
  ChevronDown,
  Ellipsis,
  Flag,
  Grid2x2,
  Italic,
  type LucideIcon,
  MessageSquarePlus,
  PaintBucket,
  Plus,
  Redo2,
  SquareCheck,
  SquareChevronDown,
  Strikethrough,
  TableCellsMerge,
  TextWrap,
  Underline,
  Undo2,
} from 'lucide-react';
import {
  formatValue,
  SHEET_FORMATS,
  sheetColor,
  sheetStyle,
  type SheetChange,
  type SheetColor,
  type SheetFormatName,
  type SheetFormatting,
  type SheetLook,
  type SheetStyleId,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';
import { AskAgent } from '../slides/AskBox.js';
import { alted, command, shifted } from '../slides/SlideKeys.js';
import { Choice, Divider, Mix, NumberField, Option, Tool } from '../slides/slideControls.js';
import { keepsTyping } from '../slides/slidePart.js';
import { MenuItem, SlidePopover } from '../slides/SlidePopover.js';

import { withPlaces } from './sheetPlaces.js';

type Border = Extract<SheetChange, { op: 'border' }>['sides'];

export interface SheetToolActs {
  readonly format: (change: SheetFormatting) => void;
  readonly border: (sides: Border, weight?: 'thin' | 'medium') => void;
  readonly merge: () => void;
  readonly options: () => void;
  readonly check: () => void;
  readonly rules: () => void;
  readonly chart: () => void;
  readonly comment: () => void;
  readonly insert: (what: 'row' | 'column' | 'sum' | 'average' | 'count' | 'today') => void;
  readonly undo: () => void;
  readonly redo: () => void;
}

const icon = (Icon: LucideIcon): ReactNode => (
  <Icon className="h-4 w-4" strokeWidth={1.75} aria-hidden />
);
const NONE = 'linear-gradient(135deg, transparent 46%, #d24a4a 46% 54%, transparent 54%)';
const INKS = [
  ...['#1F2328', '#5F6670', '#B3261E', '#C2541B', '#8A6A00', '#1F7A4D', '#1F6F8A', '#2458B8'],
  ...['#5B3FB0', '#A3307A', '#FFFFFF', '#A8B0BA', '#E05A4E', '#E89A3C', '#4FAE7F', '#6FA0E6'],
];
const FILLS = [
  ...['#FBE0DD', '#FCE8D2', '#FFF3C4', '#DDF1E4', '#D8EEF1', '#DCE8F8', '#E7E0F7', '#F8DFEC'],
  ...['#F3B5AE', '#F6C893', '#F7DE7E', '#A9DBBB', '#9FD3DA', '#A9C7EE', '#C5B5EC', '#EDB3D2'],
];

function Colors({
  label,
  color,
  styleId,
  fill = false,
  Icon,
  onChange,
}: {
  readonly label: string;
  readonly color: SheetColor | undefined;
  readonly styleId: SheetStyleId;
  readonly fill?: boolean;
  readonly Icon: LucideIcon;
  readonly onChange: (color: SheetColor | null) => void;
}): JSX.Element {
  const { t } = useI18n();
  const style = sheetStyle(styleId);
  const shown = color && sheetColor(color, style);
  const roles: readonly SheetColor[] = fill ? ['head', 'soft'] : ['accent', 'muted', 'onhead'];
  return (
    <SlidePopover
      label={label}
      side="above"
      testId="sheet-color-menu"
      className="w-[236px]"
      button={
        <span className="flex flex-col items-center gap-px">
          <Icon className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
          <span
            className="h-[3px] w-4 rounded-full"
            style={{ background: shown ?? (fill ? NONE : '#1F2328') }}
            aria-hidden
          />
        </span>
      }
    >
      {(close) => {
        const take = (next: SheetColor | null) => (): void => {
          close();
          onChange(next);
        };
        const dot = (value: SheetColor): JSX.Element => (
          <button
            key={value}
            type="button"
            title={value}
            aria-label={value}
            aria-pressed={color === value}
            onClick={take(value)}
            className="slide-dot"
            style={{ background: sheetColor(value, style) }}
          />
        );
        return (
          <>
            <button
              type="button"
              onClick={take(null)}
              className="slide-field slide-field--button mb-3 w-full"
            >
              <span
                className="h-4 w-4 rounded-full border border-border-strong"
                style={{ background: fill ? NONE : '#1F2328' }}
                aria-hidden
              />
              {t(fill ? 'sheets.fill.none' : 'sheets.color.usual')}
            </button>
            <h4 className="slide-dots-title">{t('slides.color.ofLook')}</h4>
            <div className="slide-dots">{roles.map(dot)}</div>
            <h4 className="slide-dots-title">{t('slides.color.standard')}</h4>
            <div className="slide-dots">{(fill ? FILLS : INKS).map(dot)}</div>
            <Mix value={shown ?? '#2F6FD6'} onMix={(value) => take(value)()} />
          </>
        );
      }}
    </SlidePopover>
  );
}

const BORDERS: readonly (readonly [Border, MessageKey, string])[] = [
  ['all', 'sheets.border.all', 'M3 3h14v14H3zM10 3v14M3 10h14'],
  ['outer', 'sheets.border.outer', 'M3 3h14v14H3z'],
  ['inner', 'sheets.border.inner', 'M10 3v14M3 10h14'],
  ['rows', 'sheets.border.rows', 'M3 10h14'],
  ['none', 'sheets.border.none', ''],
  ['top', 'sheets.border.top', 'M3 3h14'],
  ['bottom', 'sheets.border.bottom', 'M3 17h14'],
  ['left', 'sheets.border.left', 'M3 3v14'],
  ['right', 'sheets.border.right', 'M17 3v14'],
];

const FORMATS: readonly (readonly (readonly [
  SheetFormatName | null,
  MessageKey,
  number | string,
])[])[] = [
  [
    [null, 'sheets.format.auto', 1234.5],
    ['text', 'sheets.format.text', '007'],
  ],
  [
    ['integer', 'sheets.format.integer', 1234],
    ['number', 'sheets.format.number', 1234.5],
    ['percent1', 'sheets.format.percent', 0.125],
    ['wan', 'sheets.format.wan', 123456],
  ],
  [
    ['money', 'sheets.format.money', 1234.5],
    ['money0', 'sheets.format.money0', 1234],
    ['dollar', 'sheets.format.dollar', 1234.5],
    ['change', 'sheets.format.change', 1234],
  ],
  [
    ['date', 'sheets.format.date', 46380],
    ['fullday', 'sheets.format.fullday', 46380],
    ['day', 'sheets.format.day', 46380],
    ['month', 'sheets.format.month', 46380],
    ['time', 'sheets.format.time', 0.6],
  ],
];

const SIZES = [9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36] as const;

export function SheetTools({
  look,
  styleId,
  merged,
  canUndo,
  canRedo,
  ruling,
  acts,
  ask,
}: {
  /** How the cell that takes the typing looks. */
  readonly look: SheetLook;
  readonly styleId: SheetStyleId;
  readonly merged: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly ruling: boolean;
  readonly acts: SheetToolActs;
  readonly ask: Parameters<typeof AskAgent>[0];
}): JSX.Element {
  const { t } = useI18n();
  const toggle = (key: 'bold' | 'italic' | 'underline' | 'strike' | 'wrap') => (): void =>
    acts.format({ [key]: look[key] ? null : true });
  const align = look.align ?? null;
  const known = FORMATS.flat().find(([name]) => name && SHEET_FORMATS[name] === look.format);
  /** Decimals, choices, ticks and rules. */
  const seldom = (done: () => void): JSX.Element => (
    <>
      <button
        type="button"
        className="slide-tool"
        title={t('sheets.places.less')}
        aria-label={t('sheets.places.less')}
        onClick={() => acts.format({ format: withPlaces(look.format, -1) })}
      >
        <Places by={-1} />
      </button>
      <button
        type="button"
        className="slide-tool"
        title={t('sheets.places.more')}
        aria-label={t('sheets.places.more')}
        onClick={() => acts.format({ format: withPlaces(look.format, 1) })}
      >
        <Places by={1} />
      </button>
      <Divider />
      <Tool
        label={t('sheets.options.title')}
        Icon={SquareChevronDown}
        pressed={look.list !== undefined}
        onClick={() => {
          done();
          acts.options();
        }}
      />
      <Tool
        label={t('sheets.check')}
        Icon={SquareCheck}
        pressed={look.check === true}
        onClick={() => {
          done();
          acts.check();
        }}
      />
      <Tool
        label={t('sheets.rules.title')}
        Icon={Flag}
        pressed={ruling}
        onClick={() => {
          done();
          acts.rules();
        }}
      />
    </>
  );
  return (
    <div
      className="slides-bar doc-tools sheet-tools"
      role="toolbar"
      aria-label={t('slides.edit.tools')}
      data-testid="sheet-tools"
      {...keepsTyping}
    >
      <Tool
        label={`${t('slides.edit.undo')} ${command('Z')}`}
        Icon={Undo2}
        disabled={!canUndo}
        onClick={acts.undo}
      />
      <Tool
        label={`${t('slides.edit.redo')} ${shifted('Z')}`}
        Icon={Redo2}
        disabled={!canRedo}
        onClick={acts.redo}
      />
      <Divider />
      <Tool
        label={`${t('slides.edit.bold')} ${command('B')}`}
        Icon={Bold}
        pressed={look.bold === true}
        onClick={toggle('bold')}
      />
      <SlidePopover
        label={t('sheets.words')}
        side="above"
        testId="sheet-words-menu"
        className="w-[232px]"
        buttonClass="slide-tool slide-tool--thin"
        button={<ChevronDown className="h-3 w-3" strokeWidth={2} aria-hidden />}
      >
        {() => (
          <div className="space-y-2.5">
            <div className="flex items-center gap-0.5">
              <Tool
                label={`${t('slides.edit.italic')} ${command('I')}`}
                Icon={Italic}
                pressed={look.italic === true}
                onClick={toggle('italic')}
              />
              <Tool
                label={`${t('slides.edit.underline')} ${command('U')}`}
                Icon={Underline}
                pressed={look.underline === true}
                onClick={toggle('underline')}
              />
              <Tool
                label={t('slides.edit.strike')}
                Icon={Strikethrough}
                pressed={look.strike === true}
                onClick={toggle('strike')}
              />
              <span className="ml-auto flex items-center gap-1">
                <NumberField
                  label={t('slides.edit.size')}
                  value={look.size ?? 11}
                  min={6}
                  max={72}
                  className="w-12"
                  onChange={(size) => acts.format({ size })}
                />
                <SlidePopover
                  label={t('slides.edit.sizes')}
                  className="max-h-[260px] overflow-y-auto !p-1.5"
                  buttonClass="slide-tool slide-tool--thin"
                  button={<ChevronDown className="h-3 w-3" strokeWidth={2} aria-hidden />}
                >
                  {(close) =>
                    SIZES.map((size) => (
                      <Option
                        key={size}
                        label={String(size)}
                        chosen={(look.size ?? 11) === size}
                        onClick={() => {
                          close();
                          acts.format({ size: size === 11 ? null : size });
                        }}
                      />
                    ))
                  }
                </SlidePopover>
              </span>
            </div>
          </div>
        )}
      </SlidePopover>
      <Colors
        label={t('slides.edit.textColor')}
        color={look.color}
        styleId={styleId}
        Icon={Baseline}
        onChange={(color) => acts.format({ color })}
      />
      <Colors
        label={t('sheets.fill.title')}
        color={look.fill}
        styleId={styleId}
        fill
        Icon={PaintBucket}
        onChange={(fill) => acts.format({ fill })}
      />
      <SlidePopover
        label={t('sheets.border.title')}
        side="above"
        testId="sheet-border-menu"
        className="w-[200px]"
        button={icon(Grid2x2)}
      >
        {(close) => (
          <>
            <div className="grid grid-cols-5 gap-1">
              {BORDERS.map(([sides, label, path]) => (
                <button
                  key={sides}
                  type="button"
                  title={t(label)}
                  aria-label={t(label)}
                  className="slide-tool"
                  onClick={() => {
                    close();
                    acts.border(sides);
                  }}
                >
                  <svg viewBox="0 0 20 20" className="h-[18px] w-[18px]" fill="none" aria-hidden>
                    <path
                      d="M3 3h14v14H3zM10 3v14M3 10h14"
                      stroke="currentColor"
                      strokeWidth={1}
                      strokeDasharray="1 2"
                      opacity={0.45}
                    />
                    <path d={path} stroke="currentColor" strokeWidth={1.8} />
                    {sides === 'none' && <path d="M4 16 16 4" stroke="#d24a4a" strokeWidth={1.4} />}
                  </svg>
                </button>
              ))}
            </div>
            <div className="mx-1 my-2 h-px bg-border-default" />
            <MenuItem
              label={t('sheets.border.thick')}
              onClick={() => {
                close();
                acts.border('outer', 'medium');
              }}
            />
          </>
        )}
      </SlidePopover>
      <SlidePopover
        label={t('sheets.align')}
        side="above"
        testId="sheet-align-menu"
        className="w-[212px]"
        button={icon(align === 'center' ? AlignCenter : align === 'right' ? AlignRight : AlignLeft)}
      >
        {() => (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <Choice
                label={t('sheets.align.across')}
                value={align}
                options={[
                  ['left', AlignLeft, 'slides.edit.alignLeft'],
                  ['center', AlignCenter, 'slides.edit.alignCenter'],
                  ['right', AlignRight, 'slides.edit.alignRight'],
                ]}
                onChange={(next) => acts.format({ align: next === align ? null : next })}
              />
              <Choice
                label={t('sheets.align.down')}
                value={look.valign ?? 'middle'}
                options={[
                  ['top', ArrowUpToLine, 'slides.edit.valignTop'],
                  ['middle', AlignCenterHorizontal, 'slides.edit.valignMiddle'],
                  ['bottom', ArrowDownToLine, 'slides.edit.valignBottom'],
                ]}
                onChange={(valign) => acts.format({ valign: valign === 'middle' ? null : valign })}
              />
            </div>
            <Tool
              label={t('sheets.wrap')}
              text={t('sheets.wrap')}
              Icon={TextWrap}
              pressed={look.wrap === true}
              onClick={toggle('wrap')}
            />
            <Tool
              label={t(merged ? 'sheets.unmerge' : 'sheets.merge')}
              text={t(merged ? 'sheets.unmerge' : 'sheets.merge')}
              Icon={TableCellsMerge}
              pressed={merged}
              onClick={acts.merge}
            />
          </div>
        )}
      </SlidePopover>
      <Divider />
      <SlidePopover
        label={t('sheets.format.title')}
        side="above"
        testId="sheet-format-menu"
        className="w-[224px] !p-1.5"
        buttonClass="slide-tool sheet-format"
        button={
          <>
            <span className="truncate">
              {t(known?.[1] ?? (look.format ? 'sheets.format.own' : 'sheets.format.auto'))}
            </span>
            <ChevronDown className="h-3 w-3 shrink-0 opacity-60" strokeWidth={2} aria-hidden />
          </>
        }
      >
        {(close) =>
          FORMATS.map((group, at) => (
            <div key={at} className={at > 0 ? 'mt-1 border-t border-border-default pt-1' : ''}>
              {group.map(([name, label, sample]) => {
                const code = name ? SHEET_FORMATS[name] : undefined;
                return (
                  <button
                    key={label}
                    type="button"
                    aria-pressed={look.format === code}
                    className="flex h-8 w-full items-center rounded-md px-2.5 text-left text-[13px] text-fg-primary hover:bg-hover-bg aria-pressed:text-accent-ink"
                    onClick={() => {
                      close();
                      acts.format({ format: code ?? null });
                    }}
                  >
                    {t(label)}
                    <span className="ml-auto pl-4 text-xs tabular-nums text-fg-muted">
                      {formatValue(sample, code).text}
                    </span>
                  </button>
                );
              })}
            </div>
          ))
        }
      </SlidePopover>
      <span className="sheet-seldom">{seldom(() => {})}</span>
      <Divider />
      <Tool label={t('sheets.chart.add')} Icon={ChartColumn} onClick={acts.chart} />
      <SlidePopover
        label={t('sheets.insert')}
        side="above"
        testId="sheet-insert-menu"
        className="min-w-[208px] !p-1.5"
        button={icon(Plus)}
      >
        {(close) =>
          (
            [
              ['sum', 'sheets.insert.sum', '=SUM'],
              ['average', 'sheets.insert.average', '=AVERAGE'],
              ['count', 'sheets.insert.count', '=COUNTA'],
              ['today', 'sheets.insert.today', command(';')],
              ['row', 'sheets.insert.row', undefined],
              ['column', 'sheets.insert.column', undefined],
            ] as const
          ).map(([what, label, keys]) => (
            <MenuItem
              key={what}
              label={t(label)}
              keys={keys}
              onClick={() => {
                close();
                acts.insert(what);
              }}
            />
          ))
        }
      </SlidePopover>
      {/* Beside the conversation there is no room for these in the row. */}
      <span className="sheet-more">
        <SlidePopover
          label={t('slides.edit.more')}
          side="above"
          testId="sheet-seldom-menu"
          className="flex items-center gap-0.5 !p-1.5"
          button={icon(Ellipsis)}
        >
          {(close) => seldom(close)}
        </SlidePopover>
      </span>
      <Tool
        label={`${t('slides.comment.add')} ${alted('M')}`}
        Icon={MessageSquarePlus}
        onClick={acts.comment}
      />
      <Divider />
      <AskAgent {...ask} />
    </div>
  );
}

const Places = ({ by }: { readonly by: 1 | -1 }): JSX.Element => (
  <svg viewBox="0 0 22 16" className="h-4 w-[21px]" fill="currentColor" aria-hidden>
    <text x={0} y={8} fontSize={9} fontWeight={600}>
      {by > 0 ? '.00' : '.0'}
    </text>
    <path
      d={by > 0 ? 'M9 12.5h8M14.5 10l2.7 2.5-2.7 2.5' : 'M8 12.5h8M10.5 10 7.8 12.5l2.7 2.5'}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.3}
    />
  </svg>
);
