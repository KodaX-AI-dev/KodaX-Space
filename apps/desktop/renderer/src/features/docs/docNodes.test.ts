import assert from 'node:assert/strict';
import test from 'node:test';
import { $isTableNode, $isTableRowNode, $isTableCellNode } from '@lexical/table';
import {
  $getRoot,
  $getSelection,
  $isNodeSelection,
  $isRangeSelection,
  createEditor,
  type LexicalEditor,
} from 'lexical';
import { blockWords, docDifference, type Doc, type DocBlock } from '@kodax-space/space-ipc-schema';
import { $blockById, $changeTable, $insertBlocks } from './docCommands.js';
import { $docBlocks, $isDocLine, $showBlocks, DOC_NODES } from './docNodes.js';
import { DOC_TEMPLATES, docOfTemplate } from './templates/index.js';

function editorWith(blocks: readonly DocBlock[]): LexicalEditor {
  const editor = createEditor({
    nodes: DOC_NODES,
    onError: (error) => {
      throw error;
    },
  });
  editor.update(() => $showBlocks(blocks), { discrete: true });
  return editor;
}
const read = (editor: LexicalEditor): DocBlock[] => editor.getEditorState().read($docBlocks);

test('every template stands in the editor exactly as it was written', () => {
  for (const { id, style } of DOC_TEMPLATES)
    for (const locale of ['zh-CN', 'en-US'] as const) {
      const doc: Doc = docOfTemplate(id, style, locale);
      assert.deepEqual(
        docDifference(doc.blocks, read(editorWith(doc.blocks))),
        [],
        `${id} ${locale}`,
      );
    }
});

test('a block the agent changes keeps the caret, and nothing else is drawn anew', () => {
  const line = (id: string, text: string): DocBlock => ({ type: 'text', id, runs: [{ text }] });
  const editor = editorWith([
    line('b1', '第一段'),
    line('b2', '收入比目标多 2.2%'),
    line('b3', '最后'),
  ]);
  const keys = (): string[] =>
    editor.getEditorState().read(() =>
      $getRoot()
        .getChildren()
        .map((node) => node.getKey()),
    );
  const before = keys();
  editor.update(
    () => {
      const node = $blockById('b2');
      if ($isDocLine(node)) node.select(0, 1);
    },
    { discrete: true },
  );
  editor.update(
    () => $showBlocks([line('b1', '第一段'), line('b2', '收入超出'), line('b3', '最后')]),
    {
      discrete: true,
    },
  );
  assert.deepEqual([keys()[0], keys()[2]], [before[0], before[2]]);
  const at = editor.getEditorState().read(() => {
    const selection = $getSelection();
    return $isRangeSelection(selection) && selection.focus.offset;
  });
  assert.equal(at, 4);
  // Gone altogether, there is nothing to hold on to.
  editor.update(() => $showBlocks([line('b1', '第一段')]), { discrete: true });
  assert.deepEqual(read(editor), [line('b1', '第一段')]);
});

test('a new row is set like the rows around it', () => {
  const editor = editorWith([
    {
      ...{ type: 'table', id: 'b1', aligns: ['left', 'right'] },
      rows: [
        [[{ text: '渠道' }], [{ text: '收入' }]],
        [[{ text: '门店' }], [{ text: '12' }]],
      ],
    },
  ]);
  editor.update(
    () => {
      const [text] = $getRoot().getAllTextNodes().slice(-1);
      text!.select();
      $changeTable('rowBelow');
    },
    { discrete: true },
  );
  const [table] = read(editor);
  assert.ok(table?.type === 'table');
  assert.equal(table.rows.length, 3);
  const cells = editor.getEditorState().read(() => {
    const node = $getRoot().getFirstChild();
    const row = $isTableNode(node) ? node.getLastChild() : null;
    const all = $isTableRowNode(row) ? row.getChildren().filter($isTableCellNode) : [];
    return all.map((cell) => {
      const line = cell.getFirstChild();
      return $isDocLine(line) ? (line.getLine().align ?? 'left') : null;
    });
  });
  assert.deepEqual(cells, ['left', 'right']);
});

test('after putting something in, writing goes on where one expects', () => {
  const editor = editorWith([
    { type: 'text', id: 'b1', runs: [{ text: '上文' }] },
    { type: 'text', id: 'b2', runs: [] },
  ]);
  const put = (block: Parameters<typeof $insertBlocks>[0][number]): void =>
    editor.update(() => $insertBlocks([block]), { discrete: true });
  const type = (text: string): void =>
    editor.update(() => $getSelection()?.insertText(text), { discrete: true });
  const kinds = (): string[] =>
    read(editor).map((block) => `${block.type} ${blockWords(block)}`.trim());
  editor.update(() => void $getRoot().selectEnd(), { discrete: true });
  // The empty line becomes it, and there is a new line to write in.
  put({ type: 'break' });
  type('下一页');
  assert.deepEqual(kinds(), ['text 上文', 'break', 'text 下一页']);
  put({ type: 'chart', chart: 'bar', categories: ['A'], series: [{ name: 'S', values: [1] }] });
  assert.deepEqual(
    editor.getEditorState().read(() => $isNodeSelection($getSelection())),
    true,
  );
  assert.equal(read(editor).at(-1)!.type, 'text');
});
