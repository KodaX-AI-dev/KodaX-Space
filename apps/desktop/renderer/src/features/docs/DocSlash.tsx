// What a slash offers: everything that can be put into a document, found by typing on. What is typed
// behind it and is none of these can be what the agent is to write.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { LexicalTypeaheadMenuPlugin, MenuOption } from '@lexical/react/LexicalTypeaheadMenuPlugin';
import { Sparkles, type LucideIcon } from 'lucide-react';
import {
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  COMMAND_PRIORITY_NORMAL,
  KEY_ESCAPE_COMMAND,
  type LexicalEditor,
  type NodeKey,
  type TextNode,
} from 'lexical';
import { useI18n } from '../../i18n/I18nProvider.js';
import {
  $insertBlocks,
  $pickedLines,
  $setKind,
  $setTone,
  $toggleList,
  lineOfKind,
} from './docCommands.js';
import {
  contentOf,
  DOC_INSERTS,
  fitsAt,
  isMeant,
  type DocInsert,
  type DocInsertItem,
  type DocSpot,
} from './docInserts.js';
import { caretRect } from './DocHere.js';

/** Puts something in where the caret is. An empty line becomes it, any other line stays. */
export function insertInto(
  editor: LexicalEditor,
  insert: Exclude<DocInsert, { what: 'panel' }>,
  series: string,
): void {
  editor.update(() => {
    if (insert.what !== 'line' && insert.what !== 'list')
      return $insertBlocks([contentOf(insert, series)]);
    const [line] = $pickedLines();
    if (!line?.isEmpty())
      $insertBlocks([
        {
          ...(insert.what === 'line'
            ? lineOfKind(insert.kind)
            : { type: 'item', list: insert.list, level: 0 }),
          runs: [],
        },
      ]);
    else if (insert.what === 'line') $setKind(insert.kind);
    else $toggleList(insert.list);
    if (insert.what === 'line' && insert.tone) $setTone(insert.tone);
  });
  editor.focus();
}

const ASK: DocInsertItem = {
  name: 'docs.here.ask',
  more: 'ai agent write xie rangai',
  insert: { what: 'panel', panel: 'ask' },
  Icon: Sparkles,
};

class InsertOption extends MenuOption {
  constructor(
    readonly name: string,
    readonly insert: DocInsert,
    readonly Icon: LucideIcon,
    /** Those with another number are set apart by a line. */
    readonly group: number,
    readonly sign?: string,
    /** What the agent is to write, typed already. */
    readonly prompt?: string,
  ) {
    super(`${group} ${name}`);
  }
}

interface Asked extends DocSpot {
  readonly typed: string;
  /** Nothing else is in the line. */
  readonly alone: boolean;
}

function optionsFor(
  asked: Asked,
  canAsk: boolean,
  t: ReturnType<typeof useI18n>['t'],
): InsertOption[] {
  const { typed, inWords, alone } = asked;
  const all = canAsk && !inWords ? [[ASK], ...DOC_INSERTS] : DOC_INSERTS;
  const found = all.flatMap((group, at) =>
    group
      .filter((item) => fitsAt(item, asked) && isMeant(item, t(item.name), typed))
      .map(({ name, insert, Icon, sign }) => new InsertOption(t(name), insert, Icon, at, sign)),
  );
  if (found.length > 0 || !canAsk || !alone || inWords) return found;
  const name = t('docs.here.askFor', { words: typed });
  return [new InsertOption(name, ASK.insert, Sparkles, 0, undefined, typed)];
}

/** Behind a letter a slash is a slash, as in "and/or" and in an address. */
const SLASH = /(?:^|[\s，。：；！？、）】」])([/／]([^\s/／]{0,16}))$/;
/** Chinese is written without spaces, so there it may also be meant for the sentence itself. */
const TIGHT = /[\u3400-\u9fff]([/／]([^\s/／]{0,16}))$/;
/** A Chinese keyboard writes the sign for a list instead, which nobody starts a line with. */
const COMMA = /^(、([^\s、]{0,16}))$/;
const PROMPT = /^([/／]([^\s/／][^/／]{0,200}))$/;
const slashIn = (text: string): RegExpExecArray | null =>
  SLASH.exec(text) ?? TIGHT.exec(text) ?? COMMA.exec(text) ?? PROMPT.exec(text);

/** Takes the slash away with all that was typed behind it. */
function $dropSlash(known: TextNode | null): void {
  known?.remove();
  // Someone who types fast is ahead of what the menu knows of.
  const selection = $getSelection();
  const node = $isRangeSelection(selection) ? selection.anchor.getNode() : null;
  if (!$isRangeSelection(selection) || !$isTextNode(node)) return;
  const rest = slashIn(node.getTextContent().slice(0, selection.anchor.offset))?.[1] ?? '';
  if (rest !== '') node.spliceText(selection.anchor.offset - rest.length, rest.length, '', true);
}

export function DocSlashMenu({
  canAsk,
  onChoose,
}: {
  /** The agent can be asked to write something right now. */
  readonly canAsk: boolean;
  /** With the slash gone. A prompt is what the agent is to write. */
  readonly onChoose: (insert: DocInsert, prompt?: string) => void;
}): JSX.Element {
  const { t } = useI18n();
  const [editor] = useLexicalComposerContext();
  const [asked, setAsked] = useState<Asked | null>(null);
  const options = useMemo(() => (asked ? optionsFor(asked, canAsk, t) : []), [asked, canAsk, t]);
  const isOpen = useRef(false);
  /** The words with the slash that Escape was pressed at, for as long as that slash is there. */
  const sentAway = useRef<NodeKey | null>(null);
  useEffect(
    () =>
      editor.registerCommand(
        KEY_ESCAPE_COMMAND,
        () => {
          const selection = $getSelection();
          if (isOpen.current && $isRangeSelection(selection))
            sentAway.current = selection.anchor.key;
          return false;
        },
        COMMAND_PRIORITY_NORMAL,
      ),
    [editor],
  );
  return (
    <LexicalTypeaheadMenuPlugin<InsertOption>
      options={options}
      onQueryChange={() => {}}
      onOpen={() => void (isOpen.current = true)}
      onClose={() => void (isOpen.current = false)}
      triggerFn={(text) => {
        // A Chinese keyboard sets syllables apart until they are characters.
        const said = editor.isComposing() ? text.replace(/(?<=[a-z])[ '’](?=[a-z])/gi, '') : text;
        const found = slashIn(said);
        const selection = $getSelection();
        const [line] = $pickedLines();
        if (!found) sentAway.current = null;
        if (!found || !line || !$isRangeSelection(selection)) return null;
        if (sentAway.current === selection.anchor.key) return null;
        const start = text.lastIndexOf(found[1]![0]!);
        const next: Asked = {
          typed: found[2]!,
          alone: line.getTextContent() === text.slice(start),
          inWords: TIGHT.test(said) || !line.getParent()?.is($getRoot()),
          behindWords: start > 0 || selection.anchor.getNode().getPreviousSibling() !== null,
        };
        if (line.getLine().type === 'code' || optionsFor(next, canAsk, t).length === 0) return null;
        setAsked((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
        return {
          ...{ leadOffset: start, matchingString: next.typed },
          replaceableString: text.slice(start),
        };
      }}
      onSelectOption={(option, typed, close) => {
        $dropSlash(typed);
        close();
        // After the slash is gone, so that the line it stood in counts as empty.
        queueMicrotask(() => onChoose(option.insert, option.prompt));
      }}
      menuRenderFn={(_, { selectedIndex, selectOptionAndCleanUp, setHighlightedIndex }) =>
        options.length > 0
          ? createPortal(
              <Offered
                options={options}
                selected={selectedIndex}
                onSelect={setHighlightedIndex}
                onChoose={selectOptionAndCleanUp}
              />,
              document.body,
            )
          : null
      }
    />
  );
}

/** As high as it gets, and as high as it has to be to open below the caret. */
const [MOST, LEAST, WIDTH, GAP] = [334, 220, 244, 8];

function Offered({
  options,
  selected,
  onSelect,
  onChoose,
}: {
  readonly options: readonly InsertOption[];
  readonly selected: number | null;
  readonly onSelect: (at: number) => void;
  readonly onChoose: (option: InsertOption) => void;
}): JSX.Element {
  const [editor] = useLexicalComposerContext();
  const box = useRef<HTMLDivElement | null>(null);
  // Never higher than the room there is, so that its end can always be got to.
  useLayoutEffect(() => {
    const node = box.current!;
    const { left } = caretRect(editor);
    node.style.left = `${Math.min(left - 10, window.innerWidth - WIDTH - GAP)}px`;
    const place = (): void => {
      const { top, bottom } = caretRect(editor);
      const [above, below] = [top - 2 * GAP, window.innerHeight - bottom - 2 * GAP];
      const isOver = below < Math.min(LEAST, node.scrollHeight) && above > below;
      node.style.top = isOver ? '' : `${bottom + GAP}px`;
      node.style.bottom = isOver ? `${window.innerHeight - top + GAP}px` : '';
      node.style.setProperty('--most', `${Math.min(MOST, isOver ? above : below)}px`);
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [editor]);
  /**
   * The list opens under a pointer that is only resting there, and the keys move it along below that
   * pointer. Neither is a choice: it counts from its first own move, or turn of the wheel.
   */
  const resting = useRef(true);
  useEffect(() => {
    const rest = (): void => void (resting.current = true);
    window.addEventListener('keydown', rest, true);
    return () => window.removeEventListener('keydown', rest, true);
  }, []);
  useEffect(() => {
    if (resting.current && selected !== null)
      options[selected]?.ref?.current?.scrollIntoView({ block: 'nearest' });
  }, [selected, options]);
  return (
    <div ref={box} className="doc-slash" data-testid="doc-slash-menu">
      <div role="listbox" className="doc-slash-list" onWheel={() => (resting.current = false)}>
        {options.map((option, at) => (
          <button
            key={option.key}
            ref={option.setRefElement}
            type="button"
            role="option"
            aria-selected={at === selected}
            data-apart={at > 0 && options[at - 1]!.group !== option.group}
            onPointerEnter={() => resting.current || onSelect(at)}
            onPointerMove={({ movementX, movementY }) => {
              if (movementX === 0 && movementY === 0) return;
              resting.current = false;
              onSelect(at);
            }}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onChoose(option)}
          >
            <option.Icon className="h-4 w-4" strokeWidth={1.75} aria-hidden />
            <span className="min-w-0 flex-1 truncate">{option.name}</span>
            {option.sign && <kbd aria-hidden>{option.sign}</kbd>}
          </button>
        ))}
      </div>
    </div>
  );
}
