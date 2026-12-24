// What stands in a document and is not typed: a chart, a picture, a rule, the contents, and a part
// that is still to be written.

import { useContext, useEffect, useState, createContext, type JSX } from 'react';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { useLexicalNodeSelection } from '@lexical/react/useLexicalNodeSelection';
import { mergeRegister } from '@lexical/utils';
import {
  $createParagraphNode,
  $getNodeByKey,
  $getSelection,
  $isElementNode,
  $isNodeSelection,
  CLICK_COMMAND,
  COMMAND_PRIORITY_LOW,
  KEY_BACKSPACE_COMMAND,
  KEY_DELETE_COMMAND,
  KEY_ENTER_COMMAND,
  type LexicalNode,
  type NodeKey,
} from 'lexical';
import { SlidersHorizontal } from 'lucide-react';
import { useI18n } from '../../i18n/I18nProvider.js';
import { DocChart, DocContents, DocPicture } from './DocView.js';
import type { DocThing } from './docLook.js';
import { useDocDrafts } from './docDrafts.js';

/** What the pieces inside the text need to know about the document around them. */
export interface DocPlace {
  readonly id: string;
  /** The part the agent is writing right now. */
  readonly writing: string | null;
  readonly onData: (block: string) => void;
  /** Another word on what a part will say. */
  readonly onAbout: (nodeKey: NodeKey, about: string) => void;
  readonly onGo: (block: string) => void;
  /** To read a footnote, or to change it. */
  readonly onFoot: (nodeKey: NodeKey, foot: string, dom: HTMLElement) => void;
}
export const DocPlaceContext = createContext<DocPlace | null>(null);

function Pending({
  nodeKey,
  block,
}: {
  readonly nodeKey: NodeKey;
  readonly block: Extract<DocThing, { type: 'pending' }>;
}): JSX.Element {
  const { t } = useI18n();
  const { id, writing, onAbout } = useContext(DocPlaceContext)!;
  const planning = useDocDrafts((state) => state.drafts[id]?.doc.planning);
  const [about, setAbout] = useState(block.about);
  useEffect(() => setAbout(block.about), [block.about]);
  if (!planning)
    return (
      <div className="doc-pending" data-now={writing === block.id}>
        {block.about || t('docs.pending')}
        {writing === block.id && <span className="doc-agent-tag">AI</span>}
      </div>
    );
  const keep = (): void => {
    if (about !== block.about) onAbout(nodeKey, about);
  };
  return (
    <textarea
      className="doc-pending doc-pending--plan"
      value={about}
      rows={1}
      maxLength={600}
      placeholder={t('docs.plan.about')}
      aria-label={t('docs.plan.about')}
      onChange={(event) => setAbout(event.target.value)}
      onBlur={keep}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.currentTarget.blur();
      }}
    />
  );
}

function Drawn({ block, nodeKey }: { block: DocThing; nodeKey: NodeKey }): JSX.Element {
  const { t } = useI18n();
  const { id, onData, onGo } = useContext(DocPlaceContext)!;
  const doc = useDocDrafts((state) => state.drafts[id]?.doc);
  switch (block.type) {
    case 'chart':
      return (
        <>
          <DocChart block={block} styleId={doc?.style ?? ''} />
          <button
            type="button"
            className="slide-tool doc-object-tool"
            title={t('slides.edit.numbers')}
            onClick={(event) => {
              event.stopPropagation();
              onData(block.id);
            }}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
            {t('slides.edit.numbers')}
          </button>
        </>
      );
    case 'image':
      return <DocPicture block={block} />;
    case 'rule':
      return <hr className="doc-rule" />;
    case 'break':
      return (
        <div className="doc-break" data-shown>
          {t('docs.insert.break')}
        </div>
      );
    case 'toc':
      return <DocContents blocks={doc?.blocks ?? []} onGo={onGo} />;
    case 'pending':
      return <Pending nodeKey={nodeKey} block={block} />;
  }
}

export function DocFoot({
  nodeKey,
  foot,
}: {
  readonly nodeKey: NodeKey;
  readonly foot: string;
}): JSX.Element {
  const { onFoot } = useContext(DocPlaceContext)!;
  return (
    <span
      role="button"
      className="doc-foot"
      title={foot}
      aria-label={foot}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => onFoot(nodeKey, foot, event.currentTarget)}
    />
  );
}

/** Press to pick, Delete to take away, Return to go on writing below. */
export function DocObject({
  nodeKey,
  block,
}: {
  readonly nodeKey: NodeKey;
  readonly block: DocThing;
}): JSX.Element {
  const [editor] = useLexicalComposerContext();
  const [picked, setPicked, clear] = useLexicalNodeSelection(nodeKey);
  useEffect(() => {
    const whenPicked =
      (act: (node: LexicalNode) => void) =>
      (event: KeyboardEvent | null): boolean => {
        const node = $getNodeByKey(nodeKey);
        if (!picked || !node || !$isNodeSelection($getSelection())) return false;
        event?.preventDefault();
        act(node);
        return true;
      };
    const remove = whenPicked((node) => {
      const near = node.getNextSibling() ?? node.getPreviousSibling();
      node.remove();
      if ($isElementNode(near)) near.selectStart();
    });
    const goOn = whenPicked((node) => {
      const line = $createParagraphNode();
      node.insertAfter(line, false);
      line.selectStart();
    });
    return mergeRegister(
      editor.registerCommand(
        CLICK_COMMAND,
        (event) => {
          const dom = editor.getElementByKey(nodeKey);
          if (!dom?.contains(event.target as Node)) return false;
          if ((event.target as HTMLElement).closest('textarea, button')) return true;
          clear();
          setPicked(true);
          return true;
        },
        COMMAND_PRIORITY_LOW,
      ),
      editor.registerCommand(KEY_BACKSPACE_COMMAND, remove, COMMAND_PRIORITY_LOW),
      editor.registerCommand(KEY_DELETE_COMMAND, remove, COMMAND_PRIORITY_LOW),
      editor.registerCommand(KEY_ENTER_COMMAND, goOn, COMMAND_PRIORITY_LOW),
    );
  }, [editor, nodeKey, picked, setPicked, clear]);
  return (
    <div className="doc-object-frame" data-picked={picked}>
      <Drawn block={block} nodeKey={nodeKey} />
    </div>
  );
}
