// What the bars, the menus and the keys do to the document in the text editor. Everything here runs
// inside an editor update, which is what the dollar signs say.

import { $isLinkNode, $toggleLink } from '@lexical/link';
import { $getSelectionStyleValueForProperty, $patchStyleText } from '@lexical/selection';
import {
  $computeTableMapSkipCellCheck,
  $deleteTableColumnAtSelection,
  $deleteTableRowAtSelection,
  $getTableCellNodeFromLexicalNode,
  $getTableNodeFromLexicalNodeOrThrow,
  $insertTableColumnAtSelection,
  $insertTableRowAtSelection,
  $isTableCellNode,
  $isTableNode,
  $isTableRowNode,
  $isTableSelection,
  $mergeCells,
  $unmergeCellNode,
  TableCellHeaderStates,
  type TableCellNode,
  type TableNode,
} from '@lexical/table';
import {
  $createNodeSelection,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $insertNodes,
  $isElementNode,
  $isNodeSelection,
  $isRangeSelection,
  $isTextNode,
  $setSelection,
  type LexicalNode,
  type NodeKey,
  type RangeSelection,
} from 'lexical';
import type {
  DocAlign,
  DocBlock,
  DocList,
  DocLooks,
  SlideTypeface,
} from '@kodax-space/space-ipc-schema';
import { cssLooks, wordStyles, type DocLine } from './docLook.js';
import {
  $blockId,
  $blockOf,
  $createDocLine,
  $isDocFoot,
  $isDocLine,
  $isDocObject,
  $nodeOf,
  $topOf,
  $wordsOf,
  DocFootNode,
  newBlockId,
  type DocLineNode,
} from './docNodes.js';

export const $lineOf = (node: LexicalNode): DocLineNode | null => {
  for (let at: LexicalNode | null = node; at; at = at.getParent()) if ($isDocLine(at)) return at;
  return null;
};

/** The lines the caret or the marked words are in, those of picked cells included. */
export function $pickedLines(): DocLineNode[] {
  const selection = $getSelection();
  if (!selection) return [];
  const nodes = $isRangeSelection(selection)
    ? [selection.anchor.getNode(), ...selection.getNodes(), selection.focus.getNode()]
    : selection.getNodes();
  const lines = new Set(nodes.flatMap((node) => $lineOf(node) ?? []));
  // In the order they stand, whichever way they were marked.
  return [...lines].sort((a, b) => (a.isBefore(b) ? -1 : 1));
}

/** The blocks at the top that are marked, picked, or hold the caret. */
export function $pickedBlocks(): LexicalNode[] {
  const selection = $getSelection();
  if (!selection) return [];
  const nodes = $isRangeSelection(selection)
    ? [selection.anchor.getNode(), ...selection.getNodes(), selection.focus.getNode()]
    : selection.getNodes();
  return [...new Set(nodes.flatMap((node) => $topOf(node) ?? []))];
}

const $setLines = (change: (line: DocLine) => DocLine): void => {
  for (const node of $pickedLines()) node.setLine(change(node.getLine()));
};

/** What stays when a line becomes another kind of line. */
const setting = ({ align, leading }: DocLine): Pick<DocLine, 'align' | 'leading'> => ({
  ...(align ? { align } : {}),
  ...(leading ? { leading } : {}),
});

export type LineKind = 'text' | 'small' | 'h0' | 'h1' | 'h2' | 'h3' | 'quote' | 'note' | 'code';
export const lineKind = (line: DocLine): LineKind | 'item' => {
  if (line.type === 'heading') return `h${line.level}` as LineKind;
  return line.type === 'text' && line.small ? 'small' : line.type;
};
export function lineOfKind(kind: LineKind, more: Pick<DocLine, 'align' | 'leading'> = {}): DocLine {
  if (kind === 'small') return { type: 'text', small: true, ...more };
  if (kind === 'note') return { type: 'note', tone: 'info', ...more };
  if (kind === 'text' || kind === 'quote' || kind === 'code') return { type: kind, ...more };
  return { type: 'heading', level: Number(kind[1]), ...more };
}
export const $setKind = (kind: LineKind): void =>
  $setLines((line) => (lineKind(line) === kind ? line : lineOfKind(kind, setting(line))));

/** Makes a list of the lines, or takes the list away when they are one already. */
export function $toggleList(list: DocList): void {
  const all = $pickedLines().every((node) => {
    const line = node.getLine();
    return line.type === 'item' && line.list === list;
  });
  $setLines((line) =>
    all
      ? { type: 'text', ...setting(line) }
      : { type: 'item', list, level: line.type === 'item' ? line.level : 0, ...setting(line) },
  );
}
export const $shiftItems = (by: 1 | -1): void =>
  $setLines((line) =>
    line.type === 'item' ? { ...line, level: Math.min(4, Math.max(0, line.level + by)) } : line,
  );
export const $toggleChecked = (node: DocLineNode): void => {
  const line = node.getLine();
  if (line.type !== 'item' || line.list !== 'check') return;
  const { checked, ...rest } = line;
  node.setLine(checked ? rest : { ...rest, checked: true });
};
export const $setTone = (tone: 'info' | 'good' | 'warn'): void =>
  $setLines((line) => (line.type === 'note' ? { ...line, tone } : line));
export const $setLeading = (leading: number | null): void =>
  $setLines(({ leading: _before, ...line }) =>
    leading === null ? (line as DocLine) : ({ ...line, leading } as DocLine),
  );

// ---- tables

function $tableNow(): TableNode | null {
  for (const node of $pickedBlocks()) if ($isTableNode(node)) return node;
  return null;
}
const $cellsOf = (table: TableNode) =>
  table
    .getChildren()
    .filter($isTableRowNode)
    .map((row) => row.getChildren().filter($isTableCellNode));

/** The picked cells, or the one with the caret. */
function $pickedCells(): TableCellNode[] {
  const selection = $getSelection();
  if (!selection) return [];
  return selection
    .getNodes()
    .flatMap((node) => $getTableCellNodeFromLexicalNode(node) ?? [])
    .filter((cell, at, all) => all.findIndex((one) => one.is(cell)) === at);
}

/** The cells there are with the column each begins in; a joined one is named once. */
function $columnCells(
  table: TableNode,
): { readonly cell: TableCellNode; readonly column: number }[] {
  const [map] = $computeTableMapSkipCellCheck(table, null, null);
  return map.flatMap((row, at) =>
    row.flatMap(({ cell, startRow, startColumn }, column) =>
      startRow === at && startColumn === column ? [{ cell, column }] : [],
    ),
  );
}

/**
 * In a table a column is set as a whole, so that its numbers stay below each other. A cell over
 * several columns is set for itself.
 */
export function $setAlign(align: DocAlign): void {
  const table = $tableNow();
  if (!table) return $setLines((line) => ({ ...line, align }));
  const picked = $pickedCells();
  const cells = $columnCells(table);
  const columns = new Set(
    cells.flatMap(({ cell, column }) =>
      cell.getColSpan() === 1 && picked.some((one) => one.is(cell)) ? [column] : [],
    ),
  );
  for (const { cell, column } of cells) {
    const isMeant =
      cell.getColSpan() === 1 ? columns.has(column) : picked.some((one) => one.is(cell));
    if (!isMeant) continue;
    for (const line of cell.getChildren())
      if ($isDocLine(line)) line.setLine({ ...line.getLine(), align });
  }
}

export function $setHeader(on: boolean): void {
  const [first] = $tableNow() ? $cellsOf($tableNow()!) : [];
  for (const cell of first ?? [])
    cell.setHeaderStyles(on ? TableCellHeaderStates.ROW : TableCellHeaderStates.NO_STATUS);
}
/** The line in the last cell, which a new row or column is put behind. */
export function $lastLineOf(table: TableNode): DocLineNode | null {
  const [map] = $computeTableMapSkipCellCheck(table, null, null);
  const [line] = map.at(-1)?.at(-1)?.cell.getChildren() ?? [];
  return $isDocLine(line) ? line : null;
}
/** Undefined puts the columns back to the width their words need. */
export function $setWidths(shares: readonly number[] | undefined): void {
  $tableNow()?.setColWidths(shares?.map((share) => share * 100));
}
export const $evenColumns = (): void => {
  const across = $tableNow()?.getColumnCount() ?? 0;
  if (across > 0) $setWidths(Array<number>(across).fill(1 / across));
};

/** Whether a joined cell with the caret goes through all rows or all columns there are. */
function $reachOf(table: TableNode): { readonly allRows: boolean; readonly allColumns: boolean } {
  const [rows, columns] = [table.getChildrenSize(), table.getColumnCount()];
  const cells = $pickedCells();
  return {
    allRows: rows > 1 && cells.some((cell) => cell.getRowSpan() >= rows),
    allColumns: columns > 1 && cells.some((cell) => cell.getColSpan() >= columns),
  };
}

export type TableAct =
  | 'rowAbove'
  | 'rowBelow'
  | 'columnLeft'
  | 'columnRight'
  | 'dropRow'
  | 'dropColumn'
  | 'join'
  | 'split'
  | 'remove';
export function $changeTable(act: TableAct): void {
  const table = $tableNow();
  if (!table) return;
  const rows = $cellsOf(table);
  const reach = $reachOf(table);
  if ((act === 'dropRow' && reach.allRows) || (act === 'dropColumn' && reach.allColumns)) return;
  if (act === 'rowAbove' || act === 'rowBelow') {
    const block = $blockOf(table);
    $insertTableRowAtSelection(act === 'rowBelow');
    // Numbers in a new row stand below the others.
    const aligns = block?.type === 'table' ? (block.aligns ?? []) : [];
    for (const { cell, column } of $columnCells(table)) {
      const [line] = cell.getChildren();
      const align = aligns[column];
      if (cell.getColSpan() === 1 && $isDocLine(line) && line.isEmpty() && align)
        line.setLine({ ...line.getLine(), align });
    }
  } else if (act === 'columnLeft' || act === 'columnRight') {
    // The widths were for the columns there were.
    table.setColWidths(undefined);
    $insertTableColumnAtSelection(act === 'columnRight');
  } else if (act === 'join') $mergeCells($pickedCells())?.selectEnd();
  else if (act === 'split') for (const cell of $pickedCells()) $unmergeCellNode(cell);
  else if (act === 'dropRow' && rows.length > 1) $deleteTableRowAtSelection();
  else if (act === 'dropColumn' && table.getColumnCount() > 1) {
    table.setColWidths(undefined);
    $deleteTableColumnAtSelection();
  } else $removeBlock(table);
}

// ---- words

export const $setWords = {
  color: (color: string | null): void => $patch(wordStyles.color(color)),
  highlight: (color: string | null): void => $patch(wordStyles.highlight(color)),
  size: (points: number | null): void => $patch(wordStyles.size(points) as Patch),
  face: (face: SlideTypeface | null): void => $patch(wordStyles.face(face)),
} as const;
type Patch = Record<string, string | null>;
function $patch(patch: Patch): void {
  const selection = $getSelection();
  if (selection) $patchStyleText(selection, patch);
}

/** The words as the style has them. */
export function $clearLooks(): void {
  const selection = $getSelection();
  if (!$isRangeSelection(selection)) return;
  for (const node of selection.extract()) if ($isTextNode(node)) node.setFormat(0).setStyle('');
}
export const $setLink = (link: string | null): void => $toggleLink(link);

/** Takes the caret to where words can go, when it is at nothing they could go into. */
function $caretInWords(): RangeSelection {
  const selection = $getSelection();
  if ($isRangeSelection(selection)) {
    // Behind what is marked, whichever way it was marked.
    const { key, offset, type } = selection.isBackward() ? selection.anchor : selection.focus;
    selection.anchor.set(key, offset, type);
    selection.focus.set(key, offset, type);
    return selection;
  }
  const last = $pickedBlocks().at(-1) ?? $getRoot().getLastChildOrThrow();
  if (!selection && $isDocLine(last)) return last.selectEnd();
  const line = $createDocLine();
  last.insertAfter(line, false);
  return line.selectEnd();
}
export function $insertWords(text: string): void {
  $caretInWords().insertText(text);
}
/** A label, with room to go on writing behind it; in a cell it mostly stands alone. */
export function $insertLabel(text: string, color: string): void {
  const selection = $caretInWords();
  const inCell = $lineOf(selection.anchor.getNode())?.getParent()?.is($getRoot()) === false;
  $insertNodes($wordsOf([{ text, highlight: color }, ...(inCell ? [] : [{ text: ' ' }])]));
}
/** Null leaves the words and takes the color away. */
export function $changeLabel(key: NodeKey, text: string, color: string | null): void {
  const node = $getNodeByKey(key);
  if (!$isTextNode(node)) return;
  node.setTextContent(text);
  $patchStyleText(node.select(0, text.length), wordStyles.highlight(color));
  node.selectEnd();
}
export function $changeWords(key: NodeKey, start: number, length: number, text: string): void {
  const node = $getNodeByKey(key);
  if ($isTextNode(node)) node.spliceText(start, length, text, true);
}
/** At the caret, or the one that is there already; without words it is taken away. */
export function $setFoot(foot: string, key?: NodeKey): void {
  const known = key === undefined ? null : $getNodeByKey(key);
  if ($isDocFoot(known)) {
    if (foot === '') known.remove();
    else known.setFoot(foot);
  } else if (foot !== '') {
    $caretInWords();
    $insertNodes([new DocFootNode(foot)]);
  }
}

/** An empty line where the caret is, for the agent to write in. */
export function $emptyLine(): DocLineNode {
  const [line] = $pickedLines();
  if (line?.isEmpty() && line.getParent()?.is($getRoot())) return line;
  const last = $pickedBlocks().at(-1) ?? $getRoot().getLastChildOrThrow();
  const next = $createDocLine();
  last.insertAfter(next, false);
  next.select();
  return next;
}

/** What the nearest words above say, to name the place by. */
export function $wordsBefore(node: LexicalNode): string {
  const words = node.getTextContent().trim();
  const before = node.getPreviousSibling();
  return words === '' && before ? $wordsBefore(before) : words.split('\n')[0]!;
}
/** Whether the caret, or the end of what is marked, has words before it in its line. */
export function $isBehindWords(): boolean {
  const selection = $getSelection();
  if (!$isRangeSelection(selection)) return false;
  const end = selection.isBackward() ? selection.anchor : selection.focus;
  return end.offset > 0 || ($isTextNode(end.getNode()) && !!end.getNode().getPreviousSibling());
}

// ---- blocks

/** Something has to be there to type in. */
export function $removeBlock(node: LexicalNode): void {
  const next = node.getNextSibling() ?? node.getPreviousSibling();
  node.remove();
  if ($getRoot().isEmpty()) $getRoot().append($createDocLine());
  const near = next ?? $getRoot().getFirstChild();
  if ($isElementNode(near)) near.selectStart();
}
export function $copyBlock(node: LexicalNode): void {
  const block = $blockOf(node);
  if (block) node.insertAfter($nodeOf({ ...block, id: newBlockId() }));
}
export function $moveBlock(node: LexicalNode, by: 1 | -1): void {
  if (by === 1) node.getNextSibling()?.insertAfter(node);
  else node.getPreviousSibling()?.insertBefore(node);
}
export const $blockById = (id: string): LexicalNode | null =>
  $getRoot()
    .getChildren()
    .find((node) => $blockId(node) === id) ?? null;

type WithoutId<Block> = Block extends unknown ? Omit<Block, 'id'> : never;
/** Picks a chart or a picture; anything else without words is passed by the caret. */
function $arriveAt(node: LexicalNode): void {
  if ($isElementNode(node)) return void node.selectStart();
  const block = $isDocObject(node) ? node.getBlock().type : null;
  if (block === 'chart' || block === 'image') {
    const picked = $createNodeSelection();
    picked.add(node.getKey());
    return $setSelection(picked);
  }
  const next = node.getNextSibling();
  if ($isElementNode(next)) next.selectStart();
}

/** Puts new blocks where the caret is: in the place of an empty line, or else behind the block. */
export function $insertBlocks(blocks: readonly WithoutId<DocBlock>[], behind?: string): void {
  const nodes = blocks.map((block) => $nodeOf({ ...block, id: newBlockId() } as DocBlock));
  const at = (behind && $blockById(behind)) || $pickedBlocks().at(-1) || $getRoot().getLastChild();
  let last = at;
  for (const node of nodes) {
    if (last) last.insertAfter(node, false);
    else $getRoot().append(node);
    last = node;
  }
  // A thing at the very end would leave no line to go on writing in.
  if (!$isElementNode(last) && !last?.getNextSibling()) last?.insertAfter($createDocLine());
  $arriveAt(nodes[0]!);
  if ($isDocLine(at) && at.getLine().type === 'text' && at.isEmpty()) at.remove();
}

export function $changeBlock(id: string, change: (block: DocBlock) => DocBlock): void {
  const node = $blockById(id);
  const block = node && $blockOf(node);
  if (!node || !block) return;
  const next = change(block);
  if ($isDocObject(node) && 'id' in next && next.type === block.type)
    node.setBlock(next as Parameters<typeof node.setBlock>[0]);
  else node.replace($nodeOf(next));
}

// ---- what the bars show

export interface DocNow {
  /** Words are marked, cells are picked, a thing is picked, or there is only the caret. */
  readonly mode: 'words' | 'cells' | 'thing' | 'caret';
  readonly line: DocLine | null;
  readonly looks: DocLooks;
  readonly table: {
    readonly header: boolean;
    readonly widths: boolean;
    /** A picked cell is several. */
    readonly joined: boolean;
    /** What is picked is as high, or as wide, as the table: which row or column is meant? */
    readonly allRows: boolean;
    readonly allColumns: boolean;
  } | null;
  /** The picked chart, picture or the like, by id. */
  readonly thing: string | null;
  readonly blocks: readonly string[];
  /** What is marked, for a comment or the agent. */
  readonly words: string;
}

export function $docNow(): DocNow | null {
  const selection = $getSelection();
  if (!selection) return null;
  const blocks = $pickedBlocks();
  const ids = blocks.map($blockId);
  if ($isNodeSelection(selection)) {
    const [only] = blocks;
    if (!only) return null;
    return {
      ...{ mode: 'thing', line: null, looks: {}, table: null, thing: $blockId(only) },
      ...{ blocks: ids, words: '' },
    };
  }
  const [first] = $pickedLines();
  const table = $tableNow();
  const words = selection.getTextContent();
  const looks: DocLooks = {};
  if ($isRangeSelection(selection)) {
    for (const [look, format] of [
      ['bold', 'bold'],
      ['italic', 'italic'],
      ['underline', 'underline'],
      ['strike', 'strikethrough'],
      ['code', 'code'],
    ] as const)
      if (selection.hasFormat(format)) looks[look] = true;
    const css = Object.fromEntries(
      ['color', 'background-color', 'font-size', 'font-family'].map((name) => [
        name,
        $getSelectionStyleValueForProperty(selection, name, ''),
      ]),
    );
    Object.assign(looks, cssLooks(css));
    const parent = selection.anchor.getNode().getParent();
    if ($isLinkNode(parent)) looks.link = parent.getURL();
  }
  return {
    mode: $isTableSelection(selection)
      ? 'cells'
      : selection.isCollapsed() || words === ''
        ? 'caret'
        : 'words',
    line: first?.getLine() ?? null,
    looks,
    table: table && {
      header: $cellsOf(table)[0]?.[0]?.hasHeaderState(TableCellHeaderStates.ROW) ?? false,
      widths: table.getColWidths() !== undefined,
      joined: $pickedCells().some((cell) => cell.getColSpan() * cell.getRowSpan() > 1),
      ...$reachOf(table),
    },
    thing: null,
    blocks: ids,
    words,
  };
}

export const $setAbout = (nodeKey: string, about: string): void => {
  const node = $getNodeByKey(nodeKey);
  if (!$isDocObject(node)) return;
  const block = node.getBlock();
  if (block.type === 'pending') node.setBlock({ ...block, about });
};

export const $tableOfNode = (node: LexicalNode): TableNode =>
  $getTableNodeFromLexicalNodeOrThrow(node);
