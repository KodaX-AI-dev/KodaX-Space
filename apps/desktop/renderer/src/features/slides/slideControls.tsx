// The controls the quick bar and the properties panel share. Sizes are shown the way PowerPoint and
// WPS show them, in points and centimetres; the deck itself is in pixels of its 1280x720 canvas.

import { useState, type ReactNode } from 'react';
import {
  AlignCenter,
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceAround,
  AlignJustify,
  AlignLeft,
  AlignRight,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
  ArrowBigRight,
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  ChartArea,
  ChartColumn,
  ChartLine,
  ChartPie,
  Check,
  ChevronDown,
  Circle,
  CircleDashed,
  Diamond,
  type LucideIcon,
  Minus,
  Plus,
  RectangleHorizontal,
  Square,
  SquareRoundCorner,
  Star,
  Triangle,
} from 'lucide-react';
import {
  resolveSlideColor,
  slidePageStyle,
  SLIDE_TYPEFACES,
  type SlideColor,
  type SlidePage,
  type SlideShape,
  type SlideTypeface,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';
import type { SlideEdits } from './slideEdits.js';
import type { Alignment } from './slideGeometry.js';
import { SLIDE_FACES } from './SlidePageView.js';
import { SlidePopover } from './SlidePopover.js';

const PX_PER_CM = 1280 / 33.867;
export const toCm = (px: number): number => Math.round((px / PX_PER_CM) * 10) / 10;
export const fromCm = (cm: number): number => Math.round(cm * PX_PER_CM);
export const toPt = (px: number): number => Math.round(px * 0.75 * 2) / 2;
export const fromPt = (pt: number): number => Math.min(200, Math.max(8, pt / 0.75));

const STEPS = [
  6, 8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 44, 48, 54, 60, 66, 72, 80, 88, 96, 115,
  138, 150,
];
/** The next size up or down in the list people know from other editors. */
export function stepPt(pt: number, by: 1 | -1): number {
  const next =
    by === 1 ? STEPS.find((step) => step > pt) : [...STEPS].reverse().find((step) => step < pt);
  return next ?? pt;
}

export const ALIGNS = [
  ['left', AlignLeft, 'slides.edit.alignLeft'],
  ['center', AlignCenter, 'slides.edit.alignCenter'],
  ['right', AlignRight, 'slides.edit.alignRight'],
  ['justify', AlignJustify, 'slides.edit.alignJustify'],
] as const;
const PLACES: readonly (readonly [Alignment, LucideIcon, MessageKey])[] = [
  ['left', AlignStartVertical, 'slides.edit.placeLeft'],
  ['center', AlignCenterVertical, 'slides.edit.placeCenter'],
  ['right', AlignEndVertical, 'slides.edit.placeRight'],
  ['top', AlignStartHorizontal, 'slides.edit.placeTop'],
  ['middle', AlignCenterHorizontal, 'slides.edit.placeMiddle'],
  ['bottom', AlignEndHorizontal, 'slides.edit.placeBottom'],
];
export const CHARTS = [
  ['bar', ChartColumn, 'slides.edit.bar'],
  ['line', ChartLine, 'slides.edit.line'],
  ['area', ChartArea, 'slides.edit.area'],
  ['pie', ChartPie, 'slides.edit.pie'],
  ['donut', CircleDashed, 'slides.edit.donut'],
] as const;
export const VALIGNS = [
  ['top', ArrowUpToLine, 'slides.edit.valignTop'],
  ['middle', AlignCenterHorizontal, 'slides.edit.valignMiddle'],
  ['bottom', ArrowDownToLine, 'slides.edit.valignBottom'],
] as const;
export const ORDERS = [
  ['forward', ArrowUp, 'slides.edit.forward'],
  ['backward', ArrowDown, 'slides.edit.backward'],
  ['front', ArrowUpToLine, 'slides.edit.front'],
  ['back', ArrowDownToLine, 'slides.edit.back'],
] as const;
export const SHAPES: readonly (readonly [SlideShape, LucideIcon, MessageKey])[] = [
  ['rect', Square, 'slides.edit.rect'],
  ['round', SquareRoundCorner, 'slides.edit.round'],
  ['pill', RectangleHorizontal, 'slides.edit.pill'],
  ['ellipse', Circle, 'slides.edit.ellipse'],
  ['triangle', Triangle, 'slides.edit.triangle'],
  ['diamond', Diamond, 'slides.edit.diamond'],
  ['arrow', ArrowBigRight, 'slides.edit.arrow'],
  ['star', Star, 'slides.edit.star'],
];

export function Tool({
  label,
  Icon,
  text,
  pressed,
  disabled,
  onClick,
}: {
  readonly label: string;
  readonly Icon: LucideIcon;
  /** Shown beside the icon where there is room for it. */
  readonly text?: string;
  readonly pressed?: boolean;
  readonly disabled?: boolean;
  readonly onClick: () => void;
}): JSX.Element {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className="slide-tool"
    >
      <Icon className="h-4 w-4" strokeWidth={1.75} aria-hidden />
      {text !== undefined && <span className="slide-tool-text">{text}</span>}
    </button>
  );
}

export const Divider = (): JSX.Element => (
  <span className="mx-1 h-4 w-px shrink-0 bg-border-default" aria-hidden />
);

/** A number to type, or to change with the up and down arrows. */
export function NumberField({
  label,
  mark,
  value,
  unit,
  step = 1,
  min,
  max = Infinity,
  className = '',
  onChange,
}: {
  readonly label: string;
  /** A short name inside the field. */
  readonly mark?: string;
  readonly value: number;
  readonly unit?: string;
  readonly step?: number;
  readonly min?: number;
  readonly max?: number;
  readonly className?: string;
  readonly onChange: (value: number) => void;
}): JSX.Element {
  const set = (next: number): void => {
    const kept = Math.min(max, min === undefined ? next : Math.max(min, next));
    if (Number.isFinite(kept) && kept !== value) onChange(kept);
  };
  return (
    <span className={`slide-field ${className}`}>
      {mark && (
        <span className="text-fg-muted" aria-hidden>
          {mark}
        </span>
      )}
      <input
        // A new value from elsewhere, such as undo, replaces what is shown.
        key={value}
        defaultValue={value}
        inputMode="decimal"
        aria-label={label}
        onBlur={(event) => {
          const typed = Number.parseFloat(event.target.value);
          if (Number.isNaN(typed)) event.target.value = String(value);
          else set(typed);
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Enter') event.currentTarget.blur();
          const by = event.key === 'ArrowUp' ? step : event.key === 'ArrowDown' ? -step : 0;
          if (by === 0) return;
          event.preventDefault();
          set(Math.round((value + by * (event.shiftKey ? 10 : 1)) * 10) / 10);
        }}
      />
      {unit && <span aria-hidden>{unit}</span>}
    </span>
  );
}

const COMMON = [10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 48, 54, 60, 72, 96];

export function TextSize({
  size,
  onChange,
}: {
  /** In canvas pixels, as the deck keeps it. */
  readonly size: number;
  readonly onChange: (size: number) => void;
}): JSX.Element {
  const { t } = useI18n();
  const pt = toPt(size);
  return (
    <span className="slide-size" role="group" aria-label={t('slides.edit.size')}>
      <Tool
        label={t('slides.edit.smaller')}
        Icon={Minus}
        onClick={() => onChange(fromPt(stepPt(pt, -1)))}
      />
      <NumberField
        label={t('slides.edit.size')}
        value={pt}
        min={6}
        className="slide-field--bare w-8"
        onChange={(value) => onChange(fromPt(value))}
      />
      <SlidePopover
        label={t('slides.edit.sizes')}
        testId="slide-size-menu"
        className="max-h-[300px] overflow-y-auto !p-1.5"
        buttonClass="slide-tool slide-tool--thin"
        button={<ChevronDown className="h-3 w-3" strokeWidth={2} aria-hidden />}
      >
        {(close) =>
          COMMON.map((value) => (
            <Option
              key={value}
              label={String(value)}
              chosen={value === pt}
              onClick={() => {
                close();
                onChange(fromPt(value));
              }}
            />
          ))
        }
      </SlidePopover>
      <Tool
        label={t('slides.edit.larger')}
        Icon={Plus}
        onClick={() => onChange(fromPt(stepPt(pt, 1)))}
      />
    </span>
  );
}

/** One line of a list to choose from, ticked when it is what there is now. */
export function Option({
  label,
  chosen,
  face,
  onClick,
}: {
  readonly label: string;
  readonly chosen: boolean;
  /** Drawn in this typeface. */
  readonly face?: string;
  readonly onClick: () => void;
}): JSX.Element {
  return (
    <button
      type="button"
      aria-pressed={chosen}
      onClick={onClick}
      className="flex h-8 w-full items-center gap-2 whitespace-nowrap rounded-md pl-2 pr-4 text-left text-[13px] text-fg-primary hover:bg-hover-bg"
    >
      <Check
        className={`h-3.5 w-3.5 shrink-0 ${chosen ? 'text-accent-ink' : 'invisible'}`}
        aria-hidden
      />
      <span style={face ? { fontFamily: face } : undefined}>{label}</span>
    </button>
  );
}

export function FaceMenu({
  face,
  wide = false,
  onChange,
}: {
  readonly face: SlideTypeface | undefined;
  readonly wide?: boolean;
  /** Null goes back to the typeface of the look. */
  readonly onChange: (face: SlideTypeface | null) => void;
}): JSX.Element {
  const { t } = useI18n();
  const name = t(`slides.typeface.${face ?? 'style'}`);
  return (
    <SlidePopover
      label={t('slides.edit.typeface')}
      testId="slide-face-menu"
      className="min-w-[168px] !p-1.5"
      buttonClass={wide ? 'slide-field slide-field--button w-full' : 'slide-tool slide-tool--named'}
      button={
        <>
          <span className="min-w-0 flex-1 truncate text-left">{name}</span>
          <ChevronDown className="h-3 w-3 shrink-0 opacity-60" strokeWidth={2} aria-hidden />
        </>
      }
    >
      {(close) =>
        [undefined, ...SLIDE_TYPEFACES].map((item) => (
          <Option
            key={item ?? 'style'}
            label={t(`slides.typeface.${item ?? 'style'}`)}
            chosen={item === face}
            {...(item ? { face: SLIDE_FACES[item] } : {})}
            onClick={() => {
              close();
              onChange(item ?? null);
            }}
          />
        ))
      }
    </SlidePopover>
  );
}

/** One of a few, side by side. */
export function Choice<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  readonly label: string;
  readonly options: readonly (readonly [T, LucideIcon, MessageKey])[];
  readonly value: T | null;
  readonly onChange: (value: T) => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <span className="slide-choice" role="group" aria-label={label}>
      {options.map(([option, Icon, name]) => (
        <Tool
          key={option}
          label={t(name)}
          Icon={Icon}
          pressed={value === null ? undefined : value === option}
          onClick={() => onChange(option)}
        />
      ))}
    </span>
  );
}

/** A few by name, where icons would not say it. */
export function Select<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  readonly label: string;
  readonly value: T;
  readonly options: readonly (readonly [T, string])[];
  readonly onChange: (value: T) => void;
}): JSX.Element {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value as T)}
      className="slide-field w-full cursor-pointer outline-none"
    >
      {options.map(([option, name]) => (
        <option key={option} value={option}>
          {name}
        </option>
      ))}
    </select>
  );
}

/** A panel of shapes to choose from. */
export function ShapeGrid({
  value,
  only,
  onChoose,
}: {
  readonly value?: SlideShape;
  /** The shapes on offer, when not all of them can be. */
  readonly only?: readonly SlideShape[];
  readonly onChoose: (shape: SlideShape) => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <div className="grid grid-cols-4 gap-1">
      {SHAPES.filter(([shape]) => only?.includes(shape) ?? true).map(([shape, Icon, label]) => (
        <Tool
          key={shape}
          label={t(label)}
          Icon={Icon}
          pressed={value === undefined ? undefined : value === shape}
          onClick={() => onChoose(shape)}
        />
      ))}
    </div>
  );
}

const ROLES = [
  'ink',
  'muted',
  'main',
  'second',
  'third',
  'spark',
  'panel',
  'line',
  'background',
] as const;

const STANDARD = [
  ...['#000000', '#434343', '#7A7A7A', '#B7B7B7', '#E6E6E6', '#FFFFFF', '#7A1F1F', '#7A4A12'],
  ...['#D93025', '#F28B30', '#F6C445', '#57A55A', '#1F8A8A', '#2F6FD6', '#5B4BD6', '#C2418B'],
  ...['#F7C6C1', '#FBDDBF', '#FCEFC2', '#CDE8CF', '#C5E6E6', '#CFE0FA', '#DAD5F8', '#F4CDE2'],
];
/** Colors someone mixed lately, for as long as the window is open. */
let recent: readonly string[] = [];

export function ColorMenu({
  label,
  color,
  page,
  styleId,
  wide = false,
  icon,
  onChoose,
  onReset,
  resetLabel,
}: {
  readonly label: string;
  /** Left out when there is none. */
  readonly color: SlideColor | undefined;
  readonly page: SlidePage;
  readonly styleId: string;
  /** With its value beside it, as a field of the properties panel. */
  readonly wide?: boolean;
  /** Drawn over a line in the color, as a tool of the bar. */
  readonly icon?: ReactNode;
  readonly onChoose: (color: SlideColor) => void;
  /** Offered when there is something to go back to. */
  readonly onReset?: () => void;
  readonly resetLabel?: string;
}): JSX.Element {
  const { t } = useI18n();
  const style = slidePageStyle(styleId, page);
  const shown = color === undefined ? undefined : resolveSlideColor(style, color);
  // Some styles use one color for two roles; it is offered once.
  const roles = ROLES.filter(
    (role, at) =>
      ROLES.findIndex(
        (other) => resolveSlideColor(style, other) === resolveSlideColor(style, role),
      ) === at,
  );
  const known = ROLES.find((role) => role === color);
  const none = 'linear-gradient(135deg, transparent 46%, #d24a4a 46% 54%, transparent 54%)';
  const swatch = (
    <span
      className="h-4 w-4 shrink-0 rounded-full border border-border-strong"
      style={{ background: shown ?? none }}
      aria-hidden
    />
  );
  const button: ReactNode = wide ? (
    <>
      {swatch}
      <span className="truncate">
        {known ? t(`slides.color.${known}`) : (shown?.toUpperCase() ?? t('slides.color.none'))}
      </span>
    </>
  ) : icon ? (
    <span className="flex flex-col items-center gap-px">
      {icon}
      <span
        className="h-[3px] w-4 rounded-full border border-border-default"
        style={{ background: shown ?? none }}
        aria-hidden
      />
    </span>
  ) : (
    swatch
  );
  return (
    <SlidePopover
      label={label}
      testId="slide-color-menu"
      className="w-[236px]"
      buttonClass={wide ? 'slide-field slide-field--button' : 'slide-tool'}
      button={button}
    >
      {(close) => {
        const take = (next: SlideColor) => () => {
          close();
          onChoose(next);
        };
        const dot = (name: string, value: string, next: SlideColor): JSX.Element => (
          <button
            key={name}
            type="button"
            aria-label={name}
            title={name}
            aria-pressed={color === next}
            onClick={take(next)}
            className="slide-dot"
            style={{ background: value }}
          />
        );
        return (
          <>
            {onReset && (
              <button
                type="button"
                onClick={() => {
                  close();
                  onReset();
                }}
                className="slide-field slide-field--button mb-3 w-full"
              >
                <span
                  className="h-4 w-4 rounded-full border border-border-strong"
                  style={{ background: none }}
                  aria-hidden
                />
                {resetLabel ?? t('slides.edit.resetColor')}
              </button>
            )}
            <h4 className="slide-dots-title">{t('slides.color.ofLook')}</h4>
            <div className="slide-dots">
              {roles.map((role) =>
                dot(t(`slides.color.${role}`), resolveSlideColor(style, role), role),
              )}
            </div>
            <h4 className="slide-dots-title">{t('slides.color.standard')}</h4>
            <div className="slide-dots">{STANDARD.map((value) => dot(value, value, value))}</div>
            {recent.length > 0 && (
              <>
                <h4 className="slide-dots-title">{t('slides.color.recent')}</h4>
                <div className="slide-dots">{recent.map((value) => dot(value, value, value))}</div>
              </>
            )}
            <Mix
              value={shown ?? '#2F6FD6'}
              onMix={(value) => {
                recent = [value, ...recent.filter((item) => item !== value)].slice(0, 8);
                take(value)();
              }}
            />
          </>
        );
      }}
    </SlidePopover>
  );
}

/** Any color at all, picked from the screen's own palette or typed as people get it from a brand book. */
export function Mix({
  value,
  onMix,
}: {
  readonly value: string;
  readonly onMix: (value: string) => void;
}): JSX.Element {
  const { t } = useI18n();
  const [typed, setTyped] = useState(value.toUpperCase());
  const done = (text: string): void => {
    const plain = `#${text.trim().replace(/^#/, '')}`.toUpperCase();
    if (/^#[0-9A-F]{6}$/.test(plain)) onMix(plain);
  };
  return (
    <div className="mt-3 flex items-center gap-2">
      <input
        type="color"
        defaultValue={value}
        aria-label={t('slides.edit.otherColor')}
        // The browser's own `change` comes once, when the picker is closed.
        ref={(node) => {
          if (node) node.onchange = () => done(node.value);
        }}
        className="h-7 w-9 cursor-pointer rounded border-0 bg-transparent p-0"
      />
      <span className="slide-field min-w-0 flex-1">
        <input
          value={typed}
          maxLength={7}
          aria-label={t('slides.color.code')}
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === 'Enter') done(typed);
          }}
        />
      </span>
      <button type="button" onClick={() => done(typed)} className="slide-field slide-field--button">
        {t('slides.color.use')}
      </button>
    </div>
  );
}

export function PlaceTools({
  edits,
  count,
}: {
  readonly edits: SlideEdits;
  readonly count: number;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <>
      <Choice
        label={t('slides.edit.place')}
        options={PLACES}
        value={null}
        onChange={(how) => edits.align(how)}
      />
      {count > 2 && (
        <span className="slide-choice">
          <Tool
            label={t('slides.edit.spreadAcross')}
            Icon={AlignHorizontalSpaceAround}
            onClick={() => edits.spread('x')}
          />
          <Tool
            label={t('slides.edit.spreadDown')}
            Icon={AlignVerticalSpaceAround}
            onClick={() => edits.spread('y')}
          />
        </span>
      )}
    </>
  );
}

export function Opacity({
  label,
  value,
  onChange,
}: {
  /** What the share is of, when it is not how much shows through. */
  readonly label?: string;
  readonly value: number;
  readonly onChange: (value: number) => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <>
      <input
        key={value}
        type="range"
        min={5}
        max={100}
        step={5}
        defaultValue={Math.round(value * 100)}
        aria-label={label ?? t('slides.edit.opacity')}
        // One finished drag is one change, so the browser's own `change` it is.
        ref={(node) => {
          if (node) node.onchange = () => onChange(Number(node.value) / 100);
        }}
        className="h-1 min-w-0 flex-1 cursor-pointer accent-[#2f6fd6]"
      />
      <span className="w-9 text-right text-xs tabular-nums text-fg-secondary">
        {Math.round(value * 100)}%
      </span>
    </>
  );
}
