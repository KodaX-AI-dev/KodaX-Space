// The document editor: a page with nothing around it but the headings at its edge and one row of tools
// at the foot. What concerns the document as a whole stands in the row of the tabs, and settings
// open on the right when they are asked for.

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { $isTableNode } from '@lexical/table';
import { mergeRegister } from '@lexical/utils';
import {
  $getNearestNodeFromDOMNode,
  CAN_REDO_COMMAND,
  CAN_UNDO_COMMAND,
  COMMAND_PRIORITY_LOW,
  type LexicalEditor,
} from 'lexical';
import {
  blockWords,
  type Doc,
  type DocBlock,
  type DocChange,
  type DocComment,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { useActivityState } from '../../shell/ActivitySpinner.js';
import { pushToast } from '../../store/toastStore.js';
import { addAsset } from '../assets/addAsset.js';
import { askAgent } from '../slides/askAgent.js';
import { isOpen } from '../slides/CommentTalk.js';
import { useDeckExpanded } from '../slides/deckExpanded.js';
import { SlideChartData } from '../slides/SlideChartData.js';
import { SlideFindCard } from '../slides/SlideFindCard.js';
import { alted, command, shifted, SlideKeys, type KeyGroups } from '../slides/SlideKeys.js';
import { SlideNotice } from '../slides/SlideNotice.js';
import { StartBar } from '../slides/StartBar.js';
import { useAskedComments } from '../slides/useAskedComments.js';
import {
  DocTableBar,
  DocToolbar,
  DocViewTools,
  DocWordsBar,
  type DocCard,
  type DocTab,
} from './DocBars.js';
import {
  $changeBlock,
  $emptyLine,
  $isBehindWords,
  $pickedLines,
  $setAbout,
  $wordsBefore,
  type DocNow,
} from './docCommands.js';
import { $topOf } from './docNodes.js';
import {
  acceptChanges,
  changeDoc,
  docSaved,
  endWriting,
  setAgentWriting,
  undoChange,
  useDocDrafts,
} from './docDrafts.js';
import { findInDoc, replaceInDoc } from './docFind.js';
import type { DocInsert, DocPanel } from './docInserts.js';
import { caretRect, DocHere, useTouched, type DocHereAt, type DocTouched } from './DocHere.js';
import { DocInspector } from './DocInspector.js';
import { drawnColumns } from './docColumns.js';
import { DocMargin, type DocCommentPlace } from './DocMargin.js';
import { DocHandle, DocTableEdges } from './DocMenus.js';
import { useDocHeader } from './docHeader.js';
import { docVars } from './docLook.js';
import { glide, smoothly, stopGliding } from './docMotion.js';
import { DocPlaceContext } from './DocObject.js';
import { DocOutline, sectionsOf } from './DocOutline.js';
import { useDocSelection, type DocPick } from './docSelection.js';
import { DocSlashMenu, insertInto } from './DocSlash.js';
import { DocComposer, DocPaper, type DocStage } from './DocSurface.js';
import { DocFeet } from './DocView.js';

const keys = (): KeyGroups => [
  [
    ['docs.kind.text', alted('0')],
    ['docs.kind.h1', alted('1')],
    ['docs.kind.h2', alted('2')],
    ['docs.kind.h3', alted('3')],
  ],
  [
    ['docs.list.number', shifted('7')],
    ['docs.list.bullet', shifted('8')],
    ['docs.list.check', shifted('9')],
    ['docs.keys.level', 'Tab'],
  ],
  [
    ['slides.edit.bold', command('B')],
    ['slides.edit.italic', command('I')],
    ['slides.edit.underline', command('U')],
    ['docs.link.title', command('K')],
  ],
  [
    ['docs.keys.insert', '/'],
    ['docs.keys.break', '⇧↵'],
    ['slides.comment.add', alted('M')],
    ['slides.find.title', command('F')],
    ['slides.edit.undo', command('Z')],
    ['slides.edit.redo', shifted('Z')],
  ],
];

/** Characters of Chinese and words of anything else, which is how both are counted. */
export const lengthOf = (doc: Doc): number =>
  doc.blocks
    .filter((block) => block.type !== 'pending')
    .reduce(
      (sum, block) =>
        sum +
        (blockWords(block).match(/[\u3400-\u9fff\uf900-\ufaff]|[A-Za-z0-9.,%'-]+/g)?.length ?? 0),
      0,
    );

function useHistory(editor: LexicalEditor): { readonly undo: boolean; readonly redo: boolean } {
  const [can, setCan] = useState({ undo: false, redo: false });
  useEffect(
    () =>
      mergeRegister(
        editor.registerCommand(
          CAN_UNDO_COMMAND,
          (undo) => {
            setCan((now) => ({ ...now, undo }));
            return false;
          },
          COMMAND_PRIORITY_LOW,
        ),
        editor.registerCommand(
          CAN_REDO_COMMAND,
          (redo) => {
            setCan((now) => ({ ...now, redo }));
            return false;
          },
          COMMAND_PRIORITY_LOW,
        ),
      ),
    [editor],
  );
  return can;
}

/** Near the line between two columns the pointer takes hold of it. */
function useColumnDrag(editor: LexicalEditor): void {
  useEffect(() => {
    const REACH = 5;
    const lineAt = (event: globalThis.PointerEvent) => {
      const cell = (event.target as HTMLElement).closest<HTMLTableCellElement>('td, th');
      if (!cell) return null;
      const { left, right } = cell.getBoundingClientRect();
      const isRight = right - event.clientX < REACH;
      if (!isRight && event.clientX - left >= REACH) return null;
      const { widths, starts } = drawnColumns(cell.closest('table')!);
      const column = starts.get(cell)! + (isRight ? cell.colSpan : 0) - 1;
      return column >= 0 && column < widths.length - 1 ? { cell, widths, column } : null;
    };
    const onMove = (event: globalThis.PointerEvent): void => {
      const root = editor.getRootElement();
      if (root && event.buttons === 0) root.toggleAttribute('data-column', lineAt(event) !== null);
    };
    const onDown = (event: globalThis.PointerEvent): void => {
      const line = event.button === 0 ? lineAt(event) : null;
      if (!line) return;
      event.preventDefault();
      event.stopPropagation();
      const { widths } = line;
      const all = widths.reduce((sum, width) => sum + width, 0);
      const [a, b] = [widths[line.column]!, widths[line.column + 1]!];
      const move = (next: globalThis.PointerEvent): void => {
        const least = all * 0.05;
        const by = Math.max(least - a, Math.min(b - least, next.clientX - event.clientX));
        const shares = widths.map((width, at) =>
          at === line.column ? a + by : at === line.column + 1 ? b - by : width,
        );
        editor.update(() => {
          const node = $getNearestNodeFromDOMNode(line.cell);
          const table = node && $topOf(node);
          if ($isTableNode(table)) table.setColWidths(shares.map((share) => (share / all) * 100));
        });
      };
      const end = (): void => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', end);
        window.removeEventListener('pointercancel', end);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', end);
      window.addEventListener('pointercancel', end);
    };
    return editor.registerRootListener((root, before) => {
      before?.removeEventListener('pointermove', onMove);
      before?.removeEventListener('pointerdown', onDown, true);
      root?.addEventListener('pointermove', onMove);
      root?.addEventListener('pointerdown', onDown, true);
    });
  }, [editor]);
}

/** The heading over what stands at the top of the desk. */
function useHeadingInView(
  editor: LexicalEditor,
  desk: RefObject<HTMLDivElement | null>,
  doc: Doc,
  /** The heading that was gone to. It counts until someone moves the page, also where it cannot
      come to the top because the document ends below it. */
  goneTo: RefObject<string | null>,
): string | null {
  const [current, setCurrent] = useState<string | null>(null);
  useEffect(() => {
    const node = desk.current;
    if (!node) return;
    const look = (): void => {
      if (goneTo.current) return setCurrent(goneTo.current);
      const root = editor.getRootElement();
      const line = node.getBoundingClientRect().top + 140;
      const passed = [...(root?.querySelectorAll<HTMLElement>('[data-line="heading"]') ?? [])];
      const last = passed.filter((heading) => heading.getBoundingClientRect().top < line).at(-1);
      setCurrent((last ?? passed[0])?.dataset.docBlock ?? null);
    };
    look();
    node.addEventListener('scroll', look, { passive: true });
    return () => node.removeEventListener('scroll', look);
  }, [editor, desk, doc, goneTo]);
  return current;
}

/** Words are only settled on once the button is up; until then the bar would chase the pointer. */
function useSettled(desk: RefObject<HTMLDivElement | null>): boolean {
  const [settled, setSettled] = useState(true);
  useEffect(() => {
    const down = (event: globalThis.PointerEvent): void => {
      if (desk.current?.contains(event.target as Node)) setSettled(false);
    };
    const up = (): void => setSettled(true);
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
    };
  }, [desk]);
  return settled;
}

/** The room for a card beside the text: how wide it can be, and how far the text moves for it. */
interface Beside {
  readonly width: number;
  readonly shift: number;
}
const CARD = { least: 190, most: 300, gap: 10, edge: 10 } as const;
/** What stays at the left of the text at the least; its handles step aside meanwhile. */
const LEFT = 20;

function useBeside(
  desk: RefObject<HTMLDivElement | null>,
  sheet: RefObject<HTMLDivElement | null>,
): Beside | null {
  const [beside, setBeside] = useState<Beside | null>(null);
  useLayoutEffect(() => {
    const [area, paper] = [desk.current!, sheet.current!];
    const measure = (): void => {
      const side = parseFloat(getComputedStyle(paper).paddingRight);
      const free = (area.clientWidth - paper.clientWidth) / 2 + side;
      const most = Math.max(0, free - LEFT);
      const width = Math.floor(Math.min(CARD.most, free + most - CARD.gap - CARD.edge));
      const shift = Math.max(0, width + CARD.gap + CARD.edge - free);
      setBeside((now) =>
        width < CARD.least
          ? null
          : now?.width === width && now.shift === shift
            ? now
            : { width, shift },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    observer.observe(paper);
    return () => observer.disconnect();
  }, [desk, sheet]);
  return beside;
}

/** While someone types there is only the text; the first move of the pointer brings back the rest. */
function useQuiet(editor: LexicalEditor, frame: RefObject<HTMLDivElement | null>): void {
  useEffect(() => {
    const node = frame.current;
    if (!node) return;
    const quiet = (): void => void (node.dataset.quiet = 'true');
    const wake = (): void => void delete node.dataset.quiet;
    const off = editor.registerRootListener((root, before) => {
      before?.removeEventListener('beforeinput', quiet);
      root?.addEventListener('beforeinput', quiet);
    });
    node.addEventListener('pointermove', wake);
    node.addEventListener('focusout', wake);
    return () => {
      off();
      node.removeEventListener('pointermove', wake);
      node.removeEventListener('focusout', wake);
    };
  }, [editor, frame]);
}

interface DocEditorProps {
  readonly id: string;
  readonly sessionId: string;
}
export const DocEditor = (props: DocEditorProps): JSX.Element => (
  <DocComposer>
    <Editor {...props} />
  </DocComposer>
);

function Editor({ id, sessionId }: DocEditorProps): JSX.Element {
  const { t } = useI18n();
  const [editor] = useLexicalComposerContext();
  const { doc, version, changed } = useDocDrafts((state) => state.drafts[id]!);
  const { isStreaming } = useActivityState();
  const expanded = useDeckExpanded((state) => state.expanded);
  const asked = useAskedComments(isStreaming);
  const can = useHistory(editor);
  const [now, setNow] = useState<DocNow | null>(null);
  const [linking, setLinking] = useState(false);
  const [placing, setPlacing] = useState<DocCommentPlace | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  const [data, setData] = useState<string | null>(null);
  const [card, setCard] = useState<DocCard | null>(null);
  const [zoom, setZoom] = useState(1);
  const [tab, setTab] = useState<DocTab | null>(null);
  const [asking, setAsking] = useState(false);
  const [here, setHere] = useState<DocHereAt | null>(null);
  /** The line the agent was asked to write in. */
  const [lineInWork, setLineInWork] = useState<string | null>(null);
  const root = useRef<HTMLDivElement | null>(null);
  const desk = useRef<HTMLDivElement | null>(null);
  const sheet = useRef<HTMLDivElement | null>(null);
  const askField = useRef<HTMLInputElement | null>(null);
  const caret = useRef<HTMLSpanElement | null>(null);
  const header = useDocHeader((state) => state.slot);
  const settled = useSettled(desk);
  const beside = useBeside(desk, sheet);
  useQuiet(editor, root);
  useColumnDrag(editor);
  const goneTo = useRef<string | null>(null);
  const heading = useHeadingInView(editor, desk, doc, goneTo);

  const pending = doc.blocks.filter((block) => block.type === 'pending');
  const making = isStreaming && !doc.planning && pending.length > 0;
  const writing = making ? pending[0]!.id : null;

  useEffect(() => setAgentWriting(id, isStreaming), [id, isStreaming]);
  // The composer and the agent know which document is open and what is marked in it.
  useEffect(() => {
    useDocSelection.setState({
      view: {
        ...{ sessionId, artifactId: id, version },
        ...(doc.planning ? { planning: true as const } : {}),
      },
    });
  }, [sessionId, id, version, doc.planning]);
  useEffect(
    () => () => {
      endWriting(id);
      useDocSelection.setState({ view: null, picked: null });
    },
    [id],
  );

  const report = useCallback((next: DocNow | null) => {
    setNow(next);
    if (next?.mode === 'words') setPlacing(null);
    else setLinking(false);
    const words = next?.words.trim() ?? '';
    useDocSelection.setState({
      picked:
        next &&
        (next.mode === 'thing' || ((next.mode === 'words' || next.mode === 'cells') && words))
          ? { blocks: next.blocks, words }
          : null,
    });
  }, []);
  const startLink = useCallback(() => setLinking(true), []);

  const change = (changes: readonly DocChange[]): Doc | null => changeDoc(id, changes);
  const find = useCallback(
    (query: string, exact: boolean) => findInDoc(doc.blocks, query, exact),
    [doc.blocks],
  );
  const domOf = useCallback(
    (block: string): HTMLElement | null =>
      editor.getRootElement()?.querySelector<HTMLElement>(`:scope > [data-doc-block="${block}"]`) ??
      null,
    [editor],
  );
  const goTo = useCallback(
    (block: string, where: 'start' | 'center' = 'start') => {
      const [node, area] = [domOf(block), desk.current];
      if (!node || !area) return;
      const top = node.getBoundingClientRect().top - area.getBoundingClientRect().top;
      glide(area, area.scrollTop + top - (where === 'start' ? 48 : area.clientHeight * 0.36));
    },
    [domOf],
  );

  // ---- watching the agent write

  const [following, setFollowing] = useState(true);
  const isFollowing = useRef(following);
  isFollowing.current = following;
  const lineNow = useRef(lineInWork);
  lineNow.current = lineInWork;
  const stage = useMemo<DocStage>(
    () => ({ desk, caret, following: isFollowing, lineInWork: lineNow }),
    [],
  );
  const nowWriting = useRef(writing);
  nowWriting.current = writing;
  const wasMaking = useRef(making);
  useEffect(() => {
    if (making && !wasMaking.current) setFollowing(true);
    if (!making && wasMaking.current && pending.length === 0)
      pushToast(t('docs.made', { count: lengthOf(doc) }), 'success', 5000);
    wasMaking.current = making;
  }, [making, pending.length, doc, t]);
  // From there on the caret of the agent takes the desk along.
  useEffect(() => {
    if (making && following && nowWriting.current) goTo(nowWriting.current, 'center');
  }, [making, following, goTo]);
  const stopFollowing = (): void => {
    if (desk.current) stopGliding(desk.current);
    goneTo.current = null;
    if (making) setFollowing(false);
  };
  const awaited = useRef(false);
  const ask = (text: string): void => {
    awaited.current = true;
    askAgent(text);
  };
  // The answer lands in the conversation, which is out of sight then.
  useEffect(() => {
    if (isStreaming || !awaited.current) return;
    awaited.current = false;
    const { expanded: wide, setExpanded } = useDeckExpanded.getState();
    if (wide)
      pushToast(t('slides.edit.answered'), 'success', 7000, {
        label: t('slides.edit.seeAnswer'),
        run: () => setExpanded(false),
      });
  }, [isStreaming, t]);
  useEffect(() => {
    if (asking) askField.current?.focus();
  }, [asking]);
  const askHere = (): void => {
    if (expanded) setAsking(true);
    else window.dispatchEvent(new Event('kodax-space.focus-textarea'));
  };

  // ---- comments

  const startComment = (block?: string): void => {
    const on = block ?? now?.blocks[0] ?? heading ?? doc.blocks[0]!.id;
    const words = block === undefined && now?.mode === 'words' ? now.words.trim() : '';
    // Words over several blocks belong to the first of them.
    setShown(null);
    setPlacing({ block: on, quote: words.split('\n')[0]!.slice(0, 400) });
  };
  const waiting = (doc.comments ?? []).filter(
    (comment) => isOpen(comment) && !asked.has(comment.id),
  );
  const sendComments = (sent: readonly DocComment[]): void => {
    useDocSelection.setState({ picked: null });
    const lines = sent.map(({ quote, block, thread }, at) => {
      const on = quote || blockWords(doc.blocks.find((item) => item.id === block)!).slice(0, 60);
      const said = thread.filter((item) => item.by === 'user').at(-1)!.text;
      return `${at + 1}. ${t('docs.comment.on', { words: on })}: ${said}`;
    });
    asked.add(sent.map((comment) => comment.id));
    void docSaved(id).then(() => askAgent([t('docs.comment.ask'), ...lines].join('\n')));
  };
  /** Changes a comment, and hands it over when it is to be answered now. */
  const say = (changes: readonly DocChange[], comment: string | null, send: boolean): void => {
    const next = changes.length > 0 ? change(changes) : doc;
    const said =
      comment === null
        ? next?.comments?.at(-1)
        : next?.comments?.find((item) => item.id === comment);
    if (!said || !send) return;
    sendComments([said]);
    setShown(said.id);
  };

  // ---- what the agent has changed

  const changes = Object.keys(changed);
  const nextChange = (): void => {
    const order = doc.blocks.map((block) => block.id).filter((block) => block in changed);
    const at = shown ? order.indexOf(shown) : -1;
    const next = order[(at + 1) % order.length];
    if (!next) return;
    goTo(next, 'center');
    // Once it is in view, so that the card opens where the change is.
    setTimeout(() => setShown(next), 460);
  };

  // ---- at the caret

  const openHere = useCallback(
    (panel: DocPanel, on?: DocTouched, at?: DOMRect): void => {
      // The slash that opened it has to be off the page before the caret is measured.
      if (!at) editor.read(() => {});
      const { left, top, bottom } = at ?? caretRect(editor);
      const scrolled = desk.current?.scrollTop ?? 0;
      setHere({ panel, ...(on ? { on } : {}), rect: { left, top, bottom }, scrolled });
    },
    [editor],
  );
  useTouched(editor, (on, rect) => {
    if (!doc.planning) openHere(on.panel, on, rect);
  });
  /** The words go to the agent with the line they are for, which shows that it is being written. */
  const writeHere = (text: string): void => {
    editor.update(() => void $emptyLine(), { discrete: true });
    const picked = editor.read((): DocPick => {
      const line = $pickedLines()[0]!;
      return { here: true, blocks: [line.getId()], words: $wordsBefore(line).slice(0, 60) };
    });
    setLineInWork(picked.blocks[0]!);
    void docSaved(id).then(() => {
      useDocSelection.setState({ picked });
      ask(text);
    });
  };
  const wasStreaming = useRef(isStreaming);
  useEffect(() => {
    // It was for that one message only.
    if (isStreaming && useDocSelection.getState().picked?.here)
      useDocSelection.setState({ picked: null });
    if (!isStreaming && wasStreaming.current) setLineInWork(null);
    wasStreaming.current = isStreaming;
  }, [isStreaming]);
  useEffect(() => {
    if (!lineInWork) return;
    const draw = (): void => {
      const dom = domOf(lineInWork);
      if (dom?.textContent?.trim() === '') dom.dataset.awaited = t('docs.here.writing');
      else delete dom?.dataset.awaited;
    };
    draw();
    const off = editor.registerUpdateListener(draw);
    return () => {
      off();
      delete domOf(lineInWork)?.dataset.awaited;
    };
  }, [lineInWork, editor, domOf, t]);

  const place = useMemo(
    () => ({
      ...{ id, writing },
      onData: setData,
      onAbout: (nodeKey: string, about: string) => editor.update(() => $setAbout(nodeKey, about)),
      onGo: (block: string) => goTo(block),
      onFoot: (key: string, foot: string, dom: HTMLElement) =>
        openHere('foot', { panel: 'foot', key, foot }, dom.getBoundingClientRect()),
    }),
    [id, writing, editor, goTo, openHere],
  );
  const insert = (what: DocInsert, prompt?: string): void => {
    if (what.what !== 'panel') return insertInto(editor, what, t('slides.edit.newSeries'));
    if (prompt) return writeHere(prompt);
    if (what.panel === 'foot' && !editor.read($isBehindWords))
      return pushToast(t('docs.foot.where'), 'info', 4000);
    openHere(what.panel);
  };
  /** From the list below the text to the number in it. */
  const goToFoot = (at: number): void => {
    const dom = editor.getRootElement()?.querySelectorAll<HTMLElement>('.doc-foot')[at];
    const block = dom?.closest<HTMLElement>('.doc-body > [data-doc-block]')?.dataset.docBlock;
    if (!dom || !block) return;
    goTo(block, 'center');
    setTimeout(() => dom.click(), 460);
  };
  const closeCard = (): void => {
    setCard(null);
    editor.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    goneTo.current = null;
    const held = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    if (held && !event.shiftKey && key === 'f') setCard('find');
    // With Option held, a Mac makes another letter of it.
    else if (held && event.altKey && event.code === 'KeyM') startComment();
    else if (held && key === '/') setCard('keys');
    else if (held && (key === '=' || key === '+')) setZoom(Math.min(2, zoom + 0.1));
    else if (held && key === '-') setZoom(Math.max(0.5, zoom - 0.1));
    else if (held && key === '0' && !event.altKey) setZoom(1);
    else return;
    event.preventDefault();
    // Beside the conversation some of these mean something there too.
    event.stopPropagation();
  };

  /** Where looking for words begins: at the caret, or at what is in view. */
  const from = now?.blocks[0] ?? heading;
  const chart = data ? doc.blocks.find((block) => block.id === data) : undefined;
  /** A card stands beside the text, which has moved over for it. */
  const isAside = placing !== null || shown !== null;
  const wordsBar = now?.mode === 'words' && settled && !placing && card !== 'find';
  const sections = sectionsOf(doc);
  const nameOf = (block: DocBlock): string => {
    const over = doc.blocks.find((item) => item.id === sections.get(block.id));
    return (over && blockWords(over)) || t('docs.untitled');
  };
  const planned = doc.blocks.filter((block) => block.type === 'heading' && block.level > 0).length;
  const notice = doc.planning
    ? null
    : making
      ? {
          text: t('docs.making', { heading: nameOf(pending[0]!), count: pending.length }),
          ...(following ? {} : { act: t('slides.making.follow'), run: () => setFollowing(true) }),
        }
      : !isStreaming && pending.length > 0
        ? {
            text: t('docs.left', { count: pending.length }),
            act: t('slides.making.goOn'),
            run: () => ask(t('docs.goOnAsk')),
            drop: { label: t('slides.making.enough'), run: () => change([{ op: 'finish' }]) },
          }
        : !isStreaming && waiting.length > 0
          ? {
              text: t('slides.comment.waiting', { count: waiting.length }),
              act: t('slides.comment.send'),
              run: () => sendComments(waiting),
            }
          : !isStreaming && changes.length > 0
            ? {
                text: t('docs.change.count', { count: changes.length }),
                act: t('docs.change.next'),
                run: nextChange,
                drop: { label: t('docs.change.keepAll'), run: () => acceptChanges(id) },
              }
            : null;
  return (
    <DocPlaceContext.Provider value={place}>
      <div
        ref={root}
        className="slides-frame doc-frame"
        data-inspector={tab !== null}
        data-testid="doc-view"
        data-planning={doc.planning === true || making}
        onKeyDown={onKeyDown}
      >
        <div
          className="slides-desk relative min-h-0 min-w-0 flex-1"
          data-aside={isAside && beside !== null}
        >
          <div
            ref={desk}
            className="doc-desk"
            onWheel={stopFollowing}
            onPointerDown={() => (goneTo.current = null)}
            onDragOver={(event) => {
              if (event.dataTransfer.types.includes('Files')) event.preventDefault();
            }}
            onDrop={(event) => {
              const file = [...event.dataTransfer.files].find((item) =>
                item.type.startsWith('image/'),
              );
              if (!file) return;
              event.preventDefault();
              event.stopPropagation();
              void addAsset(file).then(
                (asset) => asset && insert({ what: 'image', asset: asset.id }),
              );
            }}
          >
            <div
              ref={sheet}
              className="doc-sheet doc-sheet--open"
              style={{
                ['--doc-zoom' as string]: zoom,
                ...(isAside && beside ? { transform: `translateX(${-beside.shift}px)` } : {}),
              }}
            >
              <DocPaper id={id} stage={stage} onNow={report} onLink={startLink} />
              <div className="doc-body" style={docVars(doc.style)}>
                <DocFeet blocks={doc.blocks} onGo={goToFoot} />
              </div>
              <span ref={caret} className="doc-agent-caret" aria-hidden>
                <span className="doc-agent-tag">AI</span>
              </span>
              <DocHandle sheet={sheet} onAskAgent={askHere} onComment={startComment} />
              {!doc.planning && <DocTableEdges sheet={sheet} />}
              <DocMargin
                doc={doc}
                width={beside?.width ?? null}
                changed={changed}
                shown={shown}
                placing={placing}
                working={isStreaming}
                isAsked={asked.has}
                onShow={setShown}
                onPlaced={() => setPlacing(null)}
                onWrite={({ block, quote }, text, send) => {
                  setPlacing(null);
                  say([{ op: 'comment', block, ...(quote ? { quote } : {}), text }], null, send);
                }}
                onReply={(comment, text, send) =>
                  say(
                    text === '' ? [] : [{ op: 'reply', comment, text, by: 'user' }],
                    comment,
                    send,
                  )
                }
                onRemove={(comment) => change([{ op: 'remove_comment', comment }])}
                onKeep={(block) => acceptChanges(id, block)}
                onUndo={(block) => undoChange(id, block)}
              />
            </div>
          </div>
          <DocOutline
            doc={doc}
            current={heading}
            writing={writing}
            changed={changes}
            onGo={(block) => {
              stopFollowing();
              goneTo.current = block;
              goTo(block);
            }}
          />
          {header &&
            !doc.planning &&
            createPortal(
              <DocViewTools
                zoom={zoom}
                words={lengthOf(doc)}
                tab={tab}
                onZoom={setZoom}
                onTab={(next) => smoothly(() => setTab(next))}
                onCard={setCard}
              />,
              header,
            )}
          {doc.planning && !wordsBar && (
            <StartBar
              text={t('docs.plan.look', { count: planned })}
              label={t('docs.plan.start')}
              working={isStreaming}
              onStart={() => {
                if (change([{ op: 'start' }]))
                  void docSaved(id).then(() => ask(t('docs.plan.startAsk')));
              }}
            />
          )}
          {notice && !wordsBar && <SlideNotice {...notice} busy={making} />}
          {wordsBar && (
            <DocWordsBar
              now={now}
              styleId={doc.style}
              scroller={desk}
              linking={linking}
              onLinking={setLinking}
              onAskAgent={askHere}
              onComment={() => startComment()}
              onFoot={() => openHere('foot')}
            />
          )}
          {now?.table && !wordsBar && settled && !placing && card === null && (
            <DocTableBar now={now} scroller={desk} />
          )}
          {!doc.planning && !making && (
            <DocToolbar
              canUndo={can.undo}
              canRedo={can.redo}
              onInsert={insert}
              onComment={() => startComment()}
              now={now}
              ask={{
                field: askField,
                working: isStreaming,
                onAsk: ask,
                placeholder: t(now?.mode === 'words' ? 'docs.ask.words' : 'docs.ask.whole'),
                asking,
                onAsking: setAsking,
              }}
            />
          )}
          <DocSlashMenu canAsk={!doc.planning && !isStreaming} onChoose={insert} />
          {here && (
            <DocHere
              key={`${here.panel} ${here.on?.key} ${here.rect.left} ${here.rect.top}`}
              at={here}
              desk={desk}
              blocks={doc.blocks}
              working={isStreaming}
              onAsk={writeHere}
              onPicture={(asset) => insert({ what: 'image', asset })}
              onClose={() => setHere(null)}
            />
          )}
          {card === 'find' && (
            <SlideFindCard
              within='[data-testid="doc-body"]'
              hint={t('docs.find.hint')}
              drawn={doc.blocks}
              find={find}
              isAhead={(hit) => hit.at >= doc.blocks.findIndex(({ id: block }) => block === from)}
              onShow={(hit) => goTo(hit.block, 'center')}
              onReplace={(hits, length, by) => change(replaceInDoc(doc.blocks, hits, length, by))}
              onClose={closeCard}
            />
          )}
          {card === 'keys' && <SlideKeys groups={keys()} onClose={closeCard} />}
          {chart?.type === 'chart' && (
            <SlideChartData
              key={chart.id}
              pageId="doc"
              element={{ ...chart, x: 0, y: 0, w: 1, h: 1 }}
              name={chart.caption ?? t('slides.kind.chart')}
              near={() => domOf(chart.id)!.getBoundingClientRect()}
              onChange={([next]) => {
                if (next?.op !== 'chart') return;
                const { categories = chart.categories, series = chart.series } = next;
                editor.update(() =>
                  $changeBlock(chart.id, (block) => ({
                    ...(block as typeof chart),
                    categories,
                    series,
                  })),
                );
              }}
              onClose={() => setData(null)}
            />
          )}
        </div>
        {tab && (
          <DocInspector
            doc={doc}
            now={now}
            tab={tab}
            onTab={(next) => (next && tab ? setTab(next) : smoothly(() => setTab(next)))}
            onStyle={(style) => smoothly(() => change([{ op: 'style', style }]))}
            onHeader={(header) => change([{ op: 'header', header }])}
            onData={setData}
          />
        )}
      </div>
    </DocPlaceContext.Provider>
  );
}
