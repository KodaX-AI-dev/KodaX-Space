// A document in the text editor: every block is one node at the top, with the id the agent knows
// it by. Lists are flat, as in the document itself, so a line is never more than a line. Tables are
// the editor's own; charts, pictures and the like are drawn by DocObject.

import { type JSX } from 'react';
import { $createLinkNode, $isLinkNode, LinkNode } from '@lexical/link';
import {
  $computeTableMapSkipCellCheck,
  $createTableCellNode,
  $createTableNode,
  $createTableRowNode,
  $isTableCellNode,
  $isTableNode,
  $isTableRowNode,
  TableCellHeaderStates,
  TableCellNode,
  TableNode,
  TableRowNode,
} from '@lexical/table';
import {
  $createLineBreakNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $getState,
  $isElementNode,
  $isLineBreakNode,
  $isRangeSelection,
  $isRootNode,
  $isTextNode,
  $setSelection,
  $setState,
  createState,
  DecoratorNode,
  ParagraphNode,
  type ElementNode,
  type LexicalNode,
  type NodeKey,
  type RangeSelection,
  type SerializedLexicalNode,
  type SerializedParagraphNode,
  type Spread,
  type TextNode,
} from 'lexical';
import { getStyleObjectFromCSS, getCSSFromStyleObject } from '@lexical/selection';
import {
  docCellAlign,
  docCells,
  docGrid,
  docRowCells,
  endsFoot,
  isWritten,
  MAX_DOC_COLUMNS,
  MAX_DOC_FOOT,
  plainJoins,
  sameBlock,
  tidyRuns,
  withFoot,
  type DocAlign,
  type DocBlock,
  type DocLooks,
  type DocRun,
} from '@kodax-space/space-ipc-schema';
import { DocFoot, DocObject } from './DocObject.js';
import {
  cssLooks,
  lineData,
  lineSpacing,
  lineTag,
  looksCss,
  type DocLine,
  type DocThing,
} from './docLook.js';

/** Ids made here never meet those the agent's tools count up. */
export const newBlockId = (): string =>
  `b${Array.from(crypto.getRandomValues(new Uint8Array(6)), (byte) => (byte % 36).toString(36)).join('')}x`;

type SerializedLine = Spread<{ line: DocLine; id: string }, SerializedParagraphNode>;

/** A paragraph, as far as the editor is concerned; what kind of one is ours. */
export class DocLineNode extends ParagraphNode {
  __line: DocLine;
  __id: string;

  static getType(): string {
    return 'doc-line';
  }
  static clone(node: DocLineNode): DocLineNode {
    return new DocLineNode(node.__line, node.__id, node.__key);
  }
  constructor(line: DocLine = { type: 'text' }, id: string = newBlockId(), key?: NodeKey) {
    super(key);
    this.__line = line;
    this.__id = id;
  }
  static importJSON(json: SerializedLine): DocLineNode {
    return $createDocLine(json.line, json.id).updateFromJSON(json);
  }
  exportJSON(): SerializedLine {
    return { ...super.exportJSON(), line: this.getLine(), id: this.getId() };
  }

  getLine(): DocLine {
    return this.getLatest().__line;
  }
  setLine(line: DocLine): this {
    const self = this.getWritable();
    self.__line = line;
    return self;
  }
  getId(): string {
    return this.getLatest().__id;
  }
  setId(id: string): this {
    const self = this.getWritable();
    self.__id = id;
    return self;
  }

  #dress(dom: HTMLElement): void {
    for (const [name, value] of Object.entries(lineData(this.__line)))
      if (value === undefined) dom.removeAttribute(name);
      else dom.setAttribute(name, value);
    dom.dataset.docBlock = this.__id;
    dom.style.lineHeight = lineSpacing(this.__line);
  }
  createDOM(): HTMLElement {
    const dom = document.createElement(lineTag(this.__line));
    dom.className = 'doc-line';
    this.#dress(dom);
    return dom;
  }
  updateDOM(before: this, dom: HTMLElement): boolean {
    if (lineTag(before.__line) !== lineTag(this.__line)) return true;
    if (before.__line !== this.__line || before.__id !== this.__id) this.#dress(dom);
    return false;
  }

  /** What Return makes behind this line. */
  insertNewAfter(_selection: RangeSelection, restoreSelection = true): DocLineNode {
    const line = this.getLine();
    const { align, leading } = line;
    const next: DocLine =
      line.type === 'item'
        ? (({ checked: _checked, ...rest }) => rest)(line)
        : { type: 'text', ...(align ? { align } : {}), ...(leading ? { leading } : {}) };
    const node = $createDocLine(next);
    this.insertAfter(node, restoreSelection);
    return node;
  }
  /** Backspace at the start takes away what the line is before it takes the line away. */
  collapseAtStart(): boolean {
    const line = this.getLine();
    if (line.type === 'item' && line.level > 0) this.setLine({ ...line, level: line.level - 1 });
    else if (line.type !== 'text' || line.small || line.align) this.setLine({ type: 'text' });
    else return false;
    return true;
  }
  canBeEmpty(): boolean {
    return true;
  }
}
export const $createDocLine = (line?: DocLine, id?: string): DocLineNode =>
  new DocLineNode(line, id);
export const $isDocLine = (node: LexicalNode | null | undefined): node is DocLineNode =>
  node instanceof DocLineNode;

type SerializedThing = Spread<{ block: DocThing }, SerializedLexicalNode>;

export class DocObjectNode extends DecoratorNode<JSX.Element> {
  __block: DocThing;

  static getType(): string {
    return 'doc-object';
  }
  static clone(node: DocObjectNode): DocObjectNode {
    return new DocObjectNode(node.__block, node.__key);
  }
  constructor(block: DocThing, key?: NodeKey) {
    super(key);
    this.__block = block;
  }
  static importJSON({ block }: SerializedThing): DocObjectNode {
    return new DocObjectNode(block);
  }
  exportJSON(): SerializedThing {
    return { ...super.exportJSON(), block: this.getBlock() };
  }
  getBlock(): DocThing {
    return this.getLatest().__block;
  }
  setBlock(block: DocThing): this {
    const self = this.getWritable();
    self.__block = block;
    return self;
  }
  getId(): string {
    return this.getBlock().id;
  }
  setId(id: string): this {
    return this.setBlock({ ...this.getBlock(), id });
  }
  createDOM(): HTMLElement {
    const dom = document.createElement('div');
    dom.className = 'doc-object';
    dom.dataset.docBlock = this.__block.id;
    dom.dataset.object = this.__block.type;
    return dom;
  }
  updateDOM(_before: this, dom: HTMLElement): boolean {
    dom.dataset.docBlock = this.__block.id;
    return false;
  }
  getTextContent(): string {
    return '';
  }
  isInline(): false {
    return false;
  }
  decorate(): JSX.Element {
    return <DocObject nodeKey={this.__key} block={this.__block} />;
  }
}
export const $isDocObject = (node: LexicalNode | null | undefined): node is DocObjectNode =>
  node instanceof DocObjectNode;

type SerializedFoot = Spread<{ foot: string }, SerializedLexicalNode>;

/** The number of a footnote, behind the character it belongs to. The style sheet counts them. */
export class DocFootNode extends DecoratorNode<JSX.Element> {
  __foot: string;

  static getType(): string {
    return 'doc-foot';
  }
  static clone(node: DocFootNode): DocFootNode {
    return new DocFootNode(node.__foot, node.__key);
  }
  constructor(foot: string, key?: NodeKey) {
    super(key);
    this.__foot = foot;
  }
  static importJSON({ foot }: SerializedFoot): DocFootNode {
    return new DocFootNode(foot);
  }
  exportJSON(): SerializedFoot {
    return { ...super.exportJSON(), foot: this.getFoot() };
  }
  getFoot(): string {
    return this.getLatest().__foot;
  }
  setFoot(foot: string): this {
    const self = this.getWritable();
    self.__foot = foot.slice(0, MAX_DOC_FOOT);
    return self;
  }
  createDOM(): HTMLElement {
    return document.createElement('span');
  }
  updateDOM(): false {
    return false;
  }
  getTextContent(): string {
    return '';
  }
  isInline(): true {
    return true;
  }
  /** The arrows go past it, as past a character. */
  isKeyboardSelectable(): false {
    return false;
  }
  decorate(): JSX.Element {
    return <DocFoot nodeKey={this.__key} foot={this.__foot} />;
  }
}
export const $isDocFoot = (node: LexicalNode | null | undefined): node is DocFootNode =>
  node instanceof DocFootNode;
/** It goes with the words before it; two that come to stand together become one. */
export function $keepFoot(node: DocFootNode): void {
  const before = node.getPreviousSibling();
  if ($isDocFoot(before)) before.setFoot(`${before.getFoot()}\n${node.getFoot()}`);
  if (!before || $isDocFoot(before)) node.remove();
}

/** Right before a number is behind the words too: what is typed there goes on after the number. */
export function $passFoot(): void {
  const selection = $getSelection();
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return;
  const { focus } = selection;
  const node = focus.getNode();
  let next = $isElementNode(node) ? node.getChildAtIndex(focus.offset) : null;
  if ($isTextNode(node) && focus.offset === node.getTextContentSize()) {
    const link = node.getParent();
    next = node.getNextSibling() ?? ($isLinkNode(link) ? link.getNextSibling() : null);
  }
  if ($isDocFoot(next)) next.selectNext(0, 0);
}

const tableId = createState('blockId', {
  parse: (value) => (typeof value === 'string' ? value : ''),
});
/** The id of a block at the top of the document. */
export function $blockId(node: LexicalNode): string {
  if ($isDocLine(node) || $isDocObject(node)) return node.getId();
  return $isTableNode(node) ? $getState(node, tableId) : '';
}
export function $setBlockId(node: LexicalNode, id: string): void {
  if ($isDocLine(node) || $isDocObject(node)) node.setId(id);
  else if ($isTableNode(node)) $setState(node, tableId, id);
}

// ---- words

const FORMATS = [
  ['bold', 'bold'],
  ['italic', 'italic'],
  ['underline', 'underline'],
  ['strike', 'strikethrough'],
  ['code', 'code'],
] as const;

function $textOf(text: string, looks: DocLooks): TextNode {
  const node = $createTextNode(text);
  for (const [look, format] of FORMATS) if (looks[look]) node.toggleFormat(format);
  const css = looksCss(looks);
  if (Object.keys(css).length > 0) node.setStyle(getCSSFromStyleObject(css));
  return node;
}

export function $wordsOf(runs: readonly DocRun[]): LexicalNode[] {
  return runs.flatMap((run, at): LexicalNode[] => {
    const { text, link, foot, ...looks } = run;
    const behind = foot && endsFoot(runs, at) ? [new DocFootNode(foot)] : [];
    const nodes = text
      .split('\n')
      .flatMap((part, line) => [
        ...(line > 0 ? [$createLineBreakNode()] : []),
        ...(part === '' ? [] : [$textOf(part, looks)]),
      ]);
    if (link === undefined) return [...nodes, ...behind];
    const anchor = $createLinkNode(link);
    anchor.append(...nodes);
    return [anchor, ...behind];
  });
}

export const $looksOf = (node: TextNode): DocLooks => ({
  ...(Object.fromEntries(
    FORMATS.flatMap(([look, format]) => (node.hasFormat(format) ? [[look, true]] : [])),
  ) as DocLooks),
  ...(node.getStyle() === '' ? {} : cssLooks(getStyleObjectFromCSS(node.getStyle()))),
});

export function $runsOf(element: ElementNode, more: DocLooks = {}): DocRun[] {
  let runs: DocRun[] = [];
  for (const node of element.getChildren())
    if ($isTextNode(node)) runs.push({ ...$looksOf(node), ...more, text: node.getTextContent() });
    else if ($isLineBreakNode(node)) runs.push({ ...more, text: '\n' });
    else if ($isDocFoot(node)) runs = withFoot(runs, node.getFoot());
    else if ($isLinkNode(node)) runs.push(...$runsOf(node, { ...more, link: node.getURL() }));
    else if ($isElementNode(node)) runs.push(...$runsOf(node, more));
  return tidyRuns(runs);
}

// ---- blocks

type Table = Extract<DocBlock, { type: 'table' }>;

export function $nodeOf(block: DocBlock): DocLineNode | DocObjectNode | TableNode {
  if (isWritten(block)) {
    const { id, runs, ...line } = block;
    const node = $createDocLine(line, id);
    node.append(...$wordsOf(runs));
    return node;
  }
  if (block.type !== 'table') return new DocObjectNode(block);
  const table = $createTableNode();
  $setBlockId(table, block.id);
  const joined = docCells(block);
  block.rows.forEach((words, at) => {
    const row = $createTableRowNode();
    const head = at === 0 && block.header !== false;
    docRowCells(joined, at).forEach((place) => {
      const { column, down, across } = place;
      const cell = $createTableCellNode(
        head ? TableCellHeaderStates.ROW : TableCellHeaderStates.NO_STATUS,
        across,
      ).setRowSpan(down);
      const align = docCellAlign(block, place);
      const line = $createDocLine({ type: 'text', ...(align !== 'left' ? { align } : {}) });
      line.append(...$wordsOf(words[column]!));
      row.append(cell.append(line));
    });
    table.append(row);
  });
  // The editor writes these as pixels; the table is always as wide as the text, so only the
  // proportions count.
  if (block.widths) table.setColWidths(block.widths.map((share) => Math.round(share * 1000) / 10));
  return table;
}

function $alignOf(cell: TableCellNode): DocAlign {
  const [line] = cell.getChildren();
  return ($isDocLine(line) && line.getLine().align) || 'left';
}

/** How each column is set: as its first cell below the header that stands in it alone. */
function $alignsOf(table: TableNode, across: number): DocAlign[] {
  const [map] = $computeTableMapSkipCellCheck(table, null, null);
  return Array.from({ length: across }, (_, column): DocAlign => {
    const own = [...map.slice(1), map[0]!].flatMap((row) => {
      const cell = row[column]?.cell;
      return cell && cell.getColSpan() === 1 ? [cell] : [];
    });
    const cell = own[0] ?? map[0]?.[column]?.cell;
    return cell ? $alignOf(cell) : 'left';
  });
}

function $tableOf(table: TableNode): Table {
  const rows = table.getChildren().filter($isTableRowNode);
  const cells = rows.map((row) => row.getChildren().filter($isTableCellNode));
  const grid = docGrid(
    cells.map((row) =>
      row.map((cell) => ({
        ...{ down: cell.getRowSpan(), across: cell.getColSpan(), align: $alignOf(cell) },
        runs: tidyRuns(
          cell
            .getChildren()
            .flatMap((line, at) => [
              ...(at > 0 ? [{ text: '\n' }] : []),
              ...($isElementNode(line) ? $runsOf(line) : []),
            ]),
        ),
      })),
    ),
    MAX_DOC_COLUMNS,
  );
  const across = grid.rows[0]!.length;
  const aligns = $alignsOf(table, across);
  const widths = table.getColWidths();
  const all = widths?.reduce((sum, width) => sum + width, 0) ?? 0;
  return {
    type: 'table',
    id: $blockId(table),
    rows: grid.rows,
    ...(grid.joins ? { joins: plainJoins(grid.joins, aligns) } : {}),
    ...(cells[0]?.[0]?.hasHeaderState(TableCellHeaderStates.ROW) ? {} : { header: false as const }),
    ...(widths?.length === across && all > 0
      ? { widths: widths.map((width) => Math.max(0.02, Math.round((width / all) * 1000) / 1000)) }
      : {}),
    ...(aligns.some((align) => align !== 'left') ? { aligns } : {}),
  };
}

export function $blockOf(node: LexicalNode): DocBlock | null {
  if ($isDocLine(node))
    return { ...node.getLine(), id: node.getId(), runs: $runsOf(node) } as DocBlock;
  if ($isDocObject(node)) return node.getBlock();
  return $isTableNode(node) ? $tableOf(node) : null;
}

/** The document as it stands in the editor. */
export const $docBlocks = (): DocBlock[] =>
  $getRoot()
    .getChildren()
    .flatMap((node) => $blockOf(node) ?? []);

/** The block at the top of the document that a node is in; a cell of a table is not the top. */
export function $topOf(node: LexicalNode): LexicalNode | null {
  for (let at: LexicalNode | null = node; at; at = at.getParent())
    if ($isRootNode(at.getParent())) return at;
  return null;
}

/** What a document is made of in the editor. */
export const DOC_NODES = [
  ...[DocLineNode, DocObjectNode, DocFootNode, LinkNode],
  ...[TableNode, TableRowNode, TableCellNode],
  // Every plain paragraph the editor makes by itself is a line of ours.
  { replace: ParagraphNode, with: () => $createDocLine(), withKlass: DocLineNode },
];

interface Caret {
  readonly block: string;
  /** How many characters of the block are before it. */
  readonly offset: number;
}

/** Where the caret is, in words that still hold when the block it is in is drawn anew. */
function $caretNow(): Caret | null {
  const selection = $getSelection();
  if (!$isRangeSelection(selection)) return null;
  const { focus } = selection;
  const node = focus.getNode();
  const line = $isDocLine(node) ? node : node.getParents().find($isDocLine);
  // One in a table is not worth following: the words there are a few.
  if (!line?.getParent()?.is($getRoot())) return null;
  if (focus.type === 'element') {
    const before = $isElementNode(node) ? node.getChildren().slice(0, focus.offset) : [];
    const offset = before.reduce((sum, child) => sum + child.getTextContentSize(), 0);
    return { block: line.getId(), offset };
  }
  let offset = focus.offset;
  for (const text of line.getAllTextNodes()) {
    if (text.is(node)) break;
    offset += text.getTextContentSize();
  }
  return { block: line.getId(), offset };
}
function $putCaret(line: DocLineNode, offset: number): void {
  let left = offset;
  for (const text of line.getAllTextNodes()) {
    const size = text.getTextContentSize();
    if (left <= size) return void text.select(left, left);
    left -= size;
  }
  line.selectEnd();
}

/**
 * Makes the editor show these blocks. What has not changed is left alone, and with it the place of
 * the caret; in a block that did change the caret stays behind as many characters as before.
 */
export function $showBlocks(blocks: readonly DocBlock[]): void {
  const root = $getRoot();
  const selection = $getSelection();
  const caret = $caretNow();
  // The editor cannot keep a selection on nodes that go.
  const picked = new Set(
    selection?.getNodes().flatMap((node) => {
      const top = $topOf(node);
      return top ? [$blockId(top)] : [];
    }),
  );
  const wanted = new Map(blocks.map((block) => [block.id, block]));
  const lost = [...picked].some((id) => {
    const node = root.getChildren().find((item) => $blockId(item) === id);
    const [was, next] = [node && $blockOf(node), wanted.get(id)];
    return !was || !next || !sameBlock(was, next);
  });
  if (lost) $setSelection(null);
  const known = new Map(root.getChildren().map((node) => [$blockId(node), node]));
  let last: LexicalNode | null = null;
  for (const block of blocks) {
    const was = known.get(block.id);
    const now = was && $blockOf(was);
    let node = was;
    if (!was || !now || !sameBlock(now, block)) {
      node = $nodeOf(block);
      if (was) was.replace(node);
    }
    known.delete(block.id);
    const place: LexicalNode | null = last ? last.getNextSibling() : root.getFirstChild();
    if (place !== node) {
      if (last) last.insertAfter(node!, false);
      else if (place) place.insertBefore(node!, false);
      else root.append(node!);
    }
    last = node!;
  }
  for (const node of known.values()) node.remove();
  const line =
    lost && caret ? root.getChildren().find((node) => $blockId(node) === caret.block) : null;
  if ($isDocLine(line)) $putCaret(line, caret!.offset);
}
