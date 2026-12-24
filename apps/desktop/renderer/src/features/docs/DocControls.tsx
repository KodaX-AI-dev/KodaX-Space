// The controls of the bar over marked words and of the settings, which show the same things.

import type { ReactNode } from 'react';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  ChevronDown,
  Link2,
  List,
  ListChecks,
  ListOrdered,
} from 'lucide-react';
import { DOC_MARKS, docStyle, type DocColor, type DocList } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';
import { Option } from '../slides/slideControls.js';
import { SlidePopover } from '../slides/SlidePopover.js';
import { lineKind, type LineKind } from './docCommands.js';
import type { DocLine } from './docLook.js';

export const KINDS: readonly (readonly [LineKind, MessageKey, string])[] = [
  ['text', 'docs.kind.text', 'text-[13px]'],
  ['h0', 'docs.kind.h0', 'text-[19px] font-semibold'],
  ['h1', 'docs.kind.h1', 'text-[17px] font-semibold'],
  ['h2', 'docs.kind.h2', 'text-[15px] font-semibold'],
  ['h3', 'docs.kind.h3', 'text-[13px] font-semibold'],
  ['small', 'docs.kind.small', 'text-xs text-fg-muted'],
  ['quote', 'docs.kind.quote', 'text-[13px] italic'],
  ['note', 'docs.kind.note', 'text-[13px]'],
  ['code', 'docs.kind.code', 'text-[13px] font-mono'],
];
export const LISTS: readonly (readonly [DocList, typeof List, MessageKey])[] = [
  ['bullet', List, 'docs.list.bullet'],
  ['number', ListOrdered, 'docs.list.number'],
  ['check', ListChecks, 'docs.list.check'],
];
export const ALIGNMENTS = [
  ['left', AlignLeft, 'slides.edit.alignLeft'],
  ['center', AlignCenter, 'slides.edit.alignCenter'],
  ['right', AlignRight, 'slides.edit.alignRight'],
  ['justify', AlignJustify, 'slides.edit.alignJustify'],
] as const;

export function KindMenu({
  line,
  wide = false,
  button,
  side,
  onChange,
}: {
  readonly line: DocLine | null;
  readonly wide?: boolean;
  /** Instead of the name of the kind there is now. */
  readonly button?: ReactNode;
  readonly side?: 'above';
  readonly onChange: (kind: LineKind) => void;
}): JSX.Element {
  const { t } = useI18n();
  const kind = line && lineKind(line);
  const name = KINDS.find(([known]) => known === kind)?.[1] ?? 'docs.kind.item';
  return (
    <SlidePopover
      label={t('docs.kind.title')}
      testId="doc-kind-menu"
      className="min-w-[176px] !p-1.5"
      side={side}
      buttonClass={
        wide
          ? 'slide-field slide-field--button w-full'
          : `slide-tool ${button ? '' : 'slide-tool--named'}`
      }
      button={
        button ?? (
          <>
            <span className="min-w-0 flex-1 truncate text-left">{t(name)}</span>
            <ChevronDown className="h-3 w-3 shrink-0 opacity-60" strokeWidth={2} aria-hidden />
          </>
        )
      }
    >
      {(close) =>
        KINDS.map(([item, label, look]) => (
          <button
            key={item}
            type="button"
            aria-pressed={item === kind}
            onClick={() => {
              close();
              onChange(item);
            }}
            className={`flex min-h-8 w-full items-center rounded-md px-2.5 py-1 text-left hover:bg-hover-bg aria-pressed:text-accent-ink ${look}`}
          >
            {t(label)}
          </button>
        ))
      }
    </SlidePopover>
  );
}

const INKS = [
  ...['#000000', '#5F6670', '#C0392B', '#C77700', '#1F7A5C', '#1F8A8A', '#2F6FD6', '#5B4BD6'],
  ...['#8C3B2A', '#B4327A', '#E67E22', '#F1C40F', '#7FB77E', '#7FA7E6', '#B7A6F0', '#B7B7B7'],
];
const MARKERS = Object.values(DOC_MARKS);
const NONE = 'linear-gradient(135deg, transparent 46%, #d24a4a 46% 54%, transparent 54%)';

export function DocColors({
  label,
  color,
  styleId,
  marker = false,
  icon,
  onChange,
}: {
  readonly label: string;
  readonly color: DocColor | undefined;
  readonly styleId: string;
  /** Colors to put behind words rather than on them. */
  readonly marker?: boolean;
  readonly icon: ReactNode;
  /** Null for the words as the style has them. */
  readonly onChange: (color: DocColor | null) => void;
}): JSX.Element {
  const { t } = useI18n();
  const style = docStyle(styleId);
  const css = (value: DocColor): string =>
    value === 'main' ? style.main : value === 'muted' ? style.muted : value;
  const shown = color === undefined ? (marker ? NONE : style.ink) : css(color);
  return (
    <SlidePopover
      label={label}
      testId="doc-color-menu"
      className="w-[216px]"
      button={
        <span className="flex flex-col items-center gap-px">
          {icon}
          <span
            className="h-[3px] w-4 rounded-full border border-border-default"
            style={{ background: shown }}
            aria-hidden
          />
        </span>
      }
    >
      {(close) => {
        const dot = (name: string, value: DocColor): JSX.Element => (
          <button
            key={value}
            type="button"
            aria-label={name}
            title={name}
            aria-pressed={color === value}
            onClick={() => {
              close();
              onChange(value);
            }}
            className="slide-dot"
            style={{ background: css(value) }}
          />
        );
        return (
          <>
            <button
              type="button"
              onClick={() => {
                close();
                onChange(null);
              }}
              className="slide-field slide-field--button mb-3 w-full"
            >
              <span
                className="h-4 w-4 rounded-full border border-border-strong"
                style={{ background: marker ? NONE : style.ink }}
                aria-hidden
              />
              {t(marker ? 'slides.edit.without' : 'docs.color.auto')}
            </button>
            <div className="slide-dots">
              {!marker && dot(t('slides.color.main'), 'main')}
              {!marker && dot(t('slides.color.muted'), 'muted')}
              {(marker ? MARKERS : INKS).map((value) => dot(value, value))}
            </div>
          </>
        );
      }}
    </SlidePopover>
  );
}

const LEADINGS = [1, 1.15, 1.5, 1.75, 2, 2.5];
export function LeadingMenu({
  leading,
  button,
  buttonClass,
  onChange,
}: {
  readonly leading: number | undefined;
  readonly button: ReactNode;
  readonly buttonClass?: string;
  readonly onChange: (leading: number | null) => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <SlidePopover
      label={t('slides.edit.leading')}
      testId="doc-leading-menu"
      className="!p-1.5"
      button={button}
      {...(buttonClass ? { buttonClass } : {})}
    >
      {(close) =>
        [undefined, ...LEADINGS].map((value) => (
          <Option
            key={value ?? 'style'}
            label={
              value === undefined ? t('slides.typeface.style') : t('slides.edit.lines', { value })
            }
            chosen={value === leading}
            onClick={() => {
              close();
              onChange(value ?? null);
            }}
          />
        ))
      }
    </SlidePopover>
  );
}

/** The address a link leads to; an empty one takes the link away. */
export function LinkField({
  link,
  onChange,
}: {
  readonly link: string | undefined;
  readonly onChange: (link: string | null) => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <form
      className="flex items-center gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        const typed = new FormData(event.currentTarget).get('link');
        const address = typeof typed === 'string' ? typed.trim() : '';
        const whole = /^(https?:\/\/|mailto:)/i.test(address)
          ? address
          : address.includes('@')
            ? `mailto:${address}`
            : `https://${address}`;
        onChange(address === '' ? null : whole);
      }}
    >
      <Link2 className="h-4 w-4 shrink-0 text-fg-muted" strokeWidth={1.75} aria-hidden />
      <input
        name="link"
        defaultValue={link}
        maxLength={2000}
        placeholder={t('docs.link.address')}
        aria-label={t('docs.link.address')}
        onKeyDown={(event) => event.key !== 'Escape' && event.stopPropagation()}
        className="h-8 w-[230px] rounded-md bg-surface-2 px-2.5 text-[13px] text-fg-primary outline-none placeholder:text-fg-muted"
      />
      {link && (
        <button
          type="button"
          onClick={() => onChange(null)}
          className="slide-field slide-field--button"
        >
          {t('docs.link.remove')}
        </button>
      )}
      <button type="submit" className="btn-accent h-7 rounded-md px-2.5 text-xs">
        {t('docs.link.save')}
      </button>
    </form>
  );
}
