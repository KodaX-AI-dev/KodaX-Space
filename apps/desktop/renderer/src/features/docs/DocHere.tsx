// What opens where the caret is: something to choose or to write before it stands in the text. A
// label, a date and a footnote that are there already open the same way when they are pressed.

import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { ChevronLeft, ChevronRight, Trash2 } from 'lucide-react';
import { $getNearestNodeFromDOMNode, $isTextNode, type LexicalEditor, type NodeKey } from 'lexical';
import { DOC_MARKS, MAX_DOC_FOOT, type DocBlock } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { AskField } from '../slides/SlideToolbar.js';
import { SlidePictures } from '../slides/SlidePictureMenu.js';
import { FloatingPanel } from '../slides/SlidePopover.js';
import { $changeLabel, $changeWords, $insertLabel, $insertWords, $setFoot } from './docCommands.js';
import { dateAt, fullDate, isSameDay, weeksOf, type DocDate } from './docDates.js';
import type { DocPanel } from './docInserts.js';
import { docLabels, isLabel, ownLabels, type DocLabel } from './docLabels.js';
import { $looksOf } from './docNodes.js';

/** What is there already, and is changed rather than put in. */
export type DocTouched =
  | { readonly panel: 'label'; readonly key: NodeKey; readonly label: DocLabel }
  | { readonly panel: 'date'; readonly key: NodeKey; readonly date: DocDate }
  | { readonly panel: 'foot'; readonly key: NodeKey; readonly foot: string };

export interface DocHereAt {
  readonly panel: DocPanel;
  readonly on?: DocTouched;
  /** In the window, with the desk scrolled this far. */
  readonly rect: Pick<DOMRect, 'left' | 'top' | 'bottom'>;
  readonly scrolled: number;
}

/** Where the caret stands in the window. On an empty line there are no letters to go by. */
export function caretRect(editor: LexicalEditor): DocHereAt['rect'] {
  const selection = window.getSelection();
  const root = editor.getRootElement()!;
  if (!selection?.rangeCount || !root.contains(selection.focusNode)) {
    const { left, bottom } = root.getBoundingClientRect();
    return { left, top: bottom - 24, bottom };
  }
  const range = selection.getRangeAt(0).cloneRange();
  range.collapse(false);
  const [rect] = range.getClientRects();
  if (rect && rect.height > 0) return rect;
  const { focusNode } = selection;
  const near = focusNode instanceof HTMLElement ? focusNode : focusNode!.parentElement!;
  const line = near.closest<HTMLElement>('.doc-line, .doc-object') ?? near;
  const { left, top } = line.getBoundingClientRect();
  const { paddingLeft, lineHeight } = getComputedStyle(line);
  return {
    left: left + parseFloat(paddingLeft),
    top,
    bottom: top + (parseFloat(lineHeight) || 24),
  };
}

/** A press on a label or on a date says what it is, so that another can be chosen for it. */
export function useTouched(
  editor: LexicalEditor,
  onTouch: (on: DocTouched, rect: DOMRect) => void,
): void {
  const latest = useRef(onTouch);
  latest.current = onTouch;
  useEffect(() => {
    const onClick = (event: MouseEvent): void => {
      if (event.detail !== 1 || event.metaKey || event.ctrlKey || event.shiftKey) return;
      const selection = window.getSelection();
      const words = selection?.anchorNode;
      if (!selection?.isCollapsed || !(words instanceof Text)) return;
      const touched = editor.read((): DocTouched | null => {
        const node = $getNearestNodeFromDOMNode(words);
        if (!$isTextNode(node)) return null;
        const text = node.getTextContent();
        const key = node.getKey();
        const { highlight: color } = $looksOf(node);
        if (isLabel(text, color)) return { panel: 'label', key, label: { text, color } };
        const date = dateAt(text, selection.anchorOffset);
        return date && { panel: 'date', key, date };
      });
      if (!touched) return;
      const range = new Range();
      const [start, length] =
        touched.panel === 'date'
          ? [touched.date.start, touched.date.length]
          : [0, words.data.length];
      range.setStart(words, start);
      range.setEnd(words, start + length);
      latest.current(touched, range.getBoundingClientRect());
    };
    return editor.registerRootListener((root, before) => {
      before?.removeEventListener('click', onClick);
      root?.addEventListener('click', onClick);
    });
  }, [editor]);
}

const WIDTHS: Readonly<Record<DocPanel, number>> = {
  ...{ ask: 322, image: 300, label: 272, date: 248, foot: 280 },
};
/** What takes the keyboard when it is opened to put something in. */
const FOCUS: Readonly<Partial<Record<DocPanel, string>>> = {
  ...{ ask: 'input', label: 'input', foot: 'textarea', date: '[aria-pressed="true"]' },
};

export function DocHere({
  at: { panel, on, rect, scrolled },
  desk,
  blocks,
  working,
  onAsk,
  onPicture,
  onClose,
}: {
  readonly at: DocHereAt;
  readonly desk: RefObject<HTMLDivElement | null>;
  readonly blocks: readonly DocBlock[];
  readonly working: boolean;
  readonly onAsk: (text: string) => void;
  readonly onPicture: (asset: string) => void;
  readonly onClose: () => void;
}): JSX.Element {
  const { t, effectiveLocale } = useI18n();
  const [editor] = useLexicalComposerContext();
  const field = useRef<HTMLInputElement | null>(null);
  const [top, setTop] = useState(scrolled);
  /** What has been written into it is not lost to a press elsewhere. */
  const [isWritten, setIsWritten] = useState(false);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const [area, root] = [desk.current!, editor.getRootElement()!];
    const onScroll = (): void => setTop(area.scrollTop);
    // Whoever goes on typing in the text has no use for it.
    const onType = (event: globalThis.KeyboardEvent): void => {
      if (!event.metaKey && !event.ctrlKey && !event.altKey) close.current();
    };
    area.addEventListener('scroll', onScroll, { passive: true });
    root.addEventListener('keydown', onType);
    return () => {
      area.removeEventListener('scroll', onScroll);
      root.removeEventListener('keydown', onType);
    };
  }, [desk, editor]);
  const done = (act: () => void) => {
    onClose();
    editor.update(act);
    editor.focus();
  };
  const chinese = effectiveLocale === 'zh-CN';
  const inside: Readonly<Record<DocPanel, () => ReactNode>> = {
    ask: () => (
      <AskField
        field={field}
        working={working}
        placeholder={t('docs.here.askHint')}
        onAsk={(text) => {
          onClose();
          onAsk(text);
        }}
      />
    ),
    image: () => (
      <SlidePictures
        onChoose={({ id }) => {
          onClose();
          onPicture(id);
        }}
      />
    ),
    label: () => (
      <Labels
        now={on?.panel === 'label' ? on.label : null}
        own={ownLabels(blocks, effectiveLocale)}
        onChoose={({ text, color }) =>
          done(() =>
            on?.panel === 'label' ? $changeLabel(on.key, text, color) : $insertLabel(text, color),
          )
        }
        onPlain={() =>
          on?.panel === 'label' && done(() => $changeLabel(on.key, on.label.text, null))
        }
      />
    ),
    date: () => (
      <Days
        now={on?.panel === 'date' ? on.date.day : new Date()}
        onChoose={(day) =>
          done(() =>
            on?.panel === 'date'
              ? $changeWords(on.key, on.date.start, on.date.length, on.date.write(day))
              : $insertWords(fullDate(day, chinese)),
          )
        }
      />
    ),
    foot: () => (
      <FootWrite
        now={on?.panel === 'foot' ? on.foot : ''}
        onWrite={(foot) => done(() => $setFoot(foot, on?.panel === 'foot' ? on.key : undefined))}
      />
    ),
  };
  const by = scrolled - top;
  const left = rect.left - 10;
  return (
    <FloatingPanel
      at={String(top)}
      near={() => ({
        ...{ left, right: left + WIDTHS[panel] },
        ...{ top: rect.top + by, bottom: rect.bottom + by },
      })}
      stays={isWritten}
      {...(on && on.panel !== 'foot' ? {} : { focus: FOCUS[panel] })}
      onClose={() => {
        onClose();
        if (document.activeElement?.closest('[data-testid="doc-here"]')) editor.focus();
      }}
      testId="doc-here"
      className="doc-here"
    >
      <div
        style={{ width: WIDTHS[panel] - 22 }}
        onInput={(event) => setIsWritten((event.target as HTMLInputElement).value !== '')}
      >
        {inside[panel]()}
      </div>
    </FloatingPanel>
  );
}

/** The arrows go from one button to the next, as they do in a menu. */
function goAlong(event: KeyboardEvent<HTMLElement>, down = 1): void {
  const steps: Readonly<Record<string, number>> = {
    ...{ ArrowRight: 1, ArrowLeft: -1, ArrowDown: down, ArrowUp: -down },
  };
  const step = steps[event.key];
  const all = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-along]')];
  const at = all.indexOf(event.target as HTMLElement);
  if (step === undefined || (at < 0 && event.key !== 'ArrowDown')) return;
  event.preventDefault();
  (at < 0 ? all[0] : all[at + step])?.focus();
}

const COLORS = Object.entries(DOC_MARKS).filter(([name]) => name !== 'yellow');

function Labels({
  now,
  own,
  onChoose,
  onPlain,
}: {
  readonly now: DocLabel | null;
  /** Those of this document that are not among the usual ones. */
  readonly own: readonly DocLabel[];
  readonly onChoose: (label: DocLabel) => void;
  readonly onPlain: () => void;
}): JSX.Element {
  const { t, effectiveLocale } = useI18n();
  const [text, setText] = useState('');
  const [color, setColor] = useState<string>(now?.color ?? DOC_MARKS.blue);
  const sets = [...(own.length > 0 ? [own] : []), ...docLabels(effectiveLocale)];
  return (
    <div onKeyDown={goAlong}>
      <form
        className="mb-2 flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (text.trim() !== '') onChoose({ text: text.trim(), color });
        }}
      >
        <input
          value={text}
          maxLength={12}
          placeholder={t('docs.label.own')}
          aria-label={t('docs.label.own')}
          onChange={(event) => setText(event.target.value)}
          className="h-8 min-w-0 flex-1 rounded-lg bg-surface-2 px-2.5 text-[13px] text-fg-primary outline-none placeholder:text-fg-muted"
        />
        <button
          type="submit"
          disabled={text.trim() === ''}
          className="btn-accent h-7 shrink-0 rounded-md px-2.5 text-xs disabled:opacity-40"
        >
          {t('docs.label.add')}
        </button>
      </form>
      {(text !== '' || now) && (
        <div className="mb-2.5 flex gap-1.5">
          {COLORS.map(([name, value]) => (
            <button
              key={name}
              type="button"
              aria-label={name}
              aria-pressed={value === color}
              className="doc-label-color"
              style={{ background: value }}
              onClick={() => {
                setColor(value);
                if (text === '' && now) onChoose({ ...now, color: value });
              }}
            />
          ))}
        </div>
      )}
      {sets.map((set, at) => (
        <div key={at} className="flex flex-wrap gap-1.5 py-1">
          {set.map((label) => (
            <button
              key={label.text}
              type="button"
              data-along
              aria-pressed={label.text === now?.text}
              className="doc-label"
              style={{ background: label.color }}
              onClick={() => onChoose(label)}
            >
              {label.text}
            </button>
          ))}
        </div>
      ))}
      {now && (
        <button type="button" onClick={onPlain} className="slide-tool mt-1.5 !px-2">
          {t('docs.label.plain')}
        </button>
      )}
    </div>
  );
}

export function Days({
  now,
  onChoose,
}: {
  readonly now: Date;
  readonly onChoose: (day: Date) => void;
}): JSX.Element {
  const { t, effectiveLocale } = useI18n();
  const [month, setMonth] = useState(now);
  const firstDay = effectiveLocale === 'zh-CN' ? 1 : 0;
  const days = weeksOf(month, firstDay);
  const today = new Date();
  const turn = (by: number): void =>
    setMonth(new Date(month.getFullYear(), month.getMonth() + by, 1));
  const say = (options: Intl.DateTimeFormatOptions, day: Date): string =>
    new Intl.DateTimeFormat(effectiveLocale, options).format(day);
  return (
    <div onKeyDown={(event) => goAlong(event, 7)}>
      <div className="mb-1 flex items-center">
        <button
          type="button"
          onClick={() => turn(-1)}
          aria-label={t('docs.date.before')}
          className="slide-tool"
        >
          <ChevronLeft className="h-4 w-4" strokeWidth={1.75} aria-hidden />
        </button>
        <span className="flex-1 text-center text-[13px] font-medium text-fg-primary">
          {say({ year: 'numeric', month: 'long' }, month)}
        </span>
        <button
          type="button"
          onClick={() => turn(1)}
          aria-label={t('docs.date.after')}
          className="slide-tool"
        >
          <ChevronRight className="h-4 w-4" strokeWidth={1.75} aria-hidden />
        </button>
      </div>
      <div className="doc-days">
        {days.slice(0, 7).map((day) => (
          <span key={day.getDay()}>{say({ weekday: 'narrow' }, day)}</span>
        ))}
        {days.map((day) => (
          <button
            key={day.toDateString()}
            type="button"
            data-along
            data-other={day.getMonth() !== month.getMonth()}
            data-today={isSameDay(day, today)}
            aria-pressed={isSameDay(day, now)}
            aria-label={say({ dateStyle: 'full' }, day)}
            onClick={() => onChoose(day)}
          >
            {day.getDate()}
          </button>
        ))}
      </div>
      <div className="mt-1 flex gap-1 border-t border-border-default pt-1.5">
        {([0, 1, 7] as const).map((ahead) => (
          <button
            key={ahead}
            type="button"
            className="slide-tool !px-2"
            onClick={() =>
              onChoose(new Date(today.getFullYear(), today.getMonth(), today.getDate() + ahead))
            }
          >
            {t(`docs.date.in${ahead}`)}
          </button>
        ))}
      </div>
    </div>
  );
}

function FootWrite({
  now,
  onWrite,
}: {
  readonly now: string;
  /** Empty to take it away. */
  readonly onWrite: (foot: string) => void;
}): JSX.Element {
  const { t } = useI18n();
  const [text, setText] = useState(now);
  return (
    <>
      <textarea
        value={text}
        rows={3}
        maxLength={MAX_DOC_FOOT}
        placeholder={t('docs.foot.hint')}
        aria-label={t('docs.foot.title')}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          if (text.trim() !== '') onWrite(text.trim());
        }}
        className="block w-full resize-none rounded-lg bg-surface-2 px-2.5 py-1.5 text-[13px] leading-5 text-fg-primary outline-none placeholder:text-fg-muted"
      />
      <div className="mt-2 flex items-center justify-end gap-1.5">
        {now !== '' && (
          <button type="button" onClick={() => onWrite('')} className="slide-tool mr-auto !px-2">
            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
            {t('common.delete')}
          </button>
        )}
        <button
          type="button"
          disabled={text.trim() === ''}
          onClick={() => onWrite(text.trim())}
          className="btn-accent h-7 rounded-md px-2.5 text-xs disabled:opacity-40"
        >
          {t('docs.link.save')}
        </button>
      </div>
    </>
  );
}
