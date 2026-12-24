// The menus in the text: what a slash offers, and the handle beside a paragraph, to press for what
// can be done with it or to drag it somewhere else.

import { useEffect, useMemo, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { LexicalTypeaheadMenuPlugin, MenuOption } from '@lexical/react/LexicalTypeaheadMenuPlugin';
import { GripVertical, type LucideIcon } from 'lucide-react';
import { $isElementNode, type LexicalEditor } from 'lexical';
import { useI18n } from '../../i18n/I18nProvider.js';
import { SlideMenu, type MenuAction } from '../slides/SlideMenu.js';
import {
  $blockById,
  $copyBlock,
  $insertBlocks,
  $moveBlock,
  $pickedLines,
  $removeBlock,
  $setKind,
  $toggleList,
  lineOfKind,
} from './docCommands.js';
import { contentOf, DOC_INSERTS, type DocInsert } from './docInserts.js';

/** Puts something in where the caret is. An empty line becomes it, any other line stays. */
export function insertInto(editor: LexicalEditor, insert: DocInsert, series: string): void {
  editor.update(() => {
    if (insert.what !== 'line' && insert.what !== 'list')
      return $insertBlocks([contentOf(insert, series)]);
    const [line] = $pickedLines();
    if (!line?.isEmpty())
      return $insertBlocks([
        {
          ...(insert.what === 'line'
            ? lineOfKind(insert.kind)
            : { type: 'item', list: insert.list, level: 0 }),
          runs: [],
        },
      ]);
    if (insert.what === 'line') $setKind(insert.kind);
    else $toggleList(insert.list);
  });
  editor.focus();
}

class InsertOption extends MenuOption {
  constructor(
    readonly name: string,
    readonly insert: DocInsert,
    readonly Icon: LucideIcon,
  ) {
    super(name);
  }
}

/** A Chinese keyboard writes the sign for a list instead of a slash, so both are taken. */
const SLASH = /(?:^|\s)\/([^\s/]{0,16})$|^、([^\s、]{0,16})$/;

export function DocSlashMenu({ series }: { readonly series: string }): JSX.Element {
  const { t } = useI18n();
  const [editor] = useLexicalComposerContext();
  const [query, setQuery] = useState<string | null>(null);
  const options = useMemo(() => {
    const words = (query ?? '').toLowerCase();
    return DOC_INSERTS.filter(
      ([name, more]) =>
        words === '' ||
        t(name).toLowerCase().includes(words) ||
        more.split(' ').some((word) => word.startsWith(words)),
    ).map(([name, , insert, Icon]) => new InsertOption(t(name), insert, Icon));
  }, [query, t]);
  return (
    <LexicalTypeaheadMenuPlugin<InsertOption>
      options={options}
      onQueryChange={setQuery}
      triggerFn={(text) => {
        const found = SLASH.exec(text);
        if (!found) return null;
        const words = found[1] ?? found[2] ?? '';
        return {
          leadOffset: found.index + (/^\s/.test(found[0]) ? 1 : 0),
          matchingString: words,
          replaceableString: found[0].trimStart(),
        };
      }}
      onSelectOption={(option, typed, close) => {
        typed?.remove();
        close();
        // After the slash is gone, so that the line it stood in counts as empty.
        queueMicrotask(() => insertInto(editor, option.insert, series));
      }}
      menuRenderFn={(anchor, { selectedIndex, selectOptionAndCleanUp, setHighlightedIndex }) =>
        anchor.current && options.length > 0
          ? createPortal(
              <div className="doc-slash" role="listbox" data-testid="doc-slash-menu">
                {options.map((option, at) => (
                  <button
                    key={option.key}
                    ref={option.setRefElement}
                    type="button"
                    role="option"
                    aria-selected={at === selectedIndex}
                    onPointerEnter={() => setHighlightedIndex(at)}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => selectOptionAndCleanUp(option)}
                    className="flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] text-fg-primary aria-selected:bg-hover-bg"
                  >
                    <option.Icon className="h-4 w-4 text-fg-muted" strokeWidth={1.75} aria-hidden />
                    {option.name}
                  </button>
                ))}
              </div>,
              anchor.current,
            )
          : null
      }
    />
  );
}

interface Held {
  readonly id: string;
  readonly top: number;
}

const blocksOf = (editor: LexicalEditor): HTMLElement[] =>
  [...(editor.getRootElement()?.children ?? [])].filter(
    (node): node is HTMLElement => node instanceof HTMLElement && !!node.dataset.docBlock,
  );

export function DocHandle({
  sheet,
  onAskAgent,
  onComment,
}: {
  /** The paper the blocks lie on. */
  readonly sheet: RefObject<HTMLDivElement | null>;
  /** With the block picked first. */
  readonly onAskAgent: () => void;
  readonly onComment: (block: string) => void;
}): JSX.Element | null {
  const { t } = useI18n();
  const [editor] = useLexicalComposerContext();
  const [held, setHeld] = useState<Held | null>(null);
  const [menu, setMenu] = useState<{ readonly x: number; readonly y: number } | null>(null);
  /** Where a dragged block would go: under this one, at this height; null is the top. */
  const [gap, setGap] = useState<{ readonly after: string | null; readonly top: number } | null>(
    null,
  );
  const busy = useRef(false);
  busy.current = menu !== null || gap !== null;
  useEffect(() => {
    const paper = sheet.current;
    if (!paper) return;
    const onMove = (event: globalThis.PointerEvent): void => {
      if (busy.current || event.buttons !== 0) return;
      const found = blocksOf(editor).find((node) => {
        const { top, bottom } = node.getBoundingClientRect();
        return event.clientY >= top - 3 && event.clientY <= bottom + 3;
      });
      const id = found?.dataset.docBlock;
      if (!found || !id) return setHeld(null);
      const top = found.getBoundingClientRect().top - paper.getBoundingClientRect().top;
      setHeld((now) => (now?.id === id && now.top === top ? now : { id, top }));
    };
    const onLeave = (): void => {
      if (!busy.current) setHeld(null);
    };
    paper.addEventListener('pointermove', onMove);
    paper.addEventListener('pointerleave', onLeave);
    return () => {
      paper.removeEventListener('pointermove', onMove);
      paper.removeEventListener('pointerleave', onLeave);
    };
  }, [editor, sheet]);

  if (!held) return null;
  const pick = (): void =>
    editor.update(() => {
      const node = $blockById(held.id);
      if ($isElementNode(node)) node.select(0, node.getChildrenSize());
    });
  const start = (event: PointerEvent<HTMLButtonElement>): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    const button = event.currentTarget;
    const from = event.clientY;
    button.setPointerCapture(event.pointerId);
    let target: typeof gap = null;
    const move = (next: globalThis.PointerEvent): void => {
      if (!target && Math.abs(next.clientY - from) < 4) return;
      const top = sheet.current!.getBoundingClientRect().top;
      const all = blocksOf(editor);
      const behind = all.filter((node) => {
        const box = node.getBoundingClientRect();
        return next.clientY > box.top + box.height / 2;
      });
      const last = behind.at(-1);
      target = {
        after: last?.dataset.docBlock ?? null,
        top: (last ?? all[0]!).getBoundingClientRect()[last ? 'bottom' : 'top'] - top,
      };
      setGap(target);
    };
    const end = (next: globalThis.PointerEvent): void => {
      button.removeEventListener('pointermove', move);
      button.removeEventListener('pointerup', end);
      button.removeEventListener('pointercancel', end);
      setGap(null);
      if (next.type !== 'pointerup') return;
      if (!target) return setMenu({ x: next.clientX, y: next.clientY });
      const { after } = target;
      if (after === held.id) return;
      editor.update(() => {
        const node = $blockById(held.id);
        const last = after === null ? null : $blockById(after);
        if (!node) return;
        if (last) last.insertAfter(node);
        else node.getParentOrThrow().getFirstChildOrThrow().insertBefore(node);
      });
      setHeld(null);
    };
    button.addEventListener('pointermove', move);
    button.addEventListener('pointerup', end);
    button.addEventListener('pointercancel', end);
  };
  const change = (act: (node: NonNullable<ReturnType<typeof $blockById>>) => void) => () => {
    editor.update(() => {
      const node = $blockById(held.id);
      if (node) act(node);
    });
    setHeld(null);
  };
  const actions: readonly (readonly MenuAction[])[] = [
    [
      {
        label: t('slides.edit.askAgent'),
        run: () => {
          pick();
          onAskAgent();
        },
      },
      { label: t('slides.comment.add'), run: () => onComment(held.id) },
    ],
    [
      { label: t('docs.block.copy'), run: change($copyBlock) },
      { label: t('docs.block.up'), run: change((node) => $moveBlock(node, -1)) },
      { label: t('docs.block.down'), run: change((node) => $moveBlock(node, 1)) },
    ],
    [{ label: t('common.delete'), run: change($removeBlock) }],
  ];
  return (
    <>
      <button
        type="button"
        className="no-ix doc-handle"
        style={{ top: held.top }}
        title={t('docs.block.handle')}
        aria-label={t('docs.block.handle')}
        data-testid="doc-handle"
        onPointerDown={start}
      >
        <GripVertical className="h-4 w-4" strokeWidth={1.75} aria-hidden />
      </button>
      {gap && <span className="doc-gap" style={{ top: gap.top }} aria-hidden />}
      {menu && (
        <SlideMenu
          {...menu}
          groups={actions}
          onClose={() => {
            setMenu(null);
            setHeld(null);
          }}
        />
      )}
    </>
  );
}
