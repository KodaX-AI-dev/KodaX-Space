// What concerns the workbook as a whole: its look, finding things, and how large it is shown.

import { Ellipsis, Palette, ZoomIn, ZoomOut } from 'lucide-react';
import { SHEET_STYLES, type SheetStyleId } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';
import { command } from '../slides/SlideKeys.js';
import { Tool } from '../slides/slideControls.js';
import { MenuItem, SlidePopover } from '../slides/SlidePopover.js';

export type SheetCard = 'find' | 'keys';

export const SHEET_STYLE_LABELS: Readonly<Record<SheetStyleId, MessageKey>> = {
  blue: 'sheets.style.blue',
  plain: 'sheets.style.plain',
  green: 'sheets.style.green',
  warm: 'sheets.style.warm',
  slate: 'sheets.style.slate',
  lined: 'sheets.style.lined',
};

/** A few rows in a look, small. */
export function StyleSample({ id }: { readonly id: SheetStyleId }): JSX.Element {
  const style = SHEET_STYLES.find((one) => one.id === id)!;
  const line = style.lined ? '#333' : '#E7E9EC';
  return (
    <svg
      viewBox="0 0 72 42"
      className="block w-full rounded-[5px] ring-1 ring-border-default"
      aria-hidden
    >
      <rect width={72} height={42} fill="#fff" />
      <rect width={72} height={11} fill={style.head} />
      {[6, 30, 52].map((x) => (
        <rect
          key={x}
          x={x}
          y={4}
          width={13}
          height={3}
          rx={1.5}
          fill={style.onhead}
          opacity={0.85}
        />
      ))}
      {[16.5, 24, 31.5].map((y, at) => (
        <g key={y}>
          <line
            x1={0}
            x2={72}
            y1={y + 5.2}
            y2={y + 5.2}
            stroke={line}
            strokeWidth={style.lined ? 0.8 : 0.6}
          />
          <rect x={6} y={y} width={15 - at * 2} height={2.4} rx={1.2} fill="#9aa1ab" />
          <rect x={33} y={y} width={10} height={2.4} rx={1.2} fill="#c3c8cf" />
          <rect
            x={55}
            y={y}
            width={10}
            height={2.4}
            rx={1.2}
            fill={at === 1 ? style.accent : '#c3c8cf'}
          />
        </g>
      ))}
      {style.lined && <path d="M26 0V42M48 0V42M0 11H72" stroke="#333" strokeWidth={0.8} />}
    </svg>
  );
}

export function SheetViewTools({
  styleId,
  zoom,
  lines,
  onStyle,
  onZoom,
  onCard,
  onLines,
  formulas,
  onFormulas,
}: {
  readonly styleId: SheetStyleId;
  readonly zoom: number;
  readonly lines: boolean;
  readonly onStyle: (style: SheetStyleId) => void;
  readonly onZoom: (zoom: number) => void;
  readonly onCard: (card: SheetCard) => void;
  readonly onLines: () => void;
  /** Whether the formulas are shown in place of what they come to. */
  readonly formulas: boolean;
  readonly onFormulas: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const step = (by: number): void =>
    onZoom(Math.round(Math.max(0.5, Math.min(2, zoom + by)) * 10) / 10);
  return (
    <>
      <SlidePopover
        label={t('slides.changeStyle')}
        testId="sheet-style-menu"
        className="w-[284px]"
        button={<Palette className="h-4 w-4" strokeWidth={1.75} aria-hidden />}
      >
        {() => (
          <div className="grid grid-cols-3 gap-2">
            {SHEET_STYLES.map(({ id }) => (
              <button
                key={id}
                type="button"
                aria-pressed={id === styleId}
                onClick={() => onStyle(id)}
                className="rounded-lg p-1 text-left hover:bg-hover-bg aria-pressed:bg-accent-soft"
              >
                <StyleSample id={id} />
                <span className="mt-1 block text-center text-xs text-fg-secondary">
                  {t(SHEET_STYLE_LABELS[id])}
                </span>
              </button>
            ))}
          </div>
        )}
      </SlidePopover>
      <SlidePopover
        label={t('slides.edit.more')}
        testId="sheet-more-menu"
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
            <MenuItem
              label={t(lines ? 'sheets.lines.off' : 'sheets.lines.on')}
              onClick={() => {
                close();
                onLines();
              }}
            />
            <MenuItem
              label={t(formulas ? 'sheets.formulas.hide' : 'sheets.formulas.show')}
              keys={command('`')}
              onClick={() => {
                close();
                onFormulas();
              }}
            />
            <div className="mx-2 my-1 h-px bg-border-default" />
            <div className="flex h-8 items-center gap-0.5 pl-2.5 pr-1 text-[13px] text-fg-primary">
              <span className="mr-auto">{t('slides.edit.zoom')}</span>
              <Tool label={t('slides.edit.zoomOut')} Icon={ZoomOut} onClick={() => step(-0.1)} />
              <button
                type="button"
                title="100%"
                onClick={() => onZoom(1)}
                className="slide-tool min-w-[42px] tabular-nums"
              >
                {Math.round(zoom * 100)}%
              </button>
              <Tool label={t('slides.edit.zoomIn')} Icon={ZoomIn} onClick={() => step(0.1)} />
            </div>
          </>
        )}
      </SlidePopover>
    </>
  );
}
