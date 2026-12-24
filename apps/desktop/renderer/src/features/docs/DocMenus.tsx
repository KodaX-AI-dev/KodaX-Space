// The menus in the text: what a slash offers, and the handle beside a paragraph, to press for what
// can be done with it or to drag it somewhere else.

import { useEffect, useMemo, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { LexicalTypeaheadMenuPlugin, MenuOption } from '@lexical/react/LexicalTypeaheadMenuPlugin';
import { $isTableNode } from '@lexical/table';
import { GripVertical, Plus, type LucideIcon } from 'lucide-react';
import { $isElementNode, type LexicalEditor } from 'lexical';
import { useI18n } from '../../i18n/I18nProvider.js';
import { SlideMenu, type MenuAction } from '../slides/SlideMenu.js';
import {
  $blockById,
  $changeTable,
  $copyBlock,
  $insertBlocks,
  $lastLineOf,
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

interface Edges {
  readonly id: string;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}
/** How far around a table the pointer still counts as being at it. */
const AROUND = 30;

/** With the pointer at a table: one more row below it, one more column beside it. */
export function DocTableEdges({
  sheet,
}: {
  readonly sheet: RefObject<HTMLDivElement | null>;
}): JSX.Element | null {
  const { t } = useI18n();
  const [editor] = useLexicalComposerContext();
  const [at, setAt] = useState<Edges | null>(null);
  useEffect(() => {
    const paper = sheet.current;
    if (!paper) return;
    const look = (x: number, y: number): void => {
      const table = blocksOf(editor).find((node) => {
        if (!node.classList.contains('doc-table')) return false;
        const { left, right, top, bottom } = node.getBoundingClientRect();
        return x > left && x < right + AROUND && y > top && y < bottom + AROUND;
      });
      if (!table) return setAt(null);
      const { offsetLeft: left, offsetTop: top, offsetWidth: width, offsetHeight: height } = table;
      const next = { id: table.dataset.docBlock!, left, top, width, height };
      setAt((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
    };
    const onMove = (event: globalThis.PointerEvent): void => {
      if (event.buttons === 0) look(event.clientX, event.clientY);
    };
    const onLeave = (): void => setAt(null);
    paper.addEventListener('pointermove', onMove);
    paper.addEventListener('pointerleave', onLeave);
    // What is added or taken away changes where the edges are.
    const off = editor.registerUpdateListener(() =>
      setAt((now) => {
        const table = now && blocksOf(editor).find((node) => node.dataset.docBlock === now.id);
        if (!table) return null;
        const {
          offsetLeft: left,
          offsetTop: top,
          offsetWidth: width,
          offsetHeight: height,
        } = table;
        return { ...now, left, top, width, height };
      }),
    );
    return () => {
      paper.removeEventListener('pointermove', onMove);
      paper.removeEventListener('pointerleave', onLeave);
      off();
    };
  }, [editor, sheet]);
  if (!at) return null;
  const add = (act: 'rowBelow' | 'columnRight') => () =>
    editor.update(() => {
      const table = $blockById(at.id);
      const line = $isTableNode(table) ? $lastLineOf(table) : null;
      if (!line) return;
      line.selectEnd();
      $changeTable(act);
    });
  return (
    <>
      <button
        type="button"
        className="no-ix doc-table-add"
        style={{ top: at.top + at.height + 5, left: at.left + at.width / 2 - 10 }}
        title={t('slides.edit.addRow')}
        aria-label={t('slides.edit.addRow')}
        onMouseDown={(event) => event.preventDefault()}
        onClick={add('rowBelow')}
      >
        <Plus className="h-3 w-3" strokeWidth={2.25} aria-hidden />
      </button>
      <button
        type="button"
        className="no-ix doc-table-add"
        style={{ top: at.top + at.height / 2 - 10, left: at.left + at.width + 5 }}
        title={t('slides.edit.addColumn')}
        aria-label={t('slides.edit.addColumn')}
        onMouseDown={(event) => event.preventDefault()}
        onClick={add('columnRight')}
      >
        <Plus className="h-3 w-3" strokeWidth={2.25} aria-hidden />
      </button>
    </>
  );
}
