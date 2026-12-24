// The page someone writes on: the text editor with everything that belongs to typing. What is typed
// goes to the drafts as changes to blocks; what comes from elsewhere is shown here.

import { useEffect, useMemo, useRef, type ReactNode, type RefObject } from 'react';
import { $isLinkNode } from '@lexical/link';
import { LexicalComposer } from '@lexical/react/LexicalComposer';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { ContentEditable } from '@lexical/react/LexicalContentEditable';
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary';
import { HistoryPlugin } from '@lexical/react/LexicalHistoryPlugin';
import { RichTextPlugin } from '@lexical/react/LexicalRichTextPlugin';
import { TablePlugin } from '@lexical/react/LexicalTablePlugin';
import { $isTableNode, $isTableSelection, TableNode } from '@lexical/table';
import { mergeRegister } from '@lexical/utils';
import {
  $getNearestNodeFromDOMNode,
  $getRoot,
  $getSelection,
  $insertNodes,
  $isLineBreakNode,
  $isRangeSelection,
  $isTextNode,
  BLUR_COMMAND,
  COMMAND_PRIORITY_CRITICAL,
  COMMAND_PRIORITY_HIGH,
  COMMAND_PRIORITY_LOW,
  HISTORY_PUSH_TAG,
  INSERT_PARAGRAPH_COMMAND,
  KEY_DOWN_COMMAND,
  KEY_SPACE_COMMAND,
  KEY_TAB_COMMAND,
  PASTE_COMMAND,
  SKIP_DOM_SELECTION_TAG,
  SKIP_SCROLL_INTO_VIEW_TAG,
  type LexicalEditor,
  type RangeSelection,
} from 'lexical';
import {
  docDifference,
  docItemSign,
  docNumbers,
  type DocBlock,
  type DocContent,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { typeDoc, useDocDrafts, watchTyping } from './docDrafts.js';
import {
  $docNow,
  $lineOf,
  $pickedBlocks,
  $pickedLines,
  $setKind,
  $shiftItems,
  $toggleChecked,
  $toggleList,
  type DocNow,
  type LineKind,
} from './docCommands.js';
import { docData, docVars, type DocLine } from './docLook.js';
import {
  $blockId,
  $createDocLine,
  $docBlocks,
  $isDocLine,
  $keepFoot,
  $nodeOf,
  $passFoot,
  $setBlockId,
  $showBlocks,
  DocFootNode,
  DocLineNode,
  DOC_NODES,
  DocObjectNode,
  newBlockId,
} from './docNodes.js';
import { lightUp, writeOut } from './docMotion.js';
import { blocksFromHtml, blocksFromText } from './docPaste.js';

const SHOWN_TAG = 'doc-shown';
/** A pause in the typing after which it is stored. */
const PAUSE = 500;

/** Where what the agent writes is shown being written. */
export interface DocStage {
  readonly desk: RefObject<HTMLElement | null>;
  readonly caret: RefObject<HTMLElement | null>;
  /** Whether the desk keeps up with the agent. */
  readonly following: RefObject<boolean>;
  /** The line it was asked to write in, by id. */
  readonly lineInWork: RefObject<string | null>;
}

/** Keeps the drafts and the text editor saying the same. */
function Exchange({ id, stage }: { readonly id: string; readonly stage: DocStage }): null {
  const [editor] = useLexicalComposerContext();
  const turn = useDocDrafts((state) => state.drafts[id]?.turn);
  /** The blocks the drafts know the editor to have. */
  const told = useRef<readonly DocBlock[]>([]);
  const endWriting = useRef(() => {});

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = (): void => {
      clearTimeout(timer);
      const now = editor.getEditorState().read($docBlocks);
      const changes = docDifference(told.current, now);
      if (changes.length === 0) return;
      // Told first, because saving may come back here at once.
      told.current = now;
      typeDoc(id, changes);
    };
    // Half a word of a Chinese keyboard is nothing to store.
    const pause = (): void => {
      if (editor.isComposing()) timer = setTimeout(pause, PAUSE);
      else flush();
    };
    const off = mergeRegister(
      watchTyping(id, flush),
      editor.registerUpdateListener(({ dirtyElements, dirtyLeaves, tags }) => {
        if (tags.has(SHOWN_TAG) || (dirtyElements.size === 0 && dirtyLeaves.size === 0)) return;
        endWriting.current();
        clearTimeout(timer);
        timer = setTimeout(pause, PAUSE);
      }),
      // Whoever turns to the agent now is asking about what was just written.
      editor.registerCommand(
        BLUR_COMMAND,
        () => {
          flush();
          return false;
        },
        COMMAND_PRIORITY_LOW,
      ),
    );
    window.addEventListener('beforeunload', flush);
    return () => {
      window.removeEventListener('beforeunload', flush);
      flush();
      off();
    };
  }, [editor, id]);

  useEffect(() => {
    let active = true;
    const show = (): void => {
      if (!active) return;
      // Characters still being put together would be lost.
      if (editor.isComposing()) return void setTimeout(show, 150);
      const draft = useDocDrafts.getState().drafts[id];
      if (!draft) return;
      const { doc, arrived } = draft;
      const now = editor.getEditorState().read($docBlocks);
      // What was typed since the drafts last heard goes on top of what is to be shown.
      const typed = told.current.length > 0 ? docDifference(told.current, now) : [];
      const next = typed.length > 0 ? (typeDoc(id, typed) ?? doc) : doc;
      const root = editor.getRootElement();
      const isTyping = root?.contains(document.activeElement);
      const wasEmpty = told.current.length === 0;
      const wasMaking = told.current.some((block) => block.type === 'pending');
      endWriting.current();
      editor.update(() => $showBlocks(next.blocks), {
        tag: [
          ...[SHOWN_TAG, HISTORY_PUSH_TAG, SKIP_SCROLL_INTO_VIEW_TAG],
          // Someone who is typing to the agent meanwhile goes on typing there.
          ...(isTyping ? [] : [SKIP_DOM_SELECTION_TAG]),
        ],
        discrete: true,
      });
      // As the editor has them, which may name the same thing in another way.
      told.current = editor.getEditorState().read($docBlocks);
      const { desk, caret, following, lineInWork } = stage;
      const fresh = arrived.flatMap(
        (block) => root?.querySelector<HTMLElement>(`:scope > [data-doc-block="${block}"]`) ?? [],
      );
      if (wasEmpty) return;
      const isAsked = next.blocks.some(
        (block) => block.id === lineInWork.current && arrived.includes(block.id),
      );
      if (!wasMaking && !isAsked) lightUp(fresh);
      else if (desk.current && caret.current)
        endWriting.current = writeOut(
          fresh,
          desk.current,
          caret.current,
          () => wasMaking && following.current === true,
        );
    };
    show();
    return () => {
      active = false;
    };
  }, [editor, id, turn, stage]);
  useEffect(() => () => endWriting.current(), []);
  return null;
}

/**
 * The signs of lists, the hint on an empty line, and the id of a table, whose element is the editor's
 * own: none of them are in the text itself.
 */
function useSigns(editor: LexicalEditor): void {
  const { t } = useI18n();
  const hint = t('docs.hint');
  useEffect(() => {
    const draw = (): void => {
      const root = editor.getRootElement();
      if (!root) return;
      const { blocks, caret, tables } = editor.getEditorState().read(() => {
        const selection = $getSelection();
        const [line] = $pickedLines();
        const alone = $isRangeSelection(selection) && selection.isCollapsed();
        const empty = line?.isEmpty() && line.getLine().type === 'text' ? line.getId() : null;
        const tables = $getRoot().getChildren().filter($isTableNode);
        return {
          blocks: $docBlocks(),
          caret: alone ? empty : null,
          tables: tables.map((node) => [node.getKey(), $blockId(node)] as const),
        };
      });
      for (const [key, id] of tables) {
        const dom = editor.getElementByKey(key);
        if (dom) dom.dataset.docBlock = id;
      }
      const numbers = docNumbers(blocks);
      for (const block of blocks) {
        const dom = root.querySelector<HTMLElement>(`:scope > [data-doc-block="${block.id}"]`);
        if (!dom) continue;
        if (block.type === 'item')
          dom.dataset.sign = docItemSign(block.list, block.level, numbers.get(block.id));
        else delete dom.dataset.sign;
        if (block.id === caret) dom.dataset.hint = hint;
        else delete dom.dataset.hint;
      }
    };
    draw();
    return editor.registerUpdateListener(draw);
  }, [editor, hint]);
}

/** Two blocks with one id, as after pasting a copy, would be one block to the agent. */
function $keepIdsApart(node: DocLineNode | DocObjectNode | TableNode): void {
  if (node.getParent() !== $getRoot()) return;
  const id = $blockId(node);
  if (id === '') return $setBlockId(node, newBlockId());
  for (let at = node.getPreviousSibling(); at; at = at.getPreviousSibling())
    if ($blockId(at) === id) return $setBlockId(node, newBlockId());
}

const STARTS: readonly (readonly [RegExp, LineKind | 'bullet' | 'number' | 'check'])[] = [
  [/^#$/, 'h1'],
  [/^##$/, 'h2'],
  [/^###$/, 'h3'],
  [/^[-*]$/, 'bullet'],
  [/^1[.、]$/, 'number'],
  [/^\[ ?\]$/, 'check'],
  [/^>$/, 'quote'],
  [/^```$/, 'code'],
];

/** A sign at the start of a line and a space make the line what the sign stands for. */
function $startLine(): boolean {
  const selection = $getSelection();
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return false;
  const node = selection.anchor.getNode();
  const line = node.getParent();
  if (!$isTextNode(node) || !$isDocLine(line) || line.getFirstChild() !== node) return false;
  if (line.getLine().type !== 'text' || !line.getParent()?.is($getRoot())) return false;
  const typed = node.getTextContent().slice(0, selection.anchor.offset);
  const kind = STARTS.find(([sign]) => sign.test(typed))?.[1];
  if (!kind) return false;
  node.spliceText(0, typed.length, '', true);
  if (kind === 'bullet' || kind === 'number' || kind === 'check') $toggleList(kind);
  else $setKind(kind);
  return true;
}

/** In code Return is another line of it, and on an empty last one the way out. */
function $returnInCode(selection: RangeSelection, node: DocLineNode): void {
  const { key, offset } = selection.focus;
  const last = node.getLastChild();
  const atEnd = key === node.getKey() && offset === node.getChildrenSize();
  if (!atEnd || !$isLineBreakNode(last)) return selection.insertLineBreak();
  last.remove();
  const next = $createDocLine();
  node.insertAfter(next);
  next.select();
}

/** Return on an empty item ends the list; at the start of a heading it makes room above it. */
function $returnKey(): boolean {
  const selection = $getSelection();
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return false;
  const [node] = $pickedLines();
  if (!node) return false;
  const line = node.getLine();
  if (line.type === 'code' && !node.isEmpty()) {
    $returnInCode(selection, node);
    return true;
  }
  if (line.type === 'text' && node.getTextContent() === '```' && node.getParent()?.is($getRoot())) {
    node.clear();
    $setKind('code');
    return true;
  }
  if (node.isEmpty() && line.type !== 'text' && line.type !== 'heading') {
    if (line.type === 'item' && line.level > 0) $shiftItems(-1);
    else node.setLine({ type: 'text' });
    return true;
  }
  const first = node.getFirstDescendant();
  const atStart = selection.anchor.offset === 0 && (!first || first.is(selection.anchor.getNode()));
  if (line.type !== 'heading' || node.isEmpty() || !atStart) return false;
  node.insertBefore($createDocLine());
  return true;
}

function $pasteBlocks(blocks: readonly DocContent[]): boolean {
  const selection = $getSelection();
  const [first] = blocks;
  if (!selection || !first || $isTableSelection(selection)) return false;
  const inCell = $pickedBlocks().some($isTableNode);
  // A few words go into the line they are pasted in; inside a cell everything does.
  const lines = blocks.flatMap((block): DocLine[] => ('runs' in block ? [block as DocLine] : []));
  if (inCell && lines.length < blocks.length) return false;
  const nodes = blocks.map((block) => $nodeOf({ ...block, id: newBlockId() } as DocBlock));
  if (blocks.length === 1 && first.type === 'text' && $isDocLine(nodes[0]))
    $insertNodes(nodes[0].getChildren());
  else $insertNodes(nodes);
  return true;
}

const KINDS: Readonly<Record<string, LineKind>> = {
  ...{ Digit0: 'text', Digit1: 'h1', Digit2: 'h2', Digit3: 'h3' },
};
const LISTS = { Digit7: 'number', Digit8: 'bullet', Digit9: 'check' } as const;

function useTyping(editor: LexicalEditor, onLink: () => void): void {
  useEffect(
    () =>
      mergeRegister(
        editor.registerNodeTransform(DocLineNode, $keepIdsApart),
        editor.registerNodeTransform(DocObjectNode, $keepIdsApart),
        editor.registerNodeTransform(TableNode, $keepIdsApart),
        editor.registerNodeTransform(DocFootNode, $keepFoot),
        editor.registerCommand(INSERT_PARAGRAPH_COMMAND, $returnKey, COMMAND_PRIORITY_HIGH),
        editor.registerCommand(
          KEY_SPACE_COMMAND,
          (event) => {
            if (editor.isComposing() || !$startLine()) return false;
            event.preventDefault();
            return true;
          },
          COMMAND_PRIORITY_HIGH,
        ),
        editor.registerCommand(
          KEY_TAB_COMMAND,
          (event) => {
            const lines = $pickedLines();
            const selection = $getSelection();
            if (lines[0]?.getLine().type === 'code' && $isRangeSelection(selection)) {
              event.preventDefault();
              if (!event.shiftKey) selection.insertText('  ');
              return true;
            }
            if (!lines.some((node) => node.getLine().type === 'item')) return false;
            event.preventDefault();
            $shiftItems(event.shiftKey ? -1 : 1);
            return true;
          },
          COMMAND_PRIORITY_LOW,
        ),
        editor.registerCommand(
          KEY_DOWN_COMMAND,
          (event) => {
            if (!(event.metaKey || event.ctrlKey)) {
              if (event.key.length === 1 || event.key === 'Enter' || event.key === 'Process')
                $passFoot();
              return false;
            }
            const { code, altKey, shiftKey } = event;
            if (altKey && KINDS[code]) $setKind(KINDS[code]);
            else if (shiftKey && code in LISTS) $toggleList(LISTS[code as keyof typeof LISTS]);
            else if (!altKey && !shiftKey && code === 'KeyK') onLink();
            else return false;
            event.preventDefault();
            return true;
          },
          COMMAND_PRIORITY_HIGH,
        ),
        editor.registerCommand(
          PASTE_COMMAND,
          (event) => {
            const data = event instanceof ClipboardEvent ? event.clipboardData : null;
            // What was copied in a document comes back exactly as it was.
            if (!data || data.types.includes('application/x-lexical-editor')) return false;
            if ([...data.files].some((file) => file.type.startsWith('image/'))) return false;
            const selection = $getSelection();
            if ($pickedLines()[0]?.getLine().type === 'code' && $isRangeSelection(selection)) {
              event.preventDefault();
              selection.insertRawText(data.getData('text/plain'));
              return true;
            }
            const html = data.getData('text/html');
            const blocks = html ? blocksFromHtml(html) : [];
            const pasted = blocks.length > 0 ? blocks : blocksFromText(data.getData('text/plain'));
            if (!$pasteBlocks(pasted)) return false;
            event.preventDefault();
            return true;
          },
          COMMAND_PRIORITY_CRITICAL,
        ),
      ),
    [editor, onLink],
  );
}

/**
 * The sign of a line in a checklist is its box; a link opens with the Command key held; the third
 * press marks the paragraph and, unlike the browser, not the start of what is below it as well.
 */
function useClicks(editor: LexicalEditor): void {
  useEffect(() => {
    const onClick = (event: MouseEvent): void => {
      const target = event.target as HTMLElement;
      const line = target.closest<HTMLElement>('[data-list="check"]');
      const anchor = target.closest('a');
      if (anchor && (event.metaKey || event.ctrlKey))
        editor.getEditorState().read(() => {
          const node = $getNearestNodeFromDOMNode(anchor);
          const link = $isLinkNode(node) ? node : node?.getParent();
          if ($isLinkNode(link) && /^https?:/i.test(link.getURL())) window.open(link.getURL());
        });
      if (anchor) event.preventDefault();
      if (!line || event.clientX > line.getBoundingClientRect().left + boxOf(line)) return;
      event.preventDefault();
      editor.update(() => {
        const node = $getNearestNodeFromDOMNode(line);
        if ($isDocLine(node)) $toggleChecked(node);
      });
    };
    const onMouseDown = (event: MouseEvent): void => {
      if (event.detail !== 3 || event.button !== 0) return;
      editor.update(() => {
        const node = $getNearestNodeFromDOMNode(event.target as HTMLElement);
        const line = node && $lineOf(node);
        if (!line) return;
        event.preventDefault();
        line.select(0, line.getChildrenSize());
      });
    };
    return editor.registerRootListener((root, before) => {
      before?.removeEventListener('click', onClick);
      before?.removeEventListener('mousedown', onMouseDown);
      root?.addEventListener('click', onClick);
      root?.addEventListener('mousedown', onMouseDown);
    });
  }, [editor]);
}
const boxOf = (line: HTMLElement): number => parseFloat(getComputedStyle(line).paddingLeft);

function Typing({
  onNow,
  onLink,
}: {
  readonly onNow: (now: DocNow | null) => void;
  readonly onLink: () => void;
}): null {
  const [editor] = useLexicalComposerContext();
  useSigns(editor);
  useTyping(editor, onLink);
  useClicks(editor);
  const report = useRef(onNow);
  report.current = onNow;
  useEffect(() => {
    let last = '';
    return editor.registerUpdateListener(({ editorState }) => {
      const now = editorState.read($docNow);
      const said = JSON.stringify(now);
      if (said === last) return;
      last = said;
      report.current(now);
    });
  }, [editor]);
  return null;
}

/** The text editor around everything that works on it: the page, its bars and its menus. */
export function DocComposer({ children }: { readonly children: ReactNode }): JSX.Element {
  const config = useMemo(
    () => ({
      namespace: 'doc',
      nodes: [...DOC_NODES],
      theme: {
        link: 'doc-link',
        table: 'doc-table',
        tableCellSelected: 'doc-cell-picked',
        tableSelection: 'doc-table-picked',
        text: {
          ...{ bold: 'doc-bold', italic: 'doc-italic', underline: 'doc-underline' },
          ...{ strikethrough: 'doc-strike', underlineStrikethrough: 'doc-both', code: 'doc-code' },
        },
      },
      onError: (error: Error) => {
        throw error;
      },
    }),
    [],
  );
  return <LexicalComposer initialConfig={config}>{children}</LexicalComposer>;
}

/** The page itself. */
export function DocPaper({
  id,
  stage,
  onNow,
  onLink,
}: {
  readonly id: string;
  /** Stays the same for as long as the page does. */
  readonly stage: DocStage;
  /** Where the caret is and what is marked, whenever that is something else. */
  readonly onNow: (now: DocNow | null) => void;
  /** The key for a link was pressed. */
  readonly onLink: () => void;
}): JSX.Element {
  const style = useDocDrafts((state) => state.drafts[id]!.doc.style);
  const title = useDocDrafts((state) => state.drafts[id]!.doc.title);
  return (
    <>
      <RichTextPlugin
        contentEditable={
          <ContentEditable
            className="doc-body doc-body--open"
            style={docVars(style)}
            {...docData(style)}
            aria-label={title}
            data-testid="doc-body"
            spellCheck={false}
          />
        }
        placeholder={null}
        ErrorBoundary={LexicalErrorBoundary}
      />
      <HistoryPlugin />
      <TablePlugin hasCellMerge={false} hasCellBackgroundColor={false} />
      <Typing onNow={onNow} onLink={onLink} />
      {/* Last, so that everything above already listens when the document comes in. */}
      <Exchange id={id} stage={stage} />
    </>
  );
}
